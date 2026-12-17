<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import type { DerivedStatus, GenerationTokenUsage } from '@/utils/api'
import { derivedStatusClass } from '@/utils/derivedState'

const props = defineProps<{
  output: string
  generateStatus: string | null
  generateError: string | null
  persistedMessage: string | null
  savedChapterId: string | null
  usage?: GenerationTokenUsage | null
  derivedLabel?: string
  derivedStatus?: DerivedStatus
}>()

const emit = defineEmits<{ editSaved: [] }>()

// 自动跟随底部：生成过程中正文持续变长时，默认把滚动条保持在最底部。
// 用户主动向上翻看时暂停跟随，并在底部给出“回到底部”按钮；重新滚动到底部后恢复跟随。
const outputRef = ref<HTMLTextAreaElement | null>(null)
const followBottom = ref(true)
const showJumpToBottom = ref(false)
const FOLLOW_THRESHOLD_PX = 24

function isAtBottom(el: HTMLTextAreaElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= FOLLOW_THRESHOLD_PX
}

function scrollToBottom() {
  const el = outputRef.value
  if (!el) return
  el.scrollTop = el.scrollHeight
}

function onScroll() {
  const el = outputRef.value
  if (!el) return
  if (isAtBottom(el)) {
    followBottom.value = true
    showJumpToBottom.value = false
  } else {
    followBottom.value = false
    showJumpToBottom.value = true
  }
}

function jumpToBottom() {
  followBottom.value = true
  showJumpToBottom.value = false
  scrollToBottom()
}

watch(
  () => props.output,
  async (value, previous) => {
    // 输出被清空（新一轮生成 / 重写）时恢复跟随，避免停留在旧位置。
    if (previous && value.length < previous.length && value.length <= 1) {
      followBottom.value = true
      showJumpToBottom.value = false
    }
    await nextTick()
    if (followBottom.value) scrollToBottom()
  },
)
</script>

<template>
  <div class="rounded-lg border border-line bg-paper p-6">
    <div class="flex items-center justify-between gap-2">
      <div class="text-sm font-semibold text-ink">
        生成输出
      </div>
      <div class="flex items-center gap-2 text-[11px]">
        <span
          class="rounded border px-1.5 py-0.5"
          :class="followBottom ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700' : 'border-line bg-cream-deep text-muted'"
        >
          {{ followBottom ? '自动跟随' : '已暂停跟随' }}
        </span>
        <button
          v-if="showJumpToBottom"
          class="rounded border border-accent bg-accent-soft px-2 py-0.5 font-semibold text-accent-ink transition hover:bg-accent-hover"
          type="button"
          @click="jumpToBottom"
        >
          回到底部
        </button>
      </div>
    </div>

    <div
      v-if="generateStatus"
      class="mt-2 text-xs text-muted"
    >
      {{ generateStatus }}
    </div>
    <div
      v-if="generateError"
      class="mt-3 rounded-md border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-700"
    >
      {{ generateError }}
    </div>

    <textarea
      ref="outputRef"
      :value="output"
      class="mt-4 min-h-80 w-full resize-y rounded-md border border-line bg-cream-deep px-3 py-2 text-sm text-ink outline-none"
      placeholder="这里会实时显示 SSE 输出"
      readonly
      @scroll="onScroll"
    />
    <div class="mt-2 text-[11px] text-muted">
      生成结果由后端直接保存；如需修改正文，请进入章节编辑页。
    </div>
    <div
      v-if="usage"
      class="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-muted"
    >
      <span class="rounded bg-cream-deep px-2 py-0.5">输入 {{ usage.prompt_tokens }} tokens</span>
      <span class="rounded bg-cream-deep px-2 py-0.5">输出 {{ usage.completion_tokens }} tokens</span>
      <span class="rounded bg-cream-deep px-2 py-0.5">合计 {{ usage.total_tokens }} tokens</span>
    </div>
    <div
      v-if="persistedMessage"
      class="mt-3 rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700"
    >
      {{ persistedMessage }}
    </div>
    <div
      v-if="derivedLabel"
      class="mt-2 inline-flex items-center rounded border px-2 py-0.5 text-[11px]"
      :class="derivedStatus ? derivedStatusClass(derivedStatus) : 'border-line bg-cream-deep text-muted'"
    >
      {{ derivedLabel }}
    </div>
    <button
      v-if="savedChapterId"
      class="mt-3 rounded-md border border-line bg-cream-deep px-3 py-2 text-xs font-semibold text-ink transition hover:bg-line"
      type="button"
      @click="emit('editSaved')"
    >
      去编辑已保存章节
    </button>
  </div>
</template>
