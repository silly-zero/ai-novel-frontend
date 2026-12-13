import { reactive } from 'vue'

export type ConfirmTone = 'default' | 'danger'

export type ConfirmOptions = {
  title: string
  message: string
  // detail 用于补充风险说明，渲染为次要说明文字。
  detail?: string
  confirmText?: string
  cancelText?: string
  tone?: ConfirmTone
}

type ConfirmState = {
  open: boolean
  options: ConfirmOptions
  resolve: ((ok: boolean) => void) | null
}

export const confirmState = reactive<ConfirmState>({
  open: false,
  options: { title: '', message: '' },
  resolve: null,
})

// confirmAction 打开应用内确认对话框并等待用户选择，替代原生 window.confirm。
export function confirmAction(options: ConfirmOptions | string): Promise<boolean> {
  const normalized = typeof options === 'string' ? { title: '确认操作', message: options } : options
  // 若已有未决确认，先按取消结算，避免悬挂的 Promise。
  confirmState.resolve?.(false)
  return new Promise<boolean>((resolve) => {
    confirmState.options = normalized
    confirmState.open = true
    confirmState.resolve = resolve
  })
}

export function settleConfirm(ok: boolean) {
  const resolve = confirmState.resolve
  confirmState.open = false
  confirmState.resolve = null
  resolve?.(ok)
}
