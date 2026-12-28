use crate::db;
use crate::providers::{fetch_lxns_alias_list, fetch_lxns_player_scores, fetch_lxns_song_list};
use serde_json::{json, Value};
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
    Ok(json!({ "profileId": profile_id, "bundle": bundle }))
}

#[tauri::command]
pub fn get_bundle(state: tauri::State<'_, DbState>) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    Ok(db::bundle(&conn)?)
}

#[tauri::command]
pub fn import_records(
    state: tauri::State<'_, DbState>,
    records: Vec<Value>,
    source_kind: Option<String>,
) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let profile_id = current_profile_id(&conn)?;
    let kind = source_kind.unwrap_or_else(|| "csv".to_string());
    let report = db::import_values(&conn, &profile_id, records, &kind)?;
    Ok(json!({ "report": report, "bundle": db::bundle(&conn)? }))
}

#[tauri::command]
pub fn add_goal(state: tauri::State<'_, DbState>, goal: Value) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let profile_id = current_profile_id(&conn)?;
    let result = db::add_goal(&conn, &profile_id, goal)?;
    Ok(json!({ "result": result, "bundle": db::bundle(&conn)? }))
}

#[tauri::command]
pub fn update_goal(
    state: tauri::State<'_, DbState>,
    goal_id: String,
    patch: Value,
) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let profile_id = current_profile_id(&conn)?;
    let owned: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM practice_goals WHERE id=?1 AND profile_id=?2",
            rusqlite::params![goal_id, profile_id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    if owned != 1 {
        return Err("练习目标不存在或不属于当前档案".into());
    }
    db::update_goal(&conn, &goal_id, patch)?;
    Ok(db::bundle(&conn)?)
}

#[tauri::command]
pub fn reorder_goals(
    state: tauri::State<'_, DbState>,
    goal_ids: Vec<String>,
) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let profile_id = current_profile_id(&conn)?;
    Ok(db::reorder_goals(&conn, &profile_id, &goal_ids)?)
}

#[tauri::command]
pub fn delete_score(state: tauri::State<'_, DbState>, score_id: String) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let profile_id = current_profile_id(&conn)?;
    db::delete_score(&conn, &profile_id, &score_id)?;
    Ok(db::bundle(&conn)?)
}

#[tauri::command]
pub fn set_chart_group(
    state: tauri::State<'_, DbState>,
    chart_id: String,
    group: String,
) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let profile_id = current_profile_id(&conn)?;
    Ok(db::set_chart_group(&conn, &profile_id, &chart_id, &group)?)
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
    Ok(db::bundle(&conn)?)
}

#[tauri::command]
pub fn export_bundle(state: tauri::State<'_, DbState>) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    Ok(db::export_backup(&conn)?)
}

#[tauri::command]
pub fn restore_json(state: tauri::State<'_, DbState>, backup: Value) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let profile_id = current_profile_id(&conn)?;
    let report = db::restore_scores(&conn, &profile_id, backup)?;
    Ok(json!({ "report": report, "bundle": db::bundle(&conn)? }))
}

#[tauri::command]
pub fn import_catalog_data(
    state: tauri::State<'_, DbState>,
    catalog: Value,
) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let report = db::upsert_lxns_catalog(&conn, &catalog)?;
    Ok(json!({ "report": report, "bundle": db::bundle(&conn)? }))
}

#[tauri::command]
pub async fn refresh_lxns_catalog(state: tauri::State<'_, DbState>) -> Result<Value, String> {
    {
        let conn = state.0.lock().map_err(|e| e.to_string())?;
        let profile_id = current_profile_id(&conn)?;
        let allowed: i64 = conn
            .query_row(
                "SELECT allow_remote_catalog FROM app_settings WHERE profile_id=?1",
                rusqlite::params![profile_id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        if allowed == 0 {
            return Err("公共曲库在线刷新已被当前档案关闭（allowRemoteCatalog=false）。如需在线更新请先开启该开关，或使用本地 LXNS 曲库 JSON 导入。".into());
        }
    }
    let body = fetch_lxns_song_list().await?;
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let report = db::upsert_lxns_catalog(&conn, &body)?;
    Ok(json!({ "report": report, "bundle": db::bundle(&conn)? }))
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
    Ok(json!({ "report": report, "bundle": db::bundle(&conn)? }))
}

#[tauri::command]
pub async fn save_export_text(
    app: tauri::AppHandle,
    suggested_name: String,
    content: String,
) -> Result<Value, String> {
    let ext = std::path::Path::new(&suggested_name)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("json")
        .to_ascii_lowercase();
    let (desc, exts): (&str, &[&str]) = match ext.as_str() {
        "csv" => ("CSV 表格", &["csv"]),
        "txt" => ("文本文件", &["txt"]),
        _ => ("JSON 备份", &["json"]),
    };
    save_bytes_with_dialog(&app, &suggested_name, content.as_bytes(), desc, exts).await
}

#[tauri::command]
pub async fn save_export_base64(
    app: tauri::AppHandle,
    suggested_name: String,
    base64_data: String,
) -> Result<Value, String> {
    let bytes = decode_base64(&base64_data)?;
    let ext = std::path::Path::new(&suggested_name)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("png")
        .to_ascii_lowercase();
    let (desc, exts): (&str, &[&str]) = if ext == "png" {
        ("PNG 图片", &["png"])
    } else {
        ("图片文件", &["png", "jpg", "jpeg"])
    };
    save_bytes_with_dialog(&app, &suggested_name, &bytes, desc, exts).await
}

fn current_profile_id(conn: &rusqlite::Connection) -> Result<String, String> {
    db::current_profile_id(conn).map_err(String::from)
}

async fn choose_save_path(
    app: &tauri::AppHandle,
    suggested_name: &str,
    description: &str,
    extensions: &[&str],
) -> Result<Option<std::path::PathBuf>, String> {
    use tauri_plugin_dialog::DialogExt;
    let app2 = app.clone();
    let name = suggested_name.to_string();
    let desc = description.to_string();
    let exts: Vec<String> = extensions.iter().map(|s| s.to_string()).collect();
    tauri::async_runtime::spawn_blocking(move || {
        let refs: Vec<&str> = exts.iter().map(|s| s.as_str()).collect();
        app2.dialog()
            .file()
            .add_filter(desc, &refs)
            .set_file_name(name)
            .blocking_save_file()
    })
    .await
    .map_err(|e| format!("保存对话框任务异常: {e}"))?
    .map(|fp| fp.into_path().map_err(|e| format!("所选路径不可用: {e}")))
    .transpose()
}

async fn save_bytes_with_dialog(
    app: &tauri::AppHandle,
    suggested_name: &str,
    bytes: &[u8],
    description: &str,
    extensions: &[&str],
) -> Result<Value, String> {
    let safe_name = std::path::Path::new(suggested_name)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("maimailab-export.dat");
    match choose_save_path(app, safe_name, description, extensions).await? {
        Some(path) => {
            std::fs::write(&path, bytes)
                .map_err(|e| format!("写入文件失败 {}: {e}", path.display()))?;
            Ok(json!({ "saved": true, "mode": "native", "path": path.to_string_lossy() }))
        }
        None => Ok(json!({ "saved": false })),
    }
}

fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    fn value(c: u8) -> Result<u32, String> {
        match c {
            b'A'..=b'Z' => Ok((c - b'A') as u32),
            b'a'..=b'z' => Ok((c - b'a' + 26) as u32),
            b'0'..=b'9' => Ok((c - b'0' + 52) as u32),
            b'+' | b'-' => Ok(62),
            b'/' | b'_' => Ok(63),
            _ => Err("无效的 base64 字符".into()),
        }
    }
    let clean: Vec<u8> = input.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    if clean.len() % 4 == 1 {
        return Err("无效的 base64 长度".into());
    }
    let mut out = Vec::with_capacity(clean.len() * 3 / 4);
    let mut i = 0;
    while i < clean.len() {
        let rem = clean.len() - i;
        if rem >= 4 && clean[i + 3] != b'=' {
            let n = (value(clean[i])? << 18)
                | (value(clean[i + 1])? << 12)
                | (value(clean[i + 2])? << 6)
                | value(clean[i + 3])?;
            out.push((n >> 16) as u8);
            out.push((n >> 8) as u8);
            out.push(n as u8);
        } else if rem >= 2 && (rem == 2 || clean[i + 2] == b'=') {
            let n = (value(clean[i])? << 18) | (value(clean[i + 1])? << 12);
            out.push((n >> 16) as u8);
        } else {
            let n = (value(clean[i])? << 18)
                | (value(clean[i + 1])? << 12)
                | (value(clean[i + 2])? << 6);
            out.push((n >> 16) as u8);
            out.push((n >> 8) as u8);
        }
        i += 4;
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::decode_base64;

    #[test]
    fn base64_png_signature_and_padding_roundtrip() {
        assert_eq!(decode_base64("TQ==").unwrap(), b"M");
        assert_eq!(decode_base64("TWE=").unwrap(), b"Ma");
        assert_eq!(decode_base64("TWFu").unwrap(), b"Man");
        assert_eq!(
            decode_base64("TWFu").unwrap(),
            decode_base64(
                "TW
Fu"
            )
            .unwrap()
        );
        assert_eq!(decode_base64("-_8=").unwrap(), vec![251, 255]);
        assert!(decode_base64("A").is_err());
        assert!(decode_base64("!!!!").is_err());
        let header = decode_base64("iVBORw0KGgo=").unwrap();
        assert_eq!(&header[..4], &[0x89, b'P', b'N', b'G']);
    }
}


#[tauri::command]
pub fn switch_profile(state: tauri::State<'_, DbState>, profile_id: String) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    db::switch_profile(&conn, &profile_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_profile(
    state: tauri::State<'_, DbState>,
    display_name: String,
    server: Option<String>,
) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    db::create_profile(&conn, &display_name, server.as_deref()).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn record_attempt(state: tauri::State<'_, DbState>, attempt: Value) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let profile_id = current_profile_id(&conn)?;
    db::record_attempt(&conn, &profile_id, &attempt).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn import_aliases_data(state: tauri::State<'_, DbState>, payload: Value) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let mut report = db::import_lxns_aliases(&conn, &payload).map_err(|e| e.to_string())?;
    report["bundle"] = db::bundle(&conn).map_err(|e| e.to_string())?;
    Ok(report)
}

#[tauri::command]
pub async fn refresh_lxns_aliases(state: tauri::State<'_, DbState>) -> Result<Value, String> {
    {
        let conn = state.0.lock().map_err(|e| e.to_string())?;
        let profile_id = current_profile_id(&conn)?;
        let allow: i64 = conn
            .query_row(
                "SELECT allow_remote_catalog FROM app_settings WHERE profile_id=?1",
                rusqlite::params![profile_id],
                |r| r.get(0),
            )
            .unwrap_or(1);
        if allow == 0 {
            return Err("已在设置中关闭“允许公共曲库联网刷新”；可改用“导入本地别名 JSON”".into());
        }
    }
    let body = fetch_lxns_alias_list().await?;
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let mut report = db::import_lxns_aliases(&conn, &body).map_err(|e| e.to_string())?;
    report["via"] = Value::String("native-http".into());
    report["bundle"] = db::bundle(&conn).map_err(|e| e.to_string())?;
    Ok(report)
}


#[tauri::command]
pub fn attempt_judgment_summary(state: tauri::State<'_, DbState>) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let profile_id = current_profile_id(&conn)?;
    db::judgment_summary(&conn, &profile_id).map_err(|e| e.to_string())
}
