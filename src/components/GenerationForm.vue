<script setup lang="ts">
import type { ChapterItem } from '@/utils/api'
import type { GenerationTargetMode } from '@/utils/generationTarget'
import type { GenerationUIState } from '@/utils/generationState'
import { formatChapterTitle } from '@/utils/chapterTitle'

type PacingPreset = 'normal' | 'slow-burn' | 'cliffhanger'
type EventChapterCount = 0 | 2 | 3

defineProps<{
  novelId: string
  chapterIndex: number
  chapterIndexTouched: boolean
  pacingPreset: PacingPreset
  eventChapterCount: EventChapterCount
  editorNotes: string
  manualContext: string
  saveTargetMode: GenerationTargetMode
  saveChapters: ChapterItem[]
  saveChaptersLoading: boolean
  saveChaptersError: string | null
  selectedChapterId: string
  previewLoading: boolean
  isGenerationActive: boolean
  isOutlineSaving: boolean
  generationState: GenerationUIState
}>()

const emit = defineEmits<{
  'update:chapterIndex': [value: number]
  'update:chapterIndexTouched': [value: boolean]
  'update:pacingPreset': [value: PacingPreset]
  'update:eventChapterCount': [value: EventChapterCount]
  'update:editorNotes': [value: string]
  'update:manualContext': [value: string]
  'update:saveTargetMode': [value: GenerationTargetMode]
  'update:selectedChapterId': [value: string]
  loadSaveChapters: []
  preview: []
  generate: []
  stop: []
  clearOutput: []
}>()

const pacingOptions: { value: PacingPreset; label: string }[] = [
  { value: 'slow-burn', label: '慢推进（推荐）' },
  { value: 'cliffhanger', label: '强悬念结尾' },
  { value: 'normal', label: '普通' },
]

const eventOptions: { value: EventChapterCount; label: string }[] = [
  { value: 0, label: '单章生成' },
  { value: 2, label: '连续2章' },
  { value: 3, label: '连续3章' },
]

const saveTargetOptions: { value: GenerationTargetMode; label: string }[] = [
  { value: 'byIndex', label: '按章节序号' },
  { value: 'existing', label: '覆盖已有章节' },
  { value: 'new', label: '新建下一章' },
]

function onChapterIndexInput(event: Event) {
  const raw = (event.target as HTMLInputElement).value
  emit('update:chapterIndex', raw === '' ? 1 : Number(raw))
  emit('update:chapterIndexTouched', true)
}

function onEditorNotesInput(event: Event) {
  emit('update:editorNotes', (event.target as HTMLTextAreaElement).value)
}

function onManualContextInput(event: Event) {
  emit('update:manualContext', (event.target as HTMLTextAreaElement).value)
}

function onSelectedChapterChange(event: Event) {
  emit('update:selectedChapterId', (event.target as HTMLSelectElement).value)
}
</script>

<template>
  <div class="rounded-lg border border-line bg-paper p-6">
    <div class="text-sm font-semibold text-ink">
      输入
    </div>

    <div class="mt-4 flex flex-wrap items-end gap-3">
      <div class="w-32">
        <div class="text-xs font-semibold text-ink-soft">
          章节序号
        </div>
        <input
          :value="chapterIndex"
          class="mt-2 w-full rounded-md border border-line bg-cream-deep px-3 py-2 text-sm text-ink outline-none focus:border-accent disabled:cursor-not-allowed disabled:opacity-60"
          type="number"
          min="1"
          :disabled="isGenerationActive"
          @input="onChapterIndexInput"
        >
      </div>

      <div class="flex flex-wrap gap-2">
        <router-link
          class="inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-md border border-line bg-cream-deep px-3 py-2 text-xs font-semibold text-ink transition hover:bg-line"
          :to="{ name: 'novel-reader', params: { novelId } }"
        >
          阅读整本
        </router-link>
        <router-link
          class="inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-md border border-line bg-cream-deep px-3 py-2 text-xs font-semibold text-ink transition hover:bg-line"
          :to="{ name: 'codex', params: { novelId } }"
        >
          设定集
        </router-link>
        <router-link
          class="inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-md border border-line bg-cream-deep px-3 py-2 text-xs font-semibold text-ink transition hover:bg-line"
          :to="{ name: 'home' }"
        >
          返回列表
        </router-link>
      </div>
    </div>

    <div class="mt-4">
      <div class="text-xs font-semibold text-ink-soft">
        本章推进节奏
      </div>
      <div class="mt-2 flex flex-wrap gap-2">
        <button
          v-for="option in pacingOptions"
          :key="option.value"
          class="rounded-md border px-3 py-1.5 text-xs font-semibold transition"
          :class="pacingPreset === option.value ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line bg-cream-deep text-ink-soft hover:bg-line'"
          type="button"
          @click="emit('update:pacingPreset', option.value)"
        >
          {{ option.label }}
        </button>
      </div>
    </div>

    <div class="mt-4">
      <div class="text-xs font-semibold text-ink-soft">
        生成方式
      </div>
      <div class="mt-2 flex flex-wrap gap-2">
        <button
          v-for="option in eventOptions"
          :key="option.value"
          class="rounded-md border px-3 py-1.5 text-xs font-semibold transition"
          :class="eventChapterCount === option.value ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line bg-cream-deep text-ink-soft hover:bg-line'"
          :disabled="isGenerationActive"
          type="button"
          @click="emit('update:eventChapterCount', option.value)"
        >
          {{ option.value ? `预计连续 ${option.value} 章` : option.label }}
        </button>
      </div>
      <div class="mt-2 text-[11px] text-muted">
        连续模式是一次写作批次：从指定章节连续推进，预计生成 2/3 章。章数只是窗口参考，不保证事件在本批次结束；事件未完时下一批会从最后现场继续，不会为了凑章数压缩过渡。
      </div>
    </div>

    <div class="mt-4">
      <div class="text-xs font-semibold text-ink-soft">
        编辑备注（可选）
      </div>
      <textarea
        :value="editorNotes"
        class="mt-2 min-h-20 w-full resize-y rounded-md border border-line bg-cream-deep px-3 py-2 text-sm text-ink outline-none focus:border-accent"
        placeholder="例如：语气更克制、节奏更快、减少旁白"
        @input="onEditorNotesInput"
      />
    </div>

    <div class="mt-4">
      <div class="text-xs font-semibold text-ink-soft">
        手工上下文（可选）
      </div>
      <textarea
        :value="manualContext"
        class="mt-2 min-h-20 w-full resize-y rounded-md border border-line bg-cream-deep px-3 py-2 text-sm text-ink outline-none focus:border-accent"
        placeholder="例如：上一章关键剧情、人物关系补充"
        @input="onManualContextInput"
      />
    </div>

    <div class="mt-4 rounded-md border border-line bg-cream-deep p-4">
      <div class="text-xs font-semibold text-ink-soft">
        生成并保存到
      </div>
      <div class="mt-2 flex flex-wrap gap-2">
        <button
          v-for="option in saveTargetOptions"
          :key="option.value"
          class="rounded-md border px-3 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-60"
          :class="saveTargetMode === option.value ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line bg-cream-deep text-ink-soft hover:bg-line'"
          :disabled="isGenerationActive"
          type="button"
          @click="emit('update:saveTargetMode', option.value)"
        >
          {{ option.label }}
        </button>
      </div>
      <div
        v-if="saveTargetMode === 'byIndex'"
        class="mt-2 text-[11px] text-muted"
      >
        使用上方章节序号；已存在时覆盖同一章节，不存在时创建。
      </div>
      <div
        v-else-if="saveTargetMode === 'existing'"
        class="mt-3 flex flex-wrap items-center gap-2"
      >
        <select
          :value="selectedChapterId"
          class="w-full rounded-md border border-line bg-cream-deep px-3 py-2 text-sm text-ink outline-none focus:border-accent md:w-auto"
          :disabled="saveChaptersLoading || isGenerationActive"
          @change="onSelectedChapterChange"
        >
          <option value="">
            请选择章节
          </option>
          <option
            v-for="c in saveChapters"
            :key="c.id"
            :value="c.id"
          >
            {{ formatChapterTitle(c.order, c.title) }}
          </option>
        </select>
        <button
          class="rounded-md border border-line bg-cream-deep px-3 py-2 text-xs font-semibold text-ink transition hover:bg-line disabled:cursor-not-allowed disabled:opacity-60"
          :disabled="saveChaptersLoading || isGenerationActive"
          type="button"
          @click="emit('loadSaveChapters')"
        >
          {{ saveChaptersLoading ? '加载中...' : '刷新章节' }}
        </button>
      </div>
      <div
        v-else
        class="mt-2 text-[11px] text-muted"
      >
        自动使用当前最大章节序号加一。
      </div>
      <div
        v-if="saveChaptersError"
        class="mt-2 text-[11px] text-red-600"
      >
        {{ saveChaptersError }}
      </div>
    </div>

    <div class="mt-5 flex flex-wrap items-center gap-3">
      <button
        class="inline-flex items-center justify-center rounded-md border border-line bg-cream-deep px-4 py-2 text-xs font-semibold text-ink transition hover:bg-line disabled:cursor-not-allowed disabled:opacity-60"
        :disabled="previewLoading"
        type="button"
        @click="emit('preview')"
      >
        {{ previewLoading ? '预览中...' : '预览上下文' }}
      </button>

      <button
        class="inline-flex items-center justify-center rounded-md bg-accent px-4 py-2 text-xs font-semibold text-ink transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
        :disabled="isGenerationActive || isOutlineSaving"
        type="button"
        @click="emit('generate')"
      >
        {{ isGenerationActive ? (generationState === 'cancelling' ? '正在取消...' : '生成中...') : '开始生成章节' }}
      </button>

      <button
        class="inline-flex items-center justify-center rounded-md border border-red-500/40 bg-red-500/10 px-4 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-500/15 disabled:cursor-not-allowed disabled:opacity-60"
        :disabled="generationState !== 'running'"
        type="button"
        @click="emit('stop')"
      >
        {{ generationState === 'cancelling' ? '正在取消...' : '停止' }}
      </button>

      <button
        class="inline-flex items-center justify-center rounded-md border border-line bg-cream-deep px-4 py-2 text-xs font-semibold text-ink transition hover:bg-line disabled:cursor-not-allowed disabled:opacity-60"
        :disabled="isGenerationActive"
        type="button"
        @click="emit('clearOutput')"
      >
        清空输出
      </button>
    </div>
  </div>
</template>
