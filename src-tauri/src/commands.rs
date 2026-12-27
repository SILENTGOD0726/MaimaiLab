use crate::db;
use crate::import_export::parse::ScoreInput;
use crate::providers::{fetch_lxns_player_scores, fetch_lxns_song_list};
use serde_json::Value;
use std::sync::Mutex;

pub struct DbState(pub Mutex<rusqlite::Connection>);

#[tauri::command]
pub fn bootstrap(
    state: tauri::State<'_, DbState>,
    mode: String,
    display_name: Option<String>,
) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let name = display_name.unwrap_or_else(|| "本地玩家".to_string());
    let profile_id = db::ensure_default_profile(&conn, &mode, &name)?;
    let bundle = db::bundle(&conn)?;
    Ok(serde_json::json!({ "profileId": profile_id, "bundle": bundle }))
}

#[tauri::command]
pub fn get_bundle(state: tauri::State<'_, DbState>) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    Ok(db::bundle(&conn)?)
}

#[tauri::command]
pub fn import_records(
    state: tauri::State<'_, DbState>,
    records: Vec<ScoreInput>,
    source_kind: Option<String>,
) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let profile_id = current_profile_id(&conn)?;
    let kind = source_kind.unwrap_or_else(|| "csv".to_string());
    let report = db::import_records(&conn, &profile_id, records, &kind)?;
    Ok(serde_json::json!({ "report": report, "bundle": db::bundle(&conn)? }))
}

#[tauri::command]
pub fn add_goal(state: tauri::State<'_, DbState>, goal: Value) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let profile_id = current_profile_id(&conn)?;
    let result = db::add_goal(&conn, &profile_id, goal)?;
    Ok(serde_json::json!({ "result": result, "bundle": db::bundle(&conn)? }))
}

#[tauri::command]
pub fn update_goal(
    state: tauri::State<'_, DbState>,
    goal_id: String,
    patch: Value,
) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    db::update_goal(&conn, &goal_id, patch)?;
    Ok(db::bundle(&conn)?)
}

#[tauri::command]
pub fn delete_score(state: tauri::State<'_, DbState>, score_id: String) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    db::delete_score(&conn, &score_id)?;
    Ok(db::bundle(&conn)?)
}

#[tauri::command]
pub fn update_settings(state: tauri::State<'_, DbState>, patch: Value) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let profile_id = current_profile_id(&conn)?;
    Ok(db::update_settings(&conn, &profile_id, patch)?)
}

#[tauri::command]
pub fn clear_demo(state: tauri::State<'_, DbState>) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    db::clear_demo(&conn)?;
    Ok(serde_json::json!({ "needsOnboarding": true }))
}

#[tauri::command]
pub fn export_bundle(state: tauri::State<'_, DbState>) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let mut bundle = db::bundle(&conn)?;
    bundle["exportedAt"] = Value::String(db::now());
    bundle["format"] = Value::String("maimailab-backup-v1".to_string());
    Ok(bundle)
}

#[tauri::command]
pub fn restore_json(state: tauri::State<'_, DbState>, backup: Value) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let profile_id = current_profile_id(&conn)?;
    let report = db::restore_scores(&conn, &profile_id, backup)?;
    Ok(serde_json::json!({ "report": report, "bundle": db::bundle(&conn)? }))
}

#[tauri::command]
pub async fn refresh_lxns_catalog(state: tauri::State<'_, DbState>) -> Result<Value, String> {
    let body = fetch_lxns_song_list().await?;
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let report = db::upsert_lxns_catalog(&conn, &body)?;
    Ok(serde_json::json!({ "report": report, "bundle": db::bundle(&conn)? }))
}

#[tauri::command]
pub async fn sync_lxns_scores(
    state: tauri::State<'_, DbState>,
    token: String,
) -> Result<Value, String> {
    let body = fetch_lxns_player_scores(&token).await?;
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let profile_id = current_profile_id(&conn)?;
    let report = db::sync_lxns_scores(&conn, &profile_id, &body)?;
    Ok(serde_json::json!({ "report": report, "bundle": db::bundle(&conn)? }))
}

fn current_profile_id(conn: &rusqlite::Connection) -> Result<String, String> {
    conn.query_row(
        "SELECT id FROM profiles ORDER BY demo DESC, created_at LIMIT 1",
        [],
        |r| r.get::<_, String>(0),
    )
    .map_err(|e| format!("尚未初始化本地档案: {e}"))
}
