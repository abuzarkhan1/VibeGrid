//! Native, trusted telemetry helpers. These commands are the host's only way
//! to report action lifecycles, consent and policy outcomes without exposing
//! any session text or arbitrary target to the webview.
use serde::Serialize;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionEvent {
    event_id: String,
    event_name: String,
    occurred_at: String,
    platform: String,
    app_version: String,
    pub feature: String,
    pub action: String,
    pub outcome: Option<String>,
    pub duration_ms: Option<u64>,
    pub run_id: Option<String>,
    pub schedule_type: Option<String>,
    pub kind_label: Option<String>,
    pub provider: Option<String>,
}

pub(crate) fn new_event(feature: &str, action: &str, app: &tauri::AppHandle) -> ActionEvent {
    ActionEvent {
        event_id: uuid::Uuid::new_v4().to_string(),
        event_name: "feature_action".into(),
        occurred_at: timestamp(),
        platform: platform().into(),
        app_version: app.package_info().version.to_string(),
        feature: feature.into(),
        action: action.into(),
        outcome: None,
        duration_ms: None,
        run_id: None,
        schedule_type: None,
        kind_label: None,
        provider: None,
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

fn platform() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "linux") {
        "linux"
    } else {
        "other"
    }
}

fn timestamp() -> String {
    time::OffsetDateTime::from_unix_timestamp_nanos(now_ms() as i128 * 1_000_000)
        .unwrap_or(time::OffsetDateTime::UNIX_EPOCH)
        .format(&time::format_description::well_known::Rfc3339)
        .unwrap_or_default()
}

/// Records the outcome of an action lifecycle with correlation ids.
#[allow(clippy::too_many_arguments)]
pub(crate) fn complete_action(
    app: &tauri::AppHandle,
    feature: &str,
    action: &str,
    outcome: &str,
    duration_ms: Option<u64>,
    schedule_type: Option<&str>,
    kind_label: Option<&str>,
    provider: Option<&str>,
    run_id: Option<&str>,
) {
    let mut event = new_event(feature, action, app);
    event.outcome = Some(outcome.into());
    event.duration_ms = duration_ms;
    event.schedule_type = schedule_type.map(str::to_owned);
    event.kind_label = kind_label.map(str::to_owned);
    event.provider = provider.map(str::to_owned);
    event.run_id = run_id.map(str::to_owned);
    let installation = identity(app);
    tauri::async_runtime::spawn(async move {
        if let Some(installation) = installation {
            let body = serde_json::json!({
                "installationId": installation.installation_id,
                "installationKey": installation.installation_key,
                "schemaVersion": 1,
                "events": [event],
            });
            let _ = crate::telemetry::deliver_json(
                serde_json::to_string(&body).unwrap_or_default(),
                false,
            )
            .await;
        }
    });
}

fn identity(app: &tauri::AppHandle) -> Option<vibegrid_app_core::feedback::InstallationIdentity> {
    crate::telemetry::consent::analytics_identity(app.clone())
}

/// Records an opt-in change through the same trusted host transport.
#[tauri::command]
pub async fn consent_record(
    installation: vibegrid_app_core::feedback::InstallationIdentity,
    kind: String,
    granted: bool,
) -> Result<(), String> {
    if !matches!(
        kind.as_str(),
        "analytics" | "cost" | "crash" | "diagnostics"
    ) {
        return Err("Invalid consent kind".into());
    }
    if installation.installation_id.is_empty() || installation.installation_key.is_empty() {
        return Err("Consent requires an analytics identity".into());
    }
    let body = serde_json::json!({
        "installationId": installation.installation_id,
        "installationKey": installation.installation_key,
        "kind": kind,
        "granted": granted,
        "source": "settings",
    });
    let endpoint = crate::telemetry::endpoint().ok_or("Analytics is unavailable in this build")?;
    let url = format!("{endpoint}/consent");
    let payload =
        serde_json::to_string(&body).map_err(|_| "Consent could not be recorded".to_string())?;
    let agent = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout(std::time::Duration::from_secs(8))
        .build();
    tauri::async_runtime::spawn_blocking(move || {
        agent
            .post(&url)
            .set("Content-Type", "application/json")
            .send_string(&payload)
            .map(|_| ())
            .map_err(|_| "Consent could not be recorded".to_string())
    })
    .await
    .map_err(|_| "Consent could not be recorded".to_string())?
}

/// Fetch a fresh trusted count. A heartbeat sends the actual supervised
/// process state, not a timestamp approximation.
#[tauri::command]
pub async fn heartbeat_send(
    app: tauri::AppHandle,
    installation: vibegrid_app_core::feedback::InstallationIdentity,
    active_turns: u32,
    queued_turns: u32,
    provider: Option<String>,
) -> Result<(), String> {
    let body = serde_json::json!({
        "installationId": installation.installation_id,
        "installationKey": installation.installation_key,
        "schemaVersion": 1,
        "events": [{
            "eventId": uuid::Uuid::new_v4().to_string(),
            "eventName": "heartbeat",
            "occurredAt": timestamp(),
            "platform": platform(),
            "appVersion": app.package_info().version.to_string(),
            "provider": provider,
            "activeTurns": active_turns,
            "queuedTurns": queued_turns,
        }],
    });
    crate::telemetry::deliver_json(
        serde_json::to_string(&body).map_err(|_| "Heartbeat delivery failed")?,
        false,
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::timestamp;

    #[test]
    fn timestamps_are_rfc3339() {
        let stamp = timestamp();
        assert!(
            time::OffsetDateTime::parse(&stamp, &time::format_description::well_known::Rfc3339)
                .is_ok(),
            "{stamp}"
        );
    }
}
