import { describe, expect, it } from 'vitest'
import { parseAchievement, selectB50, simulateChart, singleRating } from './rating'
import type { ScoreRow } from './types'

function score(partial: Partial<ScoreRow>): ScoreRow {
  return {
    id: Math.random().toString(36),
    chartId: 'c',
    title: 'x',
    chartType: 'DX',
    difficultyIndex: 3,
    achievement1e4: 1_000_000,
    sourceKind: 'manual',
    observedAt: new Date().toISOString(),
    b50Group: 'old',
    constantX10: 140,
    ...partial
  }
}

describe('rating precision', () => {
  it('parses four decimal digits exactly', () => {
    expect(parseAchievement('101.0000%')).toBe(1_010_000)
    expect(parseAchievement('100.5')).toBe(1_005_000)
    expect(() => parseAchievement('100.12345')).toThrow()
  })

  it('matches verified public examples', () => {
    expect(singleRating(147, 1_005_000)).toBe(330)
    expect(singleRating(147, 1_000_000)).toBe(317)
    expect(singleRating(147, 995_000)).toBe(308)
    expect(singleRating(137, 1_004_999)).toBe(305)
    expect(singleRating(147, 1_010_000)).toBe(330)
    expect(singleRating(147, 1_005_000, 'AP+')).toBe(331)
  })

  it('deduplicates same chart and limits groups', () => {
    const rows: ScoreRow[] = []
    for (let i = 0; i < 40; i++) rows.push(score({ id: `o${i}`, chartId: `o${i}`, achievement1e4: 990000 + i * 100 }))
    for (let i = 0; i < 20; i++) rows.push(score({ id: `n${i}`, chartId: `n${i}`, b50Group: 'new', achievement1e4: 990000 + i * 100 }))
    rows.push(score({ id: 'dup1', chartId: 'dup', achievement1e4: 970000 }))
    rows.push(score({ id: 'dup2', chartId: 'dup', achievement1e4: 1_005_000, constantX10: 147, fc: 'AP' }))
    const b50 = selectB50(rows)
    expect(b50.old).toHaveLength(35)
    expect(b50.new).toHaveLength(15)
    expect(b50.old[0].chartId).toBe('dup')
    expect(b50.old[0].rating).toBe(331)
  })

  it('does not classify unknown group from SD/DX', () => {
    const b50 = selectB50([score({ b50Group: 'unknown' })])
    expect(b50.total).toBe(0)
    expect(b50.unknownGroupCount).toBe(1)
  })

  it('simulation updates an existing chart instead of duplicating it', () => {
    const rows = [score({ chartId: 'a', achievement1e4: 990000, constantX10: 147 })]
    const result = simulateChart(rows, 'a', 1_005_000)
    expect(result.delta).toBeGreaterThan(0)
    expect(result.targetRating).toBe(330)
  })
})


describe('regression cases for B50 selection, simulation and local datetime', () => {
  it('selects best chart by effective rating instead of raw achievement', () => {
    // 14.7 @ 95.0000 AP -> 235; 14.7 @ 95.0001 non-AP -> 234
    const rows = [
      score({ id: 'ap', chartId: 'same', constantX10: 147, achievement1e4: 950000, fc: 'AP' }),
      score({ id: 'nonap', chartId: 'same', constantX10: 147, achievement1e4: 950001, fc: null }),
    ]
    const b50 = selectB50(rows, 35, 15, { apBonus: 1, preferReported: true })
    expect(b50.old[0].scoreId).toBe('ap')
    expect(b50.eligibleChartCount).toBe(1)
  })

  it('simulation replaces only current best candidate logically and supports clearing FC', () => {
    const rows = [
      score({ id: 'h1', chartId: 'a', achievement1e4: 990000, constantX10: 147, fc: 'AP' }),
      score({ id: 'h2', chartId: 'a', achievement1e4: 970000, constantX10: 147, fc: null }),
      score({ id: 'b', chartId: 'b', achievement1e4: 1000000, constantX10: 145, b50Group: 'new' }),
    ]
    const original = structuredClone(rows)
    const res = simulateChart(rows, 'a', 1_005_000, null, { apBonus: 1 })
    expect(res.targetRating).toBe(330) // AP+1 cleared; 14.7 @ 100.5% base = 330
    expect(rows).toEqual(original)
  })

  it('uses pre_circle zero AP bonus from settings', () => {
    const rows = [score({ fc: 'AP+', achievement1e4: 1_005_000, constantX10: 147 })]
    expect(singleRating(147, 1_005_000, 'AP+', 0)).toBe(330)
    expect(selectB50(rows, 35, 15, { apBonus: 0 }).old[0].rating).toBe(330)
  })

  it('local datetime input roundtrips through UTC ISO without clock shift', async () => {
    const { toLocalDateTimeInput, localDateTimeInputToIso } = await import('./rating')
    const original = '2026-12-28T20:15'
    expect(toLocalDateTimeInput(localDateTimeInputToIso(original))).toBe(original)
  })
})
