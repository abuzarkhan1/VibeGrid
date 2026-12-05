//! External MCP access: the loopback service lives in
//! `vibegrid_app_core::external::host`; this module only pumps its events into the
//! webview and exposes the settings commands.

use std::sync::{Arc, Weak};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State};

use vibegrid_app_core::external::host::{Event, ExternalHost, IntegrationView};

/// Emitted to the workspace window when an outside client calls a tool.
pub const REQUEST_EVENT: &str = "vibegrid-external-request";
const CHANGE_EVENT: &str = "vibegrid://external";
const SIDECAR_STEM: &str = "vibegrid-external";

pub fn init(app: &AppHandle) -> Result<(), String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|_| "The external access directory is unavailable.".to_string())?;
    let binary = crate::browser::sidecar_binary_named(SIDECAR_STEM)
        .map(|path| path.to_string_lossy().into_owned())
        .unwrap_or_else(|| SIDECAR_STEM.to_string());
    let (host, events) = ExternalHost::open(directory, binary)?;
    let weak: Weak<ExternalHost> = Arc::downgrade(&host);
    app.manage(host);
    let handle = app.clone();
    std::thread::spawn(move || {
        while let Ok(event) = events.recv_blocking() {
            let Some(host) = weak.upgrade() else {
                break;
            };
            match event {
                Event::Request(call) => {
                    let Some(window) = handle.get_webview_window("main") else {
                        host.respond(&call.id, json!({"ok": false, "error": "Open VibeGrid."}));
                        continue;
                    };
                    if let Err(error) = window.emit(REQUEST_EVENT, call.event()) {
                        host.respond(
                            &call.id,
                            json!({"ok": false, "error": format!("VibeGrid could not answer: {error}")}),
                        );
                    }
                }
                Event::Changed => {
                    let _ = handle.emit(CHANGE_EVENT, json!({"kind": "changed"}));
                }
            }
        }
    });
    Ok(())
}

#[tauri::command]
pub fn external_integrations(host: State<'_, Arc<ExternalHost>>) -> Vec<IntegrationView> {
    host.list()
}

#[tauri::command]
pub fn external_create(
    host: State<'_, Arc<ExternalHost>>,
    name: String,
    project_ids: Vec<String>,
    scopes: Vec<String>,
    expiry_days: i64,
) -> Result<Value, String> {
    host.create(&name, project_ids, scopes, expiry_days)
}

#[tauri::command]
pub fn external_pairing(host: State<'_, Arc<ExternalHost>>, id: String) -> Result<Value, String> {
    host.regenerate(&id)
}

#[tauri::command]
pub fn external_revoke(host: State<'_, Arc<ExternalHost>>, id: String) -> Result<(), String> {
    host.revoke(&id)
}

#[tauri::command]
pub fn external_audit(host: State<'_, Arc<ExternalHost>>, limit: usize) -> Value {
    host.audit(limit)
}

#[tauri::command]
pub fn external_respond(host: State<'_, Arc<ExternalHost>>, id: String, response: Value) -> bool {
    host.respond(&id, response)
}
