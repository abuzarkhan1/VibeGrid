//! Authenticated loopback transport. App windows own execution; callers never
//! receive arbitrary Tauri command access or direct database write access.
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State, Window};

const APP_TURN_INACTIVE: &str = "VibeGrid app access is inactive. Use /operator once in this thread to enable it, then call the CLI during an active agent turn. Retrying this request now will not enable access.";

#[derive(Clone)]
struct Grant {
    window: String,
    session: String,
    cwd: String,
    /// Canonical allowed workspace root (project root or assigned worktree).
    root: PathBuf,
    /// Explicitly configured additional folders, canonicalized.
    extra_roots: Vec<PathBuf>,
    token: String,
}
struct Pending {
    window: String,
    reply: mpsc::Sender<Value>,
}
struct ActiveTurn {
    window: String,
    cwd: String,
    app_allowed: bool,
}
#[derive(Default)]
struct Inner {
    grants: HashMap<String, Grant>,
    app_grants: HashMap<String, Grant>,
    pending: HashMap<String, Pending>,
    workers: HashMap<String, String>,
    worker_roots: HashMap<String, Vec<PathBuf>>,
    scratch: HashMap<String, PathBuf>,
    active: HashMap<String, ActiveTurn>,
}
impl Inner {
    // Provider processes can stay alive between turns, so install the token
    // before their first spawn. request_grant still requires an opted-in turn.
    fn prepare_app_grant(
        &mut self,
        session: &str,
        window: &str,
        cwd: &str,
        root: &Path,
        extra_roots: &[PathBuf],
    ) -> bool {
        if self.workers.contains_key(session) || self.grants.contains_key(session) {
            return false;
        }
        let token = self
            .app_grants
            .get(session)
            .map(|grant| grant.token.clone())
            .unwrap_or_else(|| {
                format!(
                    "{}{}",
                    uuid::Uuid::new_v4().simple(),
                    uuid::Uuid::new_v4().simple()
                )
            });
        self.app_grants.insert(
            session.to_string(),
            Grant {
                window: window.to_string(),
                session: session.to_string(),
                cwd: cwd.to_string(),
                root: root.to_path_buf(),
                extra_roots: extra_roots.to_vec(),
                token,
            },
        );
        true
    }

    fn window_sessions(&self, label: &str) -> Vec<String> {
        let leads: Vec<String> = self
            .grants
            .values()
            .filter(|grant| grant.window == label)
            .map(|grant| grant.session.clone())
            .collect();
        let mut ids = leads.clone();
        ids.extend(
            self.app_grants
                .values()
                .filter(|grant| grant.window == label)
                .map(|grant| grant.session.clone()),
        );
        ids.extend(
            self.workers
                .iter()
                .filter(|(_, lead)| leads.contains(lead))
                .map(|(id, _)| id.clone()),
        );
        ids.extend(
            self.active
                .iter()
                .filter(|(_, turn)| turn.window == label)
                .map(|(id, _)| id.clone()),
        );
        ids.sort();
        ids.dedup();
        ids
    }
    fn close_window(&mut self, label: &str) -> Vec<String> {
        let ids = self.window_sessions(label);
        self.grants.retain(|id, _| !ids.contains(id));
        self.app_grants.retain(|id, _| !ids.contains(id));
        self.workers.retain(|id, _| !ids.contains(id));
        self.worker_roots.retain(|id, _| !ids.contains(id));
        self.scratch.retain(|id, _| !ids.contains(id));
        self.active.retain(|id, _| !ids.contains(id));
        self.pending.retain(|_, pending| {
            if pending.window != label {
                return true;
            }
            let _ = pending
                .reply
                .send(json!({"ok":false,"error":"VibeGrid window closed"}));
            false
        });
        ids
    }
}
pub struct ControlHost {
    endpoint: String,
    inner: Arc<Mutex<Inner>>,
}

fn paths_overlap(a: &str, b: &str) -> bool {
    a == b || a.starts_with(&format!("{b}/")) || b.starts_with(&format!("{a}/"))
}

/** Windows paths compare case-insensitively; POSIX paths must retain case. */
fn comparison_path(path: &Path) -> String {
    let value = path.to_string_lossy().replace('\\', "/");
    if cfg!(windows) {
        value.to_lowercase()
    } else {
        value
    }
}

fn reject_parent_dir(path: &Path, label: &str) -> Result<(), String> {
    if path
        .components()
        .any(|component| matches!(component, Component::ParentDir))
    {
        return Err(format!("{label} must not contain '..'"));
    }
    Ok(())
}

fn canonical_directory(value: &Path, label: &str) -> Result<PathBuf, String> {
    reject_parent_dir(value, label)?;
    let canonical = std::fs::canonicalize(value)
        .map_err(|error| format!("{label} {}: {error}", value.display()))?;
    if !canonical.is_dir() {
        return Err(format!("{label} {} is not a directory", canonical.display()));
    }
    Ok(canonical)
}

fn key_within(root: &str, candidate: &str) -> bool {
    if candidate == root {
        return true;
    }
    let root = root.trim_end_matches('/');
    if root.is_empty() {
        return candidate.starts_with('/');
    }
    candidate.starts_with(&format!("{root}/"))
}

fn same_path_key(a: &Path, b: &Path) -> bool {
    comparison_path(a) == comparison_path(b)
}

/// Canonical allowed workspace root: the project root or a registered
/// worktree of that repository. Non-Git folders are accepted as their own
/// project root so shared-workspace runs keep working.
fn validate_workspace_root(value: &Path) -> Result<PathBuf, String> {
    let canonical = canonical_directory(value, "Workspace path")?;
    if let Ok(trees) = crate::worktrees::list(&canonical) {
        if let Some(main) = trees.first().filter(|tree| tree.is_main) {
            let main_path = Path::new(&main.path)
                .canonicalize()
                .unwrap_or_else(|_| PathBuf::from(&main.path));
            let managed = crate::worktrees::managed_root_for_checkout(&canonical);
            let is_checkout_root = same_path_key(&main_path, &canonical)
                || trees.iter().any(|tree| {
                    if tree.is_main {
                        return false;
                    }
                    let tree_path = Path::new(&tree.path);
                    same_path_key(tree_path, &canonical)
                        && managed.as_ref().is_some_and(|managed| {
                            key_within(&comparison_path(managed), &comparison_path(tree_path))
                        })
                });
            if !is_checkout_root {
                return Err(format!(
                    "Orchestration must use the project root or a registered worktree, not {}",
                    canonical.display()
                ));
            }
        }
    }
    Ok(canonical)
}

fn resolve_additional_roots(values: Option<Vec<String>>) -> Result<Vec<PathBuf>, String> {
    let values = values.unwrap_or_default();
    if values.len() > 32 {
        return Err("At most 32 additional folders can be configured".into());
    }
    values
        .iter()
        .map(|value| {
            let expanded = crate::fs::expand_home(value);
            canonical_directory(&expanded, "Additional folder")
        })
        .collect()
}

fn grant_boundaries(grant: &Grant) -> Vec<String> {
    let mut roots = vec![grant.root.clone()];
    if let Some(managed) = crate::worktrees::managed_root_for_checkout(&grant.root) {
        roots.push(managed);
    }
    roots.extend(grant.extra_roots.iter().cloned());
    roots
        .iter()
        .map(|path| comparison_path(path))
        .collect()
}

fn validate_worker_workspace(
    lead_root: &Path,
    candidate: &Path,
    extra_roots: &[PathBuf],
) -> Result<PathBuf, String> {
    let canonical = canonical_directory(candidate, "Worker workspace")?;
    let lead_key = comparison_path(lead_root);
    let candidate_key = comparison_path(&canonical);
    if key_within(&lead_key, &candidate_key) {
        return Ok(canonical);
    }
    if crate::worktrees::is_managed_worktree(lead_root, &canonical) {
        return Ok(canonical);
    }
    if extra_roots
        .iter()
        .any(|root| key_within(&comparison_path(root), &candidate_key))
    {
        return Ok(canonical);
    }
    Err(format!(
        "Worker workspace {} is outside the orchestration workspace. Use the project checkout ({}) or one of its managed worktrees.",
        canonical.display(),
        lead_root.display()
    ))
}

fn resolve_write_path(value: &str) -> Result<PathBuf, String> {
    let path = Path::new(value);
    reject_parent_dir(path, "Reported write path")?;
    if !path.is_absolute() {
        return Err("Reported write paths must be absolute".into());
    }
    let mut existing = path;
    let mut missing = Vec::new();
    while !existing.exists() {
        // A dangling symlink cannot be treated as a new ordinary file.
        if std::fs::symlink_metadata(existing).is_ok() {
            return Err("Reported write path contains a dangling symlink".into());
        }
        missing.push(
            existing
                .file_name()
                .ok_or("Invalid write path")?
                .to_os_string(),
        );
        existing = existing.parent().ok_or("Invalid write path")?;
    }
    let mut resolved = std::fs::canonicalize(existing).map_err(|e| e.to_string())?;
    for part in missing.into_iter().rev() {
        resolved.push(part);
    }
    Ok(resolved)
}

fn resolve_write_path_in_roots(
    value: &str,
    root: Option<&str>,
    additional_roots: Option<&[String]>,
) -> Result<PathBuf, String> {
    let resolved = resolve_write_path(value)?;
    let Some(root) = root else {
        return Ok(resolved);
    };
    let root = validate_workspace_root(&crate::fs::expand_home(root))?;
    let mut allowed = vec![root];
    for extra in resolve_additional_roots(additional_roots.map(|roots| roots.to_vec()))? {
        allowed.push(extra);
    }
    let resolved_key = comparison_path(&resolved);
    if !allowed
        .iter()
        .any(|allowed| key_within(&comparison_path(allowed), &resolved_key))
    {
        return Err(format!(
            "Reported write path {} is outside the allowed workspace root {}",
            resolved.display(),
            allowed
                .iter()
                .map(|path| path.display().to_string())
                .collect::<Vec<_>>()
                .join(", ")
        ));
    }
    Ok(resolved)
}

fn authorize_turn_inner(
    inner: &mut Inner,
    window: &str,
    session_id: &str,
    cwd_path: &Path,
    app_access: bool,
) -> Result<(), String> {
    let cwd_key = comparison_path(cwd_path);
    let is_lead = inner
        .grants
        .get(session_id)
        .is_some_and(|grant| grant.window == window);
    if is_lead {
        let grant = &inner.grants[session_id];
        if !key_within(&comparison_path(&grant.root), &cwd_key) {
            return Err(format!(
                "Working directory {} is outside this orchestration workspace ({}).",
                cwd_path.display(),
                grant.root.display()
            ));
        }
    } else if let Some(lead_id) = inner.workers.get(session_id).cloned() {
        let lead = match inner.grants.get(&lead_id) {
            Some(grant) if grant.window == window => grant.clone(),
            _ => {
                return Err(
                    "This checkout is controlled by an orchestrator. Stop that run before starting independent work."
                        .into(),
                )
            }
        };
        let allowed = inner
            .worker_roots
            .get(session_id)
            .cloned()
            .unwrap_or_else(|| vec![lead.root.clone()]);
        if !allowed
            .iter()
            .any(|root| key_within(&comparison_path(root), &cwd_key))
        {
            return Err(format!(
                "Working directory {} is outside this worker's assigned workspace ({}).",
                cwd_path.display(),
                allowed
                    .iter()
                    .map(|path| path.display().to_string())
                    .collect::<Vec<_>>()
                    .join(", ")
            ));
        }
    }
    let controlled = inner.grants.values().find(|grant| {
        grant_boundaries(grant)
            .iter()
            .any(|root| key_within(root, &cwd_key))
    });
    if let Some(lead) = controlled {
        let allowed = (lead.session == session_id && lead.window == window)
            || (inner.workers.get(session_id) == Some(&lead.session) && lead.window == window);
        if !allowed {
            return Err(
                "This checkout is controlled by an orchestrator. Stop that run before starting independent work."
                    .into(),
            );
        }
    }
    let eligible = inner.prepare_app_grant(session_id, window, &cwd_key, cwd_path, &[]);
    let app_allowed = app_access && eligible;
    inner.active.insert(
        session_id.to_string(),
        ActiveTurn {
            window: window.to_string(),
            cwd: cwd_key,
            app_allowed,
        },
    );
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    token: String,
    namespace: String,
    action: String,
    input: Value,
    request_id: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Event {
    id: String,
    namespace: String,
    session_id: String,
    request_id: String,
    action: String,
    input: Value,
}

fn request_grant(host: &Inner, namespace: &str, token: &str) -> Result<Grant, String> {
    let grant = match namespace {
        "control" => host.grants.values().find(|grant| grant.token == token),
        "app" => host.app_grants.values().find(|grant| grant.token == token),
        _ => return Err("Unknown control namespace".into()),
    }
    .cloned()
    .ok_or("Connection revoked or unauthorized")?;
    if namespace == "app"
        && (host.grants.contains_key(&grant.session)
            || host.workers.contains_key(&grant.session)
            || !host
                .active
                .get(&grant.session)
                .is_some_and(|turn| turn.window == grant.window && turn.app_allowed))
    {
        return Err(APP_TURN_INACTIVE.into());
    }
    Ok(grant)
}

pub fn init(app: &AppHandle) -> Result<(), String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let endpoint = listener
        .local_addr()
        .map_err(|e| e.to_string())?
        .to_string();
    let inner = Arc::new(Mutex::new(Inner::default()));
    app.manage(ControlHost {
        endpoint,
        inner: inner.clone(),
    });
    let app = app.clone();
    std::thread::spawn(move || {
        // Limit concurrent readers, including unauthenticated sockets.
        let (tx, rx) = mpsc::sync_channel::<TcpStream>(32);
        let rx = Arc::new(Mutex::new(rx));
        for _ in 0..8 {
            let rx = rx.clone();
            let app = app.clone();
            let inner = inner.clone();
            std::thread::spawn(move || loop {
                let stream = match rx.lock() {
                    Ok(rx) => rx.recv(),
                    Err(_) => return,
                };
                let Ok(stream) = stream else { return };
                serve(stream, &app, &inner);
            });
        }
        for stream in listener.incoming().flatten() {
            let _ = tx.try_send(stream);
        }
    });
    Ok(())
}

fn serve(mut stream: TcpStream, app: &AppHandle, inner: &Arc<Mutex<Inner>>) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));
    let result = (|| -> Result<Value, String> {
        let mut raw = String::new();
        BufReader::new(&mut stream)
            .take(262_145)
            .read_line(&mut raw)
            .map_err(|e| e.to_string())?;
        if raw.len() > 262_144 {
            return Err("Request exceeds 256 KiB".into());
        }
        let request: Request = serde_json::from_str(&raw).map_err(|_| "Invalid control request")?;
        if !request.input.is_object()
            || request.request_id.is_empty()
            || request.request_id.len() > 128
        {
            return Err("Invalid input or request ID".into());
        }
        let id = uuid::Uuid::new_v4().to_string();
        let (tx, rx) = mpsc::channel();
        let grant = {
            let mut host = inner.lock().map_err(|_| "Control service unavailable")?;
            let grant = request_grant(&host, &request.namespace, &request.token)?;
            if host.pending.len() >= 24 {
                return Err("Too many pending control requests".into());
            }
            host.pending.insert(
                id.clone(),
                Pending {
                    window: grant.window.clone(),
                    reply: tx,
                },
            );
            grant
        };
        let event = Event {
            id: id.clone(),
            namespace: request.namespace,
            session_id: grant.session,
            request_id: request.request_id,
            action: request.action,
            input: request.input,
        };
        let delivered = app.emit_to(grant.window.as_str(), "vibegrid-control-request", event);
        let result = if delivered.is_err() {
            Err("VibeGrid executor is unavailable".into())
        } else {
            rx.recv_timeout(Duration::from_secs(35))
                .map_err(|_| "Control request timed out. Retry with the same request ID.".into())
        };
        if let Ok(mut host) = inner.lock() {
            host.pending.remove(&id);
        }
        result
    })();
    let response = result.unwrap_or_else(|error| {
        if error == APP_TURN_INACTIVE {
            json!({"ok": false, "error": error, "retryable": false})
        } else {
            json!({"ok": false, "error": error})
        }
    });
    let _ = writeln!(stream, "{response}");
}

#[tauri::command]
pub fn control_enable(
    window: Window,
    host: State<'_, ControlHost>,
    session_id: String,
    cwd: String,
    additional_roots: Option<Vec<String>>,
) -> Result<String, String> {
    let expanded = crate::fs::expand_home(&cwd);
    let root = validate_workspace_root(&expanded)?;
    if !root.is_dir() {
        return Err("Choose a project folder first".into());
    }
    let extra_roots = resolve_additional_roots(additional_roots)?;
    let cwd = comparison_path(&root);
    let mut inner = host
        .inner
        .lock()
        .map_err(|_| "Control service unavailable")?;
    if let Some((id, _)) = inner
        .active
        .iter()
        .find(|(id, turn)| *id != &session_id && paths_overlap(&turn.cwd, &cwd))
    {
        return Err(format!(
            "Another session ({id}) is running in this checkout. Stop it before enabling orchestration."
        ));
    }
    if inner.grants.values().any(|g| {
        paths_overlap(&g.cwd, &cwd) && (g.session != session_id || g.window != window.label())
    }) {
        return Err("This checkout already has an orchestrator in another session".into());
    }
    // A lead may return to ordinary chat without respawning its provider.
    // Keep its app token installed but unusable until a later opted-in turn.
    inner.prepare_app_grant(&session_id, window.label(), &cwd, &root, &extra_roots);
    inner.grants.insert(
        session_id.clone(),
        Grant {
            window: window.label().into(),
            session: session_id.clone(),
            cwd,
            root,
            extra_roots,
            token: format!(
                "{}{}",
                uuid::Uuid::new_v4().simple(),
                uuid::Uuid::new_v4().simple()
            ),
        },
    );
    let executable = std::env::current_exe().map_err(|e| e.to_string())?;
    Ok(executable.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn control_disable(
    window: Window,
    host: State<'_, ControlHost>,
    session_id: String,
) -> Result<(), String> {
    let mut inner = host
        .inner
        .lock()
        .map_err(|_| "Control service unavailable")?;
    if inner
        .grants
        .get(&session_id)
        .is_some_and(|g| g.window == window.label())
    {
        inner.grants.remove(&session_id);
        inner.workers.retain(|_, parent| parent != &session_id);
        let workers = inner.workers.clone();
        inner.scratch.retain(|id, _| workers.contains_key(id));
        inner.worker_roots.retain(|id, _| workers.contains_key(id));
    }
    Ok(())
}

#[tauri::command]
pub fn control_attach_worker(
    window: Window,
    host: State<'_, ControlHost>,
    lead_id: String,
    session_id: String,
    cwd: Option<String>,
    additional_roots: Option<Vec<String>>,
) -> Result<String, String> {
    let mut inner = host
        .inner
        .lock()
        .map_err(|_| "Control service unavailable")?;
    let lead = inner
        .grants
        .get(&lead_id)
        .filter(|grant| grant.window == window.label())
        .cloned()
        .ok_or("Lead connection is inactive")?;
    if inner.grants.contains_key(&session_id) {
        return Err("A lead session cannot also be attached as a worker".into());
    }
    if let Some(existing) = inner.workers.get(&session_id) {
        if existing != &lead_id {
            return Err("This session is already attached to another orchestration run".into());
        }
    }
    let extra_roots = resolve_additional_roots(additional_roots)?;
    let worker_root = match cwd {
        Some(value) => {
            let expanded = crate::fs::expand_home(&value);
            validate_worker_workspace(&lead.root, &expanded, &extra_roots)?
        }
        None => lead.root.clone(),
    };
    let mut allowed_roots = vec![worker_root];
    allowed_roots.extend(extra_roots);
    let scratch = match inner.scratch.get(&session_id) {
        Some(path) if path.is_dir() => path.clone(),
        _ => create_worker_scratch()?,
    };
    inner.workers.insert(session_id.clone(), lead_id);
    inner
        .worker_roots
        .insert(session_id.clone(), allowed_roots);
    inner.app_grants.remove(&session_id);
    inner.scratch.insert(session_id, scratch.clone());
    Ok(scratch.to_string_lossy().into_owned())
}

fn create_worker_scratch() -> Result<PathBuf, String> {
    let path = std::env::temp_dir().join(format!("vibegrid-worker-{}", uuid::Uuid::new_v4()));
    let builder = std::fs::DirBuilder::new();
    #[cfg(unix)]
    let builder = {
        use std::os::unix::fs::DirBuilderExt;
        let mut builder = builder;
        builder.mode(0o700);
        builder
    };
    builder.create(&path).map_err(|e| e.to_string())?;
    std::fs::canonicalize(path).map_err(|e| e.to_string())
}

fn configure_worker_scratch(cmd: &mut Command, path: &Path) {
    // Native temp-file helpers and shell mktemp use the same private scope
    // that is named in the worker's assignment prompt.
    cmd.env("TMPDIR", path).env("TMP", path).env("TEMP", path);
}

#[tauri::command]
pub fn control_authorize_turn(
    window: Window,
    host: State<'_, ControlHost>,
    session_id: String,
    cwd: String,
    app_access: bool,
) -> Result<(), String> {
    let workdir = crate::fs::expand_home(&cwd);
    reject_parent_dir(&workdir, "Working directory")?;
    let cwd_path = std::fs::canonicalize(&workdir)
        .map_err(|e| format!("Working directory {}: {e}", workdir.display()))?;
    if !cwd_path.is_dir() {
        return Err(format!(
            "Working directory {} is not a directory",
            cwd_path.display()
        ));
    }
    let mut inner = host
        .inner
        .lock()
        .map_err(|_| "Control service unavailable")?;
    authorize_turn_inner(
        &mut inner,
        window.label(),
        &session_id,
        &cwd_path,
        app_access,
    )
}

#[tauri::command]
pub fn control_turn_finished(host: State<'_, ControlHost>, session_id: String) {
    if let Ok(mut inner) = host.inner.lock() {
        inner.active.remove(&session_id);
    }
}

pub fn window_closed(app: &AppHandle, label: &str) {
    let host = app.state::<ControlHost>();
    let ids = {
        let Ok(inner) = host.inner.lock() else { return };
        inner.window_sessions(label)
    };
    for id in &ids {
        let _ = crate::harness::harness_kill(app.state(), id.clone());
    }
    if let Ok(mut inner) = host.inner.lock() {
        inner.close_window(label);
    };
}

pub fn configure_child(app: &AppHandle, session_id: &str, cmd: &mut Command) {
    cmd.env_remove("VIBEGRID_CONTROL_ENDPOINT")
        .env_remove("VIBEGRID_CONTROL_TOKEN")
        .env_remove("VIBEGRID_APP_ENDPOINT")
        .env_remove("VIBEGRID_APP_TOKEN");
    let Some(host) = app.try_state::<ControlHost>() else {
        return;
    };
    if let Ok(inner) = host.inner.lock() {
        if let Some(grant) = inner.grants.get(session_id) {
            cmd.env("VIBEGRID_CONTROL_ENDPOINT", &host.endpoint)
                .env("VIBEGRID_CONTROL_TOKEN", &grant.token);
        }
        if let Some(grant) = inner.app_grants.get(session_id) {
            cmd.env("VIBEGRID_APP_ENDPOINT", &host.endpoint)
                .env("VIBEGRID_APP_TOKEN", &grant.token);
        }
        if let Some(scratch) = inner.scratch.get(session_id) {
            configure_worker_scratch(cmd, scratch);
        }
    };
}

#[tauri::command]
pub fn app_cli_path() -> Result<String, String> {
    std::env::current_exe()
        .map(|path| path.to_string_lossy().into_owned())
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn control_reply(
    window: Window,
    host: State<'_, ControlHost>,
    id: String,
    response: Value,
) -> Result<(), String> {
    let mut inner = host
        .inner
        .lock()
        .map_err(|_| "Control service unavailable")?;
    if inner
        .pending
        .get(&id)
        .is_some_and(|p| p.window == window.label())
    {
        if let Some(pending) = inner.pending.remove(&id) {
            let _ = pending.reply.send(response);
        }
    }
    Ok(())
}

#[tauri::command]
pub fn control_save(
    store: State<'_, crate::session_store::SessionStore>,
    lead_id: String,
    state: String,
) -> Result<(), String> {
    if state.len() > 8_000_000 {
        return Err("Orchestration history is too large".into());
    }
    let run: Value = serde_json::from_str(&state).map_err(|_| "Invalid run state")?;
    let conn = store.lock_conn()?;
    crate::session_store::save_orchestration(&conn, &lead_id, &run).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn control_load(
    store: State<'_, crate::session_store::SessionStore>,
    lead_id: String,
) -> Result<Option<String>, String> {
    use rusqlite::OptionalExtension;
    store
        .lock_conn()?
        .query_row(
            "SELECT state FROM orchestration_runs WHERE lead_id=?1",
            [lead_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())
}

fn resolve_scope(root: &Path, value: &str) -> Result<String, String> {
    let path = Path::new(value);
    if value.is_empty()
        || path.is_absolute()
        || path
            .components()
            .any(|c| matches!(c, Component::ParentDir | Component::Prefix(_)))
    {
        return Err("Write scopes must be project-relative paths without '..'".into());
    }
    let root = std::fs::canonicalize(root).map_err(|e| e.to_string())?;
    let mut existing = root.join(path);
    let mut missing = Vec::new();
    while !existing.exists() {
        missing.push(existing.file_name().ok_or("Invalid scope")?.to_os_string());
        if !existing.pop() {
            return Err("Invalid scope".into());
        }
    }
    existing = std::fs::canonicalize(existing).map_err(|e| e.to_string())?;
    if !existing.starts_with(&root) {
        return Err("Write scope points outside the project".into());
    }
    for part in missing.into_iter().rev() {
        existing.push(part);
    }
    Ok(comparison_path(&existing))
}

/// Resolve reported writes as well as scopes: aliases and symlinks must not
/// turn a private scratch directory into an exemption for another worker's files.
/// When `root` is given the resolved path must stay inside that workspace root
/// or one of the explicitly configured `additionalRoots`.
#[tauri::command]
pub fn control_write_path(
    path: String,
    root: Option<String>,
    additional_roots: Option<Vec<String>>,
) -> Result<String, String> {
    let resolved =
        resolve_write_path_in_roots(&path, root.as_deref(), additional_roots.as_deref())?;
    Ok(resolved.to_string_lossy().replace('\\', "/"))
}

#[tauri::command]
pub fn control_scopes(cwd: String, files: Vec<String>) -> Result<Vec<String>, String> {
    if files.len() > 64 {
        return Err("At most 64 write scopes per task".into());
    }
    let root = validate_workspace_root(&crate::fs::expand_home(&cwd))?;
    files
        .iter()
        .map(|file| {
            resolve_scope(&root, file)
                .map_err(|error| format!("Invalid write scope \"{file}\": {error}"))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn app_tokens_are_bound_to_active_turns_and_cannot_control_orchestration() {
        let mut inner = Inner::default();
        inner.app_grants.insert(
            "ordinary".into(),
            Grant {
                window: "main".into(),
                session: "ordinary".into(),
                cwd: "/repo".into(),
                root: PathBuf::from("/repo"),
                extra_roots: Vec::new(),
                token: "app-token".into(),
            },
        );
        assert!(matches!(
            request_grant(&inner, "app", "app-token"),
            Err(error) if error == APP_TURN_INACTIVE
        ));
        inner.active.insert(
            "ordinary".into(),
            ActiveTurn {
                window: "main".into(),
                cwd: "/repo".into(),
                app_allowed: true,
            },
        );
        assert!(request_grant(&inner, "app", "app-token").is_ok());
        assert!(request_grant(&inner, "control", "app-token").is_err());
        inner.active.get_mut("ordinary").unwrap().app_allowed = false;
        assert!(request_grant(&inner, "app", "app-token").is_err());
        inner.active.remove("ordinary");
        assert!(request_grant(&inner, "app", "app-token").is_err());
    }
    #[test]
    fn app_token_survives_normal_turns_but_only_works_when_opted_in() {
        let mut inner = Inner::default();
        assert!(inner.prepare_app_grant("ordinary", "main", "/repo", Path::new("/repo"), &[]));
        let token = inner.app_grants["ordinary"].token.clone();
        inner.active.insert(
            "ordinary".into(),
            ActiveTurn {
                window: "main".into(),
                cwd: "/repo".into(),
                app_allowed: false,
            },
        );
        assert!(request_grant(&inner, "app", &token).is_err());
        assert!(inner.prepare_app_grant("ordinary", "main", "/repo", Path::new("/repo"), &[]));
        assert_eq!(inner.app_grants["ordinary"].token, token);
        inner.grants.insert(
            "ordinary".into(),
            Grant {
                window: "main".into(),
                session: "ordinary".into(),
                cwd: "/repo".into(),
                root: PathBuf::from("/repo"),
                extra_roots: Vec::new(),
                token: "control-token".into(),
            },
        );
        assert!(!inner.prepare_app_grant("ordinary", "main", "/repo", Path::new("/repo"), &[]));
        inner.active.get_mut("ordinary").unwrap().app_allowed = true;
        assert!(request_grant(&inner, "app", &token).is_err());
        inner.grants.remove("ordinary");
        assert!(inner.prepare_app_grant("ordinary", "main", "/repo", Path::new("/repo"), &[]));
        assert_eq!(inner.app_grants["ordinary"].token, token);
        inner.active.get_mut("ordinary").unwrap().app_allowed = true;
        assert!(request_grant(&inner, "app", &token).is_ok());
        inner.active.remove("ordinary");
        assert!(request_grant(&inner, "app", &token).is_err());
    }
    #[cfg(not(windows))]
    #[test]
    fn comparison_keys_preserve_posix_case() {
        assert_eq!(comparison_path(Path::new("/tmp/Foo")), "/tmp/Foo");
        assert_ne!(
            comparison_path(Path::new("/tmp/Foo")),
            comparison_path(Path::new("/tmp/foo"))
        );
    }

    #[test]
    fn workers_get_distinct_private_scratch_and_matching_temp_environment() {
        let first = create_worker_scratch().unwrap();
        let second = create_worker_scratch().unwrap();
        assert_ne!(first, second);
        assert!(first.is_absolute());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&first).unwrap().permissions().mode() & 0o777,
                0o700
            );
        }
        let mut cmd = Command::new("unused");
        configure_worker_scratch(&mut cmd, &first);
        for key in ["TMPDIR", "TMP", "TEMP"] {
            assert!(cmd
                .get_envs()
                .any(|(name, value)| name == key && value == Some(first.as_os_str())));
        }
        let new_file = first.join("new/helper.py");
        assert_eq!(
            control_write_path(new_file.to_string_lossy().into_owned(), None, None).unwrap(),
            new_file.to_string_lossy().replace('\\', "/")
        );
        assert!(control_write_path("relative.py".into(), None, None).is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&second, first.join("escape")).unwrap();
            let resolved = control_write_path(
                first
                    .join("escape/helper.py")
                    .to_string_lossy()
                    .into_owned(),
                None,
                None,
            )
            .unwrap();
            assert_eq!(resolved, second.join("helper.py").to_string_lossy());
            std::os::unix::fs::symlink(first.join("missing"), first.join("dangling")).unwrap();
            assert!(control_write_path(
                first
                    .join("dangling/helper.py")
                    .to_string_lossy()
                    .into_owned(),
                None,
                None,
            )
            .is_err());
        }
        std::fs::remove_dir_all(first).unwrap();
        std::fs::remove_dir_all(second).unwrap();
    }

    #[test]
    fn closing_a_window_releases_ordinary_turns_and_owned_orchestration() {
        let mut inner = Inner::default();
        for (id, window) in [
            ("ordinary", "closing"),
            ("lead", "closing"),
            ("other", "open"),
        ] {
            inner.active.insert(
                id.into(),
                ActiveTurn {
                    window: window.into(),
                    cwd: format!("/{id}"),
                    app_allowed: false,
                },
            );
        }
        for (id, window) in [("lead", "closing"), ("other", "open")] {
            inner.grants.insert(
                id.into(),
                Grant {
                    window: window.into(),
                    session: id.into(),
                    cwd: format!("/{id}"),
                    root: PathBuf::from(format!("/{id}")),
                    extra_roots: Vec::new(),
                    token: id.into(),
                },
            );
        }
        inner.workers.insert("worker".into(), "lead".into());
        inner.workers.insert("other-worker".into(), "other".into());
        let (reply, response) = mpsc::channel();
        inner.pending.insert(
            "pending".into(),
            Pending {
                window: "closing".into(),
                reply,
            },
        );
        let (reply, other_response) = mpsc::channel();
        inner.pending.insert(
            "other-pending".into(),
            Pending {
                window: "open".into(),
                reply,
            },
        );

        assert_eq!(
            inner.close_window("closing"),
            ["lead", "ordinary", "worker"]
        );
        assert_eq!(inner.active.len(), 1);
        assert_eq!(inner.active["other"].window, "open");
        assert_eq!(inner.grants.len(), 1);
        assert!(inner.grants.contains_key("other"));
        assert_eq!(inner.workers.len(), 1);
        assert_eq!(inner.workers["other-worker"], "other");
        assert_eq!(response.try_recv().unwrap()["ok"], false);
        assert!(other_response.try_recv().is_err());
        assert!(inner.pending.contains_key("other-pending"));
        assert!(inner.close_window("closing").is_empty());
    }

    #[test]
    fn scopes_reject_escape_and_resolve_new_files() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(&root).unwrap();
        assert!(resolve_scope(&root, "../escape").is_err());
        assert!(resolve_scope(&root, "/absolute").is_err());
        assert!(control_scopes(
            root.to_string_lossy().into_owned(),
            vec!["../escape".into()]
        )
        .unwrap_err()
        .contains("Invalid write scope \"../escape\""));
        assert!(resolve_scope(&root, "src/new.ts")
            .unwrap()
            .ends_with("/src/new.ts"));
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(std::env::temp_dir(), root.join("outside")).unwrap();
            assert!(resolve_scope(&root, "outside/file").is_err());
        }
        std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn checkout_reservations_include_nested_folders() {
        assert!(paths_overlap("/repo", "/repo/src"));
        assert!(paths_overlap("/repo/src", "/repo"));
        assert!(!paths_overlap("/repo", "/repo2"));
    }

    fn git_ok(dir: &Path, args: &[&str]) -> String {
        let output = Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(args)
            .env("GIT_TERMINAL_PROMPT", "0")
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "git {:?}: {}",
            args,
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8_lossy(&output.stdout).into_owned()
    }

    fn git_fixture() -> (PathBuf, PathBuf) {
        let base = std::env::temp_dir().join(format!("vibegrid-control-test-{}", uuid::Uuid::new_v4()));
        let root = base.join("repo");
        std::fs::create_dir_all(&root).unwrap();
        git_ok(&root, &["init", "-b", "main"]);
        git_ok(
            &root,
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.com",
                "commit",
                "--allow-empty",
                "-m",
                "initial",
            ],
        );
        (base, root)
    }

    #[test]
    fn write_paths_and_scopes_stay_inside_the_allowed_root() {
        let base = std::env::temp_dir().join(format!("vibegrid-control-paths-{}", uuid::Uuid::new_v4()));
        let root = base.join("repo");
        let outside = base.join("outside");
        let scratch = base.join("scratch");
        for dir in [&root, &outside, &scratch] {
            std::fs::create_dir_all(dir).unwrap();
        }
        std::fs::write(root.join("inside.txt"), "ok").unwrap();
        std::fs::write(outside.join("secret.txt"), "no").unwrap();
        let root_str = root.to_string_lossy().into_owned();
        let inside = root.join("src/new.ts");
        assert_eq!(
            resolve_write_path_in_roots(&inside.to_string_lossy(), Some(&root_str), None).unwrap(),
            root.canonicalize().unwrap().join("src/new.ts")
        );
        // Traversal is rejected even when it would resolve back inside.
        let traversal = format!("{root_str}/../outside/secret.txt");
        assert!(resolve_write_path_in_roots(&traversal, Some(&root_str), None)
            .unwrap_err()
            .contains(".."));
        // Absolute paths outside the root are rejected.
        let outside_file = outside.join("secret.txt");
        assert!(
            resolve_write_path_in_roots(&outside_file.to_string_lossy(), Some(&root_str), None)
                .unwrap_err()
                .contains("outside the allowed workspace root")
        );
        // Explicitly configured additional folders are allowed, others are not.
        let scratch_file = scratch.join("helper.py");
        assert!(
            resolve_write_path_in_roots(&scratch_file.to_string_lossy(), Some(&root_str), None)
                .is_err()
        );
        let extras = vec![scratch.to_string_lossy().into_owned()];
        assert!(resolve_write_path_in_roots(
            &scratch_file.to_string_lossy(),
            Some(&root_str),
            Some(&extras)
        )
        .is_ok());
        // Symlink escapes are resolved and rejected.
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&outside, root.join("link")).unwrap();
            let escaped = root.join("link/secret.txt");
            assert!(resolve_write_path_in_roots(
                &escaped.to_string_lossy(),
                Some(&root_str),
                None
            )
            .unwrap_err()
            .contains("outside the allowed workspace root"));
            assert!(resolve_scope(&root, "link/secret.txt").is_err());
        }
        // Workspace roots reject traversal and non-root paths.
        assert!(validate_workspace_root(&root.join("..").join("repo")).is_err());
        assert!(validate_workspace_root(&root.join("missing")).is_err());
        std::fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn workers_are_confined_to_the_project_or_assigned_managed_worktree() {
        let (base, root) = git_fixture();
        std::fs::create_dir_all(root.join("src")).unwrap();
        let managed = base.join("repo-worktrees");
        std::fs::create_dir_all(&managed).unwrap();
        let tree_a = managed.join("a");
        let tree_b = managed.join("b");
        let external = base.join("external");
        let tree_a_str = tree_a.to_string_lossy().into_owned();
        let tree_b_str = tree_b.to_string_lossy().into_owned();
        let external_str = external.to_string_lossy().into_owned();
        git_ok(
            &root,
            &["worktree", "add", "-b", "feature/a", "--", &tree_a_str],
        );
        git_ok(
            &root,
            &["worktree", "add", "-b", "feature/b", "--", &tree_b_str],
        );
        git_ok(
            &root,
            &["worktree", "add", "-b", "feature/external", "--", &external_str],
        );

        // Only the project root or a registered worktree may be an orchestration root.
        assert_eq!(validate_workspace_root(&root).unwrap(), root.canonicalize().unwrap());
        assert_eq!(
            validate_workspace_root(&tree_a).unwrap(),
            tree_a.canonicalize().unwrap()
        );
        assert!(validate_workspace_root(&root.join("src"))
            .unwrap_err()
            .contains("project root or a registered worktree"));
        assert!(validate_workspace_root(&external)
            .unwrap_err()
            .contains("project root or a registered worktree"));

        // Workers may use the lead checkout or a managed worktree, never an
        // external worktree, another repo, or a symlink escape.
        let tree_a_canonical = tree_a.canonicalize().unwrap();
        let tree_b_canonical = tree_b.canonicalize().unwrap();
        assert_eq!(
            validate_worker_workspace(&root, &tree_a, &[]).unwrap(),
            tree_a_canonical
        );
        assert!(validate_worker_workspace(&root, &external, &[])
            .unwrap_err()
            .contains("outside the orchestration workspace"));
        #[cfg(unix)]
        {
            let escape_target = base.join("escape-target");
            std::fs::create_dir_all(&escape_target).unwrap();
            let link = base.join("escape-link");
            std::os::unix::fs::symlink(&escape_target, &link).unwrap();
            assert!(validate_worker_workspace(&root, &link, &[])
                .unwrap_err()
                .contains("outside the orchestration workspace"));
            std::os::unix::fs::symlink(&tree_a, base.join("alias")).unwrap();
            assert_eq!(
                validate_worker_workspace(&root, &base.join("alias"), &[]).unwrap(),
                tree_a_canonical
            );
        }

        let root_canonical = root.canonicalize().unwrap();
        let external_canonical = external.canonicalize().unwrap();
        let mut inner = Inner::default();
        let root_key = comparison_path(&root_canonical);
        inner.grants.insert(
            "lead".into(),
            Grant {
                window: "main".into(),
                session: "lead".into(),
                cwd: root_key.clone(),
                root: root_canonical.clone(),
                extra_roots: Vec::new(),
                token: "lead-token".into(),
            },
        );
        inner.workers.insert("worker-a".into(), "lead".into());
        inner
            .worker_roots
            .insert("worker-a".into(), vec![tree_a_canonical.clone()]);
        inner.workers.insert("worker-b".into(), "lead".into());
        inner
            .worker_roots
            .insert("worker-b".into(), vec![tree_b_canonical.clone()]);

        // Lead stays inside its checkout; workers stay in their assigned worktree.
        authorize_turn_inner(&mut inner, "main", "lead", &root_canonical, false).unwrap();
        authorize_turn_inner(&mut inner, "main", "worker-a", &tree_a_canonical, false).unwrap();
        authorize_turn_inner(&mut inner, "main", "worker-b", &tree_b_canonical, false).unwrap();
        let cross = authorize_turn_inner(&mut inner, "main", "worker-a", &tree_b_canonical, false)
            .unwrap_err();
        assert!(cross.contains("assigned workspace"), "{cross}");
        let shared = authorize_turn_inner(&mut inner, "main", "worker-a", &root_canonical, false)
            .unwrap_err();
        assert!(shared.contains("assigned workspace"), "{shared}");
        let lead_escape =
            authorize_turn_inner(&mut inner, "main", "lead", &external_canonical, false)
                .unwrap_err();
        assert!(lead_escape.contains("outside this orchestration workspace"), "{lead_escape}");

        // Ordinary sessions cannot start inside the controlled checkout or
        // any managed worktree of that project.
        let controlled_root =
            authorize_turn_inner(&mut inner, "main", "ordinary", &root_canonical, false)
                .unwrap_err();
        assert!(controlled_root.contains("controlled by an orchestrator"), "{controlled_root}");
        let controlled_tree =
            authorize_turn_inner(&mut inner, "main", "ordinary", &tree_b_canonical, false)
                .unwrap_err();
        assert!(controlled_tree.contains("controlled by an orchestrator"), "{controlled_tree}");
        authorize_turn_inner(&mut inner, "main", "ordinary", &external_canonical, false).unwrap();
        assert!(inner.active.contains_key("ordinary"));
        assert!(!inner.active["worker-a"].app_allowed);

        // Other windows cannot drive this run's lead or workers.
        let other_window =
            authorize_turn_inner(&mut inner, "other", "lead", &root_canonical, false)
                .unwrap_err();
        assert!(other_window.contains("controlled by an orchestrator"), "{other_window}");

        std::fs::remove_dir_all(&base).unwrap();
    }
}
