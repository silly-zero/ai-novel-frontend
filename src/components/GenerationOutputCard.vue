<script setup lang="ts">
defineProps<{
  output: string
  generateStatus: string | null
  generateError: string | null
  persistedMessage: string | null
  savedChapterId: string | null
}>()

const emit = defineEmits<{ editSaved: [] }>()
</script>

<template>
  <div class="rounded-lg border border-line bg-paper p-6">
    <div class="text-sm font-semibold text-ink">
      生成输出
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
      :value="output"
      class="mt-4 min-h-80 w-full resize-y rounded-md border border-line bg-cream-deep px-3 py-2 text-sm text-ink outline-none"
      placeholder="这里会实时显示 SSE 输出"
      readonly
    />
    <div class="mt-2 text-[11px] text-muted">
      生成结果由后端直接保存；如需修改正文，请进入章节编辑页。
    </div>
    <div
      v-if="persistedMessage"
      class="mt-3 rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700"
    >
      {{ persistedMessage }}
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
