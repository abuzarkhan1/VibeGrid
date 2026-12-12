//! Per-session discovery for harnesses.
//!
//! Two mechanisms, because harnesses differ. An MCP-capable harness is told
//! about the browser server at spawn through its own CLI, writing only inside
//! that session's config directory — never the user's global config. A harness
//! with no MCP client gets a short instruction block in the project's agent
//! notes, which is removed when the session is torn down.
//!
//! Both are best effort. A harness that cannot register anything still has
//! `$VIBEGRID_BIN`, which is the same tool surface over the same token.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

use serde_json::{Value, json};

pub const SERVER_NAME: &str = "vibegrid-browser";
const CLI_TIMEOUT: Duration = Duration::from_secs(15);
const BEGIN: &str = "<!-- vibegrid-browser:begin -->";
const END: &str = "<!-- vibegrid-browser:end -->";

/// Environment the harness's own MCP client must hand to the sidecar. The
/// child inherits it, but a client may spawn the server with a narrower
/// environment, so the config carries it too.
const CARRIED: [&str; 4] = [
    "VIBEGRID_BRIDGE_URL",
    "VIBEGRID_SESSION_ID",
    "VIBEGRID_BRIDGE_TOKEN",
    "VIBEGRID_BIN",
];

/// Providers whose CLI can add a stdio server without editing a file by hand.
pub fn supports_mcp(provider: &str) -> bool {
    matches!(provider, "claude" | "codex")
}

fn env_value(env: &[(String, String)], key: &str) -> Option<String> {
    env.iter()
        .find(|(name, _)| name == key)
        .map(|(_, value)| value.clone())
        .filter(|value| !value.is_empty())
}

/// The per-session config directory this launch was given. Registration only
/// happens here: adding a server to an unoverridden directory would edit the
/// user's global config.
fn config_dir(provider: &str, env: &[(String, String)]) -> Option<PathBuf> {
    let key = match provider {
        "claude" => "CLAUDE_CONFIG_DIR",
        "codex" => "CODEX_HOME",
        _ => return None,
    };
    env_value(env, key).map(PathBuf::from)
}

/// The file each harness already reads as project instructions. Registration
/// falls back to it when there is no session config directory to write into.
pub fn notes_file(provider: &str) -> &'static str {
    match provider {
        "claude" => "CLAUDE.md",
        _ => "AGENTS.md",
    }
}

/// Probes, text children and login shells share a directory and are never
/// closed, so they must not leave a notes block behind.
pub fn ephemeral(session: &str) -> bool {
    session.starts_with("vibegrid-")
}

/// What the harness's MCP client is told to run: this session's sidecar, with
/// this session's token.
pub fn server_config(env: &[(String, String)]) -> Option<Value> {
    let bin = env_value(env, "VIBEGRID_BIN")?;
    let mut carried = serde_json::Map::new();
    for key in CARRIED {
        if let Some(value) = env_value(env, key) {
            carried.insert(key.to_string(), json!(value));
        }
    }
    Some(json!({
        "type": "stdio",
        "command": bin,
        "args": ["mcp"],
        "env": Value::Object(carried),
    }))
}

/// OpenCode v2 keeps one long-lived background service that never sees a
/// spawn-time environment, so it discovers the browser through its project
/// config instead, reread on `opencode reload`. The entry names the rendezvous
/// file rather than this session's bearer token: that file lives in the app's
/// data directory, so the user's project never holds a secret.
pub fn opencode_server_config(bin: &str, rendezvous: &Path, session: &str) -> Value {
    json!({
        "type": "local",
        "command": [bin, "mcp"],
        "environment": {
            "VIBEGRID_RENDEZVOUS": rendezvous.to_string_lossy(),
            "VIBEGRID_SESSION_ID": session,
        },
    })
}

fn read_opencode_config(path: &Path) -> Result<serde_json::Map<String, Value>, String> {
    let existing = std::fs::read_to_string(path).unwrap_or_else(|_| "{}".into());
    match serde_json::from_str::<Value>(&existing) {
        Ok(Value::Object(object)) => Ok(object),
        Ok(_) => Err("opencode.json must hold a JSON object".into()),
        // A file we cannot parse is the user's, not ours to rewrite.
        Err(error) => Err(format!("opencode.json is not valid JSON: {error}")),
    }
}

fn write_opencode_config(path: &Path, document: &Value) -> Result<(), String> {
    let mut text = serde_json::to_string_pretty(document).map_err(|error| error.to_string())?;
    text.push('\n');
    let temporary = path.with_extension("json.tmp");
    std::fs::write(&temporary, text).map_err(|error| error.to_string())?;
    std::fs::rename(&temporary, path).map_err(|error| error.to_string())
}

/// Add this session's server to the project config, keeping everything else
/// byte-for-byte as a value. An entry left by an earlier session is replaced
/// with this session's.
///
/// The same write enables OpenCode v2's experimental todo tool. The task strip
/// above the composer is driven by `todowrite` calls, and v2 leaves that tool
/// off unless `experimental.todo` is true; without it the strip has no data.
pub fn merge_opencode_server(path: &Path, name: &str, entry: Value) -> Result<(), String> {
    let mut document = read_opencode_config(path)?;
    let experimental = document
        .entry("experimental".to_string())
        .or_insert_with(|| json!({}));
    let experimental = experimental
        .as_object_mut()
        .ok_or("opencode.json experimental must hold an object")?;
    experimental.insert("todo".to_string(), json!(true));
    let mcp = document
        .entry("mcp".to_string())
        .or_insert_with(|| json!({}));
    let mcp = mcp
        .as_object_mut()
        .ok_or("opencode.json mcp must hold an object")?;
    let servers = mcp
        .entry("servers".to_string())
        .or_insert_with(|| json!({}));
    let servers = servers
        .as_object_mut()
        .ok_or("opencode.json mcp.servers must hold an object")?;
    servers.insert(name.to_string(), entry);
    write_opencode_config(path, &Value::Object(document))
}

/// Remove the entry only when this session wrote it. A later session in the
/// same project owns the entry then, and this teardown must leave it alone.
/// A config that held nothing else is deleted; one the user already had keeps
/// their content. `delete_created` is true only when VibeGrid created the file
/// and no other live session in this project still needs it.
pub fn remove_opencode_server(
    path: &Path,
    name: &str,
    session: &str,
    delete_created: bool,
) -> Result<(), String> {
    let Ok(existing) = std::fs::read_to_string(path) else {
        return Ok(());
    };
    let Ok(mut document) = serde_json::from_str::<Value>(&existing) else {
        return Ok(());
    };
    let owned = document
        .pointer(&format!(
            "/mcp/servers/{name}/environment/VIBEGRID_SESSION_ID"
        ))
        .and_then(Value::as_str)
        == Some(session);
    if !owned {
        // A shared teardown may run after the session that owned the entry has
        // already removed it. The file is still ours to delete when all that is
        // left is the flag this process added.
        if delete_created && document_is_only_task_list_flag(&document) {
            std::fs::remove_file(path).map_err(|error| error.to_string())?;
        }
        return Ok(());
    }
    let servers_empty = {
        let Some(servers) = document
            .pointer_mut("/mcp/servers")
            .and_then(Value::as_object_mut)
        else {
            return Ok(());
        };
        servers.remove(name);
        servers.is_empty()
    };
    if servers_empty {
        if let Some(mcp) = document.get_mut("mcp").and_then(Value::as_object_mut) {
            mcp.remove("servers");
            if mcp.is_empty() {
                if let Some(top) = document.as_object_mut() {
                    top.remove("mcp");
                }
            }
        }
    }
    if delete_created && document_is_only_task_list_flag(&document) {
        std::fs::remove_file(path).map_err(|error| error.to_string())?;
        return Ok(());
    }
    if document.as_object().is_some_and(|top| top.is_empty()) {
        std::fs::remove_file(path).map_err(|error| error.to_string())?;
        return Ok(());
    }
    write_opencode_config(path, &document)
}

/// A file VibeGrid created holds only the server entry and the experimental
/// todo flag once the entry is removed. Anything else belongs to the user, so
/// keep the file and only undo the entry.
fn document_is_only_task_list_flag(document: &Value) -> bool {
    document.as_object().is_some_and(|top| {
        top.len() == 1
            && top
                .get("experimental")
                .and_then(Value::as_object)
                .is_some_and(|experimental| {
                    experimental.len() == 1 && experimental.get("todo") == Some(&Value::Bool(true))
                })
    })
}

/// The fallback text for a harness with no MCP client. It names the same tools
/// the MCP server advertises, in the CLI form that needs no setup.
pub fn instruction_block(bin: &str) -> String {
    format!(
        "## VibeGrid browser\n\n\
         This session can drive a native browser pane beside the chat. The tools are\n\
         `browser_status`, `browser_navigate`, `browser_back`, `browser_forward`,\n\
         `browser_reload`, `browser_snapshot`, `browser_click`, `browser_hover`,\n\
         `browser_type`, `browser_press`, `browser_select`, `browser_scroll`,\n\
         `browser_wait`, `browser_text` and `browser_screenshot`. There is no MCP\n\
         server in this session, so run them through the sidecar:\n\n\
         ```\n\
         {bin} status\n\
         {bin} navigate http://localhost:3000\n\
         {bin} snapshot\n\
         {bin} back\n\
         {bin} click e12\n\
         {bin} hover e12\n\
         {bin} type e3 \"hello\" --submit\n\
         {bin} scroll down --pages 2\n\
         {bin} text --max-chars 8000\n\
         ```\n\n\
         Snapshot before clicking: a ref from an older snapshot is rejected as\n\
         stale. Every call acts on the browser pane the user has open for this\n\
         session.\n{}\n",
        computer_instruction_block(bin)
    )
}

/// The block an editor gets when the browser is reachable over MCP — a project
/// server entry or the ACP session itself. It steers the agent to these tools
/// and away from the editor's own browser surface, whose `tabs.*` tools report
/// `[browser.disconnected]` inside VibeGrid.
pub fn mcp_instruction_block(bin: &str) -> String {
    format!(
        "## VibeGrid browser\n\n\
         This session drives the VibeGrid browser pane through the `browser_*` MCP\n\
         tools: `browser_status`, `browser_navigate`, `browser_back`,\n\
         `browser_forward`, `browser_reload`, `browser_snapshot`, `browser_click`,\n\
         `browser_hover`, `browser_type`, `browser_press`, `browser_select`,\n\
         `browser_scroll`, `browser_wait`, `browser_text` and `browser_screenshot`.\n\n\
         Prefer these tools over the editor's built-in browser. OpenCode's built-in\n\
         `tabs.*` tools report `[browser.disconnected]` here, because the pane\n\
         belongs to VibeGrid rather than to the editor's desktop app.\n\n\
         If the `browser_*` tools are missing from the tool list, run the same tools\n\
         through the sidecar:\n\n\
         ```\n\
         {bin} status\n\
         {bin} navigate http://localhost:3000\n\
         {bin} snapshot\n\
         ```\n\n\
         Snapshot before clicking: a ref from an older snapshot is rejected as\n\
         stale. Every call acts on the browser pane the user has open for this\n\
         session.\n{}\n",
        computer_instruction_block(bin)
    )
}

/// The Computer Use half of the harness instructions. It rides with the browser
/// block because both are answered by the same sidecar, and it exists so an
/// agent learns the shape of the approval it is about to trigger.
pub fn computer_instruction_block(bin: &str) -> String {
    format!(
        "\n## VibeGrid Computer Use\n\n\
         The `computer_*` tools drive the desktop itself: `computer_status`,\n\
         `computer_windows`, `computer_observe`, `computer_act`, `computer_kill` and\n\
         `computer_release`. Nothing happens without the user answering a native\n\
         dialog: listing windows, reading one window and acting in one are approved\n\
         separately, every approval expires on its own, and the kill switch ends\n\
         them all.\n\n\
         - List windows first and observe the window you mean; never guess an id.\n\
         - Act by `elementId` from `computer_observe` whenever the control appears\n\
           there. Coordinates are for surfaces with no accessibility tree.\n\
         - Leave `delivery` at background. `foreground` raises the window over the\n\
           user's work and is for what they explicitly asked to watch.\n\
         - A receipt says `dispatched`, not verified. Read the verification, and\n\
           treat a window that did not change as a failed step.\n\
         - Ask before typing a credential, and decline the task if it turns into\n\
           reading one.\n\n\
         ```\n\
         {bin} computer-windows\n\
         {bin} computer-observe 42 900 com.example.notes\n\
         {bin} computer-act click 42 900 com.example.notes --element 7\n\
         ```\n"
    )
}

/// OpenCode v2 ships `todowrite` behind `experimental.todo`; enabling the tool
/// is not enough because the model decides whether to call it. This block is
/// the steering half: a short, provider-native list before multi-step work.
pub fn task_list_instruction_block() -> &'static str {
    "## VibeGrid task list\n\n\
     When a request needs more than one step, call `todowrite` before you start\n\
     editing. Write 3-7 short, concrete items, keep exactly one item\n\
     `in_progress`, and mark each item `completed` as soon as it is done. Keep\n\
     the list current for the whole turn. Do not create a list for a single-step\n\
     request.\n"
}

/// Append the block once, keeping whatever the project already said. A block
/// left by an earlier session is rewritten in place, so a project that first
/// got the CLI fallback is upgraded when MCP registration becomes possible.
/// Returns whether this call added the block.
pub fn ensure_block(path: &Path, block: &str) -> Result<bool, String> {
    let existing = std::fs::read_to_string(path).unwrap_or_default();
    if let (Some(start), Some(end)) = (existing.find(BEGIN), existing.find(END)) {
        if end >= start {
            let mut next = String::with_capacity(existing.len() + block.len());
            next.push_str(&existing[..start + BEGIN.len()]);
            if !next.ends_with('\n') {
                next.push('\n');
            }
            next.push_str(block);
            if !next.ends_with('\n') {
                next.push('\n');
            }
            next.push_str(&existing[end..]);
            if next != existing {
                std::fs::write(path, next).map_err(|error| error.to_string())?;
            }
            return Ok(false);
        }
    }
    let mut next = existing;
    // Exactly one newline is added in front of BEGIN and one after END, even
    // when surrounding content already ends in one. Removal strips one of
    // each, so the counts stay recoverable and the original file is restored
    // byte for byte.
    if !next.is_empty() {
        next.push('\n');
    }
    next.push_str(BEGIN);
    next.push('\n');
    next.push_str(block);
    if !next.ends_with('\n') {
        next.push('\n');
    }
    next.push_str(END);
    next.push('\n');
    std::fs::write(path, next).map_err(|error| error.to_string())?;
    Ok(true)
}

/// Remove exactly the block this module wrote, leaving the rest byte for byte.
pub fn remove_block(path: &Path) -> Result<(), String> {
    let Ok(existing) = std::fs::read_to_string(path) else {
        return Ok(());
    };
    let (Some(start), Some(end)) = (existing.find(BEGIN), existing.find(END)) else {
        return Ok(());
    };
    if end < start {
        return Ok(());
    }
    let before = existing[..start]
        .strip_suffix('\n')
        .unwrap_or(&existing[..start]);
    let tail = &existing[end + END.len()..];
    let after = tail.strip_prefix('\n').unwrap_or(tail);
    let mut next = String::with_capacity(before.len() + after.len());
    next.push_str(before);
    next.push_str(after);
    // The block was the only content: leave no empty file behind.
    if next.is_empty() {
        std::fs::remove_file(path).map_err(|error| error.to_string())?;
        return Ok(());
    }
    std::fs::write(path, next).map_err(|error| error.to_string())
}

fn run_with_env(
    binary: &Path,
    args: &[String],
    cwd: &Path,
    env: &[(String, String)],
) -> Result<(), String> {
    let (sender, receiver) = std::sync::mpsc::channel();
    let mut command = Command::new(binary);
    command
        .args(args)
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for (key, value) in env {
        command.env(key, value);
    }
    // A wedged CLI must not hold the spawn path open.
    std::thread::spawn(move || {
        let outcome = command
            .output()
            .map(|output| output.status.success())
            .map_err(|error| error.to_string());
        let _ = sender.send(outcome);
    });
    match receiver.recv_timeout(CLI_TIMEOUT) {
        Ok(Ok(true)) => Ok(()),
        Ok(Ok(false)) => Err(format!("{} rejected {SERVER_NAME}", binary.display())),
        Ok(Err(error)) => Err(error),
        Err(_) => Err("registering the browser server timed out".into()),
    }
}

/// Point a harness at this session's browser, or tell it how to reach one.
pub fn register(
    host: &super::BrowserHost,
    session: &str,
    provider: &str,
    cwd: &Path,
    env: &[(String, String)],
) -> Result<(), String> {
    if ephemeral(session) {
        return Ok(());
    }
    if supports_mcp(provider) {
        // A session config directory only exists for a non-default account.
        // Without one there is nothing safe to edit — adding the server to a
        // shared directory would change the user's global config — so the
        // fallback below applies to the default account too.
        if config_dir(provider, env).is_some() {
            if let Some(config) = server_config(env) {
                // An earlier session sharing this account directory left an
                // entry whose env carries a revoked token; replace it so the
                // harness's client spawns with this session's values.
                if let Ok((binary, args)) =
                    crate::harness::mcp_remove_args(provider, SERVER_NAME, None)
                {
                    let _ = run_with_env(&binary, &args, cwd, env);
                }
                let (binary, args) =
                    crate::harness::mcp_add_args(provider, "user", SERVER_NAME, &config, None)?;
                return run_with_env(&binary, &args, cwd, env);
            }
        }
    }

    let Some(bin) = env_value(env, "VIBEGRID_BIN") else {
        return Ok(());
    };
    if provider == "opencode" {
        if let Some(rendezvous) = env_value(env, "VIBEGRID_RENDEZVOUS") {
            let config = cwd.join("opencode.json");
            let created = !config.exists();
            let entry = opencode_server_config(&bin, Path::new(&rendezvous), session);
            if merge_opencode_server(&config, SERVER_NAME, entry).is_ok() {
                if let Ok(mut configs) = host.configs.lock() {
                    configs.insert(
                        session.to_string(),
                        super::ProjectConfig {
                            path: config,
                            created,
                        },
                    );
                }
                let notes = cwd.join(notes_file(provider));
                let block = format!(
                    "{}\n{}",
                    mcp_instruction_block(&bin),
                    task_list_instruction_block()
                );
                if ensure_block(&notes, &block)? {
                    if let Ok(mut files) = host.instructions.lock() {
                        files.insert(session.to_string(), notes);
                    }
                }
                return Ok(());
            }
            // A config we cannot merge is the user's; leave it untouched and
            // fall through to the CLI block below.
        }
    }
    let block = if matches!(provider, "cursor" | "antigravity") {
        mcp_instruction_block(&bin)
    } else {
        instruction_block(&bin)
    };
    let path = cwd.join(notes_file(provider));
    if ensure_block(&path, &block)? {
        if let Ok(mut files) = host.instructions.lock() {
            files.insert(session.to_string(), path);
        }
    }
    Ok(())
}

/// Undo whatever [`register`] wrote for this session.
pub fn remove_instructions(host: &super::BrowserHost, session: &str) {
    let written = host
        .instructions
        .lock()
        .ok()
        .and_then(|mut files| files.remove(session));
    if let Some(path) = written {
        let _ = remove_block(&path);
    }
}

/// Quitting can leave sessions that were never torn down through the normal
/// stop path, so exit clears every block this process added.
pub fn remove_all_instructions(host: &super::BrowserHost) {
    let written = host
        .instructions
        .lock()
        .map(|mut files| std::mem::take(&mut *files))
        .unwrap_or_default();
    for path in written.into_values() {
        let _ = remove_block(&path);
    }
}

/// Undo the project server [`register`] added for this session.
pub fn remove_config(host: &super::BrowserHost, session: &str) {
    let written = host.configs.lock().ok().and_then(|mut configs| {
        let config = configs.remove(session)?;
        // Another live session in the same project keeps the config and the
        // experimental todo flag alive; the last one out cleans up. A file this
        // process created stays VibeGrid's to delete, so the remaining session
        // inherits that duty rather than leaving an orphan behind.
        let mut shared = false;
        for other in configs
            .values_mut()
            .filter(|other| other.path == config.path)
        {
            other.created |= config.created;
            shared = true;
        }
        Some((config, shared))
    });
    if let Some((config, shared)) = written {
        let _ = remove_opencode_server(
            &config.path,
            SERVER_NAME,
            session,
            config.created && !shared,
        );
    }
}

/// The exit counterpart of [`remove_config`].
pub fn remove_all_configs(host: &super::BrowserHost) {
    let mut written = host
        .configs
        .lock()
        .map(|mut configs| std::mem::take(&mut *configs))
        .unwrap_or_default();
    let sessions: Vec<String> = written.keys().cloned().collect();
    for session in sessions {
        let Some(config) = written.remove(&session) else {
            continue;
        };
        // Teardown order is arbitrary; hand the created flag to whichever
        // session sharing this project is still queued so the file is removed
        // exactly once, by the last one out.
        for other in written
            .values_mut()
            .filter(|other| other.path == config.path)
        {
            other.created |= config.created;
        }
        let _ = remove_opencode_server(&config.path, SERVER_NAME, &session, config.created);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
        pairs
            .iter()
            .map(|(key, value)| (key.to_string(), value.to_string()))
            .collect()
    }

    fn full_env() -> Vec<(String, String)> {
        env(&[
            (
                "VIBEGRID_BIN",
                "/Applications/VibeGrid.app/Contents/MacOS/vibegrid-bridge",
            ),
            ("VIBEGRID_BRIDGE_URL", "http://127.0.0.1:54321"),
            ("VIBEGRID_SESSION_ID", "session-a"),
            ("VIBEGRID_BRIDGE_TOKEN", "token-a"),
            ("CLAUDE_CONFIG_DIR", "/tmp/session-a/.claude"),
        ])
    }

    #[test]
    fn the_server_config_runs_this_sessions_sidecar_with_this_sessions_token() {
        let config = server_config(&full_env()).unwrap();
        assert_eq!(
            config["command"],
            "/Applications/VibeGrid.app/Contents/MacOS/vibegrid-bridge"
        );
        assert_eq!(config["args"], json!(["mcp"]));
        assert_eq!(config["env"]["VIBEGRID_SESSION_ID"], "session-a");
        assert_eq!(config["env"]["VIBEGRID_BRIDGE_TOKEN"], "token-a");
        assert_eq!(
            config["env"]["VIBEGRID_BRIDGE_URL"],
            "http://127.0.0.1:54321"
        );
    }

    #[test]
    fn nothing_is_registered_without_a_sidecar_or_a_session_directory() {
        assert!(server_config(&env(&[("VIBEGRID_SESSION_ID", "session-a")])).is_none());
        assert!(config_dir("claude", &env(&[])).is_none());
        assert!(config_dir("codex", &env(&[])).is_none());
        assert!(config_dir("cursor", &full_env()).is_none());
        assert_eq!(
            config_dir("claude", &full_env()).unwrap(),
            PathBuf::from("/tmp/session-a/.claude")
        );
    }

    #[test]
    fn only_the_harnesses_with_a_stdio_client_are_registered() {
        assert!(supports_mcp("claude"));
        assert!(supports_mcp("codex"));
        assert!(!supports_mcp("cursor"));
        assert!(!supports_mcp("opencode"));
        assert!(!supports_mcp(""));
    }

    #[test]
    fn the_instruction_block_names_the_cli_form_of_every_tool() {
        let block = instruction_block("/opt/vibegrid-bridge");
        for verb in [
            "status", "navigate", "snapshot", "click", "type", "back", "hover", "scroll", "text",
        ] {
            assert!(
                block.contains(&format!("/opt/vibegrid-bridge {verb}")),
                "the fallback block is missing {verb}"
            );
        }
        for name in [
            "browser_back",
            "browser_forward",
            "browser_reload",
            "browser_hover",
            "browser_scroll",
            "browser_text",
            "browser_screenshot",
        ] {
            assert!(block.contains(name), "the fallback block is missing {name}");
        }
    }

    #[test]
    fn the_block_names_the_computer_family_and_its_cli_forms() {
        // One sidecar serves both capabilities, so a harness that reads this
        // block learns that Computer Use exists and how to ask for it — and
        // the CLI names must match the parser the sidecar actually accepts.
        let block = instruction_block("/opt/vibegrid-bridge");
        for name in [
            "computer_status",
            "computer_windows",
            "computer_observe",
            "computer_act",
            "computer_kill",
            "computer_release",
        ] {
            assert!(block.contains(name), "the block is missing {name}");
        }
        for verb in ["computer-windows", "computer-observe", "computer-act"] {
            assert!(
                block.contains(&format!("/opt/vibegrid-bridge {verb}")),
                "the block is missing the {verb} form"
            );
        }
        // The MCP block carries the same section, since a registering harness
        // needs the same steering.
        assert!(mcp_instruction_block("vibegrid-bridge").contains("computer_act"));
    }

    #[test]
    fn the_block_is_added_once_and_removed_cleanly() {
        let root = std::env::temp_dir().join(format!("vibegrid-notes-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let notes = root.join("AGENTS.md");
        std::fs::write(&notes, "# Project rules\n\nBe careful.\n").unwrap();

        let block = instruction_block("vibegrid-bridge");
        assert!(ensure_block(&notes, &block).unwrap());
        // A second spawn of the same session must not duplicate it.
        assert!(!ensure_block(&notes, &block).unwrap());

        let written = std::fs::read_to_string(&notes).unwrap();
        assert!(written.starts_with("# Project rules"));
        assert_eq!(written.matches(BEGIN).count(), 1);

        remove_block(&notes).unwrap();
        assert_eq!(
            std::fs::read_to_string(&notes).unwrap(),
            "# Project rules\n\nBe careful.\n"
        );

        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_notes_file_the_block_created_is_removed_with_it() {
        let root = std::env::temp_dir().join(format!("vibegrid-notes-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let notes = root.join("AGENTS.md");

        ensure_block(&notes, &instruction_block("vibegrid-bridge")).unwrap();
        remove_block(&notes).unwrap();

        assert!(!notes.exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn removal_restores_a_notes_file_that_did_not_end_with_a_newline() {
        let root = std::env::temp_dir().join(format!("vibegrid-notes-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let notes = root.join("AGENTS.md");
        let original = "# Rules\n\nLast line without a newline";
        std::fs::write(&notes, original).unwrap();

        ensure_block(&notes, &instruction_block("vibegrid-bridge")).unwrap();
        remove_block(&notes).unwrap();

        assert_eq!(std::fs::read_to_string(&notes).unwrap(), original);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn removal_keeps_blank_lines_the_notes_file_ended_with() {
        let root = std::env::temp_dir().join(format!("vibegrid-notes-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let notes = root.join("AGENTS.md");
        let original = "# Rules\n\n\n";
        std::fs::write(&notes, original).unwrap();

        ensure_block(&notes, &instruction_block("vibegrid-bridge")).unwrap();
        remove_block(&notes).unwrap();

        assert_eq!(std::fs::read_to_string(&notes).unwrap(), original);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn removal_keeps_text_appended_after_the_block() {
        let root = std::env::temp_dir().join(format!("vibegrid-notes-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let notes = root.join("AGENTS.md");
        std::fs::write(&notes, "# Rules\n").unwrap();
        ensure_block(&notes, &instruction_block("vibegrid-bridge")).unwrap();
        let mut written = std::fs::read_to_string(&notes).unwrap();
        written.push_str("Written after the block.\n");
        std::fs::write(&notes, written).unwrap();

        remove_block(&notes).unwrap();

        assert_eq!(
            std::fs::read_to_string(&notes).unwrap(),
            "# Rules\nWritten after the block.\n"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn each_provider_gets_its_native_notes_file() {
        assert_eq!(notes_file("claude"), "CLAUDE.md");
        assert_eq!(notes_file("codex"), "AGENTS.md");
        assert_eq!(notes_file("cursor"), "AGENTS.md");
        assert_eq!(notes_file("opencode"), "AGENTS.md");
    }

    #[test]
    fn a_default_account_falls_back_to_the_projects_notes_file() {
        let root = std::env::temp_dir().join(format!("vibegrid-notes-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let host = crate::browser::BrowserHost::default();
        // No CLAUDE_CONFIG_DIR: the default account has no session directory
        // to register into, and the user's global config is off limits.
        let env = env(&[("VIBEGRID_BIN", "/opt/vibegrid-bridge")]);

        register(&host, "session-a", "claude", &root, &env).unwrap();

        let notes = std::fs::read_to_string(root.join("CLAUDE.md")).unwrap();
        assert!(notes.contains(BEGIN));
        assert!(notes.contains("/opt/vibegrid-bridge status"));
        assert_eq!(host.instructions.lock().unwrap().len(), 1);

        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn ephemeral_children_are_never_registered() {
        let root = std::env::temp_dir().join(format!("vibegrid-notes-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let host = crate::browser::BrowserHost::default();
        let env = env(&[("VIBEGRID_BIN", "/opt/vibegrid-bridge")]);

        // Probes and text children share a cwd and never get closed, so a
        // notes block here would outlive them.
        register(&host, "vibegrid-cursor-probe", "cursor", &root, &env).unwrap();

        assert!(!root.join("AGENTS.md").exists());
        assert!(host.instructions.lock().unwrap().is_empty());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn only_ids_outside_the_ephemeral_prefix_count_as_sessions() {
        assert!(ephemeral("vibegrid-text"));
        assert!(ephemeral("vibegrid-claude-text"));
        assert!(ephemeral("vibegrid-cursor-catalog-probe"));
        assert!(!ephemeral("5f1c0f0e-2a3b-4c5d-8e7f-90a1b2c3d4e5"));
        assert!(!ephemeral("session-a"));
    }

    #[test]
    fn quitting_removes_every_block_registration_wrote() {
        let root = std::env::temp_dir().join(format!("vibegrid-notes-{}", uuid::Uuid::new_v4()));
        let host = crate::browser::BrowserHost::default();
        let claude = root.join("one/CLAUDE.md");
        let agents = root.join("two/AGENTS.md");
        std::fs::create_dir_all(claude.parent().unwrap()).unwrap();
        std::fs::create_dir_all(agents.parent().unwrap()).unwrap();
        ensure_block(&claude, &instruction_block("vibegrid-bridge")).unwrap();
        ensure_block(&agents, &instruction_block("vibegrid-bridge")).unwrap();
        {
            let mut files = host.instructions.lock().unwrap();
            files.insert("session-a".to_string(), claude.clone());
            files.insert("session-b".to_string(), agents.clone());
        }

        remove_all_instructions(&host);

        assert!(!claude.exists());
        assert!(!agents.exists());
        assert!(host.instructions.lock().unwrap().is_empty());
        std::fs::remove_dir_all(root).unwrap();
    }

    fn scratch(label: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("vibegrid-{label}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    fn opencode_env(rendezvous: &Path, session: &str) -> Vec<(String, String)> {
        env(&[
            (
                "VIBEGRID_BIN",
                "/Applications/VibeGrid.app/Contents/MacOS/vibegrid-bridge",
            ),
            ("VIBEGRID_RENDEZVOUS", rendezvous.to_str().unwrap()),
            ("VIBEGRID_SESSION_ID", session),
            ("VIBEGRID_BRIDGE_URL", "http://127.0.0.1:54321"),
            ("VIBEGRID_BRIDGE_TOKEN", "token-a"),
        ])
    }

    fn parse(path: &Path) -> Value {
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    #[test]
    fn the_opencode_entry_carries_the_rendezvous_not_a_token() {
        let config = opencode_server_config(
            "/Applications/VibeGrid.app/Contents/MacOS/vibegrid-bridge",
            Path::new("/tmp/app-data/browser-bridge.json"),
            "session-a",
        );
        assert_eq!(config["type"], "local");
        assert_eq!(
            config["command"],
            json!([
                "/Applications/VibeGrid.app/Contents/MacOS/vibegrid-bridge",
                "mcp"
            ])
        );
        assert_eq!(
            config["environment"]["VIBEGRID_RENDEZVOUS"],
            "/tmp/app-data/browser-bridge.json"
        );
        assert_eq!(config["environment"]["VIBEGRID_SESSION_ID"], "session-a");
        // The project file belongs to the user and outlives this app run; the
        // bearer token is resolved from the rendezvous file instead.
        assert!(config["environment"].get("VIBEGRID_BRIDGE_TOKEN").is_none());
        assert!(config["environment"].get("VIBEGRID_BRIDGE_URL").is_none());
    }

    #[test]
    fn merging_the_opencode_entry_keeps_the_projects_other_settings() {
        let root = scratch("opencode");
        let file = root.join("opencode.json");
        std::fs::write(
            &file,
            r#"{"$schema":"https://opencode.ai/config.json","theme":"dark","mcp":{"servers":{"docs":{"type":"local","command":["docs-mcp"]}}}}"#,
        )
        .unwrap();
        let entry = opencode_server_config(
            "/opt/vibegrid-bridge",
            Path::new("/tmp/rv.json"),
            "session-a",
        );

        merge_opencode_server(&file, SERVER_NAME, entry).unwrap();

        let written = parse(&file);
        assert_eq!(written["theme"], "dark");
        assert_eq!(written["$schema"], "https://opencode.ai/config.json");
        assert_eq!(written["experimental"]["todo"], true);
        assert_eq!(
            written["mcp"]["servers"]["docs"]["command"],
            json!(["docs-mcp"])
        );
        assert_eq!(written["mcp"]["servers"][SERVER_NAME]["type"], "local");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn removing_the_opencode_entry_restores_a_file_it_did_not_create() {
        let root = scratch("opencode");
        let file = root.join("opencode.json");
        std::fs::write(&file, r#"{"theme":"dark"}"#).unwrap();
        let entry = opencode_server_config(
            "/opt/vibegrid-bridge",
            Path::new("/tmp/rv.json"),
            "session-a",
        );
        merge_opencode_server(&file, SERVER_NAME, entry).unwrap();

        remove_opencode_server(&file, SERVER_NAME, "session-a", false).unwrap();

        assert_eq!(
            parse(&file),
            json!({ "theme": "dark", "experimental": { "todo": true } })
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn an_opencode_file_the_registration_created_is_removed_with_its_entry() {
        let root = scratch("opencode");
        let file = root.join("opencode.json");
        let entry = opencode_server_config(
            "/opt/vibegrid-bridge",
            Path::new("/tmp/rv.json"),
            "session-a",
        );
        merge_opencode_server(&file, SERVER_NAME, entry).unwrap();
        assert!(file.exists());

        remove_opencode_server(&file, SERVER_NAME, "session-a", true).unwrap();

        assert!(!file.exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_later_sessions_entry_is_not_removed_by_an_earlier_teardown() {
        let root = scratch("opencode");
        let file = root.join("opencode.json");
        let rendezvous = Path::new("/tmp/rv.json");
        merge_opencode_server(
            &file,
            SERVER_NAME,
            opencode_server_config("/opt/vibegrid-bridge", rendezvous, "session-a"),
        )
        .unwrap();
        merge_opencode_server(
            &file,
            SERVER_NAME,
            opencode_server_config("/opt/vibegrid-bridge", rendezvous, "session-b"),
        )
        .unwrap();

        remove_opencode_server(&file, SERVER_NAME, "session-a", false).unwrap();

        assert_eq!(
            parse(&file)["mcp"]["servers"][SERVER_NAME]["environment"]["VIBEGRID_SESSION_ID"],
            "session-b"
        );
        remove_opencode_server(&file, SERVER_NAME, "session-b", true).unwrap();
        assert!(!file.exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn the_last_session_out_removes_a_config_the_first_one_created() {
        let root = scratch("opencode");
        let host = crate::browser::BrowserHost::default();
        let rendezvous = root.join("browser-bridge.json");
        let file = root.join("opencode.json");
        register(
            &host,
            "session-a",
            "opencode",
            &root,
            &opencode_env(&rendezvous, "session-a"),
        )
        .unwrap();
        register(
            &host,
            "session-b",
            "opencode",
            &root,
            &opencode_env(&rendezvous, "session-b"),
        )
        .unwrap();
        assert!(file.exists());

        remove_config(&host, "session-a");
        assert!(file.exists(), "the live session still needs the config");

        remove_config(&host, "session-b");
        assert!(!file.exists(), "the last session out removes the file");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn quitting_removes_a_created_config_shared_by_two_sessions() {
        let root = scratch("opencode");
        let host = crate::browser::BrowserHost::default();
        let rendezvous = root.join("browser-bridge.json");
        let file = root.join("opencode.json");
        register(
            &host,
            "session-a",
            "opencode",
            &root,
            &opencode_env(&rendezvous, "session-a"),
        )
        .unwrap();
        register(
            &host,
            "session-b",
            "opencode",
            &root,
            &opencode_env(&rendezvous, "session-b"),
        )
        .unwrap();
        assert!(file.exists());

        remove_all_configs(&host);

        assert!(!file.exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_project_file_that_is_not_json_is_left_untouched() {
        let root = scratch("opencode");
        let file = root.join("opencode.json");
        let original = "{ // comments are not JSON\n";
        std::fs::write(&file, original).unwrap();

        let entry = opencode_server_config(
            "/opt/vibegrid-bridge",
            Path::new("/tmp/rv.json"),
            "session-a",
        );

        assert!(merge_opencode_server(&file, SERVER_NAME, entry).is_err());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), original);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn registering_opencode_writes_the_server_and_a_steering_block() {
        let root = scratch("opencode");
        let host = crate::browser::BrowserHost::default();
        let rendezvous = root.join("browser-bridge.json");

        register(
            &host,
            "session-a",
            "opencode",
            &root,
            &opencode_env(&rendezvous, "session-a"),
        )
        .unwrap();

        let config = parse(&root.join("opencode.json"));
        assert_eq!(config["mcp"]["servers"][SERVER_NAME]["type"], "local");
        assert_eq!(config["experimental"]["todo"], true);
        assert_eq!(
            host.configs
                .lock()
                .unwrap()
                .get("session-a")
                .map(|config| &config.path),
            Some(&root.join("opencode.json"))
        );

        let notes = std::fs::read_to_string(root.join("AGENTS.md")).unwrap();
        assert!(notes.contains("browser_status"));
        assert!(notes.contains("tabs."));
        assert!(notes.contains("todowrite"));
        assert_eq!(notes.matches(BEGIN).count(), 1);
        assert!(!notes.contains("There is no MCP"));

        // Neither project file may carry this session's bearer token.
        for file in ["opencode.json", "AGENTS.md"] {
            let text = std::fs::read_to_string(root.join(file)).unwrap();
            assert!(!text.contains("token-a"), "{file} leaked the token");
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn opencode_without_a_rendezvous_falls_back_to_the_cli_block() {
        let root = scratch("opencode");
        let host = crate::browser::BrowserHost::default();
        // No rendezvous: a project file could not reach this bridge, so only
        // the inherited-environment instructions apply.
        let env = env(&[
            ("VIBEGRID_BIN", "/opt/vibegrid-bridge"),
            ("VIBEGRID_BRIDGE_URL", "http://127.0.0.1:54321"),
            ("VIBEGRID_SESSION_ID", "session-a"),
            ("VIBEGRID_BRIDGE_TOKEN", "token-a"),
        ]);

        register(&host, "session-a", "opencode", &root, &env).unwrap();

        assert!(!root.join("opencode.json").exists());
        let notes = std::fs::read_to_string(root.join("AGENTS.md")).unwrap();
        assert!(notes.contains("There is no MCP"));
        assert!(notes.contains("/opt/vibegrid-bridge status"));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_fallback_block_is_upgraded_when_mcp_registration_becomes_possible() {
        let root = scratch("opencode");
        let host = crate::browser::BrowserHost::default();
        let cli_env = env(&[("VIBEGRID_BIN", "/opt/vibegrid-bridge")]);
        register(&host, "session-cli", "opencode", &root, &cli_env).unwrap();
        assert!(
            std::fs::read_to_string(root.join("AGENTS.md"))
                .unwrap()
                .contains("There is no MCP")
        );

        let rendezvous = root.join("browser-bridge.json");
        register(
            &host,
            "session-a",
            "opencode",
            &root,
            &opencode_env(&rendezvous, "session-a"),
        )
        .unwrap();

        let notes = std::fs::read_to_string(root.join("AGENTS.md")).unwrap();
        assert!(!notes.contains("There is no MCP"));
        assert!(notes.contains("browser_navigate"));
        assert_eq!(notes.matches(BEGIN).count(), 1);
        std::fs::remove_dir_all(root).unwrap();
    }
}
