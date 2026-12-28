import { describe, expect, it } from 'vitest'
import type { ChartRow } from '../../domain/types'
import { validateAttemptInput } from './attemptEvidenceTypes'
import type { AttemptRecordInput } from './attemptEvidenceTypes'

function makeChart(partial: Partial<ChartRow> = {}): ChartRow {
  return {
    chartId: partial.chartId ?? 'chart-1',
    songId: partial.songId ?? 'song-1',
    title: partial.title ?? '测试曲目',
    artist: partial.artist ?? '测试曲师',
    chartType: partial.chartType ?? 'DX',
    difficultyIndex: partial.difficultyIndex ?? 3,
    levelDisplay: partial.levelDisplay ?? '14',
    constantX10: partial.constantX10 ?? 140,
    notesTotal: partial.notesTotal !== undefined ? partial.notesTotal : 947,
    tap: partial.tap !== undefined ? partial.tap : 700,
    hold: partial.hold !== undefined ? partial.hold : 120,
    slide: partial.slide !== undefined ? partial.slide : 80,
    touch: partial.touch !== undefined ? partial.touch : 17,
    break: partial.break !== undefined ? partial.break : 30,
    b50Group: partial.b50Group ?? 'new',
    availability: partial.availability ?? 'normal'
  }
}

function baseInput(partial: Partial<AttemptRecordInput> = {}): Partial<AttemptRecordInput> {
  return {
    chartId: partial.chartId !== undefined ? partial.chartId : 'chart-1',
    achievement1e4: partial.achievement1e4 !== undefined ? partial.achievement1e4 : 1_005_000
  }
}

describe('validateAttemptInput · chartId 与达成率校验', () => {
  it('chartId 必填且非空（空字符串、纯空格、缺失均报错）', () => {
    for (const cid of [undefined, '', '   ']) {
      const res = validateAttemptInput({ ...baseInput(), chartId: cid }, makeChart())
      expect(res.ok).toBe(false)
      expect(res.errors.some((e) => e.includes('chartId') || e.includes('谱面'))).toBe(true)
    }
  })

  it('achievement1e4 必须是 0..1010000 整数，错误提示展示四位小数百分比', () => {
    for (const bad of [-1, 1_010_001, 100_000.5, Number.NaN, undefined]) {
      const res = validateAttemptInput(
        { ...baseInput(), achievement1e4: bad as number },
        makeChart()
      )
      expect(res.ok).toBe(false)
      expect(res.errors.length).toBeGreaterThan(0)
    }
    const outOfRange = validateAttemptInput(
      { ...baseInput(), achievement1e4: 1_010_001 },
      makeChart()
    )
    expect(outOfRange.errors.join(' ')).toContain('101.0001%')
    expect(outOfRange.errors.join(' ')).toMatch(/\d+\.\d{4}%/)

    for (const good of [0, 1_000_000, 1_005_123, 1_010_000]) {
      const res = validateAttemptInput({ ...baseInput(), achievement1e4: good }, makeChart())
      expect(res.ok).toBe(true)
      expect(res.errors).toHaveLength(0)
    }
  })
})

describe('validateAttemptInput · DX 分规则', () => {
  it('dxScore 填写时必须是非负整数（负数、小数、NaN 报错，0 通过）', () => {
    for (const bad of [-1, 10.5, Number.NaN]) {
      const res = validateAttemptInput({ ...baseInput(), dxScore: bad }, makeChart())
      expect(res.ok).toBe(false)
      expect(res.errors.some((e) => e.includes('DX 分'))).toBe(true)
    }
    expect(validateAttemptInput({ ...baseInput(), dxScore: 0 }, makeChart()).ok).toBe(true)
    expect(validateAttemptInput({ ...baseInput(), dxScore: null }, makeChart()).ok).toBe(true)
  })

  it('超过 3×物量上限给 warning 但不阻塞 ok=true；等于上限或 UTAGE 不告警', () => {
    const chart = makeChart({ notesTotal: 947, chartType: 'DX' })
    const over = validateAttemptInput({ ...baseInput(), dxScore: 2842 }, chart)
    expect(over.ok).toBe(true)
    expect(over.errors).toHaveLength(0)
    expect(over.warnings.some((w) => w.includes('超过 3×物量上限，请核对'))).toBe(true)

    const exact = validateAttemptInput({ ...baseInput(), dxScore: 2841 }, chart)
    expect(exact.ok).toBe(true)
    expect(exact.warnings.some((w) => w.includes('超过 3×物量上限'))).toBe(false)

    const utage = makeChart({ chartType: 'UTAGE', notesTotal: 100 })
    const utageOver = validateAttemptInput({ ...baseInput(), dxScore: 9999 }, utage)
    expect(utageOver.warnings.some((w) => w.includes('超过 3×物量上限'))).toBe(false)
  })
})

describe('validateAttemptInput · 逐判定桶与合计规则', () => {
  it('负数、小数判定（含 fast/late）一律报错', () => {
    const res = validateAttemptInput(
      {
        ...baseInput(),
        judgments: {
          tap: { perfect: -1 },
          hold: { great: 1.5 },
          slide: { late: 0.5 },
          touch: { miss: Number.NaN },
          break: { fast: -2 }
        }
      },
      makeChart()
    )
    expect(res.ok).toBe(false)
    expect(res.errors.length).toBeGreaterThanOrEqual(5)
  })

  it('未填字段不补 0：只填 criticalPerfect: 30 时 noteTotalsByType.break 为 30', () => {
    const res = validateAttemptInput(
      { ...baseInput(), judgments: { break: { criticalPerfect: 30 } } },
      makeChart({ break: 30 })
    )
    expect(res.ok).toBe(true)
    expect(res.noteTotalsByType.break).toBe(30)
  })

  it('fast/late 不计入五种判定 noteTotal，空桶合计为 0 且不触发起始录入告警', () => {
    const chart = makeChart({ break: 30 })
    const withFastLate = validateAttemptInput(
      { ...baseInput(), judgments: { break: { criticalPerfect: 10, fast: 5, late: 3 } } },
      chart
    )
    expect(withFastLate.noteTotalsByType.break).toBe(10)

    const onlyFast = validateAttemptInput(
      { ...baseInput(), judgments: { break: { fast: 5 } } },
      chart
    )
    expect(onlyFast.noteTotalsByType.break).toBe(0)
    expect(onlyFast.warnings).toHaveLength(0)

    const emptyBucket = validateAttemptInput(
      { ...baseInput(), judgments: { break: {} } },
      chart
    )
    expect(emptyBucket.noteTotalsByType.break).toBe(0)
    expect(emptyBucket.warnings).toHaveLength(0)
  })

  it('开始录入五种判定后与谱面对应物量不一致时给 warning 但不阻塞', () => {
    const res = validateAttemptInput(
      { ...baseInput(), judgments: { break: { criticalPerfect: 28 } } },
      makeChart({ break: 30 })
    )
    expect(res.ok).toBe(true)
    expect(
      res.warnings.some((w) =>
        w.includes('BREAK 已填判定合计 28，与谱面 BREAK 物量 30 不一致')
      )
    ).toBe(true)

    const tapWarn = validateAttemptInput(
      { ...baseInput(), judgments: { tap: { perfect: 100 } } },
      makeChart({ tap: 700 })
    )
    expect(tapWarn.ok).toBe(true)
    expect(tapWarn.warnings.some((w) => w.includes('TAP 已填判定合计 100'))).toBe(true)
  })
})

describe('validateAttemptInput · PRD 指定 BREAK CP 证据门控 QA 用例', () => {
  it('PRD 原样用例 1：947/30 物量、101.0000%、AP+、break.cp=30、勾确认零值 → 30/30（100.00%）', () => {
    const chart = { ...makeChart({ notesTotal: 947, break: 30 }), break: 30 }
    const input = {
      ...baseInput({ chartId: 'chart-1', achievement1e4: 1010000 }),
      fc: 'AP+' as const,
      judgments: { break: { criticalPerfect: 30 } },
      confirmZeroUnfilledBreak: true
    }
    const res = validateAttemptInput(input, chart)
    expect(res.ok).toBe(true)
    expect(res.breakCpSummary).not.toBeNull()
    expect(res.breakCpSummary).toContain('30/30')
    expect(res.breakCpSummary).toContain('100.00%')
  })

  it('PRD 原样用例 2：去掉 confirmZeroUnfilledBreak（false 或省略）→ breakCpSummary === null', () => {
    const chart = makeChart({ notesTotal: 947, break: 30 })
    const falseRes = validateAttemptInput(
      {
        ...baseInput({ achievement1e4: 1010000 }),
        fc: 'AP+',
        judgments: { break: { criticalPerfect: 30 } },
        confirmZeroUnfilledBreak: false
      },
      chart
    )
    expect(falseRes.breakCpSummary).toBeNull()

    const omittedRes = validateAttemptInput(
      {
        ...baseInput({ achievement1e4: 1010000 }),
        fc: 'AP+',
        judgments: { break: { criticalPerfect: 30 } }
      },
      chart
    )
    expect(omittedRes.breakCpSummary).toBeNull()
  })

  it('PRD 原样用例 3：删除 judgments → breakCpSummary === null', () => {
    const chart = makeChart({ notesTotal: 947, break: 30 })
    const input: Partial<AttemptRecordInput> & { confirmZeroUnfilledBreak?: boolean } = {
      chartId: 'chart-1',
      achievement1e4: 1010000,
      fc: 'AP+',
      confirmZeroUnfilledBreak: true
    }
    const res = validateAttemptInput(input, chart)
    expect(res.breakCpSummary).toBeNull()
  })

  it('PRD 原样用例 4：achievement1e4=1010000 但 fc 未选 AP+ → 不报错且绝不篡改传入 fc', () => {
    const chart = makeChart({ notesTotal: 947, break: 30 })
    const withoutFc: Partial<AttemptRecordInput> = Object.freeze({
      chartId: 'chart-1',
      achievement1e4: 1010000
    })
    const r1 = validateAttemptInput(withoutFc, chart)
    expect(r1.ok).toBe(true)
    expect(r1.errors).toHaveLength(0)
    expect(withoutFc.fc).toBeUndefined()

    const withFc: AttemptRecordInput = Object.freeze({
      chartId: 'chart-1',
      achievement1e4: 1010000,
      fc: 'FC'
    })
    const r2 = validateAttemptInput(withFc, chart)
    expect(r2.ok).toBe(true)
    expect(r2.errors).toHaveLength(0)
    expect(withFc.fc).toBe('FC')
  })
})

describe('validateAttemptInput · BREAK CP 分母严格规则边界', () => {
  it('未勾确认但五桶全部显式填写（含显式 0）且 S>0 时用 S 作分母', () => {
    const res = validateAttemptInput(
      {
        ...baseInput(),
        judgments: {
          break: { criticalPerfect: 27, perfect: 2, great: 1, good: 0, miss: 0 }
        }
      },
      makeChart({ break: 30 })
    )
    expect(res.ok).toBe(true)
    expect(res.breakCpSummary).toBe('27/30（90.00%）')
  })

  it('未勾确认但五桶未填齐（即使勾了其他字段或给 null）→ 无命中率', () => {
    const missingMiss = validateAttemptInput(
      {
        ...baseInput(),
        judgments: {
          break: { criticalPerfect: 27, perfect: 2, great: 1, good: 0, miss: undefined }
        }
      },
      makeChart({ break: 30 })
    )
    expect(missingMiss.breakCpSummary).toBeNull()

    const nullGood = validateAttemptInput(
      {
        ...baseInput(),
        judgments: {
          break: { criticalPerfect: 27, perfect: 2, great: 1, good: null, miss: 0 }
        }
      },
      makeChart({ break: 30 })
    )
    expect(nullGood.breakCpSummary).toBeNull()
  })

  it('未勾确认且五桶全为显式 0（S=0）时同样不给出命中率（S>0 约束）', () => {
    const res = validateAttemptInput(
      {
        ...baseInput(),
        judgments: {
          break: { criticalPerfect: 0, perfect: 0, great: 0, good: 0, miss: 0 }
        }
      },
      makeChart({ break: 30 })
    )
    expect(res.breakCpSummary).toBeNull()
  })

  it('勾确认后非 100% 例：CP=27，分母 30 → 27/30（90.00%）', () => {
    const res = validateAttemptInput(
      {
        ...baseInput(),
        judgments: { break: { criticalPerfect: 27 } },
        confirmZeroUnfilledBreak: true
      },
      makeChart({ notesTotal: 947, break: 30 })
    )
    expect(res.ok).toBe(true)
    expect(res.breakCpSummary).toBe('27/30（90.00%）')
  })

  it('勾确认但 chart.break 缺失或非正数时回退分母 S；分母 <=0 或 X>分母时返回 null', () => {
    for (const cb of [null, 0, undefined]) {
      const res = validateAttemptInput(
        {
          ...baseInput(),
          judgments: { break: { criticalPerfect: 10, perfect: 20 } },
          confirmZeroUnfilledBreak: true
        },
        makeChart({ break: cb as number | null | undefined })
      )
      expect(res.breakCpSummary).toBe('10/30（33.33%）')
    }

    const exceed = validateAttemptInput(
      {
        ...baseInput(),
        judgments: { break: { criticalPerfect: 31 } },
        confirmZeroUnfilledBreak: true
      },
      makeChart({ break: 30 })
    )
    expect(exceed.breakCpSummary).toBeNull()

    const zeroDenom = validateAttemptInput(
      {
        ...baseInput(),
        judgments: { break: { criticalPerfect: 0 } },
        confirmZeroUnfilledBreak: true
      },
      makeChart({ break: null })
    )
    expect(zeroDenom.breakCpSummary).toBeNull()

    const nullCp = validateAttemptInput(
      {
        ...baseInput(),
        judgments: { break: { criticalPerfect: null } },
        confirmZeroUnfilledBreak: true
      },
      makeChart({ break: 30 })
    )
    expect(nullCp.breakCpSummary).toBeNull()
  })

  it('noteTotalsByType 对五个 note_type 均返回数值键且不修改输入对象', () => {
    const input = {
      ...baseInput(),
      judgments: { tap: { perfect: 5, great: 2 } }
    }
    const snapshot = JSON.stringify(input)
    const res = validateAttemptInput(input, makeChart())
    expect(res.noteTotalsByType).toEqual({
      tap: 7,
      hold: 0,
      slide: 0,
      touch: 0,
      break: 0
    })
    expect(JSON.stringify(input)).toBe(snapshot)
  })
})
