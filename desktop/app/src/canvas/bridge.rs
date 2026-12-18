//! Ephemeral, session-scoped Design Canvas tool bridge. No user MCP settings
//! are changed. A loopback listener carries MCP (`vibegrid_canvas`) and CLI
//! tool calls from the provider process to the live turn that owns the canvas.
//!
//! Mirrors `visual_bridge.rs`: per-session capability token, live-turn check,
//! request-id receipts and env injection into the provider process.

use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    net::{SocketAddr, TcpListener, TcpStream},
    sync::{
        atomic::{AtomicUsize, Ordering},
        mpsc, Arc, Mutex, OnceLock,
    },
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::canvas::tools::{self, ToolGateway};

const MAX_WIRE_BYTES: usize = 8 * 1024 * 1024;
const MAX_CALLS_PER_TURN: usize = 512;
const MAX_RECEIPTS: usize = 512;
const CALL_TIMEOUT: Duration = Duration::from_secs(120);

const ENV_ENDPOINT: &str = "VIBEGRID_CANVAS_ENDPOINT";
const ENV_TOKEN: &str = "VIBEGRID_CANVAS_TOKEN";
const ENV_SESSION: &str = "VIBEGRID_CANVAS_SESSION";
const ENV_EXECUTABLE: &str = "VIBEGRID_CANVAS_EXECUTABLE";

const ENV_KEYS: [&str; 4] = [ENV_ENDPOINT, ENV_TOKEN, ENV_SESSION, ENV_EXECUTABLE];

/// The system-prompt rule for when to reach for the canvas. The full method
/// stays behind `canvas_guide`.
const USAGE: &str = "### Design Canvas\n\nWhen the user asks for a design, screen, page, layout, mockup, component design or visual edit, build it in Design Canvas with the `vibegrid_canvas` tools instead of writing HTML files or starting a server: read `canvas_guide` once, post a short brief before the first write, then `canvas_list` or `canvas_open`, `canvas_read`, `canvas_put_view` for the first version, `canvas_edit_layers` for refinements, and `canvas_screenshot` to review (send a one-line `verdict` on your next write). Keep existing layer ids and describe what you changed in prose.";

/// Usage guidance for a provider that received the canvas MCP server. Claude
/// Code may defer MCP tools behind ToolSearch, so it is told how to load them.
pub fn instructions(environment: &HashMap<String, String>, deferred: bool) -> Option<String> {
    configured(environment).then(|| {
        if deferred {
            format!("{USAGE} The vibegrid_canvas tools may be deferred: load them with ToolSearch before you call them.")
        } else {
            USAGE.to_owned()
        }
    })
}

/// Claude permission rule that pre-approves every canvas tool.
pub const CLAUDE_ALLOWED_TOOLS: &str = "mcp__vibegrid_canvas";

#[derive(Serialize, Deserialize)]
struct Wire {
    session: String,
    token: String,
    request_id: String,
    tool: String,
    input: Value,
}

/// One tool call forwarded from the loopback listener to the live turn.
pub struct ToolInvocation {
    pub tool: String,
    pub input: Value,
    pub reply: mpsc::Sender<Result<Value, String>>,
    generation: u64,
}

impl ToolInvocation {
    pub fn respond(self, result: Result<Value, String>) {
        let _ = self.reply.send(result);
    }
}

struct ActiveTurn {
    generation: u64,
    send: mpsc::SyncSender<ToolInvocation>,
    calls: usize,
}

struct SessionCapability {
    token: String,
    generation: u64,
    active: Option<ActiveTurn>,
    receipts: HashMap<String, (String, Option<Value>)>,
}

struct Hub {
    endpoint: String,
    sessions: Mutex<HashMap<String, SessionCapability>>,
}

/// One process-owned listener serves stable session capabilities. Only the
/// currently attached turn receiver can accept tool calls.
fn hub() -> Result<Arc<Hub>, String> {
    static HUB: OnceLock<Mutex<Option<Arc<Hub>>>> = OnceLock::new();
    let mut slot = HUB
        .get_or_init(Default::default)
        .lock()
        .map_err(|_| "Canvas bridge unavailable")?;
    if let Some(hub) = &*slot {
        return Ok(hub.clone());
    }
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let endpoint = listener
        .local_addr()
        .map_err(|e| e.to_string())?
        .to_string();
    let hub = Arc::new(Hub {
        endpoint,
        sessions: Mutex::new(HashMap::new()),
    });
    let owner = hub.clone();
    let connections = Arc::new(AtomicUsize::new(0));
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(stream) = stream else {
                break;
            };
            if connections.fetch_add(1, Ordering::Relaxed) >= 32 {
                connections.fetch_sub(1, Ordering::Relaxed);
                continue;
            }
            let owner = owner.clone();
            let connections = connections.clone();
            std::thread::spawn(move || {
                let _ = serve(stream, &owner);
                connections.fetch_sub(1, Ordering::Relaxed);
            });
        }
    });
    *slot = Some(hub.clone());
    Ok(hub)
}

/// App-side handle for one live canvas turn. Dropping it ends the turn.
pub struct Server {
    hub: Arc<Hub>,
    token: String,
    session: String,
    generation: u64,
    calls: Mutex<mpsc::Receiver<ToolInvocation>>,
}

impl Drop for Server {
    fn drop(&mut self) {
        self.stop();
    }
}

impl Server {
    /// Ends the live turn: pending and future calls are refused until the
    /// next `start` bumps the generation.
    pub fn stop(&self) {
        if let Ok(mut sessions) = self.hub.sessions.lock() {
            if let Some(session) = sessions.get_mut(&self.session) {
                if session.generation == self.generation {
                    session.active = None;
                }
            }
        }
    }

    pub fn start(session: &str) -> Result<Self, String> {
        let session = session.trim();
        if session.is_empty() || session.len() > 128 {
            return Err("Canvas session id is invalid".into());
        }
        let hub = hub()?;
        let (send, calls) = mpsc::sync_channel(16);
        let (token, generation) = {
            let mut sessions = hub
                .sessions
                .lock()
                .map_err(|_| "Canvas session unavailable")?;
            let capability =
                sessions
                    .entry(session.to_string())
                    .or_insert_with(|| SessionCapability {
                        token: format!(
                            "{:032x}{:032x}",
                            rand::random::<u128>(),
                            rand::random::<u128>()
                        ),
                        generation: 0,
                        active: None,
                        receipts: HashMap::new(),
                    });
            if capability.active.is_some() {
                return Err("A canvas session turn is already active".into());
            }
            capability.generation = capability.generation.wrapping_add(1);
            capability.active = Some(ActiveTurn {
                generation: capability.generation,
                send,
                calls: 0,
            });
            (capability.token.clone(), capability.generation)
        };
        Ok(Self {
            hub,
            token,
            session: session.to_string(),
            generation,
            calls: Mutex::new(calls),
        })
    }

    pub fn session(&self) -> &str {
        &self.session
    }

    pub fn is_active(&self) -> bool {
        active_generation(&self.hub, &self.session) == Some(self.generation)
    }

    pub fn environment(&self, executable: &std::path::Path) -> HashMap<String, String> {
        HashMap::from([
            (ENV_ENDPOINT.into(), self.hub.endpoint.clone()),
            (ENV_TOKEN.into(), self.token.clone()),
            (ENV_SESSION.into(), self.session.clone()),
            (
                ENV_EXECUTABLE.into(),
                executable.to_string_lossy().into_owned(),
            ),
        ])
    }

    /// Waits for the next tool call, or returns `None` when the timeout
    /// elapses or the turn is no longer active.
    pub fn recv_timeout(&self, timeout: Duration) -> Option<ToolInvocation> {
        let started = Instant::now();
        loop {
            if !self.is_active() {
                return None;
            }
            let remaining = timeout.saturating_sub(started.elapsed());
            let received = {
                let Ok(calls) = self.calls.lock() else {
                    return None;
                };
                calls.recv_timeout(remaining)
            };
            match received {
                Ok(invocation) => {
                    if invocation.generation != self.generation || !self.is_active() {
                        invocation.respond(Err("The session turn has ended".into()));
                        continue;
                    }
                    return Some(invocation);
                }
                Err(mpsc::RecvTimeoutError::Timeout) => return None,
                Err(mpsc::RecvTimeoutError::Disconnected) => return None,
            }
        }
    }

    /// Drains every pending call without waiting.
    pub fn drain(&self) -> Vec<ToolInvocation> {
        let Ok(calls) = self.calls.lock() else {
            return Vec::new();
        };
        calls
            .try_iter()
            .filter_map(|invocation| {
                if invocation.generation == self.generation
                    && active_generation(&self.hub, &self.session) == Some(self.generation)
                {
                    Some(invocation)
                } else {
                    invocation.respond(Err("The session turn has ended".into()));
                    None
                }
            })
            .collect()
    }
}

/// The environment a provider child receives for one session. The capability
/// token is minted on first use and stays stable across turns; tool calls are
/// still refused until a turn attaches a [`Server`].
pub fn session_environment(
    session: &str,
    executable: &std::path::Path,
) -> Result<HashMap<String, String>, String> {
    let session = session.trim();
    if session.is_empty() || session.len() > 128 {
        return Err("Canvas session id is invalid".into());
    }
    let hub = hub()?;
    let token = {
        let mut sessions = hub
            .sessions
            .lock()
            .map_err(|_| "Canvas session unavailable")?;
        sessions
            .entry(session.to_string())
            .or_insert_with(|| SessionCapability {
                token: format!(
                    "{:032x}{:032x}",
                    rand::random::<u128>(),
                    rand::random::<u128>()
                ),
                generation: 0,
                active: None,
                receipts: HashMap::new(),
            })
            .token
            .clone()
    };
    Ok(HashMap::from([
        (ENV_ENDPOINT.into(), hub.endpoint.clone()),
        (ENV_TOKEN.into(), token),
        (ENV_SESSION.into(), session.to_string()),
        (
            ENV_EXECUTABLE.into(),
            executable.to_string_lossy().into_owned(),
        ),
    ]))
}

fn active_generation(hub: &Hub, session: &str) -> Option<u64> {
    hub.sessions
        .lock()
        .ok()?
        .get(session)?
        .active
        .as_ref()
        .map(|active| active.generation)
}

fn constant_time_equal(a: &str, b: &str) -> bool {
    a.len() == b.len()
        && a.bytes()
            .zip(b.bytes())
            .fold(0u8, |diff, (x, y)| diff | x ^ y)
            == 0
}

fn serve(mut stream: TcpStream, hub: &Hub) -> Result<(), String> {
    stream
        .set_read_timeout(Some(Duration::from_secs(10)))
        .map_err(|e| e.to_string())?;
    stream
        .set_write_timeout(Some(Duration::from_secs(10)))
        .map_err(|e| e.to_string())?;
    let mut line = String::new();
    BufReader::new((&stream).take((MAX_WIRE_BYTES + 1) as u64))
        .read_line(&mut line)
        .map_err(|e| e.to_string())?;
    if line.len() > MAX_WIRE_BYTES || !line.ends_with('\n') {
        return Err("Invalid canvas request".into());
    }
    let wire: Wire = serde_json::from_str(&line).map_err(|_| "Invalid canvas request")?;
    // Authenticate and capture the active generation before executing.
    let generation = {
        let sessions = hub
            .sessions
            .lock()
            .map_err(|_| "Canvas session unavailable")?;
        let capability = sessions
            .get(&wire.session)
            .ok_or("Invalid canvas capability")?;
        if !constant_time_equal(&wire.token, &capability.token) {
            return Err("Invalid canvas capability".into());
        }
        capability.active.as_ref().map(|active| active.generation)
    };
    let response = (|| -> Result<Value, String> {
        if wire.request_id.is_empty() || wire.request_id.len() > 128 {
            return Err("Invalid request id".into());
        }
        if !tools::is_tool(&wire.tool) {
            return Err(format!("Unknown canvas tool: {}", wire.tool));
        }
        let mut signature_input = wire.tool.clone().into_bytes();
        signature_input.push(b'\n');
        signature_input.extend(serde_json::to_vec(&wire.input).map_err(|e| e.to_string())?);
        let signature = Sha256::digest(&signature_input)
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>();
        {
            let sessions = hub
                .sessions
                .lock()
                .map_err(|_| "Canvas session unavailable")?;
            let capability = sessions
                .get(&wire.session)
                .ok_or("Invalid canvas capability")?;
            if let Some((previous, result)) = capability.receipts.get(&wire.request_id) {
                if previous != &signature {
                    return Err("Request id already used for another tool call".into());
                }
                return result.clone().ok_or_else(|| {
                    "Canvas tool call is still in progress; retry the same request id".into()
                });
            }
        }
        let generation = generation.ok_or("Canvas tool call requires an active session turn")?;
        let (reply, result) = mpsc::channel();
        {
            let mut sessions = hub
                .sessions
                .lock()
                .map_err(|_| "Canvas session unavailable")?;
            let capability = sessions
                .get_mut(&wire.session)
                .ok_or("Invalid canvas capability")?;
            let active = capability
                .active
                .as_mut()
                .filter(|active| active.generation == generation)
                .ok_or("The session turn has ended")?;
            // A concurrent retry may have reserved this request while we
            // waited for the lock.
            if capability.receipts.contains_key(&wire.request_id) {
                return Err("Canvas tool call is in progress; retry the same request id".into());
            }
            if active.calls >= MAX_CALLS_PER_TURN {
                return Err("This turn has reached its canvas tool call limit".into());
            }
            if capability.receipts.len() >= MAX_RECEIPTS {
                let expired = capability
                    .receipts
                    .iter()
                    .find(|(_, (_, receipt))| receipt.is_some())
                    .map(|(key, _)| key.clone());
                if let Some(expired) = expired {
                    capability.receipts.remove(&expired);
                } else {
                    return Err("Canvas receipt capacity reached".into());
                }
            }
            active
                .send
                .try_send(ToolInvocation {
                    tool: wire.tool.clone(),
                    input: wire.input.clone(),
                    reply,
                    generation,
                })
                .map_err(|_| "Canvas tool call queue unavailable")?;
            active.calls += 1;
            capability
                .receipts
                .insert(wire.request_id.clone(), (signature, None));
        }
        let started = Instant::now();
        let result = loop {
            if active_generation(hub, &wire.session) != Some(generation) {
                break Err("The session turn has ended".into());
            }
            match result.recv_timeout(Duration::from_millis(25)) {
                Ok(result) => {
                    if active_generation(hub, &wire.session) != Some(generation) {
                        break Err("The session turn has ended".into());
                    }
                    break result;
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    break Err("Canvas tool call was not answered".into());
                }
                Err(mpsc::RecvTimeoutError::Timeout) if started.elapsed() < CALL_TIMEOUT => {}
                Err(_) => break Err("Canvas tool call timed out".into()),
            }
        };
        let value = match result {
            Ok(value) => json!({"ok":true,"result":value,"requestId":wire.request_id}),
            Err(error) => json!({"ok":false,"error":error,"requestId":wire.request_id}),
        };
        if let Ok(mut sessions) = hub.sessions.lock() {
            if let Some(capability) = sessions.get_mut(&wire.session) {
                if let Some((_, receipt)) = capability.receipts.get_mut(&wire.request_id) {
                    *receipt = Some(value.clone());
                }
            }
        }
        Ok(value)
    })()
    .unwrap_or_else(|error| json!({"ok":false,"error":error,"requestId":wire.request_id}));
    writeln!(stream, "{response}").map_err(|e| e.to_string())
}

/// Sends one tool call over the loopback listener using the capability env.
pub fn call_with_environment(
    tool: &str,
    input: Value,
    environment: &HashMap<String, String>,
) -> Result<Value, String> {
    if !tools::is_tool(tool) {
        return Err(format!("Unknown canvas tool: {tool}"));
    }
    let input = tools::normalize_input(input)?;
    let get = |key| {
        environment
            .get(key)
            .ok_or("Canvas tools require a running VibeGrid session")
    };
    let endpoint: SocketAddr = get(ENV_ENDPOINT)?
        .parse()
        .map_err(|_| "Invalid canvas endpoint")?;
    if !endpoint.ip().is_loopback() {
        return Err("Canvas endpoint must be loopback".into());
    }
    let wire = Wire {
        session: get(ENV_SESSION)?.clone(),
        token: get(ENV_TOKEN)?.clone(),
        request_id: format!("{:032x}", rand::random::<u128>()),
        tool: tool.to_string(),
        input,
    };
    let mut stream =
        TcpStream::connect_timeout(&endpoint, Duration::from_secs(3)).map_err(|e| e.to_string())?;
    stream
        .set_read_timeout(Some(Duration::from_secs(125)))
        .map_err(|e| e.to_string())?;
    stream
        .set_write_timeout(Some(Duration::from_secs(10)))
        .map_err(|e| e.to_string())?;
    writeln!(
        stream,
        "{}",
        serde_json::to_string(&wire).map_err(|e| e.to_string())?
    )
    .map_err(|e| e.to_string())?;
    let mut response = String::new();
    BufReader::new(stream.take(MAX_WIRE_BYTES as u64))
        .read_line(&mut response)
        .map_err(|e| e.to_string())?;
    let response: Value =
        serde_json::from_str(&response).map_err(|_| "Canvas session closed without a response")?;
    if response["ok"] != true {
        return Err(response["error"]
            .as_str()
            .unwrap_or("Canvas tool call failed")
            .into());
    }
    Ok(response["result"].clone())
}

fn current_environment() -> HashMap<String, String> {
    ENV_KEYS
        .into_iter()
        .filter_map(|key| std::env::var(key).ok().map(|value| (key.to_owned(), value)))
        .collect()
}

/// CLI fallback: `vibegrid-canvas tool --name NAME --input FILE` or
/// `vibegrid-canvas tool --input FILE` with `{"tool": ..., "input": {...}}`.
pub fn client(args: &[String]) -> Result<Value, String> {
    let usage = "Usage: vibegrid-canvas tool --name NAME --input FILE\n       vibegrid-canvas tool --input FILE (JSON with tool/name and input/arguments)\n       vibegrid-canvas tools\nFILE is a JSON arguments object, or - for stdin.";
    let Some(action) = args
        .first()
        .filter(|arg| !matches!(arg.as_str(), "help" | "--help" | "-h"))
    else {
        return Ok(json!({"help": usage}));
    };
    if action == "tools" {
        if args.len() != 1 {
            return Err("Usage: vibegrid-canvas tools".into());
        }
        return Ok(json!({"tools": tools::tool_names()}));
    }
    if action != "tool" && !tools::is_tool(action) {
        return Err("Expected canvas tool, canvas tools or canvas help".into());
    }
    let mut tool_name: Option<String> = if tools::is_tool(action) {
        Some(action.clone())
    } else {
        None
    };
    let mut input: Option<Value> = None;
    let mut rest = args[1..].iter();
    while let Some(arg) = rest.next() {
        match arg.as_str() {
            "--name" | "--tool" => {
                tool_name = Some(rest.next().ok_or("--name needs a tool name")?.clone());
            }
            "--input" => {
                let path = rest.next().ok_or("--input needs a path")?;
                let reader: Box<dyn Read> = if path == "-" {
                    Box::new(std::io::stdin())
                } else {
                    Box::new(std::fs::File::open(path).map_err(|e| e.to_string())?)
                };
                let mut text = String::new();
                reader
                    .take((MAX_WIRE_BYTES + 1) as u64)
                    .read_to_string(&mut text)
                    .map_err(|e| e.to_string())?;
                if text.len() > MAX_WIRE_BYTES {
                    return Err("Canvas input exceeds 8 MiB".into());
                }
                let parsed: Value =
                    serde_json::from_str(&text).map_err(|_| "Canvas input is not valid JSON")?;
                input = Some(parsed);
            }
            "--json" => {
                input = Some(
                    serde_json::from_str(rest.next().ok_or("--json needs JSON")?)
                        .map_err(|e| e.to_string())?,
                );
            }
            other => return Err(format!("Unknown canvas argument: {other}")),
        }
    }
    let mut input = input.unwrap_or_else(|| json!({}));
    // A single JSON file may carry both the tool name and its input.
    if let Some(object) = input.as_object_mut() {
        let carried_tool = object
            .remove("tool")
            .or_else(|| object.remove("name"))
            .and_then(|value| value.as_str().map(str::to_owned));
        if let Some(carried) = carried_tool {
            if tool_name.is_none() {
                tool_name = Some(carried);
            }
        }
        if let Some(arguments) = object
            .remove("input")
            .or_else(|| object.remove("arguments"))
        {
            if object.is_empty() {
                input = arguments;
            } else {
                object.insert("input".into(), arguments);
            }
        }
    }
    let tool_name = tool_name.ok_or("Pass --name NAME or include \"tool\" in the input JSON")?;
    call_with_environment(&tool_name, input, &current_environment())
}

pub fn configured(environment: &HashMap<String, String>) -> bool {
    ENV_KEYS.iter().all(|key| environment.contains_key(*key))
}

/// Provider-specific adapters use this ephemeral stdio server definition.
pub fn mcp_server(environment: &HashMap<String, String>) -> Option<Value> {
    configured(environment).then(|| {
        json!({
            "type": "stdio",
            "command": environment[ENV_EXECUTABLE],
            "args": ["canvas-mcp"]
        })
    })
}

pub fn acp_servers(environment: &HashMap<String, String>) -> Value {
    let Some(mut server) = mcp_server(environment) else {
        return json!([]);
    };
    // ACP's stdio server shape omits the transport discriminator.
    server.as_object_mut().unwrap().remove("type");
    server["name"] = tools::SERVER_NAME.into();
    server["env"] = ENV_KEYS
        .into_iter()
        .map(|key| json!({"name": key, "value": environment[key]}))
        .collect::<Vec<_>>()
        .into();
    json!([server])
}

pub fn configure_codex(command: &mut std::process::Command, environment: &HashMap<String, String>) {
    if !configured(environment) {
        return;
    }
    for (key, value) in [
        ("command", json!(environment[ENV_EXECUTABLE])),
        ("args", json!(["canvas-mcp"])),
        ("env_vars", json!(ENV_KEYS)),
    ] {
        // JSON's strings and arrays are valid TOML literals for these values.
        command.args([
            "-c",
            &format!("mcp_servers.{}={key}={value}", tools::SERVER_NAME),
        ]);
    }
}

fn mcp_response(request: Value, environment: &HashMap<String, String>) -> Option<Value> {
    let id = request.get("id")?.clone();
    let result = match request["method"].as_str().unwrap_or("") {
        "initialize" => Ok(json!({
            "protocolVersion": request["params"]["protocolVersion"].as_str().unwrap_or("2024-11-05"),
            "capabilities": {"tools": {"listChanged": false}},
            "serverInfo": {"name": tools::SERVER_NAME, "version": env!("CARGO_PKG_VERSION")}
        })),
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({"tools": tools::tool_definitions()})),
        "tools/call" => {
            let name = request["params"]["name"].as_str().unwrap_or("");
            let arguments = request["params"]
                .get("arguments")
                .cloned()
                .unwrap_or(Value::Null);
            let result = if !tools::is_tool(name) {
                Err(format!("Unknown canvas tool: {name}"))
            } else {
                call_with_environment(name, arguments, environment)
            };
            Ok(match result {
                Ok(value) => {
                    json!({"content": [{"type": "text", "text": value.to_string()}], "isError": false})
                }
                Err(error) => {
                    json!({"content": [{"type": "text", "text": error}], "isError": true})
                }
            })
        }
        _ => Err(json!({"code": -32601, "message": "Method not found"})),
    };
    Some(match result {
        Ok(result) => json!({"jsonrpc": "2.0", "id": id, "result": result}),
        Err(error) => json!({"jsonrpc": "2.0", "id": id, "error": error}),
    })
}

/// Runs before GUI initialization. stdout contains MCP JSON-RPC frames only.
pub fn mcp_stdio() -> Result<(), String> {
    let environment = current_environment();
    let mut input = std::io::stdin().lock();
    let mut output = std::io::stdout().lock();
    loop {
        let mut line = String::new();
        (&mut input)
            .take((MAX_WIRE_BYTES + 1) as u64)
            .read_line(&mut line)
            .map_err(|e| e.to_string())?;
        if line.is_empty() {
            return Ok(());
        }
        if line.len() > MAX_WIRE_BYTES || !line.ends_with('\n') {
            return Err("Oversized or incomplete MCP frame".into());
        }
        let response = match serde_json::from_str(&line) {
            Ok(request) => mcp_response(request, &environment),
            Err(_) => Some(
                json!({"jsonrpc": "2.0", "id": null, "error": {"code": -32700, "message": "Parse error"}}),
            ),
        };
        if let Some(response) = response {
            writeln!(output, "{response}")
                .and_then(|_| output.flush())
                .map_err(|e| e.to_string())?;
        }
    }
}

/// Serves one live turn: receives tool invocations, runs them through the
/// gateway and replies. Returns when the server is dropped or `max_calls`
/// calls have been answered (tests pass a small cap).
pub fn serve_turn(
    server: &Server,
    gateway: &ToolGateway,
    backend: &dyn tools::CanvasToolBackend,
    max_calls: Option<usize>,
) -> usize {
    let mut served = 0usize;
    while max_calls.is_none_or(|cap| served < cap) {
        let Some(invocation) = server.recv_timeout(Duration::from_millis(200)) else {
            if !server.is_active() {
                break;
            }
            continue;
        };
        let session = server.session().to_string();
        let tool = invocation.tool.clone();
        let input = invocation.input.clone();
        let result = gateway.execute(backend, &session, &tool, input);
        invocation.respond(result.map(|outcome| outcome.value));
        served += 1;
    }
    served
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::canvas::tools::{CanvasToolBackend, ToolGateway};
    use std::sync::atomic::AtomicUsize;

    struct FakeBackend {
        calls: AtomicUsize,
    }

    impl CanvasToolBackend for FakeBackend {
        fn call(&self, _session: &str, tool: &str, input: &Value) -> Result<Value, String> {
            self.calls.fetch_add(1, Ordering::Relaxed);
            if tool == "canvas_read" && input["workId"] == "missing" {
                return Err("Canvas missing not found".into());
            }
            Ok(json!({"tool": tool, "workId": input.get("workId").cloned().unwrap_or(Value::Null)}))
        }
    }

    fn spawn_turn(session: &str) -> (Arc<Server>, Arc<ToolGateway>, Arc<FakeBackend>) {
        let server = Arc::new(Server::start(session).unwrap());
        let gateway = Arc::new(ToolGateway::new());
        let backend = Arc::new(FakeBackend {
            calls: AtomicUsize::new(0),
        });
        let worker = server.clone();
        let gateway_worker = gateway.clone();
        let backend_worker = backend.clone();
        std::thread::spawn(move || {
            serve_turn(&worker, &gateway_worker, backend_worker.as_ref(), None);
        });
        (server, gateway, backend)
    }

    #[test]
    fn scoped_call_acknowledges_and_deduplicates_request_ids() {
        let (server, _gateway, _backend) = spawn_turn("thread-1");
        let environment = server.environment(std::path::Path::new("/test/vibegrid-canvas"));
        let result =
            call_with_environment("canvas_read", json!({"workId": "w1"}), &environment).unwrap();
        assert_eq!(result["workId"], "w1");
        assert!(
            call_with_environment("canvas_read", json!({"workId": "missing"}), &environment)
                .unwrap_err()
                .contains("missing not found")
        );
        assert!(
            call_with_environment("canvas_nope", json!({}), &environment)
                .unwrap_err()
                .contains("Unknown canvas tool")
        );

        // A retried request id with the same input replays the stored receipt.
        let wire = Wire {
            session: "thread-1".into(),
            token: environment[ENV_TOKEN].clone(),
            request_id: "fixed-id".into(),
            tool: "canvas_read".into(),
            input: json!({"workId": "w2"}),
        };
        let send = |wire: &Wire| -> Value {
            let endpoint: SocketAddr = environment[ENV_ENDPOINT].parse().unwrap();
            let mut stream = TcpStream::connect(endpoint).unwrap();
            writeln!(stream, "{}", serde_json::to_string(wire).unwrap()).unwrap();
            let mut line = String::new();
            BufReader::new(stream).read_line(&mut line).unwrap();
            serde_json::from_str(&line).unwrap()
        };
        let first = send(&wire);
        assert_eq!(first["ok"], true);
        assert_eq!(first["result"]["workId"], "w2");
        assert_eq!(send(&wire), first);
        let mut changed = Wire {
            session: wire.session.clone(),
            token: wire.token.clone(),
            request_id: "fixed-id".into(),
            tool: "canvas_read".into(),
            input: json!({"workId": "w3"}),
        };
        changed.input = json!({"workId": "w3"});
        assert!(send(&changed)["error"]
            .as_str()
            .unwrap()
            .contains("already used"));
        drop(server);
    }

    #[test]
    fn wrong_session_and_expired_capabilities_cannot_call() {
        let (server, _gateway, _backend) = spawn_turn("thread-7");
        let mut environment = server.environment(std::path::Path::new("/test/app"));
        environment.insert(ENV_SESSION.into(), "thread-8".into());
        assert!(
            call_with_environment("canvas_read", json!({"workId": "w1"}), &environment).is_err()
        );
        environment.insert(ENV_SESSION.into(), "thread-7".into());
        server.stop();
        std::thread::sleep(Duration::from_millis(40));
        let error = call_with_environment("canvas_read", json!({"workId": "w1"}), &environment)
            .unwrap_err();
        assert!(
            error.contains("turn") || error.contains("ended") || error.contains("Invalid"),
            "{error}"
        );
    }

    #[test]
    fn mcp_lists_tools_and_round_trips_calls_and_errors() {
        let (server, _gateway, _backend) = spawn_turn("thread-mcp");
        let environment = server.environment(std::path::Path::new("/test/vibegrid-canvas"));
        let initialization = mcp_response(
            json!({"id": 1, "method": "initialize", "params": {"protocolVersion": "2025-03-26"}}),
            &environment,
        )
        .unwrap();
        assert_eq!(
            initialization["result"]["serverInfo"]["name"],
            "vibegrid_canvas"
        );
        assert_eq!(initialization["result"]["protocolVersion"], "2025-03-26");
        let catalog = mcp_response(json!({"id": 2, "method": "tools/list"}), &environment).unwrap();
        let listed = catalog["result"]["tools"].as_array().unwrap();
        assert_eq!(listed.len(), 24);
        for tool in listed {
            assert_eq!(tool["inputSchema"]["type"], "object");
        }
        let call = mcp_response(
            json!({"id": 3, "method": "tools/call", "params": {"name": "canvas_read", "arguments": {"workId": "w1"}}}),
            &environment,
        )
        .unwrap();
        assert_eq!(call["result"]["isError"], false);
        let payload: Value =
            serde_json::from_str(call["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
        assert_eq!(payload["workId"], "w1");
        let failed = mcp_response(
            json!({"id": 4, "method": "tools/call", "params": {"name": "canvas_read", "arguments": {"workId": "missing"}}}),
            &environment,
        )
        .unwrap();
        assert_eq!(failed["result"]["isError"], true);
        assert!(failed["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("missing not found"));
        let unknown = mcp_response(
            json!({"id": 5, "method": "tools/call", "params": {"name": "canvas_nope", "arguments": {}}}),
            &environment,
        )
        .unwrap();
        assert_eq!(unknown["result"]["isError"], true);
        // The guide runs inside the gateway and never reaches the backend.
        let guide = mcp_response(
            json!({"id": 6, "method": "tools/call", "params": {"name": "canvas_guide", "arguments": {}}}),
            &environment,
        )
        .unwrap();
        let guide_payload: Value =
            serde_json::from_str(guide["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
        assert!(guide_payload["guide"]
            .as_str()
            .unwrap()
            .contains("## Method"));
        assert!(
            mcp_response(json!({"method": "notifications/initialized"}), &environment).is_none()
        );
        let method =
            mcp_response(json!({"id": 7, "method": "resources/list"}), &environment).unwrap();
        assert_eq!(method["error"]["code"], -32601);
    }

    #[test]
    fn provider_configuration_forwards_capability_without_token_in_arguments() {
        let server = Server::start("thread-84").unwrap();
        let environment = server.environment(std::path::Path::new("/test/vibegrid-canvas"));
        let mut command = std::process::Command::new("provider");
        configure_codex(&mut command, &environment);
        let arguments = command
            .get_args()
            .map(|arg| arg.to_string_lossy())
            .collect::<Vec<_>>()
            .join(" ");
        assert!(arguments.contains("canvas-mcp"));
        assert!(arguments.contains(ENV_TOKEN));
        assert!(!arguments.contains(&environment[ENV_TOKEN]));
        let acp = acp_servers(&environment);
        assert_eq!(acp[0]["name"], "vibegrid_canvas");
        assert_eq!(acp[0]["command"], "/test/vibegrid-canvas");
        assert_eq!(acp[0]["env"].as_array().unwrap().len(), 4);
        assert!(acp[0].get("type").is_none());
        assert_eq!(
            mcp_server(&environment).unwrap()["args"],
            json!(["canvas-mcp"])
        );
        assert_eq!(acp_servers(&HashMap::new()), json!([]));
        let text = instructions(&environment, true).unwrap();
        assert!(text.contains("vibegrid_canvas"));
        assert!(text.contains("ToolSearch"));
        assert!(instructions(&environment, false)
            .unwrap()
            .contains("canvas_guide"));
        assert!(instructions(&HashMap::new(), false).is_none());
    }

    #[test]
    fn cli_fallback_lists_tools_and_requires_a_capability() {
        let help = client(&[]).unwrap();
        assert!(help["help"]
            .as_str()
            .unwrap()
            .contains("vibegrid-canvas tool"));
        let listed = client(&["tools".into()]).unwrap();
        let names = listed["tools"].as_array().unwrap();
        assert_eq!(names.len(), 24);
        assert!(names.iter().any(|name| name == "canvas_put_view"));
        let missing = client(&[
            "tool".into(),
            "--name".into(),
            "canvas_read".into(),
            "--json".into(),
            r#"{"workId":"w1"}"#.into(),
        ])
        .unwrap_err();
        assert!(missing.contains("running VibeGrid session"));
        assert!(client(&["tool".into(), "--json".into(), "{}".into()]).is_err());
        assert!(client(&["bogus".into()]).is_err());
    }
}
