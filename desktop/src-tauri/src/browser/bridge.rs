//! Loopback tool bridge.
//!
//! Harness-side processes — the `vibegrid-bridge mcp` sidecar and the
//! `vibegrid-browser` CLI fallback — authenticate here with a per-session
//! bearer token. The token is minted in this process and written only into
//! that session's own child environment, never into page JavaScript.
//!
//! Connector sidecars use the same listener on `/v1/connector` with their own
//! capability token registered as `connector:<id>`. A token is valid on one
//! endpoint only.
//!
//! A request that carries an `Origin` header is refused: native clients never
//! send one, and a page fetch always does. That is a second lock beside the
//! token, not a substitute for it.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};

const MAX_HEADER_BYTES: usize = 64 * 1024;
const MAX_BODY_BYTES: usize = 1024 * 1024;
/// Concurrent readers, including unauthenticated sockets.
const SERVERS: usize = 8;

pub trait ToolHandler: Send + Sync + 'static {
    /// `session` comes from the bearer token, never from the request body.
    fn call(&self, session: &str, tool: &str, args: &Value) -> Result<Value, String>;
}

pub trait ConnectorHandler: Send + Sync + 'static {
    /// `connector` comes from the bearer token, never from the request body.
    fn call(
        &self,
        connector: &str,
        instance: &str,
        method: &str,
        params: &Value,
    ) -> Result<Value, String>;

    fn open_stream(
        &self,
        _connector: &str,
        _instance: &str,
    ) -> Result<Box<dyn Read + Send>, String> {
        Err("MCP notification streaming is unavailable.".into())
    }
}

/// Connector capability owners are stored as `connector:<id>` so one token map
/// serves both endpoints and neither kind of token can cross over.
pub(crate) const CONNECTOR_OWNER_PREFIX: &str = "connector:";

struct Inner {
    tokens: HashMap<String, String>,
    /// Registration order, so a session that respawned reports the newest
    /// token first instead of whichever one the map happens to yield.
    order: Vec<String>,
    handler: Arc<dyn ToolHandler>,
    connector: Option<Arc<dyn ConnectorHandler>>,
}

pub struct Bridge {
    endpoint: String,
    inner: Arc<Mutex<Inner>>,
}

type Failure = (u16, String);

enum Reply {
    Json(Value),
    Stream(StreamRequest),
}

struct StreamRequest {
    handler: Arc<dyn ConnectorHandler>,
    connector: String,
    instance: String,
}

impl Bridge {
    pub fn start(handler: Arc<dyn ToolHandler>) -> Result<Self, String> {
        let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
        let address = listener.local_addr().map_err(|e| e.to_string())?;
        if !address.ip().is_loopback() {
            return Err("The browser bridge must bind loopback".into());
        }
        let inner = Arc::new(Mutex::new(Inner {
            tokens: HashMap::new(),
            order: Vec::new(),
            handler,
            connector: None,
        }));
        let serving = inner.clone();
        std::thread::spawn(move || {
            let (tx, rx) = mpsc::sync_channel::<TcpStream>(32);
            let rx = Arc::new(Mutex::new(rx));
            for _ in 0..SERVERS {
                let rx = rx.clone();
                let inner = serving.clone();
                std::thread::spawn(move || loop {
                    let stream = match rx.lock() {
                        Ok(rx) => rx.recv(),
                        Err(_) => return,
                    };
                    let Ok(stream) = stream else { return };
                    serve(stream, &inner);
                });
            }
            for stream in listener.incoming().flatten() {
                let _ = tx.try_send(stream);
            }
        });
        Ok(Self {
            endpoint: format!("http://{address}"),
            inner,
        })
    }

    pub fn endpoint(&self) -> &str {
        &self.endpoint
    }

    /// Attached after `start` because the connector host is built later in
    /// setup than the browser host.
    pub fn set_connector_handler(&self, handler: Arc<dyn ConnectorHandler>) {
        if let Ok(mut inner) = self.inner.lock() {
            inner.connector = Some(handler);
        }
    }

    /// 32 bytes of entropy, hex encoded. Two v4 UUIDs keep the crate free of a
    /// second random dependency; nothing about one value predicts the other.
    pub fn register(&self, session: &str) -> Result<String, String> {
        let token = format!(
            "{}{}",
            uuid::Uuid::new_v4().simple(),
            uuid::Uuid::new_v4().simple()
        );
        let mut inner = self.inner.lock().map_err(|_| "Bridge unavailable")?;
        inner.tokens.insert(token.clone(), session.to_string());
        inner.order.push(token.clone());
        Ok(token)
    }

    pub fn revoke(&self, session: &str) {
        if let Ok(mut inner) = self.inner.lock() {
            let Inner { tokens, order, .. } = &mut *inner;
            tokens.retain(|_, owner| owner != session);
            order.retain(|token| tokens.contains_key(token));
        }
    }

    /// This process's live browser session tokens, one per session, newest
    /// first written last. This is what the rendezvous file publishes; a
    /// session registered twice contributes only its newest token. Connector
    /// capabilities are excluded — they never leave the host.
    pub fn sessions(&self) -> Vec<(String, String)> {
        let Ok(inner) = self.inner.lock() else {
            return Vec::new();
        };
        let mut sessions = HashMap::new();
        for token in &inner.order {
            if let Some(session) = inner.tokens.get(token) {
                if session.starts_with(CONNECTOR_OWNER_PREFIX) {
                    continue;
                }
                sessions.insert(session.clone(), token.clone());
            }
        }
        let mut listed: Vec<(String, String)> = sessions.into_iter().collect();
        listed.sort_by(|a, b| a.0.cmp(&b.0));
        listed
    }

    #[allow(dead_code)] // asserted by the bridge tests only
    pub fn token_count(&self) -> usize {
        self.inner
            .lock()
            .map(|inner| inner.tokens.len())
            .unwrap_or_default()
    }
}

/// Length first, then every byte: an unknown token is rejected without
/// returning at the first difference.
pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut difference = 0u8;
    for (left, right) in a.iter().zip(b) {
        difference |= left ^ right;
    }
    difference == 0
}

fn serve(mut stream: TcpStream, inner: &Arc<Mutex<Inner>>) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));
    match handle(&mut stream, inner) {
        Ok(Reply::Json(body)) => respond(&mut stream, 200, &body),
        Ok(Reply::Stream(request)) => {
            std::thread::spawn(move || serve_stream(stream, request));
        }
        Err((status, message)) => {
            respond(&mut stream, status, &json!({"ok": false, "error": message}))
        }
    }
}

fn handle(stream: &mut TcpStream, inner: &Arc<Mutex<Inner>>) -> Result<Reply, Failure> {
    let reader_stream = stream
        .try_clone()
        .map_err(|_| (400, "Could not read the request".to_string()))?;
    let mut reader = BufReader::new(reader_stream);

    let mut request_line = String::new();
    reader
        .read_line(&mut request_line)
        .map_err(|_| (400, "Could not read the request line".to_string()))?;
    let request_line = request_line.trim_end().to_string();
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or_default();
    let path = parts.next().unwrap_or_default();
    let version = parts.next().unwrap_or_default();
    if !version.starts_with("HTTP/1.") {
        return Err((400, "Unsupported HTTP version".into()));
    }

    let mut headers: Vec<(String, String)> = Vec::new();
    let mut content_length = 0usize;
    let mut header_bytes = request_line.len();
    loop {
        let mut line = String::new();
        let read = reader
            .read_line(&mut line)
            .map_err(|_| (400, "Could not read the headers".to_string()))?;
        if read == 0 {
            break;
        }
        header_bytes += read;
        if header_bytes > MAX_HEADER_BYTES {
            return Err((431, "Request headers are too large".into()));
        }
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        let (name, value) = trimmed
            .split_once(':')
            .ok_or((400, "Malformed header".to_string()))?;
        let name = name.trim().to_ascii_lowercase();
        let value = value.trim().to_string();
        if name == "content-length" {
            content_length = value
                .parse()
                .map_err(|_| (400, "Invalid Content-Length".to_string()))?;
        }
        headers.push((name, value));
    }
    let header = |name: &str| {
        headers
            .iter()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value.as_str())
    };

    if header("origin").is_some() {
        return Err((403, "Origin header is not accepted".into()));
    }
    let streaming = path == "/v1/connector/stream";
    if streaming && method != "GET" {
        return Err((405, "Only GET is supported".into()));
    }
    if !streaming && method != "POST" {
        return Err((405, "Only POST is supported".into()));
    }
    if !streaming && path != "/v1/tool" && path != "/v1/connector" {
        return Err((404, "Unknown endpoint".into()));
    }
    // Consume the body before any rejection so closing the socket cannot reset
    // the connection before the client reads the error response (Windows).
    let mut body = Vec::new();
    if !streaming {
        if content_length > MAX_BODY_BYTES {
            return Err((413, "Request body is too large".into()));
        }
        body.resize(content_length, 0);
        if content_length > 0 {
            reader
                .read_exact(&mut body)
                .map_err(|_| (400, "Could not read the body".to_string()))?;
        }
    }

    let token = header("authorization")
        .and_then(|value| value.strip_prefix("Bearer "))
        .map(str::trim)
        .unwrap_or_default()
        .to_string();
    if token.is_empty() {
        return Err((401, "Missing bearer token".into()));
    }

    let owner = {
        let inner = inner
            .lock()
            .map_err(|_| (503, "Bridge unavailable".to_string()))?;
        let mut owner = None;
        for (candidate, session) in &inner.tokens {
            if constant_time_eq(candidate.as_bytes(), token.as_bytes()) {
                owner = Some(session.clone());
            }
        }
        match owner {
            Some(owner) => owner,
            None => return Err((401, "Unauthorized".into())),
        }
    };

    if streaming {
        let Some(connector) = owner.strip_prefix(CONNECTOR_OWNER_PREFIX) else {
            return Err((403, "This token is not a connector token".into()));
        };
        let instance = header("x-vibegrid-instance").unwrap_or_default();
        if instance.is_empty() {
            return Err((400, "Missing connector instance".into()));
        }
        if !valid_instance(instance) {
            return Err((400, "Invalid connector instance".into()));
        }
        let handler = {
            let inner = inner
                .lock()
                .map_err(|_| (503, "Bridge unavailable".to_string()))?;
            inner.connector.clone()
        };
        let handler = handler.ok_or((503, "The connector bridge is not attached".to_string()))?;
        return Ok(Reply::Stream(StreamRequest {
            handler,
            connector: connector.to_string(),
            instance: instance.to_string(),
        }));
    }

    let request: Value =
        serde_json::from_slice(&body).map_err(|_| (400, "Invalid JSON body".to_string()))?;

    if path == "/v1/connector" {
        return connector_request(inner, &owner, &request).map(Reply::Json);
    }
    if owner.starts_with(CONNECTOR_OWNER_PREFIX) {
        return Err((
            403,
            "Connector tokens are only accepted on the connector endpoint".into(),
        ));
    }

    let tool = request
        .get("tool")
        .and_then(Value::as_str)
        .ok_or((400, "Missing tool".to_string()))?;
    let args = request.get("args").cloned().unwrap_or_else(|| json!({}));
    let handler = {
        let inner = inner
            .lock()
            .map_err(|_| (503, "Bridge unavailable".to_string()))?;
        inner.handler.clone()
    };

    Ok(Reply::Json(match handler.call(&owner, tool, &args) {
        Ok(result) => json!({"ok": true, "result": result}),
        // A tool failure is a result, not a transport failure: the sidecar
        // turns it into an MCP tool error and keeps the session usable.
        Err(message) => json!({"ok": false, "error": message}),
    }))
}

fn connector_request(
    inner: &Arc<Mutex<Inner>>,
    owner: &str,
    request: &Value,
) -> Result<Value, Failure> {
    let Some(connector_id) = owner.strip_prefix(CONNECTOR_OWNER_PREFIX) else {
        return Err((403, "This token is not a connector token".into()));
    };
    let connector = request
        .get("connector")
        .and_then(Value::as_str)
        .ok_or((400, "Missing connector".to_string()))?;
    if connector != connector_id {
        return Err((403, "This token belongs to a different connector".into()));
    }
    let instance = request
        .get("instance")
        .and_then(Value::as_str)
        .ok_or((400, "Missing connector instance".to_string()))?;
    if !valid_instance(instance) {
        return Err((400, "Invalid connector instance".to_string()));
    }
    let method = request
        .get("method")
        .and_then(Value::as_str)
        .ok_or((400, "Missing method".to_string()))?;
    let params = request.get("params").cloned().unwrap_or_else(|| json!({}));
    let handler = {
        let inner = inner
            .lock()
            .map_err(|_| (503, "Bridge unavailable".to_string()))?;
        inner.connector.clone()
    };
    let handler = handler.ok_or((503, "The connector bridge is not attached".to_string()))?;

    Ok(match handler.call(connector, instance, method, &params) {
        Ok(result) => json!({"ok": true, "result": result}),
        Err(message) => json!({"ok": false, "error": message}),
    })
}

fn valid_instance(instance: &str) -> bool {
    !instance.is_empty()
        && instance.len() <= 128
        && instance
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

fn serve_stream(mut stream: TcpStream, request: StreamRequest) {
    let mut reader = match (request.handler).open_stream(&request.connector, &request.instance) {
        Ok(reader) => reader,
        Err(message) => {
            respond(&mut stream, 503, &json!({"ok": false, "error": message}));
            return;
        }
    };
    let head = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n";
    if stream.write_all(head.as_bytes()).is_err() {
        return;
    }
    let _ = stream.flush();
    let mut buffer = [0u8; 16 * 1024];
    loop {
        match reader.read(&mut buffer) {
            Ok(0) => break,
            Ok(read) => {
                if stream
                    .write_all(&buffer[..read])
                    .and_then(|_| stream.flush())
                    .is_err()
                {
                    break;
                }
            }
            Err(_) => break,
        }
    }
}

fn respond(stream: &mut TcpStream, status: u16, body: &Value) {
    let payload = body.to_string();
    let reason = match status {
        200 => "OK",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        413 => "Payload Too Large",
        431 => "Request Header Fields Too Large",
        503 => "Service Unavailable",
        _ => "Error",
    };
    let head = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        payload.len()
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(payload.as_bytes());
    let _ = stream.flush();
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    struct Echo {
        calls: Arc<AtomicUsize>,
    }

    impl ToolHandler for Echo {
        fn call(&self, session: &str, tool: &str, args: &Value) -> Result<Value, String> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            match tool {
                "browser_status" => Ok(json!({"session": session, "args": args})),
                "browser_navigate" => {
                    Err("No browser pane open for this session. Ask the user to open one.".into())
                }
                _ => Err(format!("Unknown tool: {tool}")),
            }
        }
    }

    fn bridge() -> (Bridge, Arc<AtomicUsize>) {
        let calls = Arc::new(AtomicUsize::new(0));
        let bridge = Bridge::start(Arc::new(Echo {
            calls: calls.clone(),
        }))
        .unwrap();
        (bridge, calls)
    }

    // This crate builds ureq without its `json` feature, so the tests speak
    // the same wire format the sidecar will: a JSON string body.
    fn post(bridge: &Bridge, token: Option<&str>, body: Value) -> ureq::Response {
        let mut request = ureq::post(&format!("{}/v1/tool", bridge.endpoint()))
            .set("Content-Type", "application/json");
        if let Some(token) = token {
            request = request.set("Authorization", &format!("Bearer {token}"));
        }
        request
            .send_string(&body.to_string())
            .unwrap_or_else(|error| match error {
                ureq::Error::Status(_, response) => response,
                other => panic!("transport error: {other}"),
            })
    }

    fn parse(response: ureq::Response) -> Value {
        serde_json::from_str(&response.into_string().unwrap()).unwrap()
    }

    #[test]
    fn a_valid_token_reaches_the_handler_with_its_session() {
        let (bridge, _) = bridge();
        let token = bridge.register("session-a").unwrap();
        let response = post(&bridge, Some(&token), json!({"tool": "browser_status"}));
        assert_eq!(response.status(), 200);
        let body = parse(response);
        assert_eq!(body["ok"], true);
        assert_eq!(body["result"]["session"], "session-a");
    }

    #[test]
    fn tokens_are_thirty_two_bytes_and_distinct() {
        let (bridge, _) = bridge();
        let first = bridge.register("session-a").unwrap();
        let second = bridge.register("session-a").unwrap();
        assert_eq!(first.len(), 64);
        assert_ne!(first, second);
        assert_eq!(bridge.token_count(), 2);
    }

    #[test]
    fn sessions_report_the_newest_token_for_each_session() {
        let (bridge, _) = bridge();
        let first = bridge.register("session-a").unwrap();
        let second = bridge.register("session-a").unwrap();
        let b = bridge.register("session-b").unwrap();

        let sessions: HashMap<_, _> = bridge.sessions().into_iter().collect();

        assert_eq!(sessions.get("session-b"), Some(&b));
        // The rendezvous file can only carry one token per session, and a
        // respawned child must find the token its process was given.
        assert_eq!(sessions.get("session-a"), Some(&second));
        assert_ne!(sessions.get("session-a"), Some(&first));
        assert_eq!(sessions.len(), 2);
    }

    #[test]
    fn a_revoked_session_disappears_from_the_session_list() {
        let (bridge, _) = bridge();
        bridge.register("session-a").unwrap();
        bridge.register("session-b").unwrap();

        bridge.revoke("session-a");

        let sessions = bridge.sessions();
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].0, "session-b");
    }

    #[test]
    fn a_missing_or_unknown_token_is_401() {
        let (bridge, _) = bridge();
        assert_eq!(
            post(&bridge, None, json!({"tool": "browser_status"})).status(),
            401
        );
        assert_eq!(
            post(&bridge, Some("nope"), json!({"tool": "browser_status"})).status(),
            401
        );
    }

    #[test]
    fn an_origin_header_is_refused_even_with_a_valid_token() {
        let (bridge, _) = bridge();
        let token = bridge.register("session-a").unwrap();
        let response = ureq::post(&format!("{}/v1/tool", bridge.endpoint()))
            .set("Authorization", &format!("Bearer {token}"))
            .set("Origin", "https://example.com")
            .set("Content-Type", "application/json")
            .send_string(&json!({"tool": "browser_status"}).to_string())
            .unwrap_err();
        match response {
            ureq::Error::Status(status, _) => assert_eq!(status, 403),
            other => panic!("expected 403, got {other}"),
        }
    }

    #[test]
    fn only_post_and_only_the_tool_path() {
        let (bridge, _) = bridge();
        let token = bridge.register("session-a").unwrap();
        let get = ureq::get(&format!("{}/v1/tool", bridge.endpoint()))
            .set("Authorization", &format!("Bearer {token}"))
            .call()
            .unwrap_err();
        match get {
            ureq::Error::Status(status, _) => assert_eq!(status, 405),
            other => panic!("expected 405, got {other}"),
        }
        let wrong_path = ureq::post(&format!("{}/v1/other", bridge.endpoint()))
            .set("Authorization", &format!("Bearer {token}"))
            .set("Content-Type", "application/json")
            .send_string(&json!({"tool": "browser_status"}).to_string())
            .unwrap_err();
        match wrong_path {
            ureq::Error::Status(status, _) => assert_eq!(status, 404),
            other => panic!("expected 404, got {other}"),
        }
    }

    #[test]
    fn a_tool_failure_is_a_result_not_a_transport_error() {
        let (bridge, _) = bridge();
        let token = bridge.register("session-a").unwrap();
        let response = post(&bridge, Some(&token), json!({"tool": "browser_navigate"}));
        assert_eq!(response.status(), 200);
        let body = parse(response);
        assert_eq!(body["ok"], false);
        assert!(body["error"]
            .as_str()
            .unwrap()
            .starts_with("No browser pane open for this session."));
    }

    #[test]
    fn two_sessions_keep_their_own_tokens() {
        let (bridge, calls) = bridge();
        let a = bridge.register("session-a").unwrap();
        let b = bridge.register("session-b").unwrap();
        let first = parse(post(&bridge, Some(&a), json!({"tool": "browser_status"})));
        let second = parse(post(&bridge, Some(&b), json!({"tool": "browser_status"})));
        assert_eq!(first["result"]["session"], "session-a");
        assert_eq!(second["result"]["session"], "session-b");
        assert_eq!(calls.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn revoking_a_session_retires_its_token() {
        let (bridge, _) = bridge();
        let token = bridge.register("session-a").unwrap();
        bridge.revoke("session-a");
        assert_eq!(
            post(&bridge, Some(&token), json!({"tool": "browser_status"})).status(),
            401
        );
        assert_eq!(bridge.token_count(), 0);
    }

    #[test]
    fn the_endpoint_is_loopback() {
        let (bridge, _) = bridge();
        assert!(bridge.endpoint().starts_with("http://127.0.0.1:"));
    }

    struct ConnectorEcho;

    impl ConnectorHandler for ConnectorEcho {
        fn call(
            &self,
            connector: &str,
            instance: &str,
            method: &str,
            params: &Value,
        ) -> Result<Value, String> {
            match method {
                "tools/list" => {
                    Ok(json!({"connector": connector, "instance": instance, "params": params}))
                }
                _ => Err(format!("Unknown connector method: {method}")),
            }
        }

        fn open_stream(
            &self,
            connector: &str,
            instance: &str,
        ) -> Result<Box<dyn Read + Send>, String> {
            Ok(Box::new(std::io::Cursor::new(
                format!(
                    "data: {{\"jsonrpc\":\"2.0\",\"method\":\"notifications/tools/list_changed\",\"params\":{{\"connector\":\"{connector}\",\"instance\":\"{instance}\"}}}}\n\n"
                )
                .into_bytes(),
            )))
        }
    }

    fn post_connector(bridge: &Bridge, token: Option<&str>, body: Value) -> ureq::Response {
        let mut request = ureq::post(&format!("{}/v1/connector", bridge.endpoint()))
            .set("Content-Type", "application/json");
        if let Some(token) = token {
            request = request.set("Authorization", &format!("Bearer {token}"));
        }
        request
            .send_string(&body.to_string())
            .unwrap_or_else(|error| match error {
                ureq::Error::Status(_, response) => response,
                other => panic!("transport error: {other}"),
            })
    }

    #[test]
    fn a_connector_token_reaches_the_connector_handler_with_its_id() {
        let (bridge, _) = bridge();
        bridge.set_connector_handler(Arc::new(ConnectorEcho));
        let token = bridge.register("connector:abc").unwrap();
        let response = post_connector(
            &bridge,
            Some(&token),
            json!({"connector": "abc", "instance": "sidecar-a", "method": "tools/list", "params": {"cursor": "x"}}),
        );
        assert_eq!(response.status(), 200);
        let body = parse(response);
        assert_eq!(body["ok"], true);
        assert_eq!(body["result"]["connector"], "abc");
        assert_eq!(body["result"]["instance"], "sidecar-a");
        assert_eq!(body["result"]["params"]["cursor"], "x");
    }

    #[test]
    fn a_browser_token_is_refused_on_the_connector_path() {
        let (bridge, _) = bridge();
        bridge.set_connector_handler(Arc::new(ConnectorEcho));
        let token = bridge.register("session-a").unwrap();
        let response = post_connector(
            &bridge,
            Some(&token),
            json!({"connector": "abc", "instance": "sidecar-a", "method": "tools/list"}),
        );
        assert_eq!(response.status(), 403);
    }

    #[test]
    fn a_connector_token_is_refused_on_the_tool_path() {
        let (bridge, _) = bridge();
        let token = bridge.register("connector:abc").unwrap();
        let response = post(&bridge, Some(&token), json!({"tool": "browser_status"}));
        assert_eq!(response.status(), 403);
    }

    #[test]
    fn a_connector_request_must_name_the_connector_it_holds() {
        let (bridge, _) = bridge();
        bridge.set_connector_handler(Arc::new(ConnectorEcho));
        let token = bridge.register("connector:abc").unwrap();
        let foreign = post_connector(
            &bridge,
            Some(&token),
            json!({"connector": "other", "method": "tools/list"}),
        );
        assert_eq!(foreign.status(), 403);
        let missing = post_connector(&bridge, Some(&token), json!({"method": "tools/list"}));
        assert_eq!(missing.status(), 400);
    }

    #[test]
    fn a_connector_request_without_a_handler_is_refused() {
        let (bridge, _) = bridge();
        let token = bridge.register("connector:abc").unwrap();
        let response = post_connector(
            &bridge,
            Some(&token),
            json!({"connector": "abc", "instance": "sidecar-a", "method": "tools/list"}),
        );
        assert_eq!(response.status(), 503);
    }

    #[test]
    fn a_connector_failure_is_a_result_not_a_transport_error() {
        let (bridge, _) = bridge();
        bridge.set_connector_handler(Arc::new(ConnectorEcho));
        let token = bridge.register("connector:abc").unwrap();
        let response = post_connector(
            &bridge,
            Some(&token),
            json!({"connector": "abc", "instance": "sidecar-a", "method": "tools/call"}),
        );
        assert_eq!(response.status(), 200);
        let body = parse(response);
        assert_eq!(body["ok"], false);
        assert_eq!(body["error"], "Unknown connector method: tools/call");
    }

    #[test]
    fn an_origin_header_is_refused_on_the_connector_path() {
        let (bridge, _) = bridge();
        bridge.set_connector_handler(Arc::new(ConnectorEcho));
        let token = bridge.register("connector:abc").unwrap();
        let response = ureq::post(&format!("{}/v1/connector", bridge.endpoint()))
            .set("Authorization", &format!("Bearer {token}"))
            .set("Origin", "https://example.com")
            .set("Content-Type", "application/json")
            .send_string(
                &json!({"connector": "abc", "instance": "sidecar-a", "method": "tools/list"})
                    .to_string(),
            )
            .unwrap_err();
        match response {
            ureq::Error::Status(status, _) => assert_eq!(status, 403),
            other => panic!("expected 403, got {other}"),
        }
    }

    #[test]
    fn connector_tokens_stay_out_of_the_browser_rendezvous() {
        let (bridge, _) = bridge();
        let browser = bridge.register("session-a").unwrap();
        bridge.register("connector:abc").unwrap();
        let sessions = bridge.sessions();
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0], ("session-a".to_string(), browser));
    }

    #[test]
    fn an_authenticated_get_opens_the_instances_notification_stream() {
        let (bridge, _) = bridge();
        bridge.set_connector_handler(Arc::new(ConnectorEcho));
        let token = bridge.register("connector:abc").unwrap();
        let response = ureq::get(&format!("{}/v1/connector/stream", bridge.endpoint()))
            .set("Authorization", &format!("Bearer {token}"))
            .set("X-Vibegrid-Instance", "sidecar-a")
            .call()
            .unwrap();
        assert_eq!(response.status(), 200);
        assert_eq!(response.header("content-type"), Some("text/event-stream"));
        assert_eq!(response.header("cache-control"), Some("no-store"));
        let body = response.into_string().unwrap();
        assert!(body.contains("notifications/tools/list_changed"), "{body}");
        assert!(body.contains(r#""connector":"abc""#), "{body}");
        assert!(body.contains(r#""instance":"sidecar-a""#), "{body}");
    }

    struct CountingStreams(Arc<AtomicUsize>);

    impl ConnectorHandler for CountingStreams {
        fn call(
            &self,
            _connector: &str,
            _instance: &str,
            _method: &str,
            _params: &Value,
        ) -> Result<Value, String> {
            Ok(json!({}))
        }

        fn open_stream(
            &self,
            _connector: &str,
            _instance: &str,
        ) -> Result<Box<dyn Read + Send>, String> {
            self.0.fetch_add(1, Ordering::SeqCst);
            Err("must not open".into())
        }
    }

    #[test]
    fn a_stream_without_an_instance_is_refused_before_opening_upstream() {
        let (bridge, _) = bridge();
        let calls = Arc::new(AtomicUsize::new(0));
        bridge.set_connector_handler(Arc::new(CountingStreams(calls.clone())));
        let token = bridge.register("connector:abc").unwrap();
        let response = ureq::get(&format!("{}/v1/connector/stream", bridge.endpoint()))
            .set("Authorization", &format!("Bearer {token}"))
            .call()
            .unwrap_err();
        match response {
            ureq::Error::Status(status, _) => assert_eq!(status, 400),
            other => panic!("expected 400, got {other}"),
        }
        assert_eq!(calls.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn a_browser_token_is_refused_on_the_stream_path() {
        let (bridge, _) = bridge();
        bridge.set_connector_handler(Arc::new(ConnectorEcho));
        let token = bridge.register("session-a").unwrap();
        let response = ureq::get(&format!("{}/v1/connector/stream", bridge.endpoint()))
            .set("Authorization", &format!("Bearer {token}"))
            .set("X-Vibegrid-Instance", "sidecar-a")
            .call()
            .unwrap_err();
        match response {
            ureq::Error::Status(status, _) => assert_eq!(status, 403),
            other => panic!("expected 403, got {other}"),
        }
    }

    struct BlockingStreams {
        started: mpsc::Sender<()>,
        release: Arc<AtomicBool>,
    }

    impl ConnectorHandler for BlockingStreams {
        fn call(
            &self,
            _connector: &str,
            _instance: &str,
            _method: &str,
            _params: &Value,
        ) -> Result<Value, String> {
            Ok(json!({}))
        }

        fn open_stream(
            &self,
            _connector: &str,
            _instance: &str,
        ) -> Result<Box<dyn Read + Send>, String> {
            self.started.send(()).unwrap();
            while !self.release.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_millis(5));
            }
            Ok(Box::new(std::io::Cursor::new(Vec::new())))
        }
    }

    #[test]
    fn notification_streams_do_not_consume_the_fixed_worker_pool() {
        let (bridge, _) = bridge();
        let (started_tx, started_rx) = mpsc::channel();
        let release = Arc::new(AtomicBool::new(false));
        bridge.set_connector_handler(Arc::new(BlockingStreams {
            started: started_tx,
            release: release.clone(),
        }));
        let token = bridge.register("connector:abc").unwrap();
        let endpoint = bridge.endpoint().to_string();
        let mut streams = Vec::new();
        for _ in 0..SERVERS {
            let endpoint = endpoint.clone();
            let token = token.clone();
            streams.push(std::thread::spawn(move || {
                let response = ureq::get(&format!("{endpoint}/v1/connector/stream"))
                    .set("Authorization", &format!("Bearer {token}"))
                    .set("X-Vibegrid-Instance", "sidecar-a")
                    .call()
                    .unwrap();
                let _ = response.into_string();
            }));
        }
        for _ in 0..SERVERS {
            if started_rx.recv_timeout(Duration::from_secs(3)).is_err() {
                release.store(true, Ordering::SeqCst);
                panic!("not every stream reached its handler");
            }
        }

        let session = bridge.register("session-a").unwrap();
        let (done_tx, done_rx) = mpsc::channel();
        let post_endpoint = endpoint.clone();
        std::thread::spawn(move || {
            let response = ureq::post(&format!("{post_endpoint}/v1/tool"))
                .set("Authorization", &format!("Bearer {session}"))
                .set("Content-Type", "application/json")
                .send_string(&json!({"tool": "browser_status"}).to_string())
                .unwrap();
            assert_eq!(response.status(), 200);
            done_tx.send(()).unwrap();
        });
        let served = done_rx.recv_timeout(Duration::from_secs(2)).is_ok();
        release.store(true, Ordering::SeqCst);
        for stream in streams {
            stream.join().unwrap();
        }
        assert!(served, "SSE handlers must not occupy every bridge worker");
    }

    #[test]
    fn constant_time_eq_compares_contents_not_lengths_only() {
        assert!(constant_time_eq(b"abcdef", b"abcdef"));
        assert!(!constant_time_eq(b"abcdef", b"abcdeg"));
        assert!(!constant_time_eq(b"abcdef", b"abcde"));
    }
}
