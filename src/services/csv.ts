import type { ImportRecord } from '../domain/types'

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

const HEADER_MAP: Record<string, keyof ImportRecord> = {
  source: 'source_kind',
  source_kind: 'source_kind',
  song_title: 'song_title',
  title: 'song_title',
  曲名: 'song_title',
  artist: 'artist',
  艺术家: 'artist',
  chart_type: 'chart_type',
  type: 'chart_type',
  类型: 'chart_type',
  difficulty: 'difficulty',
  level: 'difficulty',
  难度: 'difficulty',
  difficulty_index: 'difficulty_index',
  achievement: 'achievement',
  achievements: 'achievement',
  达成率: 'achievement',
  played_at: 'played_at',
  last_played_time: 'played_at',
  游玩时间: 'played_at',
  dx_score: 'dx_score',
  dxscore: 'dx_score',
  dx分: 'dx_score',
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
      if (h === 'difficulty_index' || h === 'dx_score') {
        const n = Number(value)
        record[h] = Number.isFinite(n) ? n : value
      } else {
        record[h] = value
      }
    })
    return record as unknown as ImportRecord
  })
}

export function recordsToCsv(records: ImportRecord[]): string {
  const headers = ['source', 'song_title', 'artist', 'chart_type', 'difficulty', 'achievement', 'played_at', 'dx_score', 'fc', 'fs']
  const escape = (value: unknown) => {
    let s = value === null || value === undefined ? '' : String(value)
    if (/^[=+\-@]/.test(s)) s = `'${s}`
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const lines = [headers.join(',')]
  for (const r of records) {
    lines.push([
      r.source_kind ?? 'manual', r.song_title, r.artist, r.chart_type, r.difficulty_index ?? r.difficulty,
      r.achievement, r.played_at, r.dx_score, r.fc, r.fs
    ].map(escape).join(','))
  }
  return '\uFEFF' + lines.join('\n')
}
