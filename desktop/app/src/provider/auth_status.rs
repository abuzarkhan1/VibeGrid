//! Whether a provider CLI holds a signed-in session, asked through its own
//! status command under the account's profile.

use super::Kind;
use crate::{accounts::Profile, process};
use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

/// A status command answers long before this; a hung CLI reads as unknown.
const PROBE_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AuthState {
    Authenticated,
    Unauthenticated,
    Unknown,
}

/// Prompt-free status arguments, for the CLIs that offer one.
pub fn status_args(kind: Kind) -> Option<&'static [&'static str]> {
    match kind {
        Kind::Claude => Some(&["auth", "status", "--json"]),
        Kind::Codex => Some(&["login", "status"]),
        _ => None,
    }
}

/// Read a status command's exit code and output. Claude prints its JSON flag on
/// either exit code; Codex only names a signed-out session, on stderr.
pub fn parse(kind: Kind, code: Option<i32>, stdout: &str, stderr: &str) -> AuthState {
    match kind {
        Kind::Claude => match serde_json::from_str::<serde_json::Value>(stdout.trim()) {
            Ok(value) => match value.get("loggedIn").and_then(|flag| flag.as_bool()) {
                Some(true) => AuthState::Authenticated,
                Some(false) => AuthState::Unauthenticated,
                None => AuthState::Unknown,
            },
            Err(_) => AuthState::Unknown,
        },
        Kind::Codex => match code {
            Some(0) => AuthState::Authenticated,
            Some(_) if stderr.to_ascii_lowercase().contains("not logged in") => {
                AuthState::Unauthenticated
            }
            _ => AuthState::Unknown,
        },
        _ => AuthState::Unknown,
    }
}

/// Ask the provider's own CLI under the account's profile. A spawn failure or
/// timeout reads as unknown, never as signed out.
pub fn probe(kind: Kind, profile: &Profile, binary: &Path) -> AuthState {
    let Some(args) = status_args(kind) else {
        return AuthState::Unknown;
    };
    match capture(kind, profile, binary, args) {
        Ok((code, stdout, stderr)) => parse(kind, code, &stdout, &stderr),
        Err(_) => AuthState::Unknown,
    }
}

pub(super) fn capture(
    kind: Kind,
    profile: &Profile,
    binary: &Path,
    args: &[&str],
) -> Result<(Option<i32>, String, String), String> {
    let mut command = Command::new(binary);
    crate::scm::shell::apply_gui_env(&mut command);
    profile.apply(kind, &mut command)?;
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    process::isolate(&mut command);
    let mut child = command.spawn().map_err(|e| e.to_string())?;
    let _registration = process::register(child.id());
    let _account_process = crate::accounts::track(child.id(), kind, profile);
    let streams: [Box<dyn Read + Send>; 2] = [
        Box::new(child.stdout.take().unwrap()),
        Box::new(child.stderr.take().unwrap()),
    ];
    let readers = streams.map(|stream| {
        let (tx, rx) = mpsc::sync_channel(1);
        let reader = thread::spawn(move || {
            let mut bytes = Vec::new();
            let _ = stream.take(1_048_577).read_to_end(&mut bytes);
            let _ = tx.send(String::from_utf8_lossy(&bytes).into_owned());
        });
        (reader, rx)
    });
    let deadline = Instant::now() + PROBE_TIMEOUT;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Ok(status),
            Ok(None) if Instant::now() >= deadline => {
                break Err("Provider status timed out".to_string());
            }
            Ok(None) => thread::sleep(Duration::from_millis(50)),
            Err(e) => break Err(e.to_string()),
        }
    };
    process::terminate(&mut child);
    let mut output = [String::new(), String::new()];
    for (index, (reader, rx)) in readers.into_iter().enumerate() {
        output[index] = rx.recv_timeout(Duration::from_secs(1)).unwrap_or_default();
        let _ = reader.join();
    }
    let status = status?;
    let [stdout, stderr] = output;
    Ok((status.code(), stdout, stderr))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_prompt_free_status_commands_are_probed() {
        assert_eq!(
            status_args(Kind::Claude),
            Some(["auth", "status", "--json"].as_slice())
        );
        assert_eq!(
            status_args(Kind::Codex),
            Some(["login", "status"].as_slice())
        );
        assert_eq!(status_args(Kind::Cursor), None);
        assert_eq!(status_args(Kind::Devin), None);
        assert_eq!(status_args(Kind::Grok), None);
    }

    #[test]
    fn claude_reports_its_json_login_flag_on_either_exit_code() {
        assert_eq!(
            parse(
                Kind::Claude,
                Some(0),
                r#"{"loggedIn":true,"authMethod":"claudeai"}"#,
                ""
            ),
            AuthState::Authenticated
        );
        assert_eq!(
            parse(Kind::Claude, Some(1), r#"{"loggedIn":false}"#, ""),
            AuthState::Unauthenticated
        );
        assert_eq!(
            parse(Kind::Claude, Some(0), "not json", ""),
            AuthState::Unknown
        );
        assert_eq!(
            parse(Kind::Claude, Some(0), r#"{"loggedIn":"yes"}"#, ""),
            AuthState::Unknown
        );
    }

    #[test]
    fn codex_names_only_its_signed_out_state_and_success_means_signed_in() {
        assert_eq!(
            parse(Kind::Codex, Some(0), "Logged in using ChatGPT", ""),
            AuthState::Authenticated
        );
        assert_eq!(
            parse(Kind::Codex, Some(1), "", "Not logged in"),
            AuthState::Unauthenticated
        );
        assert_eq!(
            parse(Kind::Codex, Some(1), "", "Error: network unavailable"),
            AuthState::Unknown
        );
        assert_eq!(parse(Kind::Codex, None, "", ""), AuthState::Unknown);
        // A provider without a status command stays unknown even on success.
        assert_eq!(parse(Kind::Cursor, Some(0), "", ""), AuthState::Unknown);
    }

    #[cfg(unix)]
    fn fixture(root: &Path, name: &str, body: &str) -> std::path::PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let path = root.join(name);
        std::fs::write(&path, body).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path
    }

    #[cfg(unix)]
    #[test]
    fn the_status_command_runs_inside_the_account_profile() {
        let fixtures = tempfile::tempdir().unwrap();
        let binary = fixture(
            fixtures.path(),
            "provider",
            "#!/bin/sh\nprintf '{\"loggedIn\":true,\"dir\":\"%s\",\"key\":\"%s\"}' \"$CLAUDE_CONFIG_DIR\" \"${ANTHROPIC_API_KEY-unset}\"\n",
        );
        let root = tempfile::tempdir().unwrap();
        let profile = Profile::new("account-work", root.path());
        let (code, stdout, stderr) = capture(
            Kind::Claude,
            &profile,
            &binary,
            status_args(Kind::Claude).unwrap(),
        )
        .unwrap();
        assert_eq!(code, Some(0));
        assert!(stderr.is_empty());
        let dir = profile.directory(Kind::Claude).unwrap().unwrap();
        assert!(stdout.contains(dir.to_str().unwrap()), "{stdout}");
        assert!(stdout.contains("\"key\":\"unset\""), "{stdout}");
    }

    #[cfg(unix)]
    #[test]
    fn probe_maps_the_status_command_into_a_sign_in_state() {
        let fixtures = tempfile::tempdir().unwrap();
        let root = tempfile::tempdir().unwrap();
        let profile = Profile::new("account-work", root.path());
        let signed_in = fixture(
            fixtures.path(),
            "signed-in",
            "#!/bin/sh\nprintf '{\"loggedIn\":true}'\n",
        );
        assert_eq!(
            probe(Kind::Claude, &profile, &signed_in),
            AuthState::Authenticated
        );
        let signed_out = fixture(
            fixtures.path(),
            "signed-out",
            "#!/bin/sh\nprintf 'Not logged in' >&2\nexit 1\n",
        );
        assert_eq!(
            probe(Kind::Codex, &profile, &signed_out),
            AuthState::Unauthenticated
        );
        assert_eq!(
            probe(Kind::Claude, &profile, &root.path().join("missing")),
            AuthState::Unknown
        );
    }
}
