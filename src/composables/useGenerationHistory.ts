import { ref, type Ref } from 'vue'
import { listGenerationHistory, type GenerationHistoryItem } from '@/utils/api'

// 生成历史：工作台展示最近生成/改写记录的终态、失败原因与 token 用量。
export function useGenerationHistory(novelId: Ref<string>) {
  const items = ref<GenerationHistoryItem[]>([])
  const isLoading = ref(false)
  const errorMessage = ref<string | null>(null)
  const abort = new AbortController()

  async function load() {
    isLoading.value = true
    errorMessage.value = null
    try {
      const res = await listGenerationHistory(novelId.value, 10, abort.signal)
      items.value = res.items
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      errorMessage.value = err instanceof Error ? err.message : '加载生成记录失败'
    } finally {
      isLoading.value = false
    }
  }

  function dispose() {
    abort.abort()
  }

  return { items, isLoading, errorMessage, load, dispose }
}
