use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::session_store::SessionStore;

pub(crate) fn ensure_followup_tables(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        r#"
CREATE TABLE IF NOT EXISTS teammate_followups (
  id TEXT PRIMARY KEY,
  topic TEXT NOT NULL,
  title TEXT NOT NULL,
  source_teammate_id TEXT NOT NULL,
  source_message_id TEXT,
  due_at INTEGER,
  snoozed_until INTEGER,
  status TEXT NOT NULL DEFAULT 'open',
  priority TEXT NOT NULL DEFAULT 'normal',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_teammate_followups_status ON teammate_followups(status, due_at ASC);
"#,
    )
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FollowUpRecord {
    pub id: String,
    pub topic: String,
    pub title: String,
    pub source_teammate_id: String,
    pub source_message_id: Option<String>,
    pub due_at: Option<i64>,
    pub snoozed_until: Option<i64>,
    pub status: String,
    pub priority: String,
    pub created_at: i64,
    pub updated_at: i64,
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub(crate) fn upsert_followup_db(conn: &Connection, item: &FollowUpRecord) -> rusqlite::Result<()> {
    ensure_followup_tables(conn)?;
    conn.execute(
        "INSERT OR REPLACE INTO teammate_followups
         (id, topic, title, source_teammate_id, source_message_id, due_at, snoozed_until, status, priority, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            item.id,
            item.topic,
            item.title,
            item.source_teammate_id,
            item.source_message_id,
            item.due_at,
            item.snoozed_until,
            item.status,
            item.priority,
            item.created_at,
            item.updated_at,
        ],
    )?;
    Ok(())
}

pub(crate) fn list_followups_db(conn: &Connection) -> rusqlite::Result<Vec<FollowUpRecord>> {
    ensure_followup_tables(conn)?;
    let mut stmt = conn.prepare(
        "SELECT id, topic, title, source_teammate_id, source_message_id, due_at, snoozed_until, status, priority, created_at, updated_at
         FROM teammate_followups
         ORDER BY updated_at DESC
         LIMIT 200",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(FollowUpRecord {
                id: r.get(0)?,
                topic: r.get(1)?,
                title: r.get(2)?,
                source_teammate_id: r.get(3)?,
                source_message_id: r.get(4)?,
                due_at: r.get(5)?,
                snoozed_until: r.get(6)?,
                status: r.get(7)?,
                priority: r.get(8)?,
                created_at: r.get(9)?,
                updated_at: r.get(10)?,
            })
        })?
        .filter_map(Result::ok)
        .collect();
    Ok(rows)
}

pub(crate) fn snooze_followup_db(
    conn: &Connection,
    id: &str,
    snoozed_until: i64,
    now: i64,
) -> rusqlite::Result<()> {
    ensure_followup_tables(conn)?;
    conn.execute(
        "UPDATE teammate_followups SET snoozed_until = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, snoozed_until, now],
    )?;
    Ok(())
}

pub(crate) fn set_followup_status_db(
    conn: &Connection,
    id: &str,
    status: &str,
    now: i64,
) -> rusqlite::Result<()> {
    ensure_followup_tables(conn)?;
    conn.execute(
        "UPDATE teammate_followups SET status = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, status, now],
    )?;
    Ok(())
}

#[tauri::command]
pub fn teammates_followups_list(app: AppHandle) -> Result<Vec<FollowUpRecord>, String> {
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    list_followups_db(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn teammates_followups_upsert(app: AppHandle, item: FollowUpRecord) -> Result<(), String> {
    if item.id.trim().is_empty() || item.title.trim().is_empty() {
        return Err("id and title are required".to_string());
    }
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    upsert_followup_db(&conn, &item).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn teammates_followups_snooze(
    app: AppHandle,
    id: String,
    snoozed_until: i64,
) -> Result<(), String> {
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    snooze_followup_db(&conn, &id, snoozed_until, now_ms()).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn teammates_followups_set_status(
    app: AppHandle,
    id: String,
    status: String,
) -> Result<(), String> {
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    set_followup_status_db(&conn, &id, &status, now_ms()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_snoozes_and_resolves_followups() {
        let conn = Connection::open_in_memory().unwrap();
        let rec = FollowUpRecord {
            id: "fu-1".into(),
            topic: "deadline".into(),
            title: "Ship release notes before 5pm".into(),
            source_teammate_id: "tm-lead".into(),
            source_message_id: Some("msg-12".into()),
            due_at: Some(2_000),
            snoozed_until: None,
            status: "open".into(),
            priority: "high".into(),
            created_at: 1_000,
            updated_at: 1_000,
        };
        upsert_followup_db(&conn, &rec).unwrap();
        snooze_followup_db(&conn, "fu-1", 5_000, 1_500).unwrap();
        set_followup_status_db(&conn, "fu-1", "done", 2_000).unwrap();

        let items = list_followups_db(&conn).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].snoozed_until, Some(5_000));
        assert_eq!(items[0].status, "done");
    }
}
