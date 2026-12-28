ALTER TABLE songs ADD COLUMN origin_version INTEGER;
ALTER TABLE charts ADD COLUMN origin_version INTEGER;
ALTER TABLE charts ADD COLUMN song_version_id INTEGER;
ALTER TABLE charts ADD COLUMN current_rev TEXT;
ALTER TABLE app_settings ADD COLUMN game_version_id INTEGER NOT NULL DEFAULT 26000;

CREATE TABLE IF NOT EXISTS profile_chart_groups (
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  chart_id TEXT NOT NULL REFERENCES charts(id) ON DELETE CASCADE,
  b50_group TEXT NOT NULL,
  manual_override INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (profile_id, chart_id)
);

CREATE INDEX IF NOT EXISTS idx_profile_chart_groups_profile
  ON profile_chart_groups(profile_id, b50_group);

UPDATE app_settings
SET game_version_id = 26000
WHERE game_version_id IS NULL;

UPDATE app_settings
SET game_version = '舞萌DX 2027'
WHERE game_version IS NULL AND ruleset = 'community_classic_2026_12';

UPDATE app_settings
SET ruleset = 'auto'
WHERE ruleset = 'community_classic_2026_12';

INSERT OR IGNORE INTO profile_chart_groups(profile_id, chart_id, b50_group, manual_override, updated_at)
SELECT p.id, c.id, c.b50_group, CASE WHEN p.demo = 1 THEN 1 ELSE 0 END, p.updated_at
FROM profiles p
CROSS JOIN charts c
WHERE c.b50_group IN ('old', 'new', 'unknown', 'excluded');
