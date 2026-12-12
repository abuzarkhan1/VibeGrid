//! Owns actual upstream DAP processes: one launch/attach session per project
//! at a time, an event log drained by frontend polling, and bounded child
//! process teardown. Adapted from a reference implementation of `editor/debugService.ts`.

use super::dap::{DapConnection, DapInbound};
use super::installer::ensure_debug_adapter;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::Manager;

const LAUNCH_TIMEOUT: Duration = Duration::from_secs(45);
const STOP_TIMEOUT: Duration = Duration::from_secs(3);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
const ADAPTER_START_TIMEOUT: Duration = Duration::from_secs(10);
const LEASE: Duration = Duration::from_secs(120);
const MAX_SESSIONS: usize = 4;
const MAX_CONNECTIONS: usize = 8;
const MAX_EVENTS: usize = 500;
const MAX_EVENT_TEXT: usize = 16_384;
const MAX_EVENT_BYTES: usize = 512_000;
const MAX_VARIABLE_VALUE: usize = 32_768;
const CONNECTION_LEASE_SWEEP: Duration = Duration::from_secs(30);
const EXECUTION_STATE_EVENTS: [&str; 3] = ["stopped", "continued", "terminated"];

fn dap_array(value: Option<&Value>) -> Vec<Value> {
    match value {
        Some(Value::Array(items)) => items.iter().take(2_000).cloned().collect(),
        _ => Vec::new(),
    }
}

fn dap_string(value: Option<&Value>) -> String {
    value.and_then(Value::as_str).unwrap_or("").to_string()
}

fn dap_number(value: Option<&Value>) -> u64 {
    value.and_then(Value::as_u64).unwrap_or(0)
}

fn dap_object(value: Option<&Value>) -> Value {
    match value {
        Some(object @ Value::Object(_)) => object.clone(),
        _ => json!({}),
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DebugBreakpoint {
    pub(crate) relative_path: String,
    pub(crate) line: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) condition: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) hit_condition: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) log_message: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DebugStartInput {
    pub(crate) cwd: String,
    /// `"launch"` or `"attach"`.
    pub(crate) request: String,
    #[serde(default)]
    pub(crate) program: String,
    #[serde(default)]
    pub(crate) args: Vec<String>,
    #[serde(default)]
    pub(crate) port: u32,
    #[serde(default)]
    pub(crate) stop_on_entry: bool,
    #[serde(default)]
    pub(crate) breakpoints: Vec<DebugBreakpoint>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DebugStartResult {
    pub(crate) session_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DebugActionInput {
    pub(crate) session_id: String,
    #[serde(default)]
    pub(crate) connection_id: Option<String>,
    pub(crate) action: String,
    #[serde(default)]
    pub(crate) thread_id: Option<u64>,
    #[serde(default)]
    pub(crate) frame_id: Option<u64>,
    #[serde(default)]
    pub(crate) variables_reference: Option<u64>,
    #[serde(default)]
    pub(crate) expression: Option<String>,
    #[serde(default)]
    pub(crate) context: Option<String>,
    #[serde(default)]
    pub(crate) relative_path: Option<String>,
    #[serde(default)]
    pub(crate) breakpoints: Option<Vec<DebugBreakpoint>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DebugEvent {
    id: u64,
    connection_id: String,
    event: String,
    text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    thread_id: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    exit_code: Option<f64>,
}

#[derive(Default)]
struct EventLog {
    list: Vec<DebugEvent>,
    sequence: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DebugSnapshot {
    session_id: String,
    sequence: u64,
    terminated: bool,
    connections: Vec<SnapshotConnection>,
    events: Vec<DebugEvent>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SnapshotConnection {
    id: String,
    name: String,
    ready: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DebugVariable {
    name: String,
    value: String,
    variables_reference: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[allow(dead_code)]
    r#type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[allow(dead_code)]
    evaluate_name: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DebugFrame {
    id: u64,
    name: String,
    line: u64,
    column: u64,
    source_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    relative_path: Option<String>,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DebugActionResult {
    #[serde(skip_serializing_if = "Option::is_none")]
    threads: Option<Vec<SnapshotThread>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    frames: Option<Vec<DebugFrame>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    scopes: Option<Vec<SnapshotScope>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    variables: Option<Vec<DebugVariable>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    evaluation: Option<DebugVariable>,
    #[serde(skip_serializing_if = "Option::is_none")]
    breakpoints: Option<Vec<BreakpointResult>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SnapshotThread {
    id: u64,
    name: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SnapshotScope {
    name: String,
    variables_reference: u64,
    expensive: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct BreakpointResult {
    verified: bool,
    line: u64,
    message: String,
}

struct DebugConnection {
    id: String,
    name: String,
    ready: AtomicBool,
    ended: AtomicBool,
    dap: Arc<DapConnection>,
}

pub(crate) struct DebugSession {
    app: tauri::AppHandle,
    id: String,
    cwd: PathBuf,
    request: String,
    child: Mutex<std::process::Child>,
    port: u16,
    connections: Mutex<HashMap<String, Arc<DebugConnection>>>,
    breakpoints: Mutex<BTreeMap<String, Vec<DebugBreakpoint>>>,
    events: Mutex<EventLog>,
    touched: Mutex<Instant>,
    terminated: AtomicBool,
    cleanup_complete: AtomicBool,
    stop_lock: Mutex<()>,
}

/// Rejects escapes before any filesystem access: sources must be
/// workspace-relative and may not climb out or cross into `.git`.
fn validate_relative_shape(relative: &str) -> Result<(), String> {
    if relative.is_empty()
        || relative.contains('\0')
        || Path::new(relative).is_absolute()
        || relative
            .split(['/', '\\'])
            .any(|part| part == ".." || part == ".git")
    {
        return Err("Expected a workspace-relative debug source.".into());
    }
    Ok(())
}

/// Shape check, canonicalize, and workspace containment in one step.
/// `cwd` must already be canonical (launch canonicalizes it up front).
fn resolve_relative_source(cwd: &Path, relative: &str) -> Result<PathBuf, String> {
    validate_relative_shape(relative)?;
    let canonical = cwd
        .join(relative)
        .canonicalize()
        .map_err(|error| format!("Could not resolve debug source: {error}"))?;
    if !canonical.starts_with(cwd) {
        return Err("Debug source escaped its workspace through a symlink.".into());
    }
    Ok(canonical)
}

/// Like `resolve_relative_source`, but a since-deleted breakpoint source is
/// `None`, not an error: deleted files must not block the launch.
fn breakpoint_source(cwd: &Path, relative: &str) -> Result<Option<PathBuf>, String> {
    validate_relative_shape(relative)?;
    match cwd.join(relative).canonicalize() {
        Ok(canonical) if canonical.starts_with(cwd) => Ok(Some(canonical)),
        Ok(_) => Err("Debug source escaped its workspace through a symlink.".into()),
        Err(error)
            if error.kind() == std::io::ErrorKind::NotFound
                || error.kind() == std::io::ErrorKind::NotADirectory =>
        {
            Ok(None)
        }
        Err(error) => Err(format!("Could not resolve debug source: {error}")),
    }
}

fn is_debug_program(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            matches!(
                extension.to_ascii_lowercase().as_str(),
                "js" | "mjs" | "cjs" | "ts" | "mts" | "cts"
            )
        })
}

/// Absolute adapter source path → workspace-relative with `/` separators,
/// or `None` when the source lives outside the workspace.
fn source_path(cwd: &Path, value: Option<&Value>) -> Option<String> {
    let file = dap_string(value);
    if file.is_empty() {
        return None;
    }
    let absolute = PathBuf::from(&file);
    if !absolute.is_absolute() {
        return None;
    }
    // js-debug may report a non-canonical path (macOS /tmp vs /private/tmp);
    // resolve it so frames in symlinked workspaces still map to relative paths.
    let resolved = absolute.canonicalize().unwrap_or_else(|_| absolute.clone());
    let stripped = resolved.strip_prefix(cwd).ok()?;
    let relative = stripped
        .components()
        .map(|component| component.as_os_str().to_string_lossy().to_string())
        .collect::<Vec<_>>()
        .join("/");
    if relative.is_empty() {
        None
    } else {
        Some(relative)
    }
}

impl DebugSession {
    fn touch(&self) {
        *self
            .touched
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = Instant::now();
    }

    fn emit(
        &self,
        connection_id: &str,
        event: &str,
        text: &str,
        thread_id: Option<u64>,
        exit_code: Option<f64>,
    ) {
        let mut log = self
            .events
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if EXECUTION_STATE_EVENTS.contains(&event) {
            log.list.retain(|item| {
                item.connection_id != connection_id
                    || !EXECUTION_STATE_EVENTS.contains(&item.event.as_str())
            });
        }
        log.sequence += 1;
        let event = DebugEvent {
            id: log.sequence,
            connection_id: connection_id.to_string(),
            event: event.to_string(),
            text: text.chars().take(MAX_EVENT_TEXT).collect(),
            thread_id,
            exit_code,
        };
        log.list.push(event);
        // Pin the latest state of each tracked target, not every transition.
        let mut total: usize = log.list.iter().map(|item| item.text.len()).sum();
        let connections_exist = |id: &str| {
            self.connections
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .contains_key(id)
        };
        while log.list.len() > MAX_EVENTS || total > MAX_EVENT_BYTES {
            let Some(discard) = log.list.iter().position(|item| {
                !EXECUTION_STATE_EVENTS.contains(&item.event.as_str())
                    || !connections_exist(&item.connection_id)
            }) else {
                break;
            };
            total -= log.list[discard].text.len();
            log.list.remove(discard);
        }
    }
}

/// Shared service state; `DebugService` wraps it so the sweep thread can hold
/// a weak handle while Tauri owns the strong one.
pub(crate) struct DebugService(Arc<ServiceInner>);

pub(crate) struct ServiceInner {
    sessions: Mutex<HashMap<String, Arc<DebugSession>>>,
    /// Project directories with a launch in flight; closes the start()-to-
    /// insert window where two launches for one cwd could both pass the check.
    starting: Mutex<std::collections::HashSet<PathBuf>>,
}

impl DebugService {
    pub(crate) fn new() -> Self {
        let inner = Arc::new(ServiceInner {
            sessions: Mutex::new(HashMap::new()),
            starting: Mutex::new(std::collections::HashSet::new()),
        });
        spawn_sweep(Arc::downgrade(&inner));
        Self(inner)
    }

    fn inner(&self) -> &Arc<ServiceInner> {
        &self.0
    }

    pub(crate) fn start(
        &self,
        app: &tauri::AppHandle,
        input: DebugStartInput,
    ) -> Result<DebugStartResult, String> {
        let requested = std::path::PathBuf::from(&input.cwd);
        // The map stores canonical cwds; resolve the request the same way so
        // `/tmp/x` and `/private/tmp/x` cannot start two sessions.
        let cwd = requested
            .canonicalize()
            .unwrap_or_else(|_| requested.clone());
        {
            let map = self
                .0
                .sessions
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            let mut starting = self
                .0
                .starting
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            let active = map
                .values()
                .filter(|session| !session.cleanup_complete.load(Ordering::SeqCst))
                .count();
            if active + starting.len() >= MAX_SESSIONS {
                return Err("The server's debug session limit has been reached.".into());
            }
            // One debug session per project: an active or in-flight launch
            // blocks a second, but a finished session never does.
            let taken = map.values().any(|session| {
                session.cwd == cwd && !session.cleanup_complete.load(Ordering::SeqCst)
            }) || starting.contains(&cwd);
            if taken {
                return Err("Stop the current debug session before starting another.".into());
            }
            starting.insert(cwd.clone());
        }
        let result = self.launch(app, input);
        self.0
            .starting
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .remove(&cwd);
        match &result {
            Ok(_) => crate::observability::complete_action(
                app,
                "debugger",
                "debug_session_started",
                "completed",
                None,
                None,
                None,
                None,
                None,
            ),
            Err(_) => crate::observability::complete_action(
                app,
                "debugger",
                "debug_session_failed",
                "failed",
                None,
                None,
                None,
                None,
                None,
            ),
        }
        result
    }

    fn launch(
        &self,
        app: &tauri::AppHandle,
        input: DebugStartInput,
    ) -> Result<DebugStartResult, String> {
        if input.request != "launch" && input.request != "attach" {
            return Err("Unknown debug request.".into());
        }
        let cwd = PathBuf::from(&input.cwd)
            .canonicalize()
            .map_err(|error| format!("Could not resolve the project directory: {error}"))?;
        if input.request == "attach" && input.port == 0 {
            return Err("Enter the loopback Node inspector port to attach.".into());
        }
        let program = if input.request == "launch" {
            let absolute = resolve_relative_source(&cwd, &input.program)?;
            if !is_debug_program(&absolute) {
                return Err(
                    "Launch a Node.js .js/.mjs/.cjs entry point, or a .ts/.mts/.cts file supported by your Node runtime. Build JSX before debugging it."
                        .into(),
                );
            }
            Some(absolute)
        } else {
            None
        };
        let mut breakpoints: BTreeMap<String, Vec<DebugBreakpoint>> = BTreeMap::new();
        for breakpoint in input.breakpoints {
            // A deleted file's breakpoints are skipped; they must not block the launch.
            if breakpoint_source(&cwd, &breakpoint.relative_path)?.is_none() {
                continue;
            }
            breakpoints
                .entry(breakpoint.relative_path.clone())
                .or_default()
                .push(breakpoint);
        }
        let state_dir = app
            .path()
            .app_data_dir()
            .map_err(|error| format!("Could not resolve the app data directory: {error}"))?;
        let adapter = ensure_debug_adapter(&state_dir)?;
        let node = crate::harness::resolve_gui_binary("node").ok_or(
            "Node.js is required to run the JavaScript debugger. Install Node and try again.",
        )?;
        let mut command = std::process::Command::new(&node);
        command
            .arg(&adapter)
            .args(["0", "127.0.0.1"])
            .current_dir(&cwd)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .env("PATH", crate::harness::gui_search_path());
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            command.process_group(0);
        }
        let mut child = command
            .spawn()
            .map_err(|error| format!("Could not start the debug adapter: {error}"))?;

        // The adapter announces its ephemeral port on stdout. If that never
        // arrives, nothing watches the child yet — kill it before returning
        // so a failed launch cannot orphan the adapter process.
        let port = match read_adapter_port(&mut child) {
            Ok(port) => port,
            Err(error) => {
                terminate_child(&mut child);
                return Err(error);
            }
        };

        let session = Arc::new(DebugSession {
            id: uuid::Uuid::new_v4().to_string(),
            cwd: cwd.clone(),
            request: input.request.clone(),
            child: Mutex::new(child),
            port,
            connections: Mutex::new(HashMap::new()),
            breakpoints: Mutex::new(breakpoints),
            events: Mutex::new(EventLog::default()),
            touched: Mutex::new(Instant::now()),
            terminated: AtomicBool::new(false),
            cleanup_complete: AtomicBool::new(false),
            app: app.clone(),
            stop_lock: Mutex::new(()),
        });
        self.inner()
            .sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .insert(session.id.clone(), Arc::clone(&session));
        spawn_stderr_relay(&session);
        spawn_exit_watcher(&session);
        let configuration = match &program {
            Some(program) => json!({
                "type": "pwa-node",
                "request": input.request,
                "name": input.program,
                "cwd": cwd,
                "console": "internalConsole",
                "internalConsoleOptions": "neverOpen",
                "sourceMaps": true,
                "resolveSourceMapLocations": [format!("{}/**", cwd.display()), "!**/node_modules/**"],
                "outFiles": [format!("{}/**/*.js", cwd.display()), "!**/node_modules/**"],
                "autoAttachChildProcesses": false,
                "restart": false,
                "program": program,
                "args": input.args,
                "runtimeExecutable": node,
                "stopOnEntry": input.stop_on_entry,
            }),
            None => json!({
                "type": "pwa-node",
                "request": input.request,
                "name": format!("Node :{}", input.port),
                "cwd": cwd,
                "console": "internalConsole",
                "internalConsoleOptions": "neverOpen",
                "sourceMaps": true,
                "resolveSourceMapLocations": [format!("{}/**", cwd.display()), "!**/node_modules/**"],
                "outFiles": [format!("{}/**/*.js", cwd.display()), "!**/node_modules/**"],
                "autoAttachChildProcesses": false,
                "restart": false,
                "address": "127.0.0.1",
                "port": input.port,
            }),
        };
        if let Err(error) =
            connect_target(&session, "root", "Node.js", &input.request, &configuration)
        {
            stop_session(&session, false);
            return Err(error);
        }
        Ok(DebugStartResult {
            session_id: session.id.clone(),
        })
    }

    pub(crate) fn poll(&self, session_id: &str, after: u64) -> Result<DebugSnapshot, String> {
        let session = self.session(session_id)?;
        session.touch();
        let log = session
            .events
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let connections = session
            .connections
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        Ok(DebugSnapshot {
            session_id: session.id.clone(),
            sequence: log.sequence,
            terminated: session.cleanup_complete.load(Ordering::SeqCst),
            connections: connections
                .values()
                .map(|connection| SnapshotConnection {
                    id: connection.id.clone(),
                    name: connection.name.clone(),
                    ready: connection.ready.load(Ordering::SeqCst),
                })
                .collect(),
            events: log
                .list
                .iter()
                .filter(|event| event.id > after)
                .cloned()
                .collect(),
        })
    }

    fn session(&self, session_id: &str) -> Result<Arc<DebugSession>, String> {
        self.0
            .sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .get(session_id)
            .cloned()
            .ok_or_else(|| "The debug session is not available.".to_string())
    }

    pub(crate) fn action(&self, input: DebugActionInput) -> Result<DebugActionResult, String> {
        let session = self.session(&input.session_id)?;
        session.touch();
        if input.action == "disconnect" {
            stop_session(&session, false);
            return Ok(DebugActionResult {
                threads: None,
                frames: None,
                scopes: None,
                variables: None,
                evaluation: None,
                breakpoints: None,
            });
        }
        if session.terminated.load(Ordering::SeqCst) {
            return Err("The debug session has ended.".into());
        }
        let connection = {
            let map = session
                .connections
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            match &input.connection_id {
                Some(id) => map.get(id).cloned(),
                None => map
                    .values()
                    .find(|item| item.id != "root" && item.ready.load(Ordering::SeqCst))
                    .or_else(|| map.get("root"))
                    .cloned(),
            }
        };
        let Some(connection) = connection else {
            return Err("The debug target is not ready.".into());
        };
        if !connection.ready.load(Ordering::SeqCst) {
            return Err("The debug target is not ready.".into());
        }
        let dap = Arc::clone(&connection.dap);
        let request =
            |command: &str, arguments: Value| dap.request(command, arguments, REQUEST_TIMEOUT);
        let required = |value: Option<u64>, name: &str| -> Result<u64, String> {
            value.ok_or_else(|| format!("A {name} is required for this debug command."))
        };
        match input.action.as_str() {
            "continue" | "pause" | "next" | "stepIn" | "stepOut" => {
                request(
                    &input.action,
                    json!({ "threadId": required(input.thread_id, "thread ID")? }),
                )?;
                Ok(empty_result())
            }
            "threads" => {
                let body = request("threads", json!({}))?;
                Ok(DebugActionResult {
                    threads: Some(
                        dap_array(body.get("threads"))
                            .into_iter()
                            .map(|item| SnapshotThread {
                                id: dap_number(item.get("id")),
                                name: dap_string(item.get("name")),
                            })
                            .collect(),
                    ),
                    ..empty_result()
                })
            }
            "stackTrace" => {
                let body = request(
                    "stackTrace",
                    json!({
                        "threadId": required(input.thread_id, "thread ID")?,
                        "startFrame": 0,
                        "levels": 100,
                    }),
                )?;
                Ok(DebugActionResult {
                    frames: Some(
                        dap_array(body.get("stackFrames"))
                            .into_iter()
                            .map(|item| {
                                let source = dap_object(item.get("source"));
                                DebugFrame {
                                    id: dap_number(item.get("id")),
                                    name: dap_string(item.get("name")),
                                    line: dap_number(item.get("line")),
                                    column: dap_number(item.get("column")),
                                    source_name: dap_string(source.get("name")),
                                    relative_path: source_path(&session.cwd, source.get("path")),
                                }
                            })
                            .collect(),
                    ),
                    ..empty_result()
                })
            }
            "scopes" => {
                let body = request(
                    "scopes",
                    json!({ "frameId": required(input.frame_id, "frame ID")? }),
                )?;
                Ok(DebugActionResult {
                    scopes: Some(
                        dap_array(body.get("scopes"))
                            .into_iter()
                            .map(|item| SnapshotScope {
                                name: dap_string(item.get("name")),
                                variables_reference: dap_number(item.get("variablesReference")),
                                expensive: item.get("expensive").and_then(Value::as_bool)
                                    == Some(true),
                            })
                            .collect(),
                    ),
                    ..empty_result()
                })
            }
            "variables" => {
                let body = request(
                    "variables",
                    json!({
                        "variablesReference": required(
                            input.variables_reference,
                            "variables reference",
                        )?,
                        "start": 0,
                        "count": 200,
                    }),
                )?;
                Ok(DebugActionResult {
                    variables: Some(
                        dap_array(body.get("variables"))
                            .into_iter()
                            .map(|item| dap_variable(&item))
                            .collect(),
                    ),
                    ..empty_result()
                })
            }
            "evaluate" => {
                let expression = input
                    .expression
                    .map(|expression| expression.trim().to_string())
                    .filter(|expression| !expression.is_empty())
                    .ok_or("Enter an expression to evaluate.")?;
                let mut arguments = json!({
                    "expression": expression,
                    "context": input.context.as_deref().unwrap_or("repl"),
                });
                if let Some(frame_id) = input.frame_id {
                    arguments["frameId"] = json!(frame_id);
                }
                let body = request("evaluate", arguments)?;
                let mut variable = dap_variable(&body);
                variable.name = expression;
                // The evaluate body carries its value in `result`, not `value`.
                variable.value = dap_string(body.get("result"))
                    .chars()
                    .take(MAX_VARIABLE_VALUE)
                    .collect();
                Ok(DebugActionResult {
                    evaluation: Some(variable),
                    ..empty_result()
                })
            }
            "setBreakpoints" => {
                let relative_path = input
                    .relative_path
                    .filter(|relative| !relative.is_empty())
                    .ok_or("Breakpoints must belong to the requested source file.")?;
                // An empty list clears the file's breakpoints; a mixed file does not.
                let breakpoints = input
                    .breakpoints
                    .ok_or("Breakpoints must belong to the requested source file.")?;
                if breakpoints
                    .iter()
                    .any(|item| item.relative_path != relative_path)
                {
                    return Err("Breakpoints must belong to the requested source file.".into());
                }
                // Rejects escapes before storing; a deleted file is reported unverified below.
                breakpoint_source(&session.cwd, &relative_path)?;
                session
                    .breakpoints
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner())
                    .insert(relative_path.clone(), breakpoints.clone());
                let ready: Vec<Arc<DebugConnection>> = session
                    .connections
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner())
                    .values()
                    .filter(|item| item.ready.load(Ordering::SeqCst))
                    .cloned()
                    .collect();
                let mut results = Vec::new();
                for target in ready {
                    results.push(set_connection_breakpoints(
                        &session,
                        &target,
                        &relative_path,
                        &breakpoints,
                    )?);
                }
                let body = results.last().cloned().unwrap_or_else(|| json!({}));
                Ok(DebugActionResult {
                    breakpoints: Some(
                        dap_array(body.get("breakpoints"))
                            .into_iter()
                            .map(|item| BreakpointResult {
                                verified: item.get("verified").and_then(Value::as_bool)
                                    == Some(true),
                                line: dap_number(item.get("line")),
                                message: dap_string(item.get("message")),
                            })
                            .collect(),
                    ),
                    ..empty_result()
                })
            }
            other => Err(format!("Unknown debug action {other}.")),
        }
    }
}

fn empty_result() -> DebugActionResult {
    DebugActionResult {
        threads: None,
        frames: None,
        scopes: None,
        variables: None,
        evaluation: None,
        breakpoints: None,
    }
}

fn dap_variable(item: &Value) -> DebugVariable {
    let value = dap_string(item.get("value"));
    DebugVariable {
        name: dap_string(item.get("name")),
        value: value.chars().take(MAX_VARIABLE_VALUE).collect(),
        variables_reference: dap_number(item.get("variablesReference")),
        r#type: item.get("type").and_then(Value::as_str).map(String::from),
        evaluate_name: item
            .get("evaluateName")
            .and_then(Value::as_str)
            .map(String::from),
    }
}

/// Waits for the adapter's `Debug server listening at 127.0.0.1:<port>` line.
fn read_adapter_port(child: &mut std::process::Child) -> Result<u16, String> {
    let mut stdout = child
        .stdout
        .take()
        .ok_or("Could not read the debug adapter output.")?;
    let (sender, receiver) = std::sync::mpsc::channel::<Option<Vec<u8>>>();
    std::thread::spawn(move || {
        let mut chunk = [0u8; 1024];
        loop {
            match stdout.read(&mut chunk) {
                Ok(0) | Err(_) => {
                    let _ = sender.send(None);
                    break;
                }
                Ok(size) => {
                    if sender.send(Some(chunk[..size].to_vec())).is_err() {
                        break;
                    }
                }
            }
        }
    });
    let deadline = Instant::now() + ADAPTER_START_TIMEOUT;
    let mut buffer: Vec<u8> = Vec::new();
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err("JavaScript debugger did not start within 10 seconds.".into());
        }
        match receiver.recv_timeout(remaining) {
            Err(_) | Ok(None) => {
                return Err("JavaScript debugger exited before accepting connections.".into());
            }
            Ok(Some(bytes)) => {
                buffer.extend_from_slice(&bytes);
                if buffer.len() > 8_192 {
                    buffer.drain(..buffer.len() - 8_192);
                }
                if let Some(port) = parse_adapter_port(&buffer) {
                    return Ok(port);
                }
            }
        }
    }
}

fn parse_adapter_port(buffer: &[u8]) -> Option<u16> {
    let text = String::from_utf8_lossy(buffer);
    const NEEDLE: &str = "Debug server listening at 127.0.0.1:";
    let start = text.find(NEEDLE)? + NEEDLE.len();
    let digits: String = text[start..]
        .chars()
        .take_while(|character| character.is_ascii_digit())
        .collect();
    digits.parse().ok()
}

fn spawn_stderr_relay(session: &Arc<DebugSession>) {
    let mut child = session
        .child
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(stderr) = child.stderr.take() {
        let session = Arc::clone(session);
        std::thread::Builder::new()
            .name("debug-stderr".into())
            .spawn(move || {
                for line in BufReader::new(stderr).lines() {
                    match line {
                        Ok(text) => {
                            session.emit("root", "output", &format!("{text}\n"), None, None)
                        }
                        Err(_) => break,
                    }
                }
            })
            .ok();
    }
}

/// Watches for unexpected adapter exits and tears the session down. The stop
/// path itself waits through `stop_session`, so polling here is only for the
/// surprise-exit case.
fn spawn_exit_watcher(session: &Arc<DebugSession>) {
    let watched = Arc::clone(session);
    std::thread::Builder::new()
        .name("debug-exit".into())
        .spawn(move || {
            loop {
                std::thread::sleep(Duration::from_millis(500));
                let exited = watched
                    .child
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner())
                    .try_wait()
                    .ok()
                    .flatten();
                let Some(status) = exited else {
                    if watched.cleanup_complete.load(Ordering::SeqCst) {
                        return;
                    }
                    continue;
                };
                if !watched.terminated.swap(true, Ordering::SeqCst) {
                    watched.emit(
                        "root",
                        "error",
                        &format!(
                            "Debug adapter exited ({}).",
                            status
                                .code()
                                .map(|code| code.to_string())
                                .unwrap_or_else(|| "signal".into())
                        ),
                        None,
                        None,
                    );
                }
                for connection in watched
                    .connections
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner())
                    .values()
                {
                    connection.ready.store(false, Ordering::SeqCst);
                    connection
                        .dap
                        .dispose("The debug adapter connection closed.");
                }
                stop_session(&watched, false);
                return;
            }
        })
        .ok();
}

/// Per-connection handshake: initialize → launch/attach (in flight) →
/// per-file breakpoints → exception filters → configurationDone.
fn connect_target(
    session: &Arc<DebugSession>,
    connection_id: &str,
    name: &str,
    request: &str,
    configuration: &Value,
) -> Result<(), String> {
    {
        let mut connections = session
            .connections
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        // Finished child targets do not count toward the cap.
        let stale: Vec<String> = connections
            .iter()
            .filter(|(key, item)| item.ended.load(Ordering::SeqCst) && key.as_str() != "root")
            .map(|(key, _)| key.clone())
            .collect();
        for key in stale {
            if let Some(item) = connections.remove(&key) {
                item.dap.dispose("The debug adapter connection closed.");
            }
        }
        if session.terminated.load(Ordering::SeqCst) || connections.len() >= MAX_CONNECTIONS {
            return Err("The debug session is closed or has too many targets.".into());
        }
    }
    let dap = DapConnection::connect(session.port)?;
    let connection = Arc::new(DebugConnection {
        id: connection_id.to_string(),
        name: name.to_string(),
        ready: AtomicBool::new(false),
        ended: AtomicBool::new(false),
        dap: Arc::clone(&dap),
    });
    session
        .connections
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .insert(connection_id.to_string(), Arc::clone(&connection));

    let dispatcher_session = Arc::clone(session);
    let dispatcher_connection = Arc::clone(&connection);
    let dispatcher_id = connection_id.to_string();
    dap.set_dispatch(Arc::new(move |message| match message {
        DapInbound::Event { event, body } => handle_adapter_event(
            &dispatcher_session,
            &dispatcher_connection,
            &dispatcher_id,
            &event,
            &body,
        ),
        DapInbound::Request {
            sequence,
            command,
            args,
        } => handle_reverse_request(
            &dispatcher_session,
            &dispatcher_connection,
            sequence,
            &command,
            &args,
        ),
        DapInbound::Closed { error } => {
            dispatcher_connection.ready.store(false, Ordering::SeqCst);
            if !dispatcher_session.terminated.load(Ordering::SeqCst)
                && !dispatcher_connection.ended.swap(true, Ordering::SeqCst)
            {
                dispatcher_session.emit(&dispatcher_id, "error", &error, None, None);
            }
        }
    }));

    let handshake = (|| -> Result<(), String> {
        dap.request(
            "initialize",
            json!({
                "clientID": "vibegrid",
                "clientName": "VibeGrid",
                "adapterID": "pwa-node",
                "locale": "en",
                "linesStartAt1": true,
                "columnsStartAt1": true,
                "pathFormat": "path",
                "supportsVariableType": true,
                "supportsVariablePaging": true,
                "supportsRunInTerminalRequest": false,
                "supportsStartDebuggingRequest": true,
                "supportsProgressReporting": false,
            }),
            REQUEST_TIMEOUT,
        )?;
        // The launch result must not block configuration requests; js-debug
        // expects breakpoints and configurationDone while the launch is in flight.
        let launch_dap = Arc::clone(&dap);
        let launch_configuration = configuration.clone();
        let launch_request = request.to_string();
        let launched = std::thread::spawn(move || {
            launch_dap.request(&launch_request, launch_configuration, LAUNCH_TIMEOUT)
        });
        let breakpoints = session
            .breakpoints
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone();
        let mut result = Ok(());
        for (relative_path, list) in &breakpoints {
            if set_connection_breakpoints(session, &connection, relative_path, list).is_err() {
                result = Err(format!("Could not set breakpoints for {relative_path}."));
                break;
            }
        }
        if result.is_ok() {
            if let Err(error) = dap.request(
                "setExceptionBreakpoints",
                json!({ "filters": [] }),
                REQUEST_TIMEOUT,
            ) {
                result = Err(error);
            }
        }
        if result.is_ok() {
            if let Err(error) = dap.request("configurationDone", json!({}), REQUEST_TIMEOUT) {
                result = Err(error);
            }
        }
        match launched.join() {
            Ok(Ok(_)) => {}
            Ok(Err(error)) => return Err(error),
            Err(_) => return Err("The debug adapter launch task failed.".into()),
        }
        result
    })();
    if let Err(error) = handshake {
        // A failed handshake must not leave a half-open connection counting
        // against the target cap; dispose it and drop the map entry.
        connection.ready.store(false, Ordering::SeqCst);
        connection
            .dap
            .dispose("The debug adapter handshake failed.");
        let mut map = session
            .connections
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if map
            .get(connection_id)
            .is_some_and(|entry| Arc::ptr_eq(entry, &connection))
        {
            map.remove(connection_id);
        }
        return Err(error);
    }
    connection.ready.store(true, Ordering::SeqCst);
    session.emit(connection_id, "ready", name, None, None);
    Ok(())
}

fn handle_adapter_event(
    session: &Arc<DebugSession>,
    connection: &Arc<DebugConnection>,
    connection_id: &str,
    event: &str,
    body: &Value,
) {
    match event {
        "output" => {
            if body.get("category").and_then(Value::as_str) != Some("telemetry") {
                session.emit(
                    connection_id,
                    "output",
                    &dap_string(body.get("output")),
                    None,
                    None,
                );
            }
        }
        "stopped" => {
            session.emit(
                connection_id,
                "stopped",
                &{
                    let description = dap_string(body.get("description"));
                    if description.is_empty() {
                        dap_string(body.get("reason"))
                    } else {
                        description
                    }
                },
                body.get("threadId").and_then(Value::as_u64),
                None,
            );
        }
        "continued" | "thread" => {
            session.emit(
                connection_id,
                event,
                &dap_string(body.get("reason")),
                body.get("threadId").and_then(Value::as_u64),
                None,
            );
        }
        "breakpoint" => {
            let breakpoint = dap_object(body.get("breakpoint"));
            session.emit(
                connection_id,
                "breakpoint",
                &dap_string(breakpoint.get("message")),
                None,
                None,
            );
        }
        "exited" => {
            session.emit(
                connection_id,
                "exited",
                "Program exited.",
                None,
                body.get("exitCode").and_then(Value::as_f64),
            );
        }
        "terminated" => {
            connection.ready.store(false, Ordering::SeqCst);
            connection.ended.store(true, Ordering::SeqCst);
            session.emit(
                connection_id,
                "terminated",
                "Debug target finished.",
                None,
                None,
            );
            if connection_id == "root" {
                let stopping = Arc::clone(session);
                std::thread::spawn(move || stop_session(&stopping, false));
            }
        }
        _ => {}
    }
}

/// Only `startDebugging` is supported: js-debug's standalone server hands
/// actual Node targets to a new DAP connection keyed by an opaque adapter ID.
/// The reply goes out exactly once, after the child handshake settles.
fn handle_reverse_request(
    session: &Arc<DebugSession>,
    connection: &Arc<DebugConnection>,
    sequence: u64,
    command: &str,
    args: &Value,
) {
    if command != "startDebugging" {
        connection.dap.respond(
            sequence,
            command,
            false,
            json!({}),
            Some(&format!(
                "VibeGrid does not support the adapter's {command} request."
            )),
        );
        return;
    }
    let configuration = dap_object(args.get("configuration"));
    let pending_target_id = configuration
        .get("__pendingTargetId")
        .and_then(Value::as_str);
    let request_kind = args.get("request").and_then(Value::as_str);
    match (pending_target_id, request_kind) {
        (Some(pending), Some(kind)) if kind == "launch" || kind == "attach" => {
            let name = dap_string(configuration.get("name"));
            let target_name = if name.is_empty() {
                "Node target".to_string()
            } else {
                name
            };
            let child_session = Arc::clone(session);
            let child_configuration = json!({
                "type": "pwa-node",
                "name": target_name,
                "__pendingTargetId": pending,
            });
            let child_kind = kind.to_string();
            let child_command = command.to_string();
            let child_sequence = sequence;
            let child_connection = Arc::clone(connection);
            std::thread::spawn(move || {
                match connect_target(
                    &child_session,
                    &uuid::Uuid::new_v4().to_string(),
                    &target_name,
                    &child_kind,
                    &child_configuration,
                ) {
                    Ok(()) => {
                        child_connection.dap.respond(
                            child_sequence,
                            &child_command,
                            true,
                            json!({}),
                            None,
                        );
                    }
                    Err(error) => {
                        child_session.emit("root", "error", &error, None, None);
                        child_connection.dap.respond(
                            child_sequence,
                            &child_command,
                            false,
                            json!({}),
                            Some(&error),
                        );
                    }
                }
            });
        }
        _ => {
            connection.dap.respond(
                sequence,
                command,
                false,
                json!({}),
                Some("Invalid child debugger configuration."),
            );
        }
    }
}

fn set_connection_breakpoints(
    session: &Arc<DebugSession>,
    connection: &Arc<DebugConnection>,
    relative_path: &str,
    breakpoints: &[DebugBreakpoint],
) -> Result<Value, String> {
    let Some(absolute) = breakpoint_source(&session.cwd, relative_path)? else {
        return Ok(json!({
            "breakpoints": breakpoints
                .iter()
                .map(|breakpoint| json!({
                    "verified": false,
                    "line": breakpoint.line,
                    "message": "The source file no longer exists.",
                }))
                .collect::<Vec<_>>(),
        }));
    };
    connection.dap.request(
        "setBreakpoints",
        json!({
            "source": { "path": absolute },
            "breakpoints": breakpoints
                .iter()
                .map(|breakpoint| {
                    let mut item = json!({ "line": breakpoint.line });
                    if let Some(condition) = &breakpoint.condition {
                        item["condition"] = json!(condition);
                    }
                    if let Some(hit) = &breakpoint.hit_condition {
                        item["hitCondition"] = json!(hit);
                    }
                    if let Some(log) = &breakpoint.log_message {
                        item["logMessage"] = json!(log);
                    }
                    item
                })
                .collect::<Vec<_>>(),
            "sourceModified": false,
        }),
        REQUEST_TIMEOUT,
    )
}

/// Stops and cleans up the session exactly once; concurrent callers wait for
/// the same teardown instead of racing it.
pub(crate) fn stop_session(session: &Arc<DebugSession>, cancelled: bool) {
    if cancelled {
        crate::observability::complete_action(
            &session.app,
            "debugger",
            "debug_session_cancelled",
            "cancelled",
            None,
            None,
            None,
            None,
            None,
        );
    } else {
        crate::observability::complete_action(
            &session.app,
            "debugger",
            "debug_session_ended",
            "completed",
            None,
            None,
            None,
            None,
            None,
        );
    }
    if session.cleanup_complete.load(Ordering::SeqCst) {
        return;
    }
    let _guard = session
        .stop_lock
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if session.cleanup_complete.load(Ordering::SeqCst) {
        return;
    }
    session.terminated.store(true, Ordering::SeqCst);
    let root = session
        .connections
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .get("root")
        .cloned();
    if let Some(root) = root {
        // Attach detaches only; it must never terminate someone else's Node process.
        let _ = root.dap.request(
            "disconnect",
            json!({ "terminateDebuggee": session.request == "launch" }),
            STOP_TIMEOUT,
        );
    }
    for connection in session
        .connections
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .values()
    {
        connection.ready.store(false, Ordering::SeqCst);
        connection
            .dap
            .dispose("The debug adapter connection closed.");
    }
    terminate_adapter(session);
    // Emit before the flag: a poll that observes terminated:true stops
    // following the log, so the final event must already be in it.
    session.emit(
        "root",
        "terminated",
        if session.request == "attach" {
            "Detached from Node."
        } else {
            "Debug session stopped."
        },
        None,
        None,
    );
    session.cleanup_complete.store(true, Ordering::SeqCst);
}

/// The adapter runs in its own process group, so a group signal reaches the
/// debuggee it spawned too. Attach sessions detach via DAP above; this only
/// guarantees the adapter itself is gone.
fn terminate_adapter(session: &Arc<DebugSession>) {
    let mut child = session
        .child
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    terminate_child(&mut child);
}

/// Shared teardown for a spawned adapter child, used both by session stop and
/// by the launch path before a session exists (port announcement failure).
fn terminate_child(child: &mut std::process::Child) {
    // Give the disconnect request time to end the process on its own.
    for _ in 0..30 {
        match child.try_wait() {
            Ok(Some(_)) | Err(_) => return,
            Ok(None) => std::thread::sleep(Duration::from_millis(100)),
        }
    }
    #[cfg(unix)]
    {
        let pid = child.id() as i32;
        unsafe {
            libc::kill(-pid, libc::SIGTERM);
        }
        std::thread::sleep(Duration::from_millis(450));
        unsafe {
            if libc::kill(pid, 0) == 0 {
                libc::kill(-pid, libc::SIGKILL);
            }
        }
        let _ = child.wait();
    }
    #[cfg(windows)]
    {
        let mut taskkill = std::process::Command::new("taskkill");
        crate::hide_window_console(&mut taskkill);
        let _ = taskkill
            .args(["/PID", &child.id().to_string(), "/T", "/F"])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
        let _ = child.wait();
    }
}

/// Sessions idle past their lease are stopped; completed ones are dropped.
fn spawn_sweep(inner: std::sync::Weak<ServiceInner>) {
    std::thread::Builder::new()
        .name("debug-sweep".into())
        .spawn(move || {
            loop {
                std::thread::sleep(CONNECTION_LEASE_SWEEP);
                let Some(service) = inner.upgrade() else {
                    return;
                };
                let stale: Vec<Arc<DebugSession>> = {
                    let map = service
                        .sessions
                        .lock()
                        .unwrap_or_else(|poisoned| poisoned.into_inner());
                    map.values()
                        .filter(|session| {
                            let touched = *session
                                .touched
                                .lock()
                                .unwrap_or_else(|poisoned| poisoned.into_inner());
                            touched.elapsed() > LEASE
                        })
                        .cloned()
                        .collect()
                };
                for session in stale {
                    if session.cleanup_complete.load(Ordering::SeqCst) {
                        service
                            .sessions
                            .lock()
                            .unwrap_or_else(|poisoned| poisoned.into_inner())
                            .remove(&session.id);
                    } else {
                        stop_session(&session, false);
                    }
                }
            }
        })
        .ok();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("vg-debug-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn relative_sources_must_stay_inside_the_workspace() {
        let cwd = temp_dir("cwd").canonicalize().unwrap();
        let file = cwd.join("src/index.ts");
        std::fs::create_dir_all(cwd.join("src")).unwrap();
        std::fs::write(&file, "console.log(1);\n").unwrap();
        assert_eq!(
            resolve_relative_source(&cwd, "src/index.ts").unwrap(),
            file.canonicalize().unwrap()
        );
        assert!(resolve_relative_source(&cwd, "../outside.ts").is_err());
        assert!(resolve_relative_source(&cwd, "/etc/passwd").is_err());
        assert!(resolve_relative_source(&cwd, ".git/config").is_err());
        assert!(resolve_relative_source(&cwd, "").is_err());
        std::fs::remove_dir_all(&cwd).ok();
    }

    #[test]
    fn deleted_breakpoint_sources_are_skipped_not_rejected() {
        let cwd = temp_dir("gone").canonicalize().unwrap();
        std::fs::create_dir_all(&cwd).unwrap();
        assert_eq!(breakpoint_source(&cwd, "missing.js").unwrap(), None);
        assert!(breakpoint_source(&cwd, "../escape.js").is_err());
        std::fs::remove_dir_all(&cwd).ok();
    }

    #[test]
    fn only_node_entry_points_launch() {
        assert!(is_debug_program(Path::new("/app/server.mjs")));
        assert!(is_debug_program(Path::new("/app/server.CTS")));
        assert!(!is_debug_program(Path::new("/app/index.jsx")));
        assert!(!is_debug_program(Path::new("/app/style.css")));
        assert!(!is_debug_program(Path::new("/app")));
    }

    #[test]
    fn adapter_ports_are_parsed_from_the_announcement() {
        assert_eq!(
            parse_adapter_port(b"Debug server listening at 127.0.0.1:45677\n"),
            Some(45677)
        );
        assert_eq!(parse_adapter_port(b"booting..."), None);
    }

    #[test]
    fn adapter_sources_map_to_workspace_relative_paths() {
        let cwd = temp_dir("adapter").canonicalize().unwrap();
        let source = json!({
            "path": cwd.join("src/index.ts").to_str().unwrap(),
            "name": "index.ts"
        });
        assert_eq!(
            source_path(&cwd, source.get("path")),
            Some("src/index.ts".to_string())
        );
        let outside = json!({
            "path": cwd.parent().unwrap().join("outside.ts").to_str().unwrap(),
            "name": "outside.ts"
        });
        assert_eq!(source_path(&cwd, outside.get("path")), None);
        assert_eq!(source_path(&cwd, None), None);
        std::fs::remove_dir_all(&cwd).ok();
    }
}
