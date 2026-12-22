<script setup lang="ts">
import { computed } from 'vue'
import { Moon, RefreshCcw, Sun } from 'lucide-vue-next'
import { useTheme } from '@/composables/useTheme'

type Props = {
  title: string
  rightLabel?: string
  rightDisabled?: boolean
  rightLoading?: boolean
}

const props = defineProps<Props>()

const { isDark, toggleTheme } = useTheme()

const rightText = computed(() => {
  if (!props.rightLabel) return ''
  if (!props.rightLoading) return props.rightLabel
  return '刷新中...'
})

const emit = defineEmits<{ (e: 'right-click'): void }>()

function onClick() {
  if (props.rightDisabled) return
  emit('right-click')
}
</script>

<template>
  <div class="sticky top-0 z-10 border-b border-line bg-cream/80 backdrop-blur">
    <div class="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
      <!-- 标题即首页入口：点击回到小说列表页。 -->
      <router-link
        class="flex items-center gap-2 rounded-md transition hover:opacity-80 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        :to="{ name: 'home' }"
        aria-label="返回小说列表"
      >
        <div class="h-2 w-2 rounded-full bg-accent" />
        <div class="text-sm font-semibold text-ink">
          {{ title }}
        </div>
      </router-link>

      <div class="flex items-center gap-2">
        <button
          class="inline-flex items-center justify-center rounded-md border border-line bg-cream-deep p-1.5 text-ink transition hover:bg-line"
          type="button"
          :aria-label="isDark ? '切换到浅色模式' : '切换到暗色模式'"
          :title="isDark ? '切换到浅色模式' : '切换到暗色模式'"
          @click="toggleTheme"
        >
          <Sun
            v-if="isDark"
            class="h-4 w-4"
          />
          <Moon
            v-else
            class="h-4 w-4"
          />
        </button>

        <button
          v-if="rightLabel"
          class="inline-flex items-center gap-2 rounded-md border border-line bg-cream-deep px-3 py-1.5 text-xs font-medium text-ink transition hover:bg-line disabled:cursor-not-allowed disabled:opacity-60"
          :disabled="rightDisabled"
          type="button"
          @click="onClick"
        >
          <RefreshCcw
            class="h-4 w-4"
            :class="rightLoading ? 'animate-spin' : ''"
          />
          <span>{{ rightText }}</span>
        </button>
      </div>
    </div>
  </div>
</template>
