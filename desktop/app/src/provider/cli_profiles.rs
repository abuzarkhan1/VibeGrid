//! Stable, shell-neutral command names for provider profiles, and the
//! executables that carry a profile's environment into a VibeGrid terminal.

use crate::provider::Kind;
use std::path::{Path, PathBuf};

/// The account every provider has without a profile; it keeps the plain
/// binary and gets no shim of its own.
pub const DEFAULT_ACCOUNT_ID: &str = "default";

/// One account to give a command: its profile environment and the binary the
/// shim should exec.
pub struct ShimAccount {
    pub provider: Kind,
    pub id: String,
    pub label: String,
    pub alias: Option<String>,
    /// Resolved provider binary, or its bare command name.
    pub binary: String,
    pub profile_dir: PathBuf,
}

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncedShim {
    pub account_id: String,
    pub command: String,
}

/// The app-owned directory holding the profile shim executables.
pub fn shims_dir(root: &Path) -> PathBuf {
    root.join("provider-shims")
}

/// Portable command aliases: shell-neutral, never shadowing a provider binary.
pub fn normalize_alias(value: &str) -> Option<&str> {
    let alias = value.trim();
    let mut bytes = alias.bytes();
    let first = bytes.next()?;
    if !first.is_ascii_alphabetic() {
        return None;
    }
    let rest_ok = alias.len() <= 64
        && alias
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-');
    if !rest_ok || reserved_command(alias) {
        return None;
    }
    Some(alias)
}

fn reserved_command(name: &str) -> bool {
    name == "vibegrid"
        || Kind::ALL
            .iter()
            .any(|kind| kind.id() == name || kind.binary_name() == name)
}

fn slug(value: &str) -> String {
    let mut out = String::new();
    let mut pending_dash = false;
    for ch in value.to_lowercase().chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' {
            out.push(ch);
            pending_dash = false;
        } else if !pending_dash && !out.is_empty() {
            out.push('-');
            pending_dash = true;
        }
    }
    out.trim_matches('-').to_string()
}

/// The instance part of a derived command: the label with the provider's own
/// name stripped, so "Claude Work" becomes `claude-work`, not `claude-claude-work`.
fn profile_suffix(provider: Kind, value: &str) -> Option<String> {
    let mut candidate = slug(value);
    if candidate.is_empty() {
        return None;
    }
    let mut prefixes = vec![
        provider.id().to_lowercase(),
        provider.binary_name().to_lowercase(),
    ];
    prefixes.sort_by_key(|prefix| std::cmp::Reverse(prefix.len()));
    for prefix in prefixes {
        if let Some(stripped) = candidate.strip_prefix(&format!("{prefix}-")) {
            candidate = stripped.to_string();
            break;
        }
    }
    Some(candidate).filter(|suffix| !suffix.is_empty())
}

/// A stable command for one account: the explicit alias when portable, else
/// `<provider-binary>-<label slug>`.
pub fn command_name(provider: Kind, label: &str, id: &str, alias: Option<&str>) -> String {
    if let Some(alias) = alias.and_then(normalize_alias) {
        return alias.to_string();
    }
    let suffix = profile_suffix(provider, label)
        .or_else(|| profile_suffix(provider, id))
        .unwrap_or_else(|| "profile".into());
    let mut command = format!("{}-{suffix}", provider.binary_name());
    command.truncate(64);
    command.trim_end_matches('-').to_string()
}

/// Commands for a whole ordered account list; repeated names gain `-2`, `-3`.
/// The default account is not shimmed.
pub fn assign_commands(accounts: &[ShimAccount]) -> Vec<SyncedShim> {
    let mut used = std::collections::HashSet::new();
    accounts
        .iter()
        .filter(|account| account.id != DEFAULT_ACCOUNT_ID)
        .map(|account| {
            let base = command_name(
                account.provider,
                &account.label,
                &account.id,
                account.alias.as_deref(),
            );
            let mut command = base.clone();
            let mut attempt = 2;
            while !used.insert(command.clone()) {
                command = format!("{base}-{attempt}");
                attempt += 1;
            }
            SyncedShim {
                account_id: account.id.clone(),
                command,
            }
        })
        .collect()
}

fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

/// The directories a profile scopes, and the credentials it clears.
type ProfileEnv = (Vec<(&'static str, String)>, &'static [&'static str]);

/// The profile directories a shim exports, and the credentials it clears so
/// the profile's own login wins over an inherited key.
fn env_entries(provider: Kind, profile_dir: &Path) -> Option<ProfileEnv> {
    let (dirs, cleared) = crate::accounts::profile_env(provider)?;
    Some((
        dirs.iter()
            .map(|name| {
                let dir = crate::accounts::profile_env_dir(provider, name, profile_dir);
                (*name, dir.to_string_lossy().into_owned())
            })
            .collect(),
        cleared,
    ))
}

/// A POSIX shell shim. It carries directories only — never a secret value.
pub fn shim_script(provider: Kind, profile_dir: &Path, binary: &str) -> Result<String, String> {
    let (dirs, cleared) = env_entries(provider, profile_dir)
        .ok_or_else(|| "Provider profiles are not supported for this provider".to_string())?;
    let mut script =
        String::from("#!/bin/sh\n# Generated by VibeGrid. Rewritten whenever accounts change.\n");
    for (name, value) in dirs {
        // A POSIX shell shim must not carry Windows path separators.
        let value = if cfg!(windows) {
            value.replace('\\', "/")
        } else {
            value
        };
        script.push_str(&format!("export {name}={}\n", shell_quote(&value)));
    }
    if !cleared.is_empty() {
        script.push_str(&format!("unset {}\n", cleared.join(" ")));
    }
    script.push_str(&format!("exec {} \"$@\"\n", shell_quote(binary)));
    Ok(script)
}

fn cmd_value(value: &str) -> String {
    // `%` would expand a variable inside a batch file; double it.
    value.replace('%', "%%")
}

/// The Windows equivalent: a `.cmd` file scoped with `setlocal`.
pub fn shim_script_windows(
    provider: Kind,
    profile_dir: &Path,
    binary: &str,
) -> Result<String, String> {
    let (dirs, cleared) = env_entries(provider, profile_dir)
        .ok_or_else(|| "Provider profiles are not supported for this provider".to_string())?;
    let mut script = String::from("@echo off\r\nsetlocal\r\n");
    for (name, value) in dirs {
        script.push_str(&format!("set \"{name}={}\"\r\n", cmd_value(&value)));
    }
    for name in cleared {
        script.push_str(&format!("set \"{name}=\"\r\n"));
    }
    script.push_str(&format!(
        "\"{}\" %*\r\nexit /b %errorlevel%\r\n",
        cmd_value(binary)
    ));
    Ok(script)
}

fn shim_file_name(command: &str) -> String {
    if cfg!(windows) {
        format!("{command}.cmd")
    } else {
        command.to_string()
    }
}

fn shim_content(account: &ShimAccount) -> Result<String, String> {
    if cfg!(windows) {
        shim_script_windows(account.provider, &account.profile_dir, &account.binary)
    } else {
        shim_script(account.provider, &account.profile_dir, &account.binary)
    }
}

/// Reconciles the app-owned shim directory with the account list: writes one
/// executable per account and removes anything else it finds there.
pub fn sync_shims(dir: &Path, accounts: &[ShimAccount]) -> Result<Vec<SyncedShim>, String> {
    std::fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    let synced = assign_commands(accounts);
    let mut desired = std::collections::HashMap::new();
    for shim in &synced {
        let account = accounts
            .iter()
            .find(|account| account.id == shim.account_id)
            .expect("assignments come from the same list");
        desired.insert(shim_file_name(&shim.command), shim_content(account)?);
    }
    let entries = std::fs::read_dir(dir).map_err(|error| error.to_string())?;
    for entry in entries.flatten() {
        if entry
            .file_type()
            .map(|kind| kind.is_file())
            .unwrap_or(false)
            && !desired.contains_key(&entry.file_name().to_string_lossy().into_owned())
        {
            std::fs::remove_file(entry.path()).map_err(|error| error.to_string())?;
        }
    }
    for (name, content) in desired {
        let path = dir.join(&name);
        std::fs::write(&path, content).map_err(|error| error.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700))
                .map_err(|error| error.to_string())?;
        }
    }
    Ok(synced)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn account(provider: Kind, id: &str, label: &str) -> ShimAccount {
        ShimAccount {
            provider,
            id: id.into(),
            label: label.into(),
            alias: None,
            binary: provider.binary_name().into(),
            profile_dir: PathBuf::from(format!("/data/provider-accounts/{id}")),
        }
    }

    #[test]
    fn aliases_are_checked_against_the_portable_pattern() {
        assert_eq!(normalize_alias("claude-work"), Some("claude-work"));
        assert_eq!(normalize_alias("  Work_2  "), Some("Work_2"));
        assert_eq!(normalize_alias("9lives"), None);
        assert_eq!(normalize_alias("has space"), None);
        assert_eq!(normalize_alias("has/slash"), None);
        assert_eq!(normalize_alias(""), None);
        assert_eq!(normalize_alias(&"a".repeat(65)), None);
    }

    #[test]
    fn aliases_never_shadow_a_provider_binary() {
        for kind in Kind::ALL {
            assert_eq!(normalize_alias(kind.binary_name()), None);
            assert_eq!(normalize_alias(kind.id()), None);
        }
        assert_eq!(normalize_alias("cursor-agent"), None);
        assert_eq!(normalize_alias("agy"), None);
        assert_eq!(normalize_alias("vibegrid"), None);
    }

    #[test]
    fn derived_commands_strip_the_provider_prefix_and_slug_the_label() {
        assert_eq!(
            command_name(Kind::Claude, "Claude Work", "account-1", None),
            "claude-work"
        );
        assert_eq!(
            command_name(Kind::Codex, "Personal Mac!", "account-2", None),
            "codex-personal-mac"
        );
        assert_eq!(
            command_name(Kind::Cursor, "cursor-agent team", "account-3", None),
            "cursor-agent-team"
        );
        assert_eq!(
            command_name(Kind::OpenCode, "Work  Laptop", "account-4", None),
            "opencode-work-laptop"
        );
    }

    #[test]
    fn a_portable_alias_wins_over_the_derived_name() {
        assert_eq!(
            command_name(Kind::Claude, "Claude Work", "account-1", Some("cw")),
            "cw"
        );
        assert_eq!(
            command_name(Kind::Claude, "Claude Work", "account-1", Some("claude")),
            "claude-work"
        );
    }

    #[test]
    fn an_empty_slug_falls_back_to_the_account_id() {
        assert_eq!(
            command_name(Kind::Claude, "!!!", "account-9f3", None),
            "claude-account-9f3"
        );
        assert_eq!(
            command_name(Kind::Codex, "", "account-9f3", None),
            "codex-account-9f3"
        );
    }

    #[test]
    fn assignments_are_unique_and_skip_the_default_account() {
        let accounts = vec![
            account(Kind::Claude, "default", "Default account"),
            account(Kind::Claude, "a", "Work"),
            account(Kind::Claude, "b", "Work"),
            account(Kind::Codex, "c", "Work"),
        ];
        let synced = assign_commands(&accounts);
        assert_eq!(
            synced
                .iter()
                .map(|shim| (shim.account_id.as_str(), shim.command.as_str()))
                .collect::<Vec<_>>(),
            [
                ("a", "claude-work"),
                ("b", "claude-work-2"),
                ("c", "codex-work"),
            ]
        );
    }

    #[test]
    fn an_explicit_alias_collision_is_suffixed() {
        let mut first = account(Kind::Claude, "a", "Work");
        first.alias = Some("cw".into());
        let mut second = account(Kind::Claude, "b", "Play");
        second.alias = Some("cw".into());
        let synced = assign_commands(&[first, second]);
        assert_eq!(synced[1].command, "cw-2");
    }

    #[test]
    fn unix_shims_export_the_profile_and_exec_the_binary() {
        let script = shim_script(
            Kind::Claude,
            Path::new("/data/Claude Work's"),
            "/opt/homebrew/bin/claude",
        )
        .unwrap();
        assert_eq!(
            script,
            "#!/bin/sh\n\
             # Generated by VibeGrid. Rewritten whenever accounts change.\n\
             export CLAUDE_CONFIG_DIR='/data/Claude Work'\\''s'\n\
             export CLAUDE_SECURESTORAGE_CONFIG_DIR='/data/Claude Work'\\''s'\n\
             unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN CLAUDE_CODE_OAUTH_TOKEN\n\
             exec '/opt/homebrew/bin/claude' \"$@\"\n"
        );
        let codex = shim_script(Kind::Codex, Path::new("/data/codex"), "codex").unwrap();
        assert!(codex.contains("export CODEX_HOME='/data/codex'"));
        assert!(codex.contains("unset OPENAI_API_KEY CODEX_API_KEY CODEX_ACCESS_TOKEN"));
        assert!(codex.contains("exec 'codex' \"$@\""));
        assert!(shim_script(Kind::Devin, Path::new("/data/x"), "devin").is_err());
        let grok = shim_script(Kind::Grok, Path::new("/data/grok"), "grok").unwrap();
        assert!(grok.contains("export GROK_HOME='/data/grok'"));
        assert!(grok.contains("unset XAI_API_KEY GROK_CODE_XAI_API_KEY"));
        let opencode =
            shim_script(Kind::OpenCode, Path::new("/data/opencode"), "opencode").unwrap();
        assert!(opencode.contains("export XDG_DATA_HOME='/data/opencode/data'"));
        assert!(opencode.contains("export XDG_CONFIG_HOME='/data/opencode/config'"));
        assert!(opencode.contains("export XDG_CACHE_HOME='/data/opencode/cache'"));
        assert!(opencode.contains("export XDG_STATE_HOME='/data/opencode/state'"));
        assert!(opencode.contains("unset OPENCODE_AUTH_CONTENT OPENCODE_CONFIG_CONTENT"));
        let kimi = shim_script(Kind::Kimi, Path::new("/data/kimi"), "kimi").unwrap();
        assert!(kimi.contains("export KIMI_CODE_HOME='/data/kimi'"));
        let minimax = shim_script(Kind::Minimax, Path::new("/data/minimax"), "mcode").unwrap();
        assert!(minimax.contains("export MINIMAX_DATA_DIR='/data/minimax'"));
        assert!(minimax.contains("export MAVIS_DATA_DIR='/data/minimax'"));
        assert!(minimax.contains("unset MINIMAX_API_KEY MCODE_PROVIDER_API_KEY"));
    }

    #[test]
    fn windows_shims_set_and_clear_the_same_environment() {
        let script =
            shim_script_windows(Kind::Claude, Path::new(r"C:\data\claude"), "claude.exe").unwrap();
        assert_eq!(
            script,
            "@echo off\r\n\
             setlocal\r\n\
             set \"CLAUDE_CONFIG_DIR=C:\\data\\claude\"\r\n\
             set \"CLAUDE_SECURESTORAGE_CONFIG_DIR=C:\\data\\claude\"\r\n\
             set \"ANTHROPIC_API_KEY=\"\r\n\
             set \"ANTHROPIC_AUTH_TOKEN=\"\r\n\
             set \"CLAUDE_CODE_OAUTH_TOKEN=\"\r\n\
             \"claude.exe\" %*\r\n\
             exit /b %errorlevel%\r\n"
        );
    }

    #[cfg(unix)]
    #[test]
    fn sync_writes_executable_shims_and_drops_stale_ones() {
        use std::os::unix::fs::PermissionsExt;

        let dir = std::env::temp_dir().join(format!("vg-shims-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("claude-old"), "stale").unwrap();

        let mut accounts = vec![account(Kind::Claude, "a", "Work")];
        accounts[0].profile_dir = dir.join("profile-a");
        let synced = sync_shims(&dir, &accounts).unwrap();
        assert_eq!(synced[0].command, "claude-work");
        let mode = std::fs::metadata(dir.join("claude-work"))
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o700);
        assert!(!dir.join("claude-old").exists());
        assert!(!dir.join("claude").exists());

        let again = sync_shims(&dir, &accounts).unwrap();
        assert_eq!(again, synced);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
