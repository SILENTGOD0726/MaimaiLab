import { invoke } from '@tauri-apps/api/core'
import type { BackupDocument, Bundle, Goal, ImportReport, Settings } from '../domain/types'
import { downloadText } from '../domain/rating'
import * as web from './webStore'

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

export interface MutationResult {
  bundle: Bundle
  report?: ImportReport
}

export interface LxnsCatalogReport {
  songs: number
  charts: number
  reboundScores?: number
  snapshotId?: string
  fetchedAt?: string
}

export interface LxnsSyncReport {
  new: number
  unchanged: number
  unresolved: number
  utageExcluded?: number
  rebound?: number
  errors: Array<{ row: number; message: string }>
  runId: string
}

export interface SaveFileResult {
  saved: boolean
  path?: string
  mode?: 'native' | 'browser'
}

let memoryBundle: Bundle | null = web.loadBundle()

function webBundle(): Bundle {
  if (!memoryBundle) memoryBundle = web.loadBundle() ?? {
    schemaVersion: 2, charts: [], scores: [], goals: [], b50: {
      old: [], new: [], oldTotal: 0, newTotal: 0, total: 0, eligibleChartCount: 0,
      unknownGroupCount: 0, missingConstantCount: 0, coverage: 'empty'
    }
  }
  return memoryBundle
}

function setWeb(bundle: Bundle) {
  memoryBundle = bundle
  web.saveBundle(bundle)
  return bundle
}

export async function bootstrap(mode: 'demo' | 'empty', displayName?: string): Promise<Bundle> {
  if (isTauri) {
    const result = await invoke<{ bundle: Bundle }>('bootstrap', { mode, displayName })
    return result.bundle
  }
  return setWeb(mode === 'demo' ? web.demoBundle() : web.emptyBundle(displayName))
}

export async function getBundle(): Promise<Bundle> {
  if (isTauri) return invoke<Bundle>('get_bundle')
  return webBundle()
}

export async function importRecords(records: unknown[], sourceKind = 'csv'): Promise<MutationResult> {
  if (isTauri) return invoke<MutationResult>('import_records', { records, sourceKind })
  const result = web.importRecords(webBundle(), records, sourceKind)
  memoryBundle = result.bundle
  return { bundle: result.bundle, report: result.report }
}

export async function addGoal(goal: Partial<Goal>): Promise<Bundle> {
  if (isTauri) {
    const result = await invoke<{ bundle: Bundle }>('add_goal', { goal })
    return result.bundle
  }
  return setWeb(web.addGoal(webBundle(), goal))
}

export async function updateGoal(goalId: string, patch: Partial<Goal> & { attemptAchievement1e4?: number; attemptNote?: string }): Promise<Bundle> {
  if (isTauri) return invoke<Bundle>('update_goal', { goalId, patch })
  return setWeb(web.updateGoal(webBundle(), goalId, patch))
}

export async function reorderGoals(goalIds: string[]): Promise<Bundle> {
  if (isTauri) return invoke<Bundle>('reorder_goals', { goalIds })
  return setWeb(web.reorderGoals(webBundle(), goalIds))
}

export async function deleteScore(scoreId: string): Promise<Bundle> {
  if (isTauri) return invoke<Bundle>('delete_score', { scoreId })
  return setWeb(web.deleteScore(webBundle(), scoreId))
}

export async function setChartGroup(chartId: string, group: string): Promise<Bundle> {
  if (isTauri) return invoke<Bundle>('set_chart_group', { chartId, group })
  return setWeb(web.setChartGroup(webBundle(), chartId, group))
}

export async function updateSettings(patch: Partial<Settings> & { displayName?: string }): Promise<Bundle> {
  if (isTauri) return invoke<Bundle>('update_settings', { patch })
  return setWeb(web.updateSettings(webBundle(), patch))
}

export async function clearDemo(): Promise<Bundle | null> {
  if (isTauri) return invoke<Bundle>('clear_demo')
  memoryBundle = web.clearDemo()
  return null
}

export async function exportBundle(): Promise<BackupDocument> {
  if (isTauri) return invoke<BackupDocument>('export_bundle')
  return web.exportBackup(webBundle())
}

export async function restoreJson(backup: unknown): Promise<MutationResult> {
  if (isTauri) return invoke<MutationResult>('restore_json', { backup })
  const result = web.restoreBundle(webBundle(), backup)
  memoryBundle = result.bundle
  return { bundle: result.bundle, report: result.report }
}

export async function importCatalogData(catalog: unknown): Promise<{ bundle: Bundle; report?: LxnsCatalogReport }> {
  if (isTauri) return invoke('import_catalog_data', { catalog })
  const result = web.upsertCatalog(webBundle(), catalog)
  memoryBundle = result.bundle
  return { bundle: result.bundle, report: result.report as unknown as LxnsCatalogReport }
}

export async function refreshLxnsCatalog(): Promise<{ bundle: Bundle; report?: LxnsCatalogReport }> {
  if (isTauri) return invoke('refresh_lxns_catalog')
  throw new Error('在线公共曲库刷新请在 Tauri 桌面端使用；浏览器预览可在导入页选择本地 LXNS 曲库 JSON。')
}

export async function syncLxnsScores(token: string): Promise<{ bundle: Bundle; report?: LxnsSyncReport }> {
  if (isTauri) return invoke('sync_lxns_scores', { token })
  throw new Error('浏览器预览不会携带 Token 请求远程接口；请在 Tauri 桌面端同步，或使用 CSV/JSON 导入。')
}

export async function saveTextFile(filename: string, text: string): Promise<SaveFileResult> {
  if (isTauri) return invoke<SaveFileResult>('save_export_text', { suggestedName: filename, content: text })
  downloadText(filename, text, filename.endsWith('.csv') ? 'text/csv' : 'application/json')
  return { saved: true, mode: 'browser' }
}

export async function savePngDataUrl(filename: string, dataUrl: string): Promise<SaveFileResult> {
  const base64Data = dataUrl.includes(',') ? dataUrl.split(',', 2)[1] : dataUrl
  if (isTauri) return invoke<SaveFileResult>('save_export_base64', { suggestedName: filename, base64Data })
  const a = document.createElement('a')
  a.href = dataUrl
  a.download = filename
  a.click()
  return { saved: true, mode: 'browser' }
}

export interface DivingFishStatus {
  configured: boolean
  clientId: string
  hasTokenFile: boolean
  hasRefreshToken: boolean
  accessTokenValid: boolean
  connected: boolean
  expiresAt?: string | null
  scope: string
  busy: boolean
}

export interface DivingFishSyncReport {
  new: number
  changed?: number
  unchanged: number
  duplicates?: number
  unresolved: number
  utageExcluded?: number
  rebound?: number
  errors: Array<{ row: number; message: string }>
  runId: string
  waterfish?: {
    nickname?: string | null
    reportedRating?: number | null
    additionalRating?: number | null
    plate?: string | null
    totalRecords?: number
  }
}

export async function getDivingFishStatus(): Promise<DivingFishStatus> {
  if (isTauri) return invoke<DivingFishStatus>('divingfish_oauth_status')
  return { configured: false, clientId: '', hasTokenFile: false, hasRefreshToken: false, accessTokenValid: false, connected: false, scope: '', busy: false }
}

export async function connectAndSyncDivingFish(): Promise<{ bundle: Bundle; report?: DivingFishSyncReport }> {
  if (isTauri) return invoke('divingfish_connect_and_sync')
  throw new Error('水鱼 OAuth 在线同步仅在 Tauri 桌面端提供；浏览器预览请使用本地 JSON/CSV 导入。')
}

export async function syncDivingFishScores(): Promise<{ bundle: Bundle; report?: DivingFishSyncReport }> {
  if (isTauri) return invoke('divingfish_sync_now')
  throw new Error('水鱼 OAuth 在线同步仅在 Tauri 桌面端提供；浏览器预览请使用本地 JSON/CSV 导入。')
}

export async function cancelDivingFishOAuth(): Promise<void> {
  if (isTauri) await invoke('divingfish_cancel_oauth')
}

export async function disconnectDivingFish(): Promise<{ disconnected: boolean; remoteRevoked: boolean; message: string }> {
  if (isTauri) return invoke('divingfish_disconnect')
  return { disconnected: true, remoteRevoked: false, message: '浏览器预览未保存水鱼令牌。' }
}