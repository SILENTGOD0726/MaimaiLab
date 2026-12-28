import { useEffect, useMemo, useRef, useState } from 'react'
import { APP_VERSION } from '../version'
import {
  cancelDivingFishOAuth, clearDemo, connectAndSyncDivingFish, disconnectDivingFish, exportBundle,
  getDivingFishStatus, importCatalogData, importRecords, isTauri, refreshLxnsCatalog, reorderGoals as apiReorderGoals,
  restoreJson, savePngDataUrl, saveTextFile, syncDivingFishScores, syncLxnsScores, updateGoal, updateSettings
} from '../services/api'
import type { DivingFishStatus, DivingFishSyncReport } from '../services/api'
import { divingFishStatusLabel, formatDivingFishSyncMessage } from '../services/divingfishReport'
import { csvToRecords, recordsToCsv } from '../services/csv'
import {
  DIFFICULTY_NAMES, formatAchievement, formatConstant, formatDate, gradeName,
  parseAchievement, singleRating, toLocalDateTimeInput, localDateTimeInputToIso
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
  const mid = Math.floor(achievements.length / 2)
  const median1e4 = achievements.length ? (achievements.length % 2 ? achievements[mid] : (achievements[mid - 1] + achievements[mid]) / 2) : 0
  const median = median1e4 / 10000
  const byDiff = [0, 1, 2, 3, 4].map((d) => {
    const list = scores.filter((s) => s.difficultyIndex === d)
    return { d, n: list.length, avg: list.length ? list.reduce((sum, s) => sum + s.achievement1e4, 0) / list.length / 10000 : null }
  }).filter((x) => x.n > 0)

  return (
    <div className="page">
      <div className="page-head">
        <div><h2>练习分析</h2><p>基于当前筛选的成绩观察记录（同一谱面多条观察都会计入，不等同于每谱面最佳）；样本少于 5 时标记证据不足。</p></div>
        <div className="actions">
          <select className="input" style={{ width: 150 }} value={diff} onChange={(e) => setDiff(e.target.value)}>{DIFF_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
          <select className="input" style={{ width: 150 }} value={group} onChange={(e) => setGroup(e.target.value)}><option value="">全部分组</option><option value="old">旧曲</option><option value="new">新曲</option><option value="unknown">未知</option><option value="excluded">不参与 B50</option></select>
        </div>
      </div>
      <div className="grid cols-4">
        <Stat label="成绩观察样本 N" value={scores.length} sub={scores.length < 5 ? '样本不足，不能形成稳定结论' : '已应用当前难度与分组筛选'} />
        <Stat label="平均达成率" value={scores.length ? `${avg.toFixed(4)}%` : '—'} />
        <Stat label="中位数（偶数取均值）" value={scores.length ? `${median.toFixed(4)}%` : '—'} />
        <Stat label="最高" value={achievements.length ? formatAchievement(achievements.at(-1)) : '—'} tone="gold" />
      </div>
      <div className="grid cols-2">
        <Card title="达成率分布（当前筛选）"><Histogram values={achievements} /></Card>
        <Card title="定数 × 达成率（当前筛选）"><Scatter scores={scores} /></Card>
      </div>
      <div className="grid cols-2">
        <Card title="难度区间汇总（遵循当前筛选）">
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
            <div className="goal-row"><strong>统计口径</strong><Tag tone="cyan">成绩观察</Tag></div>
            <p className="hint">本页统计筛选后的所有成绩观察；B50 和模拟器页面则按“每谱面有效 Rating 最佳”去重后计算。</p>
          </div>
        </Card>
      </div>
    </div>
  )
}

async function reorderGoalsSafe(ids: string[]) { return apiReorderGoals(ids) }

export function PlansPage({ bundle, onBundle, notify }: PageProps) {
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [attemptFor, setAttemptFor] = useState<string | null>(null)
  const [attemptAch, setAttemptAch] = useState('99.8000')
  const [attemptNote, setAttemptNote] = useState('')
  const goals = bundle.goals.filter((g) => g.status !== 'hidden').sort((a, b) => a.sortOrder - b.sortOrder)

  async function patch(g: Goal, data: Parameters<typeof updateGoal>[1], message = '已保存') {
    try { onBundle(await updateGoal(g.id, data)); notify(message, 'success'); return true }
    catch (e) { notify(String(e), 'error'); return false }
  }
  async function move(fromIndex: number, toIndex: number) {
    if (fromIndex === toIndex || toIndex < 0 || toIndex >= goals.length) return
    const next = [...goals]
    const [moved] = next.splice(fromIndex, 1)
    next.splice(toIndex, 0, moved)
    try { onBundle(await reorderGoalsSafe(next.map((g) => g.id))); notify('顺序已保存', 'success') }
    catch (e) { notify(String(e), 'error') }
  }

  return (
    <div className="page">
      <div className="page-head"><div><h2>训练计划</h2><p>顺序通过单事务一次保存；尝试事件单独记录，不覆盖最佳成绩或复盘备注。</p></div></div>
      {!goals.length ? <Empty title="还没有练习目标" action={<a className="btn primary" href="#/library">从曲库选择</a>}>在曲库、推荐或 B50 模拟器中加入目标。</Empty> : (
        <div className="grid" style={{ gap: 12 }}>
          {goals.map((g, i) => (
            <div key={g.id} className={`goal-item ${g.status === 'done' ? 'done' : ''}`} draggable
              onDragStart={() => setDragIndex(i)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => { if (dragIndex !== null) void move(dragIndex, i); setDragIndex(null) }}>
              <div className="goal-row">
                <span className="tag">⋮⋮ 拖拽</span>
                <div className="goal-title">{g.title}</div>
                {g.targetAchievement1e4 && <Tag tone="cyan">目标 {formatAchievement(g.targetAchievement1e4)}</Tag>}
                <Tag>{g.status === 'done' ? '已完成' : g.status === 'dropped' ? '已放弃' : '进行中'}</Tag>
                {(g.attemptCount ?? 0) > 0 && <Tag tone="gold">尝试 {g.attemptCount} 次 · 最近 {formatAchievement(g.lastAttempt1e4)}</Tag>}
                <button className="btn small" disabled={i === 0} onClick={() => void move(i, i - 1)}>↑</button>
                <button className="btn small" disabled={i === goals.length - 1} onClick={() => void move(i, i + 1)}>↓</button>
                <button className="btn small" onClick={() => void patch(g, { status: g.status === 'done' ? 'active' : 'done' }, '状态已更新')}>{g.status === 'done' ? '恢复' : '完成'}</button>
              </div>
              {g.tags && <div>{g.tags.split(';').filter(Boolean).map((t) => <Tag key={t} tone="purple">{t}</Tag>)}</div>}
              <textarea className="input" defaultValue={g.notes ?? ''} placeholder="复盘：读谱、换手、HOLD 占手、星星滑动节奏……" onBlur={(e) => { if (e.target.value !== (g.notes ?? '')) void patch(g, { notes: e.target.value }, '复盘已保存') }} />
              {attemptFor === g.id && (
                <div className="card" style={{ padding: 12, marginTop: 8 }}>
                  <div className="grid cols-2" style={{ gap: 10 }}>
                    <div className="field"><label>本次达成率（如 99.8200%）</label><input className="input" value={attemptAch} onChange={(e) => setAttemptAch(e.target.value)} /></div>
                    <div className="field"><label>本次备注（可选，不改写上方复盘）</label><input className="input" value={attemptNote} onChange={(e) => setAttemptNote(e.target.value)} placeholder="例如：尾杀换手稳定" /></div>
                  </div>
                  <div className="actions" style={{ marginTop: 8 }}>
                    <button className="btn small primary" onClick={async () => {
                      try {
                        const ach = parseAchievement(attemptAch)
                        const ok = await patch(g, { attemptAchievement1e4: ach, attemptNote: attemptNote.trim() || undefined }, '尝试事件已记录，最佳成绩与复盘备注未改动')
                        if (ok) { setAttemptFor(null); setAttemptNote('') }
                      } catch (e) { notify(String(e), 'error') }
                    }}>保存尝试</button>
                    <button className="btn small" onClick={() => setAttemptFor(null)}>取消</button>
                  </div>
                </div>
              )}
              <div className="actions">
                <button className="btn small" onClick={() => { setAttemptFor(attemptFor === g.id ? null : g.id); setAttemptNote('') }}>记录手动尝试</button>
                <button className="btn small danger" onClick={() => void patch(g, { status: 'dropped' }, '目标已放弃')}>放弃</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

type RawRecord = ImportRecord

function fieldText(r: RawRecord, ...keys: string[]): string {
  for (const k of keys) {
    const v = r[k]
    if (v !== undefined && v !== null && v !== '') return String(v)
  }
  return ''
}

function RecordPreview({ records }: { records: RawRecord[] }) {
  return (
    <div className="table-wrap" style={{ maxHeight: 280 }}>
      <table className="data">
        <thead><tr><th>#</th><th>曲名</th><th>类型</th><th>难度</th><th>达成率</th><th>时间</th></tr></thead>
        <tbody>{records.slice(0, 20).map((r, i) => (
          <tr key={i}><td>{i + 1}</td><td>{fieldText(r, 'song_title', 'songTitle', 'title')}</td><td>{fieldText(r, 'chart_type', 'chartType', 'type')}</td>
            <td>{fieldText(r, 'difficulty_index', 'difficultyIndex', 'difficulty')}</td><td>{fieldText(r, 'achievement', 'achievements', 'achievement_1e4', 'achievement1e4')}</td>
            <td>{fieldText(r, 'played_at', 'playedAt') || '—'}</td></tr>
        ))}</tbody>
      </table>
      {records.length > 20 && <p className="hint">仅预览前 20 行，提交时会处理全部 {records.length} 行。</p>}
    </div>
  )
}

export function ImportPage({ bundle, onBundle, notify }: PageProps) {
  const [records, setRecords] = useState<RawRecord[]>([])
  const [fileKind, setFileKind] = useState<'csv' | 'json'>('csv')
  const [report, setReport] = useState<ImportReport | null>(null)
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState('')
  const [dragging, setDragging] = useState(false)
  const [manual, setManual] = useState<ImportRecord>({ song_title: '', chart_type: 'DX', difficulty_index: 3, achievement: '100.0000', played_at: '' })
  const fileRef = useRef<HTMLInputElement>(null)
  const [dfStatus, setDfStatus] = useState<DivingFishStatus | null>(null)
  const [dfReport, setDfReport] = useState<DivingFishSyncReport | null>(null)

  useEffect(() => {
    if (isTauri) getDivingFishStatus().then(setDfStatus).catch(() => {})
  }, [busy])

  async function onDivingFishConnect() {
    setBusy('df-connect'); setDfReport(null)
    try {
      const result = await connectAndSyncDivingFish()
      onBundle(result.bundle)
      setDfReport(result.report ?? null)
      notify(result.report ? `水鱼同步完成：${formatDivingFishSyncMessage(result.report)}` : '水鱼授权并同步完成', result.report && result.report.errors.length > 0 ? 'info' : 'success')
    } catch (e) { notify(String(e), 'error') } finally { setBusy('') }
  }

  async function onDivingFishSync() {
    setBusy('df-sync'); setDfReport(null)
    try {
      const result = await syncDivingFishScores()
      onBundle(result.bundle)
      setDfReport(result.report ?? null)
      notify(result.report ? `水鱼同步完成：${formatDivingFishSyncMessage(result.report)}` : '水鱼同步完成', result.report && result.report.errors.length > 0 ? 'info' : 'success')
    } catch (e) { notify(String(e), 'error') } finally { setBusy('') }
  }

  async function onDivingFishCancel() {
    try {
      await cancelDivingFishOAuth()
      notify('已发送取消请求，正在关闭本地回调监听…', 'info')
    } catch (e) { notify(String(e), 'error') }
  }

  async function onDivingFishDisconnect() {
    setBusy('df-disconnect')
    try {
      const res = await disconnectDivingFish()
      setDfReport(null)
      setDfStatus(await getDivingFishStatus())
      notify(res.message, res.remoteRevoked ? 'success' : 'info')
    } catch (e) { notify(String(e), 'error') } finally { setBusy('') }
  }

  async function commit(kind: string) {
    if (!records.length) return notify('没有可提交的记录', 'error')
    setBusy('import')
    try {
      const result = await importRecords(records, kind)
      const r = result.report
      onBundle(result.bundle)
      setReport(r ?? null)
      if (!r) return
      if (r.errors.length > 0) {
        const failedRows = new Set(r.errors.map((e) => e.row))
        setRecords(records.filter((_, i) => failedRows.has(i + 1)))
        notify(r.inserted > 0
          ? `部分导入成功：新增 ${r.inserted}，重复跳过 ${r.duplicates}，失败 ${r.errors.length}。预览已只保留失败行，修正后可重试。`
          : `导入未完成：${r.errors.length} 行存在校验错误，原预览未清空。`, r.inserted > 0 ? 'info' : 'error')
      } else {
        setRecords([])
        notify(r.inserted > 0
          ? `导入完成：新增 ${r.inserted}，重复跳过 ${r.duplicates}${r.unresolvedCharts ? `，${r.unresolvedCharts} 个谱面暂缺定数已隔离` : ''}`
          : `没有新增记录：${r.duplicates} 条重复内容已跳过`, r.inserted > 0 ? 'success' : 'info')
      }
    } catch (e) { notify(String(e), 'error') } finally { setBusy('') }
  }

  async function onFile(file: File) {
    try {
      if (file.size > 25 * 1024 * 1024) throw new Error('文件超过 25MB，建议拆分后导入')
      const text = await file.text()
      let parsed: unknown
      const kind = file.name.toLowerCase().endsWith('.json') ? 'json' : 'csv'
      if (kind === 'json') {
        const json = JSON.parse(text)
        parsed = Array.isArray(json) ? json : (json.scores ?? json.records)
      } else {
        parsed = csvToRecords(text)
      }
      if (!Array.isArray(parsed)) throw new Error('JSON 顶层必须是数组，或包含 scores/records 数组')
      if (parsed.some((x) => !x || typeof x !== 'object' || Array.isArray(x))) throw new Error('数组中的每一行必须是 JSON 对象')
      setRecords(parsed as RawRecord[])
      setFileKind(kind)
      setReport(null)
      notify(`已解析 ${parsed.length} 行，请预览后提交`, 'info')
    } catch (e) { notify(`文件解析失败：${String(e)}`, 'error') }
  }

  async function manualSubmit() {
    try {
      const result = await importRecords([{ ...manual, source_kind: 'manual' }], 'manual')
      const r = result.report
      onBundle(result.bundle)
      setReport(r ?? null)
      if (r && r.inserted === 1 && r.errors.length === 0) {
        notify('手动成绩已保存', 'success')
        setManual({ song_title: '', chart_type: 'DX', difficulty_index: 3, achievement: '100.0000', played_at: '' })
      } else {
        notify(`未保存：${r?.errors.map((e) => e.message).join('；') || (r?.duplicates ? '与已有记录重复' : '未知原因')}`, 'error')
      }
    } catch (e) { notify(String(e), 'error') }
  }

  return (
    <div className="page">
      <div className="page-head"><div><h2>导入与数据管理</h2><p>成绩文件导入采用单事务逐行处理：有效行提交、失败行报告并保留预览；完整备份还原则全量预检，任何一条不合法就整体回滚。</p></div></div>
      <div className="grid cols-2">
        <Card title="CSV / JSON 文件">
          <div className="import-drop" style={dragging ? { borderColor: 'var(--cyan)', background: 'rgba(91,220,230,.08)' } : undefined}
            onClick={() => fileRef.current?.click()} role="button" tabIndex={0}
            onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); const f = e.dataTransfer.files?.[0]; if (f) void onFile(f) }}
            onKeyDown={(e) => e.key === 'Enter' && fileRef.current?.click()}>
            <strong>{dragging ? '松开鼠标导入文件' : '点击选择或拖入文件'}</strong>
            <p className="hint">UTF-8 CSV（兼容 BOM）或 JSON（支持数组、scores、records；兼容 camelCase 与 snake_case），建议 ≤25MB。</p>
            <input ref={fileRef} type="file" accept=".csv,.json,text/csv,application/json" hidden
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); e.target.value = '' }} />
          </div>
          <div className="actions" style={{ marginTop: 12 }}>
            <a className="btn" href="/templates/import-template.csv" download>下载 CSV 模板</a>
            <button className="btn" onClick={async () => {
              const sample = JSON.stringify({ scores: [{ song_title: '示例曲', chart_type: 'DX', difficulty_index: 3, achievement: '100.1234', played_at: '2026-12-28T20:00:00+08:00' }] }, null, 2)
              const r = await saveTextFile('sample.json', sample)
              if (r.saved) notify(r.mode === 'native' ? `示例已保存：${r.path}` : '已请求浏览器下载 JSON 示例', 'success')
            }}>生成 JSON 示例</button>
            {records.length > 0 && <button className="btn primary" disabled={busy === 'import'} onClick={() => void commit(fileKind)}>{report?.errors.length ? `重试剩余 ${records.length} 行` : `提交 ${records.length} 行`}</button>}
          </div>
          {records.length > 0 && <div style={{ marginTop: 12 }}><RecordPreview records={records} /></div>}
          {report && <ReportView report={report} />}
        </Card>

        <Card title="手动录入">
          <div className="grid" style={{ gridTemplateColumns: '2fr 1fr 1fr', gap: 10 }}>
            <div className="field"><label>曲名</label><input className="input" value={manual.song_title} onChange={(e) => setManual({ ...manual, song_title: e.target.value })} /></div>
            <div className="field"><label>类型</label><select className="input" value={manual.chart_type} onChange={(e) => setManual({ ...manual, chart_type: e.target.value })}><option value="SD">SD 标准</option><option value="DX">DX</option><option value="UTAGE">UTAGE 宴</option></select></div>
            <div className="field"><label>难度</label><select className="input" value={manual.difficulty_index} onChange={(e) => setManual({ ...manual, difficulty_index: Number(e.target.value) })}>{DIFF_OPTIONS.slice(1).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
            <div className="field"><label>达成率</label><input className="input" value={manual.achievement} onChange={(e) => setManual({ ...manual, achievement: e.target.value })} /></div>
            <div className="field"><label>DX 分（可选）</label><input className="input" type="number" min={0} value={manual.dx_score ?? ''} onChange={(e) => setManual({ ...manual, dx_score: e.target.value ? Number(e.target.value) : undefined })} /></div>
            <div className="field"><label>FC（可选）</label><select className="input" value={manual.fc ?? ''} onChange={(e) => setManual({ ...manual, fc: e.target.value || undefined })}><option value="">无</option><option value="FC">FC</option><option value="FC+">FC+</option><option value="AP">AP</option><option value="AP+">AP+</option></select></div>
            <div className="field"><label>FS（可选）</label><select className="input" value={manual.fs ?? ''} onChange={(e) => setManual({ ...manual, fs: e.target.value || undefined })}><option value="">无</option><option value="FS">FS</option><option value="FS+">FS+</option><option value="FDX">FDX</option><option value="FDX+">FDX+</option></select></div>
            <div className="field" style={{ gridColumn: '1 / -1' }}><label>游玩时间（按本机时区显示，入库转为 UTC ISO）</label>
              <input type="datetime-local" className="input" value={toLocalDateTimeInput(manual.played_at)} onChange={(e) => setManual({ ...manual, played_at: e.target.value ? localDateTimeInputToIso(e.target.value) : '' })} />
            </div>
          </div>
          <button className="btn primary" style={{ marginTop: 12 }} disabled={busy === 'manual'} onClick={() => void manualSubmit()}>保存成绩</button>
        </Card>
      </div>

      <div className="grid cols-2">
        <Card title="水鱼查分器 OAuth 只读同步">
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
            <Tag tone={dfStatus?.connected ? 'green' : ''}>{divingFishStatusLabel(dfStatus)}</Tag>
            <Tag tone="cyan">只读 prober.records.read</Tag>
            <Tag tone="green">公开客户端 · PKCE S256</Tag>
          </div>
          <p className="hint">官方 OAuth 授权，不索取水鱼密码、Cookie 或 Import-Token，也不具备上传/修改水鱼成绩权限。程序会自动打开浏览器（优先 Edge）完成授权并监听本机 127.0.0.1 随机端口回调，随后拉取全量成绩在本地重算 B50。</p>
          <p className="hint">令牌仅保存在本机数据库同目录的独立文件 <code>divingfish-oauth.json</code> 中（访问令牌约 15 分钟过期，程序在互斥锁内自动刷新并先落盘轮换后的 refresh token）；绝不写入数据库、备份或导出文件。若你在水鱼网页开启了“成绩掩码”或未同意查分器用户协议，结果会受官方策略限制。</p>
          <p className="hint">同步前请确认水鱼查分器设置已关闭“成绩掩码”（开启时官方接口会返回掩码值而非真实成绩）。水鱼接口返回的是各谱面最佳成绩快照、不含游玩时间；再次同步会把提升后的成绩作为新观察追加（B50 自动取该谱面最高值），因此成绩列表的观察条数可能增长。已支持水鱼 DX song_id（基础 ID + 10000）与 LXNS 谱面自动对齐。</p>
          <div className="actions" style={{ flexWrap: 'wrap' }}>
            <button className="btn primary" disabled={!!busy} onClick={onDivingFishConnect}>{busy === 'df-connect' ? '等待浏览器授权…' : (dfStatus?.connected ? '重新授权并同步' : '连接水鱼并同步')}</button>
            {dfStatus?.connected && <button className="btn" disabled={!!busy} onClick={onDivingFishSync}>{busy === 'df-sync' ? '同步中…' : '一键同步已授权成绩'}</button>}
            {busy === 'df-connect' && <button className="btn" onClick={onDivingFishCancel}>取消授权</button>}
            {dfStatus?.connected && <button className="btn" disabled={!!busy} onClick={onDivingFishDisconnect}>断开并撤销授权</button>}
          </div>
          {dfReport && <div className="notice" style={{ marginTop: 12 }}>
            <div>{formatDivingFishSyncMessage(dfReport)}</div>
            {dfReport.errors.length > 0 && <ul style={{ margin: '6px 0 0 18px' }}>{dfReport.errors.slice(0, 5).map((e) => <li key={e.row} className="hint">第 {e.row} 条：{e.message}</li>)}</ul>}
            {dfReport.unresolved > 0 && <p className="hint" style={{ marginBottom: 0 }}>仍存在未匹配谱面：可先在下方导入/刷新 LXNS 曲库；补齐后自动按 DX ID 偏移或唯一同名谱面回填，同名多曲不会强行猜测。</p>}
          </div>}
          <p className="hint" style={{ marginBottom: 0 }}>提示：每天授权读取有官方配额（每位用户每日额度有限，具体以官方限制为准），请勿连续高频点击；授权码 60 秒内有效，超时未回调可点取消后重试。</p>
        </Card>
        <Card title="LXNS 落雪咖啡屋只读同步与曲库">
          <p className="hint">Token 只在本次请求中使用，不写入数据库或明文设置，也不调用写接口。“允许公共曲库联网刷新”只约束公共曲库预取；你主动点击同步个人成绩属于主动联网请求。</p>
          <div className="field" style={{ margin: '10px 0' }}><label>个人 API Token</label><input type="password" className="input" value={token} onChange={(e) => setToken(e.target.value)} placeholder="在 LXNS 个人设置中生成" autoComplete="off" /></div>
          <div className="actions">
            <button className="btn" disabled={busy === 'catalog'} onClick={async () => {
              setBusy('catalog')
              try { const r = await refreshLxnsCatalog(); onBundle(r.bundle); notify(`公共曲库已更新：${r.report?.songs ?? 0} 首、${r.report?.charts ?? 0} 个谱面，回填 ${r.report?.reboundScores ?? 0} 条成绩`, 'success') }
              catch (e) { notify(String(e), 'error') } finally { setBusy('') }
            }}>在线刷新公共曲库</button>
            <label className="btn">导入本地 LXNS 曲库 JSON<input type="file" accept=".json,application/json" hidden onChange={async (e) => {
              const f = e.target.files?.[0]; e.target.value = ''
              if (!f) return
              setBusy('localCatalog')
              try { const data = JSON.parse(await f.text()); const r = await importCatalogData(data); onBundle(r.bundle); notify(`本地曲库导入完成：${r.report?.songs ?? 0} 首，回填 ${r.report?.reboundScores ?? 0} 条`, 'success') }
              catch (err) { notify(String(err), 'error') } finally { setBusy('') }
            }} /></label>
            <button className="btn primary" disabled={!token.trim() || busy === 'score'} onClick={async () => {
              setBusy('score')
              try {
                const r = await syncLxnsScores(token)
                onBundle(r.bundle)
                const rep = r.report
                const errs = rep?.errors.length ?? 0
                notify(`同步结束：新增 ${rep?.new ?? 0}，重复跳过 ${rep?.unchanged ?? 0}，未匹配 ${rep?.unresolved ?? 0}，字段错误 ${errs}${rep?.utageExcluded ? `，宴会场不计 B50 ${rep.utageExcluded}` : ''}`, errs || rep?.unresolved ? 'info' : 'success')
                setToken('')
              } catch (e) { notify(String(e), 'error') } finally { setBusy('') }
            }}>同步我的成绩</button>
          </div>
          {bundle.latestSync && <p className="hint" style={{ marginTop: 10 }}>上次运行：{bundle.latestSync.status} · 新增 {bundle.latestSync.newCount} · 未匹配 {bundle.latestSync.unresolvedCount}{bundle.latestSync.message ? ` · ${bundle.latestSync.message}` : ''}</p>}
        </Card>
        <Card title="备份与还原">
          <p className="hint">备份文件包含成绩、练习目标和设置，不写入 Token。开启“导出默认匿名”时文件内不写昵称（本地档案昵称不变）。还原不会清空已有数据，重复内容跳过；任一条成绩不合法会整体回滚并报错。</p>
          <div className="actions" style={{ marginTop: 12 }}>
            <button className="btn primary" onClick={async () => {
              try {
                const data = await exportBundle()
                const r = await saveTextFile(`maimailab-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 2))
                if (r.saved) notify(r.mode === 'native' ? `JSON 备份已保存到：${r.path}` : '已请求浏览器下载 JSON 备份', 'success')
                else notify('已取消导出备份', 'info')
              } catch (e) { notify(String(e), 'error') }
            }}>导出 JSON 备份</button>
            <label className="btn">选择备份还原<input type="file" accept=".json,application/json" hidden onChange={async (e) => {
              const file = e.target.files?.[0]; e.target.value = ''
              if (!file) return
              try {
                const backup = JSON.parse(await file.text())
                const result = await restoreJson(backup)
                onBundle(result.bundle); setReport(result.report ?? null)
                const r = result.report
                notify(`备份恢复完成：新增 ${r?.inserted ?? 0}，重复跳过 ${r?.duplicates ?? 0}，恢复目标 ${r?.restoredGoals ?? 0}`, 'success')
              } catch (err) { setReport(null); notify(`还原已整体回滚：${String(err)}`, 'error') }
            }} /></label>
            <button className="btn" onClick={async () => {
              try {
                const r = await saveTextFile(`maimailab-scores-${new Date().toISOString().slice(0, 10)}.csv`, recordsToCsv(bundle.scores))
                if (r.saved) notify(r.mode === 'native' ? `成绩 CSV 已保存到：${r.path}` : '已请求浏览器下载成绩 CSV', 'success')
                else notify('已取消导出 CSV', 'info')
              } catch (e) { notify(String(e), 'error') }
            }}>导出成绩 CSV</button>
          </div>
        </Card>
      </div>
    </div>
  )
}

function ReportView({ report }: { report: ImportReport }) {
  return (
    <div style={{ marginTop: 12, display: 'grid', gap: 8 }} role="region" aria-label="导入报告">
      <div className="actions"><Tag tone="green">新增 {report.inserted}</Tag><Tag>重复 {report.duplicates}</Tag><Tag tone="gold">未匹配定数 {report.unresolvedCharts}</Tag>{report.errors.length > 0 && <Tag tone="red">失败 {report.errors.length}</Tag>}{report.restoredGoals !== undefined && <Tag>恢复目标 {report.restoredGoals}</Tag>}</div>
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
            <button className="btn primary" onClick={async () => {
              const canvas = canvasRef.current
              if (!canvas) return
              try {
                const r = await savePngDataUrl(`maimailab-card-${Date.now()}.png`, canvas.toDataURL('image/png'))
                if (r.saved) notify(r.mode === 'native' ? `PNG 已保存到：${r.path}` : '已请求浏览器下载 PNG', 'success')
                else notify('已取消导出 PNG', 'info')
              } catch (e) { notify(String(e), 'error') }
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
  const [versionText, setVersionText] = useState(bundle.settings?.gameVersion ?? '')
  const [nickname, setNickname] = useState(bundle.profile?.displayName ?? '')
  useEffect(() => { setVersionText(bundle.settings?.gameVersion ?? '') }, [bundle.settings?.gameVersion])
  useEffect(() => { setNickname(bundle.profile?.displayName ?? '') }, [bundle.profile?.displayName])
  async function patchSettings(patch: Parameters<typeof updateSettings>[0], message = '设置已保存并生效') {
    try {
      onBundle(await updateSettings(patch))
      notify(message, 'success')
    } catch (e) {
      notify(String(e), 'error')
    }
  }
  const selectedVersionId = bundle.settings?.gameVersionId ?? 26000
  return (
    <div className="page">
      <div className="page-head"><div><h2>设置</h2><p>地区、B50 分组版本、Rating 口径、主题、隐私和数据操作。</p></div></div>
      <div className="grid cols-2">
        <Card title="外观与分组规则">
          <label className="switch-row"><div><strong>浅色主题</strong><span>默认深色墨蓝工作台</span></div>
            <input type="checkbox" checked={bundle.settings?.theme === 'light'} onChange={(e) => void patchSettings({ theme: e.target.checked ? 'light' : 'dark' })} />
          </label>
          <div className="field" style={{ marginTop: 12 }}><label>服务器 / 地区</label>
            <select className="input" value={bundle.settings?.server ?? 'CN'} onChange={(e) => void patchSettings({ server: e.target.value })}>
              <option value="CN">国服</option><option value="JP">日服（仅元数据隔离）</option><option value="INTL">国际服（仅元数据隔离）</option>
            </select>
          </div>
          <div className="field" style={{ marginTop: 12 }}><label>用于 B50 分组的当前主版本</label>
            <select className="input" value={selectedVersionId} onChange={(e) => void patchSettings({ gameVersionId: Number(e.target.value) }, '游戏版本已更新，非人工覆盖的谱面分组已重算')}>
              <option value={26000}>26000 · 舞萌DX 2027（CiRCLE，B15 含 2027+2026 版本族）</option>
              <option value={25500}>25500 · 舞萌DX 2026（PRiSM PLUS）</option>
              <option value={25000}>25000 · 舞萌DX 2025</option>
              <option value={24000}>24000 · 舞萌DX 2024</option>
              {! [26000, 25500, 25000, 24000].includes(selectedVersionId) && <option value={selectedVersionId}>{selectedVersionId} · 自定义版本 ID</option>}
            </select>
          </div>
          <div className="field" style={{ marginTop: 12 }}><label>分组规则</label>
            <select className="input" value={bundle.settings?.ruleset ?? 'auto'} onChange={(e) => void patchSettings({ ruleset: e.target.value })}>
              <option value="auto">自动：版本 ≥ 26000 用 CiRCLE 双版本 + AP+1；更早版本用单版本无 AP 加成</option>
              <option value="circle">强制 CiRCLE 双版本 B15 + AP/AP+ 加成 +1</option>
              <option value="pre_circle">强制 CiRCLE 前规则：单版本 B15、无 AP 加成</option>
            </select>
          </div>
          <div className="field" style={{ marginTop: 12 }}><label>单曲 Rating 优先来源</label>
            <select className="input" value={bundle.settings?.ratingSourcePreference ?? 'reported_first'} onChange={(e) => void patchSettings({ ratingSourcePreference: e.target.value })}>
              <option value="reported_first">优先来源 dx_rating（缺失时本地估算）</option>
              <option value="estimated_first">优先本地公式统一估算（来源值仅作参考）</option>
            </select>
          </div>
          <p className="hint" style={{ marginTop: 8 }}>版本批次（如 25501…25506）会自动归入 25500 主版本族。后补 Re:MASTER 若晚于曲目首出版本则进旧曲组；UTAGE 与 disabled 谱面不参与 B50。锁定解锁进度属于你的个人数据，锁定标记本身不会把谱面误判为禁用。</p>
        </Card>
        <Card title="昵称、隐私与数据">
          <div className="field"><label>本地档案昵称</label>
            <div style={{ display: 'flex', gap: 8 }}><input className="input" value={nickname} onChange={(e) => setNickname(e.target.value)} />
              <button className="btn" onClick={() => void patchSettings({ displayName: nickname } as Parameters<typeof updateSettings>[0])}>保存</button></div>
          </div>
          <div className="field" style={{ marginTop: 12 }}><label>版本显示备注（仅文字，可留空，不影响上方分组计算）</label>
            <div style={{ display: 'flex', gap: 8 }}><input className="input" value={versionText} onChange={(e) => setVersionText(e.target.value)} placeholder="例如：国服 CiRCLE 1.0" />
              <button className="btn" onClick={() => void patchSettings({ gameVersion: versionText.trim() || null })}>保存备注</button></div>
          </div>
          <div className="switch-row" style={{ marginTop: 12 }}><div><strong>允许公共曲库联网刷新</strong><span>关闭后“在线刷新公共曲库”会被后端拒绝，但仍可导入本地 LXNS JSON 或手动同步个人成绩。</span></div>
            <input type="checkbox" checked={bundle.settings?.allowRemoteCatalog ?? true} onChange={(e) => void patchSettings({ allowRemoteCatalog: e.target.checked })} /></div>
          <div className="switch-row"><div><strong>备份文件不写入昵称</strong><span>只移除备份 profile.displayName，不修改本地昵称；练习目标备注文本请自行确认不含隐私。</span></div>
            <input type="checkbox" checked={bundle.settings?.anonymizeExports ?? true} onChange={(e) => void patchSettings({ anonymizeExports: e.target.checked })} /></div>
          <div className="actions" style={{ marginTop: 14 }}>
            <button className="btn danger" onClick={async () => {
              if (!window.confirm('确定清除本机演示数据？若存在真实档案将切回真实档案，此操作不可撤销，建议先导出 JSON 备份。')) return
              try {
                const next = await clearDemo()
                if (!next?.profile) onReset(); else onBundle(next)
                notify('演示数据已清除', 'success')
              } catch (e) { notify(String(e), 'error') }
            }}>清除演示数据</button>
          </div>
        </Card>
      </div>
      <Card title="版本与来源">
        <dl className="kv">
          <dt>MaimaiLab</dt><dd>{APP_VERSION}</dd>
          <dt>当前规则实现</dt><dd>{bundle.ruleset?.displayName ? String(bundle.ruleset.displayName) : String(bundle.settings?.ruleset ?? 'auto')}</dd>
          <dt>规则口径说明</dt><dd>默认采用 DXRating 当前开源口径：AP/AP+ 在向下取整后 +1，并参与每谱面最佳和 B15/B35 排序；AWMC 文档曾表述“先选再加分”，社区资料对此存在差异，可在上方切换规则或关闭 AP 加成口径。</dd>
          <dt>LXNS</dt><dd><a href="https://maimai.lxns.net/docs/api/maimai" target="_blank" rel="noreferrer">API 文档</a> · 公共曲库与个人只读 Token（X-User-Token）。</dd>
          <dt>规则参考</dt><dd><a href="https://github.com/gekichumai/dxrating" target="_blank" rel="noreferrer">DXRating 开源实现</a> · <a href="https://gamerch.com/maimai/533647" target="_blank" rel="noreferrer">Gamerch Rating 说明</a> · <a href="https://wiki.awmc.team/guide/bot/advanced" target="_blank" rel="noreferrer">AWMC 规则说明</a></dd>
          <dt>Diving-Fish</dt><dd>已支持官方 OAuth（公开客户端 + PKCE S256，仅只读 prober.records.read）在线拉取完整成绩并在本地重算 B50；不写入水鱼数据，不使用已停发的 Developer-Token 或私有 Cookie。</dd>
          <dt>免责声明</dt><dd>非官方社区工具，不关联 SEGA；不抓取机台、不拦截凭据、不提供外挂或代打。</dd>
        </dl>
      </Card>
    </div>
  )
}

