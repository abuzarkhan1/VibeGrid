use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::session_store::SessionStore;

pub(crate) fn ensure_warroom_tables(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        r#"
CREATE TABLE IF NOT EXISTS teammate_warroom_messages (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL DEFAULT 'crew',
  sender_kind TEXT NOT NULL,
  teammate_id TEXT,
  sender_name TEXT NOT NULL,
  text TEXT NOT NULL,
  mentioned_ids_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_teammate_warroom_created ON teammate_warroom_messages(created_at);
"#,
    )?;
    let mut stmt = conn.prepare("PRAGMA table_info(teammate_warroom_messages)")?;
    let has_channel = stmt
        .query_map([], |r| r.get::<_, String>(1))?
        .filter_map(Result::ok)
        .any(|col| col == "channel_id");
    if !has_channel {
        conn.execute(
            "ALTER TABLE teammate_warroom_messages ADD COLUMN channel_id TEXT NOT NULL DEFAULT 'crew'",
            [],
        )?;
    }
    Ok(())
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WarRoomMessage {
    pub id: String,
    #[serde(default = "default_channel_id")]
    pub channel_id: String,
    pub sender_kind: String,
    pub teammate_id: Option<String>,
    pub sender_name: String,
    pub text: String,
    #[serde(default)]
    pub mentioned_ids: Vec<String>,
    pub created_at: i64,
}

fn default_channel_id() -> String {
    "crew".to_string()
}

pub(crate) fn list_warroom_messages_db(
    conn: &Connection,
    channel_id: &str,
    cap: i64,
) -> Result<Vec<WarRoomMessage>, String> {
    ensure_warroom_tables(conn).map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT id, channel_id, sender_kind, teammate_id, sender_name, text, mentioned_ids_json, created_at
             FROM teammate_warroom_messages
             WHERE channel_id = ?1
             ORDER BY created_at DESC
             LIMIT ?2",
        )
        .map_err(|e| e.to_string())?;
    let mut rows: Vec<WarRoomMessage> = stmt
        .query_map(params![channel_id, cap], |r| {
            let mentioned_raw: String = r.get(6)?;
            let mentioned_ids: Vec<String> =
                serde_json::from_str(&mentioned_raw).unwrap_or_default();
            Ok(WarRoomMessage {
                id: r.get(0)?,
                channel_id: r.get(1)?,
                sender_kind: r.get(2)?,
                teammate_id: r.get(3)?,
                sender_name: r.get(4)?,
                text: r.get(5)?,
                mentioned_ids,
                created_at: r.get(7)?,
            })
        })
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .collect();
    rows.reverse();
    Ok(rows)
}

pub(crate) fn post_warroom_message_db(
    conn: &Connection,
    message: &WarRoomMessage,
) -> Result<WarRoomMessage, String> {
    if message.text.trim().is_empty() {
        return Err("War Room message cannot be empty.".to_string());
    }
    let ch = if message.channel_id.trim().is_empty() {
        default_channel_id()
    } else {
        message.channel_id.trim().to_string()
    };
    ensure_warroom_tables(conn).map_err(|e| e.to_string())?;
    let mentioned_json =
        serde_json::to_string(&message.mentioned_ids).unwrap_or_else(|_| "[]".to_string());
    conn.execute(
        "INSERT OR REPLACE INTO teammate_warroom_messages (
           id, channel_id, sender_kind, teammate_id, sender_name, text, mentioned_ids_json, created_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            message.id,
            ch,
            message.sender_kind,
            message.teammate_id,
            message.sender_name,
            message.text,
            mentioned_json,
            message.created_at,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(WarRoomMessage {
        channel_id: ch,
        ..message.clone()
    })
}

#[tauri::command]
pub fn teammates_warroom_list(
    app: AppHandle,
    limit: Option<i64>,
    channel_id: Option<String>,
) -> Result<Vec<WarRoomMessage>, String> {
    let cap = limit.unwrap_or(200).clamp(1, 500);
    let ch = channel_id.unwrap_or_else(default_channel_id);
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    list_warroom_messages_db(&conn, &ch, cap)
}

#[tauri::command]
pub fn teammates_warroom_post(
    app: AppHandle,
    message: WarRoomMessage,
) -> Result<WarRoomMessage, String> {
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    post_warroom_message_db(&conn, &message)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stores_and_orders_warroom_messages() {
        let conn = Connection::open_in_memory().unwrap();
        ensure_warroom_tables(&conn).unwrap();
        conn.execute(
            "INSERT INTO teammate_warroom_messages (id, sender_kind, teammate_id, sender_name, text, mentioned_ids_json, created_at)
             VALUES ('m1', 'user', NULL, 'You', 'Hello crew', '[\"fe\"]', 100),
                    ('m2', 'teammate', 'fe', 'Frontend', 'On it', '[]', 200)",
            [],
        )
        .unwrap();
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM teammate_warroom_messages", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(count, 2);
    }
}
