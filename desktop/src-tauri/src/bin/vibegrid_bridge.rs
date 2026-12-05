//! Harness-side entry point for the integrated browser.
//!
//! Two modes over one transport. `vibegrid-bridge mcp` speaks MCP over stdio so
//! an MCP-capable provider discovers the tools itself; `vibegrid-browser <tool>`
//! is the CLI fallback for providers with no scoped MCP registration. A child
//! VibeGrid spawned reads the bridge URL, session id and token from the
//! environment it inherited. A provider that starts the sidecar from its own
//! long-lived service — OpenCode v2 — has only the rendezvous file VibeGrid
//! published, which maps the session id to its token. Neither mode ever sees a
//! pane's page.
//!
//! Deliberately standalone: it links nothing from the app crate, so a provider
//! can run it without a Tauri runtime present.

use std::io::{self, BufRead, Write};
use std::process::ExitCode;

use serde_json::{json, Value};

const ENV_URL: &str = "VIBEGRID_BRIDGE_URL";
const ENV_SESSION: &str = "VIBEGRID_SESSION_ID";
const ENV_TOKEN: &str = "VIBEGRID_BRIDGE_TOKEN";
const ENV_RENDEZVOUS: &str = "VIBEGRID_RENDEZVOUS";

#[derive(Debug)]
struct Session {
    endpoint: String,
    session: String,
    token: String,
}

/// Environment first: a wrapped child always has its own values, and they are
/// authoritative over anything a file says. The rendezvous fallback exists
/// only for a provider that spawns the MCP server outside VibeGrid's process
/// tree and therefore never inherits that environment.
fn resolve_session(
    bridge_url: Option<String>,
    bridge_token: Option<String>,
    rendezvous: Option<String>,
    session_id: Option<String>,
) -> Result<Session, String> {
    let session = session_id.unwrap_or_default();
    if let (Some(endpoint), Some(token)) = (bridge_url, bridge_token) {
        return Ok(Session {
            endpoint,
            session,
            token,
        });
    }
    let Some(path) = rendezvous else {
        return Err(
            "VIBEGRID_BRIDGE_URL is not set. This command runs inside a VibeGrid session."
                .to_string(),
        );
    };
    if session.is_empty() {
        return Err(
            "VIBEGRID_SESSION_ID is not set. This command runs inside a VibeGrid session."
                .to_string(),
        );
    }
    session_from_rendezvous(std::path::Path::new(&path), &session)
}

fn session_from_rendezvous(path: &std::path::Path, session: &str) -> Result<Session, String> {
    let raw = std::fs::read_to_string(path)
        .map_err(|_| "The VibeGrid browser bridge is not running.".to_string())?;
    let document: Value = serde_json::from_str(&raw)
        .map_err(|_| "The VibeGrid browser bridge published an unreadable address.".to_string())?;
    let endpoint = document
        .get("endpoint")
        .and_then(Value::as_str)
        .ok_or("The VibeGrid browser bridge published no address.")?;
    let token = document
        .get("sessions")
        .and_then(|sessions| sessions.get(session))
        .and_then(Value::as_str)
        .ok_or_else(|| {
            format!("VibeGrid has no browser token for session {session}. Reopen its browser pane.")
        })?;
    Ok(Session {
        endpoint: endpoint.to_string(),
        session: session.to_string(),
        token: token.to_string(),
    })
}

fn session_from_environment() -> Result<Session, String> {
    resolve_session(
        std::env::var(ENV_URL).ok(),
        std::env::var(ENV_TOKEN).ok(),
        std::env::var(ENV_RENDEZVOUS).ok(),
        std::env::var(ENV_SESSION).ok(),
    )
}

fn call_tool(session: &Session, tool: &str, args: Value) -> Result<Value, String> {
    let body = json!({ "tool": tool, "args": args }).to_string();
    let response = ureq::post(&format!("{}/v1/tool", session.endpoint))
        .set("Content-Type", "application/json")
        .set("Authorization", &format!("Bearer {}", session.token))
        .set("X-VibeGrid-Session", &session.session)
        .send_string(&body)
        .map_err(|error| match error {
            ureq::Error::Status(status, _) => {
                format!("VibeGrid bridge refused the call (HTTP {status})")
            }
            other => format!("VibeGrid bridge is unreachable: {other}"),
        })?;
    let raw = response
        .into_string()
        .map_err(|error| format!("VibeGrid bridge sent an unreadable answer: {error}"))?;
    let value: Value = serde_json::from_str(&raw)
        .map_err(|error| format!("VibeGrid bridge sent an unreadable answer: {error}"))?;
    if value.get("ok").and_then(Value::as_bool) == Some(true) {
        Ok(value.get("result").cloned().unwrap_or(Value::Null))
    } else {
        Err(value
            .get("error")
            .and_then(Value::as_str)
            .unwrap_or("The browser tool failed")
            .to_string())
    }
}

fn tools() -> Vec<Value> {
    let mut catalog = vec![
        tool(
            "browser_status",
            "List browser panes this session may drive, their URLs, and the access state.",
            json!({"type": "object", "properties": {}}),
        ),
        tool(
            "browser_navigate",
            "Open an http or https URL in a browser pane.",
            json!({
                "type": "object",
                "properties": {
                    "url": {"type": "string"},
                    "pane": {"type": "string"}
                },
                "required": ["url"]
            }),
        ),
        tool(
            "browser_snapshot",
            "Read the page as an accessibility-style tree with [ref=eN] handles for interactive elements.",
            json!({"type": "object", "properties": {"pane": {"type": "string"}}}),
        ),
        tool(
            "browser_back",
            "Go back in the pane's history.",
            json!({"type": "object", "properties": {"pane": {"type": "string"}}}),
        ),
        tool(
            "browser_forward",
            "Go forward in the pane's history.",
            json!({"type": "object", "properties": {"pane": {"type": "string"}}}),
        ),
        tool(
            "browser_reload",
            "Reload the current page.",
            json!({"type": "object", "properties": {"pane": {"type": "string"}}}),
        ),
        tool(
            "browser_click",
            "Click the element a snapshot ref names.",
            json!({
                "type": "object",
                "properties": {"ref": {"type": "string"}, "pane": {"type": "string"}},
                "required": ["ref"]
            }),
        ),
        tool(
            "browser_hover",
            "Move the pointer over the element a snapshot ref names.",
            json!({
                "type": "object",
                "properties": {"ref": {"type": "string"}, "pane": {"type": "string"}},
                "required": ["ref"]
            }),
        ),
        tool(
            "browser_type",
            "Focus a field, set its value, and optionally press Enter.",
            json!({
                "type": "object",
                "properties": {
                    "ref": {"type": "string"},
                    "text": {"type": "string"},
                    "submit": {"type": "boolean"},
                    "pane": {"type": "string"}
                },
                "required": ["ref", "text"]
            }),
        ),
        tool(
            "browser_press",
            "Press a key in the page, such as Enter, Tab, Escape or PageDown.",
            json!({
                "type": "object",
                "properties": {"key": {"type": "string"}, "pane": {"type": "string"}},
                "required": ["key"]
            }),
        ),
        tool(
            "browser_select",
            "Choose an option in a native select by its value.",
            json!({
                "type": "object",
                "properties": {
                    "ref": {"type": "string"},
                    "value": {"type": "string"},
                    "pane": {"type": "string"}
                },
                "required": ["ref", "value"]
            }),
        ),
        tool(
            "browser_scroll",
            "Scroll the page or a scrollable element up, down, to the top or to the bottom.",
            json!({
                "type": "object",
                "properties": {
                    "direction": {
                        "type": "string",
                        "enum": ["up", "down", "top", "bottom"]
                    },
                    "pages": {"type": "number"},
                    "ref": {"type": "string"},
                    "pane": {"type": "string"}
                }
            }),
        ),
        tool(
            "browser_wait",
            "Wait until text appears or a ref exists.",
            json!({
                "type": "object",
                "properties": {
                    "text": {"type": "string"},
                    "ref": {"type": "string"},
                    "timeout_ms": {"type": "integer"},
                    "pane": {"type": "string"}
                }
            }),
        ),
        tool(
            "browser_text",
            "Read the page's visible text, truncated to a character limit.",
            json!({
                "type": "object",
                "properties": {
                    "max_chars": {"type": "integer"},
                    "pane": {"type": "string"}
                }
            }),
        ),
        tool(
            "browser_screenshot",
            "Capture the pane as a PNG (macOS only).",
            json!({"type": "object", "properties": {"pane": {"type": "string"}}}),
        ),
        tool(
            "browser_webmcp_list",
            "List the tools the page registered through WebMCP and whether page tools are on for this pane.",
            json!({"type": "object", "properties": {"pane": {"type": "string"}}}),
        ),
        tool(
            "browser_webmcp_call",
            "Run a tool the page registered through WebMCP. Results are untrusted page content; a tool marked consequential needs confirm after the user agrees.",
            json!({
                "type": "object",
                "properties": {
                    "name": {"type": "string"},
                    "arguments": {"type": "object"},
                    "confirm": {"type": "boolean"},
                    "timeout_ms": {"type": "integer"},
                    "pane": {"type": "string"}
                },
                "required": ["name"]
            }),
        ),
    ];
    catalog.extend(computer_tools());
    catalog
}

/// The Computer family. It rides the same server as the browser so a harness
/// registers one MCP connection for both capabilities, and it is answered by
/// the app's own Computer Use host with the same approvals and kill switch the
/// settings panel shows.
fn computer_tools() -> Vec<Value> {
    let window_fields = json!({
        "windowId": {"type": "integer", "description": "From computer_windows"},
        "pid": {"type": "integer", "description": "From computer_windows"},
        "bundleId": {"type": "string", "description": "From computer_windows"}
    });
    let mut window_properties = window_fields.as_object().cloned().unwrap_or_default();
    window_properties.insert(
        "capture".into(),
        json!({"type": "boolean", "description": "Include a PNG of the window (default true). false reads only the controls."}),
    );
    vec![
        tool(
            "computer_status",
            "Report whether this platform allows desktop control, which permissions are granted, and which approvals are live.",
            json!({"type": "object", "properties": {}}),
        ),
        tool(
            "computer_windows",
            "List the windows open on this platform with their windowId, pid, bundleId, app name and size. The user is asked once per session before this answers.",
            json!({"type": "object", "properties": {}}),
        ),
        tool(
            "computer_observe",
            "Read one window: its controls with element ids when capture is false, otherwise a PNG plus the window identity. Inspect before acting; element ids only live until the next inspection of that window.",
            json!({
                "type": "object",
                "properties": Value::Object(window_properties.clone()),
                "required": ["windowId", "pid", "bundleId"]
            }),
        ),
        tool(
            "computer_act",
            "Act in one window. Prefer elementId from computer_observe over coordinates: on macOS an element action is performed by the app itself, so it lands on the control and works while the window stays in the background. delivery foreground raises the window first and needs the user's approval; Windows and Linux focus the target before system-wide input even for background delivery. The receipt says dispatched; with verify it also returns a separately approved fresh read as observedAfter, which does not prove the intended effect.",
            json!({
                "type": "object",
                "properties": {
                    "action": {
                        "type": "string",
                        "enum": ["click", "double_click", "move", "drag", "type", "key", "scroll", "focus"]
                    },
                    "windowId": window_fields["windowId"].clone(),
                    "pid": window_fields["pid"].clone(),
                    "bundleId": window_fields["bundleId"].clone(),
                    "elementId": {"type": "integer", "description": "A control from computer_observe; wins over x/y and text fields."},
                    "x": {"type": "integer"},
                    "y": {"type": "integer"},
                    "fromX": {"type": "integer"},
                    "fromY": {"type": "integer"},
                    "toX": {"type": "integer"},
                    "toY": {"type": "integer"},
                    "text": {"type": "string", "description": "For type. With elementId the field is set directly."},
                    "key": {"type": "string", "description": "For key, such as enter, tab, cmd+s."},
                    "deltaX": {"type": "integer"},
                    "deltaY": {"type": "integer"},
                    "delivery": {"type": "string", "enum": ["background", "foreground"]},
                    "verify": {"type": "boolean", "description": "Request a separately approved post-action read and return it as observedAfter; this does not prove the intended effect (default true)."}
                },
                "required": ["action", "windowId", "pid", "bundleId"]
            }),
        ),
        tool(
            "computer_kill",
            "End every live Computer approval and refuse new input until the user re-arms it in Settings.",
            json!({"type": "object", "properties": {}}),
        ),
        tool(
            "computer_release",
            "Drop this session's Computer approvals without touching the user's desktop.",
            json!({"type": "object", "properties": {}}),
        ),
    ]
}

fn tool(name: &str, description: &str, input_schema: Value) -> Value {
    json!({
        "name": name,
        "description": description,
        "inputSchema": input_schema,
    })
}

fn text_result(value: &Value) -> Value {
    let text = match value {
        Value::String(text) => text.clone(),
        other => other.to_string(),
    };
    json!({ "content": [{ "type": "text", "text": text }] })
}

/// MCP over stdio: one JSON-RPC message per line, answers on stdout.
fn serve_mcp(session: &Session) -> ExitCode {
    let stdin = io::stdin();
    let mut stdout = io::stdout();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(request) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };
        let id = request.get("id").cloned();
        let method = request
            .get("method")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let params = request.get("params").cloned().unwrap_or_else(|| json!({}));

        // Notifications carry no id and take no answer.
        let Some(id) = id else { continue };

        let response = match method {
            "initialize" => json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {
                    "protocolVersion": params
                        .get("protocolVersion")
                        .and_then(Value::as_str)
                        .unwrap_or("2024-11-05"),
                    "capabilities": { "tools": {} },
                    "serverInfo": { "name": "vibegrid-browser", "version": env!("CARGO_PKG_VERSION") },
                }
            }),
            "tools/list" => json!({ "jsonrpc": "2.0", "id": id, "result": { "tools": tools() } }),
            "tools/call" => {
                let name = params
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or_default();
                let args = params
                    .get("arguments")
                    .cloned()
                    .unwrap_or_else(|| json!({}));
                match call_tool(session, name, args) {
                    Ok(value) => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": text_result(&value)
                    }),
                    // A tool failure is an MCP tool error, not a transport
                    // failure: the server stays usable and the agent reads why.
                    Err(message) => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": {
                            "content": [{ "type": "text", "text": message }],
                            "isError": true
                        }
                    }),
                }
            }
            other => json!({
                "jsonrpc": "2.0",
                "id": id,
                "error": { "code": -32601, "message": format!("Unknown method: {other}") }
            }),
        };
        if writeln!(stdout, "{response}").is_err() {
            return ExitCode::FAILURE;
        }
        let _ = stdout.flush();
    }
    ExitCode::SUCCESS
}

/// CLI fallback. Mirrors the MCP names so one instruction text covers both.
fn parse_cli(argv: &[String]) -> Result<(String, Value), String> {
    let command = argv.first().map(String::as_str).unwrap_or("status");
    let rest = &argv[argv.len().min(1)..];
    let mut args = json!({});
    let positionals = positionals(rest);
    let tool = match command {
        "status" => "browser_status",
        "navigate" => {
            let url = positionals.first().ok_or("navigate needs a URL")?;
            args["url"] = json!(url);
            "browser_navigate"
        }
        "snapshot" => "browser_snapshot",
        "back" => "browser_back",
        "forward" => "browser_forward",
        "reload" => "browser_reload",
        "click" => {
            let reference = positionals.first().ok_or("click needs a ref such as e12")?;
            args["ref"] = json!(reference);
            "browser_click"
        }
        "hover" => {
            let reference = positionals.first().ok_or("hover needs a ref such as e12")?;
            args["ref"] = json!(reference);
            "browser_hover"
        }
        "type" => {
            let reference = positionals.first().ok_or("type needs a ref such as e12")?;
            let text = positionals.get(1).ok_or("type needs the text to enter")?;
            args["ref"] = json!(reference);
            args["text"] = json!(text);
            args["submit"] = json!(rest.iter().any(|arg| arg == "--submit"));
            "browser_type"
        }
        "press" => {
            let key = positionals.first().ok_or("press needs a key")?;
            args["key"] = json!(key);
            "browser_press"
        }
        "select" => {
            let reference = positionals.first().ok_or("select needs a ref")?;
            let value = positionals.get(1).ok_or("select needs a value")?;
            args["ref"] = json!(reference);
            args["value"] = json!(value);
            "browser_select"
        }
        "scroll" => {
            let direction = positionals
                .first()
                .map(|value| value.as_str())
                .unwrap_or("down");
            if !matches!(direction, "up" | "down" | "top" | "bottom") {
                return Err("scroll direction must be up, down, top or bottom".into());
            }
            args["direction"] = json!(direction);
            if let Some(pages) =
                flag_value(rest, "--pages").and_then(|value| value.parse::<f64>().ok())
            {
                args["pages"] = json!(pages);
            }
            if let Some(reference) = flag_value(rest, "--ref") {
                args["ref"] = json!(reference);
            }
            "browser_scroll"
        }
        "wait" => {
            let text = positionals.first().ok_or("wait needs text to wait for")?;
            args["text"] = json!(text);
            if let Some(timeout) =
                flag_value(rest, "--timeout").and_then(|value| value.parse::<u64>().ok())
            {
                args["timeout_ms"] = json!(timeout);
            }
            "browser_wait"
        }
        "text" => {
            if let Some(limit) =
                flag_value(rest, "--max-chars").and_then(|value| value.parse::<u64>().ok())
            {
                args["max_chars"] = json!(limit);
            }
            "browser_text"
        }
        "screenshot" => "browser_screenshot",
        "webmcp-list" => "browser_webmcp_list",
        "webmcp-call" => {
            let name = positionals
                .first()
                .ok_or("webmcp-call needs a page tool name")?;
            args["name"] = json!(name);
            if let Some(raw) = flag_value(rest, "--arguments") {
                let parsed: Value = serde_json::from_str(raw)
                    .map_err(|_| "webmcp-call --arguments must be a JSON object")?;
                if !parsed.is_object() {
                    return Err("webmcp-call --arguments must be a JSON object".into());
                }
                args["arguments"] = parsed;
            }
            if rest.iter().any(|arg| arg == "--confirm") {
                args["confirm"] = json!(true);
            }
            if let Some(timeout) =
                flag_value(rest, "--timeout").and_then(|value| value.parse::<u64>().ok())
            {
                args["timeout_ms"] = json!(timeout);
            }
            "browser_webmcp_call"
        }
        "computer-status" => "computer_status",
        "computer-windows" => "computer_windows",
        "computer-observe" => {
            let (window, pid, bundle) = window_positionals(&positionals)?;
            args["windowId"] = json!(window);
            args["pid"] = json!(pid);
            args["bundleId"] = json!(bundle);
            if rest.iter().any(|arg| arg == "--no-capture") {
                args["capture"] = json!(false);
            }
            "computer_observe"
        }
        "computer-act" => {
            validate_computer_act_flags(rest)?;
            let action = positionals.first().ok_or("computer-act needs an action")?;
            let (window, pid, bundle) = window_positionals(&positionals[1..])?;
            args["action"] = json!(action);
            args["windowId"] = json!(window);
            args["pid"] = json!(pid);
            args["bundleId"] = json!(bundle);
            for (flag, field) in [
                ("--x", "x"),
                ("--y", "y"),
                ("--element", "elementId"),
                ("--dx", "deltaX"),
                ("--dy", "deltaY"),
            ] {
                if let Some(raw) = flag_value(rest, flag) {
                    let value: i64 = raw
                        .parse()
                        .map_err(|_| format!("{flag} needs a whole number"))?;
                    args[field] = json!(value);
                }
            }
            for (flag, field) in [("--text", "text"), ("--key", "key")] {
                if let Some(raw) = flag_value(rest, flag) {
                    args[field] = json!(raw);
                }
            }
            for (flag, pair) in [("--from", ("fromX", "fromY")), ("--to", ("toX", "toY"))] {
                if let Some(raw) = flag_value(rest, flag) {
                    let (x, y) = pair_value(raw).ok_or_else(|| format!("{flag} needs x,y"))?;
                    args[pair.0] = json!(x);
                    args[pair.1] = json!(y);
                }
            }
            let foreground = rest.iter().any(|arg| arg == "--foreground");
            if let Some(delivery) = flag_value(rest, "--delivery") {
                if !matches!(delivery, "foreground" | "background") {
                    return Err("--delivery must be foreground or background".into());
                }
                if foreground {
                    return Err("--delivery and --foreground conflict".into());
                }
                args["delivery"] = json!(delivery);
            } else if foreground {
                args["delivery"] = json!("foreground");
            }
            if rest.iter().any(|arg| arg == "--no-verify") {
                args["verify"] = json!(false);
            }
            "computer_act"
        }
        "computer-kill" => "computer_kill",
        "computer-release" => "computer_release",
        other => return Err(format!("Unknown browser command: {other}")),
    };
    if let Some(pane) = flag_value(rest, "--pane") {
        args["pane"] = json!(pane);
    }
    Ok((tool.to_string(), args))
}

/// Flags carry the value that follows them, so that value is never mistaken
/// for a positional argument.
const VALUE_FLAGS: [&str; 20] = [
    "--pane",
    "--pages",
    "--max-chars",
    "--timeout",
    "--ref",
    "--arguments",
    "--x",
    "--y",
    "--element",
    "--dx",
    "--dy",
    "--text",
    "--key",
    "--from",
    "--to",
    "--window",
    "--pid",
    "--bundle",
    "--delivery",
    "--action",
];

/// `windowId pid bundleId`, in that order, from the positionals that follow a
/// Computer subcommand.
fn window_positionals(rest: &[&String]) -> Result<(u64, i32, String), String> {
    let window: u64 = rest
        .first()
        .ok_or("this command needs a window id")?
        .parse()
        .map_err(|_| "the window id must be a whole number")?;
    let pid: i32 = rest
        .get(1)
        .ok_or("this command needs a pid")?
        .parse()
        .map_err(|_| "the pid must be a whole number")?;
    let bundle = rest
        .get(2)
        .ok_or("this command needs a bundle id")?
        .to_string();
    Ok((window, pid, bundle))
}

/// `x,y`, for a drag's endpoints.
fn pair_value(raw: &str) -> Option<(i32, i32)> {
    let (x, y) = raw.split_once(',')?;
    Some((x.trim().parse().ok()?, y.trim().parse().ok()?))
}

fn flag_value<'a>(rest: &'a [String], name: &str) -> Option<&'a str> {
    rest.iter()
        .position(|arg| arg == name)
        .and_then(|index| rest.get(index + 1))
        .map(String::as_str)
}

fn validate_computer_act_flags(rest: &[String]) -> Result<(), String> {
    const VALUE_FLAGS: [&str; 11] = [
        "--pane",
        "--x",
        "--y",
        "--element",
        "--dx",
        "--dy",
        "--text",
        "--key",
        "--from",
        "--to",
        "--delivery",
    ];
    const SWITCH_FLAGS: [&str; 2] = ["--foreground", "--no-verify"];
    let mut seen = Vec::new();
    let mut index = 0;
    while index < rest.len() {
        let flag = rest[index].as_str();
        if !flag.starts_with("--") {
            index += 1;
            continue;
        }
        if !VALUE_FLAGS.contains(&flag) && !SWITCH_FLAGS.contains(&flag) {
            return Err(format!("Unknown flag for computer-act: {flag}"));
        }
        if seen.contains(&flag) {
            return Err(format!("Duplicate flag for computer-act: {flag}"));
        }
        seen.push(flag);
        if VALUE_FLAGS.contains(&flag) {
            if rest.get(index + 1).is_none() {
                return Err(format!("{flag} needs a value"));
            }
            index += 2;
        } else {
            index += 1;
        }
    }
    Ok(())
}

fn positionals(rest: &[String]) -> Vec<&String> {
    let mut values = Vec::new();
    let mut skip_value = false;
    for arg in rest {
        if skip_value {
            skip_value = false;
            continue;
        }
        if arg.starts_with("--") {
            skip_value = VALUE_FLAGS.contains(&arg.as_str());
            continue;
        }
        values.push(arg);
    }
    values
}

fn main() -> ExitCode {
    let argv: Vec<String> = std::env::args().skip(1).collect();
    let session = match session_from_environment() {
        Ok(session) => session,
        Err(message) => {
            eprintln!("{message}");
            return ExitCode::FAILURE;
        }
    };
    if argv.first().map(String::as_str) == Some("mcp") {
        return serve_mcp(&session);
    }
    match parse_cli(&argv) {
        Ok((tool, args)) => match call_tool(&session, &tool, args) {
            Ok(value) => {
                println!("{value}");
                ExitCode::SUCCESS
            }
            Err(message) => {
                eprintln!("{message}");
                ExitCode::FAILURE
            }
        },
        Err(message) => {
            eprintln!("{message}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn argv(raw: &[&str]) -> Vec<String> {
        raw.iter().map(|value| value.to_string()).collect()
    }

    #[test]
    fn cli_mirrors_the_mcp_names() {
        let (tool, args) = parse_cli(&argv(&["navigate", "http://localhost:3000"])).unwrap();
        assert_eq!(tool, "browser_navigate");
        assert_eq!(args["url"], "http://localhost:3000");
    }

    #[test]
    fn type_takes_a_ref_text_and_submit_flag() {
        let (tool, args) = parse_cli(&argv(&["type", "e3", "hello world", "--submit"])).unwrap();
        assert_eq!(tool, "browser_type");
        assert_eq!(args["ref"], "e3");
        assert_eq!(args["text"], "hello world");
        assert_eq!(args["submit"], true);
    }

    #[test]
    fn a_pane_can_be_named_anywhere() {
        let (_, args) = parse_cli(&argv(&["snapshot", "--pane", "pane-2"])).unwrap();
        assert_eq!(args["pane"], "pane-2");
    }

    #[test]
    fn wait_accepts_a_timeout() {
        let (tool, args) = parse_cli(&argv(&["wait", "Saved", "--timeout", "9000"])).unwrap();
        assert_eq!(tool, "browser_wait");
        assert_eq!(args["timeout_ms"], 9000);
    }

    #[test]
    fn a_missing_argument_names_what_is_missing() {
        assert_eq!(
            parse_cli(&argv(&["click"])).unwrap_err(),
            "click needs a ref such as e12"
        );
        assert_eq!(
            parse_cli(&argv(&["type", "e1"])).unwrap_err(),
            "type needs the text to enter"
        );
        assert!(parse_cli(&argv(&["dance"]))
            .unwrap_err()
            .contains("Unknown"));
    }

    #[test]
    fn history_verbs_need_no_arguments() {
        for (verb, tool) in [
            ("back", "browser_back"),
            ("forward", "browser_forward"),
            ("reload", "browser_reload"),
        ] {
            let (parsed, args) = parse_cli(&argv(&[verb])).unwrap();
            assert_eq!(parsed, tool);
            assert_eq!(args, json!({}));
        }
    }

    #[test]
    fn hover_takes_a_ref() {
        let (tool, args) = parse_cli(&argv(&["hover", "e12"])).unwrap();
        assert_eq!(tool, "browser_hover");
        assert_eq!(args["ref"], "e12");
    }

    #[test]
    fn scroll_takes_a_direction_pages_or_a_ref() {
        let (tool, args) = parse_cli(&argv(&["scroll", "up", "--pages", "2"])).unwrap();
        assert_eq!(tool, "browser_scroll");
        assert_eq!(args["direction"], "up");
        assert_eq!(args["pages"], 2.0);

        let (tool, args) = parse_cli(&argv(&["scroll", "--ref", "e9"])).unwrap();
        assert_eq!(tool, "browser_scroll");
        assert_eq!(args["ref"], "e9");

        assert_eq!(
            parse_cli(&argv(&["scroll", "sideways"])).unwrap_err(),
            "scroll direction must be up, down, top or bottom"
        );
    }

    #[test]
    fn text_takes_an_optional_character_limit() {
        let (tool, args) = parse_cli(&argv(&["text", "--max-chars", "5000"])).unwrap();
        assert_eq!(tool, "browser_text");
        assert_eq!(args["max_chars"], 5000);

        let (tool, args) = parse_cli(&argv(&["text"])).unwrap();
        assert_eq!(tool, "browser_text");
        assert!(args.get("max_chars").is_none());
    }

    #[test]
    fn webmcp_call_takes_a_name_arguments_and_a_confirm_flag() {
        let (tool, args) = parse_cli(&argv(&[
            "webmcp-call",
            "lookup",
            "--arguments",
            r#"{"q":"invoices"}"#,
            "--confirm",
        ]))
        .unwrap();
        assert_eq!(tool, "browser_webmcp_call");
        assert_eq!(args["name"], "lookup");
        assert_eq!(args["arguments"]["q"], "invoices");
        assert_eq!(args["confirm"], true);

        let (tool, args) = parse_cli(&argv(&["webmcp-list"])).unwrap();
        assert_eq!(tool, "browser_webmcp_list");
        assert_eq!(args, json!({}));

        assert_eq!(
            parse_cli(&argv(&["webmcp-call", "lookup", "--arguments", "[1]"])).unwrap_err(),
            "webmcp-call --arguments must be a JSON object"
        );
        assert_eq!(
            parse_cli(&argv(&["webmcp-call", "--arguments", r#"{"q":1}"#])).unwrap_err(),
            "webmcp-call needs a page tool name"
        );
    }

    #[test]
    fn every_documented_tool_is_advertised() {
        let names: Vec<String> = tools()
            .iter()
            .filter_map(|tool| tool["name"].as_str().map(str::to_string))
            .collect();
        for expected in [
            "browser_status",
            "browser_navigate",
            "browser_back",
            "browser_forward",
            "browser_reload",
            "browser_snapshot",
            "browser_click",
            "browser_hover",
            "browser_type",
            "browser_press",
            "browser_select",
            "browser_scroll",
            "browser_wait",
            "browser_text",
            "browser_screenshot",
            "browser_webmcp_list",
            "browser_webmcp_call",
        ] {
            assert!(names.iter().any(|name| name == expected), "{expected}");
        }
    }

    #[test]
    fn every_computer_tool_is_advertised_and_parsed() {
        let names: Vec<String> = tools()
            .iter()
            .filter_map(|tool| tool["name"].as_str().map(str::to_string))
            .collect();
        for expected in [
            "computer_status",
            "computer_windows",
            "computer_observe",
            "computer_act",
            "computer_kill",
            "computer_release",
        ] {
            assert!(names.iter().any(|name| name == expected), "{expected}");
        }

        for (verb, expected) in [
            ("computer-status", "computer_status"),
            ("computer-windows", "computer_windows"),
            ("computer-kill", "computer_kill"),
            ("computer-release", "computer_release"),
        ] {
            let (tool, args) = parse_cli(&argv(&[verb])).unwrap();
            assert_eq!(tool, expected);
            assert_eq!(args, json!({}));
        }
        let (tool, args) = parse_cli(&argv(&[
            "computer-observe",
            "42",
            "900",
            "com.example.notes",
            "--no-capture",
        ]))
        .unwrap();
        assert_eq!(tool, "computer_observe");
        assert_eq!(args["windowId"], 42);
        assert_eq!(args["pid"], 900);
        assert_eq!(args["bundleId"], "com.example.notes");
        assert_eq!(args["capture"], false);

        let (tool, args) = parse_cli(&argv(&[
            "computer-act",
            "click",
            "42",
            "900",
            "com.example.notes",
            "--element",
            "7",
            "--no-verify",
        ]))
        .unwrap();
        assert_eq!(tool, "computer_act");
        assert_eq!(args["action"], "click");
        assert_eq!(args["elementId"], 7);
        assert_eq!(args["verify"], false);
    }

    #[test]
    fn computer_act_delivery_is_explicit_and_unknown_flags_fail() {
        let base = ["computer-act", "click", "42", "900", "com.example.notes"];
        for (flag, expected) in [("--delivery", "foreground"), ("--foreground", "foreground")] {
            let mut command = base.to_vec();
            if flag == "--delivery" {
                command.extend([flag, expected]);
            } else {
                command.push(flag);
            }
            let (_, args) = parse_cli(&argv(&command)).unwrap();
            assert_eq!(args["delivery"], expected);
        }
        let (_, args) = parse_cli(&argv(&[
            "computer-act",
            "click",
            "42",
            "900",
            "com.example.notes",
            "--delivery",
            "background",
        ]))
        .unwrap();
        assert_eq!(args["delivery"], "background");

        assert!(parse_cli(&argv(&[
            "computer-act",
            "click",
            "42",
            "900",
            "com.example.notes",
            "--delivery",
            "sideways",
        ]))
        .unwrap_err()
        .contains("delivery"));
        assert!(parse_cli(&argv(&[
            "computer-act",
            "click",
            "42",
            "900",
            "com.example.notes",
            "--unknown",
        ]))
        .unwrap_err()
        .contains("Unknown flag"));
        assert!(parse_cli(&argv(&[
            "computer-act",
            "click",
            "42",
            "900",
            "com.example.notes",
            "--delivery",
        ]))
        .unwrap_err()
        .contains("needs a value"));
        assert!(parse_cli(&argv(&[
            "computer-act",
            "click",
            "42",
            "900",
            "com.example.notes",
            "--delivery",
            "background",
            "--foreground",
        ]))
        .unwrap_err()
        .contains("conflict"));
    }

    #[test]
    fn every_tool_declares_an_object_schema() {
        for tool in tools() {
            assert_eq!(tool["inputSchema"]["type"], "object");
        }
    }

    fn rendezvous(label: &str, body: &str) -> std::path::PathBuf {
        let root = std::env::temp_dir().join(format!("vibegrid-{label}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join("browser-bridge.json");
        std::fs::write(&path, body).unwrap();
        path
    }

    #[test]
    fn the_rendezvous_file_resolves_this_sessions_token() {
        let path = rendezvous(
            "rendezvous",
            r#"{"endpoint":"http://127.0.0.1:54321","sessions":{"session-a":"token-a"}}"#,
        );

        let session = resolve_session(
            None,
            None,
            Some(path.to_string_lossy().into_owned()),
            Some("session-a".into()),
        )
        .unwrap();

        assert_eq!(session.endpoint, "http://127.0.0.1:54321");
        assert_eq!(session.token, "token-a");
        assert_eq!(session.session, "session-a");
        std::fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn inherited_environment_values_win_over_the_rendezvous_file() {
        let path = rendezvous(
            "rendezvous",
            r#"{"endpoint":"http://127.0.0.1:1","sessions":{"session-a":"stale"}}"#,
        );

        let session = resolve_session(
            Some("http://127.0.0.1:2".into()),
            Some("fresh".into()),
            Some(path.to_string_lossy().into_owned()),
            Some("session-a".into()),
        )
        .unwrap();

        assert_eq!(session.endpoint, "http://127.0.0.1:2");
        assert_eq!(session.token, "fresh");
        std::fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_session_missing_from_the_rendezvous_is_named() {
        let path = rendezvous(
            "rendezvous",
            r#"{"endpoint":"http://127.0.0.1:54321","sessions":{"session-a":"token-a"}}"#,
        );

        let error = resolve_session(
            None,
            None,
            Some(path.to_string_lossy().into_owned()),
            Some("session-b".into()),
        )
        .unwrap_err();

        assert!(error.contains("session-b"), "{error}");
        assert!(error.contains("browser"), "{error}");
        std::fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_missing_rendezvous_file_reads_as_the_bridge_not_running() {
        let error = resolve_session(
            None,
            None,
            Some("/nonexistent/vibegrid/browser-bridge.json".into()),
            Some("session-a".into()),
        )
        .unwrap_err();

        assert!(error.contains("not running"), "{error}");
    }
}
