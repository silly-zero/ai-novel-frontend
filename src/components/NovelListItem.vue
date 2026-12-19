<script setup lang="ts">
import { BookOpen, ChevronRight, Trash2 } from 'lucide-vue-next'
import type { NovelSummary } from '@/utils/api'
import { confirmAction } from '@/utils/confirm'

const props = defineProps<{ item: NovelSummary; deleting?: boolean }>()
const emit = defineEmits<{ remove: [] }>()

async function requestRemove() {
  if (props.deleting) return
  const ok = await confirmAction({
    title: '删除小说',
    message: `确认删除小说「${props.item.title}」？`,
    detail: '删除后不可恢复，包含全部章节与派生数据。',
    tone: 'danger',
  })
  if (!ok) return
  emit('remove')
}
</script>

<template>
  <div
    class="flex items-start justify-between gap-4 rounded-lg border border-line bg-paper p-4 transition hover:border-line-strong hover:bg-paper-soft"
  >
    <div class="min-w-0 flex-1">
      <div class="flex items-center gap-2">
        <BookOpen class="h-4 w-4 text-accent-ink" />
        <div class="truncate text-sm font-semibold text-ink">
          {{ item.title }}
        </div>
      </div>
      <div
        v-if="item.description"
        class="mt-1 line-clamp-2 text-xs text-muted"
      >
        {{ item.description }}
      </div>
      <div class="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-muted">
        <span class="rounded bg-cream-deep px-2 py-0.5">ID: {{ item.id }}</span>
        <span class="rounded bg-cream-deep px-2 py-0.5">{{ item.status }}</span>
        <span
          v-if="item.total_tokens"
          class="rounded bg-cream-deep px-2 py-0.5"
        >累计 {{ item.total_tokens.toLocaleString() }} tokens</span>
        <span class="rounded bg-cream-deep px-2 py-0.5">更新: {{ new Date(item.updated_at).toLocaleString() }}</span>
      </div>
      <div
        v-if="item.tags?.length"
        class="mt-2 flex flex-wrap gap-2"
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

    <div class="flex shrink-0 flex-col gap-2">
      <router-link
        class="inline-flex items-center justify-center rounded-md border border-line bg-cream-deep px-3 py-2 text-xs font-semibold text-ink transition hover:bg-line"
        :to="{ name: 'novel-reader', params: { novelId: item.id } }"
      >
        阅读整本
      </router-link>
      <router-link
        class="inline-flex items-center justify-center gap-1 rounded-md bg-accent px-3 py-2 text-xs font-semibold text-ink transition hover:bg-accent-hover"
        :to="{ name: 'workbench', params: { novelId: item.id } }"
      >
        进入创作
        <ChevronRight class="h-4 w-4" />
      </router-link>
      <button
        class="inline-flex items-center justify-center gap-1 rounded-md border border-red-500/40 px-3 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-50"
        type="button"
        :disabled="deleting"
        @click="requestRemove"
      >
        <Trash2 class="h-3.5 w-3.5" />
        {{ deleting ? '删除中…' : '删除' }}
      </button>
    </div>
  </div>
</template>
