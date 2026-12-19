use tauri::{AppHandle, Manager};

use crate::fs::path_to_js;

#[tauri::command]
pub async fn chat_workspace(app: AppHandle, session_id: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let data = app.path().app_data_dir().map_err(|e| e.to_string())?;
        vibegrid_app::chat_workspace::chat_workspace(&data, &session_id).map(|dir| path_to_js(&dir))
    })
    .await
    .map_err(|e| e.to_string())?
}
