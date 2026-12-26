use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::session_store::SessionStore;

pub(crate) fn ensure_channel_tables(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        r#"
CREATE TABLE IF NOT EXISTS teammate_channels (
  channel_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'hash',
  member_ids_json TEXT NOT NULL DEFAULT '[]',
  project_cwds_json TEXT NOT NULL DEFAULT '[]',
  memory_md TEXT NOT NULL DEFAULT '',
  archived_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
"#,
    )?;
    let now = now_ms();
    conn.execute(
        "INSERT OR IGNORE INTO teammate_channels (channel_id, name, icon, member_ids_json, project_cwds_json, memory_md, archived_at, created_at, updated_at)
         VALUES ('crew', 'crew', 'hash', '[]', '[]', '', NULL, ?1, ?1)",
        params![now],
    )?;
    Ok(())
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrewChannelRecord {
    pub channel_id: String,
    pub name: String,
    pub icon: String,
    pub member_ids: Vec<String>,
    pub project_cwds: Vec<String>,
    pub memory_md: String,
    pub archived_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn list_channels_db(conn: &Connection) -> rusqlite::Result<Vec<CrewChannelRecord>> {
    ensure_channel_tables(conn)?;
    let mut stmt = conn.prepare(
        "SELECT channel_id, name, icon, member_ids_json, project_cwds_json, memory_md, archived_at, created_at, updated_at
         FROM teammate_channels
         ORDER BY CASE WHEN channel_id = 'crew' THEN 0 ELSE 1 END, created_at ASC",
    )?;
    let rows = stmt
        .query_map([], |r| {
            let members_raw: String = r.get(3)?;
            let projects_raw: String = r.get(4)?;
            Ok(CrewChannelRecord {
                channel_id: r.get(0)?,
                name: r.get(1)?,
                icon: r.get(2)?,
                member_ids: serde_json::from_str(&members_raw).unwrap_or_default(),
                project_cwds: serde_json::from_str(&projects_raw).unwrap_or_default(),
                memory_md: r.get(5)?,
                archived_at: r.get(6)?,
                created_at: r.get(7)?,
                updated_at: r.get(8)?,
            })
        })?
        .filter_map(Result::ok)
        .collect();
    Ok(rows)
}

fn upsert_channel_db(conn: &Connection, rec: &CrewChannelRecord) -> rusqlite::Result<()> {
    ensure_channel_tables(conn)?;
    let members_json = serde_json::to_string(&rec.member_ids).unwrap_or_else(|_| "[]".to_string());
    let projects_json =
        serde_json::to_string(&rec.project_cwds).unwrap_or_else(|_| "[]".to_string());
    conn.execute(
        "INSERT INTO teammate_channels (channel_id, name, icon, member_ids_json, project_cwds_json, memory_md, archived_at, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(channel_id) DO UPDATE SET
           name = excluded.name,
           icon = excluded.icon,
           member_ids_json = excluded.member_ids_json,
           project_cwds_json = excluded.project_cwds_json,
           memory_md = excluded.memory_md,
           archived_at = excluded.archived_at,
           updated_at = excluded.updated_at",
        params![
            rec.channel_id,
            rec.name,
            rec.icon,
            members_json,
            projects_json,
            rec.memory_md,
            rec.archived_at,
            rec.created_at,
            rec.updated_at,
        ],
    )?;
    Ok(())
}

#[tauri::command]
pub fn teammates_channels_list(app: AppHandle) -> Result<Vec<CrewChannelRecord>, String> {
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    list_channels_db(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn teammates_channels_save(
    app: AppHandle,
    channel: CrewChannelRecord,
) -> Result<CrewChannelRecord, String> {
    let clean_name: String = channel
        .name
        .trim()
        .trim_start_matches('#')
        .chars()
        .take(40)
        .collect();
    if clean_name.is_empty() {
        return Err("Channel name cannot be empty".to_string());
    }
    let now = now_ms();
    let rec = CrewChannelRecord {
        channel_id: if channel.channel_id.trim().is_empty() {
            format!("ch-{}", &uuid::Uuid::new_v4().to_string()[..8])
        } else {
            channel.channel_id.trim().to_string()
        },
        name: clean_name,
        icon: if channel.icon.trim().is_empty() {
            "hash".to_string()
        } else {
            channel.icon.trim().to_string()
        },
        member_ids: channel.member_ids,
        project_cwds: channel.project_cwds,
        memory_md: channel.memory_md,
        archived_at: channel.archived_at,
        created_at: if channel.created_at > 0 {
            channel.created_at
        } else {
            now
        },
        updated_at: now,
    };
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    upsert_channel_db(&conn, &rec).map_err(|e| e.to_string())?;
    Ok(rec)
}

#[tauri::command]
pub fn teammates_channels_archive(
    app: AppHandle,
    channel_id: String,
    archived: bool,
) -> Result<(), String> {
    if channel_id == "crew" {
        return Err("Cannot archive default #crew channel".to_string());
    }
    let ts = now_ms();
    let val = if archived { Some(ts) } else { None };
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    ensure_channel_tables(&conn).map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE teammate_channels SET archived_at = ?1, updated_at = ?2 WHERE channel_id = ?3",
        params![val, ts, channel_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seeds_default_crew_and_persists_custom_channels() {
        let conn = Connection::open_in_memory().unwrap();
        let initial = list_channels_db(&conn).unwrap();
        assert_eq!(initial.len(), 1);
        assert_eq!(initial[0].channel_id, "crew");

        let custom = CrewChannelRecord {
            channel_id: "ch-release".to_string(),
            name: "release".to_string(),
            icon: "rocket".to_string(),
            member_ids: vec!["tm-lead".to_string(), "tm-qa".to_string()],
            project_cwds: vec!["/repo".to_string()],
            memory_md: "- Always tag beta first".to_string(),
            archived_at: None,
            created_at: 1000,
            updated_at: 1000,
        };
        upsert_channel_db(&conn, &custom).unwrap();
        let all = list_channels_db(&conn).unwrap();
        assert_eq!(all.len(), 2);
        assert_eq!(all[1].name, "release");
        assert_eq!(all[1].member_ids.len(), 2);
    }
}
