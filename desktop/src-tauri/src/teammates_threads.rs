use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::session_store::SessionStore;

pub(crate) fn ensure_thread_tables(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        r#"
CREATE TABLE IF NOT EXISTS teammate_side_threads (
  thread_id TEXT PRIMARY KEY,
  teammate_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  title TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  archived_at INTEGER,
  model_override_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_teammate_side_threads_mate
  ON teammate_side_threads(teammate_id, sort_order, created_at);
"#,
    )
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeammateSideThread {
    pub thread_id: String,
    pub teammate_id: String,
    pub session_id: String,
    pub title: String,
    pub sort_order: i64,
    pub archived_at: Option<i64>,
    pub model_override_json: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn list_threads_db(
    conn: &Connection,
    teammate_id: &str,
) -> rusqlite::Result<Vec<TeammateSideThread>> {
    ensure_thread_tables(conn)?;
    let mut stmt = conn.prepare(
        "SELECT thread_id, teammate_id, session_id, title, sort_order, archived_at, model_override_json, created_at, updated_at
         FROM teammate_side_threads
         WHERE teammate_id = ?1
         ORDER BY sort_order ASC, created_at ASC",
    )?;
    let rows = stmt
        .query_map(params![teammate_id], |r| {
            Ok(TeammateSideThread {
                thread_id: r.get(0)?,
                teammate_id: r.get(1)?,
                session_id: r.get(2)?,
                title: r.get(3)?,
                sort_order: r.get(4)?,
                archived_at: r.get(5)?,
                model_override_json: r.get(6)?,
                created_at: r.get(7)?,
                updated_at: r.get(8)?,
            })
        })?
        .filter_map(Result::ok)
        .collect();
    Ok(rows)
}

fn create_thread_db(
    conn: &Connection,
    teammate_id: &str,
    thread_id: &str,
    session_id: &str,
    title: &str,
    ts: i64,
) -> rusqlite::Result<TeammateSideThread> {
    ensure_thread_tables(conn)?;
    let max_order: i64 = conn
        .query_row(
            "SELECT COALESCE(MAX(sort_order), -1) FROM teammate_side_threads WHERE teammate_id = ?1",
            params![teammate_id],
            |r| r.get(0),
        )
        .unwrap_or(-1);
    let next_order = max_order + 1;
    let clean_title: String = title.trim().chars().take(80).collect();
    let final_title = if clean_title.is_empty() {
        "New thread".to_string()
    } else {
        clean_title
    };
    conn.execute(
        "INSERT INTO teammate_side_threads (thread_id, teammate_id, session_id, title, sort_order, archived_at, model_override_json, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, NULL, NULL, ?6, ?6)",
        params![thread_id, teammate_id, session_id, final_title, next_order, ts],
    )?;
    Ok(TeammateSideThread {
        thread_id: thread_id.to_string(),
        teammate_id: teammate_id.to_string(),
        session_id: session_id.to_string(),
        title: final_title,
        sort_order: next_order,
        archived_at: None,
        model_override_json: None,
        created_at: ts,
        updated_at: ts,
    })
}

#[tauri::command]
pub fn teammates_threads_list(
    app: AppHandle,
    teammate_id: String,
) -> Result<Vec<TeammateSideThread>, String> {
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    list_threads_db(&conn, &teammate_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn teammates_threads_create(
    app: AppHandle,
    teammate_id: String,
    title: Option<String>,
) -> Result<TeammateSideThread, String> {
    let ts = now_ms();
    let uid = uuid::Uuid::new_v4().to_string();
    let thread_id = format!("thr-{}", &uid[..8]);
    let session_id = format!("tm-side-{}-{}", teammate_id, &uid[..8]);
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    create_thread_db(
        &conn,
        &teammate_id,
        &thread_id,
        &session_id,
        title.as_deref().unwrap_or("New thread"),
        ts,
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn teammates_threads_rename(
    app: AppHandle,
    thread_id: String,
    title: String,
) -> Result<(), String> {
    let clean: String = title.trim().chars().take(80).collect();
    if clean.is_empty() {
        return Err("Thread title cannot be empty".to_string());
    }
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    ensure_thread_tables(&conn).map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE teammate_side_threads SET title = ?1, updated_at = ?2 WHERE thread_id = ?3",
        params![clean, now_ms(), thread_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn teammates_threads_reorder(
    app: AppHandle,
    teammate_id: String,
    thread_ids: Vec<String>,
) -> Result<(), String> {
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    ensure_thread_tables(&conn).map_err(|e| e.to_string())?;
    let ts = now_ms();
    for (idx, tid) in thread_ids.iter().enumerate() {
        conn.execute(
            "UPDATE teammate_side_threads SET sort_order = ?1, updated_at = ?2 WHERE teammate_id = ?3 AND thread_id = ?4",
            params![idx as i64, ts, teammate_id, tid],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn teammates_threads_archive(
    app: AppHandle,
    thread_id: String,
    archived: bool,
) -> Result<(), String> {
    let ts = now_ms();
    let archived_val = if archived { Some(ts) } else { None };
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    ensure_thread_tables(&conn).map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE teammate_side_threads SET archived_at = ?1, updated_at = ?2 WHERE thread_id = ?3",
        params![archived_val, ts, thread_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn teammates_threads_set_model(
    app: AppHandle,
    thread_id: String,
    model_override_json: Option<String>,
) -> Result<(), String> {
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    ensure_thread_tables(&conn).map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE teammate_side_threads SET model_override_json = ?1, updated_at = ?2 WHERE thread_id = ?3",
        params![model_override_json, now_ms(), thread_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_renames_reorders_and_archives_side_threads() {
        let conn = Connection::open_in_memory().unwrap();
        let t1 = create_thread_db(&conn, "tm-qa", "thr-1", "s-1", "Auth audit", 100).unwrap();
        let t2 = create_thread_db(&conn, "tm-qa", "thr-2", "s-2", "CSS polish", 200).unwrap();
        assert_eq!(t1.sort_order, 0);
        assert_eq!(t2.sort_order, 1);

        conn.execute(
            "UPDATE teammate_side_threads SET sort_order = 0 WHERE thread_id = 'thr-2'",
            [],
        )
        .unwrap();
        conn.execute(
            "UPDATE teammate_side_threads SET sort_order = 1, archived_at = 300 WHERE thread_id = 'thr-1'",
            [],
        )
        .unwrap();

        let rows = list_threads_db(&conn, "tm-qa").unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].thread_id, "thr-2");
        assert_eq!(rows[1].thread_id, "thr-1");
        assert_eq!(rows[1].archived_at, Some(300));
    }
}
