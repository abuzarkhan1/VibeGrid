//! Workspace hook configuration storage and shell command runner.
//!
//! The workspace owns a small JSON file at `.vibegrid/hooks.json`. VibeGrid
//! never runs hooks that the user did not configure, and the settings layer
//! decides whether a workspace file is trusted and whether hooks are enabled.
//! This module only validates/stores the file and executes one command with a
//! bounded timeout, environment, and stdin payload.
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::io::{Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

pub const CONFIG_DIR: &str = ".vibegrid";
pub const CONFIG_FILE: &str = "hooks.json";
pub const DEFAULT_TIMEOUT_MS: u64 = 5_000;
pub const MIN_TIMEOUT_MS: u64 = 50;
pub const MAX_TIMEOUT_MS: u64 = 60_000;
pub const MAX_CONFIG_BYTES: usize = 512 * 1024;
pub const MAX_OUTPUT_BYTES: usize = 64 * 1024;

pub const EVENTS: [&str; 5] = [
    "session.start",
    "turn.before",
    "turn.after",
    "tool.request",
    "session.end",
];

fn default_timeout() -> u64 {
    DEFAULT_TIMEOUT_MS
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HookRunRequest {
    pub command: String,
    pub cwd: String,
    #[serde(default = "default_timeout")]
    pub timeout_ms: u64,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    #[serde(default)]
    pub stdin: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HookRunResult {
    pub ok: bool,
    pub exit_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
    pub duration_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

impl HookRunResult {
    fn failure(error: impl Into<String>, duration_ms: u64) -> Self {
        Self {
            ok: false,
            exit_code: None,
            stdout: String::new(),
            stderr: String::new(),
            timed_out: false,
            duration_ms,
            error: Some(error.into()),
        }
    }
}

/// Absolute path of a workspace's hook config file.
pub fn config_path(cwd: &Path) -> std::path::PathBuf {
    cwd.join(CONFIG_DIR).join(CONFIG_FILE)
}

fn workspace_dir(cwd: &str) -> Result<&Path, String> {
    let trimmed = cwd.trim();
    if trimmed.is_empty() {
        return Err("Workspace folder is required".into());
    }
    let path = Path::new(trimmed);
    if !path.is_absolute() {
        return Err("Workspace folder must be an absolute path".into());
    }
    if !path.exists() {
        return Err(format!("Workspace folder does not exist: {trimmed}"));
    }
    if !path.is_dir() {
        return Err(format!("Workspace folder is not a directory: {trimmed}"));
    }
    Ok(path)
}

/// Read the raw workspace hook config, or `None` when the file does not exist.
pub fn load_config(cwd: &str) -> Result<Option<String>, String> {
    let dir = workspace_dir(cwd)?;
    let path = config_path(dir);
    if !path.exists() {
        return Ok(None);
    }
    let metadata = std::fs::metadata(&path)
        .map_err(|error| format!("Could not read hook config metadata: {error}"))?;
    if !metadata.is_file() {
        return Err("Hook config path is not a file".into());
    }
    if metadata.len() > MAX_CONFIG_BYTES as u64 {
        return Err(format!(
            "Hook config is larger than {} KB",
            MAX_CONFIG_BYTES / 1024
        ));
    }
    std::fs::read_to_string(&path)
        .map(Some)
        .map_err(|error| format!("Could not read hook config: {error}"))
}

/// Validate and atomically write the workspace hook config.
pub fn save_config(cwd: &str, raw: &str) -> Result<(), String> {
    if raw.len() > MAX_CONFIG_BYTES {
        return Err(format!(
            "Hook config is larger than {} KB",
            MAX_CONFIG_BYTES / 1024
        ));
    }
    let value = validate_config_json(raw)?;
    let dir = workspace_dir(cwd)?;
    let folder = dir.join(CONFIG_DIR);
    std::fs::create_dir_all(&folder)
        .map_err(|error| format!("Could not create hook config folder: {error}"))?;
    let path = config_path(dir);
    let stamp = std::process::id();
    let temp = folder.join(format!(".{CONFIG_FILE}.tmp-{stamp}"));
    let body = serde_json::to_string_pretty(&value)
        .map_err(|error| format!("Could not serialize hook config: {error}"))?;
    std::fs::write(&temp, format!("{body}\n"))
        .map_err(|error| format!("Could not write hook config: {error}"))?;
    std::fs::rename(&temp, &path)
        .map_err(|error| format!("Could not replace hook config: {error}"))
}

/// Schema check shared by the config writer and the settings tests.
pub fn validate_config_json(raw: &str) -> Result<serde_json::Value, String> {
    let value: serde_json::Value = serde_json::from_str(raw)
        .map_err(|error| format!("Hook config is not valid JSON: {error}"))?;
    validate_config(&value)?;
    Ok(value)
}

pub fn validate_config(value: &serde_json::Value) -> Result<(), String> {
    let Some(object) = value.as_object() else {
        return Err("Hook config must be a JSON object".into());
    };
    match object.get("version") {
        Some(version) if version.as_u64() == Some(1) => {}
        Some(_) => return Err("Hook config version must be 1".into()),
        None => return Err("Hook config is missing \"version\": 1".into()),
    }
    let Some(hooks) = object.get("hooks").and_then(|value| value.as_array()) else {
        return Err("Hook config must contain a \"hooks\" array".into());
    };
    let mut ids = HashSet::new();
    for (index, hook) in hooks.iter().enumerate() {
        let Some(hook) = hook.as_object() else {
            return Err(format!("hooks[{index}] must be an object"));
        };
        let id = hook
            .get("id")
            .and_then(|value| value.as_str())
            .map(str::trim)
            .filter(|id| !id.is_empty())
            .ok_or_else(|| format!("hooks[{index}].id must be a non-empty string"))?;
        if id.len() > 100 {
            return Err(format!("hooks[{index}].id is too long"));
        }
        if !ids.insert(id.to_owned()) {
            return Err(format!("Duplicate hook id: {id}"));
        }
        let event = hook
            .get("event")
            .and_then(|value| value.as_str())
            .ok_or_else(|| format!("hooks[{index}].event must be a string"))?;
        if !EVENTS.contains(&event) {
            return Err(format!(
                "hooks[{index}].event must be one of: {}",
                EVENTS.join(", ")
            ));
        }
        let command = hook
            .get("command")
            .and_then(|value| value.as_str())
            .map(str::trim)
            .filter(|command| !command.is_empty())
            .ok_or_else(|| format!("hooks[{index}].command must be a non-empty string"))?;
        if command.len() > 8_000 {
            return Err(format!("hooks[{index}].command is too long"));
        }
        if let Some(mode) = hook.get("mode").and_then(|value| value.as_str()) {
            if mode != "observe" && mode != "gate" {
                return Err(format!(
                    "hooks[{index}].mode must be \"observe\" or \"gate\""
                ));
            }
        }
        if let Some(enabled) = hook.get("enabled") {
            if !enabled.is_boolean() {
                return Err(format!("hooks[{index}].enabled must be a boolean"));
            }
        }
        if let Some(matcher) = hook.get("matcher") {
            if !matcher.is_string() {
                return Err(format!("hooks[{index}].matcher must be a string"));
            }
        }
        if let Some(timeout) = hook.get("timeoutMs") {
            let Some(timeout) = timeout.as_u64() else {
                return Err(format!("hooks[{index}].timeoutMs must be an integer"));
            };
            if !(MIN_TIMEOUT_MS..=MAX_TIMEOUT_MS).contains(&timeout) {
                return Err(format!(
                    "hooks[{index}].timeoutMs must be between {MIN_TIMEOUT_MS} and {MAX_TIMEOUT_MS}"
                ));
            }
        }
    }
    Ok(())
}

/// Run one hook command in `cwd`, feeding the JSON payload on stdin and the
/// matching environment variables. The timeout is clamped to a safe range so a
/// malformed config cannot hang the app indefinitely.
pub fn run_hook(request: &HookRunRequest) -> HookRunResult {
    let started = Instant::now();
    let command = request.command.trim();
    if command.is_empty() {
        return HookRunResult::failure("Hook command is empty", 0);
    }
    let cwd = request.cwd.trim();
    if cwd.is_empty() || !Path::new(cwd).is_absolute() {
        return HookRunResult::failure(
            "Hook working directory must be an absolute path",
            started.elapsed().as_millis() as u64,
        );
    }
    let cwd_path = Path::new(cwd);
    if !cwd_path.is_dir() {
        return HookRunResult::failure(
            format!("Hook working directory does not exist: {cwd}"),
            started.elapsed().as_millis() as u64,
        );
    }
    let timeout_ms = if request.timeout_ms == 0 {
        DEFAULT_TIMEOUT_MS
    } else {
        request.timeout_ms.clamp(MIN_TIMEOUT_MS, MAX_TIMEOUT_MS)
    };

    let mut child = {
        #[cfg(unix)]
        let mut builder = {
            let mut shell = Command::new("sh");
            shell.arg("-c").arg(command);
            shell
        };
        #[cfg(windows)]
        let mut builder = {
            let mut shell = Command::new("cmd");
            shell.arg("/C").arg(command);
            shell
        };
        builder
            .current_dir(cwd_path)
            .envs(&request.env)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        crate::process::configure_child(&mut builder);
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            builder.process_group(0);
        }
        match builder.spawn() {
            Ok(child) => child,
            Err(error) => {
                return HookRunResult::failure(
                    format!("Could not start hook: {error}"),
                    started.elapsed().as_millis() as u64,
                )
            }
        }
    };

    let stdout_reader = child.stdout.take().map(|stdout| {
        thread::spawn(move || {
            let mut reader = stdout;
            read_capped(&mut reader)
        })
    });
    let stderr_reader = child.stderr.take().map(|stderr| {
        thread::spawn(move || {
            let mut reader = stderr;
            read_capped(&mut reader)
        })
    });
    if let Some(mut stdin) = child.stdin.take() {
        let payload = request.stdin.as_bytes().to_vec();
        thread::spawn(move || {
            let _ = stdin.write_all(&payload);
        });
    }

    let deadline = started + Duration::from_millis(timeout_ms);
    let mut timed_out = false;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) => {
                if Instant::now() >= deadline {
                    timed_out = true;
                    crate::process::terminate(&mut child);
                    break None;
                }
                thread::sleep(Duration::from_millis(10));
            }
            Err(_) => {
                crate::process::terminate(&mut child);
                break None;
            }
        }
    };
    let stdout = stdout_reader
        .and_then(|handle| handle.join().ok())
        .unwrap_or_default();
    let stderr = stderr_reader
        .and_then(|handle| handle.join().ok())
        .unwrap_or_default();
    let duration_ms = started.elapsed().as_millis() as u64;
    let exit_code = status.and_then(|status| status.code());
    let ok = !timed_out && exit_code == Some(0);
    HookRunResult {
        ok,
        exit_code,
        stdout: String::from_utf8_lossy(&stdout).into_owned(),
        stderr: String::from_utf8_lossy(&stderr).into_owned(),
        timed_out,
        duration_ms,
        error: if timed_out {
            Some(format!("Hook timed out after {timeout_ms} ms"))
        } else {
            None
        },
    }
}

fn read_capped<R: Read>(reader: &mut R) -> Vec<u8> {
    let mut kept = Vec::new();
    let mut buffer = [0u8; 8192];
    loop {
        match reader.read(&mut buffer) {
            Ok(0) => break,
            Ok(count) => {
                if kept.len() < MAX_OUTPUT_BYTES {
                    let take = count.min(MAX_OUTPUT_BYTES - kept.len());
                    kept.extend_from_slice(&buffer[..take]);
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => break,
        }
    }
    kept
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn workspace() -> tempfile::TempDir {
        tempfile::tempdir().unwrap()
    }

    #[test]
    fn config_path_lives_under_vibegrid_folder() {
        let root = workspace();
        assert_eq!(
            config_path(root.path()),
            root.path().join(".vibegrid").join("hooks.json")
        );
    }

    #[test]
    fn missing_config_returns_none() {
        let root = workspace();
        assert_eq!(load_config(root.path().to_str().unwrap()).unwrap(), None);
    }

    #[test]
    fn saves_and_loads_valid_config() {
        let root = workspace();
        let cwd = root.path().to_str().unwrap();
        let raw = json!({
            "version": 1,
            "hooks": [{
                "id": "lint",
                "event": "turn.after",
                "command": "echo ok",
                "timeoutMs": 2500,
                "mode": "observe",
                "enabled": true
            }]
        })
        .to_string();
        save_config(cwd, &raw).unwrap();
        let loaded = load_config(cwd).unwrap().unwrap();
        let parsed: serde_json::Value = serde_json::from_str(&loaded).unwrap();
        assert_eq!(parsed["hooks"][0]["id"], "lint");
        assert!(config_path(root.path()).is_file());
    }

    #[test]
    fn rejects_malformed_configs() {
        let root = workspace();
        let cwd = root.path().to_str().unwrap();
        for (raw, expected) in [
            ("{", "not valid JSON"),
            ("[]", "JSON object"),
            (r#"{"hooks":[]}"#, "version"),
            (r#"{"version":2,"hooks":[]}"#, "version must be 1"),
            (r#"{"version":1}"#, "hooks"),
            (r#"{"version":1,"hooks":{}}"#, "hooks"),
            (
                r#"{"version":1,"hooks":[{"id":"a","event":"bogus","command":"x"}]}"#,
                "event must be one of",
            ),
            (
                r#"{"version":1,"hooks":[{"id":"a","event":"turn.after","command":""}]}"#,
                "command",
            ),
            (
                r#"{"version":1,"hooks":[{"id":"a","event":"turn.after","command":"x","mode":"block"}]}"#,
                "mode",
            ),
            (
                r#"{"version":1,"hooks":[{"id":"a","event":"turn.after","command":"x","timeoutMs":5}]}"#,
                "timeoutMs",
            ),
            (
                r#"{"version":1,"hooks":[{"id":"a","event":"turn.after","command":"x"},{"id":"a","event":"session.end","command":"y"}]}"#,
                "Duplicate hook id",
            ),
        ] {
            let error = save_config(cwd, raw).unwrap_err();
            assert!(
                error.contains(expected),
                "expected {error:?} to contain {expected:?}"
            );
        }
        assert!(!config_path(root.path()).exists());
    }

    #[test]
    fn rejects_relative_or_missing_workspace() {
        let root = workspace();
        let missing = root.path().join("missing");
        assert!(load_config("relative/path")
            .unwrap_err()
            .contains("absolute"));
        assert!(load_config(missing.to_str().unwrap())
            .unwrap_err()
            .contains("does not exist"));
    }

    #[test]
    fn run_hook_empty_command_fails() {
        let root = workspace();
        let result = run_hook(&HookRunRequest {
            command: "  ".into(),
            cwd: root.path().to_str().unwrap().into(),
            timeout_ms: 1000,
            env: BTreeMap::new(),
            stdin: String::new(),
        });
        assert!(!result.ok);
        assert!(result.error.unwrap().contains("empty"));
    }

    #[test]
    fn run_hook_missing_cwd_fails() {
        let root = workspace();
        let result = run_hook(&HookRunRequest {
            command: "echo hi".into(),
            cwd: root.path().join("nope").to_str().unwrap().into(),
            timeout_ms: 1000,
            env: BTreeMap::new(),
            stdin: String::new(),
        });
        assert!(!result.ok);
        assert!(result.error.unwrap().contains("does not exist"));
    }

    #[cfg(unix)]
    #[test]
    fn run_hook_passes_env_stdin_and_reports_output() {
        let root = workspace();
        let mut env = BTreeMap::new();
        env.insert("VIBEGRID_HOOK_EVENT".into(), "turn.after".into());
        let result = run_hook(&HookRunRequest {
            command: "printf '%s|' \"$VIBEGRID_HOOK_EVENT\"; cat; printf 'err' >&2".into(),
            cwd: root.path().to_str().unwrap().into(),
            timeout_ms: 2000,
            env,
            stdin: "{\"ok\":true}".into(),
        });
        assert!(result.ok, "{result:?}");
        assert_eq!(result.exit_code, Some(0));
        assert_eq!(result.stdout, "turn.after|{\"ok\":true}");
        assert_eq!(result.stderr, "err");
        assert!(!result.timed_out);
        assert!(result.error.is_none());
    }

    #[cfg(unix)]
    #[test]
    fn run_hook_reports_nonzero_exit() {
        let root = workspace();
        let result = run_hook(&HookRunRequest {
            command: "printf 'denied' >&2; exit 2".into(),
            cwd: root.path().to_str().unwrap().into(),
            timeout_ms: 2000,
            env: BTreeMap::new(),
            stdin: String::new(),
        });
        assert!(!result.ok);
        assert_eq!(result.exit_code, Some(2));
        assert_eq!(result.stderr, "denied");
        assert!(!result.timed_out);
        assert!(result.error.is_none());
    }

    #[cfg(unix)]
    #[test]
    fn run_hook_times_out_and_kills_the_child() {
        let root = workspace();
        let result = run_hook(&HookRunRequest {
            command: "sleep 5".into(),
            cwd: root.path().to_str().unwrap().into(),
            timeout_ms: 60,
            env: BTreeMap::new(),
            stdin: String::new(),
        });
        assert!(!result.ok);
        assert!(result.timed_out);
        assert!(result.duration_ms < 2_000, "took {}", result.duration_ms);
        assert!(result.error.unwrap().contains("timed out"));
    }

    #[cfg(unix)]
    #[test]
    fn run_hook_runs_in_the_workspace_directory() {
        let root = workspace();
        let result = run_hook(&HookRunRequest {
            command: "pwd".into(),
            cwd: root.path().to_str().unwrap().into(),
            timeout_ms: 2000,
            env: BTreeMap::new(),
            stdin: String::new(),
        });
        assert!(result.ok, "{result:?}");
        let canonical = root.path().canonicalize().unwrap();
        let printed = result.stdout.trim();
        assert!(
            Path::new(printed) == root.path() || Path::new(printed) == canonical,
            "pwd was {printed:?}"
        );
    }
}
