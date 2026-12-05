//! Tauri commands for the per-project, git-versioned Library. All storage and
//! git logic lives in `vibegrid_app_core::library`; these commands only resolve the
//! app-data root for a project and forward. Secrets never leave the host.
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use tauri::{AppHandle, Manager};
use vibegrid_app_core::library::{
    self as core, LibraryCommit, LibraryEntry, LibrarySearchResult, LibraryStatus,
};

type SearchKey = (String, String);
static ACTIVE_SEARCHES: Mutex<Option<HashMap<SearchKey, Arc<AtomicBool>>>> = Mutex::new(None);

fn begin_search(cwd: &str, search_id: &str) -> Arc<AtomicBool> {
    let token = Arc::new(AtomicBool::new(false));
    if let Ok(mut active) = ACTIVE_SEARCHES.lock() {
        let searches = active.get_or_insert_with(HashMap::new);
        if let Some(previous) =
            searches.insert((cwd.to_string(), search_id.to_string()), token.clone())
        {
            previous.store(true, Ordering::Release);
        }
    }
    token
}

fn finish_search(cwd: &str, search_id: &str, token: &Arc<AtomicBool>) {
    if let Ok(mut active) = ACTIVE_SEARCHES.lock() {
        if let Some(searches) = active.as_mut() {
            let key = (cwd.to_string(), search_id.to_string());
            if searches
                .get(&key)
                .is_some_and(|current| Arc::ptr_eq(current, token))
            {
                searches.remove(&key);
            }
        }
    }
}

fn cancel_search(cwd: &str, search_id: &str) {
    if let Ok(mut active) = ACTIVE_SEARCHES.lock() {
        if let Some(searches) = active.as_mut() {
            if let Some(token) = searches.remove(&(cwd.to_string(), search_id.to_string())) {
                token.store(true, Ordering::Release);
            }
        }
    }
}

/// Resolve (and on first use seed) the library root for a project cwd.
fn root_for(app: &AppHandle, cwd: &str) -> Result<PathBuf, String> {
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let root = core::library_root(&data_dir, cwd);
    let key = core::project_key(cwd);
    core::ensure_repo(&root, &key).map_err(|e| e.to_string())?;
    Ok(root)
}

#[tauri::command(async)]
pub fn library_list(
    app: AppHandle,
    cwd: String,
    relative: Option<String>,
) -> Result<Vec<LibraryEntry>, String> {
    let root = root_for(&app, &cwd)?;
    core::list(&root, relative.as_deref()).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn library_cancel_search(cwd: String, search_id: String) {
    cancel_search(&cwd, &search_id);
}

#[tauri::command(async)]
pub async fn library_search(
    app: AppHandle,
    cwd: String,
    query: String,
    search_id: String,
) -> Result<LibrarySearchResult, String> {
    let token = begin_search(&cwd, &search_id);
    let worker_token = token.clone();
    let result = async {
        let root = root_for(&app, &cwd)?;
        crate::background_work::read(move || core::search(&root, &query, Some(&worker_token))).await
    }
    .await;
    finish_search(&cwd, &search_id, &token);
    match result {
        Ok(result) => result.map_err(|error| error.to_string()),
        Err(error) => Err(error),
    }
}

#[tauri::command(async)]
pub fn library_mkdir(app: AppHandle, cwd: String, relative: String) -> Result<String, String> {
    let root = root_for(&app, &cwd)?;
    core::mkdir(&root, &relative).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn library_rename(
    app: AppHandle,
    cwd: String,
    from: String,
    to: String,
) -> Result<String, String> {
    let root = root_for(&app, &cwd)?;
    core::rename(&root, &from, &to).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn library_delete(app: AppHandle, cwd: String, relative: String) -> Result<String, String> {
    let root = root_for(&app, &cwd)?;
    core::delete(&root, &relative).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn library_write(
    app: AppHandle,
    cwd: String,
    relative: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    let root = root_for(&app, &cwd)?;
    core::write(&root, &relative, &bytes).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn library_read(app: AppHandle, cwd: String, relative: String) -> Result<Vec<u8>, String> {
    let root = root_for(&app, &cwd)?;
    core::read(&root, &relative).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn library_history(
    app: AppHandle,
    cwd: String,
    relative: Option<String>,
) -> Result<Vec<LibraryCommit>, String> {
    let root = root_for(&app, &cwd)?;
    core::history(&root, relative.as_deref()).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn library_restore(
    app: AppHandle,
    cwd: String,
    relative: String,
    sha: String,
) -> Result<String, String> {
    let root = root_for(&app, &cwd)?;
    core::restore(&root, &relative, &sha).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn library_status(app: AppHandle, cwd: String) -> Result<LibraryStatus, String> {
    let root = root_for(&app, &cwd)?;
    core::status(&root).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn library_set_remote(app: AppHandle, cwd: String, url: String) -> Result<String, String> {
    let root = root_for(&app, &cwd)?;
    core::set_remote(&root, &url).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn library_push(app: AppHandle, cwd: String) -> Result<String, String> {
    let root = root_for(&app, &cwd)?;
    core::push(&root).map_err(|e| e.to_string())
}
