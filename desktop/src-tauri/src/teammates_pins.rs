use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::session_store::SessionStore;

pub(crate) fn ensure_pin_tables(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        r#"
CREATE TABLE IF NOT EXISTS teammate_pinned_messages (
  id TEXT PRIMARY KEY,
  scope_key TEXT NOT NULL,
  message_id TEXT NOT NULL,
  snippet TEXT NOT NULL,
  author_name TEXT NOT NULL,
  pinned_at INTEGER NOT NULL,
  UNIQUE(scope_key, message_id)
);
CREATE INDEX IF NOT EXISTS idx_teammate_pins_scope ON teammate_pinned_messages(scope_key, pinned_at DESC);
"#,
    )
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PinnedMessageRecord {
    pub id: String,
    pub scope_key: String,
    pub message_id: String,
    pub snippet: String,
    pub author_name: String,
    pub pinned_at: i64,
}

fn list_pins_db(conn: &Connection, scope_key: &str) -> rusqlite::Result<Vec<PinnedMessageRecord>> {
    ensure_pin_tables(conn)?;
    let mut stmt = conn.prepare(
        "SELECT id, scope_key, message_id, snippet, author_name, pinned_at
         FROM teammate_pinned_messages
         WHERE scope_key = ?1
         ORDER BY pinned_at DESC
         LIMIT 100",
    )?;
    let rows = stmt
        .query_map(params![scope_key], |r| {
            Ok(PinnedMessageRecord {
                id: r.get(0)?,
                scope_key: r.get(1)?,
                message_id: r.get(2)?,
                snippet: r.get(3)?,
                author_name: r.get(4)?,
                pinned_at: r.get(5)?,
            })
        })?
        .filter_map(Result::ok)
        .collect();
    Ok(rows)
}

fn toggle_pin_db(
    conn: &Connection,
    scope_key: &str,
    message_id: &str,
    snippet: &str,
    author_name: &str,
    now_ms: i64,
) -> rusqlite::Result<bool> {
    ensure_pin_tables(conn)?;
    let existing: Option<String> = conn
        .query_row(
            "SELECT id FROM teammate_pinned_messages WHERE scope_key = ?1 AND message_id = ?2",
            params![scope_key, message_id],
            |r| r.get(0),
        )
        .ok();
    if let Some(id) = existing {
        conn.execute(
            "DELETE FROM teammate_pinned_messages WHERE id = ?1",
            params![id],
        )?;
        return Ok(false);
    }
    let trimmed: String = snippet.trim().chars().take(280).collect();
    let id = format!("pin-{}-{}", scope_key, message_id);
    conn.execute(
        "INSERT OR REPLACE INTO teammate_pinned_messages (id, scope_key, message_id, snippet, author_name, pinned_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![id, scope_key, message_id, trimmed, author_name, now_ms],
    )?;
    Ok(true)
}

#[tauri::command]
pub fn teammates_pins_list(
    app: AppHandle,
    scope_key: String,
) -> Result<Vec<PinnedMessageRecord>, String> {
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    list_pins_db(&conn, &scope_key).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn teammates_pins_toggle(
    app: AppHandle,
    scope_key: String,
    message_id: String,
    snippet: String,
    author_name: String,
) -> Result<bool, String> {
    if scope_key.trim().is_empty() || message_id.trim().is_empty() {
        return Err("scope_key and message_id are required".to_string());
    }
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    toggle_pin_db(
        &conn,
        &scope_key,
        &message_id,
        &snippet,
        &author_name,
        now_ms,
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn teammates_pins_remove(
    app: AppHandle,
    scope_key: String,
    message_id: String,
) -> Result<(), String> {
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    ensure_pin_tables(&conn).map_err(|e| e.to_string())?;
    conn.execute(
        "DELETE FROM teammate_pinned_messages WHERE scope_key = ?1 AND message_id = ?2",
        params![scope_key, message_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn toggles_lists_and_removes_pinned_messages() {
        let conn = Connection::open_in_memory().unwrap();
        let added =
            toggle_pin_db(&conn, "dm:tm-qa", "m-1", "Ship checklist ready", "QA", 1000).unwrap();
        assert!(added);
        let added2 =
            toggle_pin_db(&conn, "dm:tm-qa", "m-2", "Release tag v0.19", "Lead", 2000).unwrap();
        assert!(added2);
        let list = list_pins_db(&conn, "dm:tm-qa").unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].message_id, "m-2");
        assert_eq!(list[1].message_id, "m-1");

        let removed =
            toggle_pin_db(&conn, "dm:tm-qa", "m-1", "Ship checklist ready", "QA", 3000).unwrap();
        assert!(!removed);
        let after = list_pins_db(&conn, "dm:tm-qa").unwrap();
        assert_eq!(after.len(), 1);
        assert_eq!(after[0].message_id, "m-2");
    }
}
