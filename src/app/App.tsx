import { useCallback, useEffect, useRef, useState } from 'react'
import { APP_VERSION } from '../version'
import { bootstrap, createProfile, getBundle, isTauri, restoreJson, switchProfile } from '../services/api'
import type { Bundle } from '../domain/types'
import { Logo } from '../components/ui'
import { B50Page, LibraryPage, OverviewPage, ScoresPage } from '../pages/CorePages'
import { AnalysisPage, CardWorkshopPage, ImportPage, PlansPage, SettingsPage } from '../pages/WorkPages'

type Route = 'overview' | 'library' | 'scores' | 'b50' | 'analysis' | 'plans' | 'import' | 'card' | 'settings'

const NAV: Array<{ id: Route; label: string }> = [
  { id: 'overview', label: '总览' },
  { id: 'library', label: '曲库' },
  { id: 'scores', label: '成绩' },
  { id: 'b50', label: 'B50 模拟' },
  { id: 'analysis', label: '练习分析' },
  { id: 'plans', label: '训练计划' },
  { id: 'import', label: '导入管理' },
  { id: 'card', label: '成绩卡' },
  { id: 'settings', label: '设置' }
]

interface Toast { id: number; message: string; tone: 'success' | 'error' | 'info' }

function routeFromHash(): Route {
  const value = window.location.hash.replace('#/', '') as Route
  return NAV.some((n) => n.id === value) ? value : 'overview'
}

function Onboarding({ onStarted }: { onStarted: (bundle: Bundle, target: Route) => void }) {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [name, setName] = useState('')
  const backupFile = useRef<HTMLInputElement>(null)
  async function start(mode: 'demo' | 'empty', target: Route = 'overview') {
    if (busy) return
    setBusy(mode)
    setError('')
    try {
      onStarted(await bootstrap(mode, name || undefined), target)
    } catch (e) {
      setError(String(e))
    } finally { setBusy('') }
  }
  async function openWorkspace(file: File) {
    if (busy) return
    setBusy('restore')
    setError('')
    try {
      const backup = JSON.parse(await file.text())
      if (backup?.format !== 'maimai-lab-workspace-backup') {
        throw new Error('请选择工作区备份。档案备份可在建立档案后到导入管理还原。')
      }
      const result = await restoreJson(backup)
      onStarted(result.bundle, 'overview')
    } catch (e) {
      setError(String(e))
    } finally { setBusy('') }
  }
  return (
    <div className="onboarding">
      <div className="onboard-card">
        <div className="onboard-hero">
          <Logo className="logo" />
          <h1>MaimaiLab</h1>
          <p style={{ fontSize: 18, color: 'var(--text)', fontWeight: 700 }}>舞萌 DX 个人成绩实验室</p>
          <p>离线优先、本地数据库、可解释的 B50 与推分模拟。不抓取机台、不拦截凭据、不宣称官方合作。</p>
          <p>v{APP_VERSION}：按当前档案与游戏版本计算 B35/B15，支持 CSV/JSON、水鱼 OAuth 与 LXNS 只读同步、备份还原与本地成绩卡。</p>
          {error && <div className="error-list" role="alert">{error}</div>}
        </div>
        <div className="onboard-panel">
          <h2>选择开始方式</h2>
          <div className="field"><label>昵称（可匿名，之后可改）</label><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="本地玩家" /></div>
          <button className="choice" disabled={!!busy} onClick={() => start('demo')}>
            <h3>使用合成演示数据</h3>
            <p>50 条明确标记为 Demo 的谱面与成绩，用于体验完整流程；不会与真实账户混合。</p>
          </button>
          <button className="choice" disabled={!!busy} onClick={() => start('empty')}>
            <h3>建立空的本地档案</h3>
            <p>随后手动录入、导入 CSV/JSON，或使用水鱼 OAuth / LXNS Token 只读同步。</p>
          </button>
          <button className="btn ghost" disabled={!!busy} onClick={() => start('empty', 'import')}>直接导入个人成绩</button>
          {isTauri && <>
            <button className="btn" disabled={!!busy} onClick={() => backupFile.current?.click()}>
              {busy === 'restore' ? '正在恢复工作区…' : '恢复工作区备份'}
            </button>
            <input ref={backupFile} type="file" hidden accept=".json,application/json" aria-label="工作区备份文件"
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) void openWorkspace(file)
              }} />
          </>}
          <p className="footer-note">数据保存在本机应用数据目录；浏览器预览模式使用 localStorage，并非 Tauri/SQLite 安装包。</p>
        </div>
      </div>
    </div>
  )
}

export default function App() {
  const [bundle, setBundle] = useState<Bundle | null>(null)
  const [needsOnboarding, setNeedsOnboarding] = useState(false)
  const [route, setRoute] = useState<Route>(routeFromHash())
  const [toasts, setToasts] = useState<Toast[]>([])
  const [profileBusy, setProfileBusy] = useState(false)

  const notify = useCallback((message: string, tone: Toast['tone'] = 'info') => {
    const id = Date.now() + Math.random()
    setToasts((items) => [...items, { id, message, tone }])
    setTimeout(() => setToasts((items) => items.filter((t) => t.id !== id)), 4200)
  }, [])

  useEffect(() => {
    getBundle().then((b) => {
      if (b.needsOnboarding || !b.profile) setNeedsOnboarding(true)
      else setBundle(b)
    }).catch((e) => notify(String(e), 'error'))
    const onHash = () => setRoute(routeFromHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [notify])

  useEffect(() => {
    document.documentElement.dataset.theme = bundle?.settings?.theme ?? 'dark'
  }, [bundle?.settings?.theme])

  const navigate = (id: Route) => {
    window.location.hash = `/${id}`
    setRoute(id)
  }

  if (needsOnboarding || !bundle) {
    return <Onboarding onStarted={(b, target) => { setBundle(b); setNeedsOnboarding(false); navigate(target) }} />
  }

  const props = { bundle, onBundle: setBundle, notify }

  async function onSwitchProfile(nextId: string) {
    if (!nextId || nextId === (bundle?.activeProfileId ?? bundle?.profile?.id) || profileBusy) return
    setProfileBusy(true)
    try {
      const next = await switchProfile(nextId)
      setBundle(next)
      notify(`已切换到档案：${next.profile?.displayName ?? nextId}`, 'success')
    } catch (e) { notify(String(e), 'error') }
    finally { setProfileBusy(false) }
  }

  async function onCreateProfile() {
    if (profileBusy) return
    const name = window.prompt('新档案昵称（成绩、B50 分组、训练计划相互独立）', '')
    if (name === null) return
    if (!name.trim()) { notify('档案昵称不能为空', 'error'); return }
    setProfileBusy(true)
    try {
      const next = await createProfile(name.trim(), 'CN')
      setBundle(next)
      notify(`已创建并切换到档案：${next.profile?.displayName}`, 'success')
    } catch (e) { notify(String(e), 'error') }
    finally { setProfileBusy(false) }
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <Logo />
          <div className="brand-text">
            <div className="brand-title">MaimaiLab</div>
            <div className="brand-sub">Your rhythm, your progress.</div>
          </div>
        </div>
        <nav className="nav" aria-label="主导航">
          {NAV.map((item) => (
            <button key={item.id} className={`nav-item ${route === item.id ? 'active' : ''}`} onClick={() => navigate(item.id)}>
              <i className="nav-dot" /><span>{item.label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          v{APP_VERSION}<br />
          {isTauri ? 'Tauri · SQLite' : '浏览器预览 · localStorage'}
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <h1>{NAV.find((n) => n.id === route)?.label}</h1>
          <div className="spacer" />
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <select
              className="input"
              aria-label="当前档案"
              style={{ width: 'auto', minWidth: 120, maxWidth: 210, padding: '5px 10px', fontSize: 12 }}
              value={bundle.activeProfileId ?? bundle.profile?.id ?? ''}
              disabled={profileBusy}
              onChange={(e) => void onSwitchProfile(e.target.value)}
            >
              {(bundle.profiles?.length ? bundle.profiles : (bundle.profile ? [bundle.profile] : [])).map((p) => (
                <option key={p.id} value={p.id}>{p.demo ? `${p.displayName}（演示）` : p.displayName}</option>
              ))}
            </select>
            <button className="btn small" disabled={profileBusy} title="新建独立的本地档案" onClick={() => void onCreateProfile()}>新建档案</button>
          </div>
          <span className="pill cyan">Rating {bundle.b50.total || '—'}</span>
          <span className="pill warn">{bundle.settings?.gameVersion ? `版本 ${bundle.settings.gameVersion}` : `版本 ${bundle.settings?.gameVersionId ?? 26000}`}</span>
        </header>
        <div className="content" key={bundle.activeProfileId ?? bundle.profile?.id}>
          {route === 'overview' && <OverviewPage {...props} />}
          {route === 'library' && <LibraryPage {...props} />}
          {route === 'scores' && <ScoresPage {...props} />}
          {route === 'b50' && <B50Page {...props} />}
          {route === 'analysis' && <AnalysisPage {...props} />}
          {route === 'plans' && <PlansPage {...props} />}
          {route === 'import' && <ImportPage {...props} />}
          {route === 'card' && <CardWorkshopPage {...props} />}
          {route === 'settings' && <SettingsPage {...props} onReset={() => { setBundle(null); setNeedsOnboarding(true) }} />}
        </div>
      </main>
      <div className="toast-stack">
        {toasts.map((t) => <div key={t.id} className={`toast ${t.tone}`} role="status">{t.message}</div>)}
      </div>
    </div>
  )
}
