import type { ImportRecord, ScoreRow } from '../domain/types'
import { formatAchievement } from '../domain/rating'

export function parseCsv(text: string): string[][] {
  const input = text.replace(/^\uFEFF/, '')
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (quoted) {
      if (ch === '"' && input[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') {
        quoted = false
      } else {
        cell += ch
      }
    } else if (ch === '"') {
      quoted = true
    } else if (ch === ',') {
      row.push(cell)
      cell = ''
    } else if (ch === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else if (ch !== '\r') {
      cell += ch
    }
  }
  if (cell || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''))
}

const HEADER_MAP: Record<string, string> = {
  source: 'source_kind',
  source_kind: 'source_kind',
  song_title: 'song_title',
  songtitle: 'song_title',
  title: 'song_title',
  曲名: 'song_title',
  artist: 'artist',
  艺术家: 'artist',
  chart_type: 'chart_type',
  charttype: 'chart_type',
  type: 'chart_type',
  类型: 'chart_type',
  difficulty: 'difficulty',
  level: 'difficulty',
  难度: 'difficulty',
  difficulty_index: 'difficulty_index',
  difficultyindex: 'difficulty_index',
  achievement: 'achievement',
  achievements: 'achievement',
  achievement_1e4: 'achievement_1e4',
  achievement1e4: 'achievement_1e4',
  达成率: 'achievement',
  played_at: 'played_at',
  playedat: 'played_at',
  last_played_time: 'played_at',
  游玩时间: 'played_at',
  dx_score: 'dx_score',
  dxscore: 'dx_score',
  dx分: 'dx_score',
  rating_reported: 'rating_reported',
  reportedrating: 'rating_reported',
  dx_rating: 'rating_reported',
  fc: 'fc',
  fs: 'fs'
}

export function csvToRecords(text: string): ImportRecord[] {
  const rows = parseCsv(text)
  if (rows.length < 2) return []
  const headers = rows[0].map((h) => HEADER_MAP[h.trim().toLowerCase()] ?? h.trim())
  return rows.slice(1).map((cells) => {
    const record: Record<string, unknown> = {}
    headers.forEach((h, i) => {
      const value = cells[i]?.trim() ?? ''
      if (!value) return
      if (h === 'difficulty_index' || h === 'dx_score' || h === 'achievement_1e4' || h === 'rating_reported') {
        const n = Number(value)
        record[h] = Number.isFinite(n) ? n : value
      } else {
        record[h] = value
      }
    })
    return record as unknown as ImportRecord
  })
}

export function recordsToCsv(records: Array<ImportRecord | ScoreRow>): string {
  const headers = ['source', 'song_title', 'artist', 'chart_type', 'difficulty', 'achievement', 'played_at', 'dx_score', 'fc', 'fs', 'rating_reported']
  const escape = (value: unknown) => {
    let s = value === null || value === undefined ? '' : String(value)
    if (/^[=+\-@]/.test(s)) s = `'${s}`
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const lines = [headers.join(',')]
  for (const raw of records) {
    const r = raw as Record<string, unknown>
    const a1e4 = r.achievement_1e4 !== undefined && r.achievement_1e4 !== null
      ? Number(r.achievement_1e4)
      : typeof r.achievement1e4 === 'number' ? r.achievement1e4 : undefined
    const achievement = r.achievement !== undefined && r.achievement !== null
      ? r.achievement
      : a1e4 !== undefined ? (a1e4 / 10000).toFixed(4) : ''
    const artist = 'artist' in r ? r.artist : ''
    lines.push([
      r.source_kind ?? r.sourceKind ?? 'manual',
      r.song_title ?? r.title ?? '',
      artist ?? '',
      r.chart_type ?? r.chartType ?? 'SD',
      r.difficulty_index ?? r.difficultyIndex ?? r.difficulty ?? '',
      achievement,
      r.played_at ?? r.playedAt ?? '',
      r.dx_score ?? r.dxScore ?? '',
      r.fc ?? '',
      r.fs ?? '',
      r.rating_reported ?? r.reportedRating ?? '',
    ].map(escape).join(','))
  }
  return '\uFEFF' + lines.join('\n')
}

export function achievementDisplayForRecord(r: ImportRecord): string {
  if (r.achievement !== undefined) return String(r.achievement)
  if (typeof r.achievement_1e4 === 'number') return formatAchievement(r.achievement_1e4)
  const camel = r.achievement1e4
  return typeof camel === 'number' ? formatAchievement(camel) : '—'
}
