//! Tauri commands behind the Connectors settings surface. Every return value
//! is a `ConnectorView` or a preset; token and capability material stay in the
//! host process.

use std::sync::Arc;

use tauri::State;
use vibegrid_app_core::mcp_connectors::{catalog, catalog::Preset, ConnectorView};

use super::{ConnectRequest, ConnectorHost};

#[tauri::command]
pub fn connector_presets() -> Vec<Preset> {
    catalog::presets().to_vec()
}

#[tauri::command]
pub fn connector_list(host: State<'_, Arc<ConnectorHost>>) -> Result<Vec<ConnectorView>, String> {
    host.list()
}

#[tauri::command]
pub fn connector_status(
    host: State<'_, Arc<ConnectorHost>>,
    id: String,
) -> Result<ConnectorView, String> {
    host.view(&id)
}

#[tauri::command]
pub async fn connector_connect(
    host: State<'_, Arc<ConnectorHost>>,
    preset: Option<String>,
    url: Option<String>,
    client_id: Option<String>,
) -> Result<ConnectorView, String> {
    let host = host.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        host.connect_blocking(ConnectRequest {
            preset,
            url,
            client_id,
        })
    })
    .await
    .map_err(|_| "The connector sign-in was interrupted.".to_string())?
}

#[tauri::command]
pub async fn connector_disconnect(
    host: State<'_, Arc<ConnectorHost>>,
    id: String,
) -> Result<(), String> {
    let host = host.inner().clone();
    tauri::async_runtime::spawn_blocking(move || host.disconnect_blocking(&id))
        .await
        .map_err(|_| "The connector could not be disconnected.".to_string())?
}
