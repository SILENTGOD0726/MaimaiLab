import type { ChartRow } from '../../domain/types'

export interface JudgmentBucket {
  criticalPerfect?: number | null
  perfect?: number | null
  great?: number | null
  good?: number | null
  miss?: number | null
  fast?: number | null
  late?: number | null
}

export interface AttemptRecordInput {
  chartId: string
  achievement1e4: number
  dxScore?: number | null
  fc?: string | null
  fs?: string | null
  playedAt?: string | null
  notes?: string
  judgments?: Partial<Record<'tap' | 'hold' | 'slide' | 'touch' | 'break', JudgmentBucket>> | null
  evidenceImageName?: string | null
}

export interface AttemptValidation {
  ok: boolean
  errors: string[]
  warnings: string[]
  breakCpSummary: string | null
  noteTotalsByType: Record<string, number>
}

export const NOTE_TYPES = ['tap', 'hold', 'slide', 'touch', 'break'] as const
export type NoteType = (typeof NOTE_TYPES)[number]

export const NOTE_TYPE_LABELS: Record<NoteType, string> = {
  tap: 'TAP',
  hold: 'HOLD',
  slide: 'SLIDE',
  touch: 'TOUCH',
  break: 'BREAK'
}

/** 参与 noteTotal 与 BREAK 分母 S 统计的五个判定字段（不含 fast/late） */
export const JUDGMENT_SUM_FIELDS = ['criticalPerfect', 'perfect', 'great', 'good', 'miss'] as const
export type JudgmentSumField = (typeof JUDGMENT_SUM_FIELDS)[number]

export const JUDGMENT_ALL_FIELDS = [
  'criticalPerfect',
  'perfect',
  'great',
  'good',
  'miss',
  'fast',
  'late'
] as const
export type JudgmentFieldKey = (typeof JUDGMENT_ALL_FIELDS)[number]

const FIELD_LABELS: Record<JudgmentFieldKey, string> = {
  criticalPerfect: 'CP',
  perfect: 'P',
  great: 'GR',
  good: 'GD',
  miss: 'M',
  fast: 'FAST',
  late: 'LATE'
}

function formatPercent4(achievement1e4: number): string {
  if (!Number.isFinite(achievement1e4)) return String(achievement1e4)
  return `${(achievement1e4 / 10000).toFixed(4)}%`
}

function formatBreakCp(x: number, denom: number): string {
  return `${x}/${denom}（${((x / denom) * 100).toFixed(2)}%）`
}

function isFilled(value: number | null | undefined): value is number {
  return value !== undefined && value !== null
}

/**
 * 纯函数校验单次成绩与逐判定录入：
 * - 绝不修改传入的 input 或 chart；
 * - 未填字段（undefined/null）不计入求和，也不会被补成 0；
 * - BREAK CP 命中率只有在分母证据充分（勾选确认零值，或五个判定桶全部显式填写）时才给出。
 */
export function validateAttemptInput(
  input: Partial<AttemptRecordInput> & { confirmZeroUnfilledBreak?: boolean },
  chart?: (ChartRow & { break?: number | null }) | null
): AttemptValidation {
  const errors: string[] = []
  const warnings: string[] = []
  const noteTotalsByType: Record<string, number> = {}

  if (typeof input.chartId !== 'string' || input.chartId.trim() === '') {
    errors.push('谱面不能为空（chartId 必填）')
  }

  const a = input.achievement1e4
  if (typeof a !== 'number' || !Number.isFinite(a)) {
    errors.push('请填写有效达成率（范围 0.0000%–101.0000%）')
  } else if (!Number.isInteger(a) || a < 0 || a > 1_010_000) {
    errors.push(
      `达成率 ${formatPercent4(a)} 超出或不符合精度：须为 0.0000%–101.0000% 内的四位小数（对应整数 0–1010000）`
    )
  }

  const dx = input.dxScore
  if (dx !== undefined && dx !== null) {
    if (typeof dx !== 'number' || !Number.isInteger(dx) || dx < 0) {
      errors.push(`DX 分 ${String(dx)} 必须是非负整数`)
    } else if (
      chart &&
      chart.chartType !== 'UTAGE' &&
      typeof chart.notesTotal === 'number' &&
      Number.isFinite(chart.notesTotal) &&
      chart.notesTotal >= 0
    ) {
      const maxDx = 3 * chart.notesTotal
      if (dx > maxDx) {
        warnings.push(
          `DX 分 ${dx} 超过 3×物量上限，请核对（上限 ${maxDx} = 3×物量 ${chart.notesTotal}）`
        )
      }
    }
  }

  for (const noteType of NOTE_TYPES) {
    noteTotalsByType[noteType] = 0
    const bucket = input.judgments?.[noteType]
    if (!bucket || typeof bucket !== 'object') continue

    for (const field of JUDGMENT_ALL_FIELDS) {
      const value = bucket[field]
      if (isFilled(value)) {
        if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
          errors.push(
            `${NOTE_TYPE_LABELS[noteType]} 判定 ${FIELD_LABELS[field]} 的值 ${String(value)} 必须是非负整数`
          )
        }
      }
    }

    let noteTotal = 0
    let startedSumField = false
    for (const field of JUDGMENT_SUM_FIELDS) {
      const value = bucket[field]
      if (isFilled(value)) startedSumField = true
      if (typeof value === 'number' && Number.isFinite(value)) noteTotal += value
    }
    noteTotalsByType[noteType] = noteTotal

    const chartFieldTotal = chart?.[noteType]
    if (startedSumField && chartFieldTotal !== undefined && chartFieldTotal !== null) {
      if (noteTotal !== chartFieldTotal) {
        warnings.push(
          `${NOTE_TYPE_LABELS[noteType]} 已填判定合计 ${noteTotal}，与谱面 ${NOTE_TYPE_LABELS[noteType]} 物量 ${chartFieldTotal} 不一致，请确认是否漏填`
        )
      }
    }
  }

  let breakCpSummary: string | null = null
  const br = input.judgments?.break
  if (br && br.criticalPerfect !== undefined && br.criticalPerfect !== null) {
    const x = br.criticalPerfect
    if (typeof x === 'number' && Number.isInteger(x) && x >= 0) {
      const s = noteTotalsByType.break
      if (input.confirmZeroUnfilledBreak === true) {
        const chartBreak = chart?.break
        const denom =
          typeof chartBreak === 'number' && Number.isFinite(chartBreak) && chartBreak > 0
            ? chartBreak
            : s
        if (denom > 0 && x <= denom) {
          breakCpSummary = formatBreakCp(x, denom)
        }
      } else {
        const allFiveFilled = JUDGMENT_SUM_FIELDS.every((field) => {
          const v = br[field]
          return typeof v === 'number' && Number.isFinite(v)
        })
        if (allFiveFilled && s > 0 && x <= s) {
          breakCpSummary = formatBreakCp(x, s)
        }
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    breakCpSummary,
    noteTotalsByType
  }
}
