//! Remote host connections. The renderer receives machine metadata, never the
//! saved bearer credential. Credentials live in the OS keyring, not the store
//! file. Workspace requests never fall back to local calls.
use crate::remote_ssh::{self, Job, JobView, SshTarget, Tunnel, Tunnels};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, State};
use vibegrid_app_core::remote::{KeyringMachineTokens, MachineTokens};

pub struct RemoteConnections {
    store: Mutex<()>,
    tokens: Box<dyn MachineTokens>,
    tunnels: Tunnels,
    jobs: Mutex<HashMap<String, Arc<Job>>>,
    /// Per-machine link state; shared policy with the native host.
    health: vibegrid_app_core::remote::reconnect::Monitor,
    auto_reconnect: std::sync::atomic::AtomicBool,
}

impl Default for RemoteConnections {
    fn default() -> Self {
        Self {
            store: Mutex::new(()),
            tokens: Box::new(KeyringMachineTokens),
            tunnels: Tunnels::default(),
            jobs: Mutex::new(HashMap::new()),
            health: vibegrid_app_core::remote::reconnect::Monitor::default(),
            auto_reconnect: std::sync::atomic::AtomicBool::new(true),
        }
    }
}

impl RemoteConnections {
    pub fn set_auto_reconnect(&self, on: bool) {
        self.auto_reconnect
            .store(on, std::sync::atomic::Ordering::Relaxed);
    }
    pub fn auto_reconnect(&self) -> bool {
        self.auto_reconnect
            .load(std::sync::atomic::Ordering::Relaxed)
    }
    pub fn health(&self) -> HashMap<String, vibegrid_app_core::remote::reconnect::MachineHealth> {
        self.health.all()
    }
    /// Record a link failure and decide whether to try again.
    fn revive(&self, machine: &str, error: &str) -> Option<std::time::Duration> {
        if !self.auto_reconnect() {
            self.health.note_offline(machine, error);
            return None;
        }
        let attempt = self.health.note_failure(machine, error)?;
        Some(vibegrid_app_core::remote::reconnect::backoff(attempt))
    }
}

impl RemoteConnections {
    pub fn shutdown(&self) {
        if let Ok(jobs) = self.jobs.lock() {
            for job in jobs.values() {
                job.cancel();
            }
        }
        self.tunnels.clear();
    }
    fn job(&self, id: &str) -> Result<Arc<Job>, String> {
        self.jobs
            .lock()
            .map_err(|_| "Connection setup is unavailable")?
            .get(id)
            .cloned()
            .ok_or_else(|| "Connection setup has expired".into())
    }
}

/// How this desktop reaches the host. Only labeling changes: every kind uses
/// the same bearer credential and RPC allowlist.
#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum MachineKind {
    #[default]
    Url,
    Ssh,
    Tunnel,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct StoredMachine {
    id: String,
    name: String,
    endpoint: String,
    environment_id: String,
    /// In memory only; persisted through [`MachineTokens`]. Older builds
    /// wrote it here, so it is still read for migration.
    #[serde(default, skip_serializing)]
    token: String,
    #[serde(default)]
    kind: MachineKind,
    #[serde(default)]
    ssh: Option<SshTarget>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Machine {
    id: String,
    name: String,
    endpoint: String,
    environment_id: String,
    kind: MachineKind,
    ssh: Option<SshTarget>,
}

impl StoredMachine {
    fn public(&self) -> Machine {
        Machine {
            id: self.id.clone(),
            name: self.name.clone(),
            endpoint: self.endpoint.clone(),
            environment_id: self.environment_id.clone(),
            kind: match (self.kind, self.ssh.is_some()) {
                (MachineKind::Tunnel, _) => MachineKind::Tunnel,
                (_, true) => MachineKind::Ssh,
                _ => MachineKind::Url,
            },
            ssh: self.ssh.clone(),
        }
    }
}

fn endpoint(value: &str) -> Result<String, String> {
    let url = url::Url::parse(value.trim()).map_err(|_| "Enter a valid host URL")?;
    let host = url.host_str().ok_or("Host URL has no hostname")?;
    let loopback = host == "localhost"
        || host
            .trim_matches(['[', ']'])
            .parse::<std::net::IpAddr>()
            .is_ok_and(|ip| ip.is_loopback());
    if !(url.scheme() == "https" || (url.scheme() == "http" && loopback)) {
        return Err("Use HTTPS, or an HTTP loopback address forwarded through SSH".into());
    }
    if !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() != "/"
    {
        return Err("Host URL must contain only the scheme, hostname, and port".into());
    }
    Ok(url.as_str().trim_end_matches('/').to_string())
}

/// Loads machine metadata and joins each row with its stored credential.
/// A token found in an older store file moves into `tokens` and the file is
/// rewritten without it, so plaintext credentials do not survive one read.
fn read(path: &Path, tokens: &dyn MachineTokens) -> Result<Vec<StoredMachine>, String> {
    let mut machines: Vec<StoredMachine> = match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|_| "Remote connection store is invalid".to_string())?,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.to_string()),
    };
    let mut migrated = false;
    for machine in &mut machines {
        if !machine.token.is_empty() {
            tokens.set(&machine.id, &machine.token)?;
            migrated = true;
        } else if let Some(token) = tokens.get(&machine.id)? {
            machine.token = token;
        }
    }
    if migrated {
        write(path, &machines)?;
    }
    Ok(machines)
}

fn write(path: &Path, machines: &[StoredMachine]) -> Result<(), String> {
    let parent = path.parent().ok_or("Missing connection directory")?;
    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let temporary = parent.join(format!("remote-machines-{}.tmp", uuid::Uuid::new_v4()));
    let result = (|| -> Result<(), String> {
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&temporary).map_err(|e| e.to_string())?;
        file.write_all(&serde_json::to_vec(machines).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        file.sync_all().map_err(|e| e.to_string())?;
        std::fs::rename(&temporary, path).map_err(|e| e.to_string())?;
        Ok(())
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(temporary);
    }
    result
}

/// Hosts split large session syncs into pieces below this cap
/// (`host/sync-transfer.ts`), so it bounds memory without limiting transcripts.
const MAX_RESPONSE_BYTES: u64 = 16 * 1024 * 1024;

fn rpc(
    endpoint: &str,
    token: &str,
    environment_id: Option<&str>,
    method: &str,
    params: Value,
) -> Result<Value, String> {
    let agent = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout_connect(std::time::Duration::from_secs(5))
        .timeout(std::time::Duration::from_secs(30))
        .build();
    let payload = json!({ "version": 1, "environmentId": environment_id, "method": method, "params": params });
    let response = agent
        .post(&format!("{endpoint}/rpc"))
        .set("Authorization", &format!("Bearer {token}"))
        .set("Content-Type", "application/json")
        .send_string(&payload.to_string());
    let response = match response {
        Ok(response) => response,
        Err(ureq::Error::Status(_, response)) => response,
        Err(ureq::Error::Transport(error)) if connection_refused(&error) => {
            return Err(
                "Machine is unreachable. Check the host and SSH tunnel, then reconnect.".into(),
            )
        }
        Err(_) => {
            return Err(
                "The host request outcome is unknown; it was not retried. Confirm its result before trying again.".into(),
            )
        }
    };
    let status = response.status();
    let edge = vibegrid_app_core::remote::failure::EdgeHeaders::new(
        response.header("cf-mitigated"),
        response.header("cf-ray"),
        response.header("server"),
    );
    let mut bytes = Vec::new();
    response
        .into_reader()
        .take(MAX_RESPONSE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| {
            "The host response was interrupted; its result is unknown and it was not retried."
        })?;
    parse_rpc_response(status, &edge, &bytes)
}

fn parse_rpc_response(
    status: u16,
    edge: &vibegrid_app_core::remote::failure::EdgeHeaders,
    bytes: &[u8],
) -> Result<Value, String> {
    use vibegrid_app_core::remote::failure::{classify, RemoteFailure};
    if bytes.len() as u64 > MAX_RESPONSE_BYTES {
        return Err(RemoteFailure::Host {
            status,
            message: "response is too large".into(),
        }
        .message());
    }
    let body = String::from_utf8_lossy(bytes);
    if let Some(failure) = classify(status, edge, &body) {
        return Err(failure.message());
    }
    let value: Value =
        serde_json::from_str(&body).map_err(|_| RemoteFailure::Malformed.message())?;
    if let Some(error) = value.get("error").and_then(Value::as_str) {
        return Err(RemoteFailure::Host {
            status,
            message: error.to_owned(),
        }
        .message());
    }
    value
        .get("result")
        .cloned()
        .ok_or_else(|| RemoteFailure::Malformed.message())
}

// Only a refused connection proves the local forwarding listener is gone.
// A slow request or an interrupted response says nothing about SSH health.
fn connection_refused(error: &ureq::Transport) -> bool {
    let mut source: Option<&(dyn std::error::Error + 'static)> = Some(error);
    while let Some(error) = source {
        if error
            .downcast_ref::<std::io::Error>()
            .is_some_and(|e| e.kind() == std::io::ErrorKind::ConnectionRefused)
        {
            return true;
        }
        source = error.source();
    }
    false
}

fn store_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("remote-machines.json"))
}

#[tauri::command(async)]
pub fn remote_machines(
    app: AppHandle,
    state: State<'_, RemoteConnections>,
) -> Result<Vec<Machine>, String> {
    let _guard = state
        .store
        .lock()
        .map_err(|_| "Connection store is locked")?;
    Ok(read(&store_path(&app)?, state.tokens.as_ref())?
        .iter()
        .map(StoredMachine::public)
        .collect())
}

#[tauri::command(async)]
pub fn remote_connect(
    app: AppHandle,
    state: State<'_, RemoteConnections>,
    name: String,
    url: String,
    token: String,
) -> Result<Machine, String> {
    let endpoint = endpoint(&url)?;
    let token = token.trim().to_string();
    if token.len() != 43
        || !token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err("Enter the device token issued by vibegrid-host pair".into());
    }
    let descriptor = rpc(&endpoint, &token, None, "environment.describe", json!({}))?;
    if descriptor.get("protocolVersion").and_then(Value::as_u64) != Some(1) {
        return Err("This host uses an incompatible protocol version".into());
    }
    let environment_id = descriptor
        .get("environmentId")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or("Host identity is missing")?
        .to_string();
    let name = if name.trim().is_empty() {
        descriptor
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("Remote machine")
            .to_string()
    } else {
        name.trim().chars().take(100).collect()
    };
    let _guard = state
        .store
        .lock()
        .map_err(|_| "Connection store is locked")?;
    let path = store_path(&app)?;
    let mut machines = read(&path, state.tokens.as_ref())?;
    let existing = machines.iter().find(|m| m.environment_id == environment_id);
    let id = existing
        .map(|m| m.id.clone())
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let machine = StoredMachine {
        id: id.clone(),
        name,
        endpoint,
        environment_id,
        token,
        kind: if existing.is_some_and(|m| m.ssh.is_some()) {
            MachineKind::Ssh
        } else {
            MachineKind::Url
        },
        ssh: existing.and_then(|m| m.ssh.clone()),
    };
    state.tokens.set(&machine.id, &machine.token)?;
    machines.retain(|m| m.id != id);
    machines.push(machine.clone());
    write(&path, &machines)?;
    Ok(machine.public())
}

#[tauri::command(async)]
pub fn remote_pair_tunnel(
    app: AppHandle,
    state: State<'_, RemoteConnections>,
    name: String,
    hostname: String,
    code: String,
) -> Result<Machine, String> {
    let hostname = vibegrid_app_core::remote::tunnel::hostname(&hostname)?;
    let trimmed = name.trim().chars().take(100).collect::<String>();
    let device_name = if trimmed.is_empty() {
        remote_ssh::device_name()
    } else {
        trimmed.clone()
    };
    let paired = vibegrid_app_core::remote::tunnel::exchange(
        &format!("https://{hostname}"),
        &device_name,
        &code,
    )?;
    let name = if trimmed.is_empty() {
        let host_name = paired.name.trim().chars().take(100).collect::<String>();
        if host_name.is_empty() {
            "Remote machine".to_string()
        } else {
            host_name
        }
    } else {
        trimmed
    };
    let _guard = state
        .store
        .lock()
        .map_err(|_| "Connection store is locked")?;
    let path = store_path(&app)?;
    let mut machines = read(&path, state.tokens.as_ref())?;
    let id = machines
        .iter()
        .find(|m| m.environment_id == paired.environment_id)
        .map(|m| m.id.clone())
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let machine = StoredMachine {
        id: id.clone(),
        name,
        endpoint: format!("https://{hostname}"),
        environment_id: paired.environment_id,
        token: paired.token,
        kind: MachineKind::Tunnel,
        ssh: None,
    };
    state.tokens.set(&machine.id, &machine.token)?;
    machines.retain(|m| m.id != id);
    machines.push(machine.clone());
    write(&path, &machines)?;
    state.tunnels.remove(&id);
    Ok(machine.public())
}

#[tauri::command(async)]
pub fn remote_disconnect(
    app: AppHandle,
    state: State<'_, RemoteConnections>,
    machine_id: String,
) -> Result<(), String> {
    let _guard = state
        .store
        .lock()
        .map_err(|_| "Connection store is locked")?;
    let path = store_path(&app)?;
    let mut machines = read(&path, state.tokens.as_ref())?;
    machines.retain(|m| m.id != machine_id);
    write(&path, &machines)?;
    state.tokens.delete(&machine_id)?;
    state.tunnels.remove(&machine_id);
    Ok(())
}

#[tauri::command(async)]
pub fn remote_request(
    app: AppHandle,
    state: State<'_, RemoteConnections>,
    machine_id: String,
    method: String,
    params: Value,
) -> Result<Value, String> {
    if !supported_remote_method(&method) {
        return Err("Unsupported remote operation".into());
    }
    let machine = {
        let _guard = state
            .store
            .lock()
            .map_err(|_| "Connection store is locked")?;
        read(&store_path(&app)?, state.tokens.as_ref())?
            .into_iter()
            .find(|m| m.id == machine_id)
            .ok_or("Machine is no longer connected")?
    };
    if machine.token.is_empty() {
        return Err("The machine credential is missing. Add this machine again.".into());
    }
    use vibegrid_app_core::remote::reconnect;
    // Each attempt asks for a fresh lease: a revival replaces the dead tunnel.
    let result = loop {
        let tunnel_lease = match machine.ssh.as_ref() {
            Some(target) => match state.tunnels.endpoint(&machine.id, target) {
                Ok(lease) => Some(lease),
                Err(error) => match state.revive(&machine.id, &error) {
                    Some(wait) => {
                        std::thread::sleep(wait);
                        continue;
                    }
                    None => break Err(error),
                },
            },
            None => None,
        };
        let endpoint = tunnel_lease
            .as_ref()
            .map(|lease| lease.endpoint.clone())
            .unwrap_or_else(|| machine.endpoint.clone());
        let response = rpc(
            &endpoint,
            &machine.token,
            Some(&machine.environment_id),
            &method,
            params.clone(),
        );
        match response {
            Ok(value) => {
                state.health.note_success(&machine.id);
                break Ok(value);
            }
            Err(error) => {
                if let Some(lease) = &tunnel_lease {
                    state.tunnels.invalidate(&machine.id, lease);
                }
                if !reconnect::revivable(&error) {
                    state.health.note_offline(&machine.id, &error);
                    break Err(error);
                }
                match state.revive(&machine.id, &error) {
                    Some(wait) => std::thread::sleep(wait),
                    None => break Err(error),
                }
            }
        }
    };
    let result = result?;
    if method == "environment.describe"
        && result.get("environmentId").and_then(Value::as_str)
            != Some(machine.environment_id.as_str())
    {
        return Err("Host identity changed. Add this machine again before continuing.".into());
    }
    Ok(result)
}

fn supported_remote_method(method: &str) -> bool {
    matches!(
        method,
        "environment.describe"
            | "projects.list"
            | "projects.browse"
            | "projects.open"
            | "projects.remove"
            | "projects.setFolders"
            | "tasks.stop"
            | "settings.get"
            | "settings.set"
            | "models.list"
            | "sessions.list"
            | "sessions.update"
            | "sessions.delete"
            | "sessions.sync"
            | "sessions.syncChunk"
            | "commands.dispatch"
            | "attachments.upload"
            | "attachments.read"
            | "devices.revokeSelf"
            | "devices.registerKey"
            | "devices.list"
            | "devices.revoke"
            | "session.open"
            | "git.diff"
            | "git.branches"
            | "git.switch"
            | "git.createBranch"
            | "git.worktrees"
            | "git.worktreeCreate"
            | "files.read"
            | "files.list"
            | "files.index"
            | "workspace.run"
            | "files.search"
            | "files.searchContent"
            | "files.create"
            | "files.write"
            | "git.index"
            | "git.fileDiff"
            | "git.action"
    )
}

fn start_ssh_job(
    app: AppHandle,
    target: SshTarget,
    name: String,
    existing: Option<StoredMachine>,
    upgrade: bool,
) -> Result<String, String> {
    let job = Job::new();
    let id = job.view().id;
    {
        let state = app.state::<RemoteConnections>();
        let mut jobs = state
            .jobs
            .lock()
            .map_err(|_| "Connection setup is unavailable")?;
        if jobs.values().any(|job| !job.view().done) {
            return Err(
                "Another SSH connection is being set up. Finish or cancel it first.".into(),
            );
        }
        jobs.retain(|_, job| !job.view().done);
        jobs.insert(id.clone(), job.clone());
    }
    std::thread::spawn(move || {
        let prepared = (|| -> Result<(StoredMachine, Tunnel), String> {
            let askpass = job.askpass()?;
            let mut target = target;
            let mut machine = if let Some(mut existing) = existing {
                if upgrade {
                    let platform = remote_ssh::detect_platform(&target, &job, &askpass)?;
                    job.message("Updating VibeGrid Host on the machine…");
                    let output = remote_ssh::run_script(
                        &target,
                        platform,
                        remote_ssh::upgrade_script(platform, target.remote_port),
                        &job,
                        &askpass,
                    )?;
                    let info: Value = serde_json::from_str(output.lines().last().unwrap_or(""))
                        .map_err(|_| "Host update returned an invalid response")?;
                    target.remote_port = info
                        .get("port")
                        .and_then(Value::as_u64)
                        .and_then(|v| u16::try_from(v).ok())
                        .filter(|p| *p > 0)
                        .ok_or("Host did not report a valid port")?;
                    existing.ssh = Some(target.clone());
                } else {
                    job.message("Reconnecting to the machine…");
                }
                existing
            } else {
                let platform = remote_ssh::detect_platform(&target, &job, &askpass)?;
                job.message("Installing or starting VibeGrid Host…");
                let output = remote_ssh::run_script(
                    &target,
                    platform,
                    remote_ssh::bootstrap_script(platform),
                    &job,
                    &askpass,
                )?;
                let info: Value = serde_json::from_str(output.lines().last().unwrap_or(""))
                    .map_err(|_| "Host setup returned an invalid response")?;
                target.remote_port = info
                    .get("port")
                    .and_then(Value::as_u64)
                    .and_then(|v| u16::try_from(v).ok())
                    .filter(|p| *p > 0)
                    .ok_or("Host did not report a valid port")?;
                job.message("Pairing this desktop with the host…");
                let pair = remote_ssh::run_script(
                    &target,
                    platform,
                    remote_ssh::pairing_script(platform, &remote_ssh::device_name()),
                    &job,
                    &askpass,
                )?;
                let pair: Value = serde_json::from_str(pair.lines().last().unwrap_or(""))
                    .map_err(|_| "Host pairing returned an invalid response")?;
                let token = pair
                    .get("token")
                    .and_then(Value::as_str)
                    .filter(|s| {
                        s.len() == 43
                            && s.bytes()
                                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
                    })
                    .ok_or("Host returned an invalid device credential")?
                    .to_string();
                let environment_id = pair
                    .get("environmentId")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .ok_or("Host identity is missing")?
                    .to_string();
                StoredMachine {
                    id: uuid::Uuid::new_v4().to_string(),
                    name,
                    endpoint: format!("ssh://{}", target.target),
                    environment_id,
                    token,
                    kind: MachineKind::Ssh,
                    ssh: Some(target.clone()),
                }
            };
            job.message("Opening the secure connection…");
            let tunnel = Tunnel::start(&target, Some(&job), Some(&askpass))?;
            let descriptor = rpc(
                &format!("http://127.0.0.1:{}", tunnel.port),
                &machine.token,
                Some(&machine.environment_id),
                "environment.describe",
                json!({}),
            )?;
            if descriptor.get("protocolVersion").and_then(Value::as_u64) != Some(1) {
                return Err("This host uses an incompatible protocol version".into());
            }
            if descriptor.get("environmentId").and_then(Value::as_str)
                != Some(&machine.environment_id)
            {
                return Err(
                    "Host identity changed. Remove this connection and add the machine again."
                        .into(),
                );
            }
            if upgrade {
                let capabilities = descriptor.get("capabilities").and_then(Value::as_array);
                let supports = |name: &str| {
                    capabilities.is_some_and(|entries| {
                        entries.iter().any(|entry| entry.as_str() == Some(name))
                    })
                };
                if !supports("git.index")
                    || !supports("files.list")
                    || !supports("files.create")
                    || !supports("files.searchContent")
                {
                    return Err("The installed host package still lacks Explorer and Changes. Install a newer VibeGrid release with updated host packages.".into());
                }
            }
            if machine.name.trim().is_empty() {
                machine.name = descriptor
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or(&target.target)
                    .chars()
                    .take(100)
                    .collect();
            }
            Ok((machine, tunnel))
        })();
        job.complete(|| {
            let (mut machine, tunnel) = prepared?;
            let state = app.state::<RemoteConnections>();
            let _guard = state
                .store
                .lock()
                .map_err(|_| "Connection store is locked")?;
            let path = store_path(&app)?;
            let mut machines = read(&path, state.tokens.as_ref())?;
            if let Some(old) = machines
                .iter()
                .find(|m| m.environment_id == machine.environment_id)
            {
                machine.id = old.id.clone();
            }
            state.tokens.set(&machine.id, &machine.token)?;
            machines.retain(|m| m.id != machine.id);
            machines.push(machine.clone());
            write(&path, &machines)?;
            state.tunnels.insert(machine.id.clone(), tunnel);
            Ok(machine.public())
        });
    });
    Ok(id)
}

#[tauri::command(async)]
pub fn remote_ssh_begin(
    app: AppHandle,
    target: String,
    name: String,
    port: Option<u16>,
) -> Result<String, String> {
    let target = remote_ssh::validate_target(&target, port)?;
    start_ssh_job(
        app,
        SshTarget {
            target,
            port,
            remote_port: 3774,
        },
        name.trim().chars().take(100).collect(),
        None,
        false,
    )
}

#[tauri::command(async)]
pub fn remote_ssh_reconnect(
    app: AppHandle,
    state: State<'_, RemoteConnections>,
    machine_id: String,
    upgrade: Option<bool>,
) -> Result<String, String> {
    let machine = {
        let _guard = state
            .store
            .lock()
            .map_err(|_| "Connection store is locked")?;
        read(&store_path(&app)?, state.tokens.as_ref())?
            .into_iter()
            .find(|m| m.id == machine_id)
            .ok_or("Machine is no longer connected")?
    };
    let target = machine
        .ssh
        .clone()
        .ok_or("This connection does not use SSH")?;
    start_ssh_job(
        app,
        target,
        machine.name.clone(),
        Some(machine),
        upgrade.unwrap_or(false),
    )
}

/// Where each machine's link stands, so the connections list can say "reconnecting"
/// instead of leaving a dead machine looking healthy.
#[tauri::command]
pub fn remote_health(state: State<'_, RemoteConnections>) -> Vec<Value> {
    let mut rows: Vec<Value> = state
        .health()
        .into_iter()
        .map(|(id, health)| {
            let (state, attempt) = match health.link {
                vibegrid_app_core::remote::reconnect::Link::Online => ("online", None),
                vibegrid_app_core::remote::reconnect::Link::Reviving { attempt } => {
                    ("reviving", Some(attempt))
                }
                vibegrid_app_core::remote::reconnect::Link::Offline => ("offline", None),
            };
            json!({
                "id": id,
                "state": state,
                "attempt": attempt,
                "lastError": health.last_error,
                "changedAt": health.changed_at,
            })
        })
        .collect();
    rows.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
    rows
}

/// Revival of a dropped tunnel is on by default; this is the user's switch.
#[tauri::command]
pub fn remote_set_auto_reconnect(state: State<'_, RemoteConnections>, on: bool) {
    state.set_auto_reconnect(on);
}

/// The stored preference, so the settings page opens on the real value.
#[tauri::command]
pub fn remote_auto_reconnect(state: State<'_, RemoteConnections>) -> bool {
    state.auto_reconnect()
}

#[tauri::command]
pub fn remote_ssh_poll(
    state: State<'_, RemoteConnections>,
    job_id: String,
) -> Result<JobView, String> {
    Ok(state.job(&job_id)?.view())
}

#[tauri::command]
pub fn remote_ssh_answer(
    state: State<'_, RemoteConnections>,
    job_id: String,
    prompt_id: String,
    answer: String,
) -> Result<(), String> {
    state.job(&job_id)?.answer(&prompt_id, answer)
}

#[tauri::command]
pub fn remote_ssh_cancel(
    state: State<'_, RemoteConnections>,
    job_id: String,
) -> Result<(), String> {
    state.job(&job_id)?.cancel();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_slow_host_does_not_look_like_a_dead_tunnel() {
        use std::{net::TcpListener, thread, time::Duration};
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = thread::spawn(move || {
            let (_stream, _) = listener.accept().unwrap();
            thread::sleep(Duration::from_millis(200));
        });
        let error = ureq::get(&url)
            .timeout(Duration::from_millis(50))
            .call()
            .unwrap_err();
        let ureq::Error::Transport(error) = error else {
            panic!("Expected a timeout")
        };
        assert!(!connection_refused(&error));
        server.join().unwrap();
        // A freed ephemeral port can be claimed by another parallel fixture.
        // Exercise ureq's actual wrapped I/O source without that port race.
        let error = ureq::Error::from(std::io::Error::from(std::io::ErrorKind::ConnectionRefused));
        let ureq::Error::Transport(error) = error else {
            panic!("Expected a refused connection")
        };
        assert!(connection_refused(&error));
    }

    #[test]
    fn json_rpc_responses_keep_transport_failure_categories() {
        use vibegrid_app_core::remote::failure::EdgeHeaders;
        let edge = EdgeHeaders::new(Some("challenge"), Some("ray-id"), Some("cloudflare"));
        assert_eq!(
            parse_rpc_response(403, &edge, b"<title>Just a moment...</title>").unwrap_err(),
            "A network edge blocked this request with HTTP 403 (Cloudflare Ray ID ray-id). Retry in a moment; if it keeps happening, reach the host over SSH instead."
        );
        assert_eq!(
            parse_rpc_response(403, &EdgeHeaders::default(), br#"{"error":"bad token"}"#)
                .unwrap_err(),
            "The host rejected this machine's credential (HTTP 403). Add this machine again to refresh it."
        );
        assert_eq!(
            parse_rpc_response(503, &EdgeHeaders::default(), br#"{"error":"busy"}"#).unwrap_err(),
            "Host rejected request: busy (HTTP 503)"
        );
        assert_eq!(
            parse_rpc_response(200, &EdgeHeaders::default(), br#"{"error":"invalid"}"#)
                .unwrap_err(),
            "Host rejected request: invalid (HTTP 200)"
        );
        assert_eq!(
            parse_rpc_response(200, &EdgeHeaders::default(), b"not json").unwrap_err(),
            "The host sent a response that is not this protocol. Check its version."
        );
    }

    #[test]
    fn desktop_forwards_supported_host_operations() {
        for method in [
            "git.branches",
            "git.switch",
            "git.createBranch",
            "git.worktrees",
            "git.worktreeCreate",
            "attachments.upload",
            "attachments.read",
            "projects.remove",
            "tasks.stop",
            "settings.get",
            "settings.set",
        ] {
            assert!(supported_remote_method(method), "{method}");
        }
        assert!(!supported_remote_method("git.arbitrary"));
    }
    #[test]
    fn endpoints_require_an_encrypted_route_and_no_embedded_secrets() {
        assert_eq!(
            endpoint("http://127.0.0.1:3774/").unwrap(),
            "http://127.0.0.1:3774"
        );
        assert!(endpoint("http://[::1]:3774").is_ok());
        assert!(endpoint("https://host.example").is_ok());
        for url in [
            "http://192.168.1.5:3774",
            "file:///tmp/socket",
            "https://user:secret@host.example",
            "https://host.example/rpc",
            "https://host.example?token=secret",
            "https://host.example#secret",
        ] {
            assert!(endpoint(url).is_err(), "{url}");
        }
    }
    #[test]
    fn public_machine_metadata_never_contains_the_token() {
        let stored = StoredMachine {
            id: "id".into(),
            name: "server".into(),
            endpoint: "https://host.example".into(),
            environment_id: "env".into(),
            token: "secret".into(),
            kind: MachineKind::Url,
            ssh: None,
        };
        let value = serde_json::to_string(&stored.public()).unwrap();
        assert!(!value.contains("secret"));
        assert!(!value.contains("token"));
    }
    #[test]
    fn legacy_rows_default_to_url_and_public_kinds_follow_the_transport() {
        let legacy: StoredMachine = serde_json::from_str(
            r#"{"id":"id","name":"server","endpoint":"https://host.example","environmentId":"env","token":"secret"}"#,
        )
        .unwrap();
        assert_eq!(legacy.public().kind, MachineKind::Url);
        let ssh = StoredMachine {
            ssh: Some(SshTarget {
                target: "example.com".into(),
                port: Some(22),
                remote_port: 3774,
            }),
            ..legacy.clone()
        };
        assert_eq!(ssh.public().kind, MachineKind::Ssh);
        let tunnel = StoredMachine {
            kind: MachineKind::Tunnel,
            ssh: None,
            ..legacy
        };
        let value = serde_json::to_value(tunnel.public()).unwrap();
        assert_eq!(value.get("kind").and_then(Value::as_str), Some("tunnel"));
    }
    #[test]
    fn a_legacy_store_file_moves_its_token_into_the_credential_store() {
        let directory = std::env::temp_dir().join(format!(
            "vibegrid-remote-migration-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&directory).unwrap();
        let path = directory.join("machines.json");
        std::fs::write(
            &path,
            r#"[{"id":"old","name":"server","endpoint":"https://host.example","environmentId":"env","token":"private"}]"#,
        )
        .unwrap();
        let tokens = vibegrid_app_core::remote::MemoryTokens::default();
        let machines = read(&path, &tokens).unwrap();
        assert_eq!(machines[0].token, "private");
        let on_disk = std::fs::read_to_string(&path).unwrap();
        assert!(!on_disk.contains("private"), "{on_disk}");
        assert!(!on_disk.contains("token"), "{on_disk}");
        assert_eq!(tokens.get("old").unwrap().as_deref(), Some("private"));
        let _ = std::fs::remove_dir_all(&directory);
    }
}
