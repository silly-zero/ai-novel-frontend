<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import TopNav from '@/components/TopNav.vue'
import GenerationOutputCard from '@/components/GenerationOutputCard.vue'
import GenerationForm from '@/components/GenerationForm.vue'
import OutlinePanel from '@/components/OutlinePanel.vue'
import ContextPreviewCard from '@/components/ContextPreviewCard.vue'
import {
  APIResponseError,
  APITimeoutError,
  cancelGeneration,
  getChapter,
  getNovel,
  listChapters,
  createOutlinePhase,
  getOutline,
  patchOutlinePhase,
  previewContext,
  streamGenerateChapter,
  updateNovel,
} from '@/utils/api'
import type { ChapterItem, DerivedStatus, GenerateChapterRequest, GenerationContextMeta, GenerationTokenUsage, OutlinePhase, PreviewContextResponse, PreviewContextParams } from '@/utils/api'
import {
  reduceGenerationEvent,
  reduceGenerationTerminal,
} from '@/utils/generationState'
import type { GenerationUIState } from '@/utils/generationState'
import { resolveGenerationTarget, type GenerationTargetMode } from '@/utils/generationTarget'
import { confirmAction } from '@/utils/confirm'
import { derivedPollLabel, nextDerivedPollDelay } from '@/utils/derivedState'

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

// setupStep 反映新小说创作流程进度：1=已有 Idea、2=已有大纲/阶段、3=已有章节。
const setupStep = computed(() => {
  if (saveChapters.value.length > 0) return 3
  if (outlinePhases.value.length > 0 || outline.value.trim()) return 2
  if (idea.value.trim()) return 1
  return 0
})

const preview = ref<PreviewContextResponse | null>(null)
const previewLoading = ref(false)
const previewError = ref<string | null>(null)
const previewStatus = ref<string | null>(null)
// liveContext 标记 preview 当前展示的是生成时实际使用的上下文快照（只读），
// 而非手动点击「预览上下文」得到的可编辑结果。
const liveContext = ref(false)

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
const generationUsage = ref<GenerationTokenUsage | null>(null)
const derivedStatus = ref<DerivedStatus | undefined>(undefined)
let derivedPollTimer: ReturnType<typeof setTimeout> | null = null
let derivedPollToken = 0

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
    // 后端已在同一事务里把阶段渲染回 novel.outline；同步本地副本，避免旧文本继续随生成请求发出。
    outline.value = response.outline
    lastSavedOutline.value = response.outline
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
  liveContext.value = false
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
  liveContext.value = false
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
  generationUsage.value = null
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
    // 新小说还没有 Idea 或大纲时，默认停在「大纲」标签页，引导先填想法/生成大纲再写章节。
    if (!idea.value.trim() && !outline.value.trim()) {
      activeTab.value = 'outline'
    }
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

function stopDerivedPoll() {
  derivedPollToken++
  if (derivedPollTimer) {
    clearTimeout(derivedPollTimer)
    derivedPollTimer = null
  }
}

// pollDerivedStatus 在章节落库后轮询派生处理状态（记忆/角色/世界观），
// 派生在后台进行，terminal 成功时通常仍为 Pending。达到上限或页面卸载时停止。
function pollDerivedStatus(chapterId: string, attempts = 0) {
  const token = ++derivedPollToken
  void getChapter(chapterId, previewAbort.signal)
    .then((res) => {
      if (token !== derivedPollToken) return
      const status = res.item.derived_status
      derivedStatus.value = status
      const delay = nextDerivedPollDelay(status, attempts)
      if (delay !== null) {
        derivedPollTimer = setTimeout(() => pollDerivedStatus(chapterId, attempts + 1), delay)
      } else {
        derivedPollTimer = null
        // 终态后刷新章节列表，确保列表里的派生状态同步。
        if (status !== 'Pending') void loadSaveChapters()
      }
    })
    .catch(() => {
      if (token !== derivedPollToken) return
      derivedPollTimer = null
    })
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
  // 清掉上一次（可能是手动预览的）上下文，等本次 context_detail 到达后只读展示。
  preview.value = null
  previewStatus.value = null
  previewError.value = null
  liveContext.value = false
  generationState.value = 'running'
  generationId.value = null
  generationNovelId.value = String(params.novel_id)
  cancelRequested.value = false
  cancelInFlight.value = false
  persistedMessage.value = null
  savedChapterId.value = null
  generationUsage.value = null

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
      // context_detail 是本次生成实际喂给模型的上下文正文：写入 preview 只读展示。
      if (update.contextDetail !== undefined) {
        const detail = update.contextDetail
        preview.value = {
          novel_id: String(params.novel_id),
          chapter_index: detail.chapter_index,
          full_outline: detail.full_outline,
          outline: detail.outline,
          scene_card: detail.scene_card,
          context: detail.context,
          editor_notes: detail.editor_notes,
          manual_context: detail.manual_context,
        }
        previewStatus.value = '本次生成实际使用的上下文'
        previewError.value = null
        liveContext.value = true
      }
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
    generationUsage.value = terminalUpdate.usage
    persistedMessage.value = terminalUpdate.persistedChapterIds.length > 1
      ? `${terminal.message || `已自动拆为 ${terminalUpdate.persistedChapterIds.length} 章`}：${terminalUpdate.persistedChapterIds.join('、')}`
      : terminalUpdate.persistedChapterId
        ? terminal.status === 'success'
          ? `正文已保存到章节 ${terminalUpdate.persistedChapterId}`
          : terminal.message || `正文已保存到章节 ${terminalUpdate.persistedChapterId}，请前往编辑页处理派生失败`
        : null
    stopDerivedPoll()
    derivedStatus.value = undefined
    if (terminalUpdate.persistedChapterId) {
      await loadSaveChapters()
      selectedChapterId.value = terminalUpdate.persistedChapterId
      derivedStatus.value = 'Pending'
      pollDerivedStatus(terminalUpdate.persistedChapterId)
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
  stopDerivedPoll()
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

      <div class="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-paper px-4 py-2 text-[11px] text-muted">
        <span class="font-semibold text-ink-soft">创作步骤</span>
        <span :class="setupStep >= 1 ? 'text-emerald-700' : 'text-accent-ink'">① 填写 Idea</span>
        <span>→</span>
        <span :class="setupStep >= 2 ? 'text-emerald-700' : setupStep === 1 ? 'text-accent-ink' : ''">② 生成/编辑大纲与阶段</span>
        <span>→</span>
        <span :class="setupStep >= 3 ? 'text-emerald-700' : setupStep === 2 ? 'text-accent-ink' : ''">③ 生成章节</span>
        <span
          v-if="setupStep < 3"
          class="ml-auto"
        >
          <button
            class="rounded border border-accent bg-accent-soft px-2 py-0.5 font-semibold text-accent-ink transition hover:bg-accent-hover"
            type="button"
            @click="activeTab = setupStep <= 1 ? 'outline' : 'create'"
          >
            {{ setupStep <= 1 ? '去填写 Idea / 大纲' : '去生成章节' }}
          </button>
        </span>
      </div>

      <OutlinePanel
        v-show="activeTab === 'outline'"
        v-model:idea="idea"
        v-model:outline="outline"
        v-model:outline-start="outlineStart"
        v-model:outline-end="outlineEnd"
        :outline-phases="outlinePhases"
        :outline-phases-error="outlinePhasesError"
        :phase-saving-id="phaseSavingId"
        :phase-save-message="phaseSaveMessage"
        :outline-dirty="outlineDirty"
        :is-outline-saving="isOutlineSaving"
        :is-generation-active="isGenerationActive"
        :novel-loading="novelLoading"
        :novel-error="novelError"
        :outline-save-message="outlineSaveMessage"
        :replan-loading="replanLoading"
        :replan-error="replanError"
        :replan-preview="replanPreview"
        :legacy-unparsed="legacyUnparsed"
        :preview-loading="previewLoading"
        @save-outline="() => { void saveOutline() }"
        @reload-novel="loadNovel"
        @replan-unfinished="() => { void replanUnfinished() }"
        @apply-replan-preview="applyReplanPreview"
        @save-phase="(phase) => { void savePhase(phase) }"
        @extend-outline="() => { void onExtendOutline() }"
      />

      <div
        v-show="activeTab === 'create'"
        class="grid gap-4 lg:grid-cols-2"
      >
        <div class="space-y-4">
          <GenerationForm
            v-model:chapter-index="chapterIndex"
            v-model:chapter-index-touched="chapterIndexTouched"
            v-model:pacing-preset="pacingPreset"
            v-model:event-chapter-count="eventChapterCount"
            v-model:editor-notes="editorNotes"
            v-model:manual-context="manualContext"
            v-model:save-target-mode="saveTargetMode"
            v-model:selected-chapter-id="selectedChapterId"
            :novel-id="novelId"
            :save-chapters="saveChapters"
            :save-chapters-loading="saveChaptersLoading"
            :save-chapters-error="saveChaptersError"
            :preview-loading="previewLoading"
            :is-generation-active="isGenerationActive"
            :is-outline-saving="isOutlineSaving"
            :generation-state="generationState"
            @load-save-chapters="() => { void loadSaveChapters() }"
            @preview="() => { void onPreview() }"
            @generate="() => { void onGenerate() }"
            @stop="stopGenerate"
            @clear-output="clearOutput"
          />

          <GenerationOutputCard
            :output="output"
            :generate-status="generateStatus"
            :generate-error="generateError"
            :persisted-message="persistedMessage"
            :saved-chapter-id="savedChapterId"
            :derived-label="derivedPollLabel(derivedStatus)"
            :derived-status="derivedStatus"
            :usage="generationUsage"
            @edit-saved="goEditSavedChapter"
          />
        </div>

        <div class="space-y-4">
          <ContextPreviewCard
            v-model:preview="preview"
            :meta="meta"
            :preview-loading="previewLoading"
            :preview-status="previewStatus"
            :preview-error="previewError"
            :is-generation-active="isGenerationActive"
            :is-outline-saving="isOutlineSaving"
            :outline-save-message="outlineSaveMessage"
            :read-only="liveContext"
            @save-outline="savePreviewOutline"
          />
        </div>
      </div>
    </div>
  </div>
</template>
