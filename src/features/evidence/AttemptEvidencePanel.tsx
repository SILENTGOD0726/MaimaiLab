import { useEffect, useMemo, useState } from 'react'
import type { CSSProperties } from 'react'
import type { Bundle, ChartRow } from '../../domain/types'
import {
  DIFFICULTY_COLORS,
  DIFFICULTY_NAMES,
  formatAchievement,
  formatConstant,
  localDateTimeInputToIso,
  parseAchievement
} from '../../domain/rating'
import { Card, DiffBadge, Tag } from '../../components/ui'
import {
  JUDGMENT_ALL_FIELDS,
  NOTE_TYPE_LABELS,
  NOTE_TYPES,
  validateAttemptInput
} from './attemptEvidenceTypes'
import type {
  AttemptRecordInput,
  JudgmentBucket,
  JudgmentFieldKey,
  NoteType
} from './attemptEvidenceTypes'

export interface AttemptEvidencePanelProps {
  charts: ChartRow[]
  onSaveAttempt: (input: AttemptRecordInput) => Promise<Bundle | void> | Bundle | void
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void
}

type TextBucket = Record<JudgmentFieldKey, string>
type TextJudgments = Record<NoteType, TextBucket>

const SHORT_FIELD_LABELS: Record<JudgmentFieldKey, string> = {
  criticalPerfect: 'CP',
  perfect: 'P',
  great: 'GR',
  good: 'GD',
  miss: 'M',
  fast: 'FAST',
  late: 'LATE'
}

const FIELD_FULL_NAMES: Record<JudgmentFieldKey, string> = {
  criticalPerfect: 'Critical Perfect',
  perfect: 'Perfect',
  great: 'Great',
  good: 'Good',
  miss: 'Miss',
  fast: 'Fast',
  late: 'Late'
}

function emptyTextJudgments(): TextJudgments {
  const out = {} as TextJudgments
  for (const t of NOTE_TYPES) {
    out[t] = {
      criticalPerfect: '',
      perfect: '',
      great: '',
      good: '',
      miss: '',
      fast: '',
      late: ''
    }
  }
  return out
}

function parseIntFieldText(raw: string): number | undefined {
  const s = raw.trim()
  if (!s) return undefined
  if (!/^\d+$/.test(s)) return Number.NaN
  return Number(s)
}

function parseAchSafe(raw: string): number {
  try {
    return parseAchievement(raw)
  } catch {
    return Number.NaN
  }
}

export function AttemptEvidencePanel({
  charts,
  onSaveAttempt,
  onNotify
}: AttemptEvidencePanelProps) {
  const [query, setQuery] = useState('')
  const [selectedChartId, setSelectedChartId] = useState('')
  const [achText, setAchText] = useState('')
  const [dxText, setDxText] = useState('')
  const [fc, setFc] = useState('')
  const [fs, setFs] = useState('')
  const [playedAtLocal, setPlayedAtLocal] = useState('')
  const [notes, setNotes] = useState('')

  const [showJudgments, setShowJudgments] = useState(false)
  const [judgmentTexts, setJudgmentTexts] = useState<TextJudgments>(emptyTextJudgments)
  const [confirmZeroBreak, setConfirmZeroBreak] = useState(false)

  const [imagePreview, setImagePreview] = useState<{ url: string; name: string } | null>(null)
  const [zoom, setZoom] = useState(1)
  const [rotation, setRotation] = useState(0)
  const [pan, setPan] = useState({ x: 0, y: 0 })

  const [saving, setSaving] = useState(false)
  const [submittedOnce, setSubmittedOnce] = useState(false)

  // 切换图片或组件卸载时统一释放 Object URL（文件名取 file.name，不含本机路径）
  useEffect(() => {
    if (!imagePreview) return
    const url = imagePreview.url
    return () => {
      URL.revokeObjectURL(url)
    }
  }, [imagePreview])

  const selectedChart = useMemo(
    () => charts.find((c) => c.chartId === selectedChartId) ?? null,
    [charts, selectedChartId]
  )

  const filteredCharts = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = q
      ? charts.filter(
          (c) =>
            c.title.toLowerCase().includes(q) || (c.artist ?? '').toLowerCase().includes(q)
        )
      : charts
    return list.slice(0, 50)
  }, [charts, query])

  const selectOptions = useMemo(() => {
    if (selectedChart && !filteredCharts.some((c) => c.chartId === selectedChart.chartId)) {
      return [selectedChart, ...filteredCharts]
    }
    return filteredCharts
  }, [filteredCharts, selectedChart])

  function resetView() {
    setZoom(1)
    setRotation(0)
    setPan({ x: 0, y: 0 })
  }

  function handleImageFile(file: File | undefined) {
    if (!file) return
    const cleanName = file.name.replace(/^.*[\\/]/, '')
    const url = URL.createObjectURL(file)
    setImagePreview({ url, name: cleanName })
    resetView()
  }

  function setBucketField(noteType: NoteType, field: JudgmentFieldKey, value: string) {
    setJudgmentTexts((prev) => ({
      ...prev,
      [noteType]: { ...prev[noteType], [field]: value }
    }))
  }

  function buildCandidate(): Partial<AttemptRecordInput> & { confirmZeroUnfilledBreak?: boolean } {
    const judgments: Partial<Record<NoteType, JudgmentBucket>> = {}
    for (const t of NOTE_TYPES) {
      const bucket: JudgmentBucket = {}
      for (const f of JUDGMENT_ALL_FIELDS) {
        const v = parseIntFieldText(judgmentTexts[t][f])
        if (v !== undefined) bucket[f] = v
      }
      judgments[t] = bucket
    }
    const dx = dxText.trim() === '' ? null : (parseIntFieldText(dxText) ?? null)
    return {
      chartId: selectedChartId,
      achievement1e4: achText.trim() === '' ? Number.NaN : parseAchSafe(achText),
      dxScore: dx,
      fc: fc || null,
      fs: fs || null,
      playedAt: playedAtLocal ? localDateTimeInputToIso(playedAtLocal) : null,
      notes,
      judgments,
      confirmZeroUnfilledBreak: confirmZeroBreak
    }
  }

  function buildCleanInput(): AttemptRecordInput {
    const cleanJudgments: Partial<Record<NoteType, JudgmentBucket>> = {}
    let anyBucket = false
    for (const t of NOTE_TYPES) {
      const clean: JudgmentBucket = {}
      let hasValue = false
      for (const f of JUDGMENT_ALL_FIELDS) {
        const v = parseIntFieldText(judgmentTexts[t][f])
        if (typeof v === 'number' && Number.isInteger(v) && v >= 0) {
          clean[f] = v
          hasValue = true
        }
      }
      if (hasValue) {
        cleanJudgments[t] = clean
        anyBucket = true
      }
    }
    return {
      chartId: selectedChartId.trim(),
      achievement1e4: parseAchSafe(achText),
      dxScore: dxText.trim() === '' ? null : (parseIntFieldText(dxText) ?? null),
      fc: fc || null,
      fs: fs || null,
      playedAt: playedAtLocal ? localDateTimeInputToIso(playedAtLocal) : null,
      notes: notes.trim(),
      judgments: anyBucket ? cleanJudgments : null,
      evidenceImageName: imagePreview ? imagePreview.name : null
    }
  }

  const liveValidation = validateAttemptInput(buildCandidate(), selectedChart)
  const achInvalid = achText.trim() !== '' && !Number.isFinite(parseAchSafe(achText))
  const achPreviewText = !achInvalid && achText.trim() !== ''
    ? formatAchievement(parseAchSafe(achText))
    : '—'

  function fillPrdExample() {
    setAchText('101.0000')
    setFc('AP+')
    setJudgmentTexts((prev) => ({
      ...prev,
      break: { ...prev.break, criticalPerfect: '30' }
    }))
    setConfirmZeroBreak(true)
    setShowJudgments(true)
    if (!selectedChart || selectedChart.notesTotal !== 947 || selectedChart.break !== 30) {
      onNotify(
        '已填入 PRD 示例数值；当前谱面物量不是 947 / BREAK 30（或未选谱面），仅填数值并按当前谱面物量校验',
        'info'
      )
    } else {
      onNotify('已填入 PRD 示例：101.0000% / AP+ / BREAK CP 30（物量 947、BREAK 30 匹配）', 'info')
    }
  }

  function clearJudgments() {
    setJudgmentTexts(emptyTextJudgments())
    setConfirmZeroBreak(false)
  }

  async function handleSubmit() {
    setSubmittedOnce(true)
    const validation = validateAttemptInput(buildCandidate(), selectedChart)
    if (!validation.ok) {
      onNotify(validation.errors.join('；'), 'error')
      return
    }
    const cleanInput = buildCleanInput()
    setSaving(true)
    try {
      await onSaveAttempt(cleanInput)
      onNotify('本次成绩与判定已保存', 'success')
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e)
      onNotify(`保存失败：${detail}`, 'error')
    } finally {
      setSaving(false)
    }
  }

  const panStep = 32
  const smallCtrlStyle: CSSProperties = { padding: '4px 8px', fontSize: 12, minWidth: 0 }
  const inputCompactStyle: CSSProperties = {
    padding: '5px 4px',
    fontSize: 12,
    textAlign: 'center',
    minWidth: 0,
    width: '100%'
  }

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))',
        gap: 16,
        alignItems: 'start'
      }}
    >
      {/* 左侧：本地截图对照区 */}
      <Card title="本地截图对照（证据预览）">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            <Tag tone="gold">OCR 自动识别未启用 · 纯本地看图对照（图片不上传任何服务器）</Tag>
          </div>
          <p className="hint" style={{ margin: 0 }}>
            选择一张本机成绩结算截图放在旁边人工核对；保存时仅记录文件名（不记录、不上传本机完整路径），OCR 自动识别暂未实现。
          </p>
          <div className="actions" style={{ flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <label className="btn small">
              选择截图
              <input
                type="file"
                accept="image/*"
                style={{ display: 'none' }}
                onChange={(e) => {
                  handleImageFile(e.target.files?.[0])
                  e.target.value = ''
                }}
              />
            </label>
            {imagePreview && (
              <button
                type="button"
                className="btn small"
                onClick={() => setImagePreview(null)}
              >
                移除图片
              </button>
            )}
            {imagePreview && (
              <span className="hint" style={{ fontSize: 12, wordBreak: 'break-all' }}>
                文件：{imagePreview.name}
              </span>
            )}
          </div>

          <div
            style={{
              height: 420,
              overflow: 'hidden',
              position: 'relative',
              background: '#0b111c',
              border: `1px solid var(--line, #26364f)`,
              borderRadius: 12,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
          >
            {imagePreview ? (
              <img
                src={imagePreview.url}
                alt={`成绩截图预览：${imagePreview.name}`}
                draggable={false}
                style={{
                  maxWidth: '100%',
                  maxHeight: '100%',
                  objectFit: 'contain',
                  userSelect: 'none',
                  transformOrigin: 'center center',
                  transform: `scale(${zoom}) rotate(${rotation}deg) translate(${pan.x}px, ${pan.y}px)`
                }}
              />
            ) : (
              <div style={{ textAlign: 'center', padding: 24, color: 'var(--muted, #93a4bd)' }}>
                <p style={{ margin: '0 0 8px', fontSize: 14 }}>可选：导入一张成绩结算截图放在旁边对照手填</p>
                <p style={{ margin: 0, fontSize: 12 }}>支持本地图片预览、缩放、旋转与平移；不会上传网络</p>
              </div>
            )}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <button
              type="button"
              className="btn small"
              style={smallCtrlStyle}
              disabled={!imagePreview}
              aria-label="放大"
              onClick={() => setZoom((z) => Math.min(3, Math.round((z + 0.25) * 100) / 100))}
            >
              +
            </button>
            <button
              type="button"
              className="btn small"
              style={smallCtrlStyle}
              disabled={!imagePreview}
              aria-label="缩小"
              onClick={() => setZoom((z) => Math.max(0.5, Math.round((z - 0.25) * 100) / 100))}
            >
              -
            </button>
            <span className="hint" style={{ fontSize: 12, minWidth: 44 }}>
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              className="btn small"
              style={smallCtrlStyle}
              disabled={!imagePreview}
              onClick={() => setRotation((r) => (r + 90) % 360)}
            >
              顺时针旋转 90°
            </button>
            <button
              type="button"
              className="btn small"
              style={smallCtrlStyle}
              disabled={!imagePreview || pan.x === 0 && pan.y === 0}
              onClick={() => setPan({ x: 0, y: 0 })}
            >
              回中
            </button>
            <button
              type="button"
              className="btn small"
              style={smallCtrlStyle}
              onClick={resetView}
            >
              重置视图
            </button>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <span className="hint" style={{ fontSize: 12 }}>平移微调：</span>
            <button type="button" className="btn small" style={smallCtrlStyle} disabled={!imagePreview} onClick={() => setPan((p) => ({ ...p, x: p.x - panStep }))}>← 左移</button>
            <button type="button" className="btn small" style={smallCtrlStyle} disabled={!imagePreview} onClick={() => setPan((p) => ({ ...p, x: p.x + panStep }))}>→ 右移</button>
            <button type="button" className="btn small" style={smallCtrlStyle} disabled={!imagePreview} onClick={() => setPan((p) => ({ ...p, y: p.y - panStep }))}>↑ 上移</button>
            <button type="button" className="btn small" style={smallCtrlStyle} disabled={!imagePreview} onClick={() => setPan((p) => ({ ...p, y: p.y + panStep }))}>↓ 下移</button>
          </div>
        </div>
      </Card>

      {/* 右侧：成绩与判定表单 */}
      <Card title="成绩与逐判定录入">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="field" style={{ margin: 0 }}>
            <label>搜索曲名 / 曲师</label>
            <input
              className="input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="输入曲名或 artist 过滤（最多显示前 50 个候选）"
            />
          </div>

          <div className="field" style={{ margin: 0 }}>
            <label>选择谱面（必填）</label>
            <select
              className="input"
              value={selectedChartId}
              onChange={(e) => setSelectedChartId(e.target.value)}
            >
              <option value="">请选择谱面</option>
              {selectOptions.map((c) => (
                <option key={c.chartId} value={c.chartId}>
                  {`${c.title} · ${c.chartType} ${DIFFICULTY_NAMES[c.difficultyIndex] ?? c.difficultyIndex} · 定数 ${formatConstant(c.constantX10)}`}
                </option>
              ))}
            </select>
            {selectedChart && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 6, fontSize: 12 }}>
                <DiffBadge index={selectedChart.difficultyIndex} display={selectedChart.levelDisplay} />
                <span className="hint">
                  物量 {selectedChart.notesTotal ?? '未知'} · BREAK {selectedChart.break ?? '未知'} · 定数 {formatConstant(selectedChart.constantX10)}
                </span>
              </div>
            )}
          </div>

          <div className="grid cols-2" style={{ gap: 10 }}>
            <div className="field" style={{ margin: 0 }}>
              <label>达成率（%）</label>
              <input
                className="input"
                value={achText}
                inputMode="decimal"
                placeholder="例如 100.5000"
                style={achInvalid ? { borderColor: DIFFICULTY_COLORS[2] } : undefined}
                onChange={(e) => setAchText(e.target.value)}
                onBlur={() => {
                  if (!achText.trim()) return
                  const v = parseAchSafe(achText)
                  if (Number.isFinite(v)) setAchText((v / 10000).toFixed(4))
                }}
              />
              <p className="hint" style={{ margin: '4px 0 0', fontSize: 12, color: achInvalid ? DIFFICULTY_COLORS[2] : undefined }}>
                {achInvalid ? '达成率格式非法（需 0–101 内最多四位小数）' : `解析预览：${achPreviewText}（保留四位小数）`}
              </p>
            </div>
            <div className="field" style={{ margin: 0 }}>
              <label>DX 分（可空）</label>
              <input
                className="input"
                value={dxText}
                inputMode="numeric"
                placeholder="整数，可留空"
                onChange={(e) => setDxText(e.target.value)}
              />
            </div>
          </div>

          <div className="grid cols-2" style={{ gap: 10 }}>
            <div className="field" style={{ margin: 0 }}>
              <label>FC（可选）</label>
              <select className="input" value={fc} onChange={(e) => setFc(e.target.value)}>
                <option value="">无</option>
                <option value="FC">FC</option>
                <option value="FC+">FC+</option>
                <option value="AP">AP</option>
                <option value="AP+">AP+</option>
              </select>
            </div>
            <div className="field" style={{ margin: 0 }}>
              <label>FS（可选）</label>
              <select className="input" value={fs} onChange={(e) => setFs(e.target.value)}>
                <option value="">无</option>
                <option value="FS">FS</option>
                <option value="FS+">FS+</option>
                <option value="FDX">FDX</option>
                <option value="FDX+">FDX+</option>
              </select>
            </div>
          </div>

          <div className="grid cols-2" style={{ gap: 10 }}>
            <div className="field" style={{ margin: 0 }}>
              <label>游玩时间（可选，本地时间）</label>
              <input
                type="datetime-local"
                className="input"
                value={playedAtLocal}
                onChange={(e) => setPlayedAtLocal(e.target.value)}
              />
            </div>
            <div className="field" style={{ margin: 0 }}>
              <label>备注（可选）</label>
              <input
                className="input"
                value={notes}
                placeholder="如：七段、鸟加推进、截图对照记录"
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button
              type="button"
              className="btn small"
              aria-expanded={showJudgments}
              onClick={() => setShowJudgments((v) => !v)}
            >
              录入逐判定明细（可选，未填项保持未知）
            </button>
            <button type="button" className="btn small" onClick={fillPrdExample}>
              填入 PRD 测试示例（947 物量 / 30 BREAK CP / 101.0000%）
            </button>
            <button type="button" className="btn small" onClick={clearJudgments}>
              清空判定
            </button>
          </div>

          {showJudgments && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '62px repeat(7, minmax(38px, 1fr))',
                  gap: 4,
                  fontSize: 11,
                  color: 'var(--muted, #93a4bd)',
                  textAlign: 'center'
                }}
              >
                <span>类型</span>
                {JUDGMENT_ALL_FIELDS.map((f) => (
                  <span key={f} title={FIELD_FULL_NAMES[f]}>{SHORT_FIELD_LABELS[f]}</span>
                ))}
              </div>
              {NOTE_TYPES.map((t) => (
                <div
                  key={t}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '62px repeat(7, minmax(38px, 1fr))',
                    gap: 4,
                    alignItems: 'center'
                  }}
                >
                  <span style={{ fontSize: 12, fontWeight: 600, color: t === 'break' ? '#f0b95a' : undefined }}>
                    {NOTE_TYPE_LABELS[t]}
                  </span>
                  {JUDGMENT_ALL_FIELDS.map((f) => (
                    <input
                      key={f}
                      className="input"
                      style={inputCompactStyle}
                      inputMode="numeric"
                      placeholder="—"
                      aria-label={`${NOTE_TYPE_LABELS[t]} ${FIELD_FULL_NAMES[f]}`}
                      value={judgmentTexts[t][f]}
                      onChange={(e) => setBucketField(t, f, e.target.value)}
                    />
                  ))}
                </div>
              ))}
              <p className="hint" style={{ margin: 0, fontSize: 12 }}>
                未填项保持“—”（留空），不会按 0 计入合计；FAST/LATE 单独记录，不计入五种基础判定合计。
              </p>

              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  padding: 10,
                  borderRadius: 10,
                  border: '1px solid var(--line, #26364f)',
                  background: 'var(--bg-2, #131d2e)'
                }}
              >
                <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer', fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={confirmZeroBreak}
                    onChange={(e) => setConfirmZeroBreak(e.target.checked)}
                    style={{ marginTop: 3 }}
                  />
                  <span>确认未填写的 BREAK 判定均为 0（用于精确计算 BREAK CP 命中率）</span>
                </label>
                <div style={{ fontSize: 13, fontWeight: 600 }}>
                  {liveValidation.breakCpSummary
                    ? `BREAK CP：${liveValidation.breakCpSummary}`
                    : 'BREAK CP：证据不足，暂不给出命中率'}
                </div>
                <div className="hint" style={{ fontSize: 12 }}>
                  BREAK 已填判定合计：{liveValidation.noteTotalsByType.break}
                </div>
              </div>
            </div>
          )}

          {liveValidation.warnings.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {liveValidation.warnings.map((w, idx) => (
                <div key={`w-${idx}`} style={{ color: DIFFICULTY_COLORS[1], fontSize: 12 }}>
                  {w}
                </div>
              ))}
            </div>
          )}

          {submittedOnce && liveValidation.errors.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {liveValidation.errors.map((err, idx) => (
                <div key={`e-${idx}`} style={{ color: DIFFICULTY_COLORS[2], fontSize: 12 }}>
                  {err}
                </div>
              ))}
            </div>
          )}

          <div className="actions" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
            <button
              type="button"
              className="btn primary"
              disabled={saving}
              onClick={handleSubmit}
            >
              {saving ? '正在保存…' : '保存本次成绩与判定'}
            </button>
          </div>
        </div>
      </Card>
    </div>
  )
}
