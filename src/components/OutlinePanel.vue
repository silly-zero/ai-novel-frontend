<script setup lang="ts">
import type { OutlinePhase } from '@/utils/api'

defineProps<{
  outlinePhases: OutlinePhase[]
  outlinePhasesError: string | null
  phaseSavingId: string | null
  phaseSaveMessage: string | null
  outlineDirty: boolean
  isOutlineSaving: boolean
  isGenerationActive: boolean
  novelLoading: boolean
  novelError: string | null
  outlineSaveMessage: string | null
  replanLoading: boolean
  replanError: string | null
  replanPreview: OutlinePhase[]
  legacyUnparsed: boolean
  previewLoading: boolean
  idea: string
  stylePrompt: string
  outline: string
  outlineStart: number | undefined
  outlineEnd: number | undefined
}>()

const emit = defineEmits<{
  saveOutline: []
  reloadNovel: []
  replanUnfinished: []
  applyReplanPreview: []
  savePhase: [phase: OutlinePhase]
  deletePhase: [phase: OutlinePhase]
  reorderPhase: [phase: OutlinePhase, direction: 'up' | 'down']
  extendOutline: []
  'update:idea': [value: string]
  'update:stylePrompt': [value: string]
  'update:outline': [value: string]
  'update:outlineStart': [value: number | undefined]
  'update:outlineEnd': [value: number | undefined]
}>()

function onIdeaInput(event: Event) {
  emit('update:idea', (event.target as HTMLTextAreaElement).value)
}

function onStylePromptInput(event: Event) {
  emit('update:stylePrompt', (event.target as HTMLTextAreaElement).value)
}

function onOutlineInput(event: Event) {
  emit('update:outline', (event.target as HTMLTextAreaElement).value)
}

function onStartInput(event: Event) {
  const raw = (event.target as HTMLInputElement).value
  emit('update:outlineStart', raw === '' ? undefined : Number(raw))
}

function onEndInput(event: Event) {
  const raw = (event.target as HTMLInputElement).value
  emit('update:outlineEnd', raw === '' ? undefined : Number(raw))
}
</script>

<template>
  <div class="mb-4 rounded-lg border border-line bg-paper p-6">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <div class="text-sm font-semibold text-ink">
          全书主线与情节阶段
        </div>
        <div class="mt-1 text-xs text-muted">
          建议先生成/编辑主线与情节阶段，再生成章节
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <span
          class="rounded border px-2 py-0.5 text-[11px]"
          :class="outlineDirty ? 'border-amber-500/40 bg-amber-500/10 text-amber-700' : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700'"
        >
          {{ outlineDirty ? '未保存' : '已保存' }}
        </span>
        <button
          class="rounded-md bg-accent px-3 py-2 text-xs font-semibold text-ink transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
          :disabled="isOutlineSaving || !outlineDirty || isGenerationActive"
          type="button"
          @click="emit('saveOutline')"
        >
          {{ isOutlineSaving ? '保存中...' : '保存大纲' }}
        </button>
        <button
          class="rounded-md border border-line bg-cream-deep px-3 py-2 text-xs font-semibold text-ink transition hover:bg-line disabled:cursor-not-allowed disabled:opacity-60"
          :disabled="novelLoading"
          type="button"
          @click="emit('reloadNovel')"
        >
          {{ novelLoading ? '加载中...' : '重新加载' }}
        </button>
      </div>
    </div>

    <div
      v-if="outlineSaveMessage"
      class="mt-3 text-[11px] text-muted"
    >
      {{ outlineSaveMessage }}
    </div>
    <div
      v-if="novelError"
      class="mt-2 text-[11px] text-red-600"
    >
      {{ novelError }}
    </div>

    <div class="mt-3 text-xs text-muted">
      阶段可独立编辑和保存。剧情发生变化时，使用“按当前剧情重规划”只生成未完成阶段，不会自动覆盖已冻结阶段。
    </div>
    <button
      class="mt-3 rounded-md border border-amber-400/60 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-700 transition hover:bg-amber-500/20 disabled:cursor-not-allowed disabled:opacity-60"
      :disabled="replanLoading || previewLoading || isGenerationActive || !outline.trim()"
      type="button"
      @click="emit('replanUnfinished')"
    >
      {{ replanLoading ? '重规划中...' : '按当前剧情重规划未完成阶段' }}
    </button>
    <div
      v-if="replanError"
      class="mt-3 rounded-md border border-red-400/20 bg-red-500/10 p-3 text-xs text-red-700"
    >
      {{ replanError }}
    </div>
    <div
      v-if="replanPreview.length"
      class="mt-3 rounded-md border border-amber-400/20 bg-amber-500/10 p-3"
    >
      <div class="text-xs font-semibold text-amber-700">
        后续阶段候选（仅预览，尚未保存）
      </div>
      <button
        class="mt-3 rounded border border-amber-300/60 px-2 py-1 text-[10px] font-semibold text-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
        type="button"
        @click="emit('applyReplanPreview')"
      >
        将候选加入编辑列表
      </button>
      <div
        v-for="phase in replanPreview"
        :key="phase.id"
        class="mt-2 text-xs text-amber-700"
      >
        <div class="font-semibold">
          阶段 {{ phase.ordinal }} · {{ phase.title }}
        </div>
        <div class="mt-1">
          {{ phase.goal }}
        </div>
        <div class="mt-1 text-amber-700">
          {{ phase.events.join('；') }}
        </div>
      </div>
    </div>
    <div
      v-if="outlinePhasesError"
      class="mt-3 rounded-md border border-red-400/20 bg-red-500/10 p-3 text-xs text-red-700"
    >
      {{ outlinePhasesError }}
    </div>
    <div
      v-if="phaseSaveMessage"
      class="mt-3 rounded-md border border-accent-soft bg-accent-soft p-3 text-xs text-accent-ink"
    >
      {{ phaseSaveMessage }}
    </div>
    <div
      v-if="legacyUnparsed"
      class="mt-3 rounded-md border border-amber-400/20 bg-amber-500/10 p-3 text-xs text-amber-700"
    >
      当前大纲为旧版自由格式文本，无法拆分为独立阶段。请先在下方「兼容文本视图」中整理成标准阶段格式（每段以「阶段N｜标题」开头），或直接清空后重新规划。
    </div>
    <div
      v-if="outlinePhases.length"
      class="mt-4 space-y-3"
    >
      <div class="text-xs font-semibold text-ink-soft">
        独立阶段大纲
      </div>
      <div
        v-for="phase in outlinePhases"
        :key="phase.id"
        class="rounded-md border border-line bg-cream-deep p-3"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="text-xs font-semibold text-ink">
            阶段 {{ phase.ordinal }} · {{ phase.title }}
          </div>
          <div class="flex items-center gap-2">
            <span class="rounded border border-line-strong px-2 py-0.5 text-[10px] text-muted">
              {{ phase.status }} · v{{ phase.version }}
            </span>
            <button
              class="rounded border border-line px-1.5 py-1 text-[10px] font-semibold text-ink-soft disabled:cursor-not-allowed disabled:opacity-50"
              :disabled="phaseSavingId !== null || isGenerationActive || phase.status === 'frozen' || outlinePhases.indexOf(phase) === 0"
              type="button"
              title="上移阶段"
              @click="emit('reorderPhase', phase, 'up')"
            >
              ↑
            </button>
            <button
              class="rounded border border-line px-1.5 py-1 text-[10px] font-semibold text-ink-soft disabled:cursor-not-allowed disabled:opacity-50"
              :disabled="phaseSavingId !== null || isGenerationActive || phase.status === 'frozen' || outlinePhases.indexOf(phase) === outlinePhases.length - 1"
              type="button"
              title="下移阶段"
              @click="emit('reorderPhase', phase, 'down')"
            >
              ↓
            </button>
            <button
              class="rounded border border-accent px-2 py-1 text-[10px] font-semibold text-accent-ink disabled:cursor-not-allowed disabled:opacity-50"
              :disabled="phaseSavingId !== null || phase.status === 'frozen'"
              type="button"
              @click="emit('savePhase', phase)"
            >
              {{ phaseSavingId === phase.id ? '保存中...' : '保存阶段' }}
            </button>
            <button
              class="rounded border border-red-500/40 px-2 py-1 text-[10px] font-semibold text-red-700 disabled:cursor-not-allowed disabled:opacity-50"
              :disabled="phaseSavingId !== null || phase.status === 'frozen' || isGenerationActive"
              type="button"
              @click="emit('deletePhase', phase)"
            >
              删除
            </button>
          </div>
        </div>
        <input
          v-model="phase.title"
          class="mt-2 w-full rounded border border-line bg-cream-deep px-2 py-1.5 text-xs text-ink disabled:opacity-60"
          :disabled="phase.status === 'frozen'"
        >
        <textarea
          v-model="phase.goal"
          class="mt-2 min-h-16 w-full rounded border border-line bg-cream-deep px-2 py-1.5 text-xs text-ink disabled:opacity-60"
          :disabled="phase.status === 'frozen'"
          placeholder="阶段目标"
        />
        <div
          v-for="(event, eventIndex) in phase.events"
          :key="`${phase.id}-${eventIndex}`"
          class="mt-2 flex gap-2"
        >
          <span class="pt-1 text-[11px] text-muted">{{ eventIndex + 1 }}.</span>
          <input
            v-model="phase.events[eventIndex]"
            class="w-full rounded border border-line bg-cream-deep px-2 py-1.5 text-xs text-ink disabled:opacity-60"
            :disabled="phase.status === 'frozen'"
          >
        </div>
        <div class="mt-2 grid gap-2 md:grid-cols-2">
          <input
            v-model="phase.causal_hook"
            class="rounded border border-line bg-cream-deep px-2 py-1.5 text-xs text-ink disabled:opacity-60"
            :disabled="phase.status === 'frozen'"
            placeholder="因果牵引"
          >
          <input
            v-model="phase.end_state"
            class="rounded border border-line bg-cream-deep px-2 py-1.5 text-xs text-ink disabled:opacity-60"
            :disabled="phase.status === 'frozen'"
            placeholder="阶段终点"
          >
        </div>
      </div>
    </div>

    <div class="mt-4 grid gap-4 lg:grid-cols-2">
      <div>
        <div class="text-xs font-semibold text-ink-soft">
          Idea（小说核心设定）
        </div>
        <textarea
          :value="idea"
          class="mt-2 min-h-28 w-full resize-y rounded-md border border-line bg-cream-deep px-3 py-2 text-sm text-ink outline-none focus:border-accent"
          placeholder="一句话或一段话描述故事核心设定"
          @input="onIdeaInput"
        />
        <div class="mt-3">
          <div class="text-xs font-semibold text-ink-soft">
            全书文风设定（可选，自动附加到每次生成的作者指令）
          </div>
          <textarea
            :value="stylePrompt"
            class="mt-2 min-h-16 w-full resize-y rounded-md border border-line bg-cream-deep px-3 py-2 text-sm text-ink outline-none focus:border-accent"
            placeholder="例如：第三人称，冷峻克制，少心理描写，对话简洁"
            @input="onStylePromptInput"
          />
        </div>
        <div class="mt-3 flex items-center gap-2">
          <span class="text-xs text-muted">参考章节范围（可选）：</span>
          <div class="flex items-center gap-1 text-xs">
            <span class="text-muted">第</span>
            <input
              :value="outlineStart ?? ''"
              type="number"
              min="1"
              class="w-14 rounded border border-line bg-cream-deep px-1 py-1 text-center text-ink outline-none focus:border-accent"
              @input="onStartInput"
            >
            <span class="text-muted">到</span>
            <input
              :value="outlineEnd ?? ''"
              type="number"
              min="1"
              class="w-14 rounded border border-line bg-cream-deep px-1 py-1 text-center text-ink outline-none focus:border-accent"
              @input="onEndInput"
            >
            <span class="text-muted">章（只用于估计阶段跨度，不要求一章一个事件）</span>
          </div>
          <button
            class="rounded-md border border-accent bg-accent-soft px-3 py-2 text-xs font-semibold text-accent-ink transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
            :disabled="previewLoading || isOutlineSaving"
            type="button"
            @click="emit('extendOutline')"
          >
            {{ previewLoading ? '生成中...' : '生成/续写大纲' }}
          </button>
        </div>
      </div>

      <div>
        <div class="text-xs font-semibold text-ink-soft">
          Full Outline（兼容文本视图）
        </div>
        <textarea
          :value="outline"
          class="mt-2 min-h-64 w-full resize-y rounded-md border border-line bg-cream-deep px-3 py-2 text-sm text-ink outline-none focus:border-accent disabled:cursor-not-allowed disabled:opacity-60"
          :disabled="outlinePhases.length > 0"
          :placeholder="outlinePhases.length > 0 ? '已启用独立阶段大纲，此文本视图只读（由上方阶段生成）' : '旧版兼容文本；新阶段请优先在上方阶段卡片中编辑'"
          @input="onOutlineInput"
        />
      </div>
    </div>
  </div>
</template>
