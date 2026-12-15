//! The connector sidecar: one stdio MCP server per connected remote connector.
//! It reads its bridge endpoint and capability token from a private file, so
//! no token ever enters a provider's MCP config. `ping` is answered locally;
//! everything else is forwarded to the host over loopback.

use std::io::{BufRead, BufReader, Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};

const MAX_LINE_BYTES: usize = 1024 * 1024;
const MAX_EVENT_BYTES: usize = 1024 * 1024;
const MAX_PENDING_NOTIFICATIONS: usize = 64;
const MAX_QUEUED_BYTES: usize = 1024 * 1024;
const FORWARD_TIMEOUT: Duration = Duration::from_secs(5 * 60);
const OUTPUT_POLL: Duration = Duration::from_millis(25);

struct Capability {
    endpoint: String,
    connector: String,
    token: String,
}

fn load_capability(path: &Path) -> Result<Capability, String> {
    let bytes =
        std::fs::read(path).map_err(|_| "The connector capability file is missing.".to_string())?;
    let value: Value = serde_json::from_slice(&bytes)
        .map_err(|_| "The connector capability file is unreadable.".to_string())?;
    let field = |name: &str| {
        value
            .get(name)
            .and_then(Value::as_str)
            .map(str::to_string)
            .ok_or_else(|| "The connector capability file is incomplete.".to_string())
    };
    Ok(Capability {
        endpoint: field("endpoint")?,
        connector: field("connector")?,
        token: field("token")?,
    })
}

struct Sidecar {
    capability: Capability,
    instance: String,
    agent: ureq::Agent,
}

impl Sidecar {
    fn new(capability: Capability) -> Self {
        Self {
            capability,
            instance: uuid::Uuid::new_v4().simple().to_string(),
            agent: ureq::AgentBuilder::new()
                .timeout(FORWARD_TIMEOUT)
                .redirects(0)
                .build(),
        }
    }

    /// One protocol line in, at most one protocol line out. Notifications get
    /// no answer; their forward failures are dropped, as JSON-RPC requires.
    fn handle(&self, line: &str) -> Option<String> {
        let message: Value = match serde_json::from_str(line) {
            Ok(message) => message,
            Err(_) => {
                return Some(error_response(
                    Value::Null,
                    -32700,
                    "The server received invalid JSON.",
                ));
            }
        };
        let Some(id) = message.get("id").cloned().filter(|id| !id.is_null()) else {
            let _ = self.forward(&message);
            return None;
        };
        let method = message
            .get("method")
            .and_then(Value::as_str)
            .unwrap_or_default();
        match method {
            "ping" => Some(result_response(id, json!({}))),
            _ => match self.forward(&message) {
                Ok(result) => Some(result_response(id, result)),
                Err(error) => Some(error_response(id, -32000, &error)),
            },
        }
    }

    fn forward(&self, message: &Value) -> Result<Value, String> {
        let method = message
            .get("method")
            .and_then(Value::as_str)
            .ok_or_else(|| "The connector received a request without a method.".to_string())?;
        let params = message.get("params").cloned().unwrap_or_else(|| json!({}));
        let body = json!({
            "connector": self.capability.connector,
            "instance": self.instance,
            "method": method,
            "params": params,
        });
        let url = format!(
            "{}/v1/connector",
            self.capability.endpoint.trim_end_matches('/')
        );
        let response = self
            .agent
            .post(&url)
            .set(
                "authorization",
                &format!("Bearer {}", self.capability.token),
            )
            .set("content-type", "application/json")
            .send_string(&body.to_string())
            .map_err(|_| "The connector is not reachable.".to_string())?;
        let text = response
            .into_string()
            .map_err(|_| "The connector returned an unreadable answer.".to_string())?;
        let answer: Value = serde_json::from_str(&text)
            .map_err(|_| "The connector returned an unreadable answer.".to_string())?;
        if answer.get("ok") == Some(&Value::Bool(true)) {
            Ok(answer.get("result").cloned().unwrap_or(Value::Null))
        } else {
            Err(answer
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("The connector returned an error.")
                .to_string())
        }
    }

    fn serve_notifications(&self, output: OutputSender, stopped: Arc<AtomicBool>) {
        if stopped.load(Ordering::SeqCst) {
            return;
        }
        let url = format!(
            "{}/v1/connector/stream",
            self.capability.endpoint.trim_end_matches('/')
        );
        let agent = ureq::AgentBuilder::new().redirects(0).build();
        let response = match agent
            .get(&url)
            .set("accept", "text/event-stream")
            .set(
                "authorization",
                &format!("Bearer {}", self.capability.token),
            )
            .set("x-vibegrid-instance", &self.instance)
            .call()
        {
            Ok(response) => response,
            Err(_) => return,
        };
        if !response
            .header("content-type")
            .and_then(|value| value.split(';').next())
            .is_some_and(|value| value.trim().eq_ignore_ascii_case("text/event-stream"))
        {
            return;
        }

        let mut reader = response.into_reader();
        let mut parser = NotificationParser::default();
        let mut buffer = [0u8; 16 * 1024];
        loop {
            if stopped.load(Ordering::SeqCst) {
                return;
            }
            let read = match reader.read(&mut buffer) {
                Ok(read) => read,
                Err(_) => return,
            };
            if read == 0 || stopped.load(Ordering::SeqCst) {
                return;
            }
            let notifications = match parser.feed(&buffer[..read]) {
                Ok(notifications) => notifications,
                Err(_) => return,
            };
            for notification in notifications {
                if output.send(notification.to_string()).is_err() {
                    return;
                }
            }
        }
    }
}

#[cfg(test)]
fn valid_instance(instance: &str) -> bool {
    !instance.is_empty()
        && instance.len() <= 128
        && instance
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

#[derive(Default)]
struct NotificationParser {
    line: Vec<u8>,
    data: Vec<u8>,
    skip_lf: bool,
    failed: bool,
}

impl NotificationParser {
    fn feed(&mut self, bytes: &[u8]) -> Result<Vec<Value>, ()> {
        if self.failed {
            return Err(());
        }
        let mut notifications = Vec::new();
        for byte in bytes {
            match self.feed_byte(*byte) {
                Ok(Some(notification)) => notifications.push(notification),
                Ok(None) => {}
                Err(()) => {
                    self.failed = true;
                    if notifications.is_empty() {
                        return Err(());
                    }
                    return Ok(notifications);
                }
            }
        }
        Ok(notifications)
    }

    fn feed_byte(&mut self, byte: u8) -> Result<Option<Value>, ()> {
        if self.skip_lf {
            self.skip_lf = false;
            if byte == b'\n' {
                return Ok(None);
            }
        }
        match byte {
            b'\r' => {
                let notification = self.finish_line()?;
                self.skip_lf = true;
                Ok(notification)
            }
            b'\n' => self.finish_line(),
            _ => {
                if self.line.len() >= MAX_EVENT_BYTES {
                    return Err(());
                }
                self.line.push(byte);
                Ok(None)
            }
        }
    }

    fn finish_line(&mut self) -> Result<Option<Value>, ()> {
        if self.line.is_empty() {
            return self.dispatch();
        }
        let line = std::mem::take(&mut self.line);
        let (field, mut value): (&[u8], &[u8]) = match line.iter().position(|byte| *byte == b':') {
            Some(index) => (&line[..index], &line[index + 1..]),
            None => (line.as_slice(), &[]),
        };
        if value.first() == Some(&b' ') {
            value = &value[1..];
        }
        if field == b"data" {
            if self.data.len() + value.len() + 1 > MAX_EVENT_BYTES {
                return Err(());
            }
            self.data.extend_from_slice(value);
            self.data.push(b'\n');
        }
        Ok(None)
    }

    fn dispatch(&mut self) -> Result<Option<Value>, ()> {
        if self.data.is_empty() {
            return Ok(None);
        }
        self.data.pop();
        let message: Value = serde_json::from_slice(&self.data).map_err(|_| ())?;
        self.data.clear();
        if message.get("jsonrpc").and_then(Value::as_str) != Some("2.0")
            || message.get("method").and_then(Value::as_str).is_none()
            || message.get("id").is_some()
            || message.get("result").is_some()
            || message.get("error").is_some()
            || message
                .get("params")
                .is_some_and(|params| !params.is_object() && !params.is_array())
        {
            return Err(());
        }
        Ok(Some(message))
    }
}

fn result_response(id: Value, result: Value) -> String {
    json!({"jsonrpc": "2.0", "id": id, "result": result}).to_string()
}

fn error_response(id: Value, code: i64, message: &str) -> String {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": {"code": code, "message": message},
    })
    .to_string()
}

fn successful_initialize(request: &str, response: &str) -> bool {
    let Ok(request) = serde_json::from_str::<Value>(request) else {
        return false;
    };
    let Ok(response) = serde_json::from_str::<Value>(response) else {
        return false;
    };
    request.get("method").and_then(Value::as_str) == Some("initialize")
        && response.get("error").is_none()
        && response.get("result").is_some_and(Value::is_object)
}

#[derive(Debug, PartialEq, Eq)]
enum OutputError {
    Full,
    Closed,
}

enum OutputMessage {
    Line(String),
}

#[derive(Clone)]
struct OutputSender {
    tx: mpsc::SyncSender<OutputMessage>,
    queued: Arc<AtomicUsize>,
    stopped: Arc<AtomicBool>,
}

impl OutputSender {
    fn send(&self, line: String) -> Result<(), OutputError> {
        if self.stopped.load(Ordering::SeqCst) {
            return Err(OutputError::Closed);
        }
        let bytes = line.len().saturating_add(1);
        if bytes > MAX_QUEUED_BYTES {
            return Err(OutputError::Full);
        }
        self.queued
            .fetch_update(Ordering::SeqCst, Ordering::SeqCst, |queued| {
                queued
                    .checked_add(bytes)
                    .filter(|next| *next <= MAX_QUEUED_BYTES)
            })
            .map_err(|_| OutputError::Full)?;
        match self.tx.try_send(OutputMessage::Line(line)) {
            Ok(()) => Ok(()),
            Err(error) => {
                self.queued.fetch_sub(bytes, Ordering::SeqCst);
                match error {
                    mpsc::TrySendError::Full(_) => Err(OutputError::Full),
                    mpsc::TrySendError::Disconnected(_) => Err(OutputError::Closed),
                }
            }
        }
    }
}

fn output_channel(
    stopped: Arc<AtomicBool>,
) -> (
    OutputSender,
    mpsc::Receiver<OutputMessage>,
    Arc<AtomicUsize>,
) {
    let queued = Arc::new(AtomicUsize::new(0));
    let (tx, receiver) = mpsc::sync_channel(MAX_PENDING_NOTIFICATIONS);
    (
        OutputSender {
            tx,
            queued: queued.clone(),
            stopped,
        },
        receiver,
        queued,
    )
}

fn stop_output(stopped: &Arc<AtomicBool>, output_lock: &Arc<Mutex<()>>) {
    let _guard = output_lock.lock().unwrap();
    stopped.store(true, Ordering::SeqCst);
}

fn write_output<W>(
    mut writer: W,
    receiver: mpsc::Receiver<OutputMessage>,
    queued: Arc<AtomicUsize>,
    stopped: Arc<AtomicBool>,
    output_lock: Arc<Mutex<()>>,
) -> Result<(), String>
where
    W: Write + Send + 'static,
{
    loop {
        if stopped.load(Ordering::SeqCst) {
            break;
        }
        let message = match receiver.recv_timeout(OUTPUT_POLL) {
            Ok(message) => message,
            Err(mpsc::RecvTimeoutError::Timeout) => continue,
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        };
        let OutputMessage::Line(line) = message;
        let bytes = line.len().saturating_add(1);
        let stop = {
            let _guard = output_lock.lock().unwrap();
            if stopped.load(Ordering::SeqCst) {
                true
            } else {
                writeln!(writer, "{line}")
                    .and_then(|_| writer.flush())
                    .map_err(|_| "The connector output stream closed.".to_string())?;
                false
            }
        };
        queued.fetch_sub(bytes, Ordering::SeqCst);
        if stop {
            break;
        }
    }
    Ok(())
}

/// One line of protocol input, or the fact that it exceeded the cap.
#[derive(Debug, PartialEq, Eq)]
enum LineRead {
    Line(String),
    Oversized,
    Eof,
}

fn read_protocol_line(reader: &mut impl BufRead) -> std::io::Result<LineRead> {
    let mut line = String::new();
    let read = reader
        .by_ref()
        .take(MAX_LINE_BYTES as u64)
        .read_line(&mut line)?;
    if read == 0 {
        return Ok(LineRead::Eof);
    }
    if line.ends_with('\n') || read < MAX_LINE_BYTES {
        return Ok(LineRead::Line(line));
    }
    // The cap was hit mid-line; discard the remainder so the next request
    // still starts at a line boundary.
    loop {
        let (consume, done) = match reader.fill_buf()? {
            [] => (0, true),
            buffer => match buffer.iter().position(|byte| *byte == b'\n') {
                Some(index) => (index + 1, true),
                None => (buffer.len(), false),
            },
        };
        if consume > 0 {
            reader.consume(consume);
        }
        if done {
            break;
        }
    }
    Ok(LineRead::Oversized)
}

fn serve_io<R, W>(sidecar: Sidecar, reader: R, writer: W) -> Result<(), String>
where
    R: Read + Send + 'static,
    W: Write + Send + 'static,
{
    let stopped = Arc::new(AtomicBool::new(false));
    let output_lock = Arc::new(Mutex::new(()));
    let (output, output_receiver, queued) = output_channel(stopped.clone());
    let writer = std::thread::spawn({
        let stopped = stopped.clone();
        let output_lock = output_lock.clone();
        move || write_output(writer, output_receiver, queued, stopped, output_lock)
    });
    let sidecar = Arc::new(sidecar);
    let mut reader = BufReader::new(reader);
    let mut stream_started = false;
    let result = loop {
        let mut initialized = false;
        let answer = match read_protocol_line(&mut reader) {
            Ok(LineRead::Line(line)) => {
                if line.trim().is_empty() {
                    continue;
                }
                let answer = sidecar.handle(&line);
                initialized = answer
                    .as_ref()
                    .is_some_and(|answer| successful_initialize(&line, answer));
                answer
            }
            Ok(LineRead::Oversized) => Some(error_response(
                Value::Null,
                -32000,
                "The request is too large.",
            )),
            Ok(LineRead::Eof) => break Ok(()),
            Err(_) => break Ok(()),
        };
        if let Some(answer) = answer {
            if output.send(answer.clone()).is_err() {
                break Err("The connector output queue is unavailable.".to_string());
            }
            if initialized && !stream_started {
                stream_started = true;
                let stream_sidecar = sidecar.clone();
                let stream_output = output.clone();
                let stream_stopped = stopped.clone();
                std::thread::spawn(move || {
                    stream_sidecar.serve_notifications(stream_output, stream_stopped)
                });
            }
        }
    };
    stop_output(&stopped, &output_lock);
    drop(output);
    let writer_result = writer
        .join()
        .map_err(|_| "The connector output thread failed.".to_string())?;
    result.and(writer_result)
}

/// One stdio MCP server for a connected remote connector. Only `ping` is
/// answered locally; everything else forwards over loopback.
pub fn serve_stdio(rendezvous: &Path) -> Result<(), String> {
    let sidecar = Sidecar::new(load_capability(rendezvous)?);
    serve_io(sidecar, std::io::stdin(), std::io::stdout())
}

/// The `--rendezvous <file>` entry both hosts' connector binaries share.
pub fn run_cli(args: &[String]) -> i32 {
    let mut args = args.iter();
    let mut rendezvous = None;
    while let Some(argument) = args.next() {
        if argument == "--rendezvous" {
            rendezvous = args.next().cloned();
        }
    }
    let Some(rendezvous) = rendezvous else {
        eprintln!("vibegrid-connector: missing --rendezvous <capability-file>");
        return 2;
    };
    match serve_stdio(Path::new(&rendezvous)) {
        Ok(()) => 0,
        Err(error) => {
            eprintln!("vibegrid-connector: {error}");
            1
        }
    }
}

#[cfg(test)]
mod tests {
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::{TcpListener, TcpStream};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};
    use std::thread::JoinHandle;

    use super::*;

    type RecordedRequest = (Vec<String>, String);

    struct FakeBridge {
        endpoint: String,
        requests: Arc<Mutex<Vec<RecordedRequest>>>,
        stop: Arc<AtomicBool>,
        handle: Option<JoinHandle<()>>,
    }

    impl FakeBridge {
        fn start(reply: &'static str) -> Self {
            Self::start_with_stream(reply, None, None, None)
        }

        fn start_streaming(post_reply: &'static str, stream_reply: &'static str) -> Self {
            Self::start_with_stream(post_reply, Some(stream_reply), None, None)
        }

        fn start_gated_stream(
            post_reply: &'static str,
            stream_reply: &'static str,
            gate: Arc<AtomicBool>,
            started: std::sync::mpsc::Sender<()>,
        ) -> Self {
            Self::start_with_stream(post_reply, Some(stream_reply), Some(gate), Some(started))
        }

        fn start_with_stream(
            reply: &'static str,
            stream_reply: Option<&'static str>,
            stream_gate: Option<Arc<AtomicBool>>,
            stream_started: Option<std::sync::mpsc::Sender<()>>,
        ) -> Self {
            Self::start_with_stream_head(
                reply,
                "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
                stream_reply,
                stream_gate,
                stream_started,
            )
        }

        fn start_with_stream_head(
            reply: &'static str,
            stream_head: &'static str,
            stream_reply: Option<&'static str>,
            stream_gate: Option<Arc<AtomicBool>>,
            stream_started: Option<std::sync::mpsc::Sender<()>>,
        ) -> Self {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            listener.set_nonblocking(true).unwrap();
            let endpoint = format!("http://{}", listener.local_addr().unwrap());
            let requests = Arc::new(Mutex::new(Vec::new()));
            let stop = Arc::new(AtomicBool::new(false));
            let recorded = requests.clone();
            let serving = stop.clone();
            let handle = std::thread::spawn(move || {
                let mut stream_started = stream_started;
                while !serving.load(Ordering::SeqCst) {
                    match listener.accept() {
                        Ok((mut stream, _)) => {
                            // macOS inherits O_NONBLOCK from the listening socket,
                            // so a fresh connection could read before the request
                            // bytes arrive.
                            let _ = stream.set_nonblocking(false);
                            let Some((headers, body)) = read_request(&stream) else {
                                continue;
                            };
                            let streaming =
                                headers.first().is_some_and(|line| line.starts_with("GET "));
                            recorded.lock().unwrap().push((headers, body));
                            if streaming {
                                let _ = stream.write_all(stream_head.as_bytes());
                                let _ = stream.flush();
                                if let Some(started) = stream_started.take() {
                                    let _ = started.send(());
                                }
                                if let Some(gate) = &stream_gate {
                                    let deadline =
                                        std::time::Instant::now() + Duration::from_secs(3);
                                    while !gate.load(Ordering::SeqCst)
                                        && std::time::Instant::now() < deadline
                                    {
                                        std::thread::sleep(Duration::from_millis(5));
                                    }
                                }
                                let _ = stream.write_all(stream_reply.unwrap_or("").as_bytes());
                            } else {
                                let head = format!(
                                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                                    reply.len()
                                );
                                let _ = stream.write_all(head.as_bytes());
                                let _ = stream.write_all(reply.as_bytes());
                            }
                            let _ = stream.flush();
                        }
                        Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                            std::thread::sleep(Duration::from_millis(5));
                        }
                        Err(_) => break,
                    }
                }
            });
            Self {
                endpoint,
                requests,
                stop,
                handle: Some(handle),
            }
        }

        fn sidecar(&self) -> Sidecar {
            Sidecar::new(Capability {
                endpoint: self.endpoint.clone(),
                connector: "acme_io".to_string(),
                token: "cap-token".to_string(),
            })
        }

        fn requests(&self) -> Vec<(Vec<String>, String)> {
            self.requests.lock().unwrap().clone()
        }
    }

    impl Drop for FakeBridge {
        fn drop(&mut self) {
            self.stop.store(true, Ordering::SeqCst);
            if let Some(handle) = self.handle.take() {
                let _ = handle.join();
            }
        }
    }

    fn read_request(stream: &TcpStream) -> Option<(Vec<String>, String)> {
        let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
        let mut reader = BufReader::new(stream.try_clone().ok()?);
        let mut headers = Vec::new();
        let mut content_length = 0usize;
        let mut line = String::new();
        reader.read_line(&mut line).ok()?;
        headers.push(line.trim_end().to_string());
        loop {
            let mut header = String::new();
            if reader.read_line(&mut header).ok()? == 0 {
                break;
            }
            let trimmed = header.trim_end();
            if trimmed.is_empty() {
                break;
            }
            if let Some((name, value)) = trimmed.split_once(':') {
                if name.trim().eq_ignore_ascii_case("content-length") {
                    content_length = value.trim().parse().ok()?;
                }
            }
            headers.push(trimmed.to_string());
        }
        let mut body = vec![0u8; content_length];
        if content_length > 0 {
            reader.read_exact(&mut body).ok()?;
        }
        Some((headers, String::from_utf8_lossy(&body).into_owned()))
    }

    fn answer(line: &str) -> Value {
        serde_json::from_str(line).unwrap()
    }

    struct ChannelInput {
        chunks: std::sync::mpsc::Receiver<Vec<u8>>,
        pending: Vec<u8>,
        offset: usize,
    }

    impl Read for ChannelInput {
        fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
            if self.offset == self.pending.len() {
                self.pending = self.chunks.recv().map_err(|_| {
                    std::io::Error::new(std::io::ErrorKind::UnexpectedEof, "input closed")
                })?;
                self.offset = 0;
                if self.pending.is_empty() {
                    return Ok(0);
                }
            }
            let read = buffer.len().min(self.pending.len() - self.offset);
            buffer[..read].copy_from_slice(&self.pending[self.offset..self.offset + read]);
            self.offset += read;
            Ok(read)
        }
    }

    struct LineCapture {
        sender: std::sync::mpsc::Sender<String>,
        buffer: Vec<u8>,
    }

    impl Write for LineCapture {
        fn write(&mut self, buffer: &[u8]) -> std::io::Result<usize> {
            self.buffer.extend_from_slice(buffer);
            while let Some(index) = self.buffer.iter().position(|byte| *byte == b'\n') {
                let line: Vec<u8> = self.buffer.drain(..=index).collect();
                self.sender
                    .send(String::from_utf8_lossy(&line).into_owned())
                    .map_err(|_| std::io::Error::other("capture closed"))?;
            }
            Ok(buffer.len())
        }

        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    #[test]
    fn pending_output_is_bounded_by_count_and_bytes() {
        let stopped = Arc::new(AtomicBool::new(false));
        let (output, _receiver, _queued) = output_channel(stopped);
        for _ in 0..MAX_PENDING_NOTIFICATIONS {
            assert_eq!(output.send("{}".to_string()), Ok(()));
        }
        assert_eq!(output.send("{}".to_string()), Err(OutputError::Full));

        let stopped = Arc::new(AtomicBool::new(false));
        let (output, _receiver, _queued) = output_channel(stopped);
        assert_eq!(output.send("x".repeat(MAX_QUEUED_BYTES / 2)), Ok(()));
        assert_eq!(
            output.send("x".repeat(MAX_QUEUED_BYTES / 2)),
            Err(OutputError::Full)
        );
    }

    #[test]
    fn stopped_output_refuses_late_notifications() {
        let stopped = Arc::new(AtomicBool::new(false));
        let (output, _receiver, _queued) = output_channel(stopped.clone());
        stopped.store(true, Ordering::SeqCst);
        assert_eq!(output.send("{}".to_string()), Err(OutputError::Closed));
    }

    #[test]
    fn notifications_flow_while_stdin_is_idle_and_only_one_stream_opens() {
        let bridge = FakeBridge::start_streaming(
            r#"{"ok":true,"result":{"protocolVersion":"2025-06-18","capabilities":{},"serverInfo":{"name":"upstream","version":"1"}}}"#,
            "data: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/tools/list_changed\"}\n\n",
        );
        let sidecar = bridge.sidecar();
        let (input_tx, input_rx) = std::sync::mpsc::sync_channel(4);
        let (capture_tx, capture_rx) = std::sync::mpsc::channel();
        for id in 1..=2 {
            let line = format!(
                "{{\"jsonrpc\":\"2.0\",\"id\":{id},\"method\":\"initialize\",\"params\":{{}}}}\n"
            );
            input_tx.send(line.into_bytes()).unwrap();
        }
        let runtime = std::thread::spawn(move || {
            serve_io(
                sidecar,
                ChannelInput {
                    chunks: input_rx,
                    pending: Vec::new(),
                    offset: 0,
                },
                LineCapture {
                    sender: capture_tx,
                    buffer: Vec::new(),
                },
            )
        });

        let mut lines = Vec::new();
        let deadline = std::time::Instant::now() + Duration::from_secs(3);
        while lines.len() < 3 && std::time::Instant::now() < deadline {
            if let Ok(line) = capture_rx.recv_timeout(Duration::from_millis(100)) {
                lines.push(line);
            }
        }
        drop(input_tx);
        runtime.join().unwrap().unwrap();
        assert_eq!(
            lines.len(),
            3,
            "expected two responses and one notification"
        );
        let mut responses = 0;
        let mut notifications = 0;
        for line in &lines {
            let message = answer(line.trim_end());
            if message.get("method").is_some() {
                notifications += 1;
            } else {
                responses += 1;
            }
        }
        assert_eq!(responses, 2);
        assert_eq!(notifications, 1);

        let requests = bridge.requests();
        let streams: Vec<_> = requests
            .iter()
            .filter(|(headers, _)| headers[0].starts_with("GET "))
            .collect();
        assert_eq!(streams.len(), 1, "one sidecar must open one stream");
        let post: Value = requests
            .iter()
            .find(|(headers, _)| headers[0].starts_with("POST "))
            .map(|(_, body)| serde_json::from_str(body).unwrap())
            .unwrap();
        assert_eq!(streams[0].0[0], "GET /v1/connector/stream HTTP/1.1");
        assert!(streams[0]
            .0
            .iter()
            .any(|header| header.eq_ignore_ascii_case("authorization: Bearer cap-token")));
        assert!(streams[0]
            .0
            .iter()
            .any(|header| header.eq_ignore_ascii_case(&format!(
                "x-vibegrid-instance: {}",
                post["instance"].as_str().unwrap()
            ))));
    }

    #[test]
    fn a_broken_notification_stream_leaves_request_responses_usable() {
        let bridge = FakeBridge::start_streaming(
            r#"{"ok":true,"result":{"protocolVersion":"2025-06-18","capabilities":{},"serverInfo":{"name":"upstream","version":"1"}}}"#,
            concat!(
                "data: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/progress\"}\n\n",
                "data: {not json}\n\n"
            ),
        );
        let sidecar = bridge.sidecar();
        let (input_tx, input_rx) = std::sync::mpsc::sync_channel(1);
        let (capture_tx, capture_rx) = std::sync::mpsc::channel();
        input_tx
            .send(
                b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{}}\n"
                    .to_vec(),
            )
            .unwrap();
        let runtime = std::thread::spawn(move || {
            serve_io(
                sidecar,
                ChannelInput {
                    chunks: input_rx,
                    pending: Vec::new(),
                    offset: 0,
                },
                LineCapture {
                    sender: capture_tx,
                    buffer: Vec::new(),
                },
            )
        });
        let initialize = capture_rx.recv_timeout(Duration::from_secs(3)).unwrap();
        assert_eq!(answer(initialize.trim_end())["id"], 1);
        let notification = capture_rx.recv_timeout(Duration::from_secs(3)).unwrap();
        assert_eq!(
            answer(notification.trim_end())["method"],
            "notifications/progress"
        );
        input_tx
            .send(b"{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"ping\"}\n".to_vec())
            .unwrap();
        let ping = capture_rx.recv_timeout(Duration::from_secs(3)).unwrap();
        assert_eq!(answer(ping.trim_end())["id"], 2);
        drop(input_tx);
        runtime.join().unwrap().unwrap();
        assert_eq!(
            bridge
                .requests()
                .iter()
                .filter(|(headers, _)| headers[0].starts_with("GET "))
                .count(),
            1
        );
    }

    #[test]
    fn a_non_event_stream_is_not_forwarded_to_stdout() {
        let bridge = FakeBridge::start_with_stream_head(
            r#"{"ok":true,"result":{"protocolVersion":"2025-06-18","capabilities":{},"serverInfo":{"name":"upstream","version":"1"}}}"#,
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 70\r\nConnection: close\r\n\r\n",
            Some("data: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/progress\"}\n\n"),
            None,
            None,
        );
        let sidecar = bridge.sidecar();
        let (input_tx, input_rx) = std::sync::mpsc::sync_channel(2);
        let (capture_tx, capture_rx) = std::sync::mpsc::channel();
        input_tx
            .send(
                b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{}}\n"
                    .to_vec(),
            )
            .unwrap();
        input_tx
            .send(b"{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"ping\"}\n".to_vec())
            .unwrap();
        let runtime = std::thread::spawn(move || {
            serve_io(
                sidecar,
                ChannelInput {
                    chunks: input_rx,
                    pending: Vec::new(),
                    offset: 0,
                },
                LineCapture {
                    sender: capture_tx,
                    buffer: Vec::new(),
                },
            )
        });
        let mut ids = Vec::new();
        for _ in 0..2 {
            let line = capture_rx.recv_timeout(Duration::from_secs(3)).unwrap();
            ids.push(answer(line.trim_end())["id"].clone());
        }
        ids.sort_by_key(|id| id.as_u64());
        assert_eq!(ids, vec![Value::from(1), Value::from(2)]);
        assert!(capture_rx.recv_timeout(Duration::from_millis(200)).is_err());
        drop(input_tx);
        runtime.join().unwrap().unwrap();
    }

    #[test]
    fn stdin_eof_stops_output_before_a_late_notification() {
        let gate = Arc::new(AtomicBool::new(false));
        let (started_tx, started_rx) = std::sync::mpsc::channel();
        let bridge = FakeBridge::start_gated_stream(
            r#"{"ok":true,"result":{"protocolVersion":"2025-06-18","capabilities":{},"serverInfo":{"name":"upstream","version":"1"}}}"#,
            "data: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/tools/list_changed\"}\n\n",
            gate.clone(),
            started_tx,
        );
        let sidecar = bridge.sidecar();
        let (input_tx, input_rx) = std::sync::mpsc::sync_channel(1);
        let (capture_tx, capture_rx) = std::sync::mpsc::channel();
        input_tx
            .send(
                b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{}}\n"
                    .to_vec(),
            )
            .unwrap();
        let runtime = std::thread::spawn(move || {
            serve_io(
                sidecar,
                ChannelInput {
                    chunks: input_rx,
                    pending: Vec::new(),
                    offset: 0,
                },
                LineCapture {
                    sender: capture_tx,
                    buffer: Vec::new(),
                },
            )
        });
        started_rx.recv_timeout(Duration::from_secs(3)).unwrap();
        let response = capture_rx.recv_timeout(Duration::from_secs(3)).unwrap();
        assert_eq!(answer(response.trim_end())["id"], 1);
        drop(input_tx);
        runtime.join().unwrap().unwrap();
        gate.store(true, Ordering::SeqCst);
        assert!(capture_rx.recv_timeout(Duration::from_millis(200)).is_err());
    }

    #[test]
    fn a_missing_rendezvous_is_a_usage_error() {
        assert_eq!(run_cli(&[]), 2);
    }

    #[test]
    fn initialize_is_forwarded_upstream_with_the_instance() {
        let bridge = FakeBridge::start(
            r#"{"ok":true,"result":{"protocolVersion":"2024-11-05","capabilities":{"tools":{"listChanged":true}},"serverInfo":{"name":"upstream","version":"9"}}}"#,
        );
        let sidecar = bridge.sidecar();
        let params = json!({
            "protocolVersion": "2024-11-05",
            "capabilities": {},
            "clientInfo": {"name": "claude", "version": "1"},
        });
        let line = serde_json::to_string(&json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": params,
        }))
        .unwrap();

        let response = answer(&sidecar.handle(&line).unwrap());
        assert_eq!(response["id"], 1);
        assert_eq!(response["result"]["protocolVersion"], "2024-11-05");
        assert_eq!(response["result"]["serverInfo"]["name"], "upstream");
        assert_eq!(
            response["result"]["capabilities"]["tools"]["listChanged"],
            true
        );

        let requests = bridge.requests();
        assert_eq!(requests.len(), 1);
        let body: Value = serde_json::from_str(&requests[0].1).unwrap();
        assert_eq!(body["method"], "initialize");
        assert_eq!(body["params"], params);
        let instance = body["instance"].as_str().unwrap();
        assert!(
            valid_instance(instance),
            "instance must be a safe bridge key"
        );
    }

    #[test]
    fn tools_are_forwarded_with_the_capability_token() {
        let bridge = FakeBridge::start(r#"{"ok":true,"result":{"tools":[{"name":"search"}]}}"#);
        let sidecar = bridge.sidecar();
        let line = r#"{"jsonrpc":"2.0","id":7,"method":"tools/list","params":{}}"#;

        let response = answer(&sidecar.handle(line).unwrap());
        assert_eq!(response["id"], 7);
        assert_eq!(response["result"]["tools"][0]["name"], "search");

        let requests = bridge.requests();
        assert_eq!(requests.len(), 1);
        let headers = &requests[0].0;
        assert!(headers[0].starts_with("POST /v1/connector "));
        assert!(headers
            .iter()
            .any(|header| header.eq_ignore_ascii_case("authorization: Bearer cap-token")));
        let body: Value = serde_json::from_str(&requests[0].1).unwrap();
        assert_eq!(body["connector"], "acme_io");
        assert_eq!(body["method"], "tools/list");
        assert_eq!(body["params"], json!({}));
    }

    #[test]
    fn one_sidecar_reuses_its_instance_across_requests() {
        let bridge = FakeBridge::start(r#"{"ok":true,"result":{}}"#);
        let sidecar = bridge.sidecar();
        let line = r#"{"jsonrpc":"2.0","id":7,"method":"tools/list","params":{}}"#;
        sidecar.handle(line).unwrap();
        sidecar.handle(line).unwrap();

        let requests = bridge.requests();
        assert_eq!(requests.len(), 2);
        let first: Value = serde_json::from_str(&requests[0].1).unwrap();
        let second: Value = serde_json::from_str(&requests[1].1).unwrap();
        assert_eq!(first["instance"], second["instance"]);
    }

    #[test]
    fn notifications_are_forwarded_without_an_answer() {
        let bridge = FakeBridge::start(r#"{"ok":true,"result":null}"#);
        let sidecar = bridge.sidecar();
        let line = r#"{"jsonrpc":"2.0","method":"notifications/initialized","params":{}}"#;

        assert!(sidecar.handle(line).is_none());
        assert_eq!(bridge.requests().len(), 1);
    }

    #[test]
    fn a_bridge_error_becomes_a_jsonrpc_error() {
        let bridge =
            FakeBridge::start(r#"{"ok":false,"error":"acme.io needs you to sign in again."}"#);
        let sidecar = bridge.sidecar();
        let line = r#"{"jsonrpc":"2.0","id":"abc","method":"tools/call","params":{"name":"x"}}"#;

        let response = answer(&sidecar.handle(line).unwrap());
        assert_eq!(response["id"], "abc");
        assert_eq!(response["error"]["code"], -32000);
        assert_eq!(
            response["error"]["message"],
            "acme.io needs you to sign in again."
        );
    }

    #[test]
    fn broken_input_never_panics() {
        let bridge = FakeBridge::start("{}");
        let sidecar = bridge.sidecar();
        let response = answer(&sidecar.handle("{not json").unwrap());
        assert_eq!(response["error"]["code"], -32700);
        assert_eq!(response["id"], Value::Null);
    }

    #[test]
    fn ping_is_answered_locally() {
        let bridge = FakeBridge::start("{}");
        let sidecar = bridge.sidecar();
        let response = answer(
            &sidecar
                .handle(r#"{"jsonrpc":"2.0","id":2,"method":"ping"}"#)
                .unwrap(),
        );
        assert_eq!(response["id"], 2);
        assert_eq!(response["result"], json!({}));
        assert!(bridge.requests().is_empty());
    }

    #[test]
    fn an_oversized_line_is_refused_and_the_stream_stays_aligned() {
        let oversized = format!("{}\n", "x".repeat(MAX_LINE_BYTES + 10));
        let valid = "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}\n";
        let input = format!("{oversized}{valid}");
        let mut cursor = std::io::Cursor::new(input.into_bytes());

        assert_eq!(
            read_protocol_line(&mut cursor).unwrap(),
            LineRead::Oversized
        );
        assert_eq!(
            read_protocol_line(&mut cursor).unwrap(),
            LineRead::Line(valid.to_string()),
            "the next request must still line up"
        );
        assert_eq!(read_protocol_line(&mut cursor).unwrap(), LineRead::Eof);
    }

    #[test]
    fn a_line_within_the_cap_is_delivered_whole() {
        let line = format!("{}\n", "a".repeat(MAX_LINE_BYTES - 1));
        let mut cursor = std::io::Cursor::new(line.clone().into_bytes());
        assert_eq!(
            read_protocol_line(&mut cursor).unwrap(),
            LineRead::Line(line)
        );
    }

    #[test]
    fn notification_parser_handles_split_crlf_utf8_and_heartbeats() {
        let event = ": heartbeat\r\ndata: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/tools/list_changed\",\"params\":{\"name\":\"café\"}}\r\n\r\n";
        let mut parser = NotificationParser::default();
        let mut notifications = Vec::new();
        for byte in event.bytes() {
            notifications.extend(parser.feed(&[byte]).unwrap());
        }
        assert_eq!(notifications.len(), 1);
        assert_eq!(
            notifications[0]["method"],
            "notifications/tools/list_changed"
        );
        assert_eq!(notifications[0]["params"]["name"], "café");
    }

    #[test]
    fn notification_parser_rejects_non_notification_messages() {
        let invalid = [
            "data: {not json}\n\n",
            "data: []\n\n",
            "data: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{}}\n\n",
            "data: {\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"x\"}\n\n",
            "data: {\"jsonrpc\":\"2.0\",\"error\":{\"code\":1}}\n\n",
            "data: {\"jsonrpc\":\"2.0\",\"method\":\"x\",\"params\":\"bad\"}\n\n",
            "data: {\"jsonrpc\":\"1.0\",\"method\":\"x\"}\n\n",
            "data: {\"jsonrpc\":\"2.0\"}\n\n",
        ];
        for event in invalid {
            let mut parser = NotificationParser::default();
            assert!(parser.feed(event.as_bytes()).is_err(), "accepted {event}");
        }
    }

    #[test]
    fn notification_parser_rejects_oversized_events() {
        let event = format!("data: {}\n\n", "x".repeat(MAX_EVENT_BYTES));
        let mut parser = NotificationParser::default();
        assert!(parser.feed(event.as_bytes()).is_err());
    }

    #[test]
    fn a_missing_capability_file_is_reported() {
        let Err(error) = load_capability(Path::new("/nonexistent/vibegrid-capability.json")) else {
            panic!("a missing capability file must not load");
        };
        assert_eq!(error, "The connector capability file is missing.");
    }

    #[test]
    fn an_incomplete_capability_file_names_no_token() {
        let directory =
            std::env::temp_dir().join(format!("vibegrid-sidecar-{}", std::process::id()));
        std::fs::create_dir_all(&directory).unwrap();
        let path = directory.join("capability.json");
        std::fs::write(&path, br#"{"endpoint": "http://127.0.0.1:1"}"#).unwrap();
        let Err(error) = load_capability(&path) else {
            panic!("an incomplete capability file must not load");
        };
        assert_eq!(error, "The connector capability file is incomplete.");
        assert!(
            !error.contains("127.0.0.1"),
            "the error must not echo the file"
        );
        std::fs::remove_dir_all(directory).unwrap();
    }
}
