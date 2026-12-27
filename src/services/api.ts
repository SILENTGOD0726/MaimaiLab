import { invoke } from '@tauri-apps/api/core'
import type { Bundle, Goal, ImportRecord, ImportReport } from '../domain/types'
import * as web from './webStore'

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

export interface MutationResult {
  bundle: Bundle
  report?: ImportReport
}

let memoryBundle: Bundle | null = web.loadBundle()

function webBundle(): Bundle {
  if (!memoryBundle) memoryBundle = web.loadBundle() ?? {
    schemaVersion: 1, charts: [], scores: [], goals: [], b50: {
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

export async function importRecords(records: ImportRecord[], sourceKind = 'csv'): Promise<MutationResult> {
  if (isTauri) {
    return invoke<MutationResult>('import_records', { records, sourceKind })
  }
  const result = web.importRecords(webBundle(), records, sourceKind)
  return { bundle: result.bundle, report: result.report }
}

export async function addGoal(goal: Partial<Goal>): Promise<Bundle> {
  if (isTauri) {
    const result = await invoke<{ bundle: Bundle }>('add_goal', { goal })
    return result.bundle
  }
  return setWeb(web.addGoal(webBundle(), goal))
}

export async function updateGoal(goalId: string, patch: Partial<Goal>): Promise<Bundle> {
  if (isTauri) return invoke<Bundle>('update_goal', { goalId, patch })
  return setWeb(web.updateGoal(webBundle(), goalId, patch))
}

export async function deleteScore(scoreId: string): Promise<Bundle> {
  if (isTauri) return invoke<Bundle>('delete_score', { scoreId })
  return setWeb(web.deleteScore(webBundle(), scoreId))
}

export async function updateSettings(patch: Partial<Bundle['settings']>): Promise<Bundle> {
  if (isTauri) return invoke<Bundle>('update_settings', { patch })
  const current = webBundle()
  const next = { ...current, settings: { ...current.settings!, ...patch } }
  return setWeb(next)
}

export async function clearDemo(): Promise<Bundle | null> {
  if (isTauri) {
    await invoke('clear_demo')
    return null
  }
  memoryBundle = web.clearDemo()
  return null
}

export async function exportBundle(): Promise<Bundle> {
  if (isTauri) return invoke<Bundle>('export_bundle')
  return webBundle()
}

export async function restoreJson(backup: unknown): Promise<MutationResult> {
  if (isTauri) {
    return invoke<MutationResult>('restore_json', { backup })
  }
  const result = web.restoreBundle(webBundle(), backup)
  return { bundle: result.bundle, report: result.report }
}

export async function refreshLxnsCatalog(): Promise<MutationResult & { report?: unknown }> {
  if (isTauri) {
    return invoke('refresh_lxns_catalog')
  }
  throw new Error('浏览器预览使用 localStorage；公共曲库同步与 SQLite 写入请在 Tauri 桌面端运行。')
}

export async function syncLxnsScores(token: string): Promise<MutationResult & { report?: unknown }> {
  if (isTauri) {
    return invoke('sync_lxns_scores', { token })
  }
  throw new Error('浏览器预览不会携带 Token 请求远程接口；请在 Tauri 桌面端同步，或使用 CSV/JSON 导入。')
}
