import { useCallback, useEffect, useState } from 'react'
import { bootstrap, getBundle, isTauri } from '../services/api'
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

function Onboarding({ onStarted }: { onStarted: (bundle: Bundle) => void }) {
  const [busy, setBusy] = useState('')
  const [name, setName] = useState('')
  async function start(mode: 'demo' | 'empty') {
    setBusy(mode)
    try {
      onStarted(await bootstrap(mode, name || undefined))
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
          <p>v0.1.0-preview 优先完成演示数据、CSV/JSON 导入、曲库筛选、成绩表、B50、训练计划、备份和成绩卡。</p>
        </div>
        <div className="onboard-panel">
          <h2>选择开始方式</h2>
          <div className="field"><label>昵称（可匿名，之后可改）</label><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="本地玩家" /></div>
          <button className="choice" disabled={busy === 'demo'} onClick={() => start('demo')}>
            <h3>使用合成演示数据</h3>
            <p>50 条明确标记为 Demo 的谱面与成绩，用于体验完整流程；不会与真实账户混合。</p>
          </button>
          <button className="choice" disabled={busy === 'empty'} onClick={() => start('empty')}>
            <h3>建立空的本地档案</h3>
            <p>随后手动录入、导入 CSV/JSON，或在桌面端使用 LXNS 只读 Token 同步。</p>
          </button>
          <a className="btn ghost" href="#/import" onClick={() => start('empty')}>直接导入个人成绩</a>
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
    return <Onboarding onStarted={(b) => { setBundle(b); setNeedsOnboarding(false); navigate('overview') }} />
  }

  const props = { bundle, onBundle: setBundle, notify }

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
          v0.1.0-preview<br />
          {isTauri ? 'Tauri · SQLite' : '浏览器预览 · localStorage'}
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <h1>{NAV.find((n) => n.id === route)?.label}</h1>
          <div className="spacer" />
          <span className="pill">{bundle.profile?.demo ? '演示数据' : bundle.profile?.displayName}</span>
          <span className="pill cyan">Rating {bundle.b50.total || '—'}</span>
          <span className="pill warn">{bundle.settings?.gameVersion ? `版本 ${bundle.settings.gameVersion}` : '国服版本未确认'}</span>
        </header>
        <div className="content">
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
