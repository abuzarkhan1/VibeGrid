//! Live proof for the hidden canvas render worker (R7).
//!
//! Builds a Tauri app with **no app windows** and drives the real agent tool
//! gateway (`canvas_create` → `canvas_put_view` → `canvas_read_styles` →
//! `canvas_screenshot`) against a real store. Because no window exists to
//! answer render requests, the Rust render hub must spawn the hidden
//! `canvas-render-worker` webview, wait for it to become ready, and route the
//! measure/screenshot requests through it.
//!
//! Run with `npm run native:proof:canvas-worker` after `npm run build:web`
//! (the proof embeds `dist/`, including `canvas-render-worker.html`).

use std::path::PathBuf;
use std::sync::mpsc;
use std::time::Duration;

use base64::Engine as _;
use serde::Serialize;
use serde_json::{json, Value};
use tauri::Manager;

use crate::canvas::{self, RenderHub, RENDER_WORKER_LABEL};
use crate::canvas_bridge::{self, CanvasBridgeHost, CanvasQaSettings};
use crate::canvas_locks::CanvasWorkLocks;
use crate::session_store::SessionStore;

const SESSION: &str = "canvas-worker-proof-session";
const WORK_ID: &str = "work-proof";
const FRAME_TITLE: &str = "Worker proof";
const FRAME_WIDTH: u64 = 240;
const FRAME_HEIGHT: u64 = 180;

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Report {
    no_app_windows_before: bool,
    no_app_windows_after: bool,
    worker_created: bool,
    worker_hidden: bool,
    worker_ready: bool,
    read_styles_ok: bool,
    read_styles_layers: usize,
    read_styles_has_font: bool,
    screenshot_ok: bool,
    screenshot_mime: Option<String>,
    screenshot_width: Option<u64>,
    screenshot_height: Option<u64>,
    screenshot_bytes: usize,
    screenshot_png_signature: bool,
    error: Option<String>,
}

impl Report {
    fn passed(&self) -> bool {
        self.no_app_windows_before
            && self.no_app_windows_after
            && self.worker_created
            && self.worker_hidden
            && self.worker_ready
            && self.read_styles_ok
            && self.read_styles_layers > 0
            && self.read_styles_has_font
            && self.screenshot_ok
            && self.screenshot_mime.as_deref() == Some("image/png")
            && self.screenshot_width == Some(FRAME_WIDTH)
            && self.screenshot_height == Some(FRAME_HEIGHT)
            && self.screenshot_png_signature
            && self.error.is_none()
    }
}

fn tool(app: &tauri::AppHandle, tool: &str, input: Value) -> Result<Value, String> {
    canvas_bridge::runtime_proof_tool(app, SESSION, tool, input)
}

fn app_window_labels(app: &tauri::AppHandle) -> Vec<String> {
    app.webview_windows()
        .into_keys()
        .filter(|label| label != RENDER_WORKER_LABEL)
        .collect()
}

fn exercise(app: tauri::AppHandle) -> Report {
    let mut report = Report::default();
    report.no_app_windows_before = app_window_labels(&app).is_empty();
    if let Err(error) = exercise_tools(&app, &mut report) {
        report.error = Some(error);
    }
    report.no_app_windows_after = app_window_labels(&app).is_empty();
    report
}

fn exercise_tools(app: &tauri::AppHandle, report: &mut Report) -> Result<(), String> {
    let created = tool(
        app,
        "canvas_create",
        json!({"id": WORK_ID, "title": "Worker Proof"}),
    )?;
    let work_id = created["workId"]
        .as_str()
        .ok_or("canvas_create returned no workId")?
        .to_string();
    let page_id = created["pageId"]
        .as_str()
        .ok_or("canvas_create returned no pageId")?
        .to_string();

    let put = tool(
        app,
        "canvas_put_view",
        json!({
            "workId": work_id,
            "pageId": page_id,
            "title": FRAME_TITLE,
            "x": 0,
            "y": 0,
            "width": FRAME_WIDTH,
            "height": FRAME_HEIGHT,
            "html": "<div style=\"padding: 16px; background-color: #102030\">\
                <h1 style=\"font-size: 24px; color: #ffffff\">Worker proof</h1>\
                <p style=\"font-size: 14px; color: #9ca3af\">Hidden render worker</p>\
                </div>"
        }),
    )?;
    let frame_id = put["frameId"]
        .as_str()
        .ok_or("canvas_put_view returned no frameId")?
        .to_string();

    if let Some(worker) = app.get_webview_window(RENDER_WORKER_LABEL) {
        report.worker_created = true;
        report.worker_hidden = worker.is_visible().map(|visible| !visible).unwrap_or(false);
    }
    report.worker_ready = app
        .try_state::<RenderHub>()
        .is_some_and(|hub| hub.worker_is_ready());

    let found = tool(
        app,
        "canvas_find_layers",
        json!({"workId": work_id, "frameId": frame_id, "query": FRAME_TITLE}),
    )?;
    let layer_id = found["matches"]
        .as_array()
        .and_then(|matches| matches.first())
        .and_then(|entry| entry.get("layerId"))
        .and_then(Value::as_str)
        .ok_or("canvas_find_layers returned no layer id")?
        .to_string();

    let styles = tool(
        app,
        "canvas_read_styles",
        json!({
            "workId": work_id,
            "pageId": page_id,
            "frameId": frame_id,
            "layerIds": [layer_id],
        }),
    )?;
    let layers = styles["layers"].as_array().cloned().unwrap_or_default();
    report.read_styles_layers = layers.len();
    report.read_styles_ok = !layers.is_empty();
    report.read_styles_has_font = layers.iter().any(|layer| {
        layer
            .get("styles")
            .and_then(Value::as_object)
            .is_some_and(|styles| {
                styles
                    .keys()
                    .any(|key| key.contains("font") || key.contains("color"))
            })
    });

    let shot = tool(
        app,
        "canvas_screenshot",
        json!({"workId": work_id, "pageId": page_id, "frameId": frame_id}),
    )?;
    let encoded = shot["dataBase64"].as_str().unwrap_or("");
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .unwrap_or_default();
    report.screenshot_bytes = bytes.len();
    report.screenshot_png_signature =
        bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]);
    report.screenshot_mime = shot["mimeType"].as_str().map(str::to_string);
    report.screenshot_width = shot["width"].as_u64();
    report.screenshot_height = shot["height"].as_u64();
    report.screenshot_ok = report.screenshot_png_signature && report.screenshot_bytes > 100;
    Ok(())
}

pub fn run(context: tauri::Context) -> Result<Value, String> {
    let (sender, receiver) = mpsc::channel::<Report>();
    let app = tauri::Builder::default()
        .manage(RenderHub::default())
        .manage(CanvasWorkLocks::default())
        .manage(canvas::ChatSelectionStore::default())
        .manage(CanvasBridgeHost::default())
        .manage(CanvasQaSettings::default())
        .invoke_handler(tauri::generate_handler![
            canvas::canvas_get,
            canvas::canvas_get_asset,
            canvas::canvas_font_catalog,
            canvas::canvas_submit_render,
            canvas::canvas_render_worker_ready,
        ])
        .setup(move |app| {
            let db_path: PathBuf = std::env::temp_dir().join(format!(
                "vibegrid-canvas-worker-proof-{}.sqlite",
                uuid::Uuid::new_v4().simple()
            ));
            let store = SessionStore::open(db_path.clone())
                .map_err(|error| format!("Could not open the proof store: {error}"))?;
            app.manage(store);
            let proof_app = app.handle().clone();
            std::thread::Builder::new()
                .name("canvas-worker-proof".into())
                .spawn(move || {
                    // Let the event loop settle with zero app windows before
                    // the first render request is issued.
                    std::thread::sleep(Duration::from_millis(250));
                    let report = exercise(proof_app.clone());
                    let code = i32::from(!report.passed());
                    let _ = sender.send(report);
                    proof_app.exit(code);
                })
                .map_err(|error| format!("Could not start the proof worker: {error}"))?;
            Ok(())
        })
        .build(context)
        .map_err(|error| error.to_string())?;
    let code = app.run_return(|_, _| {});
    let report = receiver
        .recv_timeout(Duration::from_secs(2))
        .map_err(|_| "The canvas worker proof exited without a report.")?;
    let value = serde_json::to_value(report).map_err(|error| error.to_string())?;
    if code != 0 {
        return Err(format!(
            "Canvas worker runtime proof failed with exit code {code}: {value}"
        ));
    }
    Ok(value)
}
