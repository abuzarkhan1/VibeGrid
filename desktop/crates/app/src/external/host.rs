//! The loopback service outside MCP clients reach through the
//! `vibegrid-external` sidecar. The model (integrations, pairing, credentials,
//! tool policy, audit) lives in the parent module; this service binds the
//! endpoint, persists the store, and hands tool calls to whichever surface
//! owns the live workspace through an event channel.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::thread::JoinHandle;
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tokio::sync::oneshot;

use super::{
    authenticate, authorize_tool, canonical_project_id, constant_time_eq, create_integration,
    hash_secret, mark_used, pair_integrations, parse_store, regenerate_pairing, revoke,
    state as integration_state, store_bytes, truncate_messages, AuditEntry, AuditResult, AuthError,
    ExternalStore, Integration, IntegrationState, PairError, PolicyError, Scope, Tool,
    READ_MAX_BYTES, STORE_VERSION,
};
use crate::browser_vault::files::{read_private, write_private};

const MAX_HEADER_BYTES: usize = 16 * 1024;
const MAX_BODY_BYTES: usize = 256 * 1024;
const STORE_MAX: usize = 1024 * 1024;
const READ_TIMEOUT: Duration = Duration::from_secs(10);
const CALL_WAIT: Duration = Duration::from_secs(30);
const PENDING_CAP: usize = 32;
const AUDIT_PAGE: usize = 200;
const EVENT_CAP: usize = 64;
const PAIR_WINDOW_MS: i64 = 60_000;
const PAIR_MAX_FAILURES: usize = 10;

/// A tool call for the app to answer with [`ExternalHost::respond`].
#[derive(Clone, Debug)]
pub struct ExternalCall {
    pub id: String,
    pub command_id: String,
    pub tool: Tool,
    pub arguments: Value,
    pub integration_id: String,
    pub deferred_project: bool,
}

impl ExternalCall {
    /// The shape both surfaces' request events carry.
    pub fn event(&self) -> Value {
        json!({
            "id": self.id,
            "commandId": self.command_id,
            "method": self.tool.name(),
            "params": {
                "tool": self.tool.name(),
                "arguments": self.arguments,
                "integrationId": self.integration_id,
                "deferredProject": self.deferred_project,
            },
        })
    }
}

/// What the owning surface reads from the service.
#[derive(Clone, Debug)]
pub enum Event {
    /// An outside client called a tool; answer with the call's `id`.
    Request(ExternalCall),
    /// An integration was created, paired, revoked or used.
    Changed,
}

pub type EventReceiver = async_channel::Receiver<Event>;

struct Inner {
    store: ExternalStore,
    instance_id: String,
    pending: HashMap<String, oneshot::Sender<Value>>,
    /// Timestamps of refused pairing codes inside the current window.
    pair_failures: Vec<i64>,
}

pub struct ExternalHost {
    inner: Mutex<Inner>,
    directory: PathBuf,
    endpoint: String,
    endpoint_file: PathBuf,
    /// The sidecar command printed with a pairing code.
    binary: String,
    events: async_channel::Sender<Event>,
    runtime: std::sync::OnceLock<tokio::runtime::Runtime>,
    stop: Arc<AtomicBool>,
    handle: Mutex<Option<JoinHandle<()>>>,
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as i64)
        .unwrap_or(0)
}

fn load_store(path: &Path) -> ExternalStore {
    match read_private(path, STORE_MAX) {
        Ok(Some(bytes)) => parse_store(&bytes).unwrap_or_default(),
        _ => ExternalStore::default(),
    }
}

fn persist(directory: &Path, store: &ExternalStore) -> Result<(), String> {
    write_private(
        directory,
        &directory.join("external.json"),
        &store_bytes(store),
    )
}

impl ExternalHost {
    /// Binds `127.0.0.1:0`, writes `<directory>/external-endpoint.json` and
    /// serves until dropped. `binary` is the sidecar a pairing command names.
    pub fn open(directory: PathBuf, binary: String) -> Result<(Arc<Self>, EventReceiver), String> {
        let endpoint_file = directory.join("external-endpoint.json");
        let store = load_store(&directory.join("external.json"));
        let listener = TcpListener::bind(("127.0.0.1", 0))
            .map_err(|_| "The external access endpoint is unavailable.".to_string())?;
        listener
            .set_nonblocking(true)
            .map_err(|_| "The external access endpoint is unavailable.".to_string())?;
        let endpoint = format!(
            "http://{}",
            listener
                .local_addr()
                .map_err(|_| "The external access endpoint is unavailable.".to_string())?
        );
        let instance_id = uuid::Uuid::new_v4().simple().to_string();
        let endpoint_payload = json!({
            "endpoint": endpoint,
            "instance_id": instance_id,
            "pid": std::process::id(),
            "started_at": now_ms(),
            "version": STORE_VERSION,
        });
        write_private(
            &directory,
            &endpoint_file,
            endpoint_payload.to_string().as_bytes(),
        )
        .map_err(|_| "The external endpoint file could not be written.".to_string())?;
        let (events, receiver) = async_channel::bounded(EVENT_CAP);
        let host = Arc::new(Self {
            inner: Mutex::new(Inner {
                store,
                instance_id,
                pending: HashMap::new(),
                pair_failures: Vec::new(),
            }),
            directory,
            endpoint,
            endpoint_file,
            binary,
            events,
            runtime: std::sync::OnceLock::new(),
            stop: Arc::new(AtomicBool::new(false)),
            handle: Mutex::new(None),
        });
        let weak: Weak<Self> = Arc::downgrade(&host);
        let serving = host.stop.clone();
        let handle = std::thread::Builder::new()
            .name("vibegrid-external".into())
            .spawn(move || {
                while !serving.load(Ordering::SeqCst) {
                    match listener.accept() {
                        Ok((stream, _)) => {
                            let _ = stream.set_read_timeout(Some(READ_TIMEOUT));
                            let Some(host) = weak.upgrade() else {
                                break;
                            };
                            std::thread::spawn(move || {
                                let mut stream = stream;
                                host.serve(&mut stream);
                            });
                        }
                        Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                            std::thread::sleep(Duration::from_millis(5));
                        }
                        Err(_) => break,
                    }
                }
            })
            .map_err(|_| "The external access service could not start.".to_string())?;
        if let Ok(mut slot) = host.handle.lock() {
            *slot = Some(handle);
        }
        Ok((host, receiver))
    }

    /// The loopback endpoint outside clients and the sidecar reach.
    pub fn endpoint(&self) -> &str {
        &self.endpoint
    }

    fn runtime(&self) -> Result<&tokio::runtime::Runtime, String> {
        if let Some(runtime) = self.runtime.get() {
            return Ok(runtime);
        }
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .thread_name("vibegrid-external")
            .enable_all()
            .build()
            .map_err(|_| "External access is unavailable.".to_string())?;
        Ok(self.runtime.get_or_init(|| runtime))
    }

    fn persist_locked(&self, inner: &Inner) -> Result<(), String> {
        persist(&self.directory, &inner.store)
    }

    fn changed(&self) {
        let _ = self.events.try_send(Event::Changed);
    }

    pub fn list(&self) -> Vec<IntegrationView> {
        let Ok(inner) = self.inner.lock() else {
            return Vec::new();
        };
        let now = now_ms();
        inner
            .store
            .integrations
            .iter()
            .map(|record| IntegrationView::from_record(record, now))
            .collect()
    }

    pub fn create(
        &self,
        name: &str,
        project_ids: Vec<String>,
        scopes: Vec<String>,
        expiry_days: i64,
    ) -> Result<Value, String> {
        let mut parsed = Vec::new();
        for key in &scopes {
            match Scope::parse(key) {
                Some(scope) => parsed.push(scope),
                None => return Err("That permission is no longer supported.".into()),
            }
        }
        let (record, code) = create_integration(name, project_ids, parsed, expiry_days, now_ms())?;
        let id = record.id.clone();
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| "External access is unavailable.".to_string())?;
        inner.store.integrations.push(record);
        self.persist_locked(&inner)?;
        drop(inner);
        self.changed();
        Ok(json!({
            "id": id,
            "pairingCode": code,
            "command": self.pair_command(&code),
        }))
    }

    pub fn regenerate(&self, id: &str) -> Result<Value, String> {
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| "External access is unavailable.".to_string())?;
        let code = {
            let record = inner
                .store
                .integrations
                .iter_mut()
                .find(|record| record.id == id)
                .ok_or_else(|| "That integration no longer exists.".to_string())?;
            if record.revoked_at.is_some() {
                return Err("This integration was revoked.".into());
            }
            regenerate_pairing(record, now_ms())
        };
        self.persist_locked(&inner)?;
        drop(inner);
        self.changed();
        Ok(json!({"pairingCode": code, "command": self.pair_command(&code)}))
    }

    pub fn revoke(&self, id: &str) -> Result<(), String> {
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| "External access is unavailable.".to_string())?;
        {
            let record = inner
                .store
                .integrations
                .iter_mut()
                .find(|record| record.id == id)
                .ok_or_else(|| "That integration no longer exists.".to_string())?;
            revoke(record, now_ms());
        }
        self.persist_locked(&inner)?;
        drop(inner);
        self.changed();
        Ok(())
    }

    pub fn audit(&self, limit: usize) -> Value {
        let Ok(inner) = self.inner.lock() else {
            return json!([]);
        };
        json!(inner.store.audit.tail(limit.clamp(1, AUDIT_PAGE)))
    }

    /// Answers the call `id` the app was given; false when it is gone.
    pub fn respond(&self, id: &str, response: Value) -> bool {
        let Ok(mut inner) = self.inner.lock() else {
            return false;
        };
        match inner.pending.remove(id) {
            Some(reply) => reply.send(response).is_ok(),
            None => false,
        }
    }

    fn pair_command(&self, code: &str) -> String {
        format!(
            "{} pair {code} --endpoint {}",
            quote(&self.binary),
            self.endpoint_file.to_string_lossy()
        )
    }

    fn pair(&self, body: &[u8]) -> (u16, Value) {
        let Ok(payload) = serde_json::from_slice::<Value>(body) else {
            return (400, failed("Malformed request."));
        };
        let code = payload["code"].as_str().unwrap_or("");
        let mut inner = match self.inner.lock() {
            Ok(inner) => inner,
            Err(_) => return (503, failed("External access is unavailable.")),
        };
        let now = now_ms();
        inner
            .pair_failures
            .retain(|at| now.saturating_sub(*at) < PAIR_WINDOW_MS);
        if inner.pair_failures.len() >= PAIR_MAX_FAILURES {
            return (
                429,
                failed("Too many pairing attempts. Wait a minute and try again."),
            );
        }
        match pair_integrations(&mut inner.store.integrations, code, now) {
            Ok(paired) => {
                inner.pair_failures.clear();
                let name = inner
                    .store
                    .integrations
                    .iter()
                    .find(|record| record.id == paired.integration_id)
                    .map(|record| record.name.clone())
                    .unwrap_or_default();
                if let Err(error) = self.persist_locked(&inner) {
                    return (500, failed(&error));
                }
                let answer = json!({
                    "ok": true,
                    "integrationId": paired.integration_id,
                    "name": name,
                    "credential": paired.credential,
                    "endpoint": self.endpoint,
                    "instanceId": inner.instance_id,
                });
                drop(inner);
                self.changed();
                (200, answer)
            }
            Err(PairError::Expired) => (410, failed("This code has expired.")),
            Err(PairError::Revoked) => (403, failed("This integration was revoked.")),
            Err(PairError::Invalid) => {
                inner.pair_failures.push(now);
                (401, failed("That code is not valid."))
            }
        }
    }

    fn call(&self, credential: &str, body: &[u8]) -> (u16, Value) {
        let Ok(payload) = serde_json::from_slice::<Value>(body) else {
            return (400, failed("Malformed request."));
        };
        let Some(tool) = payload["tool"].as_str().and_then(Tool::parse) else {
            return (404, failed("Unknown tool."));
        };
        let arguments = payload
            .get("arguments")
            .cloned()
            .unwrap_or_else(|| json!({}));
        if !arguments.is_object() {
            return (400, failed("Arguments must be an object."));
        }
        let request_id = payload["requestId"].as_str().unwrap_or("").to_string();
        let now = now_ms();
        let presented = hash_secret(credential);
        let mut inner = match self.inner.lock() {
            Ok(inner) => inner,
            Err(_) => return (503, failed("External access is unavailable.")),
        };
        let Some(index) = inner.store.integrations.iter().position(|record| {
            record
                .credential_sha256
                .as_deref()
                .map(|stored| constant_time_eq(stored.as_bytes(), presented.as_bytes()))
                .unwrap_or(false)
        }) else {
            return (401, failed("Unauthorized."));
        };
        match authenticate(&inner.store.integrations[index], credential, now) {
            Ok(()) => {}
            Err(AuthError::Expired) => return (410, failed("This integration has expired.")),
            Err(AuthError::Revoked) => return (403, failed("This integration was revoked.")),
            Err(AuthError::Unauthorized) => return (401, failed("Unauthorized.")),
        }
        let integration_id = inner.store.integrations[index].id.clone();
        let provided_project = arguments
            .get("projectId")
            .and_then(Value::as_str)
            .and_then(canonical_project_id);
        let record = &inner.store.integrations[index];
        if let Some(project) = provided_project.as_deref() {
            if let Err(error) = authorize_tool(record, tool, Some(project)) {
                let message = policy_message(error);
                inner.store.audit.push(AuditEntry::new(
                    now,
                    &integration_id,
                    tool.name(),
                    provided_project.clone(),
                    AuditResult::Denied,
                ));
                let _ = self.persist_locked(&inner);
                return (403, failed(&message));
            }
        } else if let Some(scope) = tool.scope() {
            if !record.scopes.contains(&scope) {
                inner.store.audit.push(AuditEntry::new(
                    now,
                    &integration_id,
                    tool.name(),
                    None,
                    AuditResult::Denied,
                ));
                let _ = self.persist_locked(&inner);
                return (
                    403,
                    failed(&policy_message(PolicyError::MissingScope(scope))),
                );
            }
        }
        if !request_id.is_empty() {
            if let Some(stored) = inner
                .store
                .idempotency
                .get(&integration_id, &request_id, now)
            {
                inner.store.audit.push(AuditEntry::new(
                    now,
                    &integration_id,
                    tool.name(),
                    provided_project.clone(),
                    AuditResult::Replayed,
                ));
                let _ = self.persist_locked(&inner);
                let result = serde_json::from_str::<Value>(&stored).unwrap_or(Value::Null);
                return (200, json!({"ok": true, "result": result}));
            }
        }
        if inner.pending.len() >= PENDING_CAP {
            return (503, failed("VibeGrid is busy. Try again."));
        }
        let id = uuid::Uuid::new_v4().to_string();
        let (sender, receiver) = oneshot::channel();
        inner.pending.insert(id.clone(), sender);
        let call = ExternalCall {
            id: id.clone(),
            command_id: request_id.clone(),
            tool,
            arguments,
            integration_id: integration_id.clone(),
            deferred_project: provided_project.is_none() && tool.requires_project(),
        };
        drop(inner);
        if self.events.try_send(Event::Request(call)).is_err() {
            self.take_pending(&id);
            return (503, failed("VibeGrid is busy. Try again."));
        }
        let Ok(runtime) = self.runtime() else {
            self.take_pending(&id);
            return (503, failed("External access is unavailable."));
        };
        let answer = runtime.block_on(async { tokio::time::timeout(CALL_WAIT, receiver).await });
        let mut inner = match self.inner.lock() {
            Ok(inner) => inner,
            Err(_) => return (503, failed("External access is unavailable.")),
        };
        let response = match answer {
            Ok(Ok(response)) => response,
            Ok(Err(_)) | Err(_) => {
                // A caller that timed out can still answer later; forget it.
                inner.pending.remove(&id);
                inner.store.audit.push(AuditEntry::new(
                    now_ms(),
                    &integration_id,
                    tool.name(),
                    provided_project.clone(),
                    AuditResult::Failed,
                ));
                let _ = self.persist_locked(&inner);
                return if answer.is_ok() {
                    (500, failed("VibeGrid did not answer."))
                } else {
                    (504, failed("VibeGrid took too long to answer."))
                };
            }
        };
        let resolved_project = provided_project.clone().or_else(|| {
            response
                .get("projectId")
                .and_then(Value::as_str)
                .and_then(canonical_project_id)
        });
        if response["ok"].as_bool() != Some(true) {
            inner.store.audit.push(AuditEntry::new(
                now_ms(),
                &integration_id,
                tool.name(),
                resolved_project.clone(),
                AuditResult::Failed,
            ));
            let _ = self.persist_locked(&inner);
            let message = response["error"]
                .as_str()
                .unwrap_or("VibeGrid could not run that.")
                .to_string();
            return (200, json!({"ok": false, "error": message}));
        }
        if tool.requires_project() {
            let allowed = resolved_project.as_deref().is_some_and(|project| {
                inner.store.integrations[index]
                    .project_ids
                    .iter()
                    .any(|id| id == project)
            });
            if !allowed {
                inner.store.audit.push(AuditEntry::new(
                    now_ms(),
                    &integration_id,
                    tool.name(),
                    resolved_project.clone(),
                    AuditResult::Denied,
                ));
                let _ = self.persist_locked(&inner);
                return (403, failed("That thread's project is not allowed."));
            }
        }
        let result = truncate_read(tool, response.get("result").cloned().unwrap_or(Value::Null));
        if !request_id.is_empty() {
            let serialized = serde_json::to_string(&result).unwrap_or_default();
            inner
                .store
                .idempotency
                .put(&integration_id, &request_id, &serialized, now_ms());
        }
        mark_used(&mut inner.store.integrations[index], now_ms());
        inner.store.audit.push(AuditEntry::new(
            now_ms(),
            &integration_id,
            tool.name(),
            resolved_project,
            AuditResult::Ok,
        ));
        let _ = self.persist_locked(&inner);
        (200, json!({"ok": true, "result": result}))
    }

    fn take_pending(&self, id: &str) {
        if let Ok(mut inner) = self.inner.lock() {
            inner.pending.remove(id);
        }
    }

    fn route(&self, request: &HttpRequest) -> (u16, Value) {
        if request.headers.iter().any(|(name, _)| name == "origin") {
            return (403, failed("Requests from web pages are not accepted."));
        }
        if (request.method == "GET" || request.method == "POST")
            && request.path == "/v1/external/ping"
        {
            let instance_id = self
                .inner
                .lock()
                .map(|inner| inner.instance_id.clone())
                .unwrap_or_default();
            return (200, json!({"ok": true, "instanceId": instance_id}));
        }
        if request.method != "POST" {
            return (405, failed("Method not allowed."));
        }
        match request.path.as_str() {
            "/v1/external/pair" => self.pair(&request.body),
            "/v1/external/call" => {
                let Some(authorization) = request
                    .headers
                    .iter()
                    .find(|(name, _)| name == "authorization")
                    .map(|(_, value)| value.as_str())
                else {
                    return (401, failed("Unauthorized."));
                };
                let Some(credential) = authorization.strip_prefix("Bearer ") else {
                    return (401, failed("Unauthorized."));
                };
                self.call(credential, &request.body)
            }
            _ => (404, failed("Not found.")),
        }
    }

    fn serve(&self, stream: &mut TcpStream) {
        match read_request(stream) {
            Ok(request) => {
                let (status, body) = self.route(&request);
                respond(stream, status, &body);
            }
            Err((status, message)) => respond(stream, status, &failed(&message)),
        }
    }
}

impl Drop for ExternalHost {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Ok(mut slot) = self.handle.lock() {
            if let Some(handle) = slot.take() {
                let _ = handle.join();
            }
        }
    }
}

/// What Settings shows for one integration.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IntegrationView {
    pub id: String,
    pub name: String,
    pub project_ids: Vec<String>,
    pub scopes: Vec<String>,
    pub state: &'static str,
    pub state_label: &'static str,
    pub created_at: i64,
    pub expires_at: i64,
    pub last_used_at: Option<i64>,
}

impl IntegrationView {
    fn from_record(record: &Integration, now: i64) -> Self {
        let state = integration_state(record, now);
        let key = match state {
            IntegrationState::WaitingForPairing => "waiting",
            IntegrationState::Paired => "paired",
            IntegrationState::Expired => "expired",
            IntegrationState::Revoked => "revoked",
        };
        Self {
            id: record.id.clone(),
            name: record.name.clone(),
            project_ids: record.project_ids.clone(),
            scopes: record
                .scopes
                .iter()
                .map(|scope| scope.key().to_string())
                .collect(),
            state: key,
            state_label: state.label(),
            created_at: record.created_at,
            expires_at: record.expires_at,
            last_used_at: record.last_used_at,
        }
    }
}

fn policy_message(error: PolicyError) -> String {
    match error {
        PolicyError::MissingScope(scope) => {
            format!(
                "This integration is missing the {} permission.",
                scope.key()
            )
        }
        PolicyError::ProjectNotAllowed => "That project is not allowed.".to_string(),
    }
}

fn failed(message: &str) -> Value {
    json!({"ok": false, "error": message})
}

fn truncate_read(tool: Tool, result: Value) -> Value {
    if tool != Tool::ReadThread {
        return result;
    }
    let Some(messages) = result.get("messages").and_then(Value::as_array) else {
        return result;
    };
    let texts: Vec<String> = messages
        .iter()
        .map(|message| {
            message
                .as_str()
                .map(str::to_string)
                .unwrap_or_else(|| message.to_string())
        })
        .collect();
    let (kept, truncated) = truncate_messages(&texts);
    let sanitized: Vec<String> = kept
        .into_iter()
        .map(|text| super::sanitize_untrusted(&text, READ_MAX_BYTES))
        .collect();
    let mut next = result;
    if let Some(object) = next.as_object_mut() {
        object.insert("messages".into(), json!(sanitized));
        object.insert("truncated".into(), json!(truncated));
    }
    next
}

struct HttpRequest {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

fn header_end(buffer: &[u8]) -> Option<usize> {
    buffer.windows(4).position(|window| window == b"\r\n\r\n")
}

fn read_request(stream: &mut TcpStream) -> Result<HttpRequest, (u16, String)> {
    let mut buffer = Vec::new();
    let mut chunk = [0u8; 4096];
    let head_end = loop {
        let read = stream
            .read(&mut chunk)
            .map_err(|_| (408, "Request timed out.".to_string()))?;
        if read == 0 {
            return Err((400, "Malformed request.".into()));
        }
        buffer.extend_from_slice(&chunk[..read]);
        if let Some(position) = header_end(&buffer) {
            break position + 4;
        }
        if buffer.len() > MAX_HEADER_BYTES {
            return Err((431, "Request headers are too large.".into()));
        }
    };
    let head = String::from_utf8_lossy(&buffer[..head_end]).into_owned();
    let mut lines = head.split("\r\n");
    let request_line = lines
        .next()
        .ok_or_else(|| (400, "Malformed request.".to_string()))?;
    let mut parts = request_line.split_whitespace();
    let method = parts
        .next()
        .ok_or_else(|| (400, "Malformed request.".to_string()))?
        .to_string();
    let path = parts
        .next()
        .ok_or_else(|| (400, "Malformed request.".to_string()))?
        .to_string();
    let mut headers = Vec::new();
    for line in lines {
        if line.is_empty() {
            continue;
        }
        if let Some((name, value)) = line.split_once(':') {
            headers.push((name.trim().to_ascii_lowercase(), value.trim().to_string()));
        }
    }
    let length: usize = headers
        .iter()
        .find(|(name, _)| name == "content-length")
        .and_then(|(_, value)| value.parse().ok())
        .unwrap_or(0);
    if length > MAX_BODY_BYTES {
        return Err((413, "Request body is too large.".into()));
    }
    let mut body = buffer[head_end..].to_vec();
    while body.len() < length {
        let read = stream
            .read(&mut chunk)
            .map_err(|_| (408, "Request timed out.".to_string()))?;
        if read == 0 {
            break;
        }
        body.extend_from_slice(&chunk[..read]);
        if body.len() > MAX_BODY_BYTES {
            return Err((413, "Request body is too large.".into()));
        }
    }
    body.truncate(length);
    Ok(HttpRequest {
        method,
        path,
        headers,
        body,
    })
}

fn respond(stream: &mut TcpStream, status: u16, body: &Value) {
    let payload = body.to_string();
    let head = format!(
        "HTTP/1.1 {status} {}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
        reason(status),
        payload.len()
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(payload.as_bytes());
    let _ = stream.flush();
}

fn reason(status: u16) -> &'static str {
    match status {
        200 => "OK",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        408 => "Request Timeout",
        410 => "Gone",
        413 => "Payload Too Large",
        429 => "Too Many Requests",
        431 => "Request Header Fields Too Large",
        500 => "Internal Server Error",
        503 => "Service Unavailable",
        504 => "Gateway Timeout",
        _ => "Error",
    }
}

fn quote(value: &str) -> String {
    if value.contains(' ') {
        format!("\"{value}\"")
    } else {
        value.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpStream;

    fn post_path(
        endpoint: &str,
        path: &str,
        headers: &[(&str, &str)],
        body: &Value,
    ) -> (u16, Value) {
        let address = endpoint.trim_start_matches("http://");
        let mut stream = TcpStream::connect(address).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(10)))
            .unwrap();
        let body = body.to_string();
        let mut head = format!(
            "POST {path} HTTP/1.1\r\nhost: {address}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n",
            body.len()
        );
        for (name, value) in headers {
            head.push_str(&format!("{name}: {value}\r\n"));
        }
        head.push_str("\r\n");
        stream.write_all(head.as_bytes()).unwrap();
        stream.write_all(body.as_bytes()).unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).unwrap();
        let (head, body) = response.split_once("\r\n\r\n").unwrap();
        let status = head.split_whitespace().nth(1).unwrap().parse().unwrap();
        (status, serde_json::from_str(body).unwrap())
    }

    fn scratch(tag: &str) -> PathBuf {
        let root =
            std::env::temp_dir().join(format!("vibegrid-external-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    fn paired_host(tag: &str) -> (Arc<ExternalHost>, EventReceiver, String, PathBuf) {
        let root = scratch(tag);
        let (host, events) = ExternalHost::open(root.clone(), "vibegrid-external".into()).unwrap();
        let created = host
            .create(
                "Acme",
                vec!["/work/acme".into()],
                vec!["projects:read".into()],
                30,
            )
            .unwrap();
        let code = created["pairingCode"].as_str().unwrap().to_string();
        let (status, answer) = post_path(
            host.endpoint(),
            "/v1/external/pair",
            &[],
            &json!({"code": code}),
        );
        assert_eq!(status, 200);
        let credential = answer["credential"].as_str().unwrap().to_string();
        // One change notice for the create, one for the pair.
        assert!(matches!(events.recv_blocking(), Ok(Event::Changed)));
        assert!(matches!(events.recv_blocking(), Ok(Event::Changed)));
        (host, events, credential, root)
    }

    #[test]
    fn a_pairing_exchanges_the_code_for_a_credential_once() {
        let (host, events, credential, root) = paired_host("pair");
        assert_eq!(credential.len(), 64);
        let created = host.list();
        assert_eq!(created.len(), 1);
        assert_eq!(created[0].state, "paired");
        assert_eq!(created[0].name, "Acme");
        // The code is spent: a second exchange is refused.
        let (status, _) = post_path(
            host.endpoint(),
            "/v1/external/pair",
            &[],
            &json!({"code": "AAAA-AAAA"}),
        );
        assert_eq!(status, 401);
        drop(host);
        std::fs::remove_dir_all(root).unwrap();
        drop(events);
    }

    #[test]
    fn a_wrong_code_never_spends_a_live_pairing() {
        let root = scratch("wrong-code");
        let (host, events) = ExternalHost::open(root.clone(), "vibegrid-external".into()).unwrap();
        let created = host
            .create(
                "Acme",
                vec!["/work/acme".into()],
                vec!["projects:read".into()],
                30,
            )
            .unwrap();
        let code = created["pairingCode"].as_str().unwrap().to_string();
        for _ in 0..6 {
            let (status, body) = post_path(
                host.endpoint(),
                "/v1/external/pair",
                &[],
                &json!({"code": "ZZZZ-ZZZZ"}),
            );
            assert_eq!(status, 401);
            assert_eq!(body["error"], "That code is not valid.");
        }
        let (status, _) = post_path(
            host.endpoint(),
            "/v1/external/pair",
            &[],
            &json!({"code": code}),
        );
        assert_eq!(status, 200, "wrong guesses must not spend the real code");
        drop(host);
        drop(events);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_burst_of_wrong_codes_is_rate_limited() {
        let root = scratch("pair-limit");
        let (host, events) = ExternalHost::open(root.clone(), "vibegrid-external".into()).unwrap();
        let created = host
            .create(
                "Acme",
                vec!["/work/acme".into()],
                vec!["projects:read".into()],
                30,
            )
            .unwrap();
        let code = created["pairingCode"].as_str().unwrap().to_string();
        for _ in 0..PAIR_MAX_FAILURES {
            let (status, _) = post_path(
                host.endpoint(),
                "/v1/external/pair",
                &[],
                &json!({"code": "ZZZZ-ZZZZ"}),
            );
            assert_eq!(status, 401);
        }
        let (status, body) = post_path(
            host.endpoint(),
            "/v1/external/pair",
            &[],
            &json!({"code": "ZZZZ-ZZZZ"}),
        );
        assert_eq!(status, 429);
        assert_eq!(
            body["error"],
            "Too many pairing attempts. Wait a minute and try again."
        );
        let (status, _) = post_path(
            host.endpoint(),
            "/v1/external/pair",
            &[],
            &json!({"code": code}),
        );
        assert_eq!(status, 429, "the window stays closed while it is full");
        drop(host);
        drop(events);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_tool_call_reaches_the_app_and_its_answer_returns() {
        let (host, events, credential, root) = paired_host("call");
        let endpoint = host.endpoint().to_string();
        let client = std::thread::spawn(move || {
            post_path(
                &endpoint,
                "/v1/external/call",
                &[("authorization", &format!("Bearer {credential}"))],
                &json!({"tool": "vibegrid_overview", "arguments": {}, "requestId": "r1"}),
            )
        });
        let call = match events.recv_blocking().unwrap() {
            Event::Request(call) => call,
            Event::Changed => panic!("expected a request"),
        };
        assert_eq!(call.tool.name(), "vibegrid_overview");
        assert_eq!(call.integration_id, host.list()[0].id);
        assert!(host.respond(&call.id, json!({"ok": true, "result": {"app": "VibeGrid"}})));
        let (status, answer) = client.join().unwrap();
        assert_eq!(status, 200);
        assert_eq!(answer["ok"], true);
        assert_eq!(answer["result"]["app"], "VibeGrid");
        // The audit trail names the tool and its result class.
        let audit = host.audit(10);
        assert_eq!(audit[0]["tool"], "vibegrid_overview");
        assert_eq!(audit[0]["result"], "ok");
        assert!(host.list()[0].last_used_at.is_some());
        drop(host);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_replayed_request_id_returns_the_first_result_without_asking_again() {
        let (host, events, credential, root) = paired_host("replay");
        let endpoint = host.endpoint().to_string();
        let authorization = format!("Bearer {credential}");
        let first = {
            let (endpoint, authorization) = (endpoint.clone(), authorization.clone());
            std::thread::spawn(move || {
                post_path(
                    &endpoint,
                    "/v1/external/call",
                    &[("authorization", &authorization)],
                    &json!({"tool": "vibegrid_overview", "arguments": {}, "requestId": "same"}),
                )
            })
        };
        let call = match events.recv_blocking().unwrap() {
            Event::Request(call) => call,
            Event::Changed => panic!("expected a request"),
        };
        host.respond(&call.id, json!({"ok": true, "result": {"app": "VibeGrid"}}));
        assert_eq!(first.join().unwrap().0, 200);
        let (status, answer) = post_path(
            &endpoint,
            "/v1/external/call",
            &[("authorization", &authorization)],
            &json!({"tool": "vibegrid_overview", "arguments": {}, "requestId": "same"}),
        );
        assert_eq!(status, 200);
        assert_eq!(answer["result"]["app"], "VibeGrid");
        assert!(events.try_recv().is_err(), "a replay must not ask again");
        drop(host);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn web_pages_and_missing_credentials_are_refused() {
        let (host, events, credential, root) = paired_host("origin");
        let (status, _) = post_path(
            host.endpoint(),
            "/v1/external/call",
            &[
                ("origin", "https://evil.example"),
                ("authorization", &format!("Bearer {credential}")),
            ],
            &json!({"tool": "vibegrid_overview", "arguments": {}}),
        );
        assert_eq!(status, 403);
        let (status, _) = post_path(
            host.endpoint(),
            "/v1/external/call",
            &[],
            &json!({"tool": "vibegrid_overview", "arguments": {}}),
        );
        assert_eq!(status, 401);
        assert!(
            events.try_recv().is_err(),
            "refused calls never reach the app"
        );
        drop(host);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_disallowed_project_is_denied_before_the_app_is_asked() {
        let (host, events, credential, root) = paired_host("denied");
        let (status, answer) = post_path(
            host.endpoint(),
            "/v1/external/call",
            &[("authorization", &format!("Bearer {credential}"))],
            &json!({
                "tool": "vibegrid_read_thread",
                "arguments": {"projectId": "/work/other", "threadId": "1"},
            }),
        );
        assert_eq!(status, 403);
        assert_eq!(answer["ok"], false);
        let audit = host.audit(10);
        assert_eq!(audit[0]["result"], "denied");
        assert!(events.try_recv().is_err());
        drop(host);
        std::fs::remove_dir_all(root).unwrap();
    }
}
