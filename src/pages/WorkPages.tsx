import { useEffect, useMemo, useRef, useState } from 'react'
import {
  exportBundle, importRecords, refreshLxnsCatalog, restoreJson,
  syncLxnsScores, updateGoal, updateSettings
} from '../services/api'
import { csvToRecords, recordsToCsv } from '../services/csv'
import {
  DIFFICULTY_NAMES, formatAchievement, formatConstant, formatDate, gradeName,
  parseAchievement, singleRating, downloadText
} from '../domain/rating'
import type { Goal, ImportRecord, ImportReport } from '../domain/types'
import { Card, DiffBadge, Empty, Histogram, Progress, Scatter, Stat, Tag } from '../components/ui'
import { DIFF_OPTIONS, type PageProps } from './common'

export function AnalysisPage({ bundle }: PageProps) {
  const [diff, setDiff] = useState('')
  const [group, setGroup] = useState('')
  const scores = useMemo(() => bundle.scores.filter((s) => {
    if (diff && s.difficultyIndex !== Number(diff)) return false
    if (group && s.b50Group !== group) return false
    return true
  }), [bundle.scores, diff, group])
  const achievements = scores.map((s) => s.achievement1e4).sort((a, b) => a - b)
  const avg = achievements.length ? achievements.reduce((a, b) => a + b, 0) / achievements.length / 10000 : 0
  const median = achievements.length ? achievements[Math.floor(achievements.length / 2)] / 10000 : 0
  const byDiff = [0, 1, 2, 3, 4].map((d) => {
    const list = bundle.scores.filter((s) => s.difficultyIndex === d)
    return { d, n: list.length, avg: list.length ? list.reduce((sum, s) => sum + s.achievement1e4, 0) / list.length / 10000 : null }
  }).filter((x) => x.n > 0)

  return (
    <div className="page">
      <div className="page-head">
        <div><h2>练习分析</h2><p>只基于真实成绩观察；样本少于 5 时标记证据不足。没有逐判定数据时，不推断 TAP/HOLD/SLIDE/BREAK 手法缺陷。</p></div>
        <div className="actions">
          <select className="input" style={{ width: 150 }} value={diff} onChange={(e) => setDiff(e.target.value)}>{DIFF_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
          <select className="input" style={{ width: 150 }} value={group} onChange={(e) => setGroup(e.target.value)}><option value="">全部分组</option><option value="old">旧曲</option><option value="new">新曲</option><option value="unknown">未知</option></select>
        </div>
      </div>
      <div className="grid cols-4">
        <Stat label="样本数 N" value={scores.length} sub={scores.length < 5 ? '样本不足，不能形成稳定结论' : '当前筛选成绩数'} />
        <Stat label="平均达成率" value={scores.length ? `${avg.toFixed(4)}%` : '—'} />
        <Stat label="中位数" value={scores.length ? `${median.toFixed(4)}%` : '—'} />
        <Stat label="最高" value={achievements.length ? formatAchievement(achievements.at(-1)) : '—'} tone="gold" />
      </div>
      <div className="grid cols-2">
        <Card title="达成率分布"><Histogram values={achievements} /></Card>
        <Card title="定数 × 达成率"><Scatter scores={scores} /></Card>
      </div>
      <div className="grid cols-2">
        <Card title="难度区间汇总">
          {byDiff.length ? <div className="table-wrap"><table className="data"><thead><tr><th>难度</th><th>N</th><th>平均</th><th>覆盖</th></tr></thead><tbody>
            {byDiff.map((x) => <tr key={x.d}><td><DiffBadge index={x.d} /></td><td className="num">{x.n}</td><td className="num">{x.avg?.toFixed(4)}%</td><td><Progress value={x.n} max={Math.max(...byDiff.map((y) => y.n))} /></td></tr>)}
          </tbody></table></div> : <Empty title="暂无样本" />}
        </Card>
        <Card title="判定证据状态">
          <div className="goal-item">
            <div className="goal-row"><strong>TAP / HOLD / SLIDE / TOUCH / BREAK</strong><Tag>未提供</Tag></div>
            <p className="hint">当前导入字段只有达成率、DX 分、FC/FS。DX 分不能反推出各 note type 的 Critical Perfect 数；即使知道 BREAK 总数，也不能假设全部 CP。</p>
          </div>
          <div className="goal-item">
            <div className="goal-row"><strong>社区谱面标签</strong><Tag tone="purple">仅筛选，不诊断</Tag></div>
            <p className="hint">后续可接入 DXRating 元数据；标签表示社区标注，不代表玩家在该手法上实际失误。</p>
          </div>
        </Card>
      </div>
    </div>
  )
}

export function PlansPage({ bundle, onBundle, notify }: PageProps) {
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const goals = bundle.goals.filter((g) => g.status !== 'hidden').sort((a, b) => a.sortOrder - b.sortOrder)

  async function patch(g: Goal, data: Partial<Goal>, message = '已保存') {
    try { onBundle(await updateGoal(g.id, data)); notify(message, 'success') }
    catch (e) { notify(String(e), 'error') }
  }
  async function move(index: number, delta: number) {
    const next = [...goals]
    const target = index + delta
    if (target < 0 || target >= next.length) return
    ;[next[index], next[target]] = [next[target], next[index]]
    let current = bundle
    for (let i = 0; i < next.length; i++) {
      current = await updateGoal(next[i].id, { sortOrder: i })
    }
    onBundle(current)
  }

  return (
    <div className="page">
      <div className="page-head"><div><h2>训练计划</h2><p>顺序、状态和复盘只来自你的手动操作；程序不会把远程 best score 当作练习次数。</p></div></div>
      {!goals.length ? <Empty title="还没有练习目标" action={<a className="btn primary" href="#/library">从曲库选择</a>}>在曲库、推荐或 B50 模拟器中加入目标。</Empty> : (
        <div className="grid" style={{ gap: 12 }}>
          {goals.map((g, i) => (
            <div key={g.id} className={`goal-item ${g.status === 'done' ? 'done' : ''}`} draggable
              onDragStart={() => setDragIndex(i)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => { if (dragIndex !== null) move(dragIndex, i - dragIndex); setDragIndex(null) }}>
              <div className="goal-row">
                <span className="tag">⋮⋮ 拖拽</span>
                <div className="goal-title">{g.title}</div>
                {g.targetAchievement1e4 && <Tag tone="cyan">目标 {formatAchievement(g.targetAchievement1e4)}</Tag>}
                <Tag>{g.status === 'done' ? '已完成' : g.status === 'dropped' ? '已放弃' : '进行中'}</Tag>
                <button className="btn small" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                <button className="btn small" disabled={i === goals.length - 1} onClick={() => move(i, 1)}>↓</button>
                <button className="btn small" onClick={() => patch(g, { status: g.status === 'done' ? 'active' : 'done' }, '状态已更新')}>{g.status === 'done' ? '恢复' : '完成'}</button>
              </div>
              {g.tags && <div>{g.tags.split(';').filter(Boolean).map((t) => <Tag key={t} tone="purple">{t}</Tag>)}</div>}
              <textarea className="input" defaultValue={g.notes ?? ''} placeholder="复盘：读谱、换手、HOLD 占手、星星滑动节奏……" onBlur={(e) => patch(g, { notes: e.target.value }, '复盘已保存')} />
              <div className="actions">
                <button className="btn small" onClick={() => {
                  const value = window.prompt('输入本次达成率，例如 99.8200%；仅记录为尝试事件，不覆盖最佳成绩。')
                  if (!value) return
                  try {
                    const ach = parseAchievement(value)
                    patch(g, { notes: `${g.notes ?? ''}\n[${formatDate(new Date().toISOString())}] 尝试 ${formatAchievement(ach)}` }, '尝试已记录')
                  } catch (e) { notify(String(e), 'error') }
                }}>记录手动尝试</button>
                <button className="btn small danger" onClick={() => patch(g, { status: 'dropped' }, '目标已放弃')}>放弃</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function RecordPreview({ records }: { records: ImportRecord[] }) {
  return (
    <div className="table-wrap" style={{ maxHeight: 280 }}>
      <table className="data">
        <thead><tr><th>#</th><th>曲名</th><th>类型</th><th>难度</th><th>达成率</th><th>时间</th></tr></thead>
        <tbody>{records.slice(0, 20).map((r, i) => <tr key={i}><td>{i + 1}</td><td>{r.song_title}</td><td>{r.chart_type}</td><td>{r.difficulty_index ?? r.difficulty}</td><td>{r.achievement ?? r.achievement_1e4}</td><td>{r.played_at ?? '—'}</td></tr>)}</tbody>
      </table>
    </div>
  )
}

export function ImportPage({ bundle, onBundle, notify }: PageProps) {
  const [records, setRecords] = useState<ImportRecord[]>([])
  const [report, setReport] = useState<ImportReport | null>(null)
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState('')
  const [manual, setManual] = useState<ImportRecord>({ song_title: '', chart_type: 'DX', difficulty_index: 3, achievement: '100.0000', played_at: '' })
  const fileRef = useRef<HTMLInputElement>(null)

  async function commit(kind: string) {
    if (!records.length) return notify('没有可提交的记录', 'error')
    setBusy('import')
    try {
      const result = await importRecords(records, kind)
      onBundle(result.bundle)
      setReport(result.report ?? null)
      setRecords([])
      notify(`导入完成：新增 ${result.report?.inserted ?? 0}，重复 ${result.report?.duplicates ?? 0}`, 'success')
    } catch (e) { notify(String(e), 'error') } finally { setBusy('') }
  }

  async function onFile(file: File) {
    const text = await file.text()
    try {
      let parsed: ImportRecord[]
      if (file.name.toLowerCase().endsWith('.json')) {
        const json = JSON.parse(text)
        parsed = Array.isArray(json) ? json : json.scores ?? json.records ?? []
      } else {
        parsed = csvToRecords(text)
      }
      if (!Array.isArray(parsed)) throw new Error('JSON 顶层必须是数组，或包含 scores/records 数组')
      setRecords(parsed)
      setReport(null)
      notify(`已解析 ${parsed.length} 行，请预览后提交`, 'info')
    } catch (e) { notify(`文件解析失败：${String(e)}`, 'error') }
  }

  async function manualSubmit() {
    try {
      const result = await importRecords([{ ...manual, source_kind: 'manual' }], 'manual')
      onBundle(result.bundle)
      setReport(result.report ?? null)
      notify('手动成绩已保存', 'success')
      setManual({ song_title: '', chart_type: 'DX', difficulty_index: 3, achievement: '100.0000', played_at: '' })
    } catch (e) { notify(String(e), 'error') }
  }

  return (
    <div className="page">
      <div className="page-head"><div><h2>导入与数据管理</h2><p>所有校验通过后才进入事务；重复内容按稳定哈希跳过，远程同步失败不会清空现有数据库。</p></div></div>
      <div className="grid cols-2">
        <Card title="CSV / JSON 文件">
          <div className="import-drop" onClick={() => fileRef.current?.click()} role="button" tabIndex={0}
            onKeyDown={(e) => e.key === 'Enter' && fileRef.current?.click()}>
            <strong>点击选择或拖入文件</strong>
            <p className="hint">UTF-8 CSV（兼容 BOM）或版本化 JSON，建议 ≤25MB。</p>
            <input ref={fileRef} type="file" accept=".csv,.json,text/csv,application/json" hidden
              onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
          </div>
          <div className="actions" style={{ marginTop: 12 }}>
            <a className="btn" href="/templates/import-template.csv" download>下载 CSV 模板</a>
            <button className="btn" onClick={() => downloadText('sample.json', JSON.stringify({ format: 'maimailab-import-v1', scores: [{ source: 'manual', song_title: '示例曲', chart_type: 'DX', difficulty_index: 3, achievement: '100.1234', played_at: '2026-12-28T20:00:00+08:00' }] }, null, 2))}>生成 JSON 示例</button>
            {records.length > 0 && <button className="btn primary" disabled={busy === 'import'} onClick={() => commit('csv')}>提交 {records.length} 行</button>}
          </div>
          {records.length > 0 && <div style={{ marginTop: 12 }}><RecordPreview records={records} /></div>}
          {report && <ReportView report={report} />}
        </Card>

        <Card title="手动录入">
          <div className="grid" style={{ gridTemplateColumns: '2fr 1fr 1fr', gap: 10 }}>
            <div className="field"><label>曲名</label><input className="input" value={manual.song_title} onChange={(e) => setManual({ ...manual, song_title: e.target.value })} /></div>
            <div className="field"><label>类型</label><select className="input" value={manual.chart_type} onChange={(e) => setManual({ ...manual, chart_type: e.target.value })}><option>SD</option><option>DX</option></select></div>
            <div className="field"><label>难度</label><select className="input" value={manual.difficulty_index} onChange={(e) => setManual({ ...manual, difficulty_index: Number(e.target.value) })}>{DIFF_OPTIONS.slice(1).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
            <div className="field"><label>达成率</label><input className="input" value={manual.achievement} onChange={(e) => setManual({ ...manual, achievement: e.target.value })} /></div>
            <div className="field"><label>DX 分（可选）</label><input className="input" value={manual.dx_score ?? ''} onChange={(e) => setManual({ ...manual, dx_score: e.target.value ? Number(e.target.value) : undefined })} /></div>
            <div className="field"><label>FC（可选）</label><select className="input" value={manual.fc ?? ''} onChange={(e) => setManual({ ...manual, fc: e.target.value || undefined })}><option value="">无</option><option>FC</option><option>FC+</option><option>AP</option><option>AP+</option></select></div>
            <div className="field" style={{ gridColumn: '1 / -1' }}><label>游玩时间（可选）</label><input type="datetime-local" className="input" value={manual.played_at?.slice(0, 16) ?? ''} onChange={(e) => setManual({ ...manual, played_at: e.target.value ? new Date(e.target.value).toISOString() : '' })} /></div>
          </div>
          <button className="btn primary" style={{ marginTop: 12 }} onClick={manualSubmit}>保存成绩</button>
        </Card>
      </div>

      <div className="grid cols-2">
        <Card title="LXNS 落雪咖啡屋只读同步">
          <p className="hint">Token 仅在当前程序进程内存中使用；v0.1 不写入明文配置，不请求写接口。请求频率保守限制为手动触发。</p>
          <div className="field" style={{ margin: '10px 0' }}><label>个人 API Token</label><input type="password" className="input" value={token} onChange={(e) => setToken(e.target.value)} placeholder="在 LXNS 个人设置中生成" autoComplete="off" /></div>
          <div className="actions">
            <button className="btn" disabled={busy === 'catalog'} onClick={async () => {
              setBusy('catalog')
              try { const r = await refreshLxnsCatalog(); onBundle(r.bundle); notify(`曲库已更新：${(r as { report?: { songs?: number } }).report?.songs ?? ''}`, 'success') }
              catch (e) { notify(String(e), 'error') } finally { setBusy('') }
            }}>刷新公共曲库</button>
            <button className="btn primary" disabled={!token || busy === 'score'} onClick={async () => {
              setBusy('score')
              try { const r = await syncLxnsScores(token); onBundle(r.bundle); notify('同步完成', 'success'); setToken('') }
              catch (e) { notify(String(e), 'error') } finally { setBusy('') }
            }}>同步我的成绩</button>
          </div>
          {bundle.latestSync && <p className="hint" style={{ marginTop: 10 }}>上次运行：{bundle.latestSync.status} · 新增 {bundle.latestSync.newCount} · 未匹配 {bundle.latestSync.unresolvedCount}</p>}
        </Card>
        <Card title="备份与还原">
          <p className="hint">导出包含成绩、曲库缓存、目标和设置的 JSON；默认匿名化选项在桌面端备份策略中生效。还原采用导入幂等逻辑，不删除现有记录。</p>
          <div className="actions" style={{ marginTop: 12 }}>
            <button className="btn primary" onClick={async () => {
              const data = await exportBundle()
              downloadText(`maimailab-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 2))
            }}>导出 JSON 备份</button>
            <label className="btn">选择备份还原<input type="file" accept=".json" hidden onChange={async (e) => {
              const file = e.target.files?.[0]; if (!file) return
              try {
                const backup = JSON.parse(await file.text())
                const result = await restoreJson(backup)
                onBundle(result.bundle); setReport(result.report ?? null); notify('还原导入完成', 'success')
              } catch (err) { notify(String(err), 'error') }
            }} /></label>
            <button className="btn" onClick={() => downloadText('maimailab-scores.csv', recordsToCsv(bundle.scores.map((s) => ({
              song_title: s.title, chart_type: s.chartType, difficulty_index: s.difficultyIndex,
              achievement_1e4: s.achievement1e4, played_at: s.playedAt ?? undefined, dx_score: s.dxScore ?? undefined, fc: s.fc ?? undefined, fs: s.fs ?? undefined
            }))))}>导出成绩 CSV</button>
          </div>
        </Card>
      </div>
    </div>
  )
}

function ReportView({ report }: { report: ImportReport }) {
  return (
    <div style={{ marginTop: 12, display: 'grid', gap: 8 }}>
      <div className="actions"><Tag tone="green">新增 {report.inserted}</Tag><Tag>重复 {report.duplicates}</Tag><Tag tone="gold">未匹配定数 {report.unresolvedCharts}</Tag></div>
      {report.errors.length > 0 && <div className="error-list">{report.errors.map((e, i) => <div key={i}>第 {e.row} 行：{e.message}</div>)}</div>}
    </div>
  )
}

export function CardWorkshopPage({ bundle, notify }: PageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [nickname, setNickname] = useState(bundle.profile?.demo ? 'Demo Player' : bundle.profile?.displayName ?? 'Player')
  const [anonymous, setAnonymous] = useState(false)
  const [title, setTitle] = useState('MaimaiLab 成绩记录')
  const [selectedId, setSelectedId] = useState(bundle.b50.old[0]?.scoreId ?? bundle.scores[0]?.id ?? '')
  const [template, setTemplate] = useState<'dark' | 'gold' | 'b50'>('dark')
  const selected = bundle.scores.find((s) => s.id === selectedId)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const W = 1080, H = 1350
    ctx.clearRect(0, 0, W, H)
    const bg = template === 'gold' ? '#17130b' : '#0c111b'
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H)
    const grad = ctx.createRadialGradient(180, 120, 20, 180, 120, 620)
    grad.addColorStop(0, template === 'gold' ? 'rgba(233,189,101,.22)' : 'rgba(91,220,230,.18)')
    grad.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H)

    ctx.strokeStyle = template === 'gold' ? '#e9bd65' : '#5bdce6'
    ctx.lineWidth = 10
    ctx.beginPath(); ctx.arc(105, 105, 48, 0, Math.PI * 2); ctx.stroke()
    ctx.fillStyle = '#f0f5fa'; ctx.font = '800 34px "Microsoft YaHei", sans-serif'
    ctx.fillText('MaimaiLab', 175, 100)
    ctx.fillStyle = '#a7b5c6'; ctx.font = '24px "Microsoft YaHei", sans-serif'
    ctx.fillText('YOUR RHYTHM, YOUR PROGRESS', 176, 137)

    ctx.fillStyle = '#f0f5fa'
    ctx.font = '800 58px "Microsoft YaHei", sans-serif'
    wrapText(ctx, title, 80, 260, 920, 72)

    const displayName = anonymous ? '匿名玩家' : nickname
    ctx.fillStyle = '#a7b5c6'; ctx.font = '30px "Microsoft YaHei", sans-serif'
    ctx.fillText(`${displayName} · ${formatDate(new Date().toISOString())}`, 82, 390)

    if (template === 'b50' || !selected) {
      ctx.fillStyle = template === 'gold' ? '#e9bd65' : '#5bdce6'
      ctx.font = '900 150px "Segoe UI", sans-serif'
      ctx.fillText(String(bundle.b50.total || '—'), 80, 590)
      ctx.fillStyle = '#f0f5fa'; ctx.font = '700 42px "Microsoft YaHei", sans-serif'
      ctx.fillText(`B35 ${bundle.b50.oldTotal}  +  B15 ${bundle.b50.newTotal}`, 86, 660)
      const items = [...bundle.b50.old.slice(0, 5), ...bundle.b50.new.slice(0, 3)]
      items.forEach((it, i) => {
        const y = 760 + i * 82
        ctx.fillStyle = '#162133'; roundRect(ctx, 80, y - 48, 920, 64, 16); ctx.fill()
        ctx.fillStyle = '#f0f5fa'; ctx.font = '600 26px "Microsoft YaHei", sans-serif'
        ctx.fillText(ellipsis(it.title, 42), 105, y - 7)
        ctx.fillStyle = '#a7b5c6'; ctx.font = '24px "Segoe UI", sans-serif'
        ctx.fillText(formatAchievement(it.achievement1e4), 650, y - 7)
        ctx.fillStyle = template === 'gold' ? '#e9bd65' : '#5bdce6'; ctx.font = '800 28px "Segoe UI", sans-serif'
        ctx.fillText(String(it.rating), 900, y - 7)
      })
    } else {
      ctx.fillStyle = '#f0f5fa'; ctx.font = '800 64px "Microsoft YaHei", sans-serif'
      wrapText(ctx, selected.title, 82, 500, 910, 76)
      ctx.fillStyle = '#a7b5c6'; ctx.font = '34px "Microsoft YaHei", sans-serif'
      ctx.fillText(`${selected.chartType} · ${DIFFICULTY_NAMES[selected.difficultyIndex]} · 定数 ${formatConstant(selected.constantX10)}`, 86, 650)
      ctx.fillStyle = template === 'gold' ? '#e9bd65' : '#5bdce6'
      ctx.font = '900 132px "Segoe UI", sans-serif'
      ctx.fillText(formatAchievement(selected.achievement1e4), 80, 815)
      const rating = selected.reportedRating ?? singleRating(selected.constantX10, selected.achievement1e4, selected.fc)
      ctx.fillStyle = '#f0f5fa'; ctx.font = '800 54px "Segoe UI", sans-serif'
      ctx.fillText(`Rating ${rating ?? '未知'}  ${gradeName(selected.achievement1e4)}`, 86, 900)
      if (selected.fc) {
        ctx.fillStyle = '#e9bd65'; ctx.font = '900 72px "Segoe UI", sans-serif'
        ctx.fillText(selected.fc, 86, 1010)
      }
    }

    ctx.strokeStyle = '#26364f'; ctx.lineWidth = 2
    ctx.beginPath(); ctx.moveTo(80, 1230); ctx.lineTo(1000, 1230); ctx.stroke()
    ctx.fillStyle = '#718096'; ctx.font = '24px "Microsoft YaHei", sans-serif'
    ctx.fillText('MaimaiLab · 本地生成 · 数据来源：手动/CSV/已授权同步', 82, 1280)
  }, [bundle, nickname, anonymous, title, selectedId, template, selected])

  return (
    <div className="page">
      <div className="page-head"><div><h2>成绩卡工坊</h2><p>离线 Canvas 渲染，不使用官方 Logo 或远程图片；导出内容不含好友码、路径和 Token。</p></div></div>
      <div className="grid" style={{ gridTemplateColumns: '360px 1fr' }}>
        <Card title="卡片设置">
          <div className="grid" style={{ gap: 12 }}>
            <div className="field"><label>昵称</label><input className="input" value={nickname} disabled={anonymous} onChange={(e) => setNickname(e.target.value)} /></div>
            <label className="switch-row"><strong>匿名导出</strong><input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} /></label>
            <div className="field"><label>标题</label><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} /></div>
            <div className="field"><label>成绩</label><select className="input" value={selectedId} onChange={(e) => setSelectedId(e.target.value)}><option value="">B50 总览</option>{bundle.scores.map((s) => <option key={s.id} value={s.id}>{s.title} · {formatAchievement(s.achievement1e4)}</option>)}</select></div>
            <div className="actions">{(['dark', 'gold', 'b50'] as const).map((t) => <button key={t} className={`btn small ${template === t ? 'active' : ''}`} onClick={() => setTemplate(t)}>{t === 'dark' ? '极简深色' : t === 'gold' ? '金色成就' : 'B50 总览'}</button>)}</div>
            <button className="btn primary" onClick={() => {
              const a = document.createElement('a')
              a.download = `maimailab-card-${Date.now()}.png`
              a.href = canvasRef.current?.toDataURL('image/png') ?? ''
              a.click()
              notify('PNG 已导出', 'success')
            }}>导出 1080×1350 PNG</button>
          </div>
        </Card>
        <Card><canvas ref={canvasRef} width={1080} height={1350} className="card-preview" /></Card>
      </div>
    </div>
  )
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, lineHeight: number) {
  let line = ''
  let yy = y
  for (const ch of text) {
    const test = line + ch
    if (ctx.measureText(test).width > maxWidth && line) {
      ctx.fillText(line, x, yy); line = ch; yy += lineHeight
    } else line = test
  }
  ctx.fillText(line, x, yy)
}
function ellipsis(text: string, max: number) { return text.length > max ? `${text.slice(0, max)}…` : text }
function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath()
}

export function SettingsPage({ bundle, onBundle, notify, onReset }: PageProps & { onReset: () => void }) {
  const [version, setVersion] = useState(bundle.settings?.gameVersion ?? '')
  async function patchSettings(patch: Parameters<typeof updateSettings>[0]) {
    try {
      onBundle(await updateSettings(patch))
      notify('设置已保存', 'success')
    } catch (e) {
      notify(String(e), 'error')
    }
  }
  return (
    <div className="page">
      <div className="page-head"><div><h2>设置</h2><p>地区、版本、主题、缓存和危险数据操作。删除演示数据前需要二次确认。</p></div></div>
      <div className="grid cols-2">
        <Card title="外观与地区">
          <label className="switch-row"><div><strong>浅色主题</strong><span>默认深色墨蓝工作台</span></div>
            <input type="checkbox" checked={bundle.settings?.theme === 'light'} onChange={(e) => patchSettings({ theme: e.target.checked ? 'light' : 'dark' })} />
          </label>
          <div className="field" style={{ marginTop: 12 }}><label>服务器 / 地区</label><select className="input" defaultValue="CN"><option value="CN">国服</option><option value="JP">日服（仅元数据隔离）</option><option value="INTL">国际服（仅元数据隔离）</option></select></div>
          <div className="field" style={{ marginTop: 12 }}><label>国服当前游戏版本（不确定请留空）</label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input className="input" value={version} onChange={(e) => setVersion(e.target.value)} placeholder="由用户按机台公告确认后填写" />
              <button className="btn" onClick={() => patchSettings({ gameVersion: version || null })}>保存</button>
            </div>
          </div>
          <p className="hint" style={{ marginTop: 8 }}>版本未知时不猜 B15 新旧曲分组，也不把 SD/DX 谱面类型当作旧曲/新曲组。</p>
        </Card>
        <Card title="数据与隐私">
          <div className="switch-row"><div><strong>允许公共曲库联网刷新</strong><span>仅访问 LXNS/水鱼公开接口；默认手动同步。</span></div>
            <input type="checkbox" checked={bundle.settings?.allowRemoteCatalog ?? true} onChange={(e) => patchSettings({ allowRemoteCatalog: e.target.checked })} /></div>
          <div className="switch-row"><div><strong>导出默认匿名</strong><span>移除昵称、好友码、本地路径和 Token。</span></div>
            <input type="checkbox" checked={bundle.settings?.anonymizeExports ?? true} onChange={(e) => patchSettings({ anonymizeExports: e.target.checked })} /></div>
          <div className="actions" style={{ marginTop: 14 }}>
            <button className="btn danger" onClick={async () => {
              if (!window.confirm('确定清除本机演示数据？此操作不可撤销，建议先导出 JSON 备份。')) return
              const { clearDemo } = await import('../services/api')
              await clearDemo(); onReset(); notify('演示数据已清除', 'success')
            }}>清除演示数据</button>
          </div>
        </Card>
      </div>
      <Card title="版本与来源">
        <dl className="kv">
          <dt>MaimaiLab</dt><dd>0.1.0-preview</dd>
          <dt>计算规则</dt><dd>{bundle.settings?.ruleset}；社区规则需按国服当前版本复核。</dd>
          <dt>LXNS</dt><dd><a href="https://maimai.lxns.net/docs/api/maimai" target="_blank" rel="noreferrer">API 文档</a> · 公共曲库与个人只读 Token；不使用旧 Developer Token。</dd>
          <dt>Diving-Fish</dt><dd><a href="https://maimai.diving-fish.com/manual/docs/developer/zh-api-document/" target="_blank" rel="noreferrer">API 文档</a> · 新 OAuth/PKCE 适配列为下一阶段，当前使用 CSV/JSON。</dd>
          <dt>免责声明</dt><dd>非官方社区工具，不关联 SEGA；不抓取机台、不拦截凭据、不提供外挂或代打。</dd>
        </dl>
      </Card>
    </div>
  )
}
