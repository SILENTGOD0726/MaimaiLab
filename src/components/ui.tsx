import type { ReactNode } from 'react'
import { DIFFICULTY_COLORS, DIFFICULTY_NAMES } from '../domain/rating'

export function Logo({ className = 'brand-mark' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 64" fill="none" aria-hidden="true">
      <rect x="3" y="3" width="58" height="58" rx="15" fill="#101827" stroke="#26364f" strokeWidth="2" />
      {Array.from({ length: 8 }).map((_, i) => {
        const a = (i * 45 - 90) * Math.PI / 180
        const x1 = 32 + Math.cos(a) * 20
        const y1 = 32 + Math.sin(a) * 20
        const x2 = 32 + Math.cos(a) * 25
        const y2 = 32 + Math.sin(a) * 25
        return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#5BDCE6" strokeWidth="4" strokeLinecap="round" opacity={i % 2 ? .55 : 1} />
      })}
      <circle cx="32" cy="32" r="7" fill="#F0F5FA" />
    </svg>
  )
}

export function Card({ title, extra, children, className = '' }: { title?: ReactNode; extra?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {(title || extra) && (
        <div className="page-head" style={{ marginBottom: 12, alignItems: 'center' }}>
          <h3 style={{ margin: 0 }}>{title}</h3>
          {extra}
        </div>
      )}
      {children}
    </section>
  )
}

export function Stat({ label, value, sub, tone = '' }: { label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: 'cyan' | 'gold' | '' }) {
  return (
    <div className="card">
      <div className="stat-label"><span>{label}</span></div>
      <div className={`stat-value ${tone}`}>{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  )
}

export function DiffBadge({ index, display }: { index: number; display?: string | null }) {
  const color = DIFFICULTY_COLORS[index] ?? DIFFICULTY_COLORS[3]
  return (
    <span className="diff-badge" style={{ ['--diff' as string]: color }}>
      <i className="diff-dot" />
      {display || DIFFICULTY_NAMES[index] || 'UNKNOWN'}
    </span>
  )
}

export function Tag({ children, tone = '' }: { children: ReactNode; tone?: 'cyan' | 'gold' | 'purple' | 'red' | 'green' | '' }) {
  return <span className={`tag ${tone}`}>{children}</span>
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children && <div>{children}</div>}
      {action && <div className="actions">{action}</div>}
    </div>
  )
}

export function Drawer({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode }) {
  if (!open) return null
  return (
    <>
      <div className="drawer-backdrop" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : '详情'}>
        <div className="drawer-head">
          <div style={{ minWidth: 0 }}>{title}</div>
          <button className="icon-btn" onClick={onClose} aria-label="关闭详情">×</button>
        </div>
        {children}
      </aside>
    </>
  )
}

export function Progress({ value, max = 100 }: { value: number; max?: number }) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100))
  return <div className="progress"><span style={{ width: `${pct}%` }} /></div>
}

export function ChartLine({ points, height = 180, color = '#5BDCE6', labels }: { points: number[]; height?: number; color?: string; labels?: string[] }) {
  if (points.length < 2) return <div className="empty">至少需要两个时间点才能绘制趋势。</div>
  const w = 720
  const h = height
  const min = Math.min(...points) - 5
  const max = Math.max(...points) + 5
  const xy = points.map((p, i) => [
    24 + (i * (w - 48)) / (points.length - 1),
    h - 28 - ((p - min) / (max - min || 1)) * (h - 56)
  ])
  const path = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  return (
    <svg className="chart-svg" viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Rating 趋势">
      {[0.25, 0.5, 0.75].map((r) => (
        <line key={r} x1="24" x2={w - 24} y1={28 + r * (h - 56)} y2={28 + r * (h - 56)} stroke="var(--line)" strokeDasharray="4 6" />
      ))}
      <path d={path} fill="none" stroke={color} strokeWidth="3" strokeLinecap="round" />
      {xy.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="3.5" fill="var(--bg)" stroke={color} strokeWidth="2" />)}
      {labels?.map((label, i) => i % Math.ceil(labels.length / 6 || 1) === 0 && (
        <text key={i} x={xy[i][0]} y={h - 7} fill="var(--faint)" fontSize="10" textAnchor="middle">{label}</text>
      ))}
    </svg>
  )
}

export function Histogram({ values, bins = 10 }: { values: number[]; bins?: number }) {
  if (!values.length) return <Empty title="暂无成绩样本" />
  const min = 900000
  const max = 1_005_000
  const counts = Array.from({ length: bins }, () => 0)
  values.forEach((v) => {
    const idx = Math.min(bins - 1, Math.max(0, Math.floor(((v - min) / (max - min)) * bins)))
    counts[idx]++
  })
  const maxCount = Math.max(...counts, 1)
  return (
    <svg className="chart-svg" viewBox="0 0 720 210" role="img" aria-label="达成率分布">
      {counts.map((c, i) => {
        const bw = 56
        const gap = 12
        const x = 30 + i * (bw + gap)
        const h = (c / maxCount) * 145
        return (
          <g key={i}>
            <rect x={x} y={170 - h} width={bw} height={h} rx="6" fill={i >= 8 ? 'var(--cyan)' : 'var(--purple)'} opacity={0.78} />
            <text x={x + bw / 2} y={188} fill="var(--faint)" fontSize="10" textAnchor="middle">{(90 + i * 1.05).toFixed(1)}</text>
            <text x={x + bw / 2} y={164 - h} fill="var(--muted)" fontSize="10" textAnchor="middle">{c}</text>
          </g>
        )
      })}
    </svg>
  )
}

export function Scatter({ scores }: { scores: Array<{ constantX10?: number | null; achievement1e4: number }> }) {
  const points = scores.filter((s) => s.constantX10)
  if (!points.length) return <Empty title="缺少定数数据" />
  return (
    <svg className="chart-svg" viewBox="0 0 720 260" role="img" aria-label="定数与达成率散点">
      {[0, 1, 2, 3].map((i) => <line key={i} x1="42" x2="690" y1={30 + i * 55} y2={30 + i * 55} stroke="var(--line)" strokeDasharray="4 6" />)}
      {points.map((s, i) => {
        const x = 42 + (((s.constantX10! - 80) / 75) * 640)
        const y = 220 - ((s.achievement1e4 - 800000) / 210000) * 190
        return <circle key={i} cx={x} cy={Math.max(20, Math.min(220, y))} r="4" fill="var(--cyan)" opacity=".58" />
      })}
      <text x="42" y="248" fill="var(--faint)" fontSize="11">定数 8.0</text>
      <text x="650" y="248" fill="var(--faint)" fontSize="11">15.5</text>
      <text x="8" y="35" fill="var(--faint)" fontSize="11">101%</text>
      <text x="8" y="222" fill="var(--faint)" fontSize="11">80%</text>
    </svg>
  )
}
