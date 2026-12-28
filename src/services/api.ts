import { invoke } from '@tauri-apps/api/core'
import type { BackupDocument, Bundle, Goal, ImportReport, Settings } from '../domain/types'
import type { AttemptRecordInput } from '../features/evidence/attemptEvidenceTypes'
import { downloadText } from '../domain/rating'
import * as web from './webStore'

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

export interface MutationResult {
  bundle: Bundle
  report?: ImportReport
}

export interface LxnsCatalogReport {
  via?: string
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

const LXNS_CATALOG_URL = 'https://maimai.lxns.net/api/v0/maimai/song/list?notes=true'
const LXNS_ALIAS_URL = 'https://maimai.lxns.net/api/v0/maimai/alias/list'

export interface AliasImportResult {
  inserted: number
  skipped?: number
  duplicates?: number
  via?: string
  bundle: Bundle
}

export interface JudgmentSummaryRow {
  noteType: string
  count: number
  criticalPerfect?: number | null
  perfect?: number | null
  great?: number | null
  good?: number | null
  miss?: number | null
  fast?: number | null
  late?: number | null
}

export interface JudgmentSummary {
  totalAttempts: number
  noteTypes: JudgmentSummaryRow[]
}

async function browserFetchJson(url: string, label: string): Promise<unknown> {
  const resp = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(25000) })
  if (!resp.ok) throw new Error(`${label}返回 HTTP ${resp.status}`)
  return resp.json()
}

export async function refreshLxnsCatalog(): Promise<{ bundle: Bundle; report?: LxnsCatalogReport; via?: string }> {
  if (isTauri) {
    try {
      const res = await invoke<{ bundle: Bundle; report?: LxnsCatalogReport }>('refresh_lxns_catalog')
      return { ...res, via: 'native-http', report: res.report ? { ...res.report, via: 'native-http' } : undefined }
    } catch (e) {
      const nativeErr = String(e)
      // Respect user's allowRemoteCatalog setting before attempting browser fallback.
      try {
        const cur = await getBundle()
        if (cur.settings?.allowRemoteCatalog === false) throw new Error(nativeErr)
      } catch (guardErr) {
        throw new Error(String(guardErr).replace(/^Error:\s*/, ''))
      }
      try {
        const json = await browserFetchJson(LXNS_CATALOG_URL, '内置浏览器请求公共曲库')
        const rep = await importCatalogData(json)
        return { ...rep, via: 'webview-fetch', report: { ...(rep.report ?? { songs: 0, charts: 0 }), via: 'webview-fetch' } }
      } catch (fe) {
        throw new Error(`${nativeErr}\n内置浏览器网络回退也未成功（${String(fe)}）。可在代理软件中为 maimai.lxns.net 指定 DIRECT 规则或切换可用节点后重试；也可在浏览器打开 ${LXNS_CATALOG_URL} 另存为 JSON 后使用“导入本地 LXNS 曲库 JSON”。`)
      }
    }
  }
  try {
    const json = await browserFetchJson(LXNS_CATALOG_URL, '公共曲库请求')
    const rep = await importCatalogData(json)
    return { ...rep, via: 'webview-fetch' }
  } catch (fe) {
    throw new Error(`浏览器预览在线拉取失败（${String(fe)}）。请改用“导入本地 LXNS 曲库 JSON”。`)
  }
}

export async function importAliasesData(payload: unknown): Promise<AliasImportResult> {
  if (isTauri) return invoke<AliasImportResult>('import_aliases_data', { payload })
  const res = web.importAliasesWeb(webBundle(), payload)
  memoryBundle = res.bundle
  return { inserted: res.inserted, skipped: res.skipped, duplicates: res.duplicates, bundle: res.bundle }
}

export async function refreshLxnsAliases(): Promise<AliasImportResult> {
  if (isTauri) {
    try {
      return await invoke<AliasImportResult>('refresh_lxns_aliases')
    } catch (e) {
      const nativeErr = String(e)
      try {
        const cur = await getBundle()
        if (cur.settings?.allowRemoteCatalog === false) throw new Error(nativeErr)
      } catch (guardErr) {
        throw new Error(String(guardErr).replace(/^Error:\s*/, ''))
      }
      try {
        const json = await browserFetchJson(LXNS_ALIAS_URL, '内置浏览器请求别名表')
        return { ...(await importAliasesData(json)), via: 'webview-fetch' }
      } catch (fe) {
        throw new Error(`${nativeErr}\n内置浏览器回退也未成功（${String(fe)}）。可在浏览器打开 ${LXNS_ALIAS_URL} 另存为 JSON 后用“导入本地别名 JSON”导入（需先导入公共曲库以映射曲目 ID）。`)
      }
    }
  }
  try {
    const json = await browserFetchJson(LXNS_ALIAS_URL, '别名表请求')
    return await importAliasesData(json)
  } catch (fe) {
    throw new Error(`浏览器预览在线拉取别名失败（${String(fe)}），请改用“导入本地别名 JSON”。`)
  }
}

export async function recordAttempt(attempt: AttemptRecordInput): Promise<Bundle> {
  if (isTauri) return invoke<Bundle>('record_attempt', { attempt })
  const next = web.recordAttemptWeb(webBundle(), attempt as unknown as Record<string, unknown>)
  memoryBundle = next
  return next
}

export async function attemptJudgmentSummary(): Promise<JudgmentSummary> {
  if (isTauri) return invoke<JudgmentSummary>('attempt_judgment_summary')
  return web.attemptJudgmentSummaryWeb() as unknown as JudgmentSummary
}

export async function switchProfile(profileId: string): Promise<Bundle> {
  if (isTauri) return invoke<Bundle>('switch_profile', { profileId })
  return setWeb(web.switchProfile(webBundle(), profileId))
}

export async function createProfile(displayName: string, server = 'CN'): Promise<Bundle> {
  if (isTauri) return invoke<Bundle>('create_profile', { displayName, server })
  return setWeb(web.createProfile(webBundle(), displayName, server))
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