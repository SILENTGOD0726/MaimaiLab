-- MaimaiLab initial schema. All timestamps are UTC RFC3339 strings.
-- Achievement values are percent * 10000 integers (101.0000% = 1010000).

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  server TEXT NOT NULL DEFAULT 'CN',
  demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS providers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  config_schema_version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS provider_accounts (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL REFERENCES providers(id),
  external_account_ref TEXT,
  credential_mode TEXT NOT NULL DEFAULT 'session_only',
  last_sync_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(profile_id, provider_id, external_account_ref)
);

CREATE TABLE IF NOT EXISTS catalog_snapshots (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  server TEXT NOT NULL,
  game_version TEXT,
  fetched_at TEXT NOT NULL,
  etag TEXT,
  sha256 TEXT,
  schema_version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL,
  raw_path TEXT
);

CREATE TABLE IF NOT EXISTS songs (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  normalized_title TEXT NOT NULL,
  artist TEXT,
  genre TEXT,
  bpm INTEGER,
  release_date TEXT,
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_songs_title ON songs(title);
CREATE INDEX IF NOT EXISTS idx_songs_normalized_title ON songs(normalized_title);

CREATE TABLE IF NOT EXISTS song_external_ids (
  provider TEXT NOT NULL,
  external_id TEXT NOT NULL,
  song_id TEXT NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY(provider, external_id)
);
CREATE INDEX IF NOT EXISTS idx_song_external_song ON song_external_ids(song_id);

CREATE TABLE IF NOT EXISTS charts (
  id TEXT PRIMARY KEY,
  song_id TEXT NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  server TEXT NOT NULL DEFAULT 'CN',
  chart_type TEXT NOT NULL CHECK(chart_type IN ('SD','DX','UTAGE','STANDARD','DX_CHART')),
  difficulty_index INTEGER NOT NULL CHECK(difficulty_index BETWEEN 0 AND 5),
  chart_variant TEXT NOT NULL DEFAULT 'default',
  released_at TEXT,
  availability TEXT NOT NULL DEFAULT 'available' CHECK(availability IN ('available','locked','disabled','unreleased','utage')),
  note_designer TEXT,
  b50_group TEXT NOT NULL DEFAULT 'unknown' CHECK(b50_group IN ('old','new','unknown','excluded')),
  group_rule_version TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(song_id, server, chart_type, difficulty_index, chart_variant)
);
CREATE INDEX IF NOT EXISTS idx_charts_song ON charts(song_id);
CREATE INDEX IF NOT EXISTS idx_charts_group ON charts(b50_group, availability);

CREATE TABLE IF NOT EXISTS chart_revisions (
  id TEXT PRIMARY KEY,
  chart_id TEXT NOT NULL REFERENCES charts(id) ON DELETE CASCADE,
  snapshot_id TEXT REFERENCES catalog_snapshots(id),
  game_version TEXT,
  level_display TEXT,
  constant_x10 INTEGER,
  notes_total INTEGER,
  tap INTEGER,
  hold INTEGER,
  slide INTEGER,
  touch INTEGER,
  break_count INTEGER,
  availability TEXT NOT NULL DEFAULT 'available',
  valid_from TEXT NOT NULL,
  valid_to TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chart_revisions_chart ON chart_revisions(chart_id, valid_from);

CREATE TABLE IF NOT EXISTS aliases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT,
  song_id TEXT NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  alias TEXT NOT NULL,
  normalized_alias TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(provider, song_id, normalized_alias)
);
CREATE INDEX IF NOT EXISTS idx_aliases_normalized ON aliases(normalized_alias);

CREATE TABLE IF NOT EXISTS chart_mappings (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  source_chart_id TEXT NOT NULL,
  local_chart_id TEXT REFERENCES charts(id) ON DELETE SET NULL,
  confidence REAL NOT NULL DEFAULT 0,
  verification_status TEXT NOT NULL DEFAULT 'unresolved'
    CHECK(verification_status IN ('unresolved','candidate','verified','rejected')),
  reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(provider, source_chart_id)
);

CREATE TABLE IF NOT EXISTS score_observations (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  provider_account_id TEXT REFERENCES provider_accounts(id) ON DELETE SET NULL,
  chart_id TEXT REFERENCES charts(id) ON DELETE SET NULL,
  external_song_id TEXT,
  song_title TEXT NOT NULL,
  chart_type TEXT NOT NULL,
  difficulty_index INTEGER NOT NULL,
  observed_at TEXT NOT NULL,
  played_at TEXT,
  uploaded_at TEXT,
  achievement_1e4 INTEGER NOT NULL CHECK(achievement_1e4 BETWEEN 0 AND 1010000),
  dx_score INTEGER,
  fc TEXT,
  fs TEXT,
  rating_reported INTEGER,
  grade TEXT,
  external_event_id TEXT,
  source_kind TEXT NOT NULL CHECK(source_kind IN ('manual','csv','json','lxns','divingfish','screenshot','migration','demo')),
  source_hash TEXT NOT NULL,
  snapshot_id TEXT REFERENCES catalog_snapshots(id),
  raw_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(profile_id, source_hash)
);
CREATE INDEX IF NOT EXISTS idx_scores_profile_chart_time
  ON score_observations(profile_id, chart_id, observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_scores_profile_played
  ON score_observations(profile_id, played_at DESC);
CREATE INDEX IF NOT EXISTS idx_scores_external_event
  ON score_observations(profile_id, external_event_id);

CREATE TABLE IF NOT EXISTS play_sessions (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  source_kind TEXT NOT NULL DEFAULT 'manual',
  notes TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS play_attempts (
  id TEXT PRIMARY KEY,
  session_id TEXT REFERENCES play_sessions(id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  chart_id TEXT REFERENCES charts(id) ON DELETE SET NULL,
  achievement_1e4 INTEGER,
  dx_score INTEGER,
  played_at TEXT,
  evidence_id TEXT,
  notes TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_attempts_profile_time ON play_attempts(profile_id, played_at DESC);

CREATE TABLE IF NOT EXISTS judgments (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL REFERENCES play_attempts(id) ON DELETE CASCADE,
  note_type TEXT NOT NULL CHECK(note_type IN ('total','tap','hold','slide','touch','break')),
  critical_perfect INTEGER,
  perfect INTEGER,
  great INTEGER,
  good INTEGER,
  miss INTEGER,
  fast INTEGER,
  late INTEGER,
  confidence TEXT NOT NULL DEFAULT 'unknown',
  evidence_type TEXT NOT NULL DEFAULT 'manual',
  created_at TEXT NOT NULL,
  UNIQUE(attempt_id, note_type)
);

CREATE TABLE IF NOT EXISTS evidence_files (
  id TEXT PRIMARY KEY,
  hash TEXT NOT NULL UNIQUE,
  local_path TEXT NOT NULL,
  import_at TEXT NOT NULL,
  mime_type TEXT,
  size_bytes INTEGER,
  kind TEXT NOT NULL DEFAULT 'screenshot'
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id TEXT PRIMARY KEY,
  account_id TEXT REFERENCES provider_accounts(id) ON DELETE SET NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  source_version TEXT,
  status TEXT NOT NULL CHECK(status IN ('running','success','partial','failed','cancelled')),
  new_count INTEGER NOT NULL DEFAULT 0,
  changed_count INTEGER NOT NULL DEFAULT 0,
  unchanged_count INTEGER NOT NULL DEFAULT 0,
  unresolved_count INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  message TEXT
);

CREATE TABLE IF NOT EXISTS rating_snapshots (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  observed_at TEXT NOT NULL,
  ruleset TEXT NOT NULL,
  catalog_snapshot_id TEXT,
  b35_total INTEGER,
  b15_total INTEGER,
  provider_total INTEGER,
  computed_total INTEGER,
  coverage TEXT NOT NULL DEFAULT 'partial',
  notes TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rating_snapshots_profile_time ON rating_snapshots(profile_id, observed_at);

CREATE TABLE IF NOT EXISTS b50_items (
  id TEXT PRIMARY KEY,
  snapshot_id TEXT NOT NULL REFERENCES rating_snapshots(id) ON DELETE CASCADE,
  group_kind TEXT NOT NULL CHECK(group_kind IN ('old','new')),
  rank_position INTEGER NOT NULL,
  chart_id TEXT REFERENCES charts(id) ON DELETE SET NULL,
  score_id TEXT REFERENCES score_observations(id) ON DELETE SET NULL,
  rating INTEGER NOT NULL,
  achievement_1e4 INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(snapshot_id, group_kind, rank_position)
);

CREATE TABLE IF NOT EXISTS practice_goals (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  chart_id TEXT REFERENCES charts(id) ON DELETE SET NULL,
  song_title TEXT NOT NULL,
  target_kind TEXT NOT NULL CHECK(target_kind IN ('rating','achievement','ap','ap_plus','custom')),
  target_achievement_1e4 INTEGER,
  target_rating INTEGER,
  priority INTEGER NOT NULL DEFAULT 100,
  sort_order INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','done','hidden','dropped')),
  tags TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_goals_profile_status_order ON practice_goals(profile_id, status, sort_order);

CREATE TABLE IF NOT EXISTS practice_events (
  id TEXT PRIMARY KEY,
  goal_id TEXT NOT NULL REFERENCES practice_goals(id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK(event_type IN ('created','attempt','completed','note','reordered')),
  achievement_1e4 INTEGER,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_practice_events_goal_time ON practice_events(goal_id, created_at);

CREATE TABLE IF NOT EXISTS app_settings (
  profile_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  theme TEXT NOT NULL DEFAULT 'dark',
  server TEXT NOT NULL DEFAULT 'CN',
  game_version TEXT,
  ruleset TEXT NOT NULL DEFAULT 'community_classic_2026_12',
  rating_source_preference TEXT NOT NULL DEFAULT 'reported_first',
  allow_remote_catalog INTEGER NOT NULL DEFAULT 1,
  cache_ttl_hours INTEGER NOT NULL DEFAULT 24,
  anonymize_exports INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);
