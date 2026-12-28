//! Remote provider adapters.
//!
//! Every response is treated as untrusted input. Provider code performs HTTP
//! fetching and shape extraction only; persistence is handled by db/commands.

use serde_json::Value;

pub const LXNS_BASE: &str = "https://maimai.lxns.net/api/v0";

pub async fn fetch_lxns_song_list() -> Result<Value, String> {
    let url = format!("{LXNS_BASE}/maimai/song/list?notes=true");
    let client = reqwest::Client::builder()
        .user_agent("MaimaiLab/0.1.4-preview (local personal tool)")
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| format!("HTTP 客户端初始化失败: {e}"))?;
    let resp = client
        .get(url)
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(|e| format!("公共曲库请求失败: {e}"))?;
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("公共曲库返回 HTTP {status}"));
    }
    resp.json::<Value>()
        .await
        .map_err(|e| format!("公共曲库 JSON 解析失败: {e}"))
}

pub async fn fetch_lxns_player_scores(token: &str) -> Result<Value, String> {
    if token.trim().is_empty() {
        return Err("缺少本次会话的 LXNS 个人 API Token".to_string());
    }
    let url = format!("{LXNS_BASE}/user/maimai/player/scores");
    let client = reqwest::Client::builder()
        .user_agent("MaimaiLab/0.1.4-preview (local personal tool)")
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| format!("HTTP 客户端初始化失败: {e}"))?;
    let resp = client
        .get(url)
        .header("Accept", "application/json")
        .header("X-User-Token", token.trim())
        .send()
        .await
        .map_err(|e| format!("个人成绩请求失败: {e}"))?;
    let status = resp.status();
    if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
        return Err(format!(
            "授权失败 HTTP {status}：请检查个人 API Token，程序不会保存它。"
        ));
    }
    if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
        return Err("触发限流 HTTP 429：请稍后重试，本程序默认不自动轮询。".to_string());
    }
    if !status.is_success() {
        return Err(format!("个人成绩接口返回 HTTP {status}"));
    }
    let body = resp
        .json::<Value>()
        .await
        .map_err(|e| format!("个人成绩 JSON 解析失败: {e}"))?;
    if body.get("success").and_then(Value::as_bool) == Some(false) {
        let msg = body
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("服务端返回 success=false");
        return Err(format!("LXNS 返回错误: {msg}"));
    }
    Ok(body)
}

/// LXNS public endpoints return the payload directly; user endpoints may wrap
/// it as `{success,data}`. Accept both without treating an empty object as data.
pub fn extract_data(body: &Value) -> Option<&Value> {
    if let Some(data) = body.get("data") {
        if !data.is_null() {
            return Some(data);
        }
    }
    Some(body)
}
