use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Size, WebviewUrl,
    WebviewWindowBuilder,
};

const DOCK_LABEL: &str = "crew-agent-dock";
const RAIL_W: f64 = 72.0;
const RAIL_H: f64 = 420.0;
const EXPANDED_W: f64 = 368.0;
const EXPANDED_H: f64 = 460.0;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentDockConfig {
    pub enabled: bool,
    pub edge: String,
    pub auto_hide: bool,
}

pub(crate) fn sanitize_detached_kind(kind: &str) -> Result<&'static str, String> {
    match kind.trim() {
        "teammate" => Ok("teammate"),
        "channel" => Ok("channel"),
        _ => Err("Invalid detached target kind".to_string()),
    }
}

pub(crate) fn compute_edge_position(
    monitor_w: f64,
    monitor_h: f64,
    edge: &str,
    win_w: f64,
    win_h: f64,
) -> (f64, f64) {
    let x = if edge == "left" {
        6.0
    } else {
        (monitor_w - win_w - 6.0).max(0.0)
    };
    let y = ((monitor_h - win_h) / 2.0).max(28.0);
    (x, y)
}

fn position_dock(app: &AppHandle, edge: &str, expanded: bool) {
    let Some(win) = app.get_webview_window(DOCK_LABEL) else {
        return;
    };
    let (w, h) = if expanded {
        (EXPANDED_W, EXPANDED_H)
    } else {
        (RAIL_W, RAIL_H)
    };
    let _ = win.set_size(Size::Logical(LogicalSize::new(w, h)));
    if let Ok(Some(monitor)) = win.primary_monitor() {
        let scale = monitor.scale_factor().max(1.0);
        let mon_w = monitor.size().width as f64 / scale;
        let mon_h = monitor.size().height as f64 / scale;
        let (x, y) = compute_edge_position(mon_w, mon_h, edge, w, h);
        let _ = win.set_position(tauri::Position::Logical(LogicalPosition::new(x, y)));
    }
}

#[tauri::command]
pub fn agent_dock_set_config(
    app: AppHandle,
    config: AgentDockConfig,
) -> Result<AgentDockConfig, String> {
    if !config.enabled {
        if let Some(win) = app.get_webview_window(DOCK_LABEL) {
            let _ = win.hide();
        }
        return Ok(config);
    }
    if let Some(win) = app.get_webview_window(DOCK_LABEL) {
        let _ = win.show();
    } else {
        let url = WebviewUrl::App("agent-dock.html".into());
        let _ = WebviewWindowBuilder::new(&app, DOCK_LABEL, url)
            .title("Crew Dock")
            .inner_size(RAIL_W, RAIL_H)
            .decorations(false)
            .transparent(true)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .shadow(false)
            .build()
            .map_err(|e| e.to_string())?;
    }
    position_dock(&app, &config.edge, false);
    let _ = app.emit_to(DOCK_LABEL, "crew_agent_dock_config", &config);
    Ok(config)
}

#[tauri::command]
pub fn agent_dock_set_interactive(
    app: AppHandle,
    interactive: bool,
    edge: Option<String>,
) -> Result<(), String> {
    position_dock(&app, edge.as_deref().unwrap_or("right"), interactive);
    Ok(())
}

#[tauri::command]
pub fn agent_dock_action(app: AppHandle, action: serde_json::Value) -> Result<(), String> {
    if let Some(target) = crate::window::primary_workspace_window(&app) {
        let _ = app.emit_to(target.label(), "crew_agent_dock_action", &action);
    }
    Ok(())
}

#[tauri::command]
pub fn crew_open_detached_window(
    app: AppHandle,
    target_kind: String,
    target_id: String,
) -> Result<String, String> {
    let clean_kind = sanitize_detached_kind(&target_kind)?;
    let safe_id: String = target_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(40)
        .collect();
    if safe_id.is_empty() {
        return Err("Invalid target id".to_string());
    }
    let label = format!("crew-detached-{}-{}", clean_kind, safe_id);
    if let Some(win) = app.get_webview_window(&label) {
        let _ = win.show();
        let _ = win.set_focus();
        return Ok(label);
    }
    let path = format!(
        "index.html?detached=crew&kind={}&id={}",
        clean_kind, safe_id
    );
    let url = WebviewUrl::App(path.into());
    WebviewWindowBuilder::new(&app, &label, url)
        .title(format!("VibeGrid · {}", safe_id))
        .inner_size(760.0, 680.0)
        .min_inner_size(420.0, 420.0)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(label)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_detached_kind_and_computes_edge_coords() {
        assert_eq!(sanitize_detached_kind("teammate").unwrap(), "teammate");
        assert_eq!(sanitize_detached_kind("channel").unwrap(), "channel");
        assert!(sanitize_detached_kind("../evil").is_err());

        let (rx, ry) = compute_edge_position(1440.0, 900.0, "right", 72.0, 420.0);
        assert_eq!(rx, 1362.0);
        assert_eq!(ry, 240.0);
        let (lx, _) = compute_edge_position(1440.0, 900.0, "left", 72.0, 420.0);
        assert_eq!(lx, 6.0);
    }

    #[test]
    fn clamps_dock_coordinates_on_small_monitors_and_rejects_empty_kind() {
        let (rx, ry) = compute_edge_position(60.0, 200.0, "right", 72.0, 420.0);
        assert_eq!(rx, 0.0);
        assert_eq!(ry, 28.0);
        assert!(sanitize_detached_kind("").is_err());
        assert!(sanitize_detached_kind("shell").is_err());
    }
}
