import type { GenerateStreamEvent, GenerationContextDetail, GenerationContextMeta, GenerationTerminal, GenerationTokenUsage } from '@/utils/api'

export type GenerationUIState = 'idle' | 'running' | 'cancelling' | 'success' | 'error' | 'cancelled'

export type GenerationEventUpdate = {
  generationId?: string
  meta?: GenerationContextMeta
  // contextDetail 是本次生成实际喂给模型的上下文正文（独立 context_detail 事件）。
  contextDetail?: GenerationContextDetail
  appendToken?: string
  clearOutput?: boolean
  // chapterStart 表示连续生成进入新的一段（新章节），页面应保留已有正文并插入章节分隔。
  chapterStart?: { chapterIndex: number; chapterCount: number }
  // truncateCurrentChapter 表示重写当前章节，页面只应丢弃当前章节已流出的正文，保留之前章节。
  truncateCurrentChapter?: boolean
  status?: string
  error?: string | null
}

export type GenerationTerminalUpdate = {
  state: GenerationUIState
  status: string
  error: string | null
  hasGenerated: boolean
  persistedChapterId: string | null
  persistedChapterIds: string[]
  usage: GenerationTokenUsage | null
  reviewWarning: string | null
}

function parseGenerationContextMeta(value: unknown): GenerationContextMeta {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('生成上下文摘要格式无效')
  const meta = value as Record<string, unknown>
  if (!Number.isSafeInteger(meta.chapter_index) || (meta.chapter_index as number) <= 0 || (meta.chapter_id !== null && meta.chapter_id !== undefined && (typeof meta.chapter_id !== 'string' || !meta.chapter_id))) throw new Error('生成上下文摘要格式无效')
  const stats = meta.context_stats
  const contextStats = stats && typeof stats === 'object' && !Array.isArray(stats)
    ? stats as Record<string, unknown>
    : {}
  const parsed: GenerationContextMeta = {
    chapter_index: meta.chapter_index as number,
    chapter_id: typeof meta.chapter_id === 'string' ? meta.chapter_id : null,
    context_stats: {
      context_lines: Number.isSafeInteger(contextStats.context_lines) && (contextStats.context_lines as number) >= 0 ? contextStats.context_lines as number : 0,
      scene_card_lines: Number.isSafeInteger(contextStats.scene_card_lines) && (contextStats.scene_card_lines as number) >= 0 ? contextStats.scene_card_lines as number : 0,
    },
  }
  if (Number.isSafeInteger(meta.chapter_count) && (meta.chapter_count as number) >= 2) {
    parsed.chapter_count = meta.chapter_count as number
  }
  return parsed
}

function parseGenerationContextDetail(value: unknown): GenerationContextDetail {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('生成上下文详情格式无效')
  const detail = value as Record<string, unknown>
  if (!Number.isSafeInteger(detail.chapter_index) || (detail.chapter_index as number) <= 0) throw new Error('生成上下文详情格式无效')
  const text = (field: string) => (typeof detail[field] === 'string' ? detail[field] as string : '')
  return {
    chapter_index: detail.chapter_index as number,
    full_outline: text('full_outline'),
    outline: text('outline'),
    scene_card: text('scene_card'),
    context: text('context'),
    editor_notes: text('editor_notes'),
    manual_context: text('manual_context'),
  }
}
function stageStatusText(stage: string): string {
  switch (stage) {
    case 'context_preparation':
      return '正在检索角色、世界观与前情资料…'
    case 'writer':
      return '正在撰写正文…'
    case 'reviewer':
      return '正文已写完，正在审查…'
    case 'continuation':
      return '正文触及长度上限，正在续写剩余部分…'
    default:
      return '生成中…'
  }
}
export function reduceGenerationEvent(
  event: GenerateStreamEvent,
  state: GenerationUIState,
  cancelRequested: boolean,
  batchMode = false,
): GenerationEventUpdate {
  if (event.event === 'start') {
    const parsed = JSON.parse(event.data || '{}') as { generation_id?: unknown; message?: unknown }
    if (typeof parsed.generation_id !== 'string' || !parsed.generation_id) {
      throw new Error('生成开始事件缺少 generation_id')
    }
    return {
      generationId: parsed.generation_id,
      status: cancelRequested
        ? '正在取消'
        : typeof parsed.message === 'string' && parsed.message
          ? parsed.message
          : '已开始生成',
    }
  }

  if (event.event === 'context_meta') {
    const parsed = JSON.parse(event.data || '{}') as unknown
    if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') {
      throw new Error('生成上下文元数据格式无效')
    }
    const parsedMeta = parseGenerationContextMeta(parsed)
    // 连续批次每段都会重发 context_meta：不清屏，改为标记新章节开始，保留前面章节的流式正文。
    if (parsedMeta.chapter_count !== undefined && parsedMeta.chapter_count >= 2) {
      return {
        meta: parsedMeta,
        chapterStart: { chapterIndex: parsedMeta.chapter_index, chapterCount: parsedMeta.chapter_count },
        error: null,
      }
    }
    return { meta: parsedMeta, clearOutput: true, error: null }
  }

  if (event.event === 'context_detail') {
    const parsed = JSON.parse(event.data || '{}') as unknown
    return { contextDetail: parseGenerationContextDetail(parsed) }
  }

  if (event.event === 'retry') {
    const parsed = JSON.parse(event.data || '{}') as { retry_count?: unknown; critique?: unknown }
    // 连续批次只丢弃当前章节的草稿，前面的章节保留；单章生成仍是整屏清空。
    const update: GenerationEventUpdate = batchMode ? { truncateCurrentChapter: true } : { clearOutput: true }
    if (state !== 'cancelling') {
      const retryCount = typeof parsed.retry_count === 'number' ? parsed.retry_count : 1
      update.status = `审查未通过，开始第 ${retryCount} 次重写`
      update.error = typeof parsed.critique === 'string' && parsed.critique
        ? `重写原因：${parsed.critique}`
        : null
    }
    return update
  }

  if (event.event === 'stage') {
    const parsed = JSON.parse(event.data || '{}') as { stage?: unknown }
    const stage = typeof parsed.stage === 'string' ? parsed.stage : ''
    if (state === 'cancelling') return {}
    return { status: stageStatusText(stage) }
  }

  const parsed = JSON.parse(event.data || '{}') as { token?: unknown }
  if (typeof parsed.token !== 'string') {
    throw new Error('正文 Token 格式无效')
  }
  return { appendToken: parsed.token }
}

export function reduceGenerationTerminal(terminal: GenerationTerminal): GenerationTerminalUpdate {
  const persistedChapterIds = Array.isArray(terminal.chapter_ids)
    ? terminal.chapter_ids.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : terminal.chapter_id
      ? [terminal.chapter_id]
      : []
  const persistedChapterId = persistedChapterIds[0] ?? null
  const success = terminal.status === 'success'
  const persistedError = terminal.status === 'error' && persistedChapterId !== null
  const usage = terminal.usage && Number.isFinite(terminal.usage.total_tokens)
    ? terminal.usage
    : null
  const reviewWarning = typeof terminal.review_warning === 'string' && terminal.review_warning ? terminal.review_warning : null
  return {
    state: terminal.status,
    status:
      success && persistedChapterIds.length > 1
        ? terminal.message || `已保存 ${persistedChapterIds.length} 章`
        : success && persistedChapterId
          ? '生成并保存完成'
          : success
            ? '生成完成'
          : persistedError
            ? terminal.message || '正文已保存，派生处理未完成'
            : terminal.status === 'cancelled'
              ? '生成已取消，正文未保存'
              : '生成失败，正文未保存',
    error: terminal.status === 'error' ? terminal.message || '生成失败' : null,
    hasGenerated: success || persistedError,
    persistedChapterId,
    persistedChapterIds,
    usage,
    reviewWarning,
  }
}
