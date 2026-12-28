use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::State;

use crate::commands::DbState;
use crate::db;

const ISSUER_ROOT: &str = "https://auth.diving-fish.com";
pub const DIVINGFISH_CLIENT_ID: &str = "22c9bec89eb7f742a68f8f37ee4e88b7";
const RECORDS_URL: &str = "https://www.diving-fish.com/api/maimaidxprober/player/records";
const OAUTH_SCOPE: &str = "openid prober.records.read";
const USER_AGENT: &str = "MaimaiLab/1.0.0 (+divingfish-oauth-public-client)";

pub struct DivingFishInner {
    pub token_path: PathBuf,
    pub busy: AtomicBool,
    pub cancel: AtomicBool,
    pub token_lock: Mutex<()>,
}

#[derive(Clone)]
pub struct DivingFishState(pub Arc<DivingFishInner>);

impl DivingFishState {
    pub fn new(db_path: &Path) -> Self {
        let dir = db_path
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .to_path_buf();
        Self(Arc::new(DivingFishInner {
            token_path: dir.join("divingfish-oauth.json"),
            busy: AtomicBool::new(false),
            cancel: AtomicBool::new(false),
            token_lock: Mutex::new(()),
        }))
    }
}

struct BusyGuard<'a>(&'a AtomicBool);
impl Drop for BusyGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct TokenFile {
    access_token: String,
    #[serde(default)]
    refresh_token: String,
    expires_at: i64,
    #[serde(default)]
    scope: String,
    #[serde(default)]
    saved_at: i64,
}

struct Endpoints {
    authorization_endpoint: String,
    token_endpoint: String,
    revocation_endpoint: String,
}

fn is_trusted_auth_url(raw: &str) -> bool {
    reqwest::Url::parse(raw)
        .ok()
        .is_some_and(|u| u.scheme() == "https" && u.host_str() == Some("auth.diving-fish.com"))
}

fn http_client(timeout_secs: u64) -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .connect_timeout(Duration::from_secs(15))
        .user_agent(USER_AGENT)
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| format!("初始化 HTTP 客户端失败: {e}"))
}

fn discover(client: &reqwest::blocking::Client) -> Result<Endpoints, String> {
    let url = format!("{ISSUER_ROOT}/.well-known/openid-configuration");
    let resp = client
        .get(&url)
        .send()
        .map_err(|e| format!("无法连接水鱼授权服务器发现文档（请检查网络、DNS 或代理）: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!(
            "读取水鱼 OAuth 发现文档失败：HTTP {}",
            resp.status().as_u16()
        ));
    }
    let doc: Value = resp
        .json()
        .map_err(|e| format!("水鱼发现文档不是有效 JSON: {e}"))?;
    let pick = |key: &str| -> Result<String, String> {
        let s = doc
            .get(key)
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        if s.is_empty() || !is_trusted_auth_url(&s) {
            return Err(format!(
                "发现文档返回的 {key} 缺失或不在受信任的 auth.diving-fish.com 主机下"
            ));
        }
        Ok(s)
    };
    let revocation_endpoint = doc
        .get("revocation_endpoint")
        .and_then(Value::as_str)
        .filter(|s| is_trusted_auth_url(s))
        .map(str::to_string)
        .unwrap_or_else(|| format!("{ISSUER_ROOT}/oauth/revoke"));
    Ok(Endpoints {
        authorization_endpoint: pick("authorization_endpoint")?,
        token_endpoint: pick("token_endpoint")?,
        revocation_endpoint,
    })
}

fn random_hex() -> String {
    format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    )
}

fn base64url_no_pad(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::with_capacity((bytes.len() + 2) / 3 * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = *chunk.get(1).unwrap_or(&0) as u32;
        let b2 = *chunk.get(2).unwrap_or(&0) as u32;
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3f) as usize] as char);
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3f) as usize] as char);
        }
    }
    out
}

fn pkce_challenge(verifier: &str) -> String {
    let digest = Sha256::digest(verifier.as_bytes());
    base64url_no_pad(&digest)
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b'%' if i + 2 < bytes.len() => {
                let h1 = (bytes[i + 1] as char).to_digit(16);
                let h2 = (bytes[i + 2] as char).to_digit(16);
                if let (Some(h1), Some(h2)) = (h1, h2) {
                    out.push(((h1 << 4) | h2) as u8);
                    i += 3;
                } else {
                    out.push(bytes[i]);
                    i += 1;
                }
            }
            other => {
                out.push(other);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn write_html(stream: &mut TcpStream, status: &str, body: &str) {
    let html = format!(
        "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\"><title>MaimaiLab 水鱼授权</title></head><body style=\"font-family:system-ui,'Microsoft YaHei',sans-serif;background:#0f1722;color:#eaf2f8;padding:40px;line-height:1.7\"><h2 style=\"color:#5BDCE6\">{title}</h2><p>{body}</p></body></html>",
        title = html_escape(status),
        body = body
    );
    let resp = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        html.as_bytes().len(),
        html
    );
    let _ = stream.write_all(resp.as_bytes());
    let _ = stream.flush();
}

fn handle_callback_stream(
    stream: &mut TcpStream,
    expected_state: &str,
) -> Option<Result<String, String>> {
    let _ = stream.set_read_timeout(Some(Duration::from_millis(2000)));
    let mut data = Vec::new();
    let mut chunk = [0u8; 2048];
    loop {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                data.extend_from_slice(&chunk[..n]);
                if data.windows(4).any(|w| w == b"\r\n\r\n") || data.len() >= 16384 {
                    break;
                }
            }
            Err(_) => return None,
        }
    }
    let text = String::from_utf8_lossy(&data);
    let line = text.lines().next().unwrap_or("");
    let target = line.split_whitespace().nth(1).unwrap_or("");
    let path = target.split('?').next().unwrap_or("");
    if path != "/callback" {
        let body = "<!doctype html><html><body>404</body></html>";
        let _ = write!(
            stream,
            "HTTP/1.1 404 Not Found\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            body.len(),
            body
        );
        return None;
    }
    let mut params = HashMap::new();
    if let Some(q) = target.split_once('?').map(|(_, q)| q) {
        for pair in q.split('&') {
            if pair.is_empty() {
                continue;
            }
            let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
            params.insert(percent_decode(k), percent_decode(v));
        }
    }
    if params.get("state").map(String::as_str) != Some(expected_state) {
        write_html(stream, "回调校验未通过", "本次请求的 state 与当前授权会话不一致，已被安全丢弃。若这是你刚刚点击授权打开的页面，请回到 MaimaiLab 重新发起连接。");
        return None;
    }
    if let Some(err) = params.get("error") {
        let desc = params
            .get("error_description")
            .map(String::as_str)
            .unwrap_or("");
        write_html(
            stream,
            "水鱼授权未完成",
            &format!(
                "返回信息：{} {}。你可以关闭此页面，回到 MaimaiLab 重新操作。",
                html_escape(err),
                html_escape(desc)
            ),
        );
        return Some(Err(format!(
            "水鱼授权未完成（{err}）。若是误点拒绝，可重新点击连接。"
        )));
    }
    match params.get("code").filter(|c| !c.is_empty()) {
        Some(code) => {
            write_html(stream, "水鱼授权成功", "MaimaiLab 已收到授权码，正在换取令牌并拉取成绩。你可以直接关闭此标签页，回到 MaimaiLab 查看同步结果。");
            Some(Ok(code.clone()))
        }
        None => {
            write_html(
                stream,
                "回调缺少授权码",
                "回调参数中没有 code。请回到 MaimaiLab 重新发起授权。",
            );
            Some(Err("水鱼回调缺少 code 参数".into()))
        }
    }
}

fn open_authorize_url(url: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let candidates = [
            r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
            r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        ];
        for path in candidates {
            if Path::new(path).exists() {
                if std::process::Command::new(path).arg(url).spawn().is_ok() {
                    return Ok(());
                }
            }
        }
        return std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", url])
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("无法打开系统浏览器（rundll32）：{e}"));
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(url)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("无法打开浏览器: {e}"))
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(url)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("无法打开浏览器: {e}"))
    }
}

fn format_oauth_error(prefix: &str, status_u16: u16, body: &str) -> String {
    let v: Value = serde_json::from_str(body).unwrap_or_default();
    let code = v
        .get("error")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let desc = v
        .get("error_description")
        .and_then(Value::as_str)
        .or_else(|| v.get("message").and_then(Value::as_str))
        .unwrap_or("")
        .to_string();
    let hint = match code.as_str() {
        "invalid_client" => {
            "公开客户端认证被拒（公开客户端不能携带 client_secret，或应用已被停用）。"
        }
        "invalid_grant" => "授权码已过期（60 秒有效）、已被使用，或刷新令牌已失效。",
        "invalid_scope" => "申请的权限超出应用已获批的 scope 范围。",
        "slow_down" => "请求过于频繁，触发授权服务器限流，请稍候 1 分钟再试。",
        "consent_required" => "尚未完成用户授权同意。",
        _ => "",
    };
    let short_body: String = body.chars().take(240).collect();
    format!("{prefix}（HTTP {status_u16}）：{code} {desc} {hint} {short_body}")
        .trim()
        .to_string()
}

fn token_post(
    client: &reqwest::blocking::Client,
    endpoint: &str,
    params: &[(&str, &str)],
) -> Result<Value, String> {
    let resp = client
        .post(endpoint)
        .form(params)
        .send()
        .map_err(|e| format!("连接水鱼令牌端点失败: {e}"))?;
    let status = resp.status();
    let text = resp.text().map_err(|e| format!("读取令牌响应失败: {e}"))?;
    if !status.is_success() {
        return Err(format_oauth_error(
            "令牌端点返回错误",
            status.as_u16(),
            &text,
        ));
    }
    serde_json::from_str::<Value>(&text).map_err(|e| format!("令牌端点响应不是有效 JSON: {e}"))
}

fn load_token_file(path: &Path) -> Option<TokenFile> {
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

fn save_token_file(path: &Path, token: &TokenFile) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("无法创建令牌目录: {e}"))?;
    }
    let tmp = path.with_extension("json.tmp");
    let bytes = serde_json::to_vec_pretty(token).map_err(|e| format!("序列化令牌失败: {e}"))?;
    fs::write(&tmp, &bytes).map_err(|e| format!("写入令牌临时文件失败: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    fs::rename(&tmp, path).map_err(|e| format!("原子保存令牌文件失败: {e}"))
}

fn token_from_value(
    v: &Value,
    fallback_refresh: &str,
    fallback_scope: &str,
) -> Result<TokenFile, String> {
    let access_token = v
        .get("access_token")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    if access_token.is_empty() {
        return Err("令牌响应缺少 access_token".into());
    }
    let refresh_token = v
        .get("refresh_token")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .unwrap_or(fallback_refresh)
        .to_string();
    let scope = v
        .get("scope")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .unwrap_or(fallback_scope)
        .to_string();
    if !scope.is_empty() && !scope.split_whitespace().any(|s| s == "prober.records.read") {
        return Err("本次授权范围缺少 prober.records.read 只读成绩权限，未保存令牌。请在授权页勾选成绩读取权限。".into());
    }
    let expires_in = v
        .get("expires_in")
        .and_then(Value::as_i64)
        .or_else(|| {
            v.get("expires_in")
                .and_then(Value::as_f64)
                .map(|f| f as i64)
        })
        .unwrap_or(900)
        .clamp(60, 86400);
    Ok(TokenFile {
        access_token,
        refresh_token,
        expires_at: Utc::now().timestamp() + expires_in,
        scope,
        saved_at: Utc::now().timestamp(),
    })
}

fn run_oauth(inner: &DivingFishInner) -> Result<Value, String> {
    let client = http_client(20)?;
    let endpoints = discover(&client)?;
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .map_err(|e| format!("无法监听 127.0.0.1 随机回环端口: {e}"))?;
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("设置回环端口非阻塞失败: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let redirect_uri = format!("http://127.0.0.1:{port}/callback");
    let state_str = random_hex();
    let verifier = random_hex();
    let challenge = pkce_challenge(&verifier);
    let nonce = random_hex();

    let mut auth_url = reqwest::Url::parse(&endpoints.authorization_endpoint)
        .map_err(|e| format!("授权端点 URL 无效: {e}"))?;
    auth_url
        .query_pairs_mut()
        .append_pair("response_type", "code")
        .append_pair("client_id", DIVINGFISH_CLIENT_ID)
        .append_pair("redirect_uri", &redirect_uri)
        .append_pair("scope", OAUTH_SCOPE)
        .append_pair("state", &state_str)
        .append_pair("nonce", &nonce)
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "S256");

    open_authorize_url(auth_url.as_str())?;

    let deadline = Instant::now() + Duration::from_secs(180);
    let mut code: Option<String> = None;
    while Instant::now() < deadline {
        if inner.cancel.load(Ordering::SeqCst) {
            return Err("已取消本次水鱼授权。".into());
        }
        match listener.accept() {
            Ok((mut stream, peer)) => {
                if peer.ip().is_loopback() {
                    if let Some(res) = handle_callback_stream(&mut stream, &state_str) {
                        code = Some(res?);
                        break;
                    }
                }
            }
            Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(80));
            }
            Err(e) => return Err(format!("读取授权回调失败: {e}")),
        }
    }
    let code = code.ok_or("等待水鱼授权回调超时（3 分钟）。若浏览器未自动打开或你中断了操作，请点击「取消授权」后重新连接。")?;
    let value = token_post(
        &client,
        &endpoints.token_endpoint,
        &[
            ("grant_type", "authorization_code"),
            ("code", &code),
            ("redirect_uri", &redirect_uri),
            ("client_id", DIVINGFISH_CLIENT_ID),
            ("code_verifier", &verifier),
        ],
    )?;
    let tf = token_from_value(&value, "", OAUTH_SCOPE)?;
    {
        let _guard = inner.token_lock.lock().unwrap_or_else(|e| e.into_inner());
        if inner.cancel.load(Ordering::SeqCst) {
            // 已签发 token 但用户取消：释放锁后尽力在服务端撤销，避免遗留孤儿令牌链；本地绝不落盘。
            drop(_guard);
            let (tok, hint) = if !tf.refresh_token.is_empty() {
                (tf.refresh_token.as_str(), "refresh_token")
            } else {
                (tf.access_token.as_str(), "access_token")
            };
            if !tok.is_empty() {
                let _ = client
                    .post(&endpoints.revocation_endpoint)
                    .form(&[
                        ("token", tok),
                        ("token_type_hint", hint),
                        ("client_id", DIVINGFISH_CLIENT_ID),
                    ])
                    .send();
            }
            return Err("授权已取消，令牌未写入本地（已尝试在服务端撤销本次签发）".into());
        }
        save_token_file(&inner.token_path, &tf)?;
    }
    Ok(json!({
        "scope": tf.scope,
        "expiresAt": DateTime::<Utc>::from_timestamp(tf.expires_at, 0).map(|d| d.to_rfc3339()),
        "hasRefreshToken": !tf.refresh_token.is_empty()
    }))
}

fn refresh_locked(
    inner: &DivingFishInner,
    client: &reqwest::blocking::Client,
    current: &TokenFile,
    endpoint: &str,
) -> Result<TokenFile, String> {
    if current.refresh_token.trim().is_empty() {
        return Err("水鱼授权缺少 refresh_token（有效期 30 天），请重新连接授权。".into());
    }
    let value = token_post(
        client,
        endpoint,
        &[
            ("grant_type", "refresh_token"),
            ("refresh_token", &current.refresh_token),
            ("client_id", DIVINGFISH_CLIENT_ID),
        ],
    )
    .map_err(|e| {
        format!("{e}。若为 refresh_token 过期、撤销或轮换冲突，请重新点击「连接水鱼并同步」。")
    })?;
    let tf = token_from_value(&value, &current.refresh_token, &current.scope)?;
    save_token_file(&inner.token_path, &tf)?;
    Ok(tf)
}

fn ensure_valid_access_token(inner: &DivingFishInner) -> Result<String, String> {
    let _guard = inner.token_lock.lock().unwrap_or_else(|e| e.into_inner());
    let tf = load_token_file(&inner.token_path)
        .ok_or("尚未连接水鱼授权，请先点击「连接水鱼并同步」完成官方 OAuth 授权")?;
    let now_ts = Utc::now().timestamp();
    if now_ts + 60 < tf.expires_at && !tf.access_token.is_empty() {
        return Ok(tf.access_token);
    }
    let client = http_client(20)?;
    let endpoints = discover(&client)?;
    let refreshed = refresh_locked(inner, &client, &tf, &endpoints.token_endpoint)?;
    Ok(refreshed.access_token)
}

fn refresh_after_401(inner: &DivingFishInner, used_token: &str) -> Result<String, String> {
    let _guard = inner.token_lock.lock().unwrap_or_else(|e| e.into_inner());
    let tf =
        load_token_file(&inner.token_path).ok_or("本地水鱼令牌文件已不存在，请重新连接授权")?;
    let now_ts = Utc::now().timestamp();
    if tf.access_token != used_token && now_ts + 60 < tf.expires_at {
        return Ok(tf.access_token);
    }
    let client = http_client(20)?;
    let endpoints = discover(&client)?;
    let refreshed = refresh_locked(inner, &client, &tf, &endpoints.token_endpoint)?;
    Ok(refreshed.access_token)
}

fn fetch_records_once(
    client: &reqwest::blocking::Client,
    token: &str,
) -> Result<reqwest::blocking::Response, String> {
    client
        .get(RECORDS_URL)
        .bearer_auth(token)
        .send()
        .map_err(|e| format!("请求水鱼个人成绩接口失败（网络超时或服务不可达）: {e}"))
}

fn records_error_message(status_u16: u16, text: &str) -> String {
    let v: Value = serde_json::from_str(text).unwrap_or_default();
    let msg = v
        .get("message")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let detail = if msg.is_empty() {
        text.chars().take(200).collect::<String>()
    } else {
        msg
    };
    match status_u16 {
        429 => format!("水鱼成绩接口限流或今日配额已达上限，请稍后再试（不要频繁重试）。{detail}"),
        403 => format!("水鱼拒绝读取成绩（HTTP 403）：{detail}。若提示未同意用户协议，请先在浏览器登录水鱼查分器同意用户协议；若提示缺少权限，请重新授权。"),
        401 => format!("水鱼访问令牌无效（HTTP 401）：{detail}。请重新连接授权。"),
        _ => format!("拉取水鱼成绩失败（HTTP {status_u16}）：{detail}"),
    }
}

fn fetch_records(inner: &DivingFishInner) -> Result<Value, String> {
    let client = http_client(90)?;
    let mut token = ensure_valid_access_token(inner)?;
    let mut resp = fetch_records_once(&client, &token)?;
    if resp.status().as_u16() == 401 {
        token = refresh_after_401(inner, &token)?;
        resp = fetch_records_once(&client, &token)?;
    }
    let status = resp.status().as_u16();
    let text = resp
        .text()
        .map_err(|e| format!("读取水鱼成绩响应失败: {e}"))?;
    if !(200..300).contains(&status) {
        return Err(records_error_message(status, &text));
    }
    let value: Value =
        serde_json::from_str(&text).map_err(|e| format!("水鱼成绩响应不是有效 JSON: {e}"))?;
    if value.get("records").and_then(Value::as_array).is_none() {
        return Err(format!(
            "水鱼成绩响应缺少 records 数组：{}",
            text.chars().take(200).collect::<String>()
        ));
    }
    Ok(value)
}

fn current_profile_id(conn: &rusqlite::Connection) -> Result<String, String> {
    crate::db::current_profile_id(conn).map_err(String::from)
}

fn status_json(inner: &DivingFishInner) -> Value {
    let tf = load_token_file(&inner.token_path);
    let now_ts = Utc::now().timestamp();
    let has_token_file = tf.is_some();
    let has_refresh = tf.as_ref().is_some_and(|t| !t.refresh_token.is_empty());
    let access_valid = tf
        .as_ref()
        .is_some_and(|t| now_ts + 60 < t.expires_at && !t.access_token.is_empty());
    let expires_at = tf
        .as_ref()
        .and_then(|t| DateTime::<Utc>::from_timestamp(t.expires_at, 0))
        .map(|d| d.to_rfc3339());
    json!({
        "configured": true,
        "clientId": DIVINGFISH_CLIENT_ID,
        "hasTokenFile": has_token_file,
        "hasRefreshToken": has_refresh,
        "accessTokenValid": access_valid,
        "connected": has_refresh || access_valid,
        "expiresAt": expires_at,
        "scope": tf.as_ref().map(|t| t.scope.clone()).unwrap_or_default(),
        "busy": inner.busy.load(Ordering::SeqCst),
        "tokenStorage": "db_sibling_file_excluded_from_backup"
    })
}

#[tauri::command]
pub async fn divingfish_oauth_status(state: State<'_, DivingFishState>) -> Result<Value, String> {
    Ok(status_json(&state.0))
}

#[tauri::command]
pub async fn divingfish_connect_and_sync(
    state: State<'_, DivingFishState>,
    db_state: State<'_, DbState>,
) -> Result<Value, String> {
    if state
        .0
        .busy
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("已有水鱼授权或同步任务正在进行中，请勿重复点击。".into());
    }
    let _busy_guard = BusyGuard(&state.0.busy);
    state.0.cancel.store(false, Ordering::SeqCst);
    let inner = state.0.clone();
    let body = tauri::async_runtime::spawn_blocking(move || -> Result<Value, String> {
        let _auth_meta = run_oauth(&inner)?;
        fetch_records(&inner)
    })
    .await
    .map_err(|e| format!("水鱼授权任务异常中止: {e}"))??;

    let conn = db_state.0.lock().map_err(|e| e.to_string())?;
    let profile_id = current_profile_id(&conn)?;
    let report = db::sync_divingfish_scores(&conn, &profile_id, &body)?;
    Ok(json!({ "report": report, "bundle": db::bundle(&conn)? }))
}

#[tauri::command]
pub async fn divingfish_sync_now(
    state: State<'_, DivingFishState>,
    db_state: State<'_, DbState>,
) -> Result<Value, String> {
    if state
        .0
        .busy
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("已有水鱼授权或同步任务正在进行中，请勿重复点击。".into());
    }
    let _busy_guard = BusyGuard(&state.0.busy);
    state.0.cancel.store(false, Ordering::SeqCst);
    let inner = state.0.clone();
    let body = tauri::async_runtime::spawn_blocking(move || fetch_records(&inner))
        .await
        .map_err(|e| format!("水鱼同步任务异常中止: {e}"))??;

    let conn = db_state.0.lock().map_err(|e| e.to_string())?;
    let profile_id = current_profile_id(&conn)?;
    let report = db::sync_divingfish_scores(&conn, &profile_id, &body)?;
    Ok(json!({ "report": report, "bundle": db::bundle(&conn)? }))
}

#[tauri::command]
pub async fn divingfish_cancel_oauth(state: State<'_, DivingFishState>) -> Result<Value, String> {
    state.0.cancel.store(true, Ordering::SeqCst);
    Ok(json!({ "cancelled": true }))
}

#[tauri::command]
pub async fn divingfish_disconnect(state: State<'_, DivingFishState>) -> Result<Value, String> {
    // 与授权/同步共用 busy 互斥，防止“同步刷新刚完成又把新 refresh token 写回磁盘，但 UI 已显示断开”的竞态。
    if state
        .0
        .busy
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("当前有水鱼授权或同步任务正在进行中，请等待完成后再断开（若是授权等待中，可先点击取消授权）。".into());
    }
    let _busy_guard = BusyGuard(&state.0.busy);
    state.0.cancel.store(true, Ordering::SeqCst);
    let inner = state.0.clone();
    let result = tauri::async_runtime::spawn_blocking(move || perform_disconnect(&inner))
        .await
        .map_err(|e| format!("断开水鱼任务异常: {e}"));
    state.0.cancel.store(false, Ordering::SeqCst);
    result?
}

fn perform_disconnect(inner: &DivingFishInner) -> Result<Value, String> {
    // token_lock 保证与 ensure_valid_access_token / refresh_after_401 的写盘互斥；
    // 先删本地文件再尝试远端撤销：即使断网或远端超时，本机也确定处于已清除状态。
    let _guard = inner.token_lock.lock().unwrap_or_else(|e| e.into_inner());
    let tf = load_token_file(&inner.token_path);
    if inner.token_path.exists() {
        fs::remove_file(&inner.token_path).map_err(|e| format!("删除本地令牌文件失败: {e}"))?;
    }
    let tmp_path = inner.token_path.with_extension("json.tmp");
    if tmp_path.exists() {
        let _ = fs::remove_file(&tmp_path);
    }
    let mut remote_revoked = false;
    let mut note = "本地令牌已清除".to_string();
    if let Some(tf) = tf {
        let (tok, hint) = if !tf.refresh_token.is_empty() {
            (tf.refresh_token, "refresh_token")
        } else {
            (tf.access_token, "access_token")
        };
        if !tok.is_empty() {
            if let Ok(client) = http_client(10) {
                if let Ok(endpoints) = discover(&client) {
                    let resp = client
                        .post(&endpoints.revocation_endpoint)
                        .form(&[
                            ("token", tok.as_str()),
                            ("token_type_hint", hint),
                            ("client_id", DIVINGFISH_CLIENT_ID),
                        ])
                        .send();
                    match resp {
                        Ok(r) if r.status().is_success() => {
                            remote_revoked = true;
                            note = "本地令牌已清除，并已在水鱼服务器撤销授权（Access Token 最长 15 分钟内自然失效）".into();
                        }
                        Ok(r) => note = format!("本地令牌已清除，远端撤销接口返回 HTTP {}，也可在水鱼账号设置页手动撤销", r.status().as_u16()),
                        Err(e) => note = format!("本地令牌已清除，但远端撤销请求失败（网络原因），可在水鱼账号设置页手动撤销：{e}"),
                    }
                } else {
                    note = "本地令牌已清除（无法连接授权服务器，远端撤销未完成；可在水鱼账号设置页手动撤销）".into();
                }
            } else {
                note = "本地令牌已清除（本地 HTTP 组件初始化失败，远端撤销未完成；可在水鱼账号设置页手动撤销）".into();
            }
        }
    }
    Ok(json!({ "disconnected": true, "remoteRevoked": remote_revoked, "message": note }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn disconnect_removes_token_and_tmp_files_offline() {
        let dir =
            std::env::temp_dir().join(format!("df-disc-test-{}", uuid::Uuid::new_v4().simple()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("divingfish-oauth.json");
        let tf = TokenFile {
            access_token: "".into(),
            refresh_token: "".into(),
            expires_at: 1,
            scope: "".into(),
            saved_at: 0,
        };
        save_token_file(&path, &tf).unwrap();
        let tmp_path = path.with_extension("json.tmp");
        fs::write(&tmp_path, b"leftover-tmp").unwrap();
        let inner = DivingFishInner {
            token_path: path.clone(),
            busy: AtomicBool::new(false),
            cancel: AtomicBool::new(false),
            token_lock: Mutex::new(()),
        };
        let res = perform_disconnect(&inner).unwrap();
        assert_eq!(res["disconnected"], true);
        assert!(!path.exists(), "本地令牌文件应被删除");
        assert!(!tmp_path.exists(), "残留临时令牌文件应被一并清理");
        assert!(!inner.busy.load(Ordering::SeqCst));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn pkce_rfc7636_vector_and_length() {
        let verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1g";
        assert_eq!(
            pkce_challenge(verifier),
            "FjxBwVnLJ3ACPrF6UV44eOkiaMtoaDAD9IIAV-4_Fko"
        );
        assert_eq!(
            pkce_challenge(""),
            "47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU"
        );
        let random_v = random_hex();
        assert_eq!(random_v.len(), 64);
        assert!(random_v.chars().all(|c| c.is_ascii_hexdigit()));
        assert_eq!(pkce_challenge(&random_v).len(), 43);
        assert!(!base64url_no_pad(&[0xff, 0xee, 0xdd, 0x01]).contains('='));
    }

    #[test]
    fn percent_decode_utf8_plus_and_malformed() {
        assert_eq!(percent_decode("Altale+%26+%E8%8A%B1"), "Altale & 花");
        assert_eq!(percent_decode("abc%2Fdef"), "abc/def");
        assert_eq!(percent_decode("bad%zz"), "bad%zz");
    }

    #[test]
    fn token_file_roundtrip_and_status_never_leaks_secret() {
        let dir = std::env::temp_dir().join(format!(
            "ml-df-token-test-{}",
            uuid::Uuid::new_v4().simple()
        ));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("divingfish-oauth.json");
        let tf = TokenFile {
            access_token: "SECRET_ACCESS_TOKEN_SHOULD_NEVER_LEAK".into(),
            refresh_token: "SECRET_REFRESH_TOKEN_SHOULD_NEVER_LEAK".into(),
            expires_at: Utc::now().timestamp() + 900,
            scope: "openid prober.records.read".into(),
            saved_at: Utc::now().timestamp(),
        };
        save_token_file(&path, &tf).unwrap();
        let loaded = load_token_file(&path).unwrap();
        assert_eq!(loaded.access_token, tf.access_token);
        assert_eq!(loaded.refresh_token, tf.refresh_token);
        let inner = DivingFishInner {
            token_path: path.clone(),
            busy: AtomicBool::new(false),
            cancel: AtomicBool::new(false),
            token_lock: Mutex::new(()),
        };
        let status = status_json(&inner);
        assert_eq!(status["connected"], true);
        assert_eq!(status["accessTokenValid"], true);
        let text = status.to_string();
        assert!(!text.contains("SECRET_ACCESS_TOKEN"));
        assert!(!text.contains("SECRET_REFRESH_TOKEN"));
        let _ = fs::remove_dir_all(dir);
    }

    fn send_request_and_handle(
        request: &str,
        expected_state: &str,
    ) -> (Option<Result<String, String>>, String) {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let addr = listener.local_addr().unwrap();
        let req = request.to_string();
        let handle = std::thread::spawn(move || {
            let mut client = std::net::TcpStream::connect(addr).unwrap();
            client.write_all(req.as_bytes()).unwrap();
            let mut buf = Vec::new();
            let _ = client.read_to_end(&mut buf);
            String::from_utf8_lossy(&buf).into_owned()
        });
        let (mut server, _) = listener.accept().unwrap();
        let result = handle_callback_stream(&mut server, expected_state);
        drop(server);
        let response = handle.join().unwrap();
        (result, response)
    }

    #[test]
    fn callback_state_csrf_and_error_handling() {
        let (ok_res, ok_html) = send_request_and_handle(
            "GET /callback?code=code%2B123&state=good HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
            "good",
        );
        assert_eq!(ok_res, Some(Ok("code+123".into())));
        assert!(ok_html.contains("MaimaiLab"));

        let (bad_state_res, bad_state_html) = send_request_and_handle(
            "GET /callback?code=evil&state=wrong HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
            "good",
        );
        assert!(
            bad_state_res.is_none(),
            "CSRF mismatched state must be ignored, not abort"
        );
        assert!(bad_state_html.contains("state"));

        let (deny_res, _) = send_request_and_handle(
            "GET /callback?error=access_denied&state=good HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
            "good",
        );
        assert!(matches!(deny_res, Some(Err(_))));

        let (favicon_res, favicon_status) = send_request_and_handle(
            "GET /favicon.ico HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
            "good",
        );
        assert!(favicon_res.is_none());
        assert!(favicon_status.starts_with("HTTP/1.1 404"));
    }
}
