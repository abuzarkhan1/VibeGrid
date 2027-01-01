use std::collections::HashSet;
use std::fmt;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

const DEFAULT_CLI_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_CLI_OUTPUT_BYTES: u64 = 128 * 1024;
const MIN_RUNTIME_SECRET_LEN: usize = 4;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SecretVaultRef {
    OnePassword {
        vault: String,
        item: String,
        field: String,
    },
    Bitwarden {
        item: String,
        field: String,
    },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum VaultError {
    InvalidHandle,
    CliNotFound(&'static str),
    VaultLocked(&'static str),
    Timeout(&'static str),
    Failed {
        tool: &'static str,
        code: Option<i32>,
    },
}

impl fmt::Display for VaultError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            VaultError::InvalidHandle => write!(
                f,
                "Invalid vault handle; expected op://<vault>/<item>/<field> or bw://<item>/<field>"
            ),
            VaultError::CliNotFound("op") => write!(f, "1Password CLI (`op`) not found on PATH"),
            VaultError::CliNotFound("bw") => write!(f, "Bitwarden CLI (`bw`) not found on PATH"),
            VaultError::CliNotFound(tool) => write!(f, "Vault CLI (`{tool}`) not found on PATH"),
            VaultError::VaultLocked("op") => {
                write!(f, "Vault locked — unlock 1Password CLI and retry")
            }
            VaultError::VaultLocked("bw") => {
                write!(f, "Vault locked — unlock Bitwarden CLI and retry")
            }
            VaultError::VaultLocked(_) => {
                write!(f, "Vault locked — unlock 1Password/Bitwarden CLI and retry")
            }
            VaultError::Timeout(tool) => {
                write!(f, "Vault CLI (`{tool}`) timed out after 10s")
            }
            VaultError::Failed {
                tool,
                code: Some(code),
            } => write!(f, "Vault CLI (`{tool}`) failed with exit code {code}"),
            VaultError::Failed { tool, code: None } => {
                write!(f, "Vault CLI (`{tool}`) failed")
            }
        }
    }
}

impl std::error::Error for VaultError {}

pub trait VaultResolver: Send + Sync {
    fn resolve(&self, handle: &str) -> Result<String, VaultError>;
}

fn runtime_secret_registry() -> &'static Mutex<HashSet<String>> {
    static REGISTRY: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    REGISTRY.get_or_init(|| Mutex::new(HashSet::new()))
}

pub fn register_runtime_secret(secret: &str) {
    let trimmed = secret.trim();
    if trimmed.len() < MIN_RUNTIME_SECRET_LEN {
        return;
    }
    if let Ok(mut set) = runtime_secret_registry().lock() {
        set.insert(trimmed.to_string());
    }
}

pub fn redact_runtime_secrets(input: &str) -> String {
    let mut secrets: Vec<String> = match runtime_secret_registry().lock() {
        Ok(set) if !set.is_empty() => set.iter().cloned().collect(),
        _ => return input.to_string(),
    };
    secrets.sort_by_key(|s| std::cmp::Reverse(s.len()));
    let mut out = input.to_string();
    for secret in &secrets {
        if out.contains(secret.as_str()) {
            out = out.replace(secret.as_str(), "[REDACTED]");
        }
    }
    out
}

#[cfg(test)]
pub(crate) fn is_runtime_secret_registered(secret: &str) -> bool {
    runtime_secret_registry()
        .lock()
        .map(|set| set.contains(secret.trim()))
        .unwrap_or(false)
}

fn valid_handle_segment(seg: &str) -> bool {
    !seg.is_empty() && !seg.starts_with('-') && !seg.chars().any(char::is_control)
}

pub fn parse_secret_vault_ref(handle: &str) -> Option<SecretVaultRef> {
    let trimmed = handle.trim();
    if trimmed.is_empty() || trimmed.chars().any(char::is_control) {
        return None;
    }
    if let Some(rest) = trimmed.strip_prefix("op://") {
        let parts: Vec<&str> = rest.split('/').collect();
        if parts.len() == 3 && parts.iter().all(|p| valid_handle_segment(p)) {
            return Some(SecretVaultRef::OnePassword {
                vault: parts[0].to_string(),
                item: parts[1].to_string(),
                field: parts[2].to_string(),
            });
        }
    }
    if let Some(rest) = trimmed.strip_prefix("bw://") {
        let parts: Vec<&str> = rest.split('/').collect();
        if parts.len() == 2 && parts.iter().all(|p| valid_handle_segment(p)) {
            return Some(SecretVaultRef::Bitwarden {
                item: parts[0].to_string(),
                field: parts[1].to_string(),
            });
        }
    }
    None
}

pub fn resolve_and_register(
    resolver: &dyn VaultResolver,
    handle: &str,
) -> Result<String, VaultError> {
    let parsed = parse_secret_vault_ref(handle).ok_or(VaultError::InvalidHandle)?;
    let tool = match parsed {
        SecretVaultRef::OnePassword { .. } => "op",
        SecretVaultRef::Bitwarden { .. } => "bw",
    };
    let secret = resolver.resolve(handle.trim())?;
    let trimmed = secret.trim().to_string();
    if trimmed.is_empty() {
        return Err(VaultError::Failed { tool, code: None });
    }
    register_runtime_secret(&trimmed);
    Ok(trimmed)
}

fn is_executable_file(path: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

fn find_binary_on_path(binary: &str, search_dirs: Option<&[PathBuf]>) -> Option<PathBuf> {
    let dirs: Vec<PathBuf> = if let Some(explicit) = search_dirs {
        explicit.to_vec()
    } else {
        let mut collected: Vec<PathBuf> = std::env::var_os("PATH")
            .map(|p| std::env::split_paths(&p).collect())
            .unwrap_or_default();
        #[cfg(unix)]
        for standard in ["/opt/homebrew/bin", "/usr/local/bin"] {
            let candidate = PathBuf::from(standard);
            if !collected.contains(&candidate) {
                collected.push(candidate);
            }
        }
        collected
    };

    #[cfg(windows)]
    let candidate_names = [
        binary.to_string(),
        format!("{binary}.exe"),
        format!("{binary}.cmd"),
        format!("{binary}.bat"),
    ];
    #[cfg(not(windows))]
    let candidate_names = [binary.to_string()];

    for dir in dirs {
        for name in &candidate_names {
            let candidate = dir.join(name);
            if is_executable_file(&candidate) {
                return Some(candidate);
            }
        }
    }
    None
}

fn is_locked_stderr(tool: &'static str, stderr: &str) -> bool {
    let lower = stderr.to_ascii_lowercase();
    let common = [
        "locked",
        "not logged in",
        "not signed in",
        "sign in",
        "session expired",
        "unauthorized",
        "authentication required",
    ];
    if common.iter().any(|needle| lower.contains(needle)) {
        return true;
    }
    match tool {
        "op" => lower.contains("op signin") || lower.contains("account is not"),
        "bw" => lower.contains("bw unlock") || lower.contains("bw login"),
        _ => false,
    }
}

fn spawn_bounded_reader<R: Read + Send + 'static>(reader: R) -> thread::JoinHandle<Vec<u8>> {
    thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = reader.take(MAX_CLI_OUTPUT_BYTES).read_to_end(&mut buf);
        buf
    })
}

fn run_cli_with_timeout(
    binary_path: &Path,
    tool: &'static str,
    args: &[&str],
    timeout: Duration,
) -> Result<String, VaultError> {
    let mut cmd = Command::new(binary_path);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    crate::hide_window_console(&mut cmd);

    let mut child = cmd.spawn().map_err(|err| {
        if err.kind() == std::io::ErrorKind::NotFound {
            VaultError::CliNotFound(tool)
        } else {
            VaultError::Failed { tool, code: None }
        }
    })?;

    let stdout_handle = child.stdout.take().map(spawn_bounded_reader);
    let stderr_handle = child.stderr.take().map(spawn_bounded_reader);

    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    // EXTERNAL(OS process): a CLI wrapper that spawned a grandchild
                    // keeps the pipe open after the direct child is killed, so joining
                    // the readers here would block the timeout path until the
                    // grandchild exits. They are detached and finish on their own.
                    drop(stdout_handle);
                    drop(stderr_handle);
                    return Err(VaultError::Timeout(tool));
                }
                thread::sleep(Duration::from_millis(15));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(VaultError::Failed { tool, code: None });
            }
        }
    };

    let stdout_bytes = stdout_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();
    let stderr_bytes = stderr_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();

    if !status.success() {
        let stderr_text = String::from_utf8_lossy(&stderr_bytes);
        if is_locked_stderr(tool, &stderr_text) {
            return Err(VaultError::VaultLocked(tool));
        }
        return Err(VaultError::Failed {
            tool,
            code: status.code(),
        });
    }

    String::from_utf8(stdout_bytes).map_err(|_| VaultError::Failed { tool, code: None })
}

fn extract_bw_item_field(json_raw: &str, field: &str) -> Option<String> {
    let parsed: serde_json::Value = serde_json::from_str(json_raw).ok()?;
    if let Some(fields) = parsed.get("fields").and_then(|v| v.as_array()) {
        for entry in fields {
            let name = entry.get("name").and_then(|v| v.as_str()).unwrap_or("");
            if name == field || name.eq_ignore_ascii_case(field) {
                if let Some(val) = entry.get("value").and_then(|v| v.as_str()) {
                    let clean = val.trim();
                    if !clean.is_empty() {
                        return Some(clean.to_string());
                    }
                }
            }
        }
    }
    let lower = field.to_ascii_lowercase();
    let candidate = match lower.as_str() {
        "password" => parsed
            .get("login")
            .and_then(|l| l.get("password"))
            .and_then(|v| v.as_str()),
        "username" => parsed
            .get("login")
            .and_then(|l| l.get("username"))
            .and_then(|v| v.as_str()),
        "totp" => parsed
            .get("login")
            .and_then(|l| l.get("totp"))
            .and_then(|v| v.as_str()),
        "uri" | "url" => parsed
            .get("login")
            .and_then(|l| l.get("uris"))
            .and_then(|u| u.as_array())
            .and_then(|arr| arr.first())
            .and_then(|u| u.get("uri"))
            .and_then(|v| v.as_str()),
        "notes" => parsed.get("notes").and_then(|v| v.as_str()),
        _ => None,
    };
    candidate
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

pub struct CliVaultResolver {
    timeout: Duration,
    search_dirs: Option<Vec<PathBuf>>,
}

impl Default for CliVaultResolver {
    fn default() -> Self {
        Self::new()
    }
}

impl CliVaultResolver {
    pub fn new() -> Self {
        Self {
            timeout: DEFAULT_CLI_TIMEOUT,
            search_dirs: None,
        }
    }

    #[cfg(test)]
    pub(crate) fn with_test_config(timeout: Duration, search_dirs: Vec<PathBuf>) -> Self {
        Self {
            timeout,
            search_dirs: Some(search_dirs),
        }
    }
}

impl VaultResolver for CliVaultResolver {
    fn resolve(&self, handle: &str) -> Result<String, VaultError> {
        let trimmed_handle = handle.trim();
        let parsed = parse_secret_vault_ref(trimmed_handle).ok_or(VaultError::InvalidHandle)?;
        let secret = match parsed {
            SecretVaultRef::OnePassword { .. } => {
                let binary = find_binary_on_path("op", self.search_dirs.as_deref())
                    .ok_or(VaultError::CliNotFound("op"))?;
                let raw =
                    run_cli_with_timeout(&binary, "op", &["read", trimmed_handle], self.timeout)?;
                let trimmed = raw.trim().to_string();
                if trimmed.is_empty() {
                    return Err(VaultError::Failed {
                        tool: "op",
                        code: Some(0),
                    });
                }
                trimmed
            }
            SecretVaultRef::Bitwarden { item, field } => {
                let binary = find_binary_on_path("bw", self.search_dirs.as_deref())
                    .ok_or(VaultError::CliNotFound("bw"))?;
                if field.eq_ignore_ascii_case("password") {
                    let raw = run_cli_with_timeout(
                        &binary,
                        "bw",
                        &["get", "password", &item],
                        self.timeout,
                    )?;
                    let trimmed = raw.trim().to_string();
                    if trimmed.is_empty() {
                        return Err(VaultError::Failed {
                            tool: "bw",
                            code: Some(0),
                        });
                    }
                    trimmed
                } else {
                    let raw =
                        run_cli_with_timeout(&binary, "bw", &["get", "item", &item], self.timeout)?;
                    extract_bw_item_field(&raw, &field).ok_or(VaultError::Failed {
                        tool: "bw",
                        code: Some(0),
                    })?
                }
            }
        };
        register_runtime_secret(&secret);
        Ok(secret)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_valid_vault_handles_and_rejects_malformed_or_option_injection() {
        assert_eq!(
            parse_secret_vault_ref("op://Engineering/SlackBot/webhook"),
            Some(SecretVaultRef::OnePassword {
                vault: "Engineering".into(),
                item: "SlackBot".into(),
                field: "webhook".into(),
            })
        );
        assert_eq!(
            parse_secret_vault_ref("bw://TelegramToken/secret"),
            Some(SecretVaultRef::Bitwarden {
                item: "TelegramToken".into(),
                field: "secret".into(),
            })
        );
        for bad in [
            "",
            "plain-token",
            "https://hooks.slack.com/services/T/B/X",
            "op://only-two/parts",
            "op://a/b/c/d",
            "bw://only-one",
            "bw://-flag/password",
            "op://Vault/Item/field\ninjected",
        ] {
            assert_eq!(
                parse_secret_vault_ref(bad),
                None,
                "expected reject for {bad}"
            );
        }
    }

    #[cfg(unix)]
    fn write_exec_script(dir: &Path, name: &str, body: &str) {
        use std::os::unix::fs::PermissionsExt;
        let path = dir.join(name);
        std::fs::write(&path, body).unwrap();
        let mut perms = std::fs::metadata(&path).unwrap().permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&path, perms).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn cli_resolver_executes_op_and_bw_without_shell_and_registers_runtime_secret() {
        let tmp = std::env::temp_dir().join(format!("vg-vault-ok-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&tmp).unwrap();

        write_exec_script(
            &tmp,
            "op",
            "#!/bin/sh\nif [ \"$1\" = \"read\" ] && [ \"$2\" = \"op://Team/\\$(echo pwned)/webhook\" ]; then printf 'sk-op-secret-value-42\\n'; exit 0; fi\nexit 1\n",
        );
        write_exec_script(
            &tmp,
            "bw",
            "#!/bin/sh\nif [ \"$1\" = \"get\" ] && [ \"$2\" = \"password\" ]; then printf 'bw-pass-secret-77\\n'; exit 0; fi\nif [ \"$1\" = \"get\" ] && [ \"$2\" = \"item\" ]; then printf '{\"fields\":[{\"name\":\"webhook\",\"value\":\"https://hooks.slack.com/services/T1/B2/bwcustom88\"}]}'; exit 0; fi\nexit 1\n",
        );

        let resolver =
            CliVaultResolver::with_test_config(Duration::from_secs(5), vec![tmp.clone()]);

        let op_secret = resolver.resolve("op://Team/$(echo pwned)/webhook").unwrap();
        assert_eq!(op_secret, "sk-op-secret-value-42");
        assert!(is_runtime_secret_registered("sk-op-secret-value-42"));

        let bw_pass = resolver.resolve("bw://BotItem/password").unwrap();
        assert_eq!(bw_pass, "bw-pass-secret-77");
        assert!(is_runtime_secret_registered("bw-pass-secret-77"));

        let bw_custom = resolver.resolve("bw://SlackItem/webhook").unwrap();
        assert_eq!(
            bw_custom,
            "https://hooks.slack.com/services/T1/B2/bwcustom88"
        );
        assert!(is_runtime_secret_registered(
            "https://hooks.slack.com/services/T1/B2/bwcustom88"
        ));

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[cfg(unix)]
    #[test]
    fn cli_resolver_reports_missing_locked_timeout_and_failure_without_leaking_secret() {
        let empty = std::env::temp_dir().join(format!("vg-vault-empty-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&empty).unwrap();
        let empty_resolver =
            CliVaultResolver::with_test_config(Duration::from_secs(10), vec![empty.clone()]);
        assert_eq!(
            empty_resolver.resolve("op://Team/Item/field"),
            Err(VaultError::CliNotFound("op"))
        );
        assert_eq!(
            empty_resolver.resolve("bw://Item/password"),
            Err(VaultError::CliNotFound("bw"))
        );

        let locked_dir =
            std::env::temp_dir().join(format!("vg-vault-locked-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&locked_dir).unwrap();
        write_exec_script(
            &locked_dir,
            "op",
            "#!/bin/sh\necho 'ERROR: account is locked; please sign in' >&2\nexit 1\n",
        );
        write_exec_script(
            &locked_dir,
            "bw",
            "#!/bin/sh\necho 'Vault is locked.' >&2\nexit 1\n",
        );
        let locked_resolver =
            CliVaultResolver::with_test_config(Duration::from_secs(10), vec![locked_dir.clone()]);
        let op_err = locked_resolver.resolve("op://Team/Item/field").unwrap_err();
        assert_eq!(op_err, VaultError::VaultLocked("op"));
        assert!(op_err.to_string().contains("Vault locked"));
        let bw_err = locked_resolver.resolve("bw://Item/password").unwrap_err();
        assert_eq!(bw_err, VaultError::VaultLocked("bw"));
        assert!(bw_err.to_string().contains("Vault locked"));

        let fail_dir = std::env::temp_dir().join(format!("vg-vault-fail-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&fail_dir).unwrap();
        write_exec_script(
            &fail_dir,
            "op",
            "#!/bin/sh\necho 'raw-stderr-secret-leak-999' >&2\nexit 2\n",
        );
        let fail_resolver =
            CliVaultResolver::with_test_config(Duration::from_secs(10), vec![fail_dir.clone()]);
        let fail_err = fail_resolver.resolve("op://Team/Item/field").unwrap_err();
        assert_eq!(
            fail_err,
            VaultError::Failed {
                tool: "op",
                code: Some(2)
            }
        );
        assert!(!fail_err.to_string().contains("raw-stderr-secret-leak-999"));

        let slow_dir = std::env::temp_dir().join(format!("vg-vault-slow-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&slow_dir).unwrap();
        write_exec_script(&slow_dir, "op", "#!/bin/sh\nsleep 5\n");
        let slow_resolver =
            CliVaultResolver::with_test_config(Duration::from_millis(150), vec![slow_dir.clone()]);
        let started = Instant::now();
        let timeout_err = slow_resolver.resolve("op://Team/Item/field").unwrap_err();
        assert_eq!(timeout_err, VaultError::Timeout("op"));
        assert!(started.elapsed() < Duration::from_secs(2));

        let _ = std::fs::remove_dir_all(&empty);
        let _ = std::fs::remove_dir_all(&locked_dir);
        let _ = std::fs::remove_dir_all(&fail_dir);
        let _ = std::fs::remove_dir_all(&slow_dir);
    }
}
