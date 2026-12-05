//! Remote host connections. The renderer receives machine metadata, never the
//! saved bearer credential. Credentials live in the OS keyring, not the store
//! file. Workspace requests never fall back to local calls.
pub mod attachments;
pub mod capabilities;
pub mod defaults;
pub mod device_key;
pub mod failure;
pub mod protocol;
pub mod reconnect;
pub mod retry;
pub mod session;
mod ssh;
pub mod ssh_askpass;
pub mod tunnel;

use ssh::{Job, Tunnel, Tunnels};
pub use ssh::{JobView, Prompt, SshTarget};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock, RwLock};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// Where a machine's bearer credential lives. The connection store file holds
/// only metadata; tokens belong to the OS keyring, keyed by machine id.
pub trait MachineTokens: Send + Sync {
    fn get(&self, machine_id: &str) -> Result<Option<String>, String>;
    fn set(&self, machine_id: &str, token: &str) -> Result<(), String>;
    fn delete(&self, machine_id: &str) -> Result<(), String>;
}

const MACHINE_KEYRING_SERVICE: &str = "com.vibegrid.remote";

pub struct KeyringMachineTokens;

impl KeyringMachineTokens {
    fn entry(machine_id: &str) -> Result<keyring::Entry, String> {
        keyring::Entry::new(MACHINE_KEYRING_SERVICE, machine_id)
            .map_err(|_| "The OS keyring is unavailable.".to_string())
    }
}

impl MachineTokens for KeyringMachineTokens {
    fn get(&self, machine_id: &str) -> Result<Option<String>, String> {
        match Self::entry(machine_id)?.get_password() {
            Ok(token) => Ok(Some(token)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err("The machine credential could not be read from the OS keyring.".into()),
        }
    }

    fn set(&self, machine_id: &str, token: &str) -> Result<(), String> {
        Self::entry(machine_id)?
            .set_password(token)
            .map_err(|_| "The machine credential could not be saved to the OS keyring.".to_string())
    }

    fn delete(&self, machine_id: &str) -> Result<(), String> {
        match Self::entry(machine_id)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => {
                Err("The machine credential could not be deleted from the OS keyring.".into())
            }
        }
    }
}

/// Process-local credentials, for tests and hosts without an OS keyring.
#[derive(Clone, Default)]
pub struct MemoryTokens {
    tokens: Arc<Mutex<HashMap<String, String>>>,
}

impl MachineTokens for MemoryTokens {
    fn get(&self, machine_id: &str) -> Result<Option<String>, String> {
        Ok(self
            .tokens
            .lock()
            .map_err(|_| "The credential store is unavailable.".to_string())?
            .get(machine_id)
            .cloned())
    }

    fn set(&self, machine_id: &str, token: &str) -> Result<(), String> {
        self.tokens
            .lock()
            .map_err(|_| "The credential store is unavailable.".to_string())?
            .insert(machine_id.to_string(), token.to_string());
        Ok(())
    }

    fn delete(&self, machine_id: &str) -> Result<(), String> {
        self.tokens
            .lock()
            .map_err(|_| "The credential store is unavailable.".to_string())?
            .remove(machine_id);
        Ok(())
    }
}

pub struct Connections {
    data_dir: PathBuf,
    store: Mutex<()>,
    tokens: Box<dyn MachineTokens>,
    /// Device keys, kept apart from credentials so a re-pair or a rotation does
    /// not have to touch the key that proves which device is asking.
    device_keys: Box<dyn device_key::DeviceKeys>,
    /// Short-lived credentials, held in memory only and only once a host has
    /// asked for one.
    sessions: session::SessionCache,
    tunnels: Tunnels,
    jobs: Mutex<HashMap<String, Arc<Job>>>,
    /// Per-machine link state, so a dropped tunnel is revived instead of
    /// reported, and the host can show what happened.
    health: reconnect::Monitor,
    /// Revive a dropped link without asking. The host sets this from the user's
    /// preference; on by default, since the alternative is a dead session.
    auto_reconnect: std::sync::atomic::AtomicBool,
}

impl Connections {
    /// Uses the same connection store as the Tauri desktop.
    pub fn new(data_dir: impl AsRef<Path>) -> Self {
        Self::with_parts(
            data_dir,
            Box::new(KeyringMachineTokens),
            Box::new(device_key::KeyringDeviceKeys),
        )
    }

    /// Credentials come from `tokens` instead of the OS keyring. Device keys stay
    /// in memory too: a test must never write to the real keychain.
    pub fn with_tokens(data_dir: impl AsRef<Path>, tokens: Box<dyn MachineTokens>) -> Self {
        Self::with_parts(
            data_dir,
            tokens,
            Box::new(device_key::MemoryDeviceKeys::default()),
        )
    }

    pub fn with_parts(
        data_dir: impl AsRef<Path>,
        tokens: Box<dyn MachineTokens>,
        device_keys: Box<dyn device_key::DeviceKeys>,
    ) -> Self {
        Self {
            data_dir: data_dir.as_ref().to_owned(),
            store: Mutex::new(()),
            tokens,
            device_keys,
            sessions: session::SessionCache::default(),
            tunnels: Tunnels::default(),
            jobs: Mutex::new(HashMap::new()),
            health: reconnect::Monitor::default(),
            auto_reconnect: std::sync::atomic::AtomicBool::new(true),
        }
    }

    /// Turn automatic revival of a dropped link on or off.
    pub fn set_auto_reconnect(&self, on: bool) {
        self.auto_reconnect
            .store(on, std::sync::atomic::Ordering::Relaxed);
    }
    pub fn auto_reconnect(&self) -> bool {
        self.auto_reconnect
            .load(std::sync::atomic::Ordering::Relaxed)
    }
    /// Every machine with a recorded link state, for the hosts' status dots.
    pub fn health(&self) -> HashMap<String, reconnect::MachineHealth> {
        self.health.all()
    }
    pub fn machine_health(&self, machine: &str) -> reconnect::MachineHealth {
        self.health.health(machine)
    }

    fn store_path(&self) -> PathBuf {
        self.data_dir.join("remote-machines.json")
    }

    pub fn machine_for_environment(&self, environment_id: &str) -> Result<Machine, String> {
        self.list()?
            .into_iter()
            .find(|machine| machine.environment_id == environment_id)
            .ok_or_else(|| "Machine is no longer connected".into())
    }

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

impl std::fmt::Debug for Connections {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Connections")
            .field("data_dir", &self.data_dir)
            .finish_non_exhaustive()
    }
}

impl Drop for Connections {
    fn drop(&mut self) {
        self.shutdown();
    }
}

static DEFAULT_CONNECTIONS: OnceLock<RwLock<Option<Arc<Connections>>>> = OnceLock::new();

/// Installs the shared transport used by path-based workspace services.
pub fn set_default_connections(connections: Arc<Connections>) {
    let slot = DEFAULT_CONNECTIONS.get_or_init(|| RwLock::new(None));
    *slot
        .write()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(connections);
}

pub fn default_connections() -> Result<Arc<Connections>, String> {
    DEFAULT_CONNECTIONS
        .get_or_init(|| RwLock::new(None))
        .read()
        .map_err(|_| "Remote connections are unavailable")?
        .clone()
        .ok_or_else(|| "Remote connections are unavailable".into())
}

pub const REMOTE_PATH_PREFIX: &str = "remote://";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RemotePath {
    pub environment_id: String,
    pub host_path: String,
}

/// Qualifies a host path without losing Windows drive letters or UNC roots.
pub fn remote_path(environment_id: &str, host_path: &str) -> String {
    let path = host_path.replace('\\', "/");
    let path = if path.starts_with("//") {
        &path[1..]
    } else {
        path.trim_start_matches('/')
    };
    format!("{REMOTE_PATH_PREFIX}{environment_id}/{path}")
}

pub fn parse_remote_path(path: &str) -> Option<RemotePath> {
    let path = path.strip_prefix(REMOTE_PATH_PREFIX)?.replace('\\', "/");
    let (environment_id, host_path) = path.split_once('/')?;
    if environment_id.is_empty() {
        return None;
    }
    let bytes = host_path.as_bytes();
    let drive = bytes.len() >= 2
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes.len() == 2 || bytes[2] == b'/');
    Some(RemotePath {
        environment_id: environment_id.into(),
        host_path: if drive {
            host_path.into()
        } else {
            format!("/{host_path}")
        },
    })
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

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Machine {
    pub id: String,
    pub name: String,
    pub endpoint: String,
    pub environment_id: String,
    pub kind: MachineKind,
    pub ssh: Option<SshTarget>,
}

/// Another computer's allowed devices, as this desktop reads them. Nothing here
/// is a credential: a token never leaves the host.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteDevice {
    pub id: String,
    pub name: String,
    /// Whether this device proves itself with a key, rather than its credential
    /// alone.
    pub has_key: bool,
    /// The key's fingerprint, short enough to compare by eye with the desktop
    /// that holds it: this is how a person tells their own key from one that
    /// appeared without them.
    pub key_id: Option<String>,
    /// When the key was bound, in ms since the Unix epoch. Zero when it never
    /// was.
    pub key_added: i64,
    /// When it last made a request, in milliseconds since the Unix epoch. Zero
    /// means it has never been seen.
    pub last_used: i64,
    /// The device this desktop is using right now.
    pub current: bool,
}

impl RemoteDevice {
    /// When it was last seen, in the words both shells show. Resolved to the
    /// minute: the point is to recognise a device, not to audit it.
    pub fn last_used_label(&self, now_ms: i64) -> String {
        if self.last_used <= 0 {
            return "Never used".into();
        }
        // A host clock ahead of ours should read as recent, not as the future.
        let minutes = ((now_ms - self.last_used).max(0)) / 60_000;
        match minutes {
            0 => "Just now".into(),
            1 => "1 minute ago".into(),
            2..=59 => format!("{minutes} minutes ago"),
            _ => {
                let hours = minutes / 60;
                if hours < 24 {
                    if hours == 1 {
                        "1 hour ago".into()
                    } else {
                        format!("{hours} hours ago")
                    }
                } else {
                    let days = hours / 24;
                    if days == 1 {
                        "1 day ago".into()
                    } else {
                        format!("{days} days ago")
                    }
                }
            }
        }
    }
}

impl RemoteDevice {
    /// When the key was bound, in the words both shells show. Empty when the
    /// device has never bound one.
    pub fn key_added_label(&self, now_ms: i64) -> String {
        if self.key_added <= 0 {
            return String::new();
        }
        let minutes = ((now_ms - self.key_added).max(0)) / 60_000;
        match minutes {
            0 => "Key added just now".into(),
            1 => "Key added 1 minute ago".into(),
            2..=59 => format!("Key added {minutes} minutes ago"),
            _ => {
                let hours = minutes / 60;
                if hours < 24 {
                    if hours == 1 {
                        "Key added 1 hour ago".into()
                    } else {
                        format!("Key added {hours} hours ago")
                    }
                } else {
                    let days = hours / 24;
                    if days == 1 {
                        "Key added 1 day ago".into()
                    } else {
                        format!("Key added {days} days ago")
                    }
                }
            }
        }
    }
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

/// How one call travels: whether a resend is safe, the id a repeat carries, and
/// the key that proves the device. Grouped so a request's transport inputs read
/// as one decision rather than four positional arguments.
struct Call<'a> {
    retry: crate::remote::retry::Retry,
    request_id: Option<&'a str>,
    key: Option<&'a device_key::DeviceKey>,
}

impl<'a> Call<'a> {
    /// A read: resending it changes nothing.
    fn read() -> Self {
        Self {
            retry: crate::remote::retry::Retry::Idempotent,
            request_id: None,
            key: None,
        }
    }
}

/// One attempt, classified. The retry loop below owns how many times this runs.
fn rpc_once(
    endpoint: &str,
    token: &str,
    environment_id: Option<&str>,
    method: &str,
    params: Value,
    call: &Call<'_>,
) -> Result<Value, crate::remote::failure::RemoteFailure> {
    use crate::remote::failure::{classify, host_retry_after, EdgeHeaders, RemoteFailure};
    let agent = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout_connect(std::time::Duration::from_secs(5))
        .timeout(std::time::Duration::from_secs(30))
        .build();
    let mut payload = json!({ "version": 1, "environmentId": environment_id, "method": method, "params": params });
    if let Some(request_id) = call.request_id {
        // The host replays the first answer for a repeated id, so a request
        // whose answer was lost is resent without a second effect.
        payload["requestId"] = json!(request_id);
    }
    let body = payload.to_string();
    let mut request = agent
        .post(&format!("{endpoint}/rpc"))
        .set("Authorization", &format!("Bearer {token}"))
        .set("Content-Type", "application/json");
    if let (Some(key), Some(environment_id)) = (call.key, environment_id) {
        // The proof signs the exact bytes this attempt sends, so a body edited
        // on the way is a body the host will refuse.
        request = request.set(
            "X-VibeGrid-Proof",
            &proof_header(key, method, &body, environment_id),
        );
    }
    let response = request.send_string(&body);
    let response = match response {
        Ok(response) => response,
        Err(ureq::Error::Status(_, response)) => response,
        Err(ureq::Error::Transport(error)) if connection_refused(&error) => {
            return Err(RemoteFailure::Unreachable);
        }
        Err(_) => {
            return Err(RemoteFailure::Malformed);
        }
    };
    let status = response.status();
    // Read the edge's identity before consuming the response for its body: a
    // challenge page is only distinguishable from a host refusal by these.
    let edge = EdgeHeaders::new(
        response.header("cf-mitigated"),
        response.header("cf-ray"),
        response.header("server"),
    );
    let retry_after = host_retry_after(response.header("retry-after"));
    let mut bytes = Vec::new();
    response
        .into_reader()
        .take(MAX_RESPONSE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| RemoteFailure::Malformed)?;
    if bytes.len() as u64 > MAX_RESPONSE_BYTES {
        return Err(RemoteFailure::Host {
            status,
            message: "response is too large".into(),
        });
    }
    let body = String::from_utf8_lossy(&bytes);
    if let Some(mut failure) = classify(status, &edge, &body) {
        // The edge states its own wait; keep it when it does.
        if let RemoteFailure::RateLimited { retry_after: wait } = &mut failure {
            if wait.is_none() {
                *wait = retry_after;
            }
        }
        return Err(failure);
    }
    let value: Value = serde_json::from_str(&body).map_err(|_| RemoteFailure::Malformed)?;
    if let Some(error) = value.get("error").and_then(Value::as_str) {
        return Err(RemoteFailure::Host {
            status,
            message: error.to_owned(),
        });
    }
    value.get("result").cloned().ok_or(RemoteFailure::Malformed)
}

/// Send one request, retrying only when the classification says a retry can
/// help. An edge challenge or a rate-limit answer is retried with a bounded
/// backoff; everything else surfaces its own message on the first try.
fn rpc(
    endpoint: &str,
    token: &str,
    environment_id: Option<&str>,
    method: &str,
    params: Value,
    call: &Call<'_>,
) -> Result<Value, (crate::remote::failure::RemoteFailure, String)> {
    use crate::remote::failure::{edge_backoff, EDGE_RETRY_ATTEMPTS};
    let mut attempt = 0;
    loop {
        attempt += 1;
        match rpc_once(
            endpoint,
            token,
            environment_id,
            method,
            params.clone(),
            call,
        ) {
            Ok(value) => return Ok(value),
            // A failure the edge caused says nothing about whether the host saw
            // the request, so it may only be resent when a resend is harmless.
            Err(failure)
                if failure.retryable()
                    && call.retry.resendable()
                    && attempt < EDGE_RETRY_ATTEMPTS =>
            {
                std::thread::sleep(edge_backoff(attempt));
            }
            // The category travels with the message: a rejected credential is
            // answered by opening a session, not by giving up.
            Err(failure) => return Err((failure.clone(), failure.message())),
        }
    }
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

impl Connections {
    /// The key that proves this device, for one machine. `None` when the machine
    /// predates proofs or its key cannot be read: a request then carries no
    /// proof, and the host decides what that means for that device.
    fn device_key(&self, machine_id: &str) -> Option<device_key::DeviceKey> {
        let secret = self.device_keys.get(machine_id).ok().flatten()?;
        device_key::DeviceKey::from_secret(&secret).ok()
    }

    /// The key for a machine, generating and storing one on first use.
    fn ensure_device_key(&self, machine_id: &str) -> Result<device_key::DeviceKey, String> {
        if let Some(key) = self.device_key(machine_id) {
            return Ok(key);
        }
        let key = device_key::DeviceKey::generate();
        self.device_keys.set(machine_id, &key.to_secret()?)?;
        Ok(key)
    }

    pub fn list(&self) -> Result<Vec<Machine>, String> {
        let _guard = self
            .store
            .lock()
            .map_err(|_| "Connection store is locked")?;
        Ok(read(&self.store_path(), self.tokens.as_ref())?
            .iter()
            .map(StoredMachine::public)
            .collect())
    }

    pub fn connect(&self, name: String, url: String, token: String) -> Result<Machine, String> {
        let endpoint = endpoint(&url)?;
        let token = token.trim().to_string();
        if token.len() != 43
            || !token
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        {
            return Err("Enter the device token issued by vibegrid-host pair".into());
        }
        // A machine this desktop already knows may still hold this device's key
        // and may have opted into session credentials, so re-adding it has to
        // present both. Its stored identity is what makes that possible before
        // the host has answered anything.
        let remembered = {
            let _guard = self
                .store
                .lock()
                .map_err(|_| "Connection store is locked")?;
            read(&self.store_path(), self.tokens.as_ref())?
                .into_iter()
                .find(|machine| machine.endpoint == endpoint)
        };
        let key = remembered
            .as_ref()
            .and_then(|machine| self.device_key(&machine.id));
        let describe = |credential: &str, environment: Option<&str>| {
            rpc(
                &endpoint,
                credential,
                environment,
                "environment.describe",
                json!({"supportedProviders":protocol::supported_providers()}),
                &Call {
                    retry: crate::remote::retry::Retry::Idempotent,
                    request_id: None,
                    key: key.as_ref(),
                },
            )
        };
        let environment = remembered
            .as_ref()
            .map(|machine| machine.environment_id.as_str());
        let (descriptor, session) = match describe(&token, environment) {
            Ok(descriptor) => (descriptor, None),
            Err((failure, message)) => {
                // A host that has stopped taking the long-lived credential, or
                // one that wants a session before anything else, is answered by
                // opening a session with the credential this desktop holds.
                if !matches!(
                    failure,
                    crate::remote::failure::RemoteFailure::Unauthorized { .. }
                ) {
                    return Err(message);
                }
                let opened = rpc(
                    &endpoint,
                    &token,
                    environment,
                    "session.open",
                    json!({}),
                    &Call {
                        retry: crate::remote::retry::Retry::Idempotent,
                        request_id: None,
                        key: key.as_ref(),
                    },
                )
                .map_err(|(_, message)| message)?;
                let credential = session::credential_from(&opened, now_millis())
                    .ok_or_else(|| message.clone())?;
                let descriptor =
                    describe(&credential.token, environment).map_err(|(_, message)| message)?;
                (descriptor, Some(credential))
            }
        };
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
        let _guard = self
            .store
            .lock()
            .map_err(|_| "Connection store is locked")?;
        let path = self.store_path();
        let mut machines = read(&path, self.tokens.as_ref())?;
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
        self.tokens.set(&machine.id, &machine.token)?;
        machines.retain(|m| m.id != id);
        machines.push(machine.clone());
        write(&path, &machines)?;
        drop(_guard);
        if let Some(credential) = session {
            // The credential was opened before this machine had a row here; it
            // is the one every later request on this connection will use.
            self.sessions.put(&machine.id, credential);
        }
        // A token pasted in by hand is the one pairing path with no code to
        // prove, so this device offers its key and the host binds the credential
        // to it. A host that predates proofs does not advertise that it checks
        // one, and is left exactly as it was.
        let proves = descriptor
            .get("capabilities")
            .and_then(Value::as_array)
            .is_some_and(|entries| {
                entries
                    .iter()
                    .any(|entry| entry.as_str() == Some(capabilities::DEVICE_PROOF))
            });
        if proves {
            self.enrol_device_key(&machine.id);
        }
        Ok(machine.public())
    }

    /// Bind this device's key to an existing credential. Best effort: a host
    /// without the capability, or a refused enrolment, leaves the connection as
    /// it was rather than failing it.
    fn enrol_device_key(&self, machine_id: &str) {
        let Ok(key) = self.ensure_device_key(machine_id) else {
            return;
        };
        let _ = self.request(
            machine_id,
            "devices.registerKey",
            json!({ "publicJwk": key.public() }),
        );
    }

    /// Pairs through a hostname published by a Cloudflare tunnel. The host
    /// issues the device credential in exchange for a single-use code.
    pub fn pair_tunnel(
        &self,
        name: String,
        hostname: String,
        code: String,
    ) -> Result<Machine, String> {
        let hostname = tunnel::hostname(&hostname)?;
        self.pair_tunnel_endpoint(name, format!("https://{hostname}"), code)
    }

    fn pair_tunnel_endpoint(
        &self,
        name: String,
        endpoint: String,
        code: String,
    ) -> Result<Machine, String> {
        let trimmed = name.trim().chars().take(100).collect::<String>();
        let device_name = if trimmed.is_empty() {
            ssh::device_name()
        } else {
            trimmed.clone()
        };
        // The pairing call is the one place the host can learn this device's key
        // before it issues a credential, so the key is generated here and sent.
        let device_key = device_key::DeviceKey::generate();
        let paired =
            tunnel::exchange_with_key(&endpoint, &device_name, &code, Some(device_key.public()))?;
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
        let _guard = self
            .store
            .lock()
            .map_err(|_| "Connection store is locked")?;
        let path = self.store_path();
        let mut machines = read(&path, self.tokens.as_ref())?;
        let previous = machines
            .iter()
            .find(|m| m.environment_id == paired.environment_id)
            .map(|m| (m.id.clone(), m.token.clone()));
        let id = previous
            .as_ref()
            .map(|(id, _)| id.clone())
            .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        let machine = StoredMachine {
            id: id.clone(),
            name,
            endpoint: endpoint.clone(),
            environment_id: paired.environment_id.clone(),
            token: paired.token,
            kind: MachineKind::Tunnel,
            ssh: None,
        };
        // Pairing issues a *new* device credential, so the old one would stay
        // valid on the host with nobody holding it — an orphan row in the device
        // list that only a manual revoke clears. It is revoked with the
        // credential that still owns it, best effort: pairing has already
        // succeeded, so a host that is slow to answer must not undo it.
        if let Some((old_id, old_token)) = previous {
            if old_id != machine.id || old_token != machine.token {
                let key = self.device_key(&old_id);
                let _ = rpc(
                    &endpoint,
                    &old_token,
                    Some(&machine.environment_id),
                    "devices.revokeSelf",
                    json!({}),
                    &Call {
                        retry: crate::remote::retry::Retry::Idempotent,
                        request_id: None,
                        key: key.as_ref(),
                    },
                );
                self.device_keys.delete(&old_id).ok();
                self.sessions.forget(&old_id);
            }
        }
        self.tokens.set(&machine.id, &machine.token)?;
        self.device_keys
            .set(&machine.id, &device_key.to_secret()?)?;
        machines.retain(|m| m.id != id);
        machines.push(machine.clone());
        write(&path, &machines)?;
        self.tunnels.remove(&id);
        Ok(machine.public())
    }

    /// The devices allowed to reach one machine.
    pub fn devices(&self, machine_id: &str) -> Result<Vec<RemoteDevice>, String> {
        let result = self.request(machine_id, "devices.list", json!({}))?;
        let entries = result
            .get("devices")
            .and_then(Value::as_array)
            .ok_or("This host did not answer with a device list")?;
        Ok(entries
            .iter()
            .filter_map(|entry| {
                Some(RemoteDevice {
                    id: entry.get("id")?.as_str()?.to_string(),
                    name: entry.get("name")?.as_str()?.to_string(),
                    has_key: entry
                        .get("hasKey")
                        .and_then(Value::as_bool)
                        .unwrap_or(false),
                    key_id: entry
                        .get("keyId")
                        .and_then(Value::as_str)
                        .map(str::to_string),
                    key_added: entry.get("keyAdded").and_then(Value::as_i64).unwrap_or(0),
                    last_used: entry.get("lastUsed").and_then(Value::as_i64).unwrap_or(0),
                    current: entry
                        .get("current")
                        .and_then(Value::as_bool)
                        .unwrap_or(false),
                })
            })
            .collect())
    }

    /// Revokes one device's access to a machine. This asks the host, so it needs
    /// the machine to be reachable; nothing here is decided locally.
    pub fn revoke_device(&self, machine_id: &str, device_id: &str) -> Result<bool, String> {
        let result = self.request(
            machine_id,
            "devices.revoke",
            json!({ "deviceId": device_id }),
        )?;
        Ok(result
            .get("revoked")
            .and_then(Value::as_bool)
            .unwrap_or(false))
    }

    pub fn disconnect(&self, machine_id: &str) -> Result<(), String> {
        let _guard = self
            .store
            .lock()
            .map_err(|_| "Connection store is locked")?;
        let path = self.store_path();
        let mut machines = read(&path, self.tokens.as_ref())?;
        machines.retain(|m| m.id != machine_id);
        write(&path, &machines)?;
        self.tokens.delete(machine_id)?;
        self.device_keys.delete(machine_id)?;
        self.sessions.forget(machine_id);
        self.tunnels.remove(machine_id);
        self.health.forget(machine_id);
        Ok(())
    }

    /// Record a link failure and decide whether to try again. `Some(wait)` when
    /// the caller should sleep and retry, `None` when the machine is out of
    /// revivals (already marked offline) or the user turned revival off.
    fn revive(&self, machine: &str, error: &str) -> Option<std::time::Duration> {
        if !self.auto_reconnect() {
            self.health.note_offline(machine, error);
            return None;
        }
        let attempt = self.health.note_failure(machine, error)?;
        Some(reconnect::backoff(attempt))
    }

    /// The connection record a remote path belongs to. A `remote://` key names
    /// the environment, but a request is addressed to the connection, so the two
    /// are not interchangeable: asking for a machine by environment id finds
    /// nothing and fails as "no longer connected".
    pub fn machine_id_for_environment(&self, environment_id: &str) -> Result<String, String> {
        let _guard = self
            .store
            .lock()
            .map_err(|_| "Connection store is locked")?;
        read(&self.store_path(), self.tokens.as_ref())?
            .into_iter()
            .find(|machine| machine.environment_id == environment_id)
            .map(|machine| machine.id)
            .ok_or_else(|| {
                "That computer is no longer connected. Reconnect it and try again.".into()
            })
    }

    pub fn request(
        &self,
        machine_id: &str,
        method: &str,
        mut params: Value,
    ) -> Result<Value, String> {
        if method == "environment.describe" {
            let values = params
                .as_object_mut()
                .ok_or("Invalid host descriptor parameters")?;
            values
                .entry("supportedProviders")
                .or_insert_with(|| json!(protocol::supported_providers()));
        }
        if !supported_remote_method(method) {
            return Err("Unsupported remote operation".into());
        }
        // Decided once per call: a request id is minted before the first attempt
        // so a retry is the same request, not a second one.
        let retry = crate::remote::retry::policy_for(method, &params);
        let request_id = retry
            .needs_request_id()
            .then(crate::remote::retry::request_id);
        let machine = {
            let _guard = self
                .store
                .lock()
                .map_err(|_| "Connection store is locked")?;
            read(&self.store_path(), self.tokens.as_ref())?
                .into_iter()
                .find(|m| m.id == machine_id)
                .ok_or("Machine is no longer connected")?
        };
        if machine.token.is_empty() {
            return Err("The machine credential is missing. Add this machine again.".into());
        }
        // One key per call, so every attempt proves the same device.
        let key = self.device_key(&machine.id);
        let attempt = Attempt {
            method,
            params: &params,
            retry,
            request_id: request_id.as_deref(),
            key: key.as_ref(),
        };
        // A session credential is used when one is held; the device credential
        // otherwise. A host that has never asked for a session costs nothing.
        let mut session = self.sessions.get(&machine.id, now_millis());
        let mut renewed = false;
        let result = loop {
            let credential = session
                .as_ref()
                .map(|credential| credential.token.as_str())
                .unwrap_or(machine.token.as_str());
            match self.send(&machine, credential, &attempt) {
                Ok(value) => break Ok(value),
                Err((failure, message)) => {
                    // A rejected credential is answered by opening a session,
                    // once. A rejection happens before the host dispatches
                    // anything, so resending is safe even for a change that may
                    // not be resent. A credential that is simply wrong opens
                    // nothing and reports what the host said.
                    if !renewed
                        && matches!(
                            failure,
                            crate::remote::failure::RemoteFailure::Unauthorized { .. }
                        )
                    {
                        renewed = true;
                        self.sessions.forget(&machine.id);
                        session = self.open_session(&machine, &attempt);
                        if session.is_some() {
                            continue;
                        }
                    }
                    break Err(message);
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

    /// Ask the host for a session credential with the device's own. `None` when
    /// the host does not offer them, which leaves the device credential in use:
    /// an older host is never made to fail because of this.
    fn open_session(
        &self,
        machine: &StoredMachine,
        attempt: &Attempt<'_>,
    ) -> Option<session::SessionCredential> {
        let params = json!({});
        let opened = self.send(
            machine,
            &machine.token,
            &Attempt {
                method: "session.open",
                params: &params,
                retry: crate::remote::retry::Retry::Idempotent,
                request_id: None,
                // The proof still has to be signed: the host checks it before it
                // decides which credential was presented.
                key: attempt.key,
            },
        );
        let credential = opened
            .ok()
            .and_then(|result| session::credential_from(&result, now_millis()));
        if let Some(credential) = &credential {
            self.sessions.put(&machine.id, credential.clone());
        }
        credential
    }

    /// One call on one credential. Owns the tunnel lease, the resend decision and
    /// the health bookkeeping, so `request` can change the credential between two
    /// attempts without repeating any of it.
    fn send(
        &self,
        machine: &StoredMachine,
        credential: &str,
        attempt: &Attempt<'_>,
    ) -> Result<Value, (crate::remote::failure::RemoteFailure, String)> {
        use crate::remote::failure::RemoteFailure;
        // Each attempt asks for a fresh lease: a revival replaces the dead
        // tunnel, so the endpoint cannot be taken once and reused.
        loop {
            let tunnel_lease = match machine.ssh.as_ref() {
                Some(target) => match self.tunnels.endpoint(&machine.id, target) {
                    Ok(lease) => Some(lease),
                    Err(error) => {
                        // The tunnel itself would not come up.
                        match self.revive(&machine.id, &error) {
                            Some(wait) => {
                                std::thread::sleep(wait);
                                continue;
                            }
                            None => {
                                return Err((RemoteFailure::Unreachable, error));
                            }
                        }
                    }
                },
                None => None,
            };
            let endpoint = tunnel_lease
                .as_ref()
                .map(|lease| lease.endpoint.clone())
                .unwrap_or_else(|| machine.endpoint.clone());
            let response = rpc(
                &endpoint,
                credential,
                Some(&machine.environment_id),
                attempt.method,
                attempt.params.clone(),
                &Call {
                    retry: attempt.retry,
                    request_id: attempt.request_id,
                    key: attempt.key,
                },
            );
            match response {
                Ok(value) => {
                    self.health.note_success(&machine.id);
                    return Ok(value);
                }
                Err((failure, message)) => {
                    let rejected = matches!(failure, RemoteFailure::Unauthorized { .. });
                    // A request that changes something and cannot be tied to the
                    // host's own record of it is not sent twice: the answer that
                    // was lost may already have been an effect. A rejected
                    // credential is the exception — the host refused it before
                    // dispatching anything.
                    if !attempt.retry.resendable() && !rejected {
                        return Err((failure, unknown_outcome(attempt.method, &message)));
                    }
                    // A dead link is the only failure worth reviving; a rejected
                    // credential or a host error would answer the same twice.
                    if !reconnect::revivable(&message) {
                        if let Some(lease) = &tunnel_lease {
                            self.tunnels.invalidate(&machine.id, lease);
                        }
                        // A rejected credential says nothing about the machine's
                        // health: the caller may renew and succeed.
                        if !rejected {
                            self.health.note_offline(&machine.id, &message);
                        }
                        return Err((failure, message));
                    }
                    if let Some(lease) = &tunnel_lease {
                        self.tunnels.invalidate(&machine.id, lease);
                    }
                    match self.revive(&machine.id, &message) {
                        Some(wait) => std::thread::sleep(wait),
                        None => return Err((failure, message)),
                    }
                }
            }
        }
    }
}

/// One call's stable inputs, reused across the attempts that may change its
/// credential.
struct Attempt<'a> {
    method: &'a str,
    params: &'a Value,
    retry: crate::remote::retry::Retry,
    request_id: Option<&'a str>,
    key: Option<&'a device_key::DeviceKey>,
}

fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| i64::try_from(elapsed.as_millis()).unwrap_or(i64::MAX))
        .unwrap_or(0)
}

/// The header that carries a device's proof for one request.
pub const PROOF_HEADER: &str = "X-VibeGrid-Proof";

/// Sign one request for the wire: base64url of `{iat, jti, sig}`.
fn proof_header(
    key: &device_key::DeviceKey,
    method: &str,
    body: &str,
    environment_id: &str,
) -> String {
    let iat = now_seconds();
    let jti = uuid::Uuid::new_v4().to_string();
    let sig = key.sign_request(method, body, environment_id, iat, &jti);
    let proof = device_key::DeviceProof { iat, jti, sig };
    use base64::Engine;
    base64::engine::general_purpose::URL_SAFE_NO_PAD
        .encode(serde_json::to_vec(&proof).unwrap_or_default())
}

fn now_seconds() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| i64::try_from(elapsed.as_secs()).unwrap_or(i64::MAX))
        .unwrap_or(0)
}

/// What to say when a change may or may not have happened. Claiming it failed
/// is how a user repeats work the host already did.
fn unknown_outcome(method: &str, error: &str) -> String {
    format!(
        "{error} VibeGrid could not confirm whether {method} reached this computer. Check the result before trying again."
    )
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

impl Connections {
    fn start_ssh_job(
        self: &Arc<Self>,
        target: SshTarget,
        name: String,
        existing: Option<StoredMachine>,
        upgrade: bool,
    ) -> Result<String, String> {
        let job = Job::new();
        let id = job.view().id;
        {
            let mut jobs = self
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
        let state = self.clone();
        std::thread::spawn(move || {
            let prepared = (|| -> Result<(StoredMachine, Tunnel), String> {
                let askpass = job.askpass()?;
                let mut target = target;
                let mut machine = if let Some(mut existing) = existing {
                    if upgrade {
                        let platform = ssh::detect_platform(&target, &job, &askpass)?;
                        job.message("Updating VibeGrid Host on the machine…");
                        let output = ssh::run_script(
                            &target,
                            platform,
                            ssh::upgrade_script(platform, target.remote_port),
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
                    let platform = ssh::detect_platform(&target, &job, &askpass)?;
                    job.message("Installing or starting VibeGrid Host…");
                    let output = ssh::run_script(
                        &target,
                        platform,
                        ssh::bootstrap_script(platform),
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
                    let pair = ssh::run_script(
                        &target,
                        platform,
                        ssh::pairing_script(platform, &ssh::device_name()),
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
                    json!({"supportedProviders":protocol::supported_providers()}),
                    &Call::read(),
                )
                .map_err(|(_, message)| message)?;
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
                let _guard = state
                    .store
                    .lock()
                    .map_err(|_| "Connection store is locked")?;
                let path = state.store_path();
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

    pub fn ssh_begin(
        self: &Arc<Self>,
        target: String,
        name: String,
        port: Option<u16>,
    ) -> Result<String, String> {
        let target = ssh::validate_target(&target, port)?;
        self.start_ssh_job(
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

    pub fn ssh_reconnect(
        self: &Arc<Self>,
        machine_id: &str,
        upgrade: bool,
    ) -> Result<String, String> {
        let machine = {
            let _guard = self
                .store
                .lock()
                .map_err(|_| "Connection store is locked")?;
            read(&self.store_path(), self.tokens.as_ref())?
                .into_iter()
                .find(|m| m.id == machine_id)
                .ok_or("Machine is no longer connected")?
        };
        let target = machine
            .ssh
            .clone()
            .ok_or("This connection does not use SSH")?;
        self.start_ssh_job(target, machine.name.clone(), Some(machine), upgrade)
    }

    pub fn ssh_poll(&self, job_id: &str) -> Result<JobView, String> {
        Ok(self.job(job_id)?.view())
    }

    pub fn ssh_answer(&self, job_id: &str, prompt_id: &str, answer: String) -> Result<(), String> {
        self.job(job_id)?.answer(prompt_id, answer)
    }

    pub fn ssh_cancel(&self, job_id: &str) -> Result<(), String> {
        self.job(job_id)?.cancel();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    struct ReceivedRequest {
        headers: String,
        payload: Value,
        /// The exact bytes sent, which is what a device proof signs.
        body: String,
    }

    fn host_fixture(
        responses: Vec<Value>,
    ) -> (
        String,
        std::sync::mpsc::Receiver<ReceivedRequest>,
        std::thread::JoinHandle<()>,
    ) {
        use std::io::{BufRead, BufReader};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        let (sender, receiver) = std::sync::mpsc::channel();
        let server = std::thread::spawn(move || {
            for response in responses {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(std::time::Duration::from_secs(3)))
                    .unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut headers = String::new();
                let mut length = 0;
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    if line == "\r\n" {
                        break;
                    }
                    if let Some((key, value)) = line.split_once(':') {
                        if key.eq_ignore_ascii_case("content-length") {
                            length = value.trim().parse().unwrap();
                        }
                    }
                    headers.push_str(&line);
                }
                let mut body = vec![0; length];
                reader.read_exact(&mut body).unwrap();
                let _ = sender.send(ReceivedRequest {
                    headers,
                    payload: serde_json::from_slice(&body).unwrap(),
                    body: String::from_utf8_lossy(&body).into_owned(),
                });
                let body = response.to_string();
                write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{}", body.len(), body).unwrap();
            }
        });
        (endpoint, receiver, server)
    }

    /// A host whose answers are scripted as (status, body) pairs.
    fn status_host_fixture(
        responses: Vec<(u16, Value)>,
    ) -> (
        String,
        std::sync::mpsc::Receiver<ReceivedRequest>,
        std::thread::JoinHandle<()>,
    ) {
        use std::io::{BufRead, BufReader};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        let (sender, receiver) = std::sync::mpsc::channel();
        let server = std::thread::spawn(move || {
            for (status, response) in responses {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(std::time::Duration::from_secs(3)))
                    .unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut length = 0;
                let mut headers_text = String::new();
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    if line == "\r\n" {
                        break;
                    }
                    if let Some((key, value)) = line.split_once(':') {
                        if key.eq_ignore_ascii_case("content-length") {
                            length = value.trim().parse().unwrap();
                        }
                    }
                    headers_text.push_str(&line);
                }
                let mut body = vec![0; length];
                reader.read_exact(&mut body).unwrap();
                let _ = sender.send(ReceivedRequest {
                    headers: headers_text,
                    payload: serde_json::from_slice(&body).unwrap(),
                    body: String::from_utf8_lossy(&body).into_owned(),
                });
                let body = response.to_string();
                write!(stream, "HTTP/1.1 {status} X\r\nContent-Length: {}\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{}", body.len(), body).unwrap();
            }
        });
        (endpoint, receiver, server)
    }

    #[test]
    fn a_change_carries_one_request_id_across_its_retries_and_a_read_carries_none() {
        let dir = tempfile::tempdir().unwrap();
        let (endpoint, requests, server) = status_host_fixture(vec![
            (
                200,
                json!({"result": {"protocolVersion": 1, "environmentId": "env"}}),
            ),
            // The first attempt is refused for volume — the kind of failure that
            // says nothing about whether the host saw the request.
            (429, json!({"error": "Too many requests"})),
            (200, json!({"result": {"ok": true}})),
            (200, json!({"result": []})),
        ]);
        let tokens = MemoryTokens::default();
        let connections = Connections::with_tokens(dir.path(), Box::new(tokens));
        connections
            .connect("host".into(), endpoint, "a".repeat(43))
            .unwrap();
        let machine = connections.list().unwrap()[0].clone();

        connections
            .request(&machine.id, "files.create", json!({"path": "/tmp/x"}))
            .unwrap();
        connections
            .request(&machine.id, "files.list", json!({}))
            .unwrap();

        let describe = requests.recv().unwrap().payload;
        let first = requests.recv().unwrap().payload;
        let second = requests.recv().unwrap().payload;
        let read = requests.recv().unwrap().payload;
        server.join().unwrap();
        assert!(describe.get("requestId").is_none());
        // A change is one request id across both attempts.
        assert_eq!(first["requestId"], second["requestId"]);
        assert_eq!(first["requestId"].as_str().unwrap().len(), 36);
        // A read needs none: replaying it changes nothing.
        assert!(read.get("requestId").is_none());
    }

    /// The header a proof travels in, read back out of the raw request text.
    fn proof_of(request: &ReceivedRequest) -> Option<device_key::DeviceProof> {
        use base64::Engine;
        let header = request
            .headers
            .lines()
            .find(|line| {
                line.split_once(':')
                    .is_some_and(|(name, _)| name.eq_ignore_ascii_case(PROOF_HEADER))
            })?
            .split_once(':')?
            .1
            .trim();
        let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .decode(header)
            .unwrap();
        Some(serde_json::from_slice(&bytes).unwrap())
    }

    #[test]
    fn a_paired_device_signs_the_request_it_actually_sends() {
        let dir = tempfile::tempdir().unwrap();
        let (endpoint, requests, server) = status_host_fixture(vec![
            (
                200,
                json!({"result": {
                    "protocolVersion": 1,
                    "environmentId": "env",
                    // A host that checks a proof says so, which is what makes
                    // the device offer a key at all.
                    "capabilities": [capabilities::DEVICE_PROOF],
                }}),
            ),
            (200, json!({"result": {"bound": true}})),
            (200, json!({"result": []})),
        ]);
        let connections = Connections::with_tokens(dir.path(), Box::new(MemoryTokens::default()));
        connections
            .connect("host".into(), endpoint, "a".repeat(43))
            .unwrap();
        let machine = connections.list().unwrap()[0].clone();
        connections
            .request(&machine.id, "files.list", json!({}))
            .unwrap();

        let describe = requests.recv().unwrap();
        let enrol = requests.recv().unwrap();
        let read = requests.recv().unwrap();
        server.join().unwrap();

        // Nothing to prove before the host has a key for this device.
        assert!(proof_of(&describe).is_none());
        // The credential is bound to a key as soon as one exists, and every
        // request from then on carries a proof over the bytes it sends.
        assert_eq!(
            enrol.payload["method"], "devices.registerKey",
            "the key is offered before it is used"
        );
        let key = connections.device_key(&machine.id).unwrap();
        for request in [&enrol, &read] {
            let proof = proof_of(request).expect("a keyed device proves its requests");
            assert_eq!(proof.iat, now_seconds());
            device_key::verify_proof(
                key.public(),
                request.payload["method"].as_str().unwrap(),
                &request.body,
                "env",
                &proof,
                now_seconds(),
            )
            .unwrap();
        }
        // Each request is its own proof: nothing is replayable.
        assert_ne!(proof_of(&enrol).unwrap().jti, proof_of(&read).unwrap().jti);
        assert_eq!(proof_of(&read).unwrap().jti.len(), 36);
    }

    #[test]
    fn a_refused_credential_opens_a_session_instead_of_failing_the_call() {
        let dir = tempfile::tempdir().unwrap();
        let expiry = (now_seconds() + 12 * 60 * 60) * 1_000;
        let session_token = "s".repeat(43);
        let (endpoint, requests, server) = status_host_fixture(vec![
            (
                200,
                json!({"result": {
                    "protocolVersion": 1,
                    "environmentId": "env",
                    "capabilities": [capabilities::SESSION_CREDENTIAL],
                }}),
            ),
            // The host has stopped taking the long-lived credential for anything
            // but opening a session.
            (
                401,
                json!({"error": "This desktop must use a session credential."}),
            ),
            (
                200,
                json!({"result": {
                    "sessionToken": session_token.clone(),
                    "expiresAt": expiry,
                }}),
            ),
            (200, json!({"result": {"created": "a.txt"}})),
            (200, json!({"result": []})),
        ]);
        let connections = Connections::with_tokens(dir.path(), Box::new(MemoryTokens::default()));
        connections
            .connect("host".into(), endpoint, "a".repeat(43))
            .unwrap();
        let machine = connections.list().unwrap()[0].clone();

        // A change, which may not be resent: the refusal is the one failure that
        // proves nothing happened, so it is answered rather than reported.
        connections
            .request(&machine.id, "files.create", json!({"path": "/tmp/a.txt"}))
            .unwrap();
        connections
            .request(&machine.id, "files.list", json!({}))
            .unwrap();

        let _describe = requests.recv().unwrap();
        let refused = requests.recv().unwrap();
        let opened = requests.recv().unwrap();
        let retried = requests.recv().unwrap();
        let read = requests.recv().unwrap();
        server.join().unwrap();

        assert_eq!(refused.payload["method"], "files.create");
        assert_eq!(opened.payload["method"], "session.open");
        // The retry is the same request under the new credential, not a second
        // one: the id minted for the call survives the refresh.
        assert_eq!(retried.payload["method"], "files.create");
        assert_eq!(refused.payload["requestId"], retried.payload["requestId"]);
        assert!(refused.headers.contains(&"a".repeat(43)));
        assert!(retried.headers.contains(&session_token));
        // The next call needs no handshake at all: the session is held.
        assert_eq!(read.payload["method"], "files.list");
        assert!(read.headers.contains(&session_token));
    }

    #[test]
    fn connecting_again_works_after_the_host_stops_taking_the_long_lived_one() {
        let dir = tempfile::tempdir().unwrap();
        let session_token = "r".repeat(43);
        let (endpoint, requests, server) = status_host_fixture(vec![
            // The first handshake is refused: this device has opted into
            // session credentials, and its long-lived one no longer describes.
            (
                401,
                json!({"error": "This desktop must use a session credential."}),
            ),
            (
                200,
                json!({"result": {
                    "sessionToken": session_token.clone(),
                    "expiresAt": (now_seconds() + 12 * 60 * 60) * 1_000,
                }}),
            ),
            (
                200,
                json!({"result": {"protocolVersion": 1, "environmentId": "env", "name": "Server"}}),
            ),
            (200, json!({"result": []})),
        ]);
        let connections = Connections::with_tokens(dir.path(), Box::new(MemoryTokens::default()));
        // Adding the machine again must not dead-end at "the host rejected this
        // machine's credential", which would send the user round the same loop.
        let machine = connections
            .connect(String::new(), endpoint, "a".repeat(43))
            .unwrap();
        connections
            .request(&machine.id, "files.list", json!({}))
            .unwrap();

        let refused = requests.recv().unwrap();
        let opened = requests.recv().unwrap();
        let described = requests.recv().unwrap();
        let read = requests.recv().unwrap();
        server.join().unwrap();
        assert_eq!(refused.payload["method"], "environment.describe");
        assert_eq!(opened.payload["method"], "session.open");
        assert_eq!(described.payload["method"], "environment.describe");
        // The connection keeps the session it opened, so the first real request
        // does not spend another refusal to discover it.
        assert!(described.headers.contains(&session_token));
        assert!(read.headers.contains(&session_token));
    }

    #[test]
    fn connecting_again_presents_the_key_and_identity_it_already_knows() {
        let dir = tempfile::tempdir().unwrap();
        let store = dir.path().join("remote-machines.json");
        std::fs::write(
            &store,
            r#"[{"id":"old","name":"server","endpoint":"PLACEHOLDER","environmentId":"env-old","token":"private"}]"#,
        )
        .unwrap();
        use crate::remote::device_key::DeviceKeys;
        let device_keys = device_key::MemoryDeviceKeys::default();
        // A key this desktop already bound on that host.
        device_keys
            .set(
                "old",
                &device_key::DeviceKey::generate().to_secret().unwrap(),
            )
            .unwrap();
        let (endpoint, requests, server) = status_host_fixture(vec![(
            200,
            json!({"result": {"protocolVersion": 1, "environmentId": "env-old", "name": "Server"}}),
        )]);
        std::fs::write(
            &store,
            std::fs::read_to_string(&store)
                .unwrap()
                .replace("PLACEHOLDER", &endpoint),
        )
        .unwrap();
        let connections = Connections::with_parts(
            dir.path(),
            Box::new(MemoryTokens::default()),
            Box::new(device_keys),
        );
        connections
            .connect(String::new(), endpoint.clone(), "a".repeat(43))
            .unwrap();
        let describe = requests.recv().unwrap();
        server.join().unwrap();
        // The proof is signed for the host this desktop remembered, which is the
        // only identity it can know before the host has answered anything.
        let proof = proof_of(&describe).expect("a known device proves the handshake");
        let key = connections.device_key("old").unwrap();
        device_key::verify_proof(
            key.public(),
            "environment.describe",
            &describe.body,
            "env-old",
            &proof,
            now_seconds(),
        )
        .unwrap();
    }

    #[test]
    fn a_host_that_does_not_check_a_proof_is_left_as_it_was() {
        let dir = tempfile::tempdir().unwrap();
        // The old host advertises no capabilities at all, and has no
        // `devices.registerKey`: offering a key would be a failed request that
        // the health monitor counts against a perfectly healthy machine.
        let (endpoint, requests, server) = status_host_fixture(vec![
            (
                200,
                json!({"result": {"protocolVersion": 1, "environmentId": "env"}}),
            ),
            (200, json!({"result": []})),
        ]);
        let connections = Connections::with_tokens(dir.path(), Box::new(MemoryTokens::default()));
        connections
            .connect("old host".into(), endpoint, "a".repeat(43))
            .unwrap();
        let machine = connections.list().unwrap()[0].clone();
        assert!(connections.device_key(&machine.id).is_none());
        connections
            .request(&machine.id, "files.list", json!({}))
            .unwrap();

        let _describe = requests.recv().unwrap();
        let read = requests.recv().unwrap();
        server.join().unwrap();
        assert_eq!(read.payload["method"], "files.list");
        assert!(proof_of(&read).is_none());
    }

    #[test]
    fn the_committed_proof_is_one_this_desktop_signed_and_this_host_accepts() {
        // `host/testdata/device-proof.json` holds a request this desktop signed.
        // The host's verifier is asserted against the same file, so the two
        // canonical strings — the one signed here and the one rebuilt there —
        // cannot drift apart without one of the two tests failing.
        let fixture: Value = serde_json::from_slice(
            &std::fs::read(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../../host/testdata/device-proof.json"
            ))
            .unwrap(),
        )
        .unwrap();
        let jwk: device_key::DevicePublicJwk =
            serde_json::from_value(fixture["jwk"].clone()).unwrap();
        let proof: device_key::DeviceProof =
            serde_json::from_value(fixture["proof"].clone()).unwrap();
        let method = fixture["method"].as_str().unwrap();
        let body = fixture["body"].as_str().unwrap();
        let environment = fixture["environmentId"].as_str().unwrap();

        assert_eq!(jwk.thumbprint(), fixture["jkt"].as_str().unwrap());
        device_key::verify_proof(&jwk, method, body, environment, &proof, proof.iat).unwrap();
        // A body that changed after signing is still refused, which is what the
        // signature is for.
        assert!(device_key::verify_proof(
            &jwk,
            method,
            &body.replace("/tmp/fixture.txt", "/tmp/other.txt"),
            environment,
            &proof,
            proof.iat
        )
        .is_err());
    }

    /// The real thing: this client against a real host, over the real wire.
    ///
    /// Every other test here fakes one side. `scripts/test-remote-e2e.py` starts
    /// the packaged host on loopback, pairs a device through the host's own CLI,
    /// and runs this. It is ignored by default because it needs a built host.
    #[test]
    #[ignore = "needs a built host: python3 scripts/test-remote-e2e.py"]
    fn e2e_against_a_real_host() {
        let (Ok(url), Ok(token)) = (
            std::env::var("VIBEGRID_E2E_URL"),
            std::env::var("VIBEGRID_E2E_TOKEN"),
        ) else {
            panic!("run this through scripts/test-remote-e2e.py");
        };
        let dir = tempfile::tempdir().unwrap();
        let connections = Connections::with_tokens(dir.path(), Box::new(MemoryTokens::default()));
        let machine = connections
            .connect("E2E laptop".into(), url, token)
            .unwrap();
        // The handshake carries a proof signed for this host's identity, and the
        // host verified it before answering.
        let descriptor = connections
            .request(&machine.id, "environment.describe", json!({}))
            .unwrap();
        assert_eq!(
            descriptor.get("environmentId").and_then(Value::as_str),
            Some(machine.environment_id.as_str())
        );

        // Reads the real host answers without any project on it.
        let projects = connections
            .request(&machine.id, "projects.list", json!({}))
            .unwrap();
        assert!(projects.is_array(), "projects.list: {projects}");

        // A paired device is one this client holds the key for, as the *host*
        // sees it: same fingerprint, same "proves itself" answer.
        let devices = connections.devices(&machine.id).unwrap();
        assert_eq!(devices.len(), 1, "{devices:?}");
        assert!(devices[0].has_key, "{devices:?}");
        assert!(devices[0].current, "{devices:?}");
        assert!(devices[0].key_id.is_some(), "{devices:?}");

        // Session credentials, over the real wire: the host issues one, and from
        // then on refuses the long-lived credential for anything but another
        // session. The next request therefore costs a refusal and a renewal
        // inside this client, and still answers.
        let session = connections
            .request(&machine.id, "session.open", json!({}))
            .unwrap();
        assert!(session.get("sessionToken").is_some(), "{session}");
        let after = connections
            .request(&machine.id, "environment.describe", json!({}))
            .unwrap();
        assert_eq!(
            after.get("environmentId").and_then(Value::as_str),
            Some(machine.environment_id.as_str())
        );

        // And the revocation a desktop asks for itself, with whichever
        // credential it is using — the short-lived one by now.
        assert!(connections
            .revoke_device(&machine.id, &devices[0].id)
            .unwrap_or_else(|error| panic!("revoke failed: {error}")));
    }

    #[test]
    fn an_unkeyed_machine_sends_no_proof() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("remote-machines.json");
        std::fs::write(&path, r#"[{"id":"old","name":"server","endpoint":"https://host.example","environmentId":"env","token":"private"}]"#).unwrap();
        let connections = Connections::with_tokens(dir.path(), Box::new(MemoryTokens::default()));
        // A machine from a store written before proofs has no key, and adds
        // none by itself: only pairing or enrolment does.
        assert!(connections.device_key("old").is_none());
    }

    #[test]
    fn existing_store_remains_compatible_and_credentials_are_private() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("remote-machines.json");
        std::fs::write(&path, r#"[{"id":"old","name":"server","endpoint":"https://host.example","environmentId":"env","token":"private"}]"#).unwrap();
        let tokens = MemoryTokens::default();
        let connections = Connections::with_tokens(dir.path(), Box::new(tokens.clone()));
        let machine = connections.machine_for_environment("env").unwrap();
        assert_eq!(machine.id, "old");
        assert_eq!(machine.ssh, None);
        assert!(!serde_json::to_string(&machine).unwrap().contains("private"));
        assert!(!format!("{connections:?}").contains("private"));
        assert_eq!(tokens.get("old").unwrap().as_deref(), Some("private"));
        assert!(!std::fs::read_to_string(&path).unwrap().contains("private"));
        connections.disconnect("old").unwrap();
        assert!(connections.list().unwrap().is_empty());
        assert_eq!(tokens.get("old").unwrap(), None);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "[]");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(path).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
    }

    #[test]
    fn a_legacy_store_file_moves_its_token_into_the_credential_store() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("remote-machines.json");
        std::fs::write(&path, r#"[{"id":"old","name":"server","endpoint":"https://host.example","environmentId":"env","token":"private"}]"#).unwrap();
        let tokens = MemoryTokens::default();
        let connections = Connections::with_tokens(dir.path(), Box::new(tokens.clone()));
        assert_eq!(connections.list().unwrap().len(), 1);
        let on_disk = std::fs::read_to_string(&path).unwrap();
        assert!(!on_disk.contains("private"), "{on_disk}");
        assert!(!on_disk.contains("token"), "{on_disk}");
        assert_eq!(tokens.get("old").unwrap().as_deref(), Some("private"));
    }

    #[test]
    fn a_machine_without_its_credential_refuses_to_send_requests() {
        let descriptor = json!({ "result": { "protocolVersion": 1, "environmentId": "env" } });
        let (url, _, server) = host_fixture(vec![descriptor]);
        let dir = tempfile::tempdir().unwrap();
        let tokens = MemoryTokens::default();
        let connections = Connections::with_tokens(dir.path(), Box::new(tokens.clone()));
        let machine = connections.connect("".into(), url, "a".repeat(43)).unwrap();
        tokens.delete(&machine.id).unwrap();
        let error = connections
            .request(&machine.id, "projects.list", json!({}))
            .unwrap_err();
        assert!(error.contains("credential is missing"), "{error}");
        server.join().unwrap();
    }

    #[test]
    fn connecting_same_host_keeps_identity_and_scopes_authenticated_requests() {
        let descriptor =
            json!({ "result": { "protocolVersion": 1, "environmentId": "env", "name": "Server" }});
        let (url, requests, server) = host_fixture(vec![
            descriptor.clone(),
            descriptor,
            json!({ "result": { "projects": [] } }),
            json!({ "result": { "protocolVersion": 1, "environmentId": "replacement" } }),
        ]);
        let dir = tempfile::tempdir().unwrap();
        let connections = Connections::with_tokens(dir.path(), Box::new(MemoryTokens::default()));
        let token = "a".repeat(43);
        let first = connections
            .connect("".into(), url.clone(), token.clone())
            .unwrap();
        assert_eq!(first.name, "Server");
        let second = connections
            .connect(" New name ".into(), url, token.clone())
            .unwrap();
        assert_eq!(first.id, second.id);
        assert_eq!(second.name, "New name");
        assert_eq!(connections.list().unwrap().len(), 1);
        assert_eq!(
            connections
                .request(&first.id, "projects.list", json!({}))
                .unwrap(),
            json!({ "projects": [] })
        );
        let error = connections
            .request(&first.id, "environment.describe", json!({}))
            .unwrap_err();
        assert!(error.starts_with("Host identity changed"));
        server.join().unwrap();
        let requests: Vec<_> = requests.iter().collect();
        assert_eq!(requests.len(), 4);
        for request in &requests {
            assert!(request.headers.starts_with("POST /rpc HTTP/1.1"));
            assert!(request
                .headers
                .contains(&format!("Authorization: Bearer {token}")));
            assert_eq!(request.payload["version"], 1);
        }
        assert_eq!(requests[0].payload["environmentId"], Value::Null);
        assert_eq!(requests[2].payload["environmentId"], "env");
        assert_eq!(requests[2].payload["method"], "projects.list");
        assert!(requests[3].payload["params"]["supportedProviders"]
            .as_array()
            .unwrap()
            .contains(&json!("devin")));
    }

    #[test]
    fn incompatible_pairing_does_not_create_a_machine() {
        let (url, _, server) = host_fixture(vec![
            json!({ "result": { "protocolVersion": 2, "environmentId": "env" } }),
        ]);
        let dir = tempfile::tempdir().unwrap();
        let connections = Connections::with_tokens(dir.path(), Box::new(MemoryTokens::default()));
        assert!(connections
            .connect("".into(), url, "a".repeat(43))
            .unwrap_err()
            .contains("incompatible"));
        server.join().unwrap();
        assert!(connections.list().unwrap().is_empty());
        assert!(!dir.path().join("remote-machines.json").exists());
    }

    #[test]
    fn invalid_store_and_unknown_remote_operations_never_fall_back() {
        let dir = tempfile::tempdir().unwrap();
        let connections = Connections::with_tokens(dir.path(), Box::new(MemoryTokens::default()));
        assert_eq!(
            connections
                .request("missing", "git.arbitrary", json!({}))
                .unwrap_err(),
            "Unsupported remote operation"
        );
        assert_eq!(
            connections
                .request("missing", "files.read", json!({ "path": "/tmp/private" }))
                .unwrap_err(),
            "Machine is no longer connected"
        );
        std::fs::write(connections.store_path(), "invalid").unwrap();
        assert!(connections.list().is_err());
        assert!(connections.disconnect("missing").is_err());
        assert_eq!(
            std::fs::read_to_string(connections.store_path()).unwrap(),
            "invalid"
        );
    }

    #[test]
    fn remote_paths_round_trip_unix_drives_and_unc_roots() {
        for (host, normalized, qualified) in [
            (
                "/home/user/repo",
                "/home/user/repo",
                "remote://env/home/user/repo",
            ),
            (
                r"C:\Users\Nick\repo",
                "C:/Users/Nick/repo",
                "remote://env/C:/Users/Nick/repo",
            ),
            (
                r"\\server\share\repo",
                "//server/share/repo",
                "remote://env//server/share/repo",
            ),
            ("/", "/", "remote://env/"),
            ("C:", "C:", "remote://env/C:"),
        ] {
            assert_eq!(remote_path("env", host), qualified);
            let parsed = parse_remote_path(qualified).unwrap();
            assert_eq!(parsed.environment_id, "env");
            assert_eq!(parsed.host_path, normalized);
        }
        assert!(parse_remote_path("/local/repo").is_none());
        assert!(parse_remote_path("remote://env").is_none());
        assert!(parse_remote_path("remote:///repo").is_none());
    }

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
            "projects.setFolders",
            "tasks.stop",
            "settings.get",
            "settings.set",
        ] {
            assert!(supported_remote_method(method), "{method}");
        }
        assert!(!supported_remote_method("git.arbitrary"));
        // A method a host implements but the desktop will not forward is a
        // feature that looks built and never runs, so every method the web and
        // native shells call has to be allowed here.
        for method in [
            "projects.list",
            "projects.browse",
            "projects.open",
            "environment.describe",
            "commands.dispatch",
        ] {
            assert!(supported_remote_method(method), "{method}");
        }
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

    fn exchange_fixture(
        responses: Vec<(u16, Value)>,
    ) -> (
        String,
        std::sync::mpsc::Receiver<ReceivedRequest>,
        std::thread::JoinHandle<()>,
    ) {
        use std::io::{BufRead, BufReader};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        let (sender, receiver) = std::sync::mpsc::channel();
        let server = std::thread::spawn(move || {
            for (status, response) in responses {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(std::time::Duration::from_secs(3)))
                    .unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut headers = String::new();
                let mut length = 0;
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    if line == "\r\n" {
                        break;
                    }
                    if let Some((key, value)) = line.split_once(':') {
                        if key.eq_ignore_ascii_case("content-length") {
                            length = value.trim().parse().unwrap();
                        }
                    }
                    headers.push_str(&line);
                }
                let mut body = vec![0; length];
                reader.read_exact(&mut body).unwrap();
                let _ = sender.send(ReceivedRequest {
                    headers,
                    payload: serde_json::from_slice(&body).unwrap(),
                    body: String::from_utf8_lossy(&body).into_owned(),
                });
                let body = response.to_string();
                write!(stream, "HTTP/1.1 {status} X\r\nContent-Length: {}\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{}", body.len(), body).unwrap();
            }
        });
        (endpoint, receiver, server)
    }

    #[test]
    fn pairing_again_revokes_the_credential_it_replaces() {
        let store = tempfile::tempdir().unwrap();
        let path = store.path().join("remote-machines.json");
        std::fs::write(
            &path,
            r#"[{"id":"old","name":"Server","endpoint":"PLACEHOLDER","environmentId":"env","token":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","kind":"tunnel"}]"#,
        )
        .unwrap();
        let token = "c".repeat(43);
        let (url, requests, server) = exchange_fixture(vec![
            (
                200,
                json!({ "result": {
                    "protocolVersion": 1, "environmentId": "env", "name": "Server",
                    "capabilities": ["sessions", "tunnel.v2"],
                    "device": { "id": "device-2", "name": "New laptop", "token": token }
                }}),
            ),
            // The old credential is revoked with the credential that still owns it.
            (200, json!({ "result": { "revoked": true } })),
        ]);
        std::fs::write(
            &path,
            std::fs::read_to_string(&path)
                .unwrap()
                .replace("PLACEHOLDER", &url),
        )
        .unwrap();
        let connections = Connections::with_tokens(store.path(), Box::new(MemoryTokens::default()));
        connections
            .pair_tunnel_endpoint(String::new(), url, "ab-cd ef23".into())
            .unwrap();
        let _pair = requests.recv().unwrap();
        let revoke = requests.recv().unwrap();
        server.join().unwrap();
        // An orphan credential stays valid on the host with nobody holding it,
        // and only a manual revoke clears it.
        assert_eq!(revoke.payload["method"], "devices.revokeSelf");
        assert!(revoke.headers.contains(&"b".repeat(43)));
        assert_eq!(connections.list().unwrap()[0].id, "old");
    }

    #[test]
    fn tunnel_pairing_stores_a_tunnel_machine_without_sending_a_credential() {
        let token = "b".repeat(43);
        let (url, requests, server) = exchange_fixture(vec![(
            200,
            json!({ "result": {
                "protocolVersion": 1, "environmentId": "env", "name": "Server",
                "capabilities": ["sessions", "tunnel.v2"],
                "device": { "id": "device", "name": "New laptop", "token": token }
            }}),
        )]);
        let dir = tempfile::tempdir().unwrap();
        let connections = Connections::with_tokens(dir.path(), Box::new(MemoryTokens::default()));
        let machine = connections
            .pair_tunnel_endpoint("New laptop".into(), url, "ab-cd ef23".into())
            .unwrap();
        assert_eq!(machine.kind, MachineKind::Tunnel);
        assert_eq!(machine.name, "New laptop");
        assert_eq!(machine.environment_id, "env");
        assert_eq!(machine.ssh, None);
        assert_eq!(
            serde_json::to_value(&machine).unwrap()["kind"],
            json!("tunnel")
        );
        assert!(!serde_json::to_string(&machine).unwrap().contains(&token));
        server.join().unwrap();
        let request = requests.recv().unwrap();
        assert!(request.headers.starts_with("POST /rpc HTTP/1.1"));
        assert!(!request
            .headers
            .to_ascii_lowercase()
            .contains("authorization"));
        assert_eq!(request.payload["version"], 1);
        assert_eq!(request.payload["method"], "pair.exchange");
        assert_eq!(request.payload["params"]["code"], "ab-cd ef23");
        assert_eq!(request.payload["params"]["deviceName"], "New laptop");
        assert!(request.payload.get("environmentId").is_none());
    }

    #[test]
    fn tunnel_pairing_rejects_unsupported_hosts_and_writes_nothing() {
        let cases = [
            (
                json!({ "result": { "protocolVersion": 2, "environmentId": "env",
                    "capabilities": ["tunnel.v2"], "device": { "token": "c".repeat(43) } } }),
                "Update VibeGrid Host",
            ),
            (
                json!({ "result": { "protocolVersion": 1, "environmentId": "env",
                    "capabilities": ["sessions"], "device": { "token": "c".repeat(43) } } }),
                "Update VibeGrid Host",
            ),
            (
                json!({ "result": { "protocolVersion": 1, "environmentId": "",
                    "capabilities": ["tunnel.v2"], "device": { "token": "c".repeat(43) } } }),
                "Host identity",
            ),
            (
                json!({ "result": { "protocolVersion": 1, "environmentId": "env",
                    "capabilities": ["tunnel.v2"], "device": { "token": "short" } } }),
                "credential",
            ),
        ];
        for (response, message) in cases {
            let (url, _, server) = exchange_fixture(vec![(200, response)]);
            let dir = tempfile::tempdir().unwrap();
            let connections =
                Connections::with_tokens(dir.path(), Box::new(MemoryTokens::default()));
            let error = connections
                .pair_tunnel_endpoint("".into(), url, "code".into())
                .unwrap_err();
            assert!(error.contains(message), "{error}");
            assert!(connections.list().unwrap().is_empty());
            assert!(!dir.path().join("remote-machines.json").exists());
            server.join().unwrap();
        }
    }

    #[test]
    fn tunnel_pairing_reuses_the_environment_record_and_reports_rejections() {
        let first = "b".repeat(43);
        let second = "c".repeat(43);
        let (url, _, server) = exchange_fixture(vec![
            (
                200,
                json!({ "result": { "protocolVersion": 1, "environmentId": "env",
                    "name": "Server", "capabilities": ["tunnel.v2"],
                    "device": { "token": first } } }),
            ),
            (
                401,
                json!({ "error": "Pairing code is invalid or expired" }),
            ),
            (
                200,
                json!({ "result": { "protocolVersion": 1, "environmentId": "env",
                    "name": "Server", "capabilities": ["tunnel.v2"],
                    "device": { "token": second } } }),
            ),
        ]);
        let dir = tempfile::tempdir().unwrap();
        let connections = Connections::with_tokens(dir.path(), Box::new(MemoryTokens::default()));
        let first_machine = connections
            .pair_tunnel_endpoint("".into(), url.clone(), "code".into())
            .unwrap();
        assert_eq!(first_machine.name, "Server");
        let rejected = connections
            .pair_tunnel_endpoint("".into(), url.clone(), "expired".into())
            .unwrap_err();
        assert!(rejected.contains("Pairing code is invalid or expired"));
        let second_machine = connections
            .pair_tunnel_endpoint("Renamed".into(), url, "code".into())
            .unwrap();
        assert_eq!(second_machine.id, first_machine.id);
        assert_eq!(second_machine.name, "Renamed");
        assert_eq!(connections.list().unwrap().len(), 1);
        server.join().unwrap();
    }

    #[test]
    fn legacy_rows_default_to_url_and_public_kinds_derive_from_the_transport() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("remote-machines.json");
        std::fs::write(&path, r#"[{"id":"old","name":"server","endpoint":"https://host.example","environmentId":"env","token":"private"}]"#).unwrap();
        let connections = Connections::with_tokens(dir.path(), Box::new(MemoryTokens::default()));
        let machine = connections.list().unwrap().remove(0);
        assert_eq!(machine.kind, MachineKind::Url);
        let ssh = SshTarget {
            target: "me@server".into(),
            port: None,
            remote_port: 3774,
        };
        let stored = StoredMachine {
            id: "ssh".into(),
            name: "server".into(),
            endpoint: "ssh://me@server".into(),
            environment_id: "env".into(),
            token: "private".into(),
            kind: MachineKind::Url,
            ssh: Some(ssh),
        };
        assert_eq!(stored.public().kind, MachineKind::Ssh);
        let tunnel = StoredMachine {
            kind: MachineKind::Tunnel,
            ssh: None,
            ..stored
        };
        assert_eq!(tunnel.public().kind, MachineKind::Tunnel);
    }
}
