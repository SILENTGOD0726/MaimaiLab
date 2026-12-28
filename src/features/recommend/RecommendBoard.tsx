import { useEffect, useMemo, useState } from 'react'
import type { Bundle, ChartRow, ScoreRow, Settings } from '../../domain/types'
import { formatAchievement, formatConstant } from '../../domain/rating'
import { Card, DiffBadge, Empty, Tag } from '../../components/ui'
import { buildPracticeList, computeRecommendations } from './recommendEngine'
import type { RecommendItem, RecommendMode } from './recommendEngine'

export interface RecommendBoardProps {
  charts: ChartRow[]
  scores: ScoreRow[]
  settings?: Settings | null
  compact?: boolean // true 时只渲染前 3 条并隐藏清单按钮组，用于总览紧凑位
  onAddGoals: (goals: Array<{
    chartId: string; title: string; targetAchievement1e4: number;
    targetKind: 'achievement' | 'ap'; tags: string
  }>) => Promise<Bundle | void> | Bundle | void
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void
}

const STORAGE_KEY = 'maimailab_rec_prefs_v1'

interface RecPrefs {
  locked: string[]
  hidden: string[]
}

const MODE_META: Record<RecommendMode, { label: string; desc: string; tag: string }> = {
  steady: {
    label: '稳妥推分',
    desc: '只挑已打谱面中距下一评级线近、当前 B50 正收益明确的目标，差距小且净增优先。',
    tag: '稳妥推分',
  },
  challenge: {
    label: '挑战推分',
    desc: '面向高定数与跨档目标（含未打谱面）：正净增优先，0 净增的高定数突破项归入挑战区。',
    tag: '挑战推分',
  },
  ap: {
    label: 'AP·101% 冲刺',
    desc: '目标 101.0000% + AP，优先 FC+ / AP 状态与接近全连的谱面，估算基于当前 AP 奖励规则。',
    tag: 'AP冲刺',
  },
}

const MODE_ORDER: RecommendMode[] = ['steady', 'challenge', 'ap']

function loadPrefs(): RecPrefs {
  const fallback: RecPrefs = { locked: [], hidden: [] }
  try {
    if (typeof window === 'undefined') return fallback
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as { locked?: unknown; hidden?: unknown } | null
    const locked = Array.isArray(parsed?.locked) ? parsed.locked.filter((x): x is string => typeof x === 'string') : []
    const hidden = Array.isArray(parsed?.hidden) ? parsed.hidden.filter((x): x is string => typeof x === 'string') : []
    return { locked: Array.from(new Set(locked)), hidden: Array.from(new Set(hidden)) }
  } catch {
    return fallback
  }
}

function groupShort(group: string): string {
  if (group === 'old') return 'B35'
  if (group === 'new') return 'B15'
  return group || '未分组'
}

export function RecommendBoard({ charts, scores, settings, compact = false, onAddGoals, onNotify }: RecommendBoardProps) {
  const [mode, setMode] = useState<RecommendMode>('steady')
  const [prefs, setPrefs] = useState<RecPrefs>(loadPrefs)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    try {
      if (typeof window !== 'undefined') window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs))
    } catch {
      // 隐私模式或 localStorage 配额受限时仅保留内存状态，不影响推荐交互
    }
  }, [prefs])

  const items = useMemo(
    () =>
      computeRecommendations({
        mode,
        charts,
        scores,
        settings,
        lockedIds: prefs.locked,
        hiddenIds: prefs.hidden,
        limit: compact ? 3 : 10,
      }).slice(0, compact ? 3 : 10),
    [mode, charts, scores, settings, prefs.locked, prefs.hidden, compact]
  )

  const lockedSet = useMemo(() => new Set(prefs.locked), [prefs.locked])
  const meta = MODE_META[mode]

  const toggleLock = (chartId: string) => {
    setPrefs((prev) => {
      const already = prev.locked.includes(chartId)
      return {
        locked: already ? prev.locked.filter((id) => id !== chartId) : [...prev.locked, chartId],
        hidden: already ? prev.hidden : prev.hidden.filter((id) => id !== chartId),
      }
    })
  }

  const hideChart = (chartId: string) => {
    setPrefs((prev) => ({
      locked: prev.locked.filter((id) => id !== chartId),
      hidden: prev.hidden.includes(chartId) ? prev.hidden : [...prev.hidden, chartId],
    }))
  }

  const toGoal = (item: RecommendItem) => ({
    chartId: item.chartId,
    title: item.title,
    targetAchievement1e4: item.targetAchievement1e4,
    targetKind: mode === 'ap' ? ('ap' as const) : ('achievement' as const),
    tags: meta.tag,
  })

  const handleAddOne = async (item: RecommendItem) => {
    if (submitting) return
    setSubmitting(true)
    try {
      await onAddGoals([toGoal(item)])
      onNotify(`已加入 1 首练习目标：${item.title}`, 'success')
    } catch (e) {
      onNotify(String(e), 'error')
    } finally {
      setSubmitting(false)
    }
  }

  const handlePracticeList = async (count: 4 | 8) => {
    if (submitting) return
    const picked = buildPracticeList(items, count)
    if (!picked.length) {
      onNotify('当前模式下暂无可加入的推荐谱面，可切换模式或清空隐藏后重试', 'info')
      return
    }
    setSubmitting(true)
    try {
      await onAddGoals(picked.map(toGoal))
      onNotify(`已加入 ${picked.length} 首练习目标`, 'success')
    } catch (e) {
      onNotify(String(e), 'error')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Card
      title={compact ? '推分建议' : '三模式推分推荐'}
      extra={
        <span className="hint" style={{ fontSize: 12 }}>
          锁定关注 {prefs.locked.length} · 已隐藏 {prefs.hidden.length}
        </span>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div role="tablist" aria-label="推分模式" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {MODE_ORDER.map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={mode === key}
              className={mode === key ? 'btn small active' : 'btn small'}
              onClick={() => setMode(key)}
            >
              {MODE_META[key].label}
            </button>
          ))}
        </div>

        <p className="hint" style={{ margin: 0 }}>{meta.desc}</p>

        {!compact && (
          <div className="actions" style={{ justifyContent: 'space-between' }}>
            <div className="actions">
              <button type="button" className="btn small primary" disabled={submitting} onClick={() => void handlePracticeList(4)}>
                一键生成 4 首练习清单
              </button>
              <button type="button" className="btn small" disabled={submitting} onClick={() => void handlePracticeList(8)}>
                一键生成 8 首练习清单
              </button>
            </div>
            <div className="actions" style={{ alignItems: 'center' }}>
              <span className="hint" style={{ fontSize: 12 }}>
                隐藏 {prefs.hidden.length} 首 / 锁定 {prefs.locked.length} 首
              </span>
              <button
                type="button"
                className="btn small"
                disabled={!prefs.hidden.length}
                onClick={() => setPrefs((prev) => ({ ...prev, hidden: [] }))}
              >
                清空隐藏
              </button>
              <button
                type="button"
                className="btn small"
                disabled={!prefs.locked.length}
                onClick={() => setPrefs((prev) => ({ ...prev, locked: [] }))}
              >
                清空锁定
              </button>
            </div>
          </div>
        )}

        {items.length ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {items.map((item) => {
              const isLocked = lockedSet.has(item.chartId)
              return (
                <div key={item.chartId} className="goal-item">
                  <div className="goal-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                    <span className="goal-title" title={item.title} style={{ minWidth: 140 }}>{item.title}</span>
                    {isLocked && <Tag tone="purple">锁定关注</Tag>}
                    <DiffBadge index={item.difficultyIndex} display={item.levelDisplay} />
                    <Tag>定数 {formatConstant(item.constantX10)}</Tag>
                    <Tag tone={item.delta > 0 ? 'gold' : 'cyan'}>{item.delta > 0 ? `+${item.delta}` : '0 净增'}</Tag>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontSize: 13 }}>
                    <span>
                      {item.currentAchievement1e4 === null || item.currentAchievement1e4 === undefined
                        ? '当前未打'
                        : `当前 ${formatAchievement(item.currentAchievement1e4)}`}
                      {' → '}
                      {item.targetFc === 'AP' ? '目标 AP + ' : '目标 '}
                      {formatAchievement(item.targetAchievement1e4)}
                    </span>
                    <span className="hint">
                      单曲 Rating {item.currentRating ?? '—'} → {item.targetRating ?? '—'}
                    </span>
                    <Tag tone="cyan">{groupShort(item.b50Group)}</Tag>
                  </div>

                  <div className="hint">{item.reason}</div>
                  <div className="hint" style={{ fontSize: 11, opacity: 0.85 }}>估算依据：{item.confidence}</div>

                  <div className="actions">
                    <button
                      type="button"
                      className={isLocked ? 'btn small active' : 'btn small'}
                      aria-pressed={isLocked}
                      onClick={() => toggleLock(item.chartId)}
                    >
                      {isLocked ? '取消锁定关注' : '锁定关注'}
                    </button>
                    <button type="button" className="btn small" onClick={() => hideChart(item.chartId)}>
                      隐藏
                    </button>
                    <button
                      type="button"
                      className="btn small primary"
                      disabled={submitting}
                      onClick={() => void handleAddOne(item)}
                    >
                      加入计划
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        ) : (
          <Empty title="当前模式下暂无推荐">
            可能已接近当前目标上限，或可靠定数/正式分组谱面不足。{prefs.hidden.length > 0 ? `当前已隐藏 ${prefs.hidden.length} 首，可点击「清空隐藏」恢复。` : '可切换「挑战推分」查看未打谱面或高定数突破目标。'}
          </Empty>
        )}
      </div>
    </Card>
  )
}