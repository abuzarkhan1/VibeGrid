//! Consent is persisted locally through the host, mirrored to the collector
//! only when analytics is enabled. The webview cannot forge it.
use std::path::PathBuf;
use tauri::Manager;

const CONSENT_FILE: &str = "analytics-consent-v1";

fn path(app: &tauri::AppHandle) -> Option<PathBuf> {
    tauri::Manager::path(app)
        .app_data_dir()
        .ok()
        .map(|dir| dir.join(CONSENT_FILE))
}

#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ConsentState {
    enabled: bool,
    crash: bool,
    diagnostics: bool,
}

fn state(app: &tauri::AppHandle) -> ConsentState {
    path(app)
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn save(app: &tauri::AppHandle, state: &ConsentState) -> Result<(), String> {
    let path = path(app).ok_or("Analytics settings are unavailable")?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|_| "Analytics settings are unavailable")?;
    }
    std::fs::write(path, serde_json::to_string(state).unwrap_or_default())
        .map_err(|_| "Could not save the analytics setting".to_string())
}

#[tauri::command]
pub fn analytics_enabled(app: tauri::AppHandle) -> bool {
    state(&app).enabled
}

#[tauri::command]
pub fn analytics_set_enabled(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    let mut state = state(&app);
    state.enabled = enabled;
    save(&app, &state)?;
    let identity = identity_raw(&app);
    if let Some(identity) = identity {
        tauri::async_runtime::spawn(async move {
            let _ =
                crate::observability::consent_record(identity, "analytics".into(), enabled).await;
        });
    }
    Ok(())
}

#[tauri::command]
pub fn crash_consent_set_enabled(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    let mut state = state(&app);
    state.crash = enabled;
    save(&app, &state)?;
    let identity = identity_raw(&app);
    if let Some(identity) = identity {
        tauri::async_runtime::spawn(async move {
            let _ = crate::observability::consent_record(identity, "crash".into(), enabled).await;
        });
    }
    Ok(())
}

#[tauri::command]
pub fn diagnostics_consent_set_enabled(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    let mut state = state(&app);
    state.diagnostics = enabled;
    save(&app, &state)?;
    let identity = identity_raw(&app);
    if let Some(identity) = identity {
        tauri::async_runtime::spawn(async move {
            let _ =
                crate::observability::consent_record(identity, "diagnostics".into(), enabled).await;
        });
    }
    Ok(())
}

#[tauri::command]
pub fn analytics_identity(
    app: tauri::AppHandle,
) -> Option<vibegrid_app_core::feedback::InstallationIdentity> {
    identity_raw(&app)
}

/// The crash toggle is independent of analytics: sharing a crash needs only this
/// consent. The collector learns about a change only when the app also has an
/// analytics identity to attach it to.
pub(crate) fn crash_enabled(app: &tauri::AppHandle) -> bool {
    state(app).crash
}

fn identity_raw(
    app: &tauri::AppHandle,
) -> Option<vibegrid_app_core::feedback::InstallationIdentity> {
    if !analytics_enabled(app.clone()) {
        return None;
    }
    let path = app
        .path()
        .app_data_dir()
        .ok()?
        .join("analytics-installation-v1.json");
    let stored = std::fs::read_to_string(&path)
        .ok()
        .and_then(|raw| {
            serde_json::from_str::<vibegrid_app_core::feedback::InstallationIdentity>(&raw).ok()
        })
        .filter(|identity| {
            !identity.installation_id.is_empty() && !identity.installation_key.is_empty()
        });
    if let Some(identity) = stored {
        return Some(identity);
    }
    let identity = vibegrid_app_core::feedback::InstallationIdentity {
        installation_id: uuid::Uuid::new_v4().to_string(),
        installation_key: uuid::Uuid::new_v4().to_string() + &uuid::Uuid::new_v4().to_string(),
    };
    let _ = std::fs::write(path, serde_json::to_string(&identity).unwrap_or_default());
    Some(identity)
}
