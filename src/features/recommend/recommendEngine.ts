import type { ChartRow, ScoreRow, Settings } from '../../domain/types'
import {
  b50OptionsFromSettings,
  formatAchievement,
  formatConstant,
  gradeName,
  isAp,
  nextAchievementTargets,
  selectB50ForSettings,
  singleRating,
} from '../../domain/rating'

export type RecommendMode = 'steady' | 'challenge' | 'ap'

export interface RecommendItem {
  chartId: string
  title: string
  chartType: string
  difficultyIndex: number
  levelDisplay?: string | null
  constantX10: number
  currentAchievement1e4?: number | null // 未打为 undefined/null
  targetAchievement1e4: number
  targetFc?: string | null // ap 模式建议 'AP'，其他 null
  currentRating?: number | null
  targetRating?: number | null
  delta: number // 对当前 B50 的估算净增（若 AP 仅影响规则排序则如实计算并说明）
  b50Group: string
  reason: string // 中文可解释理由（含当前->目标、差距百分点、分组）
  confidence: string // 如 '有当前成绩与定数' / '定数可靠，未打记录'
}

const SSS_PLUS_1E4 = 1_005_000 // 100.5000%
const AP_TARGET_1E4 = 1_010_000 // 101.0000%
const STEADY_CLOSE_GAP_1E4 = 20_000 // 差距 2.0000 个百分点以内视为稳妥近目标
const CHALLENGE_ZERO_HIGH_CONST_X10 = 135 // 定数 ≥ 13.5 视为高定数突破目标（0 净增时可入挑战区）

interface Candidate {
  item: RecommendItem
  constantX10: number
  gap1e4: number | null
  currentAch: number | null
  fcRank: number
}

function groupLabel(group: string): string {
  if (group === 'old') return 'B35'
  if (group === 'new') return 'B15'
  return String(group || '未分组')
}

/**
 * 非正式谱面过滤：excluded 组、UTAGE 宴会场、已下架/禁用 availability、缺可靠定数（含 <=0）一律排除。
 * 不修改任何入参对象。
 */
function isEligibleChart(c: ChartRow): boolean {
  if (c.b50Group === 'excluded') return false
  if (c.chartType === 'UTAGE') return false
  if (c.availability === 'disabled') return false
  if (c.constantX10 === null || c.constantX10 === undefined || c.constantX10 <= 0) return false
  return true
}

/**
 * AP 推荐 FC 状态优先级：FC+ / AP / AP+ 归最高优先档，其次普通 FC，再次无 FC 或其他。
 */
function fcPriorityRank(fc?: string | null): number {
  const upper = (fc ?? '').trim().toUpperCase()
  if (upper === 'FC+' || isAp(upper)) return 3
  if (upper === 'FC') return 2
  return 1
}

/**
 * 同一 chartId 取当前最佳成绩：优先有效 Rating（按当前 ruleset 的 reported/estimated 偏好）最高，
 * 其次达成率最高，再其次游玩时间最新。全程只读遍历，不 sort 原 scores。
 */
function pickBestByChart(
  scores: ScoreRow[],
  ratingOf: (s: ScoreRow) => number | null
): Map<string, ScoreRow> {
  const map = new Map<string, ScoreRow>()
  for (const s of scores) {
    if (!s.chartId) continue
    const prev = map.get(s.chartId)
    if (!prev) {
      map.set(s.chartId, s)
      continue
    }
    const ra = ratingOf(s)
    const rb = ratingOf(prev)
    const va = ra ?? -1
    const vb = rb ?? -1
    if (
      va > vb ||
      (va === vb &&
        (s.achievement1e4 > prev.achievement1e4 ||
          (s.achievement1e4 === prev.achievement1e4 &&
            (s.playedAt ?? s.observedAt ?? '').localeCompare(prev.playedAt ?? prev.observedAt ?? '') > 0)))
    ) {
      map.set(s.chartId, s)
    }
  }
  return map
}

function challengeTargetFor(current1e4: number): number | null {
  const next = nextAchievementTargets(current1e4).filter((t) => t < AP_TARGET_1E4)
  if (!next.length) return null
  // 跨档目标：尚未到 SS+ 的先冲 99.0000%（SS+），已到 SS+ 的取下一阈值（SSS / SSS+）
  return next.find((t) => t >= 990_000) ?? next[0]
}

/**
 * 三模式推分引擎。
 * 净增 delta 统一用 selectB50ForSettings 在“替换当前谱面全部旧记录为单条模拟记录”的新数组上重算 B35/B15 总分得到：
 * - 已打谱面保留当前 FC 标记（避免误以为提升达成率会丢掉已有 FC），
 * - 未打谱面使用曲库定数、chartId 与 B35/B15 分组构造模拟记录（仓库 simulateChart 对未打谱面固定返回 delta=0，故在此统一重排以保证未打净增真实可算）。
 */
export function computeRecommendations(args: {
  mode: RecommendMode
  charts: ChartRow[]
  scores: ScoreRow[]
  settings?: Settings | null
  lockedIds?: string[]
  hiddenIds?: string[]
  limit?: number
}): RecommendItem[] {
  const { mode, charts, scores, settings } = args
  const limit = args.limit ?? 10
  if (!Number.isFinite(limit) || limit <= 0) return []

  const hiddenSet = new Set(args.hiddenIds ?? [])
  const lockedSet = new Set(args.lockedIds ?? [])
  const lockedOrder = new Map<string, number>()
  for (const id of args.lockedIds ?? []) {
    if (!lockedOrder.has(id)) lockedOrder.set(id, lockedOrder.size)
  }

  const options = b50OptionsFromSettings(settings)
  const apBonus = options.apBonus ?? 1
  const preferReported = options.preferReported ?? true
  const ratingOfScore = (s: ScoreRow): number | null => {
    const est = singleRating(s.constantX10, s.achievement1e4, s.fc, apBonus)
    const rep = s.reportedRating && s.reportedRating > 0 ? s.reportedRating : undefined
    if (preferReported && rep !== undefined) return rep
    if (!preferReported && est !== null) return est
    return rep ?? est
  }

  const bestByChart = pickBestByChart(scores, ratingOfScore)
  const beforeTotal = selectB50ForSettings(scores, settings).total

  const chartById = new Map<string, ChartRow>()
  for (const c of charts) {
    if (!isEligibleChart(c) || hiddenSet.has(c.chartId)) continue
    if (!chartById.has(c.chartId)) chartById.set(c.chartId, c)
  }

  const buildCandidate = (
    c: ChartRow,
    best: ScoreRow | undefined,
    targetAchievement1e4: number,
    extraNote?: string
  ): Candidate => {
    const constantX10 = c.constantX10 as number
    const targetFc = mode === 'ap' ? 'AP' : null
    // steady/challenge 模拟时沿用当前 FC（保留已有 FC/AP 状态）；ap 模式模拟 'AP'
    const simFc = mode === 'ap' ? 'AP' : best?.fc ?? null
    const simRow: ScoreRow = {
      id: `rec_sim_${c.chartId}`,
      chartId: c.chartId,
      title: c.title,
      chartType: c.chartType,
      difficultyIndex: c.difficultyIndex,
      achievement1e4: targetAchievement1e4,
      dxScore: best?.dxScore ?? null,
      fc: simFc,
      fs: best?.fs ?? null,
      reportedRating: null,
      sourceKind: 'recommend_sim',
      playedAt: best?.playedAt ?? null,
      observedAt: best?.observedAt ?? '',
      b50Group: c.b50Group,
      constantX10,
      levelDisplay: c.levelDisplay ?? best?.levelDisplay ?? null,
    }
    const nextScores = [...scores.filter((s) => s.chartId !== c.chartId), simRow]
    const afterTotal = selectB50ForSettings(nextScores, settings).total
    const delta = afterTotal - beforeTotal
    const currentAchievement1e4 = best ? best.achievement1e4 : null
    const currentRating = best
      ? singleRating(constantX10, best.achievement1e4, best.fc, apBonus)
      : null
    const targetRating = singleRating(constantX10, targetAchievement1e4, simFc, apBonus)
    const gap1e4 = currentAchievement1e4 !== null ? targetAchievement1e4 - currentAchievement1e4 : null
    const groupText = `${groupLabel(c.b50Group)} 分组`

    let reason: string
    if (!best) {
      // 必须包含“尚无游玩记录（不代表水平为零）”，遵守诚实原则
      const goalPart =
        mode === 'ap'
          ? `目标 AP + ${formatAchievement(targetAchievement1e4)}`
          : `挑战目标达成 ${formatAchievement(targetAchievement1e4)}`
      const gainPart =
        delta > 0
          ? `进 B50 估算净增约 +${delta}`
          : mode === 'ap'
            ? `当前 B50 净增估算 ${delta}`
            : `0 净增·挑战/成就区（暂未超出当前 B50 名额）`
      reason = `尚无游玩记录（不代表水平为零），定数 ${formatConstant(constantX10)} 挑战目标：${goalPart}，${groupText}，${gainPart}`
    } else if (mode === 'steady') {
      const gap = gap1e4 ?? 0
      const pctPoints = (gap / 10000).toFixed(4)
      const pp2 = (gap / 10000).toFixed(2)
      reason =
        `当前 ${formatAchievement(currentAchievement1e4)}（${gradeName(currentAchievement1e4 as number)}）→ 目标 ${formatAchievement(targetAchievement1e4)}（${gradeName(targetAchievement1e4)}）` +
        `；距 ${formatAchievement(targetAchievement1e4)} 仅差 ${pctPoints}%（${pp2} 个百分点），进 B50 可净增约 ${delta}，${groupText}`
    } else if (mode === 'challenge') {
      const pp = (((gap1e4 ?? 0) / 10000).toFixed(4))
      const gainPart =
        delta > 0
          ? `跨档突破估算净增约 +${delta}`
          : `0 净增·挑战/成就区（定数 ${formatConstant(constantX10)} 高定数突破目标，暂未超出当前 B50 门槛）`
      reason =
        `当前 ${formatAchievement(currentAchievement1e4)} → 目标 ${formatAchievement(targetAchievement1e4)}，` +
        `差距 ${pp} 个百分点，${groupText}；${gainPart}`
    } else {
      const apRuleText = apBonus > 0 ? '当前规则含 AP/AP+ +1 加成' : '当前规则未开启 AP 额外加成'
      reason =
        `当前 ${formatAchievement(currentAchievement1e4)}（${best.fc || '无 FC'}）→ 目标 AP + ${formatAchievement(targetAchievement1e4)}` +
        `；AP/101% 冲刺，估算基于当前 AP 奖励规则（${apRuleText}，${groupText}，B50 净增估算 ${delta >= 0 ? '+' + delta : delta}）`
    }

    if (extraNote) reason = `${reason}｜${extraNote}`

    const item: RecommendItem = {
      chartId: c.chartId,
      title: c.title,
      chartType: c.chartType,
      difficultyIndex: c.difficultyIndex,
      levelDisplay: c.levelDisplay ?? null,
      constantX10,
      currentAchievement1e4,
      targetAchievement1e4,
      targetFc,
      currentRating,
      targetRating,
      delta,
      b50Group: String(c.b50Group),
      reason,
      confidence: best
        ? '有当前成绩与曲库定数，净增按当前 B50 重排估算'
        : '定数可靠，未打记录（未打不代表水平为零）',
    }

    return {
      item,
      constantX10,
      gap1e4,
      currentAch: currentAchievement1e4,
      fcRank: best ? fcPriorityRank(best.fc) : 1,
    }
  }

  // 生成模式候选池（key 为 chartId 天然去重）
  const pool = new Map<string, Candidate>()
  for (const [id, c] of chartById) {
    const best = bestByChart.get(id)
    const isLocked = lockedSet.has(id)
    if (mode === 'steady') {
      // 稳妥模式只推荐已打谱面；未打的锁定谱面在下方补充逻辑中进入挑战区提示，不伪装成稳妥收益
      if (!best || best.achievement1e4 >= SSS_PLUS_1E4) continue
      const targets = nextAchievementTargets(best.achievement1e4).filter((t) => t < AP_TARGET_1E4)
      if (!targets.length) continue
      pool.set(id, buildCandidate(c, best, targets[0]))
    } else if (mode === 'challenge') {
      if (best && best.achievement1e4 >= SSS_PLUS_1E4) {
        // 已达 100.5% 的谱面无下一达成率阈值；若用户锁定则生成说明性挑战项，交由排序层处理
        if (isLocked) pool.set(id, buildCandidate(c, best, AP_TARGET_1E4, '已达 100.5000%，进一步突破请结合 AP 模式'))
        continue
      }
      const target = best ? challengeTargetFor(best.achievement1e4) : 1_000_000
      if (!target) continue
      pool.set(id, buildCandidate(c, best, target))
    } else {
      // AP 模式面向已打谱面（FC+/AP 或接近全连）；锁定关注的未打谱面也允许按 AP 目标展示并明确标注无记录
      if (!best && !isLocked) continue
      pool.set(id, buildCandidate(c, best, AP_TARGET_1E4))
    }
  }

  // 锁定补充：非 ap 模式下部分锁定谱面因 delta<=0 或超阈值未进主候选池时仍生成，保证不丢用户锁定关注
  for (const id of lockedSet) {
    if (hiddenSet.has(id) || pool.has(id)) continue
    const c = chartById.get(id)
    if (!c) continue
    const best = bestByChart.get(id)
    if (mode === 'steady') {
      const next = best ? nextAchievementTargets(best.achievement1e4).filter((t) => t < AP_TARGET_1E4) : []
      const target = next[0] ?? (best ? null : 1_000_000)
      if (!target) continue
      pool.set(id, buildCandidate(c, best, target))
    } else if (mode === 'challenge') {
      const target = best ? challengeTargetFor(best.achievement1e4) ?? AP_TARGET_1E4 : 1_000_000
      pool.set(id, buildCandidate(c, best, target))
    } else {
      pool.set(id, buildCandidate(c, best, AP_TARGET_1E4))
    }
  }

  const all = [...pool.values()]
  const lockedCands = all
    .filter((c) => lockedSet.has(c.item.chartId))
    .sort((a, b) => (lockedOrder.get(a.item.chartId) ?? 0) - (lockedOrder.get(b.item.chartId) ?? 0))
  const regular = all.filter((c) => !lockedSet.has(c.item.chartId))

  let merged: Candidate[]
  if (mode === 'ap') {
    // AP 模式 locked 全部排最前；其余按 FC 状态优先级（FC+/AP/AP+ 优先于无 FC），再按净增与当前达成率接近度排序
    const sortedRegular = [...regular].sort(
      (a, b) =>
        b.fcRank - a.fcRank ||
        b.item.delta - a.item.delta ||
        (b.currentAch ?? 0) - (a.currentAch ?? 0) ||
        b.constantX10 - a.constantX10
    )
    merged = [...lockedCands, ...sortedRegular]
  } else {
    const lockedPositive = lockedCands.filter((c) => c.item.delta > 0)
    const lockedZero: Candidate[] = []
    for (const c of lockedCands) {
      if (c.item.delta <= 0) {
        const tag = c.item.reason.includes('0 净增·挑战/成就区')
          ? '锁定关注（列入挑战区观察，未硬凑正净增）'
          : '0 净增·挑战/成就区（锁定关注，未硬凑正净增）'
        lockedZero.push({ ...c, item: { ...c.item, reason: `${c.item.reason}｜${tag}` } })
      }
    }

    if (mode === 'steady') {
      const posRegular = regular
        .filter((c) => c.item.delta > 0)
        .sort((a, b) => {
          const ca = (a.gap1e4 ?? 0) <= STEADY_CLOSE_GAP_1E4 ? 0 : 1
          const cb = (b.gap1e4 ?? 0) <= STEADY_CLOSE_GAP_1E4 ? 0 : 1
          return ca - cb || b.item.delta - a.item.delta || (a.gap1e4 ?? 0) - (b.gap1e4 ?? 0)
        })
      merged = [...lockedPositive, ...posRegular, ...lockedZero]
    } else {
      const posRegular = regular
        .filter((c) => c.item.delta > 0)
        .sort((a, b) => b.item.delta - a.item.delta || b.constantX10 - a.constantX10 || (b.item.targetRating ?? 0) - (a.item.targetRating ?? 0))
      const zeroHighRegular = regular
        .filter((c) => c.item.delta <= 0 && c.constantX10 >= CHALLENGE_ZERO_HIGH_CONST_X10)
        .sort((a, b) => b.constantX10 - a.constantX10 || (b.item.targetRating ?? 0) - (a.item.targetRating ?? 0))
      // 净增 > 0 在前；0 净增挑战区在后（锁定 0 收益项在挑战区内部靠前）
      merged = [...lockedPositive, ...posRegular, ...lockedZero, ...zeroHighRegular]
    }
  }

  const result: RecommendItem[] = []
  const seen = new Set<string>()
  for (const cand of merged) {
    if (seen.has(cand.item.chartId) || hiddenSet.has(cand.item.chartId)) continue
    seen.add(cand.item.chartId)
    result.push(cand.item)
    if (result.length >= limit) break
  }
  return result
}

export function buildPracticeList(items: RecommendItem[], count: 4 | 8): RecommendItem[] {
  const out: RecommendItem[] = []
  const seen = new Set<string>()
  for (const item of items) {
    if (!item || seen.has(item.chartId)) continue
    seen.add(item.chartId)
    out.push(item)
    if (out.length >= count) break
  }
  return out
}