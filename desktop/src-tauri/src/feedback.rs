use tauri::AppHandle;
use vibegrid_app::feedback::{self, Client, InstallationIdentity, ThreadContext};

fn same_origin(feedback: &str, analytics: &str) -> bool {
    match (url::Url::parse(feedback), url::Url::parse(analytics)) {
        (Ok(a), Ok(b)) => a.origin() == b.origin(),
        _ => false,
    }
}

/// The collector route on the same origin as the compiled-in telemetry
/// endpoint. The endpoint carries `/api/telemetry`, so appending a path to it
/// produces the wrong URL; the path is replaced instead.
fn collector_url(analytics: &str, path: &str) -> Result<String, String> {
    let mut url = url::Url::parse(analytics)
        .map_err(|_| "Analytics is unavailable in this build".to_string())?;
    if url.cannot_be_a_base() || !matches!(url.scheme(), "https" | "http") {
        return Err("Analytics is unavailable in this build".into());
    }
    url.set_path(path);
    url.set_query(None);
    url.set_fragment(None);
    Ok(url.into())
}

/// Delivers one feedback report through the host, so the webview never needs a
/// CORS grant and the app version comes from the bundle rather than the page.
#[tauri::command]
pub async fn feedback_submit(
    app: AppHandle,
    category: Option<String>,
    details: String,
    context: ThreadContext,
    client: Client,
    installation: Option<InstallationIdentity>,
    contact_consent: Option<bool>,
) -> Result<Option<String>, String> {
    let version = app.package_info().version.to_string();
    let mut submission = feedback::submission(
        category.as_deref(),
        &details,
        context,
        client,
        &version,
        vibegrid_app::time::now_ms(),
    )?;
    let endpoint = feedback::endpoint()?;
    if installation.is_some() {
        let analytics =
            crate::telemetry::endpoint().ok_or("Analytics is unavailable in this build")?;
        if !same_origin(&endpoint, analytics) {
            return Err(
                "Feedback and analytics must use the same secure service to link this report"
                    .into(),
            );
        }
    }
    submission.installation = installation;
    submission.contact_consent = contact_consent;
    let delivered =
        tauri::async_runtime::spawn_blocking(move || feedback::submit(&submission, &endpoint))
            .await
            .map_err(|error| error.to_string())?;
    if let Err(error) = &delivered {
        crate::diagnostics::record_error("feedback-submit", error);
    }
    delivered
}

/// Uploads one redacted diagnostic attachment to the report this installation
/// just filed. The host redacts it again, logs access and expires it in seven
/// days, and only reports filed with contact consent accept attachments.
#[tauri::command]
pub async fn feedback_attachment_upload(
    installation: InstallationIdentity,
    feedback_id: String,
    filename: String,
    content: String,
) -> Result<(), String> {
    if feedback_id.len() != 36
        || filename.is_empty()
        || filename.len() > 120
        || content.is_empty()
        || content.chars().count() > 20_000
    {
        return Err("The attachment was rejected.".into());
    }
    let analytics = crate::telemetry::endpoint().ok_or("Analytics is unavailable in this build")?;
    let url = collector_url(analytics, "/api/feedback/report-attachments")?;
    let body = serde_json::json!({
        "installationId": installation.installation_id,
        "installationKey": installation.installation_key,
        "feedbackId": feedback_id,
        "filename": filename,
        "content": content,
        "consent": true,
    });
    let payload =
        serde_json::to_string(&body).map_err(|_| "The attachment was rejected".to_string())?;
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
                    format!("The attachment was rejected ({code}).")
                }
                ureq::Error::Transport(_) => "The attachment could not be uploaded.".to_string(),
            })
    })
    .await
    .map_err(|_| "The attachment could not be uploaded".to_string())?
}

/// Fetch pending in-app replies for the same installation that filed them.
/// Only reports with contact consent are returned; fetching marks them delivered.
#[tauri::command]
pub async fn feedback_replies(
    installation: InstallationIdentity,
) -> Result<Vec<serde_json::Value>, String> {
    let analytics = crate::telemetry::endpoint().ok_or("Analytics is unavailable in this build")?;
    let url = collector_url(analytics, "/api/feedback/replies")?;
    let body = serde_json::json!({
        "installationId": installation.installation_id,
        "installationKey": installation.installation_key,
    });
    let payload = serde_json::to_string(&body).map_err(|_| "Could not load replies".to_string())?;
    let agent = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout(std::time::Duration::from_secs(8))
        .build();
    tauri::async_runtime::spawn_blocking(move || {
        let response = agent
            .post(&url)
            .set("Content-Type", "application/json")
            .send_string(&payload)
            .map_err(|_| "Could not load replies".to_string())?;
        use std::io::Read;
        let mut text = String::new();
        response
            .into_reader()
            .take(32 * 1024 + 1)
            .read_to_string(&mut text)
            .map_err(|_| "Could not load replies".to_string())?;
        let value: serde_json::Value =
            serde_json::from_str(&text).map_err(|_| "Could not load replies".to_string())?;
        Ok(value["messages"].as_array().cloned().unwrap_or_default())
    })
    .await
    .map_err(|_| "Could not load replies".to_string())?
}

#[cfg(test)]
mod tests {
    use super::{collector_url, same_origin};

    #[test]
    fn collector_routes_replace_the_endpoint_path() {
        assert_eq!(
            collector_url(
                "https://collector.example.com/api/telemetry",
                "/api/feedback/replies"
            )
            .unwrap(),
            "https://collector.example.com/api/feedback/replies"
        );
        assert_eq!(
            collector_url(
                "http://127.0.0.1:3100/api/telemetry",
                "/api/feedback/report-attachments"
            )
            .unwrap(),
            "http://127.0.0.1:3100/api/feedback/report-attachments"
        );
        assert!(collector_url("not a url", "/api/feedback/replies").is_err());
        assert!(collector_url("mailto:owner@example.com", "/api/feedback/replies").is_err());
    }

    #[test]
    fn linking_requires_the_same_origin() {
        assert!(same_origin(
            "https://example.com/api/feedback",
            "https://example.com/api/telemetry"
        ));
        assert!(!same_origin(
            "https://other.example/api/feedback",
            "https://example.com/api/telemetry"
        ));
        assert!(!same_origin(
            "http://example.com/api/feedback",
            "https://example.com/api/telemetry"
        ));
        assert!(!same_origin(
            "not a url",
            "https://example.com/api/telemetry"
        ));
    }
}
