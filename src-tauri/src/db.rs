use crate::domain::rating::{select_b50, B50Group, RatingRuleset, ScoreCandidate};
use crate::import_export::parse::{normalize_title, ScoreInput};
use crate::providers::extract_data;
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::Path;
use uuid::Uuid;

const MIGRATION_0001: &str = include_str!("../migrations/0001_init.sql");

pub fn now() -> String {
    Utc::now().to_rfc3339()
}

#[derive(Debug)]
pub enum DbError {
    Sql(rusqlite::Error),
    Msg(String),
}

impl std::fmt::Display for DbError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            DbError::Sql(e) => write!(f, "{e}"),
            DbError::Msg(s) => write!(f, "{s}"),
        }
    }
}

impl std::error::Error for DbError {}

impl From<rusqlite::Error> for DbError {
    fn from(value: rusqlite::Error) -> Self {
        DbError::Sql(value)
    }
}

impl From<String> for DbError {
    fn from(value: String) -> Self {
        DbError::Msg(value)
    }
}

impl From<&str> for DbError {
    fn from(value: &str) -> Self {
        DbError::Msg(value.to_string())
    }
}

impl From<DbError> for String {
    fn from(value: DbError) -> Self {
        value.to_string()
    }
}

pub type DbResult<T> = Result<T, DbError>;

pub fn open_database(path: &Path) -> DbResult<Connection> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("创建数据目录失败: {e}"))?;
    }
    let conn = Connection::open(path).map_err(|e| format!("打开 SQLite 失败: {e}"))?;
    conn.pragma_update(None, "foreign_keys", "ON")
        .map_err(|e| format!("启用外键失败: {e}"))?;
    conn.pragma_update(None, "journal_mode", "WAL")
        .map_err(|e| format!("启用 WAL 失败: {e}"))?;
    conn.pragma_update(None, "busy_timeout", 5000)
        .map_err(|e| format!("设置 busy_timeout 失败: {e}"))?;
    migrate(&conn)?;
    Ok(conn)
}

fn migrate(conn: &Connection) -> DbResult<()> {
    conn.execute_batch(MIGRATION_0001)
        .map_err(|e| format!("执行 0001 迁移失败: {e}"))?;
    conn.execute(
        "INSERT OR IGNORE INTO schema_migrations(version,name) VALUES (1,'init')",
        [],
    )
    .map_err(|e| format!("记录迁移版本失败: {e}"))?;
    Ok(())
}

fn new_id(prefix: &str) -> String {
    format!("{prefix}_{}", Uuid::new_v4())
}

fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    hex::encode(hasher.finalize())
}

fn difficulty_label(index: i64, display: Option<&str>) -> String {
    if let Some(v) = display {
        if !v.trim().is_empty() {
            return v.to_string();
        }
    }
    match index {
        0 => "BASIC".to_string(),
        1 => "ADVANCED".to_string(),
        2 => "EXPERT".to_string(),
        3 => "MASTER".to_string(),
        4 => "Re:MASTER".to_string(),
        _ => "UNKNOWN".to_string(),
    }
}

pub fn seed_demo(conn: &Connection) -> DbResult<String> {
    let existing: Option<String> = conn
        .query_row(
            "SELECT id FROM profiles WHERE demo=1 ORDER BY created_at LIMIT 1",
            [],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    if let Some(id) = existing {
        return Ok(id);
    }

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let profile_id = "profile_demo".to_string();
    let ts = now();
    tx.execute(
        "INSERT INTO profiles(id,display_name,server,demo,created_at,updated_at)
         VALUES (?1,'演示玩家','CN',1,?2,?2)",
        params![profile_id, ts],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO providers(id,name,config_schema_version,created_at)
         VALUES ('provider_lxns','LXNS',1,?1),('provider_divingfish','Diving-Fish',1,?1)",
        params![ts],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO app_settings(profile_id,theme,server,ruleset,rating_source_preference,updated_at)
         VALUES (?1,'dark','CN','community_classic_2026_12','reported_first',?2)",
        params![profile_id, ts],
    )
    .map_err(|e| e.to_string())?;

    for i in 0..50i64 {
        let old_group = i < 35;
        let group = if old_group { "old" } else { "new" };
        let song_id = format!("demo_song_{i:03}");
        let chart_id = format!("demo_chart_{i:03}");
        let revision_id = format!("demo_rev_{i:03}");
        let external_id = format!("demo-{i:03}");
        let constant_x10 = 105 + ((i * 7) % 45); // 10.5 - 14.9
        let whole = constant_x10 / 10;
        let frac = constant_x10 % 10;
        let level = format!("{whole}{}", if frac >= 6 { "+" } else { "" });
        let title = format!("Demo Sequence {:02}", i + 1);
        let played_at = format!(
            "2026-12-{:02}T20:{:02}:00+08:00",
            1 + (i % 27),
            (i * 3) % 60
        );
        let is_ap = i % 11 == 0;
        let achievement = if is_ap {
            1_005_000
        } else {
            970_000 + ((i * 371) % 34_500)
        };
        let dx_score = 1800 + (i * 23) % 900;
        let score_id = format!("demo_score_{i:03}");
        let hash = sha256_hex(&format!("demo|{chart_id}|{achievement}|{played_at}"));

        tx.execute(
            "INSERT INTO songs(id,title,normalized_title,artist,genre,bpm,release_date,disabled,created_at,updated_at)
             VALUES (?1,?2,?3,'MaimaiLab Synthetic','demo',180,'2026-01-01',0,?4,?4)",
            params![song_id, title, normalize_title(&title), ts],
        )?;
        tx.execute(
            "INSERT INTO song_external_ids(provider,external_id,song_id,created_at)
             VALUES ('lxns',?1,?2,?3)",
            params![external_id, song_id, ts],
        )?;
        tx.execute(
            "INSERT INTO charts(id,song_id,server,chart_type,difficulty_index,chart_variant,released_at,availability,note_designer,b50_group,group_rule_version,created_at,updated_at)
             VALUES (?1,?2,'CN','DX',3,'default','2026-01-01','available','synthetic',?3,'demo_explicit_v1',?4,?4)",
            params![chart_id, song_id, group, ts],
        )?;
        tx.execute(
            "INSERT INTO chart_revisions(id,chart_id,game_version,level_display,constant_x10,notes_total,tap,hold,slide,touch,break_count,availability,valid_from,created_at)
             VALUES (?1,?2,'demo',?3,?4,800,520,90,110,50,30,'available',?5,?5)",
            params![revision_id, chart_id, level, constant_x10, ts],
        )?;
        tx.execute(
            "INSERT INTO score_observations(
              id,profile_id,chart_id,external_song_id,song_title,chart_type,difficulty_index,
              observed_at,played_at,achievement_1e4,dx_score,fc,fs,grade,source_kind,source_hash,created_at,updated_at)
             VALUES (?1,?2,?3,?4,?5,'DX',3,?6,?6,?7,?8,?9,NULL,NULL,'demo',?10,?11,?11)",
            params![
                score_id, profile_id, chart_id, external_id, title, played_at,
                achievement, dx_score, if is_ap { Some("AP+") } else { None::<&str> },
                hash, ts
            ],
        )?;
    }

    for (idx, chart_suffix) in ["007", "019", "041"].iter().enumerate() {
        let goal_id = format!("demo_goal_{idx}");
        let chart_id = format!("demo_chart_{chart_suffix}");
        let title = format!(
            "Demo Sequence {}",
            chart_suffix.parse::<i64>().unwrap_or(0) + 1
        );
        tx.execute(
            "INSERT INTO practice_goals(id,profile_id,chart_id,song_title,target_kind,target_achievement_1e4,priority,sort_order,status,tags,notes,created_at,updated_at)
             VALUES (?1,?2,?3,?4,'achievement',1005000,?5,?5,'active','交互;纵连','演示目标：只作为练习计划，不代表真实手法诊断。',?6,?6)",
            params![goal_id, profile_id, chart_id, title, (idx + 1) * 10, ts],
        )?;
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(profile_id)
}

fn group_from_db(s: &str) -> B50Group {
    match s {
        "old" => B50Group::Old,
        "new" => B50Group::New,
        "excluded" => B50Group::Excluded,
        _ => B50Group::Unknown,
    }
}

pub fn bundle(conn: &Connection) -> DbResult<Value> {
    let profile = conn
        .query_row(
            "SELECT id,display_name,server,demo,created_at FROM profiles ORDER BY demo DESC, created_at LIMIT 1",
            [],
            |r| {
                Ok(json!({
                    "id": r.get::<_, String>(0)?,
                    "displayName": r.get::<_, String>(1)?,
                    "server": r.get::<_, String>(2)?,
                    "demo": r.get::<_, i64>(3)? != 0,
                    "createdAt": r.get::<_, String>(4)?,
                }))
            },
        )
        .optional()
        .map_err(|e| e.to_string())?;

    let Some(profile) = profile else {
        return Ok(json!({ "needsOnboarding": true }));
    };
    let profile_id = profile["id"].as_str().unwrap_or("");

    let settings = conn
        .query_row(
            "SELECT theme,server,game_version,ruleset,rating_source_preference,allow_remote_catalog,cache_ttl_hours,anonymize_exports
             FROM app_settings WHERE profile_id=?1",
            params![profile_id],
            |r| Ok(json!({
                "theme": r.get::<_,String>(0)?,
                "server": r.get::<_,String>(1)?,
                "gameVersion": r.get::<_,Option<String>>(2)?,
                "ruleset": r.get::<_,String>(3)?,
                "ratingSourcePreference": r.get::<_,String>(4)?,
                "allowRemoteCatalog": r.get::<_,i64>(5)? != 0,
                "cacheTtlHours": r.get::<_,i64>(6)?,
                "anonymizeExports": r.get::<_,i64>(7)? != 0,
            })),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .unwrap_or_else(|| json!({}));

    let mut chart_stmt = conn
        .prepare(
            "SELECT c.id,c.song_id,s.title,s.artist,s.genre,s.bpm,c.chart_type,c.difficulty_index,
                    cr.level_display,cr.constant_x10,cr.notes_total,cr.tap,cr.hold,cr.slide,cr.touch,cr.break_count,
                    c.b50_group,c.availability,c.note_designer
             FROM charts c JOIN songs s ON s.id=c.song_id
             LEFT JOIN chart_revisions cr ON cr.id=(
                SELECT id FROM chart_revisions WHERE chart_id=c.id ORDER BY valid_from DESC, created_at DESC LIMIT 1)
             ORDER BY s.title,c.difficulty_index",
        )
        .map_err(|e| e.to_string())?;
    let charts = chart_stmt
        .query_map([], |r| {
            Ok(json!({
                "chartId": r.get::<_,String>(0)?,
                "songId": r.get::<_,String>(1)?,
                "title": r.get::<_,String>(2)?,
                "artist": r.get::<_,Option<String>>(3)?,
                "genre": r.get::<_,Option<String>>(4)?,
                "bpm": r.get::<_,Option<i64>>(5)?,
                "chartType": r.get::<_,String>(6)?,
                "difficultyIndex": r.get::<_,i64>(7)?,
                "levelDisplay": r.get::<_,Option<String>>(8)?,
                "constantX10": r.get::<_,Option<i64>>(9)?,
                "notesTotal": r.get::<_,Option<i64>>(10)?,
                "tap": r.get::<_,Option<i64>>(11)?,
                "hold": r.get::<_,Option<i64>>(12)?,
                "slide": r.get::<_,Option<i64>>(13)?,
                "touch": r.get::<_,Option<i64>>(14)?,
                "break": r.get::<_,Option<i64>>(15)?,
                "b50Group": r.get::<_,String>(16)?,
                "availability": r.get::<_,String>(17)?,
                "noteDesigner": r.get::<_,Option<String>>(18)?,
            }))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    let mut score_stmt = conn
        .prepare(
            "SELECT o.id,o.chart_id,o.song_title,o.chart_type,o.difficulty_index,
                    o.achievement_1e4,o.dx_score,o.fc,o.fs,o.rating_reported,o.source_kind,
                    o.played_at,o.observed_at,c.b50_group,cr.constant_x10,cr.level_display
             FROM score_observations o
             LEFT JOIN charts c ON c.id=o.chart_id
             LEFT JOIN chart_revisions cr ON cr.id=(
                SELECT id FROM chart_revisions WHERE chart_id=c.id ORDER BY valid_from DESC, created_at DESC LIMIT 1)
             WHERE o.profile_id=?1
             ORDER BY COALESCE(o.played_at,o.observed_at) DESC, o.created_at DESC",
        )
        .map_err(|e| e.to_string())?;
    let score_rows = score_stmt
        .query_map(params![profile_id], |r| {
            let group: Option<String> = r.get(13)?;
            Ok((
                json!({
                    "id": r.get::<_,String>(0)?,
                    "chartId": r.get::<_,Option<String>>(1)?,
                    "title": r.get::<_,String>(2)?,
                    "chartType": r.get::<_,String>(3)?,
                    "difficultyIndex": r.get::<_,i64>(4)?,
                    "achievement1e4": r.get::<_,i64>(5)?,
                    "dxScore": r.get::<_,Option<i64>>(6)?,
                    "fc": r.get::<_,Option<String>>(7)?,
                    "fs": r.get::<_,Option<String>>(8)?,
                    "reportedRating": r.get::<_,Option<i64>>(9)?,
                    "sourceKind": r.get::<_,String>(10)?,
                    "playedAt": r.get::<_,Option<String>>(11)?,
                    "observedAt": r.get::<_,String>(12)?,
                    "b50Group": group.clone().unwrap_or_else(|| "unknown".to_string()),
                    "constantX10": r.get::<_,Option<i64>>(14)?,
                    "levelDisplay": r.get::<_,Option<String>>(15)?,
                }),
                ScoreCandidate {
                    score_id: r.get::<_, String>(0)?,
                    chart_id: r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                    group_kind: group
                        .map(|g| group_from_db(&g))
                        .unwrap_or(B50Group::Unknown),
                    title: r.get::<_, String>(2)?,
                    difficulty_index: r.get::<_, i64>(4)?,
                    level_display: r.get::<_, Option<String>>(15)?,
                    constant_x10: r.get::<_, Option<i64>>(14)?,
                    achievement_1e4: r.get::<_, i64>(5)?,
                    fc: r.get::<_, Option<String>>(7)?,
                    reported_rating: r.get::<_, Option<i64>>(9)?,
                    played_at: r.get::<_, Option<String>>(11)?,
                },
            ))
        })
        .map_err(|e| e.to_string())?;
    let mut scores = Vec::new();
    let mut candidates = Vec::new();
    for row in score_rows {
        let (value, candidate) = row.map_err(|e| e.to_string())?;
        scores.push(value);
        if !candidate.chart_id.is_empty() {
            candidates.push(candidate);
        }
    }

    let ruleset = RatingRuleset::default();
    let b50 = select_b50(candidates, &ruleset);
    let b50_json = serde_json::to_value(&b50).map_err(|e| e.to_string())?;

    let mut goal_stmt = conn
        .prepare(
            "SELECT id,chart_id,song_title,target_kind,target_achievement_1e4,target_rating,
                    priority,sort_order,status,tags,notes,updated_at
             FROM practice_goals WHERE profile_id=?1 ORDER BY sort_order,priority DESC",
        )
        .map_err(|e| e.to_string())?;
    let goals = goal_stmt
        .query_map(params![profile_id], |r| {
            Ok(json!({
                "id": r.get::<_,String>(0)?,
                "chartId": r.get::<_,Option<String>>(1)?,
                "title": r.get::<_,String>(2)?,
                "targetKind": r.get::<_,String>(3)?,
                "targetAchievement1e4": r.get::<_,Option<i64>>(4)?,
                "targetRating": r.get::<_,Option<i64>>(5)?,
                "priority": r.get::<_,i64>(6)?,
                "sortOrder": r.get::<_,i64>(7)?,
                "status": r.get::<_,String>(8)?,
                "tags": r.get::<_,Option<String>>(9)?,
                "notes": r.get::<_,Option<String>>(10)?,
                "updatedAt": r.get::<_,String>(11)?,
            }))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    let latest_sync = conn
        .query_row(
            "SELECT id,started_at,ended_at,status,new_count,changed_count,unresolved_count,error_code,message
             FROM sync_runs ORDER BY started_at DESC LIMIT 1",
            [],
            |r| Ok(json!({
                "id": r.get::<_,String>(0)?,
                "startedAt": r.get::<_,String>(1)?,
                "endedAt": r.get::<_,Option<String>>(2)?,
                "status": r.get::<_,String>(3)?,
                "newCount": r.get::<_,i64>(4)?,
                "changedCount": r.get::<_,i64>(5)?,
                "unresolvedCount": r.get::<_,i64>(6)?,
                "errorCode": r.get::<_,Option<String>>(7)?,
                "message": r.get::<_,Option<String>>(8)?,
            })),
        )
        .optional()
        .map_err(|e| e.to_string())?;

    Ok(json!({
        "schemaVersion": 1,
        "profile": profile,
        "settings": settings,
        "charts": charts,
        "scores": scores,
        "goals": goals,
        "b50": b50_json,
        "latestSync": latest_sync,
        "ruleset": serde_json::to_value(&ruleset).map_err(|e| e.to_string())?,
    }))
}

fn find_or_create_chart(
    tx: &rusqlite::Transaction<'_>,
    title: &str,
    artist: Option<&str>,
    chart_type: &str,
    difficulty: i64,
) -> DbResult<(String, bool)> {
    let normalized = normalize_title(title);
    let existing: Option<String> = tx
        .query_row(
            "SELECT c.id FROM charts c JOIN songs s ON s.id=c.song_id
             WHERE s.normalized_title=?1 AND c.chart_type=?2 AND c.difficulty_index=?3 AND c.server='CN'
             LIMIT 1",
            params![normalized, chart_type, difficulty],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    if let Some(id) = existing {
        return Ok((id, false));
    }

    let ts = now();
    let song_id = new_id("song_local");
    let chart_id = new_id("chart_local");
    let revision_id = new_id("rev_local");
    tx.execute(
        "INSERT INTO songs(id,title,normalized_title,artist,genre,created_at,updated_at)
         VALUES (?1,?2,?3,?4,'import',?5,?5)",
        params![song_id, title.trim(), normalized, artist, ts],
    )?;
    tx.execute(
        "INSERT INTO charts(id,song_id,server,chart_type,difficulty_index,availability,b50_group,group_rule_version,created_at,updated_at)
         VALUES (?1,?2,'CN',?3,?4,'available','unknown','unresolved_manual_import',?5,?5)",
        params![chart_id, song_id, chart_type, difficulty, ts],
    )?;
    tx.execute(
        "INSERT INTO chart_revisions(id,chart_id,game_version,level_display,constant_x10,availability,valid_from,created_at)
         VALUES (?1,?2,'unknown',?3,NULL,'available',?4,?4)",
        params![revision_id, chart_id, difficulty_label(difficulty, None), ts],
    )?;
    tx.execute(
        "INSERT INTO chart_mappings(id,provider,source_chart_id,local_chart_id,confidence,verification_status,reason,created_at,updated_at)
         VALUES (?1,'manual',?2,?3,0.2,'unresolved','同名/类型/难度未匹配到已知定数；已隔离为未知分组，不参与精确 B50 估算。',?4,?4)",
        params![new_id("map"), format!("manual:{normalized}:{chart_type}:{difficulty}"), chart_id, ts],
    )?;
    Ok((chart_id, true))
}

pub fn import_records(
    conn: &Connection,
    profile_id: &str,
    records: Vec<ScoreInput>,
    source_kind: &str,
) -> DbResult<Value> {
    let mut inserted = 0usize;
    let mut duplicates = 0usize;
    let mut unresolved = 0usize;
    let mut errors = Vec::new();
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let ts = now();

    for (idx, input) in records.into_iter().enumerate() {
        let result = (|| -> DbResult<()> {
            let title = input.song_title.trim().to_string();
            if title.is_empty() {
                return Err("曲名为空".into());
            }
            let difficulty = input.normalized_difficulty()?;
            let achievement = input.normalized_achievement()?;
            let chart_type = input.normalized_chart_type();
            let (chart_id, created_chart) = find_or_create_chart(
                &tx,
                &title,
                input.artist.as_deref(),
                &chart_type,
                difficulty,
            )?;
            if created_chart {
                unresolved += 1;
            }
            let played_at = input.played_at.clone().filter(|s| !s.trim().is_empty());
            let event_id = input.external_event_id.clone();
            let hash_input = format!(
                "{profile_id}|{}|{chart_type}|{difficulty}|{achievement}|{}|{}|{}|{}",
                title,
                played_at.clone().unwrap_or_default(),
                input.dx_score.unwrap_or_default(),
                input.fc.clone().unwrap_or_default(),
                event_id.clone().unwrap_or_default()
            );
            let hash = sha256_hex(&hash_input);
            let exists: Option<String> = tx
                .query_row(
                    "SELECT id FROM score_observations WHERE profile_id=?1 AND source_hash=?2",
                    params![profile_id, hash],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|e| e.to_string())?;
            if exists.is_some() {
                duplicates += 1;
                return Ok(());
            }
            tx.execute(
                "INSERT INTO score_observations(
                  id,profile_id,chart_id,song_title,chart_type,difficulty_index,observed_at,played_at,
                  achievement_1e4,dx_score,fc,fs,source_kind,external_event_id,source_hash,created_at,updated_at)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?7,?7)",
                params![
                    new_id("score"), profile_id, chart_id, title, chart_type, difficulty,
                    ts, played_at, achievement, input.dx_score,
                    input.fc.as_ref().map(|s| s.trim().to_uppercase()),
                    input.fs, source_kind, event_id, hash
                ],
            )?;
            inserted += 1;
            Ok(())
        })();
        if let Err(message) = result {
            errors.push(json!({ "row": idx + 1, "message": message.to_string() }));
        }
    }

    tx.commit().map_err(|e| format!("提交导入事务失败: {e}"))?;
    Ok(json!({
        "inserted": inserted,
        "duplicates": duplicates,
        "unresolvedCharts": unresolved,
        "errors": errors,
    }))
}

pub fn add_goal(conn: &Connection, profile_id: &str, input: Value) -> DbResult<Value> {
    let ts = now();
    let id = new_id("goal");
    let title = input
        .get("title")
        .and_then(Value::as_str)
        .unwrap_or("未命名练习")
        .to_string();
    let chart_id = input.get("chartId").and_then(Value::as_str);
    let target_kind = input
        .get("targetKind")
        .and_then(Value::as_str)
        .unwrap_or("custom");
    let target_achievement = input.get("targetAchievement1e4").and_then(Value::as_i64);
    let target_rating = input.get("targetRating").and_then(Value::as_i64);
    let tags = input.get("tags").and_then(Value::as_str);
    let notes = input.get("notes").and_then(Value::as_str);
    let order = input.get("sortOrder").and_then(Value::as_i64).unwrap_or(0);
    conn.execute(
        "INSERT INTO practice_goals(id,profile_id,chart_id,song_title,target_kind,target_achievement_1e4,target_rating,priority,sort_order,status,tags,notes,created_at,updated_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,'active',?10,?11,?12,?12)",
        params![id, profile_id, chart_id, title, target_kind, target_achievement, target_rating, order, order, tags, notes, ts],
    ).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO practice_events(id,goal_id,profile_id,event_type,note,created_at)
         VALUES (?1,?2,?3,'created',?4,?5)",
        params![new_id("event"), id, profile_id, notes, ts],
    )
    .map_err(|e| e.to_string())?;
    Ok(json!({ "id": id }))
}

pub fn update_goal(conn: &Connection, goal_id: &str, patch: Value) -> DbResult<()> {
    let ts = now();
    if let Some(status) = patch.get("status").and_then(Value::as_str) {
        conn.execute(
            "UPDATE practice_goals SET status=?1,updated_at=?2 WHERE id=?3",
            params![status, ts, goal_id],
        )
        .map_err(|e| e.to_string())?;
    }
    if let Some(notes) = patch.get("notes").and_then(Value::as_str) {
        conn.execute(
            "UPDATE practice_goals SET notes=?1,updated_at=?2 WHERE id=?3",
            params![notes, ts, goal_id],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO practice_events(id,goal_id,profile_id,event_type,note,created_at)
             SELECT ?1,id,profile_id,'note',?2,?3 FROM practice_goals WHERE id=?4",
            params![new_id("event"), notes, ts, goal_id],
        )
        .map_err(|e| e.to_string())?;
    }
    if let Some(order) = patch.get("sortOrder").and_then(Value::as_i64) {
        conn.execute(
            "UPDATE practice_goals SET sort_order=?1,updated_at=?2 WHERE id=?3",
            params![order, ts, goal_id],
        )
        .map_err(|e| e.to_string())?;
    }
    if let Some(achievement) = patch.get("attemptAchievement1e4").and_then(Value::as_i64) {
        conn.execute(
            "INSERT INTO practice_events(id,goal_id,profile_id,event_type,achievement_1e4,note,created_at)
             SELECT ?1,id,profile_id,'attempt',?2,?3,?4 FROM practice_goals WHERE id=?5",
            params![new_id("event"), achievement, patch.get("notes").and_then(Value::as_str), ts, goal_id],
        ).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn delete_score(conn: &Connection, score_id: &str) -> DbResult<()> {
    let source: Option<String> = conn
        .query_row(
            "SELECT source_kind FROM score_observations WHERE id=?1",
            params![score_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let Some(source) = source else {
        return Ok(());
    };
    if !matches!(source.as_str(), "manual" | "csv" | "json" | "demo") {
        return Err(
            "远程同步成绩不能作为单条本地记录删除；可在数据源管理中清除本地缓存后重新同步。".into(),
        );
    }
    conn.execute(
        "DELETE FROM score_observations WHERE id=?1",
        params![score_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn clear_demo(conn: &Connection) -> DbResult<()> {
    conn.execute("DELETE FROM profiles WHERE demo=1", [])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn ensure_default_profile(
    conn: &Connection,
    mode: &str,
    display_name: &str,
) -> DbResult<String> {
    if mode == "demo" {
        return seed_demo(conn);
    }
    let existing: Option<String> = conn
        .query_row(
            "SELECT id FROM profiles WHERE demo=0 ORDER BY created_at LIMIT 1",
            [],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    if let Some(id) = existing {
        return Ok(id);
    }
    let id = new_id("profile");
    let ts = now();
    conn.execute(
        "INSERT INTO profiles(id,display_name,server,demo,created_at,updated_at) VALUES (?1,?2,'CN',0,?3,?3)",
        params![id, display_name, ts],
    ).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO app_settings(profile_id,theme,server,ruleset,updated_at) VALUES (?1,'dark','CN','community_classic_2026_12',?2)",
        params![id, ts],
    ).map_err(|e| e.to_string())?;
    Ok(id)
}

pub fn update_settings(conn: &Connection, profile_id: &str, patch: Value) -> DbResult<Value> {
    let ts = now();
    let theme = patch.get("theme").and_then(Value::as_str);
    let game_version = patch.get("gameVersion").and_then(Value::as_str);
    let allow_remote = patch
        .get("allowRemoteCatalog")
        .and_then(Value::as_bool)
        .map(|v| v as i64);
    let anonymize = patch
        .get("anonymizeExports")
        .and_then(Value::as_bool)
        .map(|v| v as i64);
    conn.execute(
        "UPDATE app_settings SET
           theme = COALESCE(?2, theme),
           game_version = CASE WHEN ?3 IS NULL THEN game_version ELSE ?3 END,
           allow_remote_catalog = COALESCE(?4, allow_remote_catalog),
           anonymize_exports = COALESCE(?5, anonymize_exports),
           updated_at = ?6
         WHERE profile_id=?1",
        params![profile_id, theme, game_version, allow_remote, anonymize, ts],
    )?;
    bundle(conn)
}

fn upsert_lxns_chart(
    tx: &rusqlite::Transaction<'_>,
    song_id: &str,
    chart_type: &str,
    diff: &Value,
    snapshot_id: &str,
) -> DbResult<()> {
    let difficulty = diff.get("difficulty").and_then(Value::as_i64).unwrap_or(0);
    let level = diff
        .get("level")
        .and_then(Value::as_str)
        .map(str::to_string);
    let constant_x10 = diff
        .get("level_value")
        .and_then(Value::as_f64)
        .map(|v| (v * 10.0).round() as i64);
    let designer = diff
        .get("note_designer")
        .and_then(Value::as_str)
        .map(str::to_string);
    let version = diff
        .get("version")
        .and_then(Value::as_i64)
        .map(|v| v.to_string());
    let release_date = diff
        .get("release_date")
        .and_then(Value::as_str)
        .map(str::to_string);
    let availability = if diff.get("locked").and_then(Value::as_bool).unwrap_or(false) {
        "locked"
    } else if diff
        .get("disabled")
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        "disabled"
    } else if chart_type == "UTAGE" {
        "utage"
    } else {
        "available"
    };
    let ts = now();
    let chart_id: String = tx
        .query_row(
            "SELECT id FROM charts WHERE song_id=?1 AND server='CN' AND chart_type=?2 AND difficulty_index=?3 AND chart_variant='default'",
            params![song_id, chart_type, difficulty],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .unwrap_or_else(|| new_id("chart_lxns"));

    tx.execute(
        "INSERT INTO charts(id,song_id,server,chart_type,difficulty_index,chart_variant,released_at,availability,note_designer,b50_group,group_rule_version,created_at,updated_at)
         VALUES (?1,?2,'CN',?3,?4,'default',?5,?6,?7,'unknown','requires_cn_version_rule',?8,?8)
         ON CONFLICT(id) DO UPDATE SET released_at=excluded.released_at,availability=excluded.availability,note_designer=excluded.note_designer,updated_at=excluded.updated_at",
        params![chart_id, song_id, chart_type, difficulty, release_date, availability, designer, ts],
    )?;

    let current_rev: Option<String> = tx
        .query_row(
            "SELECT id FROM chart_revisions WHERE chart_id=?1 ORDER BY valid_from DESC,created_at DESC LIMIT 1",
            params![chart_id],
            |r| r.get(0),
        )
        .optional()?;
    let notes = diff.get("notes");
    if current_rev.is_none() {
        tx.execute(
            "INSERT INTO chart_revisions(id,chart_id,snapshot_id,game_version,level_display,constant_x10,
              notes_total,tap,hold,slide,touch,break_count,availability,valid_from,created_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?14)",
            params![
                new_id("rev_lxns"), chart_id, snapshot_id, version, level, constant_x10,
                notes.and_then(|n| n.get("total")).and_then(Value::as_i64),
                notes.and_then(|n| n.get("tap")).and_then(Value::as_i64),
                notes.and_then(|n| n.get("hold")).and_then(Value::as_i64),
                notes.and_then(|n| n.get("slide")).and_then(Value::as_i64),
                notes.and_then(|n| n.get("touch")).and_then(Value::as_i64),
                notes.and_then(|n| n.get("break")).and_then(Value::as_i64),
                availability, release_date.unwrap_or_else(|| ts.clone()), ts
            ],
        )?;
    }
    Ok(())
}

pub fn upsert_lxns_catalog(conn: &Connection, body: &Value) -> DbResult<Value> {
    let data = extract_data(body).ok_or("响应缺少数据对象")?;
    let songs = data
        .get("songs")
        .and_then(Value::as_array)
        .or_else(|| data.as_array())
        .ok_or("未找到 songs 数组")?;
    let ts = now();
    let snapshot_id = new_id("snapshot");
    let raw_sha = sha256_hex(&body.to_string());
    conn.execute(
        "INSERT INTO catalog_snapshots(id,provider,server,game_version,fetched_at,sha256,schema_version,status)
         VALUES (?1,'lxns','CN',NULL,?2,?3,1,'success')",
        params![snapshot_id, ts, raw_sha],
    )?;
    let tx = conn.unchecked_transaction()?;
    let mut song_count = 0usize;
    let mut chart_count = 0usize;
    for song in songs {
        let Some(external_id) = song.get("id").map(|v| match v {
            Value::String(s) => s.clone(),
            other => other.to_string().trim_matches('"').to_string(),
        }) else {
            continue;
        };
        let title = song
            .get("title")
            .and_then(Value::as_str)
            .unwrap_or("Unknown")
            .to_string();
        let artist = song.get("artist").and_then(Value::as_str);
        let genre = song.get("genre").and_then(Value::as_str);
        let bpm = song.get("bpm").and_then(Value::as_i64);
        let release_date = song.get("release_date").and_then(Value::as_str);
        let disabled = song
            .get("disabled")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let normalized = normalize_title(&title);

        let song_id: String = tx
            .query_row(
                "SELECT song_id FROM song_external_ids WHERE provider='lxns' AND external_id=?1",
                params![external_id],
                |r| r.get(0),
            )
            .optional()?
            .unwrap_or_else(|| new_id("song_lxns"));

        tx.execute(
            "INSERT INTO songs(id,title,normalized_title,artist,genre,bpm,release_date,disabled,created_at,updated_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?9)
             ON CONFLICT(id) DO UPDATE SET title=excluded.title,normalized_title=excluded.normalized_title,
               artist=excluded.artist,genre=excluded.genre,bpm=excluded.bpm,release_date=excluded.release_date,
               disabled=excluded.disabled,updated_at=excluded.updated_at",
            params![song_id, title, normalized, artist, genre, bpm, release_date, disabled as i64, ts],
        )?;
        tx.execute(
            "INSERT INTO song_external_ids(provider,external_id,song_id,created_at)
             VALUES ('lxns',?1,?2,?3) ON CONFLICT(provider,external_id) DO UPDATE SET song_id=excluded.song_id",
            params![external_id, song_id, ts],
        )?;
        song_count += 1;

        if let Some(diffs) = song.get("difficulties").and_then(Value::as_object) {
            for (kind, arr) in diffs {
                let chart_type = match kind.as_str() {
                    "standard" => "SD",
                    "dx" => "DX",
                    _ => "UTAGE",
                };
                if let Some(items) = arr.as_array() {
                    for diff in items {
                        upsert_lxns_chart(&tx, &song_id, chart_type, diff, &snapshot_id)?;
                        chart_count += 1;
                    }
                }
            }
        }
    }
    tx.commit()?;
    Ok(
        json!({ "songs": song_count, "charts": chart_count, "snapshotId": snapshot_id, "fetchedAt": ts }),
    )
}

fn find_lxns_chart(
    conn: &Connection,
    external_song_id: &str,
    chart_type: &str,
    difficulty: i64,
) -> DbResult<Option<String>> {
    let value = conn
        .query_row(
            "SELECT c.id FROM charts c
             JOIN song_external_ids x ON x.song_id=c.song_id
             WHERE x.provider='lxns' AND x.external_id=?1 AND c.chart_type=?2 AND c.difficulty_index=?3
             LIMIT 1",
            params![external_song_id, chart_type, difficulty],
            |r| r.get(0),
        )
        .optional()?;
    Ok(value)
}

pub fn sync_lxns_scores(conn: &Connection, profile_id: &str, body: &Value) -> DbResult<Value> {
    let data = extract_data(body).ok_or("个人成绩响应缺少 data")?;
    let scores = data
        .get("scores")
        .and_then(Value::as_array)
        .or_else(|| data.as_array())
        .ok_or("未找到 scores 数组")?;
    let ts = now();
    let run_id = new_id("sync");
    conn.execute(
        "INSERT INTO sync_runs(id,started_at,status,message) VALUES (?1,?2,'running','LXNS session token sync')",
        params![run_id, ts],
    )?;
    let tx = conn.unchecked_transaction()?;
    let mut new_count = 0usize;
    let mut duplicate_count = 0usize;
    let mut unresolved = 0usize;

    for score in scores {
        let Some(title) = score.get("song_name").and_then(Value::as_str) else {
            continue;
        };
        let external_song_id = score.get("id").map(|v| match v {
            Value::String(s) => s.clone(),
            other => other.to_string(),
        });
        let difficulty = score
            .get("level_index")
            .and_then(Value::as_i64)
            .unwrap_or(0);
        let raw_type = score.get("type").and_then(Value::as_str).unwrap_or("dx");
        let chart_type = if raw_type.eq_ignore_ascii_case("standard") || raw_type == "SD" {
            "SD"
        } else {
            "DX"
        };
        let achievement = if let Some(v) = score.get("achievements").and_then(Value::as_f64) {
            format!("{v:.4}")
        } else {
            score
                .get("achievements")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string()
        };
        let Ok(achievement_1e4) = crate::domain::rating::parse_achievement(&achievement) else {
            unresolved += 1;
            continue;
        };
        let chart_id = match &external_song_id {
            Some(id) => find_lxns_chart(&tx, id, chart_type, difficulty)?,
            None => None,
        };
        if chart_id.is_none() {
            unresolved += 1;
        }
        let event_id = score
            .get("id")
            .or_else(|| score.get("upload_time"))
            .map(|v| v.to_string());
        let played_at = score
            .get("last_played_time")
            .or_else(|| score.get("play_time"))
            .and_then(Value::as_str)
            .map(str::to_string);
        let hash = sha256_hex(&format!(
            "lxns|{}|{chart_type}|{difficulty}|{achievement_1e4}|{}",
            external_song_id
                .clone()
                .unwrap_or_else(|| title.to_string()),
            played_at.clone().unwrap_or_default()
        ));
        let exists: Option<String> = tx
            .query_row(
                "SELECT id FROM score_observations WHERE profile_id=?1 AND source_hash=?2",
                params![profile_id, hash],
                |r| r.get(0),
            )
            .optional()?;
        if exists.is_some() {
            duplicate_count += 1;
            continue;
        }
        tx.execute(
            "INSERT INTO score_observations(
              id,profile_id,chart_id,external_song_id,song_title,chart_type,difficulty_index,
              observed_at,played_at,uploaded_at,achievement_1e4,dx_score,fc,fs,rating_reported,
              source_kind,external_event_id,source_hash,raw_json,created_at,updated_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,'lxns',?16,?17,?18,?8,?8)",
            params![
                new_id("score_lxns"),
                profile_id,
                chart_id,
                external_song_id,
                title,
                chart_type,
                difficulty,
                ts,
                played_at,
                score.get("upload_time").and_then(Value::as_str),
                achievement_1e4,
                score.get("dx_score").and_then(Value::as_i64),
                score
                    .get("fc")
                    .and_then(Value::as_str)
                    .map(str::to_uppercase),
                score
                    .get("fs")
                    .and_then(Value::as_str)
                    .map(str::to_uppercase),
                score
                    .get("dx_rating")
                    .and_then(Value::as_i64)
                    .or_else(|| score.get("rating").and_then(Value::as_i64)),
                event_id,
                hash,
                score.to_string()
            ],
        )?;
        new_count += 1;
    }
    tx.commit()?;
    conn.execute(
        "UPDATE sync_runs SET ended_at=?1,status='success',new_count=?2,unchanged_count=?3,unresolved_count=?4 WHERE id=?5",
        params![now(), new_count, duplicate_count, unresolved, run_id],
    )?;
    Ok(
        json!({ "new": new_count, "unchanged": duplicate_count, "unresolved": unresolved, "runId": run_id }),
    )
}

pub fn restore_scores(conn: &Connection, profile_id: &str, backup: Value) -> DbResult<Value> {
    let scores = backup
        .get("scores")
        .and_then(Value::as_array)
        .ok_or("备份文件缺少 scores 数组")?;
    let inputs: Vec<ScoreInput> = scores
        .iter()
        .filter_map(|s| serde_json::from_value(s.clone()).ok())
        .collect();
    import_records(conn, profile_id, inputs, "json")
}
