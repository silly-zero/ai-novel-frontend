import { describe, expect, it } from 'vitest'
import {
  reduceGenerationEvent,
  reduceGenerationTerminal,
} from './generationState'

function event(name: 'start' | 'context_meta' | 'context_detail' | 'token' | 'retry' | 'stage', data: unknown) {
  return { event: name, data: JSON.stringify(data) }
}

describe('reduceGenerationEvent', () => {
  it('handles start, context metadata, and ordered tokens', () => {
    const start = reduceGenerationEvent(
      event('start', { generation_id: 'generation-1', message: '准备中' }),
      'running',
      false,
    )
    expect(start).toEqual({ generationId: 'generation-1', status: '准备中' })

    const meta = reduceGenerationEvent(
      event('context_meta', { chapter_index: 2, chapter_id: null, context_stats: { context_lines: 4, scene_card_lines: 2 } }),
      'running',
      false,
    )
    expect(meta.meta).toEqual({ chapter_index: 2, chapter_id: null, context_stats: { context_lines: 4, scene_card_lines: 2 } })
    expect(meta.clearOutput).toBe(true)
    expect(meta.error).toBeNull()

    const segmentMeta = reduceGenerationEvent(
      event('context_meta', { chapter_index: 8, chapter_count: 3, segment: 2 }),
      'running',
      false,
    )
    expect(segmentMeta.meta).toEqual({
      chapter_index: 8,
      chapter_id: null,
      chapter_count: 3,
      context_stats: { context_lines: 0, scene_card_lines: 0 },
    })
    // 连续批次进入新章节时不清屏，而是标记章节分隔，保留前面章节的正文。
    expect(segmentMeta.clearOutput).toBeUndefined()
    expect(segmentMeta.chapterStart).toEqual({ chapterIndex: 8, chapterCount: 3 })

    let output = ''
    for (const token of ['第一段', '第二段']) {
      const update = reduceGenerationEvent(event('token', { token }), 'running', false)
      output += update.appendToken
    }
    expect(output).toBe('第一段第二段')
  })

  it('parses context_detail into the generation context payload', () => {
    const update = reduceGenerationEvent(
      event('context_detail', {
        chapter_index: 5,
        full_outline: '全书大纲',
        outline: '本章大纲',
        scene_card: '场景卡',
        context: '背景资料',
        editor_notes: '备注',
        manual_context: '补充',
      }),
      'running',
      false,
    )
    expect(update).toEqual({
      contextDetail: {
        chapter_index: 5,
        full_outline: '全书大纲',
        outline: '本章大纲',
        scene_card: '场景卡',
        context: '背景资料',
        editor_notes: '备注',
        manual_context: '补充',
      },
    })
  })

  it('rejects malformed context_detail', () => {
    expect(() => reduceGenerationEvent(event('context_detail', []), 'running', false)).toThrow('生成上下文详情格式无效')
    expect(() => reduceGenerationEvent(event('context_detail', { chapter_index: 0 }), 'running', false)).toThrow('生成上下文详情格式无效')
  })

  it('clears the previous draft and exposes retry status', () => {
    const update = reduceGenerationEvent(
      event('retry', { retry_count: 2, critique: '补充冲突' }),
      'running',
      false,
    )
    expect(update).toEqual({
      clearOutput: true,
      status: '审查未通过，开始第 2 次重写',
      error: '重写原因：补充冲突',
    })
  })

  it('keeps cancelling status while clearing retry output', () => {
    const update = reduceGenerationEvent(
      event('retry', { retry_count: 2, critique: '补充冲突' }),
      'cancelling',
      true,
    )
    expect(update).toEqual({ clearOutput: true })
  })

  it('truncates only the current chapter on retry in batch mode', () => {
    const update = reduceGenerationEvent(
      event('retry', { retry_count: 2, critique: '补充冲突' }),
      'running',
      false,
      true,
    )
    expect(update).toEqual({
      truncateCurrentChapter: true,
      status: '审查未通过，开始第 2 次重写',
      error: '重写原因：补充冲突',
    })
  })

  it('maps stage events to readable progress without touching output', () => {
    expect(reduceGenerationEvent(event('stage', { stage: 'context_preparation' }), 'running', false)).toEqual({ status: '正在检索角色、世界观与前情资料…' })
    expect(reduceGenerationEvent(event('stage', { stage: 'writer' }), 'running', false)).toEqual({ status: '正在撰写正文…' })
    expect(reduceGenerationEvent(event('stage', { stage: 'reviewer' }), 'running', false)).toEqual({ status: '正文已写完，正在审查…' })
    expect(reduceGenerationEvent(event('stage', { stage: 'continuation' }), 'running', false)).toEqual({ status: '正文触及长度上限，正在续写剩余部分…' })
    expect(reduceGenerationEvent(event('stage', { stage: 'reviewer' }), 'cancelling', true)).toEqual({})
  })

  it('rejects malformed start, metadata, and token events', () => {
    expect(() => reduceGenerationEvent(event('start', {}), 'running', false)).toThrow(
      '生成开始事件缺少 generation_id',
    )
    expect(() => reduceGenerationEvent(event('context_meta', []), 'running', false)).toThrow(
      '生成上下文元数据格式无效',
    )
    expect(() => reduceGenerationEvent(event('token', { token: 1 }), 'running', false)).toThrow(
      '正文 Token 格式无效',
    )
  })
})

describe('reduceGenerationTerminal', () => {
  it('exposes the persisted chapter after success', () => {
    expect(reduceGenerationTerminal({
      generation_id: 'generation-1',
      status: 'success',
      chapter_id: '11',
      persisted: true,
    })).toEqual({
      state: 'success',
      status: '生成并保存完成',
      error: null,
      hasGenerated: true,
      persistedChapterId: '11',
      persistedChapterIds: ['11'],
      usage: null,
      reviewWarning: null,
    })
  })

  it('preserves the saved chapter when only derived processing fails', () => {
    expect(reduceGenerationTerminal({
      generation_id: 'generation-1',
      status: 'error',
      message: '派生失败',
      chapter_id: '11',
      persisted: true,
    })).toEqual({
      state: 'error',
      status: '派生失败',
      error: '派生失败',
      hasGenerated: true,
      persistedChapterId: '11',
      persistedChapterIds: ['11'],
      usage: null,
      reviewWarning: null,
    })
  })

  it('keeps partial batch chapters when a later chapter fails', () => {
    const result = reduceGenerationTerminal({
      generation_id: 'generation-1',
      status: 'error',
      message: '第 3 章生成失败，已保存前 2 章；可重试继续后续章节',
      chapter_id: '11',
      chapter_ids: ['11', '12'],
      persisted: true,
    })
    expect(result.state).toBe('error')
    expect(result.status).toBe('第 3 章生成失败，已保存前 2 章；可重试继续后续章节')
    expect(result.hasGenerated).toBe(true)
    expect(result.persistedChapterIds).toEqual(['11', '12'])
  })

  it('prefers backend message when a long chapter is split into several', () => {
    const result = reduceGenerationTerminal({
      generation_id: 'generation-1',
      status: 'success',
      message: '因篇幅较长已自动拆为 2 章',
      chapter_id: '11',
      chapter_ids: ['11', '12'],
      persisted: true,
    })
    expect(result.status).toBe('因篇幅较长已自动拆为 2 章')
    expect(result.persistedChapterIds).toEqual(['11', '12'])
    expect(result.persistedChapterId).toBe('11')
  })

  it('keeps failed and cancelled generations out of persisted state', () => {    expect(reduceGenerationTerminal({
      generation_id: 'generation-1',
      status: 'error',
      message: '模型断流',
    })).toEqual({
      state: 'error',
      status: '生成失败，正文未保存',
      error: '模型断流',
      hasGenerated: false,
      persistedChapterId: null,
      persistedChapterIds: [],
      usage: null,
      reviewWarning: null,
    })
    expect(reduceGenerationTerminal({
      generation_id: 'generation-1',
      status: 'cancelled',
    })).toEqual({
      state: 'cancelled',
      status: '生成已取消，正文未保存',
      error: null,
      hasGenerated: false,
      persistedChapterId: null,
      persistedChapterIds: [],
      usage: null,
      reviewWarning: null,
    })
  })
})

describe('reduceGenerationTerminal usage', () => {
  it('passes through token usage when reported and null otherwise', () => {
    const withUsage = reduceGenerationTerminal({
      generation_id: 'g',
      status: 'success',
      chapter_id: '11',
      persisted: true,
      usage: { prompt_tokens: 1200, completion_tokens: 800, total_tokens: 2000 },
    })
    expect(withUsage.usage).toEqual({ prompt_tokens: 1200, completion_tokens: 800, total_tokens: 2000 })

    const withoutUsage = reduceGenerationTerminal({ generation_id: 'g', status: 'success' })
    expect(withoutUsage.usage).toBeNull()
  })
})

describe('reduceGenerationTerminal review warning', () => {
  it('surfaces the review warning for a saved-but-unapproved chapter', () => {
    const result = reduceGenerationTerminal({
      generation_id: 'generation-1',
      status: 'success',
      message: '正文已保存，但未通过最终审查（未达到本章目标），建议人工检查',
      review_warning: '正文已保存，但未通过最终审查（未达到本章目标），建议人工检查',
      chapter_id: '11',
      persisted: true,
    })
    expect(result.state).toBe('success')
    expect(result.status).toBe('生成并保存完成')
    expect(result.reviewWarning).toBe('正文已保存，但未通过最终审查（未达到本章目标），建议人工检查')
    expect(result.hasGenerated).toBe(true)
    expect(result.persistedChapterId).toBe('11')
  })

  it('has no review warning on a clean approval', () => {
    const result = reduceGenerationTerminal({
      generation_id: 'generation-1',
      status: 'success',
      chapter_id: '11',
      persisted: true,
    })
    expect(result.reviewWarning).toBeNull()
    expect(result.status).toBe('生成并保存完成')
  })
})
