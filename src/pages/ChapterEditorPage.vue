<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import TopNav from '@/components/TopNav.vue'
import {
  createChapter,
  deleteChapter,
  getChapter,
  retryChapterDerived,
  RetryChapterDerivedError,
  reviseChapterStream,
  updateChapter,
  type ChapterDerivedSnapshot,
  type ChapterItem,
} from '@/utils/api'
import {
  derivedStatusClass,
  derivedStatusLabel,
  derivedTaskDisplayStatusLabel,
  derivedTaskLabel,
} from '@/utils/derivedState'
import { confirmAction } from '@/utils/confirm'

const route = useRoute()
const router = useRouter()

const chapterId = computed(() => String(route.params.chapterId ?? ''))
const novelId = computed(() => String(route.params.novelId ?? ''))
const isNewMode = computed(() => !chapterId.value && !!novelId.value)

const item = ref<ChapterItem | null>(null)
const isLoading = ref(false)
const isSaving = ref(false)
const isRetryingDerived = ref(false)
const errorMessage = ref<string | null>(null)
const saveMessage = ref<string | null>(null)
const derivedRetryError = ref<string | null>(null)
const derivedRetryMessage = ref<string | null>(null)

const title = ref('')
const content = ref('')
const status = ref('Draft')
const order = ref<number | null>(null)

// 局部改写/续写：选区从 textarea 的 selectionStart/selectionEnd 读取，
// 结果先流式展示在预览区，用户确认后再替换正文，不自动保存。
const contentRef = ref<HTMLTextAreaElement | null>(null)
const selectionStart = ref(0)
const selectionEnd = ref(0)
const selectedText = computed(() => content.value.slice(selectionStart.value, selectionEnd.value))
const reviseInstruction = ref('')
const revisePreview = ref('')
const reviseStatus = ref<string | null>(null)
const reviseError = ref<string | null>(null)
const isRevising = ref(false)
const reviseAbort = ref<AbortController | null>(null)
let reviseMode: 'replace' | 'continue' = 'replace'
let reviseRangeStart = 0
let reviseRangeEnd = 0

const revisePresets = [
  { label: '润色', instruction: '润色这段文字，保持原意与剧情不变，让表达更流畅生动。' },
  { label: '扩写', instruction: '扩写这段文字，补充细节、动作与神态描写，保持剧情走向不变。' },
  { label: '缩写', instruction: '缩写这段文字，保留关键信息，使节奏更紧凑。' },
]

function onContentSelect() {
  const el = contentRef.value
  if (!el) return
  selectionStart.value = el.selectionStart
  selectionEnd.value = el.selectionEnd
}

function startRevise(mode: 'replace' | 'continue', instruction: string) {
  if (isRevising.value) return
  if (!item.value && !isNewMode.value) return
  if (!item.value) {
    errorMessage.value = '请先保存章节后再使用局部改写'
    return
  }
  const el = contentRef.value
  if (el) {
    selectionStart.value = el.selectionStart
    selectionEnd.value = el.selectionEnd
  }
  const start = mode === 'replace' ? selectionStart.value : selectionEnd.value
  const end = mode === 'replace' ? selectionEnd.value : selectionEnd.value
  const selection = mode === 'replace' ? content.value.slice(start, end) : ''
  if (mode === 'replace' && !selection.trim()) {
    errorMessage.value = '请先在正文中选中要改写的文字'
    return
  }
  if (!instruction.trim()) {
    errorMessage.value = '请填写修改指令'
    return
  }
  reviseMode = mode
  reviseRangeStart = start
  reviseRangeEnd = end
  errorMessage.value = null
  reviseError.value = null
  reviseStatus.value = null
  revisePreview.value = ''
  isRevising.value = true
  const controller = new AbortController()
  reviseAbort.value = controller

  const contextWindow = 1500
  void reviseChapterStream(item.value.id, {
    context_before: content.value.slice(Math.max(0, start - contextWindow), start),
    selection,
    context_after: content.value.slice(end, end + contextWindow),
    instruction,
  }, controller.signal, (token) => {
    if (reviseAbort.value !== controller) return
    revisePreview.value += token
  }).then((terminal) => {
    if (reviseAbort.value !== controller) return
    if (terminal.status === 'success') {
      if (!revisePreview.value && terminal.text) revisePreview.value = terminal.text
      reviseStatus.value = '改写完成，确认后可应用到正文'
    } else if (terminal.status === 'cancelled') {
      reviseStatus.value = '改写已取消'
    } else {
      reviseError.value = terminal.message || '改写失败'
    }
  }).catch((err) => {
    if (reviseAbort.value !== controller) return
    if (err instanceof DOMException && err.name === 'AbortError') return
    reviseError.value = err instanceof Error ? err.message : '改写失败'
  }).finally(() => {
    if (reviseAbort.value === controller) {
      reviseAbort.value = null
      isRevising.value = false
    }
  })
}

function stopRevise() {
  reviseAbort.value?.abort()
  reviseAbort.value = null
  isRevising.value = false
  reviseStatus.value = '改写已取消'
}

function applyRevisePreview() {
  if (!revisePreview.value.trim()) return
  if (reviseMode === 'replace') {
    content.value = content.value.slice(0, reviseRangeStart) + revisePreview.value + content.value.slice(reviseRangeEnd)
  } else {
    content.value = content.value.slice(0, reviseRangeStart) + revisePreview.value + content.value.slice(reviseRangeStart)
  }
  revisePreview.value = ''
  reviseStatus.value = '已应用到正文，记得点击保存'
  selectionStart.value = 0
  selectionEnd.value = 0
}

function discardRevisePreview() {
  revisePreview.value = ''
  reviseStatus.value = null
  reviseError.value = null
}

const abort = new AbortController()

async function refresh() {
  isLoading.value = true
  errorMessage.value = null
  saveMessage.value = null
  try {
    const res = await getChapter(chapterId.value, abort.signal)
    item.value = res.item
    title.value = res.item.title
    content.value = res.item.content
    status.value = res.item.status
    order.value = res.item.order
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : '加载失败'
  } finally {
    isLoading.value = false
  }
}

function applyDerivedSnapshot(snapshot: ChapterDerivedSnapshot) {
  if (!item.value) return
  item.value = {
    ...item.value,
    derived_status: snapshot.derived_status,
    derived_retryable: snapshot.derived_retryable,
    derived_tasks: snapshot.derived_tasks,
  }
}

async function onRetryDerived() {
  if (!item.value || isRetryingDerived.value || isSaving.value) return
  isRetryingDerived.value = true
  derivedRetryError.value = null
  derivedRetryMessage.value = null
  try {
    const snapshot = await retryChapterDerived(item.value.id, abort.signal)
    applyDerivedSnapshot(snapshot)
    derivedRetryMessage.value = '派生任务已全部完成'
  } catch (err) {
    if (err instanceof RetryChapterDerivedError) {
      applyDerivedSnapshot(err.snapshot)
      derivedRetryError.value = err.snapshot.error || err.message
    } else {
      derivedRetryError.value = err instanceof Error ? err.message : '派生任务重试失败'
    }
  } finally {
    isRetryingDerived.value = false
  }
}

async function onSave() {
  if (isSaving.value || isRetryingDerived.value) return
  if (!isNewMode.value && !item.value) return
  isSaving.value = true
  errorMessage.value = null
  saveMessage.value = null
  try {
    const payload = {
      title: title.value,
      content: content.value,
      status: status.value,
      order: order.value ?? undefined,
    }
    if (isNewMode.value) {
      const created = await createChapter(novelId.value, payload, abort.signal)
      item.value = created.item
      title.value = created.item.title
      content.value = created.item.content
      status.value = created.item.status
      order.value = created.item.order
      saveMessage.value = `已创建：${new Date(created.item.updated_at).toLocaleString()}`
      await router.replace({ name: 'chapter-edit', params: { chapterId: created.item.id } })
      return
    }
    const res = await updateChapter(item.value!.id, payload, abort.signal)
    item.value = res.item
    title.value = res.item.title
    content.value = res.item.content
    status.value = res.item.status
    order.value = res.item.order
    saveMessage.value = `已保存：${new Date(res.item.updated_at).toLocaleString()}`
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : '保存失败'
  } finally {
    isSaving.value = false
  }
}

async function onDelete() {
  if (!item.value || isSaving.value || isRetryingDerived.value) return
  const ok = await confirmAction({
    title: '删除章节',
    message: '确认删除该章节？',
    detail: '删除后不可恢复。',
    tone: 'danger',
  })
  if (!ok) return

  isSaving.value = true
  errorMessage.value = null
  saveMessage.value = null
  const targetNovelId = item.value.novel_id
  try {
    await deleteChapter(item.value.id, abort.signal)
    if (targetNovelId) {
      await router.push({ name: 'novel-reader', params: { novelId: targetNovelId } })
    } else {
      await router.push({ name: 'home' })
    }
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : '删除失败'
  } finally {
    isSaving.value = false
  }
}

function backToReader() {
  const targetNovelId = item.value?.novel_id || novelId.value
  if (!targetNovelId) {
    void router.push({ name: 'home' })
    return
  }
  void router.push({ name: 'novel-reader', params: { novelId: targetNovelId } })
}

onMounted(() => {
  if (isNewMode.value) {
    item.value = null
    title.value = ''
    content.value = ''
    status.value = 'Draft'
    order.value = null
    return
  }
  void refresh()
})

onUnmounted(() => {
  abort.abort()
  reviseAbort.value?.abort()
})
</script>

<template>
  <div class="min-h-screen bg-cream">
    <TopNav title="AI Novel Studio" />

    <div class="mx-auto max-w-6xl px-4 py-6">
      <div class="mb-4">
        <div class="text-base font-semibold text-ink">
          {{ isNewMode ? '新建章节' : '章节编辑' }}
        </div>
        <div
          v-if="!isNewMode"
          class="mt-1 text-xs text-muted"
        >
          chapter_id: {{ chapterId }}
        </div>
        <div
          v-else
          class="mt-1 text-xs text-muted"
        >
          填写标题与正文后保存，才会真正创建章节
        </div>
      </div>

      <div
        v-if="errorMessage"
        class="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 p-4"
      >
        <div class="text-sm font-semibold text-red-700">
          操作失败
        </div>
        <div class="mt-1 break-words text-xs text-red-600">
          {{ errorMessage }}
        </div>
      </div>

      <div
        v-if="saveMessage"
        class="mb-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4"
      >
        <div class="text-sm font-semibold text-emerald-700">
          保存成功
        </div>
        <div class="mt-1 break-words text-xs text-emerald-700">
          {{ saveMessage }}
        </div>
      </div>

      <div
        v-if="derivedRetryError"
        class="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 p-4"
      >
        <div class="text-sm font-semibold text-red-700">
          派生任务重试失败
        </div>
        <div class="mt-1 break-words text-xs text-red-600">
          {{ derivedRetryError }}
        </div>
      </div>

      <div
        v-if="derivedRetryMessage"
        class="mb-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4"
      >
        <div class="text-sm font-semibold text-emerald-700">
          {{ derivedRetryMessage }}
        </div>
      </div>

      <div
        v-if="isLoading"
        class="rounded-lg border border-line bg-paper p-6"
      >
        <div class="animate-pulse">
          <div class="h-5 w-56 rounded bg-cream-deep" />
          <div class="mt-3 h-3 w-80 rounded bg-cream-deep" />
        </div>
      </div>

      <div
        v-else
        class="space-y-4"
      >
        <div
          v-if="item"
          class="rounded-lg border border-line bg-paper p-5"
        >
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div class="text-sm font-semibold text-ink">
                派生任务
              </div>
              <div class="mt-1 text-xs text-muted">
                记忆、角色与世界设定处理状态；正文已保存，辅助数据失败时可以重试
              </div>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <span
                class="rounded-md border px-2 py-1 text-[11px] font-semibold"
                :class="derivedStatusClass(item.derived_status)"
              >
                {{ derivedStatusLabel(item.derived_status) }}
              </span>
              <button
                v-if="item.derived_retryable"
                class="rounded-md border border-accent bg-accent-soft px-3 py-2 text-xs font-semibold text-accent-ink transition hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-60"
                :disabled="isRetryingDerived || isSaving"
                type="button"
                @click="onRetryDerived"
              >
                {{ isRetryingDerived ? '重试中...' : '重试派生任务' }}
              </button>
            </div>
          </div>

          <div
            v-if="item.derived_tasks?.length"
            class="mt-4 grid gap-3 md:grid-cols-3"
          >
            <div
              v-for="task in item.derived_tasks"
              :key="task.handler_key"
              class="rounded-md border border-line bg-cream-deep p-3"
            >
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-semibold text-ink">{{ derivedTaskLabel(task.handler_key) }}</span>
                <span class="text-[11px] text-muted">{{ derivedTaskDisplayStatusLabel(task) }}</span>
              </div>
              <div class="mt-1 text-[11px] text-muted">
                尝试 {{ task.attempts }} 次
              </div>
              <div
                v-if="task.last_error"
                class="mt-2 max-h-28 overflow-y-auto whitespace-pre-wrap break-words text-[11px] text-red-600"
              >
                {{ task.last_error }}
              </div>
            </div>
          </div>
          <div
            v-else
            class="mt-4 text-xs text-muted"
          >
            当前章节没有派生任务明细
          </div>
        </div>

        <div class="rounded-lg border border-line bg-paper p-6">
          <div class="grid gap-4 md:grid-cols-2">
            <div>
              <div class="text-xs font-semibold text-ink-soft">
                标题
              </div>
              <input
                v-model="title"
                class="mt-2 w-full rounded-md border border-line bg-cream-deep px-3 py-2 text-sm text-ink outline-none focus:border-accent"
                autocomplete="off"
              >
            </div>

            <div class="grid grid-cols-2 gap-4">
              <div>
                <div class="text-xs font-semibold text-ink-soft">
                  序号
                </div>
                <input
                  v-model.number="order"
                  class="mt-2 w-full rounded-md border border-line bg-cream-deep px-3 py-2 text-sm text-ink outline-none focus:border-accent"
                  type="number"
                  min="1"
                >
              </div>
              <div>
                <div class="text-xs font-semibold text-ink-soft">
                  状态
                </div>
                <select
                  v-model="status"
                  class="mt-2 w-full rounded-md border border-line bg-cream-deep px-3 py-2 text-sm text-ink outline-none focus:border-accent"
                >
                  <option value="Draft">
                    Draft
                  </option>
                  <option value="Generating">
                    Generating
                  </option>
                  <option value="Reviewing">
                    Reviewing
                  </option>
                  <option value="Published">
                    Published
                  </option>
                </select>
              </div>
            </div>
          </div>

          <div class="mt-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="text-xs font-semibold text-ink-soft">
                正文
              </div>
              <div class="text-[11px] text-muted">
                <span v-if="selectedText.length">已选中 {{ selectedText.length }} 字</span>
                <span v-else>选中一段文字后可局部改写，或在光标处续写</span>
              </div>
            </div>
            <textarea
              ref="contentRef"
              v-model="content"
              class="mt-2 min-h-[520px] w-full resize-y rounded-md border border-line bg-cream-deep px-3 py-2 text-sm text-ink outline-none focus:border-accent"
              placeholder="在这里编辑章节内容"
              @select="onContentSelect"
              @keyup="onContentSelect"
              @mouseup="onContentSelect"
            />
          </div>

          <div
            v-if="!isNewMode"
            class="mt-4 rounded-md border border-line bg-cream-deep p-4"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="text-xs font-semibold text-ink">
                局部改写 / 续写
              </div>
              <div class="text-[11px] text-muted">
                选中文字后点「改写选中」，不选中则从光标处续写
              </div>
            </div>
            <div class="mt-3 flex flex-wrap gap-2">
              <button
                v-for="preset in revisePresets"
                :key="preset.label"
                class="rounded-md border border-line bg-paper px-3 py-1.5 text-xs font-semibold text-ink transition hover:bg-line disabled:cursor-not-allowed disabled:opacity-60"
                :disabled="isRevising || isSaving || isRetryingDerived"
                type="button"
                @click="startRevise('replace', preset.instruction)"
              >
                {{ preset.label }}选中
              </button>
              <button
                class="rounded-md border border-accent bg-accent-soft px-3 py-1.5 text-xs font-semibold text-accent-ink transition hover:bg-accent-soft/70 disabled:cursor-not-allowed disabled:opacity-60"
                :disabled="isRevising || isSaving || isRetryingDerived"
                type="button"
                @click="startRevise('continue', reviseInstruction.trim() || '从光标处继续往下写，自然推进当前场景')"
              >
                光标处续写
              </button>
            </div>
            <div class="mt-3 flex flex-wrap items-center gap-2">
              <input
                v-model="reviseInstruction"
                class="min-w-0 flex-1 rounded-md border border-line bg-paper px-3 py-2 text-xs text-ink outline-none focus:border-accent"
                placeholder="可选：自定义指令，如「语气更克制」「加入环境描写」；不填则使用预设"
                :disabled="isRevising"
              >
              <button
                v-if="isRevising"
                class="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-500/15"
                type="button"
                @click="stopRevise"
              >
                停止
              </button>
              <button
                v-else
                class="rounded-md border border-line bg-paper px-3 py-2 text-xs font-semibold text-ink transition hover:bg-line disabled:cursor-not-allowed disabled:opacity-60"
                :disabled="isSaving || isRetryingDerived || !selectedText.trim()"
                type="button"
                @click="startRevise('replace', reviseInstruction.trim() || '润色这段文字，保持原意与剧情不变。')"
              >
                按指令改写选中
              </button>
            </div>
            <div
              v-if="reviseStatus"
              class="mt-3 text-xs text-muted"
            >
              {{ reviseStatus }}
            </div>
            <div
              v-if="reviseError"
              class="mt-3 rounded-md border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-700"
            >
              {{ reviseError }}
            </div>
            <div
              v-if="revisePreview || isRevising"
              class="mt-3"
            >
              <div class="text-[11px] font-semibold text-ink-soft">
                {{ reviseMode === 'replace' ? '替换预览' : '续写预览' }}
              </div>
              <textarea
                :value="revisePreview"
                class="mt-1 min-h-32 w-full resize-y rounded-md border border-accent/50 bg-paper px-3 py-2 text-xs text-ink outline-none"
                readonly
                placeholder="改写结果会流式显示在这里…"
              />
              <div class="mt-2 flex flex-wrap items-center gap-2">
                <button
                  class="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-ink transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
                  :disabled="isRevising || !revisePreview.trim()"
                  type="button"
                  @click="applyRevisePreview"
                >
                  {{ reviseMode === 'replace' ? '替换到正文' : '插入到光标处' }}
                </button>
                <button
                  class="rounded-md border border-line bg-paper px-3 py-1.5 text-xs font-semibold text-ink transition hover:bg-line disabled:cursor-not-allowed disabled:opacity-60"
                  :disabled="isRevising"
                  type="button"
                  @click="discardRevisePreview"
                >
                  放弃
                </button>
              </div>
            </div>
          </div>

          <div class="mt-5 flex flex-wrap items-center gap-3">
            <button
              class="rounded-md bg-accent px-4 py-2 text-xs font-semibold text-ink transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
              :disabled="isSaving || isRetryingDerived"
              type="button"
              @click="onSave"
            >
              {{ isSaving ? '保存中...' : '保存' }}
            </button>

            <button
              v-if="!isNewMode"
              class="rounded-md border border-line bg-cream-deep px-4 py-2 text-xs font-semibold text-ink transition hover:bg-line disabled:cursor-not-allowed disabled:opacity-60"
              :disabled="isRetryingDerived"
              type="button"
              @click="refresh"
            >
              重新加载
            </button>

            <button
              v-if="!isNewMode"
              class="rounded-md border border-red-500/40 bg-red-500/10 px-4 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-500/15 disabled:cursor-not-allowed disabled:opacity-60"
              :disabled="isSaving || isRetryingDerived"
              type="button"
              @click="onDelete"
            >
              删除章节
            </button>

            <button
              class="rounded-md border border-line bg-cream-deep px-4 py-2 text-xs font-semibold text-ink transition hover:bg-line"
              type="button"
              @click="backToReader"
            >
              返回阅读
            </button>
          </div>

          <div
            v-if="item"
            class="mt-4 flex flex-wrap items-center gap-2 text-[11px] text-muted"
          >
            <span class="rounded bg-cream-deep px-2 py-0.5">novel_id: {{ item.novel_id }}</span>
            <span class="rounded bg-cream-deep px-2 py-0.5">字数: {{ item.word_count }}</span>
            <span class="rounded bg-cream-deep px-2 py-0.5">更新: {{ new Date(item.updated_at).toLocaleString() }}</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
