//! Local diagnostics: a capped, redacted error ring plus a bundle export.
//! Nothing is uploaded; the bundle is written to a folder the user picks.

use crate::harness::HarnessHost;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::Instant;
use tauri::{AppHandle, Manager, State};
use vibegrid_app_core::diagnostics::{self, AppInfo, Buffer, Bundle};

static BUFFER: OnceLock<Mutex<Buffer>> = OnceLock::new();
static STARTED: OnceLock<Instant> = OnceLock::new();

pub(crate) fn start() {
    STARTED.get_or_init(Instant::now);
}

fn buffer() -> &'static Mutex<Buffer> {
    BUFFER.get_or_init(|| Mutex::new(Buffer::new(diagnostics::BUFFER_CAPACITY)))
}

fn home() -> Option<String> {
    std::env::var("HOME").ok()
}

pub(crate) fn record_error(code: &str, message: &str) {
    let home = home();
    let mut buffer = buffer().lock().unwrap_or_else(|error| error.into_inner());
    buffer.record(
        code,
        message,
        home.as_deref(),
        vibegrid_app_core::time::now_ms(),
    );
}

/// Frontend warnings and errors land in the same ring as host failures.
#[tauri::command]
pub fn diagnostics_record(code: String, message: String) {
    record_error(&code, &message);
}

#[tauri::command]
pub async fn diagnostics_export(
    app: AppHandle,
    folder: String,
    state: Option<Value>,
    harness: State<'_, HarnessHost>,
) -> Result<String, String> {
    let folder = PathBuf::from(folder);
    if !folder.is_dir() {
        return Err("Choose a folder that exists.".into());
    }
    let data = app.path().app_data_dir().ok();
    let storage = data
        .as_deref()
        .map(diagnostics::storage_usage)
        .unwrap_or_default();
    let mut state = state.unwrap_or_else(|| json!({}));
    if let Value::Object(map) = &mut state {
        map.insert("storage".into(), Value::Array(storage));
    }
    let uptime_s = STARTED
        .get()
        .map(|started| started.elapsed().as_secs())
        .unwrap_or(0);
    let errors = buffer()
        .lock()
        .map(|buffer| buffer.snapshot())
        .unwrap_or_default();
    let bundle = Bundle {
        created_ms: vibegrid_app_core::time::now_ms(),
        app: AppInfo::new(&app.package_info().version.to_string(), uptime_s),
        providers: diagnostics::provider_rows(harness.binary_paths()),
        state,
        errors,
    };
    let home = home();
    let written = tauri::async_runtime::spawn_blocking(move || {
        diagnostics::write_bundle(&folder, &bundle, home.as_deref())
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error| error.to_string())?;
    Ok(written.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recorded_errors_are_redacted_before_they_reach_the_ring() {
        let Some(home) = home() else {
            return;
        };
        record_error(
            "unit-test",
            &format!("write failed at {home}/work/app.rs with sk-ant-api03-AbC123def456"),
        );
        let entries = buffer()
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .snapshot();
        let last = entries.last().unwrap();
        assert_eq!(last.code, "unit-test");
        assert!(!last.message.contains(&home), "kept the home path");
        assert!(last.message.contains("~/work/app.rs"));
        assert!(!last.message.contains("sk-ant"), "kept a token");
    }
}
