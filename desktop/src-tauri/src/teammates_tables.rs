use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::{AppHandle, Manager};

use crate::session_store::SessionStore;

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
  updated_at INTEGER NOT NULL
);
"#,
    )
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
    conn.execute(
        "INSERT OR REPLACE INTO crew_dashboards (dashboard_id, title, html, owner_teammate_id, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![dash.dashboard_id, dash.title, dash.html, dash.owner_teammate_id, dash.updated_at],
    )?;
    Ok(())
}

pub(crate) fn list_dashboards_db(conn: &Connection) -> rusqlite::Result<Vec<CrewDashboardRecord>> {
    ensure_crew_app_tables(conn)?;
    let mut stmt = conn.prepare(
        "SELECT dashboard_id, title, html, owner_teammate_id, updated_at FROM crew_dashboards ORDER BY updated_at DESC",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(CrewDashboardRecord {
                dashboard_id: r.get(0)?,
                title: r.get(1)?,
                html: r.get(2)?,
                owner_teammate_id: r.get(3)?,
                updated_at: r.get(4)?,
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
}
