use std::path::PathBuf;
use vibegrid_app::feedback::InstallationIdentity;

const CONSENT_FILE: &str = "analytics-consent-v1";
const IDENTITY_FILE: &str = "analytics-installation-v1.json";

fn path(app: &tauri::AppHandle) -> Option<PathBuf> {
    tauri::Manager::path(app)
        .app_data_dir()
        .ok()
        .map(|dir| dir.join(CONSENT_FILE))
}

fn identity_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    tauri::Manager::path(app)
        .app_data_dir()
        .ok()
        .map(|dir| dir.join(IDENTITY_FILE))
}

#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct ConsentState {
    enabled: bool,
    crash: bool,
    diagnostics: bool,
    cost: bool,
}

#[derive(Clone, Debug, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TelemetryStatus {
    enabled: bool,
    crash: bool,
    diagnostics: bool,
    cost: bool,
    installation_id: Option<String>,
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
    analytics_consent_enabled(&app)
}

pub(crate) fn analytics_consent_enabled(app: &tauri::AppHandle) -> bool {
    state(app).enabled
}

fn record_remote_consent(app: &tauri::AppHandle, kind: &'static str, enabled: bool) {
    if let Some(identity) = identity_raw(app) {
        tauri::async_runtime::spawn(async move {
            let _ = crate::observability::consent_record(identity, kind.to_owned(), enabled).await;
        });
    }
}

#[tauri::command]
pub fn analytics_set_enabled(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    let mut state = state(&app);
    let changed = state.enabled != enabled;
    state.enabled = enabled;
    save(&app, &state)?;
    if changed {
        record_remote_consent(&app, "analytics", enabled);
    }
    Ok(())
}

#[tauri::command]
pub fn crash_consent_set_enabled(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    let mut state = state(&app);
    let changed = state.crash != enabled;
    state.crash = enabled;
    save(&app, &state)?;
    if changed {
        record_remote_consent(&app, "crash", enabled);
    }
    Ok(())
}

#[tauri::command]
pub fn diagnostics_consent_set_enabled(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    let mut state = state(&app);
    let changed = state.diagnostics != enabled;
    state.diagnostics = enabled;
    save(&app, &state)?;
    if changed {
        record_remote_consent(&app, "diagnostics", enabled);
    }
    Ok(())
}

#[tauri::command]
pub fn cost_consent_set_enabled(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    let mut state = state(&app);
    let changed = state.cost != enabled;
    state.cost = enabled;
    save(&app, &state)?;
    if changed {
        record_remote_consent(&app, "cost", enabled);
    }
    Ok(())
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TelemetryDevice {
    arch: &'static str,
    os_version: Option<String>,
}

#[tauri::command]
pub fn telemetry_device() -> TelemetryDevice {
    TelemetryDevice {
        arch: crate::crash_report::arch(),
        os_version: os_release(),
    }
}

#[cfg(target_os = "macos")]
fn os_release() -> Option<String> {
    let version = objc2_foundation::NSProcessInfo::processInfo().operatingSystemVersion();
    Some(format!("{}.{}", version.majorVersion, version.minorVersion))
}

#[cfg(target_os = "linux")]
fn os_release() -> Option<String> {
    let release = std::fs::read_to_string("/etc/os-release").ok()?;
    let field = |name: &str| {
        release.lines().find_map(|line| {
            line.strip_prefix(name)?
                .strip_prefix('=')
                .map(|value| value.trim_matches('"').to_owned())
        })
    };
    let label = format!(
        "{} {}",
        field("ID")?,
        field("VERSION_ID").unwrap_or_default()
    );
    Some(label.trim().chars().take(64).collect())
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn os_release() -> Option<String> {
    None
}

#[tauri::command]
pub fn telemetry_status(app: tauri::AppHandle) -> TelemetryStatus {
    let state = state(&app);
    TelemetryStatus {
        enabled: state.enabled,
        crash: state.crash,
        diagnostics: state.diagnostics,
        cost: state.cost,
        installation_id: local_identity(&app).map(|identity| identity.installation_id),
    }
}

#[tauri::command]
pub fn analytics_identity(app: tauri::AppHandle) -> Option<InstallationIdentity> {
    identity_raw(&app)
}

pub(crate) fn crash_enabled(app: &tauri::AppHandle) -> bool {
    state(app).crash
}

pub(crate) fn local_identity(app: &tauri::AppHandle) -> Option<InstallationIdentity> {
    let path = identity_path(app)?;
    std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<InstallationIdentity>(&raw).ok())
        .filter(is_valid_identity)
}

pub(crate) fn is_valid_identity(identity: &InstallationIdentity) -> bool {
    uuid::Uuid::parse_str(&identity.installation_id)
        .map(|id| id.to_string() == identity.installation_id)
        .unwrap_or(false)
        && identity.installation_key.len() == 64
        && identity
            .installation_key
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn generate_identity() -> InstallationIdentity {
    InstallationIdentity {
        installation_id: uuid::Uuid::new_v4().to_string(),
        installation_key: format!(
            "{}{}",
            uuid::Uuid::new_v4().simple(),
            uuid::Uuid::new_v4().simple()
        ),
    }
}

pub(crate) fn ensure_identity(
    app: &tauri::AppHandle,
    adopt: Option<InstallationIdentity>,
) -> InstallationIdentity {
    if let Some(existing) = local_identity(app) {
        return existing;
    }
    let identity = adopt
        .filter(is_valid_identity)
        .unwrap_or_else(generate_identity);
    if let Some(path) = identity_path(app) {
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(path, serde_json::to_string(&identity).unwrap_or_default());
    }
    identity
}

#[tauri::command]
pub fn telemetry_sync_identity(
    app: tauri::AppHandle,
    legacy: Option<InstallationIdentity>,
) -> InstallationIdentity {
    ensure_identity(&app, legacy)
}

fn identity_raw(app: &tauri::AppHandle) -> Option<InstallationIdentity> {
    Some(ensure_identity(app, None))
}

#[cfg(test)]
mod tests {
    use super::{generate_identity, is_valid_identity};
    use vibegrid_app::feedback::InstallationIdentity;

    #[test]
    fn generated_keys_are_64_lowercase_hex_with_canonical_uuid() {
        for _ in 0..32 {
            let identity = generate_identity();
            assert!(is_valid_identity(&identity), "{identity:?}");
            assert_eq!(identity.installation_key.len(), 64);
            assert!(identity
                .installation_key
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)));
        }
        assert_ne!(
            generate_identity().installation_key,
            generate_identity().installation_key
        );
    }

    #[test]
    fn legacy_dashed_key_and_non_canonical_ids_are_rejected() {
        let dashed = InstallationIdentity {
            installation_id: uuid::Uuid::new_v4().to_string(),
            installation_key: format!("{}{}", uuid::Uuid::new_v4(), uuid::Uuid::new_v4()),
        };
        assert_eq!(dashed.installation_key.len(), 72);
        assert!(!is_valid_identity(&dashed));
        assert!(!is_valid_identity(&InstallationIdentity {
            installation_id: uuid::Uuid::new_v4().simple().to_string(),
            installation_key: "a".repeat(64),
        }));
        assert!(is_valid_identity(&InstallationIdentity {
            installation_id: uuid::Uuid::new_v4().to_string(),
            installation_key: "0123456789abcdef".repeat(4),
        }));
    }
}
