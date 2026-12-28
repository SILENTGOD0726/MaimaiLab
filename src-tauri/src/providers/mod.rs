//! Remote provider adapters.
//!
//! Every response is treated as untrusted input. Provider code performs HTTP
//! fetching and shape extraction only; persistence is handled by db/commands.

use serde_json::Value;
use std::time::Duration;

pub const LXNS_BASE: &str = "https://maimai.lxns.net/api/v0";
const USER_AGENT: &str = "MaimaiLab/1.0.0 (local personal tool)";

/// Pure parser for Windows `ProxyServer` registry value, e.g. "127.0.0.1:7897"
/// or "http=127.0.0.1:7897;https=127.0.0.1:7897;ftp=...".
fn parse_proxy_server_value(raw: &str) -> Option<String> {
    let raw = raw.trim();
    if raw.is_empty() {
        return None;
    }
    if raw.contains(';') {
        for part in raw.split(';') {
            let part = part.trim();
            if let Some(rest) = part.strip_prefix("http=") {
                if !rest.trim().is_empty() {
                    return Some(format_proxy_url(rest));
                }
            }
        }
        for part in raw.split(';') {
            let part = part.trim();
            if let Some((_, addr)) = part.split_once('=') {
                if !addr.trim().is_empty() {
                    return Some(format_proxy_url(addr));
                }
            }
        }
        return None;
    }
    Some(format_proxy_url(raw))
}

fn format_proxy_url(addr: &str) -> String {
    let a = addr.trim();
    if a.starts_with("http://") || a.starts_with("https://") || a.starts_with("socks") {
        a.to_string()
    } else {
        format!("http://{a}")
    }
}

#[cfg(windows)]
fn system_proxy_url() -> Option<String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let base = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings";
    let enable_out = std::process::Command::new("reg")
        .args(["query", base, "/v", "ProxyEnable"])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    if !enable_out.status.success() {
        return None;
    }
    let enable_txt = String::from_utf8_lossy(&enable_out.stdout);
    if !enable_txt
        .lines()
        .any(|l| l.contains("ProxyEnable") && (l.contains("0x1") || l.trim_end().ends_with(" 1")))
    {
        return None;
    }
    let server_out = std::process::Command::new("reg")
        .args(["query", base, "/v", "ProxyServer"])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    if !server_out.status.success() {
        return None;
    }
    let server_txt = String::from_utf8_lossy(&server_out.stdout);
    for line in server_txt.lines() {
        if line.contains("ProxyServer") {
            if let Some(pos) = line.find("REG_SZ") {
                let val = line[pos + 6..].trim();
                return parse_proxy_server_value(val);
            }
        }
    }
    None
}

#[cfg(not(windows))]
fn system_proxy_url() -> Option<String> {
    std::env::var("HTTPS_PROXY")
        .ok()
        .or_else(|| std::env::var("https_proxy").ok())
        .or_else(|| std::env::var("HTTP_PROXY").ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn build_client(with_system_proxy: bool, timeout_secs: u64) -> Result<reqwest::Client, String> {
    let mut b = reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(timeout_secs));
    if with_system_proxy {
        if let Some(purl) = system_proxy_url() {
            let proxy = reqwest::Proxy::all(&purl)
                .map_err(|e| format!("系统代理地址无效 ({purl}): {e}"))?;
            b = b.proxy(proxy);
        }
    }
    b.build().map_err(|e| format!("HTTP 客户端初始化失败: {e}"))
}

/// Public LXNS endpoints: try OS system proxy first (matches browser behavior on Windows),
/// then fall back to direct / env proxy. Errors are merged honestly for diagnostics.
async fn get_public_json(url: &str, label: &str) -> Result<Value, String> {
    let has_sys = system_proxy_url().is_some();
    let primary = build_client(has_sys, 22)?;
    let primary_res = primary
        .get(url)
        .header("Accept", "application/json")
        .send()
        .await
        .and_then(|r| r.error_for_status());
    match primary_res {
        Ok(resp) => {
            return resp
                .json::<Value>()
                .await
                .map_err(|e| format!("{label} JSON 解析失败: {e}"));
        }
        Err(first_err) => {
            let fallback = build_client(!has_sys, 22)?;
            let second_res = fallback
                .get(url)
                .header("Accept", "application/json")
                .send()
                .await
                .and_then(|r| r.error_for_status());
            match second_res {
                Ok(resp) => resp
                    .json::<Value>()
                    .await
                    .map_err(|e| format!("{label} JSON 解析失败: {e}")),
                Err(second_err) => {
                    let first_desc = if has_sys {
                        format!("系统代理通道失败: {first_err:#}")
                    } else {
                        format!("直连通道失败: {first_err:#}")
                    };
                    let second_desc = if has_sys {
                        format!("直连/环境变量通道失败: {second_err:#}")
                    } else {
                        format!("系统代理通道失败: {second_err:#}")
                    };
                    Err(format!(
                        "{label}在线拉取失败（{first_desc}；{second_desc}）。若本机代理为 TUN/fake-ip 或当前节点故障，可在代理软件中切换节点/规则后重试，或在浏览器打开 {url} 另存为 JSON 后用“导入本地 LXNS 曲库 JSON”导入。"
                    ))
                }
            }
        }
    }
}

pub async fn fetch_lxns_song_list() -> Result<Value, String> {
    let url = format!("{LXNS_BASE}/maimai/song/list?notes=true");
    get_public_json(&url, "LXNS 公共曲库").await
}

pub async fn fetch_lxns_alias_list() -> Result<Value, String> {
    let url = format!("{LXNS_BASE}/maimai/alias/list");
    get_public_json(&url, "LXNS 别名表").await
}

pub async fn fetch_lxns_player_scores(token: &str) -> Result<Value, String> {
    if token.trim().is_empty() {
        return Err("缺少本次会话的 LXNS 个人 API Token".to_string());
    }
    let url = format!("{LXNS_BASE}/user/maimai/player/scores");
    let has_sys = system_proxy_url().is_some();
    let mut last_err: Option<String> = None;
    for attempt_sys in [has_sys, !has_sys] {
        let client = build_client(attempt_sys, 30)?;
        let res = client
            .get(&url)
            .header("Accept", "application/json")
            .header("X-User-Token", token.trim())
            .send()
            .await;
        match res {
            Ok(resp) => {
                let status = resp.status();
                if status == reqwest::StatusCode::UNAUTHORIZED
                    || status == reqwest::StatusCode::FORBIDDEN
                {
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
                return Ok(body);
            }
            Err(e) => {
                last_err = Some(format!("个人成绩请求失败: {e}"));
            }
        }
    }
    Err(last_err.unwrap_or_else(|| "个人成绩请求失败".into()))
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn proxy_server_value_parser_handles_common_forms() {
        assert_eq!(
            parse_proxy_server_value("127.0.0.1:7897").as_deref(),
            Some("http://127.0.0.1:7897")
        );
        assert_eq!(
            parse_proxy_server_value(
                "http=127.0.0.1:7890;https=127.0.0.1:7890;socks=127.0.0.1:7891"
            )
            .as_deref(),
            Some("http://127.0.0.1:7890")
        );
        assert_eq!(
            parse_proxy_server_value("http://127.0.0.1:8080").as_deref(),
            Some("http://127.0.0.1:8080")
        );
        assert_eq!(parse_proxy_server_value("  ").as_deref(), None);
    }
}
