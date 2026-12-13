use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use tauri::State;

use crate::session_store::{now_millis, validate_id, SessionStore};

const LABEL_MAX: usize = 200;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PinnedMessage {
    pub session_id: String,
    pub message_id: String,
    pub label: String,
    pub done: bool,
    pub created_at: i64,
}

pub fn ensure_table(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS session_pinned_messages (
           session_id TEXT NOT NULL,
           message_id TEXT NOT NULL,
           label TEXT NOT NULL DEFAULT '',
           done INTEGER NOT NULL DEFAULT 0,
           created_at INTEGER NOT NULL,
           PRIMARY KEY (session_id, message_id)
         );",
    )
}

fn from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<PinnedMessage> {
    Ok(PinnedMessage {
        session_id: row.get(0)?,
        message_id: row.get(1)?,
        label: row.get(2)?,
        done: row.get(3)?,
        created_at: row.get(4)?,
    })
}

fn validate(session_id: &str, message_id: &str) -> Result<(), String> {
    validate_id(session_id, "session")?;
    validate_id(message_id, "message")
}

fn clean_label(label: &str) -> Result<String, String> {
    let label = label.trim();
    if label.chars().count() > LABEL_MAX {
        return Err("Pin label is too long".into());
    }
    Ok(label.to_string())
}

fn list(conn: &Connection, session_id: &str) -> Result<Vec<PinnedMessage>, String> {
    validate_id(session_id, "session")?;
    let mut statement = conn
        .prepare(
            "SELECT session_id, message_id, label, done, created_at
             FROM session_pinned_messages
             WHERE session_id = ?1
             ORDER BY created_at, message_id",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map(params![session_id], from_row)
        .map_err(|error| error.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|error| error.to_string())
}

fn read(conn: &Connection, session_id: &str, message_id: &str) -> Result<PinnedMessage, String> {
    validate(session_id, message_id)?;
    conn.query_row(
        "SELECT session_id, message_id, label, done, created_at
         FROM session_pinned_messages
         WHERE session_id = ?1 AND message_id = ?2",
        params![session_id, message_id],
        from_row,
    )
    .optional()
    .map_err(|error| error.to_string())?
    .ok_or_else(|| "Pinned message not found".into())
}

fn add(
    conn: &Connection,
    session_id: &str,
    message_id: &str,
    label: &str,
    now: i64,
) -> Result<PinnedMessage, String> {
    validate(session_id, message_id)?;
    let label = clean_label(label)?;
    conn.execute(
        "INSERT INTO session_pinned_messages
           (session_id, message_id, label, done, created_at)
         VALUES (?1, ?2, ?3, 0, ?4)
         ON CONFLICT(session_id, message_id) DO NOTHING",
        params![session_id, message_id, label, now],
    )
    .map_err(|error| error.to_string())?;
    read(conn, session_id, message_id)
}

fn remove(conn: &Connection, session_id: &str, message_id: &str) -> Result<(), String> {
    validate(session_id, message_id)?;
    conn.execute(
        "DELETE FROM session_pinned_messages
         WHERE session_id = ?1 AND message_id = ?2",
        params![session_id, message_id],
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}

fn set_done(
    conn: &Connection,
    session_id: &str,
    message_id: &str,
    done: bool,
) -> Result<PinnedMessage, String> {
    validate(session_id, message_id)?;
    let changed = conn
        .execute(
            "UPDATE session_pinned_messages SET done = ?3
             WHERE session_id = ?1 AND message_id = ?2",
            params![session_id, message_id, done],
        )
        .map_err(|error| error.to_string())?;
    if changed == 0 {
        return Err("Pinned message not found".into());
    }
    read(conn, session_id, message_id)
}

fn set_label(
    conn: &Connection,
    session_id: &str,
    message_id: &str,
    label: &str,
) -> Result<PinnedMessage, String> {
    validate(session_id, message_id)?;
    let label = clean_label(label)?;
    let changed = conn
        .execute(
            "UPDATE session_pinned_messages SET label = ?3
             WHERE session_id = ?1 AND message_id = ?2",
            params![session_id, message_id, label],
        )
        .map_err(|error| error.to_string())?;
    if changed == 0 {
        return Err("Pinned message not found".into());
    }
    read(conn, session_id, message_id)
}

#[tauri::command(async)]
pub fn pinned_messages_list(
    store: State<'_, SessionStore>,
    session_id: String,
) -> Result<Vec<PinnedMessage>, String> {
    let conn = store.lock_conn()?;
    list(&conn, &session_id)
}

#[tauri::command(async)]
pub fn pinned_messages_add(
    store: State<'_, SessionStore>,
    session_id: String,
    message_id: String,
    label: String,
) -> Result<PinnedMessage, String> {
    let conn = store.lock_conn()?;
    add(&conn, &session_id, &message_id, &label, now_millis())
}

#[tauri::command(async)]
pub fn pinned_messages_remove(
    store: State<'_, SessionStore>,
    session_id: String,
    message_id: String,
) -> Result<(), String> {
    let conn = store.lock_conn()?;
    remove(&conn, &session_id, &message_id)
}

#[tauri::command(async)]
pub fn pinned_messages_set_done(
    store: State<'_, SessionStore>,
    session_id: String,
    message_id: String,
    done: bool,
) -> Result<PinnedMessage, String> {
    let conn = store.lock_conn()?;
    set_done(&conn, &session_id, &message_id, done)
}

#[tauri::command(async)]
pub fn pinned_messages_set_label(
    store: State<'_, SessionStore>,
    session_id: String,
    message_id: String,
    label: String,
) -> Result<PinnedMessage, String> {
    let conn = store.lock_conn()?;
    set_label(&conn, &session_id, &message_id, &label)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> SessionStore {
        SessionStore::open_in_memory().unwrap()
    }

    #[test]
    fn migrate_creates_pinned_messages_table() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let table: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master
                 WHERE type = 'table' AND name = 'session_pinned_messages'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(table, 1);
    }

    #[test]
    fn list_is_empty_until_something_is_pinned() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        assert_eq!(list(&conn, "session-1").unwrap(), Vec::new());
    }

    #[test]
    fn add_then_list_round_trips() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let pinned = add(&conn, "session-1", "block-1", "The reply", 12).unwrap();
        assert_eq!(
            pinned,
            PinnedMessage {
                session_id: "session-1".into(),
                message_id: "block-1".into(),
                label: "The reply".into(),
                done: false,
                created_at: 12,
            }
        );
        assert_eq!(list(&conn, "session-1").unwrap(), vec![pinned]);
    }

    #[test]
    fn adding_the_same_message_twice_keeps_the_first_pin() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let first = add(&conn, "session-1", "block-1", "First label", 1).unwrap();
        let second = add(&conn, "session-1", "block-1", "Second label", 2).unwrap();
        assert_eq!(second, first);
        assert_eq!(list(&conn, "session-1").unwrap(), vec![first]);
    }

    #[test]
    fn pins_are_scoped_per_session_and_ordered_by_pin_time() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        add(&conn, "session-2", "block-2", "Late", 3).unwrap();
        add(&conn, "session-1", "block-1", "Early", 1).unwrap();
        add(&conn, "session-1", "block-3", "Middle", 2).unwrap();
        assert_eq!(
            list(&conn, "session-1")
                .unwrap()
                .into_iter()
                .map(|pinned| pinned.message_id)
                .collect::<Vec<_>>(),
            vec!["block-1", "block-3"]
        );
        assert_eq!(list(&conn, "session-2").unwrap().len(), 1);
    }

    #[test]
    fn remove_deletes_only_that_pin() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        add(&conn, "session-1", "block-1", "One", 1).unwrap();
        add(&conn, "session-1", "block-2", "Two", 2).unwrap();
        remove(&conn, "session-1", "block-1").unwrap();
        assert_eq!(
            list(&conn, "session-1")
                .unwrap()
                .into_iter()
                .map(|pinned| pinned.message_id)
                .collect::<Vec<_>>(),
            vec!["block-2"]
        );
        assert!(remove(&conn, "session-1", "block-1").is_ok());
    }

    #[test]
    fn set_done_toggles_the_checklist_mark() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        add(&conn, "session-1", "block-1", "One", 1).unwrap();
        let done = set_done(&conn, "session-1", "block-1", true).unwrap();
        assert!(done.done);
        assert_eq!(read(&conn, "session-1", "block-1").unwrap(), done);
        assert!(!set_done(&conn, "session-1", "block-1", false).unwrap().done);
    }

    #[test]
    fn set_label_trims_and_updates_the_row() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        add(&conn, "session-1", "block-1", "Original", 1).unwrap();
        let renamed = set_label(&conn, "session-1", "block-1", "  Renamed  ").unwrap();
        assert_eq!(renamed.label, "Renamed");
        assert_eq!(
            read(&conn, "session-1", "block-1").unwrap().label,
            "Renamed"
        );
    }

    #[test]
    fn mutating_an_unknown_pin_errors() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        assert!(set_done(&conn, "session-1", "missing", true).is_err());
        assert!(set_label(&conn, "session-1", "missing", "Name").is_err());
    }

    #[test]
    fn rejects_invalid_ids() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        assert!(add(&conn, "../session", "block-1", "Label", 1).is_err());
        assert!(add(&conn, "session-1", "bad id", "Label", 1).is_err());
        assert!(list(&conn, "").is_err());
        assert!(remove(&conn, "session-1", "").is_err());
    }

    #[test]
    fn accepts_labels_at_the_limit_and_rejects_above_it() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let at_limit = "a".repeat(LABEL_MAX);
        assert!(add(&conn, "session-1", "block-1", &at_limit, 1).is_ok());
        let above_limit = "a".repeat(LABEL_MAX + 1);
        assert!(add(&conn, "session-2", "block-1", &above_limit, 1).is_err());
    }
}
