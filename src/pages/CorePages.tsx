import { useState } from 'react'
import { addGoal, deleteScore, importAliasesData, refreshLxnsAliases, refreshLxnsCatalog, setChartGroup } from '../services/api'
import type { AliasImportResult } from '../services/api'
import {
  formatAchievement, formatConstant, formatDate, gradeName,
  singleRating, b50OptionsFromSettings
} from '../domain/rating'
import type { B50Item, Bundle, ScoreRow } from '../domain/types'
import { Card, DiffBadge, Drawer, Empty, Stat, Tag } from '../components/ui'
import { DIFF_OPTIONS, type PageProps } from './common'
import { LibraryExplorer } from '../features/library/LibraryExplorer'
import { RecommendBoard } from '../features/recommend/RecommendBoard'
import { MultiSimPanel } from '../features/b50/MultiSimPanel'
import { RatingHistoryChart } from '../features/b50/RatingHistoryChart'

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

async function addGoalBatch(goals: Array<{ chartId: string; title: string; targetAchievement1e4: number; targetKind: 'achievement' | 'ap'; tags: string }>, onBundle: (b: Bundle) => void) {
  let latest: Bundle | undefined
  for (const g of goals) latest = await addGoal(g)
  if (latest) onBundle(latest)
  return latest
}

export function OverviewPage({ bundle, onBundle, notify }: PageProps) {
  const [detail, setDetail] = useState<ScoreRow | null>(null)
  const scores = bundle.scores
  const apCount = scores.filter((s) => ['AP', 'AP+', 'APP'].includes((s.fc ?? '').toUpperCase())).length
  const playedCharts = new Set(scores.map((s) => s.chartId).filter(Boolean)).size

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>总览</h2>
          <p>当前 B50 由本地成绩实时计算；来源 Rating 与本地估算并列保留，总 Rating 曲线记录真实快照，不伪造过去成长历史。</p>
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
          <div className="grid cols-2" style={{ alignItems: 'start' }}>
            <RatingHistoryChart
              history={bundle.ratingHistory ?? []}
              currentTotal={bundle.b50.total}
              currentB35={bundle.b50.oldTotal}
              currentB15={bundle.b50.newTotal}
            />
            <RecommendBoard
              charts={bundle.charts}
              scores={scores}
              settings={bundle.settings}
              compact
              onAddGoals={(goals) => addGoalBatch(goals, onBundle)}
              onNotify={notify}
            />
          </div>

          <Card title="B35 / B15 精选速览" extra={<a className="btn small" href="#/b50">查看完整 50 首与多目标模拟</a>}>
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
  const [aliasBusy, setAliasBusy] = useState('')
  const [aliasReport, setAliasReport] = useState<(AliasImportResult & { action: string }) | null>(null)

  async function doOnlineAliases() {
    setAliasBusy('online')
    try {
      const r = await refreshLxnsAliases()
      onBundle(r.bundle)
      setAliasReport({ ...r, action: '在线刷新' })
      notify(`别名更新完成：新增 ${r.inserted} 条，重复/未映射跳过 ${(r.skipped ?? 0) + (r.duplicates ?? 0)} 条${r.via === 'webview-fetch' ? '（内置浏览器通道）' : ''}`, 'success')
    } catch (e) { notify(String(e), 'error') }
    finally { setAliasBusy('') }
  }

  async function doLocalAliases(file: File) {
    setAliasBusy('local')
    try {
      const text = await file.text()
      const payload = JSON.parse(text)
      const r = await importAliasesData(payload)
      onBundle(r.bundle)
      setAliasReport({ ...r, action: '本地导入' })
      notify(`本地别名导入完成：新增 ${r.inserted} 条，跳过未匹配曲目 ${r.skipped ?? 0} 条（请先确保公共曲库已导入）`, 'success')
    } catch (e) { notify(`别名导入失败：${String(e)}`, 'error') }
    finally { setAliasBusy('') }
  }

  return (
    <div className="page">
      <div className="page-head">
        <div><h2>曲库</h2><p>支持曲名/别名/外号、全半角归一、空格多词 AND、定数/BPM 区间、已打/未打、谱师等多维筛选；分组覆盖与目标按当前档案独立保存。</p></div>
      </div>

      <Card title="曲库与别名数据" extra={<Tag tone="cyan">{bundle.charts.length} 个本地谱面条目</Tag>}>
        <div className="actions" style={{ flexWrap: 'wrap' }}>
          <button className="btn" disabled={!!aliasBusy} onClick={async () => {
            setAliasBusy('catalog')
            try {
              const r = await refreshLxnsCatalog()
              onBundle(r.bundle)
              notify(`公共曲库已更新：${r.report?.songs ?? 0} 首、${r.report?.charts ?? 0} 谱面${r.via === 'webview-fetch' ? '（内置浏览器通道）' : ''}，可继续点击“在线刷新曲库别名”`, 'success')
            } catch (e) { notify(String(e), 'error') }
            finally { setAliasBusy('') }
          }}>{aliasBusy === 'catalog' ? '曲库刷新中…' : '在线刷新公共曲库'}</button>
          <button className="btn primary" disabled={!!aliasBusy} onClick={() => void doOnlineAliases()}>{aliasBusy === 'online' ? '别名拉取中…' : '在线刷新曲库别名'}</button>
          <label className="btn">导入本地别名 JSON
            <input type="file" accept=".json,application/json" hidden disabled={!!aliasBusy} onChange={(e) => {
              const f = e.target.files?.[0]; e.target.value = ''
              if (f) void doLocalAliases(f)
            }} />
          </label>
          <span className="hint">官方 LXNS 别名接口格式为 {"{aliases:[{song_id, aliases:[...]}]}"}；不在本地曲库的外部 ID 会跳过计数。</span>
        </div>
        {aliasReport && <p className="hint" style={{ marginTop: 10, marginBottom: 0 }}>最近一次{aliasReport.action}：新增 {aliasReport.inserted} 条 · 跳过未匹配 {aliasReport.skipped ?? 0} · 重复跳过 {aliasReport.duplicates ?? 0}</p>}
      </Card>

      <LibraryExplorer
        charts={bundle.charts}
        scores={bundle.scores}
        onSetChartGroup={async (chartId, group) => {
          const next = await setChartGroup(chartId, group)
          onBundle(next)
          return next
        }}
        onAddGoal={async (chartId, title, targetAchievement1e4) => {
          const next = await addGoal({
            chartId, title,
            targetKind: targetAchievement1e4 ? 'achievement' : 'custom',
            targetAchievement1e4, tags: '曲库加入'
          })
          onBundle(next)
          return next
        }}
        onNotify={notify}
      />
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

export function B50Page({ bundle, notify }: PageProps) {
  const [tab, setTab] = useState<'all' | 'old' | 'new'>('all')
  const [detail, setDetail] = useState<ScoreRow | null>(null)

  return (
    <div className="page">
      <div className="page-head">
        <div><h2>B50 与 Rating 模拟</h2><p>B35 与 B15 默认同屏完整展示；多目标模拟按当前档案分组和规则独立排序，不写入真实成绩。</p></div>
        <div className="actions">
          <Tag tone="cyan">B35 {bundle.b50.oldTotal}（{bundle.b50.old.length}/35）</Tag>
          <Tag tone="gold">B15 {bundle.b50.newTotal}（{bundle.b50.new.length}/15）</Tag>
          <Tag>总计 {bundle.b50.total}</Tag>
        </div>
      </div>
      {(bundle.b50.unknownGroupCount > 0 || bundle.b50.missingConstantCount > 0) && (
        <Card><p className="hint">当前覆盖状态：{bundle.b50.coverage}；未知分组谱面 {bundle.b50.unknownGroupCount} 个，缺定数且无来源 Rating 的谱面 {bundle.b50.missingConstantCount} 个。</p></Card>
      )}

      <MultiSimPanel scores={bundle.scores} charts={bundle.charts} settings={bundle.settings} onNotify={notify} />

      <Card title={`B50 完整成绩卡（共 ${bundle.b50.old.length + bundle.b50.new.length} 首）`} extra={
        <div className="actions">
          <button className={`btn small ${tab === 'all' ? 'active' : ''}`} onClick={() => setTab('all')}>全部同屏</button>
          <button className={`btn small ${tab === 'old' ? 'active' : ''}`} onClick={() => setTab('old')}>只看 B35</button>
          <button className={`btn small ${tab === 'new' ? 'active' : ''}`} onClick={() => setTab('new')}>只看 B15</button>
        </div>
      }>
        {(tab === 'all' || tab === 'old') && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <strong>B35 旧曲组（{bundle.b50.old.length} / 35）</strong>
              <span className="hint">小计 {bundle.b50.oldTotal} · 末位 {bundle.b50.old.at(-1) ? `${bundle.b50.old.at(-1)!.rating} · ${bundle.b50.old.at(-1)!.title}` : '未满'}</span>
            </div>
            <div className="b50-grid">
              {bundle.b50.old.map((i) => <B50Card key={`old-${i.chartId}`} item={i} onClick={() => setDetail(bundle.scores.find((s) => s.id === i.scoreId) ?? null)} />)}
            </div>
            {!bundle.b50.old.length && <Empty title="B35 暂无有效成绩" />}
          </div>
        )}
        {(tab === 'all' || tab === 'new') && (
          <div style={tab === 'all' ? { marginTop: 22 } : undefined}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <strong>B15 新曲组（{bundle.b50.new.length} / 15）</strong>
              <span className="hint">小计 {bundle.b50.newTotal} · 末位 {bundle.b50.new.at(-1) ? `${bundle.b50.new.at(-1)!.rating} · ${bundle.b50.new.at(-1)!.title}` : '未满'}</span>
            </div>
            <div className="b50-grid">
              {bundle.b50.new.map((i) => <B50Card key={`new-${i.chartId}`} item={i} onClick={() => setDetail(bundle.scores.find((s) => s.id === i.scoreId) ?? null)} />)}
            </div>
            {!bundle.b50.new.length && <Empty title="B15 暂无有效成绩" />}
          </div>
        )}
      </Card>

      <Card title="组内门槛与口径">
        <div className="kv">
          <dt>B35 最低</dt><dd>{bundle.b50.old.at(-1) ? `${bundle.b50.old.at(-1)!.rating} · ${bundle.b50.old.at(-1)!.title}` : '未满 35 首'}</dd>
          <dt>B15 最低</dt><dd>{bundle.b50.new.at(-1) ? `${bundle.b50.new.at(-1)!.rating} · ${bundle.b50.new.at(-1)!.title}` : '未满 15 首'}</dd>
          <dt>当前规则</dt><dd>{bundle.ruleset?.displayName ? String(bundle.ruleset.displayName) : String(bundle.settings?.ruleset ?? 'auto')}</dd>
          <dt>Rating 来源</dt><dd>{b50OptionsFromSettings(bundle.settings).preferReported !== false ? '优先使用来源 dx_rating，缺失时按当前公式估算' : '优先本地公式统一估算，来源值留作参考'}</dd>
        </div>
      </Card>

      <Drawer open={!!detail} onClose={() => setDetail(null)} title={detail?.title}>
        {detail && <ScoreDetail score={detail} />}
      </Drawer>
    </div>
  )
}
