import type { B50Item, B50Result, ScoreRow } from '../../domain/types'
import {
  DIFFICULTY_COLORS,
  DIFFICULTY_NAMES,
  formatAchievement,
  formatConstant,
  gradeName,
  singleRating,
} from '../../domain/rating'

export type CardSizeId = 'portrait' | 'story' | 'landscape'
export type CardThemeId = 'dark' | 'gold'
export type CardMode = 'single' | 'b50'

export interface CardSizeSpec {
  id: CardSizeId
  label: string
  width: number
  height: number
}

export const CARD_SIZES: Record<CardSizeId, CardSizeSpec> = {
  portrait: { id: 'portrait', label: '竖版 4:5', width: 1080, height: 1350 },
  story: { id: 'story', label: '长竖屏 9:16', width: 1080, height: 1920 },
  landscape: { id: 'landscape', label: '横版 16:9', width: 1920, height: 1080 },
}

export interface RenderCardOptions {
  mode: CardMode
  theme: CardThemeId
  width: number
  height: number
  nickname: string
  anonymous: boolean
  title: string
  dateText: string
  score?: ScoreRow | null
  b50: B50Result
}

export interface RectCell {
  x: number
  y: number
  w: number
  h: number
  item: B50Item
  group: 'old' | 'new'
}

const FONT_UI = '"Microsoft YaHei", "Segoe UI", sans-serif'
const FONT_MONO = '"Segoe UI", "Consolas", monospace'
const C_BG_DARK = '#0c111b'
const C_BG_GOLD = '#17130b'
const C_CARD = '#162133'
const C_TEXT = '#f0f5fa'
const C_MUTED = '#a7b5c6'
const C_CYAN = '#5bdce6'
const C_GOLD = '#e9bd65'
const C_LINE = '#26364f'
const DIFF_SHORT = ['BASIC', 'ADV', 'EXP', 'MAS', 'Re:M']
const FOOTER_CLEARANCE = 58 // footer line at height - 46, cells end at least 12px above it

interface GridGeom {
  marginX: number
  oldX: number
  newX: number
  oldW: number
  newW: number
  oldH: number
  newH: number
  colGap: number
  rowGap: number
  oldY0: number
  newY0: number
  summaryTop: number
  summaryBottom: number
  landscape: boolean
}

/** Single source of truth for both layoutB50Cells and drawB50Card so labels/grids never drift. */
function b50Geom(width: number, height: number): GridGeom {
  if (width >= height * 1.25) {
    const marginX = Math.max(24, width * (40 / 1920))
    const gapBetween = width * (30 / 1920)
    const innerW = width - marginX * 2 - gapBetween
    const leftW = innerW / 2
    const rightW = innerW - leftW
    const colGap = Math.max(6, width * (10 / 1920))
    const rowGap = Math.max(6, height * (10 / 1080))
    const oldW = (leftW - 4 * colGap) / 5
    const newW = (rightW - 4 * colGap) / 5
    const oldY0 = Math.max(150, height * (162 / 1080))
    const maxBottom = height - FOOTER_CLEARANCE
    const oldH = Math.max(24, Math.floor((maxBottom - oldY0 - 6 * rowGap) / 7))
    const newH = oldH
    return {
      marginX,
      oldX: marginX,
      newX: marginX + leftW + gapBetween,
      oldW,
      newW,
      oldH,
      newH,
      colGap,
      rowGap,
      oldY0,
      newY0: oldY0,
      summaryTop: 72,
      summaryBottom: 124,
      landscape: true,
    }
  }

  const marginX = Math.max(24, width * (40 / 1080))
  const colGap = width * (10 / 1080)
  const rowGap = Math.max(6, height * (8 / 1350))
  const cellW = (width - marginX * 2 - 4 * colGap) / 5
  const oldY0 = Math.min(262, height * (234 / 1350))
  const maxBottom = height - FOOTER_CLEARANCE
  const sectionGap = Math.max(38, height * (40 / 1350))
  const h = Math.max(24, Math.floor((maxBottom - oldY0 - sectionGap - 9 * rowGap) / 10))
  const newY0 = oldY0 + 7 * h + 6 * rowGap + sectionGap
  return {
    marginX,
    oldX: marginX,
    newX: marginX,
    oldW: cellW,
    newW: cellW,
    oldH: h,
    newH: h,
    colGap,
    rowGap,
    oldY0,
    newY0,
    summaryTop: 110,
    summaryBottom: oldY0 - 44,
    landscape: false,
  }
}

function diffColor(idx: number): string {
  return DIFFICULTY_COLORS[Math.trunc(idx)] ?? DIFFICULTY_COLORS[3]
}

function diffName(idx: number): string {
  return DIFFICULTY_NAMES[Math.trunc(idx)] ?? 'UNKNOWN'
}

function roundedRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2))
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

function fillRounded(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, color: string): void {
  ctx.fillStyle = color
  roundedRectPath(ctx, x, y, w, h, r)
  ctx.fill()
}

function strokeRounded(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, color: string, lineWidth: number): void {
  ctx.strokeStyle = color
  ctx.lineWidth = lineWidth
  roundedRectPath(ctx, x, y, w, h, r)
  ctx.stroke()
}

/** Pixel-width aware truncation with ellipsis; guarantees measured width <= maxWidth. */
function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (maxWidth <= 0) return ''
  if (ctx.measureText(text).width <= maxWidth) return text
  const chars = Array.from(text)
  let lo = 0
  let hi = chars.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (ctx.measureText(chars.slice(0, mid).join('') + '…').width <= maxWidth) lo = mid
    else hi = mid - 1
  }
  if (lo <= 0) return ctx.measureText('…').width <= maxWidth ? '…' : ''
  return chars.slice(0, lo).join('') + '…'
}

/** Character wrapping by measured pixel width, capped to maxLines with trailing ellipsis. */
function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (!clean) return []
  const chars = Array.from(clean)
  const lines: string[] = []
  let cur = ''
  let i = 0
  while (i < chars.length) {
    const next = cur + chars[i]
    if (!cur || ctx.measureText(next).width <= maxWidth) {
      cur = next
      i += 1
    } else {
      lines.push(cur.trim())
      cur = ''
      if (lines.length >= maxLines) {
        const rest = chars.slice(i - 1).join('').trim()
        lines[maxLines - 1] = fitText(ctx, lines[maxLines - 1] + rest, maxWidth)
        return lines.slice(0, maxLines)
      }
    }
  }
  if (cur.trim()) lines.push(cur.trim())
  if (lines.length > maxLines) {
    const head = lines.slice(0, maxLines)
    head[maxLines - 1] = fitText(ctx, head[maxLines - 1], maxWidth)
    return head
  }
  return lines.map((l) => fitText(ctx, l, maxWidth))
}

function fitFontSize(ctx: CanvasRenderingContext2D, text: string, basePx: number, minPx: number, maxWidth: number, weight: string, family: string): number {
  let px = basePx
  ctx.font = `${weight} ${Math.round(px)}px ${family}`
  while (px > minPx && ctx.measureText(text).width > maxWidth) {
    px -= 2
    ctx.font = `${weight} ${Math.round(px)}px ${family}`
  }
  return px
}

/**
 * Pure layout for B35 (7 rows x 5 cols slots) and B15 (3 rows x 5 cols slots).
 * Emits at most min(35, old.length) old cells + min(15, new.length) new cells,
 * strictly non-overlapping and all above the footer line at height - 46.
 */
export function layoutB50Cells(opts: { mode: 'b50'; width: number; height: number; b50: B50Result }): RectCell[] {
  const { width, height, b50 } = opts
  const out: RectCell[] = []
  if (width <= 0 || height <= 0) return out
  const g = b50Geom(width, height)
  const oldItems = b50.old.slice(0, 35)
  const newItems = b50.new.slice(0, 15)

  for (let r = 0; r < 7; r += 1) {
    for (let c = 0; c < 5; c += 1) {
      const idx = r * 5 + c
      if (idx < oldItems.length) {
        out.push({ x: g.oldX + c * (g.oldW + g.colGap), y: g.oldY0 + r * (g.oldH + g.rowGap), w: g.oldW, h: g.oldH, item: oldItems[idx], group: 'old' })
      }
    }
  }
  for (let r = 0; r < 3; r += 1) {
    for (let c = 0; c < 5; c += 1) {
      const idx = r * 5 + c
      if (idx < newItems.length) {
        out.push({ x: g.newX + c * (g.newW + g.colGap), y: g.newY0 + r * (g.newH + g.rowGap), w: g.newW, h: g.newH, item: newItems[idx], group: 'new' })
      }
    }
  }
  return out
}

function drawOctagonMark(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, accent: string): void {
  ctx.save()
  ctx.strokeStyle = accent
  ctx.lineWidth = Math.max(2, r * 0.14)
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.arc(cx, cy, r * 0.78, 0, Math.PI * 2)
  ctx.stroke()
  for (let i = 0; i < 8; i += 1) {
    const a = ((i * 45 - 90) * Math.PI) / 180
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(a) * r * 0.98, cy + Math.sin(a) * r * 0.98)
    ctx.lineTo(cx + Math.cos(a) * r * 1.26, cy + Math.sin(a) * r * 1.26)
    ctx.stroke()
  }
  ctx.fillStyle = C_TEXT
  ctx.beginPath()
  ctx.arc(cx, cy, r * 0.24, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

function drawRingDecor(ctx: CanvasRenderingContext2D, cx: number, cy: number, baseR: number, accent: string, alpha: number): void {
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.strokeStyle = accent
  ctx.lineWidth = 2
  for (const k of [0.42, 0.64, 0.88, 1.12]) {
    ctx.beginPath()
    ctx.arc(cx, cy, baseR * k, 0, Math.PI * 2)
    ctx.stroke()
  }
  for (let i = 0; i < 8; i += 1) {
    const a = (i * Math.PI) / 4
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(a) * baseR * 0.3, cy + Math.sin(a) * baseR * 0.3)
    ctx.lineTo(cx + Math.cos(a) * baseR * 1.24, cy + Math.sin(a) * baseR * 1.24)
    ctx.stroke()
  }
  ctx.restore()
}

function drawFooter(ctx: CanvasRenderingContext2D, width: number, height: number, accent: string, dateText: string, anonymous: boolean): void {
  const yLine = height - 46
  ctx.save()
  ctx.strokeStyle = C_LINE
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(40, yLine)
  ctx.lineTo(width - 40, yLine)
  ctx.stroke()

  const leftStr = 'MaimaiLab · 本地生成 · 数据来源：手动/CSV/已授权同步'
  ctx.font = `20px ${FONT_UI}`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = C_MUTED
  const leftFit = fitText(ctx, leftStr, width - 80)
  ctx.fillText(leftFit, 40, height - 18)
  const leftW = ctx.measureText(leftFit).width

  ctx.font = `18px ${FONT_UI}`
  ctx.fillStyle = accent
  ctx.textAlign = 'right'
  const maxRight = width - 40 - (40 + leftW + 24)
  if (maxRight > 60) {
    const t = fitText(ctx, anonymous ? '匿名导出' : dateText, maxRight)
    if (t) ctx.fillText(t, width - 40, height - 18)
  }
  ctx.restore()
}

function drawCell(ctx: CanvasRenderingContext2D, cell: RectCell, accent: string): void {
  const { x, y, w, h, item } = cell
  if (w < 16 || h < 16) return
  ctx.save()
  roundedRectPath(ctx, x, y, w, h, 10)
  ctx.fillStyle = C_CARD
  ctx.fill()
  ctx.clip()

  ctx.fillStyle = diffColor(item.difficultyIndex)
  ctx.fillRect(x, y, 5, h)

  ctx.globalAlpha = 0.12
  ctx.fillStyle = accent
  ctx.fillRect(x + 5, y, w - 5, 2)
  ctx.globalAlpha = 1

  const padL = x + 13
  const padR = x + w - 10
  const innerW = Math.max(20, padR - padL)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'

  const titleSize = Math.max(12, Math.min(18, Math.round(h * 0.175)))
  const achSize = Math.max(15, Math.min(25, Math.round(h * 0.235)))
  const metaSize = Math.max(11, Math.min(16, Math.round(h * 0.15)))

  const y1 = y + Math.round(h * 0.25)
  const y2 = y + Math.round(h * 0.56)
  const y3 = y + Math.round(h * 0.85)

  ctx.font = `600 ${titleSize}px ${FONT_UI}`
  ctx.fillStyle = C_TEXT
  ctx.fillText(fitText(ctx, item.title || '未命名曲目', innerW), padL, y1)

  const achText = formatAchievement(item.achievement1e4)
  const achPx = fitFontSize(ctx, achText, achSize, 12, innerW, '800', FONT_MONO)
  ctx.font = `800 ${Math.round(achPx)}px ${FONT_MONO}`
  ctx.fillStyle = accent
  ctx.fillText(achText, padL, y2)

  const ratingText = Number.isFinite(item.rating) ? String(item.rating) : '—'
  ctx.font = `800 ${Math.max(13, metaSize + 2)}px ${FONT_MONO}`
  const ratingW = ctx.measureText(ratingText).width
  ctx.fillStyle = C_TEXT
  ctx.textAlign = 'right'
  ctx.fillText(ratingText, padR, y3)

  const levelText = item.levelDisplay?.trim() || (item.constantX10 != null ? formatConstant(item.constantX10) : '')
  const metaRaw = `${DIFF_SHORT[item.difficultyIndex] ?? diffName(item.difficultyIndex)}${levelText ? ' ' + levelText : ''}`
  ctx.font = `600 ${metaSize}px ${FONT_UI}`
  ctx.textAlign = 'left'
  ctx.fillStyle = C_MUTED
  const metaMaxW = Math.max(0, innerW - ratingW - 8)
  if (metaMaxW > 12) {
    const meta = fitText(ctx, metaRaw, metaMaxW)
    if (meta) ctx.fillText(meta, padL, y3)
  }

  ctx.restore()
}

function drawB50SummaryBar(ctx: CanvasRenderingContext2D, opts: RenderCardOptions, accent: string, leftX: number, width: number, fromY: number, toY: number): void {
  const { b50 } = opts
  const h = Math.max(44, toY - fromY)
  fillRounded(ctx, leftX, fromY, width, h, 14, C_CARD)
  strokeRounded(ctx, leftX, fromY, width, h, 14, C_LINE, 2)

  ctx.save()
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'
  const labelSize = Math.max(14, Math.min(18, Math.round(h * 0.28)))
  const numSize = Math.max(22, Math.min(38, Math.round(h * 0.5)))

  // Left: label and big number inline on one shared baseline (never pushes above bar top)
  ctx.font = `600 ${labelSize}px ${FONT_UI}`
  const labelText = 'B50 总分'
  const labelW = ctx.measureText(labelText).width
  const numX = leftX + 22 + labelW + 18
  const numText = String(b50.total ?? 0)
  const leftMidY = fromY + h * 0.5
  ctx.font = `900 ${numSize}px ${FONT_MONO}`
  const numW = ctx.measureText(numText).width

  // Right: two stacked lines vertically centered inside bar
  const line1Size = Math.min(25, Math.max(16, Math.round(h * 0.28)))
  const line2Size = Math.min(17, Math.max(13, Math.round(h * 0.2)))
  const gap = Math.max(8, Math.round(h * 0.16))
  const blockH = line1Size + gap + line2Size
  const top = fromY + Math.max(6, (h - blockH) / 2)
  const line1Y = top + line1Size
  const line2Y = line1Y + gap + line2Size
  const subX = numX + numW + 40

  ctx.font = `600 ${labelSize}px ${FONT_UI}`
  ctx.fillStyle = C_MUTED
  ctx.fillText(labelText, leftX + 22, leftMidY + labelSize * 0.35)
  ctx.font = `900 ${numSize}px ${FONT_MONO}`
  ctx.fillStyle = accent
  ctx.fillText(numText, numX, leftMidY + numSize * 0.35)

  ctx.font = `700 ${line1Size}px ${FONT_UI}`
  ctx.fillStyle = C_TEXT
  const rightW = Math.max(0, width - (subX - leftX) - 22)
  ctx.fillText(fitText(ctx, `B35 ${b50.oldTotal}  +  B15 ${b50.newTotal}`, rightW), subX, line1Y)
  ctx.font = `400 ${line2Size}px ${FONT_UI}`
  ctx.fillStyle = C_MUTED
  ctx.fillText(
    fitText(ctx, `正式入组谱面 ${b50.eligibleChartCount} · 本次绘制 ${Math.min(35, b50.old.length)} + ${Math.min(15, b50.new.length)} 首`, rightW),
    subX,
    line2Y,
  )
  ctx.restore()
}

function drawB50SideNotes(ctx: CanvasRenderingContext2D, b50: B50Result, accent: string, x: number, y: number, w: number, maxBottom: number): void {
  if (maxBottom - y < 110 || w < 120) return
  const h = Math.min(maxBottom - y, 340)
  fillRounded(ctx, x, y, w, h, 14, C_CARD)
  strokeRounded(ctx, x, y, w, h, 14, C_LINE, 2)
  ctx.save()
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = accent
  ctx.font = `700 20px ${FONT_UI}`
  ctx.fillText('B50 数据概览', x + 20, y + 32)
  ctx.font = `600 17px ${FONT_UI}`
  const lines = [
    `B35 小计 ${b50.oldTotal} · 已收录 ${b50.old.length} 首`,
    `B15 小计 ${b50.newTotal} · 已收录 ${b50.new.length} 首`,
    `总分 ${b50.total} · 覆盖状态 ${b50.coverage || '—'}`,
  ]
  if (b50.unknownGroupCount > 0 || b50.missingConstantCount > 0) {
    lines.push(`提示：未知分组 ${b50.unknownGroupCount} / 待定数 ${b50.missingConstantCount}`)
  }
  lines.forEach((t, i) => {
    ctx.fillStyle = i === 3 ? C_GOLD : C_TEXT
    ctx.fillText(fitText(ctx, t, w - 40), x + 20, y + 68 + i * 30)
  })
  ctx.restore()
}

function drawB50Card(ctx: CanvasRenderingContext2D, opts: RenderCardOptions, accent: string, bg: string): void {
  const { width, height, b50 } = opts
  const g = b50Geom(width, height)
  ctx.save()
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, width, height)
  drawRingDecor(ctx, width - 40, 60, Math.min(width, height) * 0.2, accent, 0.1)
  drawRingDecor(ctx, 20, height - 40, Math.min(width, height) * 0.18, accent, 0.08)

  const markR = g.landscape ? 16 : 20
  const markY = g.landscape ? 34 : 50
  drawOctagonMark(ctx, 40 + markR + 6, markY, markR, accent)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = C_TEXT
  ctx.font = `800 ${g.landscape ? 24 : 28}px ${FONT_UI}`
  ctx.fillText('MaimaiLab', 40 + markR * 2 + 22, markY + 4)
  ctx.fillStyle = C_MUTED
  ctx.font = `600 ${g.landscape ? 11 : 13}px ${FONT_UI}`
  ctx.fillText('YOUR RHYTHM, YOUR PROGRESS', 40 + markR * 2 + 23, markY + (g.landscape ? 22 : 24))

  const displayName = opts.anonymous ? '匿名玩家' : (opts.nickname.trim() || '玩家')
  const rawTitle = opts.title.trim() || '我的 B50 成绩总览'
  const rightMaxW = width * 0.5
  ctx.textAlign = 'right'
  ctx.fillStyle = C_TEXT
  ctx.font = `700 ${g.landscape ? 22 : 26}px ${FONT_UI}`
  ctx.fillText(fitText(ctx, rawTitle, rightMaxW), width - 40, markY + (g.landscape ? 0 : 2))
  ctx.fillStyle = C_MUTED
  ctx.font = `16px ${FONT_UI}`
  ctx.fillText(fitText(ctx, `${displayName} · ${opts.dateText}`, rightMaxW), width - 40, markY + (g.landscape ? 26 : 28))

  drawB50SummaryBar(ctx, opts, accent, g.marginX, width - g.marginX * 2, g.summaryTop, g.summaryBottom)

  ctx.textAlign = 'left'
  ctx.fillStyle = accent
  ctx.font = `700 ${g.landscape ? 17 : 20}px ${FONT_UI}`
  ctx.fillText('B35 · 旧曲前 35（5列 × 7行）', g.oldX, g.oldY0 - 11)
  ctx.fillText('B15 · 新曲前 15（5列 × 3行）', g.newX, g.newY0 - 13)

  const cells = layoutB50Cells({ mode: 'b50', width, height, b50 })
  for (const cell of cells) drawCell(ctx, cell, accent)

  if (g.landscape) {
    const lastNewRowBottom = g.newY0 + 3 * g.newH + 2 * g.rowGap
    drawB50SideNotes(ctx, b50, accent, g.newX, lastNewRowBottom + 24, width - g.marginX - g.newX, height - FOOTER_CLEARANCE)
  }

  drawFooter(ctx, width, height, accent, opts.dateText, opts.anonymous)
  ctx.restore()
}

function drawGradeBadge(ctx: CanvasRenderingContext2D, label: string, x: number, y: number, w: number, h: number, s: number): void {
  fillRounded(ctx, x, y, w, h, h / 2, C_GOLD)
  ctx.save()
  ctx.fillStyle = '#17130b'
  ctx.font = `900 ${Math.round(30 * s)}px ${FONT_MONO}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(fitText(ctx, label, w - 20), x + w / 2, y + h / 2 + 1)
  ctx.restore()
}

function drawFcBadge(ctx: CanvasRenderingContext2D, fc: string, x: number, y: number, h: number, s: number): number {
  const norm = fc.toUpperCase()
  let bg = '#22324b'
  let fg = C_TEXT
  let border: string | null = null
  if (norm === 'AP+' || norm === 'APP') {
    bg = '#1d1b14'; fg = C_GOLD; border = C_GOLD
  } else if (norm === 'AP' || norm === 'ALL PERFECT') {
    bg = C_GOLD; fg = '#17130b'
  } else if (norm.startsWith('FC+') || norm === 'FCP') {
    bg = C_CYAN; fg = '#07161b'
  } else {
    bg = '#1b2d3a'; fg = C_CYAN; border = C_CYAN
  }
  ctx.save()
  ctx.font = `800 ${Math.round(26 * s)}px ${FONT_UI}`
  const w = Math.max(130 * s, ctx.measureText(fc).width + 44 * s)
  fillRounded(ctx, x, y, w, h, h / 2, bg)
  if (border) strokeRounded(ctx, x, y, w, h, h / 2, border, Math.max(2, 3 * s))
  ctx.fillStyle = fg
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(fitText(ctx, fc, w - 20 * s), x + w / 2, y + h / 2 + 1)
  ctx.restore()
  return w
}

function drawDifficultyPill(ctx: CanvasRenderingContext2D, text: string, color: string, x: number, y: number, h: number, maxW: number, s: number): void {
  ctx.save()
  let fontSize = Math.round(26 * s)
  ctx.font = `800 ${fontSize}px ${FONT_UI}`
  let w = ctx.measureText(text).width + 48 * s
  while (w > maxW && fontSize > 16 * s) {
    fontSize -= 2
    ctx.font = `800 ${fontSize}px ${FONT_UI}`
    w = ctx.measureText(text).width + 48 * s
  }
  w = Math.min(maxW, w)
  fillRounded(ctx, x, y, w, h, h / 2, color)
  ctx.fillStyle = '#101827'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(fitText(ctx, text, w - 32 * s), x + 22 * s, y + h / 2 + 1)
  ctx.restore()
}

function sourceLabel(kind?: string): string {
  switch (kind) {
    case 'manual': return '手动录入'
    case 'csv': return 'CSV 导入'
    case 'json': return 'JSON 导入'
    case 'lxns': return 'LXNS 同步'
    case 'divingfish': return '水鱼同步'
    case 'screenshot': return '截图录入'
    case 'demo': return '演示数据'
    default: return kind || '已授权数据'
  }
}

function drawSingleCard(ctx: CanvasRenderingContext2D, opts: RenderCardOptions, accent: string, bg: string): void {
  const { width: W, height: H, score } = opts
  ctx.save()
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, W, H)

  drawRingDecor(ctx, W - 40, 110, Math.min(W, H) * 0.24, accent, 0.13)
  drawRingDecor(ctx, 60, H - 60, Math.min(W, H) * 0.22, accent, 0.11)
  drawRingDecor(ctx, W * 0.5, H * 0.58, Math.min(W, H) * 0.3, accent, 0.06)

  const displayName = opts.anonymous ? '匿名玩家' : (opts.nickname.trim() || '匿名玩家')
  const userTitle = opts.title.trim() || '我的成绩卡'
  const levelText = score?.levelDisplay?.trim() || (score?.constantX10 != null ? formatConstant(score.constantX10) : '')
  const diffIdx = score ? Math.max(0, Math.min(4, score.difficultyIndex)) : 3
  const pillText = score
    ? `${(score.chartType || 'SD').toUpperCase()} ${diffName(score.difficultyIndex)}${levelText ? ' ' + levelText : ''}`
    : '暂无成绩'
  const ratingVal = score ? (score.reportedRating ?? singleRating(score.constantX10, score.achievement1e4, score.fc)) : null

  if (W > H * 1.25) {
    // Landscape single: left identity + song + difficulty, right achievement + badges + rating cards.
    const lx = 56
    const lw = W * 0.45
    drawOctagonMark(ctx, lx + 26, 62, 22, accent)
    ctx.textAlign = 'left'
    ctx.textBaseline = 'alphabetic'
    ctx.fillStyle = C_TEXT
    ctx.font = `800 30px ${FONT_UI}`
    ctx.fillText('MaimaiLab', lx + 68, 58)
    ctx.fillStyle = C_MUTED
    ctx.font = `14px ${FONT_UI}`
    ctx.fillText('YOUR RHYTHM, YOUR PROGRESS', lx + 69, 84)

    let y = 156
    ctx.fillStyle = C_TEXT
    ctx.font = `700 32px ${FONT_UI}`
    for (const line of wrapTextLines(ctx, userTitle, lw, 2)) {
      ctx.fillText(line, lx, y)
      y += 40
    }
    ctx.fillStyle = C_MUTED
    ctx.font = `21px ${FONT_UI}`
    ctx.fillText(fitText(ctx, `${displayName} · ${opts.dateText}`, lw), lx, y + 4)
    y += 52

    ctx.strokeStyle = C_LINE
    ctx.lineWidth = 2
    ctx.beginPath(); ctx.moveTo(lx, y); ctx.lineTo(lx + lw, y); ctx.stroke()
    y += 50

    ctx.fillStyle = C_TEXT
    const songTitle = score?.title || '暂无单曲成绩'
    fitFontSize(ctx, songTitle, 56, 40, lw, '800', FONT_UI)
    if (ctx.measureText(songTitle).width <= lw) {
      ctx.fillText(songTitle, lx, y + 18)
      y += 40
    } else {
      ctx.font = `800 40px ${FONT_UI}`
      for (const line of wrapTextLines(ctx, songTitle, lw, 2)) {
        ctx.fillText(line, lx, y + 16)
        y += 48
      }
    }
    y += 20
    drawDifficultyPill(ctx, pillText, score ? diffColor(diffIdx) : C_MUTED, lx, y, 52, lw, 0.95)

    const rx = W * 0.53
    const rw = W - rx - 56
    fillRounded(ctx, rx, 150, rw, 300, 18, C_CARD)
    strokeRounded(ctx, rx, 150, rw, 300, 18, C_LINE, 2)
    ctx.fillStyle = C_MUTED
    ctx.font = `600 22px ${FONT_UI}`
    ctx.fillText('达成率 ACHIEVEMENT', rx + 28, 196)
    const achText = score ? formatAchievement(score.achievement1e4) : '—'
    const achPx = fitFontSize(ctx, achText, 108, 48, rw - 56, '900', FONT_MONO)
    ctx.font = `900 ${Math.round(achPx)}px ${FONT_MONO}`
    ctx.fillStyle = accent
    ctx.fillText(achText, rx + 28, 338)
    if (score?.fs) {
      ctx.font = `700 24px ${FONT_UI}`
      ctx.fillStyle = C_MUTED
      ctx.fillText(fitText(ctx, `FS：${score.fs}`, rw - 56), rx + 28, 408)
    }

    drawGradeBadge(ctx, score ? gradeName(score.achievement1e4) : '—', rx, 482, 190, 64, 1)
    if (score?.fc) drawFcBadge(ctx, score.fc, rx + 208, 482, 64, 1)

    fillRounded(ctx, rx, 578, rw * 0.48, 120, 14, C_CARD)
    fillRounded(ctx, rx + rw * 0.52, 578, rw * 0.48, 120, 14, C_CARD)
    ctx.textAlign = 'left'
    ctx.font = `600 18px ${FONT_UI}`
    ctx.fillStyle = C_MUTED
    ctx.fillText('单曲 Rating', rx + 22, 610)
    ctx.fillText('DX Score', rx + rw * 0.52 + 22, 610)
    ctx.font = `900 44px ${FONT_MONO}`
    ctx.fillStyle = accent
    ctx.fillText(ratingVal != null ? String(ratingVal) : '—', rx + 22, 672)
    ctx.font = `900 ${score?.dxScore != null ? 40 : 30}px ${FONT_UI}`
    ctx.fillText(score?.dxScore != null ? String(score.dxScore) : '未记录', rx + rw * 0.52 + 22, 672)
  } else {
    // Vertical single: scale with canvas height so portrait & story keep identical proportions.
    const s = H / 1350
    const m = 56 * s
    const iw = W - m * 2
    drawOctagonMark(ctx, m + 28 * s, 76 * s, 24 * s, accent)
    ctx.textAlign = 'left'
    ctx.textBaseline = 'alphabetic'
    ctx.fillStyle = C_TEXT
    ctx.font = `800 ${Math.round(32 * s)}px ${FONT_UI}`
    ctx.fillText('MaimaiLab', m + 70 * s, 72 * s)
    ctx.fillStyle = C_MUTED
    ctx.font = `600 ${Math.round(15 * s)}px ${FONT_UI}`
    ctx.fillText('YOUR RHYTHM, YOUR PROGRESS', m + 71 * s, 102 * s)

    ctx.strokeStyle = C_LINE
    ctx.lineWidth = 2
    ctx.beginPath(); ctx.moveTo(m, 126 * s); ctx.lineTo(W - m, 126 * s); ctx.stroke()

    let y = 186 * s
    ctx.fillStyle = C_TEXT
    ctx.font = `700 ${Math.round(32 * s)}px ${FONT_UI}`
    for (const line of wrapTextLines(ctx, userTitle, iw, 2)) {
      ctx.fillText(line, m, y)
      y += 42 * s
    }
    ctx.fillStyle = C_MUTED
    ctx.font = `500 ${Math.round(22 * s)}px ${FONT_UI}`
    ctx.fillText(fitText(ctx, `${displayName} · ${opts.dateText}`, iw), m, y + 4 * s)
    y += 48 * s

    // Song title: try 64 -> 44 single line, otherwise wrap at 44 into 2 lines.
    const songTitle = score?.title || '暂无可绘制的单曲成绩'
    const onePx = fitFontSize(ctx, songTitle, 64 * s, 44 * s, iw, '800', FONT_UI)
    ctx.font = `800 ${Math.round(onePx)}px ${FONT_UI}`
    ctx.fillStyle = C_TEXT
    if (ctx.measureText(songTitle).width <= iw) {
      ctx.fillText(songTitle, m, y + onePx)
      y += onePx * 1.25
    } else {
      ctx.font = `800 ${Math.round(44 * s)}px ${FONT_UI}`
      for (const line of wrapTextLines(ctx, songTitle, iw, 2)) {
        ctx.fillText(line, m, y + 40 * s)
        y += 52 * s
      }
    }

    y += 14 * s
    drawDifficultyPill(ctx, pillText, score ? diffColor(diffIdx) : C_MUTED, m, y, 50 * s, iw, s)
    y += 82 * s

    const heroH = 224 * s
    fillRounded(ctx, m, y, iw, heroH, 18 * s, C_CARD)
    strokeRounded(ctx, m, y, iw, heroH, 18 * s, C_LINE, 2)
    ctx.fillStyle = C_MUTED
    ctx.font = `600 ${Math.round(22 * s)}px ${FONT_UI}`
    ctx.textAlign = 'left'
    ctx.fillText('达成率 ACHIEVEMENT', m + 28 * s, y + 44 * s)
    const achText = score ? formatAchievement(score.achievement1e4) : '—'
    const achPx = fitFontSize(ctx, achText, 118 * s, 54 * s, iw - 56 * s, '900', FONT_MONO)
    ctx.font = `900 ${Math.round(achPx)}px ${FONT_MONO}`
    ctx.fillStyle = accent
    ctx.fillText(achText, m + 28 * s, y + 154 * s)
    if (score?.fs) {
      ctx.font = `600 ${Math.round(22 * s)}px ${FONT_UI}`
      ctx.fillStyle = C_MUTED
      ctx.fillText(fitText(ctx, `同步状态 FS：${score.fs}`, iw - 56 * s), m + 28 * s, y + 198 * s)
    }
    y += heroH + 30 * s

    const badgeH = 62 * s
    drawGradeBadge(ctx, score ? gradeName(score.achievement1e4) : '—', m, y, 196 * s, badgeH, s)
    let bx = m + 216 * s
    if (score?.fc) bx += drawFcBadge(ctx, score.fc, bx, y, badgeH, s)
    if (bx + 190 * s < m + iw) {
      ctx.fillStyle = C_MUTED
      ctx.font = `500 ${Math.round(20 * s)}px ${FONT_UI}`
      ctx.textAlign = 'left'
      ctx.fillText('等级 / 完成度徽章', bx + 20 * s, y + badgeH * 0.62)
    }
    y += badgeH + 30 * s

    const statH = 118 * s
    const gapS = 20 * s
    const halfW = (iw - gapS) / 2
    fillRounded(ctx, m, y, halfW, statH, 14 * s, C_CARD)
    strokeRounded(ctx, m, y, halfW, statH, 14 * s, C_LINE, 1.5)
    fillRounded(ctx, m + halfW + gapS, y, halfW, statH, 14 * s, C_CARD)
    strokeRounded(ctx, m + halfW + gapS, y, halfW, statH, 14 * s, C_LINE, 1.5)

    const rightLabel = score?.dxScore != null ? 'DX Score' : '数据来源'
    const rightVal = score?.dxScore != null ? String(score.dxScore) : score ? sourceLabel(score.sourceKind) : '—'
    ctx.textAlign = 'left'
    ctx.font = `600 ${Math.round(19 * s)}px ${FONT_UI}`
    ctx.fillStyle = C_MUTED
    ctx.fillText('单曲 Rating', m + 24 * s, y + 36 * s)
    ctx.fillText(rightLabel, m + halfW + gapS + 24 * s, y + 36 * s)
    ctx.fillStyle = accent
    ctx.font = `900 ${Math.round(46 * s)}px ${FONT_MONO}`
    ctx.fillText(ratingVal != null ? String(ratingVal) : '—', m + 24 * s, y + 94 * s)
    ctx.font = `900 ${Math.round(score?.dxScore != null ? 44 * s : 30 * s)}px ${FONT_UI}`
    ctx.fillText(fitText(ctx, rightVal, halfW - 48 * s), m + halfW + gapS + 24 * s, y + 94 * s)
  }

  if (!score) {
    ctx.save()
    ctx.font = `500 24px ${FONT_UI}`
    ctx.fillStyle = C_MUTED
    ctx.textAlign = 'left'
    ctx.fillText('当前未选择成绩，请先导入成绩或切换至 B50 总览模式', 56, H - 80)
    ctx.restore()
  }

  drawFooter(ctx, W, H, accent, opts.dateText, opts.anonymous)
  ctx.restore()
}

export function drawScoreCard(ctx: CanvasRenderingContext2D, opts: RenderCardOptions): void {
  ctx.clearRect(0, 0, opts.width, opts.height)
  const accent = opts.theme === 'gold' ? C_GOLD : C_CYAN
  const bg = opts.theme === 'gold' ? C_BG_GOLD : C_BG_DARK
  if (opts.mode === 'b50') drawB50Card(ctx, opts, accent, bg)
  else drawSingleCard(ctx, opts, accent, bg)
}
