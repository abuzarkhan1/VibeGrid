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
}

impl Default for CrewReliabilityState {
    fn default() -> Self {
        Self {
            keep_awake: false,
            keep_awake_on_battery: false,
            quit_guard: "working".to_string(),
            launch_at_login: false,
        }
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
  launch_at_login INTEGER NOT NULL DEFAULT 0
);
"#,
    )?;
    let mut has_launch = false;
    if let Ok(mut stmt) = conn.prepare("PRAGMA table_info(crew_reliability_prefs)") {
        if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(1)) {
            for col in rows.flatten() {
                if col == "launch_at_login" {
                    has_launch = true;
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
    Ok(())
}

fn load_prefs_db(conn: &Connection) -> rusqlite::Result<CrewReliabilityState> {
    ensure_table(conn)?;
    let row = conn.query_row(
        "SELECT keep_awake, keep_awake_on_battery, quit_guard, launch_at_login FROM crew_reliability_prefs WHERE id = 1",
        [],
        |r| {
            Ok(CrewReliabilityState {
                keep_awake: r.get::<_, i64>(0)? != 0,
                keep_awake_on_battery: r.get::<_, i64>(1)? != 0,
                quit_guard: r.get(2)?,
                launch_at_login: r.get::<_, i64>(3).unwrap_or(0) != 0,
            })
        },
    );
    Ok(row.unwrap_or_default())
}

fn save_prefs_db(conn: &Connection, cfg: &CrewReliabilityState) -> rusqlite::Result<()> {
    ensure_table(conn)?;
    conn.execute(
        "INSERT OR REPLACE INTO crew_reliability_prefs (id, keep_awake, keep_awake_on_battery, quit_guard, launch_at_login)
         VALUES (1, ?1, ?2, ?3, ?4)",
        params![
            if cfg.keep_awake { 1 } else { 0 },
            if cfg.keep_awake_on_battery { 1 } else { 0 },
            cfg.quit_guard,
            if cfg.launch_at_login { 1 } else { 0 },
        ],
    )?;
    Ok(())
}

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

#[cfg(target_os = "macos")]
fn sync_launch_agent_plist(enabled: bool) {
    let Some(home) = crate::dirs_home() else {
        return;
    };
    let dir = std::path::PathBuf::from(home)
        .join("Library")
        .join("LaunchAgents");
    let plist_path = dir.join("com.vibegrid.desktop.plist");
    if !enabled {
        let _ = std::fs::remove_file(&plist_path);
        return;
    }
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let _ = std::fs::create_dir_all(&dir);
    let plist = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.vibegrid.desktop</string>
  <key>ProgramArguments</key><array><string>{}</string></array>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
"#,
        exe.display()
    );
    let _ = std::fs::write(plist_path, plist);
}

#[cfg(not(target_os = "macos"))]
fn sync_launch_agent_plist(_enabled: bool) {}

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
    let should_hold = cfg.keep_awake && (cfg.keep_awake_on_battery || !on_battery);
    if let Some(keep_awake) = app.try_state::<KeepAwakeState>() {
        let _ = keep_awake.apply(KEEP_AWAKE_OWNER, should_hold);
    }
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
    let mgr = app.state::<CrewReliabilityManager>();
    let _ = mgr.ensure_loaded(&app);
    let next = {
        let mut guard = mgr
            .state
            .lock()
            .map_err(|_| "CrewReliability lock poisoned".to_string())?;
        guard.launch_at_login = enabled;
        guard.clone()
    };
    if let Some(store) = app.try_state::<SessionStore>() {
        if let Ok(conn) = store.lock_conn() {
            let _ = save_prefs_db(&conn, &next);
        }
    }
    let _ = tauri::async_runtime::spawn_blocking(move || sync_launch_agent_plist(enabled)).await;
    Ok(next)
}

#[tauri::command]
pub async fn crew_get_reliability_state(app: AppHandle) -> Result<CrewReliabilityState, String> {
    let mgr = app.state::<CrewReliabilityManager>();
    let state = mgr.ensure_loaded(&app);
    let on_batt = tauri::async_runtime::spawn_blocking(is_on_battery_power)
        .await
        .unwrap_or(false);
    sync_keep_awake(&app, &state, on_batt);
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
        };
        save_prefs_db(&conn, &saved).unwrap();
        assert_eq!(load_prefs_db(&conn).unwrap(), saved);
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
