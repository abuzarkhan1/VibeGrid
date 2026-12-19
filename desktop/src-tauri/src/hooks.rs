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
