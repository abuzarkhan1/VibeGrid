//! The loopback endpoint a connector sidecar forwards to. Each app process
//! runs one server; every connector gets its own bearer token, and a token is
//! only accepted for the connector it was minted for. The sidecar protocol is
//! the same one the Tauri bridge serves, so one sidecar binary works in both
//! apps.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::thread::JoinHandle;
use std::time::Duration;

use serde_json::{json, Value};

/// Forwards one MCP method for one connector instance. The host attaches this
/// after construction so the endpoint and the connector host can reference each
/// other.
pub type Forward = dyn Fn(&str, &str, &str, &Value) -> Result<Value, String> + Send + Sync;

pub type StreamForward = dyn Fn(&str, &str) -> Result<Box<dyn Read + Send>, String> + Send + Sync;

const MAX_HEADER_BYTES: usize = 64 * 1024;
const MAX_BODY_BYTES: usize = 1024 * 1024;
const READ_TIMEOUT: Duration = Duration::from_secs(30);

pub struct ConnectorEndpoint {
    endpoint: String,
    tokens: Arc<Mutex<HashMap<String, String>>>,
    forward: Arc<RwLock<Option<Arc<Forward>>>>,
    stream_forward: Arc<RwLock<Option<Arc<StreamForward>>>>,
    stop: Arc<AtomicBool>,
    handle: Option<JoinHandle<()>>,
}

impl ConnectorEndpoint {
    pub fn start() -> Result<Self, String> {
        let listener = TcpListener::bind(("127.0.0.1", 0))
            .map_err(|_| "The connector endpoint is unavailable.".to_string())?;
        listener
            .set_nonblocking(true)
            .map_err(|_| "The connector endpoint is unavailable.".to_string())?;
        let endpoint = format!(
            "http://{}",
            listener
                .local_addr()
                .map_err(|_| "The connector endpoint is unavailable.".to_string())?
        );
        let tokens: Arc<Mutex<HashMap<String, String>>> = Arc::new(Mutex::new(HashMap::new()));
        let forward: Arc<RwLock<Option<Arc<Forward>>>> = Arc::new(RwLock::new(None));
        let stream_forward: Arc<RwLock<Option<Arc<StreamForward>>>> = Arc::new(RwLock::new(None));
        let stop = Arc::new(AtomicBool::new(false));
        let handle = {
            let tokens = tokens.clone();
            let forward = forward.clone();
            let stream_forward = stream_forward.clone();
            let serving = stop.clone();
            std::thread::spawn(move || {
                while !serving.load(Ordering::SeqCst) {
                    match listener.accept() {
                        Ok((mut stream, _)) => {
                            // The listener is non-blocking for the stop check,
                            // and an accepted socket inherits that flag here;
                            // restore blocking reads or a client that is still
                            // writing is answered with a 400 and a reset.
                            let _ = stream.set_nonblocking(false);
                            let _ = stream.set_read_timeout(Some(READ_TIMEOUT));
                            match handle_request(&mut stream, &tokens, &forward, &stream_forward) {
                                Ok(Reply::Json(body)) => respond(&mut stream, 200, &body),
                                Ok(Reply::Stream(request)) => {
                                    let _ = stream.set_nonblocking(false);
                                    std::thread::spawn(move || serve_stream(stream, request));
                                }
                                Err((status, message)) => respond(
                                    &mut stream,
                                    status,
                                    &json!({"ok": false, "error": message}),
                                ),
                            }
                        }
                        Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                            std::thread::sleep(Duration::from_millis(5));
                        }
                        Err(_) => break,
                    }
                }
            })
        };
        Ok(Self {
            endpoint,
            tokens,
            forward,
            stream_forward,
            stop,
            handle: Some(handle),
        })
    }

    pub fn endpoint(&self) -> &str {
        &self.endpoint
    }

    pub fn attach(&self, forward: Arc<Forward>) {
        if let Ok(mut slot) = self.forward.write() {
            *slot = Some(forward);
        }
    }

    pub fn attach_stream(&self, forward: Arc<StreamForward>) {
        if let Ok(mut slot) = self.stream_forward.write() {
            *slot = Some(forward);
        }
    }

    pub fn mint(&self, connector: &str) -> Result<(String, String), String> {
        let token = uuid::Uuid::new_v4().simple().to_string();
        let mut tokens = self
            .tokens
            .lock()
            .map_err(|_| "The connector endpoint is unavailable.".to_string())?;
        tokens.insert(token.clone(), connector.to_string());
        Ok((self.endpoint.clone(), token))
    }

    pub fn revoke(&self, connector: &str) {
        if let Ok(mut tokens) = self.tokens.lock() {
            tokens.retain(|_, owner| owner != connector);
        }
    }
}

impl Drop for ConnectorEndpoint {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

type Failure = (u16, String);

enum Reply {
    Json(Value),
    Stream(StreamRequest),
}

struct StreamRequest {
    forward: Arc<StreamForward>,
    connector: String,
    instance: String,
}

fn handle_request(
    stream: &mut TcpStream,
    tokens: &Arc<Mutex<HashMap<String, String>>>,
    forward: &Arc<RwLock<Option<Arc<Forward>>>>,
    stream_forward: &Arc<RwLock<Option<Arc<StreamForward>>>>,
) -> Result<Reply, Failure> {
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
    if path != "/v1/connector" && !streaming {
        return Err((404, "Unknown endpoint".into()));
    }
    if streaming && method != "GET" {
        return Err((405, "Only GET is supported".into()));
    }
    if !streaming && method != "POST" {
        return Err((405, "Only POST is supported".into()));
    }

    // Authenticate from the headers before opening upstream or touching a POST
    // body. An unauthenticated client must not hold either operation open.
    let token = header("authorization")
        .and_then(|value| value.strip_prefix("Bearer "))
        .map(str::trim)
        .unwrap_or_default();
    let owner = match authenticate(token, tokens) {
        Ok(owner) => owner,
        Err(failure) => {
            if !streaming {
                drain_quietly(&mut reader);
            }
            return Err(failure);
        }
    };

    if streaming {
        let instance = header("x-vibegrid-instance").unwrap_or_default();
        if instance.is_empty() {
            return Err((400, "Missing connector instance".into()));
        }
        if !valid_instance(instance) {
            return Err((400, "Invalid connector instance".into()));
        }
        let handler = stream_forward
            .read()
            .map_err(|_| (503, "The connector bridge is not attached.".to_string()))?
            .clone()
            .ok_or((503, "The connector bridge is not attached.".to_string()))?;
        return Ok(Reply::Stream(StreamRequest {
            forward: handler,
            connector: owner,
            instance: instance.to_string(),
        }));
    }

    if content_length > MAX_BODY_BYTES {
        return Err((413, "Request body is too large".into()));
    }
    let mut body = vec![0u8; content_length];
    if content_length > 0 {
        reader
            .read_exact(&mut body)
            .map_err(|_| (400, "Could not read the body".to_string()))?;
    }

    let request: Value =
        serde_json::from_slice(&body).map_err(|_| (400, "Invalid JSON body".to_string()))?;
    let connector = request
        .get("connector")
        .and_then(Value::as_str)
        .ok_or((400, "Missing connector".to_string()))?;
    if connector != owner {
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
    let handler = forward
        .read()
        .map_err(|_| (503, "The connector bridge is not attached.".to_string()))?
        .clone()
        .ok_or((503, "The connector bridge is not attached.".to_string()))?;

    Ok(Reply::Json(
        match handler(connector, instance, method, &params) {
            Ok(result) => json!({"ok": true, "result": result}),
            // A forward failure is an answer for the sidecar, not a transport
            // failure: it turns it into an MCP error and keeps the session usable.
            Err(message) => json!({"ok": false, "error": message}),
        },
    ))
}

fn authenticate(
    token: &str,
    tokens: &Arc<Mutex<HashMap<String, String>>>,
) -> Result<String, Failure> {
    if token.is_empty() {
        return Err((401, "Missing bearer token".into()));
    }
    let tokens = tokens
        .lock()
        .map_err(|_| (503, "The connector endpoint is unavailable.".to_string()))?;
    let mut owner = None;
    for (candidate, connector) in tokens.iter() {
        if constant_time_eq(candidate.as_bytes(), token.as_bytes()) {
            owner = Some(connector.clone());
        }
    }
    owner.ok_or((401, "Unauthorized".into()))
}

fn valid_instance(instance: &str) -> bool {
    !instance.is_empty()
        && instance.len() <= 128
        && instance
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

fn serve_stream(mut stream: TcpStream, request: StreamRequest) {
    let mut reader = match (request.forward)(&request.connector, &request.instance) {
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
    let _ = stream.set_write_timeout(Some(READ_TIMEOUT));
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

/// Reads off whatever body bytes already arrived so closing the socket after a
/// rejection does not reset the connection before the client reads the answer.
fn drain_quietly(reader: &mut BufReader<TcpStream>) {
    let _ = reader
        .get_ref()
        .set_read_timeout(Some(Duration::from_millis(250)));
    let mut sink = std::io::sink();
    let _ = std::io::copy(&mut reader.by_ref().take(MAX_BODY_BYTES as u64), &mut sink);
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut difference = 0u8;
    for (x, y) in a.iter().zip(b) {
        difference |= x ^ y;
    }
    difference == 0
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
    use std::sync::atomic::{AtomicUsize, Ordering};

    fn echo(
        connector: &str,
        instance: &str,
        method: &str,
        params: &Value,
    ) -> Result<Value, String> {
        Ok(
            json!({"connector": connector, "instance": instance, "method": method, "params": params}),
        )
    }

    // Windows can reset a connection after returning a response when the
    // request body remains unread. Callers still validate the received bytes.
    fn read_response(stream: &mut TcpStream, response: &mut String) {
        if let Err(error) = stream.read_to_string(response) {
            assert!(
                error.kind() == std::io::ErrorKind::ConnectionReset && !response.is_empty(),
                "response read failed: {error}"
            );
        }
    }

    fn post(endpoint: &str, token: Option<&str>, body: &Value) -> (u16, Value) {
        let address = endpoint.trim_start_matches("http://");
        let mut stream = TcpStream::connect(address).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        let body = body.to_string();
        let auth = token
            .map(|token| format!("authorization: Bearer {token}\r\n"))
            .unwrap_or_default();
        let head = format!(
            "POST /v1/connector HTTP/1.1\r\nhost: {address}\r\ncontent-type: application/json\r\n{auth}content-length: {}\r\nconnection: close\r\n\r\n",
            body.len()
        );
        stream.write_all(head.as_bytes()).unwrap();
        stream.write_all(body.as_bytes()).unwrap();
        let mut response = String::new();
        read_response(&mut stream, &mut response);
        let (head, body) = response.split_once("\r\n\r\n").unwrap();
        let status = head.split_whitespace().nth(1).unwrap().parse().unwrap();
        (status, serde_json::from_str(body).unwrap())
    }

    fn get(endpoint: &str, path: &str) -> (u16, Value) {
        let address = endpoint.trim_start_matches("http://");
        let mut stream = TcpStream::connect(address).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        stream
            .write_all(
                format!("GET {path} HTTP/1.1\r\nhost: {address}\r\nconnection: close\r\n\r\n")
                    .as_bytes(),
            )
            .unwrap();
        let mut response = String::new();
        read_response(&mut stream, &mut response);
        let (head, body) = response.split_once("\r\n\r\n").unwrap();
        let status = head.split_whitespace().nth(1).unwrap().parse().unwrap();
        (status, serde_json::from_str(body).unwrap())
    }

    #[test]
    fn a_client_that_writes_after_accept_is_still_served() {
        let endpoint = ConnectorEndpoint::start().unwrap();
        endpoint.attach(Arc::new(echo));
        let (address, token) = endpoint.mint("acme").unwrap();
        let target = address.trim_start_matches("http://");
        let mut stream = TcpStream::connect(target).unwrap();
        // Let the server accept before this client writes anything: the
        // listener's non-blocking mode must not reach the accepted socket.
        std::thread::sleep(Duration::from_millis(100));
        stream
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        let body = json!({"connector": "acme", "instance": "instance-a", "method": "tools/list"})
            .to_string();
        let head = format!(
            "POST /v1/connector HTTP/1.1\r\nhost: {target}\r\ncontent-type: application/json\r\nauthorization: Bearer {token}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
            body.len()
        );
        stream.write_all(head.as_bytes()).unwrap();
        stream.write_all(body.as_bytes()).unwrap();
        let mut response = String::new();
        read_response(&mut stream, &mut response);
        assert!(
            response.starts_with("HTTP/1.1 200 "),
            "a slow writer must still be served: {response:?}"
        );
    }

    #[test]
    fn a_minted_token_forwards_to_the_attached_bridge() {
        let endpoint = ConnectorEndpoint::start().unwrap();
        endpoint.attach(Arc::new(echo));
        let (address, token) = endpoint.mint("acme").unwrap();
        assert_eq!(address, endpoint.endpoint());
        assert!(endpoint.endpoint().starts_with("http://127.0.0.1:"));

        let (status, body) = post(
            &address,
            Some(&token),
            &json!({"connector": "acme", "instance": "instance-a", "method": "tools/list", "params": {"cursor": "x"}}),
        );
        assert_eq!(status, 200);
        assert_eq!(body["ok"], true);
        assert_eq!(body["result"]["connector"], "acme");
        assert_eq!(body["result"]["instance"], "instance-a");
        assert_eq!(body["result"]["method"], "tools/list");
        assert_eq!(body["result"]["params"]["cursor"], "x");
    }

    #[test]
    fn an_authenticated_get_opens_the_instances_notification_stream() {
        let endpoint = ConnectorEndpoint::start().unwrap();
        let (address, token) = endpoint.mint("acme").unwrap();
        let calls = Arc::new(Mutex::new(Vec::new()));
        let recorded = calls.clone();
        endpoint.attach_stream(Arc::new(move |connector, instance| {
            recorded
                .lock()
                .unwrap()
                .push((connector.to_string(), instance.to_string()));
            Ok(Box::new(std::io::Cursor::new(
                b"data: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/tools/list_changed\"}\n\n"
                    .to_vec(),
            )) as Box<dyn Read + Send>)
        }));

        let target = address.trim_start_matches("http://");
        let mut stream = TcpStream::connect(target).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        stream
            .write_all(
                format!(
                    "GET /v1/connector/stream HTTP/1.1\r\nhost: {target}\r\nauthorization: Bearer {token}\r\nx-vibegrid-instance: sidecar-a\r\nconnection: close\r\n\r\n"
                )
                .as_bytes(),
            )
            .unwrap();
        let mut response = String::new();
        read_response(&mut stream, &mut response);
        let (head, body) = response.split_once("\r\n\r\n").unwrap();
        assert!(head.starts_with("HTTP/1.1 200 "), "{head}");
        assert!(head.to_ascii_lowercase().contains("text/event-stream"));
        assert!(head
            .to_ascii_lowercase()
            .contains("cache-control: no-store"));
        assert!(body.contains("notifications/tools/list_changed"));
        assert_eq!(
            calls.lock().unwrap().as_slice(),
            &[("acme".to_string(), "sidecar-a".to_string())]
        );
    }

    #[test]
    fn a_stream_without_an_instance_is_refused_before_opening_upstream() {
        let endpoint = ConnectorEndpoint::start().unwrap();
        let (address, token) = endpoint.mint("acme").unwrap();
        let calls = Arc::new(AtomicUsize::new(0));
        let counted = calls.clone();
        endpoint.attach_stream(Arc::new(move |_, _| {
            counted.fetch_add(1, Ordering::SeqCst);
            Err("must not open".to_string())
        }));

        let target = address.trim_start_matches("http://");
        let mut stream = TcpStream::connect(target).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        stream
            .write_all(
                format!(
                    "GET /v1/connector/stream HTTP/1.1\r\nhost: {target}\r\nauthorization: Bearer {token}\r\nconnection: close\r\n\r\n"
                )
                .as_bytes(),
            )
            .unwrap();
        let mut response = String::new();
        read_response(&mut stream, &mut response);
        assert!(response.starts_with("HTTP/1.1 400 "), "{response}");
        assert_eq!(calls.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn an_open_notification_stream_does_not_block_connector_requests() {
        struct WaitingReader {
            release: Arc<AtomicBool>,
            post_served: Arc<AtomicBool>,
        }

        impl Read for WaitingReader {
            fn read(&mut self, _buffer: &mut [u8]) -> std::io::Result<usize> {
                let deadline = std::time::Instant::now() + Duration::from_secs(3);
                while !self.release.load(Ordering::SeqCst) {
                    if std::time::Instant::now() >= deadline {
                        return Err(std::io::Error::other("stream was never released"));
                    }
                    std::thread::sleep(Duration::from_millis(5));
                }
                if !self.post_served.load(Ordering::SeqCst) {
                    return Err(std::io::Error::other("POST was blocked by GET"));
                }
                Ok(0)
            }
        }

        let endpoint = ConnectorEndpoint::start().unwrap();
        endpoint.attach(Arc::new(
            |connector: &str, _instance: &str, method: &str, params: &Value| {
                Ok(json!({"connector": connector, "method": method, "params": params}))
            },
        ));
        let (address, token) = endpoint.mint("acme").unwrap();
        let release = Arc::new(AtomicBool::new(false));
        let post_served = Arc::new(AtomicBool::new(false));
        let (started_tx, started_rx) = std::sync::mpsc::channel();
        let (done_tx, done_rx) = std::sync::mpsc::channel();
        endpoint.attach_stream(Arc::new({
            let release = release.clone();
            let post_served = post_served.clone();
            move |_, _| {
                started_tx.send(()).unwrap();
                Ok(Box::new(WaitingReader {
                    release: release.clone(),
                    post_served: post_served.clone(),
                }) as Box<dyn Read + Send>)
            }
        }));

        let stream_address = address.clone();
        let stream_token = token.clone();
        let stream_handle = std::thread::spawn(move || {
            let stream = ureq::get(&format!("{stream_address}/v1/connector/stream"))
                .set("Authorization", &format!("Bearer {stream_token}"))
                .set("X-Vibegrid-Instance", "sidecar-a")
                .call()
                .unwrap();
            let mut reader = stream.into_reader();
            let _ = std::io::copy(&mut reader, &mut std::io::sink());
        });
        started_rx.recv_timeout(Duration::from_secs(3)).unwrap();

        let post_address = address.clone();
        let post_token = token.clone();
        let post_handle = std::thread::spawn(move || {
            let body =
                json!({"connector": "acme", "instance": "sidecar-a", "method": "ping"}).to_string();
            let request = ureq::post(&format!("{post_address}/v1/connector"))
                .set("Authorization", &format!("Bearer {post_token}"))
                .set("Content-Type", "application/json");
            let response = request.send_string(&body).unwrap();
            assert_eq!(response.status(), 200);
            post_served.store(true, Ordering::SeqCst);
            done_tx.send(()).unwrap();
        });
        let served = done_rx.recv_timeout(Duration::from_secs(2)).is_ok();
        release.store(true, Ordering::SeqCst);
        post_handle.join().unwrap();
        stream_handle.join().unwrap();
        assert!(
            served,
            "a long-lived GET must not hold the POST accept loop"
        );
    }

    #[test]
    fn a_missing_token_is_unauthorized() {
        let endpoint = ConnectorEndpoint::start().unwrap();
        endpoint.attach(Arc::new(echo));
        let (address, _token) = endpoint.mint("acme").unwrap();
        let (status, body) = post(
            &address,
            None,
            &json!({"connector": "acme", "instance": "instance-a", "method": "tools/list"}),
        );
        assert_eq!(status, 401);
        assert_eq!(body["ok"], false);
        assert_eq!(body["error"], "Missing bearer token");
    }

    #[test]
    fn an_unknown_token_is_unauthorized() {
        let endpoint = ConnectorEndpoint::start().unwrap();
        endpoint.attach(Arc::new(echo));
        let (address, _token) = endpoint.mint("acme").unwrap();
        let (status, body) = post(
            &address,
            Some("not-a-minted-token"),
            &json!({"connector": "acme", "instance": "instance-a", "method": "tools/list"}),
        );
        assert_eq!(status, 401);
        assert_eq!(body["error"], "Unauthorized");
    }

    #[test]
    fn a_token_cannot_reach_a_different_connector() {
        let endpoint = ConnectorEndpoint::start().unwrap();
        endpoint.attach(Arc::new(echo));
        let (address, token) = endpoint.mint("acme").unwrap();
        let (status, body) = post(
            &address,
            Some(&token),
            &json!({"connector": "other", "method": "tools/list"}),
        );
        assert_eq!(status, 403);
        assert_eq!(body["error"], "This token belongs to a different connector");
    }

    #[test]
    fn revoked_tokens_stop_working_and_a_remint_differs() {
        let endpoint = ConnectorEndpoint::start().unwrap();
        endpoint.attach(Arc::new(echo));
        let (address, token) = endpoint.mint("acme").unwrap();
        endpoint.revoke("acme");

        let (status, body) = post(
            &address,
            Some(&token),
            &json!({"connector": "acme", "instance": "instance-a", "method": "ping"}),
        );
        assert_eq!(status, 401);
        assert_eq!(body["error"], "Unauthorized");

        let (_address, fresh) = endpoint.mint("acme").unwrap();
        assert_ne!(token, fresh);
        let (status, _body) = post(
            &address,
            Some(&fresh),
            &json!({"connector": "acme", "instance": "instance-a", "method": "ping"}),
        );
        assert_eq!(status, 200);
    }

    #[test]
    fn an_unattached_bridge_is_unavailable() {
        let endpoint = ConnectorEndpoint::start().unwrap();
        let (address, token) = endpoint.mint("acme").unwrap();
        let (status, body) = post(
            &address,
            Some(&token),
            &json!({"connector": "acme", "instance": "instance-a", "method": "tools/list"}),
        );
        assert_eq!(status, 503);
        assert_eq!(body["error"], "The connector bridge is not attached.");
    }

    #[test]
    fn only_post_on_the_connector_path_is_served() {
        let endpoint = ConnectorEndpoint::start().unwrap();
        endpoint.attach(Arc::new(echo));
        let (status, body) = get(endpoint.endpoint(), "/v1/connector");
        assert_eq!(status, 405);
        assert_eq!(body["error"], "Only POST is supported");

        let (address, token) = endpoint.mint("acme").unwrap();
        let address_only = address.trim_start_matches("http://");
        let mut stream = TcpStream::connect(address_only).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        let body =
            json!({"connector": "acme", "instance": "instance-a", "method": "ping"}).to_string();
        stream
            .write_all(
                format!(
                    "POST /v1/tool HTTP/1.1\r\nhost: {address_only}\r\nauthorization: Bearer {token}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                    body.len()
                )
                .as_bytes(),
            )
            .unwrap();
        let mut response = String::new();
        read_response(&mut stream, &mut response);
        let (head, body) = response.split_once("\r\n\r\n").unwrap();
        let status: u16 = head.split_whitespace().nth(1).unwrap().parse().unwrap();
        let body: Value = serde_json::from_str(body).unwrap();
        assert_eq!(status, 404);
        assert_eq!(body["error"], "Unknown endpoint");
    }

    #[test]
    fn an_unauthorized_request_is_answered_without_waiting_for_its_body() {
        let endpoint = ConnectorEndpoint::start().unwrap();
        endpoint.attach(Arc::new(echo));
        let (address, _token) = endpoint.mint("acme").unwrap();
        let target = address.trim_start_matches("http://");
        let mut stream = TcpStream::connect(target).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        let head = format!(
            "POST /v1/connector HTTP/1.1\r\nhost: {target}\r\nauthorization: Bearer not-a-minted-token\r\ncontent-length: 1048576\r\nconnection: close\r\n\r\n"
        );
        stream.write_all(head.as_bytes()).unwrap();
        let mut response = String::new();
        read_response(&mut stream, &mut response);
        assert!(
            response.starts_with("HTTP/1.1 401 "),
            "an unauthorized client must not hold the body open: {response:?}"
        );
    }

    #[test]
    fn a_bridge_error_is_an_unok_answer() {
        let endpoint = ConnectorEndpoint::start().unwrap();
        endpoint.attach(Arc::new(
            |_connector: &str, _instance: &str, _method: &str, _params: &Value| {
                Err("acme needs you to sign in again.".to_string())
            },
        ));
        let (address, token) = endpoint.mint("acme").unwrap();
        let (status, body) = post(
            &address,
            Some(&token),
            &json!({"connector": "acme", "instance": "instance-a", "method": "tools/call", "params": {}}),
        );
        assert_eq!(status, 200);
        assert_eq!(body["ok"], false);
        assert_eq!(body["error"], "acme needs you to sign in again.");
    }
}
