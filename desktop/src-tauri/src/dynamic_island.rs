use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Size, WebviewUrl,
    WebviewWindowBuilder,
};

const ISLAND_LABEL: &str = "crew-dynamic-island";
const ISLAND_EVENT: &str = "crew_dynamic_island_state";
const IDLE_W: f64 = 160.0;
const IDLE_H: f64 = 36.0;
const COMPACT_W: f64 = 248.0;
const COMPACT_H: f64 = 48.0;
const EXPANDED_W: f64 = 396.0;
const EXPANDED_H: f64 = 220.0;

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DynamicIslandState {
    pub mode: String,
    pub teammate_id: Option<String>,
    pub teammate_name: Option<String>,
    pub summary: Option<String>,
    pub pending_count: u32,
    pub request_id: Option<i64>,
    pub session_id: Option<String>,
}

#[derive(Default)]
pub struct DynamicIslandStore {
    enabled: Mutex<bool>,
    state: Mutex<DynamicIslandState>,
}

pub(crate) fn compute_top_center_x(monitor_width_logical: f64, window_width: f64) -> f64 {
    ((monitor_width_logical - window_width) / 2.0).max(0.0)
}

fn position_island(app: &AppHandle, width: f64, height: f64) {
    let Some(win) = app.get_webview_window(ISLAND_LABEL) else {
        return;
    };
    let _ = win.set_size(Size::Logical(LogicalSize::new(width, height)));
    if let Ok(Some(monitor)) = win.primary_monitor() {
        let scale = monitor.scale_factor().max(1.0);
        let mon_w = monitor.size().width as f64 / scale;
        let x = compute_top_center_x(mon_w, width);
        let _ = win.set_position(tauri::Position::Logical(LogicalPosition::new(x, 8.0)));
    }
}

pub(crate) fn should_show_island(enabled: bool, mode: &str) -> bool {
    enabled && !mode.is_empty() && mode != "idle"
}

fn ensure_island_window(app: &AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(ISLAND_LABEL) {
        let _ = win.set_ignore_cursor_events(false);
        let _ = win.show();
        position_island(app, COMPACT_W, COMPACT_H);
        return Ok(());
    }
    let url = WebviewUrl::App("dynamic-island.html".into());
    let win = WebviewWindowBuilder::new(app, ISLAND_LABEL, url)
        .title("Crew Island")
        .inner_size(COMPACT_W, COMPACT_H)
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(false)
        .build()
        .map_err(|e| e.to_string())?;
    let _ = win.set_ignore_cursor_events(false);
    position_island(app, COMPACT_W, COMPACT_H);
    Ok(())
}

#[tauri::command]
pub fn dynamic_island_set_enabled(app: AppHandle, enabled: bool) -> Result<bool, String> {
    let state = if let Some(store) = app.try_state::<DynamicIslandStore>() {
        if let Ok(mut guard) = store.enabled.lock() {
            *guard = enabled;
        }
        store.state.lock().map(|st| st.clone()).unwrap_or_default()
    } else {
        DynamicIslandState::default()
    };
    if should_show_island(enabled, &state.mode) {
        ensure_island_window(&app)?;
        let _ = app.emit_to(ISLAND_LABEL, ISLAND_EVENT, &state);
    } else if let Some(win) = app.get_webview_window(ISLAND_LABEL) {
        let _ = win.hide();
    }
    Ok(enabled)
}

#[tauri::command]
pub fn dynamic_island_push_state(
    app: AppHandle,
    payload: DynamicIslandState,
) -> Result<(), String> {
    let enabled = if let Some(store) = app.try_state::<DynamicIslandStore>() {
        if let Ok(mut guard) = store.state.lock() {
            *guard = payload.clone();
        }
        store.enabled.lock().map(|g| *g).unwrap_or(false)
    } else {
        false
    };
    if should_show_island(enabled, &payload.mode) {
        ensure_island_window(&app)?;
        position_island(&app, COMPACT_W, COMPACT_H);
    } else if let Some(win) = app.get_webview_window(ISLAND_LABEL) {
        if win.is_visible().unwrap_or(true) {
            position_island(&app, IDLE_W, IDLE_H);
            let _ = win.hide();
        }
    }
    let _ = app.emit_to(ISLAND_LABEL, ISLAND_EVENT, &payload);
    Ok(())
}

#[tauri::command]
pub fn dynamic_island_get_state(app: AppHandle) -> Result<DynamicIslandState, String> {
    if let Some(store) = app.try_state::<DynamicIslandStore>() {
        if let Ok(guard) = store.state.lock() {
            return Ok(guard.clone());
        }
    }
    Ok(DynamicIslandState {
        mode: "idle".to_string(),
        ..DynamicIslandState::default()
    })
}

#[tauri::command]
pub fn dynamic_island_set_interactive(app: AppHandle, interactive: bool) -> Result<(), String> {
    let (enabled, mode) = app
        .try_state::<DynamicIslandStore>()
        .map(|s| {
            let enabled = s.enabled.lock().map(|g| *g).unwrap_or(false);
            let mode = s.state.lock().map(|st| st.mode.clone()).unwrap_or_default();
            (enabled, mode)
        })
        .unwrap_or((false, "idle".to_string()));
    if !should_show_island(enabled, &mode) {
        if let Some(win) = app.get_webview_window(ISLAND_LABEL) {
            let _ = win.hide();
        }
        return Ok(());
    }
    if interactive {
        position_island(&app, EXPANDED_W, EXPANDED_H);
    } else {
        position_island(&app, COMPACT_W, COMPACT_H);
    }
    if let Some(win) = app.get_webview_window(ISLAND_LABEL) {
        let _ = win.set_ignore_cursor_events(false);
    }
    Ok(())
}

#[tauri::command]
pub fn dynamic_island_action(app: AppHandle, action: serde_json::Value) -> Result<(), String> {
    if let Some(target) = crate::window::primary_workspace_window(&app) {
        let _ = app.emit_to(target.label(), "crew_dynamic_island_action", &action);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn centers_island_horizontally_on_monitor() {
        assert_eq!(compute_top_center_x(1440.0, 248.0), 596.0);
        assert_eq!(compute_top_center_x(300.0, 396.0), 0.0);
    }

    #[test]
    fn default_island_state_starts_clean_and_idle_dimensions_fit_compactly() {
        let state = DynamicIslandState::default();
        assert_eq!(state.pending_count, 0);
        assert!(state.teammate_id.is_none());
        const {
            assert!(IDLE_W < COMPACT_W && COMPACT_W < EXPANDED_W);
            assert!(IDLE_H < COMPACT_H && COMPACT_H < EXPANDED_H);
        }
    }

    #[test]
    fn hides_island_while_idle_or_disabled_and_shows_when_active() {
        assert!(!should_show_island(false, "working"));
        assert!(!should_show_island(false, "approval"));
        assert!(!should_show_island(false, "idle"));
        assert!(!should_show_island(true, "idle"));
        assert!(!should_show_island(true, ""));
        assert!(should_show_island(true, "working"));
        assert!(should_show_island(true, "approval"));
        assert!(should_show_island(true, "question"));
        assert!(should_show_island(true, "message"));
        assert!(should_show_island(true, "failed"));
    }
}
