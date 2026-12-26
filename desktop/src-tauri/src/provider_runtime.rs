use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::Command;
use std::time::Duration;
use tauri::{AppHandle, Manager};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderRuntimeStatus {
    pub provider_id: String,
    pub label: String,
    pub binary: String,
    pub installed: bool,
    pub version: Option<String>,
    pub managed_path: Option<String>,
    pub status: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalModelServer {
    pub id: String,
    pub label: String,
    pub base_url: String,
    pub reachable: bool,
    pub models: Vec<String>,
}

pub fn parse_cli_version(stdout: &str) -> Option<String> {
    let trimmed = stdout.trim();
    if trimmed.is_empty() {
        return None;
    }
    for token in trimmed.split_whitespace() {
        let clean = token
            .trim_start_matches('v')
            .trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '.' && c != '-');
        if clean.chars().next().is_some_and(|c| c.is_ascii_digit()) && clean.contains('.') {
            return Some(clean.to_string());
        }
    }
    Some(
        trimmed
            .lines()
            .next()
            .unwrap_or(trimmed)
            .chars()
            .take(48)
            .collect(),
    )
}

#[allow(dead_code)]
pub fn verify_sha256_hex(bytes: &[u8], expected_hex: &str) -> Result<(), String> {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let actual = format!("{:x}", hasher.finalize());
    if actual.eq_ignore_ascii_case(expected_hex.trim()) {
        Ok(())
    } else {
        Err(format!(
            "SHA-256 checksum mismatch: expected {}, got {}",
            expected_hex.trim(),
            actual
        ))
    }
}

fn managed_runtime_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("failed to resolve app data dir: {e}"))?;
    Ok(base.join("runtimes"))
}

fn probe_cli(binary: &str) -> (bool, Option<String>) {
    match Command::new(binary).arg("--version").output() {
        Ok(out) if out.status.success() => {
            let text = String::from_utf8_lossy(&out.stdout);
            let fallback = String::from_utf8_lossy(&out.stderr);
            let version = parse_cli_version(&text).or_else(|| parse_cli_version(&fallback));
            (true, version)
        }
        _ => (false, None),
    }
}

fn probe_localhost_json(port: u16, path: &str) -> Option<String> {
    let addr: SocketAddr = format!("127.0.0.1:{port}").parse().ok()?;
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(800)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(800)));
    let req = format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
    stream.write_all(req.as_bytes()).ok()?;
    let mut buf = Vec::new();
    let _ = stream.read_to_end(&mut buf);
    let raw = String::from_utf8_lossy(&buf);
    raw.split_once("\r\n\r\n").map(|(_, body)| body.to_string())
}

pub fn parse_ollama_tags(body: &str) -> Vec<String> {
    serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|v| v.get("models")?.as_array().cloned())
        .map(|arr| {
            arr.into_iter()
                .filter_map(|m| m.get("name")?.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default()
}

pub fn parse_openai_models(body: &str) -> Vec<String> {
    serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|v| v.get("data")?.as_array().cloned())
        .map(|arr| {
            arr.into_iter()
                .filter_map(|m| m.get("id")?.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default()
}

#[tauri::command]
pub async fn provider_runtime_probe(app: AppHandle) -> Result<Vec<ProviderRuntimeStatus>, String> {
    let runtime_dir = managed_runtime_dir(&app).ok();
    tauri::async_runtime::spawn_blocking(move || {
        let specs = [
            ("claude", "Claude Code", "claude"),
            ("codex", "OpenAI Codex", "codex"),
            ("gemini", "Gemini CLI", "gemini"),
            ("opencode", "OpenCode", "opencode"),
        ];
        let mut results = Vec::new();
        for (id, label, bin) in specs {
            let managed_candidate = runtime_dir
                .as_ref()
                .map(|d| d.join(bin))
                .filter(|p| p.exists());
            let (installed, version) = if let Some(ref p) = managed_candidate {
                probe_cli(&p.to_string_lossy())
            } else {
                probe_cli(bin)
            };
            results.push(ProviderRuntimeStatus {
                provider_id: id.to_string(),
                label: label.to_string(),
                binary: bin.to_string(),
                installed,
                version,
                managed_path: managed_candidate.map(|p| p.to_string_lossy().into_owned()),
                status: if installed {
                    "ready".to_string()
                } else {
                    "not-installed".to_string()
                },
            });
        }
        results
    })
    .await
    .map_err(|e| format!("Runtime probe failed: {e}"))
}

#[tauri::command]
pub async fn provider_runtime_detect_local_servers() -> Result<Vec<LocalModelServer>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let ollama_body = probe_localhost_json(11434, "/api/tags");
        let lm_studio_body = probe_localhost_json(1234, "/v1/models");
        vec![
            LocalModelServer {
                id: "ollama".to_string(),
                label: "Ollama (localhost:11434)".to_string(),
                base_url: "http://127.0.0.1:11434/v1".to_string(),
                reachable: ollama_body.is_some(),
                models: ollama_body
                    .as_deref()
                    .map(parse_ollama_tags)
                    .unwrap_or_default(),
            },
            LocalModelServer {
                id: "lm-studio".to_string(),
                label: "LM Studio (localhost:1234)".to_string(),
                base_url: "http://127.0.0.1:1234/v1".to_string(),
                reachable: lm_studio_body.is_some(),
                models: lm_studio_body
                    .as_deref()
                    .map(parse_openai_models)
                    .unwrap_or_default(),
            },
        ]
    })
    .await
    .map_err(|e| format!("Local server detection failed: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_cli_versions_and_validates_sha256() {
        assert_eq!(
            parse_cli_version("claude 1.2.4 (build 8)"),
            Some("1.2.4".into())
        );
        assert_eq!(
            parse_cli_version("v0.42.0-beta.1\n"),
            Some("0.42.0-beta.1".into())
        );

        let data = b"vibegrid-runtime-binary";
        let mut hasher = Sha256::new();
        hasher.update(data);
        let good = format!("{:x}", hasher.finalize());
        assert!(verify_sha256_hex(data, &good).is_ok());
        assert!(verify_sha256_hex(data, "deadbeef").is_err());

        let models = parse_ollama_tags(
            r#"{"models":[{"name":"qwen2.5-coder:7b"},{"name":"llama3.2:latest"}]}"#,
        );
        assert_eq!(models, vec!["qwen2.5-coder:7b", "llama3.2:latest"]);
    }
}
