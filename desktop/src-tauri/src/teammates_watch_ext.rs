use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

const MAX_SCRIPT_STDOUT_BYTES: u64 = 65_536;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckScriptOutcome {
    pub wake_agent: bool,
    pub reason: String,
    pub exit_code: Option<i32>,
}

pub fn resolve_watch_script_path(
    workspace_root: &Path,
    script_name: &str,
) -> Result<PathBuf, String> {
    let trimmed = script_name.trim();
    if trimmed.is_empty()
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
    {
        return Err(
            "Check script must be a plain filename inside .vibegrid/watch-scripts".to_string(),
        );
    }
    let scripts_dir = workspace_root.join(".vibegrid").join("watch-scripts");
    let canonical_dir = std::fs::canonicalize(&scripts_dir).map_err(|_| {
        "Watch scripts directory .vibegrid/watch-scripts does not exist".to_string()
    })?;
    let candidate = scripts_dir.join(trimmed);
    let canonical_script = std::fs::canonicalize(&candidate)
        .map_err(|_| format!("Check script '{}' not found", trimmed))?;
    if !canonical_script.starts_with(&canonical_dir) {
        return Err("Check script symlink escapes .vibegrid/watch-scripts".to_string());
    }
    Ok(canonical_script)
}

pub fn parse_check_script_stdout(stdout: &str) -> bool {
    let last_line = stdout
        .lines()
        .rev()
        .map(str::trim)
        .find(|line| !line.is_empty());
    let Some(line) = last_line else {
        return true;
    };
    if let Ok(val) = serde_json::from_str::<serde_json::Value>(line) {
        if let Some(wake) = val.get("wakeAgent").and_then(|v| v.as_bool()) {
            return wake;
        }
    }
    true
}

pub(crate) fn run_watch_script_bounded(
    workspace_cwd: &str,
    script_name: &str,
    watch_id: &str,
    teammate_id: &str,
    timeout: Duration,
) -> Result<CheckScriptOutcome, String> {
    let root = Path::new(workspace_cwd);
    let script_path = resolve_watch_script_path(root, script_name)?;
    let mut child = Command::new(&script_path)
        .current_dir(root)
        .env_clear()
        .env("PATH", std::env::var("PATH").unwrap_or_default())
        .env("HOME", std::env::var("HOME").unwrap_or_default())
        .env("VIBEGRID_WATCH_ID", watch_id)
        .env("VIBEGRID_TEAMMATE_ID", teammate_id)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Failed to spawn check script: {e}"))?;

    let mut stdout_pipe = child.stdout.take();
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(ref mut pipe) = stdout_pipe {
            let _ = pipe.take(MAX_SCRIPT_STDOUT_BYTES).read_to_end(&mut buf);
        }
        let _ = tx.send(buf);
    });

    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) => {
                if started.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Ok(CheckScriptOutcome {
                        wake_agent: true,
                        reason: format!(
                            "Check script timed out after {}s — waking teammate",
                            timeout.as_secs()
                        ),
                        exit_code: None,
                    });
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(err) => return Err(format!("Failed waiting for check script: {err}")),
        }
    };

    let bytes = rx
        .recv_timeout(Duration::from_millis(500))
        .unwrap_or_default();
    let exit_code = status.code();
    if !status.success() {
        return Ok(CheckScriptOutcome {
            wake_agent: true,
            reason: format!("Script exited with code {:?} — waking teammate", exit_code),
            exit_code,
        });
    }
    let stdout = String::from_utf8_lossy(&bytes);
    let wake_agent = parse_check_script_stdout(&stdout);
    Ok(CheckScriptOutcome {
        wake_agent,
        reason: if wake_agent {
            "Check script requested teammate wake".to_string()
        } else {
            "Check script returned wakeAgent=false (0 LLM tokens used)".to_string()
        },
        exit_code,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_path_traversal_and_parses_wake_agent_json() {
        assert!(resolve_watch_script_path(Path::new("/tmp"), "../evil.sh").is_err());
        assert!(resolve_watch_script_path(Path::new("/tmp"), "sub/a.sh").is_err());
        assert!(!parse_check_script_stdout(
            "checking...\n{\"wakeAgent\": false}\n"
        ));
        assert!(parse_check_script_stdout("{\"wakeAgent\": true}"));
        assert!(parse_check_script_stdout("plain text output"));
    }

    #[cfg(unix)]
    #[test]
    fn executes_bounded_watch_script_for_quiet_and_wake_outcomes() {
        use std::os::unix::fs::PermissionsExt;
        let root = std::env::temp_dir().join(format!("vg-watch-ext-test-{}", std::process::id()));
        let scripts = root.join(".vibegrid").join("watch-scripts");
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&scripts).unwrap();

        let quiet_path = scripts.join("quiet.sh");
        std::fs::write(&quiet_path, "#!/bin/sh\necho '{\"wakeAgent\":false}'\n").unwrap();
        std::fs::set_permissions(&quiet_path, std::fs::Permissions::from_mode(0o755)).unwrap();

        let quiet = run_watch_script_bounded(
            &root.to_string_lossy(),
            "quiet.sh",
            "w1",
            "tm-qa",
            Duration::from_secs(5),
        )
        .unwrap();
        assert!(!quiet.wake_agent);
        assert_eq!(quiet.exit_code, Some(0));

        let wake_path = scripts.join("fail.sh");
        std::fs::write(&wake_path, "#!/bin/sh\nexit 2\n").unwrap();
        std::fs::set_permissions(&wake_path, std::fs::Permissions::from_mode(0o755)).unwrap();

        let wake = run_watch_script_bounded(
            &root.to_string_lossy(),
            "fail.sh",
            "w1",
            "tm-qa",
            Duration::from_secs(5),
        )
        .unwrap();
        assert!(wake.wake_agent);
        assert_eq!(wake.exit_code, Some(2));

        let _ = std::fs::remove_dir_all(&root);
    }
}
