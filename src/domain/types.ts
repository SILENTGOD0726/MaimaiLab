export type GroupKind = 'old' | 'new' | 'unknown' | 'excluded'

export interface Profile {
  id: string
  displayName: string
  server: string
  demo: boolean
  createdAt: string
}

export interface Settings {
  theme: 'dark' | 'light'
  server: string
  gameVersion?: string | null
  gameVersionId?: number
  ruleset: string
  ratingSourcePreference: string
  allowRemoteCatalog: boolean
  cacheTtlHours: number
  anonymizeExports: boolean
}

export interface ChartRow {
  chartId: string
  songId: string
  title: string
  artist?: string | null
  genre?: string | null
  bpm?: number | null
  chartType: 'SD' | 'DX' | 'UTAGE' | string
  difficultyIndex: number
  levelDisplay?: string | null
  constantX10?: number | null
  notesTotal?: number | null
  tap?: number | null
  hold?: number | null
  slide?: number | null
  touch?: number | null
  break?: number | null
  b50Group: GroupKind | string
  availability: string
  originVersion?: number | null
  songVersionId?: number | null
  manualGroupOverride?: boolean
  noteDesigner?: string | null
  aliases?: string[]
}

export interface ScoreRow {
  id: string
  chartId?: string | null
  title: string
  chartType: string
  difficultyIndex: number
  achievement1e4: number
  dxScore?: number | null
  fc?: string | null
  fs?: string | null
  reportedRating?: number | null
  sourceKind: string
  playedAt?: string | null
  observedAt: string
  b50Group: GroupKind | string
  constantX10?: number | null
  levelDisplay?: string | null
}

export interface Goal {
  id: string
  chartId?: string | null
  title: string
  targetKind: string
  targetAchievement1e4?: number | null
  targetRating?: number | null
  priority: number
  sortOrder: number
  status: 'active' | 'done' | 'hidden' | 'dropped' | string
  tags?: string | null
  notes?: string | null
  updatedAt: string
  attemptCount?: number
  lastAttempt1e4?: number | null
}

export interface B50Item {
  group: GroupKind
  rankPosition: number
  scoreId: string
  chartId: string
  title: string
  difficultyIndex: number
  levelDisplay?: string | null
  constantX10?: number | null
  achievement1e4: number
  rating: number
  reportedRating?: number | null
  ratingSource: 'reported' | 'estimated' | string
}

export interface B50Result {
  old: B50Item[]
  new: B50Item[]
  oldTotal: number
  newTotal: number
  total: number
  eligibleChartCount: number
  unknownGroupCount: number
  missingConstantCount: number
  coverage: string
}

export interface SyncRun {
  id: string
  startedAt: string
  endedAt?: string | null
  status: string
  newCount: number
  changedCount: number
  unresolvedCount: number
  errorCode?: string | null
  message?: string | null
}

export interface Bundle {
  schemaVersion: number
  needsOnboarding?: boolean
  profile?: Profile
  profiles?: Profile[]
  activeProfileId?: string
  ratingHistory?: Array<{ observedAt: string; total: number; b35: number; b15: number; ruleset?: string }>
  settings?: Settings
  charts: ChartRow[]
  scores: ScoreRow[]
  goals: Goal[]
  b50: B50Result
  latestSync?: SyncRun | null
  ruleset?: Record<string, unknown>
  exportedAt?: string
  format?: string
}

export interface ImportRecord {
  song_title: string
  artist?: string
  chart_type?: string
  difficulty_index?: number
  difficulty?: string
  achievement?: string | number
  achievement_1e4?: number
  played_at?: string
  dx_score?: number
  fc?: string | null
  fs?: string | null
  rating_reported?: number
  source_kind?: string
  [key: string]: unknown
}

export interface ImportReport {
  inserted: number
  duplicates: number
  unresolvedCharts: number
  errors: Array<{ row: number; message: string }>
  restoredGoals?: number
  restoredSettings?: boolean
}

export interface BackupDocument {
  format?: string
  schemaVersion?: number
  exportedAt?: string
  anonymized?: boolean
  scores: Array<Record<string, unknown>>
  goals?: Array<Record<string, unknown>>
  settings?: Partial<Settings>
  profile?: { displayName?: string | null; server?: string }
  [key: string]: unknown
}
