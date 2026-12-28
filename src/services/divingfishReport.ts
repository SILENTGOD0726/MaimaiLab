import type { DivingFishSyncReport } from './api'

export function formatDivingFishSyncMessage(report: DivingFishSyncReport): string {
  const base = `新增 ${report.new}，重复跳过 ${report.unchanged}，仍未匹配 ${report.unresolved}`
  const extra = report.utageExcluded ? `，宴会场排除 ${report.utageExcluded}` : ''
  const rebound = report.rebound ? `，自动回填谱面 ${report.rebound}` : ''
  const wfRating = report.waterfish?.reportedRating != null ? `；水鱼报告总分 ${report.waterfish.reportedRating}` : ''
  const err = report.errors?.length ? `；${report.errors.length} 行字段异常未入库` : ''
  return base + extra + rebound + err + wfRating
}

export function divingFishStatusLabel(status: DivingFishSyncStatusLike | null): string {
  if (!status) return '读取状态中…'
  if (!status.connected) return '未连接'
  if (status.accessTokenValid) return '已连接（令牌有效）'
  return '已连接（同步时自动刷新令牌）'
}

export interface DivingFishSyncStatusLike {
  connected: boolean
  accessTokenValid: boolean
}