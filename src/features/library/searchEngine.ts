import type { ChartRow, ScoreRow } from '../../domain/types'

export type LibraryChartInput = ChartRow & { aliases?: string[] }

export interface LibraryFilterState {
  q: string
  diff: string // '' 或 '0'..'4'
  chartType: string // '' 或 'SD'|'DX'|'UTAGE'
  b50Group: string // '' 或 GroupKind
  constMin: number | null // 定数如 13.5（用户输入“13.5”）
  constMax: number | null
  bpmMin: number | null
  bpmMax: number | null
  played: 'all' | 'played' | 'unplayed'
  noteDesigner: string
}

export const DEFAULT_LIBRARY_FILTER: LibraryFilterState = {
  q: '',
  diff: '',
  chartType: '',
  b50Group: '',
  constMin: null,
  constMax: null,
  bpmMin: null,
  bpmMax: null,
  played: 'all',
  noteDesigner: ''
}

/**
 * NFKC 归一化（全角字母数字转半角、全角空格 U+3000 转普通空格）、小写化、连续空白合并为单空格并 trim。
 * 中文与全角平假名/片假名按 NFKC 规则原样保留，不强行转换假名体系，避免丢失用户输入差异。
 */
export function normalizeSearchText(s: string): string {
  return s
    .normalize('NFKC')
    .replace(/\u3000/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function toTokens(s: string): string[] {
  const normalized = normalizeSearchText(s)
  return normalized ? normalized.split(' ') : []
}

export function filterLibraryCharts(
  charts: LibraryChartInput[],
  scores: ScoreRow[],
  filter: LibraryFilterState
): LibraryChartInput[] {
  const qTokens = toTokens(filter.q)
  const designerTokens = toTokens(filter.noteDesigner)

  const playedIds = new Set<string>()
  for (const s of scores) {
    if (typeof s.chartId === 'string' && s.chartId.length > 0) playedIds.add(s.chartId)
  }

  const hasConstRange = filter.constMin !== null || filter.constMax !== null
  const hasBpmRange = filter.bpmMin !== null || filter.bpmMax !== null

  const result = charts.filter((c) => {
    if (filter.diff !== '' && c.difficultyIndex !== Number(filter.diff)) return false
    if (filter.chartType !== '' && c.chartType !== filter.chartType) return false
    if (filter.b50Group !== '' && c.b50Group !== filter.b50Group) return false

    if (hasConstRange) {
      if (c.constantX10 === null || c.constantX10 === undefined) return false
      const constant = c.constantX10 / 10
      // 1e-9 容差仅用于消除 IEEE 除法尾差，不影响 0.1 步进的真实边界判定
      if (filter.constMin !== null && constant < filter.constMin - 1e-9) return false
      if (filter.constMax !== null && constant > filter.constMax + 1e-9) return false
    }

    if (hasBpmRange) {
      // 未提供 BPM 时不猜测为 0，区间筛选开启时明确不命中
      if (c.bpm === null || c.bpm === undefined) return false
      if (filter.bpmMin !== null && c.bpm < filter.bpmMin) return false
      if (filter.bpmMax !== null && c.bpm > filter.bpmMax) return false
    }

    const isPlayed = playedIds.has(c.chartId)
    if (filter.played === 'played' && !isPlayed) return false
    if (filter.played === 'unplayed' && isPlayed) return false

    if (designerTokens.length > 0) {
      const designerText = normalizeSearchText(c.noteDesigner ?? '')
      if (!designerTokens.every((token) => designerText.includes(token))) return false
    }

    if (qTokens.length > 0) {
      const aliases = Array.isArray(c.aliases) ? c.aliases.filter((a): a is string => typeof a === 'string') : []
      const haystack = normalizeSearchText([c.title ?? '', c.artist ?? '', ...aliases].join(' '))
      if (!qTokens.every((token) => haystack.includes(token))) return false
    }

    return true
  })

  return result.sort(
    (a, b) => a.title.localeCompare(b.title, 'zh-CN') || a.difficultyIndex - b.difficultyIndex
  )
}
