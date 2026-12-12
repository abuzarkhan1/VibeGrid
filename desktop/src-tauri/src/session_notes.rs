use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use tauri::State;

use crate::session_store::{SessionStore, now_millis, validate_id};

const BODY_MAX: usize = 100_000;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionNote {
    pub session_id: String,
    pub body: String,
    pub updated_at: i64,
}

pub fn ensure_table(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS session_notes (
           session_id TEXT PRIMARY KEY,
           body TEXT NOT NULL DEFAULT '',
           updated_at INTEGER NOT NULL
         );",
    )
}

fn get(conn: &Connection, session_id: &str) -> Result<Option<SessionNote>, String> {
    validate_id(session_id, "session")?;
    conn.query_row(
        "SELECT session_id, body, updated_at FROM session_notes WHERE session_id = ?1",
        params![session_id],
        |row| {
            Ok(SessionNote {
                session_id: row.get(0)?,
                body: row.get(1)?,
                updated_at: row.get(2)?,
            })
        },
    )
    .optional()
    .map_err(|error| error.to_string())
}

fn set(conn: &Connection, session_id: &str, body: &str, now: i64) -> Result<SessionNote, String> {
    validate_id(session_id, "session")?;
    if body.chars().count() > BODY_MAX {
        return Err("Note is too large".into());
    }
    conn.execute(
        "INSERT INTO session_notes (session_id, body, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(session_id) DO UPDATE
           SET body = excluded.body, updated_at = excluded.updated_at",
        params![session_id, body, now],
    )
    .map_err(|error| error.to_string())?;
    Ok(SessionNote {
        session_id: session_id.to_string(),
        body: body.to_string(),
        updated_at: now,
    })
}

#[tauri::command(async)]
pub fn session_notes_get(
    store: State<'_, SessionStore>,
    session_id: String,
) -> Result<Option<SessionNote>, String> {
    validate_id(&session_id, "session")?;
    let conn = store.lock_conn()?;
    get(&conn, &session_id)
}

#[tauri::command(async)]
pub fn session_notes_set(
    store: State<'_, SessionStore>,
    session_id: String,
    body: String,
) -> Result<SessionNote, String> {
    let conn = store.lock_conn()?;
    set(&conn, &session_id, &body, now_millis())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> SessionStore {
        SessionStore::open_in_memory().unwrap()
    }

    #[test]
    fn migrate_creates_session_notes_table() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let table: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master
                 WHERE type = 'table' AND name = 'session_notes'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(table, 1);
    }

    #[test]
    fn get_returns_none_until_a_note_is_written() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        assert_eq!(get(&conn, "session-1").unwrap(), None);
    }

    #[test]
    fn set_then_get_round_trips_body_and_timestamp() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let written = set(
            &conn,
            "session-1",
            "Remember the failing test",
            1_700_000_000_000,
        )
        .unwrap();
        assert_eq!(written.session_id, "session-1");
        assert_eq!(written.body, "Remember the failing test");
        assert_eq!(written.updated_at, 1_700_000_000_000);
        assert_eq!(get(&conn, "session-1").unwrap(), Some(written));
    }

    #[test]
    fn set_overwrites_the_previous_body() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        set(&conn, "session-1", "first", 1).unwrap();
        let written = set(&conn, "session-1", "second", 2).unwrap();
        assert_eq!(written.body, "second");
        assert_eq!(written.updated_at, 2);
        let stored = get(&conn, "session-1").unwrap().unwrap();
        assert_eq!(stored.body, "second");
        assert_eq!(stored.updated_at, 2);
    }

    #[test]
    fn clearing_the_body_keeps_an_empty_note() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        set(&conn, "session-1", "draft", 1).unwrap();
        let cleared = set(&conn, "session-1", "", 2).unwrap();
        assert_eq!(cleared.body, "");
        assert_eq!(get(&conn, "session-1").unwrap().unwrap().body, "");
    }

    #[test]
    fn notes_are_scoped_per_session() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        set(&conn, "session-1", "one", 1).unwrap();
        set(&conn, "session-2", "two", 2).unwrap();
        assert_eq!(get(&conn, "session-1").unwrap().unwrap().body, "one");
        assert_eq!(get(&conn, "session-2").unwrap().unwrap().body, "two");
    }

    #[test]
    fn rejects_invalid_session_ids() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        assert!(set(&conn, "../escape", "body", 1).is_err());
        assert!(get(&conn, "").is_err());
    }

    #[test]
    fn accepts_bodies_at_the_limit_and_rejects_above_it() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let at_limit = "a".repeat(BODY_MAX);
        assert!(set(&conn, "session-1", &at_limit, 1).is_ok());
        let above_limit = "a".repeat(BODY_MAX + 1);
        assert!(set(&conn, "session-2", &above_limit, 1).is_err());
    }

    #[test]
    fn the_limit_counts_characters_not_utf8_bytes() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        // 60k characters but 120k bytes: the editor's maxLength counts the
        // former, so a byte cap would reject text the UI calls valid.
        let multibyte = "é".repeat(60_000);
        assert!(multibyte.len() > BODY_MAX);
        assert!(set(&conn, "session-1", &multibyte, 1).is_ok());
    }
}
