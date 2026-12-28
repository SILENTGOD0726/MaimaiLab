import type { B50Item, B50Result, GroupKind, ScoreRow, Settings } from './types'

export const DIFFICULTY_NAMES = ['BASIC', 'ADVANCED', 'EXPERT', 'MASTER', 'Re:MASTER']
export const DIFFICULTY_COLORS = ['#58c978', '#e9c84f', '#ef6461', '#ac8ef5', '#e8e4f5']

export function parseAchievement(input: string | number): number {
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input < 0 || input > 101) throw new Error('达成率超出 0–101%')
    return Math.round(input * 10000)
  }
  const raw = String(input).trim().replace(/%$/, '')
  if (!raw) throw new Error('达成率为空')
  const match = /^(\d+)(?:\.(\d+))?$/.exec(raw)
  if (!match) throw new Error(`无法解析达成率: ${input}`)
  if ((match[2] ?? '').length > 4) throw new Error('达成率小数位超过 4 位')
  const frac = (match[2] ?? '').padEnd(4, '0')
  const value = Number(match[1]) * 10000 + Number(frac || '0')
  if (value > 1_010_000) throw new Error('达成率超过 101.0000%')
  return value
}

export function formatAchievement(value1e4?: number | null, digits = 4): string {
  if (value1e4 === null || value1e4 === undefined) return '—'
  return (value1e4 / 10000).toFixed(digits) + '%'
}

export function formatConstant(valueX10?: number | null): string {
  if (valueX10 === null || valueX10 === undefined) return '未知'
  return (valueX10 / 10).toFixed(1)
}

export function coefficientX10(a: number): number {
  if (a >= 1_005_000) return 224
  if (a === 1_004_999) return 222
  if (a >= 1_000_000) return 216
  if (a === 999_999) return 214
  if (a >= 995_000) return 211
  if (a >= 990_000) return 208
  if (a === 989_999) return 206
  if (a >= 980_000) return 203
  if (a >= 970_000) return 200
  if (a === 969_999) return 176
  if (a >= 940_000) return 168
  if (a >= 900_000) return 152
  if (a >= 800_000) return 136
  if (a === 799_999) return 128
  if (a >= 750_000) return 120
  if (a >= 700_000) return 112
  if (a >= 600_000) return 96
  if (a >= 500_000) return 80
  if (a >= 400_000) return 64
  if (a >= 300_000) return 48
  if (a >= 200_000) return 32
  if (a >= 100_000) return 16
  return 0
}

export function isAp(fc?: string | null): boolean {
  return ['AP', 'AP+', 'APP', 'ALL PERFECT'].includes((fc ?? '').toUpperCase())
}

export function singleRating(
  constantX10?: number | null,
  achievement1e4?: number | null,
  fc?: string | null,
  apBonus = 1
): number | null {
  if (!constantX10 || achievement1e4 === null || achievement1e4 === undefined) return null
  const capped = Math.min(achievement1e4, 1_005_000)
  const base = Math.floor((constantX10 * capped * coefficientX10(capped)) / 100_000_000)
  return base + (apBonus > 0 && isAp(fc) ? apBonus : 0)
}

export interface B50CalcOptions {
  apBonus?: number
  preferReported?: boolean
}

export function b50OptionsFromSettings(settings?: Partial<Settings> | null): B50CalcOptions {
  const version = settings?.gameVersionId ?? 26000
  const ruleset = settings?.ruleset ?? 'auto'
  const circle = ruleset === 'circle' || (ruleset !== 'pre_circle' && version >= 26000)
  return { apBonus: circle ? 1 : 0, preferReported: settings?.ratingSourcePreference !== 'estimated_first' }
}

function effectiveScoreRating(s: ScoreRow, options: B50CalcOptions) {
  const apBonus = options.apBonus ?? 1
  const preferReported = options.preferReported ?? true
  const estimated = singleRating(s.constantX10, s.achievement1e4, s.fc, apBonus)
  const reported = s.reportedRating && s.reportedRating > 0 ? s.reportedRating : undefined
  if (preferReported && reported !== undefined) return { rating: reported, source: 'reported' }
  if (!preferReported && estimated !== null) return { rating: estimated, source: 'estimated' }
  if (reported !== undefined) return { rating: reported, source: 'reported' }
  return estimated !== null ? { rating: estimated, source: 'estimated' } : { rating: 0, source: 'estimated' }
}

export function bestPerChart(scores: ScoreRow[], options: B50CalcOptions = {}): B50Item[] {
  const map = new Map<string, { item: B50Item; tie: string }>()
  for (const s of scores) {
    if (s.b50Group !== 'old' && s.b50Group !== 'new') continue
    const key = s.chartId || `${s.title}|${s.chartType}|${s.difficultyIndex}`
    const eff = effectiveScoreRating(s, options)
    const item: B50Item = {
      group: s.b50Group as GroupKind,
      rankPosition: 0,
      scoreId: s.id,
      chartId: s.chartId || key,
      title: s.title,
      difficultyIndex: s.difficultyIndex,
      levelDisplay: s.levelDisplay,
      constantX10: s.constantX10,
      achievement1e4: s.achievement1e4,
      rating: eff.rating,
      reportedRating: s.reportedRating,
      ratingSource: eff.source,
    }
    const tie = `${s.achievement1e4}|${s.playedAt ?? ''}`
    const prev = map.get(key)
    if (!prev || item.rating > prev.item.rating || (item.rating === prev.item.rating && tie > prev.tie)) {
      map.set(key, { item, tie })
    }
  }
  return [...map.values()].map((x) => x.item).filter((x) => x.rating > 0)
}

function rank(items: B50Item[], group: GroupKind, limit: number) {
  const sorted = items
    .filter((i) => i.group === group)
    .sort((a, b) => b.rating - a.rating || b.achievement1e4 - a.achievement1e4 || a.title.localeCompare(b.title))
    .slice(0, limit)
  sorted.forEach((item, index) => {
    item.group = group
    item.rankPosition = index + 1
  })
  return { items: sorted, total: sorted.reduce((sum, i) => sum + i.rating, 0) }
}

export function selectB50(scores: ScoreRow[], oldLimit = 35, newLimit = 15, options: B50CalcOptions = {}): B50Result {
  const all = bestPerChart(scores, options)
  const old = rank(all, 'old', oldLimit)
  const next = rank(all, 'new', newLimit)
  const unknownKeys = new Set(scores.filter((s) => s.b50Group === 'unknown').map((s) => s.chartId || `${s.title}|${s.chartType}|${s.difficultyIndex}`))
  const missingKeys = new Set(scores.filter((s) => !s.constantX10 && !s.reportedRating).map((s) => s.chartId || `${s.title}|${s.chartType}|${s.difficultyIndex}`))
  const eligibleKeys = new Set(scores.filter((s) => s.b50Group === 'old' || s.b50Group === 'new').map((s) => s.chartId))
  const unknown = unknownKeys.size
  const missing = missingKeys.size
  return {
    old: old.items,
    new: next.items,
    oldTotal: old.total,
    newTotal: next.total,
    total: old.total + next.total,
    eligibleChartCount: eligibleKeys.size,
    unknownGroupCount: unknown,
    missingConstantCount: missing,
    coverage: old.items.length < oldLimit || next.items.length < newLimit ? 'partial' : unknown || missing ? 'estimated_with_gaps' : 'complete_estimate'
  }
}

export function selectB50ForSettings(scores: ScoreRow[], settings?: Partial<Settings> | null): B50Result {
  return selectB50(scores, 35, 15, b50OptionsFromSettings(settings))
}

export function simulateChart(
  scores: ScoreRow[],
  chartId: string,
  targetAchievement1e4: number,
  targetFc?: string | null,
  options: B50CalcOptions = {}
): { before: number; after: number; delta: number; targetRating: number | null } {
  const before = selectB50(scores, 35, 15, options).total
  const candidates = scores.filter((s) => s.chartId === chartId)
  const best = candidates.map((s) => ({ s, r: effectiveScoreRating(s, options).rating }))
    .sort((a, b) => b.r - a.r || b.s.achievement1e4 - a.s.achievement1e4 || (b.s.playedAt ?? '').localeCompare(a.s.playedAt ?? ''))[0]?.s
  if (!best) return { before, after: before, delta: 0, targetRating: null }
  const simulated: ScoreRow = {
    ...best,
    id: `sim_${chartId}`,
    achievement1e4: targetAchievement1e4,
    fc: targetFc === undefined ? best.fc : targetFc,
    reportedRating: null,
  }
  const nextScores = [...scores.filter((s) => s.chartId !== chartId), simulated]
  const after = selectB50(nextScores, 35, 15, options).total
  const targetRating = singleRating(best.constantX10, targetAchievement1e4, simulated.fc, options.apBonus ?? 1)
  return { before, after, delta: after - before, targetRating }
}

export function nextAchievementTargets(current1e4: number): number[] {
  const thresholds = [970000, 980000, 990000, 995000, 1_000_000, 1_005_000]
  return thresholds.filter((t) => t > current1e4).slice(0, 3)
}

export function gradeName(a: number): string {
  if (a >= 1_005_000) return 'SSS+'
  if (a >= 1_000_000) return 'SSS'
  if (a >= 995_000) return 'SS+'
  if (a >= 990_000) return 'SS'
  if (a >= 980_000) return 'S+'
  if (a >= 970_000) return 'S'
  if (a >= 940_000) return 'AAA'
  if (a >= 900_000) return 'AA'
  if (a >= 800_000) return 'A'
  return 'A-'
}

export function formatDate(value?: string | null): string {
  if (!value) return '时间未知'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return value.slice(0, 16).replace('T', ' ')
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function toLocalDateTimeInput(iso?: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function localDateTimeInputToIso(value: string): string {
  if (!value) return ''
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? value : d.toISOString()
}

export function downloadText(filename: string, text: string, type = 'application/json') {
  const blob = new Blob([text], { type: `${type};charset=utf-8` })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
