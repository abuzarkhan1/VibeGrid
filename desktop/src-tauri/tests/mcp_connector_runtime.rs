use std::io::{BufRead, BufReader, Cursor, Read, Write};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use vibegrid_lib::browser::bridge::{Bridge, ConnectorHandler, ToolHandler};

struct NoopTools;

impl ToolHandler for NoopTools {
    fn call(&self, _session: &str, _tool: &str, _args: &Value) -> Result<Value, String> {
        Err("No browser tool is installed in this proof.".to_string())
    }
}

#[derive(Debug)]
struct ForwardedCall {
    connector: String,
    instance: String,
    method: String,
    params: Value,
}

#[derive(Default)]
struct RecordedConnector {
    calls: Arc<Mutex<Vec<ForwardedCall>>>,
    streams: Arc<Mutex<Vec<(String, String)>>>,
}

impl ConnectorHandler for RecordedConnector {
    fn call(
        &self,
        connector: &str,
        instance: &str,
        method: &str,
        params: &Value,
    ) -> Result<Value, String> {
        self.calls.lock().unwrap().push(ForwardedCall {
            connector: connector.to_string(),
            instance: instance.to_string(),
            method: method.to_string(),
            params: params.clone(),
        });
        match method {
            "initialize" => Ok(json!({
                "protocolVersion": "2025-06-18",
                "capabilities": {"tools": {"listChanged": true}},
                "serverInfo": {"name": "runtime-proof", "version": "1"},
            })),
            "tools/list" => Ok(json!({"tools": [{"name": "echo"}]})),
            "notifications/initialized" => Ok(Value::Null),
            _ => Err(format!("Unexpected method: {method}")),
        }
    }

    fn open_stream(&self, connector: &str, instance: &str) -> Result<Box<dyn Read + Send>, String> {
        self.streams
            .lock()
            .unwrap()
            .push((connector.to_string(), instance.to_string()));
        let notification = json!({
            "jsonrpc": "2.0",
            "method": "notifications/tools/list_changed",
            "params": {"connector": connector, "instance": instance},
        });
        Ok(Box::new(Cursor::new(format!("data: {notification}\n\n"))))
    }
}

struct ChildGuard(Child);

impl Drop for ChildGuard {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

struct DirectoryGuard(PathBuf);

impl Drop for DirectoryGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn connector_binary() -> PathBuf {
    PathBuf::from(env!("CARGO_BIN_EXE_vibegrid-connector"))
}

fn send(input: &mut impl Write, message: Value) {
    writeln!(input, "{message}").unwrap();
    input.flush().unwrap();
}

fn receive(lines: &mpsc::Receiver<Result<String, std::io::Error>>, label: &str) -> Value {
    let line = lines
        .recv_timeout(Duration::from_secs(5))
        .unwrap_or_else(|_| panic!("timed out waiting for {label}"))
        .unwrap_or_else(|_| panic!("connector stdout closed while waiting for {label}"));
    serde_json::from_str(&line).unwrap_or_else(|_| panic!("invalid JSON for {label}: {line}"))
}

#[test]
fn connector_process_streams_notifications_through_the_tauri_bridge() {
    let recorder = Arc::new(RecordedConnector::default());
    let bridge = Bridge::start(Arc::new(NoopTools)).unwrap();
    bridge.set_connector_handler(recorder.clone());
    let token = bridge.register("connector:acme_io").unwrap();
    let directory = DirectoryGuard(std::env::temp_dir().join(format!(
        "vibegrid-mcp-process-proof-{}",
        uuid::Uuid::new_v4().simple()
    )));
    let capability = directory.0.join("capability.json");
    vibegrid_app_core::browser_vault::files::write_private(
        &directory.0,
        &capability,
        &json!({
            "endpoint": bridge.endpoint(),
            "connector": "acme_io",
            "token": token,
        })
        .to_string()
        .into_bytes(),
    )
    .unwrap();

    let mut child = ChildGuard(
        Command::new(connector_binary())
            .arg("--rendezvous")
            .arg(&capability)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let mut input = child.0.stdin.take().unwrap();
    let stdout = child.0.stdout.take().unwrap();
    let (line_tx, line_rx) = mpsc::channel();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            if line_tx.send(line).is_err() {
                break;
            }
        }
    });

    send(
        &mut input,
        json!({"jsonrpc": "2.0", "id": 1, "method": "ping"}),
    );
    let ping = receive(&line_rx, "local ping");
    assert_eq!(ping["id"], 1);
    assert_eq!(ping["result"], json!({}));
    assert!(recorder.calls.lock().unwrap().is_empty());

    let initialize_params = json!({
        "protocolVersion": "2025-06-18",
        "capabilities": {},
        "clientInfo": {"name": "runtime-proof", "version": "1"},
    });
    send(
        &mut input,
        json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "initialize",
            "params": initialize_params,
        }),
    );
    let initialized = receive(&line_rx, "initialize response");
    assert_eq!(initialized["id"], 2);
    assert_eq!(initialized["result"]["serverInfo"]["name"], "runtime-proof");

    let notification = receive(&line_rx, "SSE notification");
    assert_eq!(notification["method"], "notifications/tools/list_changed");
    assert_eq!(notification["params"]["connector"], "acme_io");

    send(
        &mut input,
        json!({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/list",
            "params": {"cursor": "next"},
        }),
    );
    let tools = receive(&line_rx, "tools/list response");
    assert_eq!(tools["id"], 3);
    assert_eq!(tools["result"]["tools"][0]["name"], "echo");

    send(
        &mut input,
        json!({
            "jsonrpc": "2.0",
            "method": "notifications/initialized",
            "params": {},
        }),
    );
    assert!(
        line_rx.recv_timeout(Duration::from_millis(200)).is_err(),
        "a client notification must not produce a response"
    );
    send(
        &mut input,
        json!({"jsonrpc": "2.0", "id": 4, "method": "ping"}),
    );
    assert_eq!(receive(&line_rx, "post-notification ping")["id"], 4);

    let calls = recorder.calls.lock().unwrap();
    assert_eq!(
        calls
            .iter()
            .map(|call| call.method.as_str())
            .collect::<Vec<_>>(),
        ["initialize", "tools/list", "notifications/initialized"]
    );
    let instance = calls[0].instance.clone();
    assert!(!instance.is_empty());
    assert!(calls.iter().all(|call| {
        call.connector == "acme_io"
            && call.instance == instance
            && !call.params.as_object().unwrap().contains_key("instance")
    }));
    assert_eq!(calls[0].params, initialize_params);
    assert_eq!(calls[1].params, json!({"cursor": "next"}));
    assert_eq!(
        recorder.streams.lock().unwrap().as_slice(),
        &[("acme_io".to_string(), instance.clone())]
    );
    assert_eq!(notification["params"]["instance"], instance);
    drop(calls);

    drop(input);
    let deadline = Instant::now() + Duration::from_secs(5);
    let status = loop {
        if let Some(status) = child.0.try_wait().unwrap() {
            break status;
        }
        assert!(
            Instant::now() < deadline,
            "connector did not exit after stdin EOF"
        );
        std::thread::sleep(Duration::from_millis(5));
    };
    assert!(status.success(), "connector exited with {status}");
    let mut stderr = child.0.stderr.take().unwrap();
    let mut diagnostics = String::new();
    stderr.read_to_string(&mut diagnostics).unwrap();
    assert!(diagnostics.is_empty(), "unexpected stderr: {diagnostics}");
    assert!(!diagnostics.contains(&token));
    drop(child);
}
