import { computed, ref, watchEffect } from 'vue'

type Theme = 'light' | 'dark'

const STORAGE_KEY = 'theme'

function getPreferredTheme(): Theme {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'light' || saved === 'dark') return saved
  } catch {
    // 隐私模式等场景下 localStorage 可能不可用，回落到系统偏好。
  }
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark'
  }
  return 'light'
}

function applyTheme(t: Theme) {
  if (typeof document !== 'undefined') {
    document.documentElement.classList.remove('light', 'dark')
    document.documentElement.classList.add(t)
  }
  try {
    localStorage.setItem(STORAGE_KEY, t)
  } catch {
    // 忽略存储失败，仅本次会话生效。
  }
}

// 模块级单例：TopNav 的切换按钮与 App 的初始化共享同一份主题状态。
const theme = ref<Theme>(getPreferredTheme())

watchEffect(() => {
  applyTheme(theme.value)
})

export function useTheme() {
  const toggleTheme = () => {
    theme.value = theme.value === 'light' ? 'dark' : 'light'
  }
  return {
    theme,
    toggleTheme,
    isDark: computed(() => theme.value === 'dark'),
  }
}
