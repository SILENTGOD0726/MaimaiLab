import { describe, expect, it } from 'vitest'
import { selectB50ForSettings, singleRating } from '../../domain/rating'
import type { ChartRow, ScoreRow, Settings } from '../../domain/types'
import { simulateMultipleScores } from './multiSimEngine'
import type { SimGoalInput } from './multiSimEngine'
import { computeRecentDelta } from './RatingHistoryChart'
import type { RatingSnapshotPoint } from './RatingHistoryChart'

function makeScore(partial: Partial<ScoreRow>): ScoreRow {
  return {
    id: partial.id ?? 's-' + Math.random().toString(36).slice(2),
    chartId: partial.chartId ?? 'c',
    title: partial.title ?? '曲',
    chartType: partial.chartType ?? 'DX',
    difficultyIndex: partial.difficultyIndex ?? 3,
    achievement1e4: partial.achievement1e4 ?? 990_000,
    dxScore: partial.dxScore ?? null,
    fc: partial.fc ?? null,
    fs: partial.fs ?? null,
    reportedRating: partial.reportedRating ?? null,
    sourceKind: partial.sourceKind ?? 'manual',
    playedAt: partial.playedAt ?? '2026-12-01T08:00:00.000Z',
    observedAt: partial.observedAt ?? '2026-12-01T08:00:00.000Z',
    b50Group: partial.b50Group ?? 'old',
    constantX10: partial.constantX10 ?? 140,
    levelDisplay: partial.levelDisplay ?? '14.0',
  }
}

function makeChart(partial: Partial<ChartRow> & { chartId: string }): ChartRow {
  return {
    songId: partial.songId ?? 'song-' + partial.chartId,
    title: partial.title ?? partial.chartId,
    artist: partial.artist ?? 'artist',
    chartType: partial.chartType ?? 'DX',
    difficultyIndex: partial.difficultyIndex ?? 3,
    levelDisplay: partial.levelDisplay ?? '14.5',
    constantX10: partial.constantX10 ?? 145,
    b50Group: partial.b50Group ?? 'old',
    availability: partial.availability ?? 'available',
    ...partial,
  }
}

const circleSettings: Settings = {
  theme: 'dark',
  server: 'CN',
  gameVersionId: 26000,
  ruleset: 'auto',
  ratingSourcePreference: 'estimated_first',
  allowRemoteCatalog: false,
  cacheTtlHours: 24,
  anonymizeExports: false,
}

function buildBaseDataset(): ScoreRow[] {
  const rows: ScoreRow[] = []
  for (let i = 0; i < 35; i++) {
    rows.push(
      makeScore({
        id: `old-${i}`,
        chartId: `o${i}`,
        title: `旧曲${i}`,
        b50Group: 'old',
        constantX10: 140,
        achievement1e4: 990_000 + i * 100,
      })
    )
  }
  for (let i = 0; i < 15; i++) {
    rows.push(
      makeScore({
        id: `new-${i}`,
        chartId: `n${i}`,
        title: `新曲${i}`,
        b50Group: 'new',
        constantX10: 145,
        achievement1e4: 990_000 + i * 100,
      })
    )
  }
  return rows
}

describe('simulateMultipleScores 多目标 B50 模拟', () => {
  it('两首已入 B50 的谱面同时提分与分别单首模拟的净增精确累加（跨 B35/B15 组互不干扰）', () => {
    const scores = buildBaseDataset()
    const goalA: SimGoalInput = { chartId: 'o0', targetAchievement1e4: 1_005_000, targetFc: 'AP' }
    const goalB: SimGoalInput = { chartId: 'n0', targetAchievement1e4: 1_000_000 }

    const beforeOnly = selectB50ForSettings(scores, circleSettings)
    const simA = simulateMultipleScores(scores, [goalA], circleSettings)
    const simB = simulateMultipleScores(scores, [goalB], circleSettings)
    const both = simulateMultipleScores(scores, [goalA, goalB], circleSettings)

    expect(both.beforeTotal).toBe(beforeOnly.total)
    expect(both.afterTotal).toBe(simA.afterTotal + simB.delta)
    expect(both.delta).toBe(simA.delta + simB.delta)
    expect(both.delta).toBeGreaterThan(0)
    expect(both.beforeOldTotal + both.beforeNewTotal).toBe(both.beforeTotal)
    expect(both.afterOldTotal + both.afterNewTotal).toBe(both.afterTotal)
    expect(both.afterOldTotal).toBe(simA.afterOldTotal)
    expect(both.afterNewTotal).toBe(simB.afterNewTotal)
  })

  it('把同一谱面的旧成绩替换为单条模拟成绩，旧 reportedRating 不会覆盖模拟达成率，也不会重复进榜', () => {
    const scores = [
      makeScore({
        id: 'r1',
        chartId: 'a',
        title: '甲曲',
        achievement1e4: 980_000,
        reportedRating: 280,
        constantX10: 140,
      }),
      makeScore({
        id: 'r2',
        chartId: 'a',
        title: '甲曲',
        achievement1e4: 990_000,
        reportedRating: 290,
        constantX10: 140,
      }),
    ]
    const res = simulateMultipleScores(scores, [{ chartId: 'a', targetAchievement1e4: 1_005_000 }], circleSettings)
    const expectedTargetRating = singleRating(140, 1_005_000, null, 1)
    expect(res.goals[0].targetRating).toBe(expectedTargetRating)
    // estimated_first 口径下当前最佳取估算值 288；reported_first 口径下取上报值 290
    expect(res.goals[0].beforeRating).toBe(singleRating(140, 990_000, null, 1))
    const resRep = simulateMultipleScores(
      scores,
      [{ chartId: 'a', targetAchievement1e4: 1_005_000 }],
      { ...circleSettings, ratingSourcePreference: 'reported_first' }
    )
    expect(resRep.goals[0].beforeRating).toBe(290)
    expect(resRep.goals[0].targetRating).toBe(expectedTargetRating)

    const allAfter = [...res.afterOld, ...res.afterNew]
    const aItems = allAfter.filter((i) => i.chartId === 'a')
    expect(aItems).toHaveLength(1)
    expect(aItems[0].rating).toBe(expectedTargetRating)
    expect(aItems[0].achievement1e4).toBe(1_005_000)
    expect(aItems[0].scoreId).toBe('sim:a')
  })

  it('同一 chartId 重复目标去重并保留最高目标达成率，结果与仅传最高目标一致且与顺序无关', () => {
    const scores = buildBaseDataset()
    const multi = [
      { chartId: 'o5', targetAchievement1e4: 995_000 },
      { chartId: 'o5', targetAchievement1e4: 1_005_000, targetFc: 'AP+' },
      { chartId: 'o5', targetAchievement1e4: 1_000_000 },
    ]
    const single = [{ chartId: 'o5', targetAchievement1e4: 1_005_000, targetFc: 'AP+' }]

    const r1 = simulateMultipleScores(scores, multi, circleSettings)
    const r2 = simulateMultipleScores(scores, [...multi].reverse(), circleSettings)
    const rs = simulateMultipleScores(scores, single, circleSettings)

    expect(r1.goals).toHaveLength(1)
    expect(r1.goals[0].chartId).toBe('o5')
    expect(r1.goals[0].note).toContain('重复目标已合并')
    expect(r1.afterTotal).toBe(rs.afterTotal)
    expect(r2.afterTotal).toBe(rs.afterTotal)
    expect(r1.afterOld.find((i) => i.chartId === 'o5')?.rating).toBe(rs.afterOld.find((i) => i.chartId === 'o5')?.rating)
  })

  it('绝不修改传入 scores 原数组与行对象（冻结对象输入可直接运行）', () => {
    const rows = buildBaseDataset().map((r) => Object.freeze({ ...r }))
    const frozenScores = Object.freeze(rows)
    const snapshotBefore = JSON.stringify(frozenScores)
    const firstRef = frozenScores[0]

    const res = simulateMultipleScores(
      frozenScores as ScoreRow[],
      [
        { chartId: 'o0', targetAchievement1e4: 1_005_000 },
        { chartId: 'n0', targetAchievement1e4: 1_002_000 },
      ],
      circleSettings
    )

    expect(res.beforeTotal).toBeGreaterThan(0)
    expect(frozenScores.length).toBe(50)
    expect(JSON.stringify(frozenScores)).toBe(snapshotBefore)
    expect(frozenScores[0]).toBe(firstRef)
  })

  it('未打谱面通过可选 charts 参数补齐定数/分组计算，beforeRating 为 null 不伪造 0，且 enteredCharts/droppedCharts 准确', () => {
    const scores = buildBaseDataset()
    const before = selectB50ForSettings(scores, circleSettings)
    const lowestBefore = before.old[before.old.length - 1] // o0 达成率最低，处于 B35 末位

    const newChart = makeChart({
      chartId: 'unplayed1',
      title: '未打强谱',
      constantX10: 150,
      levelDisplay: '15.0',
      b50Group: 'old',
    })
    const res = simulateMultipleScores(
      scores,
      [{ chartId: 'unplayed1', targetAchievement1e4: 1_005_000, targetFc: 'AP' }],
      circleSettings,
      [newChart]
    )

    const expectedRating = singleRating(150, 1_005_000, 'AP', 1)
    expect(res.goals[0].beforeRating).toBeNull()
    expect(res.goals[0].targetRating).toBe(expectedRating)
    expect(res.goals[0].inB50Before).toBe(false)
    expect(res.goals[0].inB50After).toBe(true)
    expect(res.goals[0].note).toContain('当前未打谱面')

    expect(res.enteredCharts.map((c) => c.chartId)).toEqual(['unplayed1'])
    expect(res.droppedCharts.map((c) => c.chartId)).toContain(lowestBefore.chartId)
    expect(res.afterOld.some((c) => c.chartId === lowestBefore.chartId)).toBe(false)
    expect(res.delta).toBe(res.afterTotal - res.beforeTotal)
    expect(res.delta).toBeGreaterThan(0)

    // 若目标达成率过低进不了 B50，则总分不变、进出榜列表为空
    const lowSim = simulateMultipleScores(
      scores,
      [{ chartId: 'unplayed1', targetAchievement1e4: 900_000 }],
      circleSettings,
      [newChart]
    )
    expect(lowSim.goals[0].inB50After).toBe(false)
    expect(lowSim.delta).toBe(0)
    expect(lowSim.enteredCharts).toHaveLength(0)
    expect(lowSim.droppedCharts).toHaveLength(0)
  })

  it('FC 目标「保持 / 无 / FC / AP+」语义与当前规则 AP+1 一致', () => {
    const scores = buildBaseDataset().map((r) =>
      r.chartId === 'o5' ? { ...r, fc: 'AP+' } : r
    )
    const target = 1_005_000
    const keep = simulateMultipleScores(scores, [{ chartId: 'o5', targetAchievement1e4: target }], circleSettings)
    const none = simulateMultipleScores(
      scores,
      [{ chartId: 'o5', targetAchievement1e4: target, targetFc: '' }],
      circleSettings
    )
    const apPlus = simulateMultipleScores(
      scores,
      [{ chartId: 'o5', targetAchievement1e4: target, targetFc: 'AP+' }],
      circleSettings
    )

    expect(keep.goals[0].targetRating).toBe(singleRating(140, target, 'AP+', 1))
    expect(apPlus.goals[0].targetRating).toBe(singleRating(140, target, 'AP+', 1))
    expect(none.goals[0].targetRating).toBe(singleRating(140, target, null, 1))
    expect(keep.goals[0].targetRating! - none.goals[0].targetRating!).toBe(1)
  })

  it('b50Group 非 old/new 或缺定数时不伪造入榜，并在 note 说明原因', () => {
    const unknownChart = makeChart({ chartId: 'uk1', b50Group: 'unknown', constantX10: null })
    const res = simulateMultipleScores(
      [],
      [{ chartId: 'uk1', targetAchievement1e4: 1_005_000 }],
      circleSettings,
      [unknownChart]
    )
    expect(res.goals[0].inB50After).toBe(false)
    expect(res.goals[0].targetRating).toBeNull()
    expect(res.goals[0].note).toContain('缺少定数')
    expect(res.goals[0].note).toContain('不参与 B35/B15')
    expect(res.delta).toBe(0)
  })
})

describe('computeRecentDelta 近 N 天总 Rating 变化', () => {
  const DAY = 24 * 60 * 60 * 1000
  const HOUR = 60 * 60 * 1000
  const point = (msAgo: number, total: number): RatingSnapshotPoint => {
    const b35 = Math.round(total * 0.7)
    return {
      observedAt: new Date(Date.now() - msAgo).toISOString(),
      total,
      b35,
      b15: total - b35,
      ruleset: 'circle',
    }
  }

  it('空数组与单点快照均返回 null', () => {
    expect(computeRecentDelta([], 7)).toBeNull()
    expect(computeRecentDelta([point(10 * DAY, 16000)], 7)).toBeNull()
  })

  it('跨 8 天快照序列总分 16000 → 16171 返回 171（默认参数与显式 7 天一致，且不修改数组顺序）', () => {
    const hist: RatingSnapshotPoint[] = [
      { observedAt: new Date(Date.now() - 8 * DAY).toISOString(), total: 16000, b35: 11200, b15: 4800 },
      { observedAt: new Date(Date.now() - 5 * DAY).toISOString(), total: 16090, b35: 11263, b15: 4827 },
      { observedAt: new Date(Date.now() - 1 * DAY).toISOString(), total: 16140, b35: 11298, b15: 4842 },
      { observedAt: new Date().toISOString(), total: 16171, b35: 11320, b15: 4851 },
    ]
    const reversed = Object.freeze([...hist].reverse())
    expect(computeRecentDelta(hist, 7)).toBe(171)
    expect(computeRecentDelta(hist)).toBe(171)
    expect(computeRecentDelta(reversed as RatingSnapshotPoint[], 7)).toBe(171)
  })

  it('同天间隔 2 小时的快照若最早点距今不足 1 天按规则返回 null', () => {
    const recentSameDay = [point(2 * HOUR, 16000), point(1 * HOUR, 16080), point(0, 16120)]
    expect(computeRecentDelta(recentSameDay, 7)).toBeNull()

    // 若同样是 2 小时间隔，但最早点已超过 1 天（如 26 小时前），且 7 天前无点则回退到最早点作基准
    const overOneDay = [point(26 * HOUR, 16000), point(24 * HOUR, 16050)]
    expect(computeRecentDelta(overOneDay, 7)).toBe(50)
  })
})
