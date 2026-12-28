import { describe, expect, it } from 'vitest'
import type { ScoreRow } from '../../domain/types'
import {
  DEFAULT_LIBRARY_FILTER,
  filterLibraryCharts,
  normalizeSearchText
} from './searchEngine'
import type { LibraryChartInput, LibraryFilterState } from './searchEngine'

function makeChart(overrides: Partial<LibraryChartInput> & { chartId: string }): LibraryChartInput {
  return {
    songId: 'song-1',
    title: 'LAMIA',
    artist: 'BlackY',
    bpm: 185,
    chartType: 'DX',
    difficultyIndex: 3,
    levelDisplay: '13+',
    constantX10: 135,
    notesTotal: 999,
    b50Group: 'old',
    availability: 'available',
    ...overrides
  }
}

function makeScore(chartId: string | null, achievement1e4 = 1005000): ScoreRow {
  return {
    id: `score-${chartId ?? 'unbound'}-${achievement1e4}`,
    chartId,
    title: 'score',
    chartType: 'DX',
    difficultyIndex: 3,
    achievement1e4,
    sourceKind: 'manual',
    observedAt: '2026-12-28T08:00:00Z',
    b50Group: 'old'
  }
}

function withFilter(overrides: Partial<LibraryFilterState>): LibraryFilterState {
  return { ...DEFAULT_LIBRARY_FILTER, ...overrides }
}

describe('normalizeSearchText', () => {
  it('将全角字母数字与全角空格归一为半角、小写并合并空白', () => {
    expect(normalizeSearchText('　ＬＡＭＩＡ　１２３  ')).toBe('lamia 123')
    expect(normalizeSearchText('  Foo\t\n Bar　Baz ')).toBe('foo bar baz')
  })

  it('对中文与日文假名保持原有字符内容', () => {
    expect(normalizeSearchText('ネコ日和。　白茄子')).toBe('ネコ日和。 白茄子')
    expect(normalizeSearchText('おもしろきこともなき世を')).toBe('おもしろきこともなき世を')
  })
})

describe('filterLibraryCharts', () => {
  it('全角英文/数字与半角双向互通（ＬＡＭＩＡ ↔ LAMIA）', () => {
    const charts = [
      makeChart({ chartId: 'c-lamia', title: 'LAMIA' }),
      makeChart({ chartId: 'c-fw', title: 'ＬＡＭＩＡ' }),
      makeChart({ chartId: 'c-other', title: 'Oshama Scramble!' })
    ]
    const ids = (q: string) => filterLibraryCharts(charts, [], withFilter({ q })).map((c) => c.chartId)
    expect(ids('ＬＡＭＩＡ')).toEqual(expect.arrayContaining(['c-lamia', 'c-fw']))
    expect(ids('ＬＡＭＩＡ')).toHaveLength(2)
    expect(ids('LAMIA')).toEqual(expect.arrayContaining(['c-lamia', 'c-fw']))
    expect(ids('lamia')).toHaveLength(2)
    expect(ids('ＬＡＭＩＡ').sort()).toEqual(ids('LAMIA').sort())

    const digits = [makeChart({ chartId: 'n1', title: 'Song 100' }), makeChart({ chartId: 'n2', title: 'Song 200' })]
    expect(filterLibraryCharts(digits, [], withFilter({ q: '１００' })).map((c) => c.chartId)).toEqual(['n1'])
    expect(filterLibraryCharts([makeChart({ chartId: 'n3', title: 'Song ２００' })], [], withFilter({ q: '200' }))).toHaveLength(1)
  })

  it('支持别名/外号命中，含 title/artist/alias 跨字段多词组合', () => {
    const charts = [
      makeChart({ chartId: 'c1', title: 'クラナド', artist: 'Key', aliases: ['白茄子', '茄子王'] }),
      makeChart({ chartId: 'c2', title: '普通曲', artist: '白茄', aliases: [] })
    ]
    expect(filterLibraryCharts(charts, [], withFilter({ q: '白茄子' })).map((c) => c.chartId)).toEqual(['c1'])
    expect(filterLibraryCharts(charts, [], withFilter({ q: 'クラナド 白茄子' })).map((c) => c.chartId)).toEqual(['c1'])
    expect(filterLibraryCharts(charts, [], withFilter({ q: 'Key 茄子王' })).map((c) => c.chartId)).toEqual(['c1'])
  })

  it('空格分隔多关键词执行 AND 匹配（跨 title/artist 也必须每个 token 都命中）', () => {
    const charts = [
      makeChart({ chartId: 'a', title: 'LAMIA', artist: 'BlackY' }),
      makeChart({ chartId: 'b', title: 'LAMIA', artist: 'Other' }),
      makeChart({ chartId: 'c', title: 'Other Song', artist: 'BlackY' })
    ]
    expect(filterLibraryCharts(charts, [], withFilter({ q: 'LAMIA BlackY' })).map((c) => c.chartId)).toEqual(['a'])
    expect(filterLibraryCharts(charts, [], withFilter({ q: '  lamia　blacky  ' })).map((c) => c.chartId)).toEqual(['a'])
    expect(filterLibraryCharts(charts, [], withFilter({ q: 'LAMIA 不存在的关键词' }))).toEqual([])
    expect(filterLibraryCharts(charts, [], withFilter({ q: '   ' }))).toHaveLength(3)
  })

  it('定数区间边界包含端点；constantX10 为空时仅在未设区间时保留', () => {
    const charts = [
      makeChart({ chartId: 'low', constantX10: 134 }),   // 13.4
      makeChart({ chartId: 'min', constantX10: 135 }),   // 13.5
      makeChart({ chartId: 'max', constantX10: 140 }),   // 14.0
      makeChart({ chartId: 'high', constantX10: 141 }),  // 14.1
      makeChart({ chartId: 'null', constantX10: null })
    ]
    const matched = (f: Partial<LibraryFilterState>) =>
      filterLibraryCharts(charts, [], withFilter(f)).map((c) => c.chartId).sort()

    expect(matched({ constMin: 13.5, constMax: 14.0 })).toEqual(['max', 'min'])
    expect(matched({ constMin: 13.5 })).toEqual(['high', 'max', 'min'])
    expect(matched({ constMax: 13.5 })).toEqual(['low', 'min'])
    expect(matched({})).toEqual(['high', 'low', 'max', 'min', 'null'])
    expect(matched({ constMin: 15 })).toEqual([])
  })

  it('按 scores 中是否存在 chartId 判定已打/未打（未绑定 chartId 的成绩不计入）', () => {
    const charts = [
      makeChart({ chartId: 'p1' }),
      makeChart({ chartId: 'p2' }),
      makeChart({ chartId: 'u1' })
    ]
    const scores = [makeScore('p1'), makeScore('p2', 995000), makeScore(null)]
    expect(filterLibraryCharts(charts, scores, withFilter({ played: 'all' }))).toHaveLength(3)
    expect(filterLibraryCharts(charts, scores, withFilter({ played: 'played' })).map((c) => c.chartId)).toEqual(['p1', 'p2'])
    expect(filterLibraryCharts(charts, scores, withFilter({ played: 'unplayed' })).map((c) => c.chartId)).toEqual(['u1'])
    expect(filterLibraryCharts(charts, [], withFilter({ played: 'unplayed' }))).toHaveLength(3)
  })

  it('空 aliases（undefined / 空数组 / 含空白字符串）不报错且不污染匹配', () => {
    const charts = [
      makeChart({ chartId: 'u', title: 'LAMIA', aliases: undefined }),
      makeChart({ chartId: 'e', title: 'LAMIA', aliases: [] }),
      makeChart({ chartId: 'b', title: 'LAMIA', aliases: ['', '   '] })
    ]
    expect(filterLibraryCharts(charts, [], withFilter({ q: 'lamia' }))).toHaveLength(3)
    expect(filterLibraryCharts(charts, [], withFilter({ q: '白茄子' }))).toEqual([])
    expect(filterLibraryCharts(charts, [], withFilter({ q: '' }))).toHaveLength(3)
  })

  it('支持难度/类型/B50分组/谱师/BPM 过滤，并按曲名与同曲难度排序', () => {
    const charts = [
      makeChart({ chartId: 'm', title: 'B曲', difficultyIndex: 4, chartType: 'DX', b50Group: 'new', noteDesigner: '某人 A', bpm: 200 }),
      makeChart({ chartId: 'l', title: 'B曲', difficultyIndex: 2, chartType: 'SD', b50Group: 'old', noteDesigner: '某人 B', bpm: 120 }),
      makeChart({ chartId: 'z', title: 'A曲', difficultyIndex: 3, chartType: 'DX', b50Group: 'old', noteDesigner: '某人A', bpm: 150, constantX10: 145 })
    ]
    const base = filterLibraryCharts(charts, [], withFilter({}))
    expect(base.map((c) => c.chartId)).toEqual(['z', 'l', 'm'])

    expect(filterLibraryCharts(charts, [], withFilter({ diff: '4' })).map((c) => c.chartId)).toEqual(['m'])
    expect(filterLibraryCharts(charts, [], withFilter({ chartType: 'SD' })).map((c) => c.chartId)).toEqual(['l'])
    expect(filterLibraryCharts(charts, [], withFilter({ b50Group: 'new' })).map((c) => c.chartId)).toEqual(['m'])
    expect(filterLibraryCharts(charts, [], withFilter({ noteDesigner: ' 某人　Ａ ' })).map((c) => c.chartId)).toEqual(expect.arrayContaining(['m', 'z']))
    expect(filterLibraryCharts(charts, [], withFilter({ bpmMin: 140, bpmMax: 200 })).map((c) => c.chartId).sort()).toEqual(['m', 'z'])
    // BPM 区间开启时缺失 BPM 的谱面不被当成 0 混入
    const withNullBpm = [...charts, makeChart({ chartId: 'nb', title: 'C曲', bpm: null })]
    expect(filterLibraryCharts(withNullBpm, [], withFilter({ bpmMax: 130 })).map((c) => c.chartId)).toEqual(['l'])
  })
})
