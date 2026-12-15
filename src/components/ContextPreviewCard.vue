<script setup lang="ts">
import type { GenerationContextMeta, PreviewContextResponse } from '@/utils/api'

// preview 是双向绑定：Full Outline 文本框直接编辑父组件状态。
const preview = defineModel<PreviewContextResponse | null>('preview', { required: true })

defineProps<{
  meta: GenerationContextMeta | null
  previewLoading: boolean
  previewStatus: string | null
  previewError: string | null
  isGenerationActive: boolean
  isOutlineSaving: boolean
  outlineSaveMessage: string | null
  // readOnly 为 true 时表示当前展示的是生成时实际使用的上下文快照，
  // 不允许编辑或保存，避免误覆盖大纲。
  readOnly?: boolean
}>()

const emit = defineEmits<{ saveOutline: [] }>()
</script>

<template>
  <div class="rounded-lg border border-line bg-paper p-6">
    <div class="text-sm font-semibold text-ink">
      上下文预览
    </div>

    <div
      v-if="meta && isGenerationActive"
      class="mt-3 rounded-md border border-accent bg-accent-soft p-3 text-xs text-accent-ink"
    >
      <div class="font-semibold">
        连续批次进行中
      </div>
      <div class="mt-1 text-[11px]">
        <span v-if="meta.chapter_count">预计 {{ meta.chapter_count }} 章写作窗口</span>
        <span v-if="meta.chapter_count"> · </span>
        <span>当前推进至第 {{ meta.chapter_index }} 章</span>
      </div>
    </div>

    <div
      v-if="previewStatus"
      class="mt-3 rounded-md border border-accent-soft bg-accent-soft p-3 text-xs text-accent-ink"
    >
      {{ previewStatus }}
    </div>
    <div
      v-if="previewError"
      class="mt-3 rounded-md border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-700"
    >
      {{ previewError }}
    </div>

    <div
      v-else-if="!preview && !previewLoading"
      class="mt-3 text-xs text-muted"
    >
      点击“预览上下文”生成场景卡与共创上下文。
    </div>

    <div
      v-else-if="preview"
      class="mt-4 space-y-4"
    >
      <div
        v-if="meta"
        class="rounded-md border border-line bg-cream-deep p-3"
      >
        <div class="text-xs font-semibold text-ink-soft">
          生成上下文摘要
        </div>
        <div class="mt-2 grid gap-2 text-[11px] text-muted sm:grid-cols-3">
          <span>连续批次起始：第 {{ meta.chapter_index }} 章</span>
          <span>预计生成 {{ meta.chapter_count }} 章写作窗口</span>
          <span>上下文 {{ meta.context_stats?.context_lines ?? 0 }} 行 / 场景卡 {{ meta.context_stats?.scene_card_lines ?? 0 }} 行</span>
        </div>
      </div>

      <div>
        <div class="text-xs font-semibold text-ink-soft">
          Full Outline
        </div>
        <textarea
          v-model="preview.full_outline"
          class="mt-2 min-h-32 w-full resize-y rounded-md border border-line bg-cream-deep px-3 py-2 text-sm text-ink outline-none focus:border-accent"
          :readonly="readOnly"
        />
        <div
          v-if="!readOnly"
          class="mt-2 flex items-center gap-2"
        >
          <button
            class="rounded-md border border-accent bg-accent-soft px-3 py-1.5 text-[11px] font-semibold text-accent-ink transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
            :disabled="isOutlineSaving || isGenerationActive"
            type="button"
            @click="emit('saveOutline')"
          >
            {{ isOutlineSaving ? '保存中...' : '将此大纲保存到小说' }}
          </button>
          <span
            v-if="outlineSaveMessage"
            class="text-[11px] text-emerald-700"
          >{{ outlineSaveMessage }}</span>
        </div>
      </div>

      <div>
        <div class="text-xs font-semibold text-ink-soft">
          Scene Card
        </div>
        <textarea
          :value="preview.scene_card"
          class="mt-2 min-h-40 w-full resize-y rounded-md border border-line bg-cream-deep px-3 py-2 text-sm text-ink outline-none focus:border-accent"
          readonly
        />
      </div>

      <div>
        <div class="text-xs font-semibold text-ink-soft">
          Context
        </div>
        <textarea
          :value="preview.context"
          class="mt-2 min-h-56 w-full resize-y rounded-md border border-line bg-cream-deep px-3 py-2 text-sm text-ink outline-none focus:border-accent"
          readonly
        />
      </div>
    </div>
  </div>
</template>
