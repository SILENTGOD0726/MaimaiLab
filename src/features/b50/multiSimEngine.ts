import type { B50Item, ChartRow, ScoreRow, Settings } from '../../domain/types'
import type { GroupKind } from '../../domain/types'
import { b50OptionsFromSettings, selectB50ForSettings, singleRating } from '../../domain/rating'
import type { B50CalcOptions } from '../../domain/rating'

export interface SimGoalInput {
  chartId: string
  targetAchievement1e4: number // 整数，如 1005000
  targetFc?: string | null
}

export interface SimGoalResult {
  chartId: string
  title: string
  b50Group: string
  beforeRating: number | null
  targetRating: number | null
  inB50Before: boolean
  inB50After: boolean
  note: string
}

export interface MultiSimResult {
  beforeTotal: number
  afterTotal: number
  delta: number
  beforeOldTotal: number
  afterOldTotal: number
  beforeNewTotal: number
  afterNewTotal: number
  beforeOld: B50Item[]
  beforeNew: B50Item[]
  afterOld: B50Item[]
  afterNew: B50Item[]
  goals: SimGoalResult[]
  enteredCharts: B50Item[] // 模拟后新进 B35 或 B15 的谱面
  droppedCharts: B50Item[] // 模拟后被挤出 B50 的原谱面
}

const MIN_TARGET_1E4 = 0
const MAX_TARGET_1E4 = 1_010_000 // 101.0000%

function clampTarget1e4(value: number): number {
  if (!Number.isFinite(value)) return MIN_TARGET_1E4
  return Math.min(MAX_TARGET_1E4, Math.max(MIN_TARGET_1E4, Math.round(value)))
}

function normalizeTargetFc(fc?: string | null): string | null | undefined {
  // undefined（或 UI 传入的 'keep'）表示保持当前 FC；'' / null 表示明确无 FC
  if (fc === undefined || fc === 'keep') return undefined
  if (fc === null || fc === '') return null
  return fc
}

function effectiveRatingOrNull(s: ScoreRow, options: B50CalcOptions): number | null {
  const est = singleRating(s.constantX10, s.achievement1e4, s.fc, options.apBonus ?? 1)
  const rep = s.reportedRating && s.reportedRating > 0 ? s.reportedRating : undefined
  if (options.preferReported !== false && rep !== undefined) return rep
  if (options.preferReported === false && est !== null) return est
  return rep ?? est ?? null
}

function pickBestExisting(rows: ScoreRow[], options: B50CalcOptions): ScoreRow | undefined {
  return rows
    .slice()
    .sort((a, b) => {
      const ra = effectiveRatingOrNull(a, options) ?? -1
      const rb = effectiveRatingOrNull(b, options) ?? -1
      if (rb !== ra) return rb - ra
      if (b.achievement1e4 !== a.achievement1e4) return b.achievement1e4 - a.achievement1e4
      return (b.playedAt ?? '').localeCompare(a.playedAt ?? '')
    })[0]
}

function containsChart(oldItems: B50Item[], newItems: B50Item[], chartId: string): boolean {
  return oldItems.some((i) => i.chartId === chartId) || newItems.some((i) => i.chartId === chartId)
}

interface PreparedGoal {
  goal: SimGoalInput & { targetFc?: string | null }
  duplicateCount: number
}

/**
 * 多目标 B50 模拟：
 * 1) 同一 chartId 多个目标去重——保留 targetAchievement1e4 最高的一项（若达成率相同，优先保留显式指定 FC 的目标）；
 * 2) 在 scores 的浅拷贝上，把每个目标 chartId 的所有旧成绩替换为一条模拟成绩（id='sim:'+chartId、reportedRating=null），
 *    保证同一谱面只贡献一项、不重复进榜，也避免旧的 reportedRating 覆盖模拟值；
 * 3) 绝不修改传入的 scores 数组或其中任何行对象。
 */
export function simulateMultipleScores(
  scores: ScoreRow[],
  goals: SimGoalInput[],
  settings?: Settings | null,
  charts?: ChartRow[]
): MultiSimResult {
  const options = b50OptionsFromSettings(settings)
  const apBonus = options.apBonus ?? 1
  const nowIso = new Date().toISOString()

  const byChart = new Map<string, PreparedGoal>()
  for (const raw of goals) {
    const chartId = String(raw?.chartId ?? '').trim()
    if (!chartId || !Number.isFinite(raw?.targetAchievement1e4)) continue
    const targetAchievement1e4 = clampTarget1e4(raw.targetAchievement1e4)
    const targetFc = normalizeTargetFc(raw.targetFc)
    const prev = byChart.get(chartId)
    if (!prev) {
      byChart.set(chartId, { goal: { chartId, targetAchievement1e4, targetFc }, duplicateCount: 1 })
      continue
    }
    prev.duplicateCount += 1
    const isBetterTarget =
      targetAchievement1e4 > prev.goal.targetAchievement1e4 ||
      (targetAchievement1e4 === prev.goal.targetAchievement1e4 &&
        prev.goal.targetFc === undefined &&
        targetFc !== undefined)
    if (isBetterTarget) {
      byChart.set(chartId, { goal: { chartId, targetAchievement1e4, targetFc }, duplicateCount: prev.duplicateCount })
    }
  }
  const prepared = [...byChart.values()]

  const rowsByChart = new Map<string, ScoreRow[]>()
  for (const s of scores) {
    if (!s.chartId) continue
    const list = rowsByChart.get(s.chartId) ?? []
    list.push(s)
    rowsByChart.set(s.chartId, list)
  }

  const targetIds = new Set(prepared.map((p) => p.goal.chartId))
  // 浅拷贝过滤：原数组与原行对象均不改动；移除被模拟 chartId 的全部旧行，稍后各追加 1 条模拟行
  const nextScores: ScoreRow[] = scores.filter((s) => !s.chartId || !targetIds.has(s.chartId))

  interface GoalRuntime {
    input: SimGoalInput
    duplicateCount: number
    best: ScoreRow | undefined
    chartMeta: ChartRow | undefined
    constantX10: number | null
    simFc: string | null
    b50Group: string
    targetRating: number | null
  }

  const runtimes: GoalRuntime[] = prepared.map(({ goal, duplicateCount }) => {
    const existingRows = rowsByChart.get(goal.chartId) ?? []
    const best = pickBestExisting(existingRows, options)
    const chartMeta = charts?.find((c) => c.chartId === goal.chartId)
    const constantX10 = best?.constantX10 ?? chartMeta?.constantX10 ?? null
    const simFc = goal.targetFc === undefined ? best?.fc ?? null : goal.targetFc || null
    const b50Group: GroupKind | string = best?.b50Group ?? chartMeta?.b50Group ?? 'unknown'

    const simRow: ScoreRow = {
      id: `sim:${goal.chartId}`,
      chartId: goal.chartId,
      title: best?.title ?? chartMeta?.title ?? `未知曲谱（${goal.chartId}）`,
      chartType: best?.chartType ?? chartMeta?.chartType ?? 'DX',
      difficultyIndex: best?.difficultyIndex ?? chartMeta?.difficultyIndex ?? 3,
      achievement1e4: goal.targetAchievement1e4,
      dxScore: best?.dxScore ?? null,
      fc: simFc,
      fs: best?.fs ?? null,
      reportedRating: null,
      sourceKind: 'sim',
      playedAt: nowIso,
      observedAt: nowIso,
      b50Group,
      constantX10,
      levelDisplay: best?.levelDisplay ?? chartMeta?.levelDisplay ?? null,
    }
    nextScores.push(simRow)

    const targetRating = singleRating(constantX10, goal.targetAchievement1e4, simFc, apBonus)
    return {
      input: goal,
      duplicateCount,
      best,
      chartMeta,
      constantX10,
      simFc,
      b50Group: String(b50Group),
      targetRating,
    }
  })

  const before = selectB50ForSettings(scores, settings)
  const after = selectB50ForSettings(nextScores, settings)

  const beforeIds = new Set([...before.old, ...before.new].map((i) => i.chartId))
  const afterIds = new Set([...after.old, ...after.new].map((i) => i.chartId))

  const goalResults: SimGoalResult[] = runtimes.map((rt) => {
    const { input } = rt
    const inB50Before = containsChart(before.old, before.new, input.chartId)
    const inB50After = containsChart(after.old, after.new, input.chartId)
    const beforeRating = rt.best ? effectiveRatingOrNull(rt.best, options) : null

    const notes: string[] = []
    if (rt.duplicateCount > 1) notes.push(`重复目标已合并（取最高达成率，共 ${rt.duplicateCount} 条）`)
    if (!rt.best) {
      notes.push(
        rt.chartMeta
          ? `当前未打谱面，按曲库定数与分组模拟`
          : `当前无成绩且未提供曲库信息，无法确定分组与定数`
      )
    }
    if (rt.constantX10 === null || rt.constantX10 === undefined || rt.constantX10 <= 0) {
      notes.push('缺少定数，无法计算模拟单曲 Rating')
    }
    if (rt.b50Group !== 'old' && rt.b50Group !== 'new') {
      notes.push(`分组为 ${rt.b50Group}，不参与 B35/B15 排名`)
    }
    if (input.targetAchievement1e4 > 1_005_000) {
      notes.push('超过 100.5000% 的部分按 Rating 规则封顶不计')
    }
    if (rt.simFc && ['AP', 'AP+', 'APP'].includes(rt.simFc.toUpperCase()) && apBonus > 0) {
      notes.push('已计入当前规则 AP/AP+ +1 加成')
    }
    if (!inB50Before && inB50After) notes.push('模拟后新进入 B50')
    if (inB50Before && !inB50After) notes.push('模拟后被同组更高分谱面挤出 B50')

    return {
      chartId: input.chartId,
      title: rt.best?.title ?? rt.chartMeta?.title ?? `未知曲谱（${input.chartId}）`,
      b50Group: rt.b50Group,
      beforeRating,
      targetRating: rt.targetRating,
      inB50Before,
      inB50After,
      note: notes.length ? notes.join('；') : '按目标达成率与 FC 重排计算',
    }
  })

  const enteredCharts = [...after.old, ...after.new].filter((item) => !beforeIds.has(item.chartId))
  const droppedCharts = [...before.old, ...before.new].filter((item) => !afterIds.has(item.chartId))

  return {
    beforeTotal: before.total,
    afterTotal: after.total,
    delta: after.total - before.total,
    beforeOldTotal: before.oldTotal,
    afterOldTotal: after.oldTotal,
    beforeNewTotal: before.newTotal,
    afterNewTotal: after.newTotal,
    beforeOld: before.old,
    beforeNew: before.new,
    afterOld: after.old,
    afterNew: after.new,
    goals: goalResults,
    enteredCharts,
    droppedCharts,
  }
}
