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
    let clean: String = raw
        .trim()
        .to_lowercase()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect();
    let trimmed = clean.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "default-profile".to_string()
    } else {
        trimmed.chars().take(48).collect()
    }
}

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

pub(crate) fn profiles_root(base_dir: &Path) -> PathBuf {
    base_dir.join("crew-browser-profiles")
}

pub(crate) fn create_profile_in_dir(
    base_dir: &Path,
    name: &str,
    color: &str,
) -> Result<CrewBrowserProfile, String> {
    let slug = sanitize_profile_slug(name);
    let root = profiles_root(base_dir);
    let dir = root.join(&slug);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let profile = CrewBrowserProfile {
        profile_id: slug,
        name: name.trim().to_string(),
        color: color.trim().to_string(),
        dir_path: dir.to_string_lossy().into_owned(),
    };
    let meta = serde_json::to_string_pretty(&profile).map_err(|e| e.to_string())?;
    std::fs::write(dir.join("profile.json"), meta).map_err(|e| e.to_string())?;
    Ok(profile)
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

    #[test]
    fn creates_isolated_profiles_and_manages_teach_recipes_crud() {
        let tmp = std::env::temp_dir().join(format!("vg-browser-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        let prof = create_profile_in_dir(&tmp, "QA Staging ../bad", "#10b981").unwrap();
        assert!(!prof.profile_id.contains(".."));
        assert!(!prof.profile_id.contains('/'));
        assert_ne!(
            data_store_uuid_for_profile(&prof.profile_id),
            data_store_uuid_for_profile("other-profile")
        );

        let list = list_profiles_in_dir(&tmp).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, "QA Staging ../bad");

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
}
