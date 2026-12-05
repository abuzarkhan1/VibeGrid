//! One MCP Streamable HTTP exchange: send the sidecar's JSON-RPC body upstream
//! and return a plain JSON answer. Requests carry the connector's OAuth token;
//! a 401 triggers exactly one refresh (single-flight per connector) and one
//! retry. Transport failures resolve to typed errors, never panics.

use std::collections::HashMap;
use std::io::Read;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::Value;

use super::oauth::{self, TokenResponse};
use super::rpc::{self, SseCollector};
use super::tokens::{TokenBundle, TokenStore};

/// The reference proxy's deadline; a long tool call still fits.
pub const PROXY_TIMEOUT: Duration = Duration::from_secs(5 * 60);
pub const MAX_REQUEST_BYTES: usize = 1024 * 1024;
pub const MAX_RESPONSE_BYTES: usize = 16 * 1024 * 1024;

const READ_CHUNK_BYTES: usize = 8192;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProxyMethod {
    Get,
    Post,
    Delete,
}

impl ProxyMethod {
    fn as_str(self) -> &'static str {
        match self {
            ProxyMethod::Get => "GET",
            ProxyMethod::Post => "POST",
            ProxyMethod::Delete => "DELETE",
        }
    }
}

/// Everything the sidecar asks for; `access_token` is filled in by the layer
/// that holds the token bundle, never by the provider.
#[derive(Debug, Clone)]
pub struct ProxyRequest {
    pub url: String,
    pub method: ProxyMethod,
    pub body: Option<Value>,
    pub session_id: Option<String>,
    pub protocol_version: Option<String>,
    pub access_token: Option<String>,
    pub display_name: String,
}

#[derive(Debug, Clone, PartialEq)]
pub enum ProxyBody {
    Json(Value),
    Text { value: String, content_type: String },
    Empty,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ProxyResult {
    pub status: u16,
    /// Upstream `Mcp-Session-Id`, passed back so the client keeps its session.
    pub session_id: Option<String>,
    /// Response headers; discovery reads `WWW-Authenticate` from a 401 here.
    pub headers: Vec<(String, String)>,
    pub body: ProxyBody,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProxyError {
    Unreachable,
    Timeout,
    RequestTooLarge,
    ResponseTooLarge,
    MissingRefreshToken,
    RefreshFailed,
}

impl ProxyError {
    /// The copy the model reads in the tool error.
    pub fn message(self, display_name: &str) -> String {
        match self {
            ProxyError::Unreachable => format!("VibeGrid could not reach {display_name}."),
            ProxyError::Timeout => format!("{display_name} did not answer in time."),
            ProxyError::RequestTooLarge => format!("The request to {display_name} is too large."),
            ProxyError::ResponseTooLarge => {
                format!("{display_name} sent a response larger than VibeGrid accepts.")
            }
            ProxyError::MissingRefreshToken | ProxyError::RefreshFailed => {
                format!("{display_name} needs you to sign in again.")
            }
        }
    }
}

/// What a transport is asked to send. Headers are ordered pairs so tests can
/// assert the exact wire shape.
pub struct OutgoingRequest {
    pub url: String,
    pub method: ProxyMethod,
    pub headers: Vec<(String, String)>,
    pub body: Option<Vec<u8>>,
}

pub struct OutgoingResponse {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub reader: Box<dyn Read + Send + Sync>,
}

pub trait HttpTransport: Send + Sync {
    fn send(&self, request: OutgoingRequest) -> Result<OutgoingResponse, ProxyError>;
}

pub(crate) fn header<'a>(headers: &'a [(String, String)], name: &str) -> Option<&'a str> {
    headers
        .iter()
        .find(|(key, _)| key.eq_ignore_ascii_case(name))
        .map(|(_, value)| value.as_str())
}

fn is_event_stream(headers: &[(String, String)]) -> bool {
    header(headers, "content-type")
        .is_some_and(|value| value.to_ascii_lowercase().contains("text/event-stream"))
}

fn is_json(headers: &[(String, String)]) -> bool {
    header(headers, "content-type").is_some_and(|value| value.to_ascii_lowercase().contains("json"))
}

fn read_capped(reader: &mut (dyn Read + Send + Sync), cap: usize) -> Result<Vec<u8>, ProxyError> {
    let mut out = Vec::new();
    let mut chunk = [0u8; READ_CHUNK_BYTES];
    loop {
        let read = reader
            .read(&mut chunk)
            .map_err(|_| ProxyError::Unreachable)?;
        if read == 0 {
            return Ok(out);
        }
        if out.len() + read > cap {
            return Err(ProxyError::ResponseTooLarge);
        }
        out.extend_from_slice(&chunk[..read]);
    }
}

fn send_request(
    transport: &dyn HttpTransport,
    request: &ProxyRequest,
) -> Result<OutgoingResponse, ProxyError> {
    let body = match (request.method, request.body.as_ref()) {
        (ProxyMethod::Post, Some(body)) => {
            Some(serde_json::to_vec(body).map_err(|_| ProxyError::Unreachable)?)
        }
        _ => None,
    };
    if body
        .as_ref()
        .is_some_and(|bytes| bytes.len() > MAX_REQUEST_BYTES)
    {
        return Err(ProxyError::RequestTooLarge);
    }
    let mut headers = vec![(
        "accept".to_string(),
        "application/json, text/event-stream".to_string(),
    )];
    if request.method == ProxyMethod::Post {
        headers.push(("content-type".to_string(), "application/json".to_string()));
    }
    if let Some(session) = &request.session_id {
        headers.push(("mcp-session-id".to_string(), session.clone()));
    }
    if let Some(version) = &request.protocol_version {
        headers.push(("mcp-protocol-version".to_string(), version.clone()));
    }
    if let Some(token) = &request.access_token {
        headers.push(("authorization".to_string(), format!("Bearer {token}")));
    }
    transport.send(OutgoingRequest {
        url: request.url.clone(),
        method: request.method,
        headers,
        body,
    })
}

/// Sends the exchange upstream. SSE answers collapse to their JSON-RPC
/// responses and stop being read once every expected answer arrived.
pub fn exchange(
    transport: &dyn HttpTransport,
    request: &ProxyRequest,
) -> Result<ProxyResult, ProxyError> {
    let request_ids = match request.method {
        ProxyMethod::Post => request
            .body
            .as_ref()
            .map(rpc::request_ids)
            .unwrap_or_default(),
        ProxyMethod::Get | ProxyMethod::Delete => Vec::new(),
    };
    let mut response = send_request(transport, request)?;
    let session_id = header(&response.headers, "mcp-session-id").map(str::to_string);
    let response_headers = response.headers.clone();

    if is_event_stream(&response.headers) && response.status < 300 {
        let mut collector = SseCollector::new(request_ids.clone());
        let mut chunk = [0u8; READ_CHUNK_BYTES];
        let mut total = 0usize;
        loop {
            let read = response
                .reader
                .read(&mut chunk)
                .map_err(|_| ProxyError::Unreachable)?;
            if read == 0 {
                break;
            }
            total += read;
            if total > MAX_RESPONSE_BYTES {
                return Err(ProxyError::ResponseTooLarge);
            }
            if collector.push(&chunk[..read]) {
                break;
            }
        }
        collector.finish();
        if request_ids.is_empty() {
            return Ok(ProxyResult {
                status: 202,
                session_id,
                headers: response_headers,
                body: ProxyBody::Empty,
            });
        }
        let Some(body) = request.body.as_ref() else {
            return Err(ProxyError::Unreachable);
        };
        if !collector.is_complete() {
            let message = format!(
                "{} closed the stream without answering every request.",
                request.display_name
            );
            return Ok(ProxyResult {
                status: 200,
                session_id,
                headers: response_headers.clone(),
                body: ProxyBody::Json(rpc::error_result(body, &message)),
            });
        }
        let responses = collector.responses();
        let value = if body.is_array() {
            Value::Array(responses)
        } else {
            responses.into_iter().next().unwrap_or(Value::Null)
        };
        return Ok(ProxyResult {
            status: 200,
            session_id,
            headers: response_headers,
            body: ProxyBody::Json(value),
        });
    }

    let status = response.status;
    let content_type = header(&response.headers, "content-type")
        .unwrap_or("text/plain; charset=utf-8")
        .to_string();
    let json = is_json(&response.headers);
    let bytes = read_capped(response.reader.as_mut(), MAX_RESPONSE_BYTES)?;
    if bytes.is_empty() {
        return Ok(ProxyResult {
            status,
            session_id,
            headers: response_headers,
            body: ProxyBody::Empty,
        });
    }
    if json {
        if let Ok(value) = serde_json::from_slice::<Value>(&bytes) {
            return Ok(ProxyResult {
                status,
                session_id,
                headers: response_headers,
                body: ProxyBody::Json(value),
            });
        }
    }
    Ok(ProxyResult {
        status,
        session_id,
        headers: response_headers,
        body: ProxyBody::Text {
            value: String::from_utf8_lossy(&bytes).into_owned(),
            content_type,
        },
    })
}

/// Exchanges the refresh token at the bundle's token endpoint. The rotated
/// refresh token replaces the old one; an omitted `expires_in` clears the
/// expiry instead of inventing one.
pub fn refresh_tokens(
    transport: &dyn HttpTransport,
    bundle: &TokenBundle,
    now_ms: u64,
) -> Result<TokenBundle, ProxyError> {
    let refresh_token = bundle
        .refresh_token
        .as_deref()
        .ok_or(ProxyError::MissingRefreshToken)?;
    let form = oauth::refresh_request_body(
        refresh_token,
        &bundle.client_id,
        &bundle.resource,
        bundle.client_secret.as_deref(),
    );
    let form = url::form_urlencoded::Serializer::new(String::new())
        .extend_pairs(form)
        .finish();
    let response = transport
        .send(OutgoingRequest {
            url: bundle.token_endpoint.clone(),
            method: ProxyMethod::Post,
            headers: vec![
                (
                    "content-type".to_string(),
                    "application/x-www-form-urlencoded".to_string(),
                ),
                ("accept".to_string(), "application/json".to_string()),
            ],
            body: Some(form.into_bytes()),
        })
        .map_err(|_| ProxyError::RefreshFailed)?;
    if !(200..300).contains(&response.status) {
        return Err(ProxyError::RefreshFailed);
    }
    let mut response = response;
    let bytes = read_capped(response.reader.as_mut(), MAX_RESPONSE_BYTES)
        .map_err(|_| ProxyError::RefreshFailed)?;
    let token = TokenResponse::parse(&String::from_utf8_lossy(&bytes))
        .map_err(|_| ProxyError::RefreshFailed)?;
    let scopes = token.scopes();
    Ok(TokenBundle {
        access_token: token.access_token,
        refresh_token: token.refresh_token.or_else(|| bundle.refresh_token.clone()),
        token_endpoint: bundle.token_endpoint.clone(),
        client_id: bundle.client_id.clone(),
        client_secret: bundle.client_secret.clone(),
        resource: bundle.resource.clone(),
        scopes: if scopes.is_empty() {
            bundle.scopes.clone()
        } else {
            scopes
        },
        issuer: bundle.issuer.clone(),
        revocation_endpoint: bundle.revocation_endpoint.clone(),
        expires_at_ms: oauth::expires_at_ms(now_ms, token.expires_in),
    })
}

/// One admission gate per connector, so concurrent 401s share one refresh.
#[derive(Default)]
pub struct RefreshGate {
    locks: Mutex<HashMap<String, Arc<Mutex<()>>>>,
}

impl RefreshGate {
    pub fn new() -> Self {
        Self::default()
    }

    fn entry(&self, connector: &str) -> Arc<Mutex<()>> {
        let mut locks = self
            .locks
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        locks.entry(connector.to_string()).or_default().clone()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ForwardError {
    /// The sign-in can no longer be refreshed; the user must reconnect.
    ReauthRequired,
    Transport(ProxyError),
}

#[derive(Debug, Clone, PartialEq)]
pub struct ForwardOutcome {
    pub result: ProxyResult,
    /// True when this call rotated and persisted the token bundle.
    pub refreshed: bool,
}

/// Sends one exchange with the stored token; on a 401 refreshes once
/// (single-flight per connector) and retries once.
pub fn forward_with_refresh(
    gate: &RefreshGate,
    connector: &str,
    store: &dyn TokenStore,
    transport: &dyn HttpTransport,
    mut request: ProxyRequest,
    now_ms: u64,
) -> Result<ForwardOutcome, ForwardError> {
    let bundle = store
        .load(connector)
        .map_err(|_| ForwardError::ReauthRequired)?
        .ok_or(ForwardError::ReauthRequired)?;
    request.access_token = Some(bundle.access_token.clone());
    let first = exchange(transport, &request).map_err(ForwardError::Transport)?;
    if first.status != 401 {
        return Ok(ForwardOutcome {
            result: first,
            refreshed: false,
        });
    }

    let gate = gate.entry(connector);
    let _guard = gate.lock().unwrap_or_else(|poison| poison.into_inner());
    // Another call may have refreshed while this one waited for the gate.
    let current = store
        .load(connector)
        .map_err(|_| ForwardError::ReauthRequired)?
        .ok_or(ForwardError::ReauthRequired)?;
    let (bundle, refreshed) = if current.access_token != bundle.access_token {
        (current, false)
    } else {
        let rotated = refresh_tokens(transport, &current, now_ms)
            .map_err(|_| ForwardError::ReauthRequired)?;
        store
            .save(connector, &rotated)
            .map_err(|_| ForwardError::ReauthRequired)?;
        (rotated, true)
    };
    request.access_token = Some(bundle.access_token);
    let retry = exchange(transport, &request).map_err(ForwardError::Transport)?;
    Ok(ForwardOutcome {
        result: retry,
        refreshed,
    })
}

/// Opens a long-lived upstream response, refreshing once on a 401 without
/// consuming its event stream.
pub fn open_with_refresh(
    gate: &RefreshGate,
    connector: &str,
    store: &dyn TokenStore,
    transport: &dyn HttpTransport,
    mut request: ProxyRequest,
    now_ms: u64,
) -> Result<OutgoingResponse, ForwardError> {
    let bundle = store
        .load(connector)
        .map_err(|_| ForwardError::ReauthRequired)?
        .ok_or(ForwardError::ReauthRequired)?;
    request.access_token = Some(bundle.access_token.clone());
    let first = send_request(transport, &request).map_err(ForwardError::Transport)?;
    if first.status != 401 {
        return Ok(first);
    }
    drop(first);

    let gate = gate.entry(connector);
    let _guard = gate.lock().unwrap_or_else(|poison| poison.into_inner());
    let current = store
        .load(connector)
        .map_err(|_| ForwardError::ReauthRequired)?
        .ok_or(ForwardError::ReauthRequired)?;
    let bundle = if current.access_token != bundle.access_token {
        current
    } else {
        let rotated = refresh_tokens(transport, &current, now_ms)
            .map_err(|_| ForwardError::ReauthRequired)?;
        store
            .save(connector, &rotated)
            .map_err(|_| ForwardError::ReauthRequired)?;
        rotated
    };
    request.access_token = Some(bundle.access_token);
    send_request(transport, &request).map_err(ForwardError::Transport)
}

/// The real transport: `ureq` with the reference deadlines and no redirects.
pub struct UreqTransport {
    agent: ureq::Agent,
}

impl UreqTransport {
    pub fn new() -> Self {
        Self::with_timeout(PROXY_TIMEOUT)
    }

    /// A shorter deadline for discovery, where a slow answer is a failure.
    pub fn with_timeout(timeout: Duration) -> Self {
        Self {
            agent: ureq::AgentBuilder::new()
                .timeout(timeout)
                .redirects(0)
                .build(),
        }
    }
}

impl Default for UreqTransport {
    fn default() -> Self {
        Self::new()
    }
}

impl HttpTransport for UreqTransport {
    fn send(&self, request: OutgoingRequest) -> Result<OutgoingResponse, ProxyError> {
        let mut outgoing = self.agent.request(request.method.as_str(), &request.url);
        for (name, value) in &request.headers {
            outgoing = outgoing.set(name, value);
        }
        let result = match &request.body {
            Some(body) => outgoing.send_bytes(body),
            None => outgoing.call(),
        };
        let response = match result {
            Ok(response) => response,
            Err(ureq::Error::Status(_, response)) => response,
            Err(ureq::Error::Transport(error)) => {
                return Err(if is_timeout(&error) {
                    ProxyError::Timeout
                } else {
                    ProxyError::Unreachable
                });
            }
        };
        let headers = response
            .headers_names()
            .iter()
            .flat_map(|name| {
                response
                    .all(name)
                    .into_iter()
                    .map(|value| (name.clone(), value.to_string()))
                    .collect::<Vec<_>>()
            })
            .collect();
        Ok(OutgoingResponse {
            status: response.status(),
            headers,
            reader: response.into_reader(),
        })
    }
}

fn is_timeout(error: &ureq::Transport) -> bool {
    error
        .message()
        .is_some_and(|message| message.contains("timed out"))
}

#[cfg(test)]
pub(crate) mod test_support {
    use std::collections::HashMap;
    use std::io::Cursor;
    use std::sync::Mutex;

    use serde_json::Value;

    use super::*;

    #[derive(Clone)]
    pub(crate) struct Recorded {
        pub(crate) method: ProxyMethod,
        pub(crate) url: String,
        pub(crate) headers: HashMap<String, String>,
        pub(crate) body: String,
    }

    type Responder = Box<dyn Fn(&Recorded) -> Result<OutgoingResponse, ProxyError> + Send + Sync>;

    pub(crate) struct ScriptedHttp {
        sent: Mutex<Vec<Recorded>>,
        respond: Responder,
    }

    impl ScriptedHttp {
        pub(crate) fn new(
            respond: impl Fn(&Recorded) -> Result<OutgoingResponse, ProxyError> + Send + Sync + 'static,
        ) -> Self {
            Self {
                sent: Mutex::new(Vec::new()),
                respond: Box::new(respond),
            }
        }

        pub(crate) fn calls(&self) -> Vec<Recorded> {
            self.sent.lock().unwrap().clone()
        }

        pub(crate) fn single_call(&self) -> Recorded {
            let calls = self.calls();
            assert_eq!(calls.len(), 1, "expected exactly one outgoing request");
            calls.into_iter().next().unwrap()
        }
    }

    impl HttpTransport for ScriptedHttp {
        fn send(&self, request: OutgoingRequest) -> Result<OutgoingResponse, ProxyError> {
            let recorded = Recorded {
                method: request.method,
                url: request.url.clone(),
                headers: request
                    .headers
                    .iter()
                    .map(|(name, value)| (name.to_ascii_lowercase(), value.clone()))
                    .collect(),
                body: request
                    .body
                    .as_deref()
                    .map(|bytes| String::from_utf8_lossy(bytes).into_owned())
                    .unwrap_or_default(),
            };
            self.sent.lock().unwrap().push(recorded.clone());
            (self.respond)(&recorded)
        }
    }

    pub(crate) fn bytes_response(
        status: u16,
        headers: &[(&str, &str)],
        body: Vec<u8>,
    ) -> OutgoingResponse {
        OutgoingResponse {
            status,
            headers: headers
                .iter()
                .map(|(name, value)| (name.to_string(), value.to_string()))
                .collect(),
            reader: Box::new(Cursor::new(body)),
        }
    }

    pub(crate) fn json_response(status: u16, value: Value) -> OutgoingResponse {
        bytes_response(
            status,
            &[("content-type", "application/json")],
            serde_json::to_vec(&value).unwrap(),
        )
    }

    pub(crate) fn sse_response(body: Vec<u8>) -> OutgoingResponse {
        bytes_response(200, &[("content-type", "text/event-stream")], body)
    }

    pub(crate) fn empty_response(status: u16) -> OutgoingResponse {
        bytes_response(status, &[], Vec::new())
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::io::Cursor;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Condvar, Mutex};

    use serde_json::json;

    use super::*;
    use crate::mcp_connectors::tokens::test_support::MemoryTokens;

    const MCP_URL: &str = "https://mcp.example/mcp";
    const TOKEN_URL: &str = "https://auth.example/token";

    use super::test_support::*;

    fn request(url: &str) -> ProxyRequest {
        ProxyRequest {
            url: url.to_string(),
            method: ProxyMethod::Post,
            body: Some(json!({"jsonrpc": "2.0", "id": 1, "method": "tools/list"})),
            session_id: None,
            protocol_version: Some(rpc::PROTOCOL_VERSION.to_string()),
            access_token: None,
            display_name: "Acme".to_string(),
        }
    }

    fn bundle(access: &str, refresh: &str) -> TokenBundle {
        TokenBundle {
            access_token: access.to_string(),
            refresh_token: Some(refresh.to_string()),
            token_endpoint: TOKEN_URL.to_string(),
            client_id: "client-abc".to_string(),
            client_secret: None,
            resource: MCP_URL.to_string(),
            scopes: vec!["read".to_string()],
            issuer: Some("https://auth.example".to_string()),
            revocation_endpoint: None,
            expires_at_ms: None,
        }
    }

    #[test]
    fn a_json_answer_passes_through_with_its_session_id() {
        let http = ScriptedHttp::new(|_| {
            Ok(bytes_response(
                200,
                &[
                    ("content-type", "application/json"),
                    ("mcp-session-id", "session-1"),
                ],
                br#"{"jsonrpc":"2.0","id":1,"result":{"tools":[]}}"#.to_vec(),
            ))
        });
        let request = ProxyRequest {
            session_id: Some("session-0".to_string()),
            access_token: Some("token-1".to_string()),
            ..request(MCP_URL)
        };
        let result = exchange(&http, &request).unwrap();
        assert_eq!(result.status, 200);
        assert_eq!(result.session_id.as_deref(), Some("session-1"));
        assert_eq!(
            result.body,
            ProxyBody::Json(json!({"jsonrpc": "2.0", "id": 1, "result": {"tools": []}}))
        );

        let sent = http.single_call();
        assert_eq!(sent.method, ProxyMethod::Post);
        assert_eq!(
            sent.headers["accept"],
            "application/json, text/event-stream"
        );
        assert_eq!(sent.headers["content-type"], "application/json");
        assert_eq!(sent.headers["mcp-session-id"], "session-0");
        assert_eq!(sent.headers["mcp-protocol-version"], "2025-06-18");
        assert_eq!(sent.headers["authorization"], "Bearer token-1");
        let body: Value = serde_json::from_str(&sent.body).unwrap();
        assert_eq!(body["method"], "tools/list");
    }

    #[test]
    fn a_delete_carries_no_body_or_content_type() {
        let http = ScriptedHttp::new(|_| Ok(empty_response(204)));
        let request = ProxyRequest {
            method: ProxyMethod::Delete,
            body: None,
            session_id: Some("session-1".to_string()),
            access_token: Some("token-1".to_string()),
            ..request(MCP_URL)
        };
        let result = exchange(&http, &request).unwrap();
        assert_eq!(result.status, 204);
        assert_eq!(result.body, ProxyBody::Empty);

        let sent = http.single_call();
        assert_eq!(sent.method, ProxyMethod::Delete);
        assert!(!sent.headers.contains_key("content-type"));
        assert!(sent.body.is_empty());
        assert_eq!(sent.headers["authorization"], "Bearer token-1");
    }

    #[test]
    fn an_event_stream_collapses_to_json_and_stops_reading() {
        let mut body =
            b"data: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"ok\":true}}\n\n".to_vec();
        for _ in 0..40_000 {
            body.extend_from_slice(b": keep-alive\n\n");
        }
        let total = body.len();
        let read = Arc::new(Mutex::new(0usize));
        let counter = read.clone();
        let http = ScriptedHttp::new(move |_| {
            Ok(OutgoingResponse {
                status: 200,
                headers: vec![("content-type".to_string(), "text/event-stream".to_string())],
                reader: Box::new(CountingReader {
                    inner: Cursor::new(body.clone()),
                    read: counter.clone(),
                }),
            })
        });
        let request = ProxyRequest {
            access_token: Some("token-1".to_string()),
            ..request(MCP_URL)
        };
        let result = exchange(&http, &request).unwrap();
        assert_eq!(
            result.body,
            ProxyBody::Json(json!({"jsonrpc": "2.0", "id": 1, "result": {"ok": true}}))
        );
        let bytes_read = *read.lock().unwrap();
        assert!(
            bytes_read < total,
            "the stream should stop being read after the answer ({bytes_read} of {total})"
        );
        assert!(
            bytes_read <= 64 * 1024,
            "read too far past the answer: {bytes_read}"
        );
    }

    struct CountingReader {
        inner: Cursor<Vec<u8>>,
        read: Arc<Mutex<usize>>,
    }

    impl Read for CountingReader {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            let read = self.inner.read(buf)?;
            *self.read.lock().unwrap() += read;
            Ok(read)
        }
    }

    #[test]
    fn a_notification_only_post_gets_an_empty_accepted() {
        let http = ScriptedHttp::new(|_| {
            Ok(sse_response(
                b"data: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/progress\"}\n\n".to_vec(),
            ))
        });
        let request = ProxyRequest {
            body: Some(json!({"jsonrpc": "2.0", "method": "notifications/initialized"})),
            access_token: Some("token-1".to_string()),
            ..request(MCP_URL)
        };
        let result = exchange(&http, &request).unwrap();
        assert_eq!(result.status, 202);
        assert_eq!(result.body, ProxyBody::Empty);
    }

    #[test]
    fn a_stream_that_ends_early_answers_each_request_with_an_error() {
        let http = ScriptedHttp::new(|_| {
            Ok(sse_response(
                b"data: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{}}\n\n".to_vec(),
            ))
        });
        let request = ProxyRequest {
            body: Some(json!([
                {"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
                {"jsonrpc": "2.0", "id": 2, "method": "tools/call"}
            ])),
            access_token: Some("token-1".to_string()),
            ..request(MCP_URL)
        };
        let result = exchange(&http, &request).unwrap();
        assert_eq!(result.status, 200);
        let rows = match &result.body {
            ProxyBody::Json(Value::Array(rows)) => rows.clone(),
            other => panic!("expected a JSON array of errors, got {other:?}"),
        };
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["id"], 1);
        assert_eq!(rows[1]["id"], 2);
        assert!(rows[0]["error"]["message"]
            .as_str()
            .unwrap()
            .contains("closed the stream"));
    }

    #[test]
    fn a_batch_answer_keeps_request_order() {
        let http = ScriptedHttp::new(|_| {
            Ok(sse_response(
                concat!(
                    "data: {\"jsonrpc\":\"2.0\",\"id\":2,\"result\":\"second\"}\n\n",
                    "data: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":\"first\"}\n\n"
                )
                .as_bytes()
                .to_vec(),
            ))
        });
        let request = ProxyRequest {
            body: Some(json!([
                {"jsonrpc": "2.0", "id": 1, "method": "a"},
                {"jsonrpc": "2.0", "id": 2, "method": "b"}
            ])),
            access_token: Some("token-1".to_string()),
            ..request(MCP_URL)
        };
        let result = exchange(&http, &request).unwrap();
        let rows = match &result.body {
            ProxyBody::Json(Value::Array(rows)) => rows.clone(),
            other => panic!("expected a JSON array, got {other:?}"),
        };
        assert_eq!(rows[0]["result"], "first");
        assert_eq!(rows[1]["result"], "second");
    }

    #[test]
    fn a_text_answer_carries_its_status_and_content_type() {
        let http = ScriptedHttp::new(|_| {
            Ok(bytes_response(
                404,
                &[("content-type", "text/plain")],
                b"nope".to_vec(),
            ))
        });
        let result = exchange(&http, &request(MCP_URL)).unwrap();
        assert_eq!(result.status, 404);
        assert_eq!(
            result.body,
            ProxyBody::Text {
                value: "nope".to_string(),
                content_type: "text/plain".to_string(),
            }
        );
    }

    #[test]
    fn a_401_passes_through_instead_of_throwing() {
        let http = ScriptedHttp::new(|_| {
            Ok(bytes_response(
                401,
                &[(
                    "www-authenticate",
                    r#"Bearer resource_metadata="https://mcp.example/.well-known/oauth-protected-resource""#,
                )],
                Vec::new(),
            ))
        });
        let result = exchange(&http, &request(MCP_URL)).unwrap();
        assert_eq!(result.status, 401);
        assert_eq!(result.body, ProxyBody::Empty);
    }

    #[test]
    fn an_empty_answer_keeps_its_status() {
        let http = ScriptedHttp::new(|_| Ok(empty_response(202)));
        let result = exchange(&http, &request(MCP_URL)).unwrap();
        assert_eq!(result.status, 202);
        assert_eq!(result.body, ProxyBody::Empty);
    }

    #[test]
    fn an_oversized_request_is_refused_before_sending() {
        let http = ScriptedHttp::new(|_| panic!("nothing should be sent"));
        let request = ProxyRequest {
            body: Some(json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {"text": "x".repeat(MAX_REQUEST_BYTES)}
            })),
            ..request(MCP_URL)
        };
        assert_eq!(
            exchange(&http, &request).unwrap_err(),
            ProxyError::RequestTooLarge
        );
        assert!(http.calls().is_empty());
    }

    #[test]
    fn an_oversized_response_is_refused() {
        let http = ScriptedHttp::new(|_| {
            Ok(bytes_response(
                200,
                &[("content-type", "application/json")],
                vec![b' '; MAX_RESPONSE_BYTES + 1],
            ))
        });
        assert_eq!(
            exchange(&http, &request(MCP_URL)).unwrap_err(),
            ProxyError::ResponseTooLarge
        );
    }

    #[test]
    fn a_transport_failure_is_a_typed_error_with_readable_copy() {
        let http = ScriptedHttp::new(|_| Err(ProxyError::Unreachable));
        assert_eq!(
            exchange(&http, &request(MCP_URL)).unwrap_err(),
            ProxyError::Unreachable
        );
        assert_eq!(
            ProxyError::Unreachable.message("Acme"),
            "VibeGrid could not reach Acme."
        );
        assert_eq!(
            ProxyError::Timeout.message("Acme"),
            "Acme did not answer in time."
        );
        assert_eq!(
            ProxyError::ResponseTooLarge.message("Acme"),
            "Acme sent a response larger than VibeGrid accepts."
        );
        assert_eq!(
            ProxyError::RefreshFailed.message("Acme"),
            "Acme needs you to sign in again."
        );
    }

    #[test]
    fn a_refresh_exchanges_the_refresh_token_and_keeps_the_rotation() {
        let http = ScriptedHttp::new(|_| {
            Ok(json_response(
                200,
                json!({"access_token": "new-access", "refresh_token": "refresh-2", "expires_in": 3600}),
            ))
        });
        let refreshed =
            refresh_tokens(&http, &bundle("old-access", "refresh-1"), 1_000_000).unwrap();
        assert_eq!(refreshed.access_token, "new-access");
        assert_eq!(refreshed.refresh_token.as_deref(), Some("refresh-2"));
        assert_eq!(refreshed.expires_at_ms, Some(1_000_000 + 3_600_000));
        assert_eq!(refreshed.resource, MCP_URL);
        assert_eq!(refreshed.client_id, "client-abc");

        let sent = http.single_call();
        assert_eq!(sent.url, TOKEN_URL);
        assert_eq!(
            sent.headers["content-type"],
            "application/x-www-form-urlencoded"
        );
        let form: HashMap<String, String> = url::form_urlencoded::parse(sent.body.as_bytes())
            .into_owned()
            .collect();
        assert_eq!(form["grant_type"], "refresh_token");
        assert_eq!(form["refresh_token"], "refresh-1");
        assert_eq!(form["client_id"], "client-abc");
        assert_eq!(form["resource"], MCP_URL);
    }

    #[test]
    fn a_refresh_keeps_the_old_refresh_token_when_the_server_omits_it() {
        let http =
            ScriptedHttp::new(|_| Ok(json_response(200, json!({"access_token": "new-access"}))));
        let refreshed = refresh_tokens(&http, &bundle("old-access", "refresh-1"), 0).unwrap();
        assert_eq!(refreshed.refresh_token.as_deref(), Some("refresh-1"));
        assert_eq!(refreshed.expires_at_ms, None);
        assert_eq!(refreshed.scopes, vec!["read".to_string()]);
    }

    #[test]
    fn a_bundle_without_a_refresh_token_cannot_refresh() {
        let http = ScriptedHttp::new(|_| panic!("nothing should be sent"));
        let mut bundle = bundle("old-access", "refresh-1");
        bundle.refresh_token = None;
        assert_eq!(
            refresh_tokens(&http, &bundle, 0).unwrap_err(),
            ProxyError::MissingRefreshToken
        );
        assert!(http.calls().is_empty());
    }

    #[test]
    fn a_401_refreshes_once_and_retries() {
        let store = MemoryTokens::default();
        store
            .save("acme", &bundle("old-access", "refresh-1"))
            .unwrap();
        let http = ScriptedHttp::new(|recorded| {
            if recorded.url == TOKEN_URL {
                return Ok(json_response(
                    200,
                    json!({"access_token": "new-access", "refresh_token": "refresh-2", "expires_in": 60}),
                ));
            }
            if recorded.headers.get("authorization").map(String::as_str)
                == Some("Bearer old-access")
            {
                return Ok(empty_response(401));
            }
            Ok(json_response(
                200,
                json!({"jsonrpc": "2.0", "id": 1, "result": {}}),
            ))
        });
        let outcome = forward_with_refresh(
            &RefreshGate::new(),
            "acme",
            &store,
            &http,
            request(MCP_URL),
            2_000,
        )
        .unwrap();
        assert!(outcome.refreshed);
        assert_eq!(outcome.result.status, 200);

        let stored = store.load("acme").unwrap().unwrap();
        assert_eq!(stored.access_token, "new-access");
        assert_eq!(stored.refresh_token.as_deref(), Some("refresh-2"));
        assert_eq!(stored.expires_at_ms, Some(2_000 + 60_000));

        let calls = http.calls();
        assert_eq!(calls.len(), 3, "exchange, token, retry");
        assert_eq!(calls[2].headers["authorization"], "Bearer new-access");
    }

    #[test]
    fn an_opened_stream_refreshes_once_without_consuming_the_retry() {
        let store = MemoryTokens::default();
        store
            .save("acme", &bundle("old-access", "refresh-1"))
            .unwrap();
        let body =
            b"data: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/progress\"}\n\n".to_vec();
        let total = body.len();
        let response_body = body.clone();
        let read = Arc::new(Mutex::new(0usize));
        let counter = read.clone();
        let http = ScriptedHttp::new(move |recorded| {
            if recorded.url == TOKEN_URL {
                return Ok(json_response(
                    200,
                    json!({"access_token": "new-access", "refresh_token": "refresh-2", "expires_in": 60}),
                ));
            }
            if recorded.headers.get("authorization").map(String::as_str)
                == Some("Bearer old-access")
            {
                return Ok(empty_response(401));
            }
            Ok(OutgoingResponse {
                status: 200,
                headers: vec![("content-type".to_string(), "text/event-stream".to_string())],
                reader: Box::new(CountingReader {
                    inner: Cursor::new(response_body.clone()),
                    read: counter.clone(),
                }),
            })
        });
        let mut response = open_with_refresh(
            &RefreshGate::new(),
            "acme",
            &store,
            &http,
            ProxyRequest {
                method: ProxyMethod::Get,
                body: None,
                ..request(MCP_URL)
            },
            2_000,
        )
        .unwrap();
        assert_eq!(response.status, 200);
        assert_eq!(*read.lock().unwrap(), 0, "opening must not consume SSE");
        let calls = http.calls();
        assert_eq!(calls.len(), 3, "stream, token, stream retry");
        assert_eq!(calls[0].headers["authorization"], "Bearer old-access");
        assert_eq!(calls[2].headers["authorization"], "Bearer new-access");
        assert_eq!(calls[2].method, ProxyMethod::Get);
        let stored = store.load("acme").unwrap().unwrap();
        assert_eq!(stored.access_token, "new-access");
        assert_eq!(stored.refresh_token.as_deref(), Some("refresh-2"));

        let mut received = Vec::new();
        response.reader.read_to_end(&mut received).unwrap();
        assert_eq!(received, body);
        assert_eq!(*read.lock().unwrap(), total);
    }

    #[test]
    fn a_failed_refresh_asks_the_user_to_sign_in_again() {
        let store = MemoryTokens::default();
        store
            .save("acme", &bundle("old-access", "refresh-1"))
            .unwrap();
        let http = ScriptedHttp::new(|recorded| {
            if recorded.url == TOKEN_URL {
                return Ok(json_response(400, json!({"error": "invalid_grant"})));
            }
            Ok(empty_response(401))
        });
        assert_eq!(
            forward_with_refresh(
                &RefreshGate::new(),
                "acme",
                &store,
                &http,
                request(MCP_URL),
                0
            )
            .unwrap_err(),
            ForwardError::ReauthRequired
        );
        assert_eq!(
            store.load("acme").unwrap().unwrap().access_token,
            "old-access"
        );
    }

    #[test]
    fn a_connector_with_no_stored_token_is_reauth_required() {
        let store = MemoryTokens::default();
        let http = ScriptedHttp::new(|_| panic!("nothing should be sent"));
        assert_eq!(
            forward_with_refresh(
                &RefreshGate::new(),
                "acme",
                &store,
                &http,
                request(MCP_URL),
                0
            )
            .unwrap_err(),
            ForwardError::ReauthRequired
        );
        assert!(http.calls().is_empty());
    }

    #[test]
    fn a_non_401_status_comes_back_without_refreshing() {
        let store = MemoryTokens::default();
        store
            .save("acme", &bundle("old-access", "refresh-1"))
            .unwrap();
        let http = ScriptedHttp::new(|_| Ok(empty_response(500)));
        let outcome = forward_with_refresh(
            &RefreshGate::new(),
            "acme",
            &store,
            &http,
            request(MCP_URL),
            0,
        )
        .unwrap();
        assert!(!outcome.refreshed);
        assert_eq!(outcome.result.status, 500);
        assert_eq!(http.calls().len(), 1);
    }

    #[test]
    fn two_concurrent_calls_share_one_refresh() {
        let store = Arc::new(MemoryTokens::default());
        store
            .save("acme", &bundle("old-access", "refresh-1"))
            .unwrap();
        let http = Arc::new(ConcurrentHttp::default());
        let gate = RefreshGate::new();
        let call = || {
            forward_with_refresh(
                &gate,
                "acme",
                store.as_ref(),
                http.as_ref(),
                request(MCP_URL),
                0,
            )
        };
        std::thread::scope(|scope| {
            let first = scope.spawn(call);
            let second = scope.spawn(call);
            assert_eq!(first.join().unwrap().unwrap().result.status, 200);
            assert_eq!(second.join().unwrap().unwrap().result.status, 200);
        });
        assert_eq!(
            http.refreshes.load(Ordering::SeqCst),
            1,
            "concurrent 401s must share one refresh"
        );
        let stored = store.load("acme").unwrap().unwrap();
        assert_eq!(stored.access_token, "new-access");
        assert_eq!(stored.refresh_token.as_deref(), Some("refresh-2"));
    }

    #[derive(Default)]
    struct ConcurrentHttp {
        arrivals: Mutex<usize>,
        wake: Condvar,
        refreshes: AtomicUsize,
    }

    impl HttpTransport for ConcurrentHttp {
        fn send(&self, request: OutgoingRequest) -> Result<OutgoingResponse, ProxyError> {
            if request.url == TOKEN_URL {
                self.refreshes.fetch_add(1, Ordering::SeqCst);
                return Ok(json_response(
                    200,
                    json!({"access_token": "new-access", "refresh_token": "refresh-2"}),
                ));
            }
            let bearer = request
                .headers
                .iter()
                .find(|(name, _)| name.eq_ignore_ascii_case("authorization"))
                .map(|(_, value)| value.clone())
                .unwrap_or_default();
            if bearer == "Bearer old-access" {
                let mut count = self.arrivals.lock().unwrap();
                *count += 1;
                if *count == 2 {
                    self.wake.notify_all();
                }
                while *count < 2 {
                    count = self.wake.wait(count).unwrap();
                }
                return Ok(empty_response(401));
            }
            Ok(json_response(
                200,
                json!({"jsonrpc": "2.0", "id": 1, "result": {}}),
            ))
        }
    }

    #[test]
    fn the_real_transport_exchanges_json_over_loopback() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let (sender, receiver) = std::sync::mpsc::channel();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            use std::io::Write;
            let mut reader = std::io::BufReader::new(stream.try_clone().unwrap());
            let mut head = String::new();
            loop {
                use std::io::BufRead;
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                    break;
                }
                head.push_str(&line);
            }
            let content_length = head
                .lines()
                .find_map(|line| {
                    let (name, value) = line.split_once(':')?;
                    name.eq_ignore_ascii_case("content-length")
                        .then(|| value.trim().parse::<usize>().ok())?
                })
                .unwrap_or(0);
            let mut body = vec![0u8; content_length];
            reader.read_exact(&mut body).unwrap();
            sender
                .send((head, String::from_utf8_lossy(&body).into_owned()))
                .unwrap();
            let answer = br#"{"jsonrpc":"2.0","id":1,"result":{"live":true}}"#;
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nMcp-Session-Id: live-1\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                answer.len()
            );
            stream.write_all(response.as_bytes()).unwrap();
            stream.write_all(answer).unwrap();
        });

        let http = UreqTransport::new();
        let request = ProxyRequest {
            url: format!("http://{address}/mcp"),
            session_id: Some("session-9".to_string()),
            access_token: Some("token-9".to_string()),
            ..request("")
        };
        let result = exchange(&http, &request).unwrap();
        server.join().unwrap();
        assert_eq!(result.status, 200);
        assert_eq!(result.session_id.as_deref(), Some("live-1"));
        assert_eq!(
            result.body,
            ProxyBody::Json(json!({"jsonrpc": "2.0", "id": 1, "result": {"live": true}}))
        );
        let (head, body) = receiver.recv().unwrap();
        let head = head.to_ascii_lowercase();
        assert!(head.starts_with("post /mcp "), "wrong request line: {head}");
        assert!(head.contains("authorization: bearer token-9"));
        assert!(head.contains("mcp-session-id: session-9"));
        assert!(head.contains("accept: application/json, text/event-stream"));
        assert_eq!(
            serde_json::from_str::<Value>(&body).unwrap()["method"],
            "tools/list"
        );
    }
}
