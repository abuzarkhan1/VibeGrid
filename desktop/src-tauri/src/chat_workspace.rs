//! Resolve and create the folder a projectless chat runs in, so an agent with no
//! project never writes into the user's home directory.

use tauri::{AppHandle, Manager};

use crate::fs::path_to_js;

/// `data/chats/<session id>`, created on first use. The id is validated by the
/// core helper, so a junk id is refused rather than turned into a path.
#[tauri::command]
pub async fn chat_workspace(app: AppHandle, session_id: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let data = app.path().app_data_dir().map_err(|e| e.to_string())?;
        vibegrid_app_core::chat_workspace::chat_workspace(&data, &session_id)
            .map(|dir| path_to_js(&dir))
    })
    .await
    .map_err(|e| e.to_string())?
}
