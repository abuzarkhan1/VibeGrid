//! Small sidebar metadata can be gathered before the UI constructs chat entities.
use super::Store;
use crate::{agent::AccessMode, orchestration, session_groups};
use std::collections::{HashMap, HashSet};

#[derive(Default)]
pub struct SessionSidebarMetadata {
    pub worktrees: HashMap<i64, Option<String>>,
    pub details: HashMap<i64, MobileSessionMetadata>,
    pub drafts: HashSet<i64>,
    pub sidebar_hidden: HashSet<i64>,
    pub started_by: HashMap<i64, i64>,
    /// Explicit schema-v2 provenance: the session that created each session,
    /// resolved to UI handles. Empty on pre-v22 databases (fallback reads).
    pub source_session_id: HashMap<i64, i64>,
    /// How each session came to exist (e.g. "agent"), when recorded.
    pub creation_source: HashMap<i64, String>,
    /// Provider-native subagent ownership links, when recorded.
    pub parent_session_id: HashMap<i64, i64>,
    pub orchestrations: HashMap<i64, orchestration::Summary>,
    pub groups: HashMap<String, session_groups::Groups>,
    pub reminders: Vec<super::Reminder>,
}

/// Scalar fields sent to paired phones, including sessions with no live view.
/// Model IDs use the native representation, as agent_settings does.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct MobileSessionMetadata {
    pub model: Option<String>,
    pub branch: Option<String>,
    pub worktree_cwd: Option<String>,
    pub worktree_removed: bool,
    pub access: AccessMode,
}

impl Store {
    /// One bounded metadata query per publication. Never decode transcript
    /// bodies or model controls, or load a Conversation just to list it.
    pub fn mobile_session_metadata(&self) -> Result<HashMap<i64, MobileSessionMetadata>, String> {
        let shared = self.shared.is_some();
        let query = if shared {
            format!(
                "SELECT id,harness,substr(model,1,512),substr({},1,512),substr({},1,4096),coalesce({},0),coalesce({},'supervised') FROM sessions",
                self.shared_field("branch", "NULL"),
                self.shared_field("worktree_cwd", "NULL"),
                self.shared_field("worktree_removed", "0"),
                self.shared_field("runtime_mode", "'supervised'"),
            )
        } else {
            "SELECT cast(n.id AS TEXT),n.provider,
             CASE WHEN json_valid(s.value) THEN substr(json_extract(s.value,'$.model'),1,512) END,
             NULL,
             CASE WHEN json_valid(s.value) THEN substr(json_extract(s.value,'$.worktree_cwd'),1,4096) END,
             CASE WHEN json_valid(s.value) THEN coalesce(json_extract(s.value,'$.worktree_removed'),0) ELSE 0 END,
             CASE WHEN json_valid(s.value) THEN coalesce(json_extract(s.value,'$.access'),'supervised') ELSE 'supervised' END
             FROM native_sessions n LEFT JOIN native_settings s ON s.key='agent:'||n.id".into()
        };
        let mut statement = self.conn.prepare(&query).map_err(|e| e.to_string())?;
        let rows = statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, Option<String>>(3)?,
                    row.get::<_, Option<String>>(4)?,
                    row.get::<_, bool>(5)?,
                    row.get::<_, String>(6)?,
                ))
            })
            .map_err(|e| e.to_string())?;
        let mut result = HashMap::new();
        for row in rows {
            let (id, provider, model, branch, worktree_cwd, worktree_removed, access) =
                row.map_err(|e| e.to_string())?;
            let id = if shared {
                self.shared_register(&id)?
            } else {
                id.parse::<i64>().map_err(|e| e.to_string())?
            };
            result.insert(
                id,
                MobileSessionMetadata {
                    model: model
                        .as_deref()
                        .and_then(|model| super::native_model(model, &provider)),
                    branch,
                    worktree_cwd,
                    worktree_removed,
                    access: AccessMode::from_id(&access),
                },
            );
        }
        Ok(result)
    }

    /// Reads no transcript bodies or full agent settings. Call this on a loader
    /// thread, before handing the snapshot to the interactive shell.
    pub fn session_sidebar_metadata(&self, projects: &[String]) -> SessionSidebarMetadata {
        let (source_session_id, creation_source, parent_session_id) = if self.shared.is_some() {
            self.shared_session_topology().unwrap_or_default()
        } else {
            Default::default()
        };
        SessionSidebarMetadata {
            worktrees: self.session_worktrees().unwrap_or_default(),
            details: self.mobile_session_metadata().unwrap_or_default(),
            drafts: self.draft_sessions().unwrap_or_default(),
            sidebar_hidden: if self.shared.is_some() {
                self.shared_sidebar_hidden().unwrap_or_default()
            } else {
                HashSet::new()
            },
            started_by: self.started_links().unwrap_or_default(),
            source_session_id,
            creation_source,
            parent_session_id,
            orchestrations: self.orchestration_summaries().unwrap_or_default(),
            groups: projects
                .iter()
                .filter_map(|project| {
                    self.groups(project)
                        .ok()
                        .map(|groups| (project.clone(), groups))
                })
                .collect(),
            reminders: self.reminders().unwrap_or_default(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn mobile_metadata_keeps_saved_branches_worktrees_models_and_access_without_decoding_history() {
        let store = Store::open_vibegrid(Path::new(":memory:")).unwrap();
        let session = store.create("claude", "/project").unwrap();
        let id = store.persisted_session_id(session.id).unwrap();
        store.conn.execute("UPDATE sessions SET model='claude:opus-5-5[effort=high]',branch='feature/mobile',worktree_cwd='/project-worktrees/mobile',runtime_mode='full-access',model_settings='broken JSON',blocks_json='broken JSON' WHERE id=?1", [&id]).unwrap();
        let metadata = store
            .mobile_session_metadata()
            .unwrap()
            .remove(&session.id)
            .unwrap();
        assert_eq!(metadata.model.as_deref(), Some("claude-opus-5-5"));
        assert_eq!(metadata.branch.as_deref(), Some("feature/mobile"));
        assert_eq!(
            metadata.worktree_cwd.as_deref(),
            Some("/project-worktrees/mobile")
        );
        assert_eq!(metadata.access, AccessMode::FullAccess);
        assert!(!metadata.worktree_removed);
        // Scalar updates need not change updated_at to appear on the phone.
        store.conn.execute("UPDATE sessions SET model='claude:sonnet',branch='main',worktree_removed=1,runtime_mode='read-only' WHERE id=?1", [&id]).unwrap();
        let next = store
            .mobile_session_metadata()
            .unwrap()
            .remove(&session.id)
            .unwrap();
        assert_eq!(next.model.as_deref(), Some("sonnet"));
        assert_eq!(next.branch.as_deref(), Some("main"));
        assert!(next.worktree_removed);
        assert_eq!(next.access, AccessMode::ReadOnly);
    }

    #[test]
    fn mobile_metadata_supports_legacy_defaults_and_invalid_settings_without_history_reads() {
        let store = Store::open(Path::new(":memory:")).unwrap();
        let first = store.create("codex", "/project").unwrap();
        let second = store.create("claude", "/other").unwrap();
        store.conn.execute("INSERT INTO native_settings(key,value) VALUES('agent:'||?1,?2)", rusqlite::params![first.id, serde_json::json!({"model":"codex:gpt-6.1-sol", "worktree_cwd":"/linked", "access":"auto", "worktree_removed":true}).to_string()]).unwrap();
        store
            .conn
            .execute(
                "INSERT INTO native_settings(key,value) VALUES('agent:'||?1,'broken JSON')",
                [second.id],
            )
            .unwrap();
        store.conn.execute_batch("DROP TABLE native_rows").unwrap();
        let metadata = store.mobile_session_metadata().unwrap();
        assert_eq!(metadata[&first.id].model.as_deref(), Some("gpt-6.1-sol"));
        assert_eq!(metadata[&first.id].worktree_cwd.as_deref(), Some("/linked"));
        assert_eq!(metadata[&first.id].access, AccessMode::Auto);
        assert!(metadata[&first.id].worktree_removed);
        assert_eq!(metadata[&second.id], MobileSessionMetadata::default());
    }

    #[test]
    fn sidebar_snapshot_keeps_old_history_without_reading_transcripts() {
        let store = Store::open(Path::new(":memory:")).unwrap();
        let first = store.create("codex", "/work/first").unwrap();
        let second = store.create("claude", "/work/second").unwrap();
        // A malformed body must not be decoded while gathering sidebar state.
        store.conn.execute("INSERT INTO native_rows(session_id,row_ix,role,body,first) VALUES(?1,0,'user','not JSON',1)", [first.id]).unwrap();
        let snapshot = store.session_sidebar_metadata(&["/work/first".into()]);
        assert!(snapshot.worktrees.contains_key(&first.id));
        assert!(snapshot.worktrees.contains_key(&second.id));
        assert!(snapshot.details.contains_key(&first.id));
        assert!(snapshot.details.contains_key(&second.id));
        assert!(snapshot.groups.contains_key("/work/first"));
        assert!(!snapshot.groups.contains_key("/work/second"));
    }

    /// Schema-v2 provenance: an explicit source_session_id outranks the
    /// legacy app-<caller>-<request> id convention, which stays the fallback.
    #[test]
    fn started_links_prefer_explicit_source_session_id_over_the_id_convention() {
        let store = Store::open_vibegrid(Path::new(":memory:")).unwrap();
        for (id, hidden, source) in [
            ("caller-a", 0, None),
            ("caller-b", 0, None),
            ("app-caller-a-explicit", 1, Some("caller-b")),
            ("app-caller-a-legacy", 1, None),
            ("app-caller-a-dangling", 1, Some("removed-caller")),
            ("app-self-link", 1, Some("app-self-link")),
        ] {
            store.conn.execute(
                "INSERT INTO sessions(id,cwd,harness,model,runtime_mode,title,blocks_json,created_at,updated_at,has_user_message,sidebar_hidden,source_session_id,creation_source) VALUES(?1,'/project','codex','codex:model','supervised',?1,'[]',1,2,1,?2,?3,?4)",
                rusqlite::params![id, hidden, source, source.map(|_| "agent")],
            ).unwrap();
        }
        let links = store.started_links().unwrap();
        let explicit = store
            .resolve_existing_session_id("app-caller-a-explicit")
            .unwrap();
        let legacy = store
            .resolve_existing_session_id("app-caller-a-legacy")
            .unwrap();
        let dangling = store
            .resolve_existing_session_id("app-caller-a-dangling")
            .unwrap();
        let self_link = store.resolve_existing_session_id("app-self-link").unwrap();
        let caller_a = store.resolve_existing_session_id("caller-a").unwrap();
        let caller_b = store.resolve_existing_session_id("caller-b").unwrap();
        assert_eq!(links[&explicit], caller_b, "explicit provenance wins");
        assert_eq!(links[&legacy], caller_a, "the id convention still works");
        assert_eq!(links[&dangling], caller_a, "dangling sources fall back");
        assert!(!links.contains_key(&self_link), "self-links never resolve");

        let metadata = store.session_sidebar_metadata(&["/project".into()]);
        assert_eq!(metadata.started_by[&explicit], caller_b);
        assert_eq!(metadata.source_session_id[&explicit], caller_b);
        assert_eq!(metadata.creation_source[&explicit], "agent");
        assert!(
            !metadata.source_session_id.contains_key(&legacy),
            "legacy children carry no explicit field"
        );
        assert!(metadata.parent_session_id.is_empty());
    }

    /// Existing pre-v22 databases are validated, never altered: the fallback
    /// reads keep the id convention and started-by settings working.
    #[test]
    fn started_links_fallback_reads_keep_pre_v22_schemas_working() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("legacy.db");
        let conn = rusqlite::Connection::open(&path).unwrap();
        conn.execute_batch(
            "CREATE TABLE sessions (
             id TEXT PRIMARY KEY, cwd TEXT NOT NULL, harness TEXT NOT NULL,
             model TEXT NOT NULL, model_settings TEXT NOT NULL DEFAULT '{}',
             runtime_mode TEXT NOT NULL, title TEXT NOT NULL, provider_session_id TEXT,
             blocks_json TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL,
             updated_at INTEGER NOT NULL, branch TEXT, context_used INTEGER, context_window INTEGER,
             archived INTEGER NOT NULL DEFAULT 0, worktree_cwd TEXT,
             has_user_message INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0,
             linked_work_item_json TEXT, provider_account_id TEXT,
             worktree_removed INTEGER NOT NULL DEFAULT 0, is_draft INTEGER NOT NULL DEFAULT 0,
             automation_id TEXT, queued_messages_json TEXT NOT NULL DEFAULT '[]',
             queue_status TEXT, sidebar_hidden INTEGER NOT NULL DEFAULT 0, inbox_ask TEXT);",
        )
        .unwrap();
        conn.execute(
            "INSERT INTO sessions(id,cwd,harness,model,runtime_mode,title,blocks_json,created_at,updated_at,has_user_message,sidebar_hidden) VALUES('caller','/project','codex','codex:model','supervised','caller','[]',1,2,1,0),('app-caller-task','/project','codex','codex:model','supervised','child','[]',1,2,1,1)",
            [],
        ).unwrap();
        drop(conn);
        let store = Store::open_vibegrid(&path).unwrap();
        let child = store
            .resolve_existing_session_id("app-caller-task")
            .unwrap();
        let caller = store.resolve_existing_session_id("caller").unwrap();
        assert_eq!(store.started_links().unwrap()[&child], caller);
        let metadata = store.session_sidebar_metadata(&["/project".into()]);
        assert_eq!(metadata.started_by[&child], caller);
        assert!(metadata.source_session_id.is_empty());
        assert!(metadata.creation_source.is_empty());
        assert!(metadata.parent_session_id.is_empty());
        // Saving a link still works: the setting lands, the absent columns are skipped.
        store.save_started_link(child, caller).unwrap();
        assert_eq!(store.started_links().unwrap()[&child], caller);
        drop(store);
        let store = Store::open_vibegrid(&path).unwrap();
        assert_eq!(store.started_links().unwrap()[&child], caller);
        let columns: i64 = store
            .conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('sessions') WHERE name='source_session_id'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(columns, 0, "existing databases are never altered");
    }

    /// New installs persist app-CLI links as explicit columns, and the
    /// sidebar metadata exposes all three topology maps.
    #[test]
    fn started_links_save_writes_explicit_topology_columns() {
        let store = Store::open_vibegrid(Path::new(":memory:")).unwrap();
        let caller = store.create("codex", "/project").unwrap();
        let child = store.create("claude", "/project").unwrap();
        store.save_started_link(child.id, caller.id).unwrap();
        let child_original = store.persisted_session_id(child.id).unwrap();
        let caller_original = store.persisted_session_id(caller.id).unwrap();
        let (source, creation): (Option<String>, Option<String>) = store
            .conn
            .query_row(
                "SELECT source_session_id,creation_source FROM sessions WHERE id=?1",
                [&child_original],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(source.as_deref(), Some(caller_original.as_str()));
        assert_eq!(creation.as_deref(), Some("agent"));
        store
            .conn
            .execute(
                "UPDATE sessions SET parent_session_id=?2 WHERE id=?1",
                rusqlite::params![child_original, caller_original],
            )
            .unwrap();
        let metadata = store.session_sidebar_metadata(&["/project".into()]);
        assert_eq!(metadata.started_by[&child.id], caller.id);
        assert_eq!(metadata.source_session_id[&child.id], caller.id);
        assert_eq!(metadata.creation_source[&child.id], "agent");
        assert_eq!(metadata.parent_session_id[&child.id], caller.id);
    }

    /// The hidden-launch listing exception follows explicit provenance too,
    /// so native and web agree on which operator children stay visible.
    #[test]
    fn started_links_keep_hidden_explicit_launches_listed() {
        let store = Store::open_vibegrid(Path::new(":memory:")).unwrap();
        for (id, cwd, hidden, source) in [
            ("caller", "/project", 0, None),
            ("launch-explicit", "/project", 1, Some("caller")),
            ("launch-orphan", "/project", 1, None),
            ("launch-cross-project", "/project", 1, Some("elsewhere")),
            ("elsewhere", "/other", 0, None),
            ("app-caller-legacy", "/project", 1, None),
        ] {
            store.conn.execute(
                "INSERT INTO sessions(id,cwd,harness,model,runtime_mode,title,blocks_json,created_at,updated_at,has_user_message,sidebar_hidden,source_session_id) VALUES(?1,?2,'codex','codex:model','supervised',?1,'[]',1,2,1,?3,?4)",
                rusqlite::params![id, cwd, hidden, source],
            ).unwrap();
        }
        let listed: HashSet<String> = store
            .sessions()
            .unwrap()
            .iter()
            .map(|s| store.persisted_session_id(s.id).unwrap())
            .collect();
        assert!(
            listed.contains("launch-explicit"),
            "explicit source relists"
        );
        assert!(
            listed.contains("app-caller-legacy"),
            "convention still relists"
        );
        assert!(!listed.contains("launch-orphan"), "no link stays hidden");
        assert!(
            !listed.contains("launch-cross-project"),
            "cross-project callers do not relist"
        );
    }
}
