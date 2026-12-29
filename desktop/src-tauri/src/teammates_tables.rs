use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::{AppHandle, Manager};

use crate::session_store::SessionStore;

pub fn normalize_dashboard_key(owner_teammate_id: &str, title: &str) -> String {
    let owner: String = owner_teammate_id
        .trim()
        .to_ascii_lowercase()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect();
    let owner_clean = owner.trim_matches('-');
    let mut slug = String::new();
    let mut prev_dash = false;
    for ch in title.trim().to_ascii_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            slug.push(ch);
            prev_dash = false;
        } else if !prev_dash && !slug.is_empty() {
            slug.push('-');
            prev_dash = true;
        }
    }
    let title_clean = slug.trim_matches('-');
    let owner_part = if owner_clean.is_empty() {
        "crew"
    } else {
        owner_clean
    };
    let title_part = if title_clean.is_empty() {
        "dashboard"
    } else {
        title_clean
    };
    format!("{owner_part}:{title_part}")
}

pub(crate) fn ensure_crew_app_tables(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        r#"
CREATE TABLE IF NOT EXISTS crew_shared_tables (
  table_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  schema_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS crew_shared_rows (
  row_id TEXT PRIMARY KEY,
  table_id TEXT NOT NULL,
  data_json TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_crew_shared_rows_table ON crew_shared_rows(table_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS crew_dashboards (
  dashboard_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  html TEXT NOT NULL,
  owner_teammate_id TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  dashboard_key TEXT,
  source_prompt TEXT,
  refresh_interval_min INTEGER NOT NULL DEFAULT 0
);
"#,
    )?;
    let mut stmt = conn.prepare("PRAGMA table_info(crew_dashboards)")?;
    let cols: Vec<String> = stmt
        .query_map([], |r| r.get::<_, String>(1))?
        .filter_map(Result::ok)
        .collect();
    if !cols.iter().any(|c| c == "dashboard_key") {
        conn.execute(
            "ALTER TABLE crew_dashboards ADD COLUMN dashboard_key TEXT",
            [],
        )?;
    }
    if !cols.iter().any(|c| c == "source_prompt") {
        conn.execute(
            "ALTER TABLE crew_dashboards ADD COLUMN source_prompt TEXT",
            [],
        )?;
    }
    if !cols.iter().any(|c| c == "refresh_interval_min") {
        conn.execute(
            "ALTER TABLE crew_dashboards ADD COLUMN refresh_interval_min INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_crew_dashboards_key ON crew_dashboards(dashboard_key)",
        [],
    )?;
    Ok(())
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrewSharedTableRecord {
    pub table_id: String,
    pub name: String,
    pub schema_json: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrewSharedRowRecord {
    pub row_id: String,
    pub table_id: String,
    pub data_json: String,
    pub updated_by: String,
    pub updated_at: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrewDashboardRecord {
    pub dashboard_id: String,
    pub title: String,
    pub html: String,
    pub owner_teammate_id: String,
    pub updated_at: i64,
    #[serde(default)]
    pub dashboard_key: Option<String>,
    #[serde(default)]
    pub source_prompt: Option<String>,
    #[serde(default)]
    pub refresh_interval_min: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrewStorageSummary {
    pub total_bytes: u64,
    pub file_count: usize,
}

pub fn scan_directory_bytes(root: &Path) -> CrewStorageSummary {
    if !root.exists() {
        return CrewStorageSummary {
            total_bytes: 0,
            file_count: 0,
        };
    }
    let mut total_bytes = 0u64;
    let mut file_count = 0usize;
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if let Ok(meta) = entry.metadata() {
                    if meta.is_dir() {
                        stack.push(p);
                    } else if meta.is_file() {
                        total_bytes = total_bytes.saturating_add(meta.len());
                        file_count += 1;
                    }
                }
            }
        }
    }
    CrewStorageSummary {
        total_bytes,
        file_count,
    }
}

pub(crate) fn upsert_table_db(
    conn: &Connection,
    tbl: &CrewSharedTableRecord,
) -> rusqlite::Result<()> {
    ensure_crew_app_tables(conn)?;
    conn.execute(
        "INSERT OR REPLACE INTO crew_shared_tables (table_id, name, schema_json, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![tbl.table_id, tbl.name, tbl.schema_json, tbl.created_at, tbl.updated_at],
    )?;
    Ok(())
}

pub(crate) fn list_tables_db(conn: &Connection) -> rusqlite::Result<Vec<CrewSharedTableRecord>> {
    ensure_crew_app_tables(conn)?;
    let mut stmt = conn.prepare(
        "SELECT table_id, name, schema_json, created_at, updated_at FROM crew_shared_tables ORDER BY updated_at DESC",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(CrewSharedTableRecord {
                table_id: r.get(0)?,
                name: r.get(1)?,
                schema_json: r.get(2)?,
                created_at: r.get(3)?,
                updated_at: r.get(4)?,
            })
        })?
        .filter_map(Result::ok)
        .collect();
    Ok(rows)
}

pub(crate) fn upsert_row_db(conn: &Connection, row: &CrewSharedRowRecord) -> rusqlite::Result<()> {
    ensure_crew_app_tables(conn)?;
    conn.execute(
        "INSERT OR REPLACE INTO crew_shared_rows (row_id, table_id, data_json, updated_by, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![row.row_id, row.table_id, row.data_json, row.updated_by, row.updated_at],
    )?;
    Ok(())
}

pub(crate) fn delete_row_db(conn: &Connection, row_id: &str) -> rusqlite::Result<()> {
    ensure_crew_app_tables(conn)?;
    conn.execute(
        "DELETE FROM crew_shared_rows WHERE row_id = ?1",
        params![row_id],
    )?;
    Ok(())
}

pub(crate) fn list_rows_db(
    conn: &Connection,
    table_id: &str,
) -> rusqlite::Result<Vec<CrewSharedRowRecord>> {
    ensure_crew_app_tables(conn)?;
    let mut stmt = conn.prepare(
        "SELECT row_id, table_id, data_json, updated_by, updated_at FROM crew_shared_rows WHERE table_id = ?1 ORDER BY updated_at DESC",
    )?;
    let rows = stmt
        .query_map(params![table_id], |r| {
            Ok(CrewSharedRowRecord {
                row_id: r.get(0)?,
                table_id: r.get(1)?,
                data_json: r.get(2)?,
                updated_by: r.get(3)?,
                updated_at: r.get(4)?,
            })
        })?
        .filter_map(Result::ok)
        .collect();
    Ok(rows)
}

pub(crate) fn save_dashboard_db(
    conn: &Connection,
    dash: &CrewDashboardRecord,
) -> rusqlite::Result<()> {
    ensure_crew_app_tables(conn)?;
    let effective_key = dash
        .dashboard_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| normalize_dashboard_key(&dash.owner_teammate_id, &dash.title));
    let clean_prompt = dash
        .source_prompt
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let clamped_interval = dash.refresh_interval_min.map(|v| v.clamp(0, 1_440));

    let existing_id: Option<String> = conn
        .query_row(
            "SELECT dashboard_id FROM crew_dashboards WHERE dashboard_key = ?1 LIMIT 1",
            params![effective_key],
            |r| r.get(0),
        )
        .optional()?;

    if let Some(target_id) = existing_id {
        conn.execute(
            "UPDATE crew_dashboards
             SET title = ?1,
                 html = ?2,
                 owner_teammate_id = ?3,
                 updated_at = ?4,
                 dashboard_key = ?5,
                 source_prompt = COALESCE(?6, source_prompt),
                 refresh_interval_min = COALESCE(?7, refresh_interval_min)
             WHERE dashboard_id = ?8",
            params![
                dash.title,
                dash.html,
                dash.owner_teammate_id,
                dash.updated_at,
                effective_key,
                clean_prompt,
                clamped_interval,
                target_id,
            ],
        )?;
        return Ok(());
    }

    conn.execute(
        "INSERT INTO crew_dashboards (
           dashboard_id, title, html, owner_teammate_id, updated_at, dashboard_key, source_prompt, refresh_interval_min
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(dashboard_id) DO UPDATE SET
           title = excluded.title,
           html = excluded.html,
           owner_teammate_id = excluded.owner_teammate_id,
           updated_at = excluded.updated_at,
           dashboard_key = excluded.dashboard_key,
           source_prompt = COALESCE(excluded.source_prompt, crew_dashboards.source_prompt),
           refresh_interval_min = COALESCE(?9, crew_dashboards.refresh_interval_min)",
        params![
            dash.dashboard_id,
            dash.title,
            dash.html,
            dash.owner_teammate_id,
            dash.updated_at,
            effective_key,
            clean_prompt,
            clamped_interval.unwrap_or(0),
            clamped_interval,
        ],
    )?;
    Ok(())
}

pub(crate) fn list_dashboards_db(conn: &Connection) -> rusqlite::Result<Vec<CrewDashboardRecord>> {
    ensure_crew_app_tables(conn)?;
    let mut stmt = conn.prepare(
        "SELECT dashboard_id, title, html, owner_teammate_id, updated_at, dashboard_key, source_prompt, refresh_interval_min
         FROM crew_dashboards
         ORDER BY updated_at DESC",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(CrewDashboardRecord {
                dashboard_id: r.get(0)?,
                title: r.get(1)?,
                html: r.get(2)?,
                owner_teammate_id: r.get(3)?,
                updated_at: r.get(4)?,
                dashboard_key: r.get(5)?,
                source_prompt: r.get(6)?,
                refresh_interval_min: Some(r.get::<_, i64>(7)?),
            })
        })?
        .filter_map(Result::ok)
        .collect();
    Ok(rows)
}

#[tauri::command]
pub fn teammates_tables_list(app: AppHandle) -> Result<Vec<CrewSharedTableRecord>, String> {
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    list_tables_db(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn teammates_tables_upsert(app: AppHandle, table: CrewSharedTableRecord) -> Result<(), String> {
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    upsert_table_db(&conn, &table).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn teammates_tables_rows_list(
    app: AppHandle,
    table_id: String,
) -> Result<Vec<CrewSharedRowRecord>, String> {
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    list_rows_db(&conn, &table_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn teammates_tables_row_upsert(app: AppHandle, row: CrewSharedRowRecord) -> Result<(), String> {
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    upsert_row_db(&conn, &row).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn teammates_tables_row_delete(app: AppHandle, row_id: String) -> Result<(), String> {
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    delete_row_db(&conn, &row_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn teammates_dashboards_list(app: AppHandle) -> Result<Vec<CrewDashboardRecord>, String> {
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    list_dashboards_db(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn teammates_dashboards_save(
    app: AppHandle,
    dashboard: CrewDashboardRecord,
) -> Result<(), String> {
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    save_dashboard_db(&conn, &dashboard).map_err(|e| e.to_string())
}

pub(crate) fn delete_dashboard_db(conn: &Connection, dashboard_id: &str) -> rusqlite::Result<()> {
    ensure_crew_app_tables(conn)?;
    conn.execute(
        "DELETE FROM crew_dashboards WHERE dashboard_id = ?1",
        params![dashboard_id],
    )?;
    Ok(())
}

pub fn prune_old_files_in_dir(root: &Path, max_age_secs: u64) -> usize {
    if !root.exists() {
        return 0;
    }
    let now = std::time::SystemTime::now();
    let mut removed = 0usize;
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if let Ok(meta) = entry.metadata() {
                    if meta.is_dir() {
                        stack.push(path);
                    } else if meta.is_file() {
                        if let Ok(modified) = meta.modified() {
                            if let Ok(age) = now.duration_since(modified) {
                                if age.as_secs() >= max_age_secs
                                    && std::fs::remove_file(&path).is_ok()
                                {
                                    removed += 1;
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    removed
}

#[tauri::command]
pub fn teammates_dashboards_delete(app: AppHandle, dashboard_id: String) -> Result<(), String> {
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    delete_dashboard_db(&conn, &dashboard_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn teammates_library_prune_old(
    app: AppHandle,
    retention_days: u64,
) -> Result<usize, String> {
    let base = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let max_age_secs = retention_days.max(1).saturating_mul(86_400);
    tauri::async_runtime::spawn_blocking(move || {
        let mut total = 0usize;
        total += prune_old_files_in_dir(&base.join("screen-ask"), max_age_secs);
        total += prune_old_files_in_dir(&base.join("crew-artifacts"), max_age_secs);
        total
    })
    .await
    .map_err(|e| format!("Retention prune failed: {e}"))
}

#[tauri::command]
pub async fn teammates_library_storage_summary(
    app: AppHandle,
) -> Result<CrewStorageSummary, String> {
    let base = app.path().app_data_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || scan_directory_bytes(&base))
        .await
        .map_err(|e| format!("Storage scan failed: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manages_shared_tables_rows_dashboards_and_storage_scan() {
        let conn = Connection::open_in_memory().unwrap();
        let tbl = CrewSharedTableRecord {
            table_id: "tbl-rel".into(),
            name: "Release Checklist".into(),
            schema_json: r#"[{"key":"item","type":"text"},{"key":"status","type":"status"}]"#
                .into(),
            created_at: 1000,
            updated_at: 1000,
        };
        upsert_table_db(&conn, &tbl).unwrap();
        let row = CrewSharedRowRecord {
            row_id: "r1".into(),
            table_id: "tbl-rel".into(),
            data_json: r#"{"item":"Run QA","status":"done"}"#.into(),
            updated_by: "tm-qa".into(),
            updated_at: 1200,
        };
        upsert_row_db(&conn, &row).unwrap();
        assert_eq!(list_tables_db(&conn).unwrap().len(), 1);
        assert_eq!(list_rows_db(&conn, "tbl-rel").unwrap().len(), 1);
        delete_row_db(&conn, "r1").unwrap();
        assert_eq!(list_rows_db(&conn, "tbl-rel").unwrap().len(), 0);

        let dash = CrewDashboardRecord {
            dashboard_id: "d1".into(),
            title: "Build Health".into(),
            html: "<div>100% green</div>".into(),
            owner_teammate_id: "tm-lead".into(),
            updated_at: 1500,
            dashboard_key: None,
            source_prompt: Some("Show build health".into()),
            refresh_interval_min: Some(15),
        };
        save_dashboard_db(&conn, &dash).unwrap();
        assert_eq!(list_dashboards_db(&conn).unwrap().len(), 1);
        delete_dashboard_db(&conn, "d1").unwrap();
        assert_eq!(list_dashboards_db(&conn).unwrap().len(), 0);

        let tmp = std::env::temp_dir().join(format!("vg-storage-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(&tmp).unwrap();
        std::fs::write(tmp.join("proof.png"), vec![1u8; 512]).unwrap();
        let summary = scan_directory_bytes(&tmp);
        assert_eq!(summary.file_count, 1);
        assert_eq!(summary.total_bytes, 512);
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn migrates_legacy_dashboards_table_and_replaces_in_place_by_key() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            r#"
CREATE TABLE crew_dashboards (
  dashboard_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  html TEXT NOT NULL,
  owner_teammate_id TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
INSERT INTO crew_dashboards (dashboard_id, title, html, owner_teammate_id, updated_at)
VALUES ('d-legacy', 'Legacy Panel', '<div>old</div>', 'tm-lead', 1000);
"#,
        )
        .unwrap();

        ensure_crew_app_tables(&conn).unwrap();
        ensure_crew_app_tables(&conn).unwrap();

        let after_mig = list_dashboards_db(&conn).unwrap();
        assert_eq!(after_mig.len(), 1);
        assert_eq!(after_mig[0].dashboard_id, "d-legacy");
        assert_eq!(after_mig[0].dashboard_key, None);
        assert_eq!(after_mig[0].source_prompt, None);
        assert_eq!(after_mig[0].refresh_interval_min, Some(0));

        let key = normalize_dashboard_key("tm-lead", "Sprint Velocity");
        assert_eq!(key, "tm-lead:sprint-velocity");

        save_dashboard_db(
            &conn,
            &CrewDashboardRecord {
                dashboard_id: "d-vel-1".into(),
                title: "Sprint Velocity".into(),
                html: "<div>v1</div>".into(),
                owner_teammate_id: "tm-lead".into(),
                updated_at: 2000,
                dashboard_key: Some(key.clone()),
                source_prompt: Some("Build sprint velocity chart".into()),
                refresh_interval_min: Some(15),
            },
        )
        .unwrap();

        save_dashboard_db(
            &conn,
            &CrewDashboardRecord {
                dashboard_id: "d-vel-2".into(),
                title: "  sprint   velocity!  ".into(),
                html: "<div>v2 updated</div>".into(),
                owner_teammate_id: "tm-lead".into(),
                updated_at: 3000,
                dashboard_key: None,
                source_prompt: None,
                refresh_interval_min: None,
            },
        )
        .unwrap();

        let rows = list_dashboards_db(&conn).unwrap();
        assert_eq!(rows.len(), 2);
        let replaced = rows
            .iter()
            .find(|r| r.dashboard_key.as_deref() == Some(key.as_str()))
            .expect("replaced dashboard");
        assert_eq!(replaced.dashboard_id, "d-vel-1");
        assert_eq!(replaced.html, "<div>v2 updated</div>");
        assert_eq!(replaced.updated_at, 3000);
        assert_eq!(
            replaced.source_prompt.as_deref(),
            Some("Build sprint velocity chart")
        );
        assert_eq!(replaced.refresh_interval_min, Some(15));
    }
}
