use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::session_store::SessionStore;

pub(crate) fn ensure_mcp_acl_tables(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        r#"
CREATE TABLE IF NOT EXISTS teammate_mcp_acl (
  server_key TEXT PRIMARY KEY,
  account_id TEXT,
  allowed_teammate_ids_json TEXT,
  updated_at INTEGER NOT NULL
);
"#,
    )
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeammateMcpAclEntry {
    pub server_key: String,
    pub account_id: Option<String>,
    pub allowed_teammate_ids: Option<Vec<String>>,
}

pub fn scoped_account_key(server_id: &str, account_id: Option<&str>) -> String {
    match account_id.map(str::trim).filter(|s| !s.is_empty()) {
        Some(acc) => format!("{}#account-{}", server_id.trim(), acc),
        None => server_id.trim().to_string(),
    }
}

pub fn is_mcp_allowed_for_teammate(entry: &TeammateMcpAclEntry, teammate_id: &str) -> bool {
    match &entry.allowed_teammate_ids {
        None => true,
        Some(ids) => ids.iter().any(|id| id == teammate_id),
    }
}

pub fn filter_disallowed_mcp_servers(
    entries: &[TeammateMcpAclEntry],
    teammate_id: &str,
) -> Vec<String> {
    entries
        .iter()
        .filter(|e| !is_mcp_allowed_for_teammate(e, teammate_id))
        .map(|e| e.server_key.clone())
        .collect()
}

pub(crate) fn set_mcp_acl_db(
    conn: &Connection,
    entry: &TeammateMcpAclEntry,
    now_ms: i64,
) -> rusqlite::Result<()> {
    ensure_mcp_acl_tables(conn)?;
    let key = scoped_account_key(&entry.server_key, entry.account_id.as_deref());
    let json = entry
        .allowed_teammate_ids
        .as_ref()
        .and_then(|v| serde_json::to_string(v).ok());
    conn.execute(
        "INSERT OR REPLACE INTO teammate_mcp_acl (server_key, account_id, allowed_teammate_ids_json, updated_at)
         VALUES (?1, ?2, ?3, ?4)",
        params![key, entry.account_id, json, now_ms],
    )?;
    Ok(())
}

pub(crate) fn list_mcp_acl_db(conn: &Connection) -> rusqlite::Result<Vec<TeammateMcpAclEntry>> {
    ensure_mcp_acl_tables(conn)?;
    let mut stmt = conn.prepare(
        "SELECT server_key, account_id, allowed_teammate_ids_json FROM teammate_mcp_acl ORDER BY server_key ASC",
    )?;
    let rows = stmt
        .query_map([], |r| {
            let json: Option<String> = r.get(2)?;
            let allowed = match json {
                None => None,
                Some(raw) => match serde_json::from_str::<Vec<String>>(&raw) {
                    Ok(v) => Some(v),
                    Err(_) => Some(Vec::new()),
                },
            };
            Ok(TeammateMcpAclEntry {
                server_key: r.get(0)?,
                account_id: r.get(1)?,
                allowed_teammate_ids: allowed,
            })
        })?
        .filter_map(Result::ok)
        .collect();
    Ok(rows)
}

#[tauri::command]
pub fn teammates_mcp_acl_list(app: AppHandle) -> Result<Vec<TeammateMcpAclEntry>, String> {
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    list_mcp_acl_db(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn teammates_mcp_acl_set(app: AppHandle, entry: TeammateMcpAclEntry) -> Result<(), String> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    set_mcp_acl_db(&conn, &entry, now).map_err(|e| e.to_string())
}

pub(crate) fn resolve_teammate_id_for_session(
    conn: &Connection,
    session_id: &str,
) -> Option<String> {
    if let Ok(id) = conn.query_row(
        "SELECT id FROM teammate_profiles WHERE session_id = ?1 LIMIT 1",
        params![session_id],
        |r| r.get::<_, String>(0),
    ) {
        return Some(id);
    }
    if let Ok(id) = conn.query_row(
        "SELECT teammate_id FROM teammate_tasks WHERE worker_session_id = ?1 LIMIT 1",
        params![session_id],
        |r| r.get::<_, String>(0),
    ) {
        return Some(id);
    }
    conn.query_row(
        "SELECT teammate_id FROM teammate_side_threads WHERE session_id = ?1 LIMIT 1",
        params![session_id],
        |r| r.get::<_, String>(0),
    )
    .ok()
}

pub(crate) fn resolve_denied_servers_for_session(
    app: &AppHandle,
    session_id: &str,
) -> Result<Option<(String, Vec<String>)>, String> {
    let Some(store) = app.try_state::<SessionStore>() else {
        return Ok(None);
    };
    let conn = store.lock_conn()?;
    let Some(teammate_id) = resolve_teammate_id_for_session(&conn, session_id) else {
        return Ok(None);
    };
    let entries = list_mcp_acl_db(&conn)
        .map_err(|e| format!("Could not load MCP ACL rules for teammate '{teammate_id}': {e}"))?;
    let denied = filter_disallowed_mcp_servers(&entries, &teammate_id);
    Ok(Some((teammate_id, denied)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_per_teammate_mcp_allowlist_and_fails_closed_on_corrupt_json() {
        let conn = Connection::open_in_memory().unwrap();
        let entry = TeammateMcpAclEntry {
            server_key: "github".into(),
            account_id: Some("work".into()),
            allowed_teammate_ids: Some(vec!["tm-lead".into(), "tm-sec".into()]),
        };
        set_mcp_acl_db(&conn, &entry, 1_000).unwrap();
        let loaded = list_mcp_acl_db(&conn).unwrap();
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].server_key, "github#account-work");
        assert!(is_mcp_allowed_for_teammate(&loaded[0], "tm-lead"));
        assert!(!is_mcp_allowed_for_teammate(&loaded[0], "tm-docs"));
        assert_eq!(
            filter_disallowed_mcp_servers(&loaded, "tm-docs"),
            vec!["github#account-work"]
        );

        conn.execute(
            "INSERT INTO teammate_mcp_acl (server_key, account_id, allowed_teammate_ids_json, updated_at)
             VALUES ('prod-db', NULL, '{broken-json', 2000)",
            [],
        )
        .unwrap();
        let all = list_mcp_acl_db(&conn).unwrap();
        let db_entry = all.iter().find(|e| e.server_key == "prod-db").unwrap();
        assert!(!is_mcp_allowed_for_teammate(db_entry, "tm-lead"));

        conn.execute(
            "CREATE TABLE teammate_profiles (id TEXT PRIMARY KEY, session_id TEXT NOT NULL)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO teammate_profiles (id, session_id) VALUES ('tm-docs', 'sess-dm-docs')",
            [],
        )
        .unwrap();
        assert_eq!(
            resolve_teammate_id_for_session(&conn, "sess-dm-docs").as_deref(),
            Some("tm-docs")
        );
    }
}
