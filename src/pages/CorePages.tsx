import { useMemo, useState } from 'react'
import { addGoal, deleteScore, setChartGroup } from '../services/api'
import {
  DIFFICULTY_NAMES, formatAchievement, formatConstant, formatDate, gradeName,
  nextAchievementTargets, simulateChart, singleRating, b50OptionsFromSettings
} from '../domain/rating'
import type { B50Item, ChartRow, ScoreRow } from '../domain/types'
import { Card, DiffBadge, Drawer, Empty, Stat, Tag, ChartLine } from '../components/ui'
import { DIFF_OPTIONS, type PageProps } from './common'

function B50Card({ item, onClick }: { item: B50Item; onClick?: () => void }) {
  return (
    <button className={`chart-card ${item.group}`} onClick={onClick} title={item.title}>
      <span className="rank">#{item.rankPosition}</span>
      <div className="song">{item.title}</div>
      <div className="meta">
        <DiffBadge index={item.difficultyIndex} display={item.levelDisplay} />
        <span style={{ marginLeft: 8 }}>{formatConstant(item.constantX10)}</span>
      </div>
      <div className="ach">{formatAchievement(item.achievement1e4)}</div>
      <div className="rating mono">{item.rating}</div>
      {item.achievement1e4 >= 1_005_000 && <div className="fc">{gradeName(item.achievement1e4)}</div>}
    </button>
  )
}

export function OverviewPage({ bundle, onBundle, notify }: PageProps) {
  const [detail, setDetail] = useState<ScoreRow | null>(null)
  const scores = bundle.scores
  const apCount = scores.filter((s) => ['AP', 'AP+', 'APP'].includes((s.fc ?? '').toUpperCase())).length
  const playedCharts = new Set(scores.map((s) => s.chartId).filter(Boolean)).size
  const recent = scores.slice(0, 14).reverse()
  const trend = recent.map((s) => s.reportedRating ?? singleRating(s.constantX10, s.achievement1e4, s.fc) ?? 0)
  const labels = recent.map((s) => formatDate(s.playedAt ?? s.observedAt).slice(5))

  const recommendations = useMemo(() => {
    const byChart = new Map<string, ScoreRow>()
    for (const s of scores) {
      if (!s.chartId || !s.constantX10 || s.achievement1e4 >= 1_005_000) continue
      const prev = byChart.get(s.chartId)
      const rating = (x: ScoreRow) => x.reportedRating ?? singleRating(x.constantX10, x.achievement1e4, x.fc, b50OptionsFromSettings(bundle.settings).apBonus) ?? 0
      if (!prev || rating(s) > rating(prev)) byChart.set(s.chartId, s)
    }
    const options = b50OptionsFromSettings(bundle.settings)
    return [...byChart.values()]
      .sort((a, b) => (b.constantX10 ?? 0) - (a.constantX10 ?? 0))
      .slice(0, 40)
      .map((s) => {
        const target = nextAchievementTargets(s.achievement1e4)[0]
        if (!target) return null
        const sim = simulateChart(scores, s.chartId!, target, undefined, options)
        return { score: s, target, ...sim }
      })
      .filter((x): x is NonNullable<typeof x> => !!x && x.delta > 0)
      .sort((a, b) => b.delta - a.delta || (b.targetRating ?? 0) - (a.targetRating ?? 0))
      .slice(0, 3)
  }, [scores, bundle.settings])

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>总览</h2>
          <p>当前 B50 由本地成绩实时计算；来源 Rating 与本地估算并列保留，不把二者强行改成同一个数字。</p>
        </div>
        <div className="actions">
          <Tag tone={bundle.profile?.demo ? 'gold' : 'green'}>{bundle.profile?.demo ? '合成演示数据' : '本地档案'}</Tag>
          <Tag>{bundle.settings?.server ?? 'CN'} · {bundle.settings?.gameVersion ?? bundle.settings?.gameVersionId ?? '默认版本'}</Tag>
        </div>
      </div>

      <div className="grid cols-4">
        <Stat label="当前 Rating" value={bundle.b50.total || '—'} tone="cyan" sub={`B35 ${bundle.b50.oldTotal} + B15 ${bundle.b50.newTotal}`} />
        <Stat label="已贡献谱面" value={`${bundle.b50.old.length + bundle.b50.new.length}`} sub={`B35 ${bundle.b50.old.length}/35 · B15 ${bundle.b50.new.length}/15`} />
        <Stat label="已玩不同谱面" value={playedCharts} sub={`成绩观察 ${scores.length} 条`} />
        <Stat label="AP / AP+" value={apCount} tone="gold" sub="仅按来源 FC 或人工确认统计" />
      </div>

      {!scores.length ? (
        <Empty title="还没有成绩" action={<><a className="btn primary" href="#/import">导入成绩</a><a className="btn" href="#/library">浏览曲库</a></>}>
          可先使用 CSV/JSON 模板，或在导入页录入一条手动成绩。空库不会显示伪造的成长曲线。
        </Empty>
      ) : (
        <>
          <div className="grid cols-2">
            <Card title="近期单曲 Rating 观测" extra={<Tag>非历史总 Rating 快照</Tag>}>
              <ChartLine points={trend} labels={labels} />
              <p className="hint">这里按成绩的游玩时间展示单曲 Rating；版本规则变化和 B50 替换不会被误记为当天进步。</p>
            </Card>
            <Card title="最值得尝试的净增量">
              {recommendations.length ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {recommendations.map((r) => (
                    <div key={r.score.id} className="goal-item">
                      <div className="goal-row">
                        <div className="goal-title">{r.score.title}</div>
                        <DiffBadge index={r.score.difficultyIndex} display={r.score.levelDisplay} />
                        <Tag tone="cyan">+{r.delta}</Tag>
                      </div>
                      <div className="hint">
                        {formatAchievement(r.score.achievement1e4)} → {formatAchievement(r.target)}，
                        目标单曲约 {r.targetRating ?? '未知'}；净增基于当前 B50 重排估算。
                      </div>
                      <div className="actions">
                        <button className="btn small" onClick={async () => {
                          try {
                            onBundle(await addGoal({ chartId: r.score.chartId, title: r.score.title, targetKind: 'achievement', targetAchievement1e4: r.target, tags: '稳妥推分' }))
                            notify('已加入训练计划', 'success')
                          } catch (e) { notify(String(e), 'error') }
                        }}>加入计划</button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : <Empty title="暂无正收益推荐">可能已接近上限，或缺少可靠定数/分组。可前往 B50 模拟器查看目标。</Empty>}
            </Card>
          </div>

          <Card title="B35 / B15 速览" extra={<a className="btn small" href="#/b50">打开 B50</a>}>
            <div className="b50-grid">
              {[...bundle.b50.old.slice(0, 5), ...bundle.b50.new.slice(0, 5)].map((item) => (
                <B50Card key={`${item.group}-${item.scoreId}`} item={item} onClick={() => setDetail(scores.find((s) => s.id === item.scoreId) ?? null)} />
              ))}
            </div>
          </Card>
        </>
      )}

      <Drawer open={!!detail} onClose={() => setDetail(null)} title={detail?.title}>
        {detail && <ScoreDetail score={detail} />}
      </Drawer>
    </div>
  )
}

function ScoreDetail({ score }: { score: ScoreRow }) {
  return (
    <dl className="kv">
      <dt>难度</dt><dd><DiffBadge index={score.difficultyIndex} display={score.levelDisplay} /></dd>
      <dt>达成率</dt><dd className="mono">{formatAchievement(score.achievement1e4)}（{gradeName(score.achievement1e4)}）</dd>
      <dt>定数</dt><dd>{formatConstant(score.constantX10)}</dd>
      <dt>DX 分</dt><dd>{score.dxScore ?? '未提供'}</dd>
      <dt>FC / FS</dt><dd>{[score.fc, score.fs].filter(Boolean).join(' / ') || '未提供'}</dd>
      <dt>来源</dt><dd><Tag>{({ manual: "手动", csv: "CSV", json: "JSON", migration: "备份恢复", lxns: "LXNS", divingfish: "水鱼", demo: "演示" } as Record<string, string>)[score.sourceKind] ?? score.sourceKind}</Tag></dd>
      <dt>游玩时间</dt><dd>{formatDate(score.playedAt)}</dd>
      <dt>B50 分组</dt><dd>{score.b50Group === 'old' ? '旧曲组' : score.b50Group === 'new' ? '新曲组' : score.b50Group === 'excluded' ? '不参与 B50（宴/禁用）' : '未知，不猜 SD/DX'}</dd>
    </dl>
  )
}

export function LibraryPage({ bundle, onBundle, notify }: PageProps) {
  const [q, setQ] = useState('')
  const [diff, setDiff] = useState('')
  const [type, setType] = useState('')
  const [group, setGroup] = useState('')
  const [selected, setSelected] = useState<ChartRow | null>(null)
  const currentSelected = selected ? bundle.charts.find((c) => c.chartId === selected.chartId) ?? selected : null

  const rows = useMemo(() => {
    const query = q.trim().toLowerCase()
    return bundle.charts.filter((c) => {
      if (diff && c.difficultyIndex !== Number(diff)) return false
      if (type && c.chartType !== type) return false
      if (group && c.b50Group !== group) return false
      if (query && !`${c.title} ${c.artist ?? ''}`.toLowerCase().includes(query)) return false
      return true
    }).sort((a, b) => a.title.localeCompare(b.title) || a.difficultyIndex - b.difficultyIndex)
  }, [bundle.charts, q, diff, type, group])

  return (
    <div className="page">
      <div className="page-head"><div><h2>曲库</h2><p>选项由当前数据库实际生成；未知定数和 B50 分组会明确标记，不使用显示等级冒充定数。</p></div></div>
      <div className="card">
        <div className="filter-bar">
          <div className="field"><label>搜索曲名 / 艺术家</label><input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="支持大小写与空格模糊匹配" /></div>
          <div className="field"><label>难度</label><select className="input" value={diff} onChange={(e) => setDiff(e.target.value)}>{DIFF_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
          <div className="field"><label>类型</label><select className="input" value={type} onChange={(e) => setType(e.target.value)}><option value="">全部</option><option value="SD">SD</option><option value="DX">DX</option><option value="UTAGE">宴</option></select></div>
          <div className="field"><label>B50 分组</label><select className="input" value={group} onChange={(e) => setGroup(e.target.value)}><option value="">全部</option><option value="old">旧曲</option><option value="new">新曲</option><option value="unknown">未知</option><option value="excluded">不参与 B50</option></select></div>
          <button className="btn ghost" onClick={() => { setQ(''); setDiff(''); setType(''); setGroup('') }}>重置</button>
        </div>
      </div>
      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>曲目</th><th>类型</th><th>难度</th><th>定数</th><th>物量</th><th>分组</th><th>版本/来源</th></tr></thead>
          <tbody>
            {rows.slice(0, 500).map((c) => (
              <tr key={c.chartId} onClick={() => setSelected(c)} style={{ cursor: 'pointer' }}>
                <td className="title-cell"><div className="title-main">{c.title}</div><div className="title-sub">{c.artist ?? '未知艺术家'}</div></td>
                <td>{c.chartType}</td>
                <td><DiffBadge index={c.difficultyIndex} display={c.levelDisplay} /></td>
                <td className="num">{formatConstant(c.constantX10)}</td>
                <td className="num">{c.notesTotal ?? '—'}</td>
                <td><Tag tone={c.b50Group === 'old' ? 'cyan' : c.b50Group === 'new' ? 'gold' : ''}>{c.b50Group}</Tag></td>
                <td>{c.availability}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <Empty title="没有匹配谱面">可在导入页同步 LXNS 公共曲库，或导入包含曲名的成绩。</Empty>}
      </div>
      <div className="hint">显示前 500 条，共 {rows.length} 条；虚拟滚动将在更大曲库性能优化阶段加入。</div>

      <Drawer open={!!currentSelected} onClose={() => setSelected(null)} title={currentSelected?.title}>
        {currentSelected && (
          <>
            <dl className="kv">
              <dt>艺术家</dt><dd>{currentSelected.artist}</dd>
              <dt>难度</dt><dd><DiffBadge index={currentSelected.difficultyIndex} display={currentSelected.levelDisplay} /></dd>
              <dt>定数</dt><dd>{formatConstant(currentSelected.constantX10)}</dd>
              <dt>类型</dt><dd>{currentSelected.chartType}</dd>
              <dt>物量</dt><dd>{currentSelected.notesTotal ?? '未知'}（T/H/S/Touch/Break：{[currentSelected.tap, currentSelected.hold, currentSelected.slide, currentSelected.touch, currentSelected.break].map((x) => x ?? '—').join(' / ')}）</dd>
              <dt>谱师</dt><dd>{currentSelected.noteDesigner ?? '未知'}</dd>
              <dt>B50 分组</dt><dd>{currentSelected.b50Group} · 当前档案独立设置</dd>
            </dl>
            <div className="field" style={{ marginBottom: 12 }}>
              <label>单谱面分组覆盖（不影响其他档案）</label>
              <select key={currentSelected.chartId} className="input" defaultValue="auto" onChange={async (e) => {
                try { onBundle(await setChartGroup(currentSelected.chartId, e.target.value)); notify('分组设置已保存并重算 B50', 'success') }
                catch (err) { notify(String(err), 'error') }
              }}>
                <option value="auto">跟随当前版本规则自动计算</option>
                <option value="old">固定为旧曲组</option>
                <option value="new">固定为新曲组</option>
                <option value="excluded">排除出 B50</option>
                <option value="unknown">标为未知（暂不计入）</option>
              </select>
            </div>
            <button className="btn primary" onClick={async () => {
              try {
                onBundle(await addGoal({ chartId: currentSelected.chartId, title: currentSelected.title, targetKind: 'custom', tags: '曲库加入' }))
                notify('已加入训练计划', 'success')
              } catch (e) { notify(String(e), 'error') }
            }}>加入训练计划</button>
          </>
        )}
      </Drawer>
    </div>
  )
}


export function ScoresPage({ bundle, onBundle, notify }: PageProps) {
  const [q, setQ] = useState('')
  const [source, setSource] = useState('')
  const [diff, setDiff] = useState('')
  const [page, setPage] = useState(1)
  const pageSize = 50
  const rows = bundle.scores.filter((s) => {
    if (q && !s.title.toLowerCase().includes(q.toLowerCase())) return false
    if (source && s.sourceKind !== source) return false
    if (diff && s.difficultyIndex !== Number(diff)) return false
    return true
  })
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize))
  const safePage = Math.min(page, pageCount)
  const visible = rows.slice((safePage - 1) * pageSize, safePage * pageSize)
  const options = b50OptionsFromSettings(bundle.settings)
  return (
    <div className="page">
      <div className="page-head"><div><h2>成绩</h2><p>成绩观察记录按时间倒序展示；远程同步来源受保护，不会被单条本地删除误删。</p></div></div>
      <div className="card">
        <div className="filter-bar">
          <input className="input" placeholder="搜索曲名" value={q} onChange={(e) => { setQ(e.target.value); setPage(1) }} />
          <select className="input" value={diff} onChange={(e) => { setDiff(e.target.value); setPage(1) }}>{DIFF_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
          <select className="input" value={source} onChange={(e) => { setSource(e.target.value); setPage(1) }}>
            <option value="">全部来源</option><option value="manual">手动</option><option value="csv">CSV</option><option value="json">JSON</option><option value="migration">备份恢复</option><option value="lxns">LXNS</option><option value="divingfish">水鱼</option><option value="demo">演示</option>
          </select>
          <span className="hint">共 {rows.length} 条匹配</span>
          <span />
        </div>
      </div>
      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>曲目</th><th>难度</th><th>达成率</th><th>DX</th><th>FC/FS</th><th>单曲 Rating</th><th>来源</th><th>时间</th><th /></tr></thead>
          <tbody>
            {visible.map((s) => {
              const rating = options.preferReported !== false
                ? (s.reportedRating ?? singleRating(s.constantX10, s.achievement1e4, s.fc, options.apBonus))
                : (singleRating(s.constantX10, s.achievement1e4, s.fc, options.apBonus) ?? s.reportedRating)
              return (
                <tr key={s.id}>
                  <td className="title-cell"><div className="title-main">{s.title}</div><div className="title-sub">{s.chartType}</div></td>
                  <td><DiffBadge index={s.difficultyIndex} display={s.levelDisplay} /></td>
                  <td className="num"><strong>{formatAchievement(s.achievement1e4)}</strong><div className="title-sub">{gradeName(s.achievement1e4)}</div></td>
                  <td className="num">{s.dxScore ?? '—'}</td>
                  <td>{[s.fc, s.fs].filter(Boolean).join('/') || '—'}</td>
                  <td className="num">{rating ?? '未知'}</td>
                  <td><Tag>{s.sourceKind}</Tag></td>
                  <td className="num">{formatDate(s.playedAt ?? s.observedAt)}</td>
                  <td>{['manual', 'csv', 'json', 'demo', 'migration'].includes(s.sourceKind) && (
                    <button className="btn small danger" onClick={async () => {
                      if (!window.confirm(`删除本地成绩「${s.title}」？此操作仅影响本机数据库。`)) return
                      try { onBundle(await deleteScore(s.id)); notify('已删除', 'success') } catch (e) { notify(String(e), 'error') }
                    }}>删除</button>
                  )}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {!rows.length && <Empty title="没有符合条件的成绩" />}
      </div>
      {rows.length > pageSize && (
        <div className="actions" style={{ justifyContent: 'space-between' }}>
          <button className="btn small" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>上一页</button>
          <span className="hint">第 {safePage} / {pageCount} 页（每页 {pageSize} 条）</span>
          <button className="btn small" disabled={safePage >= pageCount} onClick={() => setPage(safePage + 1)}>下一页</button>
        </div>
      )}
    </div>
  )
}

export function B50Page({ bundle }: PageProps) {
  const [tab, setTab] = useState<'old' | 'new'>('old')
  const chartOptions = useMemo(() => {
    const byId = new Map<string, ScoreRow>()
    for (const s of bundle.scores) if (s.chartId && !byId.has(s.chartId)) byId.set(s.chartId, s)
    return [...byId.values()].sort((a, b) => a.title.localeCompare(b.title) || a.difficultyIndex - b.difficultyIndex)
  }, [bundle.scores])
  const [chartId, setChartId] = useState('')
  const [target, setTarget] = useState(1_005_000)
  const [targetFcChoice, setTargetFcChoice] = useState<'keep' | '' | 'FC' | 'FC+' | 'AP' | 'AP+'>('keep')
  const effectiveChartId = chartOptions.some((c) => c.chartId === chartId) ? chartId : (chartOptions[0]?.chartId ?? '')
  const chart = chartOptions.find((s) => s.chartId === effectiveChartId)
  const options = b50OptionsFromSettings(bundle.settings)
  const targetFc = targetFcChoice === 'keep' ? undefined : targetFcChoice === '' ? null : targetFcChoice
  const sim = chart?.chartId ? simulateChart(bundle.scores, chart.chartId, target, targetFc, options) : null
  const items = tab === 'old' ? bundle.b50.old : bundle.b50.new

  return (
    <div className="page">
      <div className="page-head">
        <div><h2>B50 与 Rating 模拟</h2><p>按当前档案分组和规则独立排序；同一谱面在模拟中只替换一次当前最佳候选，不污染真实历史记录。</p></div>
        <div className="actions">
          <Tag tone="cyan">B35 {bundle.b50.oldTotal}</Tag><Tag tone="gold">B15 {bundle.b50.newTotal}</Tag>
          <Tag>总计 {bundle.b50.total}</Tag>
        </div>
      </div>
      {(bundle.b50.unknownGroupCount > 0 || bundle.b50.missingConstantCount > 0) && (
        <Card><p className="hint">当前覆盖状态：{bundle.b50.coverage}；未知分组谱面 {bundle.b50.unknownGroupCount} 个，缺定数且无来源 Rating 的谱面 {bundle.b50.missingConstantCount} 个。</p></Card>
      )}
      <div className="grid cols-2">
        <Card title="模拟器（不写入真实成绩）">
          <div className="grid" style={{ gap: 12 }}>
            <div className="field"><label>谱面（每个谱面仅一项）</label>
              <select className="input" value={effectiveChartId} onChange={(e) => {
                const nextId = e.target.value
                setChartId(nextId)
                const nextChart = chartOptions.find((s) => s.chartId === nextId)
                if (nextChart) setTarget(Math.min(1_005_000, Math.max(990_000, nextChart.achievement1e4)))
              }}>
                {chartOptions.map((s) => <option key={s.chartId} value={s.chartId!}>{s.title} · {s.chartType} {DIFFICULTY_NAMES[s.difficultyIndex]} · 当前 {formatAchievement(s.achievement1e4)}</option>)}
              </select>
            </div>
            <div className="field"><label>目标达成率：{formatAchievement(target)}</label>
              <input type="range" min={0} max="1005000" step="1" value={target} onChange={(e) => setTarget(Number(e.target.value))} />
            </div>
            <div className="field"><label>目标 FC 状态</label>
              <select className="input" value={targetFcChoice} onChange={(e) => setTargetFcChoice(e.target.value as typeof targetFcChoice)}>
                <option value="keep">保持该谱面最佳记录的 FC</option>
                <option value="">无 FC（同时清除原 FC）</option>
                <option value="FC">FC</option><option value="FC+">FC+</option><option value="AP">AP</option><option value="AP+">AP+</option>
              </select>
            </div>
            <div className="actions">
              {[990000, 995000, 1_000_000, 1_004_999, 1_005_000].map((v) => <button key={v} className={`btn small ${target === v ? 'active' : ''}`} onClick={() => setTarget(v)}>{formatAchievement(v)}</button>)}
            </div>
            {sim && (
              <div className="grid cols-3">
                <Stat label="当前总分" value={sim.before} />
                <Stat label="模拟总分" value={sim.after} tone="cyan" />
                <Stat label="净增" value={sim.delta >= 0 ? `+${sim.delta}` : sim.delta} tone={sim.delta > 0 ? 'gold' : ''} />
              </div>
            )}
            <p className="hint">当前目标单曲 Rating：{sim?.targetRating ?? '未知'}。{options.apBonus ? '当前规则 AP/AP+ 在向下取整后 +1，并参与入选排序。' : '当前为 CiRCLE 前规则，AP 无额外 +1。'}</p>
          </div>
        </Card>
        <Card title="组内门槛与口径">
          <div className="kv">
            <dt>B35 最低</dt><dd>{bundle.b50.old.at(-1) ? `${bundle.b50.old.at(-1)!.rating} · ${bundle.b50.old.at(-1)!.title}` : '未满 35 首'}</dd>
            <dt>B15 最低</dt><dd>{bundle.b50.new.at(-1) ? `${bundle.b50.new.at(-1)!.rating} · ${bundle.b50.new.at(-1)!.title}` : '未满 15 首'}</dd>
            <dt>当前规则</dt><dd>{bundle.ruleset?.displayName ? String(bundle.ruleset.displayName) : String(bundle.settings?.ruleset ?? 'auto')}</dd>
            <dt>Rating 来源</dt><dd>{options.preferReported !== false ? '优先使用来源 dx_rating，缺失时按当前公式估算' : '优先本地公式统一估算，来源值留作参考'}</dd>
          </div>
        </Card>
      </div>
      <Card extra={<div className="actions"><button className={`btn small ${tab === 'old' ? 'active' : ''}`} onClick={() => setTab('old')}>B35</button><button className={`btn small ${tab === 'new' ? 'active' : ''}`} onClick={() => setTab('new')}>B15</button></div>}>
        <div className="b50-grid">{items.map((i) => <B50Card key={`${i.group}-${i.chartId}`} item={i} />)}</div>
        {!items.length && <Empty title="该组暂无可验证成绩" />}
      </Card>
    </div>
  )
}
