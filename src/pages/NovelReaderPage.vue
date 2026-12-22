<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import TopNav from '@/components/TopNav.vue'
import { deleteChapter, getChapter, getNovel, novelExportUrl, retryChapterDerived, RetryChapterDerivedError, type ChapterItem, type NovelSummary } from '@/utils/api'
import { derivedStatusClass, derivedStatusLabel } from '@/utils/derivedState'
import { confirmAction } from '@/utils/confirm'
import { formatChapterTitle } from '@/utils/chapterTitle'

const route = useRoute()
const router = useRouter()

const novelId = computed(() => String(route.params.novelId ?? ''))

const item = ref<NovelSummary & { total_prompt_tokens?: number; total_completion_tokens?: number } | null>(null)
const chapters = ref<ChapterItem[]>([])
const isLoading = ref(false)
const errorMessage = ref<string | null>(null)

const viewMode = ref<'chapter' | 'full'>('chapter')
const activeChapterId = ref<string | null>(null)

// 阅读偏好（字号/行距）与每本小说的上次阅读章节保存在 localStorage，刷新后保留。
type ReaderFontSize = 'sm' | 'md' | 'lg'
const READER_PREF_KEY = 'novel-reader-prefs'
const lastChapterStorageKey = computed(() => `novel-reader-last-chapter-${novelId.value}`)

function loadReaderPrefs(): { fontSize: ReaderFontSize; lineHeight: 'normal' | 'relaxed' } {
  try {
    const raw = localStorage.getItem(READER_PREF_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as { fontSize?: unknown; lineHeight?: unknown }
      const fontSize = parsed.fontSize === 'sm' || parsed.fontSize === 'md' || parsed.fontSize === 'lg' ? parsed.fontSize : 'md'
      const lineHeight = parsed.lineHeight === 'normal' || parsed.lineHeight === 'relaxed' ? parsed.lineHeight : 'relaxed'
      return { fontSize, lineHeight }
    }
  } catch {
    // 隐私模式等场景下 localStorage 不可用，使用默认偏好。
  }
  return { fontSize: 'md', lineHeight: 'relaxed' }
}

const readerPrefs = ref(loadReaderPrefs())
const fontSizeClass = computed(() => {
  switch (readerPrefs.value.fontSize) {
    case 'sm': return 'text-xs'
    case 'lg': return 'text-base'
    default: return 'text-sm'
  }
})
const lineHeightClass = computed(() => (readerPrefs.value.lineHeight === 'relaxed' ? 'leading-8' : 'leading-6'))

function setFontSize(value: ReaderFontSize) {
  readerPrefs.value = { ...readerPrefs.value, fontSize: value }
  try {
    localStorage.setItem(READER_PREF_KEY, JSON.stringify(readerPrefs.value))
  } catch {
    // 忽略存储失败，仅本次会话生效。
  }
}

function setLineHeight(value: 'normal' | 'relaxed') {
  readerPrefs.value = { ...readerPrefs.value, lineHeight: value }
  try {
    localStorage.setItem(READER_PREF_KEY, JSON.stringify(readerPrefs.value))
  } catch {
    // 忽略存储失败，仅本次会话生效。
  }
}

function rememberLastChapter(chapterId: string | null) {
  if (!chapterId) return
  try {
    localStorage.setItem(lastChapterStorageKey.value, chapterId)
  } catch {
    // 忽略存储失败。
  }
}

function loadLastChapter(): string | null {
  try {
    return localStorage.getItem(lastChapterStorageKey.value)
  } catch {
    return null
  }
}

// 章节列表接口不再返回正文：按需加载并缓存每章正文（章节 id -> 正文）。
const chapterContents = ref<Record<string, string>>({})
const contentLoading = ref(false)
const contentError = ref<string | null>(null)

const createLoading = ref(false)
const createError = ref<string | null>(null)
const deleteLoadingId = ref<string | null>(null)
const deleteError = ref<string | null>(null)
const retryingDerivedId = ref<string | null>(null)
const derivedRetryError = ref<string | null>(null)

const abort = new AbortController()

const activeChapter = computed(() => {
  if (!activeChapterId.value) return null
  return chapters.value.find((c) => c.id === activeChapterId.value) ?? null
})

const activeContent = computed(() => {
  if (!activeChapterId.value) return ''
  return chapterContents.value[activeChapterId.value] ?? ''
})

async function loadChapterContent(chapterId: string): Promise<boolean> {
  if (!chapterId || chapterContents.value[chapterId] !== undefined) return true
  contentLoading.value = true
  contentError.value = null
  try {
    const res = await getChapter(chapterId, abort.signal)
    chapterContents.value = { ...chapterContents.value, [chapterId]: res.item.content }
    return true
  } catch (err) {
    contentError.value = err instanceof Error ? err.message : '章节正文加载失败'
    return false
  } finally {
    contentLoading.value = false
  }
}

// 单章模式：切换选中章节时按需加载正文，并记住上次阅读位置。
watch(activeChapterId, (id) => {
  if (id) rememberLastChapter(id)
  if (id && viewMode.value === 'chapter') void loadChapterContent(id)
})

// 上一章 / 下一章导航：按章节列表顺序查找相邻章节。
const activeChapterIndex = computed(() => chapters.value.findIndex(c => c.id === activeChapterId.value))
const prevChapter = computed(() => (activeChapterIndex.value > 0 ? chapters.value[activeChapterIndex.value - 1] : null))
const nextChapter = computed(() => (
  activeChapterIndex.value >= 0 && activeChapterIndex.value < chapters.value.length - 1
    ? chapters.value[activeChapterIndex.value + 1]
    : null
))

function goToChapter(chapter: ChapterItem | null) {
  if (!chapter) return
  activeChapterId.value = chapter.id
}

// 全书模式：进入时按顺序加载所有尚未缓存的章节正文。
async function loadAllContents() {
  for (const chapter of chapters.value) {
    if (chapterContents.value[chapter.id] !== undefined) continue
    if (!(await loadChapterContent(chapter.id))) return
  }
}

watch(viewMode, (mode) => {
  if (mode === 'full') void loadAllContents()
  else if (activeChapterId.value) void loadChapterContent(activeChapterId.value)
})

async function refresh() {
  isLoading.value = true
  errorMessage.value = null
  try {
    const res = await getNovel(novelId.value, abort.signal)
    item.value = res.item
    chapters.value = res.chapters
    // 列表刷新后清理已删除章节的正文缓存。
    const validIds = new Set(res.chapters.map(c => c.id))
    const next: Record<string, string> = {}
    for (const [id, content] of Object.entries(chapterContents.value)) {
      if (validIds.has(id)) next[id] = content
    }
    chapterContents.value = next
    if (res.chapters.length && !activeChapterId.value) {
      // 优先恢复上次阅读的章节；该章节已不存在时回落到第一章。
      const remembered = loadLastChapter()
      const restored = remembered && res.chapters.some(c => c.id === remembered) ? remembered : null
      activeChapterId.value = restored ?? res.chapters[0]?.id ?? null
    }
    if (viewMode.value === 'full') {
      await loadAllContents()
    } else if (activeChapterId.value) {
      await loadChapterContent(activeChapterId.value)
    }
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : '加载失败'
  } finally {
    isLoading.value = false
  }
}

async function onCreateChapter() {
  if (createLoading.value) return
  await router.push({ name: 'chapter-new', params: { novelId: novelId.value } })
}

async function onDeleteChapter(chapter: ChapterItem) {
  if (deleteLoadingId.value) return
  const hasSuccessor = chapters.value.some((c) => c.order > chapter.order)
  const notice = hasSuccessor
    ? '删除后，后续章节序号将整体前移，且会被标记为“待重新生成”（需重新生成该章才能继续往后写）。'
    : '删除后不可恢复。'
  const ok = await confirmAction({
    title: '删除章节',
    message: `确认删除「${formatChapterTitle(chapter.order, chapter.title)}」？`,
    detail: notice,
    tone: 'danger',
  })
  if (!ok) return

  deleteError.value = null
  deleteLoadingId.value = chapter.id
  try {
    await deleteChapter(chapter.id, abort.signal, { resequence: hasSuccessor })
    await refresh()
    if (activeChapterId.value === chapter.id) {
      activeChapterId.value = chapters.value[0]?.id ?? null
    }
  } catch (err) {
    deleteError.value = err instanceof Error ? err.message : '删除失败'
  } finally {
    deleteLoadingId.value = null
  }
}

async function onRetryDerived(chapter: ChapterItem) {
  if (retryingDerivedId.value) return
  derivedRetryError.value = null
  retryingDerivedId.value = chapter.id
  try {
    const snapshot = await retryChapterDerived(chapter.id, abort.signal)
    const target = chapters.value.find((c) => c.id === chapter.id)
    if (target) {
      target.derived_status = snapshot.derived_status
      target.derived_retryable = snapshot.derived_retryable
      if (snapshot.derived_tasks) target.derived_tasks = snapshot.derived_tasks
    }
    if (snapshot.derived_status !== 'Ready') {
      derivedRetryError.value = snapshot.error || '派生任务仍未完成，请稍后重试'
    }
  } catch (err) {
    if (err instanceof RetryChapterDerivedError) {
      const target = chapters.value.find((c) => c.id === chapter.id)
      if (target) {
        target.derived_status = err.snapshot.derived_status
        target.derived_retryable = err.snapshot.derived_retryable
      }
      derivedRetryError.value = err.snapshot.error || err.message
    } else {
      derivedRetryError.value = err instanceof Error ? err.message : '派生任务重试失败'
    }
  } finally {
    retryingDerivedId.value = null
  }
}

onMounted(() => {
  void refresh()
})

onUnmounted(() => {
  abort.abort()
})
</script>

<template>
  <div class="min-h-screen bg-cream">
    <TopNav title="AI Novel Studio" />

    <div class="mx-auto max-w-6xl px-4 py-6">
      <div
        v-if="errorMessage"
        class="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 p-4"
      >
        <div class="text-sm font-semibold text-red-700">
          加载失败
        </div>
        <div class="mt-1 break-words text-xs text-red-600">
          {{ errorMessage }}
        </div>
        <button
          class="mt-3 rounded-md bg-red-500 px-3 py-2 text-xs font-semibold text-white transition hover:bg-red-400"
          type="button"
          @click="refresh"
        >
          重试
        </button>
      </div>

      <div
        v-if="isLoading"
        class="rounded-lg border border-line bg-paper p-6"
      >
        <div class="animate-pulse">
          <div class="h-5 w-64 rounded bg-cream-deep" />
          <div class="mt-3 h-3 w-80 rounded bg-cream-deep" />
        </div>
      </div>

      <div
        v-else-if="item"
        class="space-y-4"
      >
        <div class="rounded-lg border border-line bg-paper p-6">
          <div class="flex flex-wrap items-start justify-between gap-4">
            <div class="min-w-0">
              <div class="truncate text-base font-semibold text-ink">
                {{ item.title }}
              </div>
              <div
                v-if="item.description"
                class="mt-2 text-xs text-muted"
              >
                {{ item.description }}
              </div>
              <div class="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-muted">
                <span class="rounded bg-cream-deep px-2 py-0.5">ID: {{ item.id }}</span>
                <span class="rounded bg-cream-deep px-2 py-0.5">{{ item.status }}</span>
                <span class="rounded bg-cream-deep px-2 py-0.5">章节: {{ chapters.length }}</span>
                <span class="rounded bg-cream-deep px-2 py-0.5">更新: {{ new Date(item.updated_at).toLocaleString() }}</span>
              </div>
              <div
                v-if="item.total_tokens"
                class="mt-2 flex flex-wrap gap-2 text-[11px] text-muted"
              >
                <span class="rounded bg-cream-deep px-2 py-0.5">累计输入 {{ (item.total_prompt_tokens ?? 0).toLocaleString() }} tokens</span>
                <span class="rounded bg-cream-deep px-2 py-0.5">累计输出 {{ (item.total_completion_tokens ?? 0).toLocaleString() }} tokens</span>
                <span class="rounded bg-cream-deep px-2 py-0.5">合计 {{ item.total_tokens.toLocaleString() }} tokens</span>
              </div>
              <div
                v-if="item.tags?.length"
                class="mt-3 flex flex-wrap gap-2"
              >
                <span
                  v-for="t in item.tags"
                  :key="t"
                  class="rounded-md border border-line bg-cream-deep px-2 py-0.5 text-[11px] text-ink-soft"
                >
                  {{ t }}
                </span>
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <button
                class="rounded-md border px-3 py-2 text-xs font-semibold transition"
                :class="
                  viewMode === 'chapter'
                    ? 'border-accent bg-accent-soft text-accent-ink'
                    : 'border-line bg-cream-deep text-ink-soft hover:bg-line'
                "
                type="button"
                @click="viewMode = 'chapter'"
              >
                单章阅读
              </button>
              <button
                class="rounded-md border px-3 py-2 text-xs font-semibold transition"
                :class="
                  viewMode === 'full'
                    ? 'border-accent bg-accent-soft text-accent-ink'
                    : 'border-line bg-cream-deep text-ink-soft hover:bg-line'
                "
                type="button"
                @click="viewMode = 'full'"
              >
                全书阅读
              </button>

              <router-link
                class="rounded-md border border-line bg-cream-deep px-3 py-2 text-xs font-semibold text-ink transition hover:bg-line"
                :to="{ name: 'workbench', params: { novelId: item.id } }"
              >
                去工作台
              </router-link>

              <router-link
                class="rounded-md border border-line bg-cream-deep px-3 py-2 text-xs font-semibold text-ink transition hover:bg-line"
                :to="{ name: 'codex', params: { novelId: item.id } }"
              >
                设定集
              </router-link>

              <a
                class="rounded-md border border-line bg-cream-deep px-3 py-2 text-xs font-semibold text-ink transition hover:bg-line"
                :href="novelExportUrl(item.id, 'txt')"
                download
              >
                导出 TXT
              </a>
              <a
                class="rounded-md border border-line bg-cream-deep px-3 py-2 text-xs font-semibold text-ink transition hover:bg-line"
                :href="novelExportUrl(item.id, 'md')"
                download
              >
                导出 Markdown
              </a>
              <a
                class="rounded-md border border-line bg-cream-deep px-3 py-2 text-xs font-semibold text-ink transition hover:bg-line"
                :href="novelExportUrl(item.id, 'epub')"
                download
              >
                导出 EPUB
              </a>

              <button
                class="rounded-md bg-accent px-3 py-2 text-xs font-semibold text-ink transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
                :disabled="createLoading"
                type="button"
                @click="onCreateChapter"
              >
                {{ createLoading ? '创建中...' : '新建章节' }}
              </button>

              <router-link
                class="rounded-md border border-line bg-cream-deep px-3 py-2 text-xs font-semibold text-ink transition hover:bg-line"
                :to="{ name: 'home' }"
              >
                返回列表
              </router-link>
            </div>
          </div>

          <div
            v-if="createError"
            class="mt-4 rounded-md border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-700"
          >
            {{ createError }}
          </div>
          <div
            v-if="deleteError"
            class="mt-4 rounded-md border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-700"
          >
            {{ deleteError }}
          </div>
        </div>

        <div class="grid gap-4 lg:grid-cols-3">
          <div class="rounded-lg border border-line bg-paper p-4 lg:col-span-1">
            <div class="mb-3 flex items-center justify-between gap-3">
              <div class="text-sm font-semibold text-ink">
                章节
              </div>
              <button
                class="rounded-md border border-line bg-cream-deep px-2 py-1 text-[11px] font-semibold text-ink transition hover:bg-line"
                type="button"
                @click="refresh"
              >
                刷新
              </button>
            </div>

            <div
              v-if="chapters.length === 0"
              class="text-xs text-muted"
            >
              暂无章节
            </div>

            <div
              v-if="derivedRetryError"
              class="mb-3 rounded-md border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-700"
            >
              {{ derivedRetryError }}
            </div>

            <div class="space-y-2">
              <div
                v-for="c in chapters"
                :key="c.id"
                class="w-full cursor-pointer rounded-md border px-3 py-2 text-left text-xs transition"
                :class="
                  activeChapterId === c.id
                    ? 'border-accent bg-accent-soft text-ink'
                    : 'border-line bg-cream-deep text-ink-soft hover:bg-line'
                "
                role="button"
                tabindex="0"
                @click="activeChapterId = c.id"
                @keydown.enter="activeChapterId = c.id"
              >
                <div class="flex items-center justify-between gap-2">
                  <div class="min-w-0 flex-1">
                    <div class="truncate font-semibold">
                      {{ formatChapterTitle(c.order, c.title) }}
                    </div>
                    <div class="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted">
                      <span>序号: {{ c.order }}</span>
                      <span>{{ c.status }}</span>
                      <span>{{ c.word_count }} 字</span>
                      <span
                        class="rounded border px-1.5 py-0.5 text-[10px] font-semibold"
                        :class="derivedStatusClass(c.derived_status)"
                      >
                        {{ derivedStatusLabel(c.derived_status) }}
                      </span>
                    </div>
                  </div>
                  <router-link
                    class="shrink-0 rounded-md border border-line bg-cream-deep px-2 py-1 text-[11px] font-semibold text-ink transition hover:bg-line"
                    :to="{ name: 'chapter-edit', params: { chapterId: c.id } }"
                    @click.stop
                  >
                    编辑
                  </router-link>
                  <button
                    v-if="c.derived_retryable"
                    class="shrink-0 rounded-md border border-accent bg-accent-soft px-2 py-1 text-[11px] font-semibold text-accent-ink transition hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-60"
                    :disabled="retryingDerivedId === c.id"
                    type="button"
                    @click.stop="() => { void onRetryDerived(c) }"
                  >
                    {{ retryingDerivedId === c.id ? '重试中...' : '重试辅助数据' }}
                  </button>
                  <router-link
                    v-else-if="c.status === 'Stale'"
                    class="shrink-0 rounded-md border border-accent bg-accent-soft px-2 py-1 text-[11px] font-semibold text-accent-ink transition hover:bg-accent-soft"
                    :to="{ name: 'workbench', params: { novelId }, query: { chapter: String(c.order) } }"
                    @click.stop
                  >
                    重新生成
                  </router-link>
                  <button
                    class="shrink-0 rounded-md border border-red-500/40 bg-red-500/10 px-2 py-1 text-[11px] font-semibold text-red-700 transition hover:bg-red-500/15 disabled:cursor-not-allowed disabled:opacity-60"
                    :disabled="deleteLoadingId === c.id"
                    type="button"
                    @click.stop="onDeleteChapter(c)"
                  >
                    {{ deleteLoadingId === c.id ? '删除中...' : '删除' }}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div class="rounded-lg border border-line bg-paper p-6 lg:col-span-2">
            <div v-if="viewMode === 'full'">
              <div class="text-sm font-semibold text-ink">
                全书
              </div>
              <div class="mt-1 text-xs text-muted">
                按章节顺序展示整本小说内容
              </div>
              <div
                v-if="chapters.length === 0"
                class="mt-4 text-xs text-muted"
              >
                暂无内容
              </div>
              <div
                v-else
                class="mt-4 space-y-6"
              >
                <div
                  v-for="c in chapters"
                  :key="c.id"
                  class="space-y-2"
                >
                  <div class="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink">
                    <span>{{ formatChapterTitle(c.order, c.title) }}</span>
                    <span
                      class="rounded border px-1.5 py-0.5 text-[10px] font-semibold"
                      :class="derivedStatusClass(c.derived_status)"
                    >
                      {{ derivedStatusLabel(c.derived_status) }}
                    </span>
                  </div>
                  <div class="text-[11px] text-muted">
                    更新: {{ new Date(c.updated_at).toLocaleString() }}
                  </div>
                  <div class="rounded-md border border-line bg-cream-deep p-4">
                    <pre
                      class="whitespace-pre-wrap break-words text-ink"
                      :class="[fontSizeClass, lineHeightClass]"
                    >{{ chapterContents[c.id] ?? '' }}</pre>
                  </div>
                </div>
              </div>
            </div>

            <div v-else>
              <div class="text-sm font-semibold text-ink">
                阅读
              </div>
              <div
                v-if="!activeChapter"
                class="mt-3 text-xs text-muted"
              >
                请选择一个章节
              </div>
              <div
                v-else
                class="mt-4 space-y-3"
              >
                <div class="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div class="flex flex-wrap items-center gap-2 text-base font-semibold text-ink">
                      <span>{{ formatChapterTitle(activeChapter.order, activeChapter.title) }}</span>
                      <span
                        class="rounded border px-1.5 py-0.5 text-[10px] font-semibold"
                        :class="derivedStatusClass(activeChapter.derived_status)"
                      >
                        {{ derivedStatusLabel(activeChapter.derived_status) }}
                      </span>
                    </div>
                    <div class="mt-1 text-xs text-muted">
                      序号: {{ activeChapter.order }} · {{ activeChapter.word_count }} 字 · {{ activeChapter.status }}
                    </div>
                  </div>
                  <div class="flex flex-wrap items-center gap-2">
                    <div class="flex items-center gap-1 rounded-md border border-line bg-cream-deep px-1.5 py-1 text-[11px]">
                      <span class="text-muted">字号</span>
                      <button
                        v-for="size in (['sm', 'md', 'lg'] as const)"
                        :key="size"
                        class="rounded px-1.5 py-0.5 font-semibold transition"
                        :class="readerPrefs.fontSize === size ? 'bg-accent text-ink' : 'text-ink-soft hover:bg-line'"
                        type="button"
                        @click="setFontSize(size)"
                      >
                        {{ size === 'sm' ? '小' : size === 'md' ? '中' : '大' }}
                      </button>
                    </div>
                    <div class="flex items-center gap-1 rounded-md border border-line bg-cream-deep px-1.5 py-1 text-[11px]">
                      <span class="text-muted">行距</span>
                      <button
                        class="rounded px-1.5 py-0.5 font-semibold transition"
                        :class="readerPrefs.lineHeight === 'normal' ? 'bg-accent text-ink' : 'text-ink-soft hover:bg-line'"
                        type="button"
                        @click="setLineHeight('normal')"
                      >
                        紧
                      </button>
                      <button
                        class="rounded px-1.5 py-0.5 font-semibold transition"
                        :class="readerPrefs.lineHeight === 'relaxed' ? 'bg-accent text-ink' : 'text-ink-soft hover:bg-line'"
                        type="button"
                        @click="setLineHeight('relaxed')"
                      >
                        松
                      </button>
                    </div>
                    <router-link
                      class="rounded-md bg-accent px-3 py-2 text-xs font-semibold text-ink transition hover:bg-accent-hover"
                      :to="{ name: 'chapter-edit', params: { chapterId: activeChapter.id } }"
                    >
                      编辑本章
                    </router-link>
                  </div>
                </div>
                <div
                  v-if="contentError"
                  class="rounded-md border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-700"
                >
                  {{ contentError }}
                </div>
                <div class="rounded-md border border-line bg-cream-deep p-4">
                  <pre
                    v-if="chapterContents[activeChapter.id] !== undefined"
                    class="whitespace-pre-wrap break-words text-ink"
                    :class="[fontSizeClass, lineHeightClass]"
                  >{{ activeContent }}</pre>
                  <div
                    v-else
                    class="animate-pulse text-xs text-muted"
                  >
                    {{ contentLoading ? '正文加载中...' : '暂无正文' }}
                  </div>
                </div>
                <div class="flex items-center justify-between gap-2">
                  <button
                    class="rounded-md border border-line bg-cream-deep px-3 py-2 text-xs font-semibold text-ink transition hover:bg-line disabled:cursor-not-allowed disabled:opacity-50"
                    :disabled="!prevChapter"
                    type="button"
                    @click="goToChapter(prevChapter)"
                  >
                    ← 上一章
                  </button>
                  <span class="text-[11px] text-muted">
                    {{ activeChapterIndex + 1 }} / {{ chapters.length }}
                  </span>
                  <button
                    class="rounded-md border border-line bg-cream-deep px-3 py-2 text-xs font-semibold text-ink transition hover:bg-line disabled:cursor-not-allowed disabled:opacity-50"
                    :disabled="!nextChapter"
                    type="button"
                    @click="goToChapter(nextChapter)"
                  >
                    下一章 →
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
