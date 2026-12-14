//! Tauri commands for the workspace hook system.
//!
//! Storage and process execution live in `vibegrid_app::hooks` so they can be
//! tested without a running webview. Commands only expose the validated
//! workspace config file and a bounded single-command runner.
use vibegrid_app::hooks::{load_config, run_hook, save_config, HookRunRequest, HookRunResult};

#[tauri::command]
pub async fn hooks_config_load(cwd: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || load_config(&cwd))
        .await
        .map_err(|error| format!("Hook config load was interrupted: {error}"))?
}

#[tauri::command]
pub async fn hooks_config_save(cwd: String, config: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || save_config(&cwd, &config))
        .await
        .map_err(|error| format!("Hook config save was interrupted: {error}"))?
}

#[tauri::command]
pub async fn hooks_run(request: HookRunRequest) -> Result<HookRunResult, String> {
    tauri::async_runtime::spawn_blocking(move || run_hook(&request))
        .await
        .map_err(|error| format!("Hook run was interrupted: {error}"))
}
