use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::Duration;
use tauri::{AppHandle, Manager};

use super::webviews::BrowserWebviews;

const BOOTSTRAP: &str = include_str!("annotation_script.js");
const CALL_TIMEOUT: Duration = Duration::from_secs(8);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserAnnotation {
    pub id: String,
    pub url_path: String,
    pub selector: String,
    pub tag: String,
    pub role: String,
    pub name: Option<String>,
    pub text: Option<String>,
    pub fingerprint: String,
    pub comment: String,
    pub committed_at: u64,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnnotationCollect {
    pub annotations: Vec<BrowserAnnotation>,
    pub page_url: Option<String>,
}

fn resolve_pane(app: &AppHandle, session: &str) -> Result<String, String> {
    let host = app.state::<super::BrowserHost>();
    host.with(|registry| {
        registry
            .panes_for(session)
            .first()
            .map(|pane| pane.id.clone())
            .ok_or_else(|| "No browser pane for this session".to_string())
    })?
}

fn eval_on(app: &AppHandle, pane: &str, script: &str) -> Result<Value, String> {
    app.state::<BrowserWebviews>()
        .eval_json(pane, script, CALL_TIMEOUT)
}

fn inject(app: &AppHandle, pane: &str, script: &str) -> Result<(), String> {
    app.state::<BrowserWebviews>().eval(pane, script)
}

const ANNOTATIONS_API: &str = "window.__vibeAnnotations";

// EXTERNAL(Tauri): Synchronous #[tauri::command] handlers execute on the main thread run loop
// that also delivers webview eval callbacks, so awaiting a script result inside them would
// deadlock.
#[tauri::command]
pub fn browser_annotate_start(app: AppHandle, session_id: String) -> Result<(), String> {
    let pane = resolve_pane(&app, &session_id)?;
    inject(&app, &pane, BOOTSTRAP)?;
    inject(&app, &pane, &format!("{ANNOTATIONS_API}.start();"))?;
    Ok(())
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnnotateCollectInput {
    #[serde(default)]
    markers: Option<Value>,
}

#[tauri::command]
pub async fn browser_annotate_collect(
    app: AppHandle,
    session_id: String,
    input: Option<AnnotateCollectInput>,
) -> Result<AnnotationCollect, String> {
    let pane = resolve_pane(&app, &session_id)?;
    let raw = eval_on(
        &app,
        &pane,
        &format!("{ANNOTATIONS_API} ? {ANNOTATIONS_API}.collect() : null;"),
    )?;
    let body = if raw.is_null() {
        inject(&app, &pane, BOOTSTRAP)?;
        eval_on(&app, &pane, &format!("{ANNOTATIONS_API}.start();"))?;
        eval_on(&app, &pane, &format!("{ANNOTATIONS_API}.collect();"))?
    } else {
        raw
    };
    let body = body.as_str().unwrap_or("{}").to_string();
    let parsed: Value =
        serde_json::from_str(&body).map_err(|error| format!("annotation payload: {error}"))?;
    let page_url = parsed
        .get("url")
        .and_then(Value::as_str)
        .map(str::to_string);
    let mut annotations = Vec::new();
    if let Some(list) = parsed.get("annotations").and_then(Value::as_array) {
        for entry in list {
            match serde_json::from_value::<BrowserAnnotation>(entry.clone()) {
                Ok(annotation) => annotations.push(annotation),
                Err(error) => {
                    eprintln!("vibegrid: dropping malformed annotation: {error}");
                }
            }
        }
    }
    if let Some(markers) = input.and_then(|input| input.markers) {
        let markers = serde_json::to_string(&markers).unwrap_or_else(|_| "[]".to_string());
        let _ = eval_on(
            &app,
            &pane,
            &format!("{ANNOTATIONS_API}.project({markers});"),
        );
    }
    Ok(AnnotationCollect {
        annotations,
        page_url,
    })
}

#[tauri::command]
pub fn browser_annotate_stop(app: AppHandle, session_id: String) -> Result<(), String> {
    let pane = resolve_pane(&app, &session_id)?;
    let _ = inject(
        &app,
        &pane,
        &format!("{ANNOTATIONS_API} ? {ANNOTATIONS_API}.stop() : null;"),
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn annotation_payload_deserializes_camel_case() {
        let value: BrowserAnnotation = serde_json::from_value(serde_json::json!({
            "id": "ann_1",
            "urlPath": "/settings",
            "selector": "#save",
            "tag": "button",
            "role": "button",
            "name": "Save changes",
            "text": "Save changes",
            "fingerprint": "fnv1a64:0123abcd",
            "comment": "This must ask before saving",
            "committedAt": 1_700_000_000_000u64
        }))
        .unwrap();
        assert_eq!(value.url_path, "/settings");
        assert_eq!(value.committed_at, 1_700_000_000_000);
    }
}
