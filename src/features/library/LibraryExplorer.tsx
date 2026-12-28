import { useMemo, useState } from 'react'
import type { Bundle, ScoreRow } from '../../domain/types'
import {
  DIFFICULTY_NAMES,
  formatAchievement,
  formatConstant,
  formatDate,
  gradeName,
  parseAchievement
} from '../../domain/rating'
import { Card, DiffBadge, Drawer, Empty, Tag } from '../../components/ui'
import { DEFAULT_LIBRARY_FILTER, filterLibraryCharts } from './searchEngine'
import type { LibraryChartInput, LibraryFilterState } from './searchEngine'

export interface LibraryExplorerProps {
  charts: LibraryChartInput[]
  scores: ScoreRow[]
  onSetChartGroup?: (chartId: string, group: string) => Promise<Bundle | void> | Bundle | void
  onAddGoal: (chartId: string, title: string, targetAchievement1e4?: number) => Promise<Bundle | void> | Bundle | void
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void
}

type NumericFilterKey = 'constMin' | 'constMax' | 'bpmMin' | 'bpmMax'

const GROUP_LABELS: Record<string, string> = {
  old: '旧曲',
  new: '新曲',
  unknown: '未知',
  excluded: '不参与 B50'
}

const SOURCE_LABELS: Record<string, string> = {
  manual: '手动',
  csv: 'CSV',
  json: 'JSON',
  migration: '备份恢复',
  lxns: 'LXNS',
  divingfish: '水鱼',
  demo: '演示'
}

const CHART_GROUP_OPTIONS = [
  { value: 'auto', label: '跟随当前版本规则自动计算' },
  { value: 'old', label: '固定为旧曲组' },
  { value: 'new', label: '固定为新曲组' },
  { value: 'excluded', label: '排除出 B50' },
  { value: 'unknown', label: '标为未知（暂不计入）' }
]

function groupLabel(group: string): string {
  return GROUP_LABELS[group] ?? (group || '未知')
}

function groupTagTone(group: string): 'cyan' | 'gold' | '' {
  return group === 'old' ? 'cyan' : group === 'new' ? 'gold' : ''
}

function sourceLabel(kind: string): string {
  return SOURCE_LABELS[kind] ?? kind
}

function formatNullable(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : String(value)
}

interface ChartDrawerBodyProps {
  chart: LibraryChartInput
  scores: ScoreRow[]
  onSetChartGroup?: LibraryExplorerProps['onSetChartGroup']
  onAddGoal: LibraryExplorerProps['onAddGoal']
  onNotify: LibraryExplorerProps['onNotify']
}

function ChartDrawerBody({ chart, scores, onSetChartGroup, onAddGoal, onNotify }: ChartDrawerBodyProps) {
  const [targetText, setTargetText] = useState('100.5')
  const [groupBusy, setGroupBusy] = useState(false)
  const [goalBusy, setGoalBusy] = useState(false)

  const aliases = (chart.aliases ?? []).filter((a) => typeof a === 'string' && a.trim().length > 0)
  const relatedScores = useMemo(() => {
    return scores
      .filter((s) => s.chartId === chart.chartId)
      .slice()
      .sort((a, b) => {
        const ta = Date.parse(a.playedAt || a.observedAt || '')
        const tb = Date.parse(b.playedAt || b.observedAt || '')
        if (!Number.isNaN(ta) && !Number.isNaN(tb) && ta !== tb) return tb - ta
        return (b.playedAt || b.observedAt || '').localeCompare(a.playedAt || a.observedAt || '')
      })
  }, [scores, chart.chartId])

  const handleGroupChange = async (group: string) => {
    if (!onSetChartGroup || groupBusy) return
    setGroupBusy(true)
    try {
      await onSetChartGroup(chart.chartId, group)
      onNotify('分组设置已保存并重算 B50', 'success')
    } catch (err) {
      onNotify(String(err), 'error')
    } finally {
      setGroupBusy(false)
    }
  }

  const handleAddGoal = async () => {
    if (goalBusy) return
    let target1e4: number
    try {
      target1e4 = parseAchievement(targetText)
    } catch (err) {
      onNotify(`目标达成率无效：${err instanceof Error ? err.message : String(err)}`, 'error')
      return
    }
    setGoalBusy(true)
    try {
      await onAddGoal(chart.chartId, chart.title, target1e4)
      onNotify(`已加入训练计划（目标 ${formatAchievement(target1e4)}）`, 'success')
    } catch (err) {
      onNotify(String(err), 'error')
    } finally {
      setGoalBusy(false)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <dl className="kv">
        <dt>艺术家</dt><dd>{chart.artist || '未知艺术家'}</dd>
        <dt>难度</dt><dd><DiffBadge index={chart.difficultyIndex} display={chart.levelDisplay} /></dd>
        <dt>类型</dt><dd>{chart.chartType === 'UTAGE' ? '宴（UTAGE）' : chart.chartType}</dd>
        <dt>定数</dt><dd>{formatConstant(chart.constantX10)}</dd>
        <dt>BPM</dt><dd>{formatNullable(chart.bpm)}</dd>
        <dt>谱师</dt><dd>{chart.noteDesigner || '未知'}</dd>
        <dt>物量</dt>
        <dd>
          {formatNullable(chart.notesTotal)}
          <span style={{ color: 'var(--muted)', marginLeft: 8 }}>
            （T/H/S/Touch/Break：{[chart.tap, chart.hold, chart.slide, chart.touch, chart.break].map(formatNullable).join(' / ')}）
          </span>
        </dd>
        <dt>B50 分组</dt><dd>{groupLabel(chart.b50Group)}</dd>
      </dl>

      <div className="field">
        <label>全部别名（{aliases.length}）</label>
        {aliases.length > 0 ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {aliases.map((alias, idx) => <Tag key={`${alias}-${idx}`}>{alias}</Tag>)}
          </div>
        ) : (
          <div className="hint">该谱面暂无已收录别名，可在同步/刷新 LXNS 别名后查看。</div>
        )}
      </div>

      <div className="field">
        <label htmlFor={`group-select-${chart.chartId}`}>分组覆盖（当前档案独立设置）</label>
        <select
          id={`group-select-${chart.chartId}`}
          key={chart.chartId}
          className="input"
          defaultValue="auto"
          disabled={!onSetChartGroup || groupBusy}
          onChange={(e) => { void handleGroupChange(e.target.value) }}
        >
          {CHART_GROUP_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        {!onSetChartGroup && <div className="hint">未提供分组保存回调，当前仅可查看。</div>}
      </div>

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ fontWeight: 700 }}>加入训练计划</div>
        <div className="field">
          <label htmlFor={`goal-target-${chart.chartId}`}>目标达成率（%，默认 100.5%）</label>
          <input
            id={`goal-target-${chart.chartId}`}
            className="input"
            type="number"
            step={0.0001}
            min={0}
            max={101}
            value={targetText}
            onChange={(e) => setTargetText(e.target.value)}
            placeholder="100.5"
          />
        </div>
        <div className="actions">
          <button className="btn primary" disabled={goalBusy} onClick={() => { void handleAddGoal() }}>
            {goalBusy ? '保存中…' : '加入训练计划'}
          </button>
        </div>
      </div>

      <div className="field">
        <label>本谱面成绩记录（{relatedScores.length} 条，按时间倒序）</label>
        {relatedScores.length > 0 ? (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr><th>达成率</th><th>DX</th><th>FC/FS</th><th>来源</th><th>日期</th></tr>
              </thead>
              <tbody>
                {relatedScores.map((s) => (
                  <tr key={s.id}>
                    <td className="num">
                      {formatAchievement(s.achievement1e4, 2)}
                      <span style={{ color: 'var(--muted)', marginLeft: 4 }}>{gradeName(s.achievement1e4)}</span>
                    </td>
                    <td className="num">{s.dxScore ?? '—'}</td>
                    <td>{[s.fc, s.fs].filter(Boolean).join(' / ') || '—'}</td>
                    <td>{sourceLabel(s.sourceKind)}</td>
                    <td>{formatDate(s.playedAt ?? s.observedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="hint">本谱面还没有已关联的成绩观察记录。</div>
        )}
      </div>
    </div>
  )
}

export function LibraryExplorer({ charts, scores, onSetChartGroup, onAddGoal, onNotify }: LibraryExplorerProps) {
  const [filter, setFilter] = useState<LibraryFilterState>({ ...DEFAULT_LIBRARY_FILTER })
  const [numericDrafts, setNumericDrafts] = useState<Record<NumericFilterKey, string>>({
    constMin: '',
    constMax: '',
    bpmMin: '',
    bpmMax: ''
  })
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(100)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const bestByChart = useMemo(() => {
    const map = new Map<string, number>()
    for (const s of scores) {
      if (typeof s.chartId !== 'string' || !s.chartId) continue
      const prev = map.get(s.chartId)
      if (prev === undefined || s.achievement1e4 > prev) map.set(s.chartId, s.achievement1e4)
    }
    return map
  }, [scores])

  const filtered = useMemo(
    () => filterLibraryCharts(charts, scores, filter),
    [charts, scores, filter]
  )

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const safePage = Math.min(Math.max(1, page), totalPages)
  const pageItems = filtered.slice((safePage - 1) * pageSize, safePage * pageSize)

  const selected = useMemo(
    () => (selectedId ? charts.find((c) => c.chartId === selectedId) ?? null : null),
    [charts, selectedId]
  )

  const updateFilter = <K extends keyof LibraryFilterState>(key: K, value: LibraryFilterState[K]) => {
    setFilter((prev) => ({ ...prev, [key]: value }))
    setPage(1)
  }

  const updateNumeric = (key: NumericFilterKey, raw: string) => {
    setNumericDrafts((prev) => ({ ...prev, [key]: raw }))
    const trimmed = raw.trim()
    const parsed = trimmed === '' ? null : Number(trimmed)
    const value = parsed !== null && Number.isFinite(parsed) ? parsed : null
    updateFilter(key, value)
  }

  const resetFilter = () => {
    setFilter({ ...DEFAULT_LIBRARY_FILTER })
    setNumericDrafts({ constMin: '', constMax: '', bpmMin: '', bpmMax: '' })
    setPage(1)
  }

  return (
    <div className="page" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <Card title="曲库筛选" extra={<span className="hint">实时命中 {filtered.length} 个谱面</span>}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 12 }}>
          <div className="field" style={{ gridColumn: 'span 2' }}>
            <label htmlFor="lib-q">搜索曲名 / 别名 / 艺术家（实时命中 {filtered.length}）</label>
            <input
              id="lib-q"
              className="input"
              value={filter.q}
              onChange={(e) => updateFilter('q', e.target.value)}
              placeholder="支持外号、全半角；空格分隔多个关键词"
            />
          </div>
          <div className="field">
            <label htmlFor="lib-diff">难度</label>
            <select id="lib-diff" className="input" value={filter.diff} onChange={(e) => updateFilter('diff', e.target.value)}>
              <option value="">全部难度</option>
              {DIFFICULTY_NAMES.map((name, i) => <option key={name} value={String(i)}>{name}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="lib-type">类型</label>
            <select id="lib-type" className="input" value={filter.chartType} onChange={(e) => updateFilter('chartType', e.target.value)}>
              <option value="">全部类型</option>
              <option value="SD">SD</option>
              <option value="DX">DX</option>
              <option value="UTAGE">宴</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="lib-group">B50 分组</label>
            <select id="lib-group" className="input" value={filter.b50Group} onChange={(e) => updateFilter('b50Group', e.target.value)}>
              <option value="">全部分组</option>
              <option value="old">旧曲</option>
              <option value="new">新曲</option>
              <option value="unknown">未知</option>
              <option value="excluded">不参与 B50</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="lib-const-min">定数最小（如 13.0）</label>
            <input
              id="lib-const-min"
              className="input"
              type="number"
              step={0.1}
              value={numericDrafts.constMin}
              onChange={(e) => updateNumeric('constMin', e.target.value)}
              placeholder="不限"
            />
          </div>
          <div className="field">
            <label htmlFor="lib-const-max">定数最大（如 14.5）</label>
            <input
              id="lib-const-max"
              className="input"
              type="number"
              step={0.1}
              value={numericDrafts.constMax}
              onChange={(e) => updateNumeric('constMax', e.target.value)}
              placeholder="不限"
            />
          </div>
          <div className="field">
            <label htmlFor="lib-bpm-min">BPM 最小</label>
            <input
              id="lib-bpm-min"
              className="input"
              type="number"
              step={1}
              value={numericDrafts.bpmMin}
              onChange={(e) => updateNumeric('bpmMin', e.target.value)}
              placeholder="不限"
            />
          </div>
          <div className="field">
            <label htmlFor="lib-bpm-max">BPM 最大</label>
            <input
              id="lib-bpm-max"
              className="input"
              type="number"
              step={1}
              value={numericDrafts.bpmMax}
              onChange={(e) => updateNumeric('bpmMax', e.target.value)}
              placeholder="不限"
            />
          </div>
          <div className="field">
            <label htmlFor="lib-played">已打状态</label>
            <select
              id="lib-played"
              className="input"
              value={filter.played}
              onChange={(e) => updateFilter('played', e.target.value as LibraryFilterState['played'])}
            >
              <option value="all">全部</option>
              <option value="played">已打</option>
              <option value="unplayed">未打</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="lib-designer">谱师关键词</label>
            <input
              id="lib-designer"
              className="input"
              value={filter.noteDesigner}
              onChange={(e) => updateFilter('noteDesigner', e.target.value)}
              placeholder="输入谱师名字片段"
            />
          </div>
          <div className="field" style={{ justifyContent: 'flex-end' }}>
            <button className="btn ghost" type="button" onClick={resetFilter}>重置筛选</button>
          </div>
        </div>
      </Card>

      <Card
        title={`共 ${filtered.length} 条匹配谱面`}
        extra={
          <div className="actions">
            <label htmlFor="lib-page-size" className="hint" style={{ margin: 0 }}>每页条数</label>
            <select
              id="lib-page-size"
              className="input"
              style={{ width: 'auto', padding: '4px 8px' }}
              value={pageSize}
              onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1) }}
            >
              <option value={50}>50</option>
              <option value={100}>100</option>
              <option value={200}>200</option>
            </select>
          </div>
        }
      >
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>曲目</th>
                <th>类型</th>
                <th>难度 / 定数</th>
                <th>物量</th>
                <th>B50 分组</th>
                <th>已打最佳达成率</th>
              </tr>
            </thead>
            <tbody>
              {pageItems.map((c) => {
                const aliases = (c.aliases ?? []).filter((a) => typeof a === 'string' && a.trim().length > 0)
                const best = bestByChart.get(c.chartId)
                return (
                  <tr key={c.chartId} onClick={() => setSelectedId(c.chartId)} style={{ cursor: 'pointer' }} tabIndex={0}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedId(c.chartId) } }}>
                    <td className="title-cell">
                      <div className="title-main">{c.title}</div>
                      <div className="title-sub">{c.artist || '未知艺术家'}</div>
                      {aliases.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }} title={aliases.join(' / ')}>
                          {aliases.slice(0, 3).map((alias, idx) => <Tag key={`${alias}-${idx}`}>{alias}</Tag>)}
                          {aliases.length > 3 && <Tag>+{aliases.length - 3}</Tag>}
                        </div>
                      )}
                    </td>
                    <td>{c.chartType === 'UTAGE' ? '宴' : c.chartType}</td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <DiffBadge index={c.difficultyIndex} display={c.levelDisplay} />
                        <span className="num">{formatConstant(c.constantX10)}</span>
                      </div>
                    </td>
                    <td className="num">{c.notesTotal ?? '—'}</td>
                    <td><Tag tone={groupTagTone(c.b50Group)}>{groupLabel(c.b50Group)}</Tag></td>
                    <td className="num">
                      {best !== undefined ? (
                        <>
                          {formatAchievement(best)}
                          <span style={{ color: 'var(--muted)', marginLeft: 6, fontSize: 12 }}>{gradeName(best)}</span>
                        </>
                      ) : '—'}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {pageItems.length === 0 && <Empty title="没有匹配谱面">可尝试减少关键词或点击“重置筛选”恢复全部谱面。</Empty>}
        </div>

        <div className="actions" style={{ justifyContent: 'space-between', marginTop: 12, flexWrap: 'wrap' }}>
          <span className="hint">
            第 {filtered.length === 0 ? 0 : (safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filtered.length)} 条 / 共 {filtered.length} 条
          </span>
          <div className="actions">
            <button className="btn small" type="button" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>上一页</button>
            <span style={{ padding: '0 6px' }}>第 {safePage} 页，共 {totalPages} 页</span>
            <button className="btn small" type="button" disabled={safePage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>下一页</button>
          </div>
        </div>
      </Card>

      <Drawer
        open={!!selected}
        onClose={() => setSelectedId(null)}
        title={selected ? `${selected.title} · ${selected.chartType === 'UTAGE' ? '宴' : selected.chartType}` : ''}
      >
        {selected && (
          <ChartDrawerBody
            key={selected.chartId}
            chart={selected}
            scores={scores}
            onSetChartGroup={onSetChartGroup}
            onAddGoal={onAddGoal}
            onNotify={onNotify}
          />
        )}
      </Drawer>
    </div>
  )
}
