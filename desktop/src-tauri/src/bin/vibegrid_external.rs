//! The outside half of External MCP: one process per MCP client. `pair` reads
//! a one-time code and stores the resulting credential (0600) under the home
//! directory; `mcp` speaks JSON-RPC over stdio and forwards every tool call to
//! the running app's loopback endpoint. The credential never appears in output.

use std::io::{BufRead, Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde_json::{json, Value};
use vibegrid_app_core::browser_vault::files::{read_private, write_private};
use vibegrid_app_core::external::tools_catalog;

const CREDENTIAL_FILE: &str = "external.json";
const DEFAULT_PROTOCOL: &str = "2024-11-05";
const IO_TIMEOUT: Duration = Duration::from_secs(35);

fn main() {
    match run() {
        Ok(()) => {}
        Err(message) => {
            eprintln!("vibegrid-external: {message}");
            std::process::exit(1);
        }
    }
}

fn run() -> Result<(), String> {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    let Some(command) = arguments.first().map(String::as_str) else {
        return Err("missing command (pair or mcp)".into());
    };
    match command {
        "pair" => {
            let code = arguments
                .get(1)
                .filter(|value| !value.starts_with("--"))
                .cloned()
                .ok_or_else(|| "missing pairing code".to_string())?;
            let endpoint_file = flag(&arguments, "--endpoint")
                .ok_or_else(|| "missing --endpoint <file>".to_string())?;
            let home = home_dir(&arguments);
            pair(&code, &PathBuf::from(endpoint_file), &home)
        }
        "mcp" => {
            let home = home_dir(&arguments);
            mcp(&home)
        }
        other => Err(format!("unknown command {other}")),
    }
}

fn flag(arguments: &[String], name: &str) -> Option<String> {
    let index = arguments.iter().position(|value| value == name)?;
    arguments.get(index + 1).cloned()
}

fn home_dir(arguments: &[String]) -> PathBuf {
    if let Some(home) = flag(arguments, "--home") {
        return PathBuf::from(home);
    }
    if let Ok(home) = std::env::var("VIBEGRID_EXTERNAL_HOME") {
        if !home.trim().is_empty() {
            return PathBuf::from(home);
        }
    }
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .unwrap_or_else(|_| ".".to_string());
    Path::new(&home).join(".vibegrid")
}

fn read_file(path: &Path, max: usize) -> Result<Option<Vec<u8>>, String> {
    read_private(path, max)
        .map(|bytes| bytes.map(|bytes| bytes.to_vec()))
        .map_err(|_| format!("{} could not be read.", path.display()))
}

fn endpoint_file(path: &Path) -> Result<Value, String> {
    let bytes = read_file(path, 4096)?.ok_or_else(|| "Open VibeGrid.".to_string())?;
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| "Open VibeGrid.".to_string())?;
    let endpoint = value["endpoint"]
        .as_str()
        .ok_or_else(|| "Open VibeGrid.".to_string())?;
    if !endpoint.starts_with("http://127.0.0.1:") && !endpoint.starts_with("http://localhost:") {
        return Err("Open VibeGrid.".into());
    }
    if value["instance_id"].as_str().unwrap_or("").is_empty() {
        return Err("Open VibeGrid.".into());
    }
    Ok(value)
}

fn address(endpoint: &str) -> Result<String, String> {
    endpoint
        .strip_prefix("http://")
        .filter(|rest| !rest.contains('/'))
        .map(str::to_string)
        .ok_or_else(|| "Open VibeGrid.".to_string())
}

/// The endpoint is loopback HTTP with Content-Length responses, so a tiny
/// client keeps the sidecar free of TLS and proxy dependencies.
fn http(
    address: &str,
    path: &str,
    bearer: Option<&str>,
    body: &Value,
) -> Result<(u16, Value), String> {
    let mut stream = TcpStream::connect(address).map_err(|_| "Open VibeGrid.".to_string())?;
    stream
        .set_read_timeout(Some(IO_TIMEOUT))
        .map_err(|_| "Open VibeGrid.".to_string())?;
    stream
        .set_write_timeout(Some(IO_TIMEOUT))
        .map_err(|_| "Open VibeGrid.".to_string())?;
    let payload = body.to_string();
    let authorization = bearer
        .map(|token| format!("authorization: Bearer {token}\r\n"))
        .unwrap_or_default();
    let head = format!(
        "POST {path} HTTP/1.1\r\nhost: {address}\r\ncontent-type: application/json\r\n{authorization}content-length: {}\r\nconnection: close\r\n\r\n",
        payload.len()
    );
    stream
        .write_all(head.as_bytes())
        .and_then(|_| stream.write_all(payload.as_bytes()))
        .map_err(|_| "VibeGrid did not answer.".to_string())?;
    let mut response = Vec::new();
    stream
        .read_to_end(&mut response)
        .map_err(|_| "VibeGrid did not answer.".to_string())?;
    let split = response
        .windows(4)
        .position(|window| window == b"\r\n\r\n")
        .ok_or_else(|| "VibeGrid did not answer.".to_string())?;
    let head = String::from_utf8_lossy(&response[..split]).into_owned();
    let status: u16 = head
        .split_whitespace()
        .nth(1)
        .and_then(|code| code.parse().ok())
        .ok_or_else(|| "VibeGrid did not answer.".to_string())?;
    let body: Value = serde_json::from_slice(&response[split + 4..])
        .map_err(|_| "VibeGrid did not answer.".to_string())?;
    Ok((status, body))
}

fn pair(code: &str, endpoint_path: &Path, home: &Path) -> Result<(), String> {
    let endpoint = endpoint_file(endpoint_path)?;
    let endpoint_url = endpoint["endpoint"]
        .as_str()
        .unwrap_or_default()
        .to_string();
    let address = address(&endpoint_url)?;
    let (status, answer) = http(&address, "/v1/external/pair", None, &json!({"code": code}))?;
    if status != 200 || answer["ok"].as_bool() != Some(true) {
        return Err(answer["error"]
            .as_str()
            .unwrap_or("Pairing failed.")
            .to_string());
    }
    let record = json!({
        "endpoint_path": endpoint_path.to_string_lossy(),
        "endpoint": endpoint_url,
        "instance_id": endpoint["instance_id"],
        "integration_id": answer["integrationId"],
        "name": answer["name"],
        "credential": answer["credential"],
    });
    write_private(
        home,
        &home.join(CREDENTIAL_FILE),
        record.to_string().as_bytes(),
    )?;
    println!(
        "Paired with VibeGrid as {}.",
        answer["name"].as_str().unwrap_or("an integration")
    );
    Ok(())
}

fn mcp(home: &Path) -> Result<(), String> {
    let stored = read_file(&home.join(CREDENTIAL_FILE), 8192)?.ok_or_else(|| {
        "Run `vibegrid-external pair <CODE> --endpoint <file>` first.".to_string()
    })?;
    let stored: Value =
        serde_json::from_slice(&stored).map_err(|_| "Run the pair command again.".to_string())?;
    let credential = stored["credential"]
        .as_str()
        .ok_or_else(|| "Run the pair command again.".to_string())?
        .to_string();
    let endpoint_path = stored["endpoint_path"]
        .as_str()
        .ok_or_else(|| "Run the pair command again.".to_string())?
        .to_string();
    let configuration = Configuration {
        credential,
        endpoint_path: PathBuf::from(endpoint_path),
    };
    serve(&configuration)
}

struct Configuration {
    credential: String,
    endpoint_path: PathBuf,
}

/// Each call rereads the endpoint file so an app restart (a new port) keeps
/// working; a file whose instance id disagrees with the live endpoint fails
/// closed instead of talking to whatever else claimed the old port.
impl Configuration {
    fn call_host(&self, tool: &str, arguments: &Value) -> Result<Value, String> {
        let endpoint = endpoint_file(&self.endpoint_path)?;
        let endpoint_url = endpoint["endpoint"]
            .as_str()
            .unwrap_or_default()
            .to_string();
        let expected = endpoint["instance_id"].as_str().unwrap_or("").to_string();
        let address = address(&endpoint_url)?;
        let (status, ping) = http(&address, "/v1/external/ping", None, &json!({}))?;
        if status != 200 || ping["instanceId"].as_str() != Some(expected.as_str()) {
            return Err("Open VibeGrid.".into());
        }
        let request_id = arguments
            .get("requestId")
            .and_then(Value::as_str)
            .map(str::to_string)
            .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        let (status, answer) = http(
            &address,
            "/v1/external/call",
            Some(&self.credential),
            &json!({
                "tool": tool,
                "arguments": arguments,
                "requestId": request_id,
            }),
        )?;
        if status == 200 && answer["ok"].as_bool() == Some(true) {
            return Ok(answer["result"].clone());
        }
        Err(answer["error"]
            .as_str()
            .unwrap_or("VibeGrid could not run that.")
            .to_string())
    }
}

impl Configuration {
    fn respond(&self, request: &Value) -> Option<Value> {
        let id = request.get("id").cloned();
        let method = request["method"].as_str().unwrap_or("");
        let answer = match method {
            "initialize" => Ok(json!({
                "protocolVersion": request["params"]["protocolVersion"]
                    .as_str()
                    .unwrap_or(DEFAULT_PROTOCOL),
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "vibegrid", "version": env!("CARGO_PKG_VERSION")},
            })),
            "ping" => Ok(json!({})),
            "tools/list" => Ok(json!({"tools": tools_catalog()})),
            "tools/call" => {
                let name = request["params"]["name"].as_str().unwrap_or("");
                let arguments = request["params"]
                    .get("arguments")
                    .cloned()
                    .unwrap_or_else(|| json!({}));
                match self.call_host(name, &arguments) {
                    Ok(result) => Ok(json!({
                        "content": [{"type": "text", "text": result.to_string()}],
                        "isError": false,
                    })),
                    Err(error) => Ok(json!({
                        "content": [{"type": "text", "text": error}],
                        "isError": true,
                    })),
                }
            }
            _ if id.is_none() => return None,
            _ => Err((-32601, format!("Method not found: {method}"))),
        };
        let id = id?;
        Some(match answer {
            Ok(result) => json!({"jsonrpc": "2.0", "id": id, "result": result}),
            Err((code, message)) => {
                json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}})
            }
        })
    }
}

fn serve(configuration: &Configuration) -> Result<(), String> {
    let stdin = std::io::stdin();
    let mut stdout = std::io::stdout();
    for line in stdin.lock().lines() {
        let line = line.map_err(|_| "The client closed the connection.".to_string())?;
        if line.trim().is_empty() {
            continue;
        }
        let Ok(request) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if let Some(response) = configuration.respond(&request) {
            writeln!(stdout, "{response}")
                .and_then(|_| stdout.flush())
                .map_err(|_| "The client closed the connection.".to_string())?;
        }
    }
    Ok(())
}
