use crate::domain::rating::{select_b50, B50Group, RatingRuleset, ScoreCandidate};
use crate::import_export::parse::{normalize_fc, normalize_fs, normalize_title, ScoreInput};
use crate::providers::extract_data;
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::Path;
use uuid::Uuid;

const MIGRATION_0001: &str = include_str!("../migrations/0001_init.sql");
const MIGRATION_0002: &str = include_str!("../migrations/0002_reliable_sync_and_groups.sql");
const MIGRATION_0003: &str = include_str!("../migrations/0003_v020_product.sql");

const ACTIVE_PROFILE_KEY: &str = "active_profile_id";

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
    backup_before_pending_migration(&conn, path)?;
    migrate(&conn)?;
    ensure_provider_dictionary(&conn)?;
    recompute_all_groups(&conn)?;
    Ok(conn)
}

/// providers 字典表原先只在演示数据播种中插入，真实（非 demo）档案外键指向它是会失败的。
/// 每次打开数据库幂等补齐字典项；seed_demo 相应改为 INSERT OR IGNORE 兼容预播种。
fn ensure_provider_dictionary(conn: &Connection) -> DbResult<()> {
    conn.execute(
        "INSERT OR IGNORE INTO providers(id,name,config_schema_version,created_at)
         VALUES ('provider_lxns','LXNS',1,?1),('provider_divingfish','Diving-Fish',1,?1)",
        params![now()],
    )?;
    Ok(())
}

fn backup_before_pending_migration(conn: &Connection, db_path: &Path) -> DbResult<()> {
    let has_profiles: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='profiles'",
            [],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    if has_profiles == 0 {
        return Ok(());
    }
    let has_migrations: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='schema_migrations'",
            [],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    let already_v2: bool = if has_migrations > 0 {
        conn.query_row(
            "SELECT COUNT(*) FROM schema_migrations WHERE version >= 2",
            [],
            |r| r.get::<_, i64>(0),
        )
        .map(|n| n > 0)
        .map_err(|e| e.to_string())?
    } else {
        false
    };
    if already_v2 {
        return Ok(());
    }
    let stamp = Utc::now()
        .format("%Y%m%dT%H%M%S%.3fZ")
        .to_string()
        .replace('.', "");
    let backup_name = format!("maimailab-pre-0002-backup-{stamp}.db");
    let backup_path = db_path
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join(backup_name);
    let backup_str = backup_path.to_string_lossy().to_string();
    conn.execute("VACUUM INTO ?1", rusqlite::params![backup_str])
        .map_err(|e| {
            format!(
                "数据库升级前备份失败，已中止迁移以保护原数据 ({}): {e}",
                backup_path.display()
            )
        })?;
    Ok(())
}

fn migrate(conn: &Connection) -> DbResult<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );",
    )
    .map_err(|e| format!("初始化迁移版本表失败: {e}"))?;
    let applied: std::collections::HashSet<i64> = {
        let mut stmt = conn
            .prepare("SELECT version FROM schema_migrations")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| r.get::<_, i64>(0))
            .map_err(|e| e.to_string())?;
        let mut values = std::collections::HashSet::new();
        for row in rows {
            values.insert(row.map_err(|e| e.to_string())?);
        }
        values
    };
    let migrations = [
        (1_i64, "init", MIGRATION_0001),
        (2_i64, "reliable_sync_and_groups", MIGRATION_0002),
        (3_i64, "v020_product", MIGRATION_0003),
    ];
    for (version, name, sql) in migrations {
        if applied.contains(&version) {
            continue;
        }
        let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
        tx.execute_batch(sql)
            .map_err(|e| format!("执行 {name} 迁移失败: {e}"))?;
        tx.execute(
            "INSERT OR IGNORE INTO schema_migrations(version,name) VALUES (?1,?2)",
            params![version, name],
        )
        .map_err(|e| e.to_string())?;
        tx.commit()
            .map_err(|e| format!("提交 {name} 迁移失败: {e}"))?;
    }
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
        "INSERT OR IGNORE INTO providers(id,name,config_schema_version,created_at)
         VALUES ('provider_lxns','LXNS',1,?1),('provider_divingfish','Diving-Fish',1,?1)",
        params![ts],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO app_settings(profile_id,theme,server,game_version,game_version_id,ruleset,rating_source_preference,updated_at)
         VALUES (?1,'dark','CN','舞萌DX 2027',26000,'auto','reported_first',?2)",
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
            "INSERT INTO charts(id,song_id,server,chart_type,difficulty_index,chart_variant,released_at,availability,note_designer,b50_group,group_rule_version,origin_version,song_version_id,created_at,updated_at)
             VALUES (?1,?2,'CN','DX',3,'default','2026-01-01','available','synthetic',?3,'demo_explicit_v1',26000,26000,?4,?4)",
            params![chart_id, song_id, group, ts],
        )?;
        tx.execute(
            "INSERT INTO profile_chart_groups(profile_id,chart_id,b50_group,manual_override,updated_at) VALUES (?1,?2,?3,1,?4)",
            params![profile_id, chart_id, group, ts],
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
    let profile_id = active_profile_id_opt(conn)?.unwrap_or_default();
    let profile = conn
        .query_row(
            "SELECT id,display_name,server,demo,created_at FROM profiles WHERE id=?1",
            params![profile_id],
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
    let profile_id = profile["id"].as_str().unwrap_or("").to_string();
    let active_profile_id = profile_id.clone();

    let settings = conn
        .query_row(
            "SELECT theme,server,game_version,game_version_id,ruleset,rating_source_preference,allow_remote_catalog,cache_ttl_hours,anonymize_exports
             FROM app_settings WHERE profile_id=?1",
            params![profile_id],
            |r| Ok(json!({
                "theme": r.get::<_,String>(0)?,
                "server": r.get::<_,String>(1)?,
                "gameVersion": r.get::<_,Option<String>>(2)?,
                "gameVersionId": r.get::<_,i64>(3)?,
                "ruleset": r.get::<_,String>(4)?,
                "ratingSourcePreference": r.get::<_,String>(5)?,
                "allowRemoteCatalog": r.get::<_,i64>(6)? != 0,
                "cacheTtlHours": r.get::<_,i64>(7)?,
                "anonymizeExports": r.get::<_,i64>(8)? != 0,
            })),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .unwrap_or_else(|| json!({}));

    let mut chart_stmt = conn
        .prepare(
            "SELECT c.id,c.song_id,CASE WHEN trim(s.title,' ' || char(0x3000))='' THEN '未命名曲目（曲名空白 · ' || COALESCE(NULLIF(s.artist,''), c.song_id) || '）' ELSE s.title END,s.artist,s.genre,s.bpm,c.chart_type,c.difficulty_index,
                    cr.level_display,cr.constant_x10,cr.notes_total,cr.tap,cr.hold,cr.slide,cr.touch,cr.break_count,
                    COALESCE(pcg.b50_group,'unknown'),c.availability,c.note_designer
             FROM charts c JOIN songs s ON s.id=c.song_id
             LEFT JOIN profile_chart_groups pcg ON pcg.chart_id=c.id AND pcg.profile_id=?1
             LEFT JOIN chart_revisions cr ON cr.id=COALESCE(c.current_rev,(
                SELECT id FROM chart_revisions WHERE chart_id=c.id ORDER BY created_at DESC LIMIT 1))
             WHERE c.origin_version IS NOT NULL OR c.id LIKE 'demo_%'
             ORDER BY s.title,c.difficulty_index",
        )
        .map_err(|e| e.to_string())?;
    let mut charts = chart_stmt
        .query_map(params![profile_id], |r| {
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

    if let Ok(mut a_stmt) = conn.prepare("SELECT song_id, alias FROM aliases ORDER BY id ASC") {
        let mut by_song: std::collections::HashMap<String, Vec<String>> =
            std::collections::HashMap::new();
        if let Ok(rows) =
            a_stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        {
            for row in rows.flatten() {
                let entry = by_song.entry(row.0).or_default();
                if !entry.contains(&row.1) {
                    entry.push(row.1);
                }
            }
        }
        for c in charts.iter_mut() {
            if let Some(sid) = c.get("songId").and_then(Value::as_str) {
                if let Some(list) = by_song.get(sid) {
                    c["aliases"] = json!(list);
                }
            }
        }
    }

    let mut score_stmt = conn
        .prepare(
            "SELECT o.id,o.chart_id,o.song_title,o.chart_type,o.difficulty_index,
                    o.achievement_1e4,o.dx_score,o.fc,o.fs,o.rating_reported,o.source_kind,
                    o.played_at,o.observed_at,CASE WHEN o.chart_type='UTAGE' THEN 'excluded' ELSE COALESCE(pcg.b50_group,'unknown') END,cr.constant_x10,cr.level_display
             FROM score_observations o
             LEFT JOIN charts c ON c.id=o.chart_id
             LEFT JOIN profile_chart_groups pcg ON pcg.chart_id=c.id AND pcg.profile_id=?1
             LEFT JOIN chart_revisions cr ON cr.id=COALESCE(c.current_rev,(
                SELECT id FROM chart_revisions WHERE chart_id=c.id ORDER BY created_at DESC LIMIT 1))
             WHERE o.profile_id=?1
             ORDER BY COALESCE(o.played_at,o.observed_at) DESC, o.created_at DESC",
        )
        .map_err(|e| e.to_string())?;
    let score_rows = score_stmt
        .query_map(params![profile_id], |r| {
            let group: String = r.get(13)?;
            let score_id: String = r.get(0)?;
            let db_chart_id: Option<String> = r.get(1)?;
            let candidate_key = db_chart_id.clone().unwrap_or_else(|| {
                format!(
                    "unbound:{}:{}:{}",
                    r.get::<_, String>(2).unwrap_or_default(),
                    r.get::<_, String>(3).unwrap_or_default(),
                    r.get::<_, i64>(4).unwrap_or(0)
                )
            });
            Ok((
                json!({
                    "id": score_id,
                    "chartId": db_chart_id,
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
                    "b50Group": group.clone(),
                    "constantX10": r.get::<_,Option<i64>>(14)?,
                    "levelDisplay": r.get::<_,Option<String>>(15)?,
                }),
                ScoreCandidate {
                    score_id,
                    chart_id: candidate_key,
                    group_kind: group_from_db(&group),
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
        candidates.push(candidate);
    }

    let ruleset = ruleset_for_profile(conn, &profile_id)?;
    let b50 = select_b50(candidates, &ruleset);
    let b50_json = serde_json::to_value(&b50).map_err(|e| e.to_string())?;
    let profiles: Vec<Value> = conn
        .prepare("SELECT id,display_name,server,demo,created_at FROM profiles ORDER BY demo ASC, created_at ASC")
        .and_then(|mut st| {
            let rows = st.query_map([], |r| {
                Ok(json!({
                    "id": r.get::<_,String>(0)?,
                    "displayName": r.get::<_,String>(1)?,
                    "server": r.get::<_,String>(2)?,
                    "demo": r.get::<_,bool>(3)?,
                    "createdAt": r.get::<_,String>(4)?,
                }))
            })?;
            Ok(rows.flatten().collect())
        })
        .unwrap_or_default();
    let rating_history: Vec<Value> = conn
        .prepare(
            "SELECT observed_at, computed_total, b35_total, b15_total, ruleset FROM (
                SELECT rowid AS rid, observed_at, computed_total, b35_total, b15_total, ruleset
                FROM rating_snapshots WHERE profile_id=?1 ORDER BY observed_at DESC, rowid DESC LIMIT 100
             ) ORDER BY observed_at ASC, rid ASC",
        )
        .and_then(|mut st| {
            let rows = st.query_map(params![profile_id], |r| {
                Ok(json!({
                    "observedAt": r.get::<_,String>(0)?,
                    "total": r.get::<_,Option<i64>>(1)?.unwrap_or(0),
                    "b35": r.get::<_,i64>(2)?,
                    "b15": r.get::<_,i64>(3)?,
                    "ruleset": r.get::<_,String>(4)?,
                }))
            })?;
            Ok(rows.flatten().collect())
        })
        .unwrap_or_default();

    let mut goal_stmt = conn
        .prepare(
            "SELECT id,chart_id,song_title,target_kind,target_achievement_1e4,target_rating,
                    priority,sort_order,status,tags,notes,updated_at,
                    (SELECT COUNT(*) FROM practice_events pe WHERE pe.goal_id=practice_goals.id AND pe.event_type='attempt'),
                    (SELECT pe.achievement_1e4 FROM practice_events pe WHERE pe.goal_id=practice_goals.id AND pe.event_type='attempt' ORDER BY pe.created_at DESC, pe.rowid DESC LIMIT 1)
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
                "attemptCount": r.get::<_,i64>(12)?,
                "lastAttempt1e4": r.get::<_,Option<i64>>(13)?,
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
        "schemaVersion": 2,
        "profile": profile,
        "profiles": profiles,
        "activeProfileId": active_profile_id,
        "ratingHistory": rating_history,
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
) -> DbResult<(Option<String>, bool)> {
    if chart_type == "UTAGE" {
        return Ok((None, false));
    }
    let normalized = normalize_title(title);
    let mut stmt = tx
        .prepare(
            "SELECT c.id, COALESCE(s.artist,'') FROM charts c JOIN songs s ON s.id=c.song_id
             WHERE s.normalized_title=?1 AND c.chart_type=?2 AND c.difficulty_index=?3 AND c.server='CN'
               AND c.origin_version IS NOT NULL",
        )
        .map_err(|e| e.to_string())?;
    let mut candidates: Vec<(String, String)> = stmt
        .query_map(params![normalized, chart_type, difficulty], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    // 同名多曲时优先按导入提供的 artist 精确缩小；仍无法收敛到唯一候选时不瞎猜（避免 Link/TRUST 误绑）。
    if let Some(artist_key) = artist
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|a| a.to_lowercase())
    {
        let by_artist: Vec<(String, String)> = candidates
            .iter()
            .filter(|(_, a)| a.trim().to_lowercase() == artist_key)
            .cloned()
            .collect();
        if !by_artist.is_empty() {
            candidates = by_artist;
        }
    }
    let existing: Option<String> = if candidates.len() == 1 {
        Some(candidates[0].0.clone())
    } else {
        None
    };
    if let Some(id) = existing {
        return Ok((Some(id), false));
    }

    // 正式谱面未唯一命中时，先复用同名/类型/难度已登记的手动占位谱面，避免撞 chart_mappings UNIQUE 或重复建孤儿行。
    let manual_source_key = format!("manual:{normalized}:{chart_type}:{difficulty}");
    let existing_placeholder: Option<String> = tx
        .query_row(
            "SELECT cm.local_chart_id FROM chart_mappings cm
             WHERE cm.provider='manual' AND cm.source_chart_id=?1 AND cm.local_chart_id IS NOT NULL LIMIT 1",
            params![manual_source_key],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    if let Some(pid) = existing_placeholder {
        return Ok((Some(pid), true));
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
        "UPDATE charts SET current_rev=?1 WHERE id=?2",
        params![revision_id, chart_id],
    )?;
    tx.execute(
        "INSERT INTO chart_mappings(id,provider,source_chart_id,local_chart_id,confidence,verification_status,reason,created_at,updated_at)
         VALUES (?1,'manual',?2,?3,0.2,'unresolved','同名/类型/难度未匹配到已知定数；已隔离为未知分组，后续刷新公共曲库会自动回填。',?4,?4)",
        params![new_id("map"), manual_source_key, chart_id, ts],
    )?;
    Ok((Some(chart_id), true))
}

pub fn import_values(
    conn: &Connection,
    profile_id: &str,
    values: Vec<Value>,
    source_kind: &str,
) -> DbResult<Value> {
    let parsed: Vec<Result<ScoreInput, String>> = values
        .into_iter()
        .map(|v| serde_json::from_value(v).map_err(|e| format!("字段结构无效: {e}")))
        .collect();
    import_parsed(conn, profile_id, parsed, source_kind)
}

pub fn import_records(
    conn: &Connection,
    profile_id: &str,
    records: Vec<ScoreInput>,
    source_kind: &str,
) -> DbResult<Value> {
    import_parsed(
        conn,
        profile_id,
        records.into_iter().map(Ok).collect(),
        source_kind,
    )
}

fn import_in_tx(
    tx: &rusqlite::Transaction<'_>,
    profile_id: &str,
    records: Vec<Result<ScoreInput, String>>,
    source_kind: &str,
) -> DbResult<Value> {
    let mut inserted = 0usize;
    let mut duplicates = 0usize;
    let mut unresolved = 0usize;
    let mut errors = Vec::new();
    let ts = now();

    for (idx, parsed) in records.into_iter().enumerate() {
        // 行级原子性：任一步失败回滚该行全部写入（含中途新建的占位 song/chart），避免提交半截孤儿行。
        tx.execute_batch("SAVEPOINT ml_import_row")
            .map_err(|e| e.to_string())?;
        let result = (|| -> Result<(&'static str, bool), String> {
            let input = parsed.map_err(|m| m.to_string())?;
            let title = input.song_title.trim().to_string();
            if title.is_empty() {
                return Err("曲名为空".into());
            }
            let difficulty = input.normalized_difficulty().map_err(|e| e.to_string())?;
            let achievement = input.normalized_achievement().map_err(|e| e.to_string())?;
            if input.dx_score.is_some_and(|v| v < 0) {
                return Err("dx_score 不能为负数".into());
            }
            let chart_type = input.normalized_chart_type();
            let (chart_id, created_chart) =
                find_or_create_chart(tx, &title, input.artist.as_deref(), &chart_type, difficulty)?;
            let unresolved_flag = created_chart || chart_type == "UTAGE";
            let played_at = input.normalized_played_at().map_err(|e| e.to_string())?;
            let event_id = input.external_event_id.clone();
            let fc = normalize_fc(input.fc.as_deref());
            let fs = normalize_fs(input.fs.as_deref());
            let hash_input = format!(
                "{profile_id}|{}|{chart_type}|{difficulty}|{achievement}|{}|{}|{}|{}|{}|{}",
                normalize_title(&title),
                played_at.clone().unwrap_or_default(),
                input.dx_score.unwrap_or_default(),
                fc.clone().unwrap_or_default(),
                fs.clone().unwrap_or_default(),
                event_id.clone().unwrap_or_default(),
                input.rating_reported.unwrap_or_default(),
            );
            let hash = sha256_hex(&hash_input);
            let exists: Option<String> = tx
                .query_row(
                    "SELECT id FROM score_observations WHERE profile_id=?1 AND (
                        source_hash=?2 OR (
                            LOWER(TRIM(song_title))=LOWER(TRIM(?3)) AND chart_type=?4 AND difficulty_index=?5
                            AND achievement_1e4=?6
                            AND (COALESCE(played_at,'')=COALESCE(?7,'') OR played_at=?12)
                            AND COALESCE(dx_score,-1)=COALESCE(?8,-1) AND COALESCE(fc,'')=COALESCE(?9,'')
                            AND COALESCE(fs,'')=COALESCE(?10,'')
                            AND (COALESCE(external_event_id,'')='' OR COALESCE(?11,'')=''
                                 OR COALESCE(external_event_id,'')=COALESCE(?11,''))
                        )
                    ) LIMIT 1",
                    params![profile_id, hash, title, chart_type, difficulty, achievement, played_at, input.dx_score, fc, fs, event_id, input.played_at.as_deref().map(str::trim)],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|e| e.to_string())?;
            if exists.is_some() {
                return Ok(("duplicate", unresolved_flag));
            }
            let requested_source = input.source_kind.as_deref().unwrap_or(source_kind);
            let effective_source = match requested_source {
                "manual" | "csv" | "json" | "lxns" | "divingfish" | "screenshot" | "migration"
                | "demo" => requested_source,
                _ => "json",
            };
            tx.execute(
                "INSERT INTO score_observations(
                  id,profile_id,chart_id,song_title,chart_type,difficulty_index,observed_at,played_at,
                  achievement_1e4,dx_score,fc,fs,rating_reported,source_kind,external_event_id,source_hash,created_at,updated_at)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?7,?7)",
                params![
                    new_id("score"), profile_id, chart_id, title, chart_type, difficulty,
                    ts, played_at, achievement, input.dx_score, fc, fs, input.rating_reported,
                    effective_source, event_id, hash
                ],
            ).map_err(|e| e.to_string())?;
            Ok(("inserted", unresolved_flag))
        })();
        match result {
            Ok((kind, uflag)) => {
                tx.execute_batch("RELEASE ml_import_row")
                    .map_err(|e| e.to_string())?;
                if kind == "inserted" {
                    inserted += 1;
                } else {
                    duplicates += 1;
                }
                if uflag {
                    unresolved += 1;
                }
            }
            Err(message) => {
                let _ = tx.execute_batch("ROLLBACK TO ml_import_row; RELEASE ml_import_row");
                errors.push(json!({ "row": idx + 1, "message": message }));
            }
        }
    }

    Ok(json!({
        "inserted": inserted,
        "duplicates": duplicates,
        "unresolvedCharts": unresolved,
        "errors": errors,
    }))
}

fn import_parsed(
    conn: &Connection,
    profile_id: &str,
    records: Vec<Result<ScoreInput, String>>,
    source_kind: &str,
) -> DbResult<Value> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let report = import_in_tx(&tx, profile_id, records, source_kind)?;
    tx.commit().map_err(|e| format!("提交导入事务失败: {e}"))?;
    if report.get("inserted").and_then(Value::as_u64).unwrap_or(0) > 0 {
        record_rating_snapshot(conn, profile_id, source_kind)?;
    }
    Ok(report)
}

pub fn add_goal(conn: &Connection, profile_id: &str, input: Value) -> DbResult<Value> {
    let ts = now();
    let id = new_id("goal");
    let title = input
        .get("title")
        .and_then(Value::as_str)
        .unwrap_or("未命名练习")
        .trim();
    if title.is_empty() {
        return Err("练习目标名称不能为空".into());
    }
    let chart_id = input.get("chartId").and_then(Value::as_str);
    let target_kind = input
        .get("targetKind")
        .and_then(Value::as_str)
        .unwrap_or("custom");
    let target_achievement = input.get("targetAchievement1e4").and_then(Value::as_i64);
    if let Some(a) = target_achievement {
        if !(0..=1_010_000).contains(&a) {
            return Err("目标达成率超出范围".into());
        }
    }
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
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let exists: bool = tx.query_row(
        "SELECT COUNT(*) FROM practice_goals WHERE id=?1",
        params![goal_id],
        |r| r.get::<_, i64>(0),
    )? > 0;
    if !exists {
        return Err("练习目标不存在".into());
    }
    if let Some(status) = patch.get("status").and_then(Value::as_str) {
        if !matches!(status, "active" | "done" | "hidden" | "dropped") {
            return Err("无效的练习目标状态".into());
        }
        tx.execute(
            "UPDATE practice_goals SET status=?1,updated_at=?2 WHERE id=?3",
            params![status, ts, goal_id],
        )?;
    }
    if let Some(achievement) = patch.get("attemptAchievement1e4").and_then(Value::as_i64) {
        if !(0..=1_010_000).contains(&achievement) {
            return Err("尝试达成率超出范围".into());
        }
        let note = patch.get("attemptNote").and_then(Value::as_str);
        tx.execute(
            "INSERT INTO practice_events(id,goal_id,profile_id,event_type,achievement_1e4,note,created_at)
             SELECT ?1,id,profile_id,'attempt',?2,?3,?4 FROM practice_goals WHERE id=?5",
            params![new_id("event"), achievement, note, ts, goal_id],
        )?;
    }
    if let Some(notes) = patch.get("notes").and_then(Value::as_str) {
        tx.execute(
            "UPDATE practice_goals SET notes=?1,updated_at=?2 WHERE id=?3",
            params![notes, ts, goal_id],
        )?;
        if patch.get("attemptAchievement1e4").is_none() {
            tx.execute(
                "INSERT INTO practice_events(id,goal_id,profile_id,event_type,note,created_at)
                 SELECT ?1,id,profile_id,'note',?2,?3 FROM practice_goals WHERE id=?4",
                params![new_id("event"), notes, ts, goal_id],
            )?;
        }
    }
    if let Some(order) = patch.get("sortOrder").and_then(Value::as_i64) {
        tx.execute(
            "UPDATE practice_goals SET sort_order=?1,updated_at=?2 WHERE id=?3",
            params![order, ts, goal_id],
        )?;
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

pub fn reorder_goals(
    conn: &Connection,
    profile_id: &str,
    ordered_ids: &[String],
) -> DbResult<Value> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    for (index, id) in ordered_ids.iter().enumerate() {
        let changed = tx.execute(
            "UPDATE practice_goals SET sort_order=?1,updated_at=?2 WHERE id=?3 AND profile_id=?4",
            params![(index + 1) as i64, now(), id, profile_id],
        )?;
        if changed != 1 {
            return Err("排序列表包含不存在或不属于当前档案的目标".into());
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    bundle(conn)
}

pub fn delete_score(conn: &Connection, profile_id: &str, score_id: &str) -> DbResult<()> {
    let source: Option<String> = conn
        .query_row(
            "SELECT source_kind FROM score_observations WHERE id=?1 AND profile_id=?2",
            params![score_id, profile_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let Some(source) = source else {
        return Ok(());
    };
    if !matches!(
        source.as_str(),
        "manual" | "csv" | "json" | "demo" | "migration"
    ) {
        return Err("远程同步成绩不能作为单条本地记录删除；可通过数据源同步覆盖，或导出备份后清除演示数据。".into());
    }
    conn.execute(
        "DELETE FROM score_observations WHERE id=?1 AND profile_id=?2",
        params![score_id, profile_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn clear_demo(conn: &Connection) -> DbResult<()> {
    let other: Option<String> = conn
        .query_row(
            "SELECT id FROM profiles WHERE demo=0 ORDER BY created_at LIMIT 1",
            [],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM profiles WHERE demo=1", [])
        .map_err(|e| e.to_string())?;
    if let Some(pid) = other {
        ensure_profile_groups(conn, &pid)?;
        recompute_groups_for_profile(conn, &pid)?;
    }
    Ok(())
}

pub fn ensure_default_profile(
    conn: &Connection,
    mode: &str,
    display_name: &str,
) -> DbResult<String> {
    if mode == "demo" {
        let id = seed_demo(conn)?;
        ensure_profile_groups(conn, &id)?;
        recompute_groups_for_profile(conn, &id)?;
        set_active_profile_id(conn, &id)?;
        ensure_initial_snapshot(conn, &id)?;
        return Ok(id);
    }
    let existing: Option<String> = conn
        .query_row(
            "SELECT id FROM profiles WHERE demo=0 ORDER BY created_at LIMIT 1",
            [],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let id = if let Some(id) = existing {
        id
    } else {
        let id = new_id("profile");
        let ts = now();
        conn.execute(
            "INSERT INTO profiles(id,display_name,server,demo,created_at,updated_at) VALUES (?1,?2,'CN',0,?3,?3)",
            params![id, display_name, ts],
        ).map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO app_settings(profile_id,theme,server,game_version,game_version_id,ruleset,rating_source_preference,updated_at) VALUES (?1,'dark','CN','舞萌DX 2027',26000,'auto','reported_first',?2)",
            params![id, ts],
        ).map_err(|e| e.to_string())?;
        id
    };
    recompute_groups_for_profile(conn, &id)?;
    set_active_profile_id(conn, &id)?;
    ensure_initial_snapshot(conn, &id)?;
    Ok(id)
}

fn ruleset_for_profile(conn: &Connection, profile_id: &str) -> DbResult<RatingRuleset> {
    let (ruleset_name, game_version_id, pref) = conn.query_row(
        "SELECT ruleset,game_version_id,rating_source_preference FROM app_settings WHERE profile_id=?1",
        params![profile_id],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, String>(2)?)),
    ).optional().map_err(|e| e.to_string())?.unwrap_or(("auto".to_string(), 26000, "reported_first".to_string()));
    Ok(RatingRuleset::for_settings(
        &ruleset_name,
        game_version_id,
        &pref,
    ))
}

fn game_version_label(id: i64) -> String {
    match id {
        26000 => "舞萌DX 2027",
        25500 => "舞萌DX 2026",
        25000 => "舞萌DX 2025",
        24000 => "舞萌DX 2024",
        23000 => "舞萌DX 2023",
        22000 => "舞萌DX 2022",
        21000 => "舞萌DX 2021",
        20000 => "舞萌DX",
        _ => return id.to_string(),
    }
    .to_string()
}

fn apply_settings_patch_tx(
    tx: &rusqlite::Transaction<'_>,
    profile_id: &str,
    patch: &Value,
) -> DbResult<()> {
    let current = tx.query_row(
        "SELECT theme,server,game_version,game_version_id,ruleset,rating_source_preference,allow_remote_catalog,cache_ttl_hours,anonymize_exports FROM app_settings WHERE profile_id=?1",
        params![profile_id],
        |r| Ok((
            r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, Option<String>>(2)?, r.get::<_, i64>(3)?,
            r.get::<_, String>(4)?, r.get::<_, String>(5)?, r.get::<_, i64>(6)?, r.get::<_, i64>(7)?, r.get::<_, i64>(8)?,
        )),
    ).optional()?;
    let (
        mut theme,
        mut server,
        mut game_version,
        mut version_id,
        mut ruleset,
        mut pref,
        mut remote,
        mut ttl,
        mut anon,
    ) = current.unwrap_or((
        "dark".into(),
        "CN".into(),
        Some("舞萌DX 2027".into()),
        26000,
        "auto".into(),
        "reported_first".into(),
        1,
        24,
        1,
    ));

    if let Some(v) = patch.get("theme") {
        let s = v.as_str().ok_or("theme 必须是字符串")?;
        if !matches!(s, "dark" | "light") {
            return Err("theme 仅支持 dark/light".into());
        }
        theme = s.to_string();
    }
    if let Some(v) = patch.get("server") {
        let s = v
            .as_str()
            .ok_or("server 必须是字符串")?
            .trim()
            .to_uppercase();
        if !matches!(s.as_str(), "CN" | "JP" | "INTL") {
            return Err("server 仅支持 CN/JP/INTL".into());
        }
        server = s;
    }
    if let Some(v) = patch.get("gameVersion") {
        game_version = match v {
            Value::Null => None,
            Value::String(s) if s.trim().is_empty() => None,
            Value::String(s) => Some(s.trim().to_string()),
            _ => return Err("gameVersion 必须是字符串或 null".into()),
        };
    }
    if let Some(v) = patch.get("gameVersionId") {
        version_id = match v {
            Value::Null => 26000,
            Value::Number(n) => n
                .as_i64()
                .filter(|x| *x >= 1000)
                .ok_or("gameVersionId 无效")?,
            Value::String(s) if s.trim().is_empty() => 26000,
            Value::String(s) => s
                .trim()
                .parse::<i64>()
                .map_err(|_| "gameVersionId 不是整数")?,
            _ => return Err("gameVersionId 无效".into()),
        };
        if patch.get("gameVersion").is_none() {
            game_version = Some(game_version_label(version_id));
        }
    }
    if let Some(v) = patch.get("ruleset") {
        let s = v.as_str().ok_or("ruleset 必须是字符串")?;
        if !matches!(s, "auto" | "circle" | "pre_circle") {
            return Err("ruleset 仅支持 auto/circle/pre_circle".into());
        }
        ruleset = s.to_string();
    }
    if let Some(v) = patch.get("ratingSourcePreference") {
        let s = v.as_str().ok_or("ratingSourcePreference 必须是字符串")?;
        if !matches!(s, "reported_first" | "estimated_first") {
            return Err("ratingSourcePreference 无效".into());
        }
        pref = s.to_string();
    }
    if let Some(v) = patch.get("allowRemoteCatalog") {
        remote = v.as_bool().ok_or("allowRemoteCatalog 必须是布尔值")? as i64;
    }
    if let Some(v) = patch.get("anonymizeExports") {
        anon = v.as_bool().ok_or("anonymizeExports 必须是布尔值")? as i64;
    }
    if let Some(v) = patch.get("cacheTtlHours") {
        let t = v.as_i64().ok_or("cacheTtlHours 必须是整数")?;
        if !(1..=720).contains(&t) {
            return Err("cacheTtlHours 必须在 1..=720".into());
        }
        ttl = t;
    }
    let ts = now();
    tx.execute(
        "INSERT INTO app_settings(profile_id,theme,server,game_version,game_version_id,ruleset,rating_source_preference,allow_remote_catalog,cache_ttl_hours,anonymize_exports,updated_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)
         ON CONFLICT(profile_id) DO UPDATE SET theme=excluded.theme,server=excluded.server,game_version=excluded.game_version,
           game_version_id=excluded.game_version_id,ruleset=excluded.ruleset,rating_source_preference=excluded.rating_source_preference,
           allow_remote_catalog=excluded.allow_remote_catalog,cache_ttl_hours=excluded.cache_ttl_hours,
           anonymize_exports=excluded.anonymize_exports,updated_at=excluded.updated_at",
        params![profile_id, theme, server, game_version, version_id, ruleset, pref, remote, ttl, anon, ts],
    )?;
    if patch.get("server").is_some() || patch.get("displayName").is_some() {
        let display_name = patch
            .get("displayName")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty());
        if let Some(name) = display_name {
            tx.execute(
                "UPDATE profiles SET server=?1,display_name=?2,updated_at=?3 WHERE id=?4",
                params![server, name, ts, profile_id],
            )?;
        } else {
            tx.execute(
                "UPDATE profiles SET server=?1,updated_at=?2 WHERE id=?3",
                params![server, ts, profile_id],
            )?;
        }
    }
    Ok(())
}

pub fn update_settings(conn: &Connection, profile_id: &str, patch: Value) -> DbResult<Value> {
    {
        let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
        apply_settings_patch_tx(&tx, profile_id, &patch)?;
        tx.commit().map_err(|e| e.to_string())?;
    }
    recompute_groups_for_profile(conn, profile_id)?;
    record_rating_snapshot(conn, profile_id, "catalog_import")?;
    bundle(conn)
}

pub fn version_family(version: i64) -> i64 {
    if version >= 10_000 {
        (version / 100) * 100
    } else {
        version
    }
}

pub fn resolve_chart_group(
    origin_version: Option<i64>,
    song_version_id: Option<i64>,
    difficulty: i64,
    chart_type: &str,
    availability: &str,
    song_disabled: bool,
    current_version: i64,
    circle_mode: bool,
    previous_major: Option<i64>,
) -> &'static str {
    if chart_type == "UTAGE"
        || song_disabled
        || matches!(availability, "disabled" | "unreleased" | "excluded")
    {
        return "excluded";
    }
    let effective_version = if difficulty == 4 {
        match (origin_version, song_version_id) {
            (Some(ov), Some(sv)) if ov > sv => Some(sv),
            _ => origin_version.or(song_version_id),
        }
    } else {
        origin_version.or(song_version_id)
    };
    let Some(v) = effective_version else {
        return "unknown";
    };
    let family = version_family(v);
    let current_family = version_family(current_version);
    if family > current_family {
        return "unknown";
    }
    if family == current_family || (circle_mode && previous_major == Some(family)) {
        "new"
    } else {
        "old"
    }
}

fn ensure_profile_groups(conn: &Connection, profile_id: &str) -> DbResult<()> {
    conn.execute(
        "INSERT OR IGNORE INTO profile_chart_groups(profile_id,chart_id,b50_group,manual_override,updated_at)
         SELECT ?1,c.id,COALESCE(c.b50_group,'unknown'),0,?2 FROM charts c",
        params![profile_id, now()],
    ).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn recompute_all_groups(conn: &Connection) -> DbResult<()> {
    let ids: Vec<String> = {
        let mut stmt = conn
            .prepare("SELECT id FROM profiles")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?
    };
    for id in ids {
        recompute_groups_for_profile(conn, &id)?;
    }
    Ok(())
}

pub fn recompute_groups_for_profile(conn: &Connection, profile_id: &str) -> DbResult<()> {
    let tx = conn.unchecked_transaction()?;
    recompute_groups_in_tx(&tx, profile_id)?;
    tx.commit()?;
    Ok(())
}

fn recompute_groups_in_tx(tx: &rusqlite::Transaction<'_>, profile_id: &str) -> DbResult<()> {
    let conn: &Connection = tx;
    ensure_profile_groups(conn, profile_id)?;
    let (game_version_id, ruleset_name) = conn
        .query_row(
            "SELECT game_version_id,ruleset FROM app_settings WHERE profile_id=?1",
            params![profile_id],
            |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .unwrap_or((26000, "auto".to_string()));
    let current_family = version_family(game_version_id);
    let circle_mode =
        ruleset_name == "circle" || (ruleset_name != "pre_circle" && current_family >= 26000);

    let mut major_set = std::collections::BTreeSet::new();
    for v in [20000_i64, 21000, 22000, 23000, 24000, 25000, 25500, 26000] {
        if v < current_family {
            major_set.insert(v);
        }
    }
    let rows: Vec<(Option<i64>, Option<i64>)> = {
        let mut stmt = conn.prepare("SELECT origin_version,song_version_id FROM charts WHERE origin_version IS NOT NULL OR song_version_id IS NOT NULL").map_err(|e| e.to_string())?;
        let mapped = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(|e| e.to_string())?;
        mapped
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?
    };
    for (a, b) in rows {
        for v in [a, b].into_iter().flatten() {
            let f = version_family(v);
            if f < current_family {
                major_set.insert(f);
            }
        }
    }
    let previous_major = major_set.iter().next_back().copied();

    let today = utc_plus8_today();
    let charts: Vec<(String, Option<i64>, Option<i64>, i64, String, String, bool)> = {
        let mut stmt = conn.prepare(
            "SELECT c.id,c.origin_version,c.song_version_id,c.difficulty_index,c.chart_type,
                    CASE WHEN c.released_at IS NOT NULL AND substr(c.released_at,1,10)>?1 THEN 'unreleased' ELSE c.availability END,
                    s.disabled
             FROM charts c JOIN songs s ON s.id=c.song_id"
        ).map_err(|e| e.to_string())?;
        let mapped = stmt
            .query_map(params![today], |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                ))
            })
            .map_err(|e| e.to_string())?;
        mapped
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?
    };

    let ts = now();
    for (chart_id, origin, song_v, diff, chart_type, availability, disabled) in charts {
        let group = resolve_chart_group(
            origin,
            song_v,
            diff,
            &chart_type,
            &availability,
            disabled,
            current_family,
            circle_mode,
            previous_major,
        );
        tx.execute(
            "INSERT INTO profile_chart_groups(profile_id,chart_id,b50_group,manual_override,updated_at)
             VALUES (?1,?2,?3,0,?4)
             ON CONFLICT(profile_id,chart_id) DO UPDATE SET b50_group=excluded.b50_group,updated_at=excluded.updated_at WHERE manual_override=0",
            params![profile_id, chart_id, group, ts],
        )?;
    }
    Ok(())
}

pub fn set_chart_group(
    conn: &Connection,
    profile_id: &str,
    chart_id: &str,
    group: &str,
) -> DbResult<Value> {
    if group == "auto" {
        conn.execute(
            "DELETE FROM profile_chart_groups WHERE profile_id=?1 AND chart_id=?2",
            params![profile_id, chart_id],
        )
        .map_err(|e| e.to_string())?;
        recompute_groups_for_profile(conn, profile_id)?;
    } else {
        if !matches!(group, "old" | "new" | "unknown" | "excluded") {
            return Err("无效的 B50 分组".into());
        }
        conn.execute(
            "INSERT INTO profile_chart_groups(profile_id,chart_id,b50_group,manual_override,updated_at) VALUES (?1,?2,?3,1,?4)
             ON CONFLICT(profile_id,chart_id) DO UPDATE SET b50_group=excluded.b50_group,manual_override=1,updated_at=excluded.updated_at",
            params![profile_id, chart_id, group, now()],
        ).map_err(|e| e.to_string())?;
    }
    bundle(conn)
}

fn utc_plus8_today() -> String {
    (chrono::Utc::now() + chrono::Duration::hours(8))
        .format("%Y-%m-%d")
        .to_string()
}

fn release_is_future(release: Option<&str>, today: &str) -> bool {
    release
        .map(|s| s.len() >= 10 && &s[..10] > today)
        .unwrap_or(false)
}

fn upsert_lxns_chart(
    tx: &rusqlite::Transaction<'_>,
    song_id: &str,
    song_version_id: Option<i64>,
    chart_type: &str,
    diff: &Value,
    snapshot_id: &str,
) -> DbResult<()> {
    if chart_type == "UTAGE" {
        return Ok(());
    }
    let difficulty = diff.get("difficulty").and_then(Value::as_i64).unwrap_or(0);
    if !(0..=4).contains(&difficulty) {
        return Err(format!("非法难度索引: {difficulty}").into());
    }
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
    let origin_version = diff
        .get("version")
        .and_then(Value::as_i64)
        .or(song_version_id);
    let release_date = diff
        .get("release_date")
        .and_then(Value::as_str)
        .map(str::to_string);
    let disabled = diff
        .get("disabled")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let availability = if disabled {
        "disabled"
    } else if release_is_future(release_date.as_deref(), &utc_plus8_today()) {
        "unreleased"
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
        .optional()?
        .unwrap_or_else(|| new_id("chart_lxns"));

    tx.execute(
        "INSERT INTO charts(id,song_id,server,chart_type,difficulty_index,chart_variant,released_at,availability,note_designer,b50_group,group_rule_version,origin_version,song_version_id,created_at,updated_at)
         VALUES (?1,?2,'CN',?3,?4,'default',?5,?6,?7,'unknown','profile_version_family',?8,?9,?10,?10)
         ON CONFLICT(id) DO UPDATE SET released_at=excluded.released_at,availability=excluded.availability,
           note_designer=excluded.note_designer,origin_version=excluded.origin_version,song_version_id=excluded.song_version_id,updated_at=excluded.updated_at",
        params![chart_id, song_id, chart_type, difficulty, release_date, availability, designer, origin_version, song_version_id, ts],
    )?;

    let current_rev: Option<String> = tx
        .query_row(
            "SELECT current_rev FROM charts WHERE id=?1",
            params![chart_id],
            |r| r.get(0),
        )
        .optional()?
        .flatten();
    let n = diff.get("notes");
    let val = |key: &str| n.and_then(|x| x.get(key)).and_then(Value::as_i64);
    let signature = json!({
        "gameVersion": origin_version.map(|v| v.to_string()),
        "levelDisplay": level,
        "constantX10": constant_x10,
        "notesTotal": val("total"), "tap": val("tap"), "hold": val("hold"),
        "slide": val("slide"), "touch": val("touch"), "break": val("break"),
        "availability": availability, "noteDesigner": designer,
    });
    let existing_signature = if let Some(rev_id) = &current_rev {
        tx.query_row(
            "SELECT r.game_version,r.level_display,r.constant_x10,r.notes_total,r.tap,r.hold,r.slide,r.touch,r.break_count,r.availability,c.note_designer FROM chart_revisions r JOIN charts c ON c.id=r.chart_id WHERE r.id=?1",
            params![rev_id],
            |r| Ok(json!({
                "gameVersion": r.get::<_,Option<String>>(0)?,
                "levelDisplay": r.get::<_,Option<String>>(1)?,
                "constantX10": r.get::<_,Option<i64>>(2)?,
                "notesTotal": r.get::<_,Option<i64>>(3)?, "tap": r.get::<_,Option<i64>>(4)?, "hold": r.get::<_,Option<i64>>(5)?,
                "slide": r.get::<_,Option<i64>>(6)?, "touch": r.get::<_,Option<i64>>(7)?, "break": r.get::<_,Option<i64>>(8)?,
                "availability": r.get::<_,String>(9)?, "noteDesigner": r.get::<_,Option<String>>(10)?,
            })),
        ).optional()?
    } else {
        None
    };
    if existing_signature.as_ref() != Some(&signature) {
        let revision_id = new_id("rev_lxns");
        tx.execute(
            "INSERT INTO chart_revisions(id,chart_id,snapshot_id,game_version,level_display,constant_x10,
              notes_total,tap,hold,slide,touch,break_count,availability,valid_from,created_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15)",
            params![
                revision_id, chart_id, snapshot_id, signature["gameVersion"].as_str(), signature["levelDisplay"].as_str(), constant_x10,
                val("total"), val("tap"), val("hold"), val("slide"), val("touch"), val("break"),
                availability, release_date.unwrap_or_else(|| ts.clone()), ts
            ],
        )?;
        tx.execute(
            "UPDATE charts SET current_rev=?1 WHERE id=?2",
            params![revision_id, chart_id],
        )?;
    }
    Ok(())
}

// 未匹配时写入的占位串（如 "水鱼曲目 ID 777"）不是真实曲名，rebind 匹配时不能拿它做曲名一致性过滤。
fn is_placeholder_song_title(title: &str) -> bool {
    let t = title.trim();
    t.starts_with("水鱼曲目 ID ") || t.starts_with("水鱼 #") || t.starts_with("LXNS #")
}

fn rebind_unmatched_scores_tx(tx: &rusqlite::Transaction<'_>) -> DbResult<usize> {
    let mut title_map = std::collections::HashMap::<(String, String, i64), Vec<String>>::new();
    {
        let mut stmt = tx.prepare(
            "SELECT c.id,c.chart_type,c.difficulty_index,s.title,x.external_id
             FROM charts c JOIN songs s ON s.id=c.song_id
             LEFT JOIN song_external_ids x ON x.song_id=c.song_id AND x.provider='lxns'
             WHERE c.origin_version IS NOT NULL AND c.server='CN' AND c.chart_type <> 'UTAGE'",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, Option<String>>(4)?,
            ))
        })?;
        for row in rows {
            let (chart_id, chart_type, diff, title, _ext) = row?;
            let key = (chart_type, title_key(&title), diff);
            title_map.entry(key).or_default().push(chart_id.clone());
        }
    }

    // LXNS 外部 ID 直查表附带曲名规范化 key，供水鱼来源行做标题交叉校验（避免跨命名空间数值碰撞误配）。
    let mut direct_map =
        std::collections::HashMap::<(String, String, i64), (String, String)>::new();
    // 水鱼 DX song_id = LXNS 基础 ID + 10000 的对齐映射表（键为水鱼 DX song_id 字符串）。
    let mut df_dx_offset_map =
        std::collections::HashMap::<(String, String, i64), (String, String)>::new();
    {
        let mut stmt = tx.prepare(
            "SELECT x.external_id,c.chart_type,c.difficulty_index,c.id,s.title
             FROM song_external_ids x JOIN charts c ON c.song_id=x.song_id JOIN songs s ON s.id=x.song_id
             WHERE x.provider='lxns' AND c.chart_type <> 'UTAGE'",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
            ))
        })?;
        for row in rows {
            let (ext, kind, diff, id, title) = row?;
            let tkey = title_key(&title);
            if kind == "DX" {
                if let Ok(n) = ext.trim().parse::<u64>() {
                    if n < 90000 {
                        let df_ext = (n + 10000).to_string();
                        df_dx_offset_map
                            .entry((df_ext, kind.clone(), diff))
                            .or_insert_with(|| (id.clone(), tkey.clone()));
                    }
                }
            }
            direct_map.entry((ext, kind, diff)).or_insert((id, tkey));
        }
    }

    let mut target_map = std::collections::HashMap::<(String, String, i64), String>::new();
    for (k, ids) in title_map {
        if ids.len() == 1 {
            target_map.insert((k.0, k.1, k.2), ids.into_iter().next().unwrap());
        }
    }

    let candidates: Vec<(String, Option<String>, String, String, i64, String)> = {
        let mut stmt = tx.prepare(
            "SELECT o.id,o.external_song_id,o.song_title,o.chart_type,o.difficulty_index,o.source_kind
             FROM score_observations o LEFT JOIN charts cur ON cur.id=o.chart_id
             WHERE (o.chart_id IS NULL OR (cur.origin_version IS NULL AND cur.id NOT LIKE 'demo_%'))
               AND o.chart_type <> 'UTAGE'",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
            ))
        })?;
        rows.collect::<Result<Vec<_>, _>>()?
    };
    let mut changed = 0usize;
    for (score_id, ext_id, title, chart_type, diff, source_kind) in candidates {
        let key_title = if is_placeholder_song_title(&title) {
            String::new()
        } else {
            title_key(&title)
        };
        let found: Option<String> = if source_kind == "divingfish" {
            let compatible = |cand_title: &str| {
                key_title.is_empty() || cand_title.is_empty() || &key_title == cand_title
            };
            ext_id
                .as_deref()
                .and_then(|e| df_dx_offset_map.get(&(e.to_string(), chart_type.clone(), diff)))
                .filter(|(_, tk)| compatible(tk))
                .map(|(id, _)| id.clone())
                .or_else(|| {
                    ext_id
                        .as_deref()
                        .and_then(|e| direct_map.get(&(e.to_string(), chart_type.clone(), diff)))
                        .filter(|(_, tk)| compatible(tk))
                        .map(|(id, _)| id.clone())
                })
                .or_else(|| {
                    target_map
                        .get(&(chart_type.clone(), key_title.clone(), diff))
                        .cloned()
                })
        } else {
            ext_id
                .as_deref()
                .and_then(|e| direct_map.get(&(e.to_string(), chart_type.clone(), diff)))
                .map(|(id, _)| id.clone())
                .or_else(|| {
                    target_map
                        .get(&(chart_type.clone(), key_title, diff))
                        .cloned()
                })
        };
        if let Some(chart_id) = found {
            changed += tx.execute(
                "UPDATE score_observations SET chart_id=?1,
                    song_title=CASE WHEN song_title LIKE '水鱼曲目 ID %' OR song_title LIKE '水鱼 #%' OR song_title LIKE 'LXNS #%'
                                    THEN (SELECT s.title FROM charts c JOIN songs s ON s.id=c.song_id WHERE c.id=?1)
                                    ELSE song_title END
                 WHERE id=?2",
                params![chart_id, score_id],
            )?;
        }
    }

    // Remove now-unreferenced manual placeholder charts left behind by rebinding.
    tx.execute(
        "DELETE FROM chart_revisions WHERE chart_id IN (
            SELECT c.id FROM charts c WHERE c.origin_version IS NULL AND c.id LIKE 'chart_local_%'
            AND NOT EXISTS (SELECT 1 FROM score_observations o WHERE o.chart_id=c.id)
            AND NOT EXISTS (SELECT 1 FROM practice_goals g WHERE g.chart_id=c.id)
            AND NOT EXISTS (SELECT 1 FROM play_attempts pa WHERE pa.chart_id=c.id)
            AND NOT EXISTS (SELECT 1 FROM b50_items bi WHERE bi.chart_id=c.id))",
        [],
    )?;
    tx.execute(
        "DELETE FROM chart_mappings WHERE local_chart_id IN (
            SELECT c.id FROM charts c WHERE c.origin_version IS NULL AND c.id LIKE 'chart_local_%'
            AND NOT EXISTS (SELECT 1 FROM score_observations o WHERE o.chart_id=c.id)
            AND NOT EXISTS (SELECT 1 FROM practice_goals g WHERE g.chart_id=c.id)
            AND NOT EXISTS (SELECT 1 FROM play_attempts pa WHERE pa.chart_id=c.id)
            AND NOT EXISTS (SELECT 1 FROM b50_items bi WHERE bi.chart_id=c.id))",
        [],
    )?;
    tx.execute(
        "DELETE FROM charts WHERE origin_version IS NULL AND id LIKE 'chart_local_%'
         AND NOT EXISTS (SELECT 1 FROM score_observations o WHERE o.chart_id=charts.id)
         AND NOT EXISTS (SELECT 1 FROM practice_goals g WHERE g.chart_id=charts.id)
         AND NOT EXISTS (SELECT 1 FROM play_attempts pa WHERE pa.chart_id=charts.id)
         AND NOT EXISTS (SELECT 1 FROM b50_items bi WHERE bi.chart_id=charts.id)",
        [],
    )?;
    tx.execute("DELETE FROM songs WHERE origin_version IS NULL AND NOT EXISTS (SELECT 1 FROM charts c WHERE c.song_id=songs.id)", [])?;
    Ok(changed)
}

fn title_key(title: &str) -> String {
    normalize_title(title).to_lowercase()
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
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "INSERT INTO catalog_snapshots(id,provider,server,game_version,fetched_at,sha256,schema_version,status)
         VALUES (?1,'lxns','CN','multi',?2,?3,2,'running')",
        params![snapshot_id, ts, raw_sha],
    )?;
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
        let song_version_id = song.get("version").and_then(Value::as_i64);
        let normalized = title_key(&title);
        let song_id: String = tx
            .query_row(
                "SELECT song_id FROM song_external_ids WHERE provider='lxns' AND external_id=?1",
                params![external_id],
                |r| r.get(0),
            )
            .optional()?
            .unwrap_or_else(|| new_id("song_lxns"));
        tx.execute(
            "INSERT INTO songs(id,title,normalized_title,artist,genre,bpm,release_date,disabled,origin_version,created_at,updated_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?10)
             ON CONFLICT(id) DO UPDATE SET title=excluded.title,normalized_title=excluded.normalized_title,
               artist=excluded.artist,genre=excluded.genre,bpm=excluded.bpm,release_date=excluded.release_date,
               disabled=excluded.disabled,origin_version=excluded.origin_version,updated_at=excluded.updated_at",
            params![song_id, title, normalized, artist, genre, bpm, release_date, disabled as i64, song_version_id, ts],
        )?;
        tx.execute(
            "INSERT INTO song_external_ids(provider,external_id,song_id,created_at) VALUES ('lxns',?1,?2,?3)
             ON CONFLICT(provider,external_id) DO UPDATE SET song_id=excluded.song_id",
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
                        upsert_lxns_chart(
                            &tx,
                            &song_id,
                            song_version_id,
                            chart_type,
                            diff,
                            &snapshot_id,
                        )?;
                        if chart_type != "UTAGE" {
                            chart_count += 1;
                        }
                    }
                }
            }
        }
    }
    let rebound = rebind_unmatched_scores_tx(&tx)?;
    tx.execute(
        "UPDATE catalog_snapshots SET status='success',fetched_at=?1 WHERE id=?2",
        params![ts, snapshot_id],
    )?;
    tx.commit()?;

    let profile_ids: Vec<String> = {
        let mut stmt = conn
            .prepare("SELECT id FROM profiles")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?
    };
    for pid in profile_ids {
        recompute_groups_for_profile(conn, &pid)?;
    }
    Ok(
        json!({ "songs": song_count, "charts": chart_count, "reboundScores": rebound, "snapshotId": snapshot_id, "fetchedAt": ts }),
    )
}

fn find_lxns_chart(
    conn: &Connection,
    external_song_id: &str,
    chart_type: &str,
    difficulty: i64,
) -> DbResult<Option<String>> {
    if chart_type == "UTAGE" {
        return Ok(None);
    }
    let value = conn.query_row(
        "SELECT c.id FROM charts c JOIN song_external_ids x ON x.song_id=c.song_id
         WHERE x.provider='lxns' AND x.external_id=?1 AND c.chart_type=?2 AND c.difficulty_index=?3 LIMIT 1",
        params![external_song_id, chart_type, difficulty],
        |r| r.get(0),
    ).optional()?;
    Ok(value)
}

fn find_lxns_chart_by_title(
    conn: &Connection,
    title: &str,
    chart_type: &str,
    difficulty: i64,
) -> DbResult<Option<String>> {
    if chart_type == "UTAGE" {
        return Ok(None);
    }
    let key = title_key(title);
    let mut stmt = conn.prepare(
        "SELECT c.id,s.title FROM charts c JOIN songs s ON s.id=c.song_id
         WHERE c.chart_type=?1 AND c.difficulty_index=?2 AND c.origin_version IS NOT NULL",
    )?;
    let rows = stmt.query_map(params![chart_type, difficulty], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
    })?;
    let mut matches = Vec::new();
    for row in rows {
        let (id, candidate_title) = row?;
        if title_key(&candidate_title) == key {
            matches.push(id);
        }
    }
    Ok(if matches.len() == 1 {
        matches.pop()
    } else {
        None
    })
}

pub fn sync_lxns_scores(conn: &Connection, profile_id: &str, body: &Value) -> DbResult<Value> {
    let run_id = new_id("sync");
    let started = now();
    conn.execute(
        "INSERT INTO sync_runs(id,started_at,status,message) VALUES (?1,?2,'running','LXNS 个人成绩同步')",
        params![run_id, started],
    )?;
    match sync_lxns_scores_inner(conn, profile_id, body, &run_id) {
        Ok(value) => Ok(value),
        Err(err) => {
            let _ = conn.execute(
                "UPDATE sync_runs SET ended_at=?1,status='failed',error_code='SYNC_FAILED',message=?2 WHERE id=?3",
                params![now(), err.to_string(), run_id],
            );
            Err(err)
        }
    }
}

fn sync_lxns_scores_inner(
    conn: &Connection,
    profile_id: &str,
    body: &Value,
    run_id: &str,
) -> DbResult<Value> {
    let data = extract_data(body).ok_or("个人成绩响应缺少 data")?;
    let scores = data
        .get("scores")
        .and_then(Value::as_array)
        .or_else(|| data.as_array())
        .ok_or("未找到 scores 数组")?;
    let ts = now();
    let tx = conn.unchecked_transaction()?;
    let mut new_count = 0usize;

    let mut duplicate_count = 0usize;
    let mut unresolved = 0usize;
    let mut utage_count = 0usize;
    let mut row_errors = Vec::new();

    for (index, score) in scores.iter().enumerate() {
        let result = (|| -> DbResult<()> {
            let raw_type = score.get("type").and_then(Value::as_str).unwrap_or("dx");
            let chart_type = match raw_type.to_ascii_lowercase().as_str() {
                "standard" | "sd" => "SD",
                "dx" => "DX",
                "utage" | "buddy" => "UTAGE",
                other => return Err(format!("未知谱面类型 {other}").into()),
            };
            let external_song_id = score.get("id").map(|v| match v {
                Value::String(s) => s.clone(),
                other => other.to_string(),
            });
            let title = score
                .get("song_name")
                .and_then(Value::as_str)
                .map(str::to_string)
                .or_else(|| {
                    external_song_id
                        .as_ref()
                        .and_then(|ext| find_lxns_title(&tx, ext).ok().flatten())
                })
                .unwrap_or_else(|| format!("LXNS #{}", ext_or_zero(&external_song_id)));
            let difficulty = score
                .get("level_index")
                .and_then(Value::as_i64)
                .unwrap_or(0);
            if chart_type != "UTAGE" && !(0..=4).contains(&difficulty) {
                return Err(format!("非法难度索引 {difficulty}").into());
            }
            let achievement_text = score
                .get("achievements")
                .and_then(Value::as_f64)
                .map(|v| format!("{v:.4}"))
                .or_else(|| {
                    score
                        .get("achievements")
                        .and_then(Value::as_str)
                        .map(str::to_string)
                })
                .ok_or("缺少 achievements")?;
            let achievement_1e4 = crate::domain::rating::parse_achievement(&achievement_text)?;
            let chart_id = external_song_id
                .as_deref()
                .and_then(|ext| {
                    find_lxns_chart(&tx, ext, chart_type, difficulty)
                        .ok()
                        .flatten()
                })
                .or_else(|| {
                    find_lxns_chart_by_title(&tx, &title, chart_type, difficulty)
                        .ok()
                        .flatten()
                });
            if chart_id.is_none() {
                if chart_type == "UTAGE" {
                    utage_count += 1;
                } else {
                    unresolved += 1;
                }
            }
            let played_at_raw = score
                .get("play_time")
                .or_else(|| score.get("last_played_time"))
                .and_then(Value::as_str);
            let played_at_normalized: Option<String> = played_at_raw.and_then(|s| {
                chrono::DateTime::parse_from_rfc3339(s)
                    .ok()
                    .map(|d| d.with_timezone(&chrono::Utc).to_rfc3339())
                    .or_else(|| {
                        if s.ends_with('Z') || s.contains('+') {
                            Some(s.to_string())
                        } else {
                            Some(format!("{s}Z"))
                        }
                    })
            });
            let played_at = played_at_normalized.as_deref();
            let upload_time = score.get("upload_time").and_then(Value::as_str);
            let fc = normalize_fc(score.get("fc").and_then(Value::as_str));
            let fs = normalize_fs(score.get("fs").and_then(Value::as_str));
            let dx_score = score.get("dx_score").and_then(Value::as_i64);
            let rating_reported = score
                .get("dx_rating")
                .and_then(Value::as_f64)
                .map(|v| v.floor() as i64)
                .or_else(|| score.get("dx_rating").and_then(Value::as_i64))
                .or_else(|| score.get("rating").and_then(Value::as_i64));
            let event_id = format!(
                "{}:{}",
                played_at.unwrap_or("no-play-time"),
                upload_time.unwrap_or("no-upload-time")
            );
            let hash = sha256_hex(&format!(
                "lxns|{profile_id}|{}|{chart_type}|{difficulty}|{achievement_1e4}|{}|{dx_score:?}|{fc:?}|{fs:?}|{rating_reported:?}|{event_id}",
                external_song_id.as_deref().unwrap_or(&title), played_at.unwrap_or("")
            ));
            let exists: Option<(String, i64, Option<i64>, Option<String>)> = tx.query_row(
                "SELECT id,achievement_1e4,dx_score,fc FROM score_observations WHERE profile_id=?1 AND source_hash=?2",
                params![profile_id, hash],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            ).optional()?;
            if exists.is_some() {
                duplicate_count += 1;
                return Ok(());
            }
            let external_event_id = Some(format!(
                "{}|{}",
                external_song_id.as_deref().unwrap_or(&title),
                played_at.unwrap_or(upload_time.unwrap_or("unknown"))
            ));
            tx.execute(
                "INSERT INTO score_observations(
                  id,profile_id,chart_id,external_song_id,song_title,chart_type,difficulty_index,
                  observed_at,played_at,uploaded_at,achievement_1e4,dx_score,fc,fs,rating_reported,
                  source_kind,external_event_id,source_hash,raw_json,created_at,updated_at)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,'lxns',?16,?17,?18,?8,?8)",
                params![
                    new_id("score_lxns"), profile_id, chart_id, external_song_id, title, chart_type, difficulty,
                    ts, played_at, upload_time, achievement_1e4, dx_score, fc, fs, rating_reported,
                    external_event_id, hash, score.to_string()
                ],
            )?;
            new_count += 1;
            Ok(())
        })();
        if let Err(e) = result {
            row_errors.push(json!({"row": index + 1, "message": e.to_string()}));
        }
    }
    let rebound = rebind_unmatched_scores_tx(&tx)?;
    let status = if row_errors.is_empty() {
        "success"
    } else {
        "partial"
    };
    let message = format!("同步完成：新增 {new_count}，重复跳过 {duplicate_count}，未匹配 {unresolved}，宴会场排除 {utage_count}，字段错误 {}，回填 {rebound}", row_errors.len());
    tx.execute(
        "UPDATE sync_runs SET ended_at=?1,status=?2,new_count=?3,changed_count=?4,unchanged_count=?5,unresolved_count=?6,message=?7 WHERE id=?8",
        params![now(), status, new_count, 0_i64, duplicate_count, unresolved, message, run_id],
    )?;
    tx.commit()?;
    recompute_groups_for_profile(conn, profile_id)?;
    record_rating_snapshot(conn, profile_id, "lxns_sync")?;
    Ok(json!({
        "new": new_count, "changed": 0, "unchanged": duplicate_count, "duplicates": duplicate_count,
        "unresolved": unresolved, "utageExcluded": utage_count, "rebound": rebound, "errors": row_errors, "runId": run_id
    }))
}

fn ext_or_zero(v: &Option<String>) -> &str {
    v.as_deref().unwrap_or("0")
}

fn find_lxns_title(conn: &Connection, ext: &str) -> DbResult<Option<String>> {
    Ok(conn.query_row(
        "SELECT s.title FROM songs s JOIN song_external_ids x ON x.song_id=s.id WHERE x.provider='lxns' AND x.external_id=?1 LIMIT 1",
        params![ext], |r| r.get(0),
    ).optional()?)
}

fn find_lxns_chart_and_title(
    conn: &Connection,
    ext: &str,
    chart_type: &str,
    difficulty: i64,
) -> DbResult<Option<(String, String)>> {
    Ok(conn.query_row(
        "SELECT c.id, s.title FROM charts c
         JOIN song_external_ids x ON x.song_id=c.song_id
         JOIN songs s ON s.id=c.song_id
         WHERE x.provider='lxns' AND x.external_id=?1 AND c.chart_type=?2 AND c.difficulty_index=?3 LIMIT 1",
        params![ext, chart_type, difficulty],
        |r| Ok((r.get(0)?, r.get(1)?)),
    ).optional()?)
}

fn title_compatible(a: &str, b: &str) -> bool {
    let ka = title_key(a);
    let kb = title_key(b);
    ka.is_empty() || kb.is_empty() || ka == kb
}

/// 水鱼 /player/records 的 DX 谱面 song_id 常为 LXNS 基础曲目 ID + 10000（如 LXNS id=30 的 DX 谱面对应水鱼 10030），
/// 而 SD 谱面 song_id 常为 LXNS 基础 ID（如 30）。先按原值查，再在 DX 命名区间（10001..100000）尝试减 10000，
/// 并做曲名一致性交叉校验（任一侧曲名为空白/全角空格时不强制卡标题），最后回退到“唯一同名曲”匹配。
fn find_divingfish_chart(
    conn: &Connection,
    ext: Option<&str>,
    record_title: &str,
    chart_type: &str,
    difficulty: i64,
) -> DbResult<Option<String>> {
    if chart_type == "UTAGE" {
        return Ok(None);
    }
    if let Some(ext) = ext.map(str::trim).filter(|s| !s.is_empty()) {
        let try_lxns = |ext_key: &str, kind: &str| -> DbResult<Option<String>> {
            if let Some((id, lx_title)) =
                find_lxns_chart_and_title(conn, ext_key, kind, difficulty)?
            {
                if title_compatible(&lx_title, record_title) {
                    return Ok(Some(id));
                }
            }
            Ok(None)
        };
        // DX 与 rebind 一致：先查 +10000 偏移键（基础 ID），再回退直等，消除两处优先级漂移。
        if chart_type == "DX" {
            if let Ok(n) = ext.parse::<u64>() {
                if (10001..100000).contains(&n) {
                    let base_ext = (n - 10000).to_string();
                    if let Some(id) = try_lxns(&base_ext, "DX")? {
                        return Ok(Some(id));
                    }
                }
            }
        }
        if let Some(id) = try_lxns(ext, chart_type)? {
            return Ok(Some(id));
        }
    }
    find_lxns_chart_by_title(conn, record_title, chart_type, difficulty)
}

fn is_divingfish_utage(
    conn: &Connection,
    ext: Option<&str>,
    level_str: Option<&str>,
) -> DbResult<bool> {
    if level_str.map(str::trim).unwrap_or("").ends_with('?') {
        return Ok(true);
    }
    if let Some(ext) = ext {
        // 水鱼宴会曲 song_id 位于 >=100000 命名区段（当前 LXNS 67 首 >=100000 曲目全部为宴会条目，普通曲最大 ID 为 2025）。
        // 部分宴会场水鱼 type 报为 "DX" 且 level 不带 "?"，双人合作达成率可达 200%，必须按宴会排除而非报错或入库。
        if ext.trim().parse::<u64>().is_ok_and(|n| n >= 100000) {
            return Ok(true);
        }
        let has_utage_only_entry: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM song_external_ids x JOIN songs s ON s.id=x.song_id
              WHERE x.provider='lxns' AND x.external_id=?1
                AND NOT EXISTS(SELECT 1 FROM charts c WHERE c.song_id=s.id AND c.chart_type <> 'UTAGE'))",
            params![ext], |r| r.get(0),
        )?;
        return Ok(has_utage_only_entry);
    }
    Ok(false)
}

pub fn sync_divingfish_scores(
    conn: &Connection,
    profile_id: &str,
    body: &Value,
) -> DbResult<Value> {
    let run_id = new_id("sync");
    let started = now();
    conn.execute(
        "INSERT INTO sync_runs(id,started_at,status,message) VALUES (?1,?2,'running','水鱼 OAuth 个人成绩同步')",
        params![run_id, started],
    )?;
    match sync_divingfish_scores_inner(conn, profile_id, body, &run_id) {
        Ok(value) => Ok(value),
        Err(err) => {
            let _ = conn.execute(
                "UPDATE sync_runs SET ended_at=?1,status='failed',error_code='SYNC_FAILED',message=?2 WHERE id=?3",
                params![now(), err.to_string(), run_id],
            );
            Err(err)
        }
    }
}

fn sync_divingfish_scores_inner(
    conn: &Connection,
    profile_id: &str,
    body: &Value,
    run_id: &str,
) -> DbResult<Value> {
    let records = body
        .get("records")
        .and_then(Value::as_array)
        .ok_or("水鱼成绩响应缺少 records 数组")?;
    let ts = now();
    let tx = conn.unchecked_transaction()?;
    let mut new_count = 0usize;
    let mut duplicate_count = 0usize;
    let mut utage_count = 0usize;
    let mut row_errors = Vec::new();

    for (index, record) in records.iter().enumerate() {
        let result = (|| -> DbResult<()> {
            let raw_type = record.get("type").and_then(Value::as_str).unwrap_or("SD");
            let mut chart_type = match raw_type.to_ascii_lowercase().as_str() {
                "standard" | "sd" => "SD",
                "dx" => "DX",
                "utage" | "buddy" => "UTAGE",
                other => return Err(format!("未知谱面类型 {other}").into()),
            };
            let external_song_id = record
                .get("song_id")
                .filter(|v| !v.is_null())
                .or_else(|| record.get("id").filter(|v| !v.is_null()))
                .and_then(|v| match v {
                    Value::String(s) => {
                        let t = s.trim();
                        if t.is_empty() {
                            None
                        } else {
                            Some(t.to_string())
                        }
                    }
                    Value::Number(n) => Some(n.to_string()),
                    _ => None,
                });
            let ext_trimmed: Option<&str> = external_song_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let level_str = record.get("level").and_then(Value::as_str);
            // 水鱼 /player/records 对部分宴会场返回 type="DX"，但 level 带 "?" 或指向 LXNS 纯宴会曲 ID；
            // 宴会场不计入 B50，且双人合作达成率可达 200%+，必须在达成率校验与入库前显式排除。
            if chart_type != "UTAGE" && is_divingfish_utage(&tx, ext_trimmed, level_str)? {
                chart_type = "UTAGE";
            }
            if chart_type == "UTAGE" {
                utage_count += 1;
                return Ok(());
            }
            let difficulty = record
                .get("level_index")
                .and_then(Value::as_i64)
                .ok_or("缺少 level_index")?;
            if !(0..=4).contains(&difficulty) {
                return Err(format!("非法难度索引 {difficulty}").into());
            }
            let record_title = record
                .get("title")
                .or_else(|| record.get("song_name"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            let catalog_title = ext_trimmed.and_then(|ext| {
                find_lxns_title(&tx, ext)
                    .ok()
                    .flatten()
                    .filter(|t| !title_key(t).is_empty())
                    .or_else(|| {
                        let n: u64 = ext.parse().ok()?;
                        if (10001..100000).contains(&n) {
                            find_lxns_title(&tx, &(n - 10000).to_string())
                                .ok()
                                .flatten()
                                .filter(|t| !title_key(t).is_empty())
                        } else {
                            None
                        }
                    })
            });
            if ext_trimmed.is_none() && record_title.is_none() {
                return Err("缺少有效 song_id 与曲名 title".into());
            }
            let title = record_title
                .or(catalog_title)
                .unwrap_or_else(|| format!("水鱼曲目 ID {}", ext_trimmed.unwrap_or("未知")));
            let achievement_text = record
                .get("achievements")
                .and_then(Value::as_f64)
                .map(|v| format!("{v:.4}"))
                .or_else(|| {
                    record
                        .get("achievements")
                        .and_then(Value::as_str)
                        .map(str::to_string)
                })
                .ok_or("缺少 achievements")?;
            let achievement_1e4 = crate::domain::rating::parse_achievement(&achievement_text)?;
            let chart_id = find_divingfish_chart(&tx, ext_trimmed, &title, chart_type, difficulty)?;
            let played_at_raw = record
                .get("play_time")
                .or_else(|| record.get("upload_time"))
                .and_then(Value::as_str);
            let played_at_norm: Option<String> = played_at_raw.and_then(|s| {
                chrono::DateTime::parse_from_rfc3339(s)
                    .ok()
                    .map(|d| d.with_timezone(&chrono::Utc).to_rfc3339())
                    .or_else(|| {
                        if s.ends_with('Z') || s.contains('+') {
                            Some(s.to_string())
                        } else {
                            Some(format!("{s}Z"))
                        }
                    })
            });
            let played_at = played_at_norm.as_deref();
            let fc = normalize_fc(record.get("fc").and_then(Value::as_str));
            let fs = normalize_fs(record.get("fs").and_then(Value::as_str));
            let dx_score = record
                .get("dxScore")
                .or_else(|| record.get("dx_score"))
                .and_then(Value::as_i64);
            if dx_score.is_some_and(|v| v < 0) {
                return Err("dxScore 不能为负数".into());
            }
            let rating_reported = record
                .get("ra")
                .and_then(Value::as_f64)
                .map(|v| v.floor() as i64)
                .or_else(|| record.get("ra").and_then(Value::as_i64));
            let hash = sha256_hex(&format!(
                "divingfish|{profile_id}|{}|{chart_type}|{difficulty}|{achievement_1e4}|{dx_score:?}|{fc:?}|{fs:?}|{rating_reported:?}|{}",
                ext_trimmed.unwrap_or(&title), played_at.unwrap_or("")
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
                return Ok(());
            }
            let external_event_id = format!(
                "divingfish|{}|{chart_type}|{difficulty}",
                ext_trimmed.unwrap_or(&title)
            );
            tx.execute(
                "INSERT INTO score_observations(
                  id,profile_id,chart_id,external_song_id,song_title,chart_type,difficulty_index,
                  observed_at,played_at,achievement_1e4,dx_score,fc,fs,rating_reported,
                  source_kind,external_event_id,source_hash,raw_json,created_at,updated_at)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,'divingfish',?15,?16,?17,?8,?8)",
                params![
                    new_id("score_df"), profile_id, chart_id, ext_trimmed, title, chart_type, difficulty,
                    ts, played_at, achievement_1e4, dx_score, fc, fs, rating_reported,
                    external_event_id, hash, record.to_string()
                ],
            )?;
            new_count += 1;
            Ok(())
        })();
        if let Err(e) = result {
            row_errors.push(json!({"row": index + 1, "message": e.to_string()}));
        }
    }
    let rebound = rebind_unmatched_scores_tx(&tx)?;
    // unresolved 报告与 sync_runs 统一记录回填后的真实剩余未绑定条数（而非回填前计数）。
    let unresolved_remaining: i64 = tx.query_row(
        "SELECT COUNT(*) FROM score_observations WHERE profile_id=?1 AND source_kind='divingfish' AND chart_id IS NULL",
        params![profile_id], |r| r.get(0),
    )?;
    let status = if row_errors.is_empty() {
        "success"
    } else {
        "partial"
    };
    let message = format!(
        "水鱼同步完成：新增 {new_count}，重复跳过 {duplicate_count}，仍未匹配 {unresolved_remaining}，宴会场排除 {utage_count}，字段错误 {}，回填 {rebound}",
        row_errors.len()
    );
    tx.execute(
        "UPDATE sync_runs SET ended_at=?1,status=?2,new_count=?3,changed_count=?4,unchanged_count=?5,unresolved_count=?6,message=?7 WHERE id=?8",
        params![now(), status, new_count, 0_i64, duplicate_count, unresolved_remaining, message, run_id],
    )?;
    tx.commit()?;
    recompute_groups_for_profile(conn, profile_id)?;
    record_rating_snapshot(conn, profile_id, "divingfish_sync")?;
    Ok(json!({
        "new": new_count, "changed": 0, "unchanged": duplicate_count, "duplicates": duplicate_count,
        "unresolved": unresolved_remaining, "utageExcluded": utage_count, "rebound": rebound, "errors": row_errors, "runId": run_id,
        "waterfish": {
            "nickname": body.get("nickname").and_then(Value::as_str),
            "reportedRating": body.get("rating").and_then(Value::as_i64),
            "additionalRating": body.get("additional_rating").and_then(Value::as_i64),
            "plate": body.get("plate").and_then(Value::as_str),
            "totalRecords": records.len()
        }
    }))
}
pub fn export_backup(conn: &Connection) -> DbResult<Value> {
    let data = bundle(conn)?;
    if data.get("needsOnboarding").and_then(Value::as_bool) == Some(true) {
        return Err("尚未创建档案，无法导出备份".into());
    }
    let anonymize = data["settings"]["anonymizeExports"]
        .as_bool()
        .unwrap_or(true);
    let profile = &data["profile"];
    let mut scores = Vec::new();
    if let Some(rows) = data["scores"].as_array() {
        for s in rows {
            scores.push(json!({
                "song_title": s["title"],
                "chart_type": s["chartType"],
                "difficulty_index": s["difficultyIndex"],
                "achievement_1e4": s["achievement1e4"],
                "played_at": s["playedAt"],
                "dx_score": s["dxScore"],
                "fc": s["fc"],
                "fs": s["fs"],
                "rating_reported": s["reportedRating"],
                "source_kind": s["sourceKind"],
            }));
        }
    }
    let mut goals = Vec::new();
    if let Some(rows) = data["goals"].as_array() {
        for g in rows {
            goals.push(json!({
                "title": g["title"],
                "target_kind": g["targetKind"],
                "target_achievement_1e4": g["targetAchievement1e4"],
                "target_rating": g["targetRating"],
                "status": g["status"],
                "sort_order": g["sortOrder"],
                "tags": g["tags"],
                "notes": g["notes"],
            }));
        }
    }
    Ok(json!({
        "format": "maimai-lab-backup",
        "schemaVersion": 2,
        "exportedAt": now(),
        "anonymized": anonymize,
        "profile": {
            "displayName": if anonymize { Value::Null } else { profile["displayName"].clone() },
            "server": profile["server"].clone(),
        },
        "settings": data["settings"],
        "scores": scores,
        "goals": goals,
    }))
}

pub fn restore_scores(conn: &Connection, profile_id: &str, backup: Value) -> DbResult<Value> {
    let version = backup["schemaVersion"].as_u64();
    match backup.get("format") {
        Some(format) if format == "maimai-lab-backup" && version == Some(2) => {}
        Some(format) if format == "maimailab-backup-v1" && version == Some(1) => {}
        // v0.1.0 browser previews exported the original bundle directly.
        None if version == Some(1)
            && backup["profile"].is_object()
            && backup["b50"].is_object()
            && backup["charts"].is_array() => {}
        _ => return Err("无法识别档案备份格式或版本".into()),
    }
    if backup.get("goals").is_some_and(|goals| !goals.is_array())
        || ["settings", "profile"].iter().any(|key| {
            backup
                .get(*key)
                .is_some_and(|value| !value.is_null() && !value.is_object())
        })
    {
        return Err("档案备份的目标、设置或档案字段无效".into());
    }
    let parsed: Vec<Result<ScoreInput, String>> = backup["scores"]
        .as_array()
        .ok_or("档案备份缺少成绩数组")?
        .iter()
        .cloned()
        .map(|v| serde_json::from_value::<ScoreInput>(v).map_err(|e| format!("字段结构无效: {e}")))
        .collect();

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let report = import_in_tx(&tx, profile_id, parsed, "restore")?;
    if let Some(errors) = report["errors"].as_array() {
        if !errors.is_empty() {
            let preview: Vec<String> = errors
                .iter()
                .take(5)
                .map(|e| {
                    format!(
                        "第 {} 行: {}",
                        e["row"],
                        e["message"].as_str().unwrap_or("错误")
                    )
                })
                .collect();
            return Err(format!(
                "备份预检未通过，已整体回滚（共 {} 条错误）：{}",
                errors.len(),
                preview.join("；")
            )
            .into());
        }
    }

    let mut restored_goals = 0usize;
    if let Some(goals) = backup.get("goals").and_then(Value::as_array) {
        let ts = now();
        for (index, g) in goals.iter().enumerate() {
            let title = g.get("title").and_then(Value::as_str).unwrap_or("").trim();
            if title.is_empty() {
                return Err(format!("备份第 {} 个练习目标缺少名称，已整体回滚", index + 1).into());
            }
            let target_kind = g
                .get("target_kind")
                .or_else(|| g.get("targetKind"))
                .and_then(Value::as_str)
                .unwrap_or("custom");
            let target_achievement = g
                .get("target_achievement_1e4")
                .or_else(|| g.get("targetAchievement1e4"))
                .and_then(Value::as_i64);
            let target_rating = g
                .get("target_rating")
                .or_else(|| g.get("targetRating"))
                .and_then(Value::as_i64);
            let exists: Option<String> = tx.query_row(
                "SELECT id FROM practice_goals WHERE profile_id=?1 AND song_title=?2 AND target_kind=?3 AND COALESCE(notes,'')=COALESCE(?4,'') LIMIT 1",
                params![profile_id, title, target_kind, g.get("notes").and_then(Value::as_str)],
                |r| r.get(0),
            ).optional()?;
            if exists.is_some() {
                continue;
            }
            let sort_order = g
                .get("sort_order")
                .or_else(|| g.get("sortOrder"))
                .and_then(Value::as_i64)
                .unwrap_or(restored_goals as i64 + 1);
            let status = match g.get("status").and_then(Value::as_str).unwrap_or("active") {
                "done" => "done",
                "hidden" => "hidden",
                "dropped" => "dropped",
                _ => "active",
            };
            tx.execute(
                "INSERT INTO practice_goals(id,profile_id,chart_id,song_title,target_kind,target_achievement_1e4,target_rating,priority,sort_order,status,tags,notes,created_at,updated_at)
                 VALUES (?1,?2,NULL,?3,?4,?5,?6,?7,?7,?8,?9,?10,?11,?11)",
                params![
                    new_id("goal"), profile_id, title, target_kind, target_achievement, target_rating,
                    sort_order, status, g.get("tags").and_then(Value::as_str), g.get("notes").and_then(Value::as_str), ts
                ],
            )?;
            restored_goals += 1;
        }
    }

    if let Some(settings) = backup.get("settings").filter(|v| v.is_object()) {
        let mut settings = settings.clone();
        if version == Some(1) && settings["ruleset"] == "community_classic_2026_12" {
            settings["ruleset"] = json!("auto");
        }
        apply_settings_patch_tx(&tx, profile_id, &settings)?;
    }
    if let Some(server) = backup.pointer("/profile/server").and_then(Value::as_str) {
        if matches!(server, "CN" | "JP" | "INTL") {
            tx.execute(
                "UPDATE profiles SET server=?1 WHERE id=?2",
                params![server, profile_id],
            )?;
        }
    }
    if backup
        .pointer("/profile/displayName")
        .and_then(Value::as_str)
        .is_some()
    {
        let name = backup
            .pointer("/profile/displayName")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim();
        if !name.is_empty() {
            tx.execute(
                "UPDATE profiles SET display_name=?1 WHERE id=?2",
                params![name, profile_id],
            )?;
        }
    }
    recompute_groups_in_tx(&tx, profile_id)?;
    if report["inserted"].as_u64().unwrap_or(0) > 0 {
        record_rating_snapshot_in_tx(&tx, profile_id, "backup_restore")?;
    }
    tx.commit().map_err(|e| format!("提交恢复事务失败: {e}"))?;
    let mut out = report;
    out["restoredGoals"] = json!(restored_goals);
    out["restoredSettings"] = json!(backup.get("settings").is_some());
    Ok(out)
}

#[cfg(test)]
mod divingfish_db_tests {
    use super::*;

    #[test]
    fn divingfish_utage_and_unmatched_are_handled_idempotently() -> DbResult<()> {
        let tmp = std::env::temp_dir().join(format!("ml-df-test-{}.db", Uuid::new_v4()));
        let conn = open_database(&tmp)?;
        let result = (|| -> DbResult<()> {
            let pid = ensure_default_profile(&conn, "local", "测试")?;
            upsert_lxns_catalog(
                &conn,
                &json!({
                    "data": { "songs": [
                        { "id": 1001, "title": "Normal Song", "version": 24500, "release_date": "2024-06-06",
                          "difficulties": { "standard": [], "dx": [
                            { "type": "dx", "difficulty": 3, "level": "12+", "level_value": 12.7, "version": 24500, "release_date": "2024-06-06" }
                          ], "utage": [] } },
                        { "id": 100018, "title": "[協]Love You", "version": 24000, "release_date": "2024-06-06",
                          "difficulties": { "standard": [], "dx": [], "utage": [
                            { "type": "utage", "difficulty": 0, "level": "13?", "level_value": 0, "version": 24000, "release_date": "2024-06-06" }
                          ] } }
                    ] }
                }),
            )?;
            let body = json!({
                "nickname": "tester", "rating": 15000,
                "records": [
                    { "song_id": 1001, "type": "DX", "level_index": 3, "level": "12+", "achievements": 100.5123, "fc": "ap", "fs": "fsdp", "dxScore": 2900, "ra": 345 },
                    { "song_id": 100018, "type": "DX", "level_index": 0, "level": "13?", "achievements": 201.6689, "fc": "fcp", "dxScore": 4497 },
                    { "song_id": 19999, "title": "Out Of Catalog", "type": "DX", "level_index": 3, "level": "12+", "achievements": 100.9, "fc": "ap" }
                ]
            });
            let r1 = sync_divingfish_scores(&conn, &pid, &body)?;
            assert_eq!(
                r1["new"].as_i64().unwrap(),
                2,
                "普通谱面与曲库外曲目入库，宴会场跳过: {r1}"
            );
            assert_eq!(
                r1["utageExcluded"].as_i64().unwrap(),
                1,
                "200% 宴会记录不得报字段错误: {r1}"
            );
            assert_eq!(r1["unresolved"].as_i64().unwrap(), 1);
            assert_eq!(
                r1["errors"].as_array().unwrap().len(),
                0,
                "不应有字段错误: {r1}"
            );
            let df_rows: i64 = conn.query_row(
                "SELECT COUNT(*) FROM score_observations WHERE source_kind='divingfish'",
                [],
                |r| r.get(0),
            )?;
            assert_eq!(df_rows, 2, "宴会场记录不应写入 score_observations");

            let r2 = sync_divingfish_scores(&conn, &pid, &body)?;
            assert_eq!(r2["unchanged"].as_i64().unwrap(), 2, "重复同步幂等跳过");
            assert_eq!(r2["new"].as_i64().unwrap(), 0);
            let df_rows2: i64 = conn.query_row(
                "SELECT COUNT(*) FROM score_observations WHERE source_kind='divingfish'",
                [],
                |r| r.get(0),
            )?;
            assert_eq!(df_rows2, 2);

            let backup = export_backup(&conn)?;
            assert!(backup.get("divingfish").is_none());
            Ok(())
        })();
        drop(conn);
        let _ = std::fs::remove_file(&tmp);
        let _ = std::fs::remove_file(tmp.with_extension("db-wal"));
        let _ = std::fs::remove_file(tmp.with_extension("db-shm"));
        result
    }

    #[test]
    fn divingfish_dx_offset_utage_namespace_and_dirty_rows() -> DbResult<()> {
        let tmp = std::env::temp_dir().join(format!("ml-df-off-{}.db", Uuid::new_v4()));
        let conn = open_database(&tmp)?;
        // 非演示档案下 providers 字典已预播种，外键可正常引用
        let pcount: i64 = conn.query_row(
            "SELECT COUNT(*) FROM providers WHERE id IN ('provider_lxns','provider_divingfish')",
            [],
            |r| r.get(0),
        )?;
        assert_eq!(
            pcount, 2,
            "providers 字典表必须在非 demo 打开数据库时预播种"
        );
        let result = (|| -> DbResult<()> {
            let pid = ensure_default_profile(&conn, "local", "偏移测试")?;
            upsert_lxns_catalog(
                &conn,
                &json!({
                    "data": { "songs": [
                        { "id": 30, "title": "ネコ日和。", "artist": "Kai/能登有沙", "version": 10000, "release_date": "2019-12-05",
                          "difficulties": { "standard": [], "dx": [
                            { "type": "dx", "difficulty": 3, "level": "12+", "level_value": 12.7, "version": 10000, "release_date": "2019-12-05" }
                          ], "utage": [] } },
                        { "id": 1422, "title": "　", "artist": "x0o0x_", "version": 24500, "release_date": "2024-06-06",
                          "difficulties": { "standard": [], "dx": [
                            { "type": "dx", "difficulty": 3, "level": "13", "level_value": 13.0, "version": 24500, "release_date": "2024-06-06" }
                          ], "utage": [] } }
                    ] }
                }),
            )?;
            let body = json!({
                "nickname": "tester", "rating": 16000,
                "records": [
                    { "song_id": 10030, "type": "DX", "level_index": 3, "level": "12+", "title": "ネコ日和。", "achievements": 100.5, "dxScore": 2800 },
                    { "song_id": 11422, "type": "DX", "level_index": 3, "level": "13", "title": "　", "achievements": 99.2, "dxScore": 2600 },
                    { "song_id": 100220, "type": "DX", "level_index": 0, "level": "13", "title": "[宴]测试", "achievements": 198.5, "dxScore": 4000 },
                    { "song_id": 11639, "type": "DX", "level_index": 3, "level": "13", "title": "New Song 1639", "achievements": 100.9, "dxScore": 2900 },
                    { "song_id": null, "title": "   ", "type": "SD", "level_index": 2, "level": "10", "achievements": 99.0 },
                    { "song_id": 10030, "type": "DX", "level_index": 3, "level": "12+", "title": "ネコ日和。", "achievements": 100.0, "dxScore": -5 }
                ]
            });
            let r1 = sync_divingfish_scores(&conn, &pid, &body)?;
            assert_eq!(
                r1["new"].as_i64().unwrap(),
                3,
                "两条偏移 DX 与一条未收录普通 DX 入库: {r1}"
            );
            assert_eq!(
                r1["utageExcluded"].as_i64().unwrap(),
                1,
                "无问号但 song_id>=100000 且达成率198.5%的宴会记录应排除: {r1}"
            );
            assert_eq!(
                r1["unresolved"].as_i64().unwrap(),
                1,
                "回填后仍剩 1 条未匹配: {r1}"
            );
            assert_eq!(
                r1["errors"].as_array().unwrap().len(),
                2,
                "缺ID缺标题与负dxScore各报1条字段错误: {r1}"
            );
            let null_bound: i64 = conn.query_row("SELECT COUNT(*) FROM score_observations WHERE source_kind='divingfish' AND chart_id IS NULL", [], |r| r.get(0))?;
            assert_eq!(null_bound, 1);
            let bound_30: i64 = conn.query_row(
                "SELECT COUNT(*) FROM score_observations o JOIN charts c ON c.id=o.chart_id
                 WHERE o.source_kind='divingfish' AND o.external_song_id='10030' AND c.chart_type='DX'",
                [], |r| r.get(0),
            )?;
            assert_eq!(bound_30, 1, "水鱼 10030 必须绑定到 LXNS 30 的 DX 谱面");

            // 补齐 LXNS id=1639 曲库后触发 rebind，剩余未绑定数归零
            upsert_lxns_catalog(
                &conn,
                &json!({
                    "data": { "songs": [
                        { "id": 1639, "title": "New Song 1639", "version": 25000, "release_date": "2025-06-06",
                          "difficulties": { "standard": [], "dx": [
                            { "type": "dx", "difficulty": 3, "level": "13", "level_value": 13.0, "version": 25000, "release_date": "2025-06-06" }
                          ], "utage": [] } }
                    ] }
                }),
            )?;
            let left_null: i64 = conn.query_row("SELECT COUNT(*) FROM score_observations WHERE source_kind='divingfish' AND chart_id IS NULL", [], |r| r.get(0))?;
            assert_eq!(
                left_null, 0,
                "补齐基础 ID 1639 曲库后，水鱼 11639 观察行应通过偏移映射自动回填"
            );
            let r2 = sync_divingfish_scores(&conn, &pid, &body)?;
            assert_eq!(r2["new"].as_i64().unwrap(), 0, "重复同步不重复入库: {r2}");
            assert_eq!(
                r2["unresolved"].as_i64().unwrap(),
                0,
                "回填完成后二次同步未匹配数为 0: {r2}"
            );
            Ok(())
        })();
        drop(conn);
        let _ = std::fs::remove_file(&tmp);
        let _ = std::fs::remove_file(tmp.with_extension("db-wal"));
        let _ = std::fs::remove_file(tmp.with_extension("db-shm"));
        result
    }

    #[test]
    fn manual_import_same_title_multiple_songs_is_not_misbound() -> DbResult<()> {
        let tmp = std::env::temp_dir().join(format!("ml-dup-title-{}.db", Uuid::new_v4()));
        let conn = open_database(&tmp)?;
        let result = (|| -> DbResult<()> {
            let pid = ensure_default_profile(&conn, "local", "同名曲测试")?;
            upsert_lxns_catalog(
                &conn,
                &json!({
                    "data": { "songs": [
                        { "id": 131, "title": "Link", "artist": "ArtistA", "version": 20000, "release_date": "2022-01-01",
                          "difficulties": { "standard": [], "dx": [
                            { "type": "dx", "difficulty": 4, "level": "14", "level_value": 14.0, "version": 20000, "release_date": "2022-01-01" }
                          ], "utage": [] } },
                        { "id": 383, "title": "Link", "artist": "ArtistB", "version": 21000, "release_date": "2023-01-01",
                          "difficulties": { "standard": [], "dx": [
                            { "type": "dx", "difficulty": 4, "level": "14+", "level_value": 14.5, "version": 21000, "release_date": "2023-01-01" }
                          ], "utage": [] } }
                    ] }
                }),
            )?;
            // 无 artist 的同名导入不得 LIMIT 1 绑定到任意一首 LXNS 曲，应隔离为本地待定谱面
            let rec_no_artist = crate::import_export::parse::ScoreInput {
                song_title: "Link".into(),
                artist: None,
                chart_type: Some("DX".into()),
                difficulty_index: Some(4),
                difficulty: None,
                achievement: Some("100.0".into()),
                achievement_1e4: None,
                played_at: None,
                dx_score: None,
                fc: None,
                fs: None,
                source_kind: None,
                external_event_id: Some("row-a".into()),
                rating_reported: None,
            };
            import_records(&conn, &pid, vec![rec_no_artist], "csv")?;
            let ambiguous_is_local: bool = conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM score_observations o JOIN charts c ON c.id=o.chart_id
                 WHERE o.song_title='Link' AND c.origin_version IS NULL)",
                [],
                |r| r.get(0),
            )?;
            assert!(
                ambiguous_is_local,
                "同名两首且无 artist 时不允许强行绑定到其中一首 LXNS 曲"
            );

            // 提供唯一匹配的 artist 时应精确绑到 ArtistB 的谱面
            let rec_b = crate::import_export::parse::ScoreInput {
                song_title: "Link".into(),
                artist: Some("ArtistB".into()),
                chart_type: Some("DX".into()),
                difficulty_index: Some(4),
                difficulty: None,
                achievement: Some("100.2".into()),
                achievement_1e4: None,
                played_at: None,
                dx_score: None,
                fc: None,
                fs: None,
                source_kind: None,
                external_event_id: Some("row-b".into()),
                rating_reported: None,
            };
            import_records(&conn, &pid, vec![rec_b], "csv")?;
            let bound_to_b: bool = conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM score_observations o JOIN charts c ON c.id=o.chart_id
                 JOIN songs s ON s.id=c.song_id
                 WHERE o.external_event_id='row-b' AND s.artist='ArtistB' AND c.origin_version IS NOT NULL)",
                [], |r| r.get(0),
            )?;
            assert!(bound_to_b, "同名但提供唯一 artist 时应绑定到对应歌手的谱面");
            Ok(())
        })();
        drop(conn);
        let _ = std::fs::remove_file(&tmp);
        let _ = std::fs::remove_file(tmp.with_extension("db-wal"));
        let _ = std::fs::remove_file(tmp.with_extension("db-shm"));
        result
    }

    #[test]
    fn divingfish_u3000_rebind_late_catalog_and_idempotency() -> DbResult<()> {
        let tmp = std::env::temp_dir().join(format!("ml-df-reb-{}.db", Uuid::new_v4()));
        let conn = open_database(&tmp)?;
        let result = (|| -> DbResult<()> {
            let pid = ensure_default_profile(&conn, "local", "回填回归")?;
            upsert_lxns_catalog(
                &conn,
                &json!({
                    "data": { "songs": [
                        { "id": 1422, "title": "\u{3000}", "artist": "x0o0x_", "version": 24500, "release_date": "2024-06-06",
                          "difficulties": { "standard": [], "dx": [
                            { "type": "dx", "difficulty": 3, "level": "13", "level_value": 13.0, "version": 24500, "release_date": "2024-06-06" }
                          ], "utage": [] } }
                    ] }
                }),
            )?;
            let body = json!({
                "nickname": "tester", "rating": 15000,
                "records": [
                    { "song_id": 11422, "type": "DX", "level_index": 3, "level": "13", "title": "\u{3000}", "achievements": 100.1, "dxScore": 2700 },
                    { "song_id": 11500, "type": "DX", "level_index": 3, "level": "12+", "title": "Late Song 1500", "achievements": 99.8, "dxScore": 2600 }
                ]
            });
            let r1 = sync_divingfish_scores(&conn, &pid, &body)?;
            assert_eq!(
                r1["unresolved"].as_i64().unwrap(),
                1,
                "仅 11500 暂未在曲库: {r1}"
            );
            let bound1422: i64 = conn.query_row(
                "SELECT COUNT(*) FROM score_observations o JOIN charts c ON c.id=o.chart_id JOIN song_external_ids x ON x.song_id=c.song_id
                 WHERE x.external_id='1422' AND c.chart_type='DX' AND o.chart_id IS NOT NULL", [], |r| r.get(0))?;
            assert_eq!(bound1422, 1, "11422 首次同步即应按偏移绑定 1422");

            // 后补 LXNS 曲库 id=1500 触发 rebind 自动回填并替换占位标题
            upsert_lxns_catalog(
                &conn,
                &json!({
                    "data": { "songs": [
                        { "id": 1422, "title": "\u{3000}", "artist": "x0o0x_", "version": 24500, "release_date": "2024-06-06",
                          "difficulties": { "standard": [], "dx": [
                            { "type": "dx", "difficulty": 3, "level": "13", "level_value": 13.0, "version": 24500, "release_date": "2024-06-06" }
                          ], "utage": [] } },
                        { "id": 1500, "title": "Late Song 1500", "artist": "Tester", "version": 24500, "release_date": "2024-06-06",
                          "difficulties": { "standard": [], "dx": [
                            { "type": "dx", "difficulty": 3, "level": "12+", "level_value": 12.6, "version": 24500, "release_date": "2024-06-06" }
                          ], "utage": [] } }
                    ] }
                }),
            )?;
            let rem: i64 = conn.query_row("SELECT COUNT(*) FROM score_observations WHERE source_kind='divingfish' AND chart_id IS NULL", [], |r| r.get(0))?;
            assert_eq!(rem, 0, "补导曲库后 rebind 应清零剩余未匹配");
            let t1500: String = conn.query_row(
                "SELECT o.song_title FROM score_observations o JOIN charts c ON c.id=o.chart_id JOIN song_external_ids x ON x.song_id=c.song_id
                 WHERE x.external_id='1500'", [], |r| r.get(0))?;
            assert_eq!(t1500, "Late Song 1500", "回填后占位标题应替换为正式曲名");
            let t1422: String = conn.query_row(
                "SELECT o.song_title FROM score_observations o JOIN charts c ON c.id=o.chart_id JOIN song_external_ids x ON x.song_id=c.song_id
                 WHERE x.external_id='1422'", [], |r| r.get(0))?;
            assert!(
                !t1422.trim().is_empty(),
                "全角空格标题曲应保留可读占位显示名而非空白: {t1422:?}"
            );

            let r2 = sync_divingfish_scores(&conn, &pid, &body)?;
            assert_eq!(
                r2["unchanged"].as_i64().unwrap(),
                2,
                "二次同步幂等跳过: {r2}"
            );
            assert_eq!(r2["new"].as_i64().unwrap(), 0);
            assert_eq!(r2["unresolved"].as_i64().unwrap(), 0);
            Ok(())
        })();
        drop(conn);
        let _ = std::fs::remove_file(&tmp);
        let _ = std::fs::remove_file(tmp.with_extension("db-wal"));
        let _ = std::fs::remove_file(tmp.with_extension("db-shm"));
        result
    }

    #[test]
    fn manual_placeholder_with_goal_reimport_after_catalog_binds_official() -> DbResult<()> {
        let tmp = std::env::temp_dir().join(format!("ml-man-orph-{}.db", Uuid::new_v4()));
        let conn = open_database(&tmp)?;
        let result = (|| -> DbResult<()> {
            let pid = ensure_default_profile(&conn, "local", "占位重导")?;
            let mk = |suffix: &str| crate::import_export::parse::ScoreInput {
                song_title: "Orphan Check Song".into(),
                artist: None,
                chart_type: Some("DX".into()),
                difficulty_index: Some(3),
                difficulty: None,
                achievement: Some("100.0".into()),
                achievement_1e4: None,
                played_at: None,
                dx_score: None,
                fc: None,
                fs: None,
                source_kind: Some("manual".into()),
                external_event_id: Some(suffix.to_string()),
                rating_reported: None,
            };
            // 1. 无曲库时导入两次：第二次复用同一占位 P 不报错
            let r1 = import_records(&conn, &pid, vec![mk("a")], "manual")?;
            assert_eq!(r1["inserted"].as_i64(), Some(1), "{r1}");
            assert_eq!(r1["errors"].as_array().unwrap().len(), 0, "{:?}", r1);
            let r2 = import_records(&conn, &pid, vec![mk("b")], "manual")?;
            assert_eq!(r2["inserted"].as_i64(), Some(1), "{r2}");
            assert_eq!(r2["errors"].as_array().unwrap().len(), 0);
            let ph_count_before: i64 = conn.query_row(
                "SELECT COUNT(*) FROM charts WHERE id LIKE 'chart_local_%'",
                [],
                |r| r.get(0),
            )?;
            assert_eq!(ph_count_before, 1, "两次手动导入只应产生 1 个占位谱面");

            // 用练习目标钉住 P，随后补 LXNS 正式曲 R 触发 rebind 迁走分数但保留 P
            let p_id: String = conn.query_row(
                "SELECT id FROM charts WHERE id LIKE 'chart_local_%' LIMIT 1",
                [],
                |r| r.get(0),
            )?;
            conn.execute(
                "INSERT INTO practice_goals(id,profile_id,chart_id,song_title,target_kind,created_at,updated_at)
                 VALUES ('goal_ph_1',?1,?2,'Orphan Check Song','achievement',datetime('now'),datetime('now'))",
                params![pid, p_id],
            )?;
            upsert_lxns_catalog(
                &conn,
                &json!({
                    "data": { "songs": [
                        { "id": 1600, "title": "Orphan Check Song", "artist": "ArtistR", "version": 24500, "release_date": "2024-06-06",
                          "difficulties": { "standard": [], "dx": [
                            { "type": "dx", "difficulty": 3, "level": "12+", "level_value": 12.7, "version": 24500, "release_date": "2024-06-06" }
                          ], "utage": [] } }
                    ] }
                }),
            )?;

            // 2. 再导入 3 次同名曲：必须全部绑定正式 R，0 错误，0 新增 chart_local 孤儿行
            let songs_before: i64 =
                conn.query_row("SELECT COUNT(*) FROM songs", [], |r| r.get(0))?;
            for k in 0..3 {
                let r3 = import_records(&conn, &pid, vec![mk(&format!("c{k}"))], "manual")?;
                assert_eq!(
                    r3["errors"].as_array().unwrap().len(),
                    0,
                    "重导不应报错: {:?}",
                    r3
                );
                assert_eq!(r3["inserted"].as_i64(), Some(1), "应成功插入成绩: {r3}");
            }
            let songs_after: i64 =
                conn.query_row("SELECT COUNT(*) FROM songs", [], |r| r.get(0))?;
            assert_eq!(songs_before, songs_after, "重导不得新增孤儿 songs 行");
            let ph_count_after: i64 = conn.query_row(
                "SELECT COUNT(*) FROM charts WHERE id LIKE 'chart_local_%'",
                [],
                |r| r.get(0),
            )?;
            assert_eq!(ph_count_after, 1, "重导不得新增孤儿占位 charts 行");
            let official_obs: i64 = conn.query_row(
                "SELECT COUNT(*) FROM score_observations o JOIN charts c ON c.id=o.chart_id
                 WHERE c.origin_version IS NOT NULL AND o.song_title='Orphan Check Song'",
                [],
                |r| r.get(0),
            )?;
            assert_eq!(
                official_obs, 5,
                "全部 5 次导入的成绩最终都应挂在正式谱面 R 下"
            );
            Ok(())
        })();
        drop(conn);
        let _ = std::fs::remove_file(&tmp);
        let _ = std::fs::remove_file(tmp.with_extension("db-wal"));
        let _ = std::fs::remove_file(tmp.with_extension("db-shm"));
        result
    }
}

// ---------------- v0.2.0 profile pointer, rating snapshots, aliases, attempts ----------------

pub(crate) fn set_active_profile_id(conn: &Connection, profile_id: &str) -> DbResult<()> {
    conn.execute(
        "INSERT INTO app_state(key,value,updated_at) VALUES (?1,?2,?3)
         ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
        params![ACTIVE_PROFILE_KEY, profile_id, now()],
    )?;
    Ok(())
}

fn active_profile_id_opt(conn: &Connection) -> DbResult<Option<String>> {
    let stored: Option<String> = conn
        .query_row(
            "SELECT value FROM app_state WHERE key=?1",
            params![ACTIVE_PROFILE_KEY],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(pid) = stored {
        if !pid.trim().is_empty() {
            let exists: i64 = conn.query_row(
                "SELECT COUNT(*) FROM profiles WHERE id=?1",
                params![pid],
                |r| r.get(0),
            )?;
            if exists > 0 {
                return Ok(Some(pid));
            }
        }
    }
    let fallback: Option<String> = conn
        .query_row(
            "SELECT id FROM profiles ORDER BY demo ASC, updated_at DESC LIMIT 1",
            [],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(pid) = &fallback {
        set_active_profile_id(conn, pid)?;
    }
    Ok(fallback)
}

pub fn current_profile_id(conn: &Connection) -> DbResult<String> {
    active_profile_id_opt(conn)?.ok_or_else(|| "尚未建立任何档案".into())
}

fn ensure_initial_snapshot(conn: &Connection, profile_id: &str) -> DbResult<()> {
    let count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM rating_snapshots WHERE profile_id=?1",
        params![profile_id],
        |r| r.get(0),
    )?;
    if count == 0 {
        record_rating_snapshot(conn, profile_id, "initial")?;
    }
    Ok(())
}

fn load_score_candidates(conn: &Connection, profile_id: &str) -> DbResult<Vec<ScoreCandidate>> {
    let sql: &str = "SELECT o.id,o.chart_id,o.song_title,o.chart_type,o.difficulty_index,
                    o.achievement_1e4,o.dx_score,o.fc,o.fs,o.rating_reported,o.source_kind,
                    o.played_at,o.observed_at,CASE WHEN o.chart_type='UTAGE' THEN 'excluded' ELSE COALESCE(pcg.b50_group,'unknown') END,cr.constant_x10,cr.level_display
             FROM score_observations o
             LEFT JOIN charts c ON c.id=o.chart_id
             LEFT JOIN profile_chart_groups pcg ON pcg.chart_id=c.id AND pcg.profile_id=?1
             LEFT JOIN chart_revisions cr ON cr.id=COALESCE(c.current_rev,(
                SELECT id FROM chart_revisions WHERE chart_id=c.id ORDER BY created_at DESC LIMIT 1))
             WHERE o.profile_id=?1
             ORDER BY COALESCE(o.played_at,o.observed_at) DESC, o.created_at DESC";
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map(params![profile_id], |r| {
        let group: String = r.get(13)?;
        let score_id: String = r.get(0)?;
        let db_chart_id: Option<String> = r.get(1)?;
        let chart_key = db_chart_id.unwrap_or_else(|| {
            format!(
                "unbound:{}:{}:{}",
                r.get::<_, String>(2).unwrap_or_default(),
                r.get::<_, String>(3).unwrap_or_default(),
                r.get::<_, i64>(4).unwrap_or(0)
            )
        });
        Ok(ScoreCandidate {
            score_id,
            chart_id: chart_key,
            group_kind: group_from_db(&group),
            title: r.get::<_, String>(2)?,
            difficulty_index: r.get::<_, i64>(4)?,
            level_display: r.get::<_, Option<String>>(15)?,
            constant_x10: r.get::<_, Option<i64>>(14)?,
            achievement_1e4: r.get::<_, i64>(5)?,
            fc: r.get::<_, Option<String>>(7)?,
            reported_rating: r.get::<_, Option<i64>>(9)?,
            played_at: r.get::<_, Option<String>>(11)?,
        })
    })?;
    let mut out = Vec::new();
    for c in rows {
        out.push(c?);
    }
    Ok(out)
}

pub fn record_rating_snapshot(conn: &Connection, profile_id: &str, notes: &str) -> DbResult<bool> {
    let tx = conn.unchecked_transaction()?;
    let recorded = record_rating_snapshot_in_tx(&tx, profile_id, notes)?;
    tx.commit()?;
    Ok(recorded)
}

fn record_rating_snapshot_in_tx(
    tx: &rusqlite::Transaction<'_>,
    profile_id: &str,
    notes: &str,
) -> DbResult<bool> {
    let conn: &Connection = tx;
    let ruleset = ruleset_for_profile(conn, profile_id)?;
    let candidates = load_score_candidates(conn, profile_id)?;
    let b50 = select_b50(candidates, &ruleset);
    if b50.eligible_chart_count == 0 {
        return Ok(false);
    }
    let ts = now();
    let last: Option<(i64, i64, i64, String)> = conn
        .query_row(
            "SELECT COALESCE(computed_total,-1),b35_total,b15_total,observed_at FROM rating_snapshots WHERE profile_id=?1 ORDER BY rowid DESC LIMIT 1",
            params![profile_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;
    if let Some((lt, l35, l15, lobs)) = &last {
        let same_second = lobs.len() >= 19 && ts.len() >= 19 && lobs[..19] == ts[..19];
        if *lt == b50.total && *l35 == b50.old_total && *l15 == b50.new_total && same_second {
            return Ok(false);
        }
    }

    let snapshot_id = new_id("rsnap");
    tx.execute(
        "INSERT INTO rating_snapshots(id,profile_id,observed_at,ruleset,b35_total,b15_total,computed_total,coverage,notes,created_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?3)",
        params![
            snapshot_id,
            profile_id,
            ts,
            ruleset.id,
            b50.old_total,
            b50.new_total,
            b50.total,
            b50.coverage,
            notes,
        ],
    )?;
    for (idx, item) in b50.old.iter().enumerate() {
        tx.execute(
            "INSERT INTO b50_items(id,snapshot_id,group_kind,rank_position,chart_id,score_id,rating,achievement_1e4,created_at)
             VALUES (?1,?2,'old',?3,?4,?5,?6,?7,?8)",
            params![new_id("b50it"), snapshot_id, (idx + 1) as i64, item.chart_id, item.score_id, item.rating, item.achievement_1e4, ts],
        )?;
    }
    for (idx, item) in b50.new.iter().enumerate() {
        tx.execute(
            "INSERT INTO b50_items(id,snapshot_id,group_kind,rank_position,chart_id,score_id,rating,achievement_1e4,created_at)
             VALUES (?1,?2,'new',?3,?4,?5,?6,?7,?8)",
            params![new_id("b50it"), snapshot_id, (idx + 1) as i64, item.chart_id, item.score_id, item.rating, item.achievement_1e4, ts],
        )?;
    }
    Ok(true)
}

pub fn switch_profile(conn: &Connection, profile_id: &str) -> DbResult<Value> {
    let pid = profile_id.trim();
    let exists: i64 = conn.query_row(
        "SELECT COUNT(*) FROM profiles WHERE id=?1",
        params![pid],
        |r| r.get(0),
    )?;
    if exists == 0 {
        return Err("要切换的档案不存在".into());
    }
    set_active_profile_id(conn, pid)?;
    ensure_profile_groups(conn, pid)?;
    recompute_groups_for_profile(conn, pid)?;
    bundle(conn)
}

pub fn create_profile(
    conn: &Connection,
    display_name: &str,
    server: Option<&str>,
) -> DbResult<Value> {
    let name = display_name.trim();
    if name.is_empty() {
        return Err("档案昵称不能为空".into());
    }
    if name.chars().count() > 64 {
        return Err("档案昵称不能超过 64 个字符".into());
    }
    let srv = server
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("CN")
        .to_uppercase();
    if !matches!(srv.as_str(), "CN" | "JP" | "INTL") {
        return Err("服务器 / 地区仅支持 CN、JP 或 INTL".into());
    }
    let id = new_id("profile");
    let ts = now();
    conn.execute(
        "INSERT INTO profiles(id,display_name,server,demo,created_at,updated_at) VALUES (?1,?2,?3,0,?4,?4)",
        params![id, name, srv, ts],
    )?;
    conn.execute(
        "INSERT INTO app_settings(profile_id,theme,server,game_version,game_version_id,ruleset,rating_source_preference,updated_at)
         VALUES (?1,'dark',?2,'舞萌DX 2027',26000,'auto','reported_first',?3)",
        params![id, srv, ts],
    )?;
    set_active_profile_id(conn, &id)?;
    ensure_profile_groups(conn, &id)?;
    recompute_groups_for_profile(conn, &id)?;
    bundle(conn)
}

pub fn import_lxns_aliases(conn: &Connection, body: &Value) -> DbResult<Value> {
    let root = extract_data(body).unwrap_or(body);
    let list_val = root
        .get("aliases")
        .or_else(|| body.get("aliases"))
        .unwrap_or(root);
    if !list_val.is_array() && !list_val.is_object() {
        return Err("别名 JSON 格式不正确：应为 {\"aliases\":[{\"song_id\":数字,\"aliases\":[\"别名\"]}]} 或别名对象数组".into());
    }

    let mut entries: Vec<(String, Vec<String>)> = Vec::new();
    if let Some(arr) = list_val.as_array() {
        for item in arr {
            if let Some(obj) = item.as_object() {
                let raw_sid = obj
                    .get("song_id")
                    .or_else(|| obj.get("songId"))
                    .or_else(|| obj.get("id"));
                let sid = match raw_sid {
                    Some(Value::Number(n)) => Some(n.to_string()),
                    Some(Value::String(s)) if !s.trim().is_empty() => Some(s.trim().to_string()),
                    _ => None,
                };
                let mut names: Vec<String> = Vec::new();
                if let Some(aliases) = obj.get("aliases").and_then(Value::as_array) {
                    for a in aliases {
                        if let Some(s) = a.as_str() {
                            names.push(s.to_string());
                        }
                    }
                } else if let Some(s) = obj.get("alias").and_then(Value::as_str) {
                    names.push(s.to_string());
                }
                if let Some(ext) = sid {
                    entries.push((ext, names));
                }
            }
        }
    } else if let Some(obj) = list_val.as_object() {
        for (k, v) in obj {
            if let Some(arr) = v.as_array() {
                let names: Vec<String> = arr
                    .iter()
                    .filter_map(|x| x.as_str().map(str::to_string))
                    .collect();
                entries.push((k.trim().to_string(), names));
            }
        }
    }

    let mut song_map: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    {
        let mut st = conn
            .prepare("SELECT external_id, song_id FROM song_external_ids WHERE provider='lxns'")?;
        let rows = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
        for r in rows.flatten() {
            song_map.insert(r.0, r.1);
        }
    }

    let ts = now();
    let tx = conn.unchecked_transaction()?;
    let mut inserted: usize = 0;
    let mut skipped: usize = 0;
    let mut duplicates: usize = 0;
    for (ext_id, names) in &entries {
        let local_song = song_map.get(ext_id);
        for name in names {
            let clean = name.trim();
            if clean.is_empty() || clean.chars().count() > 200 {
                skipped += 1;
                continue;
            }
            let norm = title_key(clean);
            if norm.is_empty() {
                skipped += 1;
                continue;
            }
            match local_song {
                Some(sid) => {
                    let changed = tx.execute(
                        "INSERT OR IGNORE INTO aliases(provider,song_id,alias,normalized_alias,created_at)
                         VALUES ('lxns',?1,?2,?3,?4)",
                        params![sid, clean, norm, ts],
                    )?;
                    if changed > 0 {
                        inserted += changed;
                    } else {
                        duplicates += 1;
                    }
                }
                None => {
                    skipped += 1;
                }
            }
        }
    }
    tx.commit()?;
    Ok(json!({
        "inserted": inserted,
        "skipped": skipped,
        "duplicates": duplicates,
        "matchedSongs": song_map.len(),
    }))
}

pub fn record_attempt(conn: &Connection, profile_id: &str, input: &Value) -> DbResult<Value> {
    if !input.is_object() {
        return Err("attempt 必须为 JSON 对象".into());
    }
    let chart_id = input
        .get("chartId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("缺少 chartId")?;
    let chart_info: Option<(String, String, i64)> = conn
        .query_row(
            "SELECT s.title, c.chart_type, c.difficulty_index FROM charts c JOIN songs s ON s.id=c.song_id WHERE c.id=?1",
            params![chart_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let (song_title, chart_type, difficulty_index) =
        chart_info.ok_or("所选谱面在当前曲库中不存在")?;

    let achievement: i64 = input
        .get("achievement1e4")
        .and_then(Value::as_i64)
        .ok_or("achievement1e4 必须为整数（例如 100.0000% 传 1000000）")?;
    if !(0..=1_010_000).contains(&achievement) {
        return Err(format!("achievement1e4 超出 0..=1010000 范围: {achievement}").into());
    }
    let opt_i64 = |key: &str| -> DbResult<Option<i64>> {
        match input.get(key) {
            None | Some(Value::Null) => Ok(None),
            Some(v) => {
                let n = v.as_i64().ok_or_else(|| format!("{key} 必须为整数"))?;
                if n < 0 {
                    return Err(format!("{key} 不能为负数").into());
                }
                Ok(Some(n))
            }
        }
    };
    let dx_score = opt_i64("dxScore")?;
    let fc = input
        .get("fc")
        .and_then(Value::as_str)
        .and_then(|s| normalize_fc(Some(s)));
    let fs = input
        .get("fs")
        .and_then(Value::as_str)
        .and_then(|s| normalize_fs(Some(s)));
    let played_at = input
        .get("playedAt")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    // Validate judgment buckets before writing anything. Missing fields stay None -> SQL NULL (never 0).
    let mut buckets: Vec<(String, [Option<i64>; 7])> = Vec::new();
    if let Some(jud) = input.get("judgments") {
        if !jud.is_null() {
            let obj = jud.as_object().ok_or("judgments 必须为对象或 null")?;
            for (nt, val) in obj {
                if val.is_null() {
                    continue;
                }
                if !matches!(nt.as_str(), "tap" | "hold" | "slide" | "touch" | "break") {
                    return Err(format!("不支持的判定 note_type: {nt}").into());
                }
                if !val.is_object() {
                    return Err(format!("判定桶 {nt} 必须为对象").into());
                }
                let fields = [
                    "criticalPerfect",
                    "perfect",
                    "great",
                    "good",
                    "miss",
                    "fast",
                    "late",
                ];
                let mut nums: [Option<i64>; 7] = [None; 7];
                for (i, fk) in fields.iter().enumerate() {
                    match val.get(fk) {
                        None | Some(Value::Null) => nums[i] = None,
                        Some(v) => {
                            let n = v.as_i64().ok_or_else(|| format!("{nt}.{fk} 必须为整数"))?;
                            if n < 0 {
                                return Err(format!("{nt}.{fk} 不能为负数").into());
                            }
                            nums[i] = Some(n);
                        }
                    }
                }
                buckets.push((nt.clone(), nums));
            }
        }
    }

    // Only keep basename of screenshot filename; never persist local full paths.
    let image_basename: Option<String> = input
        .get("evidenceImageName")
        .and_then(Value::as_str)
        .and_then(|raw| {
            let name = raw.rsplit(['/', '\\']).next().unwrap_or("").trim();
            if name.is_empty() {
                None
            } else {
                Some(name.chars().take(180).collect())
            }
        });
    let mut note_text = input
        .get("notes")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    if let Some(img) = &image_basename {
        let tag = format!("对照截图文件：{img}");
        note_text = Some(match note_text {
            Some(n) => format!("{n}（{tag}）"),
            None => tag,
        });
    }

    let best: Option<i64> = conn.query_row(
        "SELECT MAX(achievement_1e4) FROM score_observations WHERE profile_id=?1 AND chart_id=?2",
        params![profile_id, chart_id],
        |r| r.get(0),
    )?;
    let update_best = best.map_or(true, |b| achievement > b);

    let ts = now();
    let attempt_id = new_id("attempt");
    let session_id = new_id("session");
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "INSERT INTO play_sessions(id,profile_id,started_at,ended_at,source_kind,notes,created_at)
         VALUES (?1,?2,?3,?3,'manual',?4,?3)",
        params![session_id, profile_id, ts, note_text],
    )?;
    tx.execute(
        "INSERT INTO play_attempts(id,session_id,profile_id,chart_id,achievement_1e4,dx_score,played_at,evidence_id,notes,created_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,NULL,?8,?9)",
        params![attempt_id, session_id, profile_id, chart_id, achievement, dx_score, played_at.clone().unwrap_or_else(|| ts.clone()), note_text, ts],
    )?;
    for (nt, nums) in &buckets {
        tx.execute(
            "INSERT INTO judgments(attempt_id,note_type,critical_perfect,perfect,great,good,miss,fast,late,confidence,evidence_type,created_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,'manual','manual',?10)",
            params![
                attempt_id, nt, nums[0], nums[1], nums[2], nums[3], nums[4], nums[5], nums[6], ts
            ],
        )?;
    }
    if update_best {
        let score_id = new_id("score");
        let source_hash = sha256_hex(&format!("manual_attempt|{profile_id}|{attempt_id}"));
        tx.execute(
            "INSERT INTO score_observations(id,profile_id,chart_id,song_title,chart_type,difficulty_index,observed_at,played_at,achievement_1e4,dx_score,fc,fs,source_kind,source_hash,created_at,updated_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,'manual',?13,?7,?7)",
            params![
                score_id, profile_id, chart_id, song_title, chart_type, difficulty_index,
                ts, played_at.clone().unwrap_or_else(|| ts.clone()), achievement, dx_score, fc, fs, source_hash
            ],
        )?;
    }
    tx.commit()?;
    record_rating_snapshot(conn, profile_id, "record_attempt")?;
    bundle(conn)
}

#[cfg(test)]
mod v020_tests {
    use super::*;
    use std::path::PathBuf;

    fn temp_db_path(tag: &str) -> PathBuf {
        std::env::temp_dir().join(format!("ml-v020-{tag}-{}.db", Uuid::new_v4()))
    }

    fn cleanup_db(path: &Path) {
        for ext in ["", "-wal", "-shm"] {
            let p = format!("{}{}", path.display(), ext);
            let _ = std::fs::remove_file(p);
        }
    }

    fn seed_one_lxns_song(conn: &Connection) -> DbResult<()> {
        upsert_lxns_catalog(
            conn,
            &json!({
                "data": { "songs": [
                    { "id": 1001, "title": "群青", "artist": "YOASOBI", "version": 24500, "release_date": "2024-06-06",
                      "difficulties": { "standard": [], "dx": [
                        { "type": "dx", "difficulty": 3, "level": "12+", "level_value": 12.7, "version": 24500, "release_date": "2024-06-06" }
                      ], "utage": [] } },
                    { "id": 2222, "title": "Test No Alias Song", "version": 25500, "release_date": "2025-06-06",
                      "difficulties": { "standard": [], "dx": [
                        { "type": "dx", "difficulty": 3, "level": "13", "level_value": 13.0, "version": 25500, "release_date": "2025-06-06" }
                      ], "utage": [] } }
                ] }
            }),
        )?;
        Ok(())
    }

    #[test]
    fn snapshot_persisted_after_import_and_returned_in_bundle() -> DbResult<()> {
        let p = temp_db_path("snap");
        let conn = open_database(&p)?;
        let r = (|| -> DbResult<()> {
            let pid = ensure_default_profile(&conn, "local", "快照测试")?;
            seed_one_lxns_song(&conn)?;
            let before: i64 = conn.query_row(
                "SELECT COUNT(*) FROM rating_snapshots WHERE profile_id=?1",
                params![pid],
                |r| r.get(0),
            )?;
            assert_eq!(before, 0, "empty profile must not write fake snapshots");
            let report = import_values(
                &conn,
                &pid,
                vec![json!({
                    "song_title": "群青", "chart_type": "DX", "difficulty_index": 3,
                    "achievement": "100.5000", "played_at": "2026-12-20T20:00:00+08:00"
                })],
                "json",
            )?;
            assert_eq!(report["inserted"].as_u64(), Some(1));
            let after: i64 = conn.query_row(
                "SELECT COUNT(*) FROM rating_snapshots WHERE profile_id=?1",
                params![pid],
                |r| r.get(0),
            )?;
            assert_eq!(after, 1);
            let b = bundle(&conn)?;
            let hist = b["ratingHistory"].as_array().unwrap();
            assert_eq!(hist.len(), 1);
            assert_eq!(
                hist[0]["total"].as_i64().unwrap(),
                b["b50"]["total"].as_i64().unwrap()
            );
            assert!(b["activeProfileId"].as_str().is_some());
            assert!(b["profiles"].as_array().unwrap().len() >= 1);
            Ok(())
        })();
        cleanup_db(&p);
        r
    }

    #[test]
    fn record_attempt_missing_fields_stay_null_and_higher_score_updates_best() -> DbResult<()> {
        let p = temp_db_path("attempt");
        let conn = open_database(&p)?;
        let r = (|| -> DbResult<()> {
            let pid = ensure_default_profile(&conn, "local", "录入测试")?;
            seed_one_lxns_song(&conn)?;
            let chart_id: String =
                conn.query_row("SELECT id FROM charts LIMIT 1", [], |r| r.get(0))?;
            let b1 = record_attempt(
                &conn,
                &pid,
                &json!({
                    "chartId": chart_id, "achievement1e4": 1_002_500, "dxScore": 3100, "fc": "FC",
                    "notes": "只填了部分判定",
                    "judgments": { "tap": { "perfect": 400, "miss": 0, "late": 2 }, "hold": { "criticalPerfect": 40 } },
                    "evidenceImageName": "C:\\Users\\test\\Pictures\\result1.png"
                }),
            )?;
            assert!(b1["scores"]
                .as_array()
                .unwrap()
                .iter()
                .any(|s| s["achievement1e4"] == 1_002_500));
            let tap_nulls: (Option<i64>, Option<i64>, Option<i64>, Option<i64>) = conn.query_row(
                "SELECT perfect, miss, fast, great FROM judgments WHERE note_type='tap'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )?;
            assert_eq!(
                tap_nulls,
                (Some(400), Some(0), None, None),
                "未填的 fast/great 必须存 NULL，0 是用户明确填的合法值"
            );
            let hold_row: (Option<i64>, Option<i64>) = conn.query_row(
                "SELECT critical_perfect, perfect FROM judgments WHERE note_type='hold'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            assert_eq!(hold_row, (Some(40), None));
            let jud_total: i64 =
                conn.query_row("SELECT COUNT(*) FROM judgments", [], |r| r.get(0))?;
            assert_eq!(jud_total, 2, "只插入明确提供的判定桶");
            let note_txt: String =
                conn.query_row("SELECT notes FROM play_attempts", [], |r| r.get(0))?;
            assert!(
                note_txt.contains("result1.png") && !note_txt.contains("C:\\Users"),
                "只存文件名不存本机路径"
            );
            let s_count: i64 = conn.query_row(
                "SELECT COUNT(*) FROM score_observations WHERE achievement_1e4=1002500",
                [],
                |r| r.get(0),
            )?;
            assert_eq!(s_count, 1);

            // lower score does not update best observation
            record_attempt(
                &conn,
                &pid,
                &json!({ "chartId": chart_id, "achievement1e4": 990_000 }),
            )?;
            let best_now: i64 = conn.query_row(
                "SELECT MAX(achievement_1e4) FROM score_observations WHERE chart_id=?1",
                params![chart_id],
                |r| r.get(0),
            )?;
            assert_eq!(best_now, 1_002_500);
            let attempts_count: i64 =
                conn.query_row("SELECT COUNT(*) FROM play_attempts", [], |r| r.get(0))?;
            assert_eq!(attempts_count, 2);
            // out of range rejects and rolls back
            assert!(record_attempt(
                &conn,
                &pid,
                &json!({ "chartId": chart_id, "achievement1e4": 1_050_000 })
            )
            .is_err());
            assert!(record_attempt(&conn, &pid, &json!({ "chartId": chart_id, "achievement1e4": 1_001_000, "judgments": { "bad_type": {} } })).is_err());
            let after_reject: i64 =
                conn.query_row("SELECT COUNT(*) FROM play_attempts", [], |r| r.get(0))?;
            assert_eq!(after_reject, 2, "非法参数必须整体回滚不留脏记录");
            let js = judgment_summary(&conn, &pid)?;
            assert_eq!(js["totalAttempts"].as_i64(), Some(2));
            assert_eq!(js["noteTypes"][0]["perfect"].as_i64(), Some(400));
            assert_eq!(
                js["noteTypes"][0]["fast"],
                Value::Null,
                "全桶未填 fast 时聚合值必须为 null 而非 0"
            );
            Ok(())
        })();
        cleanup_db(&p);
        r
    }

    #[test]
    fn profile_switch_create_and_clear_demo_persist_active_pointer() -> DbResult<()> {
        let p = temp_db_path("profile");
        let conn = open_database(&p)?;
        let r = (|| -> DbResult<()> {
            let p1 = ensure_default_profile(&conn, "local", "主档案")?;
            seed_one_lxns_song(&conn)?;
            import_values(
                &conn,
                &p1,
                vec![
                    json!({ "song_title": "群青", "chart_type": "DX", "difficulty_index": 3, "achievement": "100.0" }),
                ],
                "json",
            )?;
            assert_eq!(current_profile_id(&conn)?, p1);
            let demo_b = ensure_default_profile(&conn, "demo", "演示")?;
            assert_eq!(demo_b, "profile_demo");
            assert_eq!(
                current_profile_id(&conn)?,
                "profile_demo",
                "进入演示档案后持久化指针必须指向演示档案"
            );
            let b_demo = bundle(&conn)?;
            assert_eq!(b_demo["activeProfileId"], "profile_demo");
            assert!(b_demo["profile"]["demo"].as_bool().unwrap());
            let demo_score_count = b_demo["scores"].as_array().unwrap().len();
            assert_eq!(demo_score_count, 50);
            assert_eq!(b_demo["b50"]["old"].as_array().unwrap().len(), 35);
            assert_eq!(b_demo["b50"]["new"].as_array().unwrap().len(), 15);

            let b_new = create_profile(&conn, "小号档案", Some("JP"))?;
            let pid2 = b_new["activeProfileId"].as_str().unwrap().to_string();
            assert_ne!(pid2, p1);
            assert_ne!(pid2, "profile_demo");
            assert_eq!(
                b_new["scores"].as_array().unwrap().len(),
                0,
                "新建档案必须相互隔离"
            );
            assert_eq!(b_new["profile"]["server"], "JP");
            assert_eq!(current_profile_id(&conn)?, pid2);

            let b_back = switch_profile(&conn, &p1)?;
            assert_eq!(b_back["activeProfileId"], p1.as_str());
            assert!(b_back["scores"].as_array().unwrap().len() == 1);
            switch_profile(&conn, "profile_demo")?;
            clear_demo(&conn)?;
            let active_after_clear = current_profile_id(&conn)?;
            assert_ne!(
                active_after_clear, "profile_demo",
                "清除演示后不能停留在已删除档案"
            );
            assert_eq!(bundle(&conn)?["profile"]["demo"].as_bool(), Some(false));
            Ok(())
        })();
        cleanup_db(&p);
        r
    }

    #[test]
    fn lxns_live_aliases_map_to_local_song_id_and_idempotent() -> DbResult<()> {
        let p = temp_db_path("alias");
        let conn = open_database(&p)?;
        let r = (|| -> DbResult<()> {
            let _pid = ensure_default_profile(&conn, "local", "别名测试")?;
            seed_one_lxns_song(&conn)?;
            // 1001 is NOT in our catalog -> skipped; real fixture has song_id 1001? Use live fixture and verify schema + skip count, plus custom fixture for 1001 mapping.
            let live: Value =
                serde_json::from_str(include_str!("../tests/fixtures/lxns-alias-live.json"))
                    .unwrap();
            assert!(live["aliases"].is_array());
            let r_live = import_lxns_aliases(&conn, &live)?;
            assert!(r_live["inserted"].as_u64().is_some());
            let b_live = bundle(&conn)?;
            let total_mapped_aliases: usize = b_live["charts"]
                .as_array()
                .unwrap()
                .iter()
                .filter_map(|c| c["aliases"].as_array())
                .map(|a| a.len())
                .sum();
            assert_eq!(
                total_mapped_aliases as u64,
                r_live["inserted"].as_u64().unwrap()
            );

            let payload = json!({ "aliases": [
                { "song_id": 1001, "aliases": ["群青", "yoasobi群青", "  群青  "] },
                { "song_id": 999999, "aliases": ["不在本地曲库的别名"] }
            ] });
            let r1 = import_lxns_aliases(&conn, &payload)?;
            // 2 unique for 1001 (third dedup normalized), 1 skipped for unknown 999999
            assert_eq!(r1["inserted"].as_u64(), Some(2), "actual inserted: {r1}");
            assert_eq!(r1["skipped"].as_u64(), Some(1), "actual skipped: {r1}");
            let r2 = import_lxns_aliases(&conn, &payload)?;
            assert_eq!(r2["inserted"].as_u64(), Some(0), "重复导入必须幂等");
            let b = bundle(&conn)?;
            let target = b["charts"]
                .as_array()
                .unwrap()
                .iter()
                .find(|c| c["title"] == "群青")
                .unwrap();
            let arr = target["aliases"].as_array().unwrap();
            assert!(arr.contains(&json!("群青")) && arr.contains(&json!("yoasobi群青")));
            let local_song_id = target["songId"].as_str().unwrap().to_string();
            let db_song_id: String = conn.query_row(
                "SELECT song_id FROM aliases WHERE alias='yoasobi群青'",
                [],
                |r| r.get(0),
            )?;
            assert_eq!(
                db_song_id, local_song_id,
                "aliases.song_id 必须存本地 songs.id 而非外部数字 ID"
            );
            Ok(())
        })();
        cleanup_db(&p);
        r
    }
}

pub fn judgment_summary(conn: &Connection, profile_id: &str) -> DbResult<Value> {
    let total_attempts: i64 = conn.query_row(
        "SELECT COUNT(*) FROM play_attempts WHERE profile_id=?1",
        params![profile_id],
        |r| r.get(0),
    )?;
    let mut note_types = Vec::new();
    for nt in ["tap", "hold", "slide", "touch", "break"] {
        let row: Value = conn
            .query_row(
                "SELECT COUNT(*), SUM(j.critical_perfect), SUM(j.perfect), SUM(j.great), SUM(j.good), SUM(j.miss), SUM(j.fast), SUM(j.late)
                 FROM judgments j JOIN play_attempts a ON a.id=j.attempt_id
                 WHERE a.profile_id=?1 AND j.note_type=?2",
                params![profile_id, nt],
                |r| {
                    Ok(json!({
                        "noteType": nt,
                        "count": r.get::<_, i64>(0)?,
                        "criticalPerfect": r.get::<_, Option<i64>>(1)?,
                        "perfect": r.get::<_, Option<i64>>(2)?,
                        "great": r.get::<_, Option<i64>>(3)?,
                        "good": r.get::<_, Option<i64>>(4)?,
                        "miss": r.get::<_, Option<i64>>(5)?,
                        "fast": r.get::<_, Option<i64>>(6)?,
                        "late": r.get::<_, Option<i64>>(7)?,
                    }))
                },
            )?;
        note_types.push(row);
    }
    Ok(json!({ "totalAttempts": total_attempts, "noteTypes": note_types }))
}
