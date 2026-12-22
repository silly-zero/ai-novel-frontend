<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronDown } from 'lucide-vue-next'
import NovelListItem from '@/components/NovelListItem.vue'
import TopNav from '@/components/TopNav.vue'
import { useNovels } from '@/composables/useNovels'

const { items, isLoading, errorMessage, deletingId, refresh, remove } = useNovels()

const searchQuery = ref('')
type SortKey = 'updated_desc' | 'created_desc' | 'title_asc'
const sortKey = ref<SortKey>('updated_desc')
const sortOptions: { value: SortKey; label: string }[] = [
  { value: 'updated_desc', label: '最近更新' },
  { value: 'created_desc', label: '最新创建' },
  { value: 'title_asc', label: '按标题' },
]

// 列表搜索与排序在前端完成：单人本地小说数量有限，无需额外的后端接口。
const visibleItems = computed(() => {
  const keyword = searchQuery.value.trim().toLowerCase()
  const filtered = keyword
    ? items.value.filter((item) => {
        const haystack = [item.title, item.description ?? '', ...(item.tags ?? [])].join(' ').toLowerCase()
        return haystack.includes(keyword)
      })
    : items.value
  const sorted = [...filtered]
  sorted.sort((left, right) => {
    switch (sortKey.value) {
      case 'created_desc':
        return new Date(right.created_at).getTime() - new Date(left.created_at).getTime()
      case 'title_asc':
        return left.title.localeCompare(right.title, 'zh-Hans-CN')
      default:
        return new Date(right.updated_at).getTime() - new Date(left.updated_at).getTime()
    }
  })
  return sorted
})
</script>

<template>
  <div class="min-h-screen bg-cream">
    <TopNav
      title="AI Novel Studio"
      right-label="刷新列表"
      :right-loading="isLoading"
      @right-click="refresh"
    />

    <div class="mx-auto max-w-6xl px-4 py-6">
      <div class="mb-4 flex items-end justify-between gap-4">
        <div>
          <div class="text-base font-semibold text-ink">
            小说列表
          </div>
          <div class="mt-1 text-xs text-muted">
            展示后端返回的全部小说
          </div>
        </div>
        <div class="flex items-center gap-3">
          <router-link
            class="inline-flex items-center justify-center rounded-md bg-accent px-3 py-2 text-xs font-semibold text-ink transition hover:bg-accent-hover"
            :to="{ name: 'novel-new' }"
          >
            新建小说
          </router-link>
          <div class="text-xs text-muted">
            共 {{ items.length }} 本
          </div>
        </div>
      </div>

      <div
        v-if="items.length > 0"
        class="mb-4 flex flex-wrap items-center gap-2"
      >
        <input
          v-model="searchQuery"
          class="min-w-48 flex-1 rounded-md border border-line bg-paper px-3 py-2 text-xs text-ink outline-none focus:border-accent"
          type="search"
          placeholder="搜索标题、简介或标签"
          aria-label="搜索小说"
        >
        <div class="relative">
          <select
            v-model="sortKey"
            class="w-full appearance-none rounded-md border border-line bg-paper py-2 pl-3 pr-8 text-xs text-ink outline-none focus:border-accent"
            aria-label="排序方式"
          >
            <option
              v-for="option in sortOptions"
              :key="option.value"
              :value="option.value"
            >
              {{ option.label }}
            </option>
          </select>
          <ChevronDown
            class="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted"
            aria-hidden="true"
          />
        </div>
        <div
          v-if="searchQuery.trim()"
          class="text-xs text-muted"
        >
          匹配 {{ visibleItems.length }} 本
        </div>
      </div>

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
        class="space-y-3"
      >
        <div
          v-for="i in 5"
          :key="i"
          class="animate-pulse rounded-lg border border-line bg-paper p-4"
        >
          <div class="h-4 w-56 rounded bg-cream-deep" />
          <div class="mt-3 h-3 w-80 rounded bg-cream-deep" />
          <div class="mt-2 h-3 w-64 rounded bg-cream-deep" />
        </div>
      </div>

      <div
        v-else-if="items.length === 0"
        class="rounded-lg border border-line bg-paper p-6"
      >
        <div class="text-sm font-semibold text-ink">
          暂无小说
        </div>
        <div class="mt-1 text-xs text-muted">
          当前数据库里还没有小说记录。
        </div>
      </div>

      <div
        v-else-if="visibleItems.length === 0"
        class="rounded-lg border border-line bg-paper p-6"
      >
        <div class="text-sm font-semibold text-ink">
          没有匹配的小说
        </div>
        <div class="mt-1 text-xs text-muted">
          换个关键词试试。
        </div>
      </div>

      <div
        v-else
        class="space-y-3"
      >
        <NovelListItem
          v-for="n in visibleItems"
          :key="n.id"
          :item="n"
          :deleting="deletingId === n.id"
          @remove="remove(n.id)"
        />
      </div>
    </div>
  </div>
</template>
