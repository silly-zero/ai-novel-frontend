import type { DerivedStatus, DerivedTaskStatus } from './api'

export function derivedStatusLabel(status: DerivedStatus): string {
  switch (status) {
    case 'Ready':
      return '派生已就绪'
    case 'Pending':
      return '派生处理中'
    case 'Failed':
      return '辅助数据未完成'
  }
}

export function derivedStatusClass(status: DerivedStatus): string {
  switch (status) {
    case 'Ready':
      return 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700'
    case 'Pending':
      return 'border-amber-500/40 bg-amber-500/10 text-amber-700'
    case 'Failed':
      return 'border-red-500/40 bg-red-500/10 text-red-700'
  }
}

export function derivedTaskLabel(handlerKey: string): string {
  switch (handlerKey) {
    case 'memory':
      return '记忆索引'
    case 'character':
      return '角色状态'
    case 'world':
      return '世界设定'
    default:
      return '未知派生任务'
  }
}

export function derivedTaskStatusLabel(status: DerivedTaskStatus): string {
  switch (status) {
    case 'Ready':
      return '已就绪'
    case 'Pending':
      return '等待处理'
    case 'Running':
      return '处理中'
    case 'Failed':
      return '失败'
  }
}

// 降级任务：状态为 Ready 但保留了 last_error（如结构化抽取失败后退回简单摘要）。
export function derivedTaskIsDegraded(task: { status: DerivedTaskStatus; last_error?: string }): boolean {
  return task.status === 'Ready' && Boolean(task.last_error && task.last_error.trim() !== '')
}

export function derivedTaskDisplayStatusLabel(task: { status: DerivedTaskStatus; last_error?: string }): string {
  if (derivedTaskIsDegraded(task)) return '已完成（降级）'
  return derivedTaskStatusLabel(task.status)
}
