import { describe, expect, it } from 'vitest'
import type { ChartRow, ScoreRow, Settings } from '../../domain/types'
import { buildPracticeList, computeRecommendations } from './recommendEngine'
import type { RecommendItem, RecommendMode } from './recommendEngine'

const settings: Settings = {
  theme: 'dark',
  server: 'CN',
  gameVersionId: 26000,
  ruleset: 'auto',
  ratingSourcePreference: 'estimated_first',
  allowRemoteCatalog: false,
  cacheTtlHours: 24,
  anonymizeExports: false,
}

function makeChart(partial: Partial<ChartRow> & { chartId: string }): ChartRow {
  return {
    songId: `song-${partial.chartId}`,
    title: partial.title ?? `曲-${partial.chartId}`,
    artist: 'tester',
    chartType: 'DX',
    difficultyIndex: 3,
    levelDisplay: '14.5',
    constantX10: 145,
    b50Group: 'old',
    availability: 'available',
    ...partial,
  }
}

function makeScore(partial: Partial<ScoreRow> & { id: string; chartId: string }): ScoreRow {
  return {
    title: `曲-${partial.chartId}`,
    chartType: 'DX',
    difficultyIndex: 3,
    achievement1e4: 990_000,
    dxScore: null,
    fc: null,
    fs: null,
    reportedRating: null,
    sourceKind: 'manual',
    playedAt: '2026-12-10T12:00:00.000Z',
    observedAt: '2026-12-10T12:00:00.000Z',
    b50Group: 'old',
    constantX10: 145,
    levelDisplay: '14.5',
    ...partial,
  }
}

// 样本故意少于满 B35(35)/B15(15)，保证高 Rating 提升能稳定产生正净增，便于确定性断言
function makeFixture() {
  const charts: ChartRow[] = [
    makeChart({ chartId: 'c-near', title: '近SSS+', constantX10: 145, b50Group: 'old' }),
    makeChart({ chartId: 'c-far', title: '高定数远目标', constantX10: 150, b50Group: 'old', levelDisplay: '15.0' }),
    makeChart({ chartId: 'c-fcplus', title: 'FC+冲刺谱面', chartType: 'DX', b50Group: 'new', constantX10: 143, levelDisplay: '14.3' }),
    makeChart({ chartId: 'c-nofc', title: '无FC谱面', b50Group: 'new', constantX10: 136, levelDisplay: '13.6' }),
    makeChart({ chartId: 'c-unplayed', title: '未打高定数', b50Group: 'new', constantX10: 148, levelDisplay: '14.8' }),
    makeChart({ chartId: 'c-mid', title: '普通中段', b50Group: 'old', constantX10: 138, levelDisplay: '13.8' }),
    makeChart({ chartId: 'c-excluded', title: '特殊排除曲', b50Group: 'excluded', constantX10: 145 }),
    makeChart({ chartId: 'c-utage', title: '宴会场', chartType: 'UTAGE', b50Group: 'old', constantX10: 145 }),
    makeChart({ chartId: 'c-noconst', title: '缺定数曲', b50Group: 'old', constantX10: null }),
    makeChart({ chartId: 'c-disabled', title: '下架曲', b50Group: 'old', constantX10: 145, availability: 'disabled' }),
  ]
  const scores: ScoreRow[] = [
    makeScore({ id: 's1', chartId: 'c-near', achievement1e4: 1_000_000, constantX10: 145 }),
    // 同谱面另一条较低成绩：用于验证“每 chartId 取最佳”与结果去重
    makeScore({ id: 's1-old', chartId: 'c-near', achievement1e4: 985_000, constantX10: 145, playedAt: '2026-11-01T12:00:00.000Z' }),
    makeScore({ id: 's2', chartId: 'c-far', achievement1e4: 950_000, constantX10: 150, b50Group: 'old' }),
    makeScore({ id: 's3', chartId: 'c-fcplus', achievement1e4: 1_003_000, fc: 'FC+', b50Group: 'new', constantX10: 143 }),
    makeScore({ id: 's4', chartId: 'c-nofc', achievement1e4: 990_000, fc: null, b50Group: 'new', constantX10: 136 }),
    makeScore({ id: 's5', chartId: 'c-mid', achievement1e4: 995_000, b50Group: 'old', constantX10: 138 }),
    makeScore({ id: 's6', chartId: 'c-excluded', achievement1e4: 990_000, b50Group: 'excluded', constantX10: 145 }),
    makeScore({ id: 's7', chartId: 'c-utage', achievement1e4: 995_000, chartType: 'UTAGE', b50Group: 'old', constantX10: 145 }),
    makeScore({ id: 's8', chartId: 'c-noconst', achievement1e4: 995_000, b50Group: 'old', constantX10: null }),
  ]
  return { charts, scores }
}

const FORBIDDEN_IDS = ['c-excluded', 'c-utage', 'c-noconst', 'c-disabled']
const MODES: RecommendMode[] = ['steady', 'challenge', 'ap']

describe('recommendEngine 三模式推分', () => {
  it('三模式默认 ≤10、自定义 limit 生效、chartId 去重', () => {
    const { charts, scores } = makeFixture()
    for (const mode of MODES) {
      const items = computeRecommendations({ mode, charts, scores, settings })
      expect(items.length).toBeGreaterThan(0)
      expect(items.length).toBeLessThanOrEqual(10)
      expect(new Set(items.map((i) => i.chartId)).size).toBe(items.length)

      const limited = computeRecommendations({ mode, charts, scores, settings, limit: 2 })
      expect(limited.length).toBeLessThanOrEqual(2)
    }
  })

  it('steady 与 challenge 不推荐 excluded / UTAGE / 缺定数 / disabled 谱面', () => {
    const { charts, scores } = makeFixture()
    for (const mode of ['steady', 'challenge'] as const) {
      const items = computeRecommendations({ mode, charts, scores, settings, limit: 50 })
      const ids = items.map((i) => i.chartId)
      for (const bad of FORBIDDEN_IDS) expect(ids).not.toContain(bad)
    }
  })

  it('steady 只推已打谱面且下一档目标不超过 100.5000%，reason 含差距与净增说明', () => {
    const { charts, scores } = makeFixture()
    const items = computeRecommendations({ mode: 'steady', charts, scores, settings })
    for (const item of items) {
      expect(item.currentAchievement1e4).not.toBeNull()
      expect(item.currentAchievement1e4 ?? 0).toBeLessThan(item.targetAchievement1e4)
      expect(item.targetAchievement1e4).toBeLessThanOrEqual(1_005_000)
      expect(item.targetFc).toBeNull()
      expect(item.reason).toContain('→')
      expect(item.reason).toContain('净增')
    }
    // c-near 有多条成绩，取最佳 100% 后目标应为 100.5000% 且只出现一次
    const near = items.filter((i) => i.chartId === 'c-near')
    expect(near.length).toBe(1)
    expect(near[0].currentAchievement1e4).toBe(1_000_000)
    expect(near[0].targetAchievement1e4).toBe(1_005_000)
  })

  it('challenge 支持未打高定数谱面：currentAchievement1e4 为空且 reason 声明不代表水平为零', () => {
    const { charts, scores } = makeFixture()
    const items = computeRecommendations({ mode: 'challenge', charts, scores, settings, limit: 20 })
    const unplayed = items.find((i) => i.chartId === 'c-unplayed')
    expect(unplayed).toBeDefined()
    expect(unplayed!.currentAchievement1e4 === null || unplayed!.currentAchievement1e4 === undefined).toBe(true)
    expect(unplayed!.reason).toContain('不代表水平为零')
    expect(unplayed!.reason).toContain('挑战目标')
    expect(unplayed!.delta).toBeGreaterThan(0)
  })

  it('ap 模式目标为 101.0000% 且 targetFc=AP，FC+ 优先于无 FC 谱面', () => {
    const { charts, scores } = makeFixture()
    const items = computeRecommendations({ mode: 'ap', charts, scores, settings })
    expect(items.length).toBeGreaterThan(0)
    for (const item of items) {
      expect(item.targetAchievement1e4).toBe(1_010_000)
      expect(item.targetFc).toBe('AP')
      expect(item.reason).toContain('AP/101% 冲刺')
    }
    const ids = items.map((i) => i.chartId)
    const fcPlusIdx = ids.indexOf('c-fcplus')
    const noFcIdx = ids.indexOf('c-nofc')
    expect(fcPlusIdx).toBeGreaterThanOrEqual(0)
    expect(noFcIdx).toBeGreaterThanOrEqual(0)
    expect(fcPlusIdx).toBeLessThan(noFcIdx)
  })

  it('hiddenIds 直接排除，lockedIds 正收益时排最前且保持锁定数组顺序', () => {
    const { charts, scores } = makeFixture()
    const baseSteady = computeRecommendations({ mode: 'steady', charts, scores, settings })
    // 选两个稳赚正收益的谱面锁定，打乱传入顺序验证按 lockedIds 顺序排前
    const positiveIds = baseSteady.filter((i) => i.delta > 0).slice(-2).map((i) => i.chartId).reverse()
    expect(positiveIds.length).toBe(2)

    const locked = computeRecommendations({
      mode: 'steady',
      charts,
      scores,
      settings,
      lockedIds: [...positiveIds, positiveIds[0]],
    })
    expect(locked[0].chartId).toBe(positiveIds[0])
    expect(locked[1].chartId).toBe(positiveIds[1])
    expect(new Set(locked.map((i) => i.chartId)).size).toBe(locked.length)

    const hidden = computeRecommendations({
      mode: 'steady',
      charts,
      scores,
      settings,
      hiddenIds: [positiveIds[0], 'c-near'],
      lockedIds: [positiveIds[0]],
    })
    expect(hidden.map((i) => i.chartId)).not.toContain(positiveIds[0])
    expect(hidden.map((i) => i.chartId)).not.toContain('c-near')
  })

  it('limit 较小时被锁定的正收益谱面也不会被普通候选挤出', () => {
    const { charts, scores } = makeFixture()
    const items = computeRecommendations({
      mode: 'challenge',
      charts,
      scores,
      settings,
      lockedIds: ['c-nofc'],
      limit: 1,
    })
    expect(items.length).toBe(1)
    expect(items[0].chartId).toBe('c-nofc')
  })

  it('buildPracticeList 去重、不超 4/8 首、不足不伪造且不改动输入数组', () => {
    const { charts, scores } = makeFixture()
    const base = computeRecommendations({ mode: 'challenge', charts, scores, settings, limit: 8 })
    const withDup: RecommendItem[] = [...base.slice(0, 2), ...base.slice(0, 3), ...base]
    const snapshot = JSON.parse(JSON.stringify(withDup)) as RecommendItem[]

    const four = buildPracticeList(withDup, 4)
    expect(four.length).toBeLessThanOrEqual(4)
    expect(new Set(four.map((i) => i.chartId)).size).toBe(four.length)

    const eight = buildPracticeList(withDup, 8)
    expect(eight.length).toBeLessThanOrEqual(8)
    expect(eight.length).toBeLessThanOrEqual(new Set(withDup.map((i) => i.chartId)).size)

    // 不足 4/8 首时全部返回，不伪造曲目
    const twoOnly = withDup.slice(0, 2)
    expect(buildPracticeList(twoOnly, 8).length).toBe(2)
    expect(buildPracticeList([], 4)).toEqual([])
    expect(withDup).toEqual(snapshot)
  })

  it('不修改传入的 charts / scores / lockedIds / hiddenIds 原数组与元素内容', () => {
    const { charts, scores } = makeFixture()
    const lockedIds = ['c-far', 'c-unplayed']
    const hiddenIds = ['c-mid']
    const snapCharts = JSON.parse(JSON.stringify(charts)) as ChartRow[]
    const snapScores = JSON.parse(JSON.stringify(scores)) as ScoreRow[]
    const snapLocked = [...lockedIds]
    const snapHidden = [...hiddenIds]

    for (const mode of MODES) {
      computeRecommendations({ mode, charts, scores, settings, lockedIds, hiddenIds, limit: 8 })
    }

    expect(charts).toEqual(snapCharts)
    expect(scores).toEqual(snapScores)
    expect(lockedIds).toEqual(snapLocked)
    expect(hiddenIds).toEqual(snapHidden)
  })
})