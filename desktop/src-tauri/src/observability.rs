use serde::Serialize;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Emitter;

pub(crate) const TELEMETRY_ACTION_EVENT: &str = "telemetry:action";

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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub outcome: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub run_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub schedule_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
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
    if !crate::telemetry::consent::analytics_consent_enabled(app) {
        return;
    }
    let mut event = new_event(feature, action, app);
    if !outcome.is_empty() && !action.ends_with("_started") {
        event.outcome = Some(outcome.to_owned());
    }
    event.duration_ms = duration_ms;
    event.schedule_type = schedule_type.map(str::to_owned);
    event.kind_label = kind_label.map(str::to_owned);
    event.provider = provider.map(str::to_owned);
    event.run_id = run_id.map(str::to_owned);
    let _ = app.emit(TELEMETRY_ACTION_EVENT, event);
}

#[tauri::command]
pub async fn consent_record(
    installation: vibegrid_app::feedback::InstallationIdentity,
    kind: String,
    granted: bool,
) -> Result<(), String> {
    if !matches!(
        kind.as_str(),
        "analytics" | "cost" | "crash" | "diagnostics"
    ) {
        return Err("Invalid consent kind".into());
    }
    if !crate::telemetry::consent::is_valid_identity(&installation) {
        return Err("Consent requires a valid installation identity".into());
    }
    let body = serde_json::json!({
        "installationId": installation.installation_id,
        "installationKey": installation.installation_key,
        "kind": kind,
        "granted": granted,
        "source": "settings",
    });
    let endpoint = crate::telemetry::endpoint().ok_or("Analytics is unavailable in this build")?;
    let url = crate::telemetry::collector_url(endpoint, "/api/consent")?;
    let payload =
        serde_json::to_string(&body).map_err(|_| "Consent could not be recorded".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let agent = ureq::AgentBuilder::new()
            .redirects(0)
            .timeout(std::time::Duration::from_secs(8))
            .build();
        agent
            .post(&url)
            .set("Content-Type", "application/json")
            .send_string(&payload)
            .map(|_| ())
            .map_err(|error| match error {
                ureq::Error::Status(code, _) => {
                    format!("Consent could not be recorded ({code})")
                }
                ureq::Error::Transport(_) => "Consent could not be recorded".to_string(),
            })
    })
    .await
    .map_err(|_| "Consent could not be recorded".to_string())?
}

#[cfg(test)]
mod tests {
    use super::{timestamp, ActionEvent};

    #[test]
    fn timestamps_are_rfc3339() {
        let stamp = timestamp();
        assert!(
            time::OffsetDateTime::parse(&stamp, &time::format_description::well_known::Rfc3339)
                .is_ok(),
            "{stamp}"
        );
    }

    #[test]
    fn action_event_omits_none_fields_instead_of_serializing_null() {
        let event = ActionEvent {
            event_id: uuid::Uuid::new_v4().to_string(),
            event_name: "feature_action".into(),
            occurred_at: timestamp(),
            platform: "macos".into(),
            app_version: "0.18.0".into(),
            feature: "debugger".into(),
            action: "debug_session_started".into(),
            outcome: None,
            duration_ms: None,
            run_id: None,
            schedule_type: None,
            kind_label: None,
            provider: None,
        };
        let value = serde_json::to_value(&event).unwrap();
        let obj = value.as_object().unwrap();
        for optional in [
            "outcome",
            "durationMs",
            "runId",
            "scheduleType",
            "kindLabel",
            "provider",
        ] {
            assert!(
                !obj.contains_key(optional),
                "{optional} must be omitted, not null"
            );
        }
        assert_eq!(value["eventName"], "feature_action");
        assert_eq!(value["feature"], "debugger");
    }
}
