import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  APITimeoutError,
  APIResponseError,
  RetryChapterDerivedError,
  listChapters,
  deleteNovel,
  patchOutlinePhase,
  previewContext,
  retryChapterDerived,
  reviseChapterStream,
  deleteOutlinePhase,
  reorderOutlinePhase,
  streamGenerateChapter,
} from './api'

const encoder = new TextEncoder()

function sseResponse(chunks: string[], status = 200) {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  })
  return new Response(stream, {
    status,
    headers: { 'Content-Type': 'text/event-stream' },
  })
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('listChapters', () => {
  it('forwards pagination when loading the complete target list', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"items":[]}', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))
    vi.stubGlobal('fetch', fetchMock)

    await listChapters('novel/1', undefined, { limit: 200, offset: 400 })

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/novels/novel%2F1/chapters?limit=200&offset=400',
      expect.objectContaining({ method: 'GET' }),
    )
  })
})

describe('deleteNovel', () => {
  it('requires server confirmation and accepts no-content success', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(deleteNovel('novel/1')).resolves.toBeUndefined()
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/novels/novel%2F1', expect.objectContaining({
      method: 'DELETE',
      body: '{"confirm":true}',
      headers: expect.objectContaining({
        'Content-Type': 'application/json',
      }),
    }))
  })

  it('raises a typed error when deletion fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('not allowed', {
      status: 409,
      statusText: 'Conflict',
    })))

    const error = await deleteNovel('1').catch(value => value)
    expect(error).toBeInstanceOf(APIResponseError)
    expect((error as APIResponseError).status).toBe(409)
  })
})

describe('retryChapterDerived', () => {
  const snapshot = {
    chapter_id: 'chapter/1',
    derived_status: 'Failed' as const,
    derived_retryable: true,
    derived_tasks: [{ handler_key: 'memory', status: 'Failed' as const, attempts: 2, last_error: 'failed' }],
    error: '派生任务重试失败',
  }

  it('posts to the encoded chapter path and returns a successful snapshot', async () => {
    const ready = { ...snapshot, derived_status: 'Ready' as const, derived_retryable: false, error: '' }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(ready), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(retryChapterDerived('chapter/1')).resolves.toEqual(ready)
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/chapters/chapter%2F1/derived/retry', expect.objectContaining({
      method: 'POST',
      body: '{}',
    }))
  })

  it('preserves a 500 snapshot in a typed error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(snapshot), {
      status: 500,
      statusText: 'Internal Server Error',
      headers: { 'Content-Type': 'application/json' },
    })))

    const error = await retryChapterDerived('1').catch(value => value)
    expect(error).toBeInstanceOf(RetryChapterDerivedError)
    expect((error as RetryChapterDerivedError).snapshot).toEqual(snapshot)
    expect((error as RetryChapterDerivedError).status).toBe(500)
  })

  it('uses the ordinary API error for conflicts and malformed 500 responses', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response('chapter derived data is not retryable', { status: 409, statusText: 'Conflict' }))
      .mockResolvedValueOnce(new Response('{"unexpected":true}', { status: 500, statusText: 'Internal Server Error' }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ...snapshot, derived_tasks: [{}] }), { status: 500, statusText: 'Internal Server Error' })))

    await expect(retryChapterDerived('1')).rejects.toBeInstanceOf(APIResponseError)
    const malformed = await retryChapterDerived('1').catch(value => value)
    expect(malformed).toBeInstanceOf(APIResponseError)
    expect(malformed).not.toBeInstanceOf(RetryChapterDerivedError)
    await expect(retryChapterDerived('1')).rejects.not.toBeInstanceOf(RetryChapterDerivedError)
  })
})

describe('previewContext', () => {
  it('returns the complete backend response after a successful request', async () => {
    const response = {
      novel_id: '7',
      chapter_index: 2,
      full_outline: '新大纲',
      outline: '本章大纲',
      scene_card: '场景卡',
      context: '上下文',
      editor_notes: '备注',
      manual_context: '手工上下文',
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(response), { status: 200 })))

    await expect(previewContext({ novel_id: '7', chapter_index: 2 }, new AbortController().signal)).resolves.toEqual(response)
  })

  it('rejects when a successful response contains invalid JSON', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{', { status: 200 })))

    await expect(previewContext({ novel_id: '7' }, new AbortController().signal)).rejects.toThrow()
  })

  it('aborts a response body that does not finish before the timeout', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn().mockResolvedValue(new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('{'))
      },
    }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const pending = previewContext({ novel_id: '7' }, new AbortController().signal)
    const rejection = expect(pending).rejects.toBeInstanceOf(APITimeoutError)
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000)
    await rejection
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true)
    vi.useRealTimers()
  })

  it('posts JSON without putting preview fields in the URL', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ full_outline: '大纲' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const signal = new AbortController().signal
    await previewContext({ novel_id: '7', chapter_index: 2, idea: '想法', editor_notes: '备注', outline_mode: 'full' }, signal)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/v1/novel/preview-context')
    expect(init.method).toBe('POST')
    expect(init.signal).not.toBe(signal)
    expect(JSON.parse(init.body)).toEqual({ novel_id: 7, chapter_index: 2, idea: '想法', outline_mode: 'full', editor_notes: '备注' })
  })

  it('serializes an optional outline reference range and mode', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await previewContext({ novel_id: '7', outline_mode: 'extend', outline_start: 4, outline_end: 8 }, new AbortController().signal)
    const [, init] = fetchMock.mock.calls[0]
    expect(JSON.parse(init.body)).toEqual({ novel_id: 7, outline_mode: 'extend', outline_start: 4, outline_end: 8 })
  })

  it('parses safe JSON error codes', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error_code: 'provider_busy', message: '模型服务繁忙' }), {
      status: 429,
      statusText: 'Too Many Requests',
      headers: { 'Content-Type': 'application/json' },
    })))
    const error = await previewContext({ novel_id: '7' }, new AbortController().signal).catch(value => value)
    expect(error).toBeInstanceOf(APIResponseError)
    expect((error as APIResponseError).code).toBe('provider_busy')
    expect((error as Error).message).toBe('模型服务繁忙')
  })

  it('omits undefined optional fields from preview JSON', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await previewContext({ novel_id: '7', chapter_index: undefined, idea: undefined }, new AbortController().signal)
    const [, init] = fetchMock.mock.calls[0]
    expect(JSON.parse(init.body)).toEqual({ novel_id: 7 })
  })
})

describe('deleteOutlinePhase', () => {
  it('sends DELETE and returns the re-rendered outline', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ outline: '阶段1｜开局' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))
    vi.stubGlobal('fetch', fetchMock)
    const res = await deleteOutlinePhase('novel/1', 'phase/2')
    expect(res.outline).toBe('阶段1｜开局')
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/novels/novel%2F1/outline/phases/phase%2F2',
      expect.objectContaining({ method: 'DELETE' }),
    )
  })
})

describe('reorderOutlinePhase', () => {
  it('posts the direction and returns the reordered phases and outline', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      phases: [{ id: 'p2', ordinal: 1 }],
      outline: '阶段1｜发展',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)
    const res = await reorderOutlinePhase('novel/1', 'phase/2', 'up')
    expect(res.phases).toHaveLength(1)
    expect(res.outline).toBe('阶段1｜发展')
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/novels/novel%2F1/outline/phases/phase%2F2/reorder',
      expect.objectContaining({ method: 'POST', body: '{"direction":"up"}' }),
    )
  })
})

describe('reviseChapterStream', () => {
  it('streams replacement tokens and returns the terminal text', async () => {
    const fetchMock = vi.fn().mockResolvedValue(sseResponse([
      'event: start\ndata: {"generation_id":"gen-1"}\n\n',
      'event: token\ndata: {"token":"新的"}\n\nevent: token\ndata: {"token":"片段"}\n\n',
      'event: terminal\ndata: {"generation_id":"gen-1","status":"success","text":"新的片段"}\n\n',
    ]))
    vi.stubGlobal('fetch', fetchMock)
    const tokens: string[] = []
    const terminal = await reviseChapterStream(
      'chapter/1',
      { selection: '旧片段', instruction: '润色' },
      new AbortController().signal,
      token => tokens.push(token),
    )
    expect(tokens).toEqual(['新的', '片段'])
    expect(terminal.status).toBe('success')
    expect(terminal.text).toBe('新的片段')
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/v1/chapters/chapter%2F1/revise')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ selection: '旧片段', instruction: '润色' })
  })

  it('rejects when the stream ends without a terminal event', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sseResponse([
      'event: start\ndata: {"generation_id":"gen-1"}\n\n',
    ])))
    await expect(reviseChapterStream('1', { selection: '片段' }, new AbortController().signal, () => undefined))
      .rejects.toThrow('改写连接提前结束')
  })
})

describe('streamGenerateChapter', () => {
  it('uses POST JSON without putting generation fields in the URL', async () => {
    const fetchMock = vi.fn().mockResolvedValue(sseResponse([
      'event: start\ndata: {"generation_id":"generation-1"}\n\n',
      'event: terminal\ndata: {"generation_id":"generation-1","status":"success"}\n\n',
    ]))
    vi.stubGlobal('fetch', fetchMock)
    await streamGenerateChapter({ novel_id: 7, chapter_id: 11, chapter_index: 4, persist: true, idea: '文本' }, new AbortController().signal, () => undefined)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/v1/novel/generate')
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({ Accept: 'text/event-stream', 'Content-Type': 'application/json' })
    expect(JSON.parse(init.body)).toEqual({ novel_id: 7, chapter_id: 11, chapter_index: 4, persist: true, idea: '文本' })
  })

  it('preserves process event order across arbitrary chunks and returns success terminal', async () => {
    const response = sseResponse([
      'event: start\ndata: {"generation_id":"generation-1"}\n\nevent: context_',
      'meta\ndata: {"chapter_index":2}\n\nevent: token\ndata: {"token":"第一段"}\n',
      '\nevent: retry\ndata: {"retry_count":1,"critique":"补充冲突"}\n\n',
      'event: token\ndata: {"token":"第二段"}\n\nevent: terminal\ndata: {"generation_id":"generation-1",',
      '"status":"success"}\n\n',
    ])
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
    const events: Array<{ event: string; data: string }> = []

    const terminal = await streamGenerateChapter(
      { novel_id: 7, chapter_index: 2 },
      new AbortController().signal,
      event => events.push(event),
    )

    expect(events.map(event => event.event)).toEqual(['start', 'context_meta', 'token', 'retry', 'token'])
    expect(events[2].data).toBe('{"token":"第一段"}')
    expect(terminal).toEqual({ generation_id: 'generation-1', status: 'success' })
  })

  it.each([
    ['error', '模型断流'],
    ['cancelled', undefined],
  ] as const)('returns %s terminal without exposing it as a process event', async (status, message) => {
    const terminalData = JSON.stringify({ generation_id: 'generation-1', status, message })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sseResponse([
      'event: start\ndata: {"generation_id":"generation-1"}\n\n',
      `event: terminal\ndata: ${terminalData}\n\n`,
    ])))
    const events: string[] = []

    const terminal = await streamGenerateChapter(
      { novel_id: 7 },
      new AbortController().signal,
      event => events.push(event.event),
    )

    expect(events).toEqual(['start'])
    expect(terminal.status).toBe(status)
    expect(terminal.message).toBe(message)
  })

  it('rejects persisted terminals without a chapter id', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sseResponse([
      'event: start\ndata: {"generation_id":"generation-1"}\n\n',
      'event: terminal\ndata: {"generation_id":"generation-1","status":"success","persisted":true}\n\n',
    ])))

    await expect(streamGenerateChapter(
      { novel_id: 7, persist: true },
      new AbortController().signal,
      () => undefined,
    )).rejects.toThrow('生成终态格式无效')
  })

  it('rejects a connection that ends without a terminal event', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sseResponse([
      'event: start\ndata: {"generation_id":"generation-1"}\n\n',
      'event: token\ndata: {"token":"不完整"}\n\n',
    ])))

    await expect(streamGenerateChapter(
      { novel_id: 7 },
      new AbortController().signal,
      () => undefined,
    )).rejects.toThrow('生成连接提前结束')
  })

  it('rejects process events before start and mismatched terminals', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(sseResponse([
      'event: token\ndata: {"token":"越序"}\n\n',
    ])))
    await expect(streamGenerateChapter(
      { novel_id: 7 },
      new AbortController().signal,
      () => undefined,
    )).rejects.toThrow('生成开始前收到过程事件')

    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(sseResponse([
      'event: start\ndata: {"generation_id":"generation-1"}\n\n',
      'event: terminal\ndata: {"generation_id":"generation-2","status":"error"}\n\n',
    ])))
    await expect(streamGenerateChapter(
      { novel_id: 7 },
      new AbortController().signal,
      () => undefined,
    )).rejects.toThrow('生成终态与当前任务不匹配')
  })
})

describe('outline phase save', () => {
  it('returns the synced outline rendered from phases', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      item: {
        id: 'legacy-phase-1',
        ordinal: 1,
        title: '开局',
        goal: '新目标',
        events: ['事件一', '事件二'],
        causal_hook: '牵引',
        end_state: '终点',
        status: 'planned',
        version: 2,
      },
      outline: '阶段1｜开局\n阶段目标：新目标',
    }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await patchOutlinePhase('7', 'legacy-phase-1', { base_version: 1, goal: '新目标' })

    expect(result.item.goal).toBe('新目标')
    expect(result.outline).toContain('阶段目标：新目标')
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/v1/novels/7/outline/phases/legacy-phase-1')
    expect(init.method).toBe('PATCH')
  })
})

describe('codex api', () => {
  it('patches a character and returns the updated item', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      item: {
        id: '3', name: '林云', gender: '男', age: 17, appearance: '', personality: '', background: '',
        current_status: '新状态', updated_at: '2026-01-01T00:00:00Z',
      },
    }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const { patchCodexCharacter } = await import('./api')
    const res = await patchCodexCharacter('7', '3', { current_status: '新状态' })
    expect(res.item.current_status).toBe('新状态')
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/v1/novels/7/characters/3')
    expect(init.method).toBe('PATCH')
  })

  it('deletes a memory entry', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetchMock)
    const { deleteCodexMemory } = await import('./api')
    await expect(deleteCodexMemory('7', '9')).resolves.toBeUndefined()
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/novels/7/memories/9',
      expect.objectContaining({ method: 'DELETE' }),
    )
  })
})

describe('novelExportUrl', () => {
  it('builds encoded export urls for txt and md', async () => {
    const { novelExportUrl } = await import('./api')
    expect(novelExportUrl('novel/1')).toBe('/api/v1/novels/novel%2F1/export?format=txt')
    expect(novelExportUrl('7', 'md')).toBe('/api/v1/novels/7/export?format=md')
  })
})
