import { beforeEach, describe, expect, it, vi } from 'vitest'
import { csvToRecords, recordsToCsv } from './csv'
import { demoBundle, emptyBundle, exportBackup, importRecords, restoreBundle } from './webStore'
import type { ScoreRow } from '../domain/types'

let storageMap: Map<string, string> = new Map()
function installStorage() {
  const map = new Map<string, string>()
  const storage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, String(v)) },
    removeItem: (k: string) => { map.delete(k) },
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() { return map.size }
  }
  storageMap = map
  vi.stubGlobal('localStorage', storage)
  return map
}

describe('CSV 与浏览器本地存储闭环', () => {
  beforeEach(() => { installStorage() })

  it('导出 CSV 的达成率列非空且可直接回导，公式注入被转义', () => {
    const rows: ScoreRow[] = [
      { id: 's1', title: 'Test Song', chartType: 'DX', difficultyIndex: 3, achievement1e4: 1001234, dxScore: 900000, fc: 'AP', fs: 'FDX', b50Group: 'new', constantX10: 145, sourceKind: 'manual', playedAt: '2026-12-20T12:00:00Z', observedAt: '2026-12-20T12:00:00Z' },
      { id: 's2', title: '=SUM(1,1)', chartType: 'SD', difficultyIndex: 2, achievement1e4: 980000, fc: null, fs: null, b50Group: 'unknown', sourceKind: 'manual', observedAt: '2026-12-20T12:00:00Z' }
    ]
    const csv = recordsToCsv(rows)
    expect(csv).toContain('100.1234')
    expect(csv).toContain('"\'=SUM(1,1)"')
    const parsed = csvToRecords(csv)
    expect(parsed).toHaveLength(2)
    const base = emptyBundle('CSV测试')
    const first = importRecords(base, parsed, 'csv')
    expect(first.report.inserted).toBe(2)
    expect(first.report.errors).toEqual([])
    expect(first.bundle.scores.every((s) => s.achievement1e4 > 0)).toBe(true)
    const again = importRecords(first.bundle, parsed, 'csv')
    expect(again.report.duplicates).toBe(2)
    expect(again.report.inserted).toBe(0)
  })

  it('匿名备份不泄露昵称且不修改本地昵称，坏备份整体拒绝写入', () => {
    const base = exportBackup({ ...demoBundle(), profile: { id: 'p', displayName: '秘密昵称', server: 'CN', demo: false, createdAt: '2026-01-01' } })
    expect(base.anonymized).toBe(true)
    expect(JSON.stringify(base)).not.toContain('秘密昵称')

    const normal = { ...base, anonymized: false, profile: { displayName: '恢复昵称', server: 'CN' } }
    const current = emptyBundle('本地昵称')
    restoreBundle(current, normal)
    const afterGood = restoreBundle(emptyBundle('另一个本地昵称'), normal)
    expect(afterGood.bundle.profile?.displayName).toBe('恢复昵称')
    expect(afterGood.bundle.scores).toHaveLength(normal.scores.length)

    const bad = structuredClone(normal)
    bad.scores.push({ song_title: '坏行', chart_type: 'DX', difficulty_index: 3, achievement: '不是数字' } as never)
    const beforeRaw = JSON.stringify([...storageMap.entries()])
    expect(() => restoreBundle(afterGood.bundle, bad)).toThrow()
    expect(JSON.stringify([...storageMap.entries()])).toBe(beforeRaw)
    expect(() => restoreBundle(afterGood.bundle, { ...normal, format: 'other' })).toThrow(/格式或版本/)
    expect(() => restoreBundle(afterGood.bundle, { ...normal, schemaVersion: 999 })).toThrow(/格式或版本/)
    expect(() => restoreBundle(afterGood.bundle, { ...normal, scores: null })).toThrow(/成绩数组/)
    expect(JSON.stringify([...storageMap.entries()])).toBe(beforeRaw)
  })
})
