//! Raw TCP DAP client: Content-Length framing with bounded buffers, request
//! correlation, and inbound dispatch. The adapter cannot hang the client or
//! grow an unbounded receive buffer. Adapted from a reference implementation of `editor/dapConnection.ts`.

use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const MAX_MESSAGE_BYTES: usize = 4 * 1024 * 1024;
const MAX_HEADER_BYTES: usize = 8 * 1024;
const MAX_PENDING_REQUESTS: usize = 64;

/// One inbound adapter message that is not a direct reply: events, reverse
/// requests, and the connection closing.
pub(crate) enum DapInbound {
    Event {
        event: String,
        body: Value,
    },
    Request {
        sequence: u64,
        command: String,
        args: Value,
    },
    Closed {
        error: String,
    },
}

/// Handlers set right after connect. The adapter sends nothing until the
/// client's initialize request, so there is no dispatch race in practice.
#[derive(Default)]
struct Dispatch {
    inbound: Option<Arc<dyn Fn(DapInbound) + Send + Sync>>,
}

pub(crate) struct DapConnection {
    writer: Mutex<TcpStream>,
    sequence: AtomicU64,
    closed: AtomicBool,
    pending: Mutex<HashMap<u64, Sender<Result<Value, String>>>>,
    dispatch: Mutex<Dispatch>,
}

impl DapConnection {
    /// Connects to a loopback adapter and starts its reader thread.
    pub(crate) fn connect(port: u16) -> Result<Arc<DapConnection>, String> {
        let stream = TcpStream::connect(("127.0.0.1", port))
            .map_err(|error| format!("Could not reach the debug adapter: {error}"))?;
        stream
            .set_nodelay(true)
            .map_err(|error| format!("Could not configure the debug adapter socket: {error}"))?;
        // A stalled adapter that stops reading would otherwise block write_all
        // forever while holding the writer mutex (and with it, dispose()).
        stream
            .set_write_timeout(Some(Duration::from_secs(10)))
            .map_err(|error| format!("Could not configure the debug adapter socket: {error}"))?;
        let read_half = stream
            .try_clone()
            .map_err(|error| format!("Could not split the adapter socket: {error}"))?;
        let connection = Arc::new(DapConnection {
            writer: Mutex::new(stream),
            sequence: AtomicU64::new(0),
            closed: AtomicBool::new(false),
            pending: Mutex::new(HashMap::new()),
            dispatch: Mutex::new(Dispatch::default()),
        });
        let reader = Arc::clone(&connection);
        std::thread::Builder::new()
            .name("dap-reader".into())
            .spawn(move || reader_loop(read_half, reader))
            .map_err(|_| "Could not start the debug adapter reader.".to_string())?;
        Ok(connection)
    }

    /// Installs the inbound dispatch. Buffered early messages flush here.
    pub(crate) fn set_dispatch(&self, inbound: Arc<dyn Fn(DapInbound) + Send + Sync>) {
        let mut dispatch = self
            .dispatch
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        dispatch.inbound = Some(inbound);
    }

    fn dispatch(&self, message: DapInbound) {
        let handler = {
            let dispatch = self
                .dispatch
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            dispatch.inbound.clone()
        };
        if let Some(handler) = handler {
            handler(message);
        }
    }

    fn send_frame(&self, message: &mut Value) -> Result<(), String> {
        if self.closed.load(Ordering::SeqCst) {
            return Err("The debug adapter connection is closed.".into());
        }
        let body = serde_json::to_string(&message).map_err(|error| error.to_string())?;
        if body.len() > MAX_MESSAGE_BYTES {
            return Err("Debug adapter send queue exceeded its limit.".into());
        }
        let frame = format!("Content-Length: {}\r\n\r\n{body}", body.len());
        let mut writer = self
            .writer
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        writer
            .write_all(frame.as_bytes())
            .and_then(|()| writer.flush())
            .map_err(|error| format!("Could not write to the debug adapter: {error}"))?;
        Ok(())
    }

    /// Sends a request and waits for its matching response. The pending
    /// sender is registered before the frame goes out so a fast adapter
    /// reply can never race past it.
    pub(crate) fn request(
        &self,
        command: &str,
        arguments: Value,
        timeout: Duration,
    ) -> Result<Value, String> {
        if self.closed.load(Ordering::SeqCst) {
            return Err("The debug adapter connection is closed.".into());
        }
        if self
            .pending
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .len()
            >= MAX_PENDING_REQUESTS
        {
            return Err("Too many pending debugger commands.".into());
        }
        let (sender, receiver) = channel();
        let sequence = self.sequence.fetch_add(1, Ordering::SeqCst) + 1;
        {
            let mut pending = self
                .pending
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if self.closed.load(Ordering::SeqCst) {
                return Err("The debug adapter connection is closed.".into());
            }
            pending.insert(sequence, sender);
        }
        let mut message = json!({
            "seq": sequence,
            "type": "request",
            "command": command,
            "arguments": arguments,
        });
        if let Err(error) = self.send_frame(&mut message) {
            self.pending
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .remove(&sequence);
            return Err(error);
        }
        match receiver.recv_timeout(timeout) {
            Ok(result) => result,
            Err(RecvTimeoutError::Timeout) => {
                self.pending
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner())
                    .remove(&sequence);
                Err(format!("Debugger command {command} timed out."))
            }
            Err(RecvTimeoutError::Disconnected) => {
                Err("The debug adapter connection closed.".into())
            }
        }
    }

    /// Replies to an adapter reverse request.
    pub(crate) fn respond(
        &self,
        request_sequence: u64,
        command: &str,
        success: bool,
        body: Value,
        message: Option<&str>,
    ) {
        let mut response = json!({
            "seq": self.sequence.fetch_add(1, Ordering::SeqCst) + 1,
            "type": "response",
            "request_seq": request_sequence,
            "command": command,
            "success": success,
        });
        let object = response.as_object_mut().expect("response is an object");
        if success {
            object.insert("body".into(), body);
        } else if let Some(text) = message {
            object.insert("message".into(), json!(text));
        }
        let _ = self.send_frame(&mut response);
    }

    /// Tears down the socket and rejects every pending request.
    pub(crate) fn dispose(&self, error: &str) {
        if self.closed.swap(true, Ordering::SeqCst) {
            return;
        }
        self.writer
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .shutdown(std::net::Shutdown::Both)
            .ok();
        let pending: Vec<Sender<Result<Value, String>>> = {
            let mut map = self
                .pending
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            map.drain().map(|(_, sender)| sender).collect()
        };
        for sender in pending {
            let _ = sender.send(Err(error.to_string()));
        }
    }

    fn receive(&self, chunk: &[u8], buffer: &mut Vec<u8>) -> Result<(), String> {
        buffer.extend_from_slice(chunk);
        while let Some((message, consumed)) =
            find_frame(buffer, MAX_HEADER_BYTES, MAX_MESSAGE_BYTES)?
        {
            buffer.drain(..consumed);
            let kind = message.get("type").and_then(Value::as_str).unwrap_or("");
            match kind {
                "response" => {
                    let sequence = message
                        .get("request_seq")
                        .and_then(Value::as_u64)
                        .unwrap_or(u64::MAX);
                    let sender = self
                        .pending
                        .lock()
                        .unwrap_or_else(|poisoned| poisoned.into_inner())
                        .remove(&sequence);
                    if let Some(sender) = sender {
                        if message.get("success").and_then(Value::as_bool) == Some(true) {
                            let _ =
                                sender.send(Ok(message.get("body").cloned().unwrap_or(json!({}))));
                        } else {
                            let text = message
                                .get("message")
                                .and_then(Value::as_str)
                                .unwrap_or("Debugger command failed.")
                                .to_string();
                            let _ = sender.send(Err(text));
                        }
                    }
                }
                "event" => {
                    self.dispatch(DapInbound::Event {
                        event: message
                            .get("event")
                            .and_then(Value::as_str)
                            .unwrap_or("")
                            .to_string(),
                        body: message.get("body").cloned().unwrap_or(json!({})),
                    });
                }
                "request" => {
                    self.dispatch(DapInbound::Request {
                        sequence: message.get("seq").and_then(Value::as_u64).unwrap_or(0),
                        command: message
                            .get("command")
                            .and_then(Value::as_str)
                            .unwrap_or("")
                            .to_string(),
                        args: message.get("arguments").cloned().unwrap_or(json!({})),
                    });
                }
                _ => {}
            }
        }
        Ok(())
    }
}

/// Finds one complete DAP frame at the front of `buffer`.
/// `Ok(None)` means more bytes are needed.
fn find_frame(
    buffer: &[u8],
    max_header: usize,
    max_body: usize,
) -> Result<Option<(Value, usize)>, String> {
    let Some(end) = buffer.windows(4).position(|window| window == b"\r\n\r\n") else {
        if buffer.len() > max_header {
            return Err("Invalid debugger protocol header.".into());
        }
        return Ok(None);
    };
    if end > max_header {
        return Err("Debugger protocol header is too large.".into());
    }
    let header = String::from_utf8_lossy(&buffer[..end]);
    let mut lengths = header.lines().filter_map(|line| {
        let value = line.strip_prefix("Content-Length:")?;
        value.trim().parse::<usize>().ok()
    });
    let size = match (lengths.next(), lengths.next()) {
        (Some(size), None) => size,
        _ => return Err("Invalid debugger message length.".into()),
    };
    if size > max_body {
        return Err("Invalid debugger message length.".into());
    }
    let total = end + 4 + size;
    if buffer.len() < total {
        return Ok(None);
    }
    let body = &buffer[end + 4..total];
    let message: Value = serde_json::from_slice(body)
        .map_err(|_| "The debug adapter sent an invalid message.".to_string())?;
    if !message.is_object() {
        return Err("The debug adapter sent an invalid message.".into());
    }
    Ok(Some((message, total)))
}

fn reader_loop(mut read_half: TcpStream, connection: Arc<DapConnection>) {
    let mut buffer = Vec::new();
    let mut chunk = [0u8; 16 * 1024];
    loop {
        match read_half.read(&mut chunk) {
            Ok(0) | Err(_) => break,
            Ok(size) => {
                if connection.receive(&chunk[..size], &mut buffer).is_err() {
                    break;
                }
            }
        }
        if connection.closed.load(Ordering::SeqCst) {
            return;
        }
    }
    if connection.closed.swap(true, Ordering::SeqCst) {
        return;
    }
    connection.dispose("The debug adapter connection closed.");
    connection.dispatch(DapInbound::Closed {
        error: "The debug adapter connection closed.".into(),
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(body: &Value) -> Vec<u8> {
        let text = serde_json::to_string(body).unwrap();
        format!("Content-Length: {}\r\n\r\n{}", text.len(), text).into_bytes()
    }

    #[test]
    fn parses_a_complete_frame() {
        let message = json!({"type": "event", "event": "output", "body": {"output": "hi"}});
        let bytes = frame(&message);
        let (parsed, consumed) = find_frame(&bytes, MAX_HEADER_BYTES, MAX_MESSAGE_BYTES)
            .unwrap()
            .unwrap();
        assert_eq!(parsed, message);
        assert_eq!(consumed, bytes.len());
    }

    #[test]
    fn waits_for_incomplete_frames_and_rejects_bad_headers() {
        let message = json!({"type": "event", "event": "stopped"});
        let bytes = frame(&message);
        let (first, size) = bytes.split_at(bytes.len() / 2);
        assert!(
            find_frame(first, MAX_HEADER_BYTES, MAX_MESSAGE_BYTES)
                .unwrap()
                .is_none()
        );
        // First half alone is not a frame; both halves together are.
        let mut buffer = first.to_vec();
        assert!(
            find_frame(&buffer, MAX_HEADER_BYTES, MAX_MESSAGE_BYTES)
                .unwrap()
                .is_none()
        );
        buffer.extend_from_slice(size);
        let (parsed, consumed) = find_frame(&buffer, MAX_HEADER_BYTES, MAX_MESSAGE_BYTES)
            .unwrap()
            .unwrap();
        assert_eq!(parsed, message);
        assert_eq!(consumed, bytes.len());
        // An oversized header fails fast even without a terminator.
        let junk = vec![b'a'; MAX_HEADER_BYTES + 1];
        assert!(find_frame(&junk, MAX_HEADER_BYTES, MAX_MESSAGE_BYTES).is_err());
        // A declared length beyond the cap fails.
        let oversized = format!("Content-Length: {}\r\n\r\n{{}}", MAX_MESSAGE_BYTES + 1);
        assert!(find_frame(oversized.as_bytes(), MAX_HEADER_BYTES, MAX_MESSAGE_BYTES).is_err());
        // Two Content-Length headers fail.
        let ambiguous = format!(
            "Content-Length: {}\r\nContent-Length: 2\r\n\r\n{{}}",
            MAX_MESSAGE_BYTES
        );
        assert!(find_frame(ambiguous.as_bytes(), MAX_HEADER_BYTES, MAX_MESSAGE_BYTES).is_err());
    }

    #[test]
    fn request_receives_the_matching_response() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (socket, _) = listener.accept().unwrap();
            let mut socket = socket;
            let mut buffer = Vec::new();
            let mut chunk = [0u8; 4096];
            loop {
                let size = socket.read(&mut chunk).unwrap();
                buffer.extend_from_slice(&chunk[..size]);
                if buffer.windows(4).any(|window| window == b"\r\n\r\n") {
                    break;
                }
            }
            let request = json!({"seq": 1, "type": "response", "request_seq": 1, "command": "initialize", "success": true, "body": {"threads": []}});
            socket.write_all(&frame(&request)).unwrap();
        });
        let connection = DapConnection::connect(port).unwrap();
        let body = connection
            .request("initialize", json!({}), Duration::from_secs(5))
            .unwrap();
        assert_eq!(body, json!({"threads": []}));
        server.join().unwrap();
    }

    #[test]
    fn request_fails_with_the_adapter_error_message() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut buffer = Vec::new();
            let mut chunk = [0u8; 4096];
            loop {
                let size = socket.read(&mut chunk).unwrap();
                buffer.extend_from_slice(&chunk[..size]);
                if buffer.windows(4).any(|window| window == b"\r\n\r\n") {
                    break;
                }
            }
            let response = json!({"seq": 1, "type": "response", "request_seq": 1, "command": "launch", "success": false, "message": "program not found"});
            socket.write_all(&frame(&response)).unwrap();
        });
        let connection = DapConnection::connect(port).unwrap();
        let error = connection
            .request("launch", json!({}), Duration::from_secs(5))
            .unwrap_err();
        assert_eq!(error, "program not found");
        server.join().unwrap();
    }

    #[test]
    fn timed_out_requests_reject_and_leave_no_stale_sender() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            let (socket, _) = listener.accept().unwrap();
            std::thread::sleep(Duration::from_millis(200));
            drop(socket);
        });
        let connection = DapConnection::connect(port).unwrap();
        let error = connection
            .request("threads", json!({}), Duration::from_millis(50))
            .unwrap_err();
        assert!(error.contains("timed out"));
        assert!(connection.pending.lock().unwrap().is_empty());
    }
}
