import { useMemo, useState } from 'react'
import { Card, Empty, Tag } from '../../components/ui'

export interface RatingSnapshotPoint {
  observedAt: string
  total: number
  b35: number
  b15: number
  ruleset?: string
}

export interface RatingHistoryChartProps {
  history: RatingSnapshotPoint[]
  currentTotal?: number
  currentB35?: number
  currentB15?: number
}

const DAY_MS = 24 * 60 * 60 * 1000

const axisDateFmt = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

const tooltipDateFmt = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

function formatAxisDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(5, 16).replace('T', ' ')
  return axisDateFmt.format(d).replace(/\//g, '-').replace(/\s+/g, ' ')
}

function formatTooltipDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return tooltipDateFmt.format(d).replace(/\//g, '-').replace(/\s+/g, ' ')
}

/**
 * 近 N 天总 Rating 变化：
 * - 有效快照不足 2 个，或最早点距今不足 1 天 → 返回 null（样本积累中）；
 * - 否则找「now - days 天」时刻之前最近的快照点作基准（若所有点都比该时刻新，则用最早点）；
 * - 返回 最新 total - 基准 total 的整数值（不修改传入数组顺序）。
 */
export function computeRecentDelta(history: RatingSnapshotPoint[], days = 7): number | null {
  const parsed = history
    .map((p) => ({ p, t: new Date(p.observedAt).getTime() }))
    .filter((x) => Number.isFinite(x.t) && Number.isFinite(x.p.total))
    .sort((a, b) => a.t - b.t)

  if (parsed.length < 2) return null
  const now = Date.now()
  if (now - parsed[0].t < DAY_MS) return null

  const windowDays = Number.isFinite(days) && days > 0 ? days : 7
  const cutoff = now - windowDays * DAY_MS
  let baseline = parsed[0].p
  for (const item of parsed) {
    if (item.t <= cutoff) baseline = item.p
    else break
  }
  const latest = parsed[parsed.length - 1].p
  return Math.round(latest.total - baseline.total)
}

type ViewMode = 'total' | 'split'

export function RatingHistoryChart({
  history,
  currentTotal,
  currentB35,
  currentB15,
}: RatingHistoryChartProps) {
  const [view, setView] = useState<ViewMode>('total')
  const [activeIdx, setActiveIdx] = useState<number | null>(null)

  const points = useMemo(
    () =>
      history
        .map((p, idx) => ({ p, t: new Date(p.observedAt).getTime(), idx }))
        .filter((x) => Number.isFinite(x.t))
        .sort((a, b) => a.t - b.t || a.idx - b.idx)
        .map((x) => x.p),
    [history]
  )

  const delta7 = computeRecentDelta(history, 7)
  const deltaBadge = (
    <Tag tone={delta7 === null ? 'cyan' : delta7 >= 0 ? 'green' : 'red'}>
      {delta7 === null ? '近 7 天变化：样本积累中' : `近 7 天变化 ${delta7 >= 0 ? '+' : ''}${delta7}`}
    </Tag>
  )

  const headerExtra = (
    <div className="actions" style={{ gap: 8 }}>
      <div className="actions" style={{ gap: 4 }}>
        <button
          type="button"
          className={view === 'total' ? 'btn small active' : 'btn small'}
          onClick={() => setView('total')}
        >
          总 Rating
        </button>
        <button
          type="button"
          className={view === 'split' ? 'btn small active' : 'btn small'}
          onClick={() => setView('split')}
        >
          B35+B15 分项
        </button>
      </div>
      {deltaBadge}
    </div>
  )

  if (points.length === 0) {
    return (
      <Card title="总 Rating 成长曲线" extra={headerExtra}>
        {currentTotal !== undefined ? (
          <div style={{ padding: '14px 4px 8px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 18, flexWrap: 'wrap' }}>
              <div style={{ fontSize: 40, fontWeight: 800, color: '#5BDCE6', lineHeight: 1.1 }} className="num">
                {currentTotal}
              </div>
              <div className="hint num" style={{ fontSize: 13 }}>
                B35：<b>{currentB35 ?? '—'}</b> ｜ B15：<b>{currentB15 ?? '—'}</b>
              </div>
            </div>
            <p className="hint">
              已记录当前 Rating 快照，后续每次同步/导入自动累计成长曲线（不伪造历史点）
            </p>
          </div>
        ) : (
          <Empty title="暂无 Rating 快照">
            每次同步或导入后会自动记录真实总 Rating 快照，此处只绘制真实历史（不伪造历史点）。
          </Empty>
        )}
      </Card>
    )
  }

  const W = 720
  const H = 240
  const left = 58
  const right = 20
  const top = 20
  const bottom = 40
  const plotW = W - left - right
  const plotH = H - top - bottom

  const allValues =
    view === 'total'
      ? points.map((p) => p.total).filter((v) => Number.isFinite(v))
      : points.flatMap((p) => [p.b35, p.b15]).filter((v) => Number.isFinite(v))

  const rawMin = allValues.length ? Math.min(...allValues) : 0
  const rawMax = allValues.length ? Math.max(...allValues) : 1
  const span = rawMax - rawMin
  const pad = span > 0 ? span * 0.05 : Math.max(Math.abs(rawMax) * 0.05, 1)
  const yMin = rawMin - pad
  const yMax = rawMax + pad

  const xAt = (i: number) =>
    points.length === 1 ? left + plotW / 2 : left + (i * plotW) / (points.length - 1)
  const yAt = (v: number) => top + plotH - ((v - yMin) / (yMax - yMin || 1)) * plotH

  const buildLine = (values: number[]) =>
    values.map((v, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`).join(' ')

  const totalPath = buildLine(points.map((p) => p.total))
  const b35Path = buildLine(points.map((p) => p.b35))
  const b15Path = buildLine(points.map((p) => p.b15))

  const areaPath =
    points.length >= 2
      ? `${totalPath} L${xAt(points.length - 1).toFixed(1)},${(top + plotH).toFixed(1)} L${xAt(0).toFixed(
          1
        )},${(top + plotH).toFixed(1)} Z`
      : ''

  const gridTicks = [0, 1, 2, 3].map((i) => ({
    y: top + plotH - (i * plotH) / 3,
    label: String(Math.round(yMin + ((yMax - yMin) * i) / 3)),
  }))

  const tickCount = Math.min(6, points.length)
  const tickIndices = Array.from(
    new Set(
      Array.from({ length: tickCount }, (_, k) =>
        tickCount === 1 ? 0 : Math.round((k * (points.length - 1)) / (tickCount - 1))
      )
    )
  )

  const activePoint = activeIdx !== null && activeIdx >= 0 && activeIdx < points.length ? points[activeIdx] : null
  const activeX = activePoint && activeIdx !== null ? xAt(activeIdx) : 0
  const activeY = activePoint
    ? yAt(view === 'total' ? activePoint.total : Math.max(activePoint.b35, activePoint.b15))
    : 0

  const tipW = 206
  const tipH = activePoint?.ruleset ? 92 : 76
  const tipX = Math.max(4, Math.min(W - tipW - 4, activeX + 16 > W - tipW - 4 ? activeX - tipW - 14 : activeX + 14))
  const tipY = Math.max(4, Math.min(H - tipH - 4, activeY - tipH - 12))

  return (
    <Card title="总 Rating 成长曲线" extra={headerExtra}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', marginBottom: 6 }}>
        {view === 'total' ? (
          <span className="hint" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <i style={{ width: 12, height: 3, background: '#5BDCE6', display: 'inline-block', borderRadius: 2 }} />
            真实总 Rating
          </span>
        ) : (
          <>
            <span className="hint" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <i style={{ width: 12, height: 3, background: '#5BDCE6', display: 'inline-block', borderRadius: 2 }} />
              B35
            </span>
            <span className="hint" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <i style={{ width: 12, height: 3, background: '#e9bd65', display: 'inline-block', borderRadius: 2 }} />
              B15
            </span>
          </>
        )}
        <span className="hint">悬停或用键盘 Tab 聚焦数据点可查看明细</span>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={view === 'total' ? '总 Rating 历史折线图' : 'B35 与 B15 分项历史折线图'}
        style={{ width: '100%', height: 'auto', display: 'block' }}
      >
        {gridTicks.map((t) => (
          <g key={t.y}>
            <line
              x1={left}
              x2={W - right}
              y1={t.y}
              y2={t.y}
              stroke="var(--line)"
              strokeDasharray="4 5"
              strokeWidth="1"
            />
            <text x={left - 8} y={t.y + 3.5} fill="var(--faint)" fontSize="10.5" textAnchor="end">
              {t.label}
            </text>
          </g>
        ))}
        <line x1={left} x2={W - right} y1={top + plotH} y2={top + plotH} stroke="var(--line)" strokeWidth="1" />

        {view === 'total' ? (
          <>
            {areaPath ? <path d={areaPath} fill="#5BDCE6" fillOpacity={0.13} stroke="none" /> : null}
            {points.length >= 2 ? (
              <path
                d={totalPath}
                fill="none"
                stroke="#5BDCE6"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null}
          </>
        ) : (
          <>
            {points.length >= 2 ? (
              <>
                <path
                  d={b35Path}
                  fill="none"
                  stroke="#5BDCE6"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d={b15Path}
                  fill="none"
                  stroke="#e9bd65"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </>
            ) : null}
          </>
        )}

        {points.map((p, i) => {
          const x = xAt(i)
          const cy = yAt(p.total)
          const isActive = activeIdx === i
          const aria = `${formatAxisDate(p.observedAt)}，总分 ${p.total}，B35 ${p.b35}，B15 ${p.b15}`
          return (
            <g
              key={`${p.observedAt}-${i}`}
              tabIndex={0}
              role="button"
              aria-label={aria}
              style={{ cursor: 'pointer', outline: 'none' }}
              onMouseEnter={() => setActiveIdx(i)}
              onMouseLeave={() => setActiveIdx((cur) => (cur === i ? null : cur))}
              onFocus={() => setActiveIdx(i)}
              onBlur={() => setActiveIdx((cur) => (cur === i ? null : cur))}
              onClick={() => setActiveIdx((cur) => (cur === i ? null : i))}
            >
              {view === 'total' ? (
                <circle
                  cx={x}
                  cy={cy}
                  r={isActive ? 5.5 : 4}
                  fill="#0c111b"
                  stroke="#5BDCE6"
                  strokeWidth={isActive ? 3 : 2}
                />
              ) : (
                <>
                  <circle cx={x} cy={yAt(p.b35)} r={isActive ? 5 : 3.8} fill="#0c111b" stroke="#5BDCE6" strokeWidth="2" />
                  <circle cx={x} cy={yAt(p.b15)} r={isActive ? 5 : 3.8} fill="#0c111b" stroke="#e9bd65" strokeWidth="2" />
                </>
              )}
              {isActive && view === 'total' ? (
                <circle cx={x} cy={cy} r="10" fill="none" stroke="#5BDCE6" strokeOpacity="0.4" strokeWidth="1.5" />
              ) : null}
              <circle cx={x} cy={cy} r="12" fill="transparent" />
            </g>
          )
        })}

        {tickIndices.map((idx) => {
          const anchor = tickCount === 1 ? 'middle' : idx === 0 ? 'start' : idx === points.length - 1 ? 'end' : 'middle'
          return (
            <text
              key={idx}
              x={xAt(idx)}
              y={H - 13}
              fill="var(--faint)"
              fontSize="10.5"
              textAnchor={anchor}
            >
              {formatAxisDate(points[idx].observedAt)}
            </text>
          )
        })}

        {activePoint ? (
          <g pointerEvents="none">
            <rect
              x={tipX}
              y={tipY}
              width={tipW}
              height={tipH}
              rx="8"
              fill="#101827"
              stroke="#5BDCE6"
              strokeOpacity="0.7"
              strokeWidth="1.2"
            />
            <text x={tipX + 10} y={tipY + 18} fill="#a7b5c6" fontSize="11">
              {formatTooltipDate(activePoint.observedAt)}
            </text>
            <text x={tipX + 10} y={tipY + 37} fill="#5BDCE6" fontSize="12.5" fontWeight="700">
              总分：{activePoint.total}
            </text>
            <text x={tipX + 10} y={tipY + 56} fill="#f0f5fa" fontSize="11.5">
              B35：{activePoint.b35} ｜ B15：{activePoint.b15}
            </text>
            {activePoint.ruleset ? (
              <text x={tipX + 10} y={tipY + 75} fill="#718096" fontSize="10.5">
                口径：{activePoint.ruleset}
              </text>
            ) : null}
          </g>
        ) : null}
      </svg>

      {points.length === 1 ? (
        <p className="hint" style={{ marginTop: 4 }}>
          当前仅有 1 个真实快照点，已如实只画 1 点；后续同步/导入会自动连成曲线（不伪造历史点）。
        </p>
      ) : null}
    </Card>
  )
}
