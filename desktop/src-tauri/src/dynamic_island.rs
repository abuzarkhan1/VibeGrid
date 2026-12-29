use serde_json::Value;
use std::{collections::BTreeMap, sync::Mutex};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, Window};

const ISLAND_LABEL: &str = "crew-dynamic-island";
const ISLAND_EVENT: &str = "crew_dynamic_island_state";
const COMPACT_W: f64 = 296.0;
const COMPACT_H: f64 = 48.0;
const EXPANDED_W: f64 = 460.0;
const MAX_H: f64 = 550.0;

#[derive(Default)]
struct Activity {
    windows: BTreeMap<String, Vec<Value>>,
    expanded: Option<f64>,
    detached: bool,
    notch: f64,
    idle_owners: std::collections::BTreeSet<String>,
    floating: bool,
    force_notch: bool,
}

impl Activity {
    fn rows(&self) -> Vec<Value> {
        let mut rows: BTreeMap<&str, Value> = BTreeMap::new();
        for (owner, batch) in &self.windows {
            for item in batch {
                let Some(id) = item["id"].as_str() else {
                    continue;
                };
                let mut entry = item.clone();
                entry["owner"] = owner.clone().into();
                let better =
                    |row: &Value| (row["requestId"].is_number(), row["sessionId"].is_string());
                if rows.get(id).is_none_or(|old| better(&entry) > better(old)) {
                    rows.insert(id, entry);
                }
            }
        }
        rows.into_values().collect()
    }

    fn replace(&mut self, owner: &str, rows: Vec<Value>) {
        if rows.is_empty() {
            self.windows.remove(owner);
        } else {
            self.windows.insert(owner.to_owned(), rows);
        }
        if self.windows.is_empty() {
            self.expanded = None;
            self.detached = false;
        }
    }
}

#[derive(Default)]
pub struct DynamicIslandStore(Mutex<Activity>);

fn coordinates(x: i32, y: i32, width: u32, panel: f64, scale: f64) -> PhysicalPosition<i32> {
    PhysicalPosition::new(
        x + (width as i32 - (panel * scale).round() as i32).max(0) / 2,
        y + (5.0 * scale).round() as i32,
    )
}

#[cfg(target_os = "macos")]
fn place_mac(
    app: &AppHandle,
    monitor: &tauri::Monitor,
    expanded: Option<f64>,
    detached: bool,
) -> Option<f64> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{
        NSFloatingWindowLevel, NSMainMenuWindowLevel, NSScreen,
        NSWindowCollectionBehavior as Behavior,
    };
    use objc2_foundation::{NSPoint, NSRect, NSSize};
    let screens = NSScreen::screens(MainThreadMarker::new()?);
    let primary = screens.firstObject()?.frame();
    let origin = monitor.position().to_logical::<f64>(monitor.scale_factor());
    let screen = screens.iter().find(|screen| {
        let f = screen.frame();
        (f.origin.x - origin.x).abs() < 1.
            && (primary.size.height - f.origin.y - f.size.height - origin.y).abs() < 1.
    })?;
    let native = crate::macos::ns_window(&app.get_window(ISLAND_LABEL)?)?;
    let f = screen.frame();
    let top = f.origin.y + f.size.height;
    let mut center = f.origin.x + f.size.width / 2.;
    let mut width = COMPACT_W;
    let mut notch = 0.;
    let (floating, force_notch) = {
        let store = app.state::<DynamicIslandStore>();
        let state = store.0.lock().unwrap();
        (state.floating, state.force_notch)
    };
    if !floating && !detached && objc2::available!(macos = 12.0) && screen.safeAreaInsets().top > 0.
    {
        let left = screen.auxiliaryTopLeftArea();
        let right = screen.auxiliaryTopRightArea();
        let start = left.origin.x + left.size.width;
        let gap = right.origin.x - start;
        if gap > 0. && gap < f.size.width / 2. {
            center = start + gap / 2.;
            width = gap + 116.;
            notch = screen.safeAreaInsets().top.ceil();
        }
    }
    if force_notch && !floating && !detached && notch == 0. {
        notch = COMPACT_H;
        width = width.max(300.);
    }
    native.setCollectionBehavior(
        Behavior::CanJoinAllSpaces
            | Behavior::FullScreenAuxiliary
            | Behavior::Stationary
            | Behavior::IgnoresCycle,
    );
    native.setLevel(if notch > 0. {
        NSMainMenuWindowLevel + 3
    } else {
        NSFloatingWindowLevel
    });
    let (w, h) = match expanded {
        Some(h) => (EXPANDED_W, h.clamp(108., MAX_H)),
        None if notch > 0. => (width, notch),
        None => (COMPACT_W, COMPACT_H),
    };
    let visible = screen.visibleFrame();
    let y = if detached {
        visible.origin.y + (visible.size.height - h) / 2.
    } else if notch > 0. {
        top - h
    } else {
        visible.origin.y + visible.size.height - h - 5.
    };
    native.setFrame_display(
        NSRect::new(
            NSPoint::new((center - w / 2.).round(), y.round()),
            NSSize::new(w, h),
        ),
        true,
    );
    Some(notch)
}

#[tauri::command]
pub fn dynamic_island_notch(app: AppHandle) -> f64 {
    app.state::<DynamicIslandStore>().0.lock().unwrap().notch
}

fn resize(app: &AppHandle, expanded: Option<f64>, monitor: Option<tauri::Monitor>) {
    let Some(win) = app.get_webview_window(ISLAND_LABEL) else {
        return;
    };
    let (width, height) = match expanded {
        Some(h) => (EXPANDED_W, h.clamp(108.0, MAX_H)),
        None => (COMPACT_W, COMPACT_H),
    };
    let monitor = monitor
        .or_else(|| win.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());
    let detached = app.state::<DynamicIslandStore>().0.lock().unwrap().detached;
    #[cfg(target_os = "macos")]
    if let Some(notch) = monitor
        .as_ref()
        .and_then(|m| place_mac(app, m, expanded, detached))
    {
        let store = app.state::<DynamicIslandStore>();
        let changed = {
            let mut state = store.0.lock().unwrap();
            std::mem::replace(&mut state.notch, notch) != notch
        };
        if changed {
            let _ = win.emit("island-notch", notch);
        }
        return;
    }
    let _ = win.set_size(LogicalSize::new(width, height));
    if detached {
        let _ = win.center();
        return;
    }
    if let Some(m) = monitor {
        let area = m.work_area();
        let position = coordinates(
            area.position.x,
            area.position.y,
            area.size.width,
            width,
            m.scale_factor(),
        );
        // EXTERNAL(Tao): On macOS Tao converts physical positions using the window's old screen scale.
        #[cfg(target_os = "macos")]
        let position = position.to_logical::<f64>(m.scale_factor());
        let _ = win.set_position(position);
    }
}

pub fn workspace_moved(app: &AppHandle, label: &str) {
    let expanded = {
        let store = app.state::<DynamicIslandStore>();
        let state = store.0.lock().unwrap();
        if state.detached || !state.windows.contains_key(label) {
            return;
        }
        state.expanded
    };
    let Some(target) = app
        .get_window(label)
        .and_then(|w| w.current_monitor().ok().flatten())
    else {
        return;
    };
    let Some(win) = app.get_webview_window(ISLAND_LABEL) else {
        return;
    };
    if win.current_monitor().ok().flatten().is_none_or(|m| {
        m.position() != target.position() || m.scale_factor() != target.scale_factor()
    }) {
        resize(app, expanded, Some(target));
    }
}

fn present(app: &AppHandle) -> Result<(), String> {
    let (rows, idle) = {
        let store = app.state::<DynamicIslandStore>();
        let state = store.0.lock().unwrap();
        (state.rows(), !state.idle_owners.is_empty())
    };
    if rows.is_empty() && !idle {
        if let Some(win) = app.get_webview_window(ISLAND_LABEL) {
            let _ = win.hide();
            let _ = app.emit_to(ISLAND_LABEL, ISLAND_EVENT, rows);
        }
        return Ok(());
    }
    let win = match app.get_webview_window(ISLAND_LABEL) {
        Some(win) => win,
        None => {
            let created = tauri::WebviewWindowBuilder::new(
                app,
                ISLAND_LABEL,
                tauri::WebviewUrl::App("dynamic-island.html".into()),
            )
            .title("VibeGrid Island")
            .inner_size(COMPACT_W, COMPACT_H)
            .decorations(false)
            .transparent(true)
            .always_on_top(true)
            .focused(false)
            .visible(false)
            .skip_taskbar(true)
            .resizable(false)
            .shadow(false)
            .content_protected(true)
            .build()
            .map_err(|e| e.to_string())?;
            #[cfg(target_os = "macos")]
            if let Some(window) = app.get_window(ISLAND_LABEL) {
                crate::quick_composer::make_panel(&window);
            }
            created
        }
    };
    win.set_ignore_cursor_events(rows.is_empty())
        .map_err(|e| e.to_string())?;
    if !win.is_visible().unwrap_or(false) {
        let owners = rows
            .iter()
            .filter_map(|row| app.get_window(row["owner"].as_str()?));
        let monitor = owners
            .clone()
            .find(|w| w.is_focused().unwrap_or(false))
            .or_else(|| owners.into_iter().next())
            .and_then(|w| w.current_monitor().ok().flatten());
        resize(app, None, monitor);
        #[cfg(target_os = "macos")]
        if let Some(panel) = app
            .get_window(ISLAND_LABEL)
            .and_then(|w| crate::macos::ns_window(&w))
        {
            panel.orderFrontRegardless();
        } else {
            win.show().map_err(|e| e.to_string())?;
        }
        #[cfg(not(target_os = "macos"))]
        win.show().map_err(|e| e.to_string())?;
    }
    app.emit_to(ISLAND_LABEL, ISLAND_EVENT, rows)
        .map_err(|e| e.to_string())
}

pub fn window_closed(app: &AppHandle, label: &str) {
    let store = app.state::<DynamicIslandStore>();
    let mut state = store.0.lock().unwrap();
    if !state.idle_owners.remove(label) && !state.windows.contains_key(label) {
        return;
    }
    state.replace(label, Vec::new());
    drop(state);
    let _ = present(app);
}

#[tauri::command]
pub async fn dynamic_island_push_state(
    app: AppHandle,
    window: Window,
    rows: Vec<Value>,
    idle: Option<bool>,
    floating: Option<bool>,
    force_notch: Option<bool>,
) -> Result<(), String> {
    if !crate::window::is_workspace_window(window.label()) {
        return Err("Workspace required".into());
    }
    let owner = window.label().to_owned();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        if handle.get_window(&owner).is_none() {
            return;
        }
        let store = handle.state::<DynamicIslandStore>();
        let mut state = store.0.lock().unwrap();
        let changed = state.floating != floating.unwrap_or(false)
            || state.force_notch != force_notch.unwrap_or(false);
        state.force_notch = force_notch.unwrap_or(false);
        state.floating = floating.unwrap_or(false);
        if idle == Some(true) {
            state.idle_owners.insert(owner.clone());
        } else {
            state.idle_owners.remove(&owner);
        }
        let empty = rows.is_empty();
        state.replace(&owner, rows);
        let expanded = state.expanded;
        drop(state);
        if changed || empty {
            resize(&handle, expanded, None);
        }

        if let Err(e) = present(&handle) {
            eprintln!("Island presentation failed: {e}");
        }
    })
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn dynamic_island_get_state(app: AppHandle, window: Window) -> Vec<Value> {
    if window.label() != ISLAND_LABEL {
        return Vec::new();
    }
    app.state::<DynamicIslandStore>().0.lock().unwrap().rows()
}

#[tauri::command]
pub fn dynamic_island_set_interactive(
    app: AppHandle,
    window: Window,
    interactive: bool,
    height: Option<f64>,
    detached: Option<bool>,
) {
    if window.label() != ISLAND_LABEL {
        return;
    }
    let detached = interactive && detached.unwrap_or(false);
    let expanded = interactive.then_some(if detached {
        MAX_H
    } else {
        height.unwrap_or(MAX_H)
    });
    let store = app.state::<DynamicIslandStore>();
    let mut state = store.0.lock().unwrap();
    if state.windows.is_empty() || (state.expanded == expanded && state.detached == detached) {
        return;
    }
    state.detached = detached;
    state.expanded = expanded;
    drop(state);
    resize(&app, expanded, None);
}

fn valid_action(rows: &[Value], action: &Value) -> bool {
    let row = &action["row"];
    let live = rows.iter().find(|r| {
        ["owner", "id", "sessionId", "teammateId", "taskId"]
            .iter()
            .all(|k| r[*k] == row[*k])
    });
    match action["kind"].as_str() {
        Some("open") => live.is_some(),
        Some("send" | "stop") => live.is_some_and(|r| {
            r["taskId"].is_null()
                && r["chat"]["busy"].is_boolean()
                && r["chat"]["busy"] == row["chat"]["busy"]
                && r["turn"].is_string()
                && r["turn"] == row["turn"]
                && r["mode"] == row["mode"]
        }),
        Some("approve" | "answer") => live == Some(row),
        _ => false,
    }
}

#[tauri::command]
pub fn dynamic_island_action(app: AppHandle, window: Window, action: Value) -> Result<(), String> {
    let row = &action["row"];
    let rows = app.state::<DynamicIslandStore>().0.lock().unwrap().rows();
    if window.label() != ISLAND_LABEL || !valid_action(&rows, &action) {
        return Err("Activity changed. Review the latest request.".into());
    }
    let target = row["owner"]
        .as_str()
        .and_then(|label| app.get_window(label))
        .ok_or("Workspace closed")?;
    if action["kind"] == "open" {
        let _ = target.unminimize();
        let _ = target.show();
        let _ = target.set_focus();
    }
    app.emit_to(target.label(), "crew_dynamic_island_action", action)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn chat_controls_follow_streaming_text_but_never_cross_turns_or_owners() {
        let mut row = json!({"owner":"main","id":"s:x","sessionId":"x","turn":"user-a","mode":"working","chat":{"busy":true,"lines":[]}});
        let action = json!({"kind":"stop","row":row});
        row["chat"]["lines"] = json!(["new text"]);
        assert!(valid_action(&[row.clone()], &action));
        for (key, changed) in [
            ("turn", "user-b"),
            ("owner", "session-2"),
            ("mode", "approval"),
            ("sessionId", "y"),
            ("taskId", "worker"),
        ] {
            let mut stale = row.clone();
            stale[key] = changed.into();
            assert!(!valid_action(&[stale], &action));
        }
        row["chat"] = Value::Null;
        assert!(!valid_action(&[row], &action));
    }

    #[test]
    fn centers_with_scaled_and_negative_monitor_origins() {
        assert_eq!(
            coordinates(-1920, 20, 1920, 400.0, 1.0),
            PhysicalPosition::new(-1160, 25)
        );
        assert_eq!(
            coordinates(100, 0, 2880, 296.0, 2.0),
            PhysicalPosition::new(1244, 10)
        );
        assert_eq!(coordinates(0, 0, 300, 400.0, 1.0).x, 0);
    }
    #[test]
    fn pending_worker_request_wins_over_a_mirrored_crew_task() {
        let mut state = Activity::default();
        state.replace("main", vec![json!({"id":"t:build","mode":"working"})]);
        state.replace(
            "session-2",
            vec![json!({"id":"t:build","mode":"approval","sessionId":"w","requestId":0})],
        );
        assert_eq!(state.rows().len(), 1);
        assert_eq!(state.rows()[0]["owner"], "session-2");
        state.replace("session-2", vec![]);
        assert_eq!(state.rows()[0]["mode"], "working");
    }
    #[test]
    fn merges_windows_and_preserves_interaction_until_the_last_row_leaves() {
        let mut state = Activity::default();
        let task = json!({"id":"t:task"});
        state.replace("main", vec![task.clone()]);
        state.expanded = Some(220.0);
        state.replace("session-2", vec![task, json!({"id":"s:chat"})]);
        assert_eq!(state.rows().len(), 2);
        assert_eq!(state.rows()[0]["owner"], "session-2");
        assert_eq!(state.rows()[1]["owner"], "main");
        state.replace("main", vec![]);
        assert_eq!(state.rows()[1]["owner"], "session-2");
        assert_eq!(state.expanded, Some(220.0));
        state.replace("session-2", vec![]);
        assert!(state.rows().is_empty());
        assert_eq!(state.expanded, None);
    }
}
