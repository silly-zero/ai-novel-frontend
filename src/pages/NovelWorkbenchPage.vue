<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import TopNav from '@/components/TopNav.vue'
import {
  APIResponseError,
  APITimeoutError,
  cancelGeneration,
  getNovel,
  listChapters,
  createOutlinePhase,
  getOutline,
  patchOutlinePhase,
  previewContext,
  streamGenerateChapter,
  updateNovel,
} from '@/utils/api'
import type { ChapterItem, GenerateChapterRequest, GenerationContextMeta, OutlinePhase, PreviewContextResponse, PreviewContextParams } from '@/utils/api'
import {
  reduceGenerationEvent,
  reduceGenerationTerminal,
} from '@/utils/generationState'
import type { GenerationUIState } from '@/utils/generationState'
import { resolveGenerationTarget, type GenerationTargetMode } from '@/utils/generationTarget'
import { confirmAction } from '@/utils/confirm'

const route = useRoute()
const router = useRouter()
const novelId = computed(() => String(route.params.novelId ?? ''))

const chapterIndex = ref(1)
// chapterIndexTouched 标记用户是否已手动指定章节序号（或被 query 指定），避免自动默认值覆盖用户输入。
const chapterIndexTouched = ref(false)
const outlineStart = ref<number | undefined>(undefined)
const outlineEnd = ref<number | undefined>(undefined)
const idea = ref('')
const outline = ref('')
const outlinePhases = ref<OutlinePhase[]>([])
const outlinePhasesLoading = ref(false)
const outlinePhasesError = ref<string | null>(null)
const legacyIsCurrent = ref(true)
const legacyUnparsed = ref(false)
const phasePersistence = ref<Set<string>>(new Set())
const phaseSavingId = ref<string | null>(null)
const phaseSaveMessage = ref<string | null>(null)
const replanLoading = ref(false)
const replanError = ref<string | null>(null)
const replanPreview = ref<OutlinePhase[]>([])
const editorNotes = ref('')
const manualContext = ref('')
const pacingPreset = ref<'normal' | 'slow-burn' | 'cliffhanger'>('slow-burn')
const eventChapterCount = ref<0 | 2 | 3>(0)
const activeTab = ref<'create' | 'outline'>('create')

const preview = ref<PreviewContextResponse | null>(null)
const previewLoading = ref(false)
const previewError = ref<string | null>(null)
const previewStatus = ref<string | null>(null)

const meta = ref<GenerationContextMeta | null>(null)
const output = ref('')
// outputChapterStart 记录当前章节正文在 output 中的起始位置，重写当前章节时只截断到这里。
let outputChapterStart = 0
const generationState = ref<GenerationUIState>('idle')
const generationPreparing = ref(false)
const isGenerationActive = computed(
  () => generationPreparing.value || generationState.value === 'running' || generationState.value === 'cancelling',
)
const generateError = ref<string | null>(null)
const generateStatus = ref<string | null>(null)

const novelLoading = ref(false)
const novelError = ref<string | null>(null)
const isOutlineSaving = ref(false)
const outlineSaveMessage = ref<string | null>(null)
const lastSavedIdea = ref('')
const lastSavedOutline = ref('')
const outlineDirty = computed(() => idea.value !== lastSavedIdea.value || (legacyIsCurrent.value && outline.value !== lastSavedOutline.value))

const saveTargetMode = ref<GenerationTargetMode>('byIndex')
const saveChapters = ref<ChapterItem[]>([])
const saveChaptersLoading = ref(false)
const saveChaptersError = ref<string | null>(null)
const selectedChapterId = ref<string>('')
const saveChaptersRequestId = ref(0)
const persistedMessage = ref<string | null>(null)
const savedChapterId = ref<string | null>(null)

const previewAbort = new AbortController()
const previewRequestController = ref<AbortController | null>(null)
const previewSaveController = ref<AbortController | null>(null)
let previewRequestId = 0
let previewSaveRequestId = 0
const generateAbort = ref<AbortController | null>(null)
const generationId = ref<string | null>(null)
const generationNovelId = ref<string | null>(null)
const cancelRequested = ref(false)
const cancelInFlight = ref(false)

async function loadOutlinePhases() {
  outlinePhasesLoading.value = true
  outlinePhasesError.value = null
  try {
    const response = await getOutline(novelId.value)
    outlinePhases.value = response.phases
    legacyIsCurrent.value = response.legacy_is_current
    legacyUnparsed.value = response.legacy_unparsed
    phasePersistence.value = new Set(response.phases.map(item => item.id))
    if (!outline.value.trim() && response.legacy) outline.value = response.legacy
  } catch (err) {
    outlinePhasesError.value = err instanceof Error ? err.message : '阶段大纲加载失败'
  } finally {
    outlinePhasesLoading.value = false
  }
}

async function savePhase(phase: OutlinePhase) {
  if (phaseSavingId.value || phase.status === 'frozen') return
  phaseSavingId.value = phase.id
  phaseSaveMessage.value = null
  try {
    const isNew = phase.id.startsWith('replan-phase-') && !phasePersistence.value.has(phase.id)
    const response = isNew
      ? await createOutlinePhase(novelId.value, {
        phase_key: phase.id,
        ordinal: phase.ordinal,
        title: phase.title,
        goal: phase.goal,
        events: phase.events,
        causal_hook: phase.causal_hook,
        end_state: phase.end_state,
        chapter_start: phase.chapter_start,
        chapter_end: phase.chapter_end,
      })
      : await patchOutlinePhase(novelId.value, phase.id, {
        base_version: phase.version,
        title: phase.title,
        goal: phase.goal,
        events: phase.events,
        causal_hook: phase.causal_hook,
        end_state: phase.end_state,
        chapter_start: phase.chapter_start,
        chapter_end: phase.chapter_end,
      })
    const index = outlinePhases.value.findIndex(item => item.id === phase.id)
    if (index >= 0) {
      outlinePhases.value[index] = response.item
      phasePersistence.value.add(response.item.id)
    }
    phaseSaveMessage.value = `阶段 ${phase.ordinal} 已保存`
  } catch (err) {
    phaseSaveMessage.value = err instanceof Error ? err.message : '阶段保存失败'
  } finally {
    phaseSavingId.value = null
  }
}

async function replanUnfinished() {
  if (replanLoading.value || isGenerationActive.value || !outline.value.trim()) return
  replanLoading.value = true
  replanError.value = null
  replanPreview.value = []
  try {
    const params = buildChapterParams()
    const response = await previewContext({
      ...params,
      outline_mode: 'replan_unfinished',
      existing_outline: outline.value.trim(),
      chapter_index: Math.max(1, Number(chapterIndex.value || 1)),
    }, previewAbort.signal)
    replanPreview.value = response.generated_phases ?? []
    previewStatus.value = '已生成后续阶段候选；未修改或保存现有阶段'
  } catch (err) {
    replanError.value = err instanceof Error ? err.message : '重规划失败'
  } finally {
    replanLoading.value = false
  }
}
function applyReplanPreview() {
  if (!replanPreview.value.length) return
  const maxOrdinal = outlinePhases.value.reduce((max, phase) => Math.max(max, phase.ordinal), 0)
  const existingIds = new Set(outlinePhases.value.map(phase => phase.id))
  const additions = replanPreview.value.map((phase, index) => ({
    ...phase,
    id: existingIds.has(phase.id) ? `replan-phase-${maxOrdinal + index + 1}` : phase.id,
    ordinal: maxOrdinal + index + 1,
    status: 'planned' as const,
    version: 1,
  }))
  outlinePhases.value = [...outlinePhases.value, ...additions]
  replanPreview.value = []
  phaseSaveMessage.value = '候选阶段已加入编辑列表，请逐个保存'
}
function buildChapterParams(): PreviewContextParams {
  const pacingHint =
    pacingPreset.value === 'slow-burn'
      ? '分章节奏要求：本章只推进一个阶段，不要在本章彻底解决核心事件，结尾保留明确悬念。'
      : pacingPreset.value === 'cliffhanger'
        ? '分章节奏要求：本章以强悬念结尾，核心冲突延续到下一章。'
        : ''
  const mergedEditorNotes = [pacingHint, editorNotes.value.trim()].filter(Boolean).join('\n')

  const base: PreviewContextParams = {
    novel_id: novelId.value,
    chapter_index: Math.max(1, Number(chapterIndex.value || 1)),
    editor_notes: mergedEditorNotes || undefined,
    manual_context: manualContext.value.trim() || undefined,
  }
  base.idea = idea.value.trim() || undefined
  base.outline = outline.value.trim() || undefined
  base.existing_outline = outline.value.trim() || undefined
  return base
}

function buildPersistedChapterParams(chapterId: string | undefined, targetIndex: number): GenerateChapterRequest {
  const parsedNovelId = Number(novelId.value)
  const parsedChapterId = chapterId === undefined ? undefined : Number(chapterId)
  if (!Number.isSafeInteger(parsedNovelId) || parsedNovelId <= 0 || (parsedChapterId !== undefined && (!Number.isSafeInteger(parsedChapterId) || parsedChapterId <= 0))) {
    throw new Error('生成目标 ID 无效')
  }
  return {
    novel_id: parsedNovelId,
    chapter_id: eventChapterCount.value ? undefined : parsedChapterId,
    chapter_index: targetIndex,
    event_chapter_count: eventChapterCount.value || undefined,
    persist: true,
    outline: outline.value.trim() || undefined,
    idea: idea.value.trim() || undefined,
    existing_outline: outline.value.trim() || undefined,
    editor_notes: buildChapterParams().editor_notes,
    manual_context: manualContext.value.trim() || undefined,
  }
}

function buildOutlineParams(): PreviewContextParams {
  const base: PreviewContextParams = {
    novel_id: novelId.value,
    chapter_index: 1,
    idea: idea.value.trim() || undefined,
    outline_mode: outline.value.trim() ? 'extend' : 'full',
  }
  if (outlineStart.value !== undefined && outlineEnd.value !== undefined) {
    base.outline_start = outlineStart.value
    base.outline_end = outlineEnd.value
  }
  return base
}

async function savePreviewOutline() {
  const outlineSnapshot = preview.value?.full_outline
  if (!outlineSnapshot || isGenerationActive.value || isOutlineSaving.value) return
  const requestId = ++previewSaveRequestId
  previewSaveController.value?.abort()
  const controller = new AbortController()
  previewSaveController.value = controller
  isOutlineSaving.value = true
  outlineSaveMessage.value = null
  try {
    await updateNovel(novelId.value, { outline: outlineSnapshot }, controller.signal)
    if (requestId !== previewSaveRequestId || previewSaveController.value !== controller) return
    outline.value = outlineSnapshot
    lastSavedOutline.value = outlineSnapshot
    outlineSaveMessage.value = '大纲已从预览同步保存'
    setTimeout(() => {
      if (requestId === previewSaveRequestId && previewSaveController.value === controller) {
        outlineSaveMessage.value = null
      }
    }, 3000)
  } catch (err: unknown) {
    if (requestId !== previewSaveRequestId || previewSaveController.value !== controller) return
    outlineSaveMessage.value = (err as Error).message || '保存大纲失败'
  } finally {
    if (requestId === previewSaveRequestId && previewSaveController.value === controller) {
      previewSaveController.value = null
      isOutlineSaving.value = false
    }
  }
}

async function onPreview() {
  if (previewLoading.value) return
  const requestId = ++previewRequestId
  previewRequestController.value?.abort()
  const controller = new AbortController()
  previewRequestController.value = controller
  previewLoading.value = true
  previewError.value = null
  previewStatus.value = '正在生成上下文预览，请稍候...'
  preview.value = null
  try {
    const params = buildChapterParams()
    if (!params.novel_id) throw new Error('novel_id 缺失')
    if (!idea.value.trim() && !outline.value.trim()) throw new Error('需要先填写 Idea 或保存全书大纲')
    const res = await previewContext(params, controller.signal)
    if (requestId !== previewRequestId || previewRequestController.value !== controller) return
    preview.value = res
    previewStatus.value = '上下文预览生成成功'
  } catch (err) {
    if (requestId !== previewRequestId || previewRequestController.value !== controller) return
    if (err instanceof APITimeoutError) {
      previewError.value = '生成超过 5 分钟仍未完成，请稍后重试'
      previewStatus.value = null
    } else if (err instanceof DOMException && err.name === 'AbortError') {
      previewStatus.value = '预览已取消，可以重新生成'
    } else {
      previewError.value = err instanceof Error ? err.message : '预览失败'
      previewStatus.value = null
    }
  } finally {
    if (requestId === previewRequestId && previewRequestController.value === controller) {
      previewRequestController.value = null
      previewLoading.value = false
    }
  }
}

async function onExtendOutline() {
  if (previewLoading.value) return
  const requestId = ++previewRequestId
  previewRequestController.value?.abort()
  const controller = new AbortController()
  previewRequestController.value = controller
  previewLoading.value = true
  previewError.value = null
  previewStatus.value = '正在生成大纲，请稍候...'
  preview.value = null
  try {
    if (outlineDirty.value && !(await saveOutline(controller.signal))) {
      previewError.value = '大纲保存失败，未开始生成/续写'
      previewStatus.value = null
      return
    }
    const params = buildOutlineParams()
    if (!params.novel_id) throw new Error('novel_id 缺失')
    if (!idea.value.trim() && !lastSavedIdea.value.trim()) throw new Error('需要先填写 Idea 才能生成/续写大纲')
    if (params.outline_start !== undefined && params.outline_end === undefined || params.outline_start === undefined && params.outline_end !== undefined) throw new Error('参考章节范围需要同时填写起始和结束章节')
    const res = await previewContext(params, controller.signal)
    if (requestId !== previewRequestId || previewRequestController.value !== controller) return
    preview.value = res
    outline.value = res.full_outline
    previewStatus.value = '大纲生成成功，结果已回填右侧编辑框；尚未保存'
    outlineSaveMessage.value = '已生成/续写大纲（尚未保存），请点击“保存大纲”写入小说'
  } catch (err) {
    if (requestId !== previewRequestId || previewRequestController.value !== controller) return
    if (err instanceof APITimeoutError) {
      previewError.value = '生成大纲超过 5 分钟仍未完成，请稍后重试'
      previewStatus.value = null
    } else if (err instanceof DOMException && err.name === 'AbortError') {
      previewStatus.value = '大纲生成已取消，可以重新生成'
    } else {
      previewError.value = err instanceof Error ? err.message : '生成大纲失败'
      previewStatus.value = null
    }
  } finally {
    if (requestId === previewRequestId && previewRequestController.value === controller) {
      previewRequestController.value = null
      previewLoading.value = false
    }
  }
}

async function requestGenerationCancel(controller: AbortController) {
  if (
    generateAbort.value !== controller ||
    !cancelRequested.value ||
    !generationId.value ||
    !generationNovelId.value ||
    cancelInFlight.value
  ) {
    return
  }

  cancelInFlight.value = true
  try {
    await cancelGeneration(generationNovelId.value, generationId.value)
  } catch (err) {
    if (generateAbort.value !== controller || generationState.value !== 'cancelling') return
    if (err instanceof APIResponseError) {
      generationState.value = 'running'
      cancelRequested.value = false
      generateStatus.value = '取消请求被后端拒绝，可重试停止'
      return
    }
    generateError.value = err instanceof Error ? err.message : '取消请求未确认，请重试停止'
    generationState.value = 'running'
    cancelRequested.value = false
    generateStatus.value = '取消请求未确认，可重试停止'
  } finally {
    if (generateAbort.value === controller) {
      cancelInFlight.value = false
    }
  }
}

function stopGenerate() {
  const controller = generateAbort.value
  if (!controller || generationState.value !== 'running') return
  generationState.value = 'cancelling'
  cancelRequested.value = true
  generateStatus.value = '正在取消'
  generateError.value = null
  void requestGenerationCancel(controller)
}

function abortGenerationTransport() {
  generateAbort.value?.abort()
  generateAbort.value = null
}

function clearOutput() {
  output.value = ''
  outputChapterStart = 0
  meta.value = null
  generateError.value = null
  generateStatus.value = null
  persistedMessage.value = null
  savedChapterId.value = null
}

async function loadNovel() {
  novelLoading.value = true
  novelError.value = null
  try {
    const res = await getNovel(novelId.value, previewAbort.signal)
    idea.value = res.item.idea ?? ''
    outline.value = res.item.outline ?? ''
    lastSavedIdea.value = idea.value
    lastSavedOutline.value = outline.value
    await loadOutlinePhases()
  } catch (err) {
    novelError.value = err instanceof Error ? err.message : '加载失败'
  } finally {
    novelLoading.value = false
  }
}

async function saveOutline(signal: AbortSignal = previewAbort.signal): Promise<boolean> {
  if (isOutlineSaving.value || isGenerationActive.value) return false
  isOutlineSaving.value = true
  outlineSaveMessage.value = null
  try {
    const res = await updateNovel(
      novelId.value,
      {
        idea: idea.value,
        ...(legacyIsCurrent.value ? { outline: outline.value } : {}),
      },
      signal,
    )
    lastSavedIdea.value = res.item.idea ?? ''
    if (legacyIsCurrent.value) lastSavedOutline.value = res.item.outline ?? ''
    outlineSaveMessage.value = `已保存：${new Date(res.item.updated_at).toLocaleString()}`
    return true
  } catch (err) {
    outlineSaveMessage.value = err instanceof Error ? err.message : '保存失败'
    return false
  } finally {
    isOutlineSaving.value = false
  }
}
async function loadSaveChapters(): Promise<boolean> {
  const requestId = ++saveChaptersRequestId.value
  saveChaptersLoading.value = true
  saveChaptersError.value = null
  try {
    const chapters: ChapterItem[] = []
    const limit = 200
    for (let offset = 0; ; offset += limit) {
      const res = await listChapters(novelId.value, previewAbort.signal, { limit, offset })
      chapters.push(...res.items)
      if (res.items.length < limit) break
    }
    if (requestId !== saveChaptersRequestId.value) return true
    saveChapters.value = chapters
    if (!chapters.some(chapter => chapter.id === selectedChapterId.value)) {
      selectedChapterId.value = chapters[0]?.id ?? ''
    }
    // 未指定章节、且用户尚未手动改过序号时，默认续到“新章节”：最大序号 + 1，避免默认从第 1 章覆盖旧章。
    if (!chapterIndexTouched.value) {
      const maxOrder = chapters.reduce((max, chapter) => Math.max(max, chapter.order ?? 0), 0)
      chapterIndex.value = maxOrder + 1
    }
    return true
  } catch (err) {
    if (requestId !== saveChaptersRequestId.value) return false
    saveChaptersError.value = err instanceof Error ? err.message : '章节加载失败'
    return false
  } finally {
    if (requestId === saveChaptersRequestId.value) {
      saveChaptersLoading.value = false
    }
  }
}

function goEditSavedChapter() {
  if (!savedChapterId.value) return
  void router.push({ name: 'chapter-edit', params: { chapterId: savedChapterId.value } })
}


async function onGenerate() {
  if (isGenerationActive.value || isOutlineSaving.value) return
  generationPreparing.value = true
  generateError.value = null
  generateStatus.value = null
  meta.value = null

  let params: GenerateChapterRequest | null = null
  try {
    const baseParams = buildChapterParams()
    if (!baseParams.novel_id) {
      generateError.value = 'novel_id 缺失'
      return
    }
    if (!idea.value.trim() && !outline.value.trim()) {
      generateError.value = '需要先填写 Idea 或保存全书大纲'
      return
    }
    if (!(await loadSaveChapters())) {
      generateError.value = saveChaptersError.value || '无法确认生成目标'
      return
    }

    let target
    try {
      target = resolveGenerationTarget(
        saveTargetMode.value,
        Number(chapterIndex.value || 1),
        selectedChapterId.value,
        saveChapters.value,
      )
    } catch (err) {
      generateError.value = err instanceof Error ? err.message : '生成目标无效'
      return
    }
    if (target.overwrites || eventChapterCount.value > 0) {
      const batch = eventChapterCount.value > 0
      const ok = await confirmAction(
        batch
          ? {
              title: '开始连续写作批次',
              message: `从第 ${target.chapterIndex} 章开始，预计连续生成 ${eventChapterCount.value} 章。`,
              detail: '若起始章节已有正文，将被本批次覆盖。事件未写完时，可在下一批从结尾继续。',
              confirmText: '开始生成',
            }
          : {
              title: '覆盖该章节？',
              message: `第 ${target.chapterIndex} 章已有正文，生成结果将直接覆盖现有内容。`,
              detail: '此操作不可撤销。',
              tone: 'danger',
              confirmText: '覆盖生成',
            },
      )
      if (!ok) return
    }
    params = buildPersistedChapterParams(target.chapterId, target.chapterIndex)
  } finally {
    generationPreparing.value = false
  }
  if (!params) return

  abortGenerationTransport()
  output.value = ''
  outputChapterStart = 0
  generationState.value = 'running'
  generationId.value = null
  generationNovelId.value = String(params.novel_id)
  cancelRequested.value = false
  cancelInFlight.value = false
  persistedMessage.value = null
  savedChapterId.value = null

  const controller = new AbortController()
  generateAbort.value = controller

  try {
    const batchMode = Number(params.event_chapter_count ?? 0) >= 2
    const terminal = await streamGenerateChapter(params, controller.signal, (event) => {
      if (generateAbort.value !== controller) return
      const update = reduceGenerationEvent(event, generationState.value, cancelRequested.value, batchMode)
      if (update.generationId !== undefined) {
        generationId.value = update.generationId
        void requestGenerationCancel(controller)
      }
      if (update.meta !== undefined) meta.value = update.meta
      if (update.clearOutput) {
        output.value = ''
        outputChapterStart = 0
      }
      if (update.chapterStart) {
        const separator = `\n\n━━━━━━ 第 ${update.chapterStart.chapterIndex} 章 ━━━━━━\n\n`
        output.value = output.value.trim() ? `${output.value.replace(/\s+$/, '')}${separator}` : separator.trimStart()
        outputChapterStart = output.value.length
      }
      if (update.truncateCurrentChapter) output.value = output.value.slice(0, outputChapterStart)
      if (update.appendToken !== undefined) output.value += update.appendToken
      if (update.status !== undefined) generateStatus.value = update.status
      if (update.error !== undefined) generateError.value = update.error
    })

    if (generateAbort.value !== controller) return
    const terminalUpdate = reduceGenerationTerminal(terminal)
    generationState.value = terminalUpdate.state
    generateStatus.value = terminalUpdate.status
    generateError.value = terminalUpdate.error
    savedChapterId.value = terminalUpdate.persistedChapterId
    persistedMessage.value = terminalUpdate.persistedChapterIds.length > 1
      ? `${terminal.message || `已自动拆为 ${terminalUpdate.persistedChapterIds.length} 章`}：${terminalUpdate.persistedChapterIds.join('、')}`
      : terminalUpdate.persistedChapterId
        ? terminal.status === 'success'
          ? `正文已保存到章节 ${terminalUpdate.persistedChapterId}`
          : terminal.message || `正文已保存到章节 ${terminalUpdate.persistedChapterId}，请前往编辑页处理派生失败`
        : null
    if (terminalUpdate.persistedChapterId) {
      await loadSaveChapters()
      selectedChapterId.value = terminalUpdate.persistedChapterId
    } else {
      void loadSaveChapters()
    }
  } catch (err) {
    if (generateAbort.value !== controller) return
    if (err instanceof DOMException && err.name === 'AbortError') {
      return
    }
    generationState.value = 'error'
    generateStatus.value = '生成连接异常'
    generateError.value = err instanceof Error ? err.message : '生成失败'
  } finally {
    if (generateAbort.value === controller) {
      generateAbort.value = null
      generationId.value = null
      generationNovelId.value = null
      cancelRequested.value = false
      cancelInFlight.value = false
    }
  }
}

onUnmounted(() => {
  previewAbort.abort()
  previewRequestController.value?.abort()
  previewSaveController.value?.abort()
  abortGenerationTransport()
})

onMounted(() => {
  const requestedChapter = Number(route.query.chapter)
  if (Number.isInteger(requestedChapter) && requestedChapter > 0) {
    chapterIndex.value = requestedChapter
    chapterIndexTouched.value = true
    saveTargetMode.value = 'byIndex'
  }
  void loadNovel()
  void loadSaveChapters()
})
</script>

<template>
  <div class="min-h-screen bg-cream">
    <TopNav title="AI Novel Studio" />

    <div class="mx-auto max-w-6xl px-4 py-6">
      <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div class="text-lg font-semibold text-ink">
            创作工作台
          </div>
          <div class="mt-1 text-xs text-muted">
            novel #{{ novelId }}
          </div>
        </div>
        <div class="inline-flex rounded-lg border border-line bg-paper p-1">
          <button
            class="rounded-md px-4 py-1.5 text-xs font-semibold transition"
            :class="activeTab === 'create' ? 'bg-accent text-ink' : 'text-ink-soft hover:text-ink'"
            type="button"
            @click="activeTab = 'create'"
          >
            创作
          </button>
          <button
            class="rounded-md px-4 py-1.5 text-xs font-semibold transition"
            :class="activeTab === 'outline' ? 'bg-accent text-ink' : 'text-ink-soft hover:text-ink'"
            type="button"
            @click="activeTab = 'outline'"
          >
            大纲
          </button>
        </div>
      </div>

      <div v-show="activeTab === 'outline'" class="mb-4 rounded-lg border border-line bg-paper p-6">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div class="text-sm font-semibold text-ink">
              全书主线与情节阶段
            </div>
            <div class="mt-1 text-xs text-muted">
              建议先生成/编辑主线与情节阶段，再生成章节
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <span
              class="rounded border px-2 py-0.5 text-[11px]"
              :class="outlineDirty ? 'border-amber-500/40 bg-amber-500/10 text-amber-700' : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700'"
            >
              {{ outlineDirty ? '未保存' : '已保存' }}
            </span>
            <button
              class="rounded-md bg-accent px-3 py-2 text-xs font-semibold text-ink transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
              :disabled="isOutlineSaving || !outlineDirty || isGenerationActive"
              type="button"
              @click="() => { void saveOutline() }"
            >
              {{ isOutlineSaving ? '保存中...' : '保存大纲' }}
            </button>
            <button
              class="rounded-md border border-line bg-cream-deep px-3 py-2 text-xs font-semibold text-ink transition hover:bg-line disabled:cursor-not-allowed disabled:opacity-60"
              :disabled="novelLoading"
              type="button"
              @click="loadNovel"
            >
              {{ novelLoading ? '加载中...' : '重新加载' }}
            </button>
          </div>
        </div>

        <div
          v-if="outlineSaveMessage"
          class="mt-3 text-[11px] text-muted"
        >
          {{ outlineSaveMessage }}
        </div>
        <div
          v-if="novelError"
          class="mt-2 text-[11px] text-red-600"
        >
          {{ novelError }}
        </div>

        <div class="mt-3 text-xs text-muted">
          阶段可独立编辑和保存。剧情发生变化时，使用“按当前剧情重规划”只生成未完成阶段，不会自动覆盖已冻结阶段。
        </div>
        <button
          class="mt-3 rounded-md border border-amber-400/60 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-700 transition hover:bg-amber-500/20 disabled:cursor-not-allowed disabled:opacity-60"
          :disabled="replanLoading || previewLoading || isGenerationActive || !outline.trim()"
          type="button"
          @click="() => { void replanUnfinished() }"
        >
          {{ replanLoading ? '重规划中...' : '按当前剧情重规划未完成阶段' }}
        </button>
        <div
          v-if="replanPreview.length"
          class="mt-3 rounded-md border border-amber-400/20 bg-amber-500/10 p-3"
        >
          <div class="text-xs font-semibold text-amber-700">
            后续阶段候选（仅预览，尚未保存）
          </div>
          <button
            class="mt-3 rounded border border-amber-300/60 px-2 py-1 text-[10px] font-semibold text-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
            type="button"
            @click="applyReplanPreview"
          >
            将候选加入编辑列表
          </button>
          <div
            v-for="phase in replanPreview"
            :key="phase.id"
            class="mt-2 text-xs text-amber-700"
          >
            <div class="font-semibold">
              阶段 {{ phase.ordinal }} · {{ phase.title }}
            </div>
            <div class="mt-1">
              {{ phase.goal }}
            </div>
            <div class="mt-1 text-amber-700">
              {{ phase.events.join('；') }}
            </div>
          </div>
        </div>
        <div
          v-if="outlinePhasesError"
          class="mt-3 rounded-md border border-red-400/20 bg-red-500/10 p-3 text-xs text-red-700"
        >
          {{ outlinePhasesError }}
        </div>
        <div
          v-if="phaseSaveMessage"
          class="mt-3 rounded-md border border-accent-soft bg-accent-soft p-3 text-xs text-accent-ink"
        >
          {{ phaseSaveMessage }}
        </div>
        <div
          v-if="legacyUnparsed"
          class="mt-3 rounded-md border border-amber-400/20 bg-amber-500/10 p-3 text-xs text-amber-700"
        >
          当前大纲为旧版自由格式文本，无法拆分为独立阶段。请先在下方「兼容文本视图」中整理成标准阶段格式（每段以「阶段N｜标题」开头），或直接清空后重新规划。
        </div>
        <div
          v-if="outlinePhases.length"
          class="mt-4 space-y-3"
        >
          <div class="text-xs font-semibold text-ink-soft">
            独立阶段大纲
          </div>
          <div
            v-for="phase in outlinePhases"
            :key="phase.id"
            class="rounded-md border border-line bg-cream-deep p-3"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="text-xs font-semibold text-ink">
                阶段 {{ phase.ordinal }} · {{ phase.title }}
              </div>
              <div class="flex items-center gap-2">
                <span class="rounded border border-line-strong px-2 py-0.5 text-[10px] text-muted">
                  {{ phase.status }} · v{{ phase.version }}
                </span>
                <button
                  class="rounded border border-accent px-2 py-1 text-[10px] font-semibold text-accent-ink disabled:cursor-not-allowed disabled:opacity-50"
                  :disabled="phaseSavingId !== null || phase.status === 'frozen'"
                  type="button"
                  @click="() => { void savePhase(phase) }"
                >
                  {{ phaseSavingId === phase.id ? '保存中...' : '保存阶段' }}
                </button>
              </div>
            </div>
            <input
              v-model="phase.title"
              class="mt-2 w-full rounded border border-line bg-cream-deep px-2 py-1.5 text-xs text-ink disabled:opacity-60"
              :disabled="phase.status === 'frozen'"
            >
            <textarea
              v-model="phase.goal"
              class="mt-2 min-h-16 w-full rounded border border-line bg-cream-deep px-2 py-1.5 text-xs text-ink disabled:opacity-60"
              :disabled="phase.status === 'frozen'"
              placeholder="阶段目标"
            />
            <div
              v-for="(event, eventIndex) in phase.events"
              :key="`${phase.id}-${eventIndex}`"
              class="mt-2 flex gap-2"
            >
              <span class="pt-1 text-[11px] text-muted">{{ eventIndex + 1 }}.</span>
              <input
                v-model="phase.events[eventIndex]"
                class="w-full rounded border border-line bg-cream-deep px-2 py-1.5 text-xs text-ink disabled:opacity-60"
                :disabled="phase.status === 'frozen'"
              >
            </div>
            <div class="mt-2 grid gap-2 md:grid-cols-2">
              <input
                v-model="phase.causal_hook"
                class="rounded border border-line bg-cream-deep px-2 py-1.5 text-xs text-ink disabled:opacity-60"
                :disabled="phase.status === 'frozen'"
                placeholder="因果牵引"
              >
              <input
                v-model="phase.end_state"
                class="rounded border border-line bg-cream-deep px-2 py-1.5 text-xs text-ink disabled:opacity-60"
                :disabled="phase.status === 'frozen'"
                placeholder="阶段终点"
              >
            </div>
          </div>
        </div>

        <div class="mt-4 grid gap-4 lg:grid-cols-2">
          <div>
            <div class="text-xs font-semibold text-ink-soft">
              Idea（小说核心设定）
            </div>
            <textarea
              v-model="idea"
              class="mt-2 min-h-28 w-full resize-y rounded-md border border-line bg-cream-deep px-3 py-2 text-sm text-ink outline-none focus:border-accent"
              placeholder="一句话或一段话描述故事核心设定"
            />
            <div class="mt-3 flex items-center gap-2">
              <span class="text-xs text-muted">参考章节范围（可选）：</span>
              <div class="flex items-center gap-1 text-xs">
                <span class="text-muted">第</span>
                <input
                  v-model.number="outlineStart"
                  type="number"
                  min="1"
                  class="w-14 rounded border border-line bg-cream-deep px-1 py-1 text-center text-ink outline-none focus:border-accent"
                >
                <span class="text-muted">到</span>
                <input
                  v-model.number="outlineEnd"
                  type="number"
                  min="1"
                  class="w-14 rounded border border-line bg-cream-deep px-1 py-1 text-center text-ink outline-none focus:border-accent"
                >
                <span class="text-muted">章（只用于估计阶段跨度，不要求一章一个事件）</span>
              </div>
              <button
                class="rounded-md border border-accent bg-accent-soft px-3 py-2 text-xs font-semibold text-accent-ink transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
                :disabled="previewLoading || isOutlineSaving"
                type="button"
                @click="onExtendOutline"
              >
                {{ previewLoading ? '生成中...' : '生成/续写大纲' }}
              </button>
            </div>
          </div>

          <div>
            <div class="text-xs font-semibold text-ink-soft">
              Full Outline（兼容文本视图）
            </div>
            <textarea
              v-model="outline"
              class="mt-2 min-h-64 w-full resize-y rounded-md border border-line bg-cream-deep px-3 py-2 text-sm text-ink outline-none focus:border-accent disabled:cursor-not-allowed disabled:opacity-60"
              :disabled="outlinePhases.length > 0"
              :placeholder="outlinePhases.length > 0 ? '已启用独立阶段大纲，此文本视图只读（由上方阶段生成）' : '旧版兼容文本；新阶段请优先在上方阶段卡片中编辑'"
            />
          </div>
        </div>
      </div>

      <div v-show="activeTab === 'create'" class="grid gap-4 lg:grid-cols-2">
        <div class="space-y-4">
          <div class="rounded-lg border border-line bg-paper p-6">
            <div class="text-sm font-semibold text-ink">
              输入
            </div>

            <div class="mt-4 grid gap-4 md:grid-cols-2">
              <div>
                <div class="text-xs font-semibold text-ink-soft">
                  章节序号
                </div>
                <input
                  v-model.number="chapterIndex"
                  class="mt-2 w-full rounded-md border border-line bg-cream-deep px-3 py-2 text-sm text-ink outline-none focus:border-accent disabled:cursor-not-allowed disabled:opacity-60"
                  type="number"
                  min="1"
                  :disabled="isGenerationActive"
                  @input="chapterIndexTouched = true"
                >
              </div>

              <div class="flex items-end justify-between gap-3">
                <router-link
                  class="inline-flex w-full items-center justify-center rounded-md border border-line bg-cream-deep px-3 py-2 text-xs font-semibold text-ink transition hover:bg-line"
                  :to="{ name: 'novel-reader', params: { novelId } }"
                >
                  阅读整本
                </router-link>
                <router-link
                  class="inline-flex w-full items-center justify-center rounded-md border border-line bg-cream-deep px-3 py-2 text-xs font-semibold text-ink transition hover:bg-line"
                  :to="{ name: 'home' }"
                >
                  返回列表
                </router-link>
              </div>
            </div>

            <div class="mt-4">
              <div class="text-xs font-semibold text-ink-soft">
                本章推进节奏
              </div>
              <div class="mt-2 flex flex-wrap gap-2">
                <button
                  class="rounded-md border px-3 py-1.5 text-xs font-semibold transition"
                  :class="
                    pacingPreset === 'slow-burn'
                      ? 'border-accent bg-accent-soft text-accent-ink'
                      : 'border-line bg-cream-deep text-ink-soft hover:bg-line'
                  "
                  type="button"
                  @click="pacingPreset = 'slow-burn'"
                >
                  慢推进（推荐）
                </button>
                <button
                  class="rounded-md border px-3 py-1.5 text-xs font-semibold transition"
                  :class="
                    pacingPreset === 'cliffhanger'
                      ? 'border-accent bg-accent-soft text-accent-ink'
                      : 'border-line bg-cream-deep text-ink-soft hover:bg-line'
                  "
                  type="button"
                  @click="pacingPreset = 'cliffhanger'"
                >
                  强悬念结尾
                </button>
                <button
                  class="rounded-md border px-3 py-1.5 text-xs font-semibold transition"
                  :class="
                    pacingPreset === 'normal'
                      ? 'border-accent bg-accent-soft text-accent-ink'
                      : 'border-line bg-cream-deep text-ink-soft hover:bg-line'
                  "
                  type="button"
                  @click="pacingPreset = 'normal'"
                >
                  普通
                </button>
              </div>
            </div>

            <div class="mt-4">
              <div class="text-xs font-semibold text-ink-soft">
                生成方式
              </div>
              <div class="mt-2 flex flex-wrap gap-2">
                <button
                  v-for="option in [{ value: 0, label: '单章生成' }, { value: 2, label: '连续2章' }, { value: 3, label: '连续3章' }]"
                  :key="option.value"
                  class="rounded-md border px-3 py-1.5 text-xs font-semibold transition"
                  :class="eventChapterCount === option.value ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line bg-cream-deep text-ink-soft hover:bg-line'"
                  :disabled="isGenerationActive"
                  type="button"
                  @click="eventChapterCount = option.value as 0 | 2 | 3"
                >
                  {{ option.value ? `预计连续 ${option.value} 章` : option.label }}
                </button>
              </div>
              <div class="mt-2 text-[11px] text-muted">
                连续模式是一次写作批次：从指定章节连续推进，预计生成 2/3 章。章数只是窗口参考，不保证事件在本批次结束；事件未完时下一批会从最后现场继续，不会为了凑章数压缩过渡。
              </div>
            </div>

            <div class="mt-4">
              <div class="text-xs font-semibold text-ink-soft">
                编辑备注（可选）
              </div>
              <textarea
                v-model="editorNotes"
                class="mt-2 min-h-20 w-full resize-y rounded-md border border-line bg-cream-deep px-3 py-2 text-sm text-ink outline-none focus:border-accent"
                placeholder="例如：语气更克制、节奏更快、减少旁白"
              />
            </div>

            <div class="mt-4">
              <div class="text-xs font-semibold text-ink-soft">
                手工上下文（可选）
              </div>
              <textarea
                v-model="manualContext"
                class="mt-2 min-h-20 w-full resize-y rounded-md border border-line bg-cream-deep px-3 py-2 text-sm text-ink outline-none focus:border-accent"
                placeholder="例如：上一章关键剧情、人物关系补充"
              />
              <div class="mt-2 text-[11px] text-muted">
                当前后端以 query 参数接收上下文，内容过长可能会触发 URL 长度限制
              </div>
            </div>

            <div class="mt-4 rounded-md border border-line bg-cream-deep p-4">
              <div class="text-xs font-semibold text-ink-soft">
                生成并保存到
              </div>
              <div class="mt-2 flex flex-wrap gap-2">
                <button
                  class="rounded-md border px-3 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-60"
                  :class="saveTargetMode === 'byIndex' ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line bg-cream-deep text-ink-soft hover:bg-line'"
                  :disabled="isGenerationActive"
                  type="button"
                  @click="saveTargetMode = 'byIndex'"
                >
                  按章节序号
                </button>
                <button
                  class="rounded-md border px-3 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-60"
                  :class="saveTargetMode === 'existing' ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line bg-cream-deep text-ink-soft hover:bg-line'"
                  :disabled="isGenerationActive"
                  type="button"
                  @click="saveTargetMode = 'existing'"
                >
                  覆盖已有章节
                </button>
                <button
                  class="rounded-md border px-3 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-60"
                  :class="saveTargetMode === 'new' ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line bg-cream-deep text-ink-soft hover:bg-line'"
                  :disabled="isGenerationActive"
                  type="button"
                  @click="saveTargetMode = 'new'"
                >
                  新建下一章
                </button>
              </div>
              <div
                v-if="saveTargetMode === 'byIndex'"
                class="mt-2 text-[11px] text-muted"
              >
                使用上方章节序号；已存在时覆盖同一章节，不存在时创建。
              </div>
              <div
                v-else-if="saveTargetMode === 'existing'"
                class="mt-3 flex flex-wrap items-center gap-2"
              >
                <select
                  v-model="selectedChapterId"
                  class="w-full rounded-md border border-line bg-cream-deep px-3 py-2 text-sm text-ink outline-none focus:border-accent md:w-auto"
                  :disabled="saveChaptersLoading || isGenerationActive"
                >
                  <option value="">
                    请选择章节
                  </option>
                  <option
                    v-for="c in saveChapters"
                    :key="c.id"
                    :value="c.id"
                  >
                    {{ c.title || `第${c.order}章` }}
                  </option>
                </select>
                <button
                  class="rounded-md border border-line bg-cream-deep px-3 py-2 text-xs font-semibold text-ink transition hover:bg-line disabled:cursor-not-allowed disabled:opacity-60"
                  :disabled="saveChaptersLoading || isGenerationActive"
                  type="button"
                  @click="loadSaveChapters"
                >
                  {{ saveChaptersLoading ? '加载中...' : '刷新章节' }}
                </button>
              </div>
              <div
                v-else
                class="mt-2 text-[11px] text-muted"
              >
                自动使用当前最大章节序号加一。
              </div>
              <div
                v-if="saveChaptersError"
                class="mt-2 text-[11px] text-red-600"
              >
                {{ saveChaptersError }}
              </div>
            </div>

            <div class="mt-5 flex flex-wrap items-center gap-3">
              <button
                class="inline-flex items-center justify-center rounded-md border border-line bg-cream-deep px-4 py-2 text-xs font-semibold text-ink transition hover:bg-line disabled:cursor-not-allowed disabled:opacity-60"
                :disabled="previewLoading"
                type="button"
                @click="onPreview"
              >
                {{ previewLoading ? '预览中...' : '预览上下文' }}
              </button>

              <button
                class="inline-flex items-center justify-center rounded-md bg-accent px-4 py-2 text-xs font-semibold text-ink transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
                :disabled="isGenerationActive || isOutlineSaving"
                type="button"
                @click="onGenerate"
              >
                {{ isGenerationActive ? (generationState === 'cancelling' ? '正在取消...' : '生成中...') : '开始生成章节' }}
              </button>

              <button
                class="inline-flex items-center justify-center rounded-md border border-red-500/40 bg-red-500/10 px-4 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-500/15 disabled:cursor-not-allowed disabled:opacity-60"
                :disabled="generationState !== 'running'"
                type="button"
                @click="stopGenerate"
              >
                {{ generationState === 'cancelling' ? '正在取消...' : '停止' }}
              </button>

              <button
                class="inline-flex items-center justify-center rounded-md border border-line bg-cream-deep px-4 py-2 text-xs font-semibold text-ink transition hover:bg-line disabled:cursor-not-allowed disabled:opacity-60"
                :disabled="isGenerationActive"
                type="button"
                @click="clearOutput"
              >
                清空输出
              </button>
            </div>
          </div>

          <div class="rounded-lg border border-line bg-paper p-6">
            <div class="text-sm font-semibold text-ink">
              生成输出
            </div>

            <div
              v-if="generateStatus"
              class="mt-2 text-xs text-muted"
            >
              {{ generateStatus }}
            </div>
            <div
              v-if="generateError"
              class="mt-3 rounded-md border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-700"
            >
              {{ generateError }}
            </div>

            <textarea
              v-model="output"
              class="mt-4 min-h-80 w-full resize-y rounded-md border border-line bg-cream-deep px-3 py-2 text-sm text-ink outline-none"
              placeholder="这里会实时显示 SSE 输出"
              readonly
            />
            <div class="mt-2 text-[11px] text-muted">
              生成结果由后端直接保存；如需修改正文，请进入章节编辑页。
            </div>
            <div
              v-if="persistedMessage"
              class="mt-3 rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700"
            >
              {{ persistedMessage }}
            </div>
            <button
              v-if="savedChapterId"
              class="mt-3 rounded-md border border-line bg-cream-deep px-3 py-2 text-xs font-semibold text-ink transition hover:bg-line"
              type="button"
              @click="goEditSavedChapter"
            >
              去编辑已保存章节
            </button>
          </div>
        </div>

        <div class="space-y-4">
          <div class="rounded-lg border border-line bg-paper p-6">
            <div class="text-sm font-semibold text-ink">
              上下文预览
            </div>

            <div
              v-if="meta && isGenerationActive"
              class="mt-3 rounded-md border border-accent bg-accent-soft p-3 text-xs text-accent-ink"
            >
              <div class="font-semibold">
                连续批次进行中
              </div>
              <div class="mt-1 text-[11px]">
                <span v-if="meta.chapter_count">预计 {{ meta.chapter_count }} 章写作窗口</span>
                <span v-if="meta.chapter_count"> · </span>
                <span>当前推进至第 {{ meta.chapter_index }} 章</span>
              </div>
            </div>

            <div
              v-if="previewStatus"
              class="mt-3 rounded-md border border-accent-soft bg-accent-soft p-3 text-xs text-accent-ink"
            >
              {{ previewStatus }}
            </div>
            <div
              v-if="previewError"
              class="mt-3 rounded-md border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-700"
            >
              {{ previewError }}
            </div>

            <div
              v-else-if="!preview && !previewLoading"
              class="mt-3 text-xs text-muted"
            >
              点击“预览上下文”生成场景卡与共创上下文。
            </div>

            <div
              v-else-if="preview"
              class="mt-4 space-y-4"
            >
              <div
                v-if="meta"
                class="rounded-md border border-line bg-cream-deep p-3"
              >
                <div class="text-xs font-semibold text-ink-soft">
                  生成上下文摘要
                </div>
                <div class="mt-2 grid gap-2 text-[11px] text-muted sm:grid-cols-3">
                  <span>连续批次起始：第 {{ meta.chapter_index }} 章</span>
                  <span>预计生成 {{ meta.chapter_count }} 章写作窗口</span>
                  <span>上下文 {{ meta.context_stats.context_lines }} 行 / 场景卡 {{ meta.context_stats.scene_card_lines }} 行</span>
                </div>
              </div>

              <div>
                <div class="text-xs font-semibold text-ink-soft">
                  Full Outline
                </div>
                <textarea
                  v-model="preview.full_outline"
                  class="mt-2 min-h-32 w-full resize-y rounded-md border border-line bg-cream-deep px-3 py-2 text-sm text-ink outline-none focus:border-accent"
                />
                <div class="mt-2 flex items-center gap-2">
                  <button
                    class="rounded-md border border-accent bg-accent-soft px-3 py-1.5 text-[11px] font-semibold text-accent-ink transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
                    :disabled="isOutlineSaving || isGenerationActive"
                    type="button"
                    @click="savePreviewOutline"
                  >
                    {{ isOutlineSaving ? '保存中...' : '将此大纲保存到小说' }}
                  </button>
                  <span
                    v-if="outlineSaveMessage"
                    class="text-[11px] text-emerald-700"
                  >{{ outlineSaveMessage }}</span>
                </div>
              </div>

              <div>
                <div class="text-xs font-semibold text-ink-soft">
                  Scene Card
                </div>
                <textarea
                  :value="preview.scene_card"
                  class="mt-2 min-h-40 w-full resize-y rounded-md border border-line bg-cream-deep px-3 py-2 text-sm text-ink outline-none focus:border-accent"
                  readonly
                />
              </div>

              <div>
                <div class="text-xs font-semibold text-ink-soft">
                  Context
                </div>
                <textarea
                  :value="preview.context"
                  class="mt-2 min-h-56 w-full resize-y rounded-md border border-line bg-cream-deep px-3 py-2 text-sm text-ink outline-none focus:border-accent"
                  readonly
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
