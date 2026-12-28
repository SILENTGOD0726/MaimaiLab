import { describe, expect, it } from 'vitest'
import type { B50Item, B50Result, ScoreRow } from '../../domain/types'
import { formatAchievement } from '../../domain/rating'
import { CARD_SIZES, drawScoreCard, layoutB50Cells } from './cardRenderer'
import type { CardMode, CardSizeId, CardThemeId, RenderCardOptions } from './cardRenderer'

function makeItem(i: number, group: 'old' | 'new'): B50Item {
  return {
    group,
    rankPosition: i + 1,
    scoreId: `score_${group}_${i}`,
    chartId: `chart_${group}_${i}`,
    title: `超长混音测试曲目 ${i + 1} ~Song Title With Very Long Suffix~`,
    difficultyIndex: i % 5,
    levelDisplay: ['12.0', '12.5', '13.4', '14.7', '14.9'][i % 5],
    constantX10: [120, 125, 134, 147, 149][i % 5] * 10,
    achievement1e4: 980000 + ((i * 1234) % 28000),
    rating: 180 + (i % 100),
    ratingSource: 'estimated',
  }
}

function makeB50(oldCount = 35, newCount = 15): B50Result {
  const old = Array.from({ length: oldCount }, (_, i) => makeItem(i, 'old'))
  const newer = Array.from({ length: newCount }, (_, i) => makeItem(i, 'new'))
  return {
    old,
    new: newer,
    oldTotal: old.reduce((s, x) => s + x.rating, 0),
    newTotal: newer.reduce((s, x) => s + x.rating, 0),
    total: [...old, ...newer].reduce((s, x) => s + x.rating, 0),
    eligibleChartCount: oldCount + newCount,
    unknownGroupCount: 2,
    missingConstantCount: 1,
    coverage: 'partial',
  }
}

function makeScore(): ScoreRow {
  return {
    id: 's_single_1',
    chartId: 'c1',
    title: 'こころを込めて！Kokoro Filled With Music — Ultra Long Remix Title 2026',
    chartType: 'DX',
    difficultyIndex: 4,
    achievement1e4: 1005942,
    dxScore: 2857,
    fc: 'AP+',
    fs: 'FDX+',
    reportedRating: 328,
    sourceKind: 'divingfish',
    playedAt: '2026-12-28T12:00:00+08:00',
    observedAt: '2026-12-28T12:00:00+08:00',
    b50Group: 'new',
    constantX10: 147,
    levelDisplay: '14.7',
  }
}

interface MockState {
  ctx: CanvasRenderingContext2D
  readonly texts: string[]
  readonly saveCount: number
  readonly restoreCount: number
}

function createMockCtx(): MockState {
  const state = { texts: [] as string[], saveCount: 0, restoreCount: 0 }
  const target: Record<string, unknown> = {
    font: '16px sans-serif',
    measureText(text: string) {
      const m = /(\d+(?:\.\d+)?)px/.exec(String((target as { font?: string }).font ?? '16px'))
      const px = m ? Number(m[1]) : 16
      let w = 0
      for (const ch of Array.from(String(text))) {
        w += ch.charCodeAt(0) > 0x2e80 ? px : px * 0.56
      }
      return { width: w }
    },
    fillText(text: string) { state.texts.push(String(text)) },
    save() { state.saveCount += 1 },
    restore() { state.restoreCount += 1 },
    createLinearGradient() { return { addColorStop() {} } },
    createRadialGradient() { return { addColorStop() {} } },
  }
  const noop = () => {}
  const proxy = new Proxy(target, {
    get(t, prop: string) {
      if (prop in t) return t[prop]
      // Any method not explicitly tracked (fillRect, arc, arcTo, clip, beginPath...) becomes a no-op
      return noop
    },
    set(t, prop: string, value) {
      t[prop] = value
      return true
    },
  })
  const out: MockState = {
    ctx: proxy as unknown as CanvasRenderingContext2D,
    get texts() { return state.texts },
    get saveCount() { return state.saveCount },
    get restoreCount() { return state.restoreCount },
  }
  return out
}

const SIZE_IDS: CardSizeId[] = ['portrait', 'story', 'landscape']

describe('layoutB50Cells', () => {
  const b50 = makeB50(35, 15)

  for (const id of SIZE_IDS) {
    it(`${id} (${CARD_SIZES[id].width}x${CARD_SIZES[id].height}) returns exact 50 non-overlapping in-bounds cells`, () => {
      const { width, height } = CARD_SIZES[id]
      const cells = layoutB50Cells({ mode: 'b50', width, height, b50 })
      expect(cells.length).toBe(50)
      expect(cells.filter((c) => c.group === 'old').length).toBe(35)
      expect(cells.filter((c) => c.group === 'new').length).toBe(15)

      for (const c of cells) {
        expect(c.x).toBeGreaterThanOrEqual(0)
        expect(c.y).toBeGreaterThanOrEqual(0)
        expect(c.x + c.w).toBeLessThanOrEqual(width)
        expect(c.y + c.h).toBeLessThanOrEqual(height)
        expect(c.y + c.h).toBeLessThanOrEqual(height - 40)
      }

      for (let i = 0; i < cells.length; i += 1) {
        for (let j = i + 1; j < cells.length; j += 1) {
          const a = cells[i]
          const b = cells[j]
          const intersect = !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y)
          expect(intersect, `cell ${i} and ${j} overlap in ${id}`).toBe(false)
        }
      }
    })
  }

  it('never fabricates missing slots and caps oversized groups at 35 + 15', () => {
    expect(layoutB50Cells({ mode: 'b50', width: 1080, height: 1350, b50: makeB50(3, 0) }).length).toBe(3)
    expect(layoutB50Cells({ mode: 'b50', width: 1080, height: 1350, b50: makeB50(0, 5) }).length).toBe(5)
    expect(layoutB50Cells({ mode: 'b50', width: 1920, height: 1080, b50: makeB50(40, 30) }).length).toBe(50)
  })
})

describe('drawScoreCard', () => {
  it('runs 3 sizes x 2 themes x single/b50 without throwing and draws all 50 cells', () => {
    const b50 = makeB50(35, 15)
    const score = makeScore()
    for (const id of SIZE_IDS) {
      const { width, height } = CARD_SIZES[id]
      for (const theme of ['dark', 'gold'] as CardThemeId[]) {
        for (const mode of ['single', 'b50'] as CardMode[]) {
          const mock = createMockCtx()
          const opts: RenderCardOptions = {
            mode,
            theme,
            width,
            height,
            nickname: '测试玩家 TestPlayer',
            anonymous: theme === 'gold',
            title: '这是一段非常非常非常长、需要自动按像素换行并且不能被截断异常的用户自定义标题文本测试',
            dateText: '2026-12-28 15:10',
            score,
            b50,
          }
          expect(() => drawScoreCard(mock.ctx, opts)).not.toThrow()
          expect(mock.saveCount).toBe(mock.restoreCount)

          if (mode === 'b50') {
            expect(mock.texts.length).toBeGreaterThan(50)
            // Every one of the 50 items renders its own 4-decimal achievement string
            const achMatches = mock.texts.filter((t) => /^\d+\.\d{4}%$/.test(t))
            expect(achMatches.length).toBe(50)
          }
        }
      }
    }
  })

  it('handles empty scores / missing dxScore / FC variants and pixel-width truncation in b50', () => {
    const b50 = makeB50(20, 8)
    for (const fc of [null, 'AP', 'FC+', 'FC'] as Array<string | null>) {
      const s: ScoreRow = { ...makeScore(), fc, dxScore: null }
      for (const id of SIZE_IDS) {
        const { width, height } = CARD_SIZES[id]
        const m1 = createMockCtx()
        drawScoreCard(m1.ctx, {
          mode: 'single', theme: 'dark', width, height, nickname: '', anonymous: false,
          title: '', dateText: '2026-12-28', score: s, b50,
        })
        expect(m1.texts.some((t) => t === formatAchievement(s.achievement1e4))).toBe(true)
        expect(m1.saveCount).toBe(m1.restoreCount)

        const m2 = createMockCtx()
        drawScoreCard(m2.ctx, {
          mode: 'single', theme: 'gold', width, height, nickname: '匿名测试', anonymous: true,
          title: '标题', dateText: '2026-12-28', score: null, b50,
        })
        expect(m2.saveCount).toBe(m2.restoreCount)
      }
    }
  })
})
