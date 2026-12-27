import type { B50Item, B50Result, GroupKind, ScoreRow } from './types'

export const DIFFICULTY_NAMES = ['BASIC', 'ADVANCED', 'EXPERT', 'MASTER', 'Re:MASTER']
export const DIFFICULTY_COLORS = ['#58c978', '#e9c84f', '#ef6461', '#ac8ef5', '#e8e4f5']

export function parseAchievement(input: string | number): number {
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input < 0 || input > 101) throw new Error('达成率超出 0–101%')
    return Math.round(input * 10000)
  }
  const raw = input.trim().replace(/%$/, '')
  if (!raw) throw new Error('达成率为空')
  const match = /^(\d+)(?:\.(\d+))?$/.exec(raw)
  if (!match) throw new Error(`无法解析达成率: ${input}`)
  const frac = (match[2] ?? '').padEnd(4, '0')
  if ((match[2] ?? '').length > 4) throw new Error('达成率小数位超过 4 位')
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

function bestPerChart(scores: ScoreRow[]): B50Item[] {
  const map = new Map<string, ScoreRow>()
  for (const s of scores) {
    if (!s.chartId) continue
    const old = map.get(s.chartId)
    if (!old || s.achievement1e4 > old.achievement1e4 ||
      (s.achievement1e4 === old.achievement1e4 && (s.playedAt ?? '') > (old.playedAt ?? ''))) {
      map.set(s.chartId, s)
    }
  }
  return [...map.values()].map((s) => {
    const estimated = singleRating(s.constantX10, s.achievement1e4, s.fc)
    const rating = s.reportedRating && s.reportedRating > 0 ? s.reportedRating : estimated
    return {
      group: (s.b50Group as GroupKind) ?? 'unknown',
      rankPosition: 0,
      scoreId: s.id,
      chartId: s.chartId!,
      title: s.title,
      difficultyIndex: s.difficultyIndex,
      levelDisplay: s.levelDisplay,
      constantX10: s.constantX10,
      achievement1e4: s.achievement1e4,
      rating: rating ?? 0,
      reportedRating: s.reportedRating,
      ratingSource: s.reportedRating ? 'reported' : 'estimated'
    } as B50Item
  }).filter((x) => x.rating > 0)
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

export function selectB50(scores: ScoreRow[], oldLimit = 35, newLimit = 15): B50Result {
  const all = bestPerChart(scores)
  const old = rank(all, 'old', oldLimit)
  const next = rank(all, 'new', newLimit)
  const unknown = scores.filter((s) => s.b50Group === 'unknown').length
  const missing = scores.filter((s) => !s.constantX10 && !s.reportedRating).length
  const eligible = scores.filter((s) => s.b50Group === 'old' || s.b50Group === 'new').length
  return {
    old: old.items,
    new: next.items,
    oldTotal: old.total,
    newTotal: next.total,
    total: old.total + next.total,
    eligibleChartCount: eligible,
    unknownGroupCount: unknown,
    missingConstantCount: missing,
    coverage: old.items.length < oldLimit || next.items.length < newLimit ? 'partial' : unknown || missing ? 'estimated_with_gaps' : 'complete_estimate'
  }
}

export function simulateChart(
  scores: ScoreRow[],
  chartId: string,
  targetAchievement1e4: number,
  targetFc?: string | null
): { before: number; after: number; delta: number; targetRating: number | null } {
  const before = selectB50(scores).total
  const nextScores = scores.map((s) =>
    s.chartId === chartId
      ? { ...s, achievement1e4: targetAchievement1e4, fc: targetFc ?? s.fc, reportedRating: null }
      : s
  )
  const target = scores.find((s) => s.chartId === chartId)
  const targetRating = singleRating(target?.constantX10, targetAchievement1e4, targetFc ?? target?.fc)
  const after = selectB50(nextScores).total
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

export function downloadText(filename: string, text: string, type = 'application/json') {
  const blob = new Blob([text], { type: `${type};charset=utf-8` })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
