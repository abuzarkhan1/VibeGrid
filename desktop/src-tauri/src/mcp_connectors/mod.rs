//! Tauri glue for remote MCP connectors: bridge capability minting, the
//! provider CLI registrar, the system-browser opener and the UI event. The
//! host itself lives in `vibegrid_app_core::mcp_connectors::host` so GPUI shares
//! the same sign-in, storage and proxy code.

pub mod commands;

use std::path::Path;
use std::sync::Arc;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

use vibegrid_app_core::mcp_connectors::{
    host::{ConnectRequest, ConnectorEvents, ConnectorHost, ConnectorRegistrar},
    tokens::KeyringTokens,
    ConnectorView,
};

use crate::browser::bridge::ConnectorHandler;
use crate::browser::{sidecar_binary_named, BrowserHost};

/// Emitted whenever a connector's state changes; the payload is
/// `{"kind":"updated","connector":{…}}` or `{"kind":"removed","id":"…"}`.
pub const EVENT: &str = "vibegrid://mcp-connector";

const SIDECAR_STEM: &str = "vibegrid-connector";

impl ConnectorHandler for ConnectorHost {
    fn call(
        &self,
        connector: &str,
        instance: &str,
        method: &str,
        params: &Value,
    ) -> Result<Value, String> {
        self.forward(connector, instance, method, params)
    }

    fn open_stream(
        &self,
        connector: &str,
        instance: &str,
    ) -> Result<Box<dyn std::io::Read + Send>, String> {
        self.open_notification_stream(connector, instance)
    }
}

struct BridgeCapabilities {
    app: AppHandle,
}

impl ConnectorEvents for BridgeCapabilities {
    fn mint_capability(&self, connector: &str) -> Result<(String, String), String> {
        self.app
            .state::<BrowserHost>()
            .register_connector(connector)
    }

    fn revoke_capability(&self, connector: &str) {
        self.app.state::<BrowserHost>().revoke_connector(connector);
    }

    fn changed(&self, view: &ConnectorView) {
        let _ = self
            .app
            .emit(EVENT, json!({"kind": "updated", "connector": view}));
    }

    fn removed(&self, connector: &str) {
        let _ = self
            .app
            .emit(EVENT, json!({"kind": "removed", "id": connector}));
    }
}

struct CliRegistrar {
    app: AppHandle,
}

impl CliRegistrar {
    fn binary_path(&self, provider: &str) -> Option<String> {
        self.app
            .try_state::<crate::harness::HarnessHost>()?
            .runtime_binary_path(provider)
    }
}

impl ConnectorRegistrar for CliRegistrar {
    fn register(&self, name: &str, capability: &Path, cwd: &Path) -> Result<usize, String> {
        let sidecar = sidecar_binary_named(SIDECAR_STEM)
            .ok_or_else(|| "The connector sidecar is missing from this build.".to_string())?;
        let config =
            vibegrid_app_core::mcp_connectors::registration::provider_config(&sidecar, capability);
        vibegrid_app_core::mcp_connectors::registration::register(cwd, name, &config, &|provider| {
            self.binary_path(provider)
        })
    }

    fn unregister(&self, name: &str, cwd: &Path) {
        vibegrid_app_core::mcp_connectors::registration::unregister(cwd, name, &|provider| {
            self.binary_path(provider)
        });
    }
}

fn production(
    app: &AppHandle,
    directory: std::path::PathBuf,
    events: Arc<dyn ConnectorEvents>,
) -> ConnectorHost {
    ConnectorHost::new(directory, Arc::new(KeyringTokens::new()), events)
        .with_registrar(Arc::new(CliRegistrar { app: app.clone() }))
        .with_client_version(&app.package_info().version.to_string())
        .with_open(Arc::new(|url: &str| {
            open::that(url).map_err(|_| "VibeGrid could not open your browser.".to_string())
        }))
}

pub fn init(app: &AppHandle) -> Result<(), String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|_| "The connector directory is unavailable.".to_string())?
        .join("mcp-connectors");
    let events: Arc<dyn ConnectorEvents> = Arc::new(BridgeCapabilities { app: app.clone() });
    let host = Arc::new(production(app, directory, events));
    let handler: Arc<dyn ConnectorHandler> = host.clone();
    app.state::<BrowserHost>()
        .attach_connector_handler(handler)?;
    host.rehydrate();
    app.manage(host);
    Ok(())
}
