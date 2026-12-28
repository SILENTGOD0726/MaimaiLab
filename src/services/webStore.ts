import { parseAchievement, selectB50ForSettings } from '../domain/rating'
import type { BackupDocument, Bundle, ChartRow, Goal, GroupKind, ImportReport, Profile, ScoreRow, Settings } from '../domain/types'

const KEY = 'maimailab.web-preview.v1'
const nowIso = () => new Date().toISOString()
const id = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 10)}`

const VERSION_LABELS: Record<number, string> = {
  26000: '舞萌DX 2027', 25500: '舞萌DX 2026', 25000: '舞萌DX 2025', 24000: '舞萌DX 2024', 23000: '舞萌DX 2023'
}

interface NormalizedInput {
  song_title: string
  artist?: string
  chart_type: string
  difficulty_index: number
  achievement_1e4: number
  played_at?: string
  dx_score?: number
  fc?: string
  fs?: string
  rating_reported?: number
  source_kind?: string
}

export function loadBundle(): Bundle | null {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? (JSON.parse(raw) as Bundle) : null
  } catch {
    return null
  }
}

const MAP_KEY = 'maimailab.web-profile-map.v1'
const ATTEMPTS_KEY = 'maimailab.web-attempts.v1'

function loadProfileMap(): Record<string, Bundle> {
  try {
    const raw = localStorage.getItem(MAP_KEY)
    return raw ? JSON.parse(raw) as Record<string, Bundle> : {}
  } catch { return {} }
}

export function saveBundle(bundle: Bundle) {
  try {
    if (bundle.profile?.id) {
      const map = loadProfileMap()
      map[bundle.profile.id] = bundle
      const profiles = Object.values(map).map((b) => b.profile).filter(Boolean) as Profile[]
      bundle.profiles = profiles
      bundle.activeProfileId = bundle.profile.id
      map[bundle.profile.id] = bundle
      localStorage.setItem(MAP_KEY, JSON.stringify(map))
    }
  } catch { /* ignore quota errors */ }
  localStorage.setItem(KEY, JSON.stringify(bundle))
}

export function emptyBundle(displayName = '本地玩家'): Bundle {
  const ts = nowIso()
  const bundle: Bundle = {
    schemaVersion: 2,
    profile: { id: 'profile_local', displayName, server: 'CN', demo: false, createdAt: ts },
    settings: {
      theme: 'dark', server: 'CN', gameVersion: '舞萌DX 2027', gameVersionId: 26000, ruleset: 'auto',
      ratingSourcePreference: 'reported_first', allowRemoteCatalog: true, cacheTtlHours: 24, anonymizeExports: true
    },
    charts: [], scores: [], goals: [], b50: selectB50ForSettings([]), latestSync: null
  }
  refreshWebDerived(bundle)
  saveBundle(bundle)
  return bundle
}

export function demoBundle(): Bundle {
  const ts = nowIso()
  const charts: ChartRow[] = []
  const scores: ScoreRow[] = []
  for (let i = 0; i < 50; i++) {
    const group = i < 35 ? 'old' : 'new'
    const constantX10 = 105 + ((i * 7) % 45)
    const whole = Math.floor(constantX10 / 10)
    const level = `${whole}${constantX10 % 10 >= 6 ? '+' : ''}`
    const isAp = i % 11 === 0
    const achievement1e4 = isAp ? 1_005_000 : 970_000 + ((i * 371) % 34_500)
    const chartId = `demo_chart_${i}`
    charts.push({
      chartId, songId: `demo_song_${i}`, title: `Demo Sequence ${String(i + 1).padStart(2, '0')}`,
      artist: 'MaimaiLab Synthetic', genre: 'demo', bpm: 180, chartType: 'DX', difficultyIndex: 3,
      levelDisplay: level, constantX10, notesTotal: 800, tap: 520, hold: 90, slide: 110, touch: 50, break: 30,
      b50Group: group, availability: 'available', noteDesigner: 'synthetic', manualGroupOverride: true
    })
    scores.push({
      id: `demo_score_${i}`, chartId, title: `Demo Sequence ${String(i + 1).padStart(2, '0')}`,
      chartType: 'DX', difficultyIndex: 3, achievement1e4, dxScore: 1800 + ((i * 23) % 900),
      fc: isAp ? 'AP+' : null, fs: null, reportedRating: null, sourceKind: 'demo',
      playedAt: `2026-12-${String(1 + (i % 27)).padStart(2, '0')}T20:${String((i * 3) % 60).padStart(2, '0')}:00+08:00`,
      observedAt: ts, b50Group: group, constantX10, levelDisplay: level
    })
  }
  const goals: Goal[] = [7, 19, 41].map((n, idx) => ({
    id: `demo_goal_${idx}`, chartId: `demo_chart_${n}`, title: `Demo Sequence ${String(n + 1).padStart(2, '0')}`,
    targetKind: 'achievement', targetAchievement1e4: 1_005_000, priority: (idx + 1) * 10, sortOrder: idx,
    status: 'active', tags: '交互;纵连', notes: '演示目标：只作为练习计划，不代表真实手法诊断。', updatedAt: ts
  }))
  const bundle: Bundle = {
    schemaVersion: 2,
    profile: { id: 'profile_demo', displayName: '演示玩家', server: 'CN', demo: true, createdAt: ts },
    settings: {
      theme: 'dark', server: 'CN', gameVersion: '舞萌DX 2027', gameVersionId: 26000, ruleset: 'auto',
      ratingSourcePreference: 'reported_first', allowRemoteCatalog: true, cacheTtlHours: 24, anonymizeExports: true
    },
    charts, scores, goals, b50: selectB50ForSettings(scores), latestSync: null
  }
  refreshWebDerived(bundle)
  saveBundle(bundle)
  return bundle
}

function normalizeTitle(title: string) {
  return title.trim().toLowerCase().replace(/\s+/g, ' ')
}

function normalizeFc(value: unknown): string | undefined {
  if (value === null || value === undefined || value === '') return undefined
  const raw = String(value).trim().toLowerCase().replace(/\s+/g, '')
  if (['app', 'ap+'].includes(raw)) return 'AP+'
  if (['ap'].includes(raw)) return 'AP'
  if (['fcp', 'fc+'].includes(raw)) return 'FC+'
  if (raw === 'fc') return 'FC'
  return String(value).trim().toUpperCase()
}

function normalizeFs(value: unknown): string | undefined {
  if (value === null || value === undefined || value === '') return undefined
  const raw = String(value).trim().toLowerCase()
  const map: Record<string, string> = { fsdp: 'FDX+', fsd: 'FDX', fsp: 'FS+', fs: 'FS', sync: 'SYNC' }
  return map[raw] ?? String(value).trim().toUpperCase()
}

function difficultyIndex(obj: Record<string, unknown>): number {
  const raw = obj.difficulty_index ?? obj.difficultyIndex
  if (raw !== undefined && raw !== null && raw !== '') {
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0 || raw > 4) throw new Error(`非法难度索引: ${String(raw)}`)
    return raw
  }
  const d = String(obj.difficulty ?? '').trim().toUpperCase()
  if (['BASIC', '0', 'GREEN'].includes(d)) return 0
  if (['ADV', 'ADVANCED', '1', 'YELLOW'].includes(d)) return 1
  if (['EXP', 'EXPERT', '2', 'RED'].includes(d)) return 2
  if (['RE:MASTER', 'REMASTER', 'RE', '4', 'WHITE'].includes(d)) return 4
  if (['MAS', 'MASTER', '3', 'PURPLE'].includes(d)) return 3
  throw new Error(`无法识别难度: ${d || '空'}`)
}

function normalizeRecord(raw: unknown): NormalizedInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('记录必须是对象')
  const obj = raw as Record<string, unknown>
  const titleRaw = obj.song_title ?? obj.songTitle ?? obj.title
  const song_title = titleRaw === undefined || titleRaw === null ? '' : String(titleRaw).trim()
  if (!song_title) throw new Error('曲名为空')
  const chartRaw = String(obj.chart_type ?? obj.chartType ?? obj.type ?? 'SD').toUpperCase()
  const chart_type = ['UTAGE', 'BUDDY'].includes(chartRaw) ? 'UTAGE' : chartRaw === 'DX' ? 'DX' : 'SD'
  const difficulty_index = chart_type === 'UTAGE' ? 0 : difficultyIndex(obj)

  let achievement_1e4: number
  const a1e4 = obj.achievement_1e4 ?? obj.achievement1e4
  if (a1e4 !== undefined && a1e4 !== null) {
    if (typeof a1e4 !== 'number' || !Number.isInteger(a1e4) || a1e4 < 0 || a1e4 > 1_010_000) throw new Error('achievement_1e4 必须是 0..1010000 整数')
    achievement_1e4 = a1e4
  } else {
    const a = obj.achievement ?? obj.achievements
    if (a === undefined || a === null) throw new Error('缺少达成率 achievement')
    achievement_1e4 = parseAchievement(a as string | number)
  }

  const dxRaw = obj.dx_score ?? obj.dxScore
  if (dxRaw !== undefined && dxRaw !== null && (typeof dxRaw !== 'number' || !Number.isFinite(dxRaw) || dxRaw < 0)) throw new Error('dx_score 必须是非负数字')
  const pRaw = obj.played_at ?? obj.playedAt
  if (pRaw !== undefined && pRaw !== null && typeof pRaw !== 'string') throw new Error('played_at 必须是时间字符串')
  let played_at: string | undefined
  if (typeof pRaw === 'string' && pRaw.trim()) {
    const d = new Date(pRaw)
    if (Number.isNaN(d.getTime())) throw new Error('played_at 不是有效时间')
    played_at = d.toISOString()
  }
  const rRaw = obj.rating_reported ?? obj.reportedRating ?? obj.dx_rating
  if (rRaw !== undefined && rRaw !== null && (typeof rRaw !== 'number' || !Number.isFinite(rRaw))) throw new Error('rating_reported 必须是数字')
  const sourceRaw = obj.source_kind ?? obj.sourceKind
  return {
    song_title, artist: typeof obj.artist === 'string' ? obj.artist : undefined,
    chart_type, difficulty_index, achievement_1e4, played_at,
    dx_score: dxRaw === undefined || dxRaw === null ? undefined : Math.round(dxRaw),
    fc: normalizeFc(obj.fc), fs: normalizeFs(obj.fs),
    rating_reported: rRaw === undefined || rRaw === null ? undefined : Math.floor(rRaw),
    source_kind: typeof sourceRaw === 'string' ? sourceRaw : undefined,
  }
}

function family(v: number) { return v >= 10000 ? Math.floor(v / 100) * 100 : v }

function autoGroupForChart(c: ChartRow, settings?: Partial<Settings>): string {
  if (c.chartType === 'UTAGE' || c.availability === 'disabled') return 'excluded'
  const current = settings?.gameVersionId ?? 26000
  const ruleset = settings?.ruleset ?? 'auto'
  const circle = ruleset === 'circle' || (ruleset !== 'pre_circle' && current >= 26000)
  let v = c.originVersion ?? c.songVersionId
  if (c.difficultyIndex === 4 && c.originVersion && c.songVersionId && c.originVersion > c.songVersionId) v = c.songVersionId
  if (!v) return 'unknown'
  const fam = family(v)
  if (fam > family(current)) return 'unknown'
  const majors = [20000, 21000, 22000, 23000, 24000, 25000, 25500, 26000].filter((m) => m < family(current))
  const prev = majors.length ? majors[majors.length - 1] : undefined
  return fam === family(current) || (circle && prev !== undefined && fam === prev) ? 'new' : 'old'
}

function webRulesetObject(settings?: Settings): Record<string, unknown> {
  const mode = settings?.ruleset ?? 'auto'
  const version = settings?.gameVersionId ?? 26000
  const preCircle = mode === 'pre_circle' || (mode !== 'circle' && version < 26000)
  return {
    id: preCircle ? 'pre_circle_single_new' : 'circle_dxrating_baseline',
    displayName: preCircle ? 'CiRCLE 前单版本新曲组（AP 无 +1）' : 'CiRCLE B15 版本族口径（DXRating 社区基线）',
    capAchievement1e4: 1_005_000,
    apBonus: preCircle ? 0 : 1,
    oldLimit: 35,
    newLimit: 15,
    preferReported: settings?.ratingSourcePreference !== 'estimated_first',
    verified: true
  }
}

function refreshWebDerived(next: Bundle) {
  for (const c of next.charts) {
    if (!c.manualGroupOverride) c.b50Group = autoGroupForChart(c, next.settings) as GroupKind
  }
  const cmap = new Map(next.charts.map((c) => [c.chartId, c]))
  next.scores = next.scores.map((s) => {
    const c = s.chartId ? cmap.get(s.chartId) : undefined
    if (s.chartType === 'UTAGE') return { ...s, b50Group: 'excluded' }
    return c ? { ...s, b50Group: c.b50Group, constantX10: c.constantX10, levelDisplay: c.levelDisplay } : { ...s, b50Group: 'unknown' }
  })
  next.b50 = selectB50ForSettings(next.scores, next.settings)
  next.ruleset = webRulesetObject(next.settings)
}

function applyImport(bundle: Bundle, records: unknown[], sourceKind: string, strict: boolean): { bundle: Bundle; report: ImportReport } {
  const next = structuredClone(bundle)
  const report: ImportReport = { inserted: 0, duplicates: 0, unresolvedCharts: 0, errors: [] }
  const hashOf = (x: { title: string; type: string; diff: number; ach: number; played?: string | null; dx?: number | null; fc?: string | null; fs?: string | null; rating?: number | null }) =>
    `${normalizeTitle(x.title)}|${x.type}|${x.diff}|${x.ach}|${x.played || ''}|${x.dx ?? ''}|${x.fc || ''}|${x.fs || ''}|${x.rating ?? ''}`
  const seen = new Set(next.scores.map((s) => hashOf({ title: s.title, type: s.chartType, diff: s.difficultyIndex, ach: s.achievement1e4, played: s.playedAt, dx: s.dxScore, fc: s.fc, fs: s.fs, rating: s.reportedRating })))

  records.forEach((raw, rowIndex) => {
    try {
      const r = normalizeRecord(raw)
      const type = r.chart_type
      let chart = type === 'UTAGE' ? undefined : next.charts
        .filter((c) => normalizeTitle(c.title) === normalizeTitle(r.song_title) && c.chartType === type && c.difficultyIndex === r.difficulty_index)
        .sort((a, b) => Number(!!b.originVersion) - Number(!!a.originVersion))[0]
      if (!chart && type !== 'UTAGE') {
        report.unresolvedCharts++
        chart = {
          chartId: id('chart_local'), songId: id('song_local'), title: r.song_title, artist: r.artist, genre: 'import',
          chartType: type, difficultyIndex: r.difficulty_index, levelDisplay: ['BASIC', 'ADVANCED', 'EXPERT', 'MASTER', 'Re:MASTER'][r.difficulty_index],
          constantX10: null, b50Group: 'unknown', availability: 'available'
        }
        next.charts.push(chart)
      } else if (type === 'UTAGE') {
        report.unresolvedCharts++
      }
      const key = hashOf({ title: r.song_title, type, diff: r.difficulty_index, ach: r.achievement_1e4, played: r.played_at, dx: r.dx_score, fc: r.fc, fs: r.fs, rating: r.rating_reported })
      if (seen.has(key)) { report.duplicates++; return }
      seen.add(key)
      next.scores.unshift({
        id: id('score'), chartId: chart?.chartId ?? null, title: r.song_title, chartType: type, difficultyIndex: r.difficulty_index,
        achievement1e4: r.achievement_1e4, dxScore: r.dx_score ?? null, fc: r.fc ?? null, fs: r.fs ?? null,
        reportedRating: r.rating_reported ?? null, sourceKind: sourceKind === 'restore' ? (r.source_kind || 'migration') : sourceKind,
        playedAt: r.played_at ?? null, observedAt: nowIso(), b50Group: type === 'UTAGE' ? 'excluded' : (chart?.b50Group ?? 'unknown'),
        constantX10: chart?.constantX10 ?? null, levelDisplay: chart?.levelDisplay ?? null
      })
      report.inserted++
    } catch (error) {
      if (strict) throw new Error(`第 ${rowIndex + 1} 行：${error instanceof Error ? error.message : String(error)}`)
      report.errors.push({ row: rowIndex + 1, message: error instanceof Error ? error.message : String(error) })
    }
  })
  refreshWebDerived(next)
  return { bundle: next, report }
}

export function importRecords(bundle: Bundle, records: unknown[], sourceKind = 'csv'): { bundle: Bundle; report: ImportReport } {
  const result = applyImport(bundle, records, sourceKind, false)
  saveBundle(result.bundle)
  return result
}

export function addGoal(bundle: Bundle, goal: Partial<Goal>): Bundle {
  const next = structuredClone(bundle)
  next.goals.push({
    id: id('goal'), title: goal.title ?? '新目标', chartId: goal.chartId ?? null,
    targetKind: goal.targetKind ?? 'custom', targetAchievement1e4: goal.targetAchievement1e4 ?? null,
    targetRating: goal.targetRating ?? null, priority: goal.priority ?? 100, sortOrder: next.goals.length,
    status: 'active', tags: goal.tags ?? '', notes: goal.notes ?? '', updatedAt: nowIso()
  })
  saveBundle(next)
  return next
}

export function updateGoal(bundle: Bundle, goalId: string, patch: Partial<Goal> & { attemptAchievement1e4?: number; attemptNote?: string }): Bundle {
  const next = structuredClone(bundle)
  const g = next.goals.find((x) => x.id === goalId)
  if (!g) return next
  if (patch.status !== undefined) g.status = patch.status
  if (patch.notes !== undefined && patch.attemptAchievement1e4 === undefined) g.notes = patch.notes
  if (patch.sortOrder !== undefined) g.sortOrder = patch.sortOrder
  if (patch.attemptAchievement1e4 !== undefined) {
    g.attemptCount = (g.attemptCount ?? 0) + 1
    g.lastAttempt1e4 = patch.attemptAchievement1e4
  }
  g.updatedAt = nowIso()
  saveBundle(next)
  return next
}

export function reorderGoals(bundle: Bundle, ids: string[]): Bundle {
  const next = structuredClone(bundle)
  ids.forEach((goalId, index) => {
    const g = next.goals.find((x) => x.id === goalId)
    if (g) g.sortOrder = index + 1
  })
  saveBundle(next)
  return next
}

export function deleteScore(bundle: Bundle, scoreId: string): Bundle {
  const next = structuredClone(bundle)
  const target = next.scores.find((s) => s.id === scoreId)
  if (target && !['manual', 'csv', 'json', 'demo', 'migration'].includes(target.sourceKind)) {
    throw new Error('远程同步成绩不能作为单条本地记录删除。')
  }
  next.scores = next.scores.filter((s) => s.id !== scoreId)
  refreshWebDerived(next)
  saveBundle(next)
  return next
}

export function clearDemo(): Bundle | null {
  localStorage.removeItem(KEY)
  try {
    const map = loadProfileMap()
    delete map['profile_demo']
    localStorage.setItem(MAP_KEY, JSON.stringify(map))
    const remaining = Object.values(map)
    if (remaining.length) {
      const next = remaining[0]
      localStorage.setItem(KEY, JSON.stringify(next))
      return next
    }
  } catch { /* ignore */ }
  return null
}

function applySettingsFields(next: Bundle, patch: Partial<Settings> & { displayName?: string }) {
  const merged = { ...(next.settings as Settings), ...patch }
  if (patch.gameVersionId !== undefined && patch.gameVersion === undefined) merged.gameVersion = VERSION_LABELS[patch.gameVersionId] ?? String(patch.gameVersionId)
  if (!merged.gameVersionId) merged.gameVersionId = 26000
  next.settings = merged
  if (patch.server) next.profile!.server = patch.server
  if (patch.displayName?.trim()) next.profile!.displayName = patch.displayName.trim()
  for (const c of next.charts) {
    if (!c.manualGroupOverride) c.b50Group = autoGroupForChart(c, merged)
  }
}

export function updateSettings(bundle: Bundle, patch: Partial<Settings> & { displayName?: string }): Bundle {
  const next = structuredClone(bundle)
  applySettingsFields(next, patch)
  refreshWebDerived(next)
  saveBundle(next)
  return next
}

export function setChartGroup(bundle: Bundle, chartId: string, group: string): Bundle {
  const next = structuredClone(bundle)
  const c = next.charts.find((x) => x.chartId === chartId)
  if (!c) return next
  if (group === 'auto') {
    c.manualGroupOverride = false
    c.b50Group = autoGroupForChart(c, next.settings) as GroupKind
  } else {
    c.manualGroupOverride = true
    c.b50Group = group
  }
  refreshWebDerived(next)
  saveBundle(next)
  return next
}

function rebindWeb(next: Bundle): number {
  const catalogs = next.charts.filter((c) => !!c.originVersion)
  let rebound = 0
  for (const s of next.scores) {
    const cur = s.chartId ? next.charts.find((c) => c.chartId === s.chartId) : undefined
    if (cur?.originVersion || s.chartType === 'UTAGE') continue
    const matches = catalogs.filter((c) => normalizeTitle(c.title) === normalizeTitle(s.title) && c.chartType === s.chartType && c.difficultyIndex === s.difficultyIndex)
    if (matches.length === 1) {
      s.chartId = matches[0].chartId
      rebound++
    }
  }
  const used = new Set(next.scores.map((s) => s.chartId).filter(Boolean))
  const goalUsed = new Set(next.goals.map((g) => g.chartId).filter(Boolean))
  next.charts = next.charts.filter((c) => !!c.originVersion || c.chartId.startsWith('demo_') || used.has(c.chartId) || goalUsed.has(c.chartId))
  for (const c of next.charts) if (!c.manualGroupOverride) c.b50Group = autoGroupForChart(c, next.settings)
  return rebound
}

export function upsertCatalog(bundle: Bundle, body: unknown): { bundle: Bundle; report: Record<string, unknown> } {
  const obj = body as { data?: { songs?: unknown[] }; songs?: unknown[] }
  const songs = (obj?.data?.songs ?? obj?.songs ?? (Array.isArray(body) ? body : null)) as Array<Record<string, unknown>> | null
  if (!Array.isArray(songs)) throw new Error('未找到 songs 数组')
  const next = structuredClone(bundle)
  let songCount = 0, chartCount = 0
  for (const song of songs) {
    const externalId = String(song.id ?? '')
    const title = String(song.title ?? 'Unknown')
    if (!externalId) continue
    const existingSong = next.charts.find((c) => c.songId === `lxns_${externalId}`)
    const songId = existingSong?.songId ?? `lxns_${externalId}`
    songCount++
    const diffs = song.difficulties as Record<string, Array<Record<string, unknown>>> | undefined
    for (const [key, arr] of Object.entries(diffs ?? {})) {
      if (key !== 'standard' && key !== 'dx' || !Array.isArray(arr)) continue
      const chartType = key === 'standard' ? 'SD' : 'DX'
      for (const d of arr) {
        const diff = Number(d.difficulty ?? 0)
        if (diff < 0 || diff > 4) continue
        const chartId = `lxns_${externalId}_${chartType}_${diff}`
        const originVersion = typeof d.version === 'number' ? d.version : (typeof song.version === 'number' ? song.version : null)
        const constantX10 = typeof d.level_value === 'number' ? Math.round(d.level_value * 10) : null
        const availability = song.disabled || d.disabled ? 'disabled' : 'available'
        const prev = next.charts.find((c) => c.chartId === chartId)
        const chart: ChartRow = {
          chartId, songId, title, artist: (song.artist as string) ?? null, genre: (song.genre as string) ?? null, bpm: (song.bpm as number) ?? null,
          chartType, difficultyIndex: diff, levelDisplay: (d.level as string) ?? null, constantX10,
          notesTotal: ((d.notes as Record<string, number>)?.total) ?? null,
          b50Group: prev?.b50Group ?? 'unknown', availability,
          originVersion, songVersionId: (song.version as number) ?? null,
          manualGroupOverride: prev?.manualGroupOverride ?? false, noteDesigner: (d.note_designer as string) ?? null
        }
        chart.b50Group = chart.manualGroupOverride ? chart.b50Group : autoGroupForChart(chart, next.settings)
        if (prev) Object.assign(prev, chart); else next.charts.push(chart)
        chartCount++
      }
    }
  }
  const reboundScores = rebindWeb(next)
  refreshWebDerived(next)
  saveBundle(next)
  return { bundle: next, report: { songs: songCount, charts: chartCount, reboundScores, snapshotId: id('snapshot'), fetchedAt: nowIso() } }
}

export function exportBackup(bundle: Bundle): BackupDocument {
  const anonymize = bundle.settings?.anonymizeExports ?? true
  return {
    format: 'maimai-lab-backup', schemaVersion: 2, exportedAt: nowIso(), anonymized: anonymize,
    profile: { displayName: anonymize ? null : bundle.profile?.displayName, server: bundle.profile?.server },
    settings: bundle.settings,
    scores: bundle.scores.map((s) => ({
      song_title: s.title, chart_type: s.chartType, difficulty_index: s.difficultyIndex,
      achievement_1e4: s.achievement1e4, played_at: s.playedAt, dx_score: s.dxScore, fc: s.fc, fs: s.fs,
      rating_reported: s.reportedRating, source_kind: s.sourceKind
    })),
    goals: bundle.goals.map((g) => ({
      title: g.title, target_kind: g.targetKind, target_achievement_1e4: g.targetAchievement1e4,
      target_rating: g.targetRating, status: g.status, sort_order: g.sortOrder, tags: g.tags, notes: g.notes
    }))
  }
}

export function restoreBundle(bundle: Bundle, backup: unknown): { bundle: Bundle; report: ImportReport } {
  const isObject = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
  if (!isObject(backup)) throw new Error('备份文件必须是 JSON 对象')
  const raw = backup
  const v1 = raw.schemaVersion === 1 && (
    raw.format === 'maimailab-backup-v1' ||
    (raw.format === undefined && isObject(raw.profile) && isObject(raw.b50) && Array.isArray(raw.charts))
  )
  if (!v1 && !(raw.format === 'maimai-lab-backup' && raw.schemaVersion === 2)) {
    throw new Error('无法识别档案备份格式或版本')
  }
  if (!Array.isArray(raw.scores)) throw new Error('档案备份缺少成绩数组')
  if ((raw.goals !== undefined && !Array.isArray(raw.goals)) ||
      [raw.settings, raw.profile].some((value) => value != null && !isObject(value))) {
    throw new Error('档案备份的目标、设置或档案字段无效')
  }
  // Dry-run strictly on a clone first: any bad score aborts without writing anything.
  const dry = applyImport(bundle, raw.scores, 'restore', true)
  let next = dry.bundle
  let restoredGoals = 0
  if (Array.isArray(raw.goals)) {
    for (const item of raw.goals) {
      if (!isObject(item) || typeof item.title !== 'string' || !item.title.trim()) {
        throw new Error('备份中的练习目标缺少名称')
      }
      const g = item
      const title = item.title.trim()
      const targetKind = String(g.target_kind ?? g.targetKind ?? 'custom')
      const notes = (g.notes as string) ?? ''
      if (next.goals.some((x) => x.title === title && x.targetKind === targetKind && (x.notes ?? '') === notes)) continue
      next.goals.push({
        id: id('goal'), chartId: null, title, targetKind,
        targetAchievement1e4: (g.target_achievement_1e4 ?? g.targetAchievement1e4 ?? null) as number | null,
        targetRating: (g.target_rating ?? g.targetRating ?? null) as number | null,
        priority: 100, sortOrder: Number(g.sort_order ?? g.sortOrder ?? restoredGoals + 1),
        status: String(g.status ?? 'active'), tags: (g.tags as string) ?? '', notes, updatedAt: nowIso()
      })
      restoredGoals++
    }
  }
  if (isObject(raw.settings)) {
    const settings = { ...raw.settings }
    if (v1 && settings.ruleset === 'community_classic_2026_12') settings.ruleset = 'auto'
    applySettingsFields(next, settings as Partial<Settings>)
  }
  const p = raw.profile as { displayName?: string | null; server?: string } | undefined
  if (p?.server) next.profile!.server = p.server
  if (p?.displayName) next.profile!.displayName = p.displayName
  refreshWebDerived(next)
  saveBundle(next)
  return { bundle: next, report: { ...dry.report, restoredGoals, restoredSettings: !!raw.settings } }
}

// ---------------- v0.2.0 browser-preview parity helpers ----------------

export function switchProfile(current: Bundle, profileId: string): Bundle {
  const map = loadProfileMap()
  if (current.profile?.id) map[current.profile.id] = current
  const target = map[profileId]
  if (!target?.profile) throw new Error('目标档案不存在')
  target.activeProfileId = profileId
  saveBundle(target)
  localStorage.setItem(KEY, JSON.stringify(target))
  return target
}

export function createProfile(current: Bundle, displayName: string, server = 'CN'): Bundle {
  const name = displayName.trim()
  if (!name) throw new Error('档案昵称不能为空')
  const map = loadProfileMap()
  if (current.profile?.id) map[current.profile.id] = current
  const ts = nowIso()
  const pid = id('profile_web')
  const fresh: Bundle = {
    schemaVersion: 2,
    profile: { id: pid, displayName: name, server, demo: false, createdAt: ts },
    settings: {
      theme: 'dark', server, gameVersion: '舞萌DX 2027', gameVersionId: 26000, ruleset: 'auto',
      ratingSourcePreference: 'reported_first', allowRemoteCatalog: true, cacheTtlHours: 24, anonymizeExports: true
    },
    charts: [], scores: [], goals: [], b50: selectB50ForSettings([]), latestSync: null, ratingHistory: []
  }
  // share existing public catalog (read-only catalog shared across profiles, groups recomputed per profile)
  if (current.charts.some((c) => c.originVersion)) {
    fresh.charts = structuredClone(current.charts).map((c) => ({ ...c, b50Group: c.manualGroupOverride ? 'unknown' : c.b50Group, manualGroupOverride: false }))
  }
  refreshWebDerived(fresh)
  map[pid] = fresh
  fresh.activeProfileId = pid
  saveBundle(fresh)
  localStorage.setItem(KEY, JSON.stringify(fresh))
  return fresh
}

interface WebAttemptRecord {
  judgments?: Record<string, Record<string, number | undefined>> | null
}
function loadAttempts(): WebAttemptRecord[] {
  try { return JSON.parse(localStorage.getItem(ATTEMPTS_KEY) || '[]') } catch { return [] }
}

export function recordAttemptWeb(bundle: Bundle, input: Record<string, unknown>): Bundle {
  const chartId = String(input.chartId ?? '').trim()
  if (!chartId) throw new Error('缺少 chartId')
  const ach = Number(input.achievement1e4)
  if (!Number.isInteger(ach) || ach < 0 || ach > 1_010_000) throw new Error('achievement1e4 必须为 0..1010000 整数')
  const next = structuredClone(bundle)
  const chart = next.charts.find((c) => c.chartId === chartId)
  if (!chart) throw new Error('谱面不存在')
  const ts = nowIso()
  const best = next.scores.filter((s) => s.chartId === chartId).reduce((m, s) => Math.max(m, s.achievement1e4), -1)
  if (ach > best) {
    next.scores.unshift({
      id: id('score'), chartId, title: chart.title, chartType: chart.chartType, difficultyIndex: chart.difficultyIndex,
      achievement1e4: ach, dxScore: (input.dxScore as number | null | undefined) ?? null,
      fc: (input.fc as string | null | undefined) ?? null, fs: (input.fs as string | null | undefined) ?? null,
      reportedRating: null, sourceKind: 'manual', playedAt: (input.playedAt as string | null | undefined) || ts,
      observedAt: ts, b50Group: chart.b50Group, constantX10: chart.constantX10 ?? null, levelDisplay: chart.levelDisplay ?? null
    })
  }
  refreshWebDerived(next)
  const hist = next.ratingHistory ? [...next.ratingHistory] : []
  hist.push({ observedAt: ts, total: next.b50.total, b35: next.b50.oldTotal, b15: next.b50.newTotal })
  next.ratingHistory = hist
  try {
    const arr = loadAttempts()
    arr.push({ judgments: (input.judgments as WebAttemptRecord['judgments']) ?? null })
    localStorage.setItem(ATTEMPTS_KEY, JSON.stringify(arr))
  } catch { /* ignore */ }
  saveBundle(next)
  return next
}

export function importAliasesWeb(bundle: Bundle, payload: unknown): { inserted: number; skipped: number; duplicates: number; bundle: Bundle } {
  const root = (payload as Record<string, unknown> | null)?.data && typeof (payload as Record<string, unknown>).data === 'object'
    ? (payload as Record<string, unknown>).data as Record<string, unknown>
    : payload as Record<string, unknown> | null
  const list = Array.isArray(payload) ? payload : root?.aliases
  if (!Array.isArray(list)) throw new Error('别名 JSON 格式不正确：缺少 aliases 数组')
  const next = structuredClone(bundle)
  let inserted = 0, skipped = 0, duplicates = 0
  for (const item of list) {
    const obj = item as Record<string, unknown> | null
    if (!obj) continue
    const ext = String(obj.song_id ?? obj.songId ?? obj.id ?? '').trim()
    const names: string[] = Array.isArray(obj.aliases) ? (obj.aliases as unknown[]).map(String) : (typeof obj.alias === 'string' ? [obj.alias] : [])
    const matching = next.charts.filter((c) => c.songId === `lxns_${ext}`)
    for (const raw of names) {
      const clean = raw.trim()
      if (!clean || !ext) { skipped++; continue }
      if (!matching.length) { skipped++; continue }
      const first = matching[0]
      first.aliases = first.aliases ?? []
      if (first.aliases.includes(clean)) { duplicates++ } else { first.aliases.push(clean); inserted++ }
    }
  }
  saveBundle(next)
  return { inserted, skipped, duplicates, bundle: next }
}

export function attemptJudgmentSummaryWeb() {
  const attempts = loadAttempts()
  const totalAttempts = attempts.length
  const types = ['tap', 'hold', 'slide', 'touch', 'break']
  const fields = ['criticalPerfect', 'perfect', 'great', 'good', 'miss', 'fast', 'late']
  const noteTypes = types.map((nt) => {
    const rows = attempts.map((a) => a.judgments?.[nt]).filter((x): x is Record<string, number | undefined> => !!x)
    const row: Record<string, string | number | null> = { noteType: nt, count: rows.length }
    for (const f of fields) {
      const vals = rows.map((r) => r[f]).filter((v): v is number => typeof v === 'number')
      row[f] = vals.length ? vals.reduce((a, b) => a + b, 0) : null
    }
    return row
  })
  return { totalAttempts, noteTypes }
}
