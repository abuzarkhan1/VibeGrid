use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

use crate::session_store::SessionStore;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrewBrowserProfile {
    pub profile_id: String,
    pub name: String,
    pub color: String,
    pub dir_path: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeachRecipeRecord {
    pub recipe_id: String,
    pub teammate_id: String,
    pub title: String,
    pub steps_json: String,
    pub path: String,
}

pub fn sanitize_profile_slug(raw: &str) -> String {
    let mut slug = String::new();
    let mut prev_dash = false;
    for ch in raw.trim().to_lowercase().chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' {
            slug.push(ch);
            prev_dash = false;
        } else if !prev_dash {
            slug.push('-');
            prev_dash = true;
        }
    }
    let trimmed = slug.trim_matches(|c| c == '-' || c == '_').to_string();
    if trimmed.is_empty() {
        "default-profile".to_string()
    } else {
        trimmed.chars().take(48).collect()
    }
}

fn reject_path_traversal(raw: &str, field_name: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(format!("{field_name} cannot be empty"));
    }
    if trimmed.contains("..")
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains('\0')
        || trimmed.starts_with('.')
    {
        return Err(format!("{field_name} contains disallowed path characters"));
    }
    Ok(trimmed.to_string())
}

fn validate_strict_profile_id(profile_id: &str) -> Result<String, String> {
    let trimmed = reject_path_traversal(profile_id, "Browser profile ID")?;
    if trimmed.len() > 48
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
    {
        return Err("Browser profile ID contains invalid characters".to_string());
    }
    Ok(trimmed)
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn data_store_uuid_for_profile(slug: &str) -> [u8; 16] {
    let mut h1: u64 = 0xcbf2_9ce4_8422_2325;
    let mut h2: u64 = 0x1000_0000_01b3_c5f1;
    for b in b"vibegrid-crew-profile:".iter().chain(slug.as_bytes()) {
        h1 ^= u64::from(*b);
        h1 = h1.wrapping_mul(0x0100_0000_01b3);
        h2 = h2.wrapping_mul(0x0100_0000_01b3) ^ u64::from(*b);
    }
    let mut out = [0u8; 16];
    out[..8].copy_from_slice(&h1.to_be_bytes());
    out[8..].copy_from_slice(&h2.to_be_bytes());
    out[6] = (out[6] & 0x0f) | 0x40;
    out[8] = (out[8] & 0x3f) | 0x80;
    out
}

fn ensure_browser_profile_table(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        r#"
CREATE TABLE IF NOT EXISTS teammate_browser_profiles (
  teammate_id TEXT PRIMARY KEY,
  profile_slug TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
"#,
    )
}

pub(crate) fn assign_profile_db(
    conn: &Connection,
    teammate_id: &str,
    profile_slug: Option<&str>,
    now_ms: i64,
) -> rusqlite::Result<()> {
    ensure_browser_profile_table(conn)?;
    match profile_slug.map(str::trim).filter(|s| !s.is_empty()) {
        Some(slug) => {
            conn.execute(
                "INSERT OR REPLACE INTO teammate_browser_profiles (teammate_id, profile_slug, updated_at)
                 VALUES (?1, ?2, ?3)",
                params![teammate_id, slug, now_ms],
            )?;
        }
        None => {
            conn.execute(
                "DELETE FROM teammate_browser_profiles WHERE teammate_id = ?1",
                params![teammate_id],
            )?;
        }
    }
    Ok(())
}

pub(crate) fn resolve_browser_profile_for_session(
    app: &AppHandle,
    session_id: &str,
) -> Option<String> {
    let store = app.try_state::<SessionStore>()?;
    let conn = store.lock_conn().ok()?;
    let _ = ensure_browser_profile_table(&conn);
    let teammate_id = crate::teammates_mcp_acl::resolve_teammate_id_for_session(&conn, session_id)?;
    conn.query_row(
        "SELECT profile_slug FROM teammate_browser_profiles WHERE teammate_id = ?1",
        params![teammate_id],
        |r| r.get::<_, String>(0),
    )
    .ok()
    .filter(|s| !s.trim().is_empty())
}

pub(crate) fn is_teammate_owned_session(app: &AppHandle, session_id: &str) -> bool {
    let Some(store) = app.try_state::<SessionStore>() else {
        return false;
    };
    let Ok(conn) = store.lock_conn() else {
        return false;
    };
    crate::teammates_mcp_acl::resolve_teammate_id_for_session(&conn, session_id).is_some()
}

pub(crate) fn pip_cache_dir() -> PathBuf {
    std::env::temp_dir().join("crew-pip-cache")
}

pub(crate) fn pip_thumbnail_path(cache_dir: &Path, session_id: &str) -> PathBuf {
    let slug = sanitize_profile_slug(session_id);
    cache_dir.join(format!("pip-{slug}.png"))
}

pub(crate) fn cleanup_pip_cache_in_dir(cache_dir: &Path, session_id: &str) -> Result<bool, String> {
    let path = pip_thumbnail_path(cache_dir, session_id);
    if !path.exists() {
        return Ok(false);
    }
    std::fs::remove_file(&path).map_err(|e| e.to_string())?;
    Ok(true)
}

pub(crate) fn profiles_root(base_dir: &Path) -> PathBuf {
    base_dir.join("crew-browser-profiles")
}

pub(crate) fn create_profile_in_dir(
    base_dir: &Path,
    name: &str,
    color: &str,
) -> Result<CrewBrowserProfile, String> {
    let clean_name = reject_path_traversal(name, "Browser profile name")?;
    let slug = sanitize_profile_slug(&clean_name);
    validate_strict_profile_id(&slug)?;
    let root = profiles_root(base_dir);
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let dir = root.join(&slug);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let canon_root = root.canonicalize().map_err(|e| e.to_string())?;
    let canon_dir = dir.canonicalize().map_err(|e| e.to_string())?;
    if !canon_dir.starts_with(&canon_root) || canon_dir == canon_root {
        return Err("Browser profile directory escaped profile root".to_string());
    }
    let profile = CrewBrowserProfile {
        profile_id: slug,
        name: clean_name,
        color: color.trim().to_string(),
        dir_path: dir.to_string_lossy().into_owned(),
    };
    let meta = serde_json::to_string_pretty(&profile).map_err(|e| e.to_string())?;
    std::fs::write(dir.join("profile.json"), meta).map_err(|e| e.to_string())?;
    Ok(profile)
}

pub(crate) fn delete_profile_in_dir(
    conn: &Connection,
    base_dir: &Path,
    profile_id: &str,
) -> Result<bool, String> {
    let slug = validate_strict_profile_id(profile_id)?;
    ensure_browser_profile_table(conn).map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT teammate_id FROM teammate_browser_profiles WHERE profile_slug = ?1 ORDER BY teammate_id ASC",
        )
        .map_err(|e| e.to_string())?;
    let assigned: Vec<String> = stmt
        .query_map(params![&slug], |row| row.get::<_, String>(0))
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    if !assigned.is_empty() {
        return Err(format!(
            "Cannot delete browser profile '{slug}' while assigned to teammate(s): {}",
            assigned.join(", ")
        ));
    }
    let root = profiles_root(base_dir);
    let dir = root.join(&slug);
    if !dir.exists() {
        return Ok(false);
    }
    let meta = std::fs::symlink_metadata(&dir).map_err(|e| e.to_string())?;
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return Err("Refusing to delete non-directory browser profile path".to_string());
    }
    let canon_root = root.canonicalize().map_err(|e| e.to_string())?;
    let canon_dir = dir.canonicalize().map_err(|e| e.to_string())?;
    if !canon_dir.starts_with(&canon_root) || canon_dir == canon_root {
        return Err("Refusing to delete browser profile outside profile root".to_string());
    }
    std::fs::remove_dir_all(&canon_dir).map_err(|e| e.to_string())?;
    Ok(true)
}

pub(crate) fn list_profiles_in_dir(base_dir: &Path) -> Result<Vec<CrewBrowserProfile>, String> {
    let root = profiles_root(base_dir);
    if !root.exists() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for entry in std::fs::read_dir(&root)
        .map_err(|e| e.to_string())?
        .flatten()
    {
        let meta_path = entry.path().join("profile.json");
        if let Ok(raw) = std::fs::read_to_string(&meta_path) {
            if let Ok(prof) = serde_json::from_str::<CrewBrowserProfile>(&raw) {
                out.push(prof);
            }
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

pub(crate) fn save_teach_recipe_in_dir(
    base_dir: &Path,
    teammate_id: &str,
    title: &str,
    steps_json: &str,
) -> Result<TeachRecipeRecord, String> {
    let dir = base_dir
        .join("crew-browser-recipes")
        .join(sanitize_profile_slug(teammate_id));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let slug = sanitize_profile_slug(title);
    let path = dir.join(format!("{slug}.json"));
    let rec = TeachRecipeRecord {
        recipe_id: slug,
        teammate_id: teammate_id.to_string(),
        title: title.trim().to_string(),
        steps_json: steps_json.to_string(),
        path: path.to_string_lossy().into_owned(),
    };
    let serialized = serde_json::to_string_pretty(&rec).map_err(|e| e.to_string())?;
    std::fs::write(&path, serialized).map_err(|e| e.to_string())?;
    Ok(rec)
}

pub(crate) fn list_teach_recipes_in_dir(
    base_dir: &Path,
    teammate_id: &str,
) -> Result<Vec<TeachRecipeRecord>, String> {
    let dir = base_dir
        .join("crew-browser-recipes")
        .join(sanitize_profile_slug(teammate_id));
    if !dir.exists() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for entry in std::fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .flatten()
    {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        if let Ok(raw) = std::fs::read_to_string(&path) {
            if let Ok(rec) = serde_json::from_str::<TeachRecipeRecord>(&raw) {
                out.push(rec);
            }
        }
    }
    out.sort_by(|a, b| a.title.cmp(&b.title));
    Ok(out)
}

pub(crate) fn delete_teach_recipe_in_dir(
    base_dir: &Path,
    teammate_id: &str,
    recipe_id: &str,
) -> Result<bool, String> {
    let dir = base_dir
        .join("crew-browser-recipes")
        .join(sanitize_profile_slug(teammate_id));
    let slug = sanitize_profile_slug(recipe_id);
    let path = dir.join(format!("{slug}.json"));
    if !path.exists() {
        return Ok(false);
    }
    std::fs::remove_file(&path).map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
pub fn teammates_browser_profiles_list(app: AppHandle) -> Result<Vec<CrewBrowserProfile>, String> {
    let base = app.path().app_data_dir().map_err(|e| e.to_string())?;
    list_profiles_in_dir(&base)
}

#[tauri::command]
pub fn teammates_browser_profile_create(
    app: AppHandle,
    name: String,
    color: String,
) -> Result<CrewBrowserProfile, String> {
    let base = app.path().app_data_dir().map_err(|e| e.to_string())?;
    create_profile_in_dir(&base, &name, &color)
}

#[tauri::command]
pub fn teammates_browser_profile_delete(
    app: AppHandle,
    profile_id: String,
) -> Result<bool, String> {
    let base = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    delete_profile_in_dir(&conn, &base, &profile_id)
}

#[tauri::command]
pub async fn crew_browser_pip_capture(
    app: AppHandle,
    session_id: String,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let pane_id = {
            let host = app.state::<crate::browser::BrowserHost>();
            host.with(|registry| {
                let panes = registry.panes_for(&session_id);
                panes
                    .iter()
                    .find(|pane| pane.visible)
                    .or_else(|| panes.first())
                    .map(|pane| pane.id.clone())
            })?
        };
        let Some(pane_id) = pane_id else {
            return Ok(None);
        };
        #[cfg(target_os = "macos")]
        {
            let cache_dir = pip_cache_dir();
            std::fs::create_dir_all(&cache_dir).map_err(|e| e.to_string())?;
            let dest = pip_thumbnail_path(&cache_dir, &session_id);
            app.state::<crate::browser::BrowserWebviews>()
                .capture(&pane_id, &dest)?;
            app.asset_protocol_scope()
                .allow_file(&dest)
                .map_err(|e| e.to_string())?;
            Ok(Some(dest.to_string_lossy().into_owned()))
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (&app, &pane_id);
            Ok(None)
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn crew_browser_pip_cleanup(session_id: String) -> Result<bool, String> {
    cleanup_pip_cache_in_dir(&pip_cache_dir(), &session_id)
}

#[tauri::command]
pub fn teammates_browser_profile_assign(
    app: AppHandle,
    teammate_id: String,
    profile_name: String,
    color: String,
) -> Result<Option<CrewBrowserProfile>, String> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let trimmed = profile_name.trim();
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    if trimmed.is_empty() {
        assign_profile_db(&conn, &teammate_id, None, now).map_err(|e| e.to_string())?;
        return Ok(None);
    }
    let base = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let prof = create_profile_in_dir(&base, trimmed, &color)?;
    assign_profile_db(&conn, &teammate_id, Some(&prof.profile_id), now)
        .map_err(|e| e.to_string())?;
    Ok(Some(prof))
}

#[tauri::command]
pub fn teammates_browser_teach_save(
    app: AppHandle,
    teammate_id: String,
    title: String,
    steps_json: String,
) -> Result<TeachRecipeRecord, String> {
    let base = app.path().app_data_dir().map_err(|e| e.to_string())?;
    save_teach_recipe_in_dir(&base, &teammate_id, &title, &steps_json)
}

#[tauri::command]
pub fn teammates_browser_teach_list(
    app: AppHandle,
    teammate_id: String,
) -> Result<Vec<TeachRecipeRecord>, String> {
    let base = app.path().app_data_dir().map_err(|e| e.to_string())?;
    list_teach_recipes_in_dir(&base, &teammate_id)
}

#[tauri::command]
pub fn teammates_browser_teach_delete(
    app: AppHandle,
    teammate_id: String,
    recipe_id: String,
) -> Result<bool, String> {
    let base = app.path().app_data_dir().map_err(|e| e.to_string())?;
    delete_teach_recipe_in_dir(&base, &teammate_id, &recipe_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "vg-browser-{label}-{}-{}",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn creates_isolated_profiles_and_manages_teach_recipes_crud() {
        let tmp = test_temp_dir("crud");
        let prof = create_profile_in_dir(&tmp, "QA Staging (EU)!", "#10b981").unwrap();
        assert_eq!(prof.profile_id, "qa-staging-eu");
        assert!(!prof.profile_id.contains(".."));
        assert!(!prof.profile_id.contains('/'));
        assert!(Path::new(&prof.dir_path).starts_with(profiles_root(&tmp)));
        assert_ne!(
            data_store_uuid_for_profile(&prof.profile_id),
            data_store_uuid_for_profile("other-profile")
        );

        let list = list_profiles_in_dir(&tmp).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, "QA Staging (EU)!");

        let recipe = save_teach_recipe_in_dir(
            &tmp,
            "tm-qa",
            "Login Staging",
            r#"[{"action":"click","target":"Sign in"}]"#,
        )
        .unwrap();
        assert!(Path::new(&recipe.path).exists());
        let recipes = list_teach_recipes_in_dir(&tmp, "tm-qa").unwrap();
        assert_eq!(recipes.len(), 1);
        assert!(delete_teach_recipe_in_dir(&tmp, "tm-qa", &recipe.recipe_id).unwrap());
        assert!(list_teach_recipes_in_dir(&tmp, "tm-qa").unwrap().is_empty());

        let conn = Connection::open_in_memory().unwrap();
        assign_profile_db(&conn, "tm-qa", Some(&prof.profile_id), 1000).unwrap();
        let saved: String = conn
            .query_row(
                "SELECT profile_slug FROM teammate_browser_profiles WHERE teammate_id = 'tm-qa'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(saved, prof.profile_id);
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn rejects_path_traversal_on_profile_create_and_delete() {
        let tmp = test_temp_dir("traversal");
        let conn = Connection::open_in_memory().unwrap();
        for bad in [
            "../escape",
            "QA Staging ../bad",
            "nested/path",
            "nested\\path",
            "..",
            ".",
            ".hidden",
            "",
            "   ",
        ] {
            assert!(
                create_profile_in_dir(&tmp, bad, "#10b981").is_err(),
                "create_profile_in_dir must reject {bad:?}"
            );
            assert!(
                delete_profile_in_dir(&conn, &tmp, bad).is_err(),
                "delete_profile_in_dir must reject {bad:?}"
            );
        }
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn refuses_deleting_profile_assigned_to_teammate_until_unassigned() {
        let tmp = test_temp_dir("delete-guard");
        let conn = Connection::open_in_memory().unwrap();
        let prof = create_profile_in_dir(&tmp, "Staging QA", "#3b82f6").unwrap();
        let prof_dir = PathBuf::from(&prof.dir_path);
        assert!(prof_dir.is_dir());

        assign_profile_db(&conn, "tm-qa", Some(&prof.profile_id), 1000).unwrap();
        let err = delete_profile_in_dir(&conn, &tmp, &prof.profile_id).unwrap_err();
        assert!(
            err.contains("tm-qa"),
            "error should identify assigned teammate: {err}"
        );
        assert!(
            prof_dir.is_dir(),
            "assigned profile directory must remain intact"
        );

        assign_profile_db(&conn, "tm-qa", None, 2000).unwrap();
        assert!(delete_profile_in_dir(&conn, &tmp, &prof.profile_id).unwrap());
        assert!(!prof_dir.exists());
        assert!(list_profiles_in_dir(&tmp).unwrap().is_empty());
        assert!(!delete_profile_in_dir(&conn, &tmp, &prof.profile_id).unwrap());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn pip_cache_lives_under_temp_dir_and_cleanup_deletes_thumbnail() {
        let default_cache = pip_cache_dir();
        assert_eq!(default_cache, std::env::temp_dir().join("crew-pip-cache"));

        let tmp = test_temp_dir("pip-cache");
        std::fs::create_dir_all(&tmp).unwrap();
        let thumb = pip_thumbnail_path(&tmp, "sess-123/../evil");
        assert_eq!(thumb.parent(), Some(tmp.as_path()));
        std::fs::write(&thumb, b"png-bytes").unwrap();
        assert!(thumb.is_file());

        assert!(cleanup_pip_cache_in_dir(&tmp, "sess-123/../evil").unwrap());
        assert!(!thumb.exists());
        assert!(!cleanup_pip_cache_in_dir(&tmp, "sess-123/../evil").unwrap());
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
