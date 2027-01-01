use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::keep_awake::KeepAwakeState;
use crate::session_store::SessionStore;

const KEEP_AWAKE_OWNER: &str = "crew-reliability";

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrewReliabilityState {
    pub keep_awake: bool,
    pub keep_awake_on_battery: bool,
    pub quit_guard: String,
    pub launch_at_login: bool,
    #[serde(default)]
    pub watches_paused: bool,
}

impl Default for CrewReliabilityState {
    fn default() -> Self {
        Self {
            keep_awake: false,
            keep_awake_on_battery: false,
            quit_guard: "working".to_string(),
            launch_at_login: false,
            watches_paused: false,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub struct CrewTrayCounts {
    pub working: usize,
    pub waiting: usize,
}

#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub struct CrewTrayMenuState {
    pub status_label: String,
    pub watches_action_label: &'static str,
    pub watches_paused: bool,
    pub keep_awake_checked: bool,
    pub keep_awake_holding: bool,
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn format_crew_status_label(counts: CrewTrayCounts) -> String {
    match (counts.working, counts.waiting) {
        (0, 0) => "Crew idle".to_string(),
        (working, 0) => format!("Crew: {working} working"),
        (0, waiting) => format!("Crew: {waiting} waiting"),
        (working, waiting) => format!("Crew: {working} working, {waiting} waiting"),
    }
}

pub fn should_hold_keep_awake(cfg: &CrewReliabilityState, on_battery: bool) -> bool {
    cfg.keep_awake && (cfg.keep_awake_on_battery || !on_battery)
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn build_crew_tray_menu_state(
    counts: CrewTrayCounts,
    cfg: &CrewReliabilityState,
    on_battery: bool,
) -> CrewTrayMenuState {
    CrewTrayMenuState {
        status_label: format_crew_status_label(counts),
        watches_action_label: if cfg.watches_paused {
            "Resume all watches"
        } else {
            "Pause all watches"
        },
        watches_paused: cfg.watches_paused,
        keep_awake_checked: cfg.keep_awake,
        keep_awake_holding: should_hold_keep_awake(cfg, on_battery),
    }
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn query_crew_tray_counts(conn: &Connection) -> CrewTrayCounts {
    let working_tasks: i64 = conn
        .query_row(
            "SELECT COUNT(1) FROM teammate_tasks WHERE state IN ('starting', 'working')",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let working_profiles: i64 = conn
        .query_row(
            "SELECT COUNT(1) FROM teammate_profiles p
             WHERE p.status = 'working'
               AND NOT EXISTS (
                 SELECT 1 FROM teammate_tasks t
                 WHERE t.teammate_id = p.id AND t.state IN ('starting', 'working')
               )",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let waiting_tasks: i64 = conn
        .query_row(
            "SELECT COUNT(1) FROM teammate_tasks WHERE state = 'waiting'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let waiting_profiles: i64 = conn
        .query_row(
            "SELECT COUNT(1) FROM teammate_profiles p
             WHERE p.status = 'waiting'
               AND NOT EXISTS (
                 SELECT 1 FROM teammate_tasks t
                 WHERE t.teammate_id = p.id AND t.state = 'waiting'
               )",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    CrewTrayCounts {
        working: (working_tasks.max(0) + working_profiles.max(0)) as usize,
        waiting: (waiting_tasks.max(0) + waiting_profiles.max(0)) as usize,
    }
}

pub struct CrewReliabilityManager {
    state: std::sync::Mutex<CrewReliabilityState>,
    loaded: std::sync::atomic::AtomicBool,
    bypass_quit: std::sync::atomic::AtomicBool,
}

impl Default for CrewReliabilityManager {
    fn default() -> Self {
        Self {
            state: std::sync::Mutex::new(CrewReliabilityState::default()),
            loaded: std::sync::atomic::AtomicBool::new(false),
            bypass_quit: std::sync::atomic::AtomicBool::new(false),
        }
    }
}

fn ensure_table(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        r#"
CREATE TABLE IF NOT EXISTS crew_reliability_prefs (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  keep_awake INTEGER NOT NULL DEFAULT 0,
  keep_awake_on_battery INTEGER NOT NULL DEFAULT 0,
  quit_guard TEXT NOT NULL DEFAULT 'working',
  launch_at_login INTEGER NOT NULL DEFAULT 0,
  watches_paused INTEGER NOT NULL DEFAULT 0
);
"#,
    )?;
    let mut has_launch = false;
    let mut has_watches_paused = false;
    if let Ok(mut stmt) = conn.prepare("PRAGMA table_info(crew_reliability_prefs)") {
        if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(1)) {
            for col in rows.flatten() {
                if col == "launch_at_login" {
                    has_launch = true;
                } else if col == "watches_paused" {
                    has_watches_paused = true;
                }
            }
        }
    }
    if !has_launch {
        let _ = conn.execute(
            "ALTER TABLE crew_reliability_prefs ADD COLUMN launch_at_login INTEGER NOT NULL DEFAULT 0",
            [],
        );
    }
    if !has_watches_paused {
        let _ = conn.execute(
            "ALTER TABLE crew_reliability_prefs ADD COLUMN watches_paused INTEGER NOT NULL DEFAULT 0",
            [],
        );
    }
    Ok(())
}

fn load_prefs_db(conn: &Connection) -> rusqlite::Result<CrewReliabilityState> {
    ensure_table(conn)?;
    let row = conn.query_row(
        "SELECT keep_awake, keep_awake_on_battery, quit_guard, launch_at_login, watches_paused FROM crew_reliability_prefs WHERE id = 1",
        [],
        |r| {
            Ok(CrewReliabilityState {
                keep_awake: r.get::<_, i64>(0)? != 0,
                keep_awake_on_battery: r.get::<_, i64>(1)? != 0,
                quit_guard: r.get(2)?,
                launch_at_login: r.get::<_, i64>(3).unwrap_or(0) != 0,
                watches_paused: r.get::<_, i64>(4).unwrap_or(0) != 0,
            })
        },
    );
    Ok(row.unwrap_or_default())
}

pub(crate) fn save_prefs_db(conn: &Connection, cfg: &CrewReliabilityState) -> rusqlite::Result<()> {
    ensure_table(conn)?;
    conn.execute(
        "INSERT OR REPLACE INTO crew_reliability_prefs (id, keep_awake, keep_awake_on_battery, quit_guard, launch_at_login, watches_paused)
         VALUES (1, ?1, ?2, ?3, ?4, ?5)",
        params![
            if cfg.keep_awake { 1 } else { 0 },
            if cfg.keep_awake_on_battery { 1 } else { 0 },
            cfg.quit_guard,
            if cfg.launch_at_login { 1 } else { 0 },
            if cfg.watches_paused { 1 } else { 0 },
        ],
    )?;
    Ok(())
}

#[cfg(test)]
pub(crate) fn watches_paused_db(conn: &Connection) -> bool {
    load_prefs_db(conn)
        .map(|state| state.watches_paused)
        .unwrap_or(false)
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn parse_pmset_on_battery(output: &str) -> bool {
    output.to_ascii_lowercase().contains("battery power")
}

fn is_on_battery_power() -> bool {
    #[cfg(target_os = "macos")]
    {
        if let Ok(out) = std::process::Command::new("pmset")
            .args(["-g", "batt"])
            .output()
        {
            let text = String::from_utf8_lossy(&out.stdout);
            return parse_pmset_on_battery(&text);
        }
    }
    false
}

fn legacy_login_agent() -> Option<std::path::PathBuf> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    crate::dirs_home().map(|home| {
        std::path::PathBuf::from(home).join("Library/LaunchAgents/com.vibegrid.desktop.plist")
    })
}

fn remove_legacy_login_agent(path: Option<&std::path::Path>) -> Result<(), String> {
    match path.map(std::fs::remove_file) {
        Some(Err(error)) if error.kind() != std::io::ErrorKind::NotFound => {
            Err(format!("Could not update the login item: {error}"))
        }
        _ => Ok(()),
    }
}

pub(crate) fn login_item(app: &AppHandle) -> Result<bool, String> {
    use tauri_plugin_autostart::ManagerExt;
    if legacy_login_agent().is_some_and(|path| path.exists()) {
        return Ok(true);
    }
    app.autolaunch()
        .is_enabled()
        .map_err(|error| error.to_string())
}

pub(crate) fn set_login_item(app: &AppHandle, enabled: bool) -> Result<bool, String> {
    use tauri_plugin_autostart::ManagerExt;
    let login = app.autolaunch();
    if enabled {
        login.enable().map_err(|error| error.to_string())?;
    } else if login.is_enabled().unwrap_or(false) {
        login.disable().map_err(|error| error.to_string())?;
    }
    remove_legacy_login_agent(legacy_login_agent().as_deref())?;
    let enabled = login_item(app)?;
    if let Some(mgr) = app.try_state::<CrewReliabilityManager>() {
        let mut next = mgr.ensure_loaded(app);
        if next.launch_at_login != enabled {
            next.launch_at_login = enabled;
            if let Ok(mut guard) = mgr.state.lock() {
                guard.launch_at_login = enabled;
            }
            if let Some(store) = app.try_state::<SessionStore>() {
                if let Ok(conn) = store.lock_conn() {
                    let _ = save_prefs_db(&conn, &next);
                }
            }
            notify_reliability_changed(app, &next);
        }
    }
    Ok(enabled)
}

pub(crate) fn follow_power_source(app: &AppHandle) {
    const CHECK: std::time::Duration = std::time::Duration::from_secs(60);
    if !cfg!(target_os = "macos") {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(CHECK);
        let Some(mgr) = app.try_state::<CrewReliabilityManager>() else {
            return;
        };
        let cfg = mgr.ensure_loaded(&app);
        if cfg.keep_awake && !cfg.keep_awake_on_battery {
            let on_battery = is_on_battery_power();
            sync_keep_awake(&app, &mgr.ensure_loaded(&app), on_battery);
        }
    });
}

pub(crate) fn evaluate_quit_guard(
    mode: &str,
    has_active_work: bool,
    bypass_consumed: bool,
) -> Option<(String, bool)> {
    if bypass_consumed {
        return None;
    }
    match mode {
        "never" => None,
        "always" => Some(("always".to_string(), has_active_work)),
        _ if has_active_work => Some(("working".to_string(), true)),
        _ => None,
    }
}

impl CrewReliabilityManager {
    fn ensure_loaded(&self, app: &AppHandle) -> CrewReliabilityState {
        if !self.loaded.load(std::sync::atomic::Ordering::Acquire) {
            if let Some(store) = app.try_state::<SessionStore>() {
                if let Ok(conn) = store.lock_conn() {
                    if let Ok(db_state) = load_prefs_db(&conn) {
                        if let Ok(mut guard) = self.state.lock() {
                            *guard = db_state;
                        }
                    }
                }
            }
            self.loaded
                .store(true, std::sync::atomic::Ordering::Release);
        }
        self.state.lock().map(|g| g.clone()).unwrap_or_default()
    }

    pub fn should_guard_quit(&self, app: &AppHandle) -> Option<(String, bool)> {
        let bypass = self
            .bypass_quit
            .swap(false, std::sync::atomic::Ordering::AcqRel);
        let cfg = self.ensure_loaded(app);
        let active = has_active_crew_work(app);
        evaluate_quit_guard(cfg.quit_guard.as_str(), active, bypass)
    }

    pub fn allow_quit_once(&self) {
        self.bypass_quit
            .store(true, std::sync::atomic::Ordering::Release);
    }

    pub fn reset_quit_bypass(&self) {
        self.bypass_quit
            .store(false, std::sync::atomic::Ordering::Release);
    }
}

pub(crate) fn reset_quit_bypass(app: &AppHandle) {
    if let Some(mgr) = app.try_state::<CrewReliabilityManager>() {
        mgr.reset_quit_bypass();
    }
}

fn has_active_crew_work(app: &AppHandle) -> bool {
    let Some(store) = app.try_state::<SessionStore>() else {
        return false;
    };
    let Ok(conn) = store.lock_conn() else {
        return false;
    };
    let active_tasks: i64 = conn
        .query_row(
            "SELECT COUNT(1) FROM teammate_tasks WHERE state IN ('starting', 'working', 'waiting')",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    if active_tasks > 0 {
        return true;
    }
    let working_profiles: i64 = conn
        .query_row(
            "SELECT COUNT(1) FROM teammate_profiles WHERE status = 'working'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    working_profiles > 0
}

fn sync_keep_awake(app: &AppHandle, cfg: &CrewReliabilityState, on_battery: bool) {
    let should_hold = should_hold_keep_awake(cfg, on_battery);
    if let Some(keep_awake) = app.try_state::<KeepAwakeState>() {
        let _ = keep_awake.apply(KEEP_AWAKE_OWNER, should_hold);
    }
}

pub(crate) fn watches_paused(app: &AppHandle) -> bool {
    app.try_state::<CrewReliabilityManager>()
        .map(|mgr| mgr.ensure_loaded(app).watches_paused)
        .unwrap_or(false)
}

#[cfg(target_os = "macos")]
pub(crate) fn current_tray_menu_state(app: &AppHandle) -> CrewTrayMenuState {
    let cfg = app
        .try_state::<CrewReliabilityManager>()
        .map(|mgr| mgr.ensure_loaded(app))
        .unwrap_or_default();
    let counts = app
        .try_state::<SessionStore>()
        .and_then(|store| {
            store
                .lock_conn()
                .ok()
                .map(|conn| query_crew_tray_counts(&conn))
        })
        .unwrap_or_default();
    build_crew_tray_menu_state(counts, &cfg, false)
}

fn notify_reliability_changed(app: &AppHandle, state: &CrewReliabilityState) {
    let _ = app.emit("crew_reliability_changed", state);
    #[cfg(target_os = "macos")]
    crate::vibe_chat::schedule_tray_refresh(app);
}

#[cfg(target_os = "macos")]
pub(crate) fn toggle_watches_paused_from_tray(app: AppHandle) {
    let next_paused = !watches_paused(&app);
    let _ = crew_set_watches_paused(app, next_paused);
}

#[cfg(target_os = "macos")]
pub(crate) fn toggle_keep_awake_from_tray(app: AppHandle) {
    let current = app
        .try_state::<CrewReliabilityManager>()
        .map(|mgr| mgr.ensure_loaded(&app))
        .unwrap_or_default();
    let next_enabled = !current.keep_awake;
    let on_battery = current.keep_awake_on_battery;
    tauri::async_runtime::spawn(async move {
        let _ = crew_set_keep_awake(app, next_enabled, on_battery).await;
    });
}

pub(crate) fn intercept_quit_if_needed(app: &AppHandle) -> bool {
    let Some(mgr) = app.try_state::<CrewReliabilityManager>() else {
        return false;
    };
    let Some((mode, has_working)) = mgr.should_guard_quit(app) else {
        return false;
    };
    let Some(target) = crate::window::primary_workspace_window(app) else {
        return false;
    };
    let _ = target.unminimize();
    let _ = target.show();
    let _ = target.set_focus();
    let payload = serde_json::json!({
        "mode": mode,
        "hasWorking": has_working,
    });
    let _ = app.emit_to(target.label(), "crew_quit_guard_prompt", &payload);
    true
}

#[tauri::command]
pub async fn crew_set_keep_awake(
    app: AppHandle,
    enabled: bool,
    on_battery: bool,
) -> Result<CrewReliabilityState, String> {
    let mgr = app.state::<CrewReliabilityManager>();
    let _ = mgr.ensure_loaded(&app);
    let next = {
        let mut guard = mgr
            .state
            .lock()
            .map_err(|_| "CrewReliability lock poisoned".to_string())?;
        guard.keep_awake = enabled;
        guard.keep_awake_on_battery = on_battery;
        guard.clone()
    };
    if let Some(store) = app.try_state::<SessionStore>() {
        if let Ok(conn) = store.lock_conn() {
            let _ = save_prefs_db(&conn, &next);
        }
    }
    let on_batt = tauri::async_runtime::spawn_blocking(is_on_battery_power)
        .await
        .unwrap_or(false);
    sync_keep_awake(&app, &next, on_batt);
    notify_reliability_changed(&app, &next);
    Ok(next)
}

#[tauri::command]
pub fn crew_set_watches_paused(
    app: AppHandle,
    paused: bool,
) -> Result<CrewReliabilityState, String> {
    let mgr = app.state::<CrewReliabilityManager>();
    let _ = mgr.ensure_loaded(&app);
    let next = {
        let mut guard = mgr
            .state
            .lock()
            .map_err(|_| "CrewReliability lock poisoned".to_string())?;
        guard.watches_paused = paused;
        guard.clone()
    };
    if let Some(store) = app.try_state::<SessionStore>() {
        if let Ok(conn) = store.lock_conn() {
            let _ = save_prefs_db(&conn, &next);
        }
    }
    if !paused {
        crate::teammates_supervisor::notify_supervisor_wakeup();
    }
    notify_reliability_changed(&app, &next);
    Ok(next)
}

#[tauri::command]
pub fn crew_set_quit_guard(app: AppHandle, mode: String) -> Result<CrewReliabilityState, String> {
    let clean = match mode.as_str() {
        "working" | "always" | "never" => mode,
        _ => "working".to_string(),
    };
    let mgr = app.state::<CrewReliabilityManager>();
    let _ = mgr.ensure_loaded(&app);
    let next = {
        let mut guard = mgr
            .state
            .lock()
            .map_err(|_| "CrewReliability lock poisoned".to_string())?;
        guard.quit_guard = clean;
        guard.clone()
    };
    if let Some(store) = app.try_state::<SessionStore>() {
        if let Ok(conn) = store.lock_conn() {
            let _ = save_prefs_db(&conn, &next);
        }
    }
    Ok(next)
}

#[tauri::command]
pub async fn crew_set_launch_at_login(
    app: AppHandle,
    enabled: bool,
) -> Result<CrewReliabilityState, String> {
    let worker = app.clone();
    tauri::async_runtime::spawn_blocking(move || set_login_item(&worker, enabled))
        .await
        .map_err(|error| error.to_string())??;
    Ok(app.state::<CrewReliabilityManager>().ensure_loaded(&app))
}

#[tauri::command]
pub async fn crew_get_reliability_state(app: AppHandle) -> Result<CrewReliabilityState, String> {
    let mgr = app.state::<CrewReliabilityManager>();
    let mut state = mgr.ensure_loaded(&app);
    if let Ok(enabled) = login_item(&app) {
        state.launch_at_login = enabled;
    }
    let on_batt = tauri::async_runtime::spawn_blocking(is_on_battery_power)
        .await
        .unwrap_or(false);
    sync_keep_awake(&app, &state, on_batt);
    #[cfg(target_os = "macos")]
    crate::vibe_chat::schedule_tray_refresh(&app);
    Ok(state)
}

fn cancel_quit_recovery(
    mgr: Option<&CrewReliabilityManager>,
    defer_restart: impl FnOnce() -> bool,
    emit_aborted: impl FnOnce(),
) -> bool {
    if let Some(mgr) = mgr {
        mgr.reset_quit_bypass();
    }
    let deferred = defer_restart();
    if deferred {
        emit_aborted();
    }
    deferred
}

#[tauri::command]
pub async fn crew_cancel_quit(app: AppHandle) -> Result<(), String> {
    let mgr = app.try_state::<CrewReliabilityManager>();
    cancel_quit_recovery(
        mgr.as_deref(),
        || crate::app_update::defer_restart(&app, None),
        || crate::window::emit_quit_aborted(&app),
    );
    let state = mgr.map(|m| m.ensure_loaded(&app)).unwrap_or_default();
    let on_batt = tauri::async_runtime::spawn_blocking(is_on_battery_power)
        .await
        .unwrap_or(false);
    sync_keep_awake(&app, &state, on_batt);
    Ok(())
}

#[tauri::command]
pub fn crew_confirm_quit(app: AppHandle) -> Result<(), String> {
    if let Some(mgr) = app.try_state::<CrewReliabilityManager>() {
        mgr.allow_quit_once();
    }
    crate::window::request_quit(&app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_macos_pmset_battery_state_and_persists_prefs() {
        assert!(parse_pmset_on_battery(
            "Now drawing from 'Battery Power'\n -InternalBattery-0 82%"
        ));
        assert!(!parse_pmset_on_battery(
            "Now drawing from 'AC Power'\n -InternalBattery-0 100%"
        ));

        let conn = Connection::open_in_memory().unwrap();
        let saved = CrewReliabilityState {
            keep_awake: true,
            keep_awake_on_battery: true,
            quit_guard: "always".into(),
            launch_at_login: true,
            watches_paused: true,
        };
        save_prefs_db(&conn, &saved).unwrap();
        assert_eq!(load_prefs_db(&conn).unwrap(), saved);
    }

    #[test]
    fn the_login_agent_from_older_builds_is_removed_once() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("com.vibegrid.desktop.plist");
        std::fs::write(&path, "plist").unwrap();
        assert_eq!(remove_legacy_login_agent(Some(&path)), Ok(()));
        assert!(!path.exists());
        assert_eq!(remove_legacy_login_agent(Some(&path)), Ok(()));
        assert_eq!(remove_legacy_login_agent(None), Ok(()));
    }

    #[test]
    fn formats_crew_tray_status_label_for_all_states() {
        assert_eq!(
            format_crew_status_label(CrewTrayCounts {
                working: 0,
                waiting: 0,
            }),
            "Crew idle"
        );
        assert_eq!(
            format_crew_status_label(CrewTrayCounts {
                working: 2,
                waiting: 0,
            }),
            "Crew: 2 working"
        );
        assert_eq!(
            format_crew_status_label(CrewTrayCounts {
                working: 0,
                waiting: 1,
            }),
            "Crew: 1 waiting"
        );
        assert_eq!(
            format_crew_status_label(CrewTrayCounts {
                working: 2,
                waiting: 1,
            }),
            "Crew: 2 working, 1 waiting"
        );
    }

    #[test]
    fn queries_crew_tray_counts_without_double_counting_active_profiles() {
        let (store, root) = crate::teammates::test_store_with_root();
        let conn = store.lock_conn().unwrap();
        let lead = crate::teammates::ensure_main_db(&conn, &root, None).unwrap();
        let now = 1_766_000_000_000i64;
        assert_eq!(
            query_crew_tray_counts(&conn),
            CrewTrayCounts {
                working: 0,
                waiting: 0,
            }
        );

        conn.execute(
            "UPDATE teammate_profiles SET status = 'working' WHERE id = ?1",
            params![lead.id],
        )
        .unwrap();
        assert_eq!(
            query_crew_tray_counts(&conn),
            CrewTrayCounts {
                working: 1,
                waiting: 0,
            }
        );

        conn.execute(
            "INSERT INTO teammate_tasks (task_id, teammate_id, target_project_cwd, title, state, revision, created_at, updated_at)
             VALUES ('t-1', ?1, '/repo', 'Task 1', 'working', 1, ?2, ?2),
                    ('t-2', ?1, '/repo', 'Task 2', 'starting', 1, ?2, ?2),
                    ('t-3', ?1, '/repo', 'Task 3', 'waiting', 1, ?2, ?2),
                    ('t-4', ?1, '/repo', 'Task 4', 'completed', 1, ?2, ?2)",
            params![lead.id, now],
        )
        .unwrap();
        assert_eq!(
            query_crew_tray_counts(&conn),
            CrewTrayCounts {
                working: 2,
                waiting: 1,
            }
        );

        conn.execute(
            "INSERT INTO teammate_profiles (id, kind, name, role, mascot_shape, mascot_color, scope_json, chat_harness, chat_model, chat_model_settings_json, task_harness, task_model, task_model_settings_json, autonomy, pinned_skills_json, pinned, session_id, status, revision, created_at, updated_at)
             VALUES ('qa', 'specialist', 'QA', 'QA', 'circle', '#00f', '{}', 'codex', 'gpt-5', '{}', 'codex', 'gpt-5', '{}', 'auto', '[]', 0, 's-qa', 'waiting', 1, ?1, ?1)",
            params![now],
        )
        .unwrap();
        assert_eq!(
            query_crew_tray_counts(&conn),
            CrewTrayCounts {
                working: 2,
                waiting: 2,
            }
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn migrates_legacy_crew_reliability_schema_and_persists_watches_paused() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            r#"
CREATE TABLE crew_reliability_prefs (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  keep_awake INTEGER NOT NULL DEFAULT 0,
  keep_awake_on_battery INTEGER NOT NULL DEFAULT 0,
  quit_guard TEXT NOT NULL DEFAULT 'working',
  launch_at_login INTEGER NOT NULL DEFAULT 0
);
INSERT INTO crew_reliability_prefs (id, keep_awake, keep_awake_on_battery, quit_guard, launch_at_login)
VALUES (1, 1, 0, 'always', 1);
"#,
        )
        .unwrap();

        let migrated = load_prefs_db(&conn).unwrap();
        assert_eq!(
            migrated,
            CrewReliabilityState {
                keep_awake: true,
                keep_awake_on_battery: false,
                quit_guard: "always".to_string(),
                launch_at_login: true,
                watches_paused: false,
            }
        );
        assert!(!watches_paused_db(&conn));

        let paused = CrewReliabilityState {
            watches_paused: true,
            ..migrated
        };
        save_prefs_db(&conn, &paused).unwrap();
        assert!(watches_paused_db(&conn));
        assert_eq!(load_prefs_db(&conn).unwrap(), paused);
    }

    #[test]
    fn maps_tray_check_item_and_watches_action_preserving_battery_rule() {
        let idle_cfg = CrewReliabilityState::default();
        let idle_state = build_crew_tray_menu_state(CrewTrayCounts::default(), &idle_cfg, false);
        assert_eq!(idle_state.status_label, "Crew idle");
        assert_eq!(idle_state.watches_action_label, "Pause all watches");
        assert!(!idle_state.watches_paused);
        assert!(!idle_state.keep_awake_checked);
        assert!(!idle_state.keep_awake_holding);

        let ac_only_cfg = CrewReliabilityState {
            keep_awake: true,
            keep_awake_on_battery: false,
            watches_paused: false,
            ..CrewReliabilityState::default()
        };
        let on_ac = build_crew_tray_menu_state(
            CrewTrayCounts {
                working: 2,
                waiting: 1,
            },
            &ac_only_cfg,
            false,
        );
        assert_eq!(on_ac.status_label, "Crew: 2 working, 1 waiting");
        assert!(on_ac.keep_awake_checked);
        assert!(on_ac.keep_awake_holding);

        let on_battery_blocked =
            build_crew_tray_menu_state(CrewTrayCounts::default(), &ac_only_cfg, true);
        assert!(on_battery_blocked.keep_awake_checked);
        assert!(!on_battery_blocked.keep_awake_holding);

        let paused_and_battery_allowed = CrewReliabilityState {
            keep_awake: true,
            keep_awake_on_battery: true,
            watches_paused: true,
            ..CrewReliabilityState::default()
        };
        let resumed_label = build_crew_tray_menu_state(
            CrewTrayCounts::default(),
            &paused_and_battery_allowed,
            true,
        );
        assert_eq!(resumed_label.watches_action_label, "Resume all watches");
        assert!(resumed_label.watches_paused);
        assert!(resumed_label.keep_awake_checked);
        assert!(resumed_label.keep_awake_holding);
    }

    #[test]
    fn evaluates_quit_guard_modes_and_one_shot_bypass() {
        assert_eq!(evaluate_quit_guard("never", true, false), None);
        assert_eq!(evaluate_quit_guard("working", false, false), None);
        assert_eq!(
            evaluate_quit_guard("working", true, false),
            Some(("working".to_string(), true))
        );
        assert_eq!(
            evaluate_quit_guard("always", false, false),
            Some(("always".to_string(), false))
        );
        assert_eq!(evaluate_quit_guard("always", true, true), None);
        assert_eq!(evaluate_quit_guard("working", true, true), None);
    }

    #[test]
    fn cancelling_quit_guard_recovers_pending_update_restart_and_emits_abort() {
        let mgr = CrewReliabilityManager::default();
        mgr.allow_quit_once();

        let update = crate::app_update::AppUpdate::default();
        update.seed_ready_for_test();
        assert!(update.begin_restart().is_some());
        assert!(update.is_restart_pending());

        let mut aborted = false;
        let deferred = cancel_quit_recovery(
            Some(&mgr),
            || update.defer_restart(None).is_some(),
            || aborted = true,
        );

        assert!(deferred);
        assert!(aborted);
        assert!(!update.is_restart_pending());
        assert!(!mgr.bypass_quit.load(std::sync::atomic::Ordering::Acquire));
        assert!(update.begin_restart().is_some());

        let _ = update.defer_restart(None);
        let mut aborted_without_pending = false;
        let deferred_again = cancel_quit_recovery(
            Some(&mgr),
            || update.defer_restart(None).is_some(),
            || aborted_without_pending = true,
        );
        assert!(!deferred_again);
        assert!(!aborted_without_pending);
    }
}
