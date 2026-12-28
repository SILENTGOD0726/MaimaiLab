#!/usr/bin/env bash
# 在不安装 Tauri/GTK 桌面系统依赖的情况下，编译并测试可移植的 Rust 领域、解析和 SQLite 数据层。
set -euo pipefail

if [ -f "$HOME/.cargo/env" ]; then
  # shellcheck disable=SC1090
  source "$HOME/.cargo/env"
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="$(mktemp -d /tmp/maimai-core-check.XXXXXX)"
trap 'rm -rf "$WORK"' EXIT

mkdir -p "$WORK/src" "$WORK/tests"

cat > "$WORK/Cargo.toml" <<'EOF'
[package]
name = "maimai-core-check"
version = "0.0.0"
edition = "2021"

[lib]
path = "src/lib.rs"

[dependencies]
serde = { version = "1", features = ["derive"] }
serde_json = "1"
rusqlite = { version = "0.32", features = ["bundled", "chrono"] }
chrono = { version = "0.4", features = ["serde"] }
reqwest = { version = "0.12", default-features = false, features = ["rustls-tls", "json"] }
sha2 = "0.10"
hex = "0.4"
uuid = { version = "1", features = ["v4", "serde"] }
EOF

cat > "$WORK/src/lib.rs" <<EOF
pub mod domain {
    #[path = "$ROOT/src-tauri/src/domain/rating.rs"]
    pub mod rating;
}

pub mod import_export {
    pub mod parse {
        #[path = "$ROOT/src-tauri/src/import_export/parse.rs"]
        pub mod inner;
        pub use inner::*;
    }
}

pub mod providers {
    #[path = "$ROOT/src-tauri/src/providers/mod.rs"]
    pub mod inner;
    pub use inner::*;
}

pub mod db {
    #[path = "$ROOT/src-tauri/src/db.rs"]
    pub mod inner;
    pub use inner::*;
}
EOF

cat > "$WORK/tests/db_flow.rs" <<'EOF'
use maimai_core_check::db::*;
use maimai_core_check::import_export::parse::ScoreInput;
use rusqlite::Connection;
use serde_json::{json, Value};

fn temp_db(tag: &str) -> (std::path::PathBuf, Connection) {
    let path = std::env::temp_dir().join(format!("maimailab-{tag}-{}-{}.db", std::process::id(), uuid::Uuid::new_v4()));
    let conn = open_database(&path).unwrap();
    (path, conn)
}

fn sample_catalog() -> Value {
    json!({
        "songs": [
            {
                "id": 101, "title": "Alpha Song", "artist": "Artist A", "genre": "Game", "bpm": 180,
                "version": 26000, "release_date": "2026-12-16", "disabled": false,
                "difficulties": {
                    "dx": [{"type":"dx","difficulty":3,"level":"14+","level_value":14.5,"version":25506,"release_date":"2026-12-16","note_designer":"A","notes":{"total":900,"tap":500}}]
                }
            },
            {
                "id": 102, "title": "Legacy ReMaster", "artist": "Artist B", "version": 25000, "release_date": "2025-07-01",
                "difficulties": {
                    "standard": [
                        {"type":"standard","difficulty":3,"level":"13+","level_value":13.6,"version":25000},
                        {"type":"standard","difficulty":4,"level":"14","level_value":14.0,"version":25506,"release_date":"2026-10-01"}
                    ]
                }
            },
            {
                "id": 103, "title": "Disabled Song", "version": 26000, "disabled": true,
                "difficulties": {"dx": [{"type":"dx","difficulty":3,"level":"14+","level_value":14.7,"version":26000}]}
            },
            {
                "id": 104, "title": "Locked Song", "version": 25500, "disabled": false,
                "difficulties": {"dx": [{"type":"dx","difficulty":3,"level":"14","level_value":14.2,"version":25500,"locked":true}]}
            },
            {
                "id": 777, "title": "Late Bind Song", "version": 25500,
                "difficulties": {"standard": [{"type":"standard","difficulty":4,"level":"13+","level_value":13.8,"version":25500}]}
            }
        ]
    })
}

#[test]
fn demo_import_duplicate_goal_and_settings_flow() {
    let (path, conn) = temp_db("basic");
    let profile = seed_demo(&conn).unwrap();
    let initial = bundle(&conn).unwrap();
    assert_eq!(initial["scores"].as_array().unwrap().len(), 50);
    assert_eq!(initial["b50"]["old"].as_array().unwrap().len(), 35);
    assert_eq!(initial["b50"]["new"].as_array().unwrap().len(), 15);

    let input: ScoreInput = serde_json::from_value(json!({
        "song_title": "CI Test Song", "chart_type": "DX", "difficulty_index": 3,
        "achievement": "100.5000", "played_at": "2026-12-28T20:00:00+08:00", "fc": "app"
    })).unwrap();
    let report = import_records(&conn, &profile, vec![input.clone()], "csv").unwrap();
    assert_eq!(report["inserted"], 1, "report={report}");
    assert_eq!(report["unresolvedCharts"], 1);
    let duplicate = import_records(&conn, &profile, vec![input], "csv").unwrap();
    assert_eq!(duplicate["duplicates"], 1);

    let goal = add_goal(&conn, &profile, json!({"title": "CI goal", "notes": "keep me"})).unwrap();
    update_goal(&conn, goal["id"].as_str().unwrap(), json!({"status": "done"})).unwrap();
    let settings = update_settings(&conn, &profile, json!({"theme": "light", "allowRemoteCatalog": false})).unwrap();
    assert_eq!(settings["settings"]["theme"], "light");
    assert_eq!(settings["settings"]["allowRemoteCatalog"], false);
    drop(conn);
    let _ = std::fs::remove_file(path);
}

#[test]
fn database_reopens_repeatedly_without_replaying_migrations() {
    let path = std::env::temp_dir().join(format!("maimailab-reopen-{}.db", uuid::Uuid::new_v4()));
    for round in 0..4 {
        let conn = open_database(&path).unwrap();
        if round == 0 {
            let pid = ensure_default_profile(&conn, "empty", "持久化玩家").unwrap();
            update_settings(&conn, &pid, json!({"server":"JP", "gameVersionId":25500})).unwrap();
            import_values(&conn, &pid, vec![json!({"title":"持久曲","chartType":"DX","difficultyIndex":3,"achievement1e4":1010000})], "manual").unwrap();
        }
        let data = bundle(&conn).unwrap();
        assert_eq!(data["profile"]["displayName"], "持久化玩家");
        assert_eq!(data["scores"].as_array().unwrap().len(), 1);
        assert_eq!(data["settings"]["server"], "JP");
        assert_eq!(data["settings"]["gameVersionId"], 25500);
        let migrations: i64 = conn.query_row("SELECT COUNT(*) FROM schema_migrations", [], |r| r.get(0)).unwrap();
        assert_eq!(migrations, 2);
    }
    let _ = std::fs::remove_file(path);
}

#[test]
fn row_level_import_handles_type_errors_and_aliases_without_silent_loss() {
    let (path, conn) = temp_db("rowlevel");
    let pid = ensure_default_profile(&conn, "empty", "导入测试").unwrap();
    let values = vec![
        json!({"title":"Camel A","chartType":"DX","difficultyIndex":3,"achievement1e4":995000,"dxScore":1200,"fc":"AP","playedAt":"2026-12-01T10:00:00Z"}),
        json!({"title":"Bad DX","chartType":"DX","difficultyIndex":3,"achievement":"99.5","dxScore":"1200"}),
        json!({"title":"Missing Achievement","chartType":"DX","difficultyIndex":3}),
        json!({"title":"Bad Diff","chartType":"DX","difficultyIndex":99,"achievement":"99"}),
    ];
    let report = import_values(&conn, &pid, values, "json").unwrap();
    assert_eq!(report["inserted"], 1, "{report}");
    assert_eq!(report["errors"].as_array().unwrap().len(), 3, "{report}");
    let row: (String, i64, String) = conn.query_row("SELECT achievement_1e4, dx_score, fc FROM score_observations LIMIT 1", [], |r| Ok((r.get::<_,i64>(0)?.to_string(), r.get(1)?, r.get::<_,Option<String>>(2)?.unwrap_or_default()))).unwrap();
    assert_eq!(row.1, 1200);
    assert_eq!(row.2, "AP");
    drop(conn);
    let _ = std::fs::remove_file(path);
}

#[test]
fn backup_roundtrip_anonymize_legacy_and_atomic_rollback() {
    let (path, conn) = temp_db("backup");
    let pid = ensure_default_profile(&conn, "empty", "原名玩家").unwrap();
    update_settings(&conn, &pid, json!({"anonymizeExports": false, "gameVersionId": 25500, "gameVersion": "舞萌DX 2026", "server": "JP"})).unwrap();
    import_values(&conn, &pid, vec![json!({"song_title":"备份曲","chart_type":"DX","difficulty_index":4,"achievement":"100.1234","played_at":"2026-12-20T08:00:00Z","dx_score":1670,"fc":"app","fs":"fsdp","rating_reported":320})], "csv").unwrap();
    add_goal(&conn, &pid, json!({"title":"目标A","targetKind":"achievement","targetAchievement1e4":1005000,"notes":"练稳定性"})).unwrap();
    let before = bundle(&conn).unwrap();

    let backup = export_backup(&conn).unwrap();
    assert_eq!(backup["format"], "maimai-lab-backup");
    assert_eq!(backup["profile"]["displayName"], "原名玩家");
    assert_eq!(backup["scores"][0]["fc"], "AP+");

    // Non-destructive same-profile restore deduplicates; restore after clearing observations re-inserts.
    let dup = restore_scores(&conn, &pid, backup.clone()).unwrap();
    assert_eq!(dup["inserted"], 0);
    assert_eq!(dup["duplicates"], 1);
    conn.execute("DELETE FROM score_observations WHERE profile_id=?1", rusqlite::params![pid]).unwrap();
    conn.execute("DELETE FROM practice_goals WHERE profile_id=?1", rusqlite::params![pid]).unwrap();
    let restored = restore_scores(&conn, &pid, backup.clone()).unwrap();
    assert_eq!(restored["inserted"], 1, "{restored}");
    assert_eq!(restored["restoredGoals"], 1);
    let after = bundle(&conn).unwrap();
    assert_eq!(after["scores"][0]["achievement1e4"], 1001234);
    assert_eq!(after["scores"][0]["fc"], "AP+");
    assert_eq!(after["scores"][0]["fs"], "FDX+");
    assert_eq!(after["scores"][0]["reportedRating"], 320);
    assert_eq!(after["settings"]["server"], "JP");
    assert_eq!(after["settings"]["gameVersion"], "舞萌DX 2026");

    // Anonymize switch prevents nickname leak without mutating local profile.
    update_settings(&conn, &pid, json!({"anonymizeExports": true})).unwrap();
    let anon = export_backup(&conn).unwrap();
    assert_eq!(anon["anonymized"], true);
    assert!(anon["profile"]["displayName"].is_null());
    assert!(!anon.to_string().contains("原名玩家"));
    assert_eq!(bundle(&conn).unwrap()["profile"]["displayName"], "原名玩家");

    // Any malformed score aborts the entire restore, not a silent partial commit.
    let mut bad = backup.clone();
    bad["scores"] = json!([
        {"song_title":"本来能插入的新曲","chart_type":"DX","difficulty_index":3,"achievement_1e4":1000000},
        {"song_title":"坏行","chart_type":"DX","difficulty_index":3,"achievement_1e4":"not-number"}
    ]);
    assert!(restore_scores(&conn, &pid, bad).is_err());
    let after_bad = bundle(&conn).unwrap();
    assert_eq!(after_bad["scores"].as_array().unwrap().len(), 1);

    // Old v0.1.0 camelCase ScoreRow backups can also be restored.
    let legacy = json!({"scores":[{"title":"旧格式","chartType":"SD","difficultyIndex":2,"achievement1e4":990000,"reportedRating":233,"playedAt":"2026-12-01T00:00:00Z"}]});
    let legacy_report = restore_scores(&conn, &pid, legacy).unwrap();
    assert_eq!(legacy_report["inserted"], 1);
    assert_eq!(before["scores"].as_array().unwrap().len(), 1);
    drop(conn);
    let _ = std::fs::remove_file(path);
}

#[test]
fn settings_null_clear_server_and_ruleset_preferences_work() {
    let (path, conn) = temp_db("settings");
    let pid = ensure_default_profile(&conn, "empty", "设置").unwrap();
    let s = update_settings(&conn, &pid, json!({
        "server":"JP", "gameVersionId":25500, "gameVersion":"", "ruleset":"pre_circle",
        "ratingSourcePreference":"estimated_first", "anonymizeExports":false, "allowRemoteCatalog":false
    })).unwrap();
    assert_eq!(s["settings"]["server"], "JP");
    assert_eq!(s["settings"]["gameVersion"], Value::Null);
    assert_eq!(s["settings"]["gameVersionId"], 25500);
    assert_eq!(s["ruleset"]["apBonus"], 0);
    assert_eq!(s["ruleset"]["preferReported"], false);
    assert!(update_settings(&conn, &pid, json!({"ruleset":"made_up"})).is_err());
    assert!(update_settings(&conn, &pid, json!({"server":"XX"})).is_err());
    drop(conn);
    let _ = std::fs::remove_file(path);
}

#[test]
fn lxns_catalog_sync_grouping_rebind_and_failed_run_tracking() {
    let (path, conn) = temp_db("lxns");
    let pid = ensure_default_profile(&conn, "empty", "LXNS测试").unwrap();

    // 1. Sync personal score before catalog -> unbound, then catalog refresh backfills it.
    let pre = sync_lxns_scores(&conn, &pid, &json!({"data":{"scores":[
        {"id":777,"song_name":"Late Bind Song","type":"standard","level_index":4,"achievements":99.5,"fc":"fcp","fs":"fsd","dx_score":1400,"dx_rating":260.9,"play_time":"2026-12-20T10:00:00Z"}
    ]}})).unwrap();
    assert_eq!(pre["unresolved"], 1, "{pre}");
    let cat = upsert_lxns_catalog(&conn, &sample_catalog()).unwrap();
    assert_eq!(cat["reboundScores"], 1, "{cat}");
    let after_cat = bundle(&conn).unwrap();
    assert_eq!(after_cat["scores"][0]["chartId"].is_null(), false, "{after_cat}");
    assert_eq!(after_cat["scores"][0]["b50Group"], "new");
    assert_eq!(after_cat["scores"][0]["fc"], "FC+");
    assert_eq!(after_cat["scores"][0]["fs"], "FDX");
    assert_eq!(after_cat["scores"][0]["reportedRating"], 260);
    assert_eq!(after_cat["b50"]["new"].as_array().unwrap().len(), 1);

    // 2. Full catalog rules: locked != disabled; disabled excluded; Re:MASTER later version uses song version for group.
    upsert_lxns_catalog(&conn, &sample_catalog()).unwrap();
    let mut chart_by_title = std::collections::HashMap::new();
    for c in after_cat["charts"].as_array().unwrap() {
        chart_by_title.insert((c["title"].as_str().unwrap().to_string(), c["chartType"].as_str().unwrap().to_string(), c["difficultyIndex"].as_i64().unwrap()), (c["chartId"].as_str().unwrap().to_string(), c["b50Group"].as_str().unwrap().to_string()));
    }
    assert_eq!(chart_by_title[&("Locked Song".into(),"DX".into(),3)].1, "new");
    assert_eq!(chart_by_title[&("Disabled Song".into(),"DX".into(),3)].1, "excluded");
    assert_eq!(chart_by_title[&("Legacy ReMaster".into(),"SD".into(),4)].1, "old");
    assert_eq!(chart_by_title[&("Legacy ReMaster".into(),"SD".into(),3)].1, "old");

    // 3. Official LXNS enums, fractional dx_rating, hash includes dx_score/fc/fs.
    let body1 = json!({"scores":[
        {"id":101,"song_name":"Alpha Song","type":"dx","level_index":3,"achievements":100.5,"fc":"app","fs":"fsdp","dx_score":1500,"dx_rating":286.7,"play_time":"2026-12-27T12:00:00Z","upload_time":"2026-12-27T12:05:00Z"},
        {"id":200000,"type":"utage","level_index":0,"achievements":99.9,"fc":null,"fs":null,"dx_score":1000},
        {"id":101,"type":"weird","level_index":3,"achievements":99.0}
    ]});
    let sync1 = sync_lxns_scores(&conn, &pid, &body1).unwrap();
    assert_eq!(sync1["new"], 2, "{sync1}");
    assert_eq!(sync1["utageExcluded"], 1);
    assert_eq!(sync1["errors"].as_array().unwrap().len(), 1);
    let status: String = conn.query_row("SELECT status FROM sync_runs WHERE id=?1", rusqlite::params![sync1["runId"].as_str().unwrap()], |r| r.get(0)).unwrap();
    assert_eq!(status, "partial");
    let sync2 = sync_lxns_scores(&conn, &pid, &body1).unwrap();
    assert_eq!(sync2["unchanged"], 2);
    assert_eq!(sync2["new"], 0);
    let alpha = bundle(&conn).unwrap()["scores"].as_array().unwrap().iter().find(|s| s["title"]=="Alpha Song").cloned().unwrap();
    assert_eq!(alpha["fc"], "AP+");
    assert_eq!(alpha["fs"], "FDX+");
    assert_eq!(alpha["reportedRating"], 286);
    assert_eq!(alpha["b50Group"], "new");

    // 4. Changed dx_score on same play produces a new observation rather than false duplicate.
    let mut body3 = body1.clone();
    body3["scores"] = json!([{"id":101,"song_name":"Alpha Song","type":"dx","level_index":3,"achievements":100.5,"fc":"app","fs":"fsdp","dx_score":1505,"dx_rating":286.9,"play_time":"2026-12-27T12:00:00Z"}]);
    let sync3 = sync_lxns_scores(&conn, &pid, &body3).unwrap();
    assert_eq!(sync3["new"], 1);

    // 5. Simulate DB write failure: sync run must be marked failed, never stuck running.
    conn.execute_batch("DROP TABLE score_observations;").unwrap();
    assert!(sync_lxns_scores(&conn, &pid, &body1).is_err());
    let failed_status: String = conn.query_row("SELECT status FROM sync_runs ORDER BY started_at DESC LIMIT 1", [], |r| r.get(0)).unwrap();
    assert_eq!(failed_status, "failed");

    drop(conn);
    let _ = std::fs::remove_file(path);
}

#[test]
fn catalog_revisions_update_constants_without_duplicate_revisions() {
    let (path, conn) = temp_db("rev");
    let pid = ensure_default_profile(&conn, "empty", "定数").unwrap();
    let cat = sample_catalog();
    upsert_lxns_catalog(&conn, &cat).unwrap();
    let chart_id: String = conn.query_row("SELECT c.id FROM charts c JOIN songs s ON s.id=c.song_id WHERE s.title='Alpha Song' AND c.difficulty_index=3", [], |r| r.get(0)).unwrap();
    let count1: i64 = conn.query_row("SELECT COUNT(*) FROM chart_revisions WHERE chart_id=?1", rusqlite::params![chart_id], |r| r.get(0)).unwrap();
    upsert_lxns_catalog(&conn, &cat).unwrap();
    let count2: i64 = conn.query_row("SELECT COUNT(*) FROM chart_revisions WHERE chart_id=?1", rusqlite::params![chart_id], |r| r.get(0)).unwrap();
    assert_eq!(count1, count2);

    let mut changed = cat.clone();
    changed["songs"][0]["difficulties"]["dx"][0]["level_value"] = json!(14.6);
    upsert_lxns_catalog(&conn, &changed).unwrap();
    let count3: i64 = conn.query_row("SELECT COUNT(*) FROM chart_revisions WHERE chart_id=?1", rusqlite::params![chart_id], |r| r.get(0)).unwrap();
    assert_eq!(count3, count2 + 1);
    let bundle_v = bundle(&conn).unwrap();
    let row = bundle_v["charts"].as_array().unwrap().iter().find(|c| c["chartId"] == chart_id).unwrap().clone();
    assert_eq!(row["constantX10"], 146);
    let _ = pid;
    drop(conn);
    let _ = std::fs::remove_file(path);
}

#[test]
fn multi_profile_groups_manual_override_and_grouping_rules_are_isolated() {
    assert_eq!(version_family(25506), 25500);
    assert_eq!(resolve_chart_group(Some(25506), Some(25000), 4, "SD", "available", false, 26000, true, Some(25500)), "old");
    assert_eq!(resolve_chart_group(Some(25506), Some(25000), 3, "SD", "available", false, 26000, true, Some(25500)), "new");

    let (path, conn) = temp_db("groups");
    let pid1 = ensure_default_profile(&conn, "empty", "档案1").unwrap();
    upsert_lxns_catalog(&conn, &sample_catalog()).unwrap();
    let pid2 = "profile_manual_second".to_string();
    let ts = now();
    conn.execute("INSERT INTO profiles(id,display_name,server,demo,created_at,updated_at) VALUES (?1,'档案2','CN',0,?2,?2)", rusqlite::params![pid2, ts]).unwrap();
    conn.execute("INSERT INTO app_settings(profile_id,ruleset,game_version_id,updated_at) VALUES (?1,'pre_circle',26000,?2)", rusqlite::params![pid2, ts]).unwrap();
    recompute_groups_for_profile(&conn, &pid1).unwrap();
    recompute_groups_for_profile(&conn, &pid2).unwrap();

    let b1 = bundle(&conn).unwrap(); // pid1 most recent? Both updated close; explicitly use per-profile SQL verification below.
    let _ = b1;
    let g1: String = conn.query_row("SELECT pcg.b50_group FROM profile_chart_groups pcg JOIN charts c ON c.id=pcg.chart_id JOIN songs s ON s.id=c.song_id WHERE pcg.profile_id=?1 AND s.title='Locked Song' AND c.difficulty_index=3", rusqlite::params![pid1], |r| r.get(0)).unwrap();
    let g2: String = conn.query_row("SELECT pcg.b50_group FROM profile_chart_groups pcg JOIN charts c ON c.id=pcg.chart_id JOIN songs s ON s.id=c.song_id WHERE pcg.profile_id=?1 AND s.title='Locked Song' AND c.difficulty_index=3", rusqlite::params![pid2], |r| r.get(0)).unwrap();
    assert_eq!(g1, "new"); // CiRCLE double-version includes 25500
    assert_eq!(g2, "old"); // pre_circle single-version only includes 26000

    let chart_id: String = conn.query_row("SELECT c.id FROM charts c JOIN songs s ON s.id=c.song_id WHERE s.title='Alpha Song' AND c.difficulty_index=3", [], |r| r.get(0)).unwrap();
    set_chart_group(&conn, &pid1, &chart_id, "old").unwrap();
    update_settings(&conn, &pid1, json!({"gameVersionId": 25000})).unwrap();
    let manual: (String, i64) = conn.query_row("SELECT b50_group,manual_override FROM profile_chart_groups WHERE profile_id=?1 AND chart_id=?2", rusqlite::params![pid1, chart_id], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
    assert_eq!(manual, ("old".into(), 1));
    set_chart_group(&conn, &pid1, &chart_id, "auto").unwrap();
    let auto: (String, i64) = conn.query_row("SELECT b50_group,manual_override FROM profile_chart_groups WHERE profile_id=?1 AND chart_id=?2", rusqlite::params![pid1, chart_id], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
    assert_eq!(auto.1, 0);
    drop(conn);
    let _ = std::fs::remove_file(path);
}

#[test]
fn goal_attempts_do_not_overwrite_notes_and_batch_reorder_is_atomic() {
    let (path, conn) = temp_db("goals");
    let pid = ensure_default_profile(&conn, "empty", "训练").unwrap();
    let a = add_goal(&conn, &pid, json!({"title":"A","notes":"原始备注"})).unwrap()["id"].as_str().unwrap().to_string();
    let b = add_goal(&conn, &pid, json!({"title":"B"})).unwrap()["id"].as_str().unwrap().to_string();
    update_goal(&conn, &a, json!({"attemptAchievement1e4":1001234,"attemptNote":"手感不错"})).unwrap();
    let notes: String = conn.query_row("SELECT notes FROM practice_goals WHERE id=?1", rusqlite::params![a], |r| r.get(0)).unwrap();
    assert_eq!(notes, "原始备注");
    let (etype, ach): (String, i64) = conn.query_row("SELECT event_type,achievement_1e4 FROM practice_events WHERE goal_id=?1 AND event_type='attempt'", rusqlite::params![a], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
    assert_eq!((etype.as_str(), ach), ("attempt", 1001234));
    let reordered = reorder_goals(&conn, &pid, &[b.clone(), a.clone()]).unwrap();
    assert_eq!(reordered["goals"][0]["id"], b);
    assert_eq!(reordered["goals"][1]["id"], a);
    drop(conn);
    let _ = std::fs::remove_file(path);
}
#[test]
fn legacy_v1_database_migrates_to_0002_and_recomputes_on_startup() {
    let dir = std::env::temp_dir().join(format!("ml-legacy-{}", uuid::Uuid::new_v4().simple()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("legacy.db");
    {
        let raw = Connection::open(&path).unwrap();
        let root = std::env::var("MAIMAI_PROJECT_ROOT").unwrap();
        let sql = std::fs::read_to_string(format!("{root}/src-tauri/migrations/0001_init.sql")).unwrap();
        raw.execute_batch(&sql).unwrap();
        raw.execute("INSERT INTO profiles (id,display_name,server,demo,created_at,updated_at) VALUES ('legacy_p','老用户','CN',0,'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')", []).unwrap();
        raw.execute("INSERT INTO app_settings (profile_id,game_version,ruleset,server,updated_at) VALUES ('legacy_p',NULL,'community_classic_2026_12','CN','2026-01-01T00:00:00Z')", []).unwrap();
    }
    {
        let conn = open_database(&path).unwrap();
        let settings: (Option<String>, String, i64) = conn.query_row("SELECT game_version,ruleset,game_version_id FROM app_settings WHERE profile_id='legacy_p'", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap();
        assert_eq!(settings, (Some("舞萌DX 2027".into()), "auto".into(), 26000));
        assert_eq!(conn.query_row("SELECT COUNT(*) FROM schema_migrations", [], |r| r.get::<_, i64>(0)).unwrap(), 2);
        let cat = json!({"songs":[{"id":770001,"title":"版本谱面","version":25500,"difficulties":{"dx":[{"type":"dx","level_index":3,"difficulty":3,"level":"14","level_value":14.5,"notes":{"total":800}}]}}]});
        upsert_lxns_catalog(&conn, &cat).unwrap();
        import_values(&conn, "legacy_p", vec![json!({"song_title":"版本谱面","chart_type":"DX","difficulty_index":3,"achievement":99.5,"played_at":"2026-12-20T12:00:00Z"})], "lxns").unwrap();
    }
    // Simulate an external settings change that bypassed update_settings; startup must reconcile groups.
    {
        let raw = Connection::open(&path).unwrap();
        raw.execute("UPDATE app_settings SET game_version_id=26000, ruleset='pre_circle' WHERE profile_id='legacy_p'", []).unwrap();
    }
    {
        let conn = open_database(&path).unwrap();
        assert_eq!(bundle(&conn).unwrap()["b50"]["new"].as_array().unwrap().len(), 0);
        let chart_group: String = conn.query_row("SELECT b50_group FROM profile_chart_groups WHERE profile_id='legacy_p'", [], |r| r.get(0)).unwrap();
        assert_eq!(chart_group, "old");
    }
    {
        let raw = Connection::open(&path).unwrap();
        raw.execute("UPDATE app_settings SET game_version_id=26000, ruleset='circle' WHERE profile_id='legacy_p'", []).unwrap();
    }
    {
        let conn = open_database(&path).unwrap();
        assert_eq!(bundle(&conn).unwrap()["b50"]["new"].as_array().unwrap().len(), 1);
    }
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn future_release_and_utage_are_excluded_not_unknown() {
    let (path, conn) = temp_db("future-utage");
    let pid = ensure_default_profile(&conn, "empty", "测试").unwrap();
    let cat = json!({"songs":[
        {"id":880001,"title":"未来配信","version":26000,"difficulties":{"dx":[{"type":"dx","level_index":3,"difficulty":3,"level":"14","level_value":14.0,"release_date":"2099-01-01","notes":{"total":900}}]}},
        {"id":880002,"title":"宴会歌","version":26000,"difficulties":{"utage":[{"type":"utage","level_index":0,"level":"宴","level_value":null,"notes":{"total":0}}]}}
    ]});
    upsert_lxns_catalog(&conn, &cat).unwrap();
    import_values(&conn, &pid, vec![
        json!({"song_title":"未来配信","chart_type":"DX","difficulty_index":3,"achievement":100.5}),
        json!({"song_title":"宴会歌","chart_type":"UTAGE","difficulty_index":0,"achievement":99.0}),
    ], "json").unwrap();
    let b = bundle(&conn).unwrap();
    assert_eq!(b["scores"].as_array().unwrap().iter().find(|s| s["title"] == "未来配信").unwrap()["b50Group"], "excluded");
    let utage_group = b["scores"].as_array().unwrap().iter().find(|s| s["title"] == "宴会歌").unwrap()["b50Group"].as_str().unwrap().to_string();
    assert_eq!(utage_group, "excluded");
    assert_eq!(b["b50"]["unknownGroupCount"], 0);
    assert_eq!(b["b50"]["eligibleChartCount"], 0);
    assert_eq!(b["b50"]["oldTotal"], 0);
    assert!(b["b50"].get("old_total").is_none());
    drop(conn);
    let _ = std::fs::remove_file(path);
}

#[test]
fn divingfish_sync_excludes_utage_and_is_idempotent() {
    let (path, conn) = temp_db("df");
    let pid = ensure_default_profile(&conn, "empty", "水鱼测试").unwrap();
    upsert_lxns_catalog(&conn, &json!({"songs":[
        {"id":1001,"title":"Normal Song","version":24500,"release_date":"2024-06-06","difficulties":{"dx":[{"type":"dx","difficulty":3,"level":"12+","level_value":12.7,"version":24500,"release_date":"2024-06-06"}]}},
        {"id":100018,"title":"[協]Love You","version":24000,"release_date":"2024-06-06","difficulties":{"utage":[{"type":"utage","difficulty":0,"level":"13?","level_value":0,"version":24000,"release_date":"2024-06-06"}]}}
    ]})).unwrap();
    let body = json!({"nickname":"t","rating":15000,"records":[
        {"song_id":1001,"type":"DX","level_index":3,"level":"12+","achievements":100.5123,"fc":"ap","fs":"fsdp","dxScore":2900,"ra":345},
        {"song_id":100018,"type":"DX","level_index":0,"level":"13?","achievements":201.6689,"fc":"fcp","dxScore":4497},
        {"song_id":777,"type":"DX","level_index":4,"level":"13+","achievements":99.5,"fc":"fcp","dxScore":1400}
    ]});
    // id 777 exists in sample_catalog only after importing sample_catalog; here 777 is unknown -> unresolved=1
    let r1 = sync_divingfish_scores(&conn, &pid, &body).unwrap();
    assert_eq!(r1["new"], 2, "{r1}");
    assert_eq!(r1["utageExcluded"], 1);
    assert_eq!(r1["unresolved"], 1);
    assert_eq!(r1["errors"].as_array().unwrap().len(), 0, "{r1}");
    let r2 = sync_divingfish_scores(&conn, &pid, &body).unwrap();
    assert_eq!(r2["unchanged"], 2);
    assert_eq!(r2["new"], 0);
    // Later catalog refresh backfills the unresolved observation.
    upsert_lxns_catalog(&conn, &json!({"songs":[
        {"id":777,"title":"Late Bind Song","version":25500,"difficulties":{"dx":[{"type":"dx","difficulty":4,"level":"13+","level_value":13.8,"version":25500}]}}
    ]})).unwrap();
    let bound: i64 = conn.query_row("SELECT COUNT(*) FROM score_observations WHERE source_kind='divingfish' AND chart_id IS NOT NULL", [], |r| r.get(0)).unwrap();
    assert_eq!(bound, 2);
    drop(conn);
    let _ = std::fs::remove_file(path);
}

EOF
cd "$WORK"
MAIMAI_PROJECT_ROOT="$ROOT" CARGO_TARGET_DIR="${MAIMAI_CORE_TARGET_DIR:-/tmp/maimai-core-check-target}" cargo test --color never
