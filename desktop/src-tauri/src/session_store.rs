use std::borrow::Cow;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager, State};

const MIGRATION_V1: &str = r#"
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  cwd TEXT NOT NULL,
  harness TEXT NOT NULL,
  model TEXT NOT NULL,
  model_settings TEXT NOT NULL DEFAULT '{}',
  runtime_mode TEXT NOT NULL,
  title TEXT NOT NULL,
  provider_session_id TEXT,
  blocks_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS sessions_cwd_updated_idx
  ON sessions (cwd, updated_at DESC);
"#;

const SESSIONS_COWD_COVER_INDEX_SQL: &str = r#"
CREATE INDEX sessions_cwd_cover_idx
  ON sessions (cwd, (has_user_message = 1 OR fleet_json IS NOT NULL),
               updated_at DESC, id, harness, model, runtime_mode, title,
               provider_session_id, created_at, branch, archived, pinned,
               linked_work_item_json, worktree_cwd, worktree_removed,
               is_draft, automation_id, sidebar_hidden,
               source_session_id, creation_source, parent_session_id,
               turn_state, turn_state_at, has_user_message, fleet_json)
"#;

const MAX_FLEET_LAUNCH_GROUP_ID_LEN: usize = 80;

pub struct SessionStore {
    conn: Mutex<Connection>,
    read_conn: Mutex<Option<Connection>>,
}

impl SessionStore {
    pub fn open(path: PathBuf) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let conn = Connection::open(&path).map_err(|e| e.to_string())?;
        conn.execute_batch("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;")
            .map_err(|e| e.to_string())?;
        migrate(&conn).map_err(|e| e.to_string())?;
        crate::worktrees::reconcile_removals(&conn)?;
        let read_conn = Connection::open(&path).map_err(|e| e.to_string())?;
        read_conn
            .execute_batch("PRAGMA query_only = ON; PRAGMA busy_timeout = 5000;")
            .map_err(|e| e.to_string())?;
        Ok(Self {
            conn: Mutex::new(conn),
            read_conn: Mutex::new(Some(read_conn)),
        })
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self, String> {
        let conn = Connection::open_in_memory().map_err(|e| e.to_string())?;
        conn.execute_batch("PRAGMA foreign_keys = ON;")
            .map_err(|e| e.to_string())?;
        migrate(&conn).map_err(|e| e.to_string())?;
        Ok(Self {
            conn: Mutex::new(conn),
            read_conn: Mutex::new(None),
        })
    }

    pub(crate) fn lock_conn(&self) -> Result<std::sync::MutexGuard<'_, Connection>, String> {
        self.conn
            .lock()
            .map_err(|_| "Session store is locked".into())
    }

    /// Analytics reads share the query-only connection; in-memory test stores
    /// have none, so they fall back to the write connection.
    pub(crate) fn with_read_conn<T>(
        &self,
        read: impl FnOnce(&Connection) -> rusqlite::Result<T>,
    ) -> Result<T, String> {
        let guard = self
            .read_conn
            .lock()
            .map_err(|_| "Session store is locked".to_string())?;
        if let Some(conn) = guard.as_ref() {
            return read(conn).map_err(|error| error.to_string());
        }
        drop(guard);
        let conn = self.lock_conn()?;
        read(&conn).map_err(|error| error.to_string())
    }
}

pub fn init(app: &AppHandle) -> Result<(), String> {
    init_with(
        || app.path().app_data_dir().map_err(|e| e.to_string()),
        SessionStore::open,
        |store| {
            app.manage(store);
            spawn_usage_backfill(app.clone());
        },
    )
}

/// Backfills the usage ledger once, off the UI thread. Rows are keyed so a
/// crash mid-run simply repeats the pass on the next launch.
fn spawn_usage_backfill(app: AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(1));
        let store = app.state::<SessionStore>();
        let conn = match store.lock_conn() {
            Ok(conn) => conn,
            Err(_) => return,
        };
        if let Err(error) = crate::usage::run_backfill(&conn) {
            eprintln!("usage backfill: {error}");
        }
    });
}

// Keep the complete startup path here so the transcript-read test covers it.
fn init_with(
    data_dir: impl FnOnce() -> Result<PathBuf, String>,
    open: impl FnOnce(PathBuf) -> Result<SessionStore, String>,
    manage: impl FnOnce(SessionStore),
) -> Result<(), String> {
    let store = open(data_dir()?.join("vibegrid.db"))?;
    manage(store);
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FleetMetadata {
    pub launch_group_id: String,
    pub pane_index: u32,
    pub autonomous: bool,
}

fn validate_fleet_metadata(fleet: &FleetMetadata) -> Result<(), String> {
    validate_id(&fleet.launch_group_id, "fleet")?;
    if fleet.launch_group_id.len() > MAX_FLEET_LAUNCH_GROUP_ID_LEN {
        return Err("fleet launch group id must be at most 80 characters".into());
    }
    if fleet.pane_index > 15 {
        return Err("fleet pane index must be between 0 and 15".into());
    }
    Ok(())
}

fn parse_fleet_metadata(raw: Option<String>) -> Option<FleetMetadata> {
    raw.and_then(|raw| serde_json::from_str::<FleetMetadata>(&raw).ok())
        .filter(|fleet| validate_fleet_metadata(fleet).is_ok())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionUpsert {
    #[serde(default)]
    pub sidebar_hidden: bool,
    pub id: String,
    pub cwd: String,
    pub harness: String,
    pub model: String,
    pub model_settings: Value,
    pub runtime_mode: String,
    pub title: String,
    #[serde(default)]
    pub provider_session_id: Option<String>,
    #[serde(default)]
    pub provider_account_id: Option<String>,
    #[serde(default)]
    pub fleet: Option<FleetMetadata>,
    pub blocks: Value,
    #[serde(default)]
    pub queued_messages: Vec<Value>,
    #[serde(default)]
    pub queue_status: Option<String>,
    /// Last context-window reading reported by the harness, if any.
    #[serde(default)]
    pub context_used: Option<i64>,
    #[serde(default)]
    pub context_window: Option<i64>,
    /// Continuation brief produced by a VibeGrid-owned compaction; consumed on the next turn.
    #[serde(default)]
    pub compaction_brief: Option<String>,
    #[serde(default)]
    pub branch: Option<String>,
    #[serde(default)]
    pub worktree_cwd: Option<String>,
    #[serde(default)]
    pub worktree_removed: bool,
    #[serde(default)]
    pub linked_work_item: Option<Value>,
    #[serde(default)]
    pub automation_id: Option<String>,
    /// Schema-v2 provenance: the session that created this one, if any.
    #[serde(default)]
    pub source_session_id: Option<String>,
    /// How this session came to exist (e.g. "agent", "automation", "user").
    #[serde(default)]
    pub creation_source: Option<String>,
    /// Provider-native subagent ownership link, if any.
    #[serde(default)]
    pub parent_session_id: Option<String>,
    /// Durable latest-turn lifecycle (turn_lifecycle.rs); absent on old rows.
    #[serde(default)]
    pub turn_state: Option<String>,
    #[serde(default)]
    pub turn_state_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSummary {
    #[serde(default)]
    pub sidebar_hidden: bool,
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub orchestration_lead_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub orchestration: Option<Value>,
    pub cwd: String,
    pub harness: String,
    pub model: String,
    pub runtime_mode: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider_session_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub worktree_cwd: Option<String>,
    #[serde(default)]
    pub worktree_removed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repo: Option<String>,
    pub additions: i64,
    pub deletions: i64,
    pub created_at: i64,
    pub updated_at: i64,
    #[serde(default)]
    pub archived: bool,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub draft: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub linked_work_item: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub automation_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub creation_source: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turn_state: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turn_state_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionRecord {
    #[serde(default)]
    pub sidebar_hidden: bool,
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub orchestration_lead_id: Option<String>,
    pub cwd: String,
    pub harness: String,
    pub model: String,
    pub model_settings: Value,
    pub runtime_mode: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider_session_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider_account_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fleet: Option<FleetMetadata>,
    pub blocks: Value,
    #[serde(default)]
    pub queued_messages: Vec<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub queue_status: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context_used: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context_window: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub compaction_brief: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub worktree_cwd: Option<String>,
    #[serde(default)]
    pub worktree_removed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub linked_work_item: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub automation_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub creation_source: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turn_state: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turn_state_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[tauri::command(async)]
pub fn session_upsert(
    store: State<'_, SessionStore>,
    session: SessionUpsert,
) -> Result<Option<SessionSummary>, String> {
    validate_id(&session.id, "session")?;
    if session.cwd.trim().is_empty() {
        return Err("cwd is required".into());
    }
    if let Some(fleet) = &session.fleet {
        validate_fleet_metadata(fleet)?;
    }
    if let Some(provider_session_id) = &session.provider_session_id {
        if !provider_session_id.is_empty() {
            validate_id(provider_session_id, "provider session")?;
        }
    }
    if let Some(provider_account_id) = &session.provider_account_id {
        if !provider_account_id.is_empty() {
            validate_id(provider_account_id, "provider account")?;
        }
    }
    if let Some(automation_id) = &session.automation_id {
        if !automation_id.is_empty() {
            validate_id(automation_id, "automation")?;
        }
    }
    if let Some(source_session_id) = &session.source_session_id {
        if !source_session_id.is_empty() {
            validate_id(source_session_id, "source session")?;
        }
    }
    if let Some(creation_source) = &session.creation_source {
        if !creation_source.is_empty() {
            validate_id(creation_source, "creation source")?;
        }
    }
    if let Some(parent_session_id) = &session.parent_session_id {
        if !parent_session_id.is_empty() {
            validate_id(parent_session_id, "parent session")?;
        }
    }
    if !session.model_settings.is_object() {
        return Err("modelSettings must be an object".into());
    }
    if !session.blocks.is_array() {
        return Err("blocks must be an array".into());
    }
    if let Some(turn_state) = &session.turn_state {
        if vibegrid_app::turn_lifecycle::TurnState::parse(turn_state).is_none() {
            return Err("turnState must be a known turn lifecycle state".into());
        }
    }

    let conn = store.conn.lock().map_err(|_| "Session store is locked")?;
    let summary = upsert_session_checked(&conn, &session).map_err(|e| e.to_string())?;
    Ok(summary)
}

fn generated_image_paths(blocks: &Value) -> Vec<String> {
    blocks
        .as_array()
        .into_iter()
        .flatten()
        .filter(|block| block.get("role").and_then(Value::as_str) == Some("image"))
        .filter_map(|block| {
            block
                .get("image")
                .and_then(|image| image.get("path"))
                .and_then(Value::as_str)
                .map(str::to_string)
        })
        .collect()
}

#[tauri::command(async)]
pub fn session_list_by_project(
    store: State<'_, SessionStore>,
    cwd: String,
) -> Result<Vec<SessionSummary>, String> {
    if cwd.trim().is_empty() {
        return Err("cwd is required".into());
    }
    let conn = store.conn.lock().map_err(|_| "Session store is locked")?;
    list_by_project(&conn, &cwd).map_err(|e| e.to_string())
}

/// Recent conversations with no selected project, including their isolated chat folders.
#[tauri::command(async)]
pub fn session_list_general(store: State<'_, SessionStore>) -> Result<Vec<SessionSummary>, String> {
    let conn = store.conn.lock().map_err(|_| "Session store is locked")?;
    list_general(&conn).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn session_rebase_project(
    store: State<'_, SessionStore>,
    from_cwd: String,
    to_cwd: String,
) -> Result<(), String> {
    if from_cwd.trim().is_empty() || to_cwd.trim().is_empty() {
        return Err("project paths are required".into());
    }
    let conn = store.conn.lock().map_err(|_| "Session store is locked")?;
    rebase_project(&conn, &from_cwd, &to_cwd).map_err(|error| error.to_string())
}

fn rebase_project(conn: &Connection, from_cwd: &str, to_cwd: &str) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE sessions SET cwd = ?2 WHERE cwd = ?1",
        params![from_cwd, to_cwd],
    )?;
    Ok(())
}

/// Point every chat that ran directly in `old_root` at `new_root`.
///
/// Only the project root moves: a chat that ran in a worktree keeps its own
/// cwd, and every row keeps its worktree binding. The folder itself is never
/// renamed, copied, or deleted here; it is only read to validate the target.
#[tauri::command(async)]
pub fn project_relocate(
    store: State<'_, SessionStore>,
    old_root: String,
    new_root: String,
) -> Result<usize, String> {
    let conn = store.conn.lock().map_err(|_| "Session store is locked")?;
    relocate_project(&conn, &old_root, &new_root)
}

fn relocate_project(conn: &Connection, old_root: &str, new_root: &str) -> Result<usize, String> {
    let old_root = old_root.trim();
    let new_root = new_root.trim();
    if old_root.is_empty() || new_root.is_empty() {
        return Err("project paths are required".into());
    }
    let target = std::fs::canonicalize(crate::fs::expand_home(new_root))
        .map_err(|_| "The new project folder could not be found.".to_string())?;
    if !target.is_dir() {
        return Err("The new project folder could not be found.".into());
    }
    // The old root usually no longer exists, which is why it is being
    // relocated. When it does exist and canonicalizes to the target, the two
    // paths name the same folder and there is nothing to rewrite.
    if std::fs::canonicalize(crate::fs::expand_home(old_root)).is_ok_and(|root| root == target) {
        return Ok(0);
    }

    let tx = conn
        .unchecked_transaction()
        .map_err(|error| error.to_string())?;
    let relocated_at = now_millis();
    // Flatten chains as they are written: after A -> B -> C, both A and B
    // resolve directly to C. Moving back to a previously old root makes that
    // destination authoritative again, so its old mapping is removed below.
    tx.execute(
        "UPDATE project_relocations
            SET new_root = ?2, relocated_at = ?3
          WHERE new_root = ?1",
        params![old_root, new_root, relocated_at],
    )
    .map_err(|error| error.to_string())?;
    tx.execute(
        "DELETE FROM project_relocations WHERE old_root = new_root",
        [],
    )
    .map_err(|error| error.to_string())?;
    tx.execute(
        "DELETE FROM project_relocations WHERE old_root = ?1",
        [new_root],
    )
    .map_err(|error| error.to_string())?;
    tx.execute(
        "INSERT INTO project_relocations (old_root, new_root, relocated_at)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(old_root) DO UPDATE SET
           new_root = excluded.new_root,
           relocated_at = excluded.relocated_at",
        params![old_root, new_root, relocated_at],
    )
    .map_err(|error| error.to_string())?;
    let updated = tx
        .execute(
            "UPDATE sessions SET cwd = ?2 WHERE cwd = ?1",
            params![old_root, new_root],
        )
        .map_err(|error| error.to_string())?;
    tx.commit().map_err(|error| error.to_string())?;
    Ok(updated)
}

fn resolve_project_cwd<'a>(conn: &Connection, cwd: &'a str) -> rusqlite::Result<Cow<'a, str>> {
    let relocated: Option<String> = conn
        .query_row(
            "SELECT new_root FROM project_relocations WHERE old_root = ?1",
            [cwd],
            |row| row.get(0),
        )
        .optional()?;
    Ok(relocated.map(Cow::Owned).unwrap_or(Cow::Borrowed(cwd)))
}

#[tauri::command(async)]
pub fn session_list_linked(store: State<'_, SessionStore>) -> Result<Vec<SessionSummary>, String> {
    let conn = store.conn.lock().map_err(|_| "Session store is locked")?;
    list_linked(&conn).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn session_get(
    store: State<'_, SessionStore>,
    session_id: String,
) -> Result<Option<SessionRecord>, String> {
    validate_id(&session_id, "session")?;
    let conn = store.conn.lock().map_err(|_| "Session store is locked")?;
    let mut record = get_session(&conn, &session_id).map_err(|e| e.to_string())?;
    if let Some(record) = record.as_mut() {
        crate::tool_detail::omit_large_details(&mut record.blocks);
    }
    Ok(record)
}

/// Reads several chats in one round trip. Boot hydrates every restored tab,
/// and one command per chat serialized the whole workspace behind first paint.
#[tauri::command(async)]
pub fn session_get_many(
    store: State<'_, SessionStore>,
    session_ids: Vec<String>,
) -> Result<Vec<SessionRecord>, String> {
    let conn = store.conn.lock().map_err(|_| "Session store is locked")?;
    let mut records = Vec::with_capacity(session_ids.len());
    for session_id in session_ids {
        validate_id(&session_id, "session")?;
        let mut record = match get_session(&conn, &session_id).map_err(|e| e.to_string())? {
            Some(record) => record,
            None => continue,
        };
        crate::tool_detail::omit_large_details(&mut record.blocks);
        records.push(record);
    }
    Ok(records)
}

#[tauri::command(async)]
pub fn session_is_deleted(
    store: State<'_, SessionStore>,
    session_id: String,
) -> Result<bool, String> {
    validate_id(&session_id, "session")?;
    let conn = store.conn.lock().map_err(|_| "Session store is locked")?;
    is_session_deleted(&conn, &session_id).map_err(|e| e.to_string())
}

/// Output the transcript omitted on load, fetched when its row is expanded.
#[tauri::command(async)]
pub fn session_tool_detail(
    store: State<'_, SessionStore>,
    session_id: String,
    block_id: String,
    step_id: Option<String>,
) -> Result<Option<String>, String> {
    validate_id(&session_id, "session")?;
    let conn = store.conn.lock().map_err(|_| "Session store is locked")?;
    crate::tool_detail::stored_detail(&conn, &session_id, &block_id, step_id.as_deref())
        .map_err(|e| e.to_string())
}

const MAX_SEARCH_SCAN: usize = 400;
const MAX_CONVERSATION_HITS: usize = 40;
const MAX_MESSAGE_HITS: usize = 40;
const SNIPPET_RADIUS: usize = 42;
const SEARCH_PROGRESS_INTERVAL: usize = 1_000;
const MAX_SEARCH_BUFFER_BYTES: usize = 8 * 1024 * 1024;
static SESSION_SEARCH_TOKENS: Mutex<Option<HashMap<String, Arc<AtomicU64>>>> = Mutex::new(None);

#[derive(Clone)]
struct SessionSearchToken {
    owner: String,
    counter: Arc<AtomicU64>,
    generation: u64,
}

impl SessionSearchToken {
    fn is_current(&self) -> bool {
        self.counter.load(Ordering::Acquire) == self.generation
    }
}

fn begin_session_search(owner: &str) -> Option<SessionSearchToken> {
    if owner.is_empty() {
        return None;
    }
    let mut tokens = SESSION_SEARCH_TOKENS.lock().ok()?;
    let tokens = tokens.get_or_insert_with(HashMap::new);
    let counter = tokens
        .entry(owner.to_string())
        .or_insert_with(|| Arc::new(AtomicU64::new(0)))
        .clone();
    let generation = counter.fetch_add(1, Ordering::AcqRel).wrapping_add(1);
    Some(SessionSearchToken {
        owner: owner.to_string(),
        counter,
        generation,
    })
}

/// Release the entry a finished search was holding, on every exit path.
///
/// Every search runs under a fresh `searchOwner` (`SearchView` mints a UUID per
/// keystroke), so an entry left behind is never reused or overwritten — it just
/// accumulates for the life of the process. A plain call after the search would
/// not do: the search returns through `?` on any SQLite error, and `SearchView`
/// swallows the rejection, so the error path is the common case, not the rare
/// one. `Drop` covers the early return and the unwind both.
struct SessionSearchRelease(Option<SessionSearchToken>);

impl Drop for SessionSearchRelease {
    fn drop(&mut self) {
        end_session_search(self.0.as_ref());
    }
}

/// The generation check happens under the map lock, not before it.
///
/// `begin_session_search` bumps the counter while holding that same lock, so
/// checking `is_current` outside the critical section leaves a window: a newer
/// search can register in between, and since both tokens share one `Arc`, the
/// `ptr_eq` test cannot tell them apart. Removing the entry then would strip
/// the live search of its registration, leaving it running and impossible to
/// cancel. The superseded search must leave the newer counter alone, so the
/// whole decision has to be atomic with respect to registration.
fn end_session_search(token: Option<&SessionSearchToken>) {
    let Some(token) = token else {
        return;
    };
    let Ok(mut tokens) = SESSION_SEARCH_TOKENS.lock() else {
        return;
    };
    let ours = tokens
        .as_ref()
        .and_then(|tokens| tokens.get(&token.owner))
        .is_some_and(|registered| Arc::ptr_eq(registered, &token.counter) && token.is_current());
    if ours {
        if let Some(tokens) = tokens.as_mut() {
            tokens.remove(&token.owner);
        }
    }
}

#[cfg(test)]
fn session_search_token_registered(owner: &str) -> bool {
    SESSION_SEARCH_TOKENS
        .lock()
        .ok()
        .and_then(|tokens| tokens.as_ref().map(|tokens| tokens.contains_key(owner)))
        .unwrap_or(false)
}

fn cancel_owned_session_search(owner: &str) {
    if owner.is_empty() {
        return;
    }
    if let Ok(mut tokens) = SESSION_SEARCH_TOKENS.lock() {
        if let Some(counter) = tokens.as_mut().and_then(|tokens| tokens.remove(owner)) {
            counter.fetch_add(1, Ordering::AcqRel);
        }
    }
}

fn session_search_is_current(token: Option<&SessionSearchToken>) -> bool {
    token.is_none_or(SessionSearchToken::is_current)
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSearchOptions {
    pub query: String,
    #[serde(default)]
    pub cwd: Option<String>,
    #[serde(default)]
    pub include_archived: bool,
    #[serde(default)]
    pub search_owner: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SessionSearchHit {
    pub kind: String,
    pub session_id: String,
    pub cwd: String,
    pub harness: String,
    pub title: String,
    pub updated_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub block_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    pub preview: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SessionSearchResult {
    pub hits: Vec<SessionSearchHit>,
    pub truncated: bool,
}

#[tauri::command(async)]
pub fn session_search(
    store: State<'_, SessionStore>,
    options: SessionSearchOptions,
) -> Result<SessionSearchResult, String> {
    search_store(&store, &options)
}

fn search_store(
    store: &SessionStore,
    options: &SessionSearchOptions,
) -> Result<SessionSearchResult, String> {
    let token = begin_session_search(&options.search_owner);
    let release = SessionSearchRelease(token.clone());
    let result = {
        let read_conn = store
            .read_conn
            .lock()
            .map_err(|_| "Session read store is locked")?;
        if let Some(conn) = read_conn.as_ref() {
            search_sessions_with_connection(conn, options, token.as_ref())?
        } else {
            let conn = store.conn.lock().map_err(|_| "Session store is locked")?;
            search_sessions_with_connection(&conn, options, token.as_ref())?
        }
    };
    drop(release);
    if session_search_is_current(token.as_ref()) {
        Ok(result)
    } else {
        Ok(SessionSearchResult {
            hits: Vec::new(),
            truncated: false,
        })
    }
}

#[tauri::command(async)]
pub fn cancel_session_search(search_owner: String) {
    cancel_owned_session_search(&search_owner);
}

#[tauri::command(async)]
pub fn session_delete(
    app: AppHandle,
    store: State<'_, SessionStore>,
    session_id: String,
    mut image_paths: Vec<String>,
    record_tombstone: Option<bool>,
) -> Result<(), String> {
    validate_id(&session_id, "session")?;
    let conn = store.conn.lock().map_err(|_| "Session store is locked")?;
    let persisted_paths = get_session(&conn, &session_id)
        .ok()
        .flatten()
        .map(|record| generated_image_paths(&record.blocks))
        .unwrap_or_default();
    image_paths.extend(persisted_paths);
    image_paths.extend(
        crate::vibe_transcript::generated_image_paths(&conn, &session_id)
            .map_err(|e| e.to_string())?,
    );
    delete_session(&conn, &session_id, record_tombstone.unwrap_or(true))
        .map_err(|e| e.to_string())?;
    drop(conn);
    if !image_paths.is_empty() {
        if let Err(error) = crate::fs::delete_generated_images_sync(&app, &image_paths) {
            eprintln!("Generated image cleanup will need a retry: {error}");
        }
    }
    // A deleted projectless chat leaves its own folder behind otherwise, and
    // one empty folder per deleted chat is something nobody ever cleans up.
    chat_workspace_cleanup(&app, &session_id);
    let _ = app.emit(crate::reminders::CHANGED, ());
    Ok(())
}

#[tauri::command(async)]
pub fn session_set_archived(
    store: State<'_, SessionStore>,
    session_id: String,
    archived: bool,
) -> Result<(), String> {
    validate_id(&session_id, "session")?;
    let conn = store.conn.lock().map_err(|_| "Session store is locked")?;
    set_archived(&conn, &session_id, archived).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn session_set_pinned(
    store: State<'_, SessionStore>,
    session_id: String,
    pinned: bool,
) -> Result<(), String> {
    validate_id(&session_id, "session")?;
    let conn = store.conn.lock().map_err(|_| "Session store is locked")?;
    set_pinned(&conn, &session_id, pinned).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn session_set_linked_work_item(
    store: State<'_, SessionStore>,
    session_id: String,
    linked_work_item: Option<Value>,
) -> Result<(), String> {
    validate_id(&session_id, "session")?;
    let conn = store.conn.lock().map_err(|_| "Session store is locked")?;
    set_linked_work_item(&conn, &session_id, linked_work_item.as_ref()).map_err(|e| e.to_string())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InFlightSession {
    pub session_id: String,
    pub cwd: String,
}

#[tauri::command(async)]
pub fn session_set_in_flight(
    store: State<'_, SessionStore>,
    sessions: Vec<InFlightSession>,
) -> Result<(), String> {
    for session in &sessions {
        validate_id(&session.session_id, "session")?;
        if session.cwd.trim().is_empty() {
            return Err("cwd is required".into());
        }
    }
    let mut conn = store.conn.lock().map_err(|_| "Session store is locked")?;
    replace_in_flight(&mut conn, &sessions).map_err(|e| e.to_string())
}

/// Read the quit snapshot without clearing it. Vite/dev reloads must not
/// consume the only copy.
#[tauri::command(async)]
pub fn session_list_in_flight(
    store: State<'_, SessionStore>,
) -> Result<Vec<InFlightSession>, String> {
    let conn = store.conn.lock().map_err(|_| "Session store is locked")?;
    list_in_flight(&conn).map_err(|e| e.to_string())
}

/// Read and clear the quit snapshot so a restored window cannot take it twice.
#[tauri::command(async)]
pub fn session_take_in_flight(
    store: State<'_, SessionStore>,
) -> Result<Vec<InFlightSession>, String> {
    let mut conn = store.conn.lock().map_err(|_| "Session store is locked")?;
    take_in_flight(&mut conn).map_err(|e| e.to_string())
}

const WORKSPACE_SNAPSHOT_MAX_BYTES: usize = 2_000_000;

#[tauri::command(async)]
pub fn workspace_set_snapshot(
    store: State<'_, SessionStore>,
    snapshot: Value,
) -> Result<(), String> {
    if !snapshot.is_object() {
        return Err("workspace snapshot must be an object".into());
    }
    let json = serde_json::to_string(&snapshot).map_err(|e| e.to_string())?;
    if json.len() > WORKSPACE_SNAPSHOT_MAX_BYTES {
        return Err("workspace snapshot is too large".into());
    }
    let conn = store.conn.lock().map_err(|_| "Session store is locked")?;
    set_workspace_snapshot(&conn, &json).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn workspace_get_snapshot(store: State<'_, SessionStore>) -> Result<Option<Value>, String> {
    let conn = store.conn.lock().map_err(|_| "Session store is locked")?;
    let json = get_workspace_snapshot(&conn).map_err(|e| e.to_string())?;
    match json {
        None => Ok(None),
        Some(raw) => serde_json::from_str(&raw).map_err(|e| e.to_string()),
    }
}

/// Add a `sessions` column when it is absent, so a half-applied history cannot
/// leave the schema short of what the queries select.
fn ensure_session_column(conn: &Connection, column: &str, decl: &str) -> rusqlite::Result<()> {
    let present: i64 = conn.query_row(
        "SELECT COUNT(*) FROM pragma_table_info('sessions') WHERE name = ?1",
        params![column],
        |row| row.get(0),
    )?;
    if present == 0 {
        conn.execute(
            &format!("ALTER TABLE sessions ADD COLUMN {column} {decl}"),
            [],
        )?;
    }
    Ok(())
}

/// Add a `sessions` column when it is missing, tolerating the case where a
/// recorded migration version has no matching column.
fn ensure_column(conn: &Connection, name: &str, decl: &str) -> rusqlite::Result<()> {
    let present: i64 = conn.query_row(
        "SELECT COUNT(*) FROM pragma_table_info('sessions') WHERE name = ?1",
        params![name],
        |row| row.get(0),
    )?;
    if present > 0 {
        return Ok(());
    }
    conn.execute(
        &format!("ALTER TABLE sessions ADD COLUMN {name} {decl}"),
        [],
    )?;
    Ok(())
}

fn normalized_sql(sql: &str) -> String {
    sql.chars()
        .filter(|character| !character.is_whitespace())
        .collect::<String>()
        .to_ascii_lowercase()
}

/// `IF NOT EXISTS` cannot repair an index left by an older definition. Compare
/// sqlite_master's SQL with the required covering definition and rebuild only
/// when it differs (or the index is missing).
fn ensure_sessions_cwd_cover_index(conn: &Connection) -> rusqlite::Result<()> {
    let existing: Option<String> = conn
        .query_row(
            "SELECT sql FROM sqlite_master
              WHERE type = 'index' AND name = 'sessions_cwd_cover_idx'",
            [],
            |row| row.get(0),
        )
        .optional()?;
    if existing
        .as_deref()
        .is_some_and(|sql| normalized_sql(sql) == normalized_sql(SESSIONS_COWD_COVER_INDEX_SQL))
    {
        return Ok(());
    }
    conn.execute_batch("DROP INDEX IF EXISTS sessions_cwd_cover_idx;")?;
    conn.execute_batch(SESSIONS_COWD_COVER_INDEX_SQL)
}

fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS schema_migrations (
           version INTEGER PRIMARY KEY,
           applied_at INTEGER NOT NULL
         )",
        [],
    )?;
    let current: i64 = conn.query_row(
        "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
        [],
        |row| row.get(0),
    )?;
    let migration_recorded = |version: i64| {
        conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE version = ?1)",
            [version],
            |row| row.get(0),
        )
    };
    if current < 1 {
        conn.execute_batch(MIGRATION_V1)?;
        conn.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (1, ?1)",
            params![now_millis()],
        )?;
    }
    if current < 2 {
        conn.execute("ALTER TABLE sessions ADD COLUMN branch TEXT", [])?;
        conn.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (2, ?1)",
            params![now_millis()],
        )?;
    }
    if current < 3 {
        conn.execute("ALTER TABLE sessions ADD COLUMN context_used INTEGER", [])?;
        conn.execute("ALTER TABLE sessions ADD COLUMN context_window INTEGER", [])?;
        conn.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (3, ?1)",
            params![now_millis()],
        )?;
    }
    if current < 4 {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS in_flight_sessions (
               session_id TEXT PRIMARY KEY,
               cwd TEXT NOT NULL,
               sort_index INTEGER NOT NULL
             );",
        )?;
        conn.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (4, ?1)",
            params![now_millis()],
        )?;
    }
    if current < 5 {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS workspace_snapshot (
               id INTEGER PRIMARY KEY CHECK (id = 1),
               snapshot_json TEXT NOT NULL,
               updated_at INTEGER NOT NULL
             );",
        )?;
        conn.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (5, ?1)",
            params![now_millis()],
        )?;
    }
    if current < 6 {
        conn.execute(
            "ALTER TABLE sessions ADD COLUMN archived INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
        conn.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (6, ?1)",
            params![now_millis()],
        )?;
    }
    if current < 7 {
        conn.execute("ALTER TABLE sessions ADD COLUMN worktree_cwd TEXT", [])?;
        conn.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (7, ?1)",
            params![now_millis()],
        )?;
    }
    if current < 8 {
        // `list_by_project` used to filter with
        // `blocks_json LIKE '%"role":"user"%'`, which reads and substring-scans
        // every transcript in the project on each switch. Materialize the
        // predicate so the covering index can answer it instead.
        ensure_column(conn, "has_user_message", "INTEGER NOT NULL DEFAULT 0")?;
        conn.execute(
            "UPDATE sessions SET has_user_message =
               CASE WHEN blocks_json != '[]' AND blocks_json LIKE '%\"role\":\"user\"%'
                    THEN 1 ELSE 0 END",
            [],
        )?;
        conn.execute_batch(
            "DROP INDEX IF EXISTS sessions_cwd_updated_idx;
             CREATE INDEX IF NOT EXISTS sessions_cwd_listed_idx
               ON sessions (cwd, has_user_message, updated_at DESC);",
        )?;
        conn.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (8, ?1)",
            params![now_millis()],
        )?;
    }
    // A recorded version row can outlive the schema it describes when another
    // build reuses the same numbers, leaving columns that every listing query
    // (and the covering index below) depends on missing. Repair before use.
    for (column, decl) in [
        ("branch", "TEXT"),
        ("context_used", "INTEGER"),
        ("context_window", "INTEGER"),
        ("archived", "INTEGER NOT NULL DEFAULT 0"),
        ("worktree_cwd", "TEXT"),
        ("has_user_message", "INTEGER NOT NULL DEFAULT 0"),
        ("pinned", "INTEGER NOT NULL DEFAULT 0"),
        ("linked_work_item_json", "TEXT"),
        ("provider_account_id", "TEXT"),
        ("worktree_removed", "INTEGER NOT NULL DEFAULT 0"),
        ("is_draft", "INTEGER NOT NULL DEFAULT 0"),
        ("automation_id", "TEXT"),
        ("queued_messages_json", "TEXT NOT NULL DEFAULT '[]'"),
        ("queue_status", "TEXT"),
        ("sidebar_hidden", "INTEGER NOT NULL DEFAULT 0"),
        ("archived_at", "INTEGER"),
        ("source_session_id", "TEXT"),
        ("creation_source", "TEXT"),
        ("parent_session_id", "TEXT"),
        ("turn_state", "TEXT"),
        ("turn_state_at", "INTEGER"),
        ("fleet_json", "TEXT"),
        ("compaction_brief", "TEXT"),
    ] {
        ensure_session_column(conn, column, decl)?;
    }
    if current < 9 {
        // v8 stopped the blob scan but still cost a table seek per row, and
        // every summary column (`created_at`, `updated_at`, `branch`,
        // `archived`) is stored *after* `blocks_json` in the record — so
        // reaching them meant walking past a ~180 KB transcript's overflow
        // pages, 120 times over, on each project switch. Widening the index to
        // cover the whole projection keeps the query inside the index and off
        // the table entirely: measured 7.3 ms -> 0.24 ms for 120 sessions.
        // Version rows are not proof the columns landed: a DB can carry a
        // recorded version from another build without the ALTER that went with
        // it, and indexing a missing column aborts the whole migration.
        ensure_column(conn, "branch", "TEXT")?;
        ensure_column(conn, "archived", "INTEGER NOT NULL DEFAULT 0")?;
        ensure_column(conn, "has_user_message", "INTEGER NOT NULL DEFAULT 0")?;
        conn.execute_batch(
            "DROP INDEX IF EXISTS sessions_cwd_listed_idx;
             CREATE INDEX IF NOT EXISTS sessions_cwd_cover_idx
               ON sessions (cwd, has_user_message, updated_at DESC, id, harness,
                            model, runtime_mode, title, provider_session_id,
                            created_at, branch, archived);",
        )?;
        conn.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (9, ?1)",
            params![now_millis()],
        )?;
    }
    if current < 10 {
        crate::notes::ensure_notes_table(conn)?;
        conn.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (10, ?1)",
            params![now_millis()],
        )?;
    }
    if current < 11 {
        // Pinning is a listing column, so it has to live in the covering
        // index with `archived`. Selecting it off the table would walk past
        // `blocks_json` on every project switch.
        ensure_column(conn, "pinned", "INTEGER NOT NULL DEFAULT 0")?;
        conn.execute_batch(
            "DROP INDEX IF EXISTS sessions_cwd_cover_idx;
             CREATE INDEX IF NOT EXISTS sessions_cwd_cover_idx
               ON sessions (cwd, has_user_message, updated_at DESC, id, harness,
                            model, runtime_mode, title, provider_session_id,
                            created_at, branch, archived, pinned);",
        )?;
        conn.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (11, ?1)",
            params![now_millis()],
        )?;
    }
    if current < 12 {
        // The sidebar renders this metadata for every row, so keep it in the
        // same covering index as the rest of the session-card projection.
        ensure_column(conn, "linked_work_item_json", "TEXT")?;
        conn.execute_batch(
            "DROP INDEX IF EXISTS sessions_cwd_cover_idx;
             CREATE INDEX IF NOT EXISTS sessions_cwd_cover_idx
               ON sessions (cwd, has_user_message, updated_at DESC, id, harness,
                            model, runtime_mode, title, provider_session_id,
                            created_at, branch, archived, pinned,
                            linked_work_item_json);",
        )?;
        conn.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (12, ?1)",
            params![now_millis()],
        )?;
    }
    if current < 13 {
        crate::notes::ensure_notes_table(conn)?;
        conn.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (13, ?1)",
            params![now_millis()],
        )?;
    }
    if current < 14 {
        ensure_session_column(conn, "provider_account_id", "TEXT")?;
        conn.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (14, ?1)",
            params![now_millis()],
        )?;
    }
    if current < 15 {
        ensure_session_column(conn, "worktree_removed", "INTEGER NOT NULL DEFAULT 0")?;
        conn.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (15, ?1)",
            params![now_millis()],
        )?;
    }
    if current < 16 {
        conn.execute_batch(
            "DROP INDEX IF EXISTS sessions_cwd_cover_idx;
             CREATE INDEX sessions_cwd_cover_idx
               ON sessions (cwd, has_user_message, updated_at DESC, id, harness,
                            model, runtime_mode, title, provider_session_id,
                            created_at, branch, archived, pinned,
                            linked_work_item_json, worktree_cwd, worktree_removed);",
        )?;
        conn.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (16, ?1)",
            params![now_millis()],
        )?;
    }
    if current < 17 {
        // Draft is rendered on every session card. Materialize it alongside
        // `has_user_message` so listing never has to read transcript blobs.
        ensure_session_column(conn, "is_draft", "INTEGER NOT NULL DEFAULT 0")?;
        conn.execute(
            "UPDATE sessions SET is_draft =
               CASE WHEN blocks_json LIKE '%\"role\":\"user\"%'
                          AND blocks_json LIKE '%\"draft\":true%'
                    THEN 1 ELSE 0 END",
            [],
        )?;
        conn.execute_batch(
            "DROP INDEX IF EXISTS sessions_cwd_cover_idx;
             CREATE INDEX sessions_cwd_cover_idx
               ON sessions (cwd, has_user_message, updated_at DESC, id, harness,
                            model, runtime_mode, title, provider_session_id,
                            created_at, branch, archived, pinned,
                            linked_work_item_json, worktree_cwd, worktree_removed,
                            is_draft);",
        )?;
        conn.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (17, ?1)",
            params![now_millis()],
        )?;
    }
    if current < 18 {
        // Sidebar cards show whether a session came from an automation.
        ensure_session_column(conn, "automation_id", "TEXT")?;
        conn.execute_batch(
            "DROP INDEX IF EXISTS sessions_cwd_cover_idx;
             CREATE INDEX sessions_cwd_cover_idx
               ON sessions (cwd, has_user_message, updated_at DESC, id, harness,
                            model, runtime_mode, title, provider_session_id,
                            created_at, branch, archived, pinned,
                            linked_work_item_json, worktree_cwd, worktree_removed,
                            is_draft, automation_id);",
        )?;
        conn.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (18, ?1)",
            params![now_millis()],
        )?;
    }
    if current < 19 {
        // Keep sidebar visibility in the projection without reading transcripts.
        conn.execute_batch(
            "DROP INDEX IF EXISTS sessions_cwd_cover_idx;
             CREATE INDEX sessions_cwd_cover_idx
               ON sessions (cwd, has_user_message, updated_at DESC, id, harness,
                            model, runtime_mode, title, provider_session_id,
                            created_at, branch, archived, pinned,
                            linked_work_item_json, worktree_cwd, worktree_removed,
                            is_draft, automation_id, sidebar_hidden);",
        )?;
        conn.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (19, ?1)",
            params![now_millis()],
        )?;
    }
    if current < 20 {
        crate::usage::ensure_schema(conn)?;
        conn.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (20, ?1)",
            params![now_millis()],
        )?;
    }
    if current < 21 {
        // Worktree retention orders archived sessions by when they were
        // archived, not by their last turn. Existing rows stay null and fall
        // back to `updated_at` until they are archived again.
        ensure_session_column(conn, "archived_at", "INTEGER")?;
        conn.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (21, ?1)",
            params![now_millis()],
        )?;
    }
    if current < 22 || !migration_recorded(22)? {
        // Schema-v2 thread topology: explicit provenance (`source_session_id`),
        // creation taxonomy (`creation_source`) and subagent ownership
        // (`parent_session_id`). Existing rows stay null; readers fall back to
        // the `app-<caller>-<request>` id convention until links are recorded.
        ensure_session_column(conn, "source_session_id", "TEXT")?;
        ensure_session_column(conn, "creation_source", "TEXT")?;
        ensure_session_column(conn, "parent_session_id", "TEXT")?;
        // The sidebar lists these fields, so they join the covering index.
        conn.execute_batch(
            "DROP INDEX IF EXISTS sessions_cwd_cover_idx;
             CREATE INDEX sessions_cwd_cover_idx
               ON sessions (cwd, has_user_message, updated_at DESC, id, harness,
                            model, runtime_mode, title, provider_session_id,
                            created_at, branch, archived, pinned,
                            linked_work_item_json, worktree_cwd, worktree_removed,
                            is_draft, automation_id, sidebar_hidden,
                            source_session_id, creation_source, parent_session_id);",
        )?;
        conn.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (22, ?1)",
            params![now_millis()],
        )?;
    }
    if current < 23 || !migration_recorded(23)? {
        // Durable turn lifecycle (A1): the persisted state becomes the resume
        // authority; the transcript interrupt note stays a display artifact.
        // Existing rows stay null and readers fall back to the note.
        ensure_session_column(conn, "turn_state", "TEXT")?;
        ensure_session_column(conn, "turn_state_at", "INTEGER")?;
        // The sidebar lists these fields, so they join the covering index.
        conn.execute_batch(
            "DROP INDEX IF EXISTS sessions_cwd_cover_idx;
             CREATE INDEX sessions_cwd_cover_idx
               ON sessions (cwd, has_user_message, updated_at DESC, id, harness,
                            model, runtime_mode, title, provider_session_id,
                            created_at, branch, archived, pinned,
                            linked_work_item_json, worktree_cwd, worktree_removed,
                            is_draft, automation_id, sidebar_hidden,
                            source_session_id, creation_source, parent_session_id,
                            turn_state, turn_state_at);",
        )?;
        conn.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (23, ?1)",
            params![now_millis()],
        )?;
    }
    if current < 24 || !migration_recorded(24)? {
        // Managed fleet panes are real sessions even before their first prompt.
        // Keep membership durable so history and workspace restore can rebuild
        // the fleet without manufacturing a user message.
        ensure_session_column(conn, "fleet_json", "TEXT")?;
        ensure_sessions_cwd_cover_index(conn)?;
        conn.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (24, ?1)",
            params![now_millis()],
        )?;
    }
    // Durable deletion barriers and flattened project-path history. Create the
    // tables even if another build already recorded v25 without landing them.
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS deleted_sessions (
           session_id TEXT PRIMARY KEY,
           deleted_at INTEGER NOT NULL
         );
         CREATE TABLE IF NOT EXISTS project_relocations (
           old_root TEXT PRIMARY KEY,
           new_root TEXT NOT NULL,
           relocated_at INTEGER NOT NULL
         );",
    )?;
    if current < 25 || !migration_recorded(25)? {
        conn.execute(
            "INSERT INTO schema_migrations (version, applied_at) VALUES (25, ?1)
             ON CONFLICT(version) DO NOTHING",
            params![now_millis()],
        )?;
    }
    // Create even when a version row already exists (another build may have
    // used the same numbers, or a previous run recorded the version without
    // the table). Restore writes into these; missing tables look like a
    // blank homepage.
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS in_flight_sessions (
           session_id TEXT PRIMARY KEY,
           cwd TEXT NOT NULL,
           sort_index INTEGER NOT NULL
         );
         CREATE TABLE IF NOT EXISTS workspace_snapshot (
           id INTEGER PRIMARY KEY CHECK (id = 1),
           snapshot_json TEXT NOT NULL,
           updated_at INTEGER NOT NULL
         );
         CREATE TABLE IF NOT EXISTS worktree_removals (
           path TEXT PRIMARY KEY,
           sessions_json TEXT NOT NULL
         );",
    )?;
    // Compatibility only: earlier Inbox Ask builds saved temporary chats here.
    // Keep those records off normal surfaces without deleting their transcripts.
    ensure_session_column(conn, "inbox_ask", "TEXT")?;
    conn.execute_batch(
        "CREATE INDEX IF NOT EXISTS sessions_legacy_inbox
         ON sessions (id) WHERE inbox_ask IS NOT NULL;",
    )?;
    // Unscoped session search pins this index with `INDEXED BY`, and SQLite
    // rejects that statement outright when the index is missing instead of
    // falling back to another plan. A recorded version can also outlive the
    // index definition it describes, so inspect and repair it on every open
    // without rebuilding an already-correct index.
    ensure_sessions_cwd_cover_index(conn)?;
    crate::notes::ensure_notes_table(conn)?;
    crate::session_goal::ensure_table(conn)?;
    crate::session_notes::ensure_table(conn)?;
    crate::pinned_messages::ensure_table(conn)?;
    crate::todos::ensure_table(conn)?;
    crate::reminders::ensure_table(conn)?;
    crate::automations::ensure_tables(conn)?;
    crate::usage::ensure_schema(conn)?;
    ensure_orchestration_history(conn)?;
    crate::vibe_transcript::ensure_tables(conn)?;
    Ok(())
}

fn ensure_orchestration_history(conn: &Connection) -> rusqlite::Result<()> {
    let indexed: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name = 'orchestration_sidebar')",
        [],
        |row| row.get(0),
    )?;
    let tx = conn.unchecked_transaction()?;
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS orchestration_runs (lead_id TEXT PRIMARY KEY, state TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS orchestration_sidebar (lead_id TEXT PRIMARY KEY, summary TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS orchestration_workers (session_id TEXT PRIMARY KEY, lead_id TEXT NOT NULL);",
    )?;
    if !indexed {
        // One-time compatibility pass for the preview that listed workers as
        // separate chats. Normal sidebar reads never scan transcripts/run blobs.
        let runs = tx
            .prepare("SELECT lead_id, state FROM orchestration_runs")?
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        for (lead, state) in runs {
            if let Ok(run) = serde_json::from_str::<Value>(&state) {
                index_orchestration(&tx, &lead, &run)?;
            }
        }
        let workers = tx.prepare("SELECT id, blocks_json FROM sessions WHERE blocks_json LIKE '%orchestrationLeadId%'")?
            .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        for (id, blocks) in workers {
            if let Ok(blocks) = serde_json::from_str::<Value>(&blocks) {
                remember_worker_from_blocks(&tx, &id, &blocks)?;
            }
        }
    }
    tx.commit()
}

fn remember_worker(conn: &Connection, id: &str, lead: &str) -> rusqlite::Result<()> {
    if id != lead && validate_id(id, "Worker").is_ok() && validate_id(lead, "Lead").is_ok() {
        // Keep earlier workers indexed when a lead starts a subsequent run.
        conn.execute(
            "INSERT OR IGNORE INTO orchestration_workers(session_id, lead_id) VALUES (?1, ?2)",
            params![id, lead],
        )?;
    }
    Ok(())
}

fn remember_worker_from_blocks(
    conn: &Connection,
    id: &str,
    blocks: &Value,
) -> rusqlite::Result<()> {
    if let Some(blocks) = blocks.as_array() {
        for block in blocks {
            if block["role"] == "user" {
                if let Some(lead) = block["orchestrationLeadId"].as_str() {
                    remember_worker(conn, id, lead)?;
                    break;
                }
            }
        }
    }
    Ok(())
}

fn index_orchestration(conn: &Connection, lead: &str, run: &Value) -> rusqlite::Result<()> {
    let Some(tasks) = run["tasks"].as_array() else {
        return Ok(());
    };
    let mut summaries = Vec::new();
    for task in tasks {
        let Some(id) = task["sessionId"].as_str() else {
            continue;
        };
        remember_worker(conn, id, lead)?;
        summaries.push(serde_json::json!({
            "sessionId": id, "title": task["title"], "harness": task["harness"],
            "model": task["model"], "status": task["status"],
        }));
    }
    let summary = serde_json::json!({ "status": run["status"], "tasks": summaries });
    conn.execute("INSERT INTO orchestration_sidebar(lead_id, summary) VALUES (?1, ?2) ON CONFLICT(lead_id) DO UPDATE SET summary = excluded.summary", params![lead, summary.to_string()])?;
    Ok(())
}

pub(crate) fn save_orchestration(
    conn: &Connection,
    lead: &str,
    run: &Value,
) -> rusqlite::Result<()> {
    let tx = conn.unchecked_transaction()?;
    tx.execute("INSERT INTO orchestration_runs(lead_id, state) VALUES (?1, ?2) ON CONFLICT(lead_id) DO UPDATE SET state = excluded.state", params![lead, run.to_string()])?;
    index_orchestration(&tx, lead, run)?;
    tx.commit()
}

fn worker_parent(conn: &Connection, id: &str) -> rusqlite::Result<Option<String>> {
    conn.query_row(
        "SELECT lead_id FROM orchestration_workers WHERE session_id = ?1",
        [id],
        |row| row.get(0),
    )
    .optional()
}

fn orchestration_summary(conn: &Connection, id: &str) -> rusqlite::Result<Option<Value>> {
    Ok(optional_json(
        conn.query_row(
            "SELECT summary FROM orchestration_sidebar WHERE lead_id = ?1",
            [id],
            |row| row.get(0),
        )
        .optional()?,
    ))
}

pub(crate) fn upsert_session(
    conn: &Connection,
    session: &SessionUpsert,
) -> rusqlite::Result<SessionSummary> {
    // Mono transcript writes keep their existing summary-returning internal
    // API, but still pass through the same tombstone and relocation guards.
    upsert_session_checked(conn, session)?.ok_or_else(|| {
        rusqlite::Error::ToSqlConversionFailure(Box::new(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "Session has been deleted",
        )))
    })
}

pub(crate) fn upsert_session_checked(
    conn: &Connection,
    session: &SessionUpsert,
) -> rusqlite::Result<Option<SessionSummary>> {
    if let Some(fleet) = &session.fleet {
        validate_fleet_metadata(fleet).map_err(|error| {
            rusqlite::Error::ToSqlConversionFailure(Box::new(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                error,
            )))
        })?;
    }
    let now = now_millis();
    let cwd = resolve_project_cwd(conn, &session.cwd)?;
    let model_settings = serde_json::to_string(&session.model_settings)
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
    let existing: Option<(i64, i64, String, i64, i64, String)> = conn
        .query_row(
            "SELECT created_at, updated_at, blocks_json, archived, pinned, queued_messages_json FROM sessions WHERE id = ?1",
            params![session.id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?)),
        )
        .optional()?;
    let previous_blocks: Option<Value> = existing
        .as_ref()
        .and_then(|(_, _, raw, _, _, _)| serde_json::from_str(raw).ok());
    let blocks = crate::artifacts::retain_existing_cards(conn, &session.blocks)?;
    // Loaded transcripts omit large tool output; never let a save erase it.
    let blocks = match &previous_blocks {
        Some(previous) => match crate::tool_detail::restore_details(previous, &blocks) {
            Cow::Owned(restored) => Cow::Owned(restored),
            Cow::Borrowed(_) => blocks,
        },
        None => blocks,
    };
    let blocks_json = serde_json::to_string(blocks.as_ref())
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
    let queued_messages_json = serde_json::to_string(&session.queued_messages)
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
    let linked_work_item_json = session
        .linked_work_item
        .as_ref()
        .map(serde_json::to_string)
        .transpose()
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
    let fleet_json = session
        .fleet
        .as_ref()
        .map(serde_json::to_string)
        .transpose()
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
    let automation_id = session
        .automation_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let source_session_id = session
        .source_session_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let creation_source = session
        .creation_source
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let parent_session_id = session
        .parent_session_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let provider_session_id = session
        .provider_session_id
        .as_ref()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty());
    let provider_account_id = session
        .provider_account_id
        .as_ref()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty());
    let git = crate::fs::git_info_for(&crate::fs::expand_home(
        session
            .worktree_cwd
            .as_deref()
            .filter(|cwd| !cwd.is_empty())
            .unwrap_or(&cwd),
    ));
    let branch = if session.worktree_removed {
        None
    } else {
        git.branch
            .as_deref()
            .filter(|value| !value.is_empty())
            .or_else(|| {
                session
                    .branch
                    .as_deref()
                    .map(str::trim)
                    .filter(|value| !value.is_empty())
            })
    };
    let worktree_cwd = session
        .worktree_cwd
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let compaction_brief = session
        .compaction_brief
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());

    let has_user_message = has_user_block(&session.blocks);
    let is_draft = has_draft_block(&session.blocks);

    let created_at = existing
        .as_ref()
        .map(|(value, _, _, _, _, _)| *value)
        .unwrap_or(now);
    let updated_at = match &existing {
        Some((_, prev_updated, _, _, _, prev_queue))
            if previous_blocks.as_ref() == Some(blocks.as_ref())
                && prev_queue == &queued_messages_json =>
        {
            *prev_updated
        }
        _ => now,
    };
    let archived = existing
        .as_ref()
        .map(|(_, _, _, value, _, _)| *value != 0)
        .unwrap_or(false);
    let pinned = existing
        .as_ref()
        .map(|(_, _, _, _, value, _)| *value != 0)
        .unwrap_or(false);

    let changed = conn.execute(
        "INSERT INTO sessions (
           id, cwd, harness, model, model_settings, runtime_mode, title,
           provider_session_id, blocks_json, created_at, updated_at, branch,
           context_used, context_window, worktree_cwd, has_user_message,
           linked_work_item_json, provider_account_id, worktree_removed, is_draft,
           automation_id, queued_messages_json, queue_status, sidebar_hidden,
           source_session_id, creation_source, parent_session_id,
           turn_state, turn_state_at, fleet_json, compaction_brief
         ) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, ?29, ?30, ?31
           WHERE NOT EXISTS (
             SELECT 1 FROM deleted_sessions WHERE session_id = ?1
           )
         ON CONFLICT(id) DO UPDATE SET
           cwd = excluded.cwd,
           harness = excluded.harness,
           model = excluded.model,
           model_settings = excluded.model_settings,
           runtime_mode = excluded.runtime_mode,
           title = excluded.title,
           provider_session_id = excluded.provider_session_id,
           blocks_json = excluded.blocks_json,
           updated_at = excluded.updated_at,
           branch = excluded.branch,
           context_used = excluded.context_used,
           context_window = excluded.context_window,
           worktree_cwd = excluded.worktree_cwd,
           has_user_message = excluded.has_user_message,
           linked_work_item_json = excluded.linked_work_item_json,
           provider_account_id = excluded.provider_account_id,
           worktree_removed = excluded.worktree_removed,
           is_draft = excluded.is_draft,
           automation_id = excluded.automation_id,
           queued_messages_json = excluded.queued_messages_json,
           queue_status = excluded.queue_status,
           sidebar_hidden = excluded.sidebar_hidden,
           source_session_id = excluded.source_session_id,
           creation_source = excluded.creation_source,
           parent_session_id = excluded.parent_session_id,
           turn_state = excluded.turn_state,
           turn_state_at = excluded.turn_state_at,
           fleet_json = excluded.fleet_json,
           compaction_brief = excluded.compaction_brief",
        params![
            session.id,
            cwd,
            session.harness,
            session.model,
            model_settings,
            session.runtime_mode,
            session.title,
            provider_session_id,
            blocks_json,
            created_at,
            updated_at,
            branch,
            session.context_used,
            session.context_window,
            worktree_cwd,
            i64::from(has_user_message),
            linked_work_item_json,
            provider_account_id,
            i64::from(session.worktree_removed),
            i64::from(is_draft),
            automation_id,
            queued_messages_json,
            session.queue_status,
            i64::from(session.sidebar_hidden),
            source_session_id,
            creation_source,
            parent_session_id,
            session.turn_state,
            session.turn_state_at,
            fleet_json,
            compaction_brief,
        ],
    )?;
    // The INSERT ... SELECT guard above is the atomic tombstone check: a
    // concurrent hard delete cannot be followed by recreation of the same id.
    if changed == 0 {
        return Ok(None);
    }

    remember_worker_from_blocks(conn, &session.id, &session.blocks)?;
    // Analytics never blocks a transcript save; a missing or failed ledger row
    // is not worth losing the conversation over.
    if let Err(error) = crate::usage::record_blocks(
        conn,
        crate::usage::UsageSource::Session,
        &session.id,
        blocks.as_ref(),
    ) {
        eprintln!("usage ledger: {error}");
    }
    Ok(Some(SessionSummary {
        sidebar_hidden: session.sidebar_hidden,
        id: session.id.clone(),
        orchestration_lead_id: worker_parent(conn, &session.id)?,
        orchestration: orchestration_summary(conn, &session.id)?,
        cwd: cwd.into_owned(),
        harness: session.harness.clone(),
        model: session.model.clone(),
        runtime_mode: session.runtime_mode.clone(),
        title: session.title.clone(),
        provider_session_id: provider_session_id.map(str::to_owned),
        branch: branch.map(str::to_owned),
        worktree_cwd: worktree_cwd.map(str::to_owned),
        worktree_removed: session.worktree_removed,
        repo: git.repo,
        additions: 0,
        deletions: 0,
        created_at,
        updated_at,
        archived,
        pinned,
        draft: is_draft,
        linked_work_item: session.linked_work_item.clone(),
        automation_id: automation_id.map(str::to_owned),
        source_session_id: source_session_id.map(str::to_owned),
        creation_source: creation_source.map(str::to_owned),
        parent_session_id: parent_session_id.map(str::to_owned),
        turn_state: session.turn_state.clone(),
        turn_state_at: session.turn_state_at,
    }))
}

struct SearchProgressGuard<'a>(&'a Connection);

impl Drop for SearchProgressGuard<'_> {
    fn drop(&mut self) {
        let _ = self.0.progress_handler(1, None::<fn() -> bool>);
    }
}

#[cfg(test)]
fn search_sessions(
    conn: &Connection,
    options: &SessionSearchOptions,
) -> Result<SessionSearchResult, String> {
    let token = begin_session_search(&options.search_owner);
    let _release = SessionSearchRelease(token.clone());
    search_sessions_with_connection(conn, options, token.as_ref())
}

fn search_sessions_sql(include_archived: bool, cwd_scoped: bool) -> String {
    let mut sql = String::from(
        "SELECT id, cwd, harness, title, updated_at, archived,
                CASE WHEN octet_length(blocks_json) <= ?2
                     THEN blocks_json ELSE NULL END
         FROM sessions",
    );
    if !cwd_scoped {
        // Without a `cwd` equality to anchor the leading index column, the
        // planner answers this from a table scan, and every column it reads
        // (`inbox_ask`, `archived`, `has_user_message`, `updated_at`) sits after
        // `blocks_json` in the record, so it walks each transcript's overflow
        // pages before the size guard can reject the row. The partial inbox
        // index answers the same filter without the table, and pinning the
        // covering index keeps the rest of the predicate and the projection
        // inside it: the table is then reached only for `blocks_json` rows that
        // are already known to fit the budget.
        sql.push_str(" INDEXED BY sessions_cwd_cover_idx");
    }
    sql.push_str(
        " WHERE id NOT IN (SELECT id FROM sessions WHERE inbox_ask IS NOT NULL)
            AND (has_user_message = 1 OR fleet_json IS NOT NULL)
            AND (LOWER(title) LIKE LOWER(?1) ESCAPE '\\'
                 OR CASE WHEN octet_length(blocks_json) <= ?2
                         THEN LOWER(blocks_json) LIKE LOWER(?1) ESCAPE '\\'
                         ELSE 0 END
                 OR EXISTS(SELECT 1 FROM mono_blocks
                           WHERE mono_blocks.session_id = sessions.id
                             AND search_text LIKE LOWER(?1) ESCAPE '\\'))",
    );
    if !include_archived {
        sql.push_str(" AND archived = 0");
    }
    if cwd_scoped {
        sql.push_str(" AND cwd = ?3");
        sql.push_str(" ORDER BY updated_at DESC, id ASC LIMIT ?4");
    } else {
        sql.push_str(" ORDER BY updated_at DESC, id ASC LIMIT ?3");
    }
    sql
}

fn search_sessions_with_connection(
    conn: &Connection,
    options: &SessionSearchOptions,
    token: Option<&SessionSearchToken>,
) -> Result<SessionSearchResult, String> {
    let query = options.query.trim();
    if query.is_empty() {
        return Ok(SessionSearchResult {
            hits: Vec::new(),
            truncated: false,
        });
    }
    let needle = query.to_lowercase();
    let pattern = like_pattern(query);
    let cwd = options
        .cwd
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());

    let budget = MAX_SEARCH_BUFFER_BYTES as i64;
    let sql = search_sessions_sql(options.include_archived, cwd.is_some());

    let mut statement = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let limit = (MAX_SEARCH_SCAN as i64) + 1;
    let mut rows = if let Some(cwd) = cwd {
        statement
            .query(params![pattern, budget, cwd, limit])
            .map_err(|e| e.to_string())?
    } else {
        statement
            .query(params![pattern, budget, limit])
            .map_err(|e| e.to_string())?
    };

    let progress_token = token.cloned();
    conn.progress_handler(
        SEARCH_PROGRESS_INTERVAL as i32,
        Some(move || !session_search_is_current(progress_token.as_ref())),
    )
    .map_err(|e| e.to_string())?;
    let _progress_guard = SearchProgressGuard(conn);
    let mut conversations = Vec::new();
    let mut messages = Vec::new();
    let mut scanned = 0usize;
    let mut truncated = false;
    loop {
        if !session_search_is_current(token) {
            return Ok(SessionSearchResult {
                hits: Vec::new(),
                truncated: false,
            });
        }
        let row = match rows.next() {
            Ok(None) => break,
            Ok(Some(row)) => row,
            Err(_) if !session_search_is_current(token) => {
                return Ok(SessionSearchResult {
                    hits: Vec::new(),
                    truncated: false,
                });
            }
            Err(error) => return Err(error.to_string()),
        };
        scanned += 1;
        if scanned > MAX_SEARCH_SCAN {
            truncated = true;
            break;
        }

        let id: String = row.get(0).map_err(|e| e.to_string())?;
        let cwd: String = row.get(1).map_err(|e| e.to_string())?;
        let harness: String = row.get(2).map_err(|e| e.to_string())?;
        let title: String = row.get(3).map_err(|e| e.to_string())?;
        let updated_at: i64 = row.get(4).map_err(|e| e.to_string())?;
        let title_hit = title.to_lowercase().contains(&needle);
        if title_hit && conversations.len() < MAX_CONVERSATION_HITS {
            conversations.push(SessionSearchHit {
                kind: "conversation".into(),
                session_id: id.clone(),
                cwd: cwd.clone(),
                harness: harness.clone(),
                title: title.clone(),
                updated_at,
                block_id: None,
                role: None,
                preview: String::new(),
            });
        }

        if messages.len() >= MAX_MESSAGE_HITS {
            if title_hit {
                continue;
            }
            if conversations.len() >= MAX_CONVERSATION_HITS {
                truncated = true;
                break;
            }
            continue;
        }

        let blocks_raw = match row.get_ref(6).map_err(|e| e.to_string())? {
            rusqlite::types::ValueRef::Null => {
                truncated = true;
                continue;
            }
            value => {
                String::from_utf8_lossy(value.as_bytes().map_err(|e| e.to_string())?).into_owned()
            }
        };
        let blocks = if crate::vibe_transcript::is_indexed(conn, &id).map_err(|e| e.to_string())? {
            crate::vibe_transcript::matching_blocks(
                conn,
                &id,
                &needle,
                MAX_MESSAGE_HITS - messages.len(),
            )
            .map_err(|e| e.to_string())?
        } else {
            let Ok(blocks) = serde_json::from_str::<Value>(&blocks_raw) else {
                continue;
            };
            blocks
        };
        for hit in block_hits(&blocks, &needle) {
            messages.push(SessionSearchHit {
                kind: "message".into(),
                session_id: id.clone(),
                cwd: cwd.clone(),
                harness: harness.clone(),
                title: title.clone(),
                updated_at,
                block_id: Some(hit.0),
                role: Some(hit.1),
                preview: hit.2,
            });
            if messages.len() >= MAX_MESSAGE_HITS {
                truncated = true;
                break;
            }
        }
    }

    if conversations.len() >= MAX_CONVERSATION_HITS {
        truncated = true;
    }
    let mut hits = conversations;
    hits.extend(messages);
    Ok(SessionSearchResult { hits, truncated })
}

fn like_pattern(query: &str) -> String {
    let mut out = String::from("%");
    for ch in query.chars().take(200) {
        match ch {
            '%' | '_' | '\\' => {
                out.push('\\');
                out.push(ch);
            }
            _ => out.push(ch),
        }
    }
    out.push('%');
    out
}

fn block_hits(blocks: &Value, needle: &str) -> Vec<(String, String, String)> {
    let Some(items) = blocks.as_array() else {
        return Vec::new();
    };
    let mut hits = Vec::new();
    for block in items {
        let role = block
            .get("role")
            .and_then(Value::as_str)
            .unwrap_or_default();
        if !matches!(
            role,
            "user" | "assistant" | "tool" | "tasks" | "plan" | "image"
        ) {
            continue;
        }
        let id = block
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        if id.is_empty() {
            continue;
        }
        for text in block_texts(block) {
            if !text.to_lowercase().contains(needle) {
                continue;
            }
            hits.push((id.clone(), role.to_string(), snippet_around(&text, needle)));
            break;
        }
    }
    hits
}

fn block_texts(block: &Value) -> Vec<String> {
    let mut texts = Vec::new();
    push_text(&mut texts, block.get("text"));
    if let Some(image) = block.get("image") {
        push_text(&mut texts, image.get("name"));
        push_text(&mut texts, image.get("alt"));
    }
    if let Some(tool) = block.get("tool") {
        push_text(&mut texts, tool.get("title"));
        push_text(&mut texts, tool.get("detail"));
        if let Some(preview) = tool.get("preview") {
            push_text(&mut texts, preview.get("query"));
            push_text(&mut texts, preview.get("path"));
            push_text(&mut texts, preview.get("output"));
            push_text(&mut texts, preview.get("title"));
        }
    }
    texts
}

fn push_text(texts: &mut Vec<String>, value: Option<&Value>) {
    if let Some(text) = value.and_then(Value::as_str) {
        let trimmed = text.trim();
        if !trimmed.is_empty() {
            texts.push(trimmed.to_string());
        }
    }
}

fn snippet_around(text: &str, needle: &str) -> String {
    let compact = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let lower = compact.to_lowercase();
    let Some(index) = lower.find(needle) else {
        if compact.chars().count() <= SNIPPET_RADIUS * 2 {
            return compact;
        }
        return format!(
            "{}…",
            compact.chars().take(SNIPPET_RADIUS * 2).collect::<String>()
        );
    };
    let start = floor_char_boundary(&compact, index.saturating_sub(SNIPPET_RADIUS));
    let end = ceil_char_boundary(
        &compact,
        (index + needle.len() + SNIPPET_RADIUS).min(compact.len()),
    );
    let mut snippet = compact[start..end].trim().to_string();
    if start > 0 {
        snippet = format!("…{snippet}");
    }
    if end < compact.len() {
        snippet = format!("{snippet}…");
    }
    snippet
}

fn floor_char_boundary(text: &str, mut index: usize) -> usize {
    if index >= text.len() {
        return text.len();
    }
    while index > 0 && !text.is_char_boundary(index) {
        index -= 1;
    }
    index
}

fn ceil_char_boundary(text: &str, mut index: usize) -> usize {
    if index >= text.len() {
        return text.len();
    }
    while index < text.len() && !text.is_char_boundary(index) {
        index += 1;
    }
    index
}

fn list_by_project_sql() -> &'static str {
    "SELECT id, cwd, harness, model, runtime_mode, title, provider_session_id,
            created_at, updated_at, branch, archived, pinned,
            linked_work_item_json,
            (SELECT summary FROM orchestration_sidebar WHERE lead_id = sessions.id), worktree_cwd,
            worktree_removed, is_draft, automation_id, sidebar_hidden,
            source_session_id, creation_source, parent_session_id,
            turn_state, turn_state_at
     FROM sessions
     WHERE cwd = ?1
       AND (has_user_message = 1 OR fleet_json IS NOT NULL)
       AND id NOT IN (SELECT id FROM sessions WHERE inbox_ask IS NOT NULL)
       AND id NOT IN (SELECT session_id FROM orchestration_workers)
     ORDER BY updated_at DESC, id ASC"
}

fn list_by_project(conn: &Connection, cwd: &str) -> rusqlite::Result<Vec<SessionSummary>> {
    let git = crate::fs::git_info_for(&crate::fs::expand_home(cwd));
    let mut statement = conn.prepare(list_by_project_sql())?;
    let rows = statement.query_map(params![cwd], |row| {
        let stored_branch: Option<String> = row.get(9)?;
        let archived: i64 = row.get(10)?;
        let pinned: i64 = row.get(11)?;
        let linked_work_item = optional_json(row.get(12)?);
        Ok(SessionSummary {
            sidebar_hidden: row.get::<_, i64>(18)? != 0,
            id: row.get(0)?,
            orchestration_lead_id: None,
            orchestration: optional_json(row.get(13)?),
            cwd: row.get(1)?,
            harness: row.get(2)?,
            model: row.get(3)?,
            runtime_mode: row.get(4)?,
            title: row.get(5)?,
            provider_session_id: row.get(6)?,
            created_at: row.get(7)?,
            updated_at: row.get(8)?,
            branch: if row.get::<_, i64>(15)? != 0 {
                None
            } else {
                nonempty(stored_branch).or_else(|| git.branch.clone())
            },
            worktree_cwd: row.get(14)?,
            worktree_removed: row.get::<_, i64>(15)? != 0,
            repo: git.repo.clone(),
            additions: 0,
            deletions: 0,
            archived: archived != 0,
            pinned: pinned != 0,
            draft: row.get::<_, i64>(16)? != 0,
            linked_work_item,
            automation_id: nonempty(row.get(17)?),
            source_session_id: nonempty(row.get(19)?),
            creation_source: nonempty(row.get(20)?),
            parent_session_id: nonempty(row.get(21)?),
            turn_state: nonempty(row.get(22)?),
            turn_state_at: row.get(23)?,
        })
    })?;
    rows.collect()
}

fn list_linked(conn: &Connection) -> rusqlite::Result<Vec<SessionSummary>> {
    let mut statement = conn.prepare(
        "SELECT id, cwd, harness, model, runtime_mode, title, provider_session_id,
                created_at, updated_at, branch, archived, pinned,
                linked_work_item_json,
                (SELECT summary FROM orchestration_sidebar WHERE lead_id = sessions.id), worktree_cwd,
                worktree_removed, is_draft, automation_id, sidebar_hidden,
                source_session_id, creation_source, parent_session_id,
                turn_state, turn_state_at
         FROM sessions
         WHERE (has_user_message = 1 OR fleet_json IS NOT NULL)
           AND linked_work_item_json IS NOT NULL
           AND id NOT IN (SELECT id FROM sessions WHERE inbox_ask IS NOT NULL)
           AND id NOT IN (SELECT session_id FROM orchestration_workers)
         ORDER BY updated_at DESC, id ASC",
    )?;
    let rows = statement.query_map([], |row| {
        let archived: i64 = row.get(10)?;
        let pinned: i64 = row.get(11)?;
        Ok(SessionSummary {
            sidebar_hidden: row.get::<_, i64>(18)? != 0,
            id: row.get(0)?,
            orchestration_lead_id: None,
            orchestration: optional_json(row.get(13)?),
            cwd: row.get(1)?,
            harness: row.get(2)?,
            model: row.get(3)?,
            runtime_mode: row.get(4)?,
            title: row.get(5)?,
            provider_session_id: row.get(6)?,
            created_at: row.get(7)?,
            updated_at: row.get(8)?,
            branch: nonempty(row.get(9)?),
            worktree_cwd: row.get(14)?,
            worktree_removed: row.get::<_, i64>(15)? != 0,
            repo: None,
            additions: 0,
            deletions: 0,
            archived: archived != 0,
            pinned: pinned != 0,
            draft: row.get::<_, i64>(16)? != 0,
            linked_work_item: optional_json(row.get(12)?),
            automation_id: nonempty(row.get(17)?),
            source_session_id: nonempty(row.get(19)?),
            creation_source: nonempty(row.get(20)?),
            parent_session_id: nonempty(row.get(21)?),
            turn_state: nonempty(row.get(22)?),
            turn_state_at: row.get(23)?,
        })
    })?;
    rows.collect()
}

fn list_general(conn: &Connection) -> rusqlite::Result<Vec<SessionSummary>> {
    let mut statement = conn.prepare(
        "SELECT id, cwd, harness, model, runtime_mode, title, provider_session_id,
                created_at, updated_at, branch, archived, pinned,
                linked_work_item_json,
                (SELECT summary FROM orchestration_sidebar WHERE lead_id = sessions.id), worktree_cwd,
                worktree_removed, is_draft, automation_id, sidebar_hidden,
                source_session_id, creation_source, parent_session_id,
                turn_state, turn_state_at
         FROM sessions
         WHERE (has_user_message = 1 OR fleet_json IS NOT NULL)
           AND (trim(cwd) IN ('', '~') OR
                substr(rtrim(replace(cwd, char(92), '/'), '/'),
                    -length('/chats/' || id)) = '/chats/' || id)
           AND id NOT IN (SELECT id FROM sessions WHERE inbox_ask IS NOT NULL)
           AND id NOT IN (SELECT session_id FROM orchestration_workers)
         ORDER BY updated_at DESC, id ASC LIMIT 200",
    )?;
    let rows = statement.query_map([], |row| {
        let archived: i64 = row.get(10)?;
        let pinned: i64 = row.get(11)?;
        Ok(SessionSummary {
            sidebar_hidden: row.get::<_, i64>(18)? != 0,
            id: row.get(0)?,
            orchestration_lead_id: None,
            orchestration: optional_json(row.get(13)?),
            cwd: row.get(1)?,
            harness: row.get(2)?,
            model: row.get(3)?,
            runtime_mode: row.get(4)?,
            title: row.get(5)?,
            provider_session_id: row.get(6)?,
            created_at: row.get(7)?,
            updated_at: row.get(8)?,
            branch: nonempty(row.get(9)?),
            worktree_cwd: row.get(14)?,
            worktree_removed: row.get::<_, i64>(15)? != 0,
            repo: None,
            additions: 0,
            deletions: 0,
            archived: archived != 0,
            pinned: pinned != 0,
            draft: row.get::<_, i64>(16)? != 0,
            linked_work_item: optional_json(row.get(12)?),
            automation_id: nonempty(row.get(17)?),
            source_session_id: nonempty(row.get(19)?),
            creation_source: nonempty(row.get(20)?),
            parent_session_id: nonempty(row.get(21)?),
            turn_state: nonempty(row.get(22)?),
            turn_state_at: row.get(23)?,
        })
    })?;
    rows.collect()
}

/// Mirrors the sidebar's notion of a listable session: a transcript that the
/// user has actually said something in.
fn has_user_block(blocks: &Value) -> bool {
    blocks.as_array().is_some_and(|blocks| {
        blocks
            .iter()
            .any(|block| block.get("role").and_then(Value::as_str) == Some("user"))
    })
}

fn has_draft_block(blocks: &Value) -> bool {
    blocks.as_array().is_some_and(|blocks| {
        blocks.iter().any(|block| {
            block.get("role").and_then(Value::as_str) == Some("user")
                && block.get("draft").and_then(Value::as_bool) == Some(true)
        })
    })
}

fn nonempty(value: Option<String>) -> Option<String> {
    value.filter(|value| !value.is_empty())
}

fn optional_json(raw: Option<String>) -> Option<Value> {
    raw.and_then(|value| serde_json::from_str(&value).ok())
}

fn delete_session(
    conn: &Connection,
    session_id: &str,
    record_tombstone: bool,
) -> rusqlite::Result<()> {
    let tx = conn.unchecked_transaction()?;
    if record_tombstone {
        tx.execute(
            "INSERT INTO deleted_sessions (session_id, deleted_at) VALUES (?1, ?2)
             ON CONFLICT(session_id) DO UPDATE SET deleted_at = excluded.deleted_at",
            params![session_id, now_millis()],
        )?;
    }
    let parent = worker_parent(&tx, session_id)?;
    // Ownership is also carried in transcripts for older clients. Release
    // that metadata along with the index so reopening a worker stays detached.
    let workers = tx.prepare("SELECT id, blocks_json FROM sessions WHERE id IN (SELECT session_id FROM orchestration_workers WHERE lead_id = ?1)")?
        .query_map([session_id], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for (id, raw) in workers {
        let mut blocks: Value = serde_json::from_str(&raw).map_err(|e| {
            rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e))
        })?;
        if let Some(blocks) = blocks.as_array_mut() {
            for block in blocks {
                if block["orchestrationLeadId"] == session_id {
                    if let Some(block) = block.as_object_mut() {
                        block.remove("orchestrationLeadId");
                    }
                }
            }
        }
        tx.execute(
            "UPDATE sessions SET blocks_json = ?1 WHERE id = ?2",
            params![blocks.to_string(), id],
        )?;
    }
    tx.execute(
        "DELETE FROM orchestration_runs WHERE lead_id = ?1",
        [session_id],
    )?;
    tx.execute(
        "DELETE FROM orchestration_sidebar WHERE lead_id = ?1",
        [session_id],
    )?;
    if let Some(parent) = parent.filter(|id| id != session_id) {
        let raw: Option<String> = tx
            .query_row(
                "SELECT state FROM orchestration_runs WHERE lead_id = ?1",
                [&parent],
                |row| row.get(0),
            )
            .optional()?;
        if let Some(raw) = raw {
            let mut run: Value = serde_json::from_str(&raw).map_err(|e| {
                rusqlite::Error::FromSqlConversionFailure(
                    0,
                    rusqlite::types::Type::Text,
                    Box::new(e),
                )
            })?;
            let mut removed = false;
            if let Some(tasks) = run["tasks"].as_array_mut() {
                let ids: Vec<String> = tasks
                    .iter()
                    .filter(|task| task["sessionId"] == session_id)
                    .filter_map(|task| task["id"].as_str().map(str::to_string))
                    .collect();
                let before = tasks.len();
                tasks.retain(|task| task["sessionId"] != session_id);
                removed = before != tasks.len();
                if removed {
                    for task in tasks {
                        if let Some(deps) = task["dependsOn"].as_array_mut() {
                            deps.retain(|dep| !ids.iter().any(|id| dep == id));
                        }
                        // Removing a prerequisite must not release queued work.
                        // The app stops the run before deleting any current member.
                        if matches!(
                            task["status"].as_str(),
                            Some("queued" | "running" | "cancelling")
                        ) {
                            task["status"] = json!("cancelled");
                            task["accepted"] = json!(false);
                            task["delivered"] = json!(true);
                        }
                    }
                }
            }
            if removed {
                if matches!(run["status"].as_str(), Some("active" | "paused")) {
                    run["status"] = json!("stopped");
                    run["error"] =
                        json!("A worker conversation was deleted. Start a new run to continue.");
                }
                run["requests"] = json!({});
                tx.execute(
                    "UPDATE orchestration_runs SET state = ?1 WHERE lead_id = ?2",
                    params![run.to_string(), parent],
                )?;
                index_orchestration(&tx, &parent, &run)?;
            }
        }
        // Also handle summaries left by an older client without a run record.
        if let Some(mut summary) = orchestration_summary(&tx, &parent)? {
            if let Some(tasks) = summary["tasks"].as_array_mut() {
                tasks.retain(|task| task["sessionId"] != session_id);
            }
            tx.execute(
                "UPDATE orchestration_sidebar SET summary = ?1 WHERE lead_id = ?2",
                params![summary.to_string(), parent],
            )?;
        }
    }
    tx.execute(
        "DELETE FROM orchestration_workers WHERE session_id = ?1 OR lead_id = ?1",
        [session_id],
    )?;
    tx.execute("DELETE FROM sessions WHERE id = ?1", [session_id])?;
    tx.commit()
}

fn set_archived(conn: &Connection, session_id: &str, archived: bool) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE sessions SET archived = ?1,
           archived_at = CASE WHEN ?1 = 0 THEN NULL
                              ELSE COALESCE(archived_at, ?3) END
         WHERE id = ?2",
        params![if archived { 1 } else { 0 }, session_id, now_millis()],
    )?;
    Ok(())
}

fn set_pinned(conn: &Connection, session_id: &str, pinned: bool) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE sessions SET pinned = ?1 WHERE id = ?2",
        params![if pinned { 1 } else { 0 }, session_id],
    )?;
    Ok(())
}

/// The desktop session already imported for a provider conversation, if any.
/// Dedupe is provider + provider conversation id, matching the native store.
pub(crate) fn imported_session_id(
    conn: &Connection,
    harness: &str,
    provider_session_id: &str,
) -> rusqlite::Result<Option<String>> {
    conn.query_row(
        "SELECT id FROM sessions WHERE harness = ?1 AND provider_session_id = ?2 LIMIT 1",
        params![harness, provider_session_id],
        |row| row.get(0),
    )
    .optional()
}

/// Every provider conversation id already imported for one provider, so the
/// catalog can flag existing sessions without a query per row.
pub(crate) fn imported_provider_ids(
    conn: &Connection,
    harness: &str,
) -> rusqlite::Result<std::collections::HashSet<String>> {
    let mut statement = conn.prepare(
        "SELECT provider_session_id FROM sessions
         WHERE harness = ?1 AND provider_session_id IS NOT NULL",
    )?;
    let rows = statement.query_map(params![harness], |row| row.get::<_, String>(0))?;
    rows.collect()
}

/// Create a desktop session from imported provider history, or return the
/// existing one. Returns `(session id, already imported)`. The source recency
/// and archived flag are restored after the upsert, which stamps new sessions
/// with the current time.
pub(crate) fn import_provider_session(
    conn: &Connection,
    session: &vibegrid_app::provider_import::ImportSession,
    blocks: Value,
) -> rusqlite::Result<(String, bool)> {
    if let Some(id) = imported_session_id(conn, &session.provider, &session.provider_id)? {
        return Ok((id, true));
    }
    let id = format!("import-{}", uuid::Uuid::new_v4());
    let upsert = SessionUpsert {
        sidebar_hidden: false,
        id: id.clone(),
        cwd: session.cwd.clone(),
        harness: session.provider.clone(),
        model: format!("{}:default", session.provider),
        model_settings: json!({}),
        runtime_mode: "supervised".into(),
        title: session.title.clone(),
        provider_session_id: Some(session.provider_id.clone()),
        provider_account_id: None,
        fleet: None,
        blocks,
        queued_messages: Vec::new(),
        queue_status: None,
        context_used: None,
        context_window: None,
        compaction_brief: None,
        branch: None,
        worktree_cwd: None,
        worktree_removed: false,
        linked_work_item: None,
        automation_id: None,
        source_session_id: None,
        creation_source: None,
        parent_session_id: None,
        turn_state: None,
        turn_state_at: None,
    };
    upsert_session(conn, &upsert)?;
    let created = if session.created_at > 0 {
        session.created_at.min(i64::MAX as u64) as i64
    } else {
        now_millis()
    };
    let updated = if session.updated_at > 0 {
        session.updated_at.min(i64::MAX as u64) as i64
    } else {
        created
    };
    conn.execute(
        "UPDATE sessions SET archived = ?2, created_at = ?3, updated_at = ?4 WHERE id = ?1",
        params![id, if session.archived { 1 } else { 0 }, created, updated],
    )?;
    Ok((id, false))
}

fn set_linked_work_item(
    conn: &Connection,
    session_id: &str,
    linked_work_item: Option<&Value>,
) -> rusqlite::Result<()> {
    let linked_work_item_json = linked_work_item
        .map(serde_json::to_string)
        .transpose()
        .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
    conn.execute(
        "UPDATE sessions SET linked_work_item_json = ?1 WHERE id = ?2",
        params![linked_work_item_json, session_id],
    )?;
    Ok(())
}

fn is_session_deleted(conn: &Connection, session_id: &str) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM deleted_sessions WHERE session_id = ?1)",
        [session_id],
        |row| row.get(0),
    )
}

pub(crate) fn get_session(
    conn: &Connection,
    session_id: &str,
) -> rusqlite::Result<Option<SessionRecord>> {
    get_session_record(conn, session_id, true)
}

pub(crate) fn get_session_metadata(
    conn: &Connection,
    session_id: &str,
) -> rusqlite::Result<Option<SessionRecord>> {
    get_session_record(conn, session_id, false)
}

fn get_session_record(
    conn: &Connection,
    session_id: &str,
    with_blocks: bool,
) -> rusqlite::Result<Option<SessionRecord>> {
    let blocks = if with_blocks { "blocks_json" } else { "'[]'" };
    conn.query_row(
        &format!(
            "SELECT id, cwd, harness, model, model_settings, runtime_mode, title,
                provider_session_id, {blocks}, created_at, updated_at,
                context_used, context_window, branch, worktree_cwd,
                linked_work_item_json, provider_account_id, worktree_removed,
                automation_id, queued_messages_json, queue_status, sidebar_hidden,
                source_session_id, creation_source, parent_session_id,
                turn_state, turn_state_at, fleet_json, compaction_brief
         FROM sessions
         WHERE id = ?1
           AND inbox_ask IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM deleted_sessions WHERE session_id = sessions.id
           )"
        ),
        params![session_id],
        |row| {
            let model_settings_raw: String = row.get(4)?;
            let blocks_raw: String = row.get(8)?;
            let model_settings = serde_json::from_str(&model_settings_raw).map_err(|e| {
                rusqlite::Error::FromSqlConversionFailure(
                    4,
                    rusqlite::types::Type::Text,
                    Box::new(e),
                )
            })?;
            let blocks = serde_json::from_str(&blocks_raw).map_err(|e| {
                rusqlite::Error::FromSqlConversionFailure(
                    8,
                    rusqlite::types::Type::Text,
                    Box::new(e),
                )
            })?;
            // Fleet membership is ancillary metadata. Corrupt or out-of-range
            // data must not make an otherwise valid transcript unreadable.
            let fleet = parse_fleet_metadata(row.get::<_, Option<String>>(27)?);
            Ok(SessionRecord {
                sidebar_hidden: row.get::<_, i64>(21)? != 0,
                id: row.get(0)?,
                orchestration_lead_id: worker_parent(conn, session_id)?,
                cwd: row.get(1)?,
                harness: row.get(2)?,
                model: row.get(3)?,
                model_settings,
                runtime_mode: row.get(5)?,
                title: row.get(6)?,
                provider_session_id: row.get(7)?,
                blocks,
                queued_messages: serde_json::from_str(&row.get::<_, String>(19)?).map_err(|e| {
                    rusqlite::Error::FromSqlConversionFailure(
                        19,
                        rusqlite::types::Type::Text,
                        Box::new(e),
                    )
                })?,
                queue_status: row.get(20)?,
                context_used: row.get(11)?,
                context_window: row.get(12)?,
                compaction_brief: nonempty(row.get(28)?),
                branch: row.get(13)?,
                worktree_cwd: row.get(14)?,
                worktree_removed: row.get::<_, i64>(17)? != 0,
                linked_work_item: optional_json(row.get(15)?),
                provider_account_id: row.get(16)?,
                automation_id: nonempty(row.get(18)?),
                source_session_id: nonempty(row.get(22)?),
                creation_source: nonempty(row.get(23)?),
                parent_session_id: nonempty(row.get(24)?),
                turn_state: nonempty(row.get(25)?),
                turn_state_at: row.get(26)?,
                fleet,
                created_at: row.get(9)?,
                updated_at: row.get(10)?,
            })
        },
    )
    .optional()
}

fn list_in_flight(conn: &Connection) -> rusqlite::Result<Vec<InFlightSession>> {
    let mut statement = conn.prepare(
        "SELECT session_id, cwd FROM in_flight_sessions ORDER BY sort_index ASC, session_id ASC",
    )?;
    let rows = statement.query_map([], |row| {
        Ok(InFlightSession {
            session_id: row.get(0)?,
            cwd: row.get(1)?,
        })
    })?;
    rows.collect()
}

fn replace_in_flight(conn: &mut Connection, sessions: &[InFlightSession]) -> rusqlite::Result<()> {
    let tx = conn.transaction()?;
    tx.execute("DELETE FROM in_flight_sessions", [])?;
    {
        let mut insert = tx.prepare(
            "INSERT INTO in_flight_sessions (session_id, cwd, sort_index)
             VALUES (?1, ?2, ?3)",
        )?;
        for (index, session) in sessions.iter().enumerate() {
            insert.execute(params![session.session_id, session.cwd, index as i64])?;
        }
    }
    tx.commit()?;
    Ok(())
}

fn take_in_flight(conn: &mut Connection) -> rusqlite::Result<Vec<InFlightSession>> {
    let tx = conn.transaction()?;
    let sessions = {
        let mut statement = tx.prepare(
            "SELECT session_id, cwd FROM in_flight_sessions ORDER BY sort_index ASC, session_id ASC",
        )?;
        let rows = statement.query_map([], |row| {
            Ok(InFlightSession {
                session_id: row.get(0)?,
                cwd: row.get(1)?,
            })
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    tx.execute("DELETE FROM in_flight_sessions", [])?;
    tx.commit()?;
    Ok(sessions)
}

fn set_workspace_snapshot(conn: &Connection, json: &str) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO workspace_snapshot (id, snapshot_json, updated_at)
         VALUES (1, ?1, ?2)
         ON CONFLICT(id) DO UPDATE SET
           snapshot_json = excluded.snapshot_json,
           updated_at = excluded.updated_at",
        params![json, now_millis()],
    )?;
    Ok(())
}

fn get_workspace_snapshot(conn: &Connection) -> rusqlite::Result<Option<String>> {
    conn.query_row(
        "SELECT snapshot_json FROM workspace_snapshot WHERE id = 1",
        [],
        |row| row.get(0),
    )
    .optional()
}

pub(crate) fn validate_id(value: &str, label: &str) -> Result<(), String> {
    if value.is_empty()
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
    {
        return Err(format!("Invalid {label} id"));
    }
    Ok(())
}

pub(crate) fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::hooks::{AuthAction, Authorization};
    use serde_json::json;
    use std::sync::atomic::AtomicUsize;

    #[test]
    fn search_keeps_older_mono_messages_available_after_conversion() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.lock_conn().unwrap();
        let mut mono = sample("mono", "/tmp/a", "Mono");
        mono.blocks = json!([{ "id":"old", "role":"user", "text":"Archived needle" }, { "id":"answer", "role":"assistant", "text":"Done" }]);
        upsert_session(&conn, &mono).unwrap();
        crate::vibe_transcript::migrate_transcript(&conn, "mono").unwrap();
        let result = search_sessions(
            &conn,
            &SessionSearchOptions {
                query: "Archived needle".into(),
                cwd: None,
                include_archived: false,
                search_owner: "mono-search".into(),
            },
        )
        .unwrap();
        assert_eq!(result.hits.len(), 1);
        assert_eq!(result.hits[0].block_id.as_deref(), Some("old"));
    }

    #[test]
    fn startup_does_not_read_saved_transcripts() {
        let data_dir = std::env::temp_dir().join(format!(
            "vibegrid-startup-transcripts-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let path = data_dir.join("vibegrid.db");
        {
            let store = SessionStore::open(path.clone()).unwrap();
            let conn = store.lock_conn().unwrap();
            conn.execute(
                "INSERT INTO sessions (
                   id, cwd, harness, model, runtime_mode, title,
                   blocks_json, created_at, updated_at
                 ) VALUES ('large', '/tmp', 'codex', 'test', 'supervised', 'Large', ?1, 1, 1)",
                ["x".repeat(8_000_000)],
            )
            .unwrap();
        }

        let transcript_reads = Arc::new(AtomicUsize::new(0));
        let reads = Arc::clone(&transcript_reads);
        let mut managed = None;
        init_with(
            || Ok(data_dir.clone()),
            |requested_path| {
                assert_eq!(requested_path, path);
                let store = SessionStore::open(requested_path)?;
                store
                    .lock_conn()?
                    .authorizer(Some(move |context: rusqlite::hooks::AuthContext<'_>| {
                        if matches!(
                            context.action,
                            AuthAction::Read {
                                table_name: "sessions",
                                column_name: "blocks_json"
                            }
                        ) {
                            reads.fetch_add(1, Ordering::Relaxed);
                            Authorization::Deny
                        } else {
                            Authorization::Allow
                        }
                    }))
                    .map_err(|error| error.to_string())?;
                Ok(store)
            },
            |store| managed = Some(store),
        )
        .unwrap();
        assert_eq!(transcript_reads.load(Ordering::Relaxed), 0);
        drop(managed);
        let _ = std::fs::remove_dir_all(data_dir);
    }

    fn sample(id: &str, cwd: &str, title: &str) -> SessionUpsert {
        SessionUpsert {
            sidebar_hidden: false,
            id: id.into(),
            cwd: cwd.into(),
            harness: "cursor".into(),
            model: "gpt-5".into(),
            model_settings: json!({ "thinking": "high" }),
            runtime_mode: "supervised".into(),
            title: title.into(),
            provider_session_id: Some("acp-session-1".into()),
            provider_account_id: None,
            fleet: None,
            blocks: json!([{ "id": "b1", "role": "user", "text": "hello" }]),
            queued_messages: vec![],
            queue_status: None,
            context_used: None,
            context_window: None,
            compaction_brief: None,
            branch: None,
            worktree_cwd: None,
            worktree_removed: false,
            linked_work_item: None,
            automation_id: None,
            source_session_id: None,
            creation_source: None,
            parent_session_id: None,
            turn_state: None,
            turn_state_at: None,
        }
    }

    #[test]
    fn general_history_finds_isolated_chats_without_project_sessions() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.lock_conn().unwrap();
        upsert_session(&conn, &sample("one", "/data/chats/one", "General")).unwrap();
        upsert_session(&conn, &sample("two", r"C:\data\chats\two", "Windows")).unwrap();
        upsert_session(&conn, &sample("project", "/work/project", "Project")).unwrap();
        upsert_session(
            &conn,
            &sample("wrong", "/data/chats/other", "Not its chat folder"),
        )
        .unwrap();
        let mut ids: Vec<String> = list_general(&conn)
            .unwrap()
            .into_iter()
            .map(|row| row.id)
            .collect();
        ids.sort();
        assert_eq!(ids, vec!["one", "two"]);
    }

    #[test]
    fn hard_delete_tombstone_blocks_stale_upsert() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.lock_conn().unwrap();
        let mut original = sample("s1", "/tmp/a", "First");
        original.blocks = json!([{ "id": "b1", "role": "user", "text": "keep" }]);
        assert!(upsert_session_checked(&conn, &original).unwrap().is_some());

        delete_session(&conn, "s1", true).unwrap();
        assert!(is_session_deleted(&conn, "s1").unwrap());
        assert!(get_session(&conn, "s1").unwrap().is_none());

        let mut stale = sample("s1", "/tmp/a", "Stale write");
        stale.blocks = json!([{ "id": "b2", "role": "user", "text": "stale" }]);
        assert!(upsert_session_checked(&conn, &stale).unwrap().is_none());
        // Older internal callers fail closed instead of recreating the row.
        assert!(upsert_session(&conn, &stale).is_err());
        assert!(get_session(&conn, "s1").unwrap().is_none());
        let rows: i64 = conn
            .query_row("SELECT COUNT(*) FROM sessions", [], |row| row.get(0))
            .unwrap();
        assert_eq!(rows, 0);
    }

    #[test]
    fn draft_delete_without_tombstone_permits_intentional_id_reuse() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.lock_conn().unwrap();
        let mut draft = sample("draft-1", "/tmp/a", "Draft");
        draft.blocks = json!([
            { "id": "b1", "role": "user", "text": "unsent", "draft": true }
        ]);
        upsert_session(&conn, &draft).unwrap();

        delete_session(&conn, "draft-1", false).unwrap();
        assert!(!is_session_deleted(&conn, "draft-1").unwrap());
        assert!(get_session(&conn, "draft-1").unwrap().is_none());

        draft.title = "Reused draft".into();
        let summary = upsert_session_checked(&conn, &draft).unwrap().unwrap();
        assert_eq!(summary.id, "draft-1");
        assert_eq!(summary.title, "Reused draft");
        assert!(get_session(&conn, "draft-1").unwrap().is_some());
    }

    #[test]
    fn session_is_deleted_tracks_only_hard_deletes() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.lock_conn().unwrap();
        assert!(!is_session_deleted(&conn, "unknown").unwrap());

        upsert_session(&conn, &sample("draft", "/tmp/a", "Draft")).unwrap();
        delete_session(&conn, "draft", false).unwrap();
        assert!(!is_session_deleted(&conn, "draft").unwrap());

        delete_session(&conn, "hard", true).unwrap();
        assert!(is_session_deleted(&conn, "hard").unwrap());
        assert!(get_session(&conn, "hard").unwrap().is_none());
    }

    #[test]
    fn malformed_fleet_json_still_loads_the_transcript() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.lock_conn().unwrap();
        let mut session = sample("s1", "/tmp/a", "Valid transcript");
        session.blocks = json!([{ "id": "b1", "role": "user", "text": "keep me" }]);
        upsert_session(&conn, &session).unwrap();

        let malformed = [
            "{".to_string(),
            "[]".to_string(),
            "{}".to_string(),
            json!({
                "launchGroupId": "invalid group",
                "paneIndex": 0,
                "autonomous": true
            })
            .to_string(),
            json!({
                "launchGroupId": "fleet-1",
                "paneIndex": 16,
                "autonomous": true
            })
            .to_string(),
            json!({
                "launchGroupId": "x".repeat(81),
                "paneIndex": 0,
                "autonomous": true
            })
            .to_string(),
        ];
        for raw in malformed {
            conn.execute("UPDATE sessions SET fleet_json = ?1 WHERE id = 's1'", [raw])
                .unwrap();
            let loaded = get_session(&conn, "s1").unwrap().unwrap();
            assert_eq!(loaded.blocks, session.blocks);
            assert!(loaded.fleet.is_none());
        }
    }

    #[test]
    fn fleet_launch_group_id_length_is_validated_on_write() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.lock_conn().unwrap();
        let valid = FleetMetadata {
            launch_group_id: "a".repeat(MAX_FLEET_LAUNCH_GROUP_ID_LEN),
            pane_index: 15,
            autonomous: true,
        };
        validate_fleet_metadata(&valid).unwrap();
        let mut session = sample("s1", "/tmp/a", "Fleet");
        session.fleet = Some(valid.clone());
        upsert_session(&conn, &session).unwrap();

        let mut too_long = valid.clone();
        too_long.launch_group_id.push('a');
        assert!(validate_fleet_metadata(&too_long).is_err());
        session.fleet = Some(too_long);
        assert!(upsert_session(&conn, &session).is_err());
        assert_eq!(
            get_session(&conn, "s1").unwrap().unwrap().fleet,
            Some(valid.clone())
        );

        let mut out_of_range = valid;
        out_of_range.pane_index = 16;
        assert!(validate_fleet_metadata(&out_of_range).is_err());
        session.fleet = Some(out_of_range);
        assert!(upsert_session(&conn, &session).is_err());
    }

    #[test]
    fn blank_fleet_session_round_trips_lists_and_searches_before_its_first_prompt() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.lock_conn().unwrap();
        let mut session = sample("fleet-pane-0", "/tmp/a", "Claude Code 1");
        session.harness = "claude".into();
        session.runtime_mode = "full-access".into();
        session.provider_session_id = None;
        session.provider_account_id = Some("account-work".into());
        session.blocks = json!([]);
        session.fleet = Some(FleetMetadata {
            launch_group_id: "fleet-1".into(),
            pane_index: 0,
            autonomous: true,
        });
        upsert_session(&conn, &session).unwrap();

        let has_user: i64 = conn
            .query_row(
                "SELECT has_user_message FROM sessions WHERE id = 'fleet-pane-0'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(has_user, 0);
        let record = get_session(&conn, "fleet-pane-0").unwrap().unwrap();
        assert_eq!(record.blocks, json!([]));
        assert_eq!(record.provider_session_id, None);
        assert_eq!(record.provider_account_id.as_deref(), Some("account-work"));
        let fleet = record.fleet.unwrap();
        assert_eq!(fleet.launch_group_id, "fleet-1");
        assert_eq!(fleet.pane_index, 0);
        assert!(fleet.autonomous);

        let listed = list_by_project(&conn, "/tmp/a").unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, "fleet-pane-0");
        for cwd in [Some("/tmp/a".into()), None] {
            let result = search_sessions(
                &conn,
                &SessionSearchOptions {
                    query: "Claude Code".into(),
                    cwd,
                    include_archived: false,
                    search_owner: String::new(),
                },
            )
            .unwrap();
            assert!(
                result
                    .hits
                    .iter()
                    .any(|hit| hit.session_id == "fleet-pane-0" && hit.kind == "conversation")
            );
        }
    }

    #[test]
    fn migration_24_adds_and_repairs_fleet_membership_storage() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.lock_conn().unwrap();
        for keep_version in [false, true] {
            conn.execute_batch(
                "DROP INDEX IF EXISTS sessions_cwd_cover_idx;
                 ALTER TABLE sessions DROP COLUMN fleet_json;",
            )
            .unwrap();
            if !keep_version {
                conn.execute("DELETE FROM schema_migrations WHERE version = 24", [])
                    .unwrap();
            }
            migrate(&conn).unwrap();
            let column: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM pragma_table_info('sessions') WHERE name = 'fleet_json'",
                    [],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(column, 1);
            let version: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM schema_migrations WHERE version = 24",
                    [],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(version, 1);
        }
    }

    #[test]
    fn recorded_v24_with_stale_covering_index_is_repaired_once() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.lock_conn().unwrap();
        conn.execute_batch(
            "DROP INDEX sessions_cwd_cover_idx;
             CREATE INDEX sessions_cwd_cover_idx
               ON sessions (cwd, has_user_message, updated_at DESC, id, harness,
                            model, runtime_mode, title, provider_session_id,
                            created_at, branch, archived, pinned,
                            linked_work_item_json, worktree_cwd, worktree_removed,
                            is_draft, automation_id, sidebar_hidden,
                            source_session_id, creation_source, parent_session_id,
                            turn_state, turn_state_at);",
        )
        .unwrap();
        let recorded_v24: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM schema_migrations WHERE version = 24",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(recorded_v24, 1);

        migrate(&conn).unwrap();
        let sql: String = conn
            .query_row(
                "SELECT sql FROM sqlite_master
                  WHERE type = 'index' AND name = 'sessions_cwd_cover_idx'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert!(normalized_sql(&sql).contains("(has_user_message=1orfleet_jsonisnotnull)"));

        let schema_version: i64 = conn
            .query_row("PRAGMA schema_version", [], |row| row.get(0))
            .unwrap();
        migrate(&conn).unwrap();
        let unchanged_schema_version: i64 = conn
            .query_row("PRAGMA schema_version", [], |row| row.get(0))
            .unwrap();
        assert_eq!(unchanged_schema_version, schema_version);
    }

    fn scratch_project_dir(label: &str) -> std::path::PathBuf {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("vibegrid-{label}-{stamp}"));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn project_relocation_rebases_only_sessions_at_the_old_root() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.lock_conn().unwrap();
        let root = scratch_project_dir("relocate");
        let new_root = root.to_str().unwrap().to_string();

        let mut worktree = sample("worktree", "/tmp/wt/feature", "Worktree");
        worktree.worktree_cwd = Some("/tmp/wt/feature".into());
        upsert_session(&conn, &sample("one", "/tmp/old-root", "One")).unwrap();
        upsert_session(&conn, &sample("two", "/tmp/old-root", "Two")).unwrap();
        upsert_session(&conn, &worktree).unwrap();

        assert_eq!(
            relocate_project(&conn, "/tmp/old-root", &new_root).unwrap(),
            2
        );
        assert_eq!(list_by_project(&conn, "/tmp/old-root").unwrap().len(), 0);
        assert_eq!(list_by_project(&conn, &new_root).unwrap().len(), 2);
        assert_eq!(list_by_project(&conn, "/tmp/wt/feature").unwrap().len(), 1);
        let worktree_cwd: Option<String> = conn
            .query_row(
                "SELECT worktree_cwd FROM sessions WHERE id = 'worktree'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(worktree_cwd.as_deref(), Some("/tmp/wt/feature"));
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn project_relocation_rejects_a_missing_target_folder() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.lock_conn().unwrap();
        upsert_session(&conn, &sample("one", "/tmp/old-root", "One")).unwrap();

        let missing = std::env::temp_dir().join("vibegrid-does-not-exist");
        let error =
            relocate_project(&conn, "/tmp/old-root", missing.to_str().unwrap()).unwrap_err();
        assert_eq!(error, "The new project folder could not be found.");
        assert_eq!(list_by_project(&conn, "/tmp/old-root").unwrap().len(), 1);
    }

    #[test]
    fn project_relocation_to_the_same_folder_is_a_no_op() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.lock_conn().unwrap();
        let root = scratch_project_dir("relocate-same");
        let path = root.to_str().unwrap().to_string();
        upsert_session(&conn, &sample("one", &path, "One")).unwrap();

        assert_eq!(
            relocate_project(&conn, &path, &format!("{path}/")).unwrap(),
            0
        );
        assert_eq!(list_by_project(&conn, &path).unwrap().len(), 1);
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn project_relocation_flattens_a_b_c_and_rejects_stale_old_cwd_writes() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.lock_conn().unwrap();
        let root = scratch_project_dir("relocate-chain");
        let a = root.join("a");
        let b = root.join("b");
        let c = root.join("c");
        for path in [&a, &b, &c] {
            std::fs::create_dir_all(path).unwrap();
        }
        let a = a.to_str().unwrap().to_string();
        let b = b.to_str().unwrap().to_string();
        let c = c.to_str().unwrap().to_string();

        upsert_session(&conn, &sample("s1", &a, "Original")).unwrap();
        assert_eq!(relocate_project(&conn, &a, &b).unwrap(), 1);
        assert_eq!(relocate_project(&conn, &b, &c).unwrap(), 1);

        let mapped: String = conn
            .query_row(
                "SELECT new_root FROM project_relocations WHERE old_root = ?1",
                [&a],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(mapped, c);
        let identities: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM project_relocations WHERE old_root = new_root",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(identities, 0);

        let mut stale = sample("s1", &a, "Stale window");
        stale.blocks = json!([{ "id": "b2", "role": "user", "text": "stale" }]);
        let summary = upsert_session_checked(&conn, &stale).unwrap().unwrap();
        assert_eq!(summary.cwd, c);
        assert_eq!(get_session(&conn, "s1").unwrap().unwrap().cwd, c);

        // A queued write for an id that did not exist at relocation time is
        // resolved through the same durable mapping.
        let queued = upsert_session_checked(&conn, &sample("queued", &a, "Queued"))
            .unwrap()
            .unwrap();
        assert_eq!(queued.cwd, c);
        assert_eq!(get_session(&conn, "queued").unwrap().unwrap().cwd, c);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn project_relocation_move_back_removes_identity_mappings() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.lock_conn().unwrap();
        let root = scratch_project_dir("relocate-back");
        let a = root.join("a");
        let b = root.join("b");
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        let a = a.to_str().unwrap().to_string();
        let b = b.to_str().unwrap().to_string();

        upsert_session(&conn, &sample("s1", &a, "Original")).unwrap();
        relocate_project(&conn, &a, &b).unwrap();
        relocate_project(&conn, &b, &a).unwrap();

        let old_mapping: Option<String> = conn
            .query_row(
                "SELECT new_root FROM project_relocations WHERE old_root = ?1",
                [&a],
                |row| row.get(0),
            )
            .optional()
            .unwrap();
        assert_eq!(old_mapping, None);
        let moved_mapping: String = conn
            .query_row(
                "SELECT new_root FROM project_relocations WHERE old_root = ?1",
                [&b],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(moved_mapping, a);
        let identities: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM project_relocations WHERE old_root = new_root",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(identities, 0);
        assert_eq!(get_session(&conn, "s1").unwrap().unwrap().cwd, a);

        let stale = upsert_session_checked(&conn, &sample("s1", &b, "Stale B"))
            .unwrap()
            .unwrap();
        assert_eq!(stale.cwd, a);
        let current = upsert_session_checked(&conn, &sample("s1", &a, "Current A"))
            .unwrap()
            .unwrap();
        assert_eq!(current.cwd, a);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn legacy_inbox_chats_are_not_normal_sessions() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.lock_conn().unwrap();
        upsert_session(&conn, &sample("project", "/tmp/project", "Login")).unwrap();
        upsert_session(&conn, &sample("ask", "/tmp/project", "Login")).unwrap();
        conn.execute("UPDATE sessions SET inbox_ask = '{}' WHERE id = 'ask'", [])
            .unwrap();
        migrate(&conn).unwrap();
        let rows = list_by_project(&conn, "/tmp/project").unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].id, "project");
        assert!(get_session(&conn, "ask").unwrap().is_none());
        let search = search_sessions(
            &conn,
            &SessionSearchOptions {
                query: "Login".into(),
                cwd: None,
                include_archived: true,
                search_owner: String::new(),
            },
        )
        .unwrap();
        assert!(search.hits.iter().all(|hit| hit.session_id == "project"));
        // Hiding the old implementation's records does not delete their data.
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM sessions", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 2);
    }

    #[test]
    fn orchestration_history_groups_workers_and_keeps_their_transcripts() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        for id in ["lead", "worker-a", "worker-b", "unrelated"] {
            upsert_session(&conn, &sample(id, "/tmp/a", id)).unwrap();
        }
        let run = json!({"status": "active", "tasks": [
            {"sessionId": "worker-a", "title": "UI", "harness": "codex", "model": "one", "status": "running", "prompt": "private instructions", "result": "large result"},
            {"sessionId": "worker-b", "title": "Tests", "harness": "claude", "model": "two", "status": "queued"}
        ]});
        save_orchestration(&conn, "lead", &run).unwrap();
        // Reopening/migration must not hydrate, pause or otherwise mutate runs.
        migrate(&conn).unwrap();
        let rows = list_by_project(&conn, "/tmp/a").unwrap();
        assert_eq!(rows.len(), 2);
        let lead = rows.iter().find(|row| row.id == "lead").unwrap();
        let summary = lead.orchestration.as_ref().unwrap();
        assert_eq!(summary["tasks"].as_array().unwrap().len(), 2);
        assert_eq!(summary["status"], "active");
        assert!(summary["tasks"][0].get("prompt").is_none());
        assert!(summary["tasks"][0].get("result").is_none());
        let worker = get_session(&conn, "worker-a").unwrap().unwrap();
        assert_eq!(worker.orchestration_lead_id.as_deref(), Some("lead"));
        assert!(has_user_block(&worker.blocks));
        // A later run replaces the card's agents without resurfacing old chats.
        save_orchestration(&conn, "lead", &json!({"status": "active", "tasks": []})).unwrap();
        assert_eq!(list_by_project(&conn, "/tmp/a").unwrap().len(), 2);
    }

    #[test]
    fn worker_upserts_carry_ownership_before_the_run_is_saved() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let mut worker = sample("worker", "/tmp/a", "Worker");
        worker.blocks =
            json!([{"id": "u", "role": "user", "text": "Task", "orchestrationLeadId": "lead"}]);
        worker.linked_work_item = Some(json!({"kind": "pr", "number": 1}));
        let summary = upsert_session(&conn, &worker).unwrap();
        assert_eq!(summary.orchestration_lead_id.as_deref(), Some("lead"));
        assert!(list_by_project(&conn, "/tmp/a").unwrap().is_empty());
        assert!(list_linked(&conn).unwrap().is_empty());
        // An older renderer's next write cannot accidentally detach a worker.
        worker.blocks = json!([{"id": "u", "role": "user", "text": "Task"}]);
        upsert_session(&conn, &worker).unwrap();
        assert!(list_by_project(&conn, "/tmp/a").unwrap().is_empty());
    }

    #[test]
    fn migration_groups_workers_from_the_earlier_preview() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        for id in ["lead", "old-worker", "current-worker"] {
            upsert_session(&conn, &sample(id, "/tmp/a", id)).unwrap();
        }
        conn.execute(
            "UPDATE sessions SET blocks_json = ?1 WHERE id = 'old-worker'",
            [
                json!([{"role": "user", "orchestrationLeadId": "lead", "text": "Old task"}])
                    .to_string(),
            ],
        )
        .unwrap();
        conn.execute("INSERT INTO orchestration_runs(lead_id, state) VALUES ('lead', ?1)", [json!({"status": "paused", "tasks": [{"sessionId": "current-worker", "title": "Task", "harness": "codex", "model": "one", "status": "completed"}]}).to_string()]).unwrap();
        conn.execute_batch("DROP TABLE orchestration_sidebar; DROP TABLE orchestration_workers;")
            .unwrap();
        migrate(&conn).unwrap();
        let rows = list_by_project(&conn, "/tmp/a").unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].id, "lead");
        assert_eq!(
            rows[0].orchestration.as_ref().unwrap()["tasks"][0]["title"],
            "Task"
        );
        assert_eq!(
            worker_parent(&conn, "old-worker").unwrap().as_deref(),
            Some("lead")
        );
        assert_eq!(
            worker_parent(&conn, "current-worker").unwrap().as_deref(),
            Some("lead")
        );
    }

    /// The sidebar query must stay answerable from the index alone. Selecting a
    /// column the index does not carry silently reintroduces a table seek per
    /// row, and every summary column sits behind a ~180 KB `blocks_json` blob
    /// in the record, so that regression is worth ~30x on a real project.
    #[test]
    fn list_by_project_is_served_by_a_covering_index() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        upsert_session(&conn, &sample("s1", "/tmp/a", "A1")).unwrap();
        for upgraded in [false, true] {
            if upgraded {
                // Exercise an existing v15 database with the old projection.
                conn.execute_batch(
                    "DROP INDEX sessions_cwd_cover_idx;
                     CREATE INDEX sessions_cwd_cover_idx
                       ON sessions (cwd, has_user_message, updated_at DESC, id, harness,
                                    model, runtime_mode, title, provider_session_id,
                                    created_at, branch, archived, pinned, linked_work_item_json);
                     DELETE FROM schema_migrations WHERE version IN (16, 17, 18, 19, 20, 21, 22, 23, 24);",
                )
                .unwrap();
                migrate(&conn).unwrap();
            }
            let mut statement = conn
                .prepare(&format!("EXPLAIN QUERY PLAN {}", list_by_project_sql()))
                .unwrap();
            let plans: Vec<String> = statement
                .query_map(params!["/tmp/a"], |row| row.get(3))
                .unwrap()
                .map(|plan| plan.unwrap())
                .collect();
            assert!(
                plans.iter().any(|plan| {
                    plan.contains("SEARCH sessions USING COVERING INDEX sessions_cwd_cover_idx")
                }),
                "sidebar listing fell back to table seeks: {plans:?}"
            );
            assert!(
                plans
                    .iter()
                    .filter(|plan| plan.contains("SEARCH sessions USING INDEX"))
                    .all(|plan| plan.contains("COVERING INDEX")),
                "sidebar listing read transcript blobs: {plans:?}"
            );
        }
    }

    #[test]
    fn upsert_tracks_whether_a_user_has_spoken() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let mut quiet = sample("s1", "/tmp/a", "Quiet");
        quiet.blocks = json!([{ "id": "b1", "role": "assistant", "text": "hi" }]);
        upsert_session(&conn, &quiet).unwrap();
        assert!(list_by_project(&conn, "/tmp/a").unwrap().is_empty());

        // The flag has to follow the transcript, not just the first write.
        quiet.blocks = json!([
            { "id": "b1", "role": "assistant", "text": "hi" },
            { "id": "b2", "role": "user", "text": "hello" }
        ]);
        upsert_session(&conn, &quiet).unwrap();
        assert_eq!(list_by_project(&conn, "/tmp/a").unwrap().len(), 1);
    }

    #[test]
    fn draft_marker_round_trips_through_session_summaries() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let mut session = sample("s1", "/tmp/a", "Draft");
        session.blocks = json!([
            { "id": "b1", "role": "user", "text": "start" },
            { "id": "b2", "role": "assistant", "text": "done" },
            { "id": "b3", "role": "user", "text": "hello", "draft": true }
        ]);

        let saved = upsert_session(&conn, &session).unwrap();
        assert!(saved.draft);
        assert!(list_by_project(&conn, "/tmp/a").unwrap()[0].draft);

        session.blocks = json!([
            { "id": "b1", "role": "user", "text": "start" },
            { "id": "b2", "role": "assistant", "text": "done" },
            { "id": "b3", "role": "user", "text": "hello" }
        ]);
        let sent = upsert_session(&conn, &session).unwrap();
        assert!(!sent.draft);
        assert!(!list_by_project(&conn, "/tmp/a").unwrap()[0].draft);
    }

    #[test]
    fn turn_lifecycle_round_trips_through_records_and_summaries() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let mut session = sample("s1", "/tmp/a", "Lifecycle");
        session.turn_state = Some("interrupted".into());
        session.turn_state_at = Some(1_700_000_000_000);

        let saved = upsert_session(&conn, &session).unwrap();
        assert_eq!(saved.turn_state.as_deref(), Some("interrupted"));
        assert_eq!(saved.turn_state_at, Some(1_700_000_000_000));

        let record = get_session(&conn, "s1").unwrap().unwrap();
        assert_eq!(record.turn_state.as_deref(), Some("interrupted"));
        assert_eq!(record.turn_state_at, Some(1_700_000_000_000));

        let listed = &list_by_project(&conn, "/tmp/a").unwrap()[0];
        assert_eq!(listed.turn_state.as_deref(), Some("interrupted"));
        assert_eq!(listed.turn_state_at, Some(1_700_000_000_000));

        // A fresh dispatch clears the stamp back to a live state.
        session.turn_state = Some("running".into());
        session.turn_state_at = Some(1_700_000_060_000);
        upsert_session(&conn, &session).unwrap();
        let record = get_session(&conn, "s1").unwrap().unwrap();
        assert_eq!(record.turn_state.as_deref(), Some("running"));

        // Old rows without a lifecycle stay null (note fallback territory).
        let mut legacy = sample("s2", "/tmp/a", "Legacy");
        legacy.turn_state = None;
        legacy.turn_state_at = None;
        upsert_session(&conn, &legacy).unwrap();
        let record = get_session(&conn, "s2").unwrap().unwrap();
        assert_eq!(record.turn_state, None);
        assert_eq!(record.turn_state_at, None);
    }

    #[test]
    fn migration_23_adds_lifecycle_columns_to_an_older_database() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        // Simulate a pre-lifecycle database: drop the covering index (it names
        // the new columns), the columns and their version row, then re-migrate.
        conn.execute_batch(
            "DROP INDEX IF EXISTS sessions_cwd_cover_idx;
             DELETE FROM schema_migrations WHERE version = 23;
             ALTER TABLE sessions DROP COLUMN turn_state;
             ALTER TABLE sessions DROP COLUMN turn_state_at;",
        )
        .unwrap();
        migrate(&conn).unwrap();
        let mut session = sample("s1", "/tmp/a", "Upgraded");
        session.turn_state = Some("failed".into());
        session.turn_state_at = Some(42);
        upsert_session(&conn, &session).unwrap();
        let record = get_session(&conn, "s1").unwrap().unwrap();
        assert_eq!(record.turn_state.as_deref(), Some("failed"));
        assert_eq!(record.turn_state_at, Some(42));
    }

    #[test]
    fn migrate_creates_sessions_table() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM schema_migrations WHERE version = 2",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 1);
        let table: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'sessions'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(table, 1);
        let branch: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('sessions') WHERE name = 'branch'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(branch, 1);
    }

    #[test]
    fn upsert_preserves_created_at_and_updates_fields() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let first = upsert_session(&conn, &sample("s1", "/tmp/a", "First")).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        let mut next = sample("s1", "/tmp/a", "Updated");
        next.provider_session_id = Some("acp-session-2".into());
        next.blocks = json!([
            { "id": "b1", "role": "user", "text": "hello" },
            { "id": "b2", "role": "assistant", "text": "world" }
        ]);
        let second = upsert_session(&conn, &next).unwrap();
        assert_eq!(second.created_at, first.created_at);
        assert!(second.updated_at > first.updated_at);
        assert_eq!(second.title, "Updated");
        assert_eq!(second.provider_session_id.as_deref(), Some("acp-session-2"));
    }

    #[test]
    fn saving_a_loaded_transcript_keeps_its_omitted_tool_output() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let output = "line\n".repeat(1_000);
        let mut row = sample("s1", "/tmp/a", "First");
        row.blocks = json!([
            { "id": "u", "role": "user", "text": "run" },
            { "id": "t", "role": "tool", "text": "npm test",
              "tool": { "kind": "execute", "status": "completed", "detail": output } }
        ]);
        upsert_session(&conn, &row).unwrap();

        // What `session_get` hands the transcript.
        let mut loaded = get_session(&conn, "s1").unwrap().unwrap().blocks;
        crate::tool_detail::omit_large_details(&mut loaded);
        assert!(loaded[1]["tool"].get("detail").is_none());
        loaded
            .as_array_mut()
            .unwrap()
            .push(json!({ "id": "a", "role": "assistant", "text": "done" }));
        row.blocks = loaded;
        upsert_session(&conn, &row).unwrap();

        let stored = get_session(&conn, "s1").unwrap().unwrap().blocks;
        assert_eq!(stored[1]["tool"]["detail"], output);
        assert!(stored[1]["tool"].get("detailOmitted").is_none());
        assert_eq!(stored[2]["text"], "done");
        assert_eq!(
            crate::tool_detail::stored_detail(&conn, "s1", "t", None).unwrap(),
            Some(output)
        );
    }

    #[test]
    fn context_usage_round_trips() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let mut row = sample("s1", "/tmp/a", "First");
        row.context_used = Some(29_821);
        row.context_window = Some(1_000_000);
        upsert_session(&conn, &row).unwrap();
        let stored = get_session(&conn, "s1").unwrap().unwrap();
        assert_eq!(stored.context_used, Some(29_821));
        assert_eq!(stored.context_window, Some(1_000_000));
    }

    #[test]
    fn compaction_brief_round_trips_and_clears() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let mut row = sample("s1", "/tmp/a", "First");
        row.compaction_brief = Some("  Keep the validator fix.  ".into());
        upsert_session(&conn, &row).unwrap();
        let stored = get_session(&conn, "s1").unwrap().unwrap();
        assert_eq!(
            stored.compaction_brief.as_deref(),
            Some("Keep the validator fix.")
        );
        row.compaction_brief = None;
        upsert_session(&conn, &row).unwrap();
        let cleared = get_session(&conn, "s1").unwrap().unwrap();
        assert_eq!(cleared.compaction_brief, None);
    }

    #[test]
    fn queued_messages_round_trip_and_clear_without_changing_the_transcript() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let mut row = sample("queued", "/tmp/a", "Conversation");
        row.queued_messages = vec![
            json!({"id":"first", "text":"One", "attachments":[]}),
            json!({"id":"second", "text":"", "attachments":[{"id":"image", "kind":"image", "data":"bytes"}], "error":"Offline"}),
        ];
        row.queue_status = Some("paused".into());
        upsert_session(&conn, &row).unwrap();
        let stored = get_session(&conn, "queued").unwrap().unwrap();
        assert_eq!(stored.queued_messages, row.queued_messages);
        assert_eq!(stored.queue_status.as_deref(), Some("paused"));
        assert_eq!(stored.blocks, row.blocks);

        row.queued_messages.clear();
        row.queue_status = None;
        upsert_session(&conn, &row).unwrap();
        let stored = get_session(&conn, "queued").unwrap().unwrap();
        assert!(stored.queued_messages.is_empty());
        assert_eq!(stored.queue_status, None);
        assert_eq!(stored.blocks, row.blocks);
    }

    #[test]
    fn sidebar_visibility_round_trips_without_hiding_session_access() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.lock_conn().unwrap();
        let mut row = sample("hidden", "/tmp/a", "Review");
        row.sidebar_hidden = true;
        row.linked_work_item = Some(json!({"kind": "pr", "repo": "a/b", "number": 1}));
        assert!(upsert_session(&conn, &row).unwrap().sidebar_hidden);
        assert!(list_by_project(&conn, &row.cwd).unwrap()[0].sidebar_hidden);
        assert!(list_linked(&conn).unwrap()[0].sidebar_hidden);
        let stored = get_session(&conn, &row.id).unwrap().unwrap();
        assert!(stored.sidebar_hidden);
        assert_eq!(stored.blocks, row.blocks);
        row.title = "Review complete".into();
        upsert_session(&conn, &row).unwrap();
        assert!(get_session(&conn, &row.id).unwrap().unwrap().sidebar_hidden);
    }

    #[test]
    fn sidebar_visibility_migration_keeps_existing_sessions_visible() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.lock_conn().unwrap();
        upsert_session(&conn, &sample("existing", "/tmp/a", "Existing")).unwrap();
        conn.execute_batch(
            "DROP INDEX sessions_cwd_cover_idx;
             ALTER TABLE sessions DROP COLUMN sidebar_hidden;
             DELETE FROM schema_migrations WHERE version = 19;",
        )
        .unwrap();
        migrate(&conn).unwrap();
        migrate(&conn).unwrap();
        assert!(!list_by_project(&conn, "/tmp/a").unwrap()[0].sidebar_hidden);
        assert!(
            !get_session(&conn, "existing")
                .unwrap()
                .unwrap()
                .sidebar_hidden
        );
    }

    #[test]
    fn linked_work_item_round_trips() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let mut row = sample("s1", "/tmp/a", "Fix PR");
        row.linked_work_item = Some(json!({
            "kind": "pr",
            "repo": "openai/codex",
            "number": 42,
            "url": "https://github.com/openai/codex/pull/42"
        }));

        let summary = upsert_session(&conn, &row).unwrap();
        assert_eq!(summary.linked_work_item, row.linked_work_item);
        let listed = list_by_project(&conn, "/tmp/a").unwrap();
        assert_eq!(listed[0].linked_work_item, row.linked_work_item);
        let stored = get_session(&conn, "s1").unwrap().unwrap();
        assert_eq!(stored.linked_work_item, row.linked_work_item);
    }

    #[test]
    fn linked_work_item_can_be_set_and_removed_without_rewriting_the_session() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        upsert_session(&conn, &sample("s1", "/tmp/a", "Fix PR")).unwrap();
        let linked = json!({
            "kind": "pr",
            "repo": "openai/codex",
            "number": 42,
            "url": "https://github.com/openai/codex/pull/42"
        });

        set_linked_work_item(&conn, "s1", Some(&linked)).unwrap();
        assert_eq!(
            get_session(&conn, "s1").unwrap().unwrap().linked_work_item,
            Some(linked)
        );

        set_linked_work_item(&conn, "s1", None).unwrap();
        assert_eq!(
            get_session(&conn, "s1").unwrap().unwrap().linked_work_item,
            None
        );
    }

    #[test]
    fn automation_id_round_trips() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let mut row = sample("s1", "/tmp/a", "Nightly review");
        row.automation_id = Some("automation-id".into());

        let summary = upsert_session(&conn, &row).unwrap();
        assert_eq!(summary.automation_id.as_deref(), Some("automation-id"));
        let listed = list_by_project(&conn, "/tmp/a").unwrap();
        assert_eq!(listed[0].automation_id.as_deref(), Some("automation-id"));
        let stored = get_session(&conn, "s1").unwrap().unwrap();
        assert_eq!(stored.automation_id.as_deref(), Some("automation-id"));
    }

    #[test]
    fn topology_fields_round_trip() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let mut row = sample("s1", "/tmp/a", "Agent launch");
        row.source_session_id = Some("caller-session".into());
        row.creation_source = Some("agent".into());
        row.parent_session_id = Some("parent-session".into());

        let summary = upsert_session(&conn, &row).unwrap();
        assert_eq!(summary.source_session_id.as_deref(), Some("caller-session"));
        assert_eq!(summary.creation_source.as_deref(), Some("agent"));
        assert_eq!(summary.parent_session_id.as_deref(), Some("parent-session"));
        let listed = list_by_project(&conn, "/tmp/a").unwrap();
        assert_eq!(
            listed[0].source_session_id.as_deref(),
            Some("caller-session")
        );
        assert_eq!(listed[0].creation_source.as_deref(), Some("agent"));
        assert_eq!(
            listed[0].parent_session_id.as_deref(),
            Some("parent-session")
        );
        let stored = get_session(&conn, "s1").unwrap().unwrap();
        assert_eq!(stored.source_session_id.as_deref(), Some("caller-session"));
        assert_eq!(stored.creation_source.as_deref(), Some("agent"));
        assert_eq!(stored.parent_session_id.as_deref(), Some("parent-session"));

        // A later save without the fields clears them, and absent fields stay
        // out of the serialized payload so older clients see no change.
        row.source_session_id = None;
        row.creation_source = None;
        row.parent_session_id = None;
        let cleared = upsert_session(&conn, &row).unwrap();
        assert!(cleared.source_session_id.is_none());
        let json = serde_json::to_value(&cleared).unwrap();
        assert!(json.get("sourceSessionId").is_none());
        assert!(json.get("creationSource").is_none());
        assert!(json.get("parentSessionId").is_none());
        assert!(
            get_session(&conn, "s1")
                .unwrap()
                .unwrap()
                .source_session_id
                .is_none()
        );
    }

    #[test]
    fn topology_upserts_accept_legacy_payloads_and_normalize_blanks() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        // Pre-v22 web clients send no topology fields at all.
        let legacy: SessionUpsert = serde_json::from_value(json!({
            "id": "s1", "cwd": "/tmp/a", "harness": "cursor", "model": "gpt-5",
            "modelSettings": {}, "runtimeMode": "supervised", "title": "Legacy",
            "blocks": [{ "id": "b1", "role": "user", "text": "hello" }]
        }))
        .unwrap();
        assert!(legacy.source_session_id.is_none());
        assert!(legacy.creation_source.is_none());
        assert!(legacy.parent_session_id.is_none());
        upsert_session(&conn, &legacy).unwrap();

        let mut blank = sample("s2", "/tmp/a", "Blank");
        blank.source_session_id = Some("   ".into());
        blank.creation_source = Some("".into());
        blank.parent_session_id = Some("  parent-session  ".into());
        let summary = upsert_session(&conn, &blank).unwrap();
        assert!(summary.source_session_id.is_none());
        assert!(summary.creation_source.is_none());
        assert_eq!(summary.parent_session_id.as_deref(), Some("parent-session"));

        // Ids validate exactly like automation_id does.
        assert!(validate_id("caller-session", "source session").is_ok());
        assert!(validate_id("bad id!", "source session").is_err());
        assert!(validate_id("", "parent session").is_err());
        assert!(validate_id("agent", "creation source").is_ok());
        assert!(validate_id("bad source!", "creation source").is_err());
    }

    #[test]
    fn migration_v22_restores_topology_columns_on_older_databases() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        upsert_session(&conn, &sample("s1", "/tmp/a", "A1")).unwrap();
        // Simulate a pre-v22 database: no topology columns, no v22/v23 rows
        // (a database that never applied v22 cannot have applied v23 either).
        conn.execute_batch(
            "DROP INDEX sessions_cwd_cover_idx;
             ALTER TABLE sessions DROP COLUMN source_session_id;
             ALTER TABLE sessions DROP COLUMN creation_source;
             ALTER TABLE sessions DROP COLUMN parent_session_id;
             DELETE FROM schema_migrations WHERE version IN (22, 23);",
        )
        .unwrap();
        migrate(&conn).unwrap();
        for column in ["source_session_id", "creation_source", "parent_session_id"] {
            let present: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM pragma_table_info('sessions') WHERE name = ?1",
                    params![column],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(present, 1, "v22 must restore {column}");
        }
        let version: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM schema_migrations WHERE version = 22",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(version, 1);
        // Existing rows keep their history and read back with null topology.
        let stored = get_session(&conn, "s1").unwrap().unwrap();
        assert!(stored.source_session_id.is_none());
        assert_eq!(list_by_project(&conn, "/tmp/a").unwrap().len(), 1);
    }

    #[test]
    fn list_linked_finds_threads_across_projects() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let linked = json!({
            "kind": "pr",
            "repo": "openai/codex",
            "number": 42,
            "url": "https://github.com/openai/codex/pull/42"
        });
        let mut first = sample("s1", "/tmp/a", "First");
        first.linked_work_item = Some(linked.clone());
        let mut second = sample("s2", "/tmp/b", "Second");
        second.linked_work_item = Some(linked);
        upsert_session(&conn, &first).unwrap();
        upsert_session(&conn, &second).unwrap();
        upsert_session(&conn, &sample("s3", "/tmp/a", "Unlinked")).unwrap();

        let rows = list_linked(&conn).unwrap();
        assert_eq!(rows.len(), 2);
        assert!(rows.iter().any(|row| row.id == "s1"));
        assert!(rows.iter().any(|row| row.id == "s2"));
        assert!(rows.iter().all(|row| row.linked_work_item.is_some()));
    }

    #[test]
    fn context_usage_is_absent_until_a_harness_reports() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        upsert_session(&conn, &sample("s1", "/tmp/a", "First")).unwrap();
        let stored = get_session(&conn, "s1").unwrap().unwrap();
        assert_eq!(stored.context_used, None);
        assert_eq!(stored.context_window, None);
    }

    #[test]
    fn migration_v3_adds_context_columns() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM schema_migrations WHERE version = 3",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 1);
    }

    #[test]
    fn upsert_same_blocks_keeps_updated_at() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let first = upsert_session(&conn, &sample("s1", "/tmp/a", "First")).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        let mut next = sample("s1", "/tmp/a", "First");
        next.model = "gpt-5.4".into();
        let second = upsert_session(&conn, &next).unwrap();
        assert_eq!(second.updated_at, first.updated_at);
        assert_eq!(second.model, "gpt-5.4");
    }

    #[test]
    fn list_does_not_sum_write_preview_diffs() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let mut session = sample("s1", "/tmp/a", "Diffs");
        session.blocks = json!([
            { "id": "b1", "role": "user", "text": "edit it" },
            {
                "id": "b2",
                "role": "tool",
                "text": "",
                "tool": {
                    "preview": {
                        "kind": "write",
                        "path": "src/a.ts",
                        "additions": 12,
                        "deletions": 3
                    }
                }
            }
        ]);
        let summary = upsert_session(&conn, &session).unwrap();
        assert_eq!(summary.additions, 0);
        assert_eq!(summary.deletions, 0);
        let listed = list_by_project(&conn, "/tmp/a").unwrap();
        assert_eq!(listed[0].additions, 0);
        assert_eq!(listed[0].deletions, 0);
    }

    #[test]
    fn list_by_project_filters_and_orders() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        upsert_session(&conn, &sample("s1", "/tmp/a", "A1")).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        upsert_session(&conn, &sample("s2", "/tmp/a", "A2")).unwrap();
        upsert_session(&conn, &sample("s3", "/tmp/b", "B1")).unwrap();
        let mut empty = sample("s4", "/tmp/a", "Empty");
        empty.blocks = json!([]);
        upsert_session(&conn, &empty).unwrap();
        let listed = list_by_project(&conn, "/tmp/a").unwrap();
        assert_eq!(listed.len(), 2);
        assert_eq!(listed[0].id, "s2");
        assert_eq!(listed[1].id, "s1");
    }

    #[test]
    fn delete_removes_session() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        upsert_session(&conn, &sample("s1", "/tmp/a", "First")).unwrap();
        delete_session(&conn, "s1", true).unwrap();
        assert!(get_session(&conn, "s1").unwrap().is_none());
        assert!(list_by_project(&conn, "/tmp/a").unwrap().is_empty());
    }

    #[test]
    fn deleting_a_lead_releases_current_and_earlier_workers() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        for id in ["lead", "earlier", "current", "other-lead", "other-worker"] {
            let mut session = sample(id, "/tmp/a", id);
            session.linked_work_item = Some(json!({"kind": "pr", "number": 1}));
            if ["earlier", "current"].contains(&id) {
                session.blocks = json!([{"id":"u","role":"user","text":"Keep this transcript","orchestrationLeadId":"lead"}]);
            }
            upsert_session(&conn, &session).unwrap();
        }
        save_orchestration(
            &conn,
            "lead",
            &json!({"status":"stopped","tasks":[{"id":"task","sessionId":"current"}]}),
        )
        .unwrap();
        let other =
            json!({"status":"active","tasks":[{"id":"other-task","sessionId":"other-worker"}]});
        save_orchestration(&conn, "other-lead", &other).unwrap();
        delete_session(&conn, "lead", true).unwrap();

        for id in ["earlier", "current"] {
            let worker = get_session(&conn, id).unwrap().unwrap();
            assert!(worker.orchestration_lead_id.is_none());
            assert!(worker.blocks[0].get("orchestrationLeadId").is_none());
            assert_eq!(worker.blocks[0]["text"], "Keep this transcript");
            assert!(
                list_by_project(&conn, "/tmp/a")
                    .unwrap()
                    .iter()
                    .any(|row| row.id == id)
            );
            assert!(list_linked(&conn).unwrap().iter().any(|row| row.id == id));
        }
        assert!(orchestration_summary(&conn, "lead").unwrap().is_none());
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM orchestration_runs WHERE lead_id = 'lead'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 0);
        assert_eq!(
            worker_parent(&conn, "other-worker").unwrap().as_deref(),
            Some("other-lead")
        );
        let raw: String = conn
            .query_row(
                "SELECT state FROM orchestration_runs WHERE lead_id = 'other-lead'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(serde_json::from_str::<Value>(&raw).unwrap(), other);
        migrate(&conn).unwrap();
        assert!(worker_parent(&conn, "current").unwrap().is_none());
    }

    #[test]
    fn deleting_a_worker_prunes_parent_state_and_does_not_release_dependencies() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        for id in ["lead", "worker", "dependent", "earlier"] {
            upsert_session(&conn, &sample(id, "/tmp/a", id)).unwrap();
        }
        remember_worker(&conn, "earlier", "lead").unwrap();
        save_orchestration(
            &conn,
            "lead",
            &json!({"status":"active", "requests":{"old":{"result":"worker"}}, "tasks":[
                {"id":"task", "sessionId":"worker", "status":"running", "dependsOn":[]},
                {"id":"next", "sessionId":"dependent", "status":"queued", "dependsOn":["task"]}
            ]}),
        )
        .unwrap();
        delete_session(&conn, "worker", true).unwrap();
        assert!(get_session(&conn, "worker").unwrap().is_none());
        assert!(worker_parent(&conn, "worker").unwrap().is_none());
        assert_eq!(
            worker_parent(&conn, "earlier").unwrap().as_deref(),
            Some("lead")
        );
        let raw: String = conn
            .query_row(
                "SELECT state FROM orchestration_runs WHERE lead_id = 'lead'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let run: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(run["status"], "stopped");
        assert_eq!(run["requests"], json!({}));
        assert_eq!(run["tasks"].as_array().unwrap().len(), 1);
        assert_eq!(run["tasks"][0]["sessionId"], "dependent");
        assert_eq!(run["tasks"][0]["status"], "cancelled");
        assert_eq!(run["tasks"][0]["dependsOn"], json!([]));
        let summary = orchestration_summary(&conn, "lead").unwrap().unwrap();
        assert_eq!(summary["tasks"].as_array().unwrap().len(), 1);
        assert_eq!(summary["tasks"][0]["sessionId"], "dependent");
        assert_eq!(summary["tasks"][0]["status"], "cancelled");
    }

    #[test]
    fn failed_session_deletion_rolls_back_orchestration_cleanup() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        for id in ["lead", "worker"] {
            upsert_session(&conn, &sample(id, "/tmp/a", id)).unwrap();
        }
        save_orchestration(
            &conn,
            "lead",
            &json!({"status":"stopped", "tasks":[{"id":"task", "sessionId":"worker"}]}),
        )
        .unwrap();
        conn.execute_batch("CREATE TRIGGER reject_delete BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT, 'test failure'); END;").unwrap();
        for id in ["lead", "worker"] {
            assert!(delete_session(&conn, id, true).is_err());
            assert!(!is_session_deleted(&conn, id).unwrap());
            assert!(get_session(&conn, id).unwrap().is_some());
            assert_eq!(
                worker_parent(&conn, "worker").unwrap().as_deref(),
                Some("lead")
            );
            assert_eq!(
                orchestration_summary(&conn, "lead").unwrap().unwrap()["tasks"][0]["sessionId"],
                "worker"
            );
        }
    }

    #[test]
    fn migration_v6_adds_archived_column() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM schema_migrations WHERE version = 6",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 1);
        let archived: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('sessions') WHERE name = 'archived'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(archived, 1);
    }

    #[test]
    fn migration_v7_adds_worktree_cwd_column() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM schema_migrations WHERE version = 7",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 1);
        let column: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('sessions') WHERE name = 'worktree_cwd'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(column, 1);
    }

    #[test]
    fn removed_worktree_state_round_trips_and_can_be_reselected() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let mut session = sample("s1", "/tmp/a", "First");
        session.worktree_cwd = Some("/tmp/a-worktrees/feature".into());
        session.worktree_removed = true;
        session.branch = Some("stale-branch".into());
        let summary = upsert_session(&conn, &session).unwrap();
        assert!(summary.worktree_removed);
        assert!(summary.branch.is_none());
        let listed = list_by_project(&conn, "/tmp/a").unwrap();
        assert!(listed[0].worktree_removed);
        assert!(listed[0].branch.is_none());
        let restored = get_session(&conn, "s1").unwrap().unwrap();
        assert!(restored.worktree_removed);
        assert_eq!(restored.blocks, session.blocks);
        session.worktree_removed = false;
        session.worktree_cwd = None;
        session.branch = Some("main".into());
        upsert_session(&conn, &session).unwrap();
        let restored = get_session(&conn, "s1").unwrap().unwrap();
        assert!(!restored.worktree_removed);
        assert_eq!(restored.branch.as_deref(), Some("main"));
    }

    #[test]
    fn archive_round_trips_and_survives_upsert() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        upsert_session(&conn, &sample("s1", "/tmp/a", "First")).unwrap();
        set_archived(&conn, "s1", true).unwrap();
        let listed = list_by_project(&conn, "/tmp/a").unwrap();
        assert!(listed[0].archived);
        let mut next = sample("s1", "/tmp/a", "Updated");
        next.blocks = json!([
            { "id": "b1", "role": "user", "text": "hello" },
            { "id": "b2", "role": "assistant", "text": "world" }
        ]);
        let summary = upsert_session(&conn, &next).unwrap();
        assert!(summary.archived);
        assert_eq!(summary.title, "Updated");
        set_archived(&conn, "s1", false).unwrap();
        let listed = list_by_project(&conn, "/tmp/a").unwrap();
        assert!(!listed[0].archived);
    }

    #[test]
    fn archiving_stamps_when_the_session_left_the_sidebar() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        upsert_session(&conn, &sample("s1", "/tmp/a", "First")).unwrap();
        let archived_at = || {
            conn.query_row(
                "SELECT archived_at FROM sessions WHERE id = 's1'",
                [],
                |row| row.get::<_, Option<i64>>(0),
            )
            .unwrap()
        };
        assert_eq!(archived_at(), None);
        set_archived(&conn, "s1", true).unwrap();
        let stamped = archived_at().unwrap();
        assert!(stamped > 0);
        upsert_session(&conn, &sample("s1", "/tmp/a", "Updated")).unwrap();
        assert_eq!(archived_at(), Some(stamped));
        set_archived(&conn, "s1", false).unwrap();
        assert_eq!(archived_at(), None);
        set_archived(&conn, "s1", true).unwrap();
        assert!(archived_at().unwrap() >= stamped);
    }

    #[test]
    fn migration_v11_adds_pinned_column() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM schema_migrations WHERE version = 11",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 1);
        let pinned: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('sessions') WHERE name = 'pinned'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(pinned, 1);
    }

    #[test]
    fn pin_round_trips_and_survives_upsert() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        upsert_session(&conn, &sample("s1", "/tmp/a", "First")).unwrap();
        set_pinned(&conn, "s1", true).unwrap();
        let listed = list_by_project(&conn, "/tmp/a").unwrap();
        assert!(listed[0].pinned);
        let mut next = sample("s1", "/tmp/a", "Updated");
        next.blocks = json!([
            { "id": "b1", "role": "user", "text": "hello" },
            { "id": "b2", "role": "assistant", "text": "world" }
        ]);
        let summary = upsert_session(&conn, &next).unwrap();
        assert!(summary.pinned);
        assert_eq!(summary.title, "Updated");
        set_pinned(&conn, "s1", false).unwrap();
        let listed = list_by_project(&conn, "/tmp/a").unwrap();
        assert!(!listed[0].pinned);
    }

    #[test]
    fn get_round_trips_blocks_provider_session_and_account() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let mut session = sample("s1", "/tmp/a", "First");
        session.provider_account_id = Some("account-work".into());
        upsert_session(&conn, &session).unwrap();
        let record = get_session(&conn, "s1").unwrap().unwrap();
        assert_eq!(record.id, "s1");
        assert_eq!(record.provider_session_id.as_deref(), Some("acp-session-1"));
        assert_eq!(record.provider_account_id.as_deref(), Some("account-work"));
        assert_eq!(record.model_settings["thinking"], "high");
        assert_eq!(record.blocks.as_array().unwrap().len(), 1);
        assert_eq!(record.blocks[0]["text"], "hello");
    }

    #[test]
    fn upsert_snapshots_git_branch() {
        let dir = std::env::temp_dir().join(format!(
            "vibegrid-session-git-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let init = std::process::Command::new("git")
            .args(["init"])
            .current_dir(&dir)
            .output();
        let Ok(init) = init else {
            let _ = std::fs::remove_dir_all(&dir);
            return;
        };
        if !init.status.success() {
            let _ = std::fs::remove_dir_all(&dir);
            return;
        }
        let head = std::process::Command::new("git")
            .args(["symbolic-ref", "HEAD", "refs/heads/fix-sidebar"])
            .current_dir(&dir)
            .status();
        if head.map(|status| !status.success()).unwrap_or(true) {
            let _ = std::fs::remove_dir_all(&dir);
            return;
        }
        let origin = std::process::Command::new("git")
            .args([
                "remote",
                "add",
                "origin",
                "https://github.com/acme/widget.git",
            ])
            .current_dir(&dir)
            .status();
        if origin.map(|status| !status.success()).unwrap_or(true) {
            let _ = std::fs::remove_dir_all(&dir);
            return;
        }

        let cwd = dir.to_string_lossy().into_owned();
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let summary = upsert_session(&conn, &sample("s1", &cwd, "First")).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(summary.branch.as_deref(), Some("fix-sidebar"));
        assert_eq!(summary.repo.as_deref(), Some("widget"));
    }

    #[test]
    fn upsert_keeps_session_branch_and_worktree() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let mut session = sample("s1", "/tmp/a", "First");
        session.branch = Some("feat/picker".into());
        session.worktree_cwd = Some("/tmp/a-feat".into());
        let summary = upsert_session(&conn, &session).unwrap();
        assert_eq!(summary.branch.as_deref(), Some("feat/picker"));
        assert_eq!(summary.worktree_cwd.as_deref(), Some("/tmp/a-feat"));
        let record = get_session(&conn, "s1").unwrap().unwrap();
        assert_eq!(record.branch.as_deref(), Some("feat/picker"));
        assert_eq!(record.worktree_cwd.as_deref(), Some("/tmp/a-feat"));
        let listed = list_by_project(&conn, "/tmp/a").unwrap();
        assert_eq!(listed[0].branch.as_deref(), Some("feat/picker"));
        assert_eq!(listed[0].worktree_cwd.as_deref(), Some("/tmp/a-feat"));
    }

    #[test]
    fn rebase_project_moves_saved_sessions_to_the_renamed_path() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        upsert_session(&conn, &sample("moved", "/tmp/old", "Moved")).unwrap();
        upsert_session(&conn, &sample("other", "/tmp/other", "Other")).unwrap();

        rebase_project(&conn, "/tmp/old", "/tmp/new").unwrap();

        assert!(list_by_project(&conn, "/tmp/old").unwrap().is_empty());
        assert_eq!(list_by_project(&conn, "/tmp/new").unwrap()[0].id, "moved");
        assert_eq!(list_by_project(&conn, "/tmp/other").unwrap()[0].id, "other");
    }

    #[test]
    fn migration_v4_creates_in_flight_table() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM schema_migrations WHERE version = 4",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 1);
        let table: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'in_flight_sessions'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(table, 1);
    }

    #[test]
    fn in_flight_set_take_is_ordered_and_destructive() {
        let store = SessionStore::open_in_memory().unwrap();
        let mut conn = store.conn.lock().unwrap();
        replace_in_flight(
            &mut conn,
            &[
                InFlightSession {
                    session_id: "s2".into(),
                    cwd: "/tmp/b".into(),
                },
                InFlightSession {
                    session_id: "s1".into(),
                    cwd: "/tmp/a".into(),
                },
            ],
        )
        .unwrap();
        let first = take_in_flight(&mut conn).unwrap();
        assert_eq!(first.len(), 2);
        assert_eq!(first[0].session_id, "s2");
        assert_eq!(first[0].cwd, "/tmp/b");
        assert_eq!(first[1].session_id, "s1");
        let second = take_in_flight(&mut conn).unwrap();
        assert!(second.is_empty());
    }

    #[test]
    fn in_flight_list_does_not_clear() {
        let store = SessionStore::open_in_memory().unwrap();
        let mut conn = store.conn.lock().unwrap();
        replace_in_flight(
            &mut conn,
            &[InFlightSession {
                session_id: "s1".into(),
                cwd: "/tmp/a".into(),
            }],
        )
        .unwrap();
        let listed = list_in_flight(&conn).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].session_id, "s1");
        let listed_again = list_in_flight(&conn).unwrap();
        assert_eq!(listed_again.len(), 1);
    }

    #[test]
    fn in_flight_replace_clears_previous() {
        let store = SessionStore::open_in_memory().unwrap();
        let mut conn = store.conn.lock().unwrap();
        replace_in_flight(
            &mut conn,
            &[InFlightSession {
                session_id: "old".into(),
                cwd: "/tmp/old".into(),
            }],
        )
        .unwrap();
        replace_in_flight(&mut conn, &[]).unwrap();
        assert!(take_in_flight(&mut conn).unwrap().is_empty());
    }

    #[test]
    fn migration_v5_creates_workspace_snapshot_table() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM schema_migrations WHERE version = 5",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 1);
        let table: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'workspace_snapshot'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(table, 1);
    }

    #[test]
    fn workspace_snapshot_round_trips_and_replaces() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        set_workspace_snapshot(&conn, r#"{"tabs":[{"id":"t1"}]}"#).unwrap();
        let first = get_workspace_snapshot(&conn).unwrap().unwrap();
        assert!(first.contains("t1"));
        set_workspace_snapshot(&conn, r#"{"tabs":[{"id":"t2"}]}"#).unwrap();
        let second = get_workspace_snapshot(&conn).unwrap().unwrap();
        assert!(second.contains("t2"));
        assert!(!second.contains("t1"));
    }

    #[test]
    fn migrate_creates_workspace_tables_when_versions_already_recorded() {
        let path = std::env::temp_dir().join(format!(
            "vibegrid-stale-migrations-{}-{}.db",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(
                "CREATE TABLE schema_migrations (
                   version INTEGER PRIMARY KEY,
                   applied_at INTEGER NOT NULL
                 );
                 CREATE TABLE sessions (
                   id TEXT PRIMARY KEY,
                   cwd TEXT NOT NULL,
                   harness TEXT NOT NULL,
                   model TEXT NOT NULL,
                   model_settings TEXT NOT NULL DEFAULT '{}',
                   runtime_mode TEXT NOT NULL,
                   title TEXT NOT NULL,
                   provider_session_id TEXT,
                   blocks_json TEXT NOT NULL DEFAULT '[]',
                   created_at INTEGER NOT NULL,
                   updated_at INTEGER NOT NULL
                 );
                 INSERT INTO schema_migrations (version, applied_at)
                   VALUES (1, 1), (2, 1), (3, 1), (4, 1), (5, 1);",
            )
            .unwrap();
        }
        let store = SessionStore::open(path.clone()).unwrap();
        let conn = store.conn.lock().unwrap();
        let inflight: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'in_flight_sessions'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let snapshot: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'workspace_snapshot'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        drop(conn);
        drop(store);
        let _ = std::fs::remove_file(&path);
        assert_eq!(inflight, 1);
        assert_eq!(snapshot, 1);
    }

    #[test]
    fn migrate_restores_the_covering_index_when_versions_already_recorded() {
        let path = std::env::temp_dir().join(format!(
            "vibegrid-stale-index-{}-{}.db",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        {
            // A database that claims every version but carries none of the
            // columns or indexes those versions describe.
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(
                "CREATE TABLE schema_migrations (
                   version INTEGER PRIMARY KEY,
                   applied_at INTEGER NOT NULL
                 );
                 CREATE TABLE sessions (
                   id TEXT PRIMARY KEY,
                   cwd TEXT NOT NULL,
                   harness TEXT NOT NULL,
                   model TEXT NOT NULL,
                   model_settings TEXT NOT NULL DEFAULT '{}',
                   runtime_mode TEXT NOT NULL,
                   title TEXT NOT NULL,
                   provider_session_id TEXT,
                   blocks_json TEXT NOT NULL DEFAULT '[]',
                   created_at INTEGER NOT NULL,
                   updated_at INTEGER NOT NULL
                 );
                 INSERT INTO schema_migrations (version, applied_at)
                   VALUES (1, 1), (2, 1), (3, 1), (4, 1), (5, 1), (6, 1), (7, 1),
                          (8, 1), (9, 1), (10, 1), (11, 1), (12, 1), (13, 1),
                          (14, 1), (15, 1), (16, 1), (17, 1), (18, 1);",
            )
            .unwrap();
        }
        let store = SessionStore::open(path.clone()).unwrap();
        let conn = store.conn.lock().unwrap();
        let index: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index'
                   AND name = 'sessions_cwd_cover_idx'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(index, 1);
        upsert_session(&conn, &sample("s1", "/tmp/a", "Restored index")).unwrap();
        let result = search_sessions(
            &conn,
            &SessionSearchOptions {
                query: "Restored".into(),
                cwd: None,
                include_archived: false,
                search_owner: String::new(),
            },
        )
        .expect("unscoped search must not fail when the index was restored");
        assert!(
            result
                .hits
                .iter()
                .any(|hit| hit.session_id == "s1" && hit.kind == "conversation")
        );
        drop(conn);
        drop(store);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn session_search_uses_a_query_only_read_connection() {
        let path = std::env::temp_dir().join(format!(
            "vibegrid-session-read-conn-{}-{}.db",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let store = SessionStore::open(path.clone()).unwrap();
        upsert_session(
            &store.conn.lock().unwrap(),
            &sample("s1", "/tmp/a", "Searchable title"),
        )
        .unwrap();

        let read_conn = store.read_conn.lock().unwrap();
        let conn = read_conn.as_ref().unwrap();
        let result = search_sessions_with_connection(
            conn,
            &SessionSearchOptions {
                query: "Searchable".into(),
                cwd: None,
                include_archived: false,
                search_owner: String::new(),
            },
            None,
        )
        .unwrap();

        assert!(result.hits.iter().any(|hit| hit.session_id == "s1"));
        assert!(
            conn.execute("UPDATE sessions SET title = 'nope' WHERE id = 's1'", [])
                .is_err()
        );
        drop(read_conn);
        drop(store);
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(path.with_extension("db-wal"));
        let _ = std::fs::remove_file(path.with_extension("db-shm"));
    }

    #[test]
    fn oversized_transcript_keeps_title_hit_without_hiding_older_messages() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let mut small = sample("small", "/tmp/a", "Needle title");
        small.blocks = json!([{ "id": "small", "role": "user", "text": "needle" }]);
        upsert_session(&conn, &small).unwrap();
        let mut huge = sample("huge", "/tmp/a", "Needle title");
        huge.blocks = json!([{
            "id": "huge",
            "role": "user",
            "text": "needle ".repeat(1_500_000),
        }]);
        upsert_session(&conn, &huge).unwrap();
        conn.execute("UPDATE sessions SET updated_at = 1 WHERE id = 'small'", [])
            .unwrap();
        conn.execute("UPDATE sessions SET updated_at = 2 WHERE id = 'huge'", [])
            .unwrap();

        let result = search_sessions(
            &conn,
            &SessionSearchOptions {
                query: "needle".into(),
                cwd: None,
                include_archived: false,
                search_owner: String::new(),
            },
        )
        .unwrap();

        assert!(result.truncated);
        assert!(
            result
                .hits
                .iter()
                .any(|hit| hit.session_id == "huge" && hit.kind == "conversation")
        );
        assert!(
            !result
                .hits
                .iter()
                .any(|hit| hit.session_id == "huge" && hit.kind == "message")
        );
        assert!(
            result
                .hits
                .iter()
                .any(|hit| hit.session_id == "small" && hit.kind == "message")
        );
    }

    #[test]
    fn session_search_without_a_cwd_avoids_the_sessions_table() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let sql = format!("EXPLAIN QUERY PLAN {}", search_sessions_sql(false, false));
        let mut statement = conn.prepare(&sql).unwrap();
        let plan: Vec<String> = statement
            .query_map(
                params!["%needle%", MAX_SEARCH_BUFFER_BYTES as i64, 401i64],
                |row| row.get::<_, String>(3),
            )
            .unwrap()
            .map(|row| row.unwrap())
            .collect();
        assert!(
            plan.iter()
                .any(|step| step.contains("USING INDEX sessions_cwd_cover_idx"))
        );
        for step in &plan {
            if step.contains("sessions") {
                assert!(step.contains("USING INDEX"), "table access: {step}");
            }
        }
    }

    #[test]
    fn a_new_session_search_supersedes_the_same_owner() {
        let owner = "session-search-owner-test";
        let first = begin_session_search(owner).unwrap();
        assert!(first.is_current());
        let second = begin_session_search(owner).unwrap();
        assert!(!first.is_current());
        assert!(second.is_current());
        cancel_owned_session_search(owner);
        assert!(!second.is_current());
    }

    #[test]
    fn a_completed_session_search_releases_its_token() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        upsert_session(&conn, &sample("s1", "/tmp/a", "Needle title")).unwrap();
        drop(conn);
        let owner = "completed-session-search-owner";

        let result = search_store(
            &store,
            &SessionSearchOptions {
                query: "Needle".into(),
                cwd: None,
                include_archived: false,
                search_owner: owner.into(),
            },
        )
        .unwrap();

        assert!(
            result
                .hits
                .iter()
                .any(|hit| hit.session_id == "s1" && hit.kind == "conversation")
        );
        assert!(!session_search_token_registered(owner));
    }

    #[test]
    fn a_superseded_session_search_does_not_release_the_newer_token() {
        let owner = "superseded-release-owner";
        let first = begin_session_search(owner).unwrap();
        let second = begin_session_search(owner).unwrap();

        end_session_search(Some(&first));

        assert!(session_search_token_registered(owner));
        assert!(!first.is_current());
        assert!(second.is_current());
        cancel_owned_session_search(owner);
    }

    #[test]
    fn cancelling_one_session_search_does_not_cancel_another() {
        let first = begin_session_search("first-session-owner").unwrap();
        let second = begin_session_search("second-session-owner").unwrap();

        cancel_owned_session_search("first-session-owner");

        assert!(!first.is_current());
        assert!(second.is_current());
    }

    #[test]
    fn a_superseded_session_search_returns_no_hits() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        upsert_session(&conn, &sample("s1", "/tmp/a", "Searchable title")).unwrap();
        let owner = "superseded-session-search-test";
        let stale = begin_session_search(owner).unwrap();
        begin_session_search(owner);
        let options = SessionSearchOptions {
            query: "Searchable".into(),
            cwd: None,
            include_archived: false,
            search_owner: owner.into(),
        };

        let result = search_sessions_with_connection(&conn, &options, Some(&stale)).unwrap();

        assert!(result.hits.is_empty());
        assert!(!result.truncated);
        // The progress handler belongs to the search, not the shared connection.
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM sessions", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 1);
        cancel_owned_session_search(owner);
    }

    #[test]
    fn a_failed_session_search_releases_its_token() {
        let store = SessionStore::open_in_memory().unwrap();
        // Point the read connection at a database with no schema, so the search
        // fails inside SQLite. That error return is the path that used to skip
        // the release, and `SearchView` swallows the rejection.
        *store.read_conn.lock().unwrap() = Some(Connection::open_in_memory().unwrap());
        let owner = "failed-session-search-owner";

        let error = search_store(
            &store,
            &SessionSearchOptions {
                query: "Needle".into(),
                cwd: None,
                include_archived: false,
                search_owner: owner.into(),
            },
        );

        assert!(error.is_err(), "a search with no schema must fail");
        assert!(!session_search_token_registered(owner));
    }

    #[test]
    fn a_test_helper_session_search_releases_its_token() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        upsert_session(&conn, &sample("s1", "/tmp/a", "Needle title")).unwrap();
        let owner = "helper-session-search-owner";

        let result = search_sessions(
            &conn,
            &SessionSearchOptions {
                query: "Needle".into(),
                cwd: None,
                include_archived: false,
                search_owner: owner.into(),
            },
        )
        .unwrap();

        assert!(
            result
                .hits
                .iter()
                .any(|hit| hit.session_id == "s1" && hit.kind == "conversation")
        );
        assert!(!session_search_token_registered(owner));
    }

    #[test]
    fn search_uses_top_level_user_blocks_for_the_materialized_filter() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let mut session = sample("s1", "/tmp/a", "Unrelated title");
        session.blocks = json!([
            { "id": "t1", "role": "tool", "text": "wrapper", "tool": {
                "preview": { "output": "nested role: user needle" }
            } }
        ]);
        upsert_session(&conn, &session).unwrap();

        let result = search_sessions(
            &conn,
            &SessionSearchOptions {
                query: "needle".into(),
                cwd: None,
                include_archived: false,
                search_owner: String::new(),
            },
        )
        .unwrap();

        assert!(result.hits.is_empty());
    }

    #[test]
    fn search_finds_title_and_message_hits() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let mut session = sample("s1", "/tmp/a", "Fix sidebar search");
        session.blocks = json!([
            { "id": "u1", "role": "user", "text": "Please search the sidebar filter chips" },
            { "id": "a1", "role": "assistant", "text": "I will look through the explorer next." }
        ]);
        upsert_session(&conn, &session).unwrap();
        upsert_session(&conn, &sample("s2", "/tmp/b", "Unrelated title")).unwrap();

        let result = search_sessions(
            &conn,
            &SessionSearchOptions {
                query: "sidebar".into(),
                cwd: None,
                include_archived: false,
                search_owner: String::new(),
            },
        )
        .unwrap();
        let kinds: Vec<_> = result
            .hits
            .iter()
            .map(|hit| {
                (
                    hit.kind.as_str(),
                    hit.session_id.as_str(),
                    hit.block_id.as_deref(),
                )
            })
            .collect();
        assert!(kinds.contains(&("conversation", "s1", None)));
        assert!(kinds.contains(&("message", "s1", Some("u1"))));
        assert!(!result.hits.iter().any(|hit| hit.session_id == "s2"));
    }

    #[test]
    fn search_skips_inbox_ask_sessions_when_scoped_and_unscoped() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        upsert_session(&conn, &sample("ask", "/tmp/a", "Needle ask")).unwrap();
        upsert_session(&conn, &sample("chat", "/tmp/a", "Needle chat")).unwrap();
        conn.execute("UPDATE sessions SET inbox_ask = '{}' WHERE id = 'ask'", [])
            .unwrap();

        for cwd in [None, Some("/tmp/a".to_string())] {
            let result = search_sessions(
                &conn,
                &SessionSearchOptions {
                    query: "Needle".into(),
                    cwd,
                    include_archived: false,
                    search_owner: String::new(),
                },
            )
            .unwrap();
            assert!(result.hits.iter().all(|hit| hit.session_id == "chat"));
        }
    }

    #[test]
    fn search_respects_cwd_and_skips_archived() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        upsert_session(&conn, &sample("s1", "/tmp/a", "Search project a")).unwrap();
        upsert_session(&conn, &sample("s2", "/tmp/b", "Search project b")).unwrap();
        set_archived(&conn, "s1", true).unwrap();

        let scoped = search_sessions(
            &conn,
            &SessionSearchOptions {
                query: "Search project".into(),
                cwd: Some("/tmp/a".into()),
                include_archived: false,
                search_owner: String::new(),
            },
        )
        .unwrap();
        assert!(scoped.hits.is_empty());

        let with_archived = search_sessions(
            &conn,
            &SessionSearchOptions {
                query: "Search project".into(),
                cwd: Some("/tmp/a".into()),
                include_archived: true,
                search_owner: String::new(),
            },
        )
        .unwrap();
        assert!(
            with_archived
                .hits
                .iter()
                .any(|hit| hit.session_id == "s1" && hit.kind == "conversation")
        );

        let other = search_sessions(
            &conn,
            &SessionSearchOptions {
                query: "Search project".into(),
                cwd: Some("/tmp/b".into()),
                include_archived: false,
                search_owner: String::new(),
            },
        )
        .unwrap();
        assert!(other.hits.iter().any(|hit| hit.session_id == "s2"));
    }

    #[test]
    fn search_empty_query_is_empty() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        upsert_session(&conn, &sample("s1", "/tmp/a", "Anything")).unwrap();
        let result = search_sessions(
            &conn,
            &SessionSearchOptions {
                query: "   ".into(),
                cwd: None,
                include_archived: false,
                search_owner: String::new(),
            },
        )
        .unwrap();
        assert!(result.hits.is_empty());
        assert!(!result.truncated);
    }
}

#[cfg(test)]
mod provider_import_tests {
    use super::*;
    use vibegrid_app::provider_import::ImportSession;

    fn imported(provider: &str, id: &str) -> ImportSession {
        ImportSession {
            provider: provider.into(),
            provider_id: id.into(),
            title: "Imported conversation".into(),
            cwd: "/tmp/project".into(),
            created_at: 1_700_000_000_000,
            updated_at: 1_700_000_500_000,
            archived: false,
        }
    }

    fn blocks() -> Value {
        json!([{ "id": "b1", "role": "user", "text": "hello" }])
    }

    #[test]
    fn import_creates_a_desktop_session_bound_to_the_provider_conversation() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let session = imported("claude", "11111111-2222-3333-4444-555555555555");
        let (id, already) = import_provider_session(&conn, &session, blocks()).unwrap();
        assert!(!already);
        let (harness, provider_id, archived, created, updated, has_user): (
            String,
            Option<String>,
            i64,
            i64,
            i64,
            i64,
        ) = conn
            .query_row(
                "SELECT harness, provider_session_id, archived, created_at, updated_at, has_user_message FROM sessions WHERE id = ?1",
                params![id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?)),
            )
            .unwrap();
        assert_eq!(harness, "claude");
        assert_eq!(
            provider_id.as_deref(),
            Some("11111111-2222-3333-4444-555555555555")
        );
        assert_eq!(archived, 0);
        assert_eq!(created, 1_700_000_000_000);
        assert_eq!(updated, 1_700_000_500_000);
        assert_eq!(has_user, 1);
    }

    #[test]
    fn import_preserves_the_archived_flag() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let mut session = imported("codex", "thread-archived");
        session.archived = true;
        let (id, _) = import_provider_session(&conn, &session, blocks()).unwrap();
        let archived: i64 = conn
            .query_row(
                "SELECT archived FROM sessions WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(archived, 1);
    }

    #[test]
    fn second_import_returns_the_existing_session_without_duplicating() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        let session = imported("claude", "11111111-2222-3333-4444-555555555555");
        let (first, already_first) = import_provider_session(&conn, &session, blocks()).unwrap();
        let (second, already_second) = import_provider_session(&conn, &session, blocks()).unwrap();
        assert!(!already_first);
        assert!(already_second);
        assert_eq!(first, second);
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM sessions", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 1);
    }

    #[test]
    fn imported_provider_ids_lists_only_that_providers_conversations() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.conn.lock().unwrap();
        import_provider_session(&conn, &imported("claude", "claude-thread"), blocks()).unwrap();
        import_provider_session(&conn, &imported("codex", "codex-thread"), blocks()).unwrap();
        let claude = imported_provider_ids(&conn, "claude").unwrap();
        assert!(claude.contains("claude-thread"));
        assert!(!claude.contains("codex-thread"));
        assert!(
            imported_session_id(&conn, "codex", "codex-thread")
                .unwrap()
                .is_some()
        );
        assert_eq!(
            imported_session_id(&conn, "claude", "missing").unwrap(),
            None
        );
    }
}

/// Drop a deleted chat's own folder. Best effort: a chat that never had one, or
/// a folder the OS will not remove, must not fail the delete the user asked for.
fn chat_workspace_cleanup(app: &tauri::AppHandle, session_id: &str) {
    let Ok(data) = tauri::Manager::path(app).app_data_dir() else {
        return;
    };
    if let Err(error) = vibegrid_app::chat_workspace::remove_chat_workspace(&data, session_id) {
        eprintln!("Chat workspace cleanup will need a retry: {error}");
    }
}
