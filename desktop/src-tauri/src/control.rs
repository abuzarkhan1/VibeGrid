use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::sync::{mpsc, Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State, Window};

use crate::control_cli::{
    exit_code_for_code, CODE_FORBIDDEN, CODE_RUN_ERROR, CODE_TIMEOUT, CODE_UNAUTHORIZED,
    CODE_VALIDATION,
};
use crate::fs::canonical_path;

const APP_TURN_INACTIVE: &str = "VibeGrid app access is inactive. Use /operator once in this thread to enable it, then call the CLI during an active agent turn. Retrying this request now will not enable access.";
const TEAMMATE_TURN_INACTIVE: &str = "Crew teammate CLI access is active only during an active agent turn in this teammate chat. Retrying this request now will not enable access.";
const DEFAULT_HEADLESS_TIMEOUT_SECS: u64 = 3600;
const MAX_HEADLESS_TIMEOUT_SECS: u64 = 86_400;
const CONTROL_REPLY_TIMEOUT: Duration = Duration::from_secs(35);
const MAX_CONTROL_CONNECTIONS: usize = 64;

#[derive(Clone)]
struct Grant {
    window: String,
    session: String,
    cwd: String,
    root: PathBuf,
    extra_roots: Vec<PathBuf>,
    token: String,
}

#[derive(Clone, Debug)]
struct HeadlessGrant {
    run_id: String,
    workspace: PathBuf,
    extra_roots: Vec<PathBuf>,
    actions: Vec<String>,
    token: String,
    host: Option<String>,
    attached: bool,
    created_at: Instant,
    expires_at: Instant,
}

impl HeadlessGrant {
    fn is_expired(&self, now: Instant) -> bool {
        now >= self.expires_at
    }
    fn remaining_seconds(&self, now: Instant) -> u64 {
        let remaining = self.expires_at.saturating_duration_since(now);
        let millis = remaining.as_millis();
        if millis == 0 {
            0
        } else {
            millis.div_ceil(1000) as u64
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HeadlessGrantInfo {
    pub run_id: String,
    pub namespace: String,
    pub endpoint: String,
    pub token: String,
    pub workspace_root: String,
    pub additional_roots: Vec<String>,
    pub actions: Vec<String>,
    pub timeout_seconds: u64,
    pub expires_in_seconds: u64,
    pub attached: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HeadlessStatus {
    pub run_id: String,
    pub workspace_root: String,
    pub additional_roots: Vec<String>,
    pub actions: Vec<String>,
    pub attached: bool,
    pub workers: Vec<String>,
    pub remaining_seconds: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HeadlessRevoke {
    pub run_id: String,
    pub revoked: bool,
    pub released_sessions: Vec<String>,
}

#[derive(Debug, Clone)]
struct ControlError {
    message: String,
    code: &'static str,
    retryable: Option<bool>,
}

impl ControlError {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            code,
            retryable: None,
        }
    }
    fn unauthorized(message: impl Into<String>) -> Self {
        Self::new(CODE_UNAUTHORIZED, message).with_retryable(false)
    }
    fn forbidden(message: impl Into<String>) -> Self {
        Self::new(CODE_FORBIDDEN, message).with_retryable(false)
    }
    fn validation(message: impl Into<String>) -> Self {
        Self::new(CODE_VALIDATION, message).with_retryable(false)
    }
    fn timeout(message: impl Into<String>) -> Self {
        Self::new(CODE_TIMEOUT, message)
    }
    fn run_error(message: impl Into<String>) -> Self {
        Self::new(CODE_RUN_ERROR, message)
    }
    fn with_retryable(mut self, retryable: bool) -> Self {
        self.retryable = Some(retryable);
        self
    }
    fn exit_code(&self) -> i32 {
        exit_code_for_code(self.code)
    }
    fn into_response(self) -> Value {
        let mut response = json!({
            "ok": false,
            "error": self.message,
            "code": self.code,
            "exitCode": self.exit_code(),
        });
        if let Some(retryable) = self.retryable {
            response["retryable"] = json!(retryable);
        }
        response
    }
}

fn headless_window(run_id: &str) -> String {
    format!("headless:{run_id}")
}

fn grant_boundaries(grant: &Grant) -> Vec<String> {
    let mut roots = vec![grant.root.clone()];
    if let Some(managed) = crate::worktrees::managed_root_for_checkout(&grant.root) {
        roots.push(managed);
    }
    roots.extend(grant.extra_roots.iter().cloned());
    roots.iter().map(|path| comparison_path(path)).collect()
}

fn headless_boundaries(grant: &HeadlessGrant) -> Vec<String> {
    let mut roots = vec![grant.workspace.clone()];
    if let Some(managed) = crate::worktrees::managed_root_for_checkout(&grant.workspace) {
        roots.push(managed);
    }
    roots.extend(grant.extra_roots.iter().cloned());
    roots.iter().map(|path| comparison_path(path)).collect()
}

struct Pending {
    window: String,
    reply_window: String,
    reply: mpsc::Sender<Value>,
}
struct ActiveTurn {
    window: String,
    cwd: String,
    app_allowed: bool,
}
#[derive(Default)]
pub(crate) struct Inner {
    grants: HashMap<String, Grant>,
    app_grants: HashMap<String, Grant>,
    teammate_app_sessions: HashSet<String>,
    headless: HashMap<String, HeadlessGrant>,
    pending: HashMap<String, Pending>,
    workers: HashMap<String, String>,
    worker_roots: HashMap<String, Vec<PathBuf>>,
    scratch: HashMap<String, PathBuf>,
    active: HashMap<String, ActiveTurn>,
    headless_sweep_running: bool,
}
impl Inner {
    fn prune_expired_headless(&mut self, now: Instant) -> Vec<String> {
        let expired: Vec<String> = self
            .headless
            .iter()
            .filter(|(_, grant)| grant.is_expired(now))
            .map(|(id, _)| id.clone())
            .collect();
        let mut released = Vec::new();
        for run_id in expired {
            released.extend(self.close_headless(&run_id));
        }
        released
    }

    fn close_headless(&mut self, run_id: &str) -> Vec<String> {
        let mut workers: Vec<String> = self
            .workers
            .iter()
            .filter(|(_, lead)| lead.as_str() == run_id)
            .map(|(id, _)| id.clone())
            .collect();
        workers.sort();
        self.headless.remove(run_id);
        self.workers.retain(|_, lead| lead != run_id);
        self.worker_roots.retain(|id, _| !workers.contains(id));
        self.scratch.retain(|id, _| !workers.contains(id));
        self.active.retain(|id, _| !workers.contains(id));
        let pending_key = headless_window(run_id);
        let revoked = ControlError::unauthorized("VibeGrid headless run was revoked or expired")
            .with_retryable(false)
            .into_response();
        self.pending.retain(|_, pending| {
            if pending.window != pending_key {
                return true;
            }
            let _ = pending.reply.send(revoked.clone());
            false
        });
        workers
    }

    fn headless_workers(&self, run_id: &str) -> Vec<String> {
        let mut workers: Vec<String> = self
            .workers
            .iter()
            .filter(|(_, lead)| lead.as_str() == run_id)
            .map(|(id, _)| id.clone())
            .collect();
        workers.sort();
        workers
    }

    #[cfg(test)]
    pub(crate) fn reply(&mut self, id: &str, response: Value) -> bool {
        if let Some(pending) = self.pending.remove(id) {
            let _ = pending.reply.send(response);
            true
        } else {
            false
        }
    }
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
        let mut ids = self.window_sessions(label);
        let attached: Vec<String> = self
            .headless
            .iter()
            .filter(|(_, grant)| grant.host.as_deref() == Some(label))
            .map(|(id, _)| id.clone())
            .collect();
        for run_id in attached {
            ids.extend(self.close_headless(&run_id));
        }
        ids.sort();
        ids.dedup();
        self.grants.retain(|id, _| !ids.contains(id));
        self.app_grants.retain(|id, _| !ids.contains(id));
        self.teammate_app_sessions.retain(|id| !ids.contains(id));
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
    headless_wake: Arc<Condvar>,
}

fn ensure_headless_sweep(
    inner: &mut Inner,
    app: &AppHandle,
    shared: &Arc<Mutex<Inner>>,
    wake: &Arc<Condvar>,
) {
    if inner.headless_sweep_running {
        wake.notify_one();
        return;
    }
    inner.headless_sweep_running = true;
    let sweep_app = app.clone();
    let sweep_inner = shared.clone();
    let sweep_wake = wake.clone();
    let spawned = std::thread::Builder::new()
        .name("control-headless-sweep".into())
        .spawn(move || loop {
            let (released, next_wait) = {
                let Ok(mut guard) = sweep_inner.lock() else {
                    return;
                };
                let now = Instant::now();
                let released = guard.prune_expired_headless(now);
                if guard.headless.is_empty() {
                    guard.headless_sweep_running = false;
                    (released, None)
                } else {
                    let wait = guard
                        .headless
                        .values()
                        .map(|grant| grant.expires_at.saturating_duration_since(now))
                        .min()
                        .unwrap_or(Duration::from_secs(15))
                        .min(Duration::from_secs(15));
                    (released, Some(wait))
                }
            };
            for id in released {
                let _ = crate::harness::harness_kill(sweep_app.state(), id);
            }
            let Some(wait) = next_wait else {
                return;
            };
            let Ok(guard) = sweep_inner.lock() else {
                return;
            };
            if guard.headless.is_empty() {
                continue;
            }
            let _ = sweep_wake.wait_timeout(guard, wait);
        });
    if spawned.is_err() {
        inner.headless_sweep_running = false;
    }
}

fn paths_overlap(a: &str, b: &str) -> bool {
    a == b || a.starts_with(&format!("{b}/")) || b.starts_with(&format!("{a}/"))
}

fn comparison_path(path: &Path) -> String {
    let value = path.to_string_lossy().replace('\\', "/");
    let value = if cfg!(windows) {
        if let Some(rest) = value.strip_prefix("//?/UNC/") {
            format!("//{rest}")
        } else if let Some(rest) = value.strip_prefix("//?/") {
            rest.to_string()
        } else {
            value
        }
    } else {
        value
    };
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
    let canonical =
        canonical_path(value).map_err(|error| format!("{label} {}: {error}", value.display()))?;
    if !canonical.is_dir() {
        return Err(format!(
            "{label} {} is not a directory",
            canonical.display()
        ));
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

fn validate_workspace_root(value: &Path) -> Result<PathBuf, String> {
    let canonical = canonical_directory(value, "Workspace path")?;
    if let Ok(trees) = crate::worktrees::list(&canonical) {
        if let Some(main) = trees.first().filter(|tree| tree.is_main) {
            let main_path =
                canonical_path(Path::new(&main.path)).unwrap_or_else(|_| PathBuf::from(&main.path));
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

fn ensure_requested_roots_allowed(
    workspace: &Path,
    allowed_extra: &[PathBuf],
    requested: Option<Vec<String>>,
) -> Result<(), String> {
    for root in resolve_additional_roots(requested)? {
        validate_worker_workspace(workspace, &root, allowed_extra).map_err(|_| {
            format!(
                "Requested additional folder {} is outside the orchestration workspace.",
                root.display()
            )
        })?;
    }
    Ok(())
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
    let mut resolved = canonical_path(existing).map_err(|e| e.to_string())?;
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
        let lead_root = match inner.grants.get(&lead_id) {
            Some(grant) if grant.window == window => Some(grant.root.clone()),
            Some(_) => None,
            None => inner
                .headless
                .get(&lead_id)
                .map(|grant| grant.workspace.clone()),
        };
        let Some(lead_root) = lead_root else {
            return Err(
                "This checkout is controlled by an orchestrator. Stop that run before starting independent work."
                    .into(),
            );
        };
        let allowed = inner
            .worker_roots
            .get(session_id)
            .cloned()
            .unwrap_or_else(|| vec![lead_root]);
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
        let allowed = lead.window == window
            && (lead.session == session_id || inner.workers.get(session_id) == Some(&lead.session));
        if !allowed {
            return Err(
                "This checkout is controlled by an orchestrator. Stop that run before starting independent work."
                    .into(),
            );
        }
    }
    let headless_controlled = inner.headless.values().any(|grant| {
        headless_boundaries(grant)
            .iter()
            .any(|root| key_within(root, &cwd_key))
    });
    if headless_controlled {
        let run_id = inner
            .headless
            .values()
            .find(|grant| {
                headless_boundaries(grant)
                    .iter()
                    .any(|root| key_within(root, &cwd_key))
            })
            .map(|grant| grant.run_id.clone());
        let allowed = run_id.as_deref().is_some_and(|run_id| {
            session_id == run_id
                || inner
                    .workers
                    .get(session_id)
                    .is_some_and(|lead| lead == run_id)
        });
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

fn authorize_turn_with_teammate(
    inner: &mut Inner,
    window: &str,
    session_id: &str,
    cwd_path: &Path,
    app_access: bool,
    teammate_turn: bool,
) -> Result<(), String> {
    authorize_turn_inner(inner, window, session_id, cwd_path, app_access)?;
    if teammate_turn {
        if !inner.app_grants.contains_key(session_id)
            || inner.grants.contains_key(session_id)
            || inner.workers.contains_key(session_id)
        {
            inner.active.remove(session_id);
            return Err(
                "This session belongs to an orchestration run and cannot hold a Crew teammate credential."
                    .into(),
            );
        }
        inner.teammate_app_sessions.insert(session_id.to_string());
    } else {
        inner.teammate_app_sessions.remove(session_id);
    }
    Ok(())
}

fn finish_turn_authorization(inner: &mut Inner, session_id: &str) {
    inner.active.remove(session_id);
    if inner.teammate_app_sessions.remove(session_id) {
        inner.app_grants.remove(session_id);
    }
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

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Event {
    pub(crate) id: String,
    pub(crate) namespace: String,
    pub(crate) session_id: String,
    pub(crate) request_id: String,
    pub(crate) action: String,
    pub(crate) input: Value,
}

#[derive(Clone, Debug)]
pub(crate) struct RoutedEvent {
    pub(crate) event: Event,
    pub(crate) window: Option<String>,
    pub(crate) headless_run_id: Option<String>,
}

pub(crate) type DispatchFn = Arc<dyn Fn(RoutedEvent) -> Result<(), String> + Send + Sync>;
pub(crate) type ReleaseFn = Arc<dyn Fn(Vec<String>) + Send + Sync>;

#[derive(Debug)]
struct Delivery {
    routed: RoutedEvent,
    pending_key: String,
}

fn tokens_equal(left: &str, right: &str) -> bool {
    let left = left.as_bytes();
    let right = right.as_bytes();
    if left.len() != right.len() {
        return false;
    }
    let mut diff = 0u8;
    for (a, b) in left.iter().zip(right.iter()) {
        diff |= a ^ b;
    }
    diff == 0
}

fn request_grant(host: &Inner, namespace: &str, token: &str) -> Result<Grant, String> {
    let grant = match namespace {
        "control" => host
            .grants
            .values()
            .find(|grant| tokens_equal(&grant.token, token)),
        "app" => host
            .app_grants
            .values()
            .find(|grant| tokens_equal(&grant.token, token)),
        _ => return Err("Unknown control namespace".into()),
    }
    .cloned()
    .ok_or("Connection revoked or unauthorized")?;
    if namespace == "app" {
        if host.grants.contains_key(&grant.session) || host.workers.contains_key(&grant.session) {
            return Err(APP_TURN_INACTIVE.into());
        }
        if host.teammate_app_sessions.contains(&grant.session) {
            let active_ok = host
                .active
                .get(&grant.session)
                .is_some_and(|turn| turn.window == grant.window);
            if !active_ok {
                return Err(TEAMMATE_TURN_INACTIVE.into());
            }
        } else if !host
            .active
            .get(&grant.session)
            .is_some_and(|turn| turn.window == grant.window && turn.app_allowed)
        {
            return Err(APP_TURN_INACTIVE.into());
        }
    }
    Ok(grant)
}

fn find_headless(host: &Inner, token: &str) -> Option<HeadlessGrant> {
    host.headless
        .values()
        .find(|grant| tokens_equal(&grant.token, token))
        .cloned()
}

fn map_grant_error(error: String) -> ControlError {
    if error == APP_TURN_INACTIVE || error == TEAMMATE_TURN_INACTIVE {
        ControlError::forbidden(error)
    } else if error == "Connection revoked or unauthorized" {
        ControlError::unauthorized(error)
    } else {
        ControlError::validation(error)
    }
}

fn window_delivery(grant: Grant, request: &Request, id: &str) -> Delivery {
    Delivery {
        routed: RoutedEvent {
            event: Event {
                id: id.to_string(),
                namespace: request.namespace.clone(),
                session_id: grant.session.clone(),
                request_id: request.request_id.clone(),
                action: request.action.clone(),
                input: request.input.clone(),
            },
            window: Some(grant.window.clone()),
            headless_run_id: None,
        },
        pending_key: grant.window,
    }
}

fn headless_delivery(
    grant: &HeadlessGrant,
    request: &Request,
    id: &str,
) -> Result<Delivery, ControlError> {
    if !crate::control_cli::ACTIONS.contains(&request.action.as_str()) {
        return Err(ControlError::forbidden(
            "Headless runs accept orchestration actions only; arbitrary commands and app actions are rejected.",
        ));
    }
    if !grant.actions.iter().any(|action| action == &request.action) {
        return Err(ControlError::forbidden(format!(
            "Action \"{}\" is not allowed for this headless run. Allowed: {}.",
            request.action,
            grant.actions.join(", ")
        )));
    }
    let host = grant.host.clone().ok_or_else(|| {
        ControlError::run_error("Headless run has no host window. Revoke it and create another.")
    })?;
    Ok(Delivery {
        routed: RoutedEvent {
            event: Event {
                id: id.to_string(),
                namespace: "control".into(),
                session_id: grant.run_id.clone(),
                request_id: request.request_id.clone(),
                action: request.action.clone(),
                input: request.input.clone(),
            },
            window: Some(host),
            headless_run_id: Some(grant.run_id.clone()),
        },
        pending_key: headless_window(&grant.run_id),
    })
}

fn resolve_delivery(host: &Inner, request: &Request, id: &str) -> Result<Delivery, ControlError> {
    match request.namespace.as_str() {
        "control" => match request_grant(host, "control", &request.token) {
            Ok(grant) => Ok(window_delivery(grant, request, id)),
            Err(error) if error == "Connection revoked or unauthorized" => {
                match find_headless(host, &request.token) {
                    Some(grant) => headless_delivery(&grant, request, id),
                    None => Err(ControlError::unauthorized(error)),
                }
            }
            Err(error) => Err(map_grant_error(error)),
        },
        "app" => {
            let grant = request_grant(host, "app", &request.token).map_err(map_grant_error)?;
            let teammate_session = host.teammate_app_sessions.contains(&grant.session);
            if crate::control_cli::is_teammate_app_action(&request.action) && !teammate_session {
                return Err(ControlError::forbidden(
                    "Crew teammate actions require an active teammate chat turn.",
                ));
            }
            let full_operator = host
                .active
                .get(&grant.session)
                .is_some_and(|turn| turn.app_allowed);
            if teammate_session
                && !full_operator
                && !crate::control_cli::is_teammate_scoped_action_allowed(&request.action)
            {
                return Err(ControlError::forbidden(format!(
                    "Action \"{}\" is outside the Crew teammate credential scope. Run it with the user's explicit /operator session instead.",
                    request.action
                )));
            }
            Ok(window_delivery(grant, request, id))
        }
        "headless" => match find_headless(host, &request.token) {
            Some(grant) => headless_delivery(&grant, request, id),
            None => Err(ControlError::unauthorized(
                "Connection revoked or unauthorized",
            )),
        },
        _ => Err(ControlError::validation("Unknown control namespace")),
    }
}

fn peer_is_loopback(addr: Option<SocketAddr>) -> bool {
    addr.is_some_and(|addr| addr.ip().is_loopback())
}

pub fn init(app: &AppHandle) -> Result<(), String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let endpoint = listener
        .local_addr()
        .map_err(|e| e.to_string())?
        .to_string();
    let inner = Arc::new(Mutex::new(Inner::default()));
    let headless_wake = Arc::new(Condvar::new());
    app.manage(ControlHost {
        endpoint,
        inner: inner.clone(),
        headless_wake,
    });
    let dispatch: DispatchFn = {
        let app = app.clone();
        Arc::new(move |routed: RoutedEvent| {
            let Some(label) = routed.window else {
                return Err("VibeGrid executor is unavailable".to_string());
            };
            app.emit_to(label.as_str(), "vibegrid-control-request", routed.event)
                .map_err(|_| "VibeGrid executor is unavailable".to_string())
        })
    };
    let release: ReleaseFn = {
        let app = app.clone();
        Arc::new(move |sessions: Vec<String>| {
            for id in sessions {
                let _ = crate::harness::harness_kill(app.state(), id);
            }
        })
    };
    let loop_inner = inner.clone();
    std::thread::spawn(move || {
        let slots: Arc<(Mutex<usize>, std::sync::Condvar)> =
            Arc::new((Mutex::new(0), std::sync::Condvar::new()));
        for stream in listener.incoming().flatten() {
            {
                let mut active = match slots.0.lock() {
                    Ok(active) => active,
                    Err(_) => return,
                };
                while *active >= MAX_CONTROL_CONNECTIONS {
                    active = match slots.1.wait(active) {
                        Ok(active) => active,
                        Err(_) => return,
                    };
                }
                *active += 1;
            }
            let inner = loop_inner.clone();
            let dispatch = dispatch.clone();
            let release = release.clone();
            let thread_slots = slots.clone();
            let spawned = std::thread::Builder::new()
                .name("control-connection".into())
                .spawn(move || {
                    serve_with(stream, &inner, &dispatch, &release, CONTROL_REPLY_TIMEOUT);
                    if let Ok(mut active) = thread_slots.0.lock() {
                        *active = active.saturating_sub(1);
                        thread_slots.1.notify_one();
                    }
                });
            if spawned.is_err() {
                if let Ok(mut active) = slots.0.lock() {
                    *active = active.saturating_sub(1);
                    slots.1.notify_one();
                }
            }
        }
    });
    Ok(())
}

fn serve_with(
    mut stream: TcpStream,
    inner: &Arc<Mutex<Inner>>,
    dispatch: &DispatchFn,
    release: &ReleaseFn,
    reply_timeout: Duration,
) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));
    let result = (|| -> Result<Value, ControlError> {
        if !peer_is_loopback(stream.peer_addr().ok()) {
            return Err(ControlError::forbidden(
                "VibeGrid control accepts loopback connections only",
            ));
        }
        let mut raw = String::new();
        BufReader::new(&mut stream)
            .take(262_145)
            .read_line(&mut raw)
            .map_err(|e| ControlError::validation(e.to_string()))?;
        if raw.len() > 262_144 {
            return Err(ControlError::validation("Request exceeds 256 KiB"));
        }
        let request: Request = serde_json::from_str(&raw)
            .map_err(|_| ControlError::validation("Invalid control request"))?;
        if !request.input.is_object()
            || request.request_id.is_empty()
            || request.request_id.len() > 128
        {
            return Err(ControlError::validation("Invalid input or request ID"));
        }
        let id = uuid::Uuid::new_v4().to_string();
        let (tx, rx) = mpsc::channel();
        let pruned: Vec<String>;
        let delivery = {
            let mut host = inner
                .lock()
                .map_err(|_| ControlError::run_error("Control service unavailable"))?;
            pruned = host.prune_expired_headless(Instant::now());
            let resolved = resolve_delivery(&host, &request, &id);
            match resolved {
                Ok(delivery) => match delivery.routed.window.clone() {
                    None => Err(ControlError::run_error("VibeGrid executor is unavailable")),
                    Some(_) if host.pending.len() >= 24 => {
                        Err(ControlError::run_error("Too many pending control requests"))
                    }
                    Some(reply_window) => {
                        host.pending.insert(
                            id.clone(),
                            Pending {
                                window: delivery.pending_key.clone(),
                                reply_window,
                                reply: tx,
                            },
                        );
                        Ok(delivery)
                    }
                },
                Err(error) => Err(error),
            }
        };
        if !pruned.is_empty() {
            release(pruned);
        }
        let delivery = delivery?;
        let delivered = dispatch(delivery.routed.clone());
        let result = if let Err(error) = delivered {
            Err(ControlError::run_error(error))
        } else {
            rx.recv_timeout(reply_timeout).map_err(|_| {
                ControlError::timeout("Control request timed out. Retry with the same request ID.")
            })
        };
        if let Ok(mut host) = inner.lock() {
            host.pending.remove(&id);
        }
        let response = result?;
        if delivery.routed.headless_run_id.is_some()
            && delivery.routed.event.action == "finish"
            && response.get("ok").and_then(Value::as_bool) == Some(true)
        {
            let released = {
                let Ok(mut host) = inner.lock() else {
                    return Ok(response);
                };
                delivery
                    .routed
                    .headless_run_id
                    .as_deref()
                    .map(|run_id| host.close_headless(run_id))
                    .unwrap_or_default()
            };
            if !released.is_empty() {
                release(released);
            }
        }
        Ok(response)
    })();
    let response = match result {
        Ok(value) => value,
        Err(error) => error.into_response(),
    };
    let _ = writeln!(stream, "{response}");
}

fn validate_headless_actions(actions: Option<Vec<String>>) -> Result<Vec<String>, String> {
    let requested = match actions {
        Some(actions) => actions,
        None => crate::control_cli::ACTIONS
            .iter()
            .map(|action| action.to_string())
            .collect(),
    };
    if requested.is_empty() {
        return Err("At least one orchestration action must be allowed".into());
    }
    if requested.len() > 32 {
        return Err("At most 32 actions can be allowed".into());
    }
    let mut allowed = Vec::new();
    for action in requested {
        if !crate::control_cli::ACTIONS.contains(&action.as_str()) {
            return Err(format!(
                "Action \"{action}\" is not an orchestration action. Allowed: {}.",
                crate::control_cli::ACTIONS.join(", ")
            ));
        }
        if !allowed.contains(&action) {
            allowed.push(action);
        }
    }
    Ok(allowed)
}

fn validate_headless_timeout(timeout_seconds: Option<u64>) -> Result<Duration, String> {
    let seconds = timeout_seconds.unwrap_or(DEFAULT_HEADLESS_TIMEOUT_SECS);
    if seconds == 0 || seconds > MAX_HEADLESS_TIMEOUT_SECS {
        return Err(format!(
            "timeoutSeconds must be 1 to {MAX_HEADLESS_TIMEOUT_SECS}"
        ));
    }
    Ok(Duration::from_secs(seconds))
}

fn validate_run_id(run_id: Option<String>) -> Result<String, String> {
    match run_id {
        None => Ok(format!("headless-{}", uuid::Uuid::new_v4().simple())),
        Some(run_id) => {
            let trimmed = run_id.trim();
            if trimmed.is_empty()
                || trimmed.len() > 128
                || !trimmed
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
            {
                return Err(
                    "runId must be 1-128 characters of letters, digits, '-', '_' or '.'".into(),
                );
            }
            Ok(trimmed.to_string())
        }
    }
}

fn new_headless_token() -> String {
    format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    )
}

#[cfg(test)]
fn create_headless_grant(
    inner: &mut Inner,
    run_id: Option<String>,
    cwd: &str,
    additional_roots: Option<Vec<String>>,
    actions: Option<Vec<String>>,
    timeout: Duration,
    now: Instant,
) -> Result<HeadlessGrant, String> {
    create_headless_grant_for(
        inner,
        run_id,
        cwd,
        additional_roots,
        actions,
        timeout,
        None,
        now,
    )
}

#[allow(clippy::too_many_arguments)]
fn create_headless_grant_for(
    inner: &mut Inner,
    run_id: Option<String>,
    cwd: &str,
    additional_roots: Option<Vec<String>>,
    actions: Option<Vec<String>>,
    timeout: Duration,
    host: Option<String>,
    now: Instant,
) -> Result<HeadlessGrant, String> {
    let run_id = validate_run_id(run_id)?;
    if inner.headless.contains_key(&run_id) {
        return Err(format!(
            "A headless run already exists for \"{run_id}\". Revoke it before starting another."
        ));
    }
    let expanded = crate::fs::expand_home(cwd);
    let workspace = validate_workspace_root(&expanded)?;
    if !workspace.is_dir() {
        return Err("Choose a project folder first".into());
    }
    let extra_roots = resolve_additional_roots(additional_roots)?;
    let actions = validate_headless_actions(actions)?;
    let grant = HeadlessGrant {
        run_id: run_id.clone(),
        workspace,
        extra_roots,
        actions,
        token: new_headless_token(),
        host,
        attached: false,
        created_at: now,
        expires_at: now + timeout,
    };
    inner.headless.insert(run_id, grant.clone());
    Ok(grant)
}

fn attach_headless_grant(
    inner: &mut Inner,
    lead_id: &str,
    window: &str,
    actions: Option<Vec<String>>,
    timeout: Duration,
    now: Instant,
) -> Result<HeadlessGrant, String> {
    let lead = inner
        .grants
        .get(lead_id)
        .filter(|grant| grant.window == window)
        .cloned()
        .ok_or("Lead connection is inactive")?;
    if inner.headless.contains_key(lead_id) {
        return Err("Headless access is already attached to this run".into());
    }
    let actions = validate_headless_actions(actions)?;
    let grant = HeadlessGrant {
        run_id: lead_id.to_string(),
        workspace: lead.root,
        extra_roots: lead.extra_roots,
        actions,
        token: new_headless_token(),
        host: Some(lead.window),
        attached: true,
        created_at: now,
        expires_at: now + timeout,
    };
    inner.headless.insert(lead_id.to_string(), grant.clone());
    Ok(grant)
}

fn attach_headless_worker_inner(
    inner: &mut Inner,
    run_id: &str,
    session_id: &str,
    cwd: Option<&str>,
    additional_roots: Option<Vec<String>>,
    now: Instant,
) -> Result<PathBuf, String> {
    let grant = match inner.headless.get(run_id) {
        Some(grant) if !grant.is_expired(now) => grant.clone(),
        Some(_) => {
            inner.close_headless(run_id);
            return Err("Headless run has expired".into());
        }
        None => return Err(format!("No headless run found for \"{run_id}\"")),
    };
    if inner.grants.contains_key(session_id) {
        return Err("A lead session cannot also be attached as a worker".into());
    }
    if let Some(existing) = inner.workers.get(session_id) {
        if existing != run_id {
            return Err("This session is already attached to another orchestration run".into());
        }
    }
    ensure_requested_roots_allowed(&grant.workspace, &grant.extra_roots, additional_roots)?;
    let allowed_extra = grant.extra_roots.clone();
    let worker_root = match cwd {
        Some(value) => {
            let expanded = crate::fs::expand_home(value);
            validate_worker_workspace(&grant.workspace, &expanded, &allowed_extra)?
        }
        None => grant.workspace.clone(),
    };
    let mut allowed_roots = vec![worker_root];
    allowed_roots.extend(allowed_extra);
    let scratch = match inner.scratch.get(session_id) {
        Some(path) if path.is_dir() => path.clone(),
        _ => create_worker_scratch()?,
    };
    inner
        .workers
        .insert(session_id.to_string(), run_id.to_string());
    inner
        .worker_roots
        .insert(session_id.to_string(), allowed_roots);
    inner.app_grants.remove(session_id);
    inner
        .scratch
        .insert(session_id.to_string(), scratch.clone());
    Ok(scratch)
}

fn headless_info(endpoint: &str, grant: &HeadlessGrant, now: Instant) -> HeadlessGrantInfo {
    HeadlessGrantInfo {
        run_id: grant.run_id.clone(),
        namespace: "headless".into(),
        endpoint: endpoint.to_string(),
        token: grant.token.clone(),
        workspace_root: grant.workspace.to_string_lossy().replace('\\', "/"),
        additional_roots: grant
            .extra_roots
            .iter()
            .map(|path| path.to_string_lossy().replace('\\', "/"))
            .collect(),
        actions: grant.actions.clone(),
        timeout_seconds: grant
            .expires_at
            .saturating_duration_since(grant.created_at)
            .as_secs(),
        expires_in_seconds: grant.remaining_seconds(now),
        attached: grant.attached,
    }
}

fn child_environment(inner: &Inner, endpoint: &str, session_id: &str) -> Vec<(String, String)> {
    let mut env = Vec::new();
    if let Some(grant) = inner.grants.get(session_id) {
        env.push(("VIBEGRID_CONTROL_ENDPOINT".into(), endpoint.to_string()));
        env.push(("VIBEGRID_CONTROL_TOKEN".into(), grant.token.clone()));
    } else if let Some(grant) = inner.headless.get(session_id) {
        env.push(("VIBEGRID_CONTROL_ENDPOINT".into(), endpoint.to_string()));
        env.push(("VIBEGRID_CONTROL_TOKEN".into(), grant.token.clone()));
    }
    if let Some(grant) = inner.app_grants.get(session_id) {
        env.push(("VIBEGRID_APP_ENDPOINT".into(), endpoint.to_string()));
        env.push(("VIBEGRID_APP_TOKEN".into(), grant.token.clone()));
    }
    if let Some(scratch) = inner.scratch.get(session_id) {
        let value = scratch.to_string_lossy().into_owned();
        for key in ["TMPDIR", "TMP", "TEMP"] {
            env.push((key.into(), value.clone()));
        }
    }
    env
}

#[tauri::command]
pub fn control_headless_create(
    window: Window,
    host: State<'_, ControlHost>,
    cwd: String,
    run_id: Option<String>,
    additional_roots: Option<Vec<String>>,
    actions: Option<Vec<String>>,
    timeout_seconds: Option<u64>,
) -> Result<HeadlessGrantInfo, String> {
    let timeout = validate_headless_timeout(timeout_seconds)?;
    let now = Instant::now();
    let mut inner = host
        .inner
        .lock()
        .map_err(|_| "Control service unavailable")?;
    let grant = create_headless_grant_for(
        &mut inner,
        run_id,
        &cwd,
        additional_roots,
        actions,
        timeout,
        Some(window.label().to_string()),
        now,
    )?;
    ensure_headless_sweep(
        &mut inner,
        window.app_handle(),
        &host.inner,
        &host.headless_wake,
    );
    Ok(headless_info(&host.endpoint, &grant, now))
}

#[tauri::command]
pub fn control_headless_attach(
    window: Window,
    host: State<'_, ControlHost>,
    lead_id: String,
    actions: Option<Vec<String>>,
    timeout_seconds: Option<u64>,
) -> Result<HeadlessGrantInfo, String> {
    let timeout = validate_headless_timeout(timeout_seconds)?;
    let now = Instant::now();
    let mut inner = host
        .inner
        .lock()
        .map_err(|_| "Control service unavailable")?;
    let grant = attach_headless_grant(&mut inner, &lead_id, window.label(), actions, timeout, now)?;
    ensure_headless_sweep(
        &mut inner,
        window.app_handle(),
        &host.inner,
        &host.headless_wake,
    );
    Ok(headless_info(&host.endpoint, &grant, now))
}

#[tauri::command]
pub fn control_headless_attach_worker(
    window: Window,
    host: State<'_, ControlHost>,
    run_id: String,
    session_id: String,
    cwd: Option<String>,
    additional_roots: Option<Vec<String>>,
) -> Result<String, String> {
    let mut inner = host
        .inner
        .lock()
        .map_err(|_| "Control service unavailable")?;
    let hosted_here = inner
        .headless
        .get(&run_id)
        .is_none_or(|grant| grant.host.as_deref() == Some(window.label()));
    if !hosted_here {
        return Err("This window does not host this headless run".into());
    }
    let scratch = attach_headless_worker_inner(
        &mut inner,
        &run_id,
        &session_id,
        cwd.as_deref(),
        additional_roots,
        Instant::now(),
    )?;
    Ok(scratch.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn control_headless_revoke(
    window: Window,
    app: AppHandle,
    host: State<'_, ControlHost>,
    run_id: String,
) -> Result<HeadlessRevoke, String> {
    let (revoked, released) = {
        let mut inner = host
            .inner
            .lock()
            .map_err(|_| "Control service unavailable")?;
        if let Some(grant) = inner.headless.get(&run_id) {
            if grant.host.as_deref() != Some(window.label()) {
                return Err("This window does not host this headless run".into());
            }
        }
        let revoked = inner.headless.contains_key(&run_id);
        let released = inner.close_headless(&run_id);
        if revoked {
            host.headless_wake.notify_one();
        }
        (revoked, released)
    };
    for id in &released {
        let _ = crate::harness::harness_kill(app.state(), id.clone());
    }
    Ok(HeadlessRevoke {
        run_id,
        revoked,
        released_sessions: released,
    })
}

#[tauri::command]
pub fn control_headless_status(
    app: AppHandle,
    host: State<'_, ControlHost>,
    run_id: Option<String>,
) -> Result<Vec<HeadlessStatus>, String> {
    let now = Instant::now();
    let (statuses, released) = {
        let mut inner = host
            .inner
            .lock()
            .map_err(|_| "Control service unavailable")?;
        let released = inner.prune_expired_headless(now);
        let mut statuses: Vec<HeadlessStatus> = inner
            .headless
            .values()
            .filter(|grant| {
                run_id
                    .as_deref()
                    .is_none_or(|requested| requested == grant.run_id)
            })
            .map(|grant| HeadlessStatus {
                run_id: grant.run_id.clone(),
                workspace_root: grant.workspace.to_string_lossy().replace('\\', "/"),
                additional_roots: grant
                    .extra_roots
                    .iter()
                    .map(|path| path.to_string_lossy().replace('\\', "/"))
                    .collect(),
                actions: grant.actions.clone(),
                attached: grant.attached,
                workers: inner.headless_workers(&grant.run_id),
                remaining_seconds: grant.remaining_seconds(now),
            })
            .collect();
        statuses.sort_by(|a, b| a.run_id.cmp(&b.run_id));
        (statuses, released)
    };
    for id in released {
        let _ = crate::harness::harness_kill(app.state(), id);
    }
    Ok(statuses)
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
    ensure_requested_roots_allowed(&lead.root, &lead.extra_roots, additional_roots)?;
    let extra_roots = lead.extra_roots.clone();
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
    inner.worker_roots.insert(session_id.clone(), allowed_roots);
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
    canonical_path(&path).map_err(|e| e.to_string())
}

#[cfg(test)]
fn configure_worker_scratch(cmd: &mut Command, path: &Path) {
    cmd.env("TMPDIR", path).env("TMP", path).env("TEMP", path);
}

#[tauri::command]
pub fn control_authorize_turn(
    window: Window,
    host: State<'_, ControlHost>,
    session_id: String,
    cwd: String,
    app_access: bool,
    teammate_turn: Option<bool>,
) -> Result<(), String> {
    let workdir = crate::fs::expand_home(&cwd);
    reject_parent_dir(&workdir, "Working directory")?;
    let cwd_path = canonical_path(&workdir)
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
    authorize_turn_with_teammate(
        &mut inner,
        window.label(),
        &session_id,
        &cwd_path,
        app_access,
        teammate_turn.unwrap_or(false),
    )
}

#[tauri::command]
pub fn control_turn_finished(host: State<'_, ControlHost>, session_id: String) {
    if let Ok(mut inner) = host.inner.lock() {
        finish_turn_authorization(&mut inner, &session_id);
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
        host.headless_wake.notify_one();
    };
}

pub fn configure_child(app: &AppHandle, session_id: &str, cmd: &mut Command) {
    scrub_inherited_credentials(cmd);
    let Some(host) = app.try_state::<ControlHost>() else {
        return;
    };
    if let Ok(inner) = host.inner.lock() {
        for (key, value) in child_environment(&inner, &host.endpoint, session_id) {
            cmd.env(key, value);
        }
    };
}

fn scrub_inherited_credentials(cmd: &mut Command) {
    for (key, _) in std::env::vars_os() {
        if let Some(name) = key.to_str() {
            if name.starts_with("VIBEGRID_HEADLESS_") {
                cmd.env_remove(&key);
            }
        }
    }
    for key in [
        "VIBEGRID_CONTROL_ENDPOINT",
        "VIBEGRID_CONTROL_TOKEN",
        "VIBEGRID_APP_ENDPOINT",
        "VIBEGRID_APP_TOKEN",
        "VIBEGRID_HEADLESS_ENDPOINT",
        "VIBEGRID_HEADLESS_TOKEN",
    ] {
        cmd.env_remove(key);
    }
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
        .is_some_and(|p| p.reply_window == window.label())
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
    let root = canonical_path(root).map_err(|e| e.to_string())?;
    let mut existing = root.join(path);
    let mut missing = Vec::new();
    while !existing.exists() {
        missing.push(existing.file_name().ok_or("Invalid scope")?.to_os_string());
        if !existing.pop() {
            return Err("Invalid scope".into());
        }
    }
    existing = canonical_path(&existing).map_err(|e| e.to_string())?;
    if !existing.starts_with(&root) {
        return Err("Write scope points outside the project".into());
    }
    for part in missing.into_iter().rev() {
        existing.push(part);
    }
    Ok(comparison_path(&existing))
}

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
pub(crate) mod test_support {
    use super::*;

    pub(crate) struct TestHost {
        pub(crate) endpoint: String,
        pub(crate) released: Arc<Mutex<Vec<String>>>,
    }

    pub(crate) fn new_inner() -> Arc<Mutex<Inner>> {
        Arc::new(Mutex::new(Inner::default()))
    }

    pub(crate) fn create_headless(
        inner: &Arc<Mutex<Inner>>,
        run_id: Option<&str>,
        cwd: &str,
        actions: Option<Vec<&str>>,
        timeout: Duration,
    ) -> Result<HeadlessGrantInfo, String> {
        let now = Instant::now();
        let mut host = inner.lock().unwrap();
        let grant = create_headless_grant_for(
            &mut host,
            run_id.map(str::to_string),
            cwd,
            None,
            actions.map(|actions| actions.into_iter().map(str::to_string).collect()),
            timeout,
            Some("main".to_string()),
            now,
        )?;
        Ok(headless_info("127.0.0.1:1", &grant, now))
    }

    pub(crate) fn attach_headless(
        inner: &Arc<Mutex<Inner>>,
        lead_id: &str,
        window: &str,
        actions: Option<Vec<&str>>,
        timeout: Duration,
    ) -> Result<HeadlessGrantInfo, String> {
        let now = Instant::now();
        let mut host = inner.lock().unwrap();
        let grant = attach_headless_grant(
            &mut host,
            lead_id,
            window,
            actions.map(|actions| actions.into_iter().map(str::to_string).collect()),
            timeout,
            now,
        )?;
        Ok(headless_info("127.0.0.1:1", &grant, now))
    }

    pub(crate) fn insert_lead(
        inner: &Arc<Mutex<Inner>>,
        session: &str,
        window: &str,
        root: &Path,
        extra_roots: Vec<PathBuf>,
        token: &str,
    ) {
        let mut host = inner.lock().unwrap();
        host.grants.insert(
            session.to_string(),
            Grant {
                window: window.to_string(),
                session: session.to_string(),
                cwd: comparison_path(root),
                root: root.to_path_buf(),
                extra_roots,
                token: token.to_string(),
            },
        );
    }

    pub(crate) fn spawn(
        inner: Arc<Mutex<Inner>>,
        reply_timeout: Duration,
        handler: impl Fn(RoutedEvent, &Arc<Mutex<Inner>>) + Send + Sync + 'static,
    ) -> TestHost {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = listener.local_addr().unwrap().to_string();
        let released = Arc::new(Mutex::new(Vec::new()));
        let handler = Arc::new(handler);
        let handler_inner = inner.clone();
        let dispatch: DispatchFn = Arc::new(move |routed| {
            handler(routed, &handler_inner);
            Ok(())
        });
        let released_for_server = released.clone();
        let release: ReleaseFn = Arc::new(move |sessions| {
            released_for_server.lock().unwrap().extend(sessions);
        });
        let server_inner = inner.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let inner = server_inner.clone();
                let dispatch = dispatch.clone();
                let release = release.clone();
                std::thread::spawn(move || {
                    serve_with(stream, &inner, &dispatch, &release, reply_timeout);
                });
            }
        });
        TestHost { endpoint, released }
    }

    pub(crate) fn close_headless(inner: &Arc<Mutex<Inner>>, run_id: &str) -> Vec<String> {
        inner.lock().unwrap().close_headless(run_id)
    }

    pub(crate) fn attach_worker(
        inner: &Arc<Mutex<Inner>>,
        run_id: &str,
        session_id: &str,
        cwd: Option<&str>,
        additional_roots: Option<Vec<String>>,
    ) -> Result<PathBuf, String> {
        let mut host = inner.lock().unwrap();
        attach_headless_worker_inner(
            &mut host,
            run_id,
            session_id,
            cwd,
            additional_roots,
            Instant::now(),
        )
    }

    pub(crate) fn counts(inner: &Arc<Mutex<Inner>>) -> (usize, usize, usize, usize, usize) {
        let host = inner.lock().unwrap();
        (
            host.headless.len(),
            host.workers.len(),
            host.worker_roots.len(),
            host.scratch.len(),
            host.pending.len(),
        )
    }

    pub(crate) fn send_raw(endpoint: &str, request: Value) -> Value {
        let address: SocketAddr = endpoint.parse().unwrap();
        let mut stream = TcpStream::connect_timeout(&address, Duration::from_secs(2)).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        stream
            .set_write_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        writeln!(stream, "{request}").unwrap();
        let mut line = String::new();
        BufReader::new(stream).read_line(&mut line).unwrap();
        serde_json::from_str(&line).unwrap()
    }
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

    fn teammate_test_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "vg-control-{tag}-{}",
            uuid::Uuid::new_v4().simple()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        canonical_path(&dir).unwrap()
    }

    fn app_req(token: &str, action: &str) -> Request {
        Request {
            token: token.to_string(),
            namespace: "app".into(),
            action: action.to_string(),
            input: json!({}),
            request_id: format!("req-{action}"),
        }
    }

    #[test]
    fn teammate_credential_authorizes_only_active_turns_and_scoped_actions() {
        let dir = teammate_test_dir("scoped");
        let mut inner = Inner::default();
        authorize_turn_with_teammate(&mut inner, "main", "mate-sess", &dir, false, true).unwrap();
        let token = inner.app_grants["mate-sess"].token.clone();
        assert!(request_grant(&inner, "app", &token).is_ok());
        let env = child_environment(&inner, "127.0.0.1:9", "mate-sess");
        assert!(env
            .iter()
            .any(|(k, v)| k == "VIBEGRID_APP_TOKEN" && v == &token));

        for action in crate::control_cli::TEAMMATE_APP_ACTIONS {
            assert!(
                resolve_delivery(&inner, &app_req(&token, action), "id-1").is_ok(),
                "expected {action} to be accepted during teammate turn"
            );
        }
        for allowed in [
            "memory.read",
            "memory.search",
            "memory.add",
            "sessions.list",
            "sessions.read",
            "sessions.send",
        ] {
            assert!(resolve_delivery(&inner, &app_req(&token, allowed), "id-2").is_ok());
        }
        for denied in [
            "sessions.start",
            "sessions.stop",
            "memory.remove",
            "soul.update",
            "habits.add",
        ] {
            let err = resolve_delivery(&inner, &app_req(&token, denied), "id-3").unwrap_err();
            assert_eq!(err.code, CODE_FORBIDDEN, "{denied} should be forbidden");
            assert_eq!(err.exit_code(), 4);
        }

        inner.active.get_mut("mate-sess").unwrap().window = "other-window".into();
        let wrong_window =
            resolve_delivery(&inner, &app_req(&token, "teammates.list"), "id-4").unwrap_err();
        assert_eq!(wrong_window.code, CODE_FORBIDDEN);
        inner.active.get_mut("mate-sess").unwrap().window = "main".into();

        finish_turn_authorization(&mut inner, "mate-sess");
        assert!(request_grant(&inner, "app", &token).is_err());
        assert!(resolve_delivery(&inner, &app_req(&token, "teammates.list"), "id-5").is_err());
        assert!(!inner.app_grants.contains_key("mate-sess"));
        assert!(!inner.teammate_app_sessions.contains("mate-sess"));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn teammate_actions_require_teammate_turn_and_window_close_cleans_up() {
        let dir = teammate_test_dir("nonmate");
        let mut inner = Inner::default();
        authorize_turn_with_teammate(&mut inner, "main", "operator-sess", &dir, true, false)
            .unwrap();
        let op_token = inner.app_grants["operator-sess"].token.clone();
        assert!(resolve_delivery(&inner, &app_req(&op_token, "memory.read"), "op-1").is_ok());
        for action in crate::control_cli::TEAMMATE_APP_ACTIONS {
            let err = resolve_delivery(&inner, &app_req(&op_token, action), "op-2").unwrap_err();
            assert_eq!(err.code, CODE_FORBIDDEN);
            assert_eq!(err.exit_code(), 4);
        }

        authorize_turn_with_teammate(&mut inner, "main", "worker-mate", &dir, true, true).unwrap();
        let worker_token = inner.app_grants["worker-mate"].token.clone();
        assert!(resolve_delivery(&inner, &app_req(&worker_token, "teammates.list"), "w-1").is_ok());
        assert!(resolve_delivery(&inner, &app_req(&worker_token, "sessions.start"), "w-2").is_ok());

        inner.close_window("main");
        assert!(inner.teammate_app_sessions.is_empty());
        assert!(!inner.app_grants.contains_key("worker-mate"));
        assert!(request_grant(&inner, "app", &worker_token).is_err());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn orchestration_owned_session_cannot_get_teammate_credential() {
        let dir = teammate_test_dir("lead");
        let mut inner = Inner::default();
        assert!(inner.prepare_app_grant("lead-1", "main", &comparison_path(&dir), &dir, &[]));
        inner.grants.insert(
            "lead-1".into(),
            Grant {
                window: "main".into(),
                session: "lead-1".into(),
                cwd: comparison_path(&dir),
                root: dir.clone(),
                extra_roots: Vec::new(),
                token: "control-token".into(),
            },
        );
        assert!(
            authorize_turn_with_teammate(&mut inner, "main", "lead-1", &dir, true, true).is_err()
        );
        assert!(!inner.teammate_app_sessions.contains("lead-1"));
        assert!(!inner.active.contains_key("lead-1"));
        std::fs::remove_dir_all(&dir).ok();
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
                reply_window: "closing".into(),
                reply,
            },
        );
        let (reply, other_response) = mpsc::channel();
        inner.pending.insert(
            "other-pending".into(),
            Pending {
                window: "open".into(),
                reply_window: "open".into(),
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
        let base =
            std::env::temp_dir().join(format!("vibegrid-control-test-{}", uuid::Uuid::new_v4()));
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
        let base =
            std::env::temp_dir().join(format!("vibegrid-control-paths-{}", uuid::Uuid::new_v4()));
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
            canonical_path(&root).unwrap().join("src/new.ts")
        );
        let traversal = format!("{root_str}/../outside/secret.txt");
        assert!(
            resolve_write_path_in_roots(&traversal, Some(&root_str), None)
                .unwrap_err()
                .contains("..")
        );
        let outside_file = outside.join("secret.txt");
        assert!(resolve_write_path_in_roots(
            &outside_file.to_string_lossy(),
            Some(&root_str),
            None
        )
        .unwrap_err()
        .contains("outside the allowed workspace root"));
        let scratch_file = scratch.join("helper.py");
        assert!(resolve_write_path_in_roots(
            &scratch_file.to_string_lossy(),
            Some(&root_str),
            None
        )
        .is_err());
        let extras = vec![scratch.to_string_lossy().into_owned()];
        assert!(resolve_write_path_in_roots(
            &scratch_file.to_string_lossy(),
            Some(&root_str),
            Some(&extras)
        )
        .is_ok());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&outside, root.join("link")).unwrap();
            let escaped = root.join("link/secret.txt");
            assert!(
                resolve_write_path_in_roots(&escaped.to_string_lossy(), Some(&root_str), None)
                    .unwrap_err()
                    .contains("outside the allowed workspace root")
            );
            assert!(resolve_scope(&root, "link/secret.txt").is_err());
        }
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
            &[
                "worktree",
                "add",
                "-b",
                "feature/external",
                "--",
                &external_str,
            ],
        );

        assert_eq!(
            validate_workspace_root(&root).unwrap(),
            canonical_path(&root).unwrap()
        );
        assert_eq!(
            validate_workspace_root(&tree_a).unwrap(),
            canonical_path(&tree_a).unwrap()
        );
        assert!(validate_workspace_root(&root.join("src"))
            .unwrap_err()
            .contains("project root or a registered worktree"));
        assert!(validate_workspace_root(&external)
            .unwrap_err()
            .contains("project root or a registered worktree"));

        let tree_a_canonical = canonical_path(&tree_a).unwrap();
        let tree_b_canonical = canonical_path(&tree_b).unwrap();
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

        let root_canonical = canonical_path(&root).unwrap();
        let external_canonical = canonical_path(&external).unwrap();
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
        assert!(
            lead_escape.contains("outside this orchestration workspace"),
            "{lead_escape}"
        );

        let controlled_root =
            authorize_turn_inner(&mut inner, "main", "ordinary", &root_canonical, false)
                .unwrap_err();
        assert!(
            controlled_root.contains("controlled by an orchestrator"),
            "{controlled_root}"
        );
        let controlled_tree =
            authorize_turn_inner(&mut inner, "main", "ordinary", &tree_b_canonical, false)
                .unwrap_err();
        assert!(
            controlled_tree.contains("controlled by an orchestrator"),
            "{controlled_tree}"
        );
        authorize_turn_inner(&mut inner, "main", "ordinary", &external_canonical, false).unwrap();
        assert!(inner.active.contains_key("ordinary"));
        assert!(!inner.active["worker-a"].app_allowed);

        let other_window =
            authorize_turn_inner(&mut inner, "other", "lead", &root_canonical, false).unwrap_err();
        assert!(
            other_window.contains("controlled by an orchestrator"),
            "{other_window}"
        );

        std::fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn headless_grants_validate_workspace_and_actions() {
        let (base, root) = git_fixture();
        std::fs::create_dir_all(root.join("src")).unwrap();
        let managed = base.join("repo-worktrees");
        std::fs::create_dir_all(&managed).unwrap();
        let tree_a = managed.join("a");
        let external = base.join("external");
        let tree_a_str = tree_a.to_string_lossy().into_owned();
        let external_str = external.to_string_lossy().into_owned();
        git_ok(
            &root,
            &["worktree", "add", "-b", "feature/a", "--", &tree_a_str],
        );
        git_ok(
            &root,
            &["worktree", "add", "-b", "feature/ext", "--", &external_str],
        );
        let extra = base.join("extra");
        std::fs::create_dir_all(&extra).unwrap();
        let missing = base.join("missing");

        let mut inner = Inner::default();
        let now = Instant::now();
        let grant = create_headless_grant(
            &mut inner,
            Some("run-1".into()),
            &root.to_string_lossy(),
            Some(vec![extra.to_string_lossy().into_owned()]),
            None,
            Duration::from_secs(60),
            now,
        )
        .unwrap();
        assert_eq!(grant.run_id, "run-1");
        assert_eq!(grant.workspace, canonical_path(&root).unwrap());
        assert_eq!(grant.extra_roots, vec![canonical_path(&extra).unwrap()]);
        assert_eq!(grant.actions.len(), 12);
        assert_eq!(grant.token.len(), 64);
        assert_eq!(grant.host, None);
        assert!(!grant.is_expired(now));
        assert!(grant.is_expired(now + Duration::from_secs(60)));
        assert_eq!(grant.remaining_seconds(now), 60);
        assert_eq!(grant.remaining_seconds(now + Duration::from_secs(60)), 0);

        let duplicate = create_headless_grant(
            &mut inner,
            Some("run-1".into()),
            &root.to_string_lossy(),
            None,
            None,
            Duration::from_secs(60),
            now,
        )
        .unwrap_err();
        assert!(duplicate.contains("already exists"), "{duplicate}");
        assert!(create_headless_grant(
            &mut inner,
            Some("bad id".into()),
            &root.to_string_lossy(),
            None,
            None,
            Duration::from_secs(60),
            now,
        )
        .is_err());
        let generated = create_headless_grant(
            &mut inner,
            None,
            &root.to_string_lossy(),
            None,
            Some(vec!["list".into(), "get".into(), "list".into()]),
            Duration::from_secs(60),
            now,
        )
        .unwrap();
        assert!(generated.run_id.starts_with("headless-"));
        assert_eq!(generated.actions, vec!["list", "get"]);

        let root_str = root.to_string_lossy().into_owned();
        let subdir = create_headless_grant(
            &mut inner,
            Some("run-sub".into()),
            &root.join("src").to_string_lossy(),
            None,
            None,
            Duration::from_secs(60),
            now,
        )
        .unwrap_err();
        assert!(
            subdir.contains("project root or a registered worktree"),
            "{subdir}"
        );
        let outside = create_headless_grant(
            &mut inner,
            Some("run-ext".into()),
            &external.to_string_lossy(),
            None,
            None,
            Duration::from_secs(60),
            now,
        )
        .unwrap_err();
        assert!(
            outside.contains("project root or a registered worktree"),
            "{outside}"
        );
        let missing_err = create_headless_grant(
            &mut inner,
            Some("run-missing".into()),
            &missing.to_string_lossy(),
            None,
            None,
            Duration::from_secs(60),
            now,
        )
        .unwrap_err();
        assert!(missing_err.contains("Workspace path"), "{missing_err}");
        assert!(create_headless_grant(
            &mut inner,
            Some("run-dots".into()),
            &format!("{root_str}/../external"),
            None,
            None,
            Duration::from_secs(60),
            now,
        )
        .is_err());
        let managed_tree = create_headless_grant(
            &mut inner,
            Some("run-tree".into()),
            &tree_a_str,
            None,
            None,
            Duration::from_secs(60),
            now,
        )
        .unwrap();
        assert_eq!(managed_tree.workspace, canonical_path(&tree_a).unwrap());

        for actions in [
            vec!["shell".to_string()],
            vec!["notes.write".to_string()],
            vec!["app.notes.read".to_string()],
            Vec::new(),
        ] {
            let error = create_headless_grant(
                &mut inner,
                Some("run-bad-action".into()),
                &root.to_string_lossy(),
                None,
                Some(actions),
                Duration::from_secs(60),
                now,
            )
            .unwrap_err();
            assert!(
                error.contains("orchestration action") || error.contains("At least one"),
                "{error}"
            );
        }
        assert!(validate_headless_timeout(Some(0)).is_err());
        assert!(validate_headless_timeout(Some(86_401)).is_err());
        assert_eq!(
            validate_headless_timeout(None).unwrap(),
            Duration::from_secs(DEFAULT_HEADLESS_TIMEOUT_SECS)
        );

        std::fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn headless_tokens_are_scoped_to_run_workspace_and_actions() {
        let base =
            std::env::temp_dir().join(format!("vibegrid-headless-scope-{}", uuid::Uuid::new_v4()));
        let root = base.join("repo");
        std::fs::create_dir_all(&root).unwrap();
        let mut inner = Inner::default();
        let now = Instant::now();
        let grant = create_headless_grant_for(
            &mut inner,
            Some("run-scoped".into()),
            &root.to_string_lossy(),
            None,
            Some(vec!["list".into(), "get".into()]),
            Duration::from_secs(60),
            Some("main".into()),
            now,
        )
        .unwrap();
        assert!(!grant.attached);
        assert_eq!(grant.host.as_deref(), Some("main"));
        let token = grant.token.clone();
        inner.grants.insert(
            "lead".into(),
            Grant {
                window: "main".into(),
                session: "lead".into(),
                cwd: comparison_path(&canonical_path(&root).unwrap()),
                root: canonical_path(&root).unwrap(),
                extra_roots: Vec::new(),
                token: "lead-token".into(),
            },
        );
        let request = |namespace: &str, token: &str, action: &str| Request {
            token: token.to_string(),
            namespace: namespace.to_string(),
            action: action.to_string(),
            input: json!({}),
            request_id: "r-1".into(),
        };

        let delivery =
            resolve_delivery(&inner, &request("headless", &token, "list"), "id-1").unwrap();
        assert_eq!(delivery.routed.event.namespace, "control");
        assert_eq!(delivery.routed.event.session_id, "run-scoped");
        assert_eq!(delivery.routed.window.as_deref(), Some("main"));
        assert_eq!(
            delivery.routed.headless_run_id.as_deref(),
            Some("run-scoped")
        );
        assert_eq!(delivery.pending_key, "headless:run-scoped");

        let unhosted = create_headless_grant(
            &mut inner,
            Some("run-unhosted".into()),
            &root.to_string_lossy(),
            None,
            Some(vec!["list".into()]),
            Duration::from_secs(60),
            now,
        )
        .unwrap();
        let unhosted_error = resolve_delivery(
            &inner,
            &request("headless", &unhosted.token, "list"),
            "id-u",
        )
        .unwrap_err();
        assert_eq!(unhosted_error.code, CODE_RUN_ERROR);
        assert!(
            unhosted_error.message.contains("no host window"),
            "{}",
            unhosted_error.message
        );
        assert!(inner.close_headless("run-unhosted").is_empty());

        let via_control =
            resolve_delivery(&inner, &request("control", &token, "get"), "id-2").unwrap();
        assert_eq!(
            via_control.routed.headless_run_id.as_deref(),
            Some("run-scoped")
        );
        assert_eq!(via_control.routed.window.as_deref(), Some("main"));

        let forbidden =
            resolve_delivery(&inner, &request("headless", &token, "delegate"), "id-3").unwrap_err();
        assert_eq!(forbidden.code, CODE_FORBIDDEN);
        assert_eq!(forbidden.exit_code(), 4);
        assert!(
            forbidden.message.contains("not allowed"),
            "{}",
            forbidden.message
        );
        assert!(forbidden.into_response().get("exitCode").is_some());

        for action in ["shell", "notes.write", "app.notes.read", "delegate --shell"] {
            let error =
                resolve_delivery(&inner, &request("headless", &token, action), "id-4").unwrap_err();
            assert_eq!(error.code, CODE_FORBIDDEN);
            assert!(
                error.message.contains("orchestration actions only"),
                "{}",
                error.message
            );
        }

        let app = resolve_delivery(&inner, &request("app", &token, "list"), "id-5").unwrap_err();
        assert_eq!(app.code, CODE_UNAUTHORIZED);
        let window_token =
            resolve_delivery(&inner, &request("headless", "lead-token", "list"), "id-6")
                .unwrap_err();
        assert_eq!(window_token.code, CODE_UNAUTHORIZED);
        let unknown =
            resolve_delivery(&inner, &request("control", "nope", "list"), "id-7").unwrap_err();
        assert_eq!(unknown.code, CODE_UNAUTHORIZED);
        let unknown_namespace =
            resolve_delivery(&inner, &request("headless2", &token, "list"), "id-8").unwrap_err();
        assert_eq!(unknown_namespace.code, CODE_VALIDATION);

        let lead =
            resolve_delivery(&inner, &request("control", "lead-token", "list"), "id-9").unwrap();
        assert_eq!(lead.routed.event.namespace, "control");
        assert_eq!(lead.routed.event.session_id, "lead");
        assert_eq!(lead.routed.window.as_deref(), Some("main"));
        assert!(lead.routed.headless_run_id.is_none());

        assert!(inner.close_headless("run-scoped").is_empty());
        assert!(resolve_delivery(&inner, &request("headless", &token, "list"), "id-10").is_err());
        assert!(resolve_delivery(&inner, &request("control", &token, "list"), "id-11").is_err());
        assert!(inner.grants.contains_key("lead"));

        std::fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn headless_worker_workspace_and_cleanup() {
        let (base, root) = git_fixture();
        std::fs::create_dir_all(root.join("src")).unwrap();
        let managed = base.join("repo-worktrees");
        std::fs::create_dir_all(&managed).unwrap();
        let tree_a = managed.join("a");
        let external = base.join("external");
        let tree_a_str = tree_a.to_string_lossy().into_owned();
        let external_str = external.to_string_lossy().into_owned();
        git_ok(
            &root,
            &["worktree", "add", "-b", "feature/a", "--", &tree_a_str],
        );
        git_ok(
            &root,
            &["worktree", "add", "-b", "feature/ext", "--", &external_str],
        );
        let extra = base.join("extra");
        std::fs::create_dir_all(&extra).unwrap();
        let root_canonical = canonical_path(&root).unwrap();
        let extra_canonical = canonical_path(&extra).unwrap();
        let tree_a_canonical = canonical_path(&tree_a).unwrap();

        let mut inner = Inner::default();
        let now = Instant::now();
        let grant = create_headless_grant(
            &mut inner,
            Some("run-1".into()),
            &root.to_string_lossy(),
            Some(vec![extra.to_string_lossy().into_owned()]),
            None,
            Duration::from_secs(60),
            now,
        )
        .unwrap();
        create_headless_grant(
            &mut inner,
            Some("run-2".into()),
            &root.to_string_lossy(),
            None,
            Some(vec!["list".into()]),
            Duration::from_secs(60),
            now,
        )
        .unwrap();
        inner.grants.insert(
            "lead".into(),
            Grant {
                window: "main".into(),
                session: "lead".into(),
                cwd: comparison_path(&root_canonical),
                root: root_canonical.clone(),
                extra_roots: Vec::new(),
                token: "lead-token".into(),
            },
        );

        let scratch_one =
            attach_headless_worker_inner(&mut inner, "run-1", "worker-1", None, None, now).unwrap();
        assert!(scratch_one.is_absolute());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&scratch_one)
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o777,
                0o700
            );
        }
        let scratch_two = attach_headless_worker_inner(
            &mut inner,
            "run-1",
            "worker-2",
            Some(&tree_a_str),
            None,
            now,
        )
        .unwrap();
        assert_ne!(scratch_one, scratch_two);
        assert_eq!(inner.workers["worker-1"], "run-1");
        assert_eq!(
            inner.worker_roots["worker-1"],
            vec![root_canonical.clone(), extra_canonical.clone()]
        );
        assert_eq!(inner.worker_roots["worker-2"][0], tree_a_canonical);
        let in_extra = attach_headless_worker_inner(
            &mut inner,
            "run-1",
            "worker-extra",
            Some(&extra.to_string_lossy()),
            None,
            now,
        )
        .unwrap();
        let repeated_extra = attach_headless_worker_inner(
            &mut inner,
            "run-1",
            "worker-extra-repeat",
            None,
            Some(vec![extra.to_string_lossy().into_owned()]),
            now,
        )
        .unwrap();
        assert_eq!(
            inner.worker_roots["worker-extra-repeat"],
            vec![root_canonical.clone(), extra_canonical.clone()]
        );
        let widened_error = attach_headless_worker_inner(
            &mut inner,
            "run-1",
            "worker-widened",
            None,
            Some(vec![external_str.clone()]),
            now,
        )
        .unwrap_err();
        assert!(
            widened_error.contains("outside the orchestration workspace"),
            "{widened_error}"
        );
        assert!(!inner.workers.contains_key("worker-widened"));
        let external_error = attach_headless_worker_inner(
            &mut inner,
            "run-1",
            "worker-3",
            Some(&external_str),
            None,
            now,
        )
        .unwrap_err();
        assert!(
            external_error.contains("outside the orchestration workspace"),
            "{external_error}"
        );
        let lead_error =
            attach_headless_worker_inner(&mut inner, "run-1", "lead", None, None, now).unwrap_err();
        assert!(lead_error.contains("lead session"), "{lead_error}");
        let other_run_error =
            attach_headless_worker_inner(&mut inner, "run-2", "worker-1", None, None, now)
                .unwrap_err();
        assert!(
            other_run_error.contains("another orchestration run"),
            "{other_run_error}"
        );
        assert!(attach_headless_worker_inner(
            &mut inner,
            "run-missing",
            "worker-4",
            None,
            None,
            now
        )
        .is_err());

        let (reply, response) = mpsc::channel();
        inner.pending.insert(
            "pending-headless".into(),
            Pending {
                window: headless_window("run-1"),
                reply_window: "main".into(),
                reply,
            },
        );
        let (other_reply, other_response) = mpsc::channel();
        inner.pending.insert(
            "pending-window".into(),
            Pending {
                window: "main".into(),
                reply_window: "main".into(),
                reply: other_reply,
            },
        );
        let released = inner.close_headless("run-1");
        assert_eq!(
            released,
            vec![
                "worker-1",
                "worker-2",
                "worker-extra",
                "worker-extra-repeat"
            ]
        );
        assert!(!inner.headless.contains_key("run-1"));
        assert!(inner.headless.contains_key("run-2"));
        assert!(inner.workers.is_empty());
        assert!(inner.worker_roots.is_empty());
        assert!(inner.scratch.is_empty());
        assert!(!inner.pending.contains_key("pending-headless"));
        assert!(inner.pending.contains_key("pending-window"));
        let revoked = response.try_recv().unwrap();
        assert_eq!(revoked["ok"], false);
        assert_eq!(revoked["code"], "unauthorized");
        assert_eq!(revoked["exitCode"], 4);
        assert!(other_response.try_recv().is_err());
        assert!(inner.grants.contains_key("lead"));

        create_headless_grant(
            &mut inner,
            Some("run-short".into()),
            &root.to_string_lossy(),
            None,
            Some(vec!["list".into()]),
            Duration::from_millis(20),
            now,
        )
        .unwrap();
        let scratch_short =
            attach_headless_worker_inner(&mut inner, "run-short", "worker-short", None, None, now)
                .unwrap();
        let pruned = inner.prune_expired_headless(now + Duration::from_millis(30));
        assert_eq!(pruned, vec!["worker-short"]);
        assert!(!inner.headless.contains_key("run-short"));
        assert!(!inner.workers.contains_key("worker-short"));
        assert!(!inner.worker_roots.contains_key("worker-short"));
        assert!(!inner.scratch.contains_key("worker-short"));
        assert!(inner.headless.contains_key("run-2"));
        let expired_error = attach_headless_worker_inner(
            &mut inner,
            "run-short",
            "worker-late",
            None,
            None,
            now + Duration::from_millis(30),
        )
        .unwrap_err();
        assert!(expired_error.contains("No headless run"), "{expired_error}");

        let env = child_environment(&inner, "127.0.0.1:9", "run-2");
        let token = inner.headless["run-2"].token.clone();
        assert!(env.contains(&("VIBEGRID_CONTROL_ENDPOINT".into(), "127.0.0.1:9".into())));
        assert!(env.contains(&("VIBEGRID_CONTROL_TOKEN".into(), token)));
        assert!(!env.iter().any(|(key, _)| key == "VIBEGRID_APP_TOKEN"));
        let _ = grant;

        let _ = std::fs::remove_dir_all(&scratch_one);
        let _ = std::fs::remove_dir_all(&scratch_two);
        let _ = std::fs::remove_dir_all(&in_extra);
        let _ = std::fs::remove_dir_all(&repeated_extra);
        let _ = std::fs::remove_dir_all(&scratch_short);
        std::fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn child_environment_scrubs_inherited_credentials_and_tokens_compare_safely() {
        let mut cmd = Command::new("unused");
        scrub_inherited_credentials(&mut cmd);
        for key in [
            "VIBEGRID_CONTROL_ENDPOINT",
            "VIBEGRID_CONTROL_TOKEN",
            "VIBEGRID_APP_ENDPOINT",
            "VIBEGRID_APP_TOKEN",
            "VIBEGRID_HEADLESS_ENDPOINT",
            "VIBEGRID_HEADLESS_TOKEN",
        ] {
            assert!(
                cmd.get_envs()
                    .any(|(name, value)| name == key && value.is_none()),
                "{key} was not removed"
            );
        }
        assert!(tokens_equal("a".repeat(64).as_str(), &"a".repeat(64)));
        assert!(!tokens_equal(&"a".repeat(64), &"b".repeat(64)));
        assert!(!tokens_equal("short", &"a".repeat(64)));
    }

    #[test]
    fn headless_loopback_transport_enforces_scope_and_cleans_up() {
        let base = std::env::temp_dir().join(format!(
            "vibegrid-headless-transport-{}",
            uuid::Uuid::new_v4()
        ));
        let root = base.join("repo");
        std::fs::create_dir_all(&root).unwrap();
        let inner = test_support::new_inner();
        let info = test_support::create_headless(
            &inner,
            Some("run-transport"),
            &root.to_string_lossy(),
            None,
            Duration::from_secs(60),
        )
        .unwrap();
        assert!(!info.attached);
        let token = info.token.clone();
        test_support::attach_worker(&inner, "run-transport", "worker-x", None, None).unwrap();
        let events = Arc::new(Mutex::new(Vec::new()));
        let events_for_host = events.clone();
        let pending_seen = Arc::new(Mutex::new(Vec::new()));
        let pending_for_host = pending_seen.clone();
        let host = test_support::spawn(
            inner.clone(),
            Duration::from_secs(2),
            move |routed, state| {
                events_for_host.lock().unwrap().push(routed.clone());
                if let Ok(host) = state.lock() {
                    for pending in host.pending.values() {
                        pending_for_host
                            .lock()
                            .unwrap()
                            .push((pending.window.clone(), pending.reply_window.clone()));
                    }
                }
                let response = if routed.event.action == "finish" {
                    json!({"ok": true, "result": {"finished": true}})
                } else {
                    json!({"ok": true, "result": {"action": routed.event.action}})
                };
                state.lock().unwrap().reply(&routed.event.id, response);
            },
        );
        let request = |token: &str, namespace: &str, action: &str, input: Value| {
            json!({
                "token": token,
                "namespace": namespace,
                "action": action,
                "input": input,
                "requestId": format!("req-{action}"),
            })
        };

        let unauthorized = test_support::send_raw(
            &host.endpoint,
            request("wrong", "headless", "list", json!({})),
        );
        assert_eq!(unauthorized["ok"], false);
        assert_eq!(unauthorized["code"], "unauthorized");
        assert_eq!(unauthorized["exitCode"], 4);
        assert!(events.lock().unwrap().is_empty());

        let malformed = test_support::send_raw(&host.endpoint, json!({"token": token}));
        assert_eq!(malformed["ok"], false);
        assert_eq!(malformed["code"], "validation");
        assert_eq!(malformed["exitCode"], 2);
        let bad_input = test_support::send_raw(
            &host.endpoint,
            json!({"token": token, "namespace": "headless", "action": "list", "input": [], "requestId": "r"}),
        );
        assert_eq!(bad_input["code"], "validation");
        assert_eq!(bad_input["exitCode"], 2);

        for action in ["shell", "notes.write", "app_notes_write"] {
            let response = test_support::send_raw(
                &host.endpoint,
                request(&token, "headless", action, json!({})),
            );
            assert_eq!(response["ok"], false, "{action}: {response}");
            assert_eq!(response["code"], "forbidden");
            assert_eq!(response["exitCode"], 4);
        }
        assert!(events.lock().unwrap().is_empty());

        let ok = test_support::send_raw(
            &host.endpoint,
            request(&token, "headless", "list", json!({})),
        );
        assert_eq!(ok["ok"], true);
        {
            let recorded = events.lock().unwrap();
            assert_eq!(recorded.len(), 1);
            let routed = &recorded[0];
            assert_eq!(routed.event.namespace, "control");
            assert_eq!(routed.event.session_id, "run-transport");
            assert_eq!(routed.event.action, "list");
            assert_eq!(routed.window.as_deref(), Some("main"));
            assert_eq!(routed.headless_run_id.as_deref(), Some("run-transport"));
        }
        assert!(
            pending_seen
                .lock()
                .unwrap()
                .iter()
                .any(|(owner, reply)| owner == "headless:run-transport" && reply == "main"),
            "{:?}",
            pending_seen.lock().unwrap()
        );
        assert_eq!(test_support::counts(&inner).4, 0);

        let readonly = test_support::create_headless(
            &inner,
            Some("run-readonly"),
            &root.to_string_lossy(),
            Some(vec!["list"]),
            Duration::from_secs(60),
        )
        .unwrap();
        let denied = test_support::send_raw(
            &host.endpoint,
            request(&readonly.token, "headless", "delegate", json!({})),
        );
        assert_eq!(denied["code"], "forbidden");
        assert_eq!(denied["exitCode"], 4);
        assert!(denied["error"].as_str().unwrap().contains("not allowed"));
        assert_eq!(events.lock().unwrap().len(), 1);

        let finished = test_support::send_raw(
            &host.endpoint,
            request(&token, "headless", "finish", json!({})),
        );
        assert_eq!(finished["ok"], true);
        assert_eq!(finished["result"]["finished"], true);
        assert_eq!(
            host.released.lock().unwrap().as_slice(),
            ["worker-x".to_string()]
        );
        let (headless, workers, roots, scratch, pending) = test_support::counts(&inner);
        assert_eq!(
            (headless, workers, roots, scratch, pending),
            (1, 0, 0, 0, 0)
        );
        let after_finish = test_support::send_raw(
            &host.endpoint,
            request(&token, "headless", "list", json!({})),
        );
        assert_eq!(after_finish["code"], "unauthorized");
        assert_eq!(after_finish["exitCode"], 4);

        let short = test_support::create_headless(
            &inner,
            Some("run-short"),
            &root.to_string_lossy(),
            None,
            Duration::from_millis(500),
        )
        .unwrap();
        test_support::attach_worker(&inner, "run-short", "worker-short", None, None).unwrap();
        std::thread::sleep(Duration::from_millis(700));
        let expired = test_support::send_raw(
            &host.endpoint,
            request(&short.token, "headless", "list", json!({})),
        );
        assert_eq!(expired["code"], "unauthorized");
        assert!(host
            .released
            .lock()
            .unwrap()
            .contains(&"worker-short".to_string()));
        let (headless, workers, roots, scratch, pending) = test_support::counts(&inner);
        assert_eq!(
            (headless, workers, roots, scratch, pending),
            (1, 0, 0, 0, 0)
        );

        let silent_inner = test_support::new_inner();
        let silent = test_support::create_headless(
            &silent_inner,
            Some("run-silent"),
            &root.to_string_lossy(),
            None,
            Duration::from_secs(60),
        )
        .unwrap();
        let silent_host = test_support::spawn(
            silent_inner.clone(),
            Duration::from_millis(80),
            move |_routed, _state| {},
        );
        let timeout = test_support::send_raw(
            &silent_host.endpoint,
            request(&silent.token, "headless", "list", json!({})),
        );
        assert_eq!(timeout["ok"], false);
        assert_eq!(timeout["code"], "timeout");
        assert_eq!(timeout["exitCode"], 3);
        assert_eq!(test_support::counts(&silent_inner).4, 0);

        let lead_inner = test_support::new_inner();
        let root_canonical = canonical_path(&root).unwrap();
        test_support::insert_lead(
            &lead_inner,
            "lead-run",
            "main",
            &root_canonical,
            Vec::new(),
            "lead-token",
        );
        let attached = test_support::attach_headless(
            &lead_inner,
            "lead-run",
            "main",
            Some(vec!["list", "get"]),
            Duration::from_secs(60),
        )
        .unwrap();
        assert!(attached.attached);
        let routed_events = Arc::new(Mutex::new(Vec::new()));
        let routed_for_host = routed_events.clone();
        let attached_host = test_support::spawn(
            lead_inner.clone(),
            Duration::from_secs(2),
            move |routed, state| {
                routed_for_host.lock().unwrap().push(routed.clone());
                state
                    .lock()
                    .unwrap()
                    .reply(&routed.event.id, json!({"ok": true, "result": {}}));
            },
        );
        let routed = test_support::send_raw(
            &attached_host.endpoint,
            request(&attached.token, "headless", "list", json!({})),
        );
        assert_eq!(routed["ok"], true);
        assert_eq!(
            routed_events.lock().unwrap()[0].window.as_deref(),
            Some("main")
        );
        assert!(test_support::close_headless(&lead_inner, "lead-run").is_empty());
        assert!(lead_inner.lock().unwrap().grants.contains_key("lead-run"));
        assert!(test_support::attach_worker(
            &lead_inner,
            "lead-run",
            "worker-attached",
            None,
            None
        )
        .is_err());
        let attached_again = test_support::attach_headless(
            &lead_inner,
            "lead-run",
            "main",
            None,
            Duration::from_secs(60),
        )
        .unwrap();
        test_support::attach_worker(&lead_inner, "lead-run", "worker-attached", None, None)
            .unwrap();
        let closed = lead_inner.lock().unwrap().close_window("main");
        assert!(
            closed.contains(&"worker-attached".to_string()),
            "{closed:?}"
        );
        assert!(closed.contains(&"lead-run".to_string()));
        assert!(lead_inner.lock().unwrap().headless.is_empty());
        assert!(!lead_inner.lock().unwrap().grants.contains_key("lead-run"));
        assert!(
            test_support::send_raw(
                &attached_host.endpoint,
                request(&attached_again.token, "headless", "list", json!({})),
            )["ok"]
                == false
        );

        assert!(peer_is_loopback(Some("127.0.0.1:1234".parse().unwrap())));
        assert!(peer_is_loopback(Some("[::1]:1234".parse().unwrap())));
        assert!(!peer_is_loopback(Some(
            "192.168.1.20:1234".parse().unwrap()
        )));
        assert!(!peer_is_loopback(Some("0.0.0.0:1234".parse().unwrap())));
        assert!(!peer_is_loopback(None));

        let reserve_inner = test_support::new_inner();
        test_support::create_headless(
            &reserve_inner,
            Some("run-reserve"),
            &root.to_string_lossy(),
            None,
            Duration::from_secs(60),
        )
        .unwrap();
        let mut reserve = reserve_inner.lock().unwrap();
        let ordinary =
            authorize_turn_inner(&mut reserve, "main", "ordinary", &root_canonical, false)
                .unwrap_err();
        assert!(
            ordinary.contains("controlled by an orchestrator"),
            "{ordinary}"
        );
        authorize_turn_inner(
            &mut reserve,
            "headless",
            "run-reserve",
            &root_canonical,
            false,
        )
        .unwrap();
        assert!(reserve.active.contains_key("run-reserve"));

        std::fs::remove_dir_all(&base).unwrap();
    }
}
