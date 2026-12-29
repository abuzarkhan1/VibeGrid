use std::path::{Path, PathBuf};

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::browser::registry::PaneInfo;
use crate::browser::BrowserHost;
use crate::session_store::SessionStore;
use crate::worktrees::contains_working_dir;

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

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserLockHolder {
    pub pane_id: String,
    pub session_id: String,
    pub teammate_id: String,
    pub profile_slug: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeLockHolder {
    pub path: String,
    pub removing: bool,
    pub teammate_id: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourceLockHolders {
    pub browser_holders: Vec<BrowserLockHolder>,
    pub worktree_holders: Vec<WorktreeLockHolder>,
}

pub(crate) fn set_channel_archived_db(
    conn: &Connection,
    channel_id: &str,
    archived: bool,
    ts: i64,
) -> Result<(), String> {
    if channel_id == "crew" {
        return Err("Cannot archive default #crew channel".to_string());
    }
    let val = if archived { Some(ts) } else { None };
    ensure_channel_tables(conn).map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE teammate_channels SET archived_at = ?1, updated_at = ?2 WHERE channel_id = ?3",
        params![val, ts, channel_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub(crate) fn resolve_browser_lock_holders_db(
    conn: &Connection,
    panes: &[PaneInfo],
) -> Vec<BrowserLockHolder> {
    let mut out = Vec::new();
    for pane in panes {
        let Some(session_id) = pane.session_id.as_deref() else {
            continue;
        };
        let Some(teammate_id) =
            crate::teammates_mcp_acl::resolve_teammate_id_for_session(conn, session_id)
        else {
            continue;
        };
        let profile_slug = conn
            .query_row(
                "SELECT profile_slug FROM teammate_browser_profiles WHERE teammate_id = ?1",
                params![teammate_id],
                |r| r.get::<_, String>(0),
            )
            .ok()
            .filter(|s| !s.trim().is_empty());
        out.push(BrowserLockHolder {
            pane_id: pane.id.clone(),
            session_id: session_id.to_string(),
            teammate_id,
            profile_slug,
        });
    }
    out
}

pub(crate) fn resolve_worktree_lock_holders_db(
    conn: &Connection,
    reservations: &[(PathBuf, bool)],
) -> Vec<WorktreeLockHolder> {
    let tasks: Vec<(String, String, Option<String>, String)> = conn
        .prepare(
            "SELECT teammate_id, target_project_cwd, worktree_cwd, state
             FROM teammate_tasks
             ORDER BY CASE WHEN state IN ('working', 'starting', 'waiting') THEN 0 ELSE 1 END, updated_at DESC",
        )
        .ok()
        .and_then(|mut stmt| {
            stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, String>(3)?,
                ))
            })
            .ok()
            .map(|rows| rows.filter_map(Result::ok).collect())
        })
        .unwrap_or_default();

    let mut out = Vec::with_capacity(reservations.len());
    for (reserved_path, removing) in reservations {
        let holder = tasks
            .iter()
            .find_map(|(teammate_id, project_cwd, worktree_cwd, _state)| {
                if let Some(wt) = worktree_cwd.as_deref().filter(|s| !s.trim().is_empty()) {
                    let wt_path = Path::new(wt);
                    if contains_working_dir(reserved_path, wt_path)
                        || contains_working_dir(wt_path, reserved_path)
                    {
                        return Some(teammate_id.clone());
                    }
                }
                if !project_cwd.trim().is_empty() {
                    let proj_path = Path::new(project_cwd);
                    if contains_working_dir(reserved_path, proj_path)
                        || contains_working_dir(proj_path, reserved_path)
                    {
                        return Some(teammate_id.clone());
                    }
                }
                None
            });
        out.push(WorktreeLockHolder {
            path: reserved_path.to_string_lossy().into_owned(),
            removing: *removing,
            teammate_id: holder,
        });
    }
    out
}

#[tauri::command]
pub fn teammates_channels_archive(
    app: AppHandle,
    channel_id: String,
    archived: bool,
) -> Result<(), String> {
    let ts = now_ms();
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    set_channel_archived_db(&conn, &channel_id, archived, ts)
}

#[tauri::command]
pub fn teammates_resource_lock_holders(app: AppHandle) -> Result<ResourceLockHolders, String> {
    let panes = app
        .try_state::<BrowserHost>()
        .and_then(|host| {
            host.with(|registry| registry.all().cloned().collect::<Vec<_>>())
                .ok()
        })
        .unwrap_or_default();
    let reservations = crate::worktree_lifecycle::active_reservations();
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    Ok(ResourceLockHolders {
        browser_holders: resolve_browser_lock_holders_db(&conn, &panes),
        worktree_holders: resolve_worktree_lock_holders_db(&conn, &reservations),
    })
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

    #[test]
    fn release_channel_isolates_messages_updates_memory_and_archives_restores() {
        let conn = Connection::open_in_memory().unwrap();
        ensure_channel_tables(&conn).unwrap();
        crate::teammates_warroom::ensure_warroom_tables(&conn).unwrap();

        let release = CrewChannelRecord {
            channel_id: "ch-release".to_string(),
            name: "release".to_string(),
            icon: "rocket".to_string(),
            member_ids: vec!["tm-lead".to_string(), "tm-qa".to_string()],
            project_cwds: vec!["/repo".to_string()],
            memory_md: "- Cut RC branch first".to_string(),
            archived_at: None,
            created_at: 1_000,
            updated_at: 1_000,
        };
        upsert_channel_db(&conn, &release).unwrap();

        crate::teammates_warroom::post_warroom_message_db(
            &conn,
            &crate::teammates_warroom::WarRoomMessage {
                id: "m-crew-1".into(),
                channel_id: "crew".into(),
                sender_kind: "user".into(),
                teammate_id: None,
                sender_name: "You".into(),
                text: "General crew update".into(),
                mentioned_ids: vec![],
                created_at: 1_100,
            },
        )
        .unwrap();
        crate::teammates_warroom::post_warroom_message_db(
            &conn,
            &crate::teammates_warroom::WarRoomMessage {
                id: "m-rel-1".into(),
                channel_id: "ch-release".into(),
                sender_kind: "teammate".into(),
                teammate_id: Some("tm-qa".into()),
                sender_name: "QA".into(),
                text: "Smoke checks green for RC1".into(),
                mentioned_ids: vec!["tm-lead".into()],
                created_at: 1_200,
            },
        )
        .unwrap();

        let crew_msgs =
            crate::teammates_warroom::list_warroom_messages_db(&conn, "crew", 50).unwrap();
        let rel_msgs =
            crate::teammates_warroom::list_warroom_messages_db(&conn, "ch-release", 50).unwrap();
        assert_eq!(crew_msgs.len(), 1);
        assert_eq!(crew_msgs[0].id, "m-crew-1");
        assert_eq!(rel_msgs.len(), 1);
        assert_eq!(rel_msgs[0].id, "m-rel-1");
        assert_eq!(rel_msgs[0].channel_id, "ch-release");

        let updated = CrewChannelRecord {
            memory_md: "- Cut RC branch first\n- Require QA sign-off".to_string(),
            updated_at: 2_000,
            ..release
        };
        upsert_channel_db(&conn, &updated).unwrap();
        let after_mem = list_channels_db(&conn)
            .unwrap()
            .into_iter()
            .find(|c| c.channel_id == "ch-release")
            .unwrap();
        assert!(after_mem.memory_md.contains("Require QA sign-off"));

        assert!(set_channel_archived_db(&conn, "crew", true, 2_500).is_err());
        set_channel_archived_db(&conn, "ch-release", true, 2_500).unwrap();
        let archived = list_channels_db(&conn)
            .unwrap()
            .into_iter()
            .find(|c| c.channel_id == "ch-release")
            .unwrap();
        assert_eq!(archived.archived_at, Some(2_500));

        set_channel_archived_db(&conn, "ch-release", false, 3_000).unwrap();
        let restored = list_channels_db(&conn)
            .unwrap()
            .into_iter()
            .find(|c| c.channel_id == "ch-release")
            .unwrap();
        assert_eq!(restored.archived_at, None);
    }

    #[test]
    fn resolves_real_browser_and_worktree_lock_holders() {
        let conn = Connection::open_in_memory().unwrap();
        crate::teammates::ensure_tables(&conn).unwrap();
        conn.execute(
            "INSERT INTO teammate_profiles (id, kind, name, role, mascot_shape, mascot_color, scope_json, chat_harness, chat_model, autonomy, pinned_skills_json, pinned, session_id, status, revision, created_at, updated_at)
             VALUES ('tm-fe', 'specialist', 'Frontend', 'UI', 'circle', '#3b82f6', '{}', 'codex', 'codex:test', 'auto', '[]', 1, 'sess-fe', 'working', 1, 100, 100),
                    ('tm-be', 'specialist', 'Backend', 'API', 'square', '#10b981', '{}', 'codex', 'codex:test', 'auto', '[]', 1, 'sess-be', 'working', 1, 100, 100)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO teammate_tasks (task_id, teammate_id, target_project_cwd, worker_session_id, title, worktree_cwd, state, stopped_by_user, revision, created_at, updated_at)
             VALUES ('task-be-1', 'tm-be', '/tmp/repo-main', 'sess-worker-be', 'Migrate schema', '/tmp/repo-wt-be', 'working', 0, 1, 100, 200)",
            [],
        )
        .unwrap();

        let panes = vec![crate::browser::registry::PaneInfo {
            id: "pane-1".into(),
            session_id: Some("sess-fe".into()),
            url: "http://localhost:3000".into(),
            title: "App".into(),
            visible: true,
        }];
        let browser_holders = resolve_browser_lock_holders_db(&conn, &panes);
        assert_eq!(browser_holders.len(), 1);
        assert_eq!(browser_holders[0].teammate_id, "tm-fe");
        assert_eq!(browser_holders[0].pane_id, "pane-1");

        let worktree_holders = resolve_worktree_lock_holders_db(
            &conn,
            &[(std::path::PathBuf::from("/tmp/repo-wt-be"), false)],
        );
        assert_eq!(worktree_holders.len(), 1);
        assert_eq!(worktree_holders[0].teammate_id.as_deref(), Some("tm-be"));
        assert!(!worktree_holders[0].removing);
    }
}
