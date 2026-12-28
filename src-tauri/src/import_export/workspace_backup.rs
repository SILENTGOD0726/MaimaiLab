use crate::db::{self, DbResult};
use rusqlite::types::{Value as SqlValue, ValueRef};
use rusqlite::{params_from_iter, Connection};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;

pub const FORMAT: &str = "maimai-lab-workspace-backup";
const VERSION: u64 = 1;
const MAX_SAFE_JSON_INT: i64 = 9_007_199_254_740_991;

// The column lists are part of the backup format. Keep the dependency order and
// exclude credentials, raw provider responses, and references to local files.
const TABLES: &[(&str, &str)] = &[
    ("profiles", "id,display_name,server,demo,created_at,updated_at"),
    ("providers", "id,name,config_schema_version,created_at"),
    ("provider_accounts", "id,profile_id,provider_id,last_sync_at,created_at,updated_at"),
    ("catalog_snapshots", "id,provider,server,game_version,fetched_at,etag,sha256,schema_version,status"),
    ("songs", "id,title,normalized_title,artist,genre,bpm,release_date,disabled,created_at,updated_at,origin_version"),
    ("song_external_ids", "provider,external_id,song_id,created_at"),
    ("charts", "id,song_id,server,chart_type,difficulty_index,chart_variant,released_at,availability,note_designer,b50_group,group_rule_version,created_at,updated_at,origin_version,song_version_id,current_rev"),
    ("chart_revisions", "id,chart_id,snapshot_id,game_version,level_display,constant_x10,notes_total,tap,hold,slide,touch,break_count,availability,valid_from,valid_to,created_at"),
    ("aliases", "id,provider,song_id,alias,normalized_alias,created_at"),
    ("chart_mappings", "id,provider,source_chart_id,local_chart_id,confidence,verification_status,reason,created_at,updated_at"),
    ("score_observations", "id,profile_id,provider_account_id,chart_id,external_song_id,song_title,chart_type,difficulty_index,observed_at,played_at,uploaded_at,achievement_1e4,dx_score,fc,fs,rating_reported,grade,external_event_id,source_kind,source_hash,snapshot_id,created_at,updated_at"),
    ("play_sessions", "id,profile_id,started_at,ended_at,source_kind,notes,created_at"),
    ("play_attempts", "id,session_id,profile_id,chart_id,achievement_1e4,dx_score,played_at,notes,created_at"),
    ("judgments", "id,attempt_id,note_type,critical_perfect,perfect,great,good,miss,fast,late,confidence,evidence_type,created_at"),
    ("sync_runs", "id,account_id,started_at,ended_at,source_version,status,new_count,changed_count,unchanged_count,unresolved_count,error_code"),
    ("rating_snapshots", "id,profile_id,observed_at,ruleset,catalog_snapshot_id,b35_total,b15_total,provider_total,computed_total,coverage,notes,created_at"),
    ("b50_items", "id,snapshot_id,group_kind,rank_position,chart_id,score_id,rating,achievement_1e4,created_at"),
    ("practice_goals", "id,profile_id,chart_id,song_title,target_kind,target_achievement_1e4,target_rating,priority,sort_order,status,tags,notes,created_at,updated_at"),
    ("practice_events", "id,goal_id,profile_id,event_type,achievement_1e4,note,created_at"),
    ("app_settings", "profile_id,theme,server,game_version,ruleset,rating_source_preference,allow_remote_catalog,cache_ttl_hours,anonymize_exports,updated_at,game_version_id"),
    ("profile_chart_groups", "profile_id,chart_id,b50_group,manual_override,updated_at"),
];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkspaceBackup {
    active_profile_id: String,
    tables: BTreeMap<String, Vec<Vec<Value>>>,
}

pub fn export(conn: &Connection) -> DbResult<Value> {
    let tx = conn.unchecked_transaction()?;
    let active_profile_id = db::current_profile_id(&tx)?;
    let anonymize_all = tx.query_row(
        "SELECT COALESCE((SELECT anonymize_exports FROM app_settings WHERE profile_id=?1),1)",
        [&active_profile_id],
        |r| r.get::<_, bool>(0),
    )?;
    let mut tables = Map::new();
    for &(table, columns) in TABLES {
        let mut stmt = tx.prepare(&format!("SELECT {columns} FROM {table} ORDER BY rowid"))?;
        let width = stmt.column_count();
        let mut query = stmt.query([])?;
        let mut rows = Vec::new();
        while let Some(row) = query.next()? {
            let mut values = Vec::with_capacity(width);
            for index in 0..width {
                let value = match row.get_ref(index)? {
                    ValueRef::Null => Value::Null,
                    ValueRef::Integer(n) => json!(n),
                    ValueRef::Real(n) if n.is_finite() => json!(n),
                    ValueRef::Text(_) => json!(row.get::<_, String>(index)?),
                    _ => return Err(format!("无法导出 {table} 中的字段").into()),
                };
                values.push(value);
            }
            rows.push(Value::Array(values));
        }
        tables.insert(table.to_owned(), Value::Array(rows));
    }

    let hidden_profiles: Vec<String> = {
        let mut stmt = tx.prepare(
            "SELECT p.id FROM profiles p LEFT JOIN app_settings s ON s.profile_id=p.id
             WHERE ?1 OR COALESCE(s.anonymize_exports,1)",
        )?;
        let ids = stmt.query_map([anonymize_all], |r| r.get(0))?;
        ids.collect::<rusqlite::Result<_>>()?
    };
    if let Some(profiles) = tables.get_mut("profiles").and_then(Value::as_array_mut) {
        for (index, profile) in profiles.iter_mut().enumerate() {
            let id = profile[0].as_str().unwrap_or_default();
            if hidden_profiles.iter().any(|hidden| hidden == id) {
                profile[1] = json!(format!("档案 {}", index + 1));
            }
        }
    }
    tx.commit()?;
    Ok(json!({
        "format": FORMAT,
        "schemaVersion": VERSION,
        "exportedAt": db::now(),
        "activeProfileId": active_profile_id,
        "tables": tables
    }))
}

pub fn restore(conn: &Connection, document: Value) -> DbResult<Value> {
    if document["format"].as_str() != Some(FORMAT) {
        return Err("无法识别工作区备份格式".into());
    }
    if document["schemaVersion"].as_u64() != Some(VERSION) {
        return Err("不支持此工作区备份版本".into());
    }
    let backup: WorkspaceBackup =
        serde_json::from_value(document).map_err(|_| "工作区备份结构无效")?;
    if backup.tables.len() != TABLES.len() {
        return Err("工作区备份的数据表清单不完整".into());
    }
    // Reserve the write lock before checking the destination. Never overwrite
    // a workspace with existing profiles, even if the incoming IDs match.
    let tx = rusqlite::Transaction::new_unchecked(conn, rusqlite::TransactionBehavior::Immediate)?;
    let has_profiles: bool =
        tx.query_row("SELECT EXISTS(SELECT 1 FROM profiles)", [], |r| r.get(0))?;
    if has_profiles {
        return Err("请在首次启动界面将工作区备份恢复到空数据库".into());
    }
    for &(table, columns) in TABLES {
        let rows = backup
            .tables
            .get(table)
            .ok_or_else(|| format!("备份缺少 {table}"))?;
        restore_table(&tx, table, columns, rows)?;
    }
    let active_exists: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM profiles WHERE id=?1)",
        [&backup.active_profile_id],
        |r| r.get(0),
    )?;
    if !active_exists {
        return Err("备份缺少有效的当前档案".into());
    }
    db::set_active_profile_id(&tx, &backup.active_profile_id)?;
    let result = db::bundle(&tx)?;
    tx.commit()?;
    Ok(result)
}

fn restore_table(
    conn: &Connection,
    table: &str,
    columns: &str,
    rows: &[Vec<Value>],
) -> DbResult<()> {
    let mut schema = conn.prepare("SELECT type FROM pragma_table_info(?1) WHERE name=?2")?;
    let types = columns
        .split(',')
        .map(|column| schema.query_row([table, column], |r| r.get::<_, String>(0)))
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let placeholders = vec!["?"; types.len()].join(",");
    // open_database seeds the provider dictionary for every new workspace.
    let conflict = if table == "providers" {
        " ON CONFLICT(id) DO NOTHING"
    } else {
        ""
    };
    let mut insert = conn.prepare(&format!(
        "INSERT INTO {table} ({columns}) VALUES ({placeholders}){conflict}"
    ))?;
    for (index, row) in rows.iter().enumerate() {
        if row.len() != types.len() {
            return Err(format!("备份 {table} 第 {} 行字段数量无效", index + 1).into());
        }
        let values: Option<Vec<SqlValue>> = row
            .iter()
            .zip(&types)
            .map(|(value, kind)| {
                if value.is_null() {
                    return Some(SqlValue::Null);
                }
                match kind.as_str() {
                    "INTEGER" => value
                        .as_i64()
                        .filter(|n| (-MAX_SAFE_JSON_INT..=MAX_SAFE_JSON_INT).contains(n))
                        .map(SqlValue::Integer),
                    "REAL" => value.as_f64().map(SqlValue::Real),
                    "TEXT" => value.as_str().map(|text| SqlValue::Text(text.to_owned())),
                    _ => None,
                }
            })
            .collect();
        let Some(values) = values else {
            return Err(format!("备份 {table} 第 {} 行字段类型无效", index + 1).into());
        };
        insert
            .execute(params_from_iter(values))
            .map_err(|e| format!("备份 {table} 第 {} 行无效：{e}", index + 1))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn workspace_round_trip_preserves_profiles_evidence_history_and_chart_links() -> DbResult<()> {
        let dir = tempfile::tempdir().unwrap();
        let source = db::open_database(&dir.path().join("source.db"))?;
        let demo = db::ensure_default_profile(&source, "demo", "演示")?;
        let other = db::create_profile(&source, "不应公开的昵称", Some("CN"))?;
        let other_id = other["profile"]["id"].as_str().unwrap();
        db::set_active_profile_id(&source, &demo)?;
        let before = db::bundle(&source)?;
        let chart = before["b50"]["old"][0]["chartId"].as_str().unwrap();
        db::record_attempt(
            &source,
            &demo,
            &json!({
                "chartId": chart, "achievement1e4": 1010000,
                "judgments": {"tap": {"criticalPerfect": 42, "fast": null}},
                "evidenceImageName": "C:/local/private/score.png"
            }),
        )?;
        db::add_goal(
            &source,
            &demo,
            json!({
                "chartId": chart, "title": "验证谱面目标", "targetKind": "ap"
            }),
        )?;
        source.execute(
            "UPDATE score_observations SET raw_json='private-provider-response' WHERE profile_id=?1",
            [&demo],
        )?;
        let original = db::bundle(&source)?;
        let backup = export(&source)?;
        let encoded = backup.to_string();
        for private in [
            "不应公开的昵称",
            "private-provider-response",
            "C:/local/private/",
        ] {
            assert!(!encoded.contains(private));
        }

        let target = db::open_database(&dir.path().join("target.db"))?;
        let result = restore(&target, backup.clone())?;
        assert_eq!(result["activeProfileId"], demo);
        assert_eq!(result["profiles"].as_array().unwrap().len(), 2);
        for key in ["scores", "b50", "ratingHistory", "goals", "settings"] {
            assert_eq!(result[key], original[key], "restored {key}");
        }
        let (cp, fast): (i64, Option<i64>) = target.query_row(
            "SELECT critical_perfect,fast FROM judgments WHERE note_type='tap'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        assert_eq!((cp, fast), (42, None));
        db::set_active_profile_id(&target, other_id)?;
        let other_bundle = db::bundle(&target)?;
        assert_eq!(other_bundle["scores"], json!([]));
        assert_eq!(
            other_bundle["charts"].as_array().unwrap().len(),
            before["charts"].as_array().unwrap().len()
        );
        assert!(restore(&target, backup).is_err());
        assert_eq!(db::bundle(&target)?, other_bundle);
        Ok(())
    }

    #[test]
    fn workspace_restore_rejects_unknown_versions_and_rolls_back_bad_rows() -> DbResult<()> {
        let dir = tempfile::tempdir().unwrap();
        let source = db::open_database(&dir.path().join("source.db"))?;
        db::ensure_default_profile(&source, "demo", "演示")?;
        let backup = export(&source)?;
        let target = db::open_database(&dir.path().join("target.db"))?;
        let mut unknown = backup.clone();
        unknown["schemaVersion"] = json!(99);
        assert!(restore(&target, unknown)
            .unwrap_err()
            .to_string()
            .contains("版本"));
        let mut invalid = backup.clone();
        // Break the foreign key to the song after the profiles have been inserted.
        invalid["tables"]["charts"][0][1] = json!("missing-song");
        assert!(restore(&target, invalid)
            .unwrap_err()
            .to_string()
            .contains("charts"));
        assert_eq!(db::bundle(&target)?["needsOnboarding"], true);
        assert!(restore(&target, backup).is_ok());
        Ok(())
    }

    #[test]
    fn legacy_restore_deduplicates_original_attempt_timestamps() -> DbResult<()> {
        let dir = tempfile::tempdir().unwrap();
        let conn = db::open_database(&dir.path().join("legacy.db"))?;
        let profile = db::ensure_default_profile(&conn, "demo", "演示")?;
        let bundle = db::bundle(&conn)?;
        let chart = bundle["b50"]["old"][0]["chartId"].as_str().unwrap();
        db::record_attempt(
            &conn,
            &profile,
            &json!({
                "chartId": chart, "achievement1e4": 1010000,
                "playedAt": "2026-12-26T11:00:00Z"
            }),
        )?;
        let original = db::bundle(&conn)?;
        let backup = db::export_backup(&conn)?;
        let report = db::restore_scores(&conn, &profile, backup)?;
        assert_eq!(report["inserted"], 0);
        assert_eq!(
            report["duplicates"],
            original["scores"].as_array().unwrap().len()
        );
        assert_eq!(
            db::bundle(&conn)?["ratingHistory"],
            original["ratingHistory"]
        );
        Ok(())
    }
}
