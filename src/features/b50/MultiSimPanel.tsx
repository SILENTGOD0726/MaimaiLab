import { useMemo, useState } from 'react'
import type { B50Item, ChartRow, ScoreRow, Settings } from '../../domain/types'
import { formatAchievement, formatConstant, gradeName } from '../../domain/rating'
import { Card, DiffBadge, Empty, Stat, Tag } from '../../components/ui'
import { simulateMultipleScores } from './multiSimEngine'
import { normalizeSearchText } from '../library/searchEngine'
import type { SimGoalInput } from './multiSimEngine'

export interface MultiSimPanelProps {
  scores: ScoreRow[]
  charts: ChartRow[] // 提供曲库所有谱面（含未打），供搜索添加
  settings?: Settings | null
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void
}

type FcChoice = 'keep' | '' | 'FC' | 'FC+' | 'AP' | 'AP+'

interface GoalDraft {
  chartId: string
  targetAchievement1e4: number
  targetText: string
  targetFc: FcChoice
}

const QUICK_TARGETS = [
  { label: '99.0000%', value: 990_000 },
  { label: '100.0000%', value: 1_000_000 },
  { label: '100.5000%', value: 1_005_000 },
  { label: '101.0000%', value: 1_010_000 },
] as const

function groupBadge(group: string): string {
  if (group === 'old') return 'B35'
  if (group === 'new') return 'B15'
  return '未入组'
}

function formatInputValue(ach1e4: number): string {
  return (ach1e4 / 10000).toFixed(4)
}

function clampNumeric(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}

export function MultiSimPanel({ scores, charts, settings, onNotify }: MultiSimPanelProps) {
  const [query, setQuery] = useState('')
  const [drafts, setDrafts] = useState<GoalDraft[]>([])

  const bestAchByChart = useMemo(() => {
    const map = new Map<string, number>()
    for (const s of scores) {
      if (!s.chartId) continue
      const prev = map.get(s.chartId)
      if (prev === undefined || s.achievement1e4 > prev) map.set(s.chartId, s.achievement1e4)
    }
    return map
  }, [scores])

  const chartById = useMemo(() => {
    const map = new Map<string, ChartRow>()
    for (const c of charts) map.set(c.chartId, c)
    return map
  }, [charts])

  const engineGoals: SimGoalInput[] = useMemo(
    () =>
      drafts.map((d) => ({
        chartId: d.chartId,
        targetAchievement1e4: d.targetAchievement1e4,
        targetFc: d.targetFc === 'keep' ? undefined : d.targetFc || null,
      })),
    [drafts]
  )

  const result = useMemo(
    () => simulateMultipleScores(scores, engineGoals, settings, charts),
    [scores, engineGoals, settings, charts]
  )

  const candidates = useMemo(() => {
    const tokens = normalizeSearchText(query).split(/\s+/).filter(Boolean)
    if (!tokens.length) return []
    return charts
      .filter((c) => {
        const hay = normalizeSearchText([c.title, c.artist ?? '', ...(c.aliases ?? [])].join(' '))
        return tokens.every((t) => hay.includes(t))
      })
      .slice(0, 8)
  }, [charts, query])

  const draftIds = useMemo(() => new Set(drafts.map((d) => d.chartId)), [drafts])

  function addGoal(chart: ChartRow) {
    if (draftIds.has(chart.chartId)) {
      onNotify(`「${chart.title}」已在目标列表中`, 'info')
      return
    }
    const bestAch = bestAchByChart.get(chart.chartId)
    // 默认目标取当前最佳（未打则取 100.5000%），并夹在 90%–101%（900000..1010000）
    const defaultTarget = clampNumeric(bestAch !== undefined ? Math.max(1_005_000, bestAch + 5_000) : 1_005_000, 900_000, 1_010_000)
    setDrafts((prev) => [
      ...prev,
      {
        chartId: chart.chartId,
        targetAchievement1e4: defaultTarget,
        targetText: formatInputValue(defaultTarget),
        targetFc: 'keep',
      },
    ])
    setQuery('')
    onNotify(`已添加模拟目标：${chart.title}`, 'success')
  }

  function updateDraftTarget(chartId: string, value1e4: number, text: string) {
    const safe1e4 = Math.round(clampNumeric(value1e4, 0, 1_010_000))
    setDrafts((prev) =>
      prev.map((d) => (d.chartId === chartId ? { ...d, targetAchievement1e4: safe1e4, targetText: text } : d))
    )
  }

  function commitDraftText(draft: GoalDraft) {
    const raw = draft.targetText.trim().replace(/%$/, '').trim()
    const parsed = raw === '' ? NaN : Number(raw)
    if (!Number.isFinite(parsed)) {
      setDrafts((prev) =>
        prev.map((d) =>
          d.chartId === draft.chartId ? { ...d, targetText: formatInputValue(d.targetAchievement1e4) } : d
        )
      )
      onNotify('目标达成率格式无效，已恢复为当前数值', 'error')
      return
    }
    const clamped = clampNumeric(parsed, 0, 101)
    if (clamped !== parsed) {
      onNotify(`目标达成率超出 0–101% 范围，已自动夹紧至 ${clamped.toFixed(4)}%`, 'info')
    }
    updateDraftTarget(draft.chartId, Math.round(clamped * 10000), formatInputValue(Math.round(clamped * 10000)))
  }

  function removeGoal(chartId: string) {
    setDrafts((prev) => prev.filter((d) => d.chartId !== chartId))
  }

  function describeDrop(item: B50Item): string {
    const label = item.group === 'old' ? 'B35' : 'B15'
    const afterList = item.group === 'old' ? result.afterOld : result.afterNew
    const cutoff = afterList.length ? afterList[afterList.length - 1].rating : 0
    const sameGroupEntrants = result.enteredCharts
      .filter((e) => e.group === item.group)
      .sort((a, b) => b.rating - a.rating)
    if (sameGroupEntrants.length > 0) {
      const top = sameGroupEntrants[0]
      const names = sameGroupEntrants
        .slice(0, 2)
        .map((e) => `「${e.title}」`)
        .join('、')
      const suffix = sameGroupEntrants.length > 2 ? ' 等' : ''
      if (top.rating >= item.rating) {
        return `被新进 ${label} 的 ${names}${suffix} 挤掉（${label} 末位线升至 ${cutoff}）`
      }
      return `受 ${names}${suffix} 等新进谱面及组内提分重排挤掉（${label} 末位线 ${cutoff}）`
    }
    return `同组无新增入榜谱面，被组内其他提分重排挤出（${label} 末位线 ${cutoff}）`
  }

  const deltaOld = result.afterOldTotal - result.beforeOldTotal
  const deltaNew = result.afterNewTotal - result.beforeNewTotal

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Card
        title="多目标 B50 模拟器"
        extra={
          <div className="actions">
            <button
              className="btn small"
              type="button"
              onClick={() => {
                const picks = [...result.afterOld.slice(-3), ...result.afterNew.slice(-1)]
                if (!picks.length) {
                  onNotify('当前还没有 B50 成绩，可先通过搜索框手动添加谱面目标', 'info')
                  return
                }
                const add: GoalDraft[] = []
                for (const it of picks) {
                  if (draftIds.has(it.chartId) || add.some((d) => d.chartId === it.chartId)) continue
                  const target = clampNumeric(Math.min(1_010_000, it.achievement1e4 + 7_500), 900_000, 1_010_000)
                  add.push({ chartId: it.chartId, targetAchievement1e4: target, targetText: formatInputValue(target), targetFc: 'keep' })
                }
                if (!add.length) {
                  onNotify('末位示例目标均已在列表中，可直接修改目标达成率', 'info')
                  return
                }
                setDrafts((prev) => [...prev, ...add])
                onNotify(`已填入 ${add.length} 个末位提分模拟目标（默认 +0.75%）`, 'success')
              }}
            >
              填入末位提分示例
            </button>
            {drafts.length > 0 && (
              <button className="btn small" type="button" onClick={() => setDrafts([])}>
                清空全部目标
              </button>
            )}
          </div>
        }
      >
        <div className="field" style={{ position: 'relative', maxWidth: 560 }}>
          <label htmlFor="multi-sim-search">搜索曲库添加模拟谱面（含未打谱面，支持曲名 / 艺术家）</label>
          <input
            id="multi-sim-search"
            className="input"
            placeholder="输入曲名 / 别名 / 艺术家关键词（支持全半角与多词），最多显示 8 条候选…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && candidates.length > 0) {
                e.preventDefault()
                addGoal(candidates[0])
              }
            }}
          />
          {query.trim() ? (
            <div
              style={{
                marginTop: 4,
                border: '1px solid var(--line)',
                borderRadius: 10,
                background: 'var(--bg-2)',
                padding: 6,
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
              }}
            >
              {candidates.length === 0 ? (
                <div className="hint" style={{ padding: '6px 8px' }}>
                  曲库中未找到匹配「{query.trim()}」的谱面
                </div>
              ) : (
                candidates.map((c) => {
                  const bestAch = bestAchByChart.get(c.chartId)
                  const already = draftIds.has(c.chartId)
                  return (
                    <button
                      key={c.chartId}
                      type="button"
                      className="btn ghost"
                      onClick={() => addGoal(c)}
                      style={{
                        justifyContent: 'space-between',
                        textAlign: 'left',
                        padding: '7px 10px',
                        height: 'auto',
                      }}
                    >
                      <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                        <span style={{ fontWeight: 700 }}>{c.title}</span>
                        <span className="hint" style={{ fontSize: 11 }}>
                          {c.artist || '艺术家未知'} · 定数 {formatConstant(c.constantX10)} ·{' '}
                          {bestAch !== undefined ? `最佳 ${formatAchievement(bestAch)}` : '未打谱面'}
                        </span>
                      </span>
                      <span className="actions" style={{ gap: 6 }}>
                        <DiffBadge index={c.difficultyIndex} display={c.levelDisplay} />
                        <Tag tone={c.b50Group === 'old' ? 'cyan' : c.b50Group === 'new' ? 'gold' : ''}>
                          {groupBadge(c.b50Group)}
                        </Tag>
                        {already ? <Tag tone="purple">已添加</Tag> : <Tag tone="green">+ 添加</Tag>}
                      </span>
                    </button>
                  )
                })
              )}
            </div>
          ) : null}
          <span className="hint">支持直接输入 100.5 或 100.5000 等 4 位小数；数字输入为主，粗滑条仅作辅助。</span>
        </div>

        {drafts.length === 0 ? (
          <div style={{ marginTop: 14 }}>
            <Empty title="尚未添加模拟目标">
              建议从上方添加 <b>2–5 首</b>想练的曲一起算总提升：多首同时提分可能互相挤占 B35 / B15 名额，合并模拟比逐首相加更准。
            </Empty>
          </div>
        ) : (
          <div className="table-wrap" style={{ marginTop: 14 }}>
            <table className="data">
              <thead>
                <tr>
                  <th>目标谱面</th>
                  <th>当前最佳</th>
                  <th>目标达成率（数字输入）</th>
                  <th>快捷档位</th>
                  <th>目标 FC</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {drafts.map((d) => {
                  const meta = chartById.get(d.chartId)
                  const bestAch = bestAchByChart.get(d.chartId)
                  return (
                    <tr key={d.chartId}>
                      <td className="title-cell">
                        <div className="title-main">{meta?.title ?? d.chartId}</div>
                        <div className="title-sub" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                          <DiffBadge index={meta?.difficultyIndex ?? 3} display={meta?.levelDisplay} />
                          <span>定数 {formatConstant(meta?.constantX10)}</span>
                          <Tag tone={meta?.b50Group === 'old' ? 'cyan' : meta?.b50Group === 'new' ? 'gold' : ''}>
                            {groupBadge(String(meta?.b50Group ?? ''))}
                          </Tag>
                        </div>
                      </td>
                      <td className="num">
                        {bestAch !== undefined ? (
                          <span>
                            {formatAchievement(bestAch)} <Tag>{gradeName(bestAch)}</Tag>
                          </span>
                        ) : (
                          <Tag>未打谱面</Tag>
                        )}
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 175 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <input
                              className="input num"
                              type="number"
                              min={0}
                              max={101}
                              step={0.0001}
                              aria-label={`${meta?.title ?? d.chartId} 目标达成率`}
                              style={{ width: 125, minHeight: 32, padding: '4px 8px' }}
                              value={d.targetText}
                              onChange={(e) => {
                                const text = e.target.value
                                const raw = text.trim().replace(/%$/, '').trim()
                                const num = raw === '' ? NaN : Number(raw)
                                if (Number.isFinite(num)) {
                                  const clamped = Math.round(clampNumeric(num, 0, 101) * 10000)
                                  updateDraftTarget(d.chartId, clamped, text)
                                } else {
                                  updateDraftTarget(d.chartId, d.targetAchievement1e4, text)
                                }
                              }}
                              onBlur={() => commitDraftText(d)}
                            />
                            <span style={{ color: 'var(--muted)', fontSize: 12 }}>%</span>
                            <Tag tone="cyan">{gradeName(d.targetAchievement1e4)}</Tag>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span className="hint" style={{ fontSize: 11 }}>
                              粗调
                            </span>
                            <input
                              type="range"
                              min={90}
                              max={101}
                              step={0.5}
                              aria-label={`${meta?.title ?? d.chartId} 目标达成率粗调滑条`}
                              style={{ width: 120 }}
                              value={clampNumeric(d.targetAchievement1e4 / 10000, 90, 101)}
                              onChange={(e) => {
                                const v = Number(e.target.value)
                                updateDraftTarget(d.chartId, Math.round(v * 10000), v.toFixed(4))
                              }}
                            />
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="actions" style={{ gap: 4 }}>
                          {QUICK_TARGETS.map((q) => (
                            <button
                              key={q.label}
                              type="button"
                              className={
                                d.targetAchievement1e4 === q.value ? 'btn small active' : 'btn small'
                              }
                              onClick={() => updateDraftTarget(d.chartId, q.value, formatInputValue(q.value))}
                            >
                              {q.label}
                            </button>
                          ))}
                        </div>
                      </td>
                      <td>
                        <select
                          className="input"
                          aria-label={`${meta?.title ?? d.chartId} 目标 FC`}
                          style={{ width: 108, minHeight: 32, padding: '4px 8px' }}
                          value={d.targetFc}
                          onChange={(e) => {
                            const fc = e.target.value as FcChoice
                            setDrafts((prev) =>
                              prev.map((it) => (it.chartId === d.chartId ? { ...it, targetFc: fc } : it))
                            )
                          }}
                        >
                          <option value="keep">保持当前</option>
                          <option value="">无</option>
                          <option value="FC">FC</option>
                          <option value="FC+">FC+</option>
                          <option value="AP">AP</option>
                          <option value="AP+">AP+</option>
                        </select>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn small danger"
                          onClick={() => removeGoal(d.chartId)}
                        >
                          删除目标
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {drafts.length > 0 ? (
        <>
          <div className="grid cols-3">
            <Stat label="当前总 Rating" value={result.beforeTotal} sub={`B35 ${result.beforeOldTotal} + B15 ${result.beforeNewTotal}`} />
            <Stat label="模拟总 Rating" value={result.afterTotal} tone="cyan" sub={`B35 ${result.afterOldTotal} + B15 ${result.afterNewTotal}`} />
            <Stat
              label="总净增 Rating"
              value={`${result.delta >= 0 ? '+' : ''}${result.delta}`}
              tone={result.delta >= 0 ? 'cyan' : undefined}
              sub="模拟总分 − 当前总分"
            />
          </div>

          <div className="grid cols-2">
            <Card title="B35（旧版本 Best 35）">
              <div style={{ fontSize: 24, fontWeight: 800 }} className="num">
                {result.beforeOldTotal} <span style={{ color: 'var(--muted)' }}>→</span>{' '}
                <span style={{ color: 'var(--cyan)' }}>{result.afterOldTotal}</span>{' '}
                <Tag tone={deltaOld >= 0 ? 'green' : 'red'}>
                  净增 {deltaOld >= 0 ? '+' : ''}
                  {deltaOld}
                </Tag>
              </div>
              <div className="hint" style={{ marginTop: 6 }}>
                入榜谱面数：{result.beforeOld.length} → {result.afterOld.length}
              </div>
            </Card>
            <Card title="B15（新版本 Best 15）">
              <div style={{ fontSize: 24, fontWeight: 800 }} className="num">
                {result.beforeNewTotal} <span style={{ color: 'var(--muted)' }}>→</span>{' '}
                <span style={{ color: 'var(--cyan)' }}>{result.afterNewTotal}</span>{' '}
                <Tag tone={deltaNew >= 0 ? 'green' : 'red'}>
                  净增 {deltaNew >= 0 ? '+' : ''}
                  {deltaNew}
                </Tag>
              </div>
              <div className="hint" style={{ marginTop: 6 }}>
                入榜谱面数：{result.beforeNew.length} → {result.afterNew.length}
              </div>
            </Card>
          </div>

          <div className="grid cols-2">
            <Card title={`新进 B50（${result.enteredCharts.length}）`}>
              {result.enteredCharts.length === 0 ? (
                <div className="hint">本次模拟没有谱面新进入 B35 或 B15。</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {result.enteredCharts.map((item) => (
                    <div key={item.chartId} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 700 }}>{item.title}</div>
                        <div className="hint">
                          定数 {formatConstant(item.constantX10)} · {formatAchievement(item.achievement1e4)} · 单曲{' '}
                          {item.rating}
                        </div>
                      </div>
                      <Tag tone="green">新进 {groupBadge(item.group)}</Tag>
                    </div>
                  ))}
                </div>
              )}
            </Card>
            <Card title={`掉出 B50（${result.droppedCharts.length}）`}>
              {result.droppedCharts.length === 0 ? (
                <div className="hint">本次模拟没有原 B50 谱面被挤出。</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {result.droppedCharts.map((item) => (
                    <div key={item.chartId}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontWeight: 700 }}>{item.title}</span>
                        <Tag tone="red">掉出 {groupBadge(item.group)}</Tag>
                      </div>
                      <div className="hint" style={{ marginTop: 4 }}>
                        原单曲 {item.rating}（{formatAchievement(item.achievement1e4)}）· {describeDrop(item)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          <Card title="目标明细">
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>谱面</th>
                    <th>当前单曲 Rating</th>
                    <th>模拟单曲 Rating</th>
                    <th>目标达成率</th>
                    <th>是否进 B50</th>
                    <th>说明</th>
                  </tr>
                </thead>
                <tbody>
                  {result.goals.map((g) => {
                    const meta = chartById.get(g.chartId)
                    return (
                      <tr key={g.chartId}>
                        <td className="title-cell">
                          <div className="title-main">{g.title}</div>
                          <div className="title-sub" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                            <DiffBadge index={meta?.difficultyIndex ?? 3} display={meta?.levelDisplay} />
                            <span>定数 {formatConstant(meta?.constantX10)}</span>
                            <Tag>{groupBadge(g.b50Group)}</Tag>
                          </div>
                        </td>
                        <td className="num">{g.beforeRating !== null ? g.beforeRating : '—'}</td>
                        <td className="num" style={{ fontWeight: 700, color: 'var(--cyan)' }}>
                          {g.targetRating !== null ? g.targetRating : '—'}
                        </td>
                        <td className="num">{formatAchievement(engineGoals.find((x) => x.chartId === g.chartId)?.targetAchievement1e4 ?? 0)}</td>
                        <td>
                          <Tag tone={g.inB50Before && g.inB50After ? 'cyan' : !g.inB50Before && g.inB50After ? 'green' : g.inB50Before && !g.inB50After ? 'red' : ''}>
                            {g.inB50Before ? '在榜' : '未进'} → {g.inB50After ? '在榜' : '未进'}
                          </Tag>
                        </td>
                        <td style={{ maxWidth: 360, fontSize: 12, color: 'var(--muted)' }}>{g.note}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      ) : null}

      <p className="hint" style={{ textAlign: 'right' }}>
        模拟不写入任何真实成绩与历史
      </p>
    </div>
  )
}
