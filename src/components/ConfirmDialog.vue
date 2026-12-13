<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { AlertTriangle } from 'lucide-vue-next'
import { confirmState, settleConfirm } from '@/utils/confirm'

const confirmButton = ref<HTMLButtonElement | null>(null)
const cancelButton = ref<HTMLButtonElement | null>(null)

const isDanger = computed(() => confirmState.options.tone === 'danger')
const confirmText = computed(() => confirmState.options.confirmText ?? (isDanger.value ? '删除' : '确定'))
const cancelText = computed(() => confirmState.options.cancelText ?? '取消')

function onKeydown(event: KeyboardEvent) {
  if (!confirmState.open) return
  // 只接管 Esc；Enter 交给已聚焦的按钮原生处理，避免焦点在“取消”时被误判为确认。
  if (event.key === 'Escape') {
    event.preventDefault()
    settleConfirm(false)
  }
}

watch(
  () => confirmState.open,
  (open) => {
    if (open) {
      window.addEventListener('keydown', onKeydown)
      // 渲染后聚焦：破坏性操作聚焦“取消”，避免回车误删；普通操作聚焦确认。
      void nextTick(() => {
        if (isDanger.value) cancelButton.value?.focus()
        else confirmButton.value?.focus()
      })
    } else {
      window.removeEventListener('keydown', onKeydown)
    }
  },
)

onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown)
  if (confirmState.open) settleConfirm(false)
})
</script>

<template>
  <Transition
    enter-active-class="transition duration-150 ease-out"
    enter-from-class="opacity-0"
    leave-active-class="transition duration-100 ease-in"
    leave-to-class="opacity-0"
  >
    <div
      v-if="confirmState.open"
      class="fixed inset-0 z-50 flex items-center justify-center px-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="app-confirm-title"
      aria-describedby="app-confirm-message"
    >
      <div
        class="absolute inset-0 bg-ink/30 backdrop-blur-sm"
        @click="settleConfirm(false)"
      />
      <Transition
        enter-active-class="transition duration-150 ease-out"
        enter-from-class="translate-y-1 scale-95 opacity-0"
        leave-active-class="transition duration-100 ease-in"
        leave-to-class="translate-y-1 scale-95 opacity-0"
      >
        <div
          v-if="confirmState.open"
          class="relative w-full max-w-md rounded-xl border border-line bg-paper p-6 shadow-xl shadow-ink/10"
        >
          <div class="flex items-start gap-3">
            <span
              v-if="isDanger"
              class="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-500/10 text-red-600"
            >
              <AlertTriangle class="h-4 w-4" />
            </span>
            <div class="min-w-0 flex-1">
              <div
                id="app-confirm-title"
                class="text-sm font-semibold text-ink"
              >
                {{ confirmState.options.title }}
              </div>
              <div
                id="app-confirm-message"
                class="mt-2 text-xs leading-relaxed text-ink-soft"
              >
                {{ confirmState.options.message }}
              </div>
              <div
                v-if="confirmState.options.detail"
                class="mt-2 rounded-md border border-line bg-cream-deep px-3 py-2 text-[11px] leading-relaxed text-muted"
              >
                {{ confirmState.options.detail }}
              </div>
            </div>
          </div>

          <div class="mt-5 flex justify-end gap-2">
            <button
              ref="cancelButton"
              class="rounded-md border border-line bg-cream-deep px-4 py-2 text-xs font-semibold text-ink transition hover:bg-line focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              type="button"
              @click="settleConfirm(false)"
            >
              {{ cancelText }}
            </button>
            <button
              ref="confirmButton"
              class="rounded-md px-4 py-2 text-xs font-semibold text-ink transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-60"
              :class="isDanger ? 'bg-red-500/10 text-red-700 hover:bg-red-500/15' : 'bg-accent hover:bg-accent-hover'"
              type="button"
              @click="settleConfirm(true)"
            >
              {{ confirmText }}
            </button>
          </div>
        </div>
      </Transition>
    </div>
  </Transition>
</template>
