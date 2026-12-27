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
