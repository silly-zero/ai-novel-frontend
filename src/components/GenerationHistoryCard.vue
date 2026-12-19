<script setup lang="ts">
import type { GenerationHistoryItem } from '@/utils/api'

defineProps<{
  items: GenerationHistoryItem[]
  loading?: boolean
  error?: string | null
}>()

const kindLabels: Record<string, string> = {
  chapter: '单章',
  event: '连续批次',
  revision: '局部改写',
}

function kindLabel(kind: string): string {
  return kindLabels[kind] ?? kind
}

function statusClass(status: string): string {
  switch (status) {
    case 'success':
      return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700'
    case 'cancelled':
      return 'border-line bg-cream-deep text-muted'
    default:
      return 'border-red-500/30 bg-red-500/10 text-red-700'
  }
}
</script>

<template>
  <div class="rounded-lg border border-line bg-paper p-4">
    <div class="flex items-center justify-between gap-2">
      <div class="text-sm font-semibold text-ink">
        最近生成记录
      </div>
      <div
        v-if="loading"
        class="text-[11px] text-muted"
      >
        加载中...
      </div>
    </div>
    <div
      v-if="error"
      class="mt-2 text-[11px] text-red-600"
    >
      {{ error }}
    </div>
    <div
      v-else-if="!loading && !items.length"
      class="mt-2 text-[11px] text-muted"
    >
      暂无生成记录。
    </div>
    <div
      v-else
      class="mt-2 space-y-2"
    >
      <div
        v-for="item in items"
        :key="item.id"
        class="rounded-md border border-line bg-cream-deep px-3 py-2 text-[11px]"
      >
        <div class="flex flex-wrap items-center gap-2">
          <span
            class="rounded border px-1.5 py-0.5 font-semibold"
            :class="statusClass(item.status)"
          >
            {{ item.status === 'success' ? '成功' : item.status === 'cancelled' ? '已取消' : '失败' }}
          </span>
          <span class="text-ink-soft">{{ kindLabel(item.kind) }}</span>
          <span
            v-if="item.total_tokens"
            class="text-muted"
          >{{ item.total_tokens.toLocaleString() }} tokens</span>
          <span class="ml-auto text-muted">{{ new Date(item.created_at).toLocaleString() }}</span>
        </div>
        <div
          v-if="item.message"
          class="mt-1 break-words text-muted"
        >
          {{ item.message }}
        </div>
        <div
          v-if="item.error_code"
          class="mt-1 text-red-600"
        >
          错误码：{{ item.error_code }}
        </div>
      </div>
    </div>
  </div>
</template>
