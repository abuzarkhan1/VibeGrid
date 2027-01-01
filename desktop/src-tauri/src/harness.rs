use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::dirs_home;
use crate::fs::expand_home;
use crate::passwd_identity;

const STDOUT_EVENT: &str = "harness-stdout";
const STDERR_EVENT: &str = "harness-stderr";
const EXIT_EVENT: &str = "harness-exit";
const SSE_EVENT: &str = "harness-sse";
const SSE_END_EVENT: &str = "harness-sse-end";

const DEFAULT_PROVIDER_ACCOUNT_ID: &str = "default";

#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HarnessAccount {
    provider: String,
    id: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct HarnessLine {
    session_id: String,
    line: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct HarnessLines {
    session_id: String,
    lines: Vec<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct HarnessExit {
    session_id: String,
    code: Option<i32>,
    pid: u32,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct HarnessSseBatch {
    session_id: String,
    events: Vec<String>,
}

const OUTPUT_COALESCE: Duration = Duration::from_millis(16);
const OUTPUT_BATCH_BYTES: usize = 1 << 20;
const OUTPUT_CHANNEL_CAPACITY: usize = 2048;
const OUTPUT_DRAIN_WAIT: Duration = Duration::from_millis(500);
const SSE_READ_POLL_TIMEOUT: Duration = Duration::from_secs(2);

fn spawn_output_batcher<F>(mut emit: F) -> (mpsc::SyncSender<String>, mpsc::Receiver<()>)
where
    F: FnMut(Vec<String>) + Send + 'static,
{
    let (tx, rx) = mpsc::sync_channel::<String>(OUTPUT_CHANNEL_CAPACITY);
    let (done_tx, done_rx) = mpsc::channel();
    thread::spawn(move || {
        let mut last_emit: Option<Instant> = None;
        while let Ok(first) = rx.recv() {
            let mut bytes = first.len();
            let mut batch = vec![first];
            if let Some(deadline) = last_emit.map(|at| at + OUTPUT_COALESCE) {
                while bytes < OUTPUT_BATCH_BYTES {
                    let Some(wait) = deadline.checked_duration_since(Instant::now()) else {
                        break;
                    };
                    match rx.recv_timeout(wait) {
                        Ok(item) => {
                            bytes += item.len();
                            batch.push(item);
                        }
                        Err(_) => break,
                    }
                }
            }
            while bytes < OUTPUT_BATCH_BYTES {
                let Ok(item) = rx.try_recv() else { break };
                bytes += item.len();
                batch.push(item);
            }
            emit(batch);
            last_emit = Some(Instant::now());
        }
        let _ = done_tx.send(());
    });
    (tx, done_rx)
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct HarnessSseEnd {
    session_id: String,
    error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessHttpResponse {
    pub status: u16,
    pub body: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorBinary {
    pub path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfiguredBinary {
    pub path: String,
    pub args: Option<Vec<String>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AntigravityBinary {
    pub path: String,
    pub args: Vec<String>,
}

// EXTERNAL(Antigravity CLI): The installed agy CLI serves ACP via `agy acp`, whereas the legacy
// standalone `agy_acp_server.par` spoke ACP directly and required a uid on Linux.
fn antigravity_args(path: &Path) -> Vec<String> {
    if binary_name_eq(path, "agy") {
        return vec!["acp".into()];
    }
    if cfg!(target_os = "linux") {
        vec!["--uid=".into()]
    } else {
        Vec::new()
    }
}

struct LiveChild {
    cwd: PathBuf,
    stdin: Mutex<ChildStdin>,
    pid: u32,
    identity: Option<String>,
    account: Option<HarnessAccount>,
}

struct LiveSse {
    stop: Arc<AtomicBool>,
}

struct HarnessInner {
    children: HashMap<String, Arc<LiveChild>>,
    epochs: HashMap<String, u64>,
}

pub struct HarnessHost {
    inner: Mutex<HarnessInner>,
    sse: Mutex<HashMap<String, Arc<LiveSse>>>,
    runtime_binary_paths: Mutex<Option<HashMap<String, String>>>,
    kill_all_gen: AtomicU64,
}

impl HarnessHost {
    pub(crate) fn runtime_binary_path(&self, provider: &str) -> Option<String> {
        self.runtime_binary_paths
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()?
            .get(provider)
            .map(|path| path.trim().to_owned())
            .filter(|path| !path.is_empty())
    }

    pub(crate) fn binary_paths(&self) -> HashMap<String, String> {
        self.runtime_binary_paths
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
            .unwrap_or_default()
    }

    pub(crate) fn has_working_dir(&self, path: &Path) -> bool {
        self.lock_inner()
            .children
            .values()
            .any(|child| crate::worktrees::contains_working_dir(path, &child.cwd))
    }

    pub fn new() -> Self {
        Self {
            inner: Mutex::new(HarnessInner {
                children: HashMap::new(),
                epochs: HashMap::new(),
            }),
            sse: Mutex::new(HashMap::new()),
            runtime_binary_paths: Mutex::new(None),
            kill_all_gen: AtomicU64::new(0),
        }
    }

    fn lock_inner(&self) -> std::sync::MutexGuard<'_, HarnessInner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn get(&self, session_id: &str) -> Option<Arc<LiveChild>> {
        self.lock_inner().children.get(session_id).cloned()
    }

    pub(crate) fn process_roots(&self) -> Vec<crate::resources::ProcessRoot> {
        self.lock_inner()
            .children
            .iter()
            .map(|(id, child)| crate::resources::ProcessRoot {
                session_id: id.clone(),
                pid: child.pid,
                identity: child.identity.clone(),
                cwd: child.cwd.to_string_lossy().into_owned(),
            })
            .collect()
    }

    fn begin_spawn(&self, session_id: &str) -> (u64, u64, Option<Arc<LiveChild>>) {
        let mut inner = self.lock_inner();
        let kill_all = self.kill_all_gen.load(Ordering::SeqCst);
        let epoch = inner.epochs.entry(session_id.to_string()).or_insert(0);
        *epoch += 1;
        let epoch = *epoch;
        let prev = inner.children.remove(session_id);
        (epoch, kill_all, prev)
    }

    #[cfg(all(test, unix))]
    fn spawn_stamp_current(&self, session_id: &str, epoch: u64, kill_all: u64) -> bool {
        let inner = self.lock_inner();
        self.kill_all_gen.load(Ordering::SeqCst) == kill_all
            && inner.epochs.get(session_id) == Some(&epoch)
    }

    fn install_spawn(
        &self,
        session_id: String,
        epoch: u64,
        kill_all: u64,
        live: Arc<LiveChild>,
    ) -> Option<Arc<LiveChild>> {
        let mut inner = self.lock_inner();
        if self.kill_all_gen.load(Ordering::SeqCst) != kill_all {
            return Some(live);
        }
        if inner.epochs.get(&session_id) != Some(&epoch) {
            return Some(live);
        }
        if let Some(prev) = inner.children.insert(session_id, live) {
            terminate(prev.pid);
        }
        None
    }

    fn kill_session(&self, session_id: &str) -> Option<Arc<LiveChild>> {
        let mut inner = self.lock_inner();
        *inner.epochs.entry(session_id.to_string()).or_insert(0) += 1;
        inner.children.remove(session_id)
    }

    fn remove_if_pid(&self, session_id: &str, pid: u32) -> Option<Arc<LiveChild>> {
        let mut inner = self.lock_inner();
        if inner.children.get(session_id).map(|live| live.pid) != Some(pid) {
            return None;
        }
        inner.children.remove(session_id)
    }

    fn kill_account(&self, provider: &str, account_id: &str) {
        let children: Vec<(String, Arc<LiveChild>)> = {
            let mut inner = self.lock_inner();
            let session_ids: Vec<String> = inner
                .children
                .iter()
                .filter_map(|(session_id, live)| {
                    let account = live.account.as_ref()?;
                    (account.provider == provider && account.id == account_id)
                        .then(|| session_id.clone())
                })
                .collect();
            session_ids
                .into_iter()
                .filter_map(|session_id| {
                    *inner.epochs.entry(session_id.clone()).or_insert(0) += 1;
                    inner
                        .children
                        .remove(&session_id)
                        .map(|child| (session_id, child))
                })
                .collect()
        };
        for (session_id, _) in &children {
            self.stop_sse(session_id);
        }
        let pids: Vec<u32> = children.iter().map(|(_, child)| child.pid).collect();
        drop(children);
        terminate_all(&pids);
    }

    pub(crate) fn kill_all(&self) {
        let kids: Vec<Arc<LiveChild>> = {
            let mut inner = self.lock_inner();
            self.kill_all_gen.fetch_add(1, Ordering::SeqCst);
            inner.epochs.clear();
            inner.children.drain().map(|(_, child)| child).collect()
        };
        self.stop_all_sse();
        let pids: Vec<u32> = kids.iter().map(|live| live.pid).collect();
        // EXTERNAL(ACP CLIs): ACP-based agent CLIs monitor their stdin pipe for EOF to exit
        // cleanly, so stdin must be dropped before sending termination signals.
        drop(kids);
        terminate_all(&pids);
    }

    fn insert_sse(&self, session_id: String, live: Arc<LiveSse>) -> Option<Arc<LiveSse>> {
        self.sse
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(session_id, live)
    }

    fn stop_sse(&self, session_id: &str) {
        if let Some(live) = self
            .sse
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(session_id)
        {
            live.stop.store(true, Ordering::SeqCst);
        }
    }

    fn stop_all_sse(&self) {
        let streams: Vec<Arc<LiveSse>> = {
            let mut map = self.sse.lock().unwrap_or_else(|e| e.into_inner());
            map.drain().map(|(_, live)| live).collect()
        };
        for live in streams {
            live.stop.store(true, Ordering::SeqCst);
        }
    }
}

impl Drop for HarnessHost {
    fn drop(&mut self) {
        self.kill_all();
    }
}

#[tauri::command(async)]
pub fn harness_resolve_cursor() -> Result<CursorBinary, String> {
    resolve_cursor_agent()
        .map(|path| CursorBinary {
            path: path.to_string_lossy().into_owned(),
        })
        .ok_or_else(|| "Cursor CLI not found. Install it and run `agent login`, then retry.".into())
}

#[tauri::command(async)]
pub fn harness_resolve_codex() -> Result<CursorBinary, String> {
    resolve_codex()
        .map(|path| CursorBinary {
            path: path.to_string_lossy().into_owned(),
        })
        .ok_or_else(|| {
            "Codex CLI not found. Install it from https://developers.openai.com/codex/cli and run `codex login`, then retry."
                .into()
        })
}

#[tauri::command(async)]
pub fn harness_resolve_opencode() -> Result<CursorBinary, String> {
    resolve_opencode()
        .map(|path| CursorBinary {
            path: path.to_string_lossy().into_owned(),
        })
        .ok_or_else(|| {
            "OpenCode CLI not found. Install it from https://opencode.ai and run `opencode auth login`, then retry."
                .into()
        })
}

#[tauri::command(async)]
pub fn harness_resolve_configured(
    provider: String,
    binary_path: String,
) -> Result<ConfiguredBinary, String> {
    resolve_harness_binary_override(&provider, &binary_path).map(|path| ConfiguredBinary {
        args: (provider == "antigravity").then(|| antigravity_args(&path)),
        path: path.to_string_lossy().into_owned(),
    })
}

fn initialize_runtime_binary_paths(
    runtime: &Mutex<Option<HashMap<String, String>>>,
    paths: HashMap<String, String>,
) -> HashMap<String, String> {
    let mut runtime = runtime
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if runtime.is_none() {
        *runtime = Some(paths);
    }
    runtime.clone().unwrap_or_default()
}

#[tauri::command]
pub fn harness_runtime_binary_paths(
    host: State<'_, HarnessHost>,
    paths: HashMap<String, String>,
) -> HashMap<String, String> {
    initialize_runtime_binary_paths(&host.runtime_binary_paths, paths)
}

#[tauri::command(async)]
pub fn harness_resolve_claude() -> Result<CursorBinary, String> {
    resolve_claude()
        .map(|path| CursorBinary {
            path: path.to_string_lossy().into_owned(),
        })
        .ok_or_else(|| {
            "Claude Code CLI not found. Install it from https://claude.com/product/claude-code and run `claude auth login`, then retry."
                .into()
        })
}

fn resolve_mcp_binary(provider: &str, binary_path: Option<&str>) -> Result<PathBuf, String> {
    if !matches!(provider, "claude" | "codex" | "cursor" | "opencode") {
        return Err("Unsupported MCP provider".into());
    }
    match binary_path {
        Some(path) => resolve_harness_binary_override(provider, path),
        None => resolve_harness_binary_default(provider)
            .ok_or_else(|| format!("{provider} CLI not found")),
    }
}

fn claude_mcp_command(
    args: Vec<String>,
    cwd: String,
    timeout: Duration,
    binary_path: Option<&str>,
) -> Result<String, String> {
    let binary = resolve_mcp_binary("claude", binary_path)?;
    mcp_command(binary, args, cwd, timeout)
}

fn mcp_command(
    binary: PathBuf,
    args: Vec<String>,
    cwd: String,
    timeout: Duration,
) -> Result<String, String> {
    let workdir = expand_home(&cwd);
    if !workdir.is_dir() {
        return Err("Project directory does not exist".into());
    }
    let output = exec_output(&binary.to_string_lossy(), &args, Some(&cwd), timeout)?;
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if output.status.success() {
        return Ok(stdout);
    }
    let stderr = String::from_utf8_lossy(&output.stderr);
    Err(format!("{} {}", stderr.trim(), stdout).trim().to_string())
}

#[tauri::command]
pub async fn claude_mcp_list(host: State<'_, HarnessHost>, cwd: String) -> Result<String, String> {
    let binary_path = host.runtime_binary_path("claude");
    tauri::async_runtime::spawn_blocking(move || {
        let mut output = claude_mcp_command(
            vec!["mcp".into(), "list".into()],
            cwd.clone(),
            Duration::from_secs(30),
            binary_path.as_deref(),
        )?;
        for name in configured_ws_mcp_servers(&expand_home(&cwd)) {
            if !output
                .lines()
                .any(|line| line.starts_with(&format!("{name}:")))
            {
                output.push_str(&format!(
                    "\n{name}: WebSocket server (open Claude /mcp for status)"
                ));
            }
        }
        Ok(output)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn configured_ws_mcp_servers(cwd: &Path) -> Vec<String> {
    let mut names = Vec::new();
    let read = |path: &Path| -> Option<serde_json::Value> {
        serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()
    };
    let collect = |servers: Option<&serde_json::Value>, names: &mut Vec<String>| {
        if let Some(servers) = servers.and_then(serde_json::Value::as_object) {
            for (name, config) in servers {
                if config.get("type").and_then(serde_json::Value::as_str) == Some("ws")
                    && valid_mcp_name(name)
                    && !names.contains(name)
                {
                    names.push(name.clone());
                }
            }
        }
    };
    if let Some(home) = dirs_home() {
        if let Some(settings) = read(&Path::new(&home).join(".claude.json")) {
            collect(settings.get("mcpServers"), &mut names);
            collect(
                settings
                    .get("projects")
                    .and_then(|projects| projects.get(cwd.to_string_lossy().as_ref()))
                    .and_then(|project| project.get("mcpServers")),
                &mut names,
            );
        }
    }
    for directory in cwd.ancestors() {
        if let Some(settings) = read(&directory.join(".mcp.json")) {
            collect(settings.get("mcpServers"), &mut names);
        }
        if directory.join(".git").exists() {
            break;
        }
    }
    names
}

#[tauri::command]
pub async fn claude_mcp_add(
    host: State<'_, HarnessHost>,
    cwd: String,
    name: String,
    config: String,
    scope: String,
) -> Result<(), String> {
    if !valid_mcp_name(&name) {
        return Err("Server name must use letters, numbers, hyphens, or underscores".into());
    }
    if !matches!(scope.as_str(), "local" | "project" | "user") {
        return Err("Invalid MCP scope".into());
    }
    let value: serde_json::Value = serde_json::from_str(&config).map_err(|e| e.to_string())?;
    if !value.is_object() {
        return Err("Server configuration must be a JSON object".into());
    }
    let binary_path = host.runtime_binary_path("claude");
    tauri::async_runtime::spawn_blocking(move || {
        claude_mcp_command(
            vec![
                "mcp".into(),
                "add-json".into(),
                name,
                config,
                "--scope".into(),
                scope,
            ],
            cwd,
            Duration::from_secs(30),
            binary_path.as_deref(),
        )
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(())
}

pub(crate) fn add_mcp_via_cli(
    provider: &str,
    scope: &str,
    cwd: &str,
    name: &str,
    config: &serde_json::Value,
    binary_path: Option<&str>,
) -> Result<(), String> {
    let (binary, args) = mcp_add_args(provider, scope, name, config, binary_path)?;
    mcp_command(binary, args, cwd.to_owned(), Duration::from_secs(30))?;
    Ok(())
}

pub(crate) fn opencode_major_version(cwd: &str, binary_path: Option<&str>) -> Result<u32, String> {
    let binary = resolve_mcp_binary("opencode", binary_path)?;
    let version = mcp_command(
        binary,
        vec!["--version".into()],
        cwd.to_owned(),
        Duration::from_secs(10),
    )?;
    version
        .split_whitespace()
        .find_map(|part| {
            part.trim_start_matches('v')
                .split('.')
                .next()?
                .parse::<u32>()
                .ok()
        })
        .filter(|major| matches!(major, 1 | 2))
        .ok_or_else(|| format!("Unsupported OpenCode version: {version}"))
}

pub(crate) fn mcp_add_args(
    provider: &str,
    scope: &str,
    name: &str,
    config: &serde_json::Value,
    binary_path: Option<&str>,
) -> Result<(PathBuf, Vec<String>), String> {
    if provider == "claude" {
        if !matches!(scope, "local" | "project" | "user") {
            return Err("Invalid Claude MCP scope".into());
        }
        let binary = resolve_mcp_binary("claude", binary_path)?;
        let config = serde_json::to_string(config).map_err(|e| e.to_string())?;
        return Ok((
            binary,
            vec![
                "mcp".into(),
                "add-json".into(),
                name.into(),
                config,
                "--scope".into(),
                scope.into(),
            ],
        ));
    }
    if provider == "codex" && scope != "user" {
        return Err("Codex CLI adds user-scoped servers only".into());
    }
    let binary = match provider {
        "codex" => resolve_mcp_binary("codex", binary_path)?,
        _ => return Err("Unsupported MCP provider".into()),
    };
    let object = config
        .as_object()
        .ok_or("Server configuration must be an object")?;
    let remote = object.get("url").and_then(serde_json::Value::as_str);
    let allowed: &[&str] = if remote.is_some() {
        &["type", "url", "bearerTokenEnvVar"]
    } else {
        &["type", "command", "args", "env"]
    };
    if let Some(key) = object.keys().find(|key| !allowed.contains(&key.as_str())) {
        return Err(format!(
            "{provider} add cannot preserve '{key}'; edit its config file instead"
        ));
    }
    let kind = object.get("type").and_then(serde_json::Value::as_str);
    if remote.is_some() && !matches!(kind, None | Some("http") | Some("remote")) {
        return Err(format!("{provider} CLI supports HTTP URLs only"));
    }
    if remote.is_none() && !matches!(kind, None | Some("stdio") | Some("local")) {
        return Err("Local server type must be stdio".into());
    }
    let mut args = vec!["mcp".into(), "add".into(), name.into()];
    if let Some(url) = remote {
        let parsed = url::Url::parse(url).map_err(|_| "Invalid server URL")?;
        if !matches!(parsed.scheme(), "http" | "https") {
            return Err("MCP URL must use HTTP or HTTPS".into());
        }
        args.extend(["--url".into(), url.into()]);
        if let Some(var) = object
            .get("bearerTokenEnvVar")
            .and_then(serde_json::Value::as_str)
        {
            args.extend(["--bearer-token-env-var".into(), var.into()]);
        }
    } else {
        args.extend(mcp_key_values(config, "env", "--env")?);
        let command = object
            .get("command")
            .and_then(serde_json::Value::as_str)
            .filter(|s| !s.is_empty())
            .ok_or("Local server needs a command")?;
        let parameters = object
            .get("args")
            .map(|value| value.as_array().ok_or("args must be an array"))
            .transpose()?;
        args.push("--".into());
        args.push(command.into());
        for parameter in parameters.into_iter().flatten() {
            args.push(
                parameter
                    .as_str()
                    .ok_or("args must contain strings")?
                    .into(),
            );
        }
    }
    Ok((binary, args))
}

pub(crate) fn mcp_remove_args(
    provider: &str,
    name: &str,
    binary_path: Option<&str>,
) -> Result<(PathBuf, Vec<String>), String> {
    match provider {
        "claude" => Ok((
            resolve_mcp_binary("claude", binary_path)?,
            vec![
                "mcp".into(),
                "remove".into(),
                name.into(),
                "--scope".into(),
                "user".into(),
            ],
        )),
        "codex" => Ok((
            resolve_mcp_binary("codex", binary_path)?,
            vec!["mcp".into(), "remove".into(), name.into()],
        )),
        _ => Err("Unsupported MCP provider".into()),
    }
}

fn mcp_key_values(
    config: &serde_json::Value,
    field: &str,
    flag: &str,
) -> Result<Vec<String>, String> {
    let Some(value) = config.get(field) else {
        return Ok(Vec::new());
    };
    let values = value
        .as_object()
        .ok_or_else(|| format!("{field} must be an object"))?;
    let mut args = Vec::new();
    for (key, value) in values {
        let value = value
            .as_str()
            .ok_or_else(|| format!("{field} values must be strings"))?;
        args.extend([flag.to_owned(), format!("{key}={value}")]);
    }
    Ok(args)
}

#[tauri::command]
pub async fn claude_mcp_remove(
    host: State<'_, HarnessHost>,
    cwd: String,
    name: String,
    scope: String,
) -> Result<(), String> {
    if !valid_mcp_name(&name) {
        return Err("Invalid MCP server name".into());
    }
    if !matches!(scope.as_str(), "local" | "project" | "user") {
        return Err("Invalid MCP scope".into());
    }
    let binary_path = host.runtime_binary_path("claude");
    tauri::async_runtime::spawn_blocking(move || {
        claude_mcp_command(
            vec!["mcp".into(), "remove".into(), name, "--scope".into(), scope],
            cwd,
            Duration::from_secs(30),
            binary_path.as_deref(),
        )
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(())
}

#[tauri::command]
pub async fn mcp_provider_login(
    host: State<'_, HarnessHost>,
    cwd: String,
    provider: String,
    name: String,
) -> Result<(), String> {
    let valid_name = if provider == "opencode" {
        !name.trim().is_empty() && !name.chars().any(char::is_control)
    } else {
        valid_mcp_name(&name)
    };
    if !valid_name {
        return Err("Invalid MCP server name".into());
    }
    let binary_path = host.runtime_binary_path(&provider);
    tauri::async_runtime::spawn_blocking(move || {
        let args = match provider.as_str() {
            "claude" | "codex" | "cursor" => vec!["mcp", "login"],
            "opencode" => vec!["mcp", "auth"],
            _ => return Err("Unsupported MCP provider".into()),
        };
        let binary = resolve_mcp_binary(&provider, binary_path.as_deref())?;
        mcp_command(
            binary,
            args.into_iter().map(String::from).chain([name]).collect(),
            cwd,
            Duration::from_secs(180),
        )?;
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn valid_mcp_name(name: &str) -> bool {
    !name.is_empty()
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

#[tauri::command(async)]
pub fn harness_resolve_pi() -> Result<CursorBinary, String> {
    resolve_pi()
        .map(|path| CursorBinary {
            path: path.to_string_lossy().into_owned(),
        })
        .ok_or_else(|| {
            "Pi CLI not found. Install it with `npm install -g @earendil-works/pi-coding-agent` and authenticate, then retry."
                .into()
        })
}

#[tauri::command(async)]
pub fn harness_resolve_omp() -> Result<CursorBinary, String> {
    resolve_omp()
        .map(|path| CursorBinary {
            path: path.to_string_lossy().into_owned(),
        })
        .ok_or_else(|| {
            "omp CLI not found. Install it with `curl -fsSL https://omp.sh/install | sh` and authenticate, then retry."
                .into()
        })
}

#[tauri::command(async)]
pub fn harness_resolve_fx() -> Result<CursorBinary, String> {
    resolve_fx()
        .map(|path| CursorBinary {
            path: path.to_string_lossy().into_owned(),
        })
        .ok_or_else(|| {
            "fx CLI not found. Install it from https://fx.sh and run `fx login`, then retry.".into()
        })
}

#[tauri::command(async)]
pub fn harness_resolve_grok() -> Result<CursorBinary, String> {
    resolve_grok()
        .map(|path| CursorBinary {
            path: path.to_string_lossy().into_owned(),
        })
        .ok_or_else(|| {
            "Grok Build CLI not found. Install it with `curl -fsSL https://x.ai/cli/install.sh | bash` and run `grok login`, then retry.".into()
        })
}

#[tauri::command(async)]
pub fn harness_resolve_hermes() -> Result<CursorBinary, String> {
    resolve_hermes()
        .map(|path| CursorBinary {
            path: path.to_string_lossy().into_owned(),
        })
        .ok_or_else(|| {
            "Hermes Agent CLI not found. Install it from https://hermes-agent.nousresearch.com, run `hermes model`, then retry."
                .into()
        })
}

#[tauri::command(async)]
pub fn harness_resolve_devin() -> Result<CursorBinary, String> {
    resolve_devin()
        .map(|path| CursorBinary {
            path: path.to_string_lossy().into_owned(),
        })
        .ok_or_else(|| {
            "Devin CLI not found. Install it with `curl -fsSL https://cli.devin.ai/install.sh | bash` (Windows: `irm https://static.devin.ai/cli/setup.ps1 | iex`) and run `devin auth login`, then retry."
                .into()
        })
}

#[tauri::command(async)]
pub fn harness_resolve_antigravity() -> Result<AntigravityBinary, String> {
    resolve_antigravity()
        .map(|path| AntigravityBinary {
            args: antigravity_args(&path),
            path: path.to_string_lossy().into_owned(),
        })
        .ok_or_else(|| {
            if cfg!(windows) {
                "Antigravity CLI (agy) not found. Install it with `iwr https://get.antigravity.google/ps1 -useb | iex`, then run `agy` once in a terminal."
                    .into()
            } else {
                "Antigravity CLI (agy) not found. Install it with `curl -fsSL https://antigravity.google/cli/install.sh | bash`, then run `agy` once in Terminal."
                    .into()
            }
        })
}

#[tauri::command(async)]
pub fn harness_resolve_kimi() -> Result<CursorBinary, String> {
    resolve_named_acp("kimi")
        .map(|path| CursorBinary {
            path: path.to_string_lossy().into_owned(),
        })
        .ok_or_else(|| {
            "Kimi Code CLI not found. Install and sign in to Kimi Code CLI, then retry.".into()
        })
}

#[tauri::command(async)]
pub fn harness_resolve_commandcode() -> Result<CursorBinary, String> {
    resolve_named_acp("commandcode")
        .map(|path| CursorBinary {
            path: path.to_string_lossy().into_owned(),
        })
        .ok_or_else(|| {
            "Command Code CLI not found. Install and sign in to Command Code, then retry.".into()
        })
}

#[tauri::command(async)]
pub fn harness_probe_dir(app: AppHandle, provider: String) -> Result<String, String> {
    if vibegrid_app::provider::Kind::parse(&provider).is_none() {
        return Err(format!("Unsupported harness provider: {provider}"));
    }
    let root = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("Failed to locate app cache directory: {e}"))?;
    let probe = root.join("probe");
    let dir = probe.join(&provider);
    #[cfg(unix)]
    {
        use std::os::unix::fs::{DirBuilderExt, MetadataExt, PermissionsExt};
        let builder = |path: &std::path::Path| {
            std::fs::DirBuilder::new()
                .recursive(true)
                .mode(0o700)
                .create(path)
                .map_err(|e| format!("Failed to create probe directory: {e}"))
        };
        builder(&probe)?;
        builder(&dir)?;
        let euid = unsafe { libc::geteuid() };
        for path in [&probe, &dir] {
            let metadata = std::fs::symlink_metadata(path)
                .map_err(|e| format!("Failed to inspect probe directory: {e}"))?;
            if !metadata.file_type().is_dir() {
                return Err("Probe directory path is not a real directory".into());
            }
            if metadata.uid() != euid {
                return Err("Probe directory is not owned by the current user".into());
            }
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o700))
                .map_err(|e| format!("Failed to secure probe directory: {e}"))?;
        }
    }
    #[cfg(not(unix))]
    std::fs::create_dir_all(&dir).map_err(|e| format!("Failed to create probe directory: {e}"))?;
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            let is_dir = entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false);
            let _ = if is_dir {
                std::fs::remove_dir_all(&path)
            } else {
                std::fs::remove_file(&path)
            };
        }
    }
    Ok(dir.to_string_lossy().into_owned())
}

#[tauri::command(async)]
pub fn harness_resolve_alysis() -> Result<CursorBinary, String> {
    resolve_alysis()
        .map(|path| CursorBinary {
            path: path.to_string_lossy().into_owned(),
        })
        .ok_or_else(|| {
            "Alysis Code CLI not found. Install it with `pipx install alysis-code` (or the Alysis installer), run `alysis login`, then retry.".into()
        })
}

// EXTERNAL(Alysis Code): `alysis` is installed by pipx/uv into a per-user bin or venv directory,
// so discovery checks PATH first and then common pipx/uv locations while verifying CLI identity.
fn resolve_alysis() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> =
        std::env::split_paths(std::ffi::OsStr::new(&gui_search_path()))
            .filter(|dir| !dir.as_os_str().is_empty())
            .map(|dir| dir.join("alysis"))
            .collect();
    if let Some(home) = dirs_home() {
        let home = PathBuf::from(home);
        #[cfg(not(windows))]
        {
            candidates.push(home.join(".local/bin/alysis"));
            candidates.push(home.join(".local/share/uv/tools/alysis-code/bin/alysis"));
            candidates.push(home.join(".local/pipx/venvs/alysis-code/bin/alysis"));
            candidates
                .push(home.join("Library/Application Support/pipx/venvs/alysis-code/bin/alysis"));
        }
        #[cfg(windows)]
        {
            candidates.push(home.join("pipx/venvs/alysis-code/Scripts/alysis"));
            candidates.push(home.join(".local/bin/alysis"));
            if let Some(app_data) = std::env::var_os("APPDATA").map(PathBuf::from) {
                candidates.push(app_data.join("uv/tools/alysis-code/Scripts/alysis"));
                candidates.push(app_data.join("pipx/venvs/alysis-code/Scripts/alysis"));
            }
            if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
                candidates.push(local_app_data.join("uv/tools/alysis-code/Scripts/alysis"));
                candidates.push(local_app_data.join("pipx/venvs/alysis-code/Scripts/alysis"));
            }
        }
    }
    first_binary_matching(candidates, is_alysis_agent)
}

#[tauri::command(async)]
pub fn harness_resolve_stepcode() -> Result<CursorBinary, String> {
    resolve_stepcode()
        .map(|path| CursorBinary {
            path: path.to_string_lossy().into_owned(),
        })
        .ok_or_else(|| {
            "Step Code CLI not found. Install Step Code 0.3.0 or newer, run `step login`, then retry.".into()
        })
}

// EXTERNAL(Step Code): The official installer writes `~/.stepcode/bin/step`, which is checked
// first because Smallstep's certificate CLI also installs a `step` binary on PATH.
fn resolve_stepcode() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Some(home) = dirs_home() {
        candidates.push(PathBuf::from(home).join(".stepcode/bin/step"));
    }
    candidates.extend(
        std::env::split_paths(std::ffi::OsStr::new(&gui_search_path()))
            .filter(|dir| !dir.as_os_str().is_empty())
            .map(|dir| dir.join("step")),
    );
    first_binary_matching(candidates, is_stepcode_agent)
}

#[tauri::command(async)]
pub fn harness_resolve_codebuddy() -> Result<CursorBinary, String> {
    resolve_codebuddy()
        .map(|path| CursorBinary {
            path: path.to_string_lossy().into_owned(),
        })
        .ok_or_else(|| {
            "WorkBuddy Code CLI not found. Install it with `npm install -g @tencent-ai/codebuddy-code`, sign in with /login, then retry.".into()
        })
}

fn resolve_codebuddy() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> =
        std::env::split_paths(std::ffi::OsStr::new(&gui_search_path()))
            .filter(|dir| !dir.as_os_str().is_empty())
            .map(|dir| dir.join("codebuddy"))
            .collect();
    if let Some(home) = dirs_home() {
        for dir in [".local/bin", ".npm-global/bin", ".bun/bin"] {
            candidates.push(PathBuf::from(&home).join(dir).join("codebuddy"));
        }
    }
    first_binary_matching(candidates, is_standalone_codebuddy)
}

// EXTERNAL(WorkBuddy desktop app): The app bundles its own `codebuddy` with a separate sign-in, so a
// link to that copy is not the standalone CLI.
fn is_standalone_codebuddy(path: &Path) -> bool {
    path.canonicalize()
        .unwrap_or_else(|_| path.to_path_buf())
        .components()
        .all(|part| {
            Path::new(part.as_os_str())
                .extension()
                .is_none_or(|extension| extension != "app")
        })
}

#[tauri::command(async)]
pub fn harness_resolve_minimax() -> Result<CursorBinary, String> {
    resolve_minimax()
        .map(|path| CursorBinary {
            path: path.to_string_lossy().into_owned(),
        })
        .ok_or_else(|| {
            "MiniMax Code CLI not found. Install and sign in to MiniMax Code, then retry.".into()
        })
}

fn resolve_minimax() -> Option<PathBuf> {
    if let Some(from_path) = resolve_named_acp("mcode") {
        return Some(from_path);
    }
    dirs_home().and_then(|home| {
        first_binary(vec![
            PathBuf::from(&home).join(".minimax-code/bin/mcode"),
            PathBuf::from(&home).join(".minimax-code/mcode"),
        ])
    })
}

fn resolve_named_acp(name: &str) -> Option<PathBuf> {
    which_via_login_shell(name).or_else(|| {
        dirs_home().and_then(|home| {
            first_binary(vec![
                PathBuf::from(&home).join(".local/bin").join(name),
                PathBuf::from(&home).join(".npm-global/bin").join(name),
                PathBuf::from(&home).join(".bun/bin").join(name),
            ])
        })
    })
}

#[tauri::command]
pub fn harness_free_port() -> Result<u16, String> {
    TcpListener::bind("127.0.0.1:0")
        .and_then(|listener| listener.local_addr())
        .map(|addr| addr.port())
        .map_err(|e| format!("Failed to reserve a local port: {e}"))
}

#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
pub fn harness_spawn(
    app: AppHandle,
    host: State<'_, HarnessHost>,
    session_id: String,
    command: String,
    args: Vec<String>,
    cwd: String,
    account: Option<HarnessAccount>,
    binary_provider: Option<String>,
    binary_path: Option<String>,
    codex_store: Option<String>,
    devin_ask_edits: Option<bool>,
    keep_responsive: Option<bool>,
    claude_artifacts: Option<bool>,
) -> Result<u32, String> {
    let workdir = expand_home(&cwd);
    if !workdir.is_dir() {
        let error = format!("Working directory does not exist: {}", workdir.display());
        crate::diagnostics::record_error("provider-spawn", &error);
        return Err(error);
    }
    if !is_resolved_harness_binary(&command, binary_provider.as_deref(), binary_path.as_deref()) {
        crate::diagnostics::record_error(
            "provider-spawn",
            "harness_spawn: not a resolved harness CLI",
        );
        return Err("harness_spawn: not a resolved harness CLI".to_string());
    }

    if devin_ask_edits == Some(true)
        && !(binary_provider.as_deref() == Some("devin") && args == ["acp"])
    {
        return Err("Edit approvals are only supported for `devin acp`".into());
    }

    let account_profile_dir = resolve_provider_account_dir(&app, account.as_ref())?;
    let mcp_plan = match crate::teammates_mcp_enforce::prepare_spawn_enforcement(
        &app,
        &session_id,
        binary_provider.as_deref(),
        &args,
        &workdir,
        account_profile_dir.as_deref(),
        devin_ask_edits == Some(true),
    ) {
        Ok(plan) => plan,
        Err(error) => {
            crate::diagnostics::record_error("provider-spawn", &error);
            return Err(error);
        }
    };

    // EXTERNAL(Devin CLI): `--config` is a global option on `devin` and must precede the `acp`
    // subcommand.
    let leading_args = if !mcp_plan.prepend_args.is_empty() {
        mcp_plan.prepend_args.clone()
    } else if devin_ask_edits == Some(true) {
        crate::devin_config::supervised_args(&app)?
    } else {
        Vec::new()
    };

    let _reservation = crate::worktree_lifecycle::reserve_spawn(&workdir)?;
    let (epoch, kill_all, prev) = host.begin_spawn(&session_id);
    if let Some(prev) = prev {
        terminate(prev.pid);
    }
    let keep_responsive = keep_responsive.unwrap_or(true);

    let mut cmd = Command::new(&command);
    cmd.args(&leading_args)
        .args(&args)
        .current_dir(&workdir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    prepare_child(&mut cmd, &command, keep_responsive);
    apply_provider_account(&app, &mut cmd, account.as_ref())?;
    crate::teammates_mcp_enforce::apply_enforcement_to_command(&mut cmd, &mcp_plan);
    crate::teammates_budget::apply_push_guard(&app, &session_id, &mut cmd);
    apply_claude_artifacts(
        &mut cmd,
        binary_provider.as_deref(),
        claude_artifacts.unwrap_or(false),
    );
    let codex_store = match codex_store.as_deref() {
        None => None,
        Some("mono")
            if binary_provider.as_deref() == Some("codex")
                && account.as_ref().is_some_and(|a| a.provider == "codex")
                && args.first().is_some_and(|a| a == "app-server") =>
        {
            let store =
                crate::codex_vibe_store::prepare(&app, account.as_ref().map(|a| a.id.as_str()))?;
            let private_path = serde_json::to_string(&store.home).map_err(|e| e.to_string())?;
            // EXTERNAL(Codex CLI): Explicit config overrides `CODEX_SQLITE_HOME`, so both
            // `CODEX_HOME` and `CODEX_SQLITE_HOME` must be overridden to prevent the user's
            // sqlite_home from indexing sessions in the Codex app.
            cmd.env("CODEX_HOME", &store.home)
                .env("CODEX_SQLITE_HOME", &store.home)
                .args(["-c", &format!("sqlite_home={private_path}")]);
            Some(Arc::new(store))
        }
        Some(_) => {
            return Err("Private Vibe storage is only supported for Codex app-server".into());
        }
    };

    crate::control::configure_child(&app, &session_id, &mut cmd);
    crate::browser::configure_child(&app, &session_id, &mut cmd);
    #[cfg(canvas_feature)]
    crate::canvas_bridge::configure_child(&app, &session_id, &mut cmd);
    #[cfg(canvas_feature)]
    crate::canvas_bridge::augment_child(
        &app,
        &session_id,
        binary_provider.as_deref(),
        &args,
        &mut cmd,
    );
    if let Some(provider) = binary_provider.as_deref() {
        let browser_env: Vec<(String, String)> = cmd
            .get_envs()
            .filter_map(|(key, value)| {
                Some((
                    key.to_string_lossy().into_owned(),
                    value?.to_string_lossy().into_owned(),
                ))
            })
            .collect();
        crate::browser::register_for_harness(&app, &session_id, provider, &workdir, &browser_env);
        #[cfg(canvas_feature)]
        crate::canvas_bridge::register_for_harness(
            &app,
            &session_id,
            provider,
            &workdir,
            &browser_env,
        );
    }

    let mut child = spawn_managed(&mut cmd, keep_responsive).map_err(|e| {
        let error = format!("Failed to start {command}: {e}");
        crate::diagnostics::record_error("provider-spawn", &error);
        error
    })?;
    let pid = child.id();

    let stdin = child
        .stdin
        .take()
        .ok_or_else(|| "Failed to open harness stdin".to_string())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Failed to open harness stdout".to_string())?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| "Failed to open harness stderr".to_string())?;

    let live = Arc::new(LiveChild {
        cwd: workdir.clone(),
        stdin: Mutex::new(stdin),
        pid,
        identity: crate::resources::identity(pid),
        account,
    });
    if let Some(rejected) = host.install_spawn(session_id.clone(), epoch, kill_all, live) {
        terminate(rejected.pid);
        thread::spawn(move || {
            let _ = child.wait();
        });
        return Err(SPAWN_CANCELLED.to_string());
    }

    let stdout_app = app.clone();
    let stdout_id = session_id.clone();
    let (stdout_tx, stdout_drained) = spawn_output_batcher(move |lines| {
        let _ = stdout_app.emit(
            STDOUT_EVENT,
            HarnessLines {
                session_id: stdout_id.clone(),
                lines,
            },
        );
    });
    let wait_store = codex_store.clone();
    let stdout_store = codex_store;
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else { break };
            if let Some(store) = &stdout_store {
                if line.contains("\"turn/completed\"")
                    || line.contains("\"item/started\"")
                    || line.contains("\"account/updated\"")
                {
                    store.sync_auth();
                }
            }
            if stdout_tx.send(line).is_err() {
                break;
            }
        }
    });

    let stderr_app = app.clone();
    let stderr_id = session_id.clone();
    thread::spawn(move || {
        for line in BufReader::new(stderr).lines() {
            let Ok(line) = line else { break };
            let _ = stderr_app.emit(
                STDERR_EVENT,
                HarnessLine {
                    session_id: stderr_id.clone(),
                    line,
                },
            );
        }
    });

    let wait_app = app.clone();
    let wait_id = session_id;
    let wait_pid = pid;
    thread::spawn(move || {
        let code = child.wait().ok().and_then(|status| status.code());
        let _ = stdout_drained.recv_timeout(OUTPUT_DRAIN_WAIT);
        if let Some(store) = wait_store {
            store.sync_auth();
        }
        if let Some(host) = wait_app.try_state::<HarnessHost>() {
            if host.remove_if_pid(&wait_id, wait_pid).is_some() {
                host.stop_sse(&wait_id);
            }
        }
        let _ = wait_app.emit(
            EXIT_EVENT,
            HarnessExit {
                session_id: wait_id,
                code,
                pid: wait_pid,
            },
        );
    });

    Ok(pid)
}

pub(crate) fn provider_account_dir(
    app: &AppHandle,
    provider: &str,
    account_id: Option<&str>,
) -> Result<Option<PathBuf>, String> {
    let Some(account_id) = account_id.filter(|id| *id != DEFAULT_PROVIDER_ACCOUNT_ID) else {
        return Ok(None);
    };
    let dir = provider_account_path(app, provider, account_id)?;
    std::fs::create_dir_all(&dir).map_err(|error| {
        format!(
            "Could not create the {provider} account directory {}: {error}",
            dir.display()
        )
    })?;
    restrict_account_dir(&dir).map_err(|error| {
        format!(
            "Could not secure the {provider} account directory {}: {error}",
            dir.display()
        )
    })?;
    Ok(Some(dir))
}

fn restrict_account_dir(dir: &Path) -> Result<(), String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))
            .map_err(|error| error.to_string())
    }
    #[cfg(not(unix))]
    {
        let _ = dir;
        Ok(())
    }
}

pub(crate) fn provider_account_path(
    app: &AppHandle,
    provider: &str,
    account_id: &str,
) -> Result<PathBuf, String> {
    let supported = vibegrid_app::provider::Kind::parse(provider)
        .is_some_and(vibegrid_app::accounts::supports_profiles);
    if !supported {
        return Err("Provider account profiles are not supported for this provider".into());
    }
    if account_id == DEFAULT_PROVIDER_ACCOUNT_ID {
        return Err("The default provider account cannot be removed".into());
    }
    if account_id.is_empty()
        || account_id.len() > 80
        || !account_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
    {
        return Err("Invalid provider account id".into());
    }
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("provider-accounts")
        .join(provider)
        .join(account_id))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShimAccountInput {
    provider: String,
    id: String,
    label: String,
    alias: Option<String>,
}

pub(crate) fn provider_shims_path(app: &AppHandle) -> Result<PathBuf, String> {
    let root = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    Ok(vibegrid_app::provider::cli_profiles::shims_dir(&root))
}

pub(crate) fn terminal_search_path(app: &AppHandle) -> String {
    let Ok(shims) = provider_shims_path(app) else {
        return gui_search_path();
    };
    let parts: Vec<PathBuf> = std::iter::once(shims)
        .chain(std::env::split_paths(&gui_search_path()))
        .collect();
    std::env::join_paths(parts)
        .map(|path| path.to_string_lossy().into_owned())
        .unwrap_or_else(|_| gui_search_path())
}

#[tauri::command]
pub fn provider_shims_sync(
    app: AppHandle,
    host: State<'_, HarnessHost>,
    accounts: Vec<ShimAccountInput>,
) -> Result<Vec<vibegrid_app::provider::cli_profiles::SyncedShim>, String> {
    let mut shims = Vec::new();
    for input in accounts {
        let Some(kind) = vibegrid_app::provider::Kind::parse(&input.provider) else {
            continue;
        };
        if !vibegrid_app::accounts::supports_profiles(kind)
            || input.id == DEFAULT_PROVIDER_ACCOUNT_ID
        {
            continue;
        }
        let Some(dir) = provider_account_dir(&app, &input.provider, Some(&input.id))? else {
            continue;
        };
        let binary = match host.runtime_binary_path(&input.provider) {
            Some(path) => resolve_harness_binary_override(&input.provider, &path)
                .map(|path| path.to_string_lossy().into_owned())
                .unwrap_or(path),
            None => resolve_harness_binary_default(&input.provider)
                .map(|path| path.to_string_lossy().into_owned())
                .unwrap_or_else(|| kind.binary_name().into()),
        };
        shims.push(vibegrid_app::provider::cli_profiles::ShimAccount {
            provider: kind,
            id: input.id,
            label: input.label,
            alias: input.alias,
            binary,
            profile_dir: dir,
        });
    }
    let dir = provider_shims_path(&app)?;
    vibegrid_app::provider::cli_profiles::sync_shims(&dir, &shims)
}

fn auth_status_value(state: vibegrid_app::provider::auth_status::AuthState) -> &'static str {
    use vibegrid_app::provider::auth_status::AuthState;
    match state {
        AuthState::Authenticated => "authenticated",
        AuthState::Unauthenticated => "unauthenticated",
        AuthState::Unknown => "unknown",
    }
}

fn auth_status_provider(provider: &str) -> Option<vibegrid_app::provider::Kind> {
    vibegrid_app::provider::Kind::parse(provider)
        .filter(|kind| vibegrid_app::provider::auth_status::status_args(*kind).is_some())
}

fn account_cli(
    app: &AppHandle,
    host: &HarnessHost,
    provider: &str,
    kind: vibegrid_app::provider::Kind,
    account_id: Option<String>,
) -> Result<(vibegrid_app::accounts::Profile, PathBuf), String> {
    let account_id = account_id.filter(|id| id != DEFAULT_PROVIDER_ACCOUNT_ID);
    if let Some(id) = &account_id {
        vibegrid_app::accounts::validate_id(id)?;
    }
    let binary = match host.runtime_binary_path(provider) {
        Some(path) => {
            resolve_harness_binary_override(provider, &path).unwrap_or_else(|_| PathBuf::from(path))
        }
        None => resolve_harness_binary_default(provider)
            .unwrap_or_else(|| PathBuf::from(kind.binary_name())),
    };
    let root = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    let profile = vibegrid_app::accounts::Profile::new(
        account_id.as_deref().unwrap_or(DEFAULT_PROVIDER_ACCOUNT_ID),
        &root,
    );
    Ok((profile, binary))
}

#[tauri::command(async)]
pub fn provider_auth_status(
    app: AppHandle,
    host: State<'_, HarnessHost>,
    provider: String,
    account_id: Option<String>,
) -> Result<Option<&'static str>, String> {
    let Some(kind) = auth_status_provider(&provider) else {
        return Ok(None);
    };
    let (profile, binary) = account_cli(&app, &host, &provider, kind, account_id)?;
    Ok(Some(auth_status_value(
        vibegrid_app::provider::auth_status::probe(kind, &profile, &binary),
    )))
}

#[tauri::command(async)]
pub fn provider_plugins_list(
    app: AppHandle,
    host: State<'_, HarnessHost>,
    provider: String,
    account_id: Option<String>,
) -> Result<Option<Vec<vibegrid_app::provider::plugin_discovery::PluginDescriptor>>, String> {
    let Some(kind) = vibegrid_app::provider::Kind::parse(&provider)
        .filter(|kind| vibegrid_app::provider::plugin_discovery::list_args(*kind).is_some())
    else {
        return Ok(None);
    };
    let (profile, binary) = account_cli(&app, &host, &provider, kind, account_id)?;
    vibegrid_app::provider::plugin_discovery::probe(kind, &profile, &binary).map(Some)
}

#[tauri::command(async)]
pub fn provider_account_remove(
    app: AppHandle,
    host: State<'_, HarnessHost>,
    provider: String,
    account_id: String,
) -> Result<(), String> {
    let dir = provider_account_path(&app, &provider, &account_id)?;
    host.kill_account(&provider, &account_id);

    #[cfg(target_os = "macos")]
    if provider == "claude" {
        crate::rate_limits::delete_claude_keychain_credentials(&dir)?;
    }

    let metadata = match std::fs::symlink_metadata(&dir) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => {
            return Err(format!(
                "Could not inspect the {provider} account directory {}: {error}",
                dir.display()
            ));
        }
    };
    if metadata.file_type().is_symlink() || metadata.is_file() {
        std::fs::remove_file(&dir)
    } else {
        std::fs::remove_dir_all(&dir)
    }
    .map_err(|error| {
        format!(
            "Could not remove the {provider} account directory {}: {error}",
            dir.display()
        )
    })
}

fn resolve_provider_account_dir(
    app: &AppHandle,
    account: Option<&HarnessAccount>,
) -> Result<Option<PathBuf>, String> {
    let Some(account) = account else {
        return Ok(None);
    };
    if account.id == DEFAULT_PROVIDER_ACCOUNT_ID {
        return Ok(None);
    }
    let kind = vibegrid_app::provider::Kind::parse(&account.provider)
        .filter(|kind| vibegrid_app::accounts::supports_profiles(*kind))
        .ok_or("Provider account profiles are not supported for this provider")?;
    let root = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    vibegrid_app::accounts::Profile::new(&account.id, &root).directory(kind)
}

fn apply_provider_account(
    app: &AppHandle,
    cmd: &mut Command,
    account: Option<&HarnessAccount>,
) -> Result<(), String> {
    let Some(account) = account else {
        return Ok(());
    };
    if account.id == DEFAULT_PROVIDER_ACCOUNT_ID {
        return Ok(());
    }
    let kind = vibegrid_app::provider::Kind::parse(&account.provider)
        .filter(|kind| vibegrid_app::accounts::supports_profiles(*kind))
        .ok_or("Provider account profiles are not supported for this provider")?;
    let root = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    vibegrid_app::accounts::Profile::new(&account.id, &root).apply(kind, cmd)
}

fn apply_claude_artifacts(cmd: &mut Command, provider: Option<&str>, enabled: bool) {
    if provider != Some("claude") {
        return;
    }
    vibegrid_app::provider::with_claude_artifact_opt_in(
        cmd,
        enabled,
        std::env::var_os("CLAUDE_CODE_ARTIFACT").as_deref(),
    );
}

#[cfg(test)]
mod claude_artifacts_tests {
    use super::*;

    #[test]
    fn the_artifacts_opt_in_reaches_claude_spawns_only() {
        fn env(cmd: &Command) -> Option<Option<String>> {
            cmd.get_envs()
                .find(|(key, _)| key.to_string_lossy() == "CLAUDE_CODE_ARTIFACT")
                .map(|(_, value)| value.map(|v| v.to_string_lossy().into_owned()))
        }

        let mut claude = Command::new("unused");
        apply_claude_artifacts(&mut claude, Some("claude"), true);
        assert_eq!(env(&claude), Some(Some("1".into())));

        let mut codex = Command::new("unused");
        apply_claude_artifacts(&mut codex, Some("codex"), true);
        assert_eq!(env(&codex), None, "only Claude reads the opt-in");

        let mut unresolved = Command::new("unused");
        apply_claude_artifacts(&mut unresolved, None, true);
        assert_eq!(env(&unresolved), None);
    }
}

#[tauri::command]
pub async fn harness_write(
    host: State<'_, HarnessHost>,
    session_id: String,
    line: String,
) -> Result<(), String> {
    let live = host
        .get(&session_id)
        .ok_or_else(|| "Harness process is not running".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut stdin = live.stdin.lock().unwrap_or_else(|e| e.into_inner());
        stdin
            .write_all(line.as_bytes())
            .and_then(|_| stdin.write_all(b"\n"))
            .and_then(|_| stdin.flush())
            .map_err(|e| format!("Failed to write to harness: {e}"))
    })
    .await
    .map_err(|e| format!("Harness write task failed: {e}"))?
}

#[tauri::command(async)]
pub fn harness_kill(host: State<'_, HarnessHost>, session_id: String) -> Result<(), String> {
    host.stop_sse(&session_id);
    if let Some(live) = host.kill_session(&session_id) {
        terminate(live.pid);
    }
    Ok(())
}

#[tauri::command(async)]
pub fn harness_kill_all(host: State<'_, HarnessHost>) -> Result<(), String> {
    host.kill_all();
    Ok(())
}

#[tauri::command]
pub async fn harness_http(
    url: String,
    method: String,
    headers: Option<HashMap<String, String>>,
    body: Option<String>,
    timeout_ms: Option<u64>,
) -> Result<HarnessHttpResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        assert_loopback(&url)?;
        let timeout = Duration::from_millis(timeout_ms.unwrap_or(30_000).max(1));
        let agent = ureq::AgentBuilder::new().timeout(timeout).build();
        let mut request = agent.request(&method, &url);
        if let Some(headers) = &headers {
            for (key, value) in headers {
                request = request.set(key, value);
            }
        }
        let result = match body {
            Some(payload) => request.send_string(&payload),
            None => request.call(),
        };
        match result {
            Ok(response) => read_http_response(response),
            Err(ureq::Error::Status(status, response)) => {
                let body = response.into_string().unwrap_or_default();
                Ok(HarnessHttpResponse { status, body })
            }
            Err(error) => Err(format!("OpenCode HTTP failed: {error}")),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn harness_sse_open(
    app: AppHandle,
    host: State<HarnessHost>,
    session_id: String,
    url: String,
    headers: Option<HashMap<String, String>>,
) -> Result<(), String> {
    assert_loopback(&url)?;
    if host.get(&session_id).is_none() {
        crate::teammates_mcp_enforce::validate_shared_daemon_session(&app, &session_id)?;
    }
    host.stop_sse(&session_id);
    let stop = Arc::new(AtomicBool::new(false));
    host.insert_sse(
        session_id.clone(),
        Arc::new(LiveSse {
            stop: Arc::clone(&stop),
        }),
    );

    thread::spawn(move || {
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(10))
            .timeout_read(SSE_READ_POLL_TIMEOUT)
            .timeout_write(Duration::from_secs(30))
            .build();
        let mut request = agent.get(&url).set("Accept", "text/event-stream");
        if let Some(headers) = &headers {
            for (key, value) in headers {
                request = request.set(key, value);
            }
        }
        let result = request.call();
        if stop.load(Ordering::SeqCst) {
            emit_sse_end(&app, &session_id, None);
            return;
        }
        match result {
            Ok(response) => {
                let reader = BufReader::new(response.into_reader());
                let events_app = app.clone();
                let events_id = session_id.clone();
                let (tx, drained) = spawn_output_batcher(move |events| {
                    let _ = events_app.emit(
                        SSE_EVENT,
                        HarnessSseBatch {
                            session_id: events_id.clone(),
                            events,
                        },
                    );
                });
                read_sse(reader, &stop, |data| {
                    let _ = tx.send(data);
                });
                drop(tx);
                let _ = drained.recv();
                emit_sse_end(&app, &session_id, None);
            }
            Err(error) => {
                emit_sse_end(
                    &app,
                    &session_id,
                    Some(format!("OpenCode event stream failed: {error}")),
                );
            }
        }
    });

    Ok(())
}

#[tauri::command]
pub fn harness_sse_close(host: State<HarnessHost>, session_id: String) -> Result<(), String> {
    host.stop_sse(&session_id);
    Ok(())
}

fn read_http_response(response: ureq::Response) -> Result<HarnessHttpResponse, String> {
    let status = response.status();
    let body = response
        .into_string()
        .map_err(|e| format!("Failed to read OpenCode response: {e}"))?;
    Ok(HarnessHttpResponse { status, body })
}

fn read_sse<R: BufRead>(mut reader: R, stop: &AtomicBool, mut send: impl FnMut(String)) {
    let mut data = String::new();
    let mut raw = String::new();
    loop {
        if stop.load(Ordering::SeqCst) {
            break;
        }
        raw.clear();
        match reader.read_line(&mut raw) {
            Ok(0) => break,
            Ok(_) => {
                if stop.load(Ordering::SeqCst) {
                    break;
                }
                let line = raw.trim_end_matches(['\r', '\n']);
                if line.starts_with(':') {
                    continue;
                }
                if line.is_empty() {
                    if data.is_empty() {
                        continue;
                    }
                    send(std::mem::take(&mut data));
                    continue;
                }
                if let Some(rest) = line.strip_prefix("data:") {
                    let piece = rest.strip_prefix(' ').unwrap_or(rest);
                    if !data.is_empty() {
                        data.push('\n');
                    }
                    data.push_str(piece);
                }
            }
            Err(err)
                if matches!(
                    err.kind(),
                    std::io::ErrorKind::TimedOut
                        | std::io::ErrorKind::WouldBlock
                        | std::io::ErrorKind::Interrupted
                ) =>
            {
                continue;
            }
            Err(_) => break,
        }
    }
}

fn emit_sse_end(app: &AppHandle, session_id: &str, error: Option<String>) {
    let _ = app.emit(
        SSE_END_EVENT,
        HarnessSseEnd {
            session_id: session_id.to_string(),
            error,
        },
    );
}

fn assert_loopback(url: &str) -> Result<(), String> {
    let lower = url.to_ascii_lowercase();
    if lower.starts_with("http://127.0.0.1:")
        || lower.starts_with("http://127.0.0.1/")
        || lower.starts_with("http://localhost:")
        || lower.starts_with("http://localhost/")
    {
        return Ok(());
    }
    Err("OpenCode HTTP is limited to localhost".into())
}

const EXEC_ALLOWED_ARGS: &[&[&str]] = &[
    &["--version"],
    &["--list-models"],
    &["models", "--verbose"],
    &["models", "--json"],
    &["models"],
    &["status", "--json"],
    &["agent", "list"],
];

fn exec_args_allowed(binary_provider: Option<&str>, args: &[String]) -> bool {
    let matches = |a: &&[&str]| a.len() == args.len() && a.iter().zip(args).all(|(x, y)| x == y);
    EXEC_ALLOWED_ARGS.iter().any(matches)
        || crate::teammates_mcp_enforce::exec_invokes_shared_daemon(binary_provider, args)
        || (binary_provider == Some("devin") && matches(&&["auth", "status"][..]))
        || (binary_provider == Some("grok")
            && args.len() == 4
            && args[0] == "--no-auto-update"
            && args[1] == "sessions"
            && args[2] == "delete"
            && args[3].len() == 36
            && uuid::Uuid::parse_str(&args[3]).is_ok())
}

pub(crate) fn is_resolved_harness_binary(
    command: &str,
    binary_provider: Option<&str>,
    binary_path: Option<&str>,
) -> bool {
    let Some(provider) = binary_provider else {
        return false;
    };
    let resolved = match binary_path {
        Some(binary_path) => resolve_harness_binary_override(provider, binary_path),
        None => resolve_harness_binary_default(provider)
            .ok_or_else(|| format!("Unsupported configured harness provider: {provider}")),
    };
    resolved.is_ok_and(|path| path == Path::new(command))
}

#[tauri::command]
pub async fn harness_exec(
    app: AppHandle,
    command: String,
    args: Vec<String>,
    cwd: Option<String>,
    binary_provider: Option<String>,
    binary_path: Option<String>,
    account: Option<HarnessAccount>,
) -> Result<String, String> {
    if !exec_args_allowed(binary_provider.as_deref(), &args) {
        return Err("harness_exec: unsupported arguments".into());
    }
    let account_profile = match account
        .as_ref()
        .filter(|account| account.id != DEFAULT_PROVIDER_ACCOUNT_ID)
    {
        Some(account) => {
            let kind = vibegrid_app::provider::Kind::parse(&account.provider)
                .filter(|kind| vibegrid_app::accounts::supports_profiles(*kind))
                .ok_or("Provider account profiles are not supported for this provider")?;
            let root = app
                .path()
                .app_data_dir()
                .map_err(|error| error.to_string())?;
            Some((
                kind,
                vibegrid_app::accounts::Profile::new(&account.id, &root),
            ))
        }
        None => None,
    };
    tauri::async_runtime::spawn_blocking(move || {
        if !is_resolved_harness_binary(&command, binary_provider.as_deref(), binary_path.as_deref())
        {
            return Err("harness_exec: not a resolved harness CLI".to_string());
        }
        let account = account_profile
            .as_ref()
            .map(|(kind, profile)| (*kind, profile));
        exec_capture(&command, &args, cwd.as_deref(), account)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn exec_capture(
    command: &str,
    args: &[String],
    cwd: Option<&str>,
    account: Option<(
        vibegrid_app::provider::Kind,
        &vibegrid_app::accounts::Profile,
    )>,
) -> Result<String, String> {
    let output = exec_output_with_account(command, args, cwd, EXEC_TIMEOUT, account)?;
    let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
    if output.status.success() || !stdout.trim().is_empty() {
        return Ok(stdout);
    }
    let stderr = String::from_utf8_lossy(&output.stderr);
    Err(stderr.trim().to_string())
}

const EXEC_TIMEOUT: Duration = Duration::from_secs(15);

pub(crate) fn exec_output(
    command: &str,
    args: &[String],
    cwd: Option<&str>,
    timeout: Duration,
) -> Result<std::process::Output, String> {
    exec_output_with_account(command, args, cwd, timeout, None)
}

pub(crate) fn exec_output_with_account(
    command: &str,
    args: &[String],
    cwd: Option<&str>,
    timeout: Duration,
    account: Option<(
        vibegrid_app::provider::Kind,
        &vibegrid_app::accounts::Profile,
    )>,
) -> Result<std::process::Output, String> {
    let mut cmd = Command::new(command);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    prepare_child(&mut cmd, command, true);
    if let Some((kind, profile)) = account {
        profile.apply(kind, &mut cmd)?;
    }
    if let Some(dir) = cwd {
        let workdir = expand_home(dir);
        if workdir.is_dir() {
            cmd.current_dir(workdir);
        }
    }

    let child =
        spawn_managed(&mut cmd, true).map_err(|e| format!("Failed to run {command}: {e}"))?;
    let pid = child.id();
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let _ = tx.send(child.wait_with_output());
    });

    match rx.recv_timeout(timeout) {
        Ok(Ok(output)) => Ok(output),
        Ok(Err(e)) => Err(format!("Failed to run {command}: {e}")),
        Err(_) => {
            terminate(pid);
            Err(format!("{command} timed out"))
        }
    }
}

const KILL_ESCALATE: Duration = Duration::from_secs(2);
#[cfg(not(windows))]
const KILL_ALL_GRACE: Duration = Duration::from_millis(300);
#[cfg(not(windows))]
const KILL_ALL_KILL_WAIT: Duration = Duration::from_millis(150);
const HARNESS_PARENT_ENV: &str = "VIBEGRID_HARNESS_PARENT";

const LOGIN_SHELL_TIMEOUT: Duration = Duration::from_secs(5);

const SPAWN_CANCELLED: &str = "Harness start was cancelled";

fn isolate_child(cmd: &mut Command, keep_responsive: bool) {
    crate::background_work::configure_child(cmd, keep_responsive);
    cmd.env(HARNESS_PARENT_ENV, std::process::id().to_string());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;
        let mut flags = CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP;
        if keep_responsive {
            flags |= BELOW_NORMAL_PRIORITY_CLASS;
        }
        cmd.creation_flags(flags);
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = cmd;
    }
}

fn spawn_managed(cmd: &mut Command, keep_responsive: bool) -> std::io::Result<std::process::Child> {
    #[cfg(windows)]
    {
        crate::windows::spawn_managed(cmd, keep_responsive)
    }
    #[cfg(unix)]
    {
        let _ = keep_responsive;
        spawn_retrying_text_file_busy(cmd)
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = keep_responsive;
        cmd.spawn()
    }
}

// EXTERNAL(Linux): Linux refuses `execve` (ETXTBSY) while any process or sibling thread's
// pre-exec child holds the binary open for writing, requiring retries during upgrades or
// concurrent spawns.
#[cfg(unix)]
fn spawn_retrying_text_file_busy(cmd: &mut Command) -> std::io::Result<std::process::Child> {
    const ATTEMPTS: u32 = 4;
    for attempt in 1..ATTEMPTS {
        match cmd.spawn() {
            Err(e) if is_text_file_busy(&e) => thread::sleep(Duration::from_millis(20) * attempt),
            settled => return settled,
        }
    }
    cmd.spawn()
}

#[cfg(unix)]
fn is_text_file_busy(error: &std::io::Error) -> bool {
    error.raw_os_error() == Some(libc::ETXTBSY)
}

fn terminate(pid: u32) {
    terminate_after(pid, KILL_ESCALATE);
}

fn terminate_after(pid: u32, escalate: Duration) {
    if pid == 0 || pid == 1 {
        return;
    }
    #[cfg(windows)]
    {
        let _ = escalate;
        signal_tree(pid, TreeSignal::Kill);
    }
    #[cfg(not(windows))]
    {
        signal_tree(pid, TreeSignal::Term);
        thread::spawn(move || {
            thread::sleep(escalate);
            if tree_alive(pid) {
                signal_tree(pid, TreeSignal::Kill);
            }
        });
    }
}

pub(crate) fn terminate_all(pids: &[u32]) {
    let pids: Vec<u32> = pids.iter().copied().filter(|pid| *pid > 1).collect();
    #[cfg(windows)]
    for pid in pids {
        signal_tree(pid, TreeSignal::Kill);
    }
    #[cfg(not(windows))]
    {
        if pids.is_empty() {
            return;
        }
        for pid in &pids {
            signal_tree(*pid, TreeSignal::Term);
        }
        wait_until_dead(&pids, Instant::now() + KILL_ALL_GRACE);
        let remaining: Vec<u32> = pids
            .iter()
            .copied()
            .filter(|pid| tree_alive(*pid))
            .collect();
        if remaining.is_empty() {
            return;
        }
        for pid in &remaining {
            signal_tree(*pid, TreeSignal::Kill);
        }
        wait_until_dead(&remaining, Instant::now() + KILL_ALL_KILL_WAIT);
    }
}

#[cfg(not(windows))]
fn wait_until_dead(pids: &[u32], until: Instant) {
    while Instant::now() < until {
        if pids.iter().all(|pid| !tree_alive(*pid)) {
            return;
        }
        thread::sleep(Duration::from_millis(20));
    }
}

enum TreeSignal {
    #[cfg(not(windows))]
    Term,
    Kill,
}

fn signal_tree(pid: u32, signal: TreeSignal) {
    #[cfg(unix)]
    {
        let sig = match signal {
            TreeSignal::Term => libc::SIGTERM,
            TreeSignal::Kill => libc::SIGKILL,
        };
        let ipid = pid as i32;
        unsafe {
            libc::kill(-ipid, sig);
            libc::kill(ipid, sig);
        }
    }
    #[cfg(windows)]
    {
        let _ = signal;
        let mut cmd = Command::new("taskkill");
        crate::hide_window_console(&mut cmd);
        cmd.args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        let _ = cmd.status();
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = signal;
        let _ = Command::new("kill").arg(pid.to_string()).status();
    }
}

#[cfg(not(windows))]
fn tree_alive(pid: u32) -> bool {
    #[cfg(unix)]
    {
        let ipid = pid as i32;
        unsafe { libc::kill(ipid, 0) == 0 || libc::kill(-ipid, 0) == 0 }
    }
    #[cfg(not(unix))]
    {
        let _ = pid;
        false
    }
}

#[cfg(unix)]
fn process_alive(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    #[cfg(unix)]
    {
        unsafe { libc::kill(pid as i32, 0) == 0 }
    }
    #[cfg(not(unix))]
    {
        let _ = pid;
        false
    }
}

#[cfg(any(unix, test))]
#[derive(Debug, Clone)]
struct ProcessSnapshot {
    pid: u32,
    ppid: u32,
    args: String,
    harness_parent: Option<u32>,
}

pub(crate) fn reap_orphaned_harness_processes() {
    #[cfg(unix)]
    {
        let our_pid = std::process::id();
        thread::spawn(move || reap_snapshots(&snapshot_processes(), our_pid));
    }
}

#[cfg(unix)]
fn reap_snapshots(rows: &[ProcessSnapshot], our_pid: u32) {
    let pids: Vec<u32> = rows
        .iter()
        .filter(|row| should_reap_process(row, our_pid, process_alive))
        .map(|row| row.pid)
        .collect();
    terminate_all(&pids);
}

#[cfg(any(unix, test))]
fn should_reap_process(
    proc: &ProcessSnapshot,
    our_pid: u32,
    parent_alive: impl Fn(u32) -> bool,
) -> bool {
    if proc.pid == our_pid || proc.pid <= 1 || proc.ppid == our_pid {
        return false;
    }
    if let Some(parent) = proc.harness_parent {
        return looks_like_harness_argv(&proc.args) && parent != our_pid && !parent_alive(parent);
    }
    proc.ppid == 1 && is_legacy_orphaned_cursor_acp(&proc.args)
}

#[cfg(any(unix, test))]
fn is_legacy_orphaned_cursor_acp(args: &str) -> bool {
    if !args.contains("cursor-agent") {
        return false;
    }
    args.split_whitespace().any(|part| part == "acp")
}

#[cfg(any(unix, test))]
fn looks_like_harness_argv(args: &str) -> bool {
    if is_legacy_orphaned_cursor_acp(args) {
        return true;
    }
    args.split_whitespace().any(is_harness_argv_token)
}

#[cfg(any(unix, test))]
fn is_harness_argv_token(part: &str) -> bool {
    let name = Path::new(part)
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or(part);
    matches!(
        name,
        "cursor-agent"
            | "pi-coding-agent"
            | "claude"
            | "codex"
            | "opencode"
            | "grok"
            | "omp"
            | "fx"
            | "hermes"
            | "devin"
            | "kimi"
            | "commandcode"
            | "mcode"
            | "alysis"
            | "step"
            | "codebuddy"
            | "agy"
            | "agy_acp_server.par"
            | "pi"
            | "worker-server"
            | "app-server"
    )
}

#[cfg(any(all(unix, not(target_os = "linux")), test))]
fn parse_ps_row(line: &str) -> Option<ProcessSnapshot> {
    let s = line.trim();
    let pid_end = s.find(char::is_whitespace)?;
    let pid: u32 = s[..pid_end].parse().ok()?;
    let rest = s[pid_end..].trim_start();
    let ppid_end = rest.find(char::is_whitespace)?;
    let ppid: u32 = rest[..ppid_end].parse().ok()?;
    let args = rest[ppid_end..].trim_start();
    if args.is_empty() {
        return None;
    }
    Some(ProcessSnapshot {
        pid,
        ppid,
        args: args.to_string(),
        harness_parent: harness_parent_from_bytes(args.as_bytes()),
    })
}

#[cfg(any(unix, test))]
fn harness_parent_from_bytes(buf: &[u8]) -> Option<u32> {
    let mut needle = Vec::with_capacity(HARNESS_PARENT_ENV.len() + 1);
    needle.extend_from_slice(HARNESS_PARENT_ENV.as_bytes());
    needle.push(b'=');
    let pos = buf
        .windows(needle.len())
        .position(|chunk| chunk == needle)?;
    let start = pos + needle.len();
    let digits = buf[start..]
        .iter()
        .take_while(|b| b.is_ascii_digit())
        .count();
    std::str::from_utf8(&buf[start..start + digits])
        .ok()?
        .parse()
        .ok()
}

// EXTERNAL(Linux): On Linux, `systemd --user` adopts orphaned user-session processes instead of
// PID 1, so orphan detection cannot rely on `ppid == 1` and must check the process marker.
#[cfg(unix)]
fn snapshot_processes() -> Vec<ProcessSnapshot> {
    #[cfg(target_os = "linux")]
    {
        snapshot_from_proc()
    }
    #[cfg(not(target_os = "linux"))]
    {
        snapshot_from_ps()
    }
}

// EXTERNAL(POSIX / Linux): `ps -E`/`-e` dumps every process's environment on Unix; listing argv
// first and reading environ only for agent CLIs avoids exposing unrelated process secrets while
// handling Linux `systemd --user` adoption.
#[cfg(all(unix, not(target_os = "linux")))]
fn snapshot_from_ps() -> Vec<ProcessSnapshot> {
    let mut cmd = Command::new("ps");
    #[cfg(target_os = "macos")]
    {
        cmd.args(["-axww", "-o", "pid=", "-o", "ppid=", "-o", "command="]);
    }
    #[cfg(not(target_os = "macos"))]
    {
        cmd.args(["-axww", "-o", "pid=", "-o", "ppid=", "-o", "args="]);
    }
    let Ok(output) = cmd.output() else {
        return Vec::new();
    };
    let mut rows: Vec<ProcessSnapshot> = String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter_map(parse_ps_row)
        .collect();
    attach_markers_from_env(&mut rows);
    rows
}

#[cfg(target_os = "linux")]
fn snapshot_from_proc() -> Vec<ProcessSnapshot> {
    let Ok(entries) = std::fs::read_dir("/proc") else {
        return Vec::new();
    };
    let mut rows: Vec<ProcessSnapshot> = entries
        .flatten()
        .filter_map(|entry| {
            let pid: u32 = entry.file_name().to_str()?.parse().ok()?;
            let dir = entry.path();
            let cmdline = std::fs::read(dir.join("cmdline")).ok()?;
            if cmdline.is_empty() {
                return None;
            }
            Some(ProcessSnapshot {
                pid,
                ppid: proc_ppid(&dir)?,
                args: String::from_utf8_lossy(&cmdline).replace('\0', " "),
                harness_parent: None,
            })
        })
        .collect();
    attach_markers_from_env(&mut rows);
    rows
}

#[cfg(unix)]
fn attach_markers_from_env(rows: &mut [ProcessSnapshot]) {
    let pids: Vec<u32> = rows
        .iter()
        .filter(|row| row.harness_parent.is_none() && looks_like_harness_argv(&row.args))
        .map(|row| row.pid)
        .collect();
    if pids.is_empty() {
        return;
    }
    let parents = read_harness_parents(&pids);
    for row in rows {
        if row.harness_parent.is_some() {
            continue;
        }
        if let Some(parent) = parents.get(&row.pid).copied() {
            row.harness_parent = Some(parent);
        }
    }
}

#[cfg(all(unix, not(target_os = "linux")))]
fn read_harness_parents(pids: &[u32]) -> HashMap<u32, u32> {
    let mut found = HashMap::new();
    if pids.is_empty() {
        return found;
    }
    let list = pids
        .iter()
        .map(|pid| pid.to_string())
        .collect::<Vec<_>>()
        .join(",");
    let mut cmd = Command::new("ps");
    #[cfg(target_os = "macos")]
    {
        cmd.args(["-Eww", "-p", &list, "-o", "pid=", "-o", "command="]);
    }
    #[cfg(not(target_os = "macos"))]
    {
        cmd.args(["-eww", "-p", &list, "-o", "pid=", "-o", "args="]);
    }
    let Ok(output) = cmd.output() else {
        return found;
    };
    for line in String::from_utf8_lossy(&output.stdout).lines() {
        let Some((pid, command)) = parse_ps_pid_command(line) else {
            continue;
        };
        if let Some(parent) = harness_parent_from_bytes(command.as_bytes()) {
            found.insert(pid, parent);
        }
    }
    found
}

#[cfg(any(all(unix, not(target_os = "linux")), test))]
fn parse_ps_pid_command(line: &str) -> Option<(u32, String)> {
    let s = line.trim();
    let pid_end = s.find(char::is_whitespace)?;
    let pid: u32 = s[..pid_end].parse().ok()?;
    let command = s[pid_end..].trim_start();
    if command.is_empty() {
        return None;
    }
    Some((pid, command.to_string()))
}

#[cfg(target_os = "linux")]
fn read_harness_parents(pids: &[u32]) -> HashMap<u32, u32> {
    pids.iter()
        .filter_map(|pid| {
            let buf = std::fs::read(format!("/proc/{pid}/environ")).ok()?;
            Some((*pid, harness_parent_from_bytes(&buf)?))
        })
        .collect()
}

#[cfg(target_os = "linux")]
fn proc_ppid(dir: &Path) -> Option<u32> {
    parse_proc_ppid(&std::fs::read_to_string(dir.join("stat")).ok()?)
}

// EXTERNAL(Linux procfs): In Linux `/proc/<pid>/stat`, `comm` is unquoted and can contain
// spaces or parentheses, so field 4 (`ppid`) must be parsed starting after the last `)`.
#[cfg(any(target_os = "linux", test))]
fn parse_proc_ppid(stat: &str) -> Option<u32> {
    stat.get(stat.rfind(')')? + 1..)?
        .split_whitespace()
        .nth(1)?
        .parse()
        .ok()
}

fn resolve_cursor_agent() -> Option<PathBuf> {
    let home = dirs_home().map(PathBuf::from);
    let mut candidates: Vec<PathBuf> = Vec::new();

    // EXTERNAL(macOS): Resolving versioned Cursor paths causes macOS TCC to treat every CLI
    // upgrade as a new binary, so stable shims must be preferred first.
    if let Some(home) = &home {
        candidates.push(home.join(".local/bin/cursor-agent"));
        candidates.push(home.join(".local/bin/agent"));
        candidates.push(home.join(".cargo/bin/cursor-agent"));
    }
    candidates.push(PathBuf::from("/opt/homebrew/bin/cursor-agent"));
    candidates.push(PathBuf::from("/usr/local/bin/cursor-agent"));
    candidates.push(PathBuf::from("/usr/bin/cursor-agent"));
    candidates.push(PathBuf::from("/snap/bin/cursor-agent"));
    if let Some(from_shell) = which_via_login_shell("cursor-agent") {
        candidates.push(from_shell);
    }

    first_binary_matching(candidates, is_cursor_agent)
}

fn resolve_harness_binary_default(provider: &str) -> Option<PathBuf> {
    match provider {
        "claude" => resolve_claude(),
        "codex" => resolve_codex(),
        "cursor" => resolve_cursor_agent(),
        "grok" => resolve_grok(),
        "opencode" => resolve_opencode(),
        "pi" => resolve_pi(),
        "omp" => resolve_omp(),
        "fx" => resolve_fx(),
        "hermes" => resolve_hermes(),
        "antigravity" => resolve_antigravity(),
        "devin" => resolve_devin(),
        "kimi" | "commandcode" => resolve_named_acp(provider),
        "minimax" => resolve_minimax(),
        "alysis" => resolve_alysis(),
        "stepcode" => resolve_stepcode(),
        "codebuddy" => resolve_codebuddy(),
        _ => None,
    }
}

const MAX_CONFIGURED_BINARY_VALIDATIONS: usize = 32;
type ConfiguredBinaryValidation = (String, PathBuf);
type ConfiguredBinaryValidationCache = HashMap<(String, String), ConfiguredBinaryValidation>;

static CONFIGURED_BINARY_VALIDATIONS: OnceLock<Mutex<ConfiguredBinaryValidationCache>> =
    OnceLock::new();

fn configured_binary_fingerprint(path: &Path) -> Option<String> {
    let metadata = std::fs::metadata(path).ok()?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Some(format!(
            "{}:{}:{}:{:?}",
            metadata.len(),
            metadata.dev(),
            metadata.ino(),
            metadata.modified().ok()
        ))
    }
    #[cfg(not(unix))]
    {
        Some(format!("{}:{:?}", metadata.len(), metadata.modified().ok()))
    }
}

fn resolve_harness_binary_override(provider: &str, binary_path: &str) -> Result<PathBuf, String> {
    let names: &[&str] = match provider {
        "claude" => &["claude"],
        "codex" => &["codex"],
        "cursor" => &["cursor-agent", "agent"],
        "grok" => &["grok"],
        "opencode" => &["opencode"],
        "pi" => &["pi", "pi-coding-agent"],
        "omp" => &["omp"],
        "fx" => &["fx"],
        "hermes" => &["hermes"],
        "antigravity" => &["agy", "agy_acp_server.par"],
        "devin" => &["devin"],
        "kimi" => &["kimi"],
        "commandcode" => &["commandcode"],
        "minimax" => &["mcode"],
        "alysis" => &["alysis"],
        "stepcode" => &["step"],
        "codebuddy" => &["codebuddy"],
        _ => {
            return Err(format!(
                "Unsupported configured harness provider: {provider}"
            ));
        }
    };
    let path = resolve_configured_harness_binary(binary_path, provider, names)?;
    let fingerprint = configured_binary_fingerprint(&path);
    let key = (provider.to_string(), binary_path.to_string());
    let cache = CONFIGURED_BINARY_VALIDATIONS.get_or_init(|| Mutex::new(HashMap::new()));
    if let Some(fingerprint) = fingerprint.as_deref() {
        if let Ok(cache) = cache.lock() {
            if cache
                .get(&key)
                .is_some_and(|(cached, _)| Some(cached.as_str()) == Some(fingerprint))
            {
                return Ok(path);
            }
        }
    }
    validate_configured_harness_binary_identity(provider, &path, binary_path)?;
    validate_harness_binary_version(provider, &path)?;
    if let Some(fingerprint) = fingerprint {
        if let Ok(mut cache) = cache.lock() {
            if cache.len() >= MAX_CONFIGURED_BINARY_VALIDATIONS {
                if let Some(oldest) = cache.keys().next().cloned() {
                    cache.remove(&oldest);
                }
            }
            cache.insert(key, (fingerprint, path.clone()));
        }
    }
    Ok(path)
}

fn is_supported_harness_version(version: &str) -> bool {
    version.split_whitespace().any(|token| {
        let token = token
            .strip_prefix('v')
            .or_else(|| token.strip_prefix('V'))
            .unwrap_or(token);
        let (version, build) = match token.split_once('-') {
            Some((version, build)) => (version, Some(build)),
            None => (token, None),
        };
        let mut parts = version.split('.');
        let digits = |part: &str| !part.is_empty() && part.chars().all(|c| c.is_ascii_digit());
        let valid = parts.next().is_some_and(digits)
            && parts.next().is_some_and(digits)
            && parts.next().is_some_and(digits)
            && parts.next().is_none();
        let valid_build = build.is_none_or(|build| {
            !build.is_empty()
                && build
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '+' | '-'))
        });
        valid && valid_build
    })
}

fn validate_harness_binary_version(provider: &str, path: &Path) -> Result<(), String> {
    // EXTERNAL(Antigravity CLI): `agy --version` returns a plain semver, whereas the legacy
    // `agy_acp_server.par` has no version flag and must skip version probing.
    if provider == "antigravity" && !binary_name_eq(path, "agy") {
        return Ok(());
    }
    let version = exec_capture(
        &path.to_string_lossy(),
        &["--version".to_string()],
        None,
        None,
    )?;
    let lower = version.to_ascii_lowercase();
    let has_version = is_supported_harness_version(&version);
    let provider_marker = match provider {
        "claude" => lower.contains("claude"),
        "codex" => lower.contains("codex"),
        "hermes" => lower.contains("hermes"),
        "devin" => lower.contains("devin"),
        _ => true,
    };
    if has_version && provider_marker {
        Ok(())
    } else {
        Err(format!(
            "Configured {provider} binary returned an invalid version."
        ))
    }
}

fn resolve_configured_harness_binary(
    binary_path: &str,
    provider: &str,
    names: &[&str],
) -> Result<PathBuf, String> {
    let binary_path = binary_path.trim();
    if binary_path.is_empty() {
        return Err(format!("Configured {provider} binary path is empty."));
    }
    if binary_path.contains('\0') {
        return Err(format!("Invalid configured {provider} binary path."));
    }
    if !Path::new(binary_path).is_absolute() {
        return Err(format!(
            "Configured {provider} binary path must be absolute."
        ));
    }
    let path = existing_binary(expand_home(binary_path))
        .ok_or_else(|| format!("Configured {provider} binary is not executable: {binary_path}"))?;
    if !names
        .iter()
        .any(|name| configured_binary_name_eq(&path, name))
    {
        return Err(format!(
            "Configured path is not a {provider} binary: {binary_path}"
        ));
    }
    Ok(path)
}

fn validate_configured_harness_binary_identity(
    provider: &str,
    path: &Path,
    binary_path: &str,
) -> Result<(), String> {
    let identity_valid = match provider {
        "cursor" => is_cursor_agent(path),
        "pi" => is_pi_coding_agent(path),
        "omp" => is_omp_agent(path),
        "fx" => is_fx_agent(path),
        "grok" => is_grok_agent(path),
        "alysis" => is_alysis_agent(path),
        "stepcode" => is_stepcode_agent(path),
        "codebuddy" => is_standalone_codebuddy(path),
        _ => true,
    };
    if identity_valid {
        Ok(())
    } else {
        Err(format!(
            "Configured path is not a valid {provider} binary: {binary_path}"
        ))
    }
}

// EXTERNAL(Codex CLI): `~/.local/bin/codex` may be the ChatGPT desktop app's older bundled
// wrapper, so shell-resolved `codex` must take precedence over `~/.local/bin/codex`.
fn resolve_codex() -> Option<PathBuf> {
    let home = dirs_home().map(PathBuf::from);
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Some(from_shell) = which_via_login_shell("codex") {
        candidates.push(from_shell);
    }
    if let Some(home) = &home {
        candidates.push(home.join(".local/bin/codex"));
        candidates.push(home.join(".bun/bin/codex"));
        candidates.push(home.join(".npm-global/bin/codex"));
        candidates.push(home.join(".cargo/bin/codex"));
        candidates.push(home.join("n/bin/codex"));
    }
    candidates.push(PathBuf::from("/opt/homebrew/bin/codex"));
    candidates.push(PathBuf::from("/usr/local/bin/codex"));
    candidates.push(PathBuf::from("/usr/bin/codex"));
    candidates.push(PathBuf::from("/snap/bin/codex"));

    if let Some(home) = &home {
        candidates.push(home.join("Applications/Codex.app/Contents/Resources/codex"));
    }
    candidates.push(PathBuf::from(
        "/Applications/Codex.app/Contents/Resources/codex",
    ));

    first_binary(candidates)
}

fn resolve_opencode() -> Option<PathBuf> {
    let home = dirs_home().map(PathBuf::from);
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Some(home) = &home {
        candidates.push(home.join(".opencode/bin/opencode"));
        candidates.push(home.join(".local/bin/opencode"));
        candidates.push(home.join(".npm-global/bin/opencode"));
        candidates.push(home.join(".cargo/bin/opencode"));
        candidates.push(home.join("n/bin/opencode"));
    }
    #[cfg(windows)]
    {
        if let Some(app_data) = std::env::var_os("APPDATA").map(PathBuf::from) {
            candidates.push(app_data.join("npm/opencode"));
        }
        if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
            candidates.push(local_app_data.join("Programs/opencode/opencode"));
            candidates.push(local_app_data.join("pnpm/opencode"));
            candidates.push(local_app_data.join("Volta/bin/opencode"));
        }
    }
    candidates.push(PathBuf::from("/opt/homebrew/bin/opencode"));
    candidates.push(PathBuf::from("/usr/local/bin/opencode"));
    candidates.push(PathBuf::from("/usr/bin/opencode"));
    candidates.push(PathBuf::from("/snap/bin/opencode"));
    if let Some(from_shell) = which_via_login_shell("opencode") {
        candidates.push(from_shell);
    }

    first_binary(candidates)
}

fn resolve_claude() -> Option<PathBuf> {
    let home = dirs_home().map(PathBuf::from);
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Some(from_shell) = which_via_login_shell("claude") {
        candidates.push(from_shell);
    }
    if let Some(home) = &home {
        candidates.push(home.join(".local/bin/claude"));
        candidates.push(home.join(".claude/local/claude"));
        candidates.push(home.join(".local/share/claude/claude"));
        candidates.push(home.join(".npm-global/bin/claude"));
        candidates.push(home.join(".cargo/bin/claude"));
        candidates.push(home.join("n/bin/claude"));
    }
    candidates.push(PathBuf::from("/opt/homebrew/bin/claude"));
    candidates.push(PathBuf::from("/usr/local/bin/claude"));
    candidates.push(PathBuf::from("/usr/bin/claude"));
    candidates.push(PathBuf::from("/snap/bin/claude"));

    first_binary(candidates)
}

fn resolve_pi() -> Option<PathBuf> {
    let home = dirs_home().map(PathBuf::from);
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Some(home) = &home {
        for name in ["pi-coding-agent", "pi"] {
            candidates.push(home.join(".local/bin").join(name));
            candidates.push(home.join(".npm-global/bin").join(name));
            candidates.push(home.join(".cargo/bin").join(name));
            candidates.push(home.join("n/bin").join(name));
        }
    }
    for name in ["pi-coding-agent", "pi"] {
        #[cfg(target_os = "macos")]
        candidates.push(PathBuf::from("/opt/homebrew/bin").join(name));
        candidates.push(PathBuf::from("/usr/local/bin").join(name));
        candidates.push(PathBuf::from("/usr/bin").join(name));
        candidates.push(PathBuf::from("/snap/bin").join(name));
    }
    if let Some(from_shell) = which_via_login_shell("pi-coding-agent") {
        candidates.push(from_shell);
    }
    if let Some(from_shell) = which_via_login_shell("pi") {
        candidates.push(from_shell);
    }

    first_binary_matching(candidates, is_pi_coding_agent)
}

fn resolve_omp() -> Option<PathBuf> {
    let home = dirs_home().map(PathBuf::from);
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Some(home) = &home {
        candidates.push(home.join(".local/bin/omp"));
        candidates.push(home.join(".bun/bin/omp"));
        candidates.push(home.join(".npm-global/bin/omp"));
        candidates.push(home.join(".cargo/bin/omp"));
        candidates.push(home.join("n/bin/omp"));
    }
    #[cfg(target_os = "macos")]
    candidates.push(PathBuf::from("/opt/homebrew/bin/omp"));
    candidates.push(PathBuf::from("/usr/local/bin/omp"));
    candidates.push(PathBuf::from("/usr/bin/omp"));
    candidates.push(PathBuf::from("/snap/bin/omp"));
    if let Some(from_shell) = which_via_login_shell("omp") {
        candidates.push(from_shell);
    }

    first_binary_matching(candidates, is_omp_agent)
}

// EXTERNAL(omp CLI): `omp` ships as a ~126MB compiled Mach-O binary without npm script markers,
// so identifying it requires checking the binary name plus a `--help` probe.
fn is_omp_agent(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    if !binary_name_eq(path, "omp") {
        return false;
    }
    help_mentions_rpc_mode(path)
}

fn resolve_fx() -> Option<PathBuf> {
    let home = dirs_home().map(PathBuf::from);
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Some(home) = &home {
        candidates.push(home.join(".local/bin/fx"));
        candidates.push(home.join(".fx/bin/fx"));
        candidates.push(home.join(".npm-global/bin/fx"));
        candidates.push(home.join(".cargo/bin/fx"));
        candidates.push(home.join("n/bin/fx"));
    }
    #[cfg(target_os = "macos")]
    candidates.push(PathBuf::from("/opt/homebrew/bin/fx"));
    candidates.push(PathBuf::from("/usr/local/bin/fx"));
    candidates.push(PathBuf::from("/usr/bin/fx"));
    candidates.push(PathBuf::from("/snap/bin/fx"));
    if let Some(from_shell) = which_via_login_shell("fx") {
        candidates.push(from_shell);
    }

    first_binary_matching(candidates, is_fx_agent)
}

fn resolve_grok() -> Option<PathBuf> {
    let home = dirs_home().map(PathBuf::from);
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Some(home) = &home {
        candidates.push(home.join(".grok/bin/grok"));
        candidates.push(home.join(".local/bin/grok"));
        candidates.push(home.join(".npm-global/bin/grok"));
        candidates.push(home.join(".cargo/bin/grok"));
        candidates.push(home.join("n/bin/grok"));
    }
    #[cfg(target_os = "macos")]
    candidates.push(PathBuf::from("/opt/homebrew/bin/grok"));
    candidates.push(PathBuf::from("/usr/local/bin/grok"));
    candidates.push(PathBuf::from("/usr/bin/grok"));
    candidates.push(PathBuf::from("/snap/bin/grok"));
    if let Some(from_shell) = which_via_login_shell("grok") {
        candidates.push(from_shell);
    }

    first_binary_matching(candidates, is_grok_agent)
}

fn resolve_hermes() -> Option<PathBuf> {
    let home = dirs_home().map(PathBuf::from);
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Some(home) = &home {
        candidates.push(home.join(".local/bin/hermes"));
        candidates.push(home.join(".hermes/hermes-agent/venv/bin/hermes"));
        candidates.push(home.join(".hermes/hermes-agent/.venv/bin/hermes"));
        candidates.push(home.join(".npm-global/bin/hermes"));
        candidates.push(home.join(".cargo/bin/hermes"));
        candidates.push(home.join("n/bin/hermes"));
    }
    #[cfg(windows)]
    if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
        candidates.push(local_app_data.join("hermes/bin/hermes"));
        candidates.push(local_app_data.join("hermes/hermes-agent/venv/Scripts/hermes"));
    }
    #[cfg(target_os = "macos")]
    candidates.push(PathBuf::from("/opt/homebrew/bin/hermes"));
    candidates.push(PathBuf::from("/usr/local/bin/hermes"));
    candidates.push(PathBuf::from("/usr/bin/hermes"));
    candidates.push(PathBuf::from("/snap/bin/hermes"));
    if let Some(from_shell) = which_via_login_shell("hermes") {
        candidates.push(from_shell);
    }

    first_binary_matching(candidates, |path| !is_dangling_exec_shim(path))
}

// EXTERNAL(Hermes CLI): Hermes installs `~/.local/bin/hermes` as a small script that runs
// `exec <absolute path> "$@"`. Deleting `~/.hermes` leaves the script behind, still
// executable but with nothing to run.
fn is_dangling_exec_shim(path: &Path) -> bool {
    const MAX_SHIM_BYTES: u64 = 4096;
    if !std::fs::metadata(path).is_ok_and(|meta| meta.len() <= MAX_SHIM_BYTES) {
        return false;
    }
    let Ok(text) = std::fs::read_to_string(path) else {
        return false;
    };
    if !text.starts_with("#!") {
        return false;
    }
    let Some(command) = text
        .lines()
        .rev()
        .map(str::trim)
        .find(|line| !line.is_empty() && !line.starts_with('#'))
        .and_then(|line| line.strip_prefix("exec "))
        .map(str::trim_start)
    else {
        return false;
    };
    let target = match command.chars().next() {
        Some(quote @ ('"' | '\'')) => command[1..].split(quote).next(),
        _ => command.split_whitespace().next(),
    };
    target
        .filter(|target| !target.contains('$'))
        .map(Path::new)
        .is_some_and(|target| target.is_absolute() && !target.exists())
}

fn resolve_devin() -> Option<PathBuf> {
    let home = dirs_home().map(PathBuf::from);
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Some(home) = &home {
        candidates.push(home.join(".local/bin/devin"));
    }
    #[cfg(windows)]
    if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
        candidates.push(local_app_data.join("devin/cli/bin/devin"));
    }
    #[cfg(target_os = "macos")]
    candidates.push(PathBuf::from("/opt/homebrew/bin/devin"));
    candidates.push(PathBuf::from("/usr/local/bin/devin"));
    candidates.push(PathBuf::from("/usr/bin/devin"));
    if let Some(from_shell) = which_via_login_shell("devin") {
        candidates.push(from_shell);
    }

    first_binary(candidates)
}

fn resolve_antigravity() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    let mut legacy = Vec::new();
    if let Some(from_shell) = which_via_login_shell("agy") {
        candidates.push(from_shell);
    }
    if let Some(home) = dirs_home().map(PathBuf::from) {
        candidates.push(home.join(".local/bin/agy"));
        candidates.push(home.join(".local/share/agy-acp/agy"));
        legacy.push(home.join(".local/bin/agy_acp_server.par"));
        legacy.push(home.join(".local/share/agy-acp/agy_acp_server.par"));
    }
    #[cfg(windows)]
    if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
        candidates.push(local_app_data.join("Antigravity/bin/agy"));
    }
    candidates.push(PathBuf::from("/opt/homebrew/bin/agy"));
    candidates.push(PathBuf::from("/usr/local/bin/agy"));
    candidates.push(PathBuf::from("/usr/bin/agy"));
    candidates.extend(legacy);
    if let Some(from_shell) = which_via_login_shell("agy_acp_server.par") {
        candidates.push(from_shell);
    }
    first_binary(candidates)
}

fn is_pi_coding_agent(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    if binary_name_eq(path, "pi-coding-agent") {
        return true;
    }
    if !binary_name_eq(path, "pi") {
        return false;
    }
    file_mentions_pi_coding_agent(path) || help_mentions_rpc_mode(path)
}

fn file_mentions_pi_coding_agent(path: &Path) -> bool {
    let Ok(mut file) = std::fs::File::open(path) else {
        return false;
    };
    let mut buf = vec![0u8; 64 * 1024];
    let Ok(n) = file.read(&mut buf) else {
        return false;
    };
    let text = String::from_utf8_lossy(&buf[..n]);
    text.contains("pi-coding-agent")
        || text.contains("@earendil-works/pi")
        || text.contains("@mariozechner/pi-coding-agent")
        || text.contains("PI_CODING_AGENT")
}

fn help_mentions_rpc_mode(path: &Path) -> bool {
    let mut cmd = Command::new(path);
    cmd.arg("--help")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // EXTERNAL(Node.js / npm): npm-installed harness CLIs use `#!/usr/bin/env node`, so
    // `--help` probes fail outright unless the GUI PATH containing `node` is applied.
    apply_gui_env(&mut cmd);
    isolate_child(&mut cmd, true);
    let Ok(child) = spawn_managed(&mut cmd, true) else {
        return false;
    };
    let pid = child.id();
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let _ = tx.send(child.wait_with_output());
    });
    match rx.recv_timeout(Duration::from_secs(2)) {
        Ok(Ok(output)) => {
            let text = format!(
                "{}{}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            )
            .to_ascii_lowercase();
            text.contains("--mode") && text.contains("rpc")
        }
        _ => {
            terminate(pid);
            false
        }
    }
}

fn is_fx_agent(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    if !binary_name_eq(path, "fx") {
        return false;
    }
    file_mentions_fx_agent(path) || fx_help_mentions_acp(path)
}

fn is_grok_agent(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    if !binary_name_eq(path, "grok") {
        return false;
    }
    if path_has_component(path, ".grok") {
        return true;
    }
    file_mentions_grok_agent(path) || grok_help_mentions_agent(path)
}

fn is_stepcode_agent(path: &Path) -> bool {
    if !path.is_file() || !binary_name_eq(path, "step") {
        return false;
    }
    path_has_component(path, ".stepcode")
        || help_text_limited(path, 64 * 1024).is_some_and(|text| {
            text.contains("coding assistant") && text.contains("--approval-mode")
        })
}

fn is_alysis_agent(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    if !binary_name_eq(path, "alysis") {
        return false;
    }
    file_mentions_alysis_agent(path) || alysis_help_mentions_acp(path)
}

fn file_mentions_alysis_agent(path: &Path) -> bool {
    const MARKERS: [&str; 4] = ["alysis_code", "alysis-code", "alysis code", "alysis acp"];
    const CHUNK: usize = 512 * 1024;
    const OVERLAP: usize = 64;

    let Ok(file) = std::fs::File::open(path) else {
        return false;
    };
    let mut reader = BufReader::new(file);
    let mut buf = vec![0u8; CHUNK + OVERLAP];
    let mut carry = 0usize;
    let mut scanned = 0usize;
    loop {
        let Ok(n) = reader.read(&mut buf[carry..]) else {
            return false;
        };
        if n == 0 {
            return false;
        }
        scanned += n;
        let filled = carry + n;
        let text = String::from_utf8_lossy(&buf[..filled]).to_ascii_lowercase();
        if MARKERS.iter().any(|marker| text.contains(marker)) {
            return true;
        }
        if scanned >= 4 * 1024 * 1024 {
            return false;
        }
        carry = filled.min(OVERLAP);
        buf.copy_within(filled - carry..filled, 0);
    }
}

fn read_capped_help<R: std::io::Read + Send + 'static>(
    stream: Option<R>,
    limit: usize,
) -> thread::JoinHandle<String> {
    thread::spawn(move || {
        let mut bytes = Vec::new();
        if let Some(mut stream) = stream {
            let _ = stream.by_ref().take(limit as u64).read_to_end(&mut bytes);
        }
        String::from_utf8_lossy(&bytes).into_owned()
    })
}

fn help_text_limited(path: &Path, limit: usize) -> Option<String> {
    let mut cmd = Command::new(path);
    cmd.arg("--help")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    apply_gui_env(&mut cmd);
    isolate_child(&mut cmd, true);
    let mut child = spawn_managed(&mut cmd, true).ok()?;
    let pid = child.id();
    let stdout = read_capped_help(child.stdout.take(), limit);
    let stderr = read_capped_help(child.stderr.take(), limit);
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let _ = tx.send(child.wait());
    });
    if rx.recv_timeout(Duration::from_secs(2)).is_err() {
        terminate(pid);
        return None;
    }
    let text = format!(
        "{}{}",
        stdout.join().unwrap_or_default(),
        stderr.join().unwrap_or_default()
    );
    Some(text.to_ascii_lowercase())
}

fn alysis_help_mentions_acp(path: &Path) -> bool {
    help_text_limited(path, 64 * 1024)
        .is_some_and(|text| text.contains("alysis") && text.contains("acp"))
}

// EXTERNAL(fx CLI): The compiled `fx` binary places its identifying markers megabytes into the
// file, so a head-only read misses them and requires overlapping chunked scanning.
fn file_mentions_fx_agent(path: &Path) -> bool {
    const MARKERS: [&str; 4] = ["vercel-labs/fx", "FX_MODEL", "createFxAgent", "fx acp"];
    const CHUNK: usize = 1024 * 1024;
    const OVERLAP: usize = 64;

    let Ok(file) = std::fs::File::open(path) else {
        return false;
    };
    let mut reader = BufReader::new(file);
    let mut buf = vec![0u8; CHUNK + OVERLAP];
    let mut carry = 0usize;
    loop {
        let Ok(n) = reader.read(&mut buf[carry..]) else {
            return false;
        };
        if n == 0 {
            return false;
        }
        let filled = carry + n;
        let text = String::from_utf8_lossy(&buf[..filled]);
        if MARKERS.iter().any(|marker| text.contains(marker)) {
            return true;
        }
        carry = filled.min(OVERLAP);
        buf.copy_within(filled - carry..filled, 0);
    }
}

fn fx_help_mentions_acp(path: &Path) -> bool {
    let mut cmd = Command::new(path);
    cmd.arg("--help")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // EXTERNAL(Node.js / npm): npm-installed harness CLIs use `#!/usr/bin/env node`, so
    // `--help` probes fail outright unless the GUI PATH containing `node` is applied.
    apply_gui_env(&mut cmd);
    isolate_child(&mut cmd, true);
    let Ok(child) = spawn_managed(&mut cmd, true) else {
        return false;
    };
    let pid = child.id();
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let _ = tx.send(child.wait_with_output());
    });
    match rx.recv_timeout(Duration::from_secs(2)) {
        Ok(Ok(output)) => {
            let text = format!(
                "{}{}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            )
            .to_ascii_lowercase();
            text.contains("acp") && (text.contains("ask") || text.contains("gateway"))
        }
        _ => {
            terminate(pid);
            false
        }
    }
}

fn file_mentions_grok_agent(path: &Path) -> bool {
    const MARKERS: [&str; 4] = ["xai-grok", "Grok Build", "docs.x.ai/build", "grok agent"];
    const CHUNK: usize = 1024 * 1024;
    const OVERLAP: usize = 64;

    let Ok(file) = std::fs::File::open(path) else {
        return false;
    };
    let mut reader = BufReader::new(file);
    let mut buf = vec![0u8; CHUNK + OVERLAP];
    let mut carry = 0usize;
    loop {
        let Ok(n) = reader.read(&mut buf[carry..]) else {
            return false;
        };
        if n == 0 {
            return false;
        }
        let filled = carry + n;
        let text = String::from_utf8_lossy(&buf[..filled]);
        if MARKERS.iter().any(|marker| text.contains(marker)) {
            return true;
        }
        carry = filled.min(OVERLAP);
        buf.copy_within(filled - carry..filled, 0);
    }
}

fn grok_help_mentions_agent(path: &Path) -> bool {
    let mut cmd = Command::new(path);
    cmd.arg("--help")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    apply_gui_env(&mut cmd);
    isolate_child(&mut cmd, true);
    let Ok(child) = spawn_managed(&mut cmd, true) else {
        return false;
    };
    let pid = child.id();
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let _ = tx.send(child.wait_with_output());
    });
    match rx.recv_timeout(Duration::from_secs(2)) {
        Ok(Ok(output)) => {
            let text = format!(
                "{}{}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            )
            .to_ascii_lowercase();
            text.contains("grok build") || (text.contains("agent") && text.contains("stdio"))
        }
        _ => {
            terminate(pid);
            false
        }
    }
}

fn is_cursor_agent(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    if path_has_component(path, ".grok") {
        return false;
    }
    if binary_name_eq(path, "cursor-agent") {
        return true;
    }
    if binary_name_eq(path, "agent") {
        // EXTERNAL(macOS): Calling `canonicalize()` on a symlink can walk into another `.app`
        // bundle and trigger macOS "data from other apps" TCC prompts.
        if let Ok(target) = std::fs::read_link(path) {
            let resolved = if target.is_absolute() {
                target
            } else {
                path.parent().unwrap_or(path).join(target)
            };
            return path_has_component(&resolved, "cursor-agent")
                || resolved
                    .to_string_lossy()
                    .to_ascii_lowercase()
                    .contains("cursor-agent");
        }
    }
    false
}

fn which_via_login_shell(name: &str) -> Option<PathBuf> {
    which_in_path(&gui_search_path(), name)
}

fn which_in_path(path: &str, name: &str) -> Option<PathBuf> {
    std::env::split_paths(std::ffi::OsStr::new(path)).find_map(|dir| {
        if dir.as_os_str().is_empty() {
            return None;
        }
        existing_binary(dir.join(name))
    })
}

fn first_binary(candidates: Vec<PathBuf>) -> Option<PathBuf> {
    candidates.into_iter().find_map(existing_binary)
}

fn first_binary_matching(
    candidates: Vec<PathBuf>,
    pred: impl Fn(&Path) -> bool,
) -> Option<PathBuf> {
    candidates.into_iter().find_map(|path| {
        let path = existing_binary(path)?;
        pred(&path).then_some(path)
    })
}

fn existing_binary(path: PathBuf) -> Option<PathBuf> {
    #[cfg(windows)]
    if path.extension().is_none() {
        for ext in ["exe", "cmd", "bat", "com"] {
            let candidate = path.with_extension(ext);
            if is_executable_file(&candidate) {
                return Some(candidate);
            }
        }
    }
    is_executable_file(&path).then_some(path)
}

#[cfg(all(test, windows))]
mod windows_launcher_tests {
    use super::*;

    #[test]
    fn npm_shell_shim_does_not_hide_windows_launcher() {
        let dir = std::env::temp_dir().join(format!("vibegrid-launcher-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let bare = dir.join("agent");
        let cmd = dir.join("agent.cmd");
        std::fs::write(&bare, b"#!/bin/sh\n").unwrap();
        std::fs::write(&cmd, b"@echo off\n").unwrap();
        assert_eq!(existing_binary(bare.clone()), Some(cmd.clone()));
        std::fs::remove_file(&cmd).unwrap();
        assert_eq!(existing_binary(bare.clone()), None);
        std::fs::remove_file(bare).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }
}

fn configured_binary_name_eq(path: &Path, expected: &str) -> bool {
    let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
        return false;
    };
    if cfg!(windows) {
        return binary_name_eq(path, expected);
    }
    name == expected
}

fn binary_name_eq(path: &Path, expected: &str) -> bool {
    path.file_stem()
        .and_then(|name| name.to_str())
        .is_some_and(|name| {
            if cfg!(windows) {
                name.eq_ignore_ascii_case(expected)
            } else {
                name == expected
            }
        })
}

fn path_has_component(path: &Path, needle: &str) -> bool {
    path.components().any(|component| {
        component
            .as_os_str()
            .to_str()
            .is_some_and(|name| name == needle)
    })
}

fn is_executable_file(path: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::metadata(path)
            .map(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0)
            .unwrap_or(false)
    }
    #[cfg(not(unix))]
    {
        path.is_file()
            && path
                .extension()
                .and_then(|ext| ext.to_str())
                .is_some_and(|ext| {
                    ["exe", "cmd", "bat", "com"]
                        .iter()
                        .any(|allowed| ext.eq_ignore_ascii_case(allowed))
                })
    }
}

// EXTERNAL(macOS): Finder-launched macOS apps inherit launchd's minimal PATH
// (`/usr/bin:/bin:...`), causing Homebrew, mise, and `~/.local/bin` tools to look missing
// unless searched explicitly.
pub(crate) fn resolve_gui_binary(name: &str) -> Option<PathBuf> {
    which_in_path(&gui_search_path(), name)
}

pub(crate) fn gui_search_path() -> String {
    gui_search_path_from(login_shell_path(), dirs_home(), std::env::var("PATH").ok())
}

pub(crate) fn cached_gui_search_path() -> String {
    gui_search_path_from(
        peek_login_shell_path(&LOGIN_SHELL_ENV),
        dirs_home(),
        std::env::var("PATH").ok(),
    )
}

fn gui_search_path_from(
    login_path: Option<String>,
    home: Option<String>,
    existing: Option<String>,
) -> String {
    let mut parts: Vec<PathBuf> = Vec::new();
    if let Some(path) = login_path {
        parts.extend(std::env::split_paths(&path));
    }
    if let Some(existing) = existing {
        parts.extend(std::env::split_paths(&existing));
    }
    if let Some(home) = home {
        parts.push(format!("{home}/.local/bin").into());
        parts.push(format!("{home}/.cargo/bin").into());
        parts.push(format!("{home}/.claude/local").into());
        parts.push(format!("{home}/.local/share/claude").into());
        parts.push(format!("{home}/.opencode/bin").into());
        parts.push(format!("{home}/.grok/bin").into());
        parts.push(format!("{home}/.npm-global/bin").into());
        parts.push(format!("{home}/.bun/bin").into());
        parts.push(format!("{home}/AppData/Roaming/npm").into());
        parts.push(format!("{home}/AppData/Local/Yarn/bin").into());
        parts.push(format!("{home}/scoop/shims").into());
    }
    parts.push("/opt/homebrew/bin".into());
    parts.push("/usr/local/bin".into());
    parts.push("/usr/bin".into());
    parts.push("/bin".into());
    parts.push("/snap/bin".into());
    #[cfg(windows)]
    {
        if let Some(app_data) = std::env::var_os("APPDATA").map(PathBuf::from) {
            parts.push(app_data.join("npm"));
        }
        if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
            parts.push(local_app_data.join("Programs/nodejs"));
            parts.push(local_app_data.join("Programs/opencode"));
            parts.push(local_app_data.join("Antigravity/bin"));
            parts.push(local_app_data.join("Volta/bin"));
            parts.push(local_app_data.join("pnpm"));
            parts.push(local_app_data.join("Yarn/bin"));
            parts.push(local_app_data.join("Microsoft/WinGet/Links"));
        }
        if let Some(profile) = std::env::var_os("USERPROFILE").map(PathBuf::from) {
            parts.push(profile.join(".opencode/bin"));
            parts.push(profile.join(".bun/bin"));
            parts.push(profile.join(".local/bin"));
            parts.push(profile.join("scoop/shims"));
        }
        parts.push(r"C:\ProgramData\chocolatey\bin".into());
        parts.push(r"C:\Program Files\Git\cmd".into());
        parts.push(r"C:\Program Files\nodejs".into());
    }
    std::env::join_paths(parts)
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned()
}

fn apply_gui_path(cmd: &mut Command) {
    cmd.env("PATH", gui_search_path());
}

pub(crate) fn apply_gui_env(cmd: &mut Command) {
    apply_gui_path(cmd);
    crate::hide_window_console(cmd);
    if let Some(id) = passwd_identity() {
        if std::env::var_os("HOME").is_none() {
            cmd.env("HOME", &id.home);
        }
        if std::env::var_os("USER").is_none() {
            cmd.env("USER", &id.user);
            cmd.env("LOGNAME", &id.user);
        }
        if std::env::var_os("SHELL").is_none() && !id.shell.is_empty() {
            cmd.env("SHELL", &id.shell);
        }
    } else if let Some(home) = dirs_home() {
        cmd.env("HOME", &home);
        if std::env::var_os("USERPROFILE").is_none() {
            cmd.env("USERPROFILE", &home);
        }
        if std::env::var_os("USER").is_none() {
            if let Ok(username) = std::env::var("USERNAME") {
                cmd.env("USER", username);
            }
        }
    }
    if std::env::var_os("LANG").is_none() && std::env::var_os("LC_ALL").is_none() {
        cmd.env("LANG", "en_US.UTF-8");
    }
}

fn prepare_child(cmd: &mut Command, command: &str, keep_responsive: bool) {
    apply_gui_env(cmd);
    if command_basename(command) == "fx" {
        apply_fx_env(cmd);
    }
    if command_basename(command) == "grok" {
        apply_grok_env(cmd);
    }
    isolate_child(cmd, keep_responsive);
}

// EXTERNAL(fx CLI / macOS): `fx` reads its Gateway credential from the macOS Keychain via
// `osascript`, which can block on an unseen SecurityAgent prompt in a bundled app unless an API
// key is forwarded via environment variables.
fn apply_fx_env(cmd: &mut Command) {
    for key in [
        "AI_GATEWAY_API_KEY",
        "FX_AI_GATEWAY_API_KEY",
        "VERCEL_OIDC_TOKEN",
    ] {
        if std::env::var_os(key).is_some() {
            continue;
        }
        if let Some(value) = login_shell_env(key) {
            cmd.env(key, value);
        }
    }
}

fn apply_grok_env(cmd: &mut Command) {
    for key in ["XAI_API_KEY", "GROK_CODE_XAI_API_KEY"] {
        if std::env::var_os(key).is_some() {
            continue;
        }
        if let Some(value) = login_shell_env(key) {
            cmd.env(key, value);
        }
    }
}

static LOGIN_SHELL_ENV: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);

const LOGIN_SHELL_KEYS: [&str; 6] = [
    "PATH",
    "AI_GATEWAY_API_KEY",
    "FX_AI_GATEWAY_API_KEY",
    "VERCEL_OIDC_TOKEN",
    "XAI_API_KEY",
    "GROK_CODE_XAI_API_KEY",
];

fn login_shell_path() -> Option<String> {
    login_shell_env("PATH")
}

fn peek_login_shell_path(cache: &Mutex<Option<HashMap<String, String>>>) -> Option<String> {
    let cache = cache.try_lock().ok()?;
    cache
        .as_ref()?
        .get("PATH")
        .cloned()
        .filter(|value| !value.is_empty())
}

pub(crate) fn warm_login_shell_env() {
    let _ = thread::Builder::new()
        .name("login-shell-env".into())
        .spawn(|| {
            let _ = login_shell_env("PATH");
        });
}

pub(crate) fn login_shell_env(name: &str) -> Option<String> {
    let mut cache = LOGIN_SHELL_ENV.lock().ok()?;
    if cache.is_none() {
        *cache = Some(load_login_shell_env());
    }
    cache
        .as_ref()
        .and_then(|map| map.get(name).cloned())
        .filter(|value| !value.is_empty())
}

fn load_login_shell_env() -> HashMap<String, String> {
    #[cfg(windows)]
    {
        load_windows_login_env()
    }
    #[cfg(not(windows))]
    load_unix_login_shell_env()
}

// EXTERNAL(zsh): `zsh` sources `.zshrc` (where nvm, fnm, mise, and volta initialize) only for
// interactive shells (`-lic`), not login-only (`-lc`) shells.
#[cfg(not(windows))]
fn load_unix_login_shell_env() -> HashMap<String, String> {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| {
        if cfg!(target_os = "macos") {
            "/bin/zsh".into()
        } else {
            "/bin/bash".into()
        }
    });
    let mut cmd = Command::new(&shell);
    cmd.args(["-lic", "printenv"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    isolate_child(&mut cmd, true);
    let Ok(child) = cmd.spawn() else {
        return HashMap::new();
    };
    let pid = child.id();
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let _ = tx.send(child.wait_with_output());
    });
    let output = match rx.recv_timeout(LOGIN_SHELL_TIMEOUT) {
        Ok(Ok(output)) => output,
        _ => {
            terminate(pid);
            return HashMap::new();
        }
    };
    let mut map = HashMap::new();
    for line in String::from_utf8_lossy(&output.stdout).lines() {
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        if LOGIN_SHELL_KEYS.contains(&key) && !value.is_empty() {
            map.insert(key.to_string(), value.to_string());
        }
    }
    map
}

#[cfg(windows)]
fn load_windows_login_env() -> HashMap<String, String> {
    let mut map: HashMap<String, String> = LOGIN_SHELL_KEYS
        .into_iter()
        .filter_map(|key| {
            let value = std::env::var(key).ok()?;
            (!value.is_empty()).then(|| (key.to_string(), value))
        })
        .collect();
    if let Some(profile_path) = windows_profile_path() {
        let process_path = std::env::var("PATH").unwrap_or_default();
        let merged =
            merge_windows_path_entries(profile_path.split(';').chain(process_path.split(';')));
        if !merged.is_empty() {
            map.insert("PATH".to_string(), merged);
        }
    }
    map
}

#[cfg(windows)]
fn windows_profile_path() -> Option<String> {
    const START: &str = "__VIBEGRID_PATH_START__";
    const END: &str = "__VIBEGRID_PATH_END__";
    // EXTERNAL(PowerShell): Windows PowerShell writes redirected stdout in the OEM code page
    // unless `[Console]::OutputEncoding` is explicitly set to UTF-8, mangling non-ASCII profile
    // PATH entries.
    let script = format!(
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; \
         Write-Output '{START}'; \
         Write-Output ([Environment]::GetEnvironmentVariable('PATH')); \
         Write-Output '{END}'"
    );
    for shell in ["pwsh.exe", "powershell.exe"] {
        let mut cmd = Command::new(shell);
        cmd.args(["-NoLogo", "-NonInteractive", "-Command", &script])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        crate::hide_window_console(&mut cmd);
        let Ok(child) = spawn_managed(&mut cmd, true) else {
            continue;
        };
        let pid = child.id();
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            let _ = tx.send(child.wait_with_output());
        });
        let output = match rx.recv_timeout(LOGIN_SHELL_TIMEOUT) {
            Ok(Ok(output)) => output,
            _ => {
                terminate(pid);
                continue;
            }
        };
        if let Some(path) =
            extract_marked_value(&String::from_utf8_lossy(&output.stdout), START, END)
        {
            return Some(path);
        }
    }
    None
}

#[cfg(any(windows, test))]
fn extract_marked_value(output: &str, start_marker: &str, end_marker: &str) -> Option<String> {
    let start = output.find(start_marker)? + start_marker.len();
    let end = output[start..].find(end_marker)? + start;
    let value = output[start..end].trim();
    (!value.is_empty()).then(|| value.to_string())
}

#[cfg(any(windows, test))]
fn merge_windows_path_entries<'a>(entries: impl IntoIterator<Item = &'a str>) -> String {
    let mut seen = std::collections::HashSet::new();
    let mut parts = Vec::new();
    for entry in entries {
        let entry = entry.trim().trim_matches('"');
        if entry.is_empty() || !seen.insert(entry.to_ascii_lowercase()) {
            continue;
        }
        parts.push(entry);
    }
    parts.join(";")
}

fn command_basename(command: &str) -> &str {
    Path::new(command)
        .file_stem()
        .and_then(|name| name.to_str())
        .unwrap_or(command)
}

#[cfg(unix)]
#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::process::CommandExt;

    fn spawn_group(script: &str) -> std::process::Child {
        Command::new("sh")
            .args(["-c", script])
            .process_group(0)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn test process")
    }

    fn wait_dead(pid: u32, child: &mut std::process::Child) -> bool {
        for _ in 0..40 {
            let _ = child.try_wait();
            let leader_gone = unsafe { libc::kill(pid as i32, 0) != 0 };
            let group_gone = unsafe { libc::kill(-(pid as i32), 0) != 0 };
            if leader_gone && group_gone {
                return true;
            }
            thread::sleep(Duration::from_millis(50));
        }
        false
    }

    fn live_child() -> (Arc<LiveChild>, std::process::Child) {
        let mut child = Command::new("sleep")
            .arg("30")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn test process");
        let pid = child.id();
        let stdin = child.stdin.take().expect("test child stdin");
        (
            Arc::new(LiveChild {
                cwd: PathBuf::from("/test"),
                stdin: Mutex::new(stdin),
                pid,
                identity: crate::resources::identity(pid),
                account: None,
            }),
            child,
        )
    }

    fn reap(mut child: std::process::Child) {
        let _ = child.kill();
        let _ = child.wait();
    }

    #[test]
    fn windows_path_merge_dedupes_case_and_blanks() {
        let merged = merge_windows_path_entries([
            r"C:\Tools",
            "",
            r#""C:\Quoted Path""#,
            r"c:\tools",
            "  ",
            r"C:\Other",
        ]);
        assert_eq!(merged, r"C:\Tools;C:\Quoted Path;C:\Other");
    }

    #[test]
    fn windows_path_merge_preserves_profile_order() {
        let merged =
            merge_windows_path_entries([r"C:\Profile\bin", r"C:\Machine\bin", r"C:\Profile\bin"]);
        assert_eq!(merged, r"C:\Profile\bin;C:\Machine\bin");
    }

    #[cfg(unix)]
    #[test]
    fn account_directories_are_owner_only() {
        use std::os::unix::fs::PermissionsExt;
        let dir =
            std::env::temp_dir().join(format!("vibegrid-account-dir-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o755)).unwrap();
        restrict_account_dir(&dir).unwrap();
        let mode = std::fs::metadata(&dir).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o700);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn marked_value_reads_between_markers_only() {
        let output = "__VIBEGRID_PATH_START__\r\nC:\\A;C:\\B\r\n__VIBEGRID_PATH_END__\r\n";
        assert_eq!(
            extract_marked_value(output, "__VIBEGRID_PATH_START__", "__VIBEGRID_PATH_END__")
                .as_deref(),
            Some(r"C:\A;C:\B")
        );
    }

    #[test]
    fn marked_value_absent_markers_or_empty_value_is_none() {
        assert_eq!(extract_marked_value("no markers", "S", "E"), None);
        assert_eq!(extract_marked_value("S\n \nE", "S", "E"), None);
        assert_eq!(extract_marked_value("S open only", "S", "E"), None);
    }

    #[test]
    fn install_spawn_keeps_a_child_nothing_cancelled() {
        let host = HarnessHost::new();
        let (epoch, kill_all, _) = host.begin_spawn("s1");
        let (live, child) = live_child();
        let pid = live.pid;
        assert!(host
            .install_spawn("s1".into(), epoch, kill_all, live)
            .is_none());
        assert_eq!(host.get("s1").map(|live| live.pid), Some(pid));
        reap(child);
    }

    #[test]
    fn install_spawn_rejects_a_child_killed_mid_spawn() {
        let host = HarnessHost::new();
        let (epoch, kill_all, _) = host.begin_spawn("s1");
        host.kill_session("s1");
        let (live, child) = live_child();
        assert!(host
            .install_spawn("s1".into(), epoch, kill_all, live)
            .is_some());
        assert!(host.get("s1").is_none());
        reap(child);
    }

    #[test]
    fn install_spawn_rejects_a_child_after_kill_all() {
        let host = HarnessHost::new();
        let (epoch, kill_all, _) = host.begin_spawn("s1");
        host.kill_all();
        let (live, child) = live_child();
        assert!(host
            .install_spawn("s1".into(), epoch, kill_all, live)
            .is_some());
        assert!(host.get("s1").is_none());
        reap(child);
    }

    #[test]
    fn kill_during_spawn_invalidates_the_stamp() {
        let host = HarnessHost::new();
        let (epoch, kill_all, prev) = host.begin_spawn("s1");
        assert!(prev.is_none());
        assert!(host.spawn_stamp_current("s1", epoch, kill_all));
        host.kill_session("s1");
        assert!(!host.spawn_stamp_current("s1", epoch, kill_all));
    }

    #[test]
    fn overlapping_spawn_invalidates_the_earlier_one() {
        let host = HarnessHost::new();
        let first = host.begin_spawn("s1");
        let second = host.begin_spawn("s1");
        assert!(!host.spawn_stamp_current("s1", first.0, first.1));
        assert!(host.spawn_stamp_current("s1", second.0, second.1));
    }

    #[test]
    fn kill_all_rejects_an_in_flight_spawn() {
        let host = HarnessHost::new();
        let (epoch, kill_all, _) = host.begin_spawn("s1");
        host.kill_all();
        assert!(!host.spawn_stamp_current("s1", epoch, kill_all));
    }

    #[test]
    fn terminate_reaps_the_process_group() {
        let mut child = spawn_group("sleep 30 & sleep 30");
        let pid = child.id();
        assert!(tree_alive(pid));
        terminate_after(pid, Duration::from_millis(100));
        if !wait_dead(pid, &mut child) {
            let _ = child.kill();
            panic!("process group survived terminate");
        }
    }

    #[test]
    fn kill_completes_while_a_stdin_write_is_blocked() {
        use std::io::Write;
        let host = HarnessHost::new();
        let (live, mut child) = live_child();
        host.lock_inner()
            .children
            .insert("wedged".to_string(), live.clone());
        let writer = thread::spawn(move || {
            let payload = vec![b'x'; 8 * 1024 * 1024];
            let mut stdin = live.stdin.lock().unwrap_or_else(|e| e.into_inner());
            let _ = stdin.write_all(&payload);
        });
        thread::sleep(Duration::from_millis(200));
        let live = host
            .kill_session("wedged")
            .expect("wedged child registered");
        terminate(live.pid);
        let deadline = Instant::now() + Duration::from_secs(15);
        while !writer.is_finished() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(50));
        }
        assert!(writer.is_finished(), "blocked write survived the kill");
        let _ = writer.join();
        let _ = child.wait();
    }

    #[test]
    fn terminate_escalates_to_sigkill() {
        let mut child = spawn_group("trap '' TERM; while true; do sleep 1; done");
        let pid = child.id();
        assert!(tree_alive(pid));
        terminate_after(pid, Duration::from_millis(150));
        if !wait_dead(pid, &mut child) {
            let _ = child.kill();
            panic!("SIGTERM-ignoring process survived SIGKILL escalate");
        }
    }

    #[test]
    fn terminate_escalates_after_group_leader_exits() {
        let mut child = spawn_group(
            "trap 'exit 0' TERM; sh -c 'trap \"\" TERM; while true; do sleep 1; done' & wait",
        );
        let pid = child.id();
        assert!(tree_alive(pid));
        terminate_after(pid, Duration::from_millis(150));
        if !wait_dead(pid, &mut child) {
            let _ = child.kill();
            panic!("process group survived after its leader exited");
        }
    }

    fn live_group(script: &str) -> (Arc<LiveChild>, std::process::Child) {
        let mut child = Command::new("sh")
            .args(["-c", script])
            .process_group(0)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn grouped child");
        let pid = child.id();
        let stdin = child.stdin.take().expect("grouped child stdin");
        (
            Arc::new(LiveChild {
                cwd: PathBuf::from("/test"),
                stdin: Mutex::new(stdin),
                pid,
                identity: crate::resources::identity(pid),
                account: None,
            }),
            child,
        )
    }

    #[test]
    fn kill_all_reaps_term_ignoring_children_before_return() {
        let host = HarnessHost::new();
        let (epoch, kill_all, _) = host.begin_spawn("s1");
        let (live, child) = live_group("trap '' TERM; while true; do sleep 1; done");
        let pid = live.pid;
        let waiter = thread::spawn(move || {
            let mut child = child;
            let _ = child.wait();
        });
        assert!(host
            .install_spawn("s1".into(), epoch, kill_all, live)
            .is_none());
        host.kill_all();
        let alive = tree_alive(pid);
        let _ = waiter.join();
        assert!(
            !alive,
            "kill_all returned while the harness tree was still alive"
        );
    }

    #[test]
    fn reap_snapshots_kills_a_marked_orphan() {
        let mut child = Command::new("sh")
            .args(["-c", "trap '' TERM; while true; do sleep 1; done"])
            .process_group(0)
            .env(HARNESS_PARENT_ENV, "2147483646")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn marked orphan");
        let pid = child.id();
        reap_snapshots(
            &[ProcessSnapshot {
                pid,
                ppid: 1,
                args: "/Users/n/.local/bin/cursor-agent acp".into(),
                harness_parent: Some(2_147_483_646),
            }],
            std::process::id(),
        );
        if !wait_dead(pid, &mut child) {
            let _ = child.kill();
            panic!("marked orphan survived reap_snapshots");
        }
    }

    #[test]
    fn reap_snapshots_spares_children_of_this_process() {
        let mut child = Command::new("sleep")
            .arg("30")
            .process_group(0)
            .env(HARNESS_PARENT_ENV, std::process::id().to_string())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn live child");
        let pid = child.id();
        reap_snapshots(
            &[ProcessSnapshot {
                pid,
                ppid: std::process::id(),
                args: "sleep 30".into(),
                harness_parent: Some(std::process::id()),
            }],
            std::process::id(),
        );
        if !tree_alive(pid) {
            let _ = child.try_wait();
            panic!("reap_snapshots killed a child of this process");
        }
        reap(child);
    }

    #[cfg(unix)]
    #[test]
    fn only_text_file_busy_is_worth_respawning_for() {
        assert!(is_text_file_busy(&std::io::Error::from_raw_os_error(
            libc::ETXTBSY
        )));
        assert!(!is_text_file_busy(&std::io::Error::from_raw_os_error(
            libc::ENOENT
        )));
        assert!(!is_text_file_busy(&std::io::Error::other("no errno")));
    }

    #[test]
    fn isolate_child_stamps_the_reap_marker() {
        let pid = std::process::id().to_string();
        let mut cmd = Command::new("true");
        isolate_child(&mut cmd, true);
        assert!(cmd.get_envs().any(|(key, value)| {
            key == std::ffi::OsStr::new(HARNESS_PARENT_ENV)
                && value == Some(std::ffi::OsStr::new(pid.as_str()))
        }));
    }

    #[cfg(unix)]
    #[test]
    fn keep_responsive_off_launches_isolated_children_at_normal_priority() {
        let mut cmd = Command::new(std::env::current_exe().unwrap());
        cmd.args([
            "--exact",
            "background_work::tests::child_policy_probe",
            "--nocapture",
        ])
        .env("VIBEGRID_PRIORITY_PROBE", "plain");
        isolate_child(&mut cmd, false);
        let output = cmd.output().unwrap();
        assert!(
            output.status.success(),
            "{} {}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
    }

    #[test]
    fn runtime_binary_paths_stay_fixed_for_the_process() {
        let runtime = Mutex::new(None);
        let old = HashMap::from([("cursor".to_string(), "/old".to_string())]);
        let new = HashMap::from([("cursor".to_string(), "/new".to_string())]);

        assert_eq!(initialize_runtime_binary_paths(&runtime, old.clone()), old);
        assert_eq!(initialize_runtime_binary_paths(&runtime, new), old);
    }

    #[test]
    fn auth_status_is_answered_only_for_providers_with_a_status_command() {
        use vibegrid_app::provider::Kind;
        assert_eq!(auth_status_provider("claude"), Some(Kind::Claude));
        assert_eq!(auth_status_provider("codex"), Some(Kind::Codex));
        assert_eq!(auth_status_provider("cursor"), None);
        assert_eq!(auth_status_provider("devin"), None);
        assert_eq!(auth_status_provider("not-a-provider"), None);
    }

    #[test]
    fn auth_status_values_match_the_web_contract() {
        use vibegrid_app::provider::auth_status::AuthState;
        assert_eq!(auth_status_value(AuthState::Authenticated), "authenticated");
        assert_eq!(
            auth_status_value(AuthState::Unauthenticated),
            "unauthenticated"
        );
        assert_eq!(auth_status_value(AuthState::Unknown), "unknown");
    }

    #[cfg(unix)]
    #[test]
    fn mcp_commands_use_active_configured_binaries() {
        use std::os::unix::fs::PermissionsExt;

        let root =
            std::env::temp_dir().join(format!("vibegrid-mcp-binaries-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let host = HarnessHost::new();
        let mut paths = HashMap::new();
        for (provider, filename) in [
            ("claude", "claude"),
            ("codex", "codex"),
            ("cursor", "cursor-agent"),
            ("opencode", "opencode"),
        ] {
            let binary = root.join(filename);
            std::fs::write(
                &binary,
                format!("#!/bin/sh\nif [ \"$1\" = --version ]; then echo '{provider} 2.3.4'; else printf '%s\\n' \"$@\"; fi\n"),
            ).unwrap();
            std::fs::set_permissions(&binary, std::fs::Permissions::from_mode(0o755)).unwrap();
            paths.insert(provider.to_string(), binary.to_string_lossy().into_owned());
        }
        initialize_runtime_binary_paths(&host.runtime_binary_paths, paths.clone());
        initialize_runtime_binary_paths(&host.runtime_binary_paths, HashMap::new());
        let cwd = root.to_string_lossy().into_owned();
        for (provider, path) in &paths {
            let active = host.runtime_binary_path(provider).unwrap();
            assert_eq!(&active, path);
            let binary = resolve_mcp_binary(provider, Some(&active)).unwrap();
            assert_eq!(binary, PathBuf::from(path));
            assert_eq!(
                mcp_command(
                    binary,
                    vec!["mcp".into(), "login".into(), "docs".into()],
                    cwd.clone(),
                    Duration::from_secs(5),
                )
                .unwrap(),
                "mcp\nlogin\ndocs"
            );
        }
        assert_eq!(
            claude_mcp_command(
                vec!["mcp".into(), "list".into()],
                cwd.clone(),
                Duration::from_secs(5),
                paths.get("claude").map(String::as_str),
            )
            .unwrap(),
            "mcp\nlist"
        );
        for provider in ["claude", "codex"] {
            let config = serde_json::json!({"command":"node","args":["docs"]});
            let (binary, args) = mcp_add_args(
                provider,
                "user",
                "docs",
                &config,
                paths.get(provider).map(String::as_str),
            )
            .unwrap();
            assert_eq!(binary, PathBuf::from(&paths[provider]));
            assert_eq!(
                &args[..3],
                [
                    "mcp",
                    if provider == "claude" {
                        "add-json"
                    } else {
                        "add"
                    },
                    "docs"
                ]
            );
            add_mcp_via_cli(
                provider,
                "user",
                &cwd,
                "docs",
                &config,
                paths.get(provider).map(String::as_str),
            )
            .unwrap();
        }
        for provider in ["claude", "codex"] {
            let (binary, args) = mcp_remove_args(
                provider,
                "vibegrid-browser",
                paths.get(provider).map(String::as_str),
            )
            .unwrap();
            assert_eq!(binary, PathBuf::from(&paths[provider]));
            assert_eq!(&args[..3], ["mcp", "remove", "vibegrid-browser"]);
            if provider == "claude" {
                assert_eq!(&args[3..], ["--scope", "user"]);
            } else {
                assert_eq!(args.len(), 3);
            }
        }
        assert!(
            mcp_remove_args("cursor", "docs", paths.get("claude").map(String::as_str)).is_err()
        );
        assert_eq!(
            opencode_major_version(&cwd, paths.get("opencode").map(String::as_str)),
            Ok(2)
        );
        assert!(resolve_mcp_binary(
            "claude",
            Some(&root.join("missing/claude").to_string_lossy())
        )
        .is_err());
        assert!(resolve_mcp_binary("claude", paths.get("codex").map(String::as_str)).is_err());
        assert!(resolve_mcp_binary("pi", paths.get("claude").map(String::as_str)).is_err());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn configured_binary_paths_fail_closed_and_stay_exact() {
        use std::os::unix::fs::PermissionsExt;

        let dir = std::env::temp_dir().join(format!(
            "vibegrid-configured-binaries-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let codex = dir.join("codex");
        let opencode = dir.join("opencode");
        let cursor_agent = dir.join("cursor-agent");
        let decoy = dir.join("codex.sh");
        let antigravity = dir.join("agy_acp_server");
        let antigravity_wrapper = dir.join("agy_acp_server.par");
        let agy = dir.join("agy");
        for path in [
            &codex,
            &opencode,
            &cursor_agent,
            &decoy,
            &antigravity,
            &antigravity_wrapper,
            &agy,
        ] {
            let script: &[u8] =
                if path == &decoy || path == &antigravity || path == &antigravity_wrapper {
                    b"#!/bin/sh\n"
                } else if path == &agy {
                    b"#!/bin/sh\necho '1.5.3'\n"
                } else if path == &codex {
                    b"#!/bin/sh\necho 'codex-cli 0.156.1'\n"
                } else if path == &cursor_agent {
                    b"#!/bin/sh\necho '2026.09.23-86fc751'\n"
                } else {
                    b"#!/bin/sh\necho '1.18.32-beta'\n"
                };
            std::fs::write(path, script).unwrap();
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let codex_path = codex.to_string_lossy().into_owned();
        let version_log = dir.join("version.log");
        std::fs::write(
            &codex,
            format!(
                "#!/bin/sh\necho check >> '{}'\necho 'codex-cli 0.156.1'\n",
                version_log.display()
            ),
        )
        .unwrap();
        std::fs::set_permissions(&codex, std::fs::Permissions::from_mode(0o755)).unwrap();

        assert_eq!(
            resolve_harness_binary_override("codex", &codex_path),
            Ok(codex.clone())
        );
        let _ = std::fs::remove_file(&version_log);
        assert_eq!(
            resolve_harness_binary_override("codex", &codex_path),
            Ok(codex.clone())
        );
        assert!(!version_log.exists());
        std::fs::write(
            &codex,
            format!(
                "#!/bin/sh\necho check >> '{}'\necho 'codex-cli 0.157.0'\n",
                version_log.display()
            ),
        )
        .unwrap();
        std::fs::set_permissions(&codex, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(
            resolve_harness_binary_override("codex", &codex_path),
            Ok(codex.clone())
        );
        assert!(version_log.exists());
        assert_eq!(
            resolve_harness_binary_override("opencode", &opencode.to_string_lossy()),
            Ok(opencode.clone())
        );
        assert_eq!(
            resolve_harness_binary_override("cursor", &cursor_agent.to_string_lossy()),
            Ok(cursor_agent.clone())
        );
        assert!(is_resolved_harness_binary(
            &codex_path,
            Some("codex"),
            Some(&codex_path)
        ));
        assert!(!is_resolved_harness_binary(
            &codex_path,
            Some("opencode"),
            Some(&codex_path)
        ));
        assert!(resolve_harness_binary_override("codex", &opencode.to_string_lossy()).is_err());
        assert!(resolve_harness_binary_override(
            "opencode",
            &dir.join("missing").to_string_lossy()
        )
        .is_err());
        assert!(resolve_harness_binary_override("codex", "codex").is_err());
        assert!(resolve_harness_binary_override("codex", &decoy.to_string_lossy()).is_err());
        assert!(
            resolve_harness_binary_override("antigravity", &antigravity.to_string_lossy()).is_err()
        );
        assert_eq!(
            resolve_harness_binary_override("antigravity", &antigravity_wrapper.to_string_lossy()),
            Ok(antigravity_wrapper.clone())
        );
        assert_eq!(
            resolve_harness_binary_override("antigravity", &agy.to_string_lossy()),
            Ok(agy.clone())
        );

        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn which_in_path_takes_the_first_executable_hit() {
        use std::os::unix::fs::PermissionsExt;

        let dir = std::env::temp_dir().join(format!("vibegrid-which-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let (empty, unreadable, real) = (dir.join("a"), dir.join("b"), dir.join("c"));
        for sub in [&empty, &unreadable, &real] {
            std::fs::create_dir_all(sub).unwrap();
        }

        let decoy = unreadable.join("claude");
        std::fs::write(&decoy, b"not a program\n").unwrap();
        std::fs::set_permissions(&decoy, std::fs::Permissions::from_mode(0o644)).unwrap();

        let target = real.join("claude");
        std::fs::write(&target, b"#!/bin/sh\n").unwrap();
        std::fs::set_permissions(&target, std::fs::Permissions::from_mode(0o755)).unwrap();

        let path = format!(
            "{}::{}:{}",
            empty.display(),
            unreadable.display(),
            real.display()
        );
        assert_eq!(which_in_path(&path, "claude"), Some(target));
        assert_eq!(which_in_path(&path, "codex"), None);
        assert_eq!(which_in_path("", "claude"), None);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn gui_search_path_puts_login_path_ahead_of_fallbacks() {
        let path = gui_search_path_from(
            Some("/custom/gh-dir:/usr/bin".into()),
            Some("/tmp/home".into()),
            Some("/inherited/bin".into()),
        );
        let parts: Vec<&str> = path.split(':').collect();
        let at = |dir: &str| parts.iter().position(|part| *part == dir).unwrap();
        assert_eq!(parts[0], "/custom/gh-dir");
        assert!(parts.contains(&"/tmp/home/.grok/bin"));
        assert!(parts.contains(&"/usr/local/bin"));
        assert!(at("/custom/gh-dir") < at("/inherited/bin"));
        assert!(at("/inherited/bin") < at("/tmp/home/.local/bin"));
        assert!(at("/tmp/home/.local/bin") < at("/opt/homebrew/bin"));
    }

    #[test]
    fn inherited_path_beats_fixed_dirs_when_the_login_read_fails() {
        let path = gui_search_path_from(
            None,
            Some("/tmp/home".into()),
            Some("/opt/mise/shims:/usr/bin".into()),
        );
        let parts: Vec<&str> = path.split(':').collect();
        let at = |dir: &str| parts.iter().position(|part| *part == dir).unwrap();
        assert_eq!(parts[0], "/opt/mise/shims");
        assert!(at("/opt/mise/shims") < at("/tmp/home/.local/bin"));
        assert!(at("/tmp/home/.local/bin") < at("/opt/homebrew/bin"));
    }

    #[test]
    fn peeking_the_login_path_never_loads_or_waits_for_it() {
        let cache = Mutex::new(None);
        assert_eq!(peek_login_shell_path(&cache), None);
        assert!(cache.lock().unwrap().is_none());

        *cache.lock().unwrap() = Some(HashMap::from([("PATH".into(), "/login/bin".into())]));
        let held = cache.lock().unwrap();
        assert_eq!(peek_login_shell_path(&cache), None);
        drop(held);
        assert_eq!(peek_login_shell_path(&cache), Some("/login/bin".into()));
    }

    #[test]
    fn cached_gui_search_path_finds_homebrew_tools_from_a_finder_launch() {
        let path = gui_search_path_from(
            peek_login_shell_path(&Mutex::new(None)),
            Some("/tmp/home".into()),
            Some("/usr/bin:/bin:/usr/sbin:/sbin".into()),
        );
        let parts: Vec<&str> = path.split(':').collect();
        assert_eq!(parts[0], "/usr/bin");
        assert!(parts.contains(&"/usr/sbin"));
        assert!(parts.contains(&"/opt/homebrew/bin"));
        assert!(parts.contains(&"/tmp/home/.local/bin"));

        let cache = Mutex::new(Some(HashMap::from([("PATH".into(), "/login/bin".into())])));
        let path = gui_search_path_from(
            peek_login_shell_path(&cache),
            Some("/tmp/home".into()),
            Some("/inherited/bin".into()),
        );
        let parts: Vec<&str> = path.split(':').collect();
        let at = |dir: &str| parts.iter().position(|part| *part == dir).unwrap();
        assert_eq!(parts[0], "/login/bin");
        assert!(at("/login/bin") < at("/inherited/bin"));
        assert!(at("/inherited/bin") < at("/opt/homebrew/bin"));
    }

    #[test]
    fn resolve_gui_binary_finds_a_binary_on_the_gui_path() {
        use std::os::unix::fs::PermissionsExt;

        let dir = std::env::temp_dir().join(format!("vibegrid-gui-bin-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let target = dir.join("gh");
        std::fs::write(&target, b"#!/bin/sh\n").unwrap();
        std::fs::set_permissions(&target, std::fs::Permissions::from_mode(0o755)).unwrap();

        let path = gui_search_path_from(Some(dir.to_string_lossy().into_owned()), None, None);
        assert_eq!(which_in_path(&path, "gh"), Some(target));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn cursor_agent_accepts_symlink_named_agent() {
        let dir = std::env::temp_dir().join(format!("vibegrid-agent-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("cursor-agent-pack")).unwrap();
        let target = dir.join("cursor-agent-pack/cursor-agent");
        std::fs::write(&target, b"#!/bin/sh\n").unwrap();
        let agent = dir.join("agent");
        std::os::unix::fs::symlink(&target, &agent).unwrap();
        assert!(is_cursor_agent(&agent));
        assert!(!is_cursor_agent(&dir.join("missing")));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn pi_accepts_coding_agent_and_rejects_other_pi() {
        let dir = std::env::temp_dir().join(format!("vibegrid-pi-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let named = dir.join("pi-coding-agent");
        std::fs::write(&named, b"#!/bin/sh\n").unwrap();
        assert!(is_pi_coding_agent(&named));

        let shim = dir.join("pi");
        std::fs::write(
            &shim,
            b"#!/usr/bin/env node\nrequire('@earendil-works/pi-coding-agent/cli.js');\n",
        )
        .unwrap();
        assert!(is_pi_coding_agent(&shim));

        let other = dir.join("pi");
        std::fs::write(&other, b"#!/bin/sh\necho 3.14159\n").unwrap();
        assert!(!file_mentions_pi_coding_agent(&other));
        assert!(!is_pi_coding_agent(&other));

        assert!(!is_pi_coding_agent(&dir.join("missing")));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn omp_accepts_rpc_capable_binary_and_rejects_other_names() {
        let dir = std::env::temp_dir().join(format!("vibegrid-omp-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let agent = dir.join("omp");
        std::fs::write(
            &agent,
            b"#!/bin/sh\necho '--mode=<value> Output mode: text, json, rpc, or rpc-ui'\n",
        )
        .unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&agent, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        #[cfg(unix)]
        assert!(is_omp_agent(&agent));

        let other = dir.join("oh-my-posh");
        std::fs::write(&other, b"#!/bin/sh\necho prompt theme engine\n").unwrap();
        assert!(!is_omp_agent(&other));

        assert!(!is_omp_agent(&dir.join("missing")));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn fx_accepts_vercel_agent_and_rejects_json_viewer() {
        let dir = std::env::temp_dir().join(format!("vibegrid-fx-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let agent = dir.join("fx");
        std::fs::write(&agent, b"#!/bin/sh\necho vercel-labs/fx\n# FX_MODEL\n").unwrap();
        assert!(is_fx_agent(&agent));

        let viewer = dir.join("fx-viewer");
        std::fs::write(&viewer, b"#!/bin/sh\necho Terminal JSON viewer\n").unwrap();
        assert!(!is_fx_agent(&viewer));

        let other = dir.join("fx");
        std::fs::write(&other, b"#!/bin/sh\necho json viewer\n").unwrap();
        assert!(!file_mentions_fx_agent(&other));
        assert!(!is_fx_agent(&other));

        assert!(!is_fx_agent(&dir.join("missing")));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn fx_marker_is_found_past_the_first_chunk() {
        let dir = std::env::temp_dir().join(format!("vibegrid-fx-deep-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let agent = dir.join("fx");
        let mut blob = vec![b'\0'; 6 * 1024 * 1024];
        blob.extend_from_slice(b"https://github.com/vercel-labs/fx");
        std::fs::write(&agent, &blob).unwrap();
        assert!(file_mentions_fx_agent(&agent));

        let split = dir.join("fx-split");
        let mut edge = vec![b'\0'; 1024 * 1024 - 4];
        edge.extend_from_slice(b"vercel-labs/fx");
        std::fs::write(&split, &edge).unwrap();
        assert!(file_mentions_fx_agent(&split));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn dangling_exec_shims_are_not_installed_binaries() {
        let dir = std::env::temp_dir().join(format!("vibegrid-shim-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let target = dir.join("real hermes");
        let shim = dir.join("hermes");
        let write = |body: String| std::fs::write(&shim, body).unwrap();

        write(format!(
            "#!/bin/sh\nexec {}/gone/hermes \"$@\"\n",
            dir.display()
        ));
        assert!(is_dangling_exec_shim(&shim));
        write(format!("#!/bin/sh\nexec \"{}\" \"$@\"\n", target.display()));
        assert!(is_dangling_exec_shim(&shim));
        std::fs::write(&target, "").unwrap();
        assert!(!is_dangling_exec_shim(&shim));
        write("#!/bin/sh\nexec \"$HOME/x/hermes\" \"$@\"\n".into());
        assert!(!is_dangling_exec_shim(&shim));
        write("#!/usr/bin/env python3\nprint('hermes')\n".into());
        assert!(!is_dangling_exec_shim(&shim));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn grok_accepts_official_install_path_and_markers() {
        let dir = std::env::temp_dir().join(format!("vibegrid-grok-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let home = dir.join(".grok/bin");
        std::fs::create_dir_all(&home).unwrap();

        let agent = home.join("grok");
        std::fs::write(&agent, b"#!/bin/sh\necho other grok\n").unwrap();
        assert!(is_grok_agent(&agent));

        let marked = dir.join("grok");
        std::fs::write(&marked, b"#!/bin/sh\n# Grok Build\n# xai-grok\n").unwrap();
        assert!(is_grok_agent(&marked));

        let other = dir.join("grok-cli");
        std::fs::write(&other, b"#!/bin/sh\necho not grok\n").unwrap();
        assert!(!is_grok_agent(&other));

        assert!(!is_grok_agent(&dir.join("missing")));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    #[cfg(unix)]
    fn antigravity_resolver_prefers_executable_wrapper_and_tracks_orphans() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("vibegrid-agy-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("bin")).unwrap();
        let wrapper = dir.join("bin/agy_acp_server.par");
        let server = dir.join("agy_acp_server.par");
        std::fs::write(&wrapper, b"#!/bin/sh\nexit 0\n").unwrap();
        std::fs::write(&server, b"#!/bin/sh\nexit 0\n").unwrap();
        std::fs::set_permissions(&server, std::fs::Permissions::from_mode(0o755)).unwrap();
        let candidates = vec![wrapper.clone(), server.clone()];
        assert_eq!(first_binary(candidates.clone()), Some(server));
        std::fs::set_permissions(&wrapper, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(first_binary(candidates), Some(wrapper));
        assert!(looks_like_harness_argv(
            "/home/user/.local/share/agy-acp/agy_acp_server.par"
        ));
        assert!(looks_like_harness_argv("/home/user/.local/bin/agy acp"));
        assert!(!looks_like_harness_argv("npm start"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn antigravity_launch_args_match_the_platform_registry() {
        let agy = PathBuf::from("/opt/homebrew/bin/agy");
        assert_eq!(antigravity_args(&agy), vec!["acp"]);
        let legacy = PathBuf::from("/home/user/.local/bin/agy_acp_server.par");
        if cfg!(target_os = "linux") {
            assert_eq!(antigravity_args(&legacy), vec!["--uid="]);
        } else {
            assert!(antigravity_args(&legacy).is_empty());
        }
    }

    #[test]
    fn command_basename_strips_path() {
        assert_eq!(command_basename("/Users/me/.local/bin/fx"), "fx");
        assert_eq!(command_basename("fx"), "fx");
        assert_eq!(command_basename("/Users/me/.grok/bin/grok"), "grok");
        assert_eq!(command_basename("fx.exe"), "fx");
    }

    #[test]
    fn passwd_identity_resolves_the_current_user() {
        let id = passwd_identity().expect("passwd");
        assert!(!id.user.is_empty());
        assert!(PathBuf::from(&id.home).is_dir());
    }
}

#[cfg(test)]
mod output_batcher_tests {
    use super::*;

    type Batches = Arc<Mutex<Vec<Vec<String>>>>;

    fn collect() -> (mpsc::SyncSender<String>, mpsc::Receiver<()>, Batches) {
        let batches = Arc::new(Mutex::new(Vec::new()));
        let sink = batches.clone();
        let (tx, drained) = spawn_output_batcher(move |batch| sink.lock().unwrap().push(batch));
        (tx, drained, batches)
    }

    #[test]
    fn an_idle_stream_sends_its_first_line_at_once() {
        let (tx, _drained, batches) = collect();
        tx.send("first".into()).unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        while batches.lock().unwrap().is_empty() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(1));
        }
        assert_eq!(*batches.lock().unwrap(), vec![vec!["first".to_string()]]);
    }

    #[test]
    fn a_burst_shares_one_event_and_drains_before_done() {
        let (tx, drained, batches) = collect();
        tx.send("lead".into()).unwrap();
        while batches.lock().unwrap().is_empty() {
            thread::sleep(Duration::from_millis(1));
        }
        for i in 0..100 {
            tx.send(format!("line {i}")).unwrap();
        }
        drop(tx);
        drained.recv_timeout(Duration::from_secs(5)).unwrap();
        let batches = batches.lock().unwrap();
        assert!(batches.len() <= 3, "{} batches", batches.len());
        let lines: Vec<String> = batches.iter().flatten().cloned().collect();
        let expected: Vec<String> = std::iter::once("lead".to_string())
            .chain((0..100).map(|i| format!("line {i}")))
            .collect();
        assert_eq!(lines, expected);
    }

    #[test]
    fn a_large_line_closes_its_batch() {
        let (tx, drained, batches) = collect();
        tx.send("x".repeat(OUTPUT_BATCH_BYTES)).unwrap();
        tx.send("after".into()).unwrap();
        drop(tx);
        drained.recv_timeout(Duration::from_secs(5)).unwrap();
        let batches = batches.lock().unwrap();
        assert_eq!(batches.len(), 2);
        assert_eq!(batches[1], vec!["after".to_string()]);
    }

    #[test]
    fn sse_events_split_on_blank_lines() {
        let stream = ": ping\ndata: one\n\ndata: two\ndata: lines\n\n";
        let mut events = Vec::new();
        read_sse(stream.as_bytes(), &AtomicBool::new(false), |data| {
            events.push(data)
        });
        assert_eq!(events, vec!["one".to_string(), "two\nlines".to_string()]);
    }
}

#[cfg(test)]
mod exec_allowlist_tests {
    use super::*;

    fn args(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| (*s).to_string()).collect()
    }

    #[test]
    fn allows_known_catalog_args() {
        for provider in [None, Some("cursor"), Some("opencode")] {
            assert!(exec_args_allowed(provider, &args(&["--version"])));
            assert!(exec_args_allowed(provider, &args(&["--list-models"])));
            assert!(exec_args_allowed(provider, &args(&["models", "--verbose"])));
            assert!(exec_args_allowed(provider, &args(&["models", "--json"])));
            assert!(exec_args_allowed(provider, &args(&["models"])));
            assert!(exec_args_allowed(provider, &args(&["status", "--json"])));
            assert!(exec_args_allowed(provider, &args(&["agent", "list"])));
        }
    }

    #[test]
    fn allows_service_args_only_for_opencode() {
        for service in [
            &["service", "status"][..],
            &["service", "start"][..],
            &["service", "get", "password"][..],
        ] {
            assert!(exec_args_allowed(Some("opencode"), &args(service)));
            assert!(!exec_args_allowed(None, &args(service)));
            assert!(!exec_args_allowed(Some("cursor"), &args(service)));
        }
    }

    #[test]
    fn allows_opencode_reload_only_for_opencode() {
        assert!(exec_args_allowed(Some("opencode"), &args(&["reload"])));
        assert!(!exec_args_allowed(None, &args(&["reload"])));
        assert!(!exec_args_allowed(Some("cursor"), &args(&["reload"])));
        assert!(!exec_args_allowed(
            Some("opencode"),
            &args(&["reload", "--json"])
        ));
    }

    #[test]
    fn allows_grok_cleanup_only_for_one_valid_session_id() {
        let cleanup = args(&[
            "--no-auto-update",
            "sessions",
            "delete",
            "550e8400-e29b-41d4-a716-446655440000",
        ]);
        assert!(exec_args_allowed(Some("grok"), &cleanup));
        for provider in [None, Some("cursor"), Some("opencode")] {
            assert!(!exec_args_allowed(provider, &cleanup));
        }
        for id in ["", "--all", "../sessions", "invalid"] {
            let mut rejected = cleanup.clone();
            rejected[3] = id.to_string();
            assert!(!exec_args_allowed(Some("grok"), &rejected));
        }
        let mut extra = cleanup;
        extra.push("--all".to_string());
        assert!(!exec_args_allowed(Some("grok"), &extra));
    }

    #[test]
    fn rejects_other_args() {
        for rejected in [
            &[][..],
            &["--help"][..],
            &["--version", "--json"][..],
            &["-c", "id"][..],
            &["agent", "list", "--json"][..],
            &["service", "stop"][..],
            &["service", "get"][..],
            &["service", "status", "--json"][..],
        ] {
            assert!(!exec_args_allowed(Some("opencode"), &args(rejected)));
        }
    }
}

#[cfg(all(windows, test))]
mod windows_binary_tests {
    use super::*;

    #[test]
    fn configured_binary_path_accepts_windows_shim_extension() {
        let dir = std::env::temp_dir().join(format!(
            "vibegrid-configured-windows-binary-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let shim = dir.join("codex.cmd");
        std::fs::write(&shim, b"@echo off\r\necho codex-cli 0.156.1\r\n").unwrap();
        let shim_path = shim.to_string_lossy().into_owned();

        assert_eq!(
            resolve_harness_binary_override("codex", &shim_path),
            Ok(shim.clone())
        );
        assert!(is_resolved_harness_binary(
            &shim_path,
            Some("codex"),
            Some(&shim_path)
        ));

        std::fs::remove_dir_all(dir).unwrap();
    }
}

#[cfg(test)]
mod reap_logic_tests {
    use super::*;

    fn row(pid: u32, ppid: u32, args: &str, parent: Option<u32>) -> ProcessSnapshot {
        ProcessSnapshot {
            pid,
            ppid,
            args: args.into(),
            harness_parent: parent,
        }
    }

    #[test]
    fn parse_ps_row_reads_pid_ppid_and_args() {
        let parsed = parse_ps_row(
            " 2436     1 /Users/n/.local/bin/cursor-agent --use-system-ca index.js acp",
        )
        .unwrap();
        assert_eq!(parsed.pid, 2436);
        assert_eq!(parsed.ppid, 1);
        assert!(parsed.args.contains("cursor-agent"));
        assert!(parsed.args.ends_with(" acp") || parsed.args.ends_with("acp"));
        assert_eq!(parsed.harness_parent, None);
    }

    #[test]
    fn parse_ps_row_reads_harness_parent_from_env_tail() {
        let parsed = parse_ps_row(
            " 27129 21504 /Users/n/cursor-agent acp PATH=/usr/bin VIBEGRID_HARNESS_PARENT=21504 HOME=/tmp",
        )
        .unwrap();
        assert_eq!(parsed.pid, 27129);
        assert_eq!(parsed.ppid, 21504);
        assert_eq!(parsed.harness_parent, Some(21504));
    }

    #[test]
    fn parse_proc_ppid_skips_a_comm_holding_spaces_and_parens() {
        assert_eq!(
            parse_proc_ppid("2436 (cursor-agent) S 1 2436 2436 0 -1"),
            Some(1)
        );
        assert_eq!(
            parse_proc_ppid("2436 (Web Content (x)) S 21504 2436 0 -1"),
            Some(21504)
        );
        assert_eq!(parse_proc_ppid("2436 no-parens S 1"), None);
    }

    #[test]
    fn harness_parent_from_bytes_reads_the_marker() {
        let mut buf = b"PATH=/usr/bin\0".to_vec();
        buf.extend_from_slice(HARNESS_PARENT_ENV.as_bytes());
        buf.extend_from_slice(b"=21504\0HOME=/tmp\0");
        assert_eq!(harness_parent_from_bytes(&buf), Some(21504));
    }

    #[test]
    fn should_reap_marked_child_of_a_dead_parent() {
        let proc = row(
            10,
            1,
            "/Users/n/.local/bin/cursor-agent --use-system-ca index.js acp",
            Some(999),
        );
        assert!(should_reap_process(&proc, 42, |_| false));
        assert!(!should_reap_process(&proc, 42, |_| true));
    }

    #[test]
    fn should_not_reap_our_own_marked_child() {
        let proc = row(10, 42, "/Users/n/.local/bin/cursor-agent acp", Some(42));
        assert!(!should_reap_process(&proc, 42, |_| true));
    }

    #[test]
    fn should_not_reap_a_terminal_program_even_if_marked() {
        assert!(!should_reap_process(
            &row(10, 1, "tmux new -s work", Some(999)),
            42,
            |_| false,
        ));
        assert!(!should_reap_process(
            &row(11, 1, "npm start", Some(999)),
            42,
            |_| false,
        ));
        assert!(!should_reap_process(
            &row(12, 1, "-zsh", Some(999)),
            42,
            |_| false,
        ));
    }

    #[test]
    fn looks_like_harness_argv_accepts_agent_clis_only() {
        assert!(looks_like_harness_argv(
            "/Users/n/.local/bin/cursor-agent --use-system-ca index.js acp"
        ));
        assert!(looks_like_harness_argv(
            "/opt/homebrew/bin/node /Users/n/.local/share/cursor-agent/versions/x/index.js worker-server"
        ));
        assert!(looks_like_harness_argv("/Users/n/.local/bin/claude --help"));
        assert!(looks_like_harness_argv("/Users/n/.local/bin/hermes acp"));
        assert!(looks_like_harness_argv("/Users/n/.local/bin/devin acp"));
        assert!(!looks_like_harness_argv("tmux new -s work"));
        assert!(!looks_like_harness_argv("npm start"));
        assert!(!looks_like_harness_argv(
            "node /Users/n/code/app/node_modules/typescript/lib/tsserver.js"
        ));
    }

    #[test]
    fn parse_ps_pid_command_does_not_treat_the_binary_as_ppid() {
        let (pid, command) = parse_ps_pid_command(
            " 27129 /Users/n/cursor-agent acp PATH=/usr/bin VIBEGRID_HARNESS_PARENT=21504 HOME=/tmp",
        )
        .unwrap();
        assert_eq!(pid, 27129);
        assert_eq!(harness_parent_from_bytes(command.as_bytes()), Some(21504));
    }

    #[test]
    fn should_reap_legacy_cursor_acp_orphaned_to_launchd() {
        let args = "/Users/n/.local/bin/cursor-agent --use-system-ca /Users/n/index.js acp";
        assert!(should_reap_process(&row(10, 1, args, None), 42, |_| false));
        assert!(!should_reap_process(&row(10, 42, args, None), 42, |_| true));
        assert!(!is_legacy_orphaned_cursor_acp(
            "node /usr/local/bin/typescript-language-server --stdio"
        ));
    }

    #[cfg(unix)]
    #[test]
    fn codebuddy_identity_rejects_the_copy_bundled_in_the_workbuddy_app() {
        let dir = std::env::temp_dir().join(format!(
            "vibegrid-codebuddy-identity-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        let bundled = dir.join("WorkBuddy AI.app/Contents/cli");
        let standalone = dir.join("bin");
        for folder in [&bundled, &standalone] {
            std::fs::create_dir_all(folder).unwrap();
            std::fs::write(folder.join("codebuddy"), "").unwrap();
        }
        let link = dir.join("codebuddy");
        std::os::unix::fs::symlink(bundled.join("codebuddy"), &link).unwrap();
        assert!(!is_standalone_codebuddy(&link));
        assert!(is_standalone_codebuddy(&standalone.join("codebuddy")));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn stepcode_identity_rejects_the_smallstep_cli() {
        use std::os::unix::fs::PermissionsExt;

        let dir =
            std::env::temp_dir().join(format!("vibegrid-stepcode-identity-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let cases = [
            (
                "smallstep",
                "step -- plumbing for distributed systems",
                false,
            ),
            (
                "custom",
                "step - AI coding assistant with read, bash, edit, write tools --approval-mode",
                true,
            ),
            (".stepcode/bin", "anything", true),
        ];
        for (folder, help, expected) in cases {
            let bin = dir.join(folder);
            std::fs::create_dir_all(&bin).unwrap();
            let path = bin.join("step");
            std::fs::write(&path, format!("#!/bin/sh\necho '{help}'\n")).unwrap();
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
            assert_eq!(is_stepcode_agent(&path), expected, "{folder}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn alysis_identity_accepts_alysis_launcher_and_rejects_unrelated_binary() {
        use std::os::unix::fs::PermissionsExt;

        let dir =
            std::env::temp_dir().join(format!("vibegrid-alysis-identity-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let valid = dir.join("alysis");
        std::fs::write(
            &valid,
            "#!/usr/bin/env python3\nfrom alysis_code.cli import app\n",
        )
        .unwrap();
        std::fs::set_permissions(&valid, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert!(is_alysis_agent(&valid));

        let fake = dir.join("alysis");
        std::fs::write(&fake, "#!/bin/sh\necho 'unrelated tool 1.0.0'\n").unwrap();
        std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert!(!is_alysis_agent(&fake));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_sse_exits_promptly_on_timeout_after_stop() {
        use std::sync::atomic::AtomicUsize;

        struct TimeoutReader {
            reads: Arc<AtomicUsize>,
            stop: Arc<AtomicBool>,
        }
        impl std::io::Read for TimeoutReader {
            fn read(&mut self, _buf: &mut [u8]) -> std::io::Result<usize> {
                let n = self.reads.fetch_add(1, Ordering::SeqCst);
                if n >= 1 {
                    self.stop.store(true, Ordering::SeqCst);
                }
                Err(std::io::Error::new(
                    std::io::ErrorKind::TimedOut,
                    "poll timeout",
                ))
            }
        }
        let reads = Arc::new(AtomicUsize::new(0));
        let stop = Arc::new(AtomicBool::new(false));
        let reader = BufReader::new(TimeoutReader {
            reads: Arc::clone(&reads),
            stop: Arc::clone(&stop),
        });
        let mut received = Vec::new();
        read_sse(reader, &stop, |data| received.push(data));
        assert!(received.is_empty());
        assert_eq!(reads.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn kill_all_clears_accumulated_epochs() {
        let host = HarnessHost::new();
        {
            let mut inner = host.lock_inner();
            inner.epochs.insert("s1".into(), 1);
            inner.epochs.insert("s2".into(), 2);
        }
        host.kill_all();
        assert!(host.lock_inner().epochs.is_empty());
    }

    #[test]
    fn harness_exec_allowlist_never_admits_agent_turns_or_mcp_tool_execution() {
        for kind in vibegrid_app::provider::Kind::ALL {
            let id = Some(kind.id());
            for forbidden in [
                vec!["acp".to_string()],
                vec!["app-server".to_string()],
                vec!["serve".to_string()],
                vec!["run".to_string(), "hello".to_string()],
                vec!["exec".to_string(), "hello".to_string()],
                vec!["-p".to_string(), "hello".to_string()],
                vec!["mcp".to_string(), "list".to_string()],
                vec!["--mode".to_string(), "rpc".to_string()],
            ] {
                assert!(
                    !exec_args_allowed(id, &forbidden),
                    "harness_exec must reject {:?} for {}",
                    forbidden,
                    kind.id()
                );
            }
        }
    }
}
