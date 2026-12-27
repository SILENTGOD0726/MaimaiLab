import { parseAchievement, selectB50 } from '../domain/rating'
import type { Bundle, ChartRow, Goal, ImportRecord, ImportReport, ScoreRow } from '../domain/types'

const KEY = 'maimailab.web-preview.v1'

const nowIso = () => new Date().toISOString()
const id = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 10)}`

export function loadBundle(): Bundle | null {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? (JSON.parse(raw) as Bundle) : null
  } catch {
    return null
  }
}

export function saveBundle(bundle: Bundle) {
  localStorage.setItem(KEY, JSON.stringify(bundle))
}

export function emptyBundle(displayName = '本地玩家'): Bundle {
  const ts = nowIso()
  const bundle: Bundle = {
    schemaVersion: 1,
    profile: { id: 'profile_local', displayName, server: 'CN', demo: false, createdAt: ts },
    settings: {
      theme: 'dark', server: 'CN', gameVersion: null, ruleset: 'community_classic_2026_12',
      ratingSourcePreference: 'reported_first', allowRemoteCatalog: true, cacheTtlHours: 24, anonymizeExports: true
    },
    charts: [], scores: [], goals: [], b50: selectB50([]), latestSync: null
  }
  saveBundle(bundle)
  return bundle
}

export function demoBundle(): Bundle {
  const ts = nowIso()
  const charts: ChartRow[] = []
  const scores: ScoreRow[] = []
  for (let i = 0; i < 50; i++) {
    const group = i < 35 ? 'old' : 'new'
    const constantX10 = 105 + ((i * 7) % 45)
    const whole = Math.floor(constantX10 / 10)
    const level = `${whole}${constantX10 % 10 >= 6 ? '+' : ''}`
    const isAp = i % 11 === 0
    const achievement1e4 = isAp ? 1_005_000 : 970_000 + ((i * 371) % 34_500)
    const chartId = `demo_chart_${i}`
    charts.push({
      chartId, songId: `demo_song_${i}`, title: `Demo Sequence ${String(i + 1).padStart(2, '0')}`,
      artist: 'MaimaiLab Synthetic', genre: 'demo', bpm: 180, chartType: 'DX', difficultyIndex: 3,
      levelDisplay: level, constantX10, notesTotal: 800, tap: 520, hold: 90, slide: 110, touch: 50, break: 30,
      b50Group: group, availability: 'available', noteDesigner: 'synthetic'
    })
    scores.push({
      id: `demo_score_${i}`, chartId, title: `Demo Sequence ${String(i + 1).padStart(2, '0')}`,
      chartType: 'DX', difficultyIndex: 3, achievement1e4, dxScore: 1800 + ((i * 23) % 900),
      fc: isAp ? 'AP+' : null, fs: null, reportedRating: null, sourceKind: 'demo',
      playedAt: `2026-12-${String(1 + (i % 27)).padStart(2, '0')}T20:${String((i * 3) % 60).padStart(2, '0')}:00+08:00`,
      observedAt: ts, b50Group: group, constantX10, levelDisplay: level
    })
  }
  const goals: Goal[] = [7, 19, 41].map((n, idx) => ({
    id: `demo_goal_${idx}`, chartId: `demo_chart_${n}`, title: `Demo Sequence ${String(n + 1).padStart(2, '0')}`,
    targetKind: 'achievement', targetAchievement1e4: 1_005_000, priority: (idx + 1) * 10, sortOrder: idx,
    status: 'active', tags: '交互;纵连', notes: '演示目标：只作为练习计划，不代表真实手法诊断。', updatedAt: ts
  }))
  const bundle: Bundle = {
    schemaVersion: 1,
    profile: { id: 'profile_demo', displayName: '演示玩家', server: 'CN', demo: true, createdAt: ts },
    settings: {
      theme: 'dark', server: 'CN', gameVersion: null, ruleset: 'community_classic_2026_12',
      ratingSourcePreference: 'reported_first', allowRemoteCatalog: true, cacheTtlHours: 24, anonymizeExports: true
    },
    charts, scores, goals, b50: selectB50(scores), latestSync: null
  }
  saveBundle(bundle)
  return bundle
}

function difficultyIndex(record: ImportRecord): number {
  if (typeof record.difficulty_index === 'number') return record.difficulty_index
  const d = String(record.difficulty ?? '').toUpperCase()
  if (d.includes('BASIC') || d === '0' || d === 'GREEN') return 0
  if (d.includes('ADV') || d === '1' || d === 'YELLOW') return 1
  if (d.includes('EXP') || d === '2' || d === 'RED') return 2
  if (d.includes('RE') || d === '4' || d === 'WHITE') return 4
  if (d.includes('MAS') || d === '3' || d === 'PURPLE') return 3
  throw new Error(`无法识别难度: ${record.difficulty}`)
}

function normalizeTitle(title: string) {
  return title.trim().toLowerCase().replace(/\s+/g, '')
}

export function importRecords(bundle: Bundle, records: ImportRecord[], sourceKind = 'csv'): { bundle: Bundle; report: ImportReport } {
  const next = structuredClone(bundle)
  const report: ImportReport = { inserted: 0, duplicates: 0, unresolvedCharts: 0, errors: [] }
  const seen = new Set(next.scores.map((s) => `${s.title}|${s.chartType}|${s.difficultyIndex}|${s.achievement1e4}|${s.playedAt ?? ''}`))
  records.forEach((r, rowIndex) => {
    try {
      if (!r.song_title?.trim()) throw new Error('曲名为空')
      const achievement1e4 = r.achievement_1e4 ?? parseAchievement(r.achievement ?? '')
      const diff = difficultyIndex(r)
      const type = (r.chart_type ?? 'SD').toUpperCase() === 'DX' ? 'DX' : 'SD'
      let chart = next.charts.find((c) => normalizeTitle(c.title) === normalizeTitle(r.song_title) && c.chartType === type && c.difficultyIndex === diff)
      if (!chart) {
        report.unresolvedCharts++
        const chartId = id('chart_local')
        chart = {
          chartId, songId: id('song_local'), title: r.song_title.trim(), artist: r.artist, genre: 'import',
          chartType: type, difficultyIndex: diff, levelDisplay: ['BASIC', 'ADVANCED', 'EXPERT', 'MASTER', 'Re:MASTER'][diff],
          constantX10: null, b50Group: 'unknown', availability: 'available'
        }
        next.charts.push(chart)
      }
      const key = `${r.song_title}|${type}|${diff}|${achievement1e4}|${r.played_at ?? ''}`
      if (seen.has(key)) {
        report.duplicates++
        return
      }
      seen.add(key)
      next.scores.unshift({
        id: id('score'), chartId: chart.chartId, title: r.song_title.trim(), chartType: type, difficultyIndex: diff,
        achievement1e4, dxScore: r.dx_score, fc: r.fc?.toUpperCase(), fs: r.fs, reportedRating: null,
        sourceKind, playedAt: r.played_at || null, observedAt: nowIso(), b50Group: chart.b50Group,
        constantX10: chart.constantX10, levelDisplay: chart.levelDisplay
      })
      report.inserted++
    } catch (error) {
      report.errors.push({ row: rowIndex + 1, message: error instanceof Error ? error.message : String(error) })
    }
  })
  next.b50 = selectB50(next.scores)
  saveBundle(next)
  return { bundle: next, report }
}

export function addGoal(bundle: Bundle, goal: Partial<Goal>): Bundle {
  const next = structuredClone(bundle)
  const ts = nowIso()
  next.goals.push({
    id: id('goal'), title: goal.title ?? '新目标', chartId: goal.chartId ?? null,
    targetKind: goal.targetKind ?? 'custom', targetAchievement1e4: goal.targetAchievement1e4 ?? null,
    targetRating: goal.targetRating ?? null, priority: goal.priority ?? 100, sortOrder: next.goals.length,
    status: 'active', tags: goal.tags ?? '', notes: goal.notes ?? '', updatedAt: ts
  })
  saveBundle(next)
  return next
}

export function updateGoal(bundle: Bundle, goalId: string, patch: Partial<Goal>): Bundle {
  const next = structuredClone(bundle)
  const g = next.goals.find((x) => x.id === goalId)
  if (g) Object.assign(g, patch, { updatedAt: nowIso() })
  saveBundle(next)
  return next
}

export function deleteScore(bundle: Bundle, scoreId: string): Bundle {
  const next = structuredClone(bundle)
  const target = next.scores.find((s) => s.id === scoreId)
  if (target && !['manual', 'csv', 'json', 'demo'].includes(target.sourceKind)) {
    throw new Error('远程同步成绩不能作为单条本地记录删除。')
  }
  next.scores = next.scores.filter((s) => s.id !== scoreId)
  next.b50 = selectB50(next.scores)
  saveBundle(next)
  return next
}

export function clearDemo(): Bundle | null {
  localStorage.removeItem(KEY)
  return null
}

export function restoreBundle(bundle: Bundle, backup: unknown): { bundle: Bundle; report: ImportReport } {
  const scores = (backup as Bundle)?.scores
  if (!Array.isArray(scores)) throw new Error('备份文件缺少 scores 数组')
  const records: ImportRecord[] = scores.map((s) => ({
    song_title: s.title,
    chart_type: s.chartType,
    difficulty_index: s.difficultyIndex,
    achievement_1e4: s.achievement1e4,
    played_at: s.playedAt ?? undefined,
    dx_score: s.dxScore ?? undefined,
    fc: s.fc ?? undefined,
    fs: s.fs ?? undefined,
    source_kind: 'json'
  }))
  return importRecords(bundle, records, 'json')
}
