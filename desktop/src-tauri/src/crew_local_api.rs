use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

use crate::session_store::SessionStore;
use crate::teammates_trace::redact_secret_tokens;

const MAX_ACTIVE_CONNECTIONS: usize = 16;

fn api_error_json(message: &str) -> String {
    serde_json::json!({
        "ok": false,
        "error": redact_secret_tokens(message),
    })
    .to_string()
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalApiConfig {
    pub enabled: bool,
    pub bind_addr: String,
    pub max_runs_per_hour: usize,
    pub allow_remote_approvals: bool,
    pub token_preview: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum ApiAuthDecision {
    Allowed,
    ForbiddenOriginOrHost(&'static str),
    Unauthorized,
    RateLimited,
}

pub struct CrewLocalApiGuard {
    token: String,
    max_runs_per_hour: usize,
    timestamps_ms: VecDeque<i64>,
}

impl CrewLocalApiGuard {
    pub fn new(token: String, max_runs_per_hour: usize) -> Self {
        Self {
            token,
            max_runs_per_hour: max_runs_per_hour.max(1),
            timestamps_ms: VecDeque::new(),
        }
    }

    pub fn set_limit(&mut self, max_runs_per_hour: usize) {
        self.max_runs_per_hour = max_runs_per_hour.clamp(1, 500);
    }

    pub fn authorize(
        &mut self,
        origin_header: Option<&str>,
        host_header: Option<&str>,
        auth_header: Option<&str>,
        now_ms: i64,
        count_rate_limit: bool,
    ) -> ApiAuthDecision {
        if origin_header.is_some_and(|v| !v.trim().is_empty()) {
            return ApiAuthDecision::ForbiddenOriginOrHost("Origin header is forbidden");
        }
        let host = host_header.unwrap_or("").trim().to_ascii_lowercase();
        let is_loopback = host.starts_with("127.0.0.1:")
            || host == "127.0.0.1"
            || host.starts_with("localhost:")
            || host == "localhost"
            || host.starts_with("[::1]:")
            || host == "[::1]";
        if !is_loopback {
            return ApiAuthDecision::ForbiddenOriginOrHost("Host must be loopback");
        }
        let expected = format!("Bearer {}", self.token);
        if auth_header.map(str::trim) != Some(expected.as_str()) {
            return ApiAuthDecision::Unauthorized;
        }
        if !count_rate_limit {
            return ApiAuthDecision::Allowed;
        }
        let cutoff = now_ms - 3_600_000;
        while self.timestamps_ms.front().is_some_and(|&ts| ts < cutoff) {
            self.timestamps_ms.pop_front();
        }
        if self.timestamps_ms.len() >= self.max_runs_per_hour {
            return ApiAuthDecision::RateLimited;
        }
        self.timestamps_ms.push_back(now_ms);
        ApiAuthDecision::Allowed
    }
}

fn ensure_local_api_table(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        r#"
CREATE TABLE IF NOT EXISTS crew_local_api_prefs (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 0,
  max_runs_per_hour INTEGER NOT NULL DEFAULT 30,
  allow_remote_approvals INTEGER NOT NULL DEFAULT 0,
  preferred_port INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
"#,
    )?;
    let mut has_port = false;
    if let Ok(mut stmt) = conn.prepare("PRAGMA table_info(crew_local_api_prefs)") {
        if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(1)) {
            for col in rows.flatten() {
                if col == "preferred_port" {
                    has_port = true;
                }
            }
        }
    }
    if !has_port {
        let _ = conn.execute(
            "ALTER TABLE crew_local_api_prefs ADD COLUMN preferred_port INTEGER NOT NULL DEFAULT 0",
            [],
        );
    }
    Ok(())
}

fn save_prefs_db(
    conn: &Connection,
    enabled: bool,
    max_runs_per_hour: usize,
    allow_remote_approvals: bool,
    preferred_port: u16,
) -> rusqlite::Result<()> {
    ensure_local_api_table(conn)?;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    conn.execute(
        "INSERT OR REPLACE INTO crew_local_api_prefs (id, enabled, max_runs_per_hour, allow_remote_approvals, preferred_port, updated_at)
         VALUES (1, ?1, ?2, ?3, ?4, ?5)",
        params![
            i64::from(enabled),
            max_runs_per_hour.clamp(1, 500) as i64,
            i64::from(allow_remote_approvals),
            i64::from(preferred_port),
            now,
        ],
    )?;
    Ok(())
}

fn load_prefs_db(conn: &Connection) -> Option<(bool, usize, bool, u16)> {
    let _ = ensure_local_api_table(conn);
    conn.query_row(
        "SELECT enabled, max_runs_per_hour, allow_remote_approvals, preferred_port FROM crew_local_api_prefs WHERE id = 1",
        [],
        |r| {
            Ok((
                r.get::<_, i64>(0)? != 0,
                (r.get::<_, i64>(1)?.clamp(1, 500)) as usize,
                r.get::<_, i64>(2)? != 0,
                r.get::<_, i64>(3).unwrap_or(0).clamp(0, 65_535) as u16,
            ))
        },
    )
    .ok()
}

fn load_or_create_token(path: &PathBuf) -> String {
    if let Ok(existing) = std::fs::read_to_string(path) {
        let clean = existing.trim();
        if clean.len() >= 16 {
            return clean.to_string();
        }
    }
    let token = format!("vg_local_{}", uuid::Uuid::new_v4().simple());
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        if let Ok(mut file) = std::fs::OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .mode(0o600)
            .open(path)
        {
            let _ = file.write_all(token.as_bytes());
        }
    }
    #[cfg(not(unix))]
    {
        let _ = std::fs::write(path, &token);
    }
    token
}

fn queue_watch_check(conn: &rusqlite::Connection, id: &str) -> rusqlite::Result<usize> {
    conn.execute("UPDATE teammate_watches SET next_run_at=1 WHERE watch_id=?1 AND enabled=1 AND next_run_at IS NOT NULL", [id])
}

fn dispatch_api_route(
    app: Option<&AppHandle>,
    allow_remote_approvals: bool,
    method: &str,
    path: &str,
    body_bytes: &[u8],
) -> (&'static str, String) {
    match (method, path) {
        ("GET", "/v1/health") => (
            "200 OK",
            serde_json::json!({
                "ok": true,
                "service": "vibegrid-crew-local-api",
                "remoteApprovalsEnabled": allow_remote_approvals,
                "endpoints": ["/v1/health", "/v1/teammates", "/v1/tasks", "/v1/watch/:id", "/v1/message", "/v1/approval"]
            })
            .to_string(),
        ),
        ("GET", "/v1/teammates") => {
            let mut items = Vec::new();
            if let Some(app_handle) = app {
                if let Some(store) = app_handle.try_state::<SessionStore>() {
                    if let Ok(conn) = store.lock_conn() {
                        if let Ok(mut stmt) = conn.prepare(
                            "SELECT id, name, role, status FROM teammate_profiles ORDER BY kind ASC, name ASC",
                        ) {
                            let rows = stmt
                                .query_map([], |r| {
                                    Ok(serde_json::json!({
                                        "id": r.get::<_, String>(0)?,
                                        "name": r.get::<_, String>(1)?,
                                        "role": r.get::<_, String>(2)?,
                                        "status": r.get::<_, String>(3)?,
                                    }))
                                })
                                .ok();
                            if let Some(iter) = rows {
                                items = iter.filter_map(Result::ok).collect();
                            }
                        }
                    }
                }
            }
            (
                "200 OK",
                serde_json::json!({ "ok": true, "teammates": items }).to_string(),
            )
        }
        ("GET", "/v1/tasks") => {
            let mut items = Vec::new();
            if let Some(app_handle) = app {
                if let Some(store) = app_handle.try_state::<SessionStore>() {
                    if let Ok(conn) = store.lock_conn() {
                        if let Ok(mut stmt) = conn.prepare(
                            "SELECT task_id, teammate_id, title, state FROM teammate_tasks ORDER BY updated_at DESC LIMIT 50",
                        ) {
                            let rows = stmt
                                .query_map([], |r| {
                                    Ok(serde_json::json!({
                                        "taskId": r.get::<_, String>(0)?,
                                        "teammateId": r.get::<_, String>(1)?,
                                        "title": redact_secret_tokens(&r.get::<_, String>(2)?),
                                        "state": r.get::<_, String>(3)?,
                                    }))
                                })
                                .ok();
                            if let Some(iter) = rows {
                                items = iter.filter_map(Result::ok).collect();
                            }
                        }
                    }
                }
            }
            (
                "200 OK",
                serde_json::json!({ "ok": true, "tasks": items }).to_string(),
            )
        }
        ("POST", route) if route.starts_with("/v1/watch/") => {
            let id = &route["/v1/watch/".len()..];
            if id.is_empty() || id.len()>128 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b==b'-' || b==b'_') {
                return ("400 Bad Request", r#"{"ok":false}"#.into());
            }
            let changed = app.and_then(|a|a.try_state::<SessionStore>()).and_then(|store|{
                let conn=store.lock_conn().ok()?;
                queue_watch_check(&conn,id).ok()
            });
            match changed {
                Some(1)=>("202 Accepted", r#"{"ok":true}"#.into()),
                Some(_)=>("404 Not Found", r#"{"ok":false,"error":"watch unavailable"}"#.into()),
                None=>("503 Service Unavailable", r#"{"ok":false}"#.into()),
            }
        }
        ("POST", "/v1/message") => {
            let parsed = serde_json::from_slice::<serde_json::Value>(body_bytes).ok();
            let teammate_id = parsed
                .as_ref()
                .and_then(|v| v.get("teammateId"))
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let text = parsed
                .as_ref()
                .and_then(|v| v.get("text"))
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty());
            match (teammate_id, text) {
                (Some(tid), Some(msg)) => {
                    if let Some(app_handle) = app {
                        let exists = if let Some(store) = app_handle.try_state::<SessionStore>() {
                            store
                                .lock_conn()
                                .ok()
                                .and_then(|conn| {
                                    conn.query_row(
                                        "SELECT 1 FROM teammate_profiles WHERE id = ?1 LIMIT 1",
                                        params![tid],
                                        |_| Ok(true),
                                    )
                                    .ok()
                                })
                                .unwrap_or(false)
                        } else {
                            false
                        };
                        if !exists {
                            return (
                                "404 Not Found",
                                r#"{"ok":false,"error":"unknown teammateId"}"#.to_string(),
                            );
                        }
                        let Some(target) = crate::window::primary_workspace_window(app_handle)
                        else {
                            return (
                                "503 Service Unavailable",
                                r#"{"ok":false,"error":"no active workspace window to deliver message"}"#
                                    .to_string(),
                            );
                        };
                        let payload = serde_json::json!({ "teammateId": tid, "text": msg });
                        let _ = app_handle.emit_to(
                            target.label(),
                            "crew_local_api_message",
                            &payload,
                        );
                    }
                    (
                        "202 Accepted",
                        r#"{"ok":true,"dispatched":true}"#.to_string(),
                    )
                }
                _ => (
                    "400 Bad Request",
                    r#"{"ok":false,"error":"teammateId and text are required"}"#.to_string(),
                ),
            }
        }
        ("POST", "/v1/approval") => {
            if !allow_remote_approvals {
                return (
                    "403 Forbidden",
                    r#"{"ok":false,"error":"remote approvals are disabled in Crew Integrations"}"#
                        .to_string(),
                );
            }
            let parsed = serde_json::from_slice::<serde_json::Value>(body_bytes).ok();
            let session_id = parsed
                .as_ref()
                .and_then(|v| v.get("sessionId"))
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let request_id = parsed
                .as_ref()
                .and_then(|v| v.get("requestId"))
                .and_then(|v| v.as_i64());
            let decision = parsed
                .as_ref()
                .and_then(|v| v.get("decision"))
                .and_then(|v| v.as_str())
                .filter(|d| *d == "allow" || *d == "deny");
            match (session_id, request_id, decision) {
                (Some(sid), Some(rid), Some(dec)) => {
                    if let Some(app_handle) = app {
                        let Some(target) = crate::window::primary_workspace_window(app_handle)
                        else {
                            return (
                                "503 Service Unavailable",
                                r#"{"ok":false,"error":"no active workspace window to deliver approval"}"#
                                    .to_string(),
                            );
                        };
                        let payload = serde_json::json!({
                            "sessionId": sid,
                            "requestId": rid,
                            "decision": dec,
                        });
                        let _ = app_handle.emit_to(
                            target.label(),
                            "crew_local_api_approval",
                            &payload,
                        );
                    }
                    (
                        "202 Accepted",
                        r#"{"ok":true,"resolved":true}"#.to_string(),
                    )
                }
                _ => (
                    "400 Bad Request",
                    r#"{"ok":false,"error":"sessionId, requestId and decision (allow|deny) are required"}"#
                        .to_string(),
                ),
            }
        }
        _ => (
            "404 Not Found",
            r#"{"ok":false,"error":"unknown endpoint"}"#.to_string(),
        ),
    }
}

fn handle_http_connection(
    mut stream: TcpStream,
    guard: &Arc<Mutex<CrewLocalApiGuard>>,
    allow_remote_approvals: &Arc<AtomicBool>,
    app: Option<&AppHandle>,
) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
    let mut reader = BufReader::new(match stream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    });
    let mut request_line = String::new();
    if reader.read_line(&mut request_line).is_err() {
        return;
    }
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("GET").to_string();
    let path = parts
        .next()
        .unwrap_or("/")
        .split('?')
        .next()
        .unwrap_or("/")
        .to_string();

    let mut origin: Option<String> = None;
    let mut host: Option<String> = None;
    let mut auth: Option<String> = None;
    let mut content_length: usize = 0;
    for _ in 0..64 {
        let mut line = String::new();
        match reader.read_line(&mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                let trimmed = line.trim();
                if trimmed.is_empty() {
                    break;
                }
                if let Some((k, v)) = trimmed.split_once(':') {
                    match k.trim().to_ascii_lowercase().as_str() {
                        "origin" => origin = Some(v.trim().to_string()),
                        "host" => host = Some(v.trim().to_string()),
                        "authorization" => auth = Some(v.trim().to_string()),
                        "content-length" => {
                            content_length = v.trim().parse::<usize>().unwrap_or(0).min(65_536);
                        }
                        _ => {}
                    }
                }
            }
        }
    }

    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let count_rate_limit = !(method == "GET" && path == "/v1/health");
    let decision = guard
        .lock()
        .map(|mut g| {
            g.authorize(
                origin.as_deref(),
                host.as_deref(),
                auth.as_deref(),
                now_ms,
                count_rate_limit,
            )
        })
        .unwrap_or(ApiAuthDecision::Unauthorized);

    let (status, body) = match decision {
        ApiAuthDecision::Allowed => {
            let mut body_buf = vec![0u8; content_length];
            if content_length > 0 && reader.read_exact(&mut body_buf).is_err() {
                (
                    "400 Bad Request",
                    r#"{"ok":false,"error":"incomplete request body"}"#.to_string(),
                )
            } else {
                dispatch_api_route(
                    app,
                    allow_remote_approvals.load(Ordering::Acquire),
                    &method,
                    &path,
                    &body_buf,
                )
            }
        }
        ApiAuthDecision::ForbiddenOriginOrHost(reason) => ("403 Forbidden", api_error_json(reason)),
        ApiAuthDecision::Unauthorized => {
            ("401 Unauthorized", api_error_json("invalid bearer token"))
        }
        ApiAuthDecision::RateLimited => (
            "429 Too Many Requests",
            api_error_json("hourly rate limit exceeded"),
        ),
    };
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(response.as_bytes());
}

struct RunningServer {
    bind_addr: String,
    port: u16,
    stop: Arc<AtomicBool>,
}

struct ConnectionPermit(Arc<AtomicUsize>);

impl Drop for ConnectionPermit {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::AcqRel);
    }
}

pub struct CrewLocalApiState {
    pub max_runs_per_hour: Mutex<usize>,
    pub allow_remote_approvals: Arc<AtomicBool>,
    pub preferred_port: Mutex<u16>,
    pub token: Mutex<Option<String>>,
    hydrated: AtomicBool,
    guard: Mutex<Option<Arc<Mutex<CrewLocalApiGuard>>>>,
    server: Mutex<Option<RunningServer>>,
}

impl Default for CrewLocalApiState {
    fn default() -> Self {
        Self {
            max_runs_per_hour: Mutex::new(30),
            allow_remote_approvals: Arc::new(AtomicBool::new(false)),
            preferred_port: Mutex::new(0),
            token: Mutex::new(None),
            hydrated: AtomicBool::new(false),
            guard: Mutex::new(None),
            server: Mutex::new(None),
        }
    }
}

impl CrewLocalApiState {
    fn ensure_token(&self, app: &AppHandle) -> String {
        if let Ok(mut guard) = self.token.lock() {
            if let Some(ref t) = *guard {
                return t.clone();
            }
            let path = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir())
                .join("crew-local-api.token");
            let tok = load_or_create_token(&path);
            *guard = Some(tok.clone());
            return tok;
        }
        format!("vg_local_{}", uuid::Uuid::new_v4().simple())
    }

    fn hydrate_from_db_once(&self, app: &AppHandle) {
        if self.hydrated.swap(true, Ordering::AcqRel) {
            return;
        }
        let persisted = if let Some(store) = app.try_state::<SessionStore>() {
            store.lock_conn().ok().and_then(|conn| load_prefs_db(&conn))
        } else {
            None
        };
        let Some((enabled, max_runs, allow_approvals, port)) = persisted else {
            return;
        };
        if let Ok(mut g) = self.max_runs_per_hour.lock() {
            *g = max_runs;
        }
        if let Ok(mut p) = self.preferred_port.lock() {
            *p = port;
        }
        self.allow_remote_approvals
            .store(allow_approvals, Ordering::Release);
        if enabled {
            let tok = self.ensure_token(app);
            let _ = self.start_server(tok, max_runs, port, Some(app.clone()));
        }
    }

    fn start_server(
        &self,
        token: String,
        limit: usize,
        preferred_port: u16,
        app: Option<AppHandle>,
    ) -> Result<(String, u16), String> {
        let listener = if preferred_port > 0 {
            TcpListener::bind(("127.0.0.1", preferred_port))
                .or_else(|_| TcpListener::bind("127.0.0.1:0"))
        } else {
            TcpListener::bind("127.0.0.1:0")
        }
        .map_err(|e| redact_secret_tokens(&format!("Failed to bind loopback API listener: {e}")))?;
        let local = listener
            .local_addr()
            .map_err(|e| redact_secret_tokens(&format!("Failed to read bound port: {e}")))?;
        let addr = local.to_string();
        let port = local.port();
        let _ = listener.set_nonblocking(true);
        let stop = Arc::new(AtomicBool::new(false));
        let stop_bg = Arc::clone(&stop);
        let guard = Arc::new(Mutex::new(CrewLocalApiGuard::new(token, limit)));
        let guard_bg = Arc::clone(&guard);
        let approvals_bg = Arc::clone(&self.allow_remote_approvals);
        let active_conns = Arc::new(AtomicUsize::new(0));
        std::thread::spawn(move || {
            while !stop_bg.load(Ordering::Acquire) {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        let prev = active_conns.fetch_add(1, Ordering::AcqRel);
                        if prev >= MAX_ACTIVE_CONNECTIONS {
                            active_conns.fetch_sub(1, Ordering::AcqRel);
                            let body = r#"{"ok":false,"error":"too many concurrent connections"}"#;
                            let resp = format!(
                                "HTTP/1.1 503 Service Unavailable\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                                body.len()
                            );
                            let _ = stream.write_all(resp.as_bytes());
                            continue;
                        }
                        let permit = ConnectionPermit(Arc::clone(&active_conns));
                        let _ = stream.set_nonblocking(false);
                        let g_conn = Arc::clone(&guard_bg);
                        let approvals_conn = Arc::clone(&approvals_bg);
                        let app_conn = app.clone();
                        std::thread::spawn(move || {
                            let _permit = permit;
                            handle_http_connection(
                                stream,
                                &g_conn,
                                &approvals_conn,
                                app_conn.as_ref(),
                            );
                        });
                    }
                    Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(50));
                    }
                    Err(_) => break,
                }
            }
        });
        if let Ok(mut g) = self.guard.lock() {
            *g = Some(guard);
        }
        if let Ok(mut p) = self.preferred_port.lock() {
            *p = port;
        }
        if let Ok(mut s) = self.server.lock() {
            *s = Some(RunningServer {
                bind_addr: addr.clone(),
                port,
                stop,
            });
        }
        Ok((addr, port))
    }

    fn stop_server(&self) {
        if let Ok(mut s) = self.server.lock() {
            if let Some(running) = s.take() {
                running.stop.store(true, Ordering::Release);
            }
        }
    }
}

#[tauri::command]
pub fn crew_local_api_status(app: AppHandle) -> Result<LocalApiConfig, String> {
    let state = app.state::<CrewLocalApiState>();
    state.hydrate_from_db_once(&app);
    let tok = state.ensure_token(&app);
    let max_runs = *state
        .max_runs_per_hour
        .lock()
        .map_err(|_| "lock poisoned")?;
    let allow_remote_approvals = state.allow_remote_approvals.load(Ordering::Acquire);
    let (enabled, bind_addr) = state
        .server
        .lock()
        .map(|s| match s.as_ref() {
            Some(r) => (true, r.bind_addr.clone()),
            None => (false, "Stopped".to_string()),
        })
        .unwrap_or((false, "Stopped".to_string()));
    let preview = format!(
        "{}…{}",
        &tok[..tok.len().min(12)],
        &tok[tok.len().saturating_sub(4)..]
    );
    Ok(LocalApiConfig {
        enabled,
        bind_addr,
        max_runs_per_hour: max_runs,
        allow_remote_approvals,
        token_preview: preview,
    })
}

#[tauri::command]
pub fn crew_local_api_get_token(app: AppHandle) -> Result<String, String> {
    let state = app.state::<CrewLocalApiState>();
    Ok(state.ensure_token(&app))
}

#[tauri::command]
pub fn crew_local_api_configure(
    app: AppHandle,
    enabled: bool,
    max_runs_per_hour: Option<usize>,
    allow_remote_approvals: Option<bool>,
) -> Result<LocalApiConfig, String> {
    let state = app.state::<CrewLocalApiState>();
    state.hydrated.store(true, Ordering::Release);
    let tok = state.ensure_token(&app);
    let limit = {
        let mut guard = state
            .max_runs_per_hour
            .lock()
            .map_err(|_| "lock poisoned")?;
        if let Some(l) = max_runs_per_hour {
            *guard = l.clamp(1, 500);
        }
        *guard
    };
    let allow_approvals = if let Some(val) = allow_remote_approvals {
        state.allow_remote_approvals.store(val, Ordering::Release);
        val
    } else {
        state.allow_remote_approvals.load(Ordering::Acquire)
    };
    if let Ok(g_opt) = state.guard.lock() {
        if let Some(ref g) = *g_opt {
            if let Ok(mut inner) = g.lock() {
                inner.set_limit(limit);
            }
        }
    }
    let preferred_port = state.preferred_port.lock().map(|p| *p).unwrap_or(0);
    let currently_running = state.server.lock().map(|s| s.is_some()).unwrap_or(false);
    let bound_port = if enabled && !currently_running {
        let (_, port) = state.start_server(tok, limit, preferred_port, Some(app.clone()))?;
        port
    } else if !enabled && currently_running {
        state.stop_server();
        preferred_port
    } else {
        state
            .server
            .lock()
            .ok()
            .and_then(|s| s.as_ref().map(|r| r.port))
            .unwrap_or(preferred_port)
    };
    if let Some(store) = app.try_state::<SessionStore>() {
        if let Ok(conn) = store.lock_conn() {
            let _ = save_prefs_db(&conn, enabled, limit, allow_approvals, bound_port);
        }
    }
    crew_local_api_status(app)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn webhook_only_schedules_existing_enabled_checks() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE teammate_watches(watch_id TEXT PRIMARY KEY,enabled INTEGER,next_run_at INTEGER);
            INSERT INTO teammate_watches VALUES ('active',1,99),('paused',0,99),('finished',1,NULL);").unwrap();
        assert_eq!(queue_watch_check(&conn, "active").unwrap(), 1);
        for id in ["paused", "finished", "unknown"] {
            assert_eq!(queue_watch_check(&conn, id).unwrap(), 0);
        }
        assert_eq!(
            dispatch_api_route(None, false, "POST", "/v1/watch/../invalid", b"").0,
            "400 Bad Request"
        );
    }

    #[test]
    fn rejects_origin_header_non_loopback_host_and_enforces_hourly_rate_limit() {
        let mut guard = CrewLocalApiGuard::new("secret-tok".into(), 30);

        assert_eq!(
            guard.authorize(
                Some("https://evil.com"),
                Some("127.0.0.1:45123"),
                Some("Bearer secret-tok"),
                1_000,
                true,
            ),
            ApiAuthDecision::ForbiddenOriginOrHost("Origin header is forbidden")
        );

        assert_eq!(
            guard.authorize(
                None,
                Some("evil.local:80"),
                Some("Bearer secret-tok"),
                1_000,
                true,
            ),
            ApiAuthDecision::ForbiddenOriginOrHost("Host must be loopback")
        );

        for _ in 0..50 {
            assert_eq!(
                guard.authorize(
                    None,
                    Some("127.0.0.1:45123"),
                    Some("Bearer secret-tok"),
                    1_500,
                    false,
                ),
                ApiAuthDecision::Allowed
            );
        }

        for i in 0..30 {
            assert_eq!(
                guard.authorize(
                    None,
                    Some("127.0.0.1:45123"),
                    Some("Bearer secret-tok"),
                    10_000 + i * 1_000,
                    true,
                ),
                ApiAuthDecision::Allowed
            );
        }
        assert_eq!(
            guard.authorize(
                None,
                Some("127.0.0.1:45123"),
                Some("Bearer secret-tok"),
                50_000,
                true,
            ),
            ApiAuthDecision::RateLimited
        );
    }

    #[test]
    fn real_loopback_server_enforces_auth_before_body_and_approval_opt_in() {
        let state = CrewLocalApiState::default();
        let (addr, port) = state
            .start_server("test_token_123456".into(), 10, 0, None)
            .unwrap();
        assert!(port > 0);

        let mut s1 = TcpStream::connect(&addr).unwrap();
        s1.write_all(
            format!("POST /v1/message HTTP/1.1\r\nHost: {addr}\r\nOrigin: https://evil.com\r\nContent-Length: 50000\r\n\r\n").as_bytes(),
        ).unwrap();
        let mut r1 = String::new();
        s1.read_to_string(&mut r1).unwrap();
        assert!(r1.starts_with("HTTP/1.1 403 Forbidden"));

        let mut s2 = TcpStream::connect(&addr).unwrap();
        s2.write_all(
            format!("GET /v1/health HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer test_token_123456\r\n\r\n").as_bytes(),
        ).unwrap();
        let mut r2 = String::new();
        s2.read_to_string(&mut r2).unwrap();
        assert!(r2.starts_with("HTTP/1.1 200 OK"));
        assert!(r2.contains("\"remoteApprovalsEnabled\":false"));

        let appr_body = r#"{"sessionId":"s1","requestId":1,"decision":"allow"}"#;
        let mut s3 = TcpStream::connect(&addr).unwrap();
        s3.write_all(
            format!(
                "POST /v1/approval HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer test_token_123456\r\nContent-Length: {}\r\n\r\n{appr_body}",
                appr_body.len()
            )
            .as_bytes(),
        )
        .unwrap();
        let mut r3 = String::new();
        s3.read_to_string(&mut r3).unwrap();
        assert!(r3.starts_with("HTTP/1.1 403 Forbidden"));

        state.allow_remote_approvals.store(true, Ordering::Release);
        let mut s4 = TcpStream::connect(&addr).unwrap();
        s4.write_all(
            format!(
                "POST /v1/approval HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer test_token_123456\r\nContent-Length: {}\r\n\r\n{appr_body}",
                appr_body.len()
            )
            .as_bytes(),
        )
        .unwrap();
        let mut r4 = String::new();
        s4.read_to_string(&mut r4).unwrap();
        assert!(r4.starts_with("HTTP/1.1 202 Accepted"));

        let conn = Connection::open_in_memory().unwrap();
        save_prefs_db(&conn, true, 45, true, port).unwrap();
        assert_eq!(load_prefs_db(&conn), Some((true, 45, true, port)));

        state.stop_server();
    }

    #[test]
    fn sanitizes_local_api_errors_against_runtime_secrets() {
        crate::crew_vault::register_runtime_secret("local-api-vault-leak-888");
        let payload = api_error_json("upstream failed using local-api-vault-leak-888");
        assert!(!payload.contains("local-api-vault-leak-888"));
        assert!(payload.contains("[REDACTED]"));
    }
}
