//! The connector host both VibeGrid hosts share: discovery and sign-in, token
//! storage, capability minting, provider registration and the bearer-forwarded
//! proxy. Tauri and GPUI supply their own capability backend, registrar and
//! browser opener; everything secret stays inside this host.

use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};

use super::{
    catalog,
    discovery::{self, Discovery, SignInDiscovery},
    disclosure,
    naming, now_ms,
    proxy::{
        self, ForwardError, HttpTransport, OutgoingRequest, ProxyBody, ProxyMethod, ProxyRequest,
        RefreshGate, UreqTransport,
    },
    rpc,
    store::{ConnectorRecord, ConnectorStore},
    tokens::{TokenBundle, TokenStore},
    ConnectorStatus, ConnectorView,
};
use crate::browser_vault::files::write_private;

const DISCOVERY_TIMEOUT: Duration = Duration::from_secs(20);

pub type OpenBrowser = dyn Fn(&str) -> Result<(), String> + Send + Sync;
pub type SignIn = dyn Fn(
        &dyn HttpTransport,
        &SignInDiscovery,
        &str,
        Option<&str>,
        &OpenBrowser,
    ) -> Result<TokenBundle, String>
    + Send
    + Sync;

/// Host-side effects of a connector changing state: mint/revoke its bridge
/// capability and tell the UI. Tests replace this with a recorder.
pub trait ConnectorEvents: Send + Sync {
    fn mint_capability(&self, connector: &str) -> Result<(String, String), String>;
    fn revoke_capability(&self, connector: &str);
    fn changed(&self, view: &ConnectorView);
    fn removed(&self, connector: &str);
}

/// Writes and erases the provider-side registration (one CLI call per
/// provider). Tests record calls instead of touching a user's config.
pub trait ConnectorRegistrar: Send + Sync {
    fn register(&self, name: &str, capability: &Path, cwd: &Path) -> Result<usize, String>;
    fn unregister(&self, name: &str, cwd: &Path);
}

pub struct ConnectorHost {
    directory: PathBuf,
    store: ConnectorStore,
    tokens: Arc<dyn TokenStore>,
    events: Arc<dyn ConnectorEvents>,
    registrar: Arc<dyn ConnectorRegistrar>,
    sign_in: Arc<SignIn>,
    open: Arc<OpenBrowser>,
    discovery: Arc<dyn HttpTransport>,
    forward: Arc<dyn HttpTransport>,
    gate: RefreshGate,
    sessions: Mutex<HashMap<(String, String), String>>,
    streams: ActiveStreams,
    client_version: String,
}

type SessionKey = (String, String);
type ActiveStreams = Arc<Mutex<HashMap<SessionKey, Arc<AtomicBool>>>>;

struct NotificationReader {
    reader: Box<dyn Read + Send>,
    streams: ActiveStreams,
    key: SessionKey,
    cancelled: Arc<AtomicBool>,
}

impl Read for NotificationReader {
    fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
        if self.cancelled.load(Ordering::SeqCst) {
            return Ok(0);
        }
        let read = self.reader.read(buffer)?;
        if self.cancelled.load(Ordering::SeqCst) {
            return Ok(0);
        }
        Ok(read)
    }
}

impl Drop for NotificationReader {
    fn drop(&mut self) {
        if let Ok(mut streams) = self.streams.lock() {
            if streams
                .get(&self.key)
                .is_some_and(|active| Arc::ptr_eq(active, &self.cancelled))
            {
                streams.remove(&self.key);
            }
        }
    }
}

pub struct ConnectRequest {
    pub preset: Option<String>,
    pub url: Option<String>,
    pub client_id: Option<String>,
}

/// Used when a host ships without the provider sidecar.
pub struct UnavailableRegistrar;

impl ConnectorRegistrar for UnavailableRegistrar {
    fn register(&self, _name: &str, _capability: &Path, _cwd: &Path) -> Result<usize, String> {
        Err("The connector sidecar is missing from this build.".to_string())
    }

    fn unregister(&self, _name: &str, _cwd: &Path) {}
}

#[derive(Debug, PartialEq)]
struct Target {
    id: String,
    preset: Option<String>,
    label: String,
    url: String,
}

impl ConnectorHost {
    pub fn new(
        directory: PathBuf,
        tokens: Arc<dyn TokenStore>,
        events: Arc<dyn ConnectorEvents>,
    ) -> Self {
        Self {
            store: ConnectorStore::new(&directory),
            directory,
            tokens,
            events,
            registrar: Arc::new(UnavailableRegistrar),
            sign_in: Arc::new(
                |transport: &dyn HttpTransport,
                 discovery: &SignInDiscovery,
                 display_name: &str,
                 client_id: Option<&str>,
                 open: &OpenBrowser| {
                    super::sign_in::sign_in(transport, discovery, display_name, client_id, open)
                },
            ),
            open: Arc::new(|_url: &str| Err("VibeGrid could not open your browser.".to_string())),
            discovery: Arc::new(UreqTransport::with_timeout(DISCOVERY_TIMEOUT)),
            forward: Arc::new(UreqTransport::new()),
            gate: RefreshGate::new(),
            sessions: Mutex::new(HashMap::new()),
            streams: Arc::new(Mutex::new(HashMap::new())),
            client_version: "0.0.0".to_string(),
        }
    }

    pub fn with_registrar(mut self, registrar: Arc<dyn ConnectorRegistrar>) -> Self {
        self.registrar = registrar;
        self
    }

    pub fn with_open(mut self, open: Arc<OpenBrowser>) -> Self {
        self.open = open;
        self
    }

    pub fn with_sign_in(mut self, sign_in: Arc<SignIn>) -> Self {
        self.sign_in = sign_in;
        self
    }

    pub fn with_transports(
        mut self,
        discovery: Arc<dyn HttpTransport>,
        forward: Arc<dyn HttpTransport>,
    ) -> Self {
        self.discovery = discovery;
        self.forward = forward;
        self
    }

    pub fn with_client_version(mut self, version: &str) -> Self {
        self.client_version = version.to_string();
        self
    }

    pub fn list(&self) -> Result<Vec<ConnectorView>, String> {
        Ok(self.store.load()?.iter().map(ConnectorView::from).collect())
    }

    pub fn view(&self, id: &str) -> Result<ConnectorView, String> {
        self.find_record(id)?
            .map(|record| ConnectorView::from(&record))
            .ok_or_else(|| "unknown-connector".to_string())
    }

    fn find_record(&self, id: &str) -> Result<Option<ConnectorRecord>, String> {
        Ok(self
            .store
            .load()?
            .into_iter()
            .find(|record| record.id == id))
    }

    fn capability_path(&self, id: &str) -> PathBuf {
        self.directory
            .join("capabilities")
            .join(format!("{id}.json"))
    }

    /// Remints every stored connector's bridge capability at startup. Provider
    /// configs name the capability file, so no provider CLI runs here; a
    /// connector whose keyring bundle is gone needs a fresh sign-in.
    pub fn rehydrate(&self) {
        let Ok(records) = self.store.load() else {
            return;
        };
        let mut updated = Vec::with_capacity(records.len());
        for mut record in records {
            match self.tokens.load(&record.id) {
                Ok(Some(_)) => match self.events.mint_capability(&record.id) {
                    Ok((endpoint, token)) => {
                        let capability = self.capability_path(&record.id);
                        if write_capability(&capability, &record.id, &endpoint, &token).is_ok() {
                            record.status = ConnectorStatus::Connected;
                            record.error_code = None;
                        } else {
                            record.status = ConnectorStatus::Error;
                            record.error_code = Some("capability-unavailable".to_string());
                        }
                    }
                    Err(_) => {
                        record.status = ConnectorStatus::Error;
                        record.error_code = Some("bridge-unavailable".to_string());
                    }
                },
                _ => {
                    record.status = ConnectorStatus::ReauthRequired;
                    record.error_code = Some("sign-in-required".to_string());
                    let _ = std::fs::remove_file(self.capability_path(&record.id));
                }
            }
            updated.push(record);
        }
        Self::remove_orphan_capabilities(&self.directory.join("capabilities"), &updated);
        if let Err(error) = self.store.save(&updated) {
            eprintln!("vibegrid: could not save connector state: {error}");
        }
    }

    fn remove_orphan_capabilities(directory: &Path, records: &[ConnectorRecord]) {
        let Ok(entries) = std::fs::read_dir(directory) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Some(stem) = path.file_stem().and_then(|stem| stem.to_str()) else {
                continue;
            };
            if path.extension().and_then(|ext| ext.to_str()) != Some("json") {
                continue;
            }
            if !records.iter().any(|record| record.id == stem) {
                let _ = std::fs::remove_file(&path);
            }
        }
    }

    pub fn connect_blocking(&self, request: ConnectRequest) -> Result<ConnectorView, String> {
        let client_id = request
            .client_id
            .map(|id| id.trim().to_string())
            .filter(|id| !id.is_empty());
        let target = resolve_target(
            request.preset.as_deref(),
            request.url.as_deref(),
            client_id.as_deref(),
        )?;
        if self
            .find_record(&target.id)?
            .is_some_and(|record| record.status == ConnectorStatus::Connected)
        {
            return Err("already-connected".to_string());
        }
        let sign_in = match discovery::discover(
            self.discovery.as_ref(),
            &target.url,
            &self.client_version,
            &target.label,
        )? {
            Discovery::NoSignIn => return Err("no-sign-in".to_string()),
            Discovery::SignIn(sign_in) => sign_in,
        };
        let open = self.open.as_ref();
        let bundle = (*self.sign_in)(
            self.discovery.as_ref(),
            &sign_in,
            &target.label,
            client_id.as_deref(),
            open,
        )?;
        self.tokens.save(&target.id, &bundle)?;

        let capability = self.capability_path(&target.id);
        let (endpoint, token) = match self.events.mint_capability(&target.id) {
            Ok(pair) => pair,
            Err(error) => {
                let _ = self.tokens.delete(&target.id);
                return Err(error);
            }
        };
        if let Err(error) = write_capability(&capability, &target.id, &endpoint, &token) {
            self.events.revoke_capability(&target.id);
            let _ = self.tokens.delete(&target.id);
            return Err(error);
        }

        let record = ConnectorRecord {
            id: target.id.clone(),
            preset: target.preset.clone(),
            label: target.label.clone(),
            url: target.url.clone(),
            status: ConnectorStatus::Connected,
            error_code: None,
            account_label: None,
            created_at_ms: now_ms(),
            last_used_at_ms: None,
        };
        let mut records = self.store.load()?;
        records.retain(|existing| existing.id != record.id);
        records.push(record.clone());
        if let Err(error) = self.store.save(&records) {
            self.rollback(&target.id, &capability);
            return Err(error);
        }

        if let Err(error) = self.registrar.register(
            &naming::server_name(&target.id),
            &capability,
            &self.directory,
        ) {
            let mut records = self.store.load().unwrap_or_default();
            records.retain(|existing| existing.id != target.id);
            let _ = self.store.save(&records);
            self.rollback(&target.id, &capability);
            return Err(error);
        }

        self.events.changed(&ConnectorView::from(&record));
        Ok(ConnectorView::from(&record))
    }

    fn rollback(&self, id: &str, capability: &Path) {
        self.events.revoke_capability(id);
        let _ = std::fs::remove_file(capability);
        let _ = self.tokens.delete(id);
        if let Ok(mut sessions) = self.sessions.lock() {
            sessions.retain(|(connector, _), _| connector != id);
        }
        self.cancel_streams(id);
    }

    pub fn disconnect_blocking(&self, id: &str) -> Result<(), String> {
        let mut records = self.store.load()?;
        let Some(position) = records.iter().position(|record| record.id == id) else {
            return Err("unknown-connector".to_string());
        };
        self.registrar
            .unregister(&naming::server_name(id), &self.directory);
        self.events.revoke_capability(id);
        let _ = std::fs::remove_file(self.capability_path(id));
        if let Ok(Some(bundle)) = self.tokens.load(id) {
            self.revoke_upstream(&bundle);
        }
        let _ = self.tokens.delete(id);
        if let Ok(mut sessions) = self.sessions.lock() {
            sessions.retain(|(connector, _), _| connector != id);
        }
        self.cancel_streams(id);
        records.remove(position);
        self.store.save(&records)?;
        self.events.removed(id);
        Ok(())
    }

    /// RFC 7009, best effort: a disconnect must complete even when the
    /// authorization server is unreachable.
    fn revoke_upstream(&self, bundle: &TokenBundle) {
        let Some(endpoint) = bundle.revocation_endpoint.as_deref() else {
            return;
        };
        let (token, hint) = match bundle.refresh_token.as_deref() {
            Some(refresh) => (refresh, "refresh_token"),
            None => (bundle.access_token.as_str(), "access_token"),
        };
        let form = url::form_urlencoded::Serializer::new(String::new())
            .append_pair("token", token)
            .append_pair("token_type_hint", hint)
            .append_pair("client_id", &bundle.client_id)
            .finish();
        let _ = self.discovery.send(OutgoingRequest {
            url: endpoint.to_string(),
            method: ProxyMethod::Post,
            headers: vec![
                (
                    "content-type".to_string(),
                    "application/x-www-form-urlencoded".to_string(),
                ),
                ("accept".to_string(), "application/json".to_string()),
            ],
            body: Some(form.into_bytes()),
        });
    }

    fn cancel_streams(&self, connector: &str) {
        if let Ok(mut streams) = self.streams.lock() {
            for ((owner, _), cancelled) in streams.iter_mut() {
                if owner == connector {
                    cancelled.store(true, Ordering::SeqCst);
                }
            }
        }
    }

    pub fn forward(
        &self,
        connector: &str,
        instance: &str,
        method: &str,
        params: &Value,
    ) -> Result<Value, String> {
        // Progressive disclosure lives here so every provider's connector
        // sidecar gets it without provider-specific work.
        if method == "tools/list" && params.get("cursor").is_none() {
            let mut catalog = self.fetch_catalog(connector, instance)?;
            disclosure::disclose_catalog(&mut catalog);
            return Ok(catalog);
        }
        if method == "tools/call" {
            if let Some(request) = disclosure::search_request(method, params) {
                let catalog = self.fetch_catalog(connector, instance)?;
                return Ok(disclosure::search_result(&catalog, &request));
            }
        }
        self.forward_raw(connector, instance, method, params)
    }

    /// Merge every upstream `tools/list` page into one catalog so disclosure
    /// sees the whole tool set, not just the first page.
    fn fetch_catalog(&self, connector: &str, instance: &str) -> Result<Value, String> {
        let mut tools: Vec<Value> = Vec::new();
        let mut cursor: Option<String> = None;
        let mut catalog = json!({});
        for _ in 0..disclosure::MAX_CATALOG_PAGES {
            let params = match &cursor {
                Some(cursor) => json!({ "cursor": cursor }),
                None => json!({}),
            };
            let page = self.forward_raw(connector, instance, "tools/list", &params)?;
            if tools.is_empty() && catalog.as_object().is_some_and(|object| object.is_empty()) {
                catalog = page.clone();
            }
            if let Some(page_tools) = page.get("tools").and_then(Value::as_array) {
                tools.extend(page_tools.iter().cloned());
            }
            cursor = page
                .get("nextCursor")
                .and_then(Value::as_str)
                .map(str::to_string);
            if cursor.is_none() {
                break;
            }
        }
        if let Some(object) = catalog.as_object_mut() {
            object.insert("tools".to_string(), Value::Array(tools));
            // The merged catalog already includes every page.
            object.remove("nextCursor");
        }
        Ok(catalog)
    }

    fn forward_raw(
        &self,
        connector: &str,
        instance: &str,
        method: &str,
        params: &Value,
    ) -> Result<Value, String> {
        if !valid_instance(instance) {
            return Err("Invalid connector instance.".to_string());
        }
        let Some(record) = self.find_record(connector)? else {
            return Err("Unknown connector.".to_string());
        };
        let key = (connector.to_string(), instance.to_string());
        let session_id = self
            .sessions
            .lock()
            .ok()
            .and_then(|sessions| sessions.get(&key).cloned());
        let request = ProxyRequest {
            url: record.url.clone(),
            method: ProxyMethod::Post,
            body: Some(json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": method,
                "params": params,
            })),
            session_id,
            protocol_version: Some(rpc::PROTOCOL_VERSION.to_string()),
            access_token: None,
            display_name: record.label.clone(),
        };
        let outcome = match proxy::forward_with_refresh(
            &self.gate,
            connector,
            self.tokens.as_ref(),
            self.forward.as_ref(),
            request,
            now_ms(),
        ) {
            Ok(outcome) => outcome,
            Err(ForwardError::ReauthRequired) => {
                self.mark(
                    connector,
                    ConnectorStatus::ReauthRequired,
                    Some("sign-in-required"),
                );
                return Err(format!("{} needs you to sign in again.", record.label));
            }
            Err(ForwardError::Transport(error)) => {
                return Err(error.message(&record.label));
            }
        };
        if let Some(session) = &outcome.result.session_id {
            if let Ok(mut sessions) = self.sessions.lock() {
                sessions.insert(key, session.clone());
            }
        }
        let result = outcome.result;
        if (401..=403).contains(&result.status) {
            self.mark(
                connector,
                ConnectorStatus::ReauthRequired,
                Some("sign-in-required"),
            );
            return Err(format!("{} needs you to sign in again.", record.label));
        }
        if !(200..300).contains(&result.status) {
            return Err(format!(
                "{} answered with HTTP {}.",
                record.label, result.status
            ));
        }
        self.touch(connector);
        match result.body {
            ProxyBody::Json(value) => {
                if let Some(error) = value.get("error") {
                    return Err(error
                        .get("message")
                        .and_then(Value::as_str)
                        .map(str::to_string)
                        .unwrap_or_else(|| format!("{} returned an error.", record.label)));
                }
                Ok(value.get("result").cloned().unwrap_or(value))
            }
            ProxyBody::Text { .. } => {
                Err(format!("{} returned an unexpected response.", record.label))
            }
            ProxyBody::Empty => Ok(Value::Null),
        }
    }

    pub fn open_notification_stream(
        &self,
        connector: &str,
        instance: &str,
    ) -> Result<Box<dyn Read + Send>, String> {
        if !valid_instance(instance) {
            return Err("Invalid connector instance.".to_string());
        }
        let Some(record) = self.find_record(connector)? else {
            return Err("Unknown connector.".to_string());
        };
        let key = (connector.to_string(), instance.to_string());
        let session_id = self
            .sessions
            .lock()
            .ok()
            .and_then(|sessions| sessions.get(&key).cloned())
            .ok_or_else(|| "The MCP notification stream is not initialized.".to_string())?;
        let cancelled = {
            let mut streams = self
                .streams
                .lock()
                .map_err(|_| "The MCP notification stream is unavailable.".to_string())?;
            if streams.contains_key(&key) {
                return Err("An MCP notification stream is already open.".to_string());
            }
            let cancelled = Arc::new(AtomicBool::new(false));
            streams.insert(key.clone(), cancelled.clone());
            cancelled
        };
        let request = ProxyRequest {
            url: record.url.clone(),
            method: ProxyMethod::Get,
            body: None,
            session_id: Some(session_id),
            protocol_version: Some(rpc::PROTOCOL_VERSION.to_string()),
            access_token: None,
            display_name: record.label.clone(),
        };
        let response = match proxy::open_with_refresh(
            &self.gate,
            connector,
            self.tokens.as_ref(),
            self.forward.as_ref(),
            request,
            now_ms(),
        ) {
            Ok(response) => response,
            Err(ForwardError::ReauthRequired) => {
                self.remove_stream(&key, &cancelled);
                self.mark(
                    connector,
                    ConnectorStatus::ReauthRequired,
                    Some("sign-in-required"),
                );
                return Err(format!("{} needs you to sign in again.", record.label));
            }
            Err(ForwardError::Transport(error)) => {
                self.remove_stream(&key, &cancelled);
                return Err(error.message(&record.label));
            }
        };
        if !(200..300).contains(&response.status) {
            self.remove_stream(&key, &cancelled);
            if (401..=403).contains(&response.status) {
                self.mark(
                    connector,
                    ConnectorStatus::ReauthRequired,
                    Some("sign-in-required"),
                );
                return Err(format!("{} needs you to sign in again.", record.label));
            }
            return Err(format!(
                "{} answered with HTTP {}.",
                record.label, response.status
            ));
        }
        if !proxy::header(&response.headers, "content-type")
            .is_some_and(|value| value.to_ascii_lowercase().contains("text/event-stream"))
        {
            self.remove_stream(&key, &cancelled);
            return Err(format!(
                "{} did not open an MCP notification stream.",
                record.label
            ));
        }
        if let Some(session) = proxy::header(&response.headers, "mcp-session-id") {
            if let Ok(mut sessions) = self.sessions.lock() {
                sessions.insert(key.clone(), session.to_string());
            }
        }
        self.touch(connector);
        Ok(Box::new(NotificationReader {
            reader: response.reader,
            streams: self.streams.clone(),
            key,
            cancelled,
        }))
    }

    fn remove_stream(&self, key: &SessionKey, cancelled: &Arc<AtomicBool>) {
        if let Ok(mut streams) = self.streams.lock() {
            if streams
                .get(key)
                .is_some_and(|active| Arc::ptr_eq(active, cancelled))
            {
                streams.remove(key);
            }
        }
    }

    fn touch(&self, id: &str) {
        let Ok(mut records) = self.store.load() else {
            return;
        };
        let Some(record) = records.iter_mut().find(|record| record.id == id) else {
            return;
        };
        record.last_used_at_ms = Some(now_ms());
        if record.status == ConnectorStatus::ReauthRequired {
            record.status = ConnectorStatus::Connected;
            record.error_code = None;
        }
        let _ = self.store.save(&records);
    }

    fn mark(&self, id: &str, status: ConnectorStatus, error_code: Option<&str>) {
        let Ok(mut records) = self.store.load() else {
            return;
        };
        let Some(record) = records.iter_mut().find(|record| record.id == id) else {
            return;
        };
        if record.status == status && record.error_code.as_deref() == error_code {
            return;
        }
        record.status = status;
        record.error_code = error_code.map(str::to_string);
        let snapshot = record.clone();
        if self.store.save(&records).is_ok() {
            self.events.changed(&ConnectorView::from(&snapshot));
        }
    }
}

fn valid_instance(instance: &str) -> bool {
    !instance.is_empty()
        && instance.len() <= 128
        && instance
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

/// The capability file the sidecar reads: bridge endpoint, its connector id
/// and the bearer token the bridge will accept. `0600` in a `0700` directory.
fn write_capability(
    capability: &Path,
    connector: &str,
    endpoint: &str,
    token: &str,
) -> Result<(), String> {
    let bytes = serde_json::to_vec(&json!({
        "endpoint": endpoint,
        "connector": connector,
        "token": token,
    }))
    .map_err(|_| "The connector capability could not be written.".to_string())?;
    let directory = capability
        .parent()
        .ok_or_else(|| "The connector capability could not be written.".to_string())?;
    write_private(directory, capability, &bytes)
}

fn resolve_target(
    preset: Option<&str>,
    url: Option<&str>,
    client_id: Option<&str>,
) -> Result<Target, String> {
    match preset {
        Some(id) => {
            let found = catalog::preset(id).ok_or_else(|| "unknown-preset".to_string())?;
            if found.requires_own_app && client_id.is_none() {
                return Err("own-app-required".to_string());
            }
            let url =
                catalog::normalize_url(found.url).map_err(|error| error.code().to_string())?;
            Ok(Target {
                id: naming::slug(found.label),
                preset: Some(found.id.to_string()),
                label: found.label.to_string(),
                url,
            })
        }
        None => {
            let raw = url.ok_or_else(|| "required".to_string())?;
            let url = catalog::normalize_url(raw).map_err(|error| error.code().to_string())?;
            let label = naming::default_name(&url).ok_or_else(|| "invalid".to_string())?;
            Ok(Target {
                id: naming::slug(&label),
                preset: None,
                label,
                url,
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use std::io::{Cursor, Read};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Mutex;

    use crate::mcp_connectors::proxy::{OutgoingResponse, ProxyError};
    use serde_json::json;

    use super::*;

    fn scratch(label: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "vibegrid-connector-host-{label}-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    fn bundle(access: &str, refresh: Option<&str>) -> TokenBundle {
        TokenBundle {
            access_token: access.to_string(),
            refresh_token: refresh.map(str::to_string),
            token_endpoint: "https://auth.acme.io/token".to_string(),
            client_id: "client-1".to_string(),
            client_secret: None,
            resource: "https://mcp.acme.io/mcp".to_string(),
            scopes: vec!["read".to_string()],
            issuer: Some("https://auth.acme.io".to_string()),
            revocation_endpoint: Some("https://auth.acme.io/revoke".to_string()),
            expires_at_ms: None,
        }
    }

    #[derive(Default)]
    struct FakeTokens {
        bundles: Mutex<HashMap<String, TokenBundle>>,
    }

    impl TokenStore for FakeTokens {
        fn save(&self, connector: &str, bundle: &TokenBundle) -> Result<(), String> {
            self.bundles
                .lock()
                .unwrap()
                .insert(connector.to_string(), bundle.clone());
            Ok(())
        }

        fn load(&self, connector: &str) -> Result<Option<TokenBundle>, String> {
            Ok(self.bundles.lock().unwrap().get(connector).cloned())
        }

        fn delete(&self, connector: &str) -> Result<(), String> {
            self.bundles.lock().unwrap().remove(connector);
            Ok(())
        }
    }

    #[derive(Default)]
    struct FakeEvents {
        minted: Mutex<Vec<String>>,
        revoked: Mutex<Vec<String>>,
        changed: Mutex<Vec<ConnectorView>>,
        removed: Mutex<Vec<String>>,
        minted_endpoint: Mutex<Option<(String, String)>>,
    }

    impl FakeEvents {
        fn minting(endpoint: &str, token: &str) -> Self {
            let events = Self::default();
            *events.minted_endpoint.lock().unwrap() =
                Some((endpoint.to_string(), token.to_string()));
            events
        }
    }

    impl ConnectorEvents for FakeEvents {
        fn mint_capability(&self, connector: &str) -> Result<(String, String), String> {
            self.minted.lock().unwrap().push(connector.to_string());
            self.minted_endpoint
                .lock()
                .unwrap()
                .clone()
                .ok_or_else(|| "bridge-unavailable".to_string())
        }

        fn revoke_capability(&self, connector: &str) {
            self.revoked.lock().unwrap().push(connector.to_string());
        }

        fn changed(&self, view: &ConnectorView) {
            self.changed.lock().unwrap().push(view.clone());
        }

        fn removed(&self, connector: &str) {
            self.removed.lock().unwrap().push(connector.to_string());
        }
    }

    #[derive(Default)]
    struct FakeRegistrar {
        registered: Mutex<Vec<(String, PathBuf)>>,
        unregistered: Mutex<Vec<String>>,
        fail: bool,
    }

    impl ConnectorRegistrar for FakeRegistrar {
        fn register(&self, name: &str, capability: &Path, _cwd: &Path) -> Result<usize, String> {
            if self.fail {
                return Err("No provider CLI is available to register the connector.".to_string());
            }
            self.registered
                .lock()
                .unwrap()
                .push((name.to_string(), capability.to_path_buf()));
            Ok(1)
        }

        fn unregister(&self, name: &str, _cwd: &Path) {
            self.unregistered.lock().unwrap().push(name.to_string());
        }
    }

    #[derive(Debug, Clone)]
    struct Recorded {
        url: String,
        headers: Vec<(String, String)>,
        body: Option<String>,
    }

    type ScriptedResponse = (u16, Vec<(String, String)>, Vec<u8>);
    type ScriptedResponseSpec<'a> = (&'a str, u16, Vec<(&'a str, &'a str)>, &'a str);

    #[derive(Default)]
    struct ScriptedHttp {
        responses: Mutex<HashMap<String, ScriptedResponse>>,
        calls: Mutex<Vec<Recorded>>,
    }

    impl ScriptedHttp {
        fn with(responses: Vec<ScriptedResponseSpec<'_>>) -> Self {
            let http = Self::default();
            for (url, status, headers, body) in responses {
                http.responses.lock().unwrap().insert(
                    url.to_string(),
                    (
                        status,
                        headers
                            .into_iter()
                            .map(|(name, value)| (name.to_string(), value.to_string()))
                            .collect(),
                        body.as_bytes().to_vec(),
                    ),
                );
            }
            http
        }

        fn calls(&self) -> Vec<Recorded> {
            self.calls.lock().unwrap().clone()
        }
    }

    impl HttpTransport for ScriptedHttp {
        fn send(&self, request: OutgoingRequest) -> Result<OutgoingResponse, ProxyError> {
            self.calls.lock().unwrap().push(Recorded {
                url: request.url.clone(),
                headers: request.headers.clone(),
                body: request
                    .body
                    .as_ref()
                    .map(|bytes| String::from_utf8_lossy(bytes).into_owned()),
            });
            let Some((status, headers, bytes)) =
                self.responses.lock().unwrap().get(&request.url).cloned()
            else {
                return Err(ProxyError::Unreachable);
            };
            Ok(OutgoingResponse {
                status,
                headers,
                reader: Box::new(Cursor::new(bytes)),
            })
        }
    }

    fn sign_in_returning(bundle: TokenBundle) -> Arc<SignIn> {
        let bundle = Mutex::new(Some(bundle));
        Arc::new(
            move |_transport: &dyn HttpTransport,
                  _discovery: &SignInDiscovery,
                  _display_name: &str,
                  _client_id: Option<&str>,
                  _open: &OpenBrowser| {
                bundle
                    .lock()
                    .unwrap()
                    .take()
                    .ok_or_else(|| "signed in twice".to_string())
            },
        )
    }

    fn discovery_http() -> ScriptedHttp {
        ScriptedHttp::with(vec![
            ("https://mcp.acme.io/mcp", 401, vec![], ""),
            (
                "https://mcp.acme.io/.well-known/oauth-protected-resource/mcp",
                200,
                vec![("content-type", "application/json")],
                r#"{"resource":"https://mcp.acme.io/mcp","authorization_servers":["https://auth.acme.io"]}"#,
            ),
            (
                "https://auth.acme.io/.well-known/oauth-authorization-server",
                200,
                vec![("content-type", "application/json")],
                r#"{"issuer":"https://auth.acme.io","authorization_endpoint":"https://auth.acme.io/authorize","token_endpoint":"https://auth.acme.io/token"}"#,
            ),
        ])
    }

    fn host_for(
        directory: &Path,
        tokens: Arc<FakeTokens>,
        events: Arc<FakeEvents>,
        registrar: Arc<FakeRegistrar>,
        discovery: Arc<dyn HttpTransport>,
        forward: Arc<dyn HttpTransport>,
        signed_in: TokenBundle,
    ) -> Arc<ConnectorHost> {
        Arc::new(
            ConnectorHost::new(directory.to_path_buf(), tokens, events)
                .with_registrar(registrar)
                .with_sign_in(sign_in_returning(signed_in))
                .with_transports(discovery, forward)
                .with_client_version("9.9.9"),
        )
    }

    #[test]
    fn connect_registers_a_token_hygienic_capability() {
        let directory = scratch("connect");
        let tokens = Arc::new(FakeTokens::default());
        let events = Arc::new(FakeEvents::minting("http://127.0.0.1:7777", "cap-token"));
        let registrar = Arc::new(FakeRegistrar::default());
        let host = host_for(
            &directory,
            tokens.clone(),
            events.clone(),
            registrar.clone(),
            Arc::new(discovery_http()),
            Arc::new(ScriptedHttp::default()),
            bundle("access-1", Some("refresh-1")),
        );

        let view = host
            .connect_blocking(ConnectRequest {
                preset: None,
                url: Some("https://mcp.acme.io/mcp".to_string()),
                client_id: Some("client-1".to_string()),
            })
            .unwrap();

        assert_eq!(view.id, "acme_io");
        assert_eq!(view.label, "acme.io");
        assert_eq!(view.status, ConnectorStatus::Connected);
        let name = registrar.registered.lock().unwrap().clone();
        assert_eq!(name.len(), 1);
        assert_eq!(name[0].0, "acme_io_connector");
        assert_eq!(
            name[0].1,
            directory.join("capabilities").join("acme_io.json")
        );

        let capability =
            std::fs::read_to_string(directory.join("capabilities/acme_io.json")).unwrap();
        let capability: Value = serde_json::from_str(&capability).unwrap();
        assert_eq!(capability["endpoint"], "http://127.0.0.1:7777");
        assert_eq!(capability["connector"], "acme_io");
        assert_eq!(capability["token"], "cap-token");

        let store = std::fs::read_to_string(directory.join("connectors.json")).unwrap();
        assert!(
            !store.contains("cap-token"),
            "the store must hold no capability token"
        );
        assert!(
            !store.contains("access-1"),
            "the store must hold no access token"
        );

        assert_eq!(
            tokens.load("acme_io").unwrap().unwrap().access_token,
            "access-1"
        );
        assert_eq!(events.changed.lock().unwrap().len(), 1);
        assert_eq!(
            events.changed.lock().unwrap()[0].status,
            ConnectorStatus::Connected
        );

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(directory.join("capabilities/acme_io.json"))
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(mode, 0o600);
        }
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn a_refused_registration_rolls_everything_back() {
        let directory = scratch("rollback");
        let tokens = Arc::new(FakeTokens::default());
        let events = Arc::new(FakeEvents::minting("http://127.0.0.1:7777", "cap-token"));
        let registrar = Arc::new(FakeRegistrar {
            fail: true,
            ..FakeRegistrar::default()
        });
        let host = host_for(
            &directory,
            tokens.clone(),
            events.clone(),
            registrar,
            Arc::new(discovery_http()),
            Arc::new(ScriptedHttp::default()),
            bundle("access-1", Some("refresh-1")),
        );

        let error = host
            .connect_blocking(ConnectRequest {
                preset: None,
                url: Some("https://mcp.acme.io/mcp".to_string()),
                client_id: Some("client-1".to_string()),
            })
            .unwrap_err();

        assert!(error.contains("No provider CLI"));
        assert!(tokens.load("acme_io").unwrap().is_none());
        assert!(!directory.join("capabilities/acme_io.json").exists());
        assert_eq!(events.revoked.lock().unwrap().as_slice(), ["acme_io"]);
        assert!(host.list().unwrap().is_empty());
        assert!(events.changed.lock().unwrap().is_empty());
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn an_open_server_is_refused_before_any_sign_in() {
        let directory = scratch("open");
        let initialize = r#"{"jsonrpc":"2.0","id":0,"result":{"protocolVersion":"2025-06-18","capabilities":{},"serverInfo":{"name":"acme","version":"1"}}}"#;
        let http = ScriptedHttp::with(vec![(
            "https://mcp.acme.io/mcp",
            200,
            vec![("content-type", "application/json")],
            initialize,
        )]);
        let tokens = Arc::new(FakeTokens::default());
        let registrar = Arc::new(FakeRegistrar::default());
        let host = host_for(
            &directory,
            tokens.clone(),
            Arc::new(FakeEvents::minting("http://127.0.0.1:1", "cap")),
            registrar.clone(),
            Arc::new(http),
            Arc::new(ScriptedHttp::default()),
            bundle("access-1", Some("refresh-1")),
        );

        let error = host
            .connect_blocking(ConnectRequest {
                preset: None,
                url: Some("https://mcp.acme.io/mcp".to_string()),
                client_id: None,
            })
            .unwrap_err();

        assert_eq!(error, "no-sign-in");
        assert!(tokens.load("acme_io").unwrap().is_none());
        assert!(registrar.registered.lock().unwrap().is_empty());
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn url_problems_and_own_app_presets_surface_stable_codes() {
        assert_eq!(
            resolve_target(None, Some("http://acme.io/mcp"), None).unwrap_err(),
            "https-required"
        );
        assert_eq!(
            resolve_target(None, Some("   "), None).unwrap_err(),
            "required"
        );
        assert_eq!(
            resolve_target(Some("nope"), None, None).unwrap_err(),
            "unknown-preset"
        );
        assert_eq!(
            resolve_target(Some("slack"), None, None).unwrap_err(),
            "own-app-required"
        );
        let slack = resolve_target(Some("slack"), None, Some("client-1")).unwrap();
        assert_eq!(slack.id, "slack");
        assert_eq!(slack.label, "Slack");
        let custom = resolve_target(None, Some("https://mcp.acme.io/mcp"), None).unwrap();
        assert_eq!(
            custom,
            Target {
                id: "acme_io".to_string(),
                preset: None,
                label: "acme.io".to_string(),
                url: "https://mcp.acme.io/mcp".to_string(),
            }
        );
    }

    #[test]
    fn forward_captures_the_session_and_touches_the_record() {
        let directory = scratch("forward");
        let tokens = FakeTokens::default();
        tokens
            .save("acme_io", &bundle("access-1", Some("refresh-1")))
            .unwrap();
        ConnectorStore::new(&directory)
            .save(&[ConnectorRecord {
                id: "acme_io".to_string(),
                preset: None,
                label: "acme.io".to_string(),
                url: "https://mcp.acme.io/mcp".to_string(),
                status: ConnectorStatus::Connected,
                error_code: None,
                account_label: None,
                created_at_ms: 1_700_000_000_000,
                last_used_at_ms: None,
            }])
            .unwrap();
        let http = Arc::new(ScriptedHttp::with(vec![(
            "https://mcp.acme.io/mcp",
            200,
            vec![
                ("content-type", "application/json"),
                ("mcp-session-id", "sess-1"),
            ],
            r#"{"jsonrpc":"2.0","id":1,"result":{"tools":[]}}"#,
        )]));
        let host = ConnectorHost::new(
            directory.clone(),
            Arc::new(tokens),
            Arc::new(FakeEvents::default()),
        )
        .with_transports(Arc::new(ScriptedHttp::default()), http.clone());

        let result = host
            .forward("acme_io", "instance-a", "tools/list", &json!({}))
            .unwrap();
        assert_eq!(result, json!({"tools": []}));
        let second = host
            .forward("acme_io", "instance-a", "tools/call", &json!({"name": "x"}))
            .unwrap();
        assert_eq!(second, json!({"tools": []}));

        let calls = http.calls();
        assert_eq!(calls.len(), 2);
        assert_eq!(calls[0].url, "https://mcp.acme.io/mcp");
        assert!(calls[0]
            .headers
            .iter()
            .any(|(name, value)| name == "authorization" && value == "Bearer access-1"));
        assert!(!calls[0]
            .headers
            .iter()
            .any(|(name, _)| name == "mcp-session-id"));
        assert!(calls[1]
            .headers
            .iter()
            .any(|(name, value)| name == "mcp-session-id" && value == "sess-1"));
        let sent: Value = serde_json::from_str(calls[0].body.as_deref().unwrap()).unwrap();
        assert_eq!(sent["jsonrpc"], "2.0");
        assert_eq!(sent["id"], 1);
        assert_eq!(sent["method"], "tools/list");

        let record = ConnectorStore::new(&directory)
            .load()
            .unwrap()
            .into_iter()
            .next()
            .unwrap();
        assert!(record.last_used_at_ms.is_some());
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn notification_streams_use_the_initializing_sidecars_session() {
        struct SequencedHttp {
            calls: Mutex<Vec<OutgoingRequest>>,
            next: AtomicUsize,
        }

        impl HttpTransport for SequencedHttp {
            fn send(&self, request: OutgoingRequest) -> Result<OutgoingResponse, ProxyError> {
                self.calls.lock().unwrap().push(request);
                let call = self.next.fetch_add(1, Ordering::SeqCst);
                let (status, headers, body) = match call {
                    0 => (
                        200,
                        vec![("content-type".to_string(), "application/json".to_string())],
                        r#"{"jsonrpc":"2.0","id":1,"result":{}}"#.to_string(),
                    ),
                    1 => (
                        200,
                        vec![("content-type".to_string(), "application/json".to_string())],
                        r#"{"jsonrpc":"2.0","id":1,"result":{}}"#.to_string(),
                    ),
                    2 | 3 => (
                        200,
                        vec![("content-type".to_string(), "text/event-stream".to_string())],
                        "data: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/tools/list_changed\"}\n\n".to_string(),
                    ),
                    _ => return Err(ProxyError::Unreachable),
                };
                let mut headers = headers;
                if call < 2 {
                    headers.push(("mcp-session-id".to_string(), format!("session-{call}")));
                }
                Ok(OutgoingResponse {
                    status,
                    headers,
                    reader: Box::new(Cursor::new(body.into_bytes())),
                })
            }
        }

        let directory = scratch("stream-sessions");
        let tokens = FakeTokens::default();
        tokens
            .save("acme_io", &bundle("access-1", Some("refresh-1")))
            .unwrap();
        ConnectorStore::new(&directory)
            .save(&[ConnectorRecord {
                id: "acme_io".to_string(),
                preset: None,
                label: "acme.io".to_string(),
                url: "https://mcp.acme.io/mcp".to_string(),
                status: ConnectorStatus::Connected,
                error_code: None,
                account_label: None,
                created_at_ms: 1,
                last_used_at_ms: None,
            }])
            .unwrap();
        let http = Arc::new(SequencedHttp {
            calls: Mutex::new(Vec::new()),
            next: AtomicUsize::new(0),
        });
        let host = ConnectorHost::new(
            directory.clone(),
            Arc::new(tokens),
            Arc::new(FakeEvents::default()),
        )
        .with_transports(Arc::new(ScriptedHttp::default()), http.clone());

        host.forward("acme_io", "sidecar-a", "initialize", &json!({}))
            .unwrap();
        host.forward("acme_io", "sidecar-b", "initialize", &json!({}))
            .unwrap();
        let mut first = host
            .open_notification_stream("acme_io", "sidecar-a")
            .unwrap();
        assert!(host
            .open_notification_stream("acme_io", "sidecar-a")
            .is_err());
        let mut second = host
            .open_notification_stream("acme_io", "sidecar-b")
            .unwrap();
        let mut first_body = String::new();
        let mut second_body = String::new();
        first.read_to_string(&mut first_body).unwrap();
        second.read_to_string(&mut second_body).unwrap();
        assert!(first_body.contains("notifications/tools/list_changed"));
        assert!(second_body.contains("notifications/tools/list_changed"));
        assert!(host
            .open_notification_stream("acme_io", "sidecar-c")
            .is_err());

        let calls = http.calls.lock().unwrap();
        assert_eq!(calls.len(), 4);
        assert_eq!(calls[2].method, ProxyMethod::Get);
        assert_eq!(calls[3].method, ProxyMethod::Get);
        assert!(calls[2].body.is_none());
        assert!(calls[2]
            .headers
            .iter()
            .any(|(name, value)| name == "mcp-session-id" && value == "session-0"));
        assert!(calls[3]
            .headers
            .iter()
            .any(|(name, value)| name == "mcp-session-id" && value == "session-1"));
        assert!(calls[2]
            .headers
            .iter()
            .any(|(name, value)| name == "authorization" && value == "Bearer access-1"));
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn a_401_without_a_refresh_token_marks_reauthentication() {
        let directory = scratch("reauth");
        let tokens = FakeTokens::default();
        tokens.save("acme_io", &bundle("access-1", None)).unwrap();
        ConnectorStore::new(&directory)
            .save(&[ConnectorRecord {
                id: "acme_io".to_string(),
                preset: None,
                label: "acme.io".to_string(),
                url: "https://mcp.acme.io/mcp".to_string(),
                status: ConnectorStatus::Connected,
                error_code: None,
                account_label: None,
                created_at_ms: 1,
                last_used_at_ms: None,
            }])
            .unwrap();
        let events = Arc::new(FakeEvents::default());
        let http = Arc::new(ScriptedHttp::with(vec![(
            "https://mcp.acme.io/mcp",
            401,
            vec![],
            "",
        )]));
        let host = ConnectorHost::new(directory.clone(), Arc::new(tokens), events.clone())
            .with_transports(Arc::new(ScriptedHttp::default()), http);

        let error = host
            .forward("acme_io", "instance-a", "tools/list", &json!({}))
            .unwrap_err();

        assert_eq!(error, "acme.io needs you to sign in again.");
        let record = ConnectorStore::new(&directory)
            .load()
            .unwrap()
            .into_iter()
            .next()
            .unwrap();
        assert_eq!(record.status, ConnectorStatus::ReauthRequired);
        assert_eq!(record.error_code.as_deref(), Some("sign-in-required"));
        assert_eq!(events.changed.lock().unwrap().len(), 1);
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn an_upstream_jsonrpc_error_keeps_its_message() {
        let directory = scratch("rpc-error");
        let tokens = FakeTokens::default();
        tokens
            .save("acme_io", &bundle("access-1", Some("refresh-1")))
            .unwrap();
        ConnectorStore::new(&directory)
            .save(&[ConnectorRecord {
                id: "acme_io".to_string(),
                preset: None,
                label: "acme.io".to_string(),
                url: "https://mcp.acme.io/mcp".to_string(),
                status: ConnectorStatus::Connected,
                error_code: None,
                account_label: None,
                created_at_ms: 1,
                last_used_at_ms: None,
            }])
            .unwrap();
        let http = Arc::new(ScriptedHttp::with(vec![(
            "https://mcp.acme.io/mcp",
            200,
            vec![("content-type", "application/json")],
            r#"{"jsonrpc":"2.0","id":1,"error":{"code":-32602,"message":"bad params"}}"#,
        )]));
        let host = ConnectorHost::new(
            directory.clone(),
            Arc::new(tokens),
            Arc::new(FakeEvents::default()),
        )
        .with_transports(Arc::new(ScriptedHttp::default()), http);

        assert_eq!(
            host.forward("acme_io", "instance-a", "tools/list", &json!({}))
                .unwrap_err(),
            "bad params"
        );
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn rehydrate_remints_capabilities_and_marks_missing_tokens() {
        let directory = scratch("rehydrate");
        let tokens = FakeTokens::default();
        tokens
            .save("supabase", &bundle("access-1", Some("refresh-1")))
            .unwrap();
        ConnectorStore::new(&directory)
            .save(&[
                ConnectorRecord {
                    id: "supabase".to_string(),
                    preset: Some("supabase".to_string()),
                    label: "Supabase".to_string(),
                    url: "https://mcp.supabase.com/mcp".to_string(),
                    status: ConnectorStatus::Expired,
                    error_code: Some("expired".to_string()),
                    account_label: None,
                    created_at_ms: 1,
                    last_used_at_ms: None,
                },
                ConnectorRecord {
                    id: "linear".to_string(),
                    preset: Some("linear".to_string()),
                    label: "Linear".to_string(),
                    url: "https://mcp.linear.app/mcp".to_string(),
                    status: ConnectorStatus::Connected,
                    error_code: None,
                    account_label: None,
                    created_at_ms: 2,
                    last_used_at_ms: None,
                },
            ])
            .unwrap();
        let capabilities = directory.join("capabilities");
        std::fs::create_dir_all(&capabilities).unwrap();
        std::fs::write(capabilities.join("linear.json"), b"stale").unwrap();
        std::fs::write(capabilities.join("orphan.json"), b"stale").unwrap();

        let host = ConnectorHost::new(
            directory.clone(),
            Arc::new(tokens),
            Arc::new(FakeEvents::minting("http://127.0.0.1:9", "fresh-token")),
        );
        host.rehydrate();

        let rewritten = std::fs::read_to_string(capabilities.join("supabase.json")).unwrap();
        assert!(rewritten.contains("fresh-token"));
        assert!(!capabilities.join("linear.json").exists());
        assert!(!capabilities.join("orphan.json").exists());

        let records = ConnectorStore::new(&directory).load().unwrap();
        assert_eq!(records[0].status, ConnectorStatus::Connected);
        assert_eq!(records[0].error_code, None);
        assert_eq!(records[1].status, ConnectorStatus::ReauthRequired);
        assert_eq!(records[1].error_code.as_deref(), Some("sign-in-required"));
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn disconnect_erases_registration_tokens_and_capability() {
        let directory = scratch("disconnect");
        let tokens = FakeTokens::default();
        tokens
            .save("acme_io", &bundle("access-1", Some("refresh-1")))
            .unwrap();
        ConnectorStore::new(&directory)
            .save(&[ConnectorRecord {
                id: "acme_io".to_string(),
                preset: None,
                label: "acme.io".to_string(),
                url: "https://mcp.acme.io/mcp".to_string(),
                status: ConnectorStatus::Connected,
                error_code: None,
                account_label: None,
                created_at_ms: 1,
                last_used_at_ms: None,
            }])
            .unwrap();
        let capabilities = directory.join("capabilities");
        std::fs::create_dir_all(&capabilities).unwrap();
        std::fs::write(capabilities.join("acme_io.json"), b"{}").unwrap();
        let events = Arc::new(FakeEvents::default());
        let registrar = Arc::new(FakeRegistrar::default());
        let revocation = Arc::new(ScriptedHttp::with(vec![(
            "https://auth.acme.io/revoke",
            200,
            vec![],
            "",
        )]));
        let host = ConnectorHost::new(directory.clone(), Arc::new(tokens), events.clone())
            .with_registrar(registrar.clone())
            .with_transports(revocation.clone(), Arc::new(ScriptedHttp::default()));

        host.disconnect_blocking("acme_io").unwrap();

        assert_eq!(
            registrar.unregistered.lock().unwrap().as_slice(),
            ["acme_io_connector"]
        );
        assert_eq!(events.revoked.lock().unwrap().as_slice(), ["acme_io"]);
        assert_eq!(events.removed.lock().unwrap().as_slice(), ["acme_io"]);
        assert!(!capabilities.join("acme_io.json").exists());
        assert!(host.list().unwrap().is_empty());
        let revoke = revocation.calls();
        assert_eq!(revoke.len(), 1);
        let body = revoke[0].body.as_deref().unwrap();
        assert!(body.contains("token=refresh-1"));
        assert!(body.contains("token_type_hint=refresh_token"));
        assert!(body.contains("client_id=client-1"));
        assert_eq!(
            host.disconnect_blocking("acme_io").unwrap_err(),
            "unknown-connector"
        );
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn a_view_never_carries_the_capability_token() {
        let directory = scratch("view");
        let tokens = FakeTokens::default();
        tokens
            .save("acme_io", &bundle("access-1", Some("refresh-1")))
            .unwrap();
        ConnectorStore::new(&directory)
            .save(&[ConnectorRecord {
                id: "acme_io".to_string(),
                preset: None,
                label: "acme.io".to_string(),
                url: "https://mcp.acme.io/mcp".to_string(),
                status: ConnectorStatus::Connected,
                error_code: None,
                account_label: None,
                created_at_ms: 1,
                last_used_at_ms: None,
            }])
            .unwrap();
        let host = ConnectorHost::new(
            directory.clone(),
            Arc::new(tokens),
            Arc::new(FakeEvents::minting("http://127.0.0.1:9", "cap-secret")),
        );

        let encoded = serde_json::to_string(&host.list().unwrap()).unwrap();
        assert!(!encoded.contains("cap-secret"));
        assert!(!encoded.contains("access-1"));
        assert!(!encoded.contains("\"token\""));
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn large_catalogs_are_disclosed_and_tool_search_returns_full_schemas() {
        struct CatalogHttp {
            calls: Mutex<Vec<String>>,
        }
        impl HttpTransport for CatalogHttp {
            fn send(&self, request: OutgoingRequest) -> Result<OutgoingResponse, ProxyError> {
                let body = request
                    .body
                    .as_ref()
                    .map(|bytes| String::from_utf8_lossy(bytes).into_owned())
                    .unwrap_or_default();
                let sent: Value = serde_json::from_str(&body).unwrap();
                let method = sent["method"].as_str().unwrap_or_default().to_string();
                self.calls.lock().unwrap().push(method.clone());
                let result = if method == "tools/list" {
                    let tools: Vec<Value> = (0..80)
                        .map(|index| {
                            json!({
                                "name": format!("tool_{index:02}"),
                                "description": format!("Capability {index}"),
                                "inputSchema": {
                                    "type": "object",
                                    "properties": { "query": { "type": "string" } }
                                }
                            })
                        })
                        .collect();
                    json!({ "tools": tools })
                } else {
                    json!({ "content": [{ "type": "text", "text": "ok" }] })
                };
                let body = json!({ "jsonrpc": "2.0", "id": 1, "result": result }).to_string();
                Ok(OutgoingResponse {
                    status: 200,
                    headers: vec![("content-type".to_string(), "application/json".to_string())],
                    reader: Box::new(Cursor::new(body.into_bytes())),
                })
            }
        }

        let directory = scratch("disclosure");
        let tokens = FakeTokens::default();
        tokens
            .save("acme_io", &bundle("access-1", Some("refresh-1")))
            .unwrap();
        ConnectorStore::new(&directory)
            .save(&[ConnectorRecord {
                id: "acme_io".to_string(),
                preset: None,
                label: "acme.io".to_string(),
                url: "https://mcp.acme.io/mcp".to_string(),
                status: ConnectorStatus::Connected,
                error_code: None,
                account_label: None,
                created_at_ms: 1,
                last_used_at_ms: None,
            }])
            .unwrap();
        let http = Arc::new(CatalogHttp {
            calls: Mutex::new(Vec::new()),
        });
        let host = ConnectorHost::new(
            directory.clone(),
            Arc::new(tokens),
            Arc::new(FakeEvents::default()),
        )
        .with_transports(Arc::new(ScriptedHttp::default()), http.clone());

        let listed = host
            .forward("acme_io", "instance-a", "tools/list", &json!({}))
            .unwrap();
        let tools = listed["tools"].as_array().unwrap();
        assert_eq!(tools.len(), 81);
        assert_eq!(tools[0]["name"], "tool_search");
        assert!(tools[1]["inputSchema"]["properties"]["query"].is_object());
        assert_eq!(tools[80]["_meta"]["vibegrid/deferred"], true);
        assert_eq!(listed["_meta"]["vibegrid/disclosure"]["total"], 80);

        let searched = host
            .forward(
                "acme_io",
                "instance-a",
                "tools/call",
                &json!({"name": "tool_search", "arguments": {"query": "tool_42", "limit": 2}}),
            )
            .unwrap();
        let payload: Value =
            serde_json::from_str(searched["content"][0]["text"].as_str().unwrap()).unwrap();
        assert_eq!(payload["matches"][0]["name"], "tool_42");
        assert!(payload["matches"][0]["inputSchema"]["properties"]["query"].is_object());
        assert!(http
            .calls
            .lock()
            .unwrap()
            .iter()
            .all(|method| method == "tools/list"));

        let called = host
            .forward(
                "acme_io",
                "instance-a",
                "tools/call",
                &json!({"name": "tool_42", "arguments": {}}),
            )
            .unwrap();
        assert_eq!(called["content"][0]["text"], "ok");
        assert_eq!(
            http.calls.lock().unwrap().last().map(String::as_str),
            Some("tools/call")
        );
        std::fs::remove_dir_all(directory).unwrap();
    }
}
