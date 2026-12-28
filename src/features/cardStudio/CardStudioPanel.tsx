import { useEffect, useMemo, useRef, useState } from 'react'
import type { B50Result, ScoreRow } from '../../domain/types'
import { DIFFICULTY_NAMES, formatAchievement } from '../../domain/rating'
import { Card, Empty, Tag } from '../../components/ui'
import { CARD_SIZES, drawScoreCard } from './cardRenderer'
import type { CardMode, CardSizeId, CardThemeId } from './cardRenderer'

export interface CardStudioPanelProps {
  scores: ScoreRow[]
  b50: B50Result
  defaultNickname?: string
  onSavePng: (filename: string, dataUrl: string) => Promise<{
    saved: boolean; mode?: string; path?: string
  } | void>
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void
}

const SIZE_ORDER: CardSizeId[] = ['portrait', 'story', 'landscape']
const SIZE_RATIO_LABEL: Record<CardSizeId, string> = {
  portrait: '1080×1350 竖版',
  story: '1080×1920 长竖屏',
  landscape: '1920×1080 横版',
}
const SIZE_RATIO_SUB: Record<CardSizeId, string> = {
  portrait: '比例 4:5',
  story: '比例 9:16',
  landscape: '比例 16:9',
}
const MAX_OPTIONS = 300

function stampText(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function CardStudioPanel({ scores, b50, defaultNickname, onSavePng, onNotify }: CardStudioPanelProps) {
  const [mode, setMode] = useState<CardMode>(() => (scores.length > 0 ? 'single' : 'b50'))
  const [theme, setTheme] = useState<CardThemeId>('dark')
  const [sizeId, setSizeId] = useState<CardSizeId>('portrait')
  const [nickname, setNickname] = useState(() => defaultNickname ?? '')
  const [anonymous, setAnonymous] = useState(false)
  const [title, setTitle] = useState('')
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string>(() => scores[0]?.id ?? '')
  const [saving, setSaving] = useState(false)
  const [stamp] = useState(() => stampText(new Date()))
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  const spec = CARD_SIZES[sizeId]
  const { width, height } = spec

  const filteredScores = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return scores
    return scores.filter((s) => s.title.toLowerCase().includes(q))
  }, [scores, query])

  const optionScores = useMemo(() => {
    const head = filteredScores.slice(0, MAX_OPTIONS)
    if (selectedId && !head.some((s) => s.id === selectedId)) {
      const cur = scores.find((s) => s.id === selectedId)
      if (cur) return [cur, ...head]
    }
    return head
  }, [filteredScores, selectedId, scores])

  const currentScore = useMemo(() => {
    if (scores.length === 0) return null
    return scores.find((s) => s.id === selectedId) ?? filteredScores[0] ?? scores[0]
  }, [scores, selectedId, filteredScores])

  const effectiveSelectValue = currentScore?.id ?? ''
  const dateText = stamp

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    drawScoreCard(ctx, {
      mode,
      theme,
      width,
      height,
      nickname: nickname.trim() || '舞萌玩家',
      anonymous,
      title,
      dateText,
      score: mode === 'single' ? currentScore : null,
      b50,
    })
  }, [mode, theme, width, height, nickname, anonymous, title, dateText, currentScore, b50])

  async function handleExport() {
    const canvas = canvasRef.current
    if (!canvas || saving) return
    setSaving(true)
    try {
      const dataUrl = canvas.toDataURL('image/png')
      const r = await onSavePng(`maimailab-card-${Date.now()}.png`, dataUrl)
      if (r && r.saved === false) {
        onNotify('已取消导出 PNG', 'info')
      } else if (r && r.saved) {
        onNotify(r.mode === 'native' && r.path ? `PNG 已保存到：${r.path}` : '已请求浏览器下载 PNG', 'success')
      } else {
        onNotify('PNG 导出完成', 'success')
      }
    } catch (e) {
      onNotify(`导出 PNG 失败：${e instanceof Error ? e.message : String(e)}`, 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start', width: '100%' }}>
      <div style={{ flex: '0 1 360px', width: 360, minWidth: 280 }}>
        <Card title="卡片设置" extra={<Tag tone="cyan">真 50 首布局</Tag>}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="field">
              <label>卡片内容</label>
              <div className="actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className={`btn small ${mode === 'single' ? 'active' : ''}`} onClick={() => setMode('single')}>单曲成绩</button>
                <button type="button" className={`btn small ${mode === 'b50' ? 'active' : ''}`} onClick={() => setMode('b50')}>B50 总览</button>
              </div>
            </div>

            {mode === 'single' ? (
              <>
                <div className="field">
                  <label>搜索曲名筛选（共 {scores.length} 条成绩）</label>
                  <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="输入曲名关键词缩小范围…" />
                </div>
                <div className="field">
                  <label>选择成绩（匹配 {filteredScores.length} 条）</label>
                  <select className="input" value={effectiveSelectValue} onChange={(e) => setSelectedId(e.target.value)} disabled={optionScores.length === 0}>
                    {optionScores.length === 0 && <option value="">无匹配成绩</option>}
                    {optionScores.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title} · {s.chartType} {DIFFICULTY_NAMES[s.difficultyIndex] ?? s.difficultyIndex} · {formatAchievement(s.achievement1e4)}
                      </option>
                    ))}
                  </select>
                  {filteredScores.length > MAX_OPTIONS && (
                    <span style={{ fontSize: 12, color: '#8b9bb4' }}>下拉仅展示前 {MAX_OPTIONS} 条匹配项，请继续输入关键词精确查找。</span>
                  )}
                </div>
              </>
            ) : (
              <div className="card" style={{ padding: 12, background: '#111a29', border: '1px solid #26364f' }}>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
                  <Tag tone="cyan">B35：{Math.min(35, b50.old.length)}/35 首</Tag>
                  <Tag tone="gold">B15：{Math.min(15, b50.new.length)}/15 首</Tag>
                </div>
                <div style={{ fontSize: 13, color: '#a7b5c6', lineHeight: 1.6 }}>
                  按 B35 七行五列、B15 三行五列绘制全部卡位；不足 35/15 首时只画已有成绩，不伪造数据。
                </div>
              </div>
            )}

            <div className="field">
              <label>视觉风格</label>
              <div className="actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className={`btn small ${theme === 'dark' ? 'active' : ''}`} onClick={() => setTheme('dark')}>极简深色</button>
                <button type="button" className={`btn small ${theme === 'gold' ? 'active' : ''}`} onClick={() => setTheme('gold')}>金色成就</button>
              </div>
            </div>

            <div className="field">
              <label>画布尺寸（真实像素导出，预览等比缩放）</label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 8 }}>
                {SIZE_ORDER.map((id) => {
                  return (
                    <button
                      type="button"
                      key={id}
                      className={`btn small ${sizeId === id ? 'active' : ''}`}
                      onClick={() => setSizeId(id)}
                      style={{ padding: '8px 10px', textAlign: 'left', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
                    >
                      <span>{SIZE_RATIO_LABEL[id]}</span>
                      <span style={{ fontSize: 11, opacity: 0.8 }}>{SIZE_RATIO_SUB[id]}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="field">
              <label>昵称</label>
              <input className="input" value={nickname} disabled={anonymous} onChange={(e) => setNickname(e.target.value)} placeholder={defaultNickname || '舞萌玩家'} />
            </div>
            <label className="switch-row">
              <strong>匿名导出</strong>
              <input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} />
            </label>
            <div className="field">
              <label>标题</label>
              <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={mode === 'b50' ? '我的 B50 成绩总览' : '我的成绩卡'} />
            </div>

            <button type="button" className="btn primary" disabled={saving || (mode === 'single' && !currentScore)} onClick={() => void handleExport()} style={{ width: '100%' }}>
              {saving ? '正在导出…' : `导出 ${width}×${height} PNG`}
            </button>
          </div>
        </Card>
      </div>

      <div style={{ flex: '1 1 420px', minWidth: 0 }}>
        <Card title="实时预览" extra={<Tag>{width}×{height} 原像素</Tag>}>
          {scores.length === 0 && mode === 'single' ? (
            <Empty
              title="暂无成绩可绘制单曲卡"
              action={<button type="button" className="btn small primary" onClick={() => setMode('b50')}>切换到 B50 总览</button>}
            >
              请先导入成绩后再生成单曲成绩卡，或直接切换到 B50 总览模式。
            </Empty>
          ) : mode === 'single' && currentScore ? (
            <div style={{ marginBottom: 10, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <Tag tone="cyan">{currentScore.chartType}</Tag>
              <span style={{ fontSize: 13, color: '#c8d4e6' }}>{currentScore.title} · {formatAchievement(currentScore.achievement1e4)}</span>
            </div>
          ) : null}
          <div style={{ display: 'flex', justifyContent: 'center' }}>
            <canvas
              ref={canvasRef}
              width={width}
              height={height}
              style={{ maxWidth: '100%', height: 'auto', borderRadius: 12, border: '1px solid #26364f', background: '#0c111b' }}
            />
          </div>
          <div style={{ marginTop: 10, fontSize: 12, color: '#8b9bb4' }}>
            提示：导出尺寸与预览画布像素严格一致（{width}×{height}），不会拉伸模糊。
          </div>
        </Card>
      </div>
    </div>
  )
}
