//! The VibeGrid integrated browser: native child webviews owned by Rust, a
//! per-session pane registry, and a loopback bridge that harnesses drive.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, State};

use bridge::{Bridge, CONNECTOR_OWNER_PREFIX, ConnectorHandler, ToolHandler};
use registry::Registry;
pub use webviews::{BrowserWebviews, PaneRect};

pub mod annotations;
pub mod bridge;
#[cfg(target_os = "macos")]
pub mod capture;
pub mod download;
pub mod mcp;
pub mod policy;
pub mod popup;
pub mod registry;
#[cfg(target_os = "macos")]
pub mod screenshot;
#[cfg(any(target_os = "macos", test))]
pub mod shortcuts;
pub mod tools;
pub mod webmcp;
pub mod webviews;

/// A project config this process merged a browser entry into. `created` means
/// VibeGrid made the file, so teardown may remove it once the last session in
/// that project is gone; a file the user already had keeps its settings,
/// including the experimental todo flag this process enabled.
#[derive(Clone, Debug)]
pub struct ProjectConfig {
    pub path: std::path::PathBuf,
    pub created: bool,
}

#[derive(Default)]
pub struct BrowserHost {
    inner: Mutex<Registry>,
    bridge: Mutex<Option<Bridge>>,
    /// One mutex per pane id, so a click never interleaves with a snapshot.
    locks: Mutex<HashMap<String, Arc<Mutex<()>>>>,
    /// Agent-note files this session's instruction block was written into, so
    /// teardown removes exactly what registration added.
    instructions: Mutex<HashMap<String, std::path::PathBuf>>,
    /// Project config files this process merged a browser server into, per
    /// session, cleaned up the same way.
    configs: Mutex<HashMap<String, ProjectConfig>>,
    /// Where the sidecar reads the bridge address and session tokens when a
    /// provider starts an MCP server outside a wrapped child. Lives in the
    /// app's data directory, never in a project.
    rendezvous: Mutex<Option<std::path::PathBuf>>,
}

impl BrowserHost {
    pub(crate) fn with<T>(&self, f: impl FnOnce(&mut Registry) -> T) -> Result<T, String> {
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| "Browser state unavailable".to_string())?;
        Ok(f(&mut inner))
    }

    pub(crate) fn pane_lock(&self, pane: &str) -> Arc<Mutex<()>> {
        let mut locks = match self.locks.lock() {
            Ok(locks) => locks,
            Err(poisoned) => poisoned.into_inner(),
        };
        locks
            .entry(pane.to_string())
            .or_insert_with(|| Arc::new(Mutex::new(())))
            .clone()
    }

    fn forget_pane_lock(&self, pane: &str) {
        if let Ok(mut locks) = self.locks.lock() {
            locks.remove(pane);
        }
    }

    /// A session that is stopped or removed takes its panes and its bearer
    /// token with it. The caller closes the native views first; this is the
    /// control-plane half, so a token cannot outlive the session it was minted
    /// for and keep driving a pane that is already gone.
    pub fn close_session(&self, session: &str) -> Result<Vec<String>, String> {
        let closed = self.with(|registry| registry.close_session(session))?;
        for pane in &closed {
            self.forget_pane_lock(pane);
        }
        mcp::remove_instructions(self, session);
        mcp::remove_config(self, session);
        self.revoke_session(session);
        Ok(closed)
    }

    /// Harness launch writes these into each child's environment. Kept beside
    /// the bridge it describes so the token is never handed out separately.
    pub fn bridge_endpoint(&self) -> Option<String> {
        self.bridge
            .lock()
            .ok()
            .and_then(|bridge| bridge.as_ref().map(|bridge| bridge.endpoint().to_string()))
    }

    /// Point the rendezvous writer at the app's data directory. Startup calls
    /// this once; every token change republishes into that file.
    pub fn set_rendezvous(&self, path: std::path::PathBuf) -> Result<(), String> {
        let mut rendezvous = self
            .rendezvous
            .lock()
            .map_err(|_| "Browser state unavailable")?;
        *rendezvous = Some(path);
        Ok(())
    }

    pub(crate) fn rendezvous_path(&self) -> Option<std::path::PathBuf> {
        self.rendezvous.lock().ok().and_then(|path| path.clone())
    }

    fn publish_rendezvous(&self, endpoint: &str, sessions: &[(String, String)]) {
        let Some(path) = self.rendezvous_path() else {
            return;
        };
        if let Err(error) = write_rendezvous(&path, endpoint, sessions) {
            eprintln!("vibegrid: could not publish the browser rendezvous: {error}");
        }
    }

    /// Quitting takes the published token file with it.
    pub fn clear_rendezvous(&self) {
        if let Some(path) = self.rendezvous_path() {
            let _ = std::fs::remove_file(path);
        }
    }

    /// Mint or reuse the token a session's harness inherits.
    pub fn issue_token(&self, session: &str) -> Result<String, String> {
        let bridge = self.bridge.lock().map_err(|_| "Bridge unavailable")?;
        match bridge.as_ref() {
            Some(bridge) => {
                let token = bridge.register(session)?;
                self.publish_rendezvous(bridge.endpoint(), &bridge.sessions());
                Ok(token)
            }
            None => Err("Bridge is not running".into()),
        }
    }

    pub fn revoke_session(&self, session: &str) {
        if let Ok(bridge) = self.bridge.lock() {
            if let Some(bridge) = bridge.as_ref() {
                bridge.revoke(session);
                self.publish_rendezvous(bridge.endpoint(), &bridge.sessions());
            }
        }
    }

    /// Mint a capability token for one connector sidecar. Unlike a browser
    /// session token, this never enters the rendezvous file.
    pub fn register_connector(&self, id: &str) -> Result<(String, String), String> {
        let bridge = self.bridge.lock().map_err(|_| "Bridge unavailable")?;
        let bridge = bridge.as_ref().ok_or("Bridge is not running")?;
        let token = bridge.register(&format!("{CONNECTOR_OWNER_PREFIX}{id}"))?;
        Ok((bridge.endpoint().to_string(), token))
    }

    pub fn revoke_connector(&self, id: &str) {
        if let Ok(bridge) = self.bridge.lock() {
            if let Some(bridge) = bridge.as_ref() {
                bridge.revoke(&format!("{CONNECTOR_OWNER_PREFIX}{id}"));
            }
        }
    }

    pub fn attach_connector_handler(
        &self,
        handler: Arc<dyn ConnectorHandler>,
    ) -> Result<(), String> {
        let bridge = self.bridge.lock().map_err(|_| "Bridge unavailable")?;
        let bridge = bridge.as_ref().ok_or("Bridge is not running")?;
        bridge.set_connector_handler(handler);
        Ok(())
    }
}

/// Write the rendezvous snapshot atomically, readable only by this user. With
/// no sessions left there is nothing to publish, so the file goes away.
fn write_rendezvous(
    path: &std::path::Path,
    endpoint: &str,
    sessions: &[(String, String)],
) -> std::io::Result<()> {
    if sessions.is_empty() {
        return match std::fs::remove_file(path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error),
        };
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut published = serde_json::Map::new();
    for (session, token) in sessions {
        published.insert(session.clone(), Value::String(token.clone()));
    }
    let document = serde_json::json!({
        "endpoint": endpoint,
        "sessions": Value::Object(published),
    });
    let mut text = serde_json::to_string_pretty(&document).map_err(std::io::Error::other)?;
    text.push('\n');
    let temporary = path.with_extension("json.tmp");
    write_private(&temporary, &text)?;
    #[cfg(windows)]
    let _ = std::fs::remove_file(path);
    std::fs::rename(&temporary, path)
}

#[cfg(unix)]
fn write_private(path: &std::path::Path, text: &str) -> std::io::Result<()> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(path)?;
    file.write_all(text.as_bytes())
}

#[cfg(not(unix))]
fn write_private(path: &std::path::Path, text: &str) -> std::io::Result<()> {
    std::fs::write(path, text)
}

/// Best-effort discovery at spawn: an MCP-capable harness is registered through
/// its own CLI inside this session's config directory, and every other harness
/// — including a default account with no session directory — gets the
/// instruction block in the notes file it already reads. Ephemeral children
/// (probes, text views) are skipped by `mcp::register`. A failure is never
/// fatal: both harness kinds can still reach the sidecar themselves.
pub fn register_for_harness(
    app: &AppHandle,
    session: &str,
    provider: &str,
    cwd: &std::path::Path,
    env: &[(String, String)],
) {
    let Some(host) = app.try_state::<BrowserHost>() else {
        return;
    };
    if let Err(error) = mcp::register(&host, session, provider, cwd, env) {
        eprintln!("vibegrid: could not register the browser for {session}: {error}");
    }
}

/// Every harness child inherits the bridge URL, its own session id, and a token
/// minted for that session. The token lives in the child's environment only —
/// never in the pane's page — and the CLI/MCP sidecar is found beside the app.
pub fn configure_child(app: &AppHandle, session: &str, cmd: &mut std::process::Command) {
    cmd.env_remove("VIBEGRID_BRIDGE_URL")
        .env_remove("VIBEGRID_SESSION_ID")
        .env_remove("VIBEGRID_BRIDGE_TOKEN")
        .env_remove("VIBEGRID_RENDEZVOUS")
        .env_remove("VIBEGRID_BIN");
    let Some(host) = app.try_state::<BrowserHost>() else {
        return;
    };
    let Some(endpoint) = host.bridge_endpoint() else {
        return;
    };
    let Ok(token) = host.issue_token(session) else {
        return;
    };
    cmd.env("VIBEGRID_BRIDGE_URL", endpoint)
        .env("VIBEGRID_SESSION_ID", session)
        .env("VIBEGRID_BRIDGE_TOKEN", token);
    if let Some(rendezvous) = host.rendezvous_path() {
        cmd.env("VIBEGRID_RENDEZVOUS", rendezvous);
    }
    if let Some(binary) = sidecar_binary() {
        cmd.env("VIBEGRID_BIN", binary);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    struct NoTools;

    impl ToolHandler for NoTools {
        fn call(&self, _session: &str, _tool: &str, _args: &Value) -> Result<Value, String> {
            Ok(json!({ "ok": true }))
        }
    }

    fn host_with_bridge() -> BrowserHost {
        let host = BrowserHost::default();
        let bridge = Bridge::start(Arc::new(NoTools)).unwrap();
        *host.bridge.lock().unwrap() = Some(bridge);
        host
    }

    struct NoConnectors;

    impl ConnectorHandler for NoConnectors {
        fn call(
            &self,
            _connector: &str,
            _instance: &str,
            _method: &str,
            _params: &Value,
        ) -> Result<Value, String> {
            Ok(json!({ "ok": true }))
        }
    }

    #[test]
    fn a_connector_registration_never_reaches_the_rendezvous_file() {
        let host = host_with_bridge();
        let root =
            std::env::temp_dir().join(format!("vibegrid-connector-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        host.set_rendezvous(root.join("browser-bridge.json"))
            .unwrap();
        host.issue_token("session-a").unwrap();

        let (endpoint, _token) = host.register_connector("abc").unwrap();
        host.attach_connector_handler(Arc::new(NoConnectors))
            .unwrap();

        assert_eq!(endpoint, host.bridge_endpoint().unwrap());
        let text = std::fs::read_to_string(root.join("browser-bridge.json")).unwrap();
        let doc: Value = serde_json::from_str(&text).unwrap();
        assert!(doc["sessions"].get("session-a").is_some());
        assert!(doc["sessions"].get("connector:abc").is_none());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn connector_helpers_need_a_running_bridge() {
        let host = BrowserHost::default();
        assert!(host.register_connector("abc").is_err());
        assert!(
            host.attach_connector_handler(Arc::new(NoConnectors))
                .is_err()
        );
        host.revoke_connector("abc");
    }

    #[test]
    fn closing_a_session_drops_its_panes_and_its_token() {
        let host = host_with_bridge();
        let token = host.issue_token("session-a").unwrap();
        let endpoint = host.bridge_endpoint().unwrap();
        host.with(|registry| registry.open("pane-a", Some("session-a"), "https://example.com/"))
            .unwrap();
        host.with(|registry| registry.open("pane-b", Some("session-b"), "https://example.com/"))
            .unwrap();
        // A pane lock left behind would be a slow leak on every session close.
        host.pane_lock("pane-a");

        let closed = host.close_session("session-a").unwrap();

        assert_eq!(closed, vec!["pane-a".to_string()]);
        assert!(
            host.with(|registry| registry.pane("pane-b").is_some())
                .unwrap()
        );
        assert!(!host.locks.lock().unwrap().contains_key("pane-a"));

        // The token this session's harness inherited is dead afterwards.
        let refused = ureq::post(&format!("{endpoint}/v1/tool"))
            .set("Authorization", &format!("Bearer {token}"))
            .set("Content-Type", "application/json")
            .send_string(&json!({"tool": "browser_status"}).to_string())
            .unwrap_err();
        match refused {
            ureq::Error::Status(status, _) => assert_eq!(status, 401),
            other => panic!("expected 401, got {other}"),
        }
    }

    #[test]
    fn the_bundled_sidecar_is_found_beside_the_app_binary() {
        let root = std::env::temp_dir().join(format!("vibegrid-sidecar-{}", uuid::Uuid::new_v4()));
        let macos = root.join("Contents/MacOS");
        std::fs::create_dir_all(&macos).unwrap();
        let beside_app = macos.join("vibegrid-bridge");
        std::fs::write(&beside_app, b"#!/bin/sh\n").unwrap();

        let resolve = |dir: &std::path::Path| {
            sidecar_candidates(dir, "vibegrid-bridge")
                .into_iter()
                .find(|path| path.is_file())
                .and_then(|path| path.canonicalize().ok())
        };
        assert_eq!(resolve(&macos), beside_app.canonicalize().ok());

        // A resource layout resolves too, so the lookup is not tied to one
        // packaging choice.
        let resources = root.join("Contents/Resources");
        std::fs::create_dir_all(&resources).unwrap();
        std::fs::write(resources.join("vibegrid-bridge"), b"x").unwrap();
        std::fs::remove_file(&beside_app).unwrap();
        assert_eq!(
            resolve(&macos),
            resources.join("vibegrid-bridge").canonicalize().ok()
        );

        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn the_dev_app_bundle_finds_the_staged_sidecar_beside_the_target_directory() {
        let root = std::env::temp_dir().join(format!("vibegrid-sidecar-{}", uuid::Uuid::new_v4()));
        let macos = root.join("target/debug/VibeGrid.app/Contents/MacOS");
        std::fs::create_dir_all(&macos).unwrap();
        // `cargo build`/`tauri dev` leave the sidecar in the target directory,
        // while the running executable sits inside the dev .app bundle.
        let staged = root.join("target/debug/vibegrid-bridge");
        std::fs::write(&staged, b"#!/bin/sh\n").unwrap();

        let resolve = |dir: &std::path::Path| {
            sidecar_candidates(dir, "vibegrid-bridge")
                .into_iter()
                .find(|path| path.is_file())
                .and_then(|path| path.canonicalize().ok())
        };
        assert_eq!(resolve(&macos), staged.canonicalize().ok());

        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn every_build_declares_the_sidecar_beside_the_app_binary() {
        let config = std::fs::read_to_string(
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tauri.conf.json"),
        )
        .unwrap();
        let config: Value = serde_json::from_str(&config).unwrap();
        let sidecars = config["bundle"]["externalBin"]
            .as_array()
            .unwrap_or_else(|| panic!("the default build config bundles no sidecar: {config}"));
        assert!(
            sidecars
                .iter()
                .any(|entry| entry.as_str() == Some("binaries/vibegrid-bridge")),
            "the default build config must ship the browser sidecar: {sidecars:?}"
        );
    }

    #[test]
    fn a_session_cannot_get_a_token_before_the_bridge_runs() {
        let host = BrowserHost::default();
        assert_eq!(
            host.issue_token("session-a").unwrap_err(),
            "Bridge is not running"
        );
    }

    fn scratch(label: &str) -> std::path::PathBuf {
        let root = std::env::temp_dir().join(format!("vibegrid-{label}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    fn read_json(path: &std::path::Path) -> Value {
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    #[test]
    fn issuing_a_token_publishes_it_to_the_rendezvous_file() {
        let host = host_with_bridge();
        let root = scratch("rendezvous");
        let path = root.join("browser-bridge.json");
        host.set_rendezvous(path.clone()).unwrap();

        let token = host.issue_token("session-a").unwrap();

        let doc = read_json(&path);
        assert_eq!(doc["endpoint"], host.bridge_endpoint().unwrap());
        assert_eq!(doc["sessions"]["session-a"], token);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600, "the token file must not be world-readable");
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn closing_one_session_leaves_the_other_rendezvous_tokens_in_place() {
        let host = host_with_bridge();
        let root = scratch("rendezvous");
        let path = root.join("browser-bridge.json");
        host.set_rendezvous(path.clone()).unwrap();
        let token_b = host.issue_token("session-b").unwrap();
        host.issue_token("session-a").unwrap();

        host.close_session("session-a").unwrap();

        let doc = read_json(&path);
        assert!(doc["sessions"].get("session-a").is_none());
        assert_eq!(doc["sessions"]["session-b"], token_b);

        host.close_session("session-b").unwrap();
        assert!(!path.exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn closing_a_session_removes_its_project_registration() {
        let host = host_with_bridge();
        let root = scratch("opencode");
        let rendezvous = root.join("browser-bridge.json");
        host.set_rendezvous(rendezvous.clone()).unwrap();
        host.issue_token("session-a").unwrap();
        let env = vec![
            (
                "VIBEGRID_BIN".to_string(),
                "/opt/vibegrid-bridge".to_string(),
            ),
            (
                "VIBEGRID_RENDEZVOUS".to_string(),
                rendezvous.to_string_lossy().into_owned(),
            ),
            ("VIBEGRID_SESSION_ID".to_string(), "session-a".to_string()),
        ];
        mcp::register(&host, "session-a", "opencode", &root, &env).unwrap();
        assert!(root.join("opencode.json").exists());
        assert!(root.join("AGENTS.md").exists());

        host.close_session("session-a").unwrap();

        assert!(!root.join("opencode.json").exists());
        assert!(!root.join("AGENTS.md").exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn the_acp_descriptor_names_the_rendezvous_file_instead_of_a_token() {
        let host = host_with_bridge();
        let root = scratch("acp-descriptor");
        let path = root.join("browser-bridge.json");
        host.set_rendezvous(path.clone()).unwrap();
        let command = std::path::Path::new("/opt/vibegrid-bridge");

        let descriptor = mcp_server_descriptor(&host, "session-a", command).unwrap();

        assert_eq!(descriptor["name"], mcp::SERVER_NAME);
        assert_eq!(descriptor["command"], "/opt/vibegrid-bridge");
        assert_eq!(descriptor["args"], json!(["mcp"]));
        assert_eq!(
            descriptor["env"]["VIBEGRID_RENDEZVOUS"],
            path.to_string_lossy().as_ref()
        );
        assert_eq!(descriptor["env"]["VIBEGRID_SESSION_ID"], "session-a");
        let env = descriptor["env"].as_object().unwrap();
        assert!(!env.contains_key("VIBEGRID_BRIDGE_TOKEN"));
        assert!(!env.contains_key("VIBEGRID_BRIDGE_URL"));
        // The token itself only ever lives in the 0600 rendezvous file.
        assert!(read_json(&path)["sessions"]["session-a"].is_string());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn the_descriptor_refuses_children_that_are_not_sessions() {
        let host = host_with_bridge();
        let root = scratch("acp-descriptor");
        let path = root.join("browser-bridge.json");
        host.set_rendezvous(path.clone()).unwrap();
        let command = std::path::Path::new("/opt/vibegrid-bridge");

        assert!(mcp_server_descriptor(&host, "vibegrid-cursor-probe", command).is_err());
        assert!(mcp_server_descriptor(&host, "  ", command).is_err());
        assert!(
            !path.exists(),
            "a rejected descriptor must not mint a token"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn acp_providers_get_the_mcp_aware_notes_block() {
        let host = BrowserHost::default();
        let env = vec![(
            "VIBEGRID_BIN".to_string(),
            "/opt/vibegrid-bridge".to_string(),
        )];
        for provider in ["cursor", "antigravity"] {
            let root = scratch(provider);
            mcp::register(&host, "session-a", provider, &root, &env).unwrap();
            let notes = std::fs::read_to_string(root.join("AGENTS.md")).unwrap();
            assert!(
                notes.contains("If the `browser_*` tools are missing from the tool list"),
                "{provider} should be told about the MCP tools"
            );
            assert!(!notes.contains("There is no MCP server in this session"));
            std::fs::remove_dir_all(root).unwrap();
        }
    }
}

/// Where the bundled sidecar can sit, relative to the running executable.
/// `externalBin` places it beside the app binary — Contents/MacOS on macOS —
/// and a resource bundle would place it in Contents/Resources instead.
/// `tauri dev` runs the executable from inside a debug `.app`, while cargo
/// leaves the sidecar in the target directory three levels up.
fn sidecar_candidates(exe_dir: &std::path::Path, name: &str) -> Vec<std::path::PathBuf> {
    vec![
        exe_dir.join(name),
        exe_dir.join("..").join("Resources").join(name),
        exe_dir.join("..").join(name),
        exe_dir.join("..").join("..").join("..").join(name),
    ]
}

fn sidecar_binary() -> Option<std::path::PathBuf> {
    sidecar_binary_named("vibegrid-bridge")
}

/// Resolves any bundled sidecar by binary stem; `vibegrid-connector` ships
/// beside the app the same way the browser sidecar does.
pub(crate) fn sidecar_binary_named(stem: &str) -> Option<std::path::PathBuf> {
    let name = if cfg!(windows) {
        format!("{stem}.exe")
    } else {
        stem.to_string()
    };
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    sidecar_candidates(dir, &name)
        .into_iter()
        .find(|path| path.is_file())
}

struct ToolExecutor {
    app: AppHandle,
}

impl ToolHandler for ToolExecutor {
    fn call(&self, session: &str, tool: &str, args: &Value) -> Result<Value, String> {
        tools::execute(&self.app, session, tool, args)
    }
}

pub fn init(app: &AppHandle) -> Result<(), String> {
    app.manage(BrowserHost::default());
    app.manage(BrowserWebviews::default());
    app.manage(download::DownloadHost::default());
    app.manage(popup::PopupHost::default());
    app.manage(webmcp::WebMcpHost::default());
    #[cfg(target_os = "macos")]
    shortcuts::install(app)?;
    let host = app.state::<BrowserHost>();
    if let Ok(directory) = app.path().app_data_dir() {
        host.set_rendezvous(directory.join("browser-bridge.json"))?;
    }
    let bridge = Bridge::start(Arc::new(ToolExecutor { app: app.clone() }))?;
    *host.bridge.lock().map_err(|_| "Bridge unavailable")? = Some(bridge);
    Ok(())
}

pub(crate) fn current_url(app: &AppHandle, pane: &str) -> Result<String, String> {
    let url = app.state::<BrowserWebviews>().current_url(pane)?;
    app.state::<BrowserHost>()
        .with(|registry| registry.set_url(pane, &url))?;
    Ok(url)
}

#[tauri::command]
pub fn browser_open_pane(
    app: AppHandle,
    host: State<'_, BrowserHost>,
    webviews: State<'_, BrowserWebviews>,
    pane_id: String,
    session_id: Option<String>,
    url: String,
    rect: PaneRect,
) -> Result<(), String> {
    app.state::<popup::PopupHost>().close_parent(&pane_id);
    app.state::<download::DownloadHost>()
        .close_pane(&app, &pane_id);
    webviews.open(&app, &pane_id, &url, rect)?;
    host.with(|registry| registry.open(&pane_id, session_id.as_deref(), &url))?;
    Ok(())
}

#[tauri::command]
pub fn browser_close_session(
    app: AppHandle,
    webviews: State<'_, BrowserWebviews>,
    host: State<'_, BrowserHost>,
    session_id: String,
) -> Result<Vec<String>, String> {
    // The registry decides what the session owns; the native views go first so
    // no page survives the bookkeeping.
    let owned = host.with(|registry| {
        registry
            .all()
            .filter(|pane| pane.session_id.as_deref() == Some(session_id.as_str()))
            .map(|pane| pane.id.clone())
            .collect::<Vec<_>>()
    })?;
    for pane in &owned {
        app.state::<popup::PopupHost>().close_parent(pane);
        app.state::<download::DownloadHost>().close_pane(&app, pane);
        webviews.close(pane);
        webmcp::remove(&app, pane);
    }
    host.close_session(&session_id)
}

#[tauri::command]
pub fn browser_close_pane(
    app: AppHandle,
    host: State<'_, BrowserHost>,
    webviews: State<'_, BrowserWebviews>,
    pane_id: String,
) -> Result<(), String> {
    app.state::<popup::PopupHost>().close_parent(&pane_id);
    app.state::<download::DownloadHost>()
        .close_pane(&app, &pane_id);
    webviews.close(&pane_id);
    webmcp::remove(&app, &pane_id);
    host.forget_pane_lock(&pane_id);
    host.with(|registry| registry.close(&pane_id))
}

#[tauri::command]
pub fn browser_snapshot_url(
    webviews: State<'_, BrowserWebviews>,
    pane_id: String,
) -> Result<String, String> {
    webviews.snapshot_url(&pane_id)
}

#[tauri::command]
pub fn browser_close_popup(
    popups: State<'_, popup::PopupHost>,
    popup_id: String,
) -> Result<(), String> {
    popups.close(&popup_id, popup::PopupPhase::Closed);
    Ok(())
}

#[tauri::command]
pub fn browser_approve_download(
    app: AppHandle,
    downloads: State<'_, download::DownloadHost>,
    request_id: String,
    pane_id: String,
) -> Result<(), String> {
    downloads.approve(&app, &request_id, &pane_id)
}

#[tauri::command]
pub fn browser_cancel_download(
    app: AppHandle,
    downloads: State<'_, download::DownloadHost>,
    request_id: String,
    pane_id: String,
) -> Result<(), String> {
    downloads.cancel(&app, &request_id, &pane_id);
    Ok(())
}

#[tauri::command]
pub fn browser_set_bounds(
    app: AppHandle,
    webviews: State<'_, BrowserWebviews>,
    pane_id: String,
    rect: PaneRect,
) -> Result<(), String> {
    webviews.set_rect(&app, &pane_id, rect)
}

#[tauri::command]
pub fn browser_set_visible(
    host: State<'_, BrowserHost>,
    webviews: State<'_, BrowserWebviews>,
    pane_id: String,
    visible: bool,
) -> Result<(), String> {
    webviews.set_visible(&pane_id, visible)?;
    host.with(|registry| registry.set_visible(&pane_id, visible))
}

#[tauri::command]
pub fn browser_navigate(
    host: State<'_, BrowserHost>,
    webviews: State<'_, BrowserWebviews>,
    pane_id: String,
    url: String,
) -> Result<String, String> {
    let target = policy::address_bar_target(&url)?;
    webviews.navigate(&pane_id, &target)?;
    host.with(|registry| {
        registry.set_url(&pane_id, &target);
        registry.note_focus(&pane_id);
    })?;
    Ok(target)
}

#[tauri::command]
pub fn browser_reload(webviews: State<'_, BrowserWebviews>, pane_id: String) -> Result<(), String> {
    webviews.eval(&pane_id, "window.location.reload()")
}

#[tauri::command]
pub fn browser_back(webviews: State<'_, BrowserWebviews>, pane_id: String) -> Result<(), String> {
    webviews.eval(&pane_id, "window.history.back()")
}

#[tauri::command]
pub fn browser_forward(
    webviews: State<'_, BrowserWebviews>,
    pane_id: String,
) -> Result<(), String> {
    webviews.eval(&pane_id, "window.history.forward()")
}

#[tauri::command]
pub fn browser_open_external(
    pane_id: String,
    host: State<'_, BrowserHost>,
) -> Result<String, String> {
    let url = host
        .with(|registry| registry.pane(&pane_id).map(|pane| pane.url.clone()))?
        .ok_or("That browser pane is not open")?;
    let target = policy::navigation_allowed(&url)?;
    open::that(target.clone()).map_err(|error| error.to_string())?;
    Ok(target)
}

#[tauri::command]
pub fn browser_set_access(
    host: State<'_, BrowserHost>,
    session_id: String,
    enabled: bool,
) -> Result<(), String> {
    host.with(|registry| registry.set_access(&session_id, enabled))
}

#[tauri::command]
pub fn browser_take_over(host: State<'_, BrowserHost>, session_id: String) -> Result<(), String> {
    host.with(|registry| registry.take_over(&session_id))
}

#[tauri::command]
pub fn browser_hand_back(host: State<'_, BrowserHost>, session_id: String) -> Result<(), String> {
    host.with(|registry| registry.hand_back(&session_id))
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionAccess {
    pub access: bool,
    pub taken_over: bool,
}

/// What the pane chrome shows and what its popover toggles.
#[tauri::command]
pub fn browser_session_state(
    host: State<'_, BrowserHost>,
    session_id: String,
) -> Result<SessionAccess, String> {
    host.with(|registry| SessionAccess {
        access: registry.access_enabled(&session_id),
        taken_over: registry.taken_over(&session_id),
    })
}

/// The pane chrome's Page tools section: the page's registered tools, the
/// consent switch and why the last list was trimmed.
#[tauri::command]
pub fn browser_page_tools(app: AppHandle, pane_id: String) -> Result<Value, String> {
    Ok(webmcp::page_tools(&app, &pane_id))
}

/// Explicit user consent for this pane and document. Enabling keeps the
/// caller's origin; every page tool call is gated on it.
#[tauri::command]
pub fn browser_set_page_tools(
    app: AppHandle,
    pane_id: String,
    enabled: bool,
) -> Result<Value, String> {
    let origin = current_url(&app, &pane_id)?;
    let payload = app
        .state::<webmcp::WebMcpHost>()
        .set_enabled(&pane_id, enabled, &origin);
    let _ = app.emit(webmcp::EVENT, payload.clone());
    Ok(payload)
}

/// OpenCode v2 runs as a shared background service that `harness_spawn` never
/// starts, so it never inherits a browser environment. The renderer registers
/// the session here before creating its OpenCode session: this mints the
/// token, publishes it to the rendezvous file, and merges the project MCP
/// entry the service rereads on `opencode reload`. Tokens stay in the app's
/// data directory; the project config names only the rendezvous file.
#[tauri::command]
pub fn browser_register_session(
    host: State<'_, BrowserHost>,
    session_id: String,
    provider: String,
    cwd: String,
) -> Result<(), String> {
    if provider != "opencode" {
        return Err("browser_register_session supports the opencode provider only".into());
    }
    if session_id.trim().is_empty() || cwd.trim().is_empty() {
        return Err("browser_register_session needs a session and a directory".into());
    }
    let rendezvous = host
        .rendezvous_path()
        .ok_or("Browser bridge has not published a rendezvous file")?;
    let token = host.issue_token(&session_id)?;
    let endpoint = host.bridge_endpoint().ok_or("Bridge is not running")?;
    let bin = sidecar_binary().ok_or("The browser sidecar is not installed")?;
    let env = vec![
        (
            "VIBEGRID_BIN".to_string(),
            bin.to_string_lossy().into_owned(),
        ),
        (
            "VIBEGRID_RENDEZVOUS".to_string(),
            rendezvous.to_string_lossy().into_owned(),
        ),
        ("VIBEGRID_SESSION_ID".to_string(), session_id.clone()),
        ("VIBEGRID_BRIDGE_URL".to_string(), endpoint),
        ("VIBEGRID_BRIDGE_TOKEN".to_string(), token),
    ];
    mcp::register(
        &host,
        &session_id,
        "opencode",
        std::path::Path::new(&cwd),
        &env,
    )
}

/// The stdio MCP server an ACP provider starts for one session. ACP carries
/// servers inside `session/new`, so this never writes a file: the entry names
/// the rendezvous file and the session, and the token stays in the app's data
/// directory. Missing the browser is not fatal — the caller starts the session
/// without the server and the notes block still points at the sidecar.
pub fn mcp_server_descriptor(
    host: &BrowserHost,
    session: &str,
    command: &std::path::Path,
) -> Result<serde_json::Value, String> {
    if session.trim().is_empty() || mcp::ephemeral(session) {
        return Err("The browser MCP server needs a live session".into());
    }
    let rendezvous = host
        .rendezvous_path()
        .ok_or("Browser bridge has not published a rendezvous file")?;
    host.issue_token(session)?;
    Ok(serde_json::json!({
        "name": mcp::SERVER_NAME,
        "command": command.to_string_lossy(),
        "args": ["mcp"],
        "env": {
            "VIBEGRID_RENDEZVOUS": rendezvous.to_string_lossy(),
            "VIBEGRID_SESSION_ID": session,
        }
    }))
}

/// Cursor and Antigravity accept MCP servers per ACP session, so the renderer
/// asks for this descriptor when it creates, loads or resumes one.
#[tauri::command]
pub fn browser_mcp_server(
    host: State<'_, BrowserHost>,
    session_id: String,
) -> Result<serde_json::Value, String> {
    let bin = sidecar_binary().ok_or("The browser sidecar is not installed")?;
    mcp_server_descriptor(&host, &session_id, &bin)
}
