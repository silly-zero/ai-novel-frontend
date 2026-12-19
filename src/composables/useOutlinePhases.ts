import { ref, type Ref } from 'vue'
import {
  createOutlinePhase,
  deleteOutlinePhase,
  getOutline,
  patchOutlinePhase,
  previewContext,
  reorderOutlinePhase,
  type OutlinePhase,
  type PreviewContextParams,
} from '@/utils/api'
import { confirmAction } from '@/utils/confirm'

type UseOutlinePhasesOptions = {
  novelId: Ref<string>
  outline: Ref<string>
  lastSavedOutline: Ref<string>
  isGenerationActive: Ref<boolean>
  buildReplanParams: () => PreviewContextParams
  onPreviewStatus: (status: string | null) => void
  signal: AbortSignal
}

// 独立阶段大纲：加载、保存、排序、删除与“按当前剧情重规划未完成阶段”。
export function useOutlinePhases(options: UseOutlinePhasesOptions) {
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

  const { novelId, outline, lastSavedOutline, isGenerationActive, buildReplanParams, onPreviewStatus, signal } = options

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

  async function reorderPhase(phase: OutlinePhase, direction: 'up' | 'down') {
    if (phaseSavingId.value || isGenerationActive.value) return
    phaseSavingId.value = phase.id
    phaseSaveMessage.value = null
    try {
      const response = await reorderOutlinePhase(novelId.value, phase.id, direction)
      outlinePhases.value = response.phases
      outline.value = response.outline
      lastSavedOutline.value = response.outline
      phaseSaveMessage.value = `阶段已${direction === 'up' ? '上移' : '下移'}`
    } catch (err) {
      phaseSaveMessage.value = err instanceof Error ? err.message : '阶段排序失败'
    } finally {
      phaseSavingId.value = null
    }
  }

  async function deletePhase(phase: OutlinePhase) {
    if (phaseSavingId.value || phase.status === 'frozen') return
    const ok = await confirmAction({
      title: '删除阶段',
      message: `确认删除阶段 ${phase.ordinal}「${phase.title}」？`,
      detail: '删除后会重新生成全书大纲文本，不可恢复。',
      tone: 'danger',
    })
    if (!ok) return
    phaseSavingId.value = phase.id
    phaseSaveMessage.value = null
    try {
      const response = await deleteOutlinePhase(novelId.value, phase.id)
      outlinePhases.value = outlinePhases.value.filter(item => item.id !== phase.id)
      phasePersistence.value.delete(phase.id)
      outline.value = response.outline
      lastSavedOutline.value = response.outline
      phaseSaveMessage.value = `阶段 ${phase.ordinal} 已删除`
    } catch (err) {
      phaseSaveMessage.value = err instanceof Error ? err.message : '阶段删除失败'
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
      const response = await previewContext({
        ...buildReplanParams(),
        outline_mode: 'replan_unfinished',
        existing_outline: outline.value.trim(),
      }, signal)
      replanPreview.value = response.generated_phases ?? []
      onPreviewStatus('已生成后续阶段候选；未修改或保存现有阶段')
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

  return {
    outlinePhases,
    outlinePhasesLoading,
    outlinePhasesError,
    legacyIsCurrent,
    legacyUnparsed,
    phasePersistence,
    phaseSavingId,
    phaseSaveMessage,
    replanLoading,
    replanError,
    replanPreview,
    loadOutlinePhases,
    savePhase,
    reorderPhase,
    deletePhase,
    replanUnfinished,
    applyReplanPreview,
  }
}
