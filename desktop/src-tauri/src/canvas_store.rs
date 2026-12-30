use std::collections::{BTreeMap, HashSet};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use vibegrid_app::canvas::model::{
    validate_folder, validate_id, validate_title, validate_work, CanvasAsset, CanvasAssetFont,
    CanvasChatLink, CanvasCommentThread, CanvasFolder, CanvasPage, CanvasPageDivider, CanvasWork,
    CanvasWorkCover, DesignFrame, MAX_TITLE_CHARS, MAX_TURN_HISTORY, MAX_WORK_BYTES,
};

use crate::session_store::now_millis;

pub const KIND_WORK: &str = "work";
pub const KIND_FOLDER: &str = "folder";

#[allow(dead_code)]
pub const MAX_TURN_HISTORY_BYTES: i64 = 6 * 1024 * 1024;
pub const DEFAULT_LIST_LIMIT: usize = 100;
pub const MAX_LIST_LIMIT: usize = 500;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CanvasStoreError {
    pub code: String,
    pub message: String,
}

impl CanvasStoreError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self {
            code: code.to_string(),
            message: message.into(),
        }
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new("not_found", message)
    }

    pub fn conflict(message: impl Into<String>) -> Self {
        Self::new("conflict", message)
    }

    pub fn invalid(message: impl Into<String>) -> Self {
        Self::new("invalid", message)
    }

    pub fn limit(message: impl Into<String>) -> Self {
        Self::new("limit", message)
    }

    pub fn archived(message: impl Into<String>) -> Self {
        Self::new("archived", message)
    }

    pub fn unavailable(message: impl Into<String>) -> Self {
        Self::new("unavailable", message)
    }
}

impl std::fmt::Display for CanvasStoreError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "{}", self.message)
    }
}

impl std::error::Error for CanvasStoreError {}

impl From<rusqlite::Error> for CanvasStoreError {
    fn from(error: rusqlite::Error) -> Self {
        Self::unavailable(error.to_string())
    }
}

impl From<serde_json::Error> for CanvasStoreError {
    fn from(error: serde_json::Error) -> Self {
        Self::invalid(format!("Could not encode canvas document: {error}"))
    }
}

fn invalid_model(error: String) -> CanvasStoreError {
    CanvasStoreError::invalid(error)
}

pub fn ensure_canvas_tables(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS canvas_works (
           id TEXT PRIMARY KEY,
           kind TEXT NOT NULL,
           title TEXT NOT NULL,
           folder_id TEXT,
           project_id TEXT,
           archived_at INTEGER,
           doc_json TEXT NOT NULL,
           revision INTEGER NOT NULL DEFAULT 0,
           created_at INTEGER NOT NULL,
           updated_at INTEGER NOT NULL
         );
         CREATE TABLE IF NOT EXISTS canvas_studio_records (
           work_id TEXT NOT NULL REFERENCES canvas_works(id) ON DELETE CASCADE,
           record_key TEXT PRIMARY KEY,
           payload TEXT NOT NULL
         );
         CREATE INDEX IF NOT EXISTS canvas_studio_work ON canvas_studio_records(work_id);
         CREATE INDEX IF NOT EXISTS canvas_works_folder ON canvas_works(folder_id);
         CREATE INDEX IF NOT EXISTS canvas_works_updated ON canvas_works(updated_at);

         CREATE TABLE IF NOT EXISTS canvas_asset_blobs (
           sha256 TEXT PRIMARY KEY,
           bytes BLOB NOT NULL
         );

         CREATE TABLE IF NOT EXISTS canvas_assets (
           work_id TEXT NOT NULL,
           id TEXT NOT NULL,
           sha256 TEXT NOT NULL,
           mime_type TEXT NOT NULL,
           name TEXT,
           width INTEGER,
           height INTEGER,
           font_family TEXT,
           font_weight INTEGER,
           font_style TEXT,
           size_bytes INTEGER NOT NULL,
           PRIMARY KEY (work_id, id)
         );

         CREATE TABLE IF NOT EXISTS canvas_turn_history (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           thread_id TEXT NOT NULL,
           turn_id TEXT NOT NULL,
           work_id TEXT NOT NULL,
           page_id TEXT NOT NULL,
           snapshot_json TEXT NOT NULL,
           restorable INTEGER NOT NULL DEFAULT 1,
           created_at INTEGER NOT NULL,
           restored_at INTEGER
         );
         CREATE INDEX IF NOT EXISTS canvas_turn_history_thread
           ON canvas_turn_history(thread_id, created_at);

         CREATE TABLE IF NOT EXISTS canvas_frame_shots (
           work_id TEXT NOT NULL,
           page_id TEXT NOT NULL,
           frame_id TEXT NOT NULL,
           revision INTEGER NOT NULL,
           sha256 TEXT NOT NULL,
           width INTEGER NOT NULL,
           height INTEGER NOT NULL,
           data_base64 TEXT NOT NULL,
           created_at INTEGER NOT NULL,
           PRIMARY KEY (work_id, frame_id, revision)
         );
         CREATE INDEX IF NOT EXISTS canvas_frame_shots_frame
           ON canvas_frame_shots(work_id, frame_id, revision);",
    )
}

pub fn transact<T>(
    conn: &Connection,
    f: impl FnOnce(&Connection) -> Result<T, CanvasStoreError>,
) -> Result<T, CanvasStoreError> {
    let tx = conn.unchecked_transaction()?;
    let result = f(&tx)?;
    tx.commit()?;
    Ok(result)
}

pub fn next_updated_at(now: i64, previous: i64) -> i64 {
    now.max(previous.saturating_add(1))
}

#[derive(Clone, Debug)]
pub struct EntryRow {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub folder_id: Option<String>,
    pub project_id: Option<String>,
    pub archived_at: Option<i64>,
    pub doc_json: String,
    pub revision: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

fn row_to_entry(row: &rusqlite::Row<'_>) -> rusqlite::Result<EntryRow> {
    Ok(EntryRow {
        id: row.get(0)?,
        kind: row.get(1)?,
        title: row.get(2)?,
        folder_id: row.get(3)?,
        project_id: row.get(4)?,
        archived_at: row.get(5)?,
        doc_json: row.get(6)?,
        revision: row.get(7)?,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
    })
}

const ENTRY_COLUMNS: &str =
    "id, kind, title, folder_id, project_id, archived_at, doc_json, revision, created_at, updated_at";

pub fn load_entry(conn: &Connection, id: &str) -> Result<Option<EntryRow>, CanvasStoreError> {
    let sql = format!("SELECT {ENTRY_COLUMNS} FROM canvas_works WHERE id = ?1");
    Ok(conn.query_row(&sql, params![id], row_to_entry).optional()?)
}

pub fn load_all_entries(conn: &Connection) -> Result<Vec<EntryRow>, CanvasStoreError> {
    let sql = format!("SELECT {ENTRY_COLUMNS} FROM canvas_works ORDER BY updated_at DESC, id");
    let mut statement = conn.prepare(&sql)?;
    let rows = statement.query_map([], row_to_entry)?;
    let mut entries = Vec::new();
    for row in rows {
        entries.push(row?);
    }
    Ok(entries)
}

pub fn load_entry_required(conn: &Connection, id: &str) -> Result<EntryRow, CanvasStoreError> {
    load_entry(conn, id)?
        .ok_or_else(|| CanvasStoreError::not_found(format!("Canvas {id} not found")))
}

pub fn archived_state(conn: &Connection, row: &EntryRow) -> Result<bool, CanvasStoreError> {
    if row.archived_at.is_some() {
        return Ok(true);
    }
    let mut seen: HashSet<String> = HashSet::new();
    let mut parent = row.folder_id.clone();
    while let Some(folder_id) = parent {
        if !seen.insert(folder_id.clone()) {
            break;
        }
        let Some(folder) = load_entry(conn, &folder_id)? else {
            break;
        };
        if folder.kind != KIND_FOLDER {
            break;
        }
        if folder.archived_at.is_some() {
            return Ok(true);
        }
        parent = folder.folder_id;
    }
    Ok(false)
}

pub fn require_writable(conn: &Connection, row: &EntryRow) -> Result<(), CanvasStoreError> {
    if archived_state(conn, row)? {
        let label = if row.kind == KIND_FOLDER {
            "Folder"
        } else {
            "Canvas"
        };
        return Err(CanvasStoreError::archived(format!(
            "{label} {} is archived and read-only",
            row.id
        )));
    }
    Ok(())
}

pub fn decode_work(row: &EntryRow) -> Result<CanvasWork, CanvasStoreError> {
    if row.kind != KIND_WORK {
        return Err(CanvasStoreError::not_found(format!(
            "Canvas {} not found",
            row.id
        )));
    }
    let work: CanvasWork = serde_json::from_str(&row.doc_json)
        .map_err(|error| CanvasStoreError::invalid(format!("Stored canvas is corrupt: {error}")))?;
    validate_work(&work).map_err(invalid_model)?;
    Ok(work)
}

pub fn decode_work_unchecked(row: &EntryRow) -> Result<CanvasWork, CanvasStoreError> {
    serde_json::from_str(&row.doc_json)
        .map_err(|error| CanvasStoreError::invalid(format!("Stored canvas is corrupt: {error}")))
}

pub fn decode_folder(row: &EntryRow) -> Result<CanvasFolder, CanvasStoreError> {
    if row.kind != KIND_FOLDER {
        return Err(CanvasStoreError::not_found(format!(
            "Folder {} not found",
            row.id
        )));
    }
    let folder: CanvasFolder = serde_json::from_str(&row.doc_json)
        .map_err(|error| CanvasStoreError::invalid(format!("Stored folder is corrupt: {error}")))?;
    validate_folder(&folder).map_err(invalid_model)?;
    Ok(folder)
}

pub fn folder_doc_json(folder: &CanvasFolder) -> Result<String, CanvasStoreError> {
    let mut value = serde_json::to_value(folder)?;
    if let Some(object) = value.as_object_mut() {
        object.insert("kind".into(), Value::String(KIND_FOLDER.into()));
    }
    Ok(serde_json::to_string(&value)?)
}

pub fn folder_value(folder: &CanvasFolder) -> Value {
    let mut value = serde_json::to_value(folder).unwrap_or(Value::Null);
    if let Some(object) = value.as_object_mut() {
        object.insert("kind".into(), Value::String(KIND_FOLDER.into()));
    }
    value
}

#[derive(Debug)]
pub struct LoadedWork {
    pub work: CanvasWork,
    pub row: EntryRow,
    #[allow(dead_code)]
    pub read_only: bool,
}

#[derive(Debug)]
#[allow(dead_code)]
pub struct LoadedFolder {
    pub folder: CanvasFolder,
    pub row: EntryRow,
    pub read_only: bool,
}

pub fn load_work(conn: &Connection, id: &str) -> Result<LoadedWork, CanvasStoreError> {
    let row = load_entry_required(conn, id)?;
    if row.kind != KIND_WORK {
        return Err(CanvasStoreError::not_found(format!(
            "Canvas {id} not found"
        )));
    }
    let work = decode_work(&row)?;
    let read_only = archived_state(conn, &row)?;
    Ok(LoadedWork {
        work,
        row,
        read_only,
    })
}

#[allow(dead_code)]
pub fn load_folder(conn: &Connection, id: &str) -> Result<LoadedFolder, CanvasStoreError> {
    let row = load_entry_required(conn, id)?;
    if row.kind != KIND_FOLDER {
        return Err(CanvasStoreError::not_found(format!(
            "Folder {id} not found"
        )));
    }
    let folder = decode_folder(&row)?;
    let read_only = archived_state(conn, &row)?;
    Ok(LoadedFolder {
        folder,
        row,
        read_only,
    })
}

#[allow(clippy::too_many_arguments)]
fn insert_entry(
    conn: &Connection,
    id: &str,
    kind: &str,
    title: &str,
    folder_id: Option<&str>,
    project_id: Option<&str>,
    archived_at: Option<i64>,
    doc_json: &str,
    revision: i64,
    created_at: i64,
    updated_at: i64,
) -> Result<(), CanvasStoreError> {
    conn.execute(
        "INSERT INTO canvas_works
           (id, kind, title, folder_id, project_id, archived_at, doc_json, revision, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        params![
            id,
            kind,
            title,
            folder_id,
            project_id,
            archived_at,
            doc_json,
            revision,
            created_at,
            updated_at
        ],
    )?;
    Ok(())
}

fn validate_folder_parent(
    conn: &Connection,
    folder_id: Option<&str>,
    moving_id: Option<&str>,
) -> Result<(), CanvasStoreError> {
    let Some(parent_id) = folder_id else {
        return Ok(());
    };
    if moving_id == Some(parent_id) {
        return Err(CanvasStoreError::invalid(
            "A folder cannot be its own parent",
        ));
    }
    let parent = load_entry(conn, parent_id)?
        .ok_or_else(|| CanvasStoreError::not_found(format!("Folder {parent_id} not found")))?;
    if parent.kind != KIND_FOLDER {
        return Err(CanvasStoreError::invalid(format!(
            "{parent_id} is not a folder"
        )));
    }
    if let Some(moving_id) = moving_id {
        let mut seen: HashSet<String> = HashSet::new();
        let mut cursor = Some(parent_id.to_string());
        while let Some(id) = cursor {
            if id == moving_id {
                return Err(CanvasStoreError::invalid(
                    "A folder cannot be moved inside itself",
                ));
            }
            if !seen.insert(id.clone()) {
                break;
            }
            cursor = load_entry(conn, &id)?.and_then(|entry| entry.folder_id);
        }
    }
    if archived_state(conn, &parent)? {
        return Err(CanvasStoreError::archived(format!(
            "Folder {parent_id} is archived and read-only"
        )));
    }
    Ok(())
}

fn work_definition_eq(a: &CanvasWork, b: &CanvasWork) -> bool {
    let mut a = a.clone();
    let mut b = b.clone();
    a.created_at = 0;
    a.updated_at = 0;
    b.created_at = 0;
    b.updated_at = 0;
    a == b
}

fn folder_definition_eq(a: &CanvasFolder, b: &CanvasFolder) -> bool {
    a.id == b.id && a.title.trim() == b.title.trim() && a.folder_id == b.folder_id
}

#[derive(Debug)]
pub struct CreatedWork {
    pub work: CanvasWork,
    pub revision: i64,
    #[allow(dead_code)]
    pub created: bool,
}

pub fn create_work(conn: &Connection, work: CanvasWork) -> Result<CreatedWork, CanvasStoreError> {
    transact(conn, |tx| {
        if let Some(existing) = load_entry(tx, &work.id)? {
            if existing.kind != KIND_WORK {
                return Err(CanvasStoreError::conflict(format!(
                    "{} already exists and is not a canvas",
                    work.id
                )));
            }
            let stored = decode_work(&existing)?;
            if work_definition_eq(&stored, &work) {
                return Ok(CreatedWork {
                    work: stored,
                    revision: existing.revision,
                    created: false,
                });
            }
            return Err(CanvasStoreError::conflict(format!(
                "Canvas {} already exists with different content",
                work.id
            )));
        }
        if let Some(folder_id) = &work.folder_id {
            validate_folder_parent(tx, Some(folder_id), None)?;
        }
        let now = now_millis();
        let mut candidate = work;
        candidate.version = vibegrid_app::canvas::model::DOCUMENT_VERSION;
        candidate.created_at = now;
        candidate.updated_at = now;
        candidate.archived_at = None;
        validate_work(&candidate).map_err(invalid_model)?;
        let doc_json = serde_json::to_string(&candidate)?;
        insert_entry(
            tx,
            &candidate.id,
            KIND_WORK,
            &candidate.title,
            candidate.folder_id.as_deref(),
            candidate.project_id.as_deref(),
            None,
            &doc_json,
            1,
            now,
            now,
        )?;
        sync_work_assets(tx, &candidate.id, &candidate.assets)?;
        Ok(CreatedWork {
            work: candidate,
            revision: 1,
            created: true,
        })
    })
}

#[derive(Debug)]
pub struct CreatedFolder {
    pub folder: CanvasFolder,
    pub revision: i64,
    #[allow(dead_code)]
    pub created: bool,
}

pub fn create_folder(
    conn: &Connection,
    folder: CanvasFolder,
) -> Result<CreatedFolder, CanvasStoreError> {
    transact(conn, |tx| {
        if let Some(existing) = load_entry(tx, &folder.id)? {
            if existing.kind != KIND_FOLDER {
                return Err(CanvasStoreError::conflict(format!(
                    "{} already exists and is not a folder",
                    folder.id
                )));
            }
            let stored = decode_folder(&existing)?;
            if folder_definition_eq(&stored, &folder) {
                return Ok(CreatedFolder {
                    folder: stored,
                    revision: existing.revision,
                    created: false,
                });
            }
            return Err(CanvasStoreError::conflict(format!(
                "Folder {} already exists with different content",
                folder.id
            )));
        }
        validate_folder_parent(tx, folder.folder_id.as_deref(), Some(&folder.id))?;
        let now = now_millis();
        let mut candidate = folder;
        candidate.title = candidate.title.trim().to_string();
        candidate.created_at = now;
        candidate.updated_at = now;
        candidate.archived_at = None;
        validate_folder(&candidate).map_err(invalid_model)?;
        let doc_json = folder_doc_json(&candidate)?;
        insert_entry(
            tx,
            &candidate.id,
            KIND_FOLDER,
            &candidate.title,
            candidate.folder_id.as_deref(),
            None,
            None,
            &doc_json,
            1,
            now,
            now,
        )?;
        Ok(CreatedFolder {
            folder: candidate,
            revision: 1,
            created: true,
        })
    })
}

#[derive(Debug)]
pub struct SavedWork {
    pub work: CanvasWork,
    pub revision: i64,
    pub previous_updated_at: i64,
    pub updated_at: i64,
}

pub fn persist_work(
    conn: &Connection,
    row: &EntryRow,
    work: &CanvasWork,
) -> Result<SavedWork, CanvasStoreError> {
    if row.kind != KIND_WORK {
        return Err(CanvasStoreError::invalid(format!(
            "{} is not a canvas work",
            row.id
        )));
    }
    if work.id != row.id {
        return Err(CanvasStoreError::invalid(
            "Canvas ID cannot be changed by an update",
        ));
    }
    let mut saved = work.clone();
    saved.created_at = row.created_at;
    saved.updated_at = next_updated_at(now_millis(), row.updated_at);
    validate_work(&saved).map_err(invalid_model)?;
    let doc_json = serde_json::to_string(&saved)?;
    let revision = row.revision + 1;
    conn.execute(
        "UPDATE canvas_works
         SET title = ?2, folder_id = ?3, project_id = ?4, archived_at = ?5,
             doc_json = ?6, revision = ?7, updated_at = ?8
         WHERE id = ?1",
        params![
            saved.id,
            saved.title,
            saved.folder_id,
            saved.project_id,
            saved.archived_at,
            doc_json,
            revision,
            saved.updated_at
        ],
    )?;
    sync_work_assets(conn, &saved.id, &saved.assets)?;
    let updated_at = saved.updated_at;
    Ok(SavedWork {
        work: saved,
        revision,
        previous_updated_at: row.updated_at,
        updated_at,
    })
}

#[derive(Debug)]
pub struct SavedFolder {
    pub folder: CanvasFolder,
    pub revision: i64,
    pub previous_updated_at: i64,
    pub updated_at: i64,
}

pub fn persist_folder(
    conn: &Connection,
    row: &EntryRow,
    folder: &CanvasFolder,
) -> Result<SavedFolder, CanvasStoreError> {
    if row.kind != KIND_FOLDER {
        return Err(CanvasStoreError::invalid(format!(
            "{} is not a folder",
            row.id
        )));
    }
    if folder.id != row.id {
        return Err(CanvasStoreError::invalid(
            "Folder ID cannot be changed by an update",
        ));
    }
    let mut saved = folder.clone();
    saved.title = saved.title.trim().to_string();
    saved.created_at = row.created_at;
    saved.updated_at = next_updated_at(now_millis(), row.updated_at);
    validate_folder(&saved).map_err(invalid_model)?;
    let doc_json = folder_doc_json(&saved)?;
    let revision = row.revision + 1;
    conn.execute(
        "UPDATE canvas_works
         SET title = ?2, folder_id = ?3, archived_at = ?4,
             doc_json = ?5, revision = ?6, updated_at = ?7
         WHERE id = ?1",
        params![
            saved.id,
            saved.title,
            saved.folder_id,
            saved.archived_at,
            doc_json,
            revision,
            saved.updated_at
        ],
    )?;
    let updated_at = saved.updated_at;
    Ok(SavedFolder {
        folder: saved,
        revision,
        previous_updated_at: row.updated_at,
        updated_at,
    })
}

#[derive(Clone, Debug, Default)]
pub struct EntryUpdate {
    pub title: Option<String>,
    pub folder_id: Option<Option<String>>,
    pub project_id: Option<Option<String>>,
    pub archived: Option<bool>,
    pub cover: Option<Option<CanvasWorkCover>>,
}

#[derive(Debug)]
pub enum EntryDoc {
    Work(CanvasWork),
    Folder(CanvasFolder),
}

#[derive(Debug)]
pub struct EntryUpdateResult {
    pub doc: EntryDoc,
    pub revision: i64,
    pub read_only: bool,
    pub changed: bool,
    pub previous_updated_at: i64,
    pub updated_at: i64,
}

fn only_restore_requested(update: &EntryUpdate) -> bool {
    update.archived == Some(false)
        && update.title.is_none()
        && update.folder_id.is_none()
        && update.project_id.is_none()
        && update.cover.is_none()
}

pub fn update_entry(
    conn: &Connection,
    id: &str,
    update: EntryUpdate,
) -> Result<EntryUpdateResult, CanvasStoreError> {
    transact(conn, |tx| {
        let row = load_entry_required(tx, id)?;
        match row.kind.as_str() {
            KIND_WORK => {
                let work = decode_work(&row)?;
                let read_only = archived_state(tx, &row)?;
                if read_only {
                    let can_restore = row.archived_at.is_some() && only_restore_requested(&update);
                    if !can_restore {
                        if only_restore_requested(&update) && row.archived_at.is_none() {
                            return Err(CanvasStoreError::archived(format!(
                                "Canvas {id} is inside an archived folder; restore the folder first"
                            )));
                        }
                        return Err(CanvasStoreError::archived(format!(
                            "Canvas {id} is archived and read-only"
                        )));
                    }
                }
                let mut candidate = work.clone();
                let mut changed = false;
                if let Some(title) = &update.title {
                    let trimmed = title.trim();
                    validate_title(trimmed, "Canvas title").map_err(invalid_model)?;
                    if candidate.title != trimmed {
                        candidate.title = trimmed.to_string();
                        changed = true;
                    }
                }
                if let Some(folder_id) = &update.folder_id {
                    let next = folder_id.clone();
                    if candidate.folder_id != next {
                        if let Some(target) = &next {
                            validate_folder_parent(tx, Some(target), None)?;
                        }
                        candidate.folder_id = next;
                        changed = true;
                    }
                }
                if let Some(project_id) = &update.project_id {
                    let next = project_id.clone().map(|value| value.trim().to_string());
                    if let Some(value) = &next {
                        if value.is_empty() || value.len() > 256 {
                            return Err(CanvasStoreError::invalid("Project ID is invalid"));
                        }
                    }
                    if candidate.project_id != next {
                        candidate.project_id = next;
                        changed = true;
                    }
                }
                if let Some(cover) = &update.cover {
                    if candidate.cover != *cover {
                        candidate.cover = cover.clone();
                        changed = true;
                    }
                }
                if let Some(archived) = update.archived {
                    let next = if archived {
                        candidate.archived_at.or_else(|| Some(now_millis()))
                    } else {
                        None
                    };
                    if candidate.archived_at != next {
                        candidate.archived_at = next;
                        changed = true;
                    }
                }
                if !changed {
                    return Ok(EntryUpdateResult {
                        doc: EntryDoc::Work(candidate),
                        revision: row.revision,
                        read_only,
                        changed: false,
                        previous_updated_at: row.updated_at,
                        updated_at: row.updated_at,
                    });
                }
                let saved = persist_work(tx, &row, &candidate)?;
                let read_only = archived_state(tx, &load_entry_required(tx, id)?)?;
                Ok(EntryUpdateResult {
                    doc: EntryDoc::Work(saved.work),
                    revision: saved.revision,
                    read_only,
                    changed: true,
                    previous_updated_at: saved.previous_updated_at,
                    updated_at: saved.updated_at,
                })
            }
            KIND_FOLDER => {
                if update.project_id.is_some() || update.cover.is_some() {
                    return Err(CanvasStoreError::invalid(
                        "Folders do not have a project or cover",
                    ));
                }
                let folder = decode_folder(&row)?;
                let read_only = archived_state(tx, &row)?;
                if read_only {
                    let can_restore = row.archived_at.is_some() && only_restore_requested(&update);
                    if !can_restore {
                        if only_restore_requested(&update) && row.archived_at.is_none() {
                            return Err(CanvasStoreError::archived(format!(
                                "Folder {id} is inside an archived folder; restore the parent first"
                            )));
                        }
                        return Err(CanvasStoreError::archived(format!(
                            "Folder {id} is archived and read-only"
                        )));
                    }
                }
                let mut candidate = folder.clone();
                let mut changed = false;
                if let Some(title) = &update.title {
                    let trimmed = title.trim();
                    validate_title(trimmed, "Folder title").map_err(invalid_model)?;
                    if candidate.title != trimmed {
                        candidate.title = trimmed.to_string();
                        changed = true;
                    }
                }
                if let Some(parent) = &update.folder_id {
                    let next = parent.clone();
                    if candidate.folder_id != next {
                        validate_folder_parent(tx, next.as_deref(), Some(&folder.id))?;
                        candidate.folder_id = next;
                        changed = true;
                    }
                }
                if let Some(archived) = update.archived {
                    let next = if archived {
                        candidate.archived_at.or_else(|| Some(now_millis()))
                    } else {
                        None
                    };
                    if candidate.archived_at != next {
                        candidate.archived_at = next;
                        changed = true;
                    }
                }
                if !changed {
                    return Ok(EntryUpdateResult {
                        doc: EntryDoc::Folder(candidate),
                        revision: row.revision,
                        read_only,
                        changed: false,
                        previous_updated_at: row.updated_at,
                        updated_at: row.updated_at,
                    });
                }
                let saved = persist_folder(tx, &row, &candidate)?;
                let read_only = archived_state(tx, &load_entry_required(tx, id)?)?;
                Ok(EntryUpdateResult {
                    doc: EntryDoc::Folder(saved.folder),
                    revision: saved.revision,
                    read_only,
                    changed: true,
                    previous_updated_at: saved.previous_updated_at,
                    updated_at: saved.updated_at,
                })
            }
            _ => Err(CanvasStoreError::not_found(format!(
                "Canvas {id} not found"
            ))),
        }
    })
}

pub(crate) fn studio_record(
    conn: &Connection,
    key: String,
    value: Option<String>,
) -> Result<Option<String>, String> {
    let (kind, scope) = key.split_once(':').ok_or("Missing record type")?;
    if !matches!(kind, "versions" | "history" | "studio") {
        return Err("Unknown canvas record".into());
    }
    let (work, _) = scope.split_once('/').ok_or("Missing page")?;

    if let Some(data) = value {
        if data.len() > 64 * 1024 * 1024 {
            return Err("Canvas history is too large".into());
        }
        let changed = conn
            .execute(
                "INSERT INTO canvas_studio_records(work_id,record_key,payload)
                 SELECT id,?2,?3 FROM canvas_works WHERE id=?1
                 ON CONFLICT(record_key) DO UPDATE SET payload=excluded.payload",
                params![work, key, data],
            )
            .map_err(|e| e.to_string())?;
        if changed == 0 {
            return Err("Canvas no longer exists".into());
        }
        return Ok(None);
    }
    conn.query_row(
        "SELECT payload FROM canvas_studio_records WHERE record_key=?1",
        [&key],
        |row| row.get(0),
    )
    .optional()
    .map_err(|e| e.to_string())
}

pub fn delete_entry(conn: &Connection, id: &str) -> Result<bool, CanvasStoreError> {
    transact(conn, |tx| {
        let Some(row) = load_entry(tx, id)? else {
            return Ok(false);
        };
        if row.kind == KIND_FOLDER {
            let has_children: i64 = tx.query_row(
                "SELECT COUNT(*) FROM canvas_works WHERE folder_id = ?1",
                params![id],
                |row| row.get(0),
            )?;
            if has_children > 0 {
                return Err(CanvasStoreError::conflict(format!(
                    "Folder {id} still holds items"
                )));
            }
        } else {
            tx.execute("DELETE FROM canvas_assets WHERE work_id = ?1", params![id])?;
            tx.execute(
                "DELETE FROM canvas_studio_records WHERE work_id = ?1",
                params![id],
            )?;
            delete_frame_shots_for_work(tx, id)?;
        }
        tx.execute("DELETE FROM canvas_works WHERE id = ?1", params![id])?;
        Ok(true)
    })
}

fn copy_title(title: &str, suffix: &str) -> String {
    let base = format!("{title} ({suffix})");
    if base.chars().count() <= MAX_TITLE_CHARS {
        return base;
    }
    let keep = MAX_TITLE_CHARS.saturating_sub(suffix.chars().count() + 3);
    let mut truncated: String = title.chars().take(keep).collect();
    truncated = truncated.trim_end().to_string();
    format!("{truncated} ({suffix})")
}

fn fresh_id(prefix: &str) -> String {
    let raw = uuid::Uuid::new_v4().simple().to_string();
    format!("{prefix}{}", &raw[..20])
}

struct DuplicateIds {
    pages: BTreeMap<String, String>,
    frames: BTreeMap<String, String>,
}

impl DuplicateIds {
    fn remap_frame(&self, value: &mut serde_json::Value) {
        if let Some(next) = value.as_str().and_then(|id| self.frames.get(id)) {
            *value = next.clone().into();
        }
    }

    fn remap_keys(&self, value: &mut serde_json::Value) {
        let Some(map) = value.as_object_mut() else {
            return;
        };
        *map = std::mem::take(map)
            .into_iter()
            .map(|(key, entry)| {
                let (frame, rest) = key.split_at(key.find('/').unwrap_or(key.len()));
                match self.frames.get(frame) {
                    Some(next) => (format!("{next}{rest}"), entry),
                    None => (key, entry),
                }
            })
            .collect();
    }

    fn remap_studio(&self, data: &mut serde_json::Value) {
        for (list, fields) in [
            ("links", ["from", "to"]),
            ("instances", ["source", "target"]),
        ] {
            for item in data
                .get_mut(list)
                .and_then(|value| value.as_array_mut())
                .into_iter()
                .flatten()
            {
                for field in fields {
                    if let Some(id) = item.get_mut(field) {
                        self.remap_frame(id);
                    }
                }
            }
        }
        for id in data
            .get_mut("masters")
            .and_then(|value| value.as_array_mut())
            .into_iter()
            .flatten()
        {
            self.remap_frame(id);
        }
        for binding in data
            .get_mut("bindings")
            .and_then(|value| value.as_object_mut())
            .into_iter()
            .flat_map(|map| map.values_mut())
        {
            if let Some(id) = binding.get_mut("source") {
                self.remap_frame(id);
            }
        }
        for field in ["bindings", "sections", "mapping"] {
            if let Some(map) = data.get_mut(field) {
                self.remap_keys(map);
            }
        }
    }
}

fn copy_studio_records(
    conn: &Connection,
    source_id: &str,
    target_id: &str,
    ids: &DuplicateIds,
) -> Result<(), CanvasStoreError> {
    let records = {
        let mut statement = conn
            .prepare("SELECT record_key, payload FROM canvas_studio_records WHERE work_id = ?1")?;
        let rows = statement.query_map(params![source_id], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    for (key, payload) in records {
        let Some((kind, scope)) = key.split_once(':') else {
            continue;
        };
        let Some((_, path)) = scope.split_once('/') else {
            continue;
        };
        if kind == "history" {
            continue;
        }
        let (page, suffix) = path.split_at(path.find('/').unwrap_or(path.len()));
        let (path, payload) = if page.starts_with('@') {
            (path.to_string(), payload)
        } else {
            let Some(page) = ids.pages.get(page) else {
                continue;
            };
            let Ok(mut data) = serde_json::from_str::<serde_json::Value>(&payload) else {
                continue;
            };
            if kind == "versions" {
                for version in data.as_array_mut().into_iter().flatten() {
                    if let Some(id) = version.pointer_mut("/frame/id") {
                        ids.remap_frame(id);
                    }
                }
            } else if suffix.is_empty() {
                ids.remap_studio(&mut data);
            } else if let Some(id) = data.get_mut("id") {
                ids.remap_frame(id);
            }
            (format!("{page}{suffix}"), serde_json::to_string(&data)?)
        };
        conn.execute(
            "INSERT INTO canvas_studio_records(work_id, record_key, payload) VALUES (?1, ?2, ?3)",
            params![target_id, format!("{kind}:{target_id}/{path}"), payload],
        )?;
    }
    Ok(())
}

fn duplicate_work_doc(
    source: &CanvasWork,
    new_id: &str,
    title: String,
    now: i64,
) -> (CanvasWork, DuplicateIds) {
    let mut page_map: BTreeMap<String, String> = BTreeMap::new();
    let mut frame_map: BTreeMap<String, String> = BTreeMap::new();
    for page in &source.pages {
        let new_page_id = fresh_id("p");
        page_map.insert(page.id.clone(), new_page_id);
        for frame in &page.frames {
            frame_map.insert(frame.id.clone(), fresh_id("f"));
        }
    }
    let pages: Vec<CanvasPage> = source
        .pages
        .iter()
        .map(|page| {
            let new_page_id = page_map
                .get(&page.id)
                .cloned()
                .unwrap_or_else(|| fresh_id("p"));
            let frames: Vec<DesignFrame> = page
                .frames
                .iter()
                .map(|frame| {
                    let mut copy = frame.clone();
                    copy.id = frame_map
                        .get(&frame.id)
                        .cloned()
                        .unwrap_or_else(|| fresh_id("f"));
                    copy.last_layer_edit = None;
                    copy
                })
                .collect();
            let frame_ids: HashSet<&str> =
                page.frames.iter().map(|frame| frame.id.as_str()).collect();
            let comments: Vec<CanvasCommentThread> = page
                .comments
                .iter()
                .filter(|thread| frame_ids.contains(thread.frame_id.as_str()))
                .map(|thread| {
                    let mut copy = thread.clone();
                    copy.id = fresh_id("c");
                    copy.frame_id = frame_map
                        .get(&thread.frame_id)
                        .cloned()
                        .unwrap_or_else(|| thread.frame_id.clone());
                    for message in &mut copy.messages {
                        message.id = fresh_id("m");
                    }
                    copy.read_at = None;
                    copy
                })
                .collect();
            CanvasPage {
                id: new_page_id,
                title: page.title.clone(),
                viewport: page.viewport.clone(),
                frames,
                comments,
                export_settings: page.export_settings.clone(),
                color: page.color.clone(),
                icon: page.icon.clone(),
            }
        })
        .collect();
    let chats: Vec<CanvasChatLink> = source
        .chats
        .iter()
        .filter_map(|chat| {
            page_map.get(&chat.page_id).map(|page_id| CanvasChatLink {
                thread_id: chat.thread_id.clone(),
                page_id: page_id.clone(),
                used_at: chat.used_at,
            })
        })
        .collect();
    let cover = source.cover.as_ref().and_then(|cover| {
        let page_id = page_map.get(&cover.page_id)?.clone();
        let frame_id = frame_map.get(&cover.frame_id)?.clone();
        Some(CanvasWorkCover { page_id, frame_id })
    });
    let assets = source.assets.clone();
    let dividers: Vec<CanvasPageDivider> = source
        .dividers
        .iter()
        .map(|divider| CanvasPageDivider {
            id: fresh_id("d"),
            before_page_id: divider
                .before_page_id
                .as_ref()
                .and_then(|page_id| page_map.get(page_id).cloned()),
        })
        .collect();
    let work = CanvasWork {
        version: source.version,
        kind: source.kind,
        id: new_id.to_string(),
        title,
        folder_id: source.folder_id.clone(),
        project_id: source.project_id.clone(),
        archived_at: None,
        created_at: now,
        updated_at: now,
        pages,
        dividers,
        chats,
        assets,
        cover,
        variables: source.variables.clone(),
    };
    let ids = DuplicateIds {
        pages: page_map,
        frames: frame_map,
    };
    (work, ids)
}

#[derive(Debug)]
pub struct DuplicateResult {
    pub kind: String,
    pub work: Option<CanvasWork>,
    pub folder: Option<CanvasFolder>,
    pub id_map: BTreeMap<String, String>,
    pub revision: i64,
}

pub fn duplicate_entry(
    conn: &Connection,
    id: &str,
    new_id: &str,
    new_title: Option<String>,
) -> Result<DuplicateResult, CanvasStoreError> {
    validate_id(new_id, "New canvas ID").map_err(invalid_model)?;
    transact(conn, |tx| {
        let source = load_entry_required(tx, id)?;
        if load_entry(tx, new_id)?.is_some() {
            return Err(CanvasStoreError::conflict(format!(
                "Canvas {new_id} already exists"
            )));
        }
        let now = now_millis();
        match source.kind.as_str() {
            KIND_WORK => {
                let work = decode_work(&source)?;
                let title = match &new_title {
                    Some(title) => {
                        validate_title(title, "Canvas title").map_err(invalid_model)?;
                        title.trim().to_string()
                    }
                    None => copy_title(&work.title, "copy"),
                };
                let (copy, ids) = duplicate_work_doc(&work, new_id, title, now);
                validate_work(&copy).map_err(invalid_model)?;
                let doc_json = serde_json::to_string(&copy)?;
                insert_entry(
                    tx,
                    &copy.id,
                    KIND_WORK,
                    &copy.title,
                    copy.folder_id.as_deref(),
                    copy.project_id.as_deref(),
                    None,
                    &doc_json,
                    1,
                    now,
                    now,
                )?;
                sync_work_assets(tx, &copy.id, &copy.assets)?;
                copy_studio_records(tx, id, &copy.id, &ids)?;
                let mut id_map = BTreeMap::new();
                id_map.insert(id.to_string(), new_id.to_string());
                Ok(DuplicateResult {
                    kind: KIND_WORK.to_string(),
                    work: Some(copy),
                    folder: None,
                    id_map,
                    revision: 1,
                })
            }
            KIND_FOLDER => {
                let folder = decode_folder(&source)?;
                let title = match &new_title {
                    Some(title) => {
                        validate_title(title, "Folder title").map_err(invalid_model)?;
                        title.trim().to_string()
                    }
                    None => copy_title(&folder.title, "copy"),
                };
                validate_folder_parent(tx, folder.folder_id.as_deref(), None)?;
                let mut id_map: BTreeMap<String, String> = BTreeMap::new();
                id_map.insert(folder.id.clone(), new_id.to_string());
                let root = CanvasFolder {
                    id: new_id.to_string(),
                    title,
                    folder_id: folder.folder_id.clone(),
                    archived_at: None,
                    created_at: now,
                    updated_at: now,
                };
                validate_folder(&root).map_err(invalid_model)?;
                insert_entry(
                    tx,
                    &root.id,
                    KIND_FOLDER,
                    &root.title,
                    root.folder_id.as_deref(),
                    None,
                    None,
                    &folder_doc_json(&root)?,
                    1,
                    now,
                    now,
                )?;
                let mut pending = vec![(folder.id.clone(), new_id.to_string())];
                while let Some((source_folder_id, target_folder_id)) = pending.pop() {
                    let children = {
                        let mut statement = tx.prepare(&format!(
                            "SELECT {ENTRY_COLUMNS} FROM canvas_works WHERE folder_id = ?1 ORDER BY created_at, id"
                        ))?;
                        let rows = statement.query_map(params![source_folder_id], row_to_entry)?;
                        let mut entries = Vec::new();
                        for row in rows {
                            entries.push(row?);
                        }
                        entries
                    };
                    for child in children {
                        let child_new_id = fresh_id("c");
                        id_map.insert(child.id.clone(), child_new_id.clone());
                        if child.kind == KIND_FOLDER {
                            let mut copy = decode_folder(&child)?;
                            copy.id = child_new_id.clone();
                            copy.folder_id = Some(target_folder_id.clone());
                            copy.archived_at = None;
                            copy.created_at = now;
                            copy.updated_at = now;
                            validate_folder(&copy).map_err(invalid_model)?;
                            insert_entry(
                                tx,
                                &copy.id,
                                KIND_FOLDER,
                                &copy.title,
                                copy.folder_id.as_deref(),
                                None,
                                None,
                                &folder_doc_json(&copy)?,
                                1,
                                now,
                                now,
                            )?;
                            pending.push((child.id.clone(), child_new_id));
                        } else {
                            let work = decode_work(&child)?;
                            let (mut copy, ids) =
                                duplicate_work_doc(&work, &child_new_id, work.title.clone(), now);
                            copy.folder_id = Some(target_folder_id.clone());
                            validate_work(&copy).map_err(invalid_model)?;
                            let doc_json = serde_json::to_string(&copy)?;
                            insert_entry(
                                tx,
                                &copy.id,
                                KIND_WORK,
                                &copy.title,
                                copy.folder_id.as_deref(),
                                copy.project_id.as_deref(),
                                None,
                                &doc_json,
                                1,
                                now,
                                now,
                            )?;
                            sync_work_assets(tx, &copy.id, &copy.assets)?;
                            copy_studio_records(tx, &child.id, &copy.id, &ids)?;
                        }
                    }
                }
                Ok(DuplicateResult {
                    kind: KIND_FOLDER.to_string(),
                    work: None,
                    folder: Some(root),
                    id_map,
                    revision: 1,
                })
            }
            _ => Err(CanvasStoreError::not_found(format!(
                "Canvas {id} not found"
            ))),
        }
    })
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(bytes);
    let mut output = String::with_capacity(64);
    for byte in digest {
        output.push_str(&format!("{byte:02x}"));
    }
    output
}

pub fn store_asset_blob(
    conn: &Connection,
    sha256: &str,
    bytes: &[u8],
) -> Result<bool, CanvasStoreError> {
    let inserted = conn.execute(
        "INSERT OR IGNORE INTO canvas_asset_blobs (sha256, bytes) VALUES (?1, ?2)",
        params![sha256, bytes],
    )?;
    Ok(inserted > 0)
}

pub fn has_asset_blob(conn: &Connection, sha256: &str) -> Result<bool, CanvasStoreError> {
    let count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM canvas_asset_blobs WHERE sha256 = ?1",
        params![sha256],
        |row| row.get(0),
    )?;
    Ok(count > 0)
}

fn insert_asset_row(
    conn: &Connection,
    work_id: &str,
    asset: &CanvasAsset,
) -> Result<(), CanvasStoreError> {
    conn.execute(
        "INSERT INTO canvas_assets
           (work_id, id, sha256, mime_type, name, width, height, font_family, font_weight, font_style, size_bytes)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
         ON CONFLICT(work_id, id) DO UPDATE SET
           sha256 = excluded.sha256,
           mime_type = excluded.mime_type,
           name = excluded.name,
           width = excluded.width,
           height = excluded.height,
           font_family = excluded.font_family,
           font_weight = excluded.font_weight,
           font_style = excluded.font_style,
           size_bytes = excluded.size_bytes",
        params![
            work_id,
            asset.id,
            asset.sha256,
            asset.mime_type,
            asset.name,
            asset.width,
            asset.height,
            asset.font.as_ref().map(|font| font.family.as_str()),
            asset.font.as_ref().map(|font| font.weight),
            asset.font.as_ref().map(|font| font.style.as_str()),
            asset.size_bytes as i64,
        ],
    )?;
    Ok(())
}

pub fn sync_work_assets(
    conn: &Connection,
    work_id: &str,
    assets: &[CanvasAsset],
) -> Result<(), CanvasStoreError> {
    let mut statement = conn.prepare("SELECT id FROM canvas_assets WHERE work_id = ?1")?;
    let existing: Vec<String> = statement
        .query_map(params![work_id], |row| row.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let keep: HashSet<&str> = assets.iter().map(|asset| asset.id.as_str()).collect();
    for id in existing {
        if !keep.contains(id.as_str()) {
            conn.execute(
                "DELETE FROM canvas_assets WHERE work_id = ?1 AND id = ?2",
                params![work_id, id],
            )?;
        }
    }
    for asset in assets {
        insert_asset_row(conn, work_id, asset)?;
    }
    Ok(())
}

pub struct StoredAsset {
    pub asset: CanvasAsset,
    pub bytes: Vec<u8>,
}

fn asset_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<CanvasAsset> {
    let font_family: Option<String> = row.get(7)?;
    let font_weight: Option<u32> = row.get(8)?;
    let font_style: Option<String> = row.get(9)?;
    let font = match (font_family, font_weight, font_style) {
        (Some(family), Some(weight), Some(style)) => Some(CanvasAssetFont {
            family,
            weight,
            style,
        }),
        _ => None,
    };
    Ok(CanvasAsset {
        id: row.get(1)?,
        sha256: row.get(2)?,
        mime_type: row.get(3)?,
        name: row.get(4)?,
        width: row.get(5)?,
        height: row.get(6)?,
        font,
        size_bytes: row.get::<_, i64>(10)? as u64,
    })
}

const ASSET_COLUMNS: &str =
    "a.work_id, a.id, a.sha256, a.mime_type, a.name, a.width, a.height, a.font_family, a.font_weight, a.font_style, a.size_bytes";

pub fn load_work_asset(
    conn: &Connection,
    work_id: &str,
    asset_id: &str,
) -> Result<Option<StoredAsset>, CanvasStoreError> {
    let sql = format!(
        "SELECT {ASSET_COLUMNS}, b.bytes
         FROM canvas_assets a
         JOIN canvas_asset_blobs b ON b.sha256 = a.sha256
         WHERE a.work_id = ?1 AND a.id = ?2"
    );
    let found = conn
        .query_row(&sql, params![work_id, asset_id], |row| {
            let asset = asset_from_row(row)?;
            let bytes: Vec<u8> = row.get(11)?;
            Ok(StoredAsset { asset, bytes })
        })
        .optional()?;
    Ok(found)
}

pub fn load_asset_any(
    conn: &Connection,
    asset_id: &str,
) -> Result<Option<(String, String, Vec<u8>)>, CanvasStoreError> {
    let found = conn
        .query_row(
            "SELECT a.mime_type, a.sha256, b.bytes
             FROM canvas_assets a
             JOIN canvas_asset_blobs b ON b.sha256 = a.sha256
             WHERE a.id = ?1
             LIMIT 1",
            params![asset_id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, Vec<u8>>(2)?,
                ))
            },
        )
        .optional()?;
    Ok(found)
}

#[allow(dead_code)]
pub fn list_asset_metadata(
    conn: &Connection,
    work_id: &str,
) -> Result<Vec<CanvasAsset>, CanvasStoreError> {
    let sql =
        format!("SELECT {ASSET_COLUMNS} FROM canvas_assets a WHERE a.work_id = ?1 ORDER BY a.id");
    let mut statement = conn.prepare(&sql)?;
    let rows = statement.query_map(params![work_id], asset_from_row)?;
    let mut assets = Vec::new();
    for row in rows {
        assets.push(row?);
    }
    Ok(assets)
}

pub fn prune_orphan_blobs(conn: &Connection) -> Result<usize, CanvasStoreError> {
    let removed = conn.execute(
        "DELETE FROM canvas_asset_blobs
         WHERE NOT EXISTS (SELECT 1 FROM canvas_assets a WHERE a.sha256 = canvas_asset_blobs.sha256)",
        [],
    )?;
    Ok(removed)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnHistoryCard {
    pub id: i64,
    pub thread_id: String,
    pub turn_id: String,
    pub work_id: String,
    pub page_id: String,
    pub restorable: bool,
    pub created_at: i64,
    pub restored_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub visual: Option<TurnVisual>,
}

pub struct TurnHistoryEntry {
    pub card: TurnHistoryCard,
    pub snapshot_json: String,
}

fn turn_card_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<TurnHistoryCard> {
    Ok(TurnHistoryCard {
        id: row.get(0)?,
        thread_id: row.get(1)?,
        turn_id: row.get(2)?,
        work_id: row.get(3)?,
        page_id: row.get(4)?,
        restorable: row.get::<_, i64>(5)? != 0,
        created_at: row.get(6)?,
        restored_at: row.get(7)?,
        visual: None,
    })
}

#[allow(dead_code)]
pub fn insert_turn_history(
    conn: &Connection,
    thread_id: &str,
    turn_id: &str,
    work_id: &str,
    page_id: &str,
    snapshot_json: &str,
    restorable: bool,
) -> Result<i64, CanvasStoreError> {
    transact(conn, |tx| {
        if snapshot_json.len() as i64 > MAX_WORK_BYTES as i64 {
            return Err(CanvasStoreError::limit(
                "Turn snapshot exceeds the canvas storage limit",
            ));
        }
        let created_at = now_millis();
        tx.execute(
            "INSERT INTO canvas_turn_history
               (thread_id, turn_id, work_id, page_id, snapshot_json, restorable, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                thread_id,
                turn_id,
                work_id,
                page_id,
                snapshot_json,
                if restorable { 1 } else { 0 },
                created_at
            ],
        )?;
        let id = tx.last_insert_rowid();
        let mut statement = tx.prepare(
            "SELECT id, LENGTH(snapshot_json) FROM canvas_turn_history
             WHERE thread_id = ?1 ORDER BY created_at DESC, id DESC",
        )?;
        let rows: Vec<(i64, i64)> = statement
            .query_map(params![thread_id], |row| {
                Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        drop(statement);
        let mut total_bytes: i64 = 0;
        let mut stale: Vec<i64> = Vec::new();
        for (index, (entry_id, bytes)) in rows.into_iter().enumerate() {
            total_bytes = total_bytes.saturating_add(bytes);
            if index >= MAX_TURN_HISTORY || (index > 0 && total_bytes > MAX_TURN_HISTORY_BYTES) {
                stale.push(entry_id);
            }
        }
        for entry_id in stale {
            tx.execute(
                "DELETE FROM canvas_turn_history WHERE id = ?1",
                params![entry_id],
            )?;
        }
        Ok(id)
    })
}

pub fn list_turn_history(
    conn: &Connection,
    thread_id: Option<&str>,
    work_id: Option<&str>,
    limit: Option<usize>,
) -> Result<Vec<TurnHistoryCard>, CanvasStoreError> {
    let limit = limit.unwrap_or(100).clamp(1, 200) as i64;
    let mut cards = Vec::new();
    match (thread_id, work_id) {
        (Some(thread), Some(work)) => {
            let mut statement = conn.prepare(
                "SELECT id, thread_id, turn_id, work_id, page_id, restorable, created_at, restored_at
                 FROM canvas_turn_history WHERE thread_id = ?1 AND work_id = ?2
                 ORDER BY created_at DESC, id DESC LIMIT ?3",
            )?;
            let rows = statement.query_map(params![thread, work, limit], turn_card_from_row)?;
            for row in rows {
                cards.push(row?);
            }
        }
        (Some(thread), None) => {
            let mut statement = conn.prepare(
                "SELECT id, thread_id, turn_id, work_id, page_id, restorable, created_at, restored_at
                 FROM canvas_turn_history WHERE thread_id = ?1
                 ORDER BY created_at DESC, id DESC LIMIT ?2",
            )?;
            let rows = statement.query_map(params![thread, limit], turn_card_from_row)?;
            for row in rows {
                cards.push(row?);
            }
        }
        (None, Some(work)) => {
            let mut statement = conn.prepare(
                "SELECT id, thread_id, turn_id, work_id, page_id, restorable, created_at, restored_at
                 FROM canvas_turn_history WHERE work_id = ?1
                 ORDER BY created_at DESC, id DESC LIMIT ?2",
            )?;
            let rows = statement.query_map(params![work, limit], turn_card_from_row)?;
            for row in rows {
                cards.push(row?);
            }
        }
        (None, None) => {
            let mut statement = conn.prepare(
                "SELECT id, thread_id, turn_id, work_id, page_id, restorable, created_at, restored_at
                 FROM canvas_turn_history ORDER BY created_at DESC, id DESC LIMIT ?1",
            )?;
            let rows = statement.query_map(params![limit], turn_card_from_row)?;
            for row in rows {
                cards.push(row?);
            }
        }
    }
    attach_turn_visuals(conn, &mut cards)?;
    Ok(cards)
}

pub const MAX_FRAME_SHOTS_PER_FRAME: usize = 8;
pub const MAX_FRAME_SHOT_BYTES: usize = 2 * 1024 * 1024;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameShot {
    pub work_id: String,
    pub page_id: String,
    pub frame_id: String,
    pub revision: u64,
    pub sha256: String,
    pub width: u32,
    pub height: u32,
    pub data_base64: String,
    pub created_at: i64,
}

impl FrameShot {
    pub fn data_url(&self) -> String {
        format!("data:image/png;base64,{}", self.data_base64)
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnVisualFrame {
    pub frame_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub before_revision: Option<u64>,
    pub after_revision: u64,
    pub changed: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnVisual {
    pub changed: bool,
    pub frames: Vec<TurnVisualFrame>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnVisualImage {
    pub revision: u64,
    pub sha256: String,
    pub width: u32,
    pub height: u32,
    pub data_url: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnVisualFrameDetail {
    pub frame_id: String,
    pub changed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub before: Option<TurnVisualImage>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after: Option<TurnVisualImage>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasTurnVisual {
    pub history_id: i64,
    pub work_id: String,
    pub page_id: String,
    pub changed: bool,
    pub frames: Vec<TurnVisualFrameDetail>,
}

fn frame_shot_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<FrameShot> {
    Ok(FrameShot {
        work_id: row.get(0)?,
        page_id: row.get(1)?,
        frame_id: row.get(2)?,
        revision: row.get::<_, i64>(3)? as u64,
        sha256: row.get(4)?,
        width: row.get::<_, i64>(5)? as u32,
        height: row.get::<_, i64>(6)? as u32,
        data_base64: row.get(7)?,
        created_at: row.get(8)?,
    })
}

pub fn insert_frame_shot(conn: &Connection, shot: &FrameShot) -> Result<(), CanvasStoreError> {
    validate_id(&shot.work_id, "Work ID").map_err(invalid_model)?;
    validate_id(&shot.page_id, "Page ID").map_err(invalid_model)?;
    validate_id(&shot.frame_id, "Frame ID").map_err(invalid_model)?;
    if shot.revision == 0 {
        return Err(CanvasStoreError::invalid(
            "Frame shot revision must be positive",
        ));
    }
    if shot.width == 0 || shot.height == 0 || shot.width > 16_384 || shot.height > 16_384 {
        return Err(CanvasStoreError::invalid(
            "Frame shot dimensions are invalid",
        ));
    }
    if shot.data_base64.is_empty() {
        return Err(CanvasStoreError::invalid("Frame shot data is empty"));
    }
    if shot.data_base64.len() > MAX_FRAME_SHOT_BYTES {
        return Err(CanvasStoreError::limit(format!(
            "Frame shot exceeds {MAX_FRAME_SHOT_BYTES} bytes"
        )));
    }
    if shot.sha256.len() != 64
        || !shot
            .sha256
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    {
        return Err(CanvasStoreError::invalid(
            "Frame shot has an invalid SHA-256",
        ));
    }
    transact(conn, |tx| {
        tx.execute(
            "INSERT OR REPLACE INTO canvas_frame_shots
               (work_id, page_id, frame_id, revision, sha256, width, height, data_base64, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                shot.work_id,
                shot.page_id,
                shot.frame_id,
                shot.revision as i64,
                shot.sha256,
                shot.width as i64,
                shot.height as i64,
                shot.data_base64,
                shot.created_at
            ],
        )?;
        let mut statement = tx.prepare(
            "SELECT revision FROM canvas_frame_shots
             WHERE work_id = ?1 AND frame_id = ?2 ORDER BY revision DESC",
        )?;
        let revisions: Vec<i64> = statement
            .query_map(params![shot.work_id, shot.frame_id], |row| row.get(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        drop(statement);
        for revision in revisions.into_iter().skip(MAX_FRAME_SHOTS_PER_FRAME) {
            tx.execute(
                "DELETE FROM canvas_frame_shots
                 WHERE work_id = ?1 AND frame_id = ?2 AND revision = ?3",
                params![shot.work_id, shot.frame_id, revision],
            )?;
        }
        Ok(())
    })
}

fn query_frame_shot(
    conn: &Connection,
    work_id: &str,
    frame_id: &str,
    clause: &str,
    revision: u64,
) -> Result<Option<FrameShot>, CanvasStoreError> {
    let sql = format!(
        "SELECT work_id, page_id, frame_id, revision, sha256, width, height, data_base64, created_at
         FROM canvas_frame_shots WHERE work_id = ?1 AND frame_id = ?2 AND revision {clause}
         ORDER BY revision DESC LIMIT 1"
    );
    let found = conn
        .query_row(
            &sql,
            params![work_id, frame_id, revision as i64],
            frame_shot_from_row,
        )
        .optional()?;
    Ok(found)
}

pub fn frame_shot_before(
    conn: &Connection,
    work_id: &str,
    frame_id: &str,
    revision: u64,
) -> Result<Option<FrameShot>, CanvasStoreError> {
    query_frame_shot(conn, work_id, frame_id, "<= ?3", revision)
}

pub fn frame_shot_after(
    conn: &Connection,
    work_id: &str,
    frame_id: &str,
    revision: u64,
) -> Result<Option<FrameShot>, CanvasStoreError> {
    query_frame_shot(conn, work_id, frame_id, "> ?3", revision)
}

pub fn delete_frame_shots_for_work(
    conn: &Connection,
    work_id: &str,
) -> Result<(), CanvasStoreError> {
    conn.execute(
        "DELETE FROM canvas_frame_shots WHERE work_id = ?1",
        params![work_id],
    )?;
    Ok(())
}

fn snapshot_frame_revisions(snapshot_json: &str, page_id: &str) -> Vec<(String, u64)> {
    let Ok(work) = serde_json::from_str::<vibegrid_app::canvas::model::CanvasWork>(snapshot_json)
    else {
        return Vec::new();
    };
    work.pages
        .iter()
        .find(|page| page.id == page_id)
        .map(|page| {
            page.frames
                .iter()
                .map(|frame| (frame.id.clone(), frame.revision))
                .collect()
        })
        .unwrap_or_default()
}

pub fn compute_turn_visual(
    conn: &Connection,
    work_id: &str,
    frames: &[(String, u64)],
) -> Result<Option<TurnVisual>, CanvasStoreError> {
    let mut entries = Vec::new();
    for (frame_id, snapshot_revision) in frames {
        let Some(after) = frame_shot_after(conn, work_id, frame_id, *snapshot_revision)? else {
            continue;
        };
        let before = frame_shot_before(conn, work_id, frame_id, *snapshot_revision)?;
        let changed = match &before {
            Some(before) => before.sha256 != after.sha256,
            None => true,
        };
        entries.push(TurnVisualFrame {
            frame_id: frame_id.clone(),
            before_revision: before.map(|shot| shot.revision),
            after_revision: after.revision,
            changed,
        });
    }
    if entries.is_empty() {
        return Ok(None);
    }
    Ok(Some(TurnVisual {
        changed: entries.iter().any(|entry| entry.changed),
        frames: entries,
    }))
}

fn attach_turn_visuals(
    conn: &Connection,
    cards: &mut [TurnHistoryCard],
) -> Result<(), CanvasStoreError> {
    for card in cards {
        let snapshot: Option<String> = conn
            .query_row(
                "SELECT snapshot_json FROM canvas_turn_history WHERE id = ?1",
                params![card.id],
                |row| row.get(0),
            )
            .optional()?;
        let Some(snapshot) = snapshot else {
            continue;
        };
        let frames = snapshot_frame_revisions(&snapshot, &card.page_id);
        card.visual = compute_turn_visual(conn, &card.work_id, &frames)?;
    }
    Ok(())
}

pub fn turn_visual_detail(
    conn: &Connection,
    history_id: i64,
) -> Result<CanvasTurnVisual, CanvasStoreError> {
    let entry = load_turn_history_entry(conn, history_id)?.ok_or_else(|| {
        CanvasStoreError::not_found(format!("Turn history {history_id} not found"))
    })?;
    let frames = snapshot_frame_revisions(&entry.snapshot_json, &entry.card.page_id);
    let mut details = Vec::new();
    for (frame_id, snapshot_revision) in frames {
        let after = frame_shot_after(conn, &entry.card.work_id, &frame_id, snapshot_revision)?;
        let before = frame_shot_before(conn, &entry.card.work_id, &frame_id, snapshot_revision)?;
        if after.is_none() && before.is_none() {
            continue;
        }
        let changed = match (&before, &after) {
            (Some(before), Some(after)) => before.sha256 != after.sha256,
            (None, Some(_)) => true,
            _ => false,
        };
        details.push(TurnVisualFrameDetail {
            frame_id,
            changed,
            before: before.map(|shot| TurnVisualImage {
                revision: shot.revision,
                sha256: shot.sha256.clone(),
                width: shot.width,
                height: shot.height,
                data_url: shot.data_url(),
            }),
            after: after.map(|shot| TurnVisualImage {
                revision: shot.revision,
                sha256: shot.sha256.clone(),
                width: shot.width,
                height: shot.height,
                data_url: shot.data_url(),
            }),
        });
    }
    Ok(CanvasTurnVisual {
        history_id,
        work_id: entry.card.work_id,
        page_id: entry.card.page_id,
        changed: details.iter().any(|frame| frame.changed),
        frames: details,
    })
}

pub fn load_turn_history_entry(
    conn: &Connection,
    id: i64,
) -> Result<Option<TurnHistoryEntry>, CanvasStoreError> {
    let found = conn
        .query_row(
            "SELECT id, thread_id, turn_id, work_id, page_id, restorable, created_at, restored_at, snapshot_json
             FROM canvas_turn_history WHERE id = ?1",
            params![id],
            |row| {
                Ok(TurnHistoryEntry {
                    card: turn_card_from_row(row)?,
                    snapshot_json: row.get(8)?,
                })
            },
        )
        .optional()?;
    Ok(found)
}

pub fn find_turn_history(
    conn: &Connection,
    thread_id: &str,
    turn_id: &str,
) -> Result<Option<TurnHistoryEntry>, CanvasStoreError> {
    let found = conn
        .query_row(
            "SELECT id, thread_id, turn_id, work_id, page_id, restorable, created_at, restored_at, snapshot_json
             FROM canvas_turn_history WHERE thread_id = ?1 AND turn_id = ?2
             ORDER BY created_at DESC, id DESC LIMIT 1",
            params![thread_id, turn_id],
            |row| {
                Ok(TurnHistoryEntry {
                    card: turn_card_from_row(row)?,
                    snapshot_json: row.get(8)?,
                })
            },
        )
        .optional()?;
    Ok(found)
}

pub fn mark_turn_restored(
    conn: &Connection,
    id: i64,
    restored_at: i64,
) -> Result<(), CanvasStoreError> {
    conn.execute(
        "UPDATE canvas_turn_history SET restored_at = ?2 WHERE id = ?1",
        params![id, restored_at],
    )?;
    Ok(())
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CanvasListFilter {
    pub project_id: Option<String>,
    pub folder_id: Option<String>,
    pub thread_id: Option<String>,
    pub search: Option<String>,
    pub archived: Option<bool>,
    pub ids: Vec<String>,
    pub limit: Option<usize>,
    pub offset: Option<usize>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasWorkSummary {
    pub id: String,
    pub title: String,
    pub folder_id: Option<String>,
    pub project_id: Option<String>,
    pub archived_at: Option<i64>,
    pub archived: bool,
    pub created_at: i64,
    pub updated_at: i64,
    pub revision: i64,
    pub page_count: usize,
    pub frame_count: usize,
    pub cover: Option<CanvasWorkCover>,
    pub cover_frame: Option<DesignFrame>,
    pub chat_thread_ids: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasFolderSummary {
    pub kind: &'static str,
    pub id: String,
    pub title: String,
    pub folder_id: Option<String>,
    pub archived_at: Option<i64>,
    pub archived: bool,
    pub created_at: i64,
    pub updated_at: i64,
    pub revision: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasListResult {
    pub works: Vec<CanvasWorkSummary>,
    pub folders: Vec<CanvasFolderSummary>,
    pub total: usize,
    pub unavailable_ids: Vec<String>,
}

fn cover_frame_for(work: &CanvasWork) -> (Option<CanvasWorkCover>, Option<DesignFrame>) {
    if let Some(cover) = &work.cover {
        if let Some(page) = work.pages.iter().find(|page| page.id == cover.page_id) {
            if let Some(frame) = page.frames.iter().find(|frame| frame.id == cover.frame_id) {
                return (Some(cover.clone()), Some(frame.clone()));
            }
        }
    }
    let frame = work
        .pages
        .first()
        .and_then(|page| page.frames.first())
        .map(|frame| {
            (
                CanvasWorkCover {
                    page_id: work.pages[0].id.clone(),
                    frame_id: frame.id.clone(),
                },
                frame.clone(),
            )
        });
    match frame {
        Some((cover, frame)) => (Some(cover), Some(frame)),
        None => (None, None),
    }
}

pub fn list_entries(
    conn: &Connection,
    filter: &CanvasListFilter,
) -> Result<CanvasListResult, CanvasStoreError> {
    let rows = load_all_entries(conn)?;
    let archived_requested = filter.archived.unwrap_or(false);
    let needle = filter
        .search
        .as_deref()
        .map(|value| value.trim().to_lowercase())
        .filter(|value| !value.is_empty());
    let id_filter: HashSet<&str> = filter.ids.iter().map(String::as_str).collect();

    let mut available_ids: HashSet<&str> = rows.iter().map(|row| row.id.as_str()).collect();
    let mut unavailable_ids: Vec<String> = filter
        .ids
        .iter()
        .filter(|id| !available_ids.contains(id.as_str()))
        .cloned()
        .collect();
    unavailable_ids.sort();
    unavailable_ids.dedup();
    available_ids.clear();

    let mut works: Vec<CanvasWorkSummary> = Vec::new();
    let mut folders: Vec<CanvasFolderSummary> = Vec::new();

    for row in &rows {
        let effective_archived = archived_state(conn, row)?;
        match row.kind.as_str() {
            KIND_WORK => {
                let archived_matches = if archived_requested {
                    row.archived_at.is_some()
                } else {
                    !effective_archived
                };
                if !archived_matches {
                    continue;
                }
                if !id_filter.is_empty() && !id_filter.contains(row.id.as_str()) {
                    continue;
                }
                if let Some(folder_id) = &filter.folder_id {
                    if row.folder_id.as_deref() != Some(folder_id.as_str()) {
                        continue;
                    }
                }
                if let Some(project_id) = &filter.project_id {
                    if row.project_id.as_deref() != Some(project_id.as_str()) {
                        continue;
                    }
                }
                if let Some(thread_id) = &filter.thread_id {
                    let has_thread = row.doc_json.contains(&format!("\"{thread_id}\""))
                        && decode_work_unchecked(row).is_ok_and(|work| {
                            work.chats.iter().any(|chat| chat.thread_id == *thread_id)
                        });
                    if !has_thread {
                        continue;
                    }
                }
                if let Some(needle) = &needle {
                    if !row.title.to_lowercase().contains(needle) {
                        continue;
                    }
                }
                let work = decode_work_unchecked(row)?;
                let (cover, cover_frame) = cover_frame_for(&work);
                works.push(CanvasWorkSummary {
                    id: row.id.clone(),
                    title: work.title.clone(),
                    folder_id: work.folder_id.clone(),
                    project_id: work.project_id.clone(),
                    archived_at: row.archived_at,
                    archived: effective_archived,
                    created_at: row.created_at,
                    updated_at: row.updated_at,
                    revision: row.revision,
                    page_count: work.pages.len(),
                    frame_count: work.pages.iter().map(|page| page.frames.len()).sum(),
                    cover,
                    cover_frame,
                    chat_thread_ids: work
                        .chats
                        .iter()
                        .map(|chat| chat.thread_id.clone())
                        .collect(),
                });
            }
            KIND_FOLDER => {
                if filter.project_id.is_some()
                    || filter.thread_id.is_some()
                    || !id_filter.is_empty()
                {
                    continue;
                }
                let archived_matches = if archived_requested {
                    row.archived_at.is_some()
                } else {
                    !effective_archived
                };
                if !archived_matches {
                    continue;
                }
                if let Some(folder_id) = &filter.folder_id {
                    if row.folder_id.as_deref() != Some(folder_id.as_str()) {
                        continue;
                    }
                }
                if let Some(needle) = &needle {
                    if !row.title.to_lowercase().contains(needle) {
                        continue;
                    }
                }
                let folder = decode_folder(row)?;
                folders.push(CanvasFolderSummary {
                    kind: KIND_FOLDER,
                    id: row.id.clone(),
                    title: folder.title,
                    folder_id: folder.folder_id,
                    archived_at: row.archived_at,
                    archived: effective_archived,
                    created_at: row.created_at,
                    updated_at: row.updated_at,
                    revision: row.revision,
                });
            }
            _ => {}
        }
    }

    works.sort_by(|a, b| {
        b.updated_at
            .cmp(&a.updated_at)
            .then_with(|| a.id.cmp(&b.id))
    });
    folders.sort_by(|a, b| {
        a.title
            .to_lowercase()
            .cmp(&b.title.to_lowercase())
            .then_with(|| a.id.cmp(&b.id))
    });

    let total = works.len();
    let limit = filter
        .limit
        .unwrap_or(DEFAULT_LIST_LIMIT)
        .clamp(1, MAX_LIST_LIMIT);
    let offset = filter.offset.unwrap_or(0);
    if offset >= works.len() {
        works.clear();
    } else {
        works = works.into_iter().skip(offset).take(limit).collect();
    }

    Ok(CanvasListResult {
        works,
        folders,
        total,
        unavailable_ids,
    })
}

#[cfg(test)]
pub fn empty_work(id: &str, title: &str, page_id: &str, page_title: &str, now: i64) -> CanvasWork {
    CanvasWork {
        version: vibegrid_app::canvas::model::DOCUMENT_VERSION,
        kind: vibegrid_app::canvas::model::CanvasWorkKind::Work,
        id: id.to_string(),
        title: title.to_string(),
        folder_id: None,
        project_id: None,
        archived_at: None,
        created_at: now,
        updated_at: now,
        pages: vec![CanvasPage {
            id: page_id.to_string(),
            title: page_title.to_string(),
            viewport: Default::default(),
            frames: Vec::new(),
            comments: Vec::new(),
            export_settings: None,
            color: None,
            icon: None,
        }],
        dividers: Vec::new(),
        chats: Vec::new(),
        assets: Vec::new(),
        cover: None,
        variables: Vec::new(),
    }
}

#[cfg(test)]
pub fn empty_folder(id: &str, title: &str, now: i64) -> CanvasFolder {
    CanvasFolder {
        id: id.to_string(),
        title: title.to_string(),
        folder_id: None,
        archived_at: None,
        created_at: now,
        updated_at: now,
    }
}

#[cfg(test)]
use vibegrid_app::canvas::model::{CanvasCommentAuthor, CanvasCommentMessage, CanvasCommentStatus};

#[cfg(test)]
#[allow(clippy::too_many_arguments)]
pub fn comment_thread(
    id: &str,
    frame_id: &str,
    layer_id: Option<&str>,
    x: f64,
    y: f64,
    message_id: &str,
    author: CanvasCommentAuthor,
    text: &str,
    now: i64,
) -> CanvasCommentThread {
    CanvasCommentThread {
        id: id.to_string(),
        frame_id: frame_id.to_string(),
        layer_id: layer_id.map(str::to_string),
        x,
        y,
        status: CanvasCommentStatus::Open,
        created_at: now,
        updated_at: now,
        read_at: None,
        messages: vec![CanvasCommentMessage {
            id: message_id.to_string(),
            author,
            text: text.to_string(),
            created_at: now,
        }],
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::session_store::SessionStore;
    use vibegrid_app::canvas::model::{DesignLayer, DesignLayerTree};

    fn store() -> SessionStore {
        SessionStore::open_in_memory().unwrap()
    }

    fn sample_work(id: &str) -> CanvasWork {
        let mut work = empty_work(id, "Landing page", "page-1", "Page 1", 0);
        work.pages[0].frames.push(DesignFrame {
            id: "frame-1".into(),
            title: "Hero".into(),
            x: 0.0,
            y: 0.0,
            width: 1440,
            height: 900,
            revision: 1,
            style: None,
            layers: DesignLayerTree {
                roots: vec!["l1".into()],
                nodes: vec![DesignLayer::Element {
                    id: "l1".into(),
                    tag: "div".into(),
                    attributes: BTreeMap::new(),
                    children: vec![],
                }],
            },
            last_layer_edit: None,
            hidden: None,
            locked: None,
        });
        work
    }

    #[test]
    fn studio_records_survive_reopen_and_follow_work_deletion() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let key = "studio:work-1/page-1";
        assert!(studio_record(&conn, key.into(), Some("{}".into())).is_err());
        create_work(&conn, sample_work("work-1")).unwrap();
        for value in ["{}", "{\"map\":true}"] {
            studio_record(&conn, key.into(), Some(value.into())).unwrap();
            ensure_canvas_tables(&conn).unwrap();
            assert_eq!(
                studio_record(&conn, key.into(), None).unwrap().as_deref(),
                Some(value)
            );
        }
        delete_entry(&conn, "work-1").unwrap();
        assert!(studio_record(&conn, key.into(), None).unwrap().is_none());
    }

    #[test]
    fn ensure_tables_is_idempotent_and_preserves_data() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let created = create_work(&conn, sample_work("work-1")).unwrap();
        assert!(created.created);
        ensure_canvas_tables(&conn).unwrap();
        ensure_canvas_tables(&conn).unwrap();
        let loaded = load_work(&conn, "work-1").unwrap();
        assert_eq!(loaded.work.title, "Landing page");
        assert!(!loaded.read_only);
    }

    #[test]
    fn create_work_is_idempotent_and_rejects_conflicting_retry() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let first = create_work(&conn, sample_work("work-1")).unwrap();
        assert!(first.created);
        assert_eq!(first.revision, 1);
        let retry = create_work(&conn, sample_work("work-1")).unwrap();
        assert!(!retry.created);
        assert_eq!(retry.revision, 1);
        assert_eq!(retry.work.created_at, first.work.created_at);

        let mut different = sample_work("work-1");
        different.title = "Other".into();
        let error = create_work(&conn, different).unwrap_err();
        assert_eq!(error.code, "conflict");

        let folder = create_folder(&conn, empty_folder("folder-1", "Designs", 0)).unwrap();
        assert!(folder.created);
        let folder_retry = create_folder(&conn, empty_folder("folder-1", "Designs", 0)).unwrap();
        assert!(!folder_retry.created);
        let folder_conflict =
            create_folder(&conn, empty_folder("folder-1", "Renamed", 0)).unwrap_err();
        assert_eq!(folder_conflict.code, "conflict");
    }

    #[test]
    fn create_validates_limits_and_folder_references() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let mut bad = sample_work("work-1");
        bad.title = "   ".into();
        assert_eq!(create_work(&conn, bad).unwrap_err().code, "invalid");

        let mut missing_folder = sample_work("work-2");
        missing_folder.folder_id = Some("nope".into());
        let error = create_work(&conn, missing_folder).unwrap_err();
        assert_eq!(error.code, "not_found");

        create_folder(&conn, empty_folder("folder-1", "Designs", 0)).unwrap();
        let mut in_folder = sample_work("work-3");
        in_folder.folder_id = Some("folder-1".into());
        assert!(create_work(&conn, in_folder).unwrap().created);
        let _ = bad;
    }

    #[test]
    fn archived_works_and_folder_children_are_read_only() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        create_folder(&conn, empty_folder("folder-1", "Designs", 0)).unwrap();
        let mut work = sample_work("work-1");
        work.folder_id = Some("folder-1".into());
        create_work(&conn, work).unwrap();

        let archived = update_entry(
            &conn,
            "work-1",
            EntryUpdate {
                archived: Some(true),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(archived.changed);
        let EntryDoc::Work(doc) = &archived.doc else {
            panic!("expected work");
        };
        assert!(doc.archived_at.is_some());
        assert!(archived.read_only);

        let rename = update_entry(
            &conn,
            "work-1",
            EntryUpdate {
                title: Some("Renamed".into()),
                ..Default::default()
            },
        )
        .unwrap_err();
        assert_eq!(rename.code, "archived");
        assert!(rename.message.contains("read-only"));

        let restored = update_entry(
            &conn,
            "work-1",
            EntryUpdate {
                archived: Some(false),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(restored.changed);
        assert!(!restored.read_only);
        let EntryDoc::Work(doc) = &restored.doc else {
            panic!("expected work");
        };
        assert!(doc.archived_at.is_none());

        update_entry(
            &conn,
            "folder-1",
            EntryUpdate {
                archived: Some(true),
                ..Default::default()
            },
        )
        .unwrap();
        let rename = update_entry(
            &conn,
            "work-1",
            EntryUpdate {
                title: Some("Renamed".into()),
                ..Default::default()
            },
        )
        .unwrap_err();
        assert_eq!(rename.code, "archived");
        let folder_restore = update_entry(
            &conn,
            "folder-1",
            EntryUpdate {
                archived: Some(false),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(!folder_restore.read_only);
        let renamed = update_entry(
            &conn,
            "work-1",
            EntryUpdate {
                title: Some("Renamed".into()),
                ..Default::default()
            },
        )
        .unwrap();
        let EntryDoc::Work(doc) = &renamed.doc else {
            panic!("expected work");
        };
        assert_eq!(doc.title, "Renamed");
    }

    #[test]
    fn update_rejects_moving_folder_into_itself_and_noop_does_not_bump() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        create_folder(&conn, empty_folder("folder-1", "Root", 0)).unwrap();
        let mut child = empty_folder("folder-2", "Child", 0);
        child.folder_id = Some("folder-1".into());
        create_folder(&conn, child).unwrap();

        let cycle = update_entry(
            &conn,
            "folder-1",
            EntryUpdate {
                folder_id: Some(Some("folder-2".into())),
                ..Default::default()
            },
        )
        .unwrap_err();
        assert_eq!(cycle.code, "invalid");

        let noop = update_entry(
            &conn,
            "folder-1",
            EntryUpdate {
                title: Some("Root".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(!noop.changed);
        assert_eq!(noop.revision, 1);
    }

    #[test]
    fn persist_work_bumps_revision_and_keeps_updated_at_monotonic() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let created = create_work(&conn, sample_work("work-1")).unwrap();
        let loaded = load_work(&conn, "work-1").unwrap();
        let mut work = loaded.work.clone();
        work.title = "Renamed".into();
        let saved = persist_work(&conn, &loaded.row, &work).unwrap();
        assert_eq!(saved.revision, 2);
        assert!(saved.updated_at > created.work.updated_at);
        assert_eq!(saved.previous_updated_at, created.work.updated_at);

        let loaded = load_work(&conn, "work-1").unwrap();
        let mut work = loaded.work.clone();
        work.title = "Again".into();
        let saved = persist_work(&conn, &loaded.row, &work).unwrap();
        assert_eq!(saved.revision, 3);
        assert!(saved.updated_at > loaded.row.updated_at);
    }

    #[test]
    fn persist_work_rejects_invalid_documents() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        create_work(&conn, sample_work("work-1")).unwrap();
        let loaded = load_work(&conn, "work-1").unwrap();
        let mut work = loaded.work.clone();
        work.title = " ".into();
        let error = persist_work(&conn, &loaded.row, &work).unwrap_err();
        assert_eq!(error.code, "invalid");
        assert_eq!(load_work(&conn, "work-1").unwrap().row.revision, 1);
    }

    #[test]
    fn duplicate_work_assigns_fresh_ids_and_copies_assets() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let bytes = vec![1u8, 2, 3, 4];
        let sha = sha256_hex(&bytes);
        store_asset_blob(&conn, &sha, &bytes).unwrap();
        let mut work = sample_work("work-1");
        work.pages[0].comments.push(comment_thread(
            "thread-1",
            "frame-1",
            Some("l1"),
            10.0,
            20.0,
            "message-1",
            CanvasCommentAuthor::User,
            "Hello",
            1000,
        ));
        work.chats.push(CanvasChatLink {
            thread_id: "chat-1".into(),
            page_id: "page-1".into(),
            used_at: 1000,
        });
        work.assets.push(CanvasAsset {
            id: "asset-1".into(),
            sha256: sha.clone(),
            mime_type: "image/png".into(),
            name: Some("hero.png".into()),
            width: Some(10),
            height: Some(10),
            font: None,
            size_bytes: bytes.len() as u64,
        });
        create_work(&conn, work).unwrap();

        let result = duplicate_entry(&conn, "work-1", "work-2", None).unwrap();
        let copy = result.work.unwrap();
        assert_eq!(copy.title, "Landing page (copy)");
        assert_ne!(copy.pages[0].id, "page-1");
        assert_ne!(copy.pages[0].frames[0].id, "frame-1");
        assert_ne!(copy.pages[0].comments[0].id, "thread-1");
        assert_eq!(copy.chats[0].page_id, copy.pages[0].id);
        assert_eq!(copy.assets.len(), 1);
        let rows = list_asset_metadata(&conn, "work-2").unwrap();
        assert_eq!(rows.len(), 1);
        assert!(load_work_asset(&conn, "work-2", "asset-1")
            .unwrap()
            .is_some());
        assert_eq!(copy.pages[0].frames[0].layers.nodes.len(), 1);
    }

    #[test]
    fn duplicate_copies_studio_records_with_remapped_ids() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        create_folder(&conn, empty_folder("folder-1", "Root", 0)).unwrap();
        let mut work = sample_work("work-1");
        work.folder_id = Some("folder-1".into());
        create_work(&conn, work).unwrap();
        let put = |key: &str, value: serde_json::Value| {
            studio_record(&conn, key.into(), Some(value.to_string())).unwrap();
        };
        put(
            "studio:work-1/page-1",
            serde_json::json!({
                "links": [{"from": "frame-1", "layer": "frame-1", "to": "gone"}],
                "instances": [{"source": "frame-1", "part": "l1", "target": "frame-1", "root": "r"}],
                "bindings": {"frame-1": {"source": "frame-1", "kind": "device", "overrides": ["l1"]}},
                "masters": ["frame-1"],
                "sections": {"frame-1": "Checkout"},
                "mapping": {"frame-1": "a.tsx", "frame-1/l1": "b.tsx"},
                "flow": true
            }),
        );
        put(
            "versions:work-1/page-1",
            serde_json::json!([{"name": "Baseline", "frame": {"id": "frame-1", "title": "frame-1"}}]),
        );
        put("history:work-1/page-1", serde_json::json!({"stamp": "x"}));
        put("studio:work-1/@design-memory", serde_json::json!("memory"));
        put(
            "studio:work-1/page-1/@last-draft",
            serde_json::json!({"id": "frame-1"}),
        );
        put("studio:work-1/deleted-page", serde_json::json!({}));

        let direct = duplicate_entry(&conn, "work-1", "work-2", None).unwrap();
        let folder = duplicate_entry(&conn, "folder-1", "folder-2", None).unwrap();
        let nested = load_work(&conn, folder.id_map.get("work-1").unwrap()).unwrap();
        for copy in [direct.work.unwrap(), nested.work] {
            let page = &copy.pages[0];
            let frame = page.frames[0].id.as_str();
            let get = |key: String| -> Option<serde_json::Value> {
                studio_record(&conn, key, None)
                    .unwrap()
                    .map(|raw| serde_json::from_str(&raw).unwrap())
            };
            let scope = format!("{}/{}", copy.id, page.id);
            let studio = get(format!("studio:{scope}")).unwrap();
            assert_eq!(
                studio["links"][0],
                serde_json::json!({"from": frame, "layer": "frame-1", "to": "gone"})
            );
            assert_eq!(studio["instances"][0]["source"], frame);
            assert_eq!(studio["instances"][0]["target"], frame);
            assert_eq!(studio["bindings"][frame]["source"], frame);
            assert_eq!(studio["masters"][0], frame);
            assert_eq!(studio["sections"][frame], "Checkout");
            assert_eq!(studio["mapping"][frame], "a.tsx");
            assert_eq!(studio["mapping"][format!("{frame}/l1")], "b.tsx");
            assert_eq!(studio["flow"], true);
            let versions = get(format!("versions:{scope}")).unwrap();
            assert_eq!(versions[0]["frame"]["id"], frame);
            assert_eq!(versions[0]["frame"]["title"], "frame-1");
            assert_eq!(
                get(format!("studio:{scope}/@last-draft")).unwrap()["id"],
                frame
            );
            assert_eq!(
                get(format!("studio:{}/@design-memory", copy.id)).unwrap(),
                "memory"
            );
            assert!(get(format!("history:{scope}")).is_none());
            assert!(get(format!("studio:{}/deleted-page", copy.id)).is_none());
        }
        let source: serde_json::Value = serde_json::from_str(
            &studio_record(&conn, "studio:work-1/page-1".into(), None)
                .unwrap()
                .unwrap(),
        )
        .unwrap();
        assert_eq!(source["links"][0]["from"], "frame-1");
    }

    #[test]
    fn duplicate_folder_copies_children_recursively() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        create_folder(&conn, empty_folder("folder-1", "Root", 0)).unwrap();
        let mut child = empty_folder("folder-2", "Child", 0);
        child.folder_id = Some("folder-1".into());
        create_folder(&conn, child).unwrap();
        let mut work = sample_work("work-1");
        work.folder_id = Some("folder-2".into());
        create_work(&conn, work).unwrap();

        let result = duplicate_entry(&conn, "folder-1", "folder-copy", None).unwrap();
        let root = result.folder.unwrap();
        assert_eq!(root.id, "folder-copy");
        assert_eq!(root.title, "Root (copy)");
        assert_eq!(result.id_map.len(), 3);
        let copied_work_id = result.id_map.get("work-1").unwrap();
        let copied = load_work(&conn, copied_work_id).unwrap();
        let copied_child = result.id_map.get("folder-2").unwrap();
        assert_eq!(
            copied.work.folder_id.as_deref(),
            Some(copied_child.as_str())
        );
    }

    #[test]
    fn asset_blobs_are_deduplicated_and_orphans_are_pruned() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let bytes = vec![9u8; 16];
        let sha = sha256_hex(&bytes);
        assert!(store_asset_blob(&conn, &sha, &bytes).unwrap());
        assert!(!store_asset_blob(&conn, &sha, &bytes).unwrap());
        assert!(has_asset_blob(&conn, &sha).unwrap());

        let mut work = sample_work("work-1");
        work.assets.push(CanvasAsset {
            id: "asset-1".into(),
            sha256: sha.clone(),
            mime_type: "image/png".into(),
            name: None,
            width: None,
            height: None,
            font: None,
            size_bytes: bytes.len() as u64,
        });
        create_work(&conn, work).unwrap();
        assert_eq!(prune_orphan_blobs(&conn).unwrap(), 0);

        let loaded = load_work(&conn, "work-1").unwrap();
        let mut work = loaded.work.clone();
        work.assets.clear();
        persist_work(&conn, &loaded.row, &work).unwrap();
        assert!(list_asset_metadata(&conn, "work-1").unwrap().is_empty());
        assert_eq!(prune_orphan_blobs(&conn).unwrap(), 1);
        assert!(!has_asset_blob(&conn, &sha).unwrap());
    }

    #[test]
    fn turn_history_is_capped_per_thread() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        for index in 0..(MAX_TURN_HISTORY + 5) {
            insert_turn_history(
                &conn,
                "thread-1",
                &format!("turn-{index}"),
                "work-1",
                "page-1",
                "{\"snapshot\":true}",
                true,
            )
            .unwrap();
        }
        let cards = list_turn_history(&conn, Some("thread-1"), None, None).unwrap();
        assert_eq!(cards.len(), MAX_TURN_HISTORY);
        assert_eq!(cards[0].turn_id, format!("turn-{}", MAX_TURN_HISTORY + 4));
        assert!(cards.iter().all(|card| card.turn_id != "turn-0"));
        let entry = find_turn_history(&conn, "thread-1", "turn-1").unwrap();
        assert!(entry.is_none());
        let latest =
            find_turn_history(&conn, "thread-1", &format!("turn-{}", MAX_TURN_HISTORY + 4))
                .unwrap()
                .unwrap();
        mark_turn_restored(&conn, latest.card.id, 1234).unwrap();
        let reloaded = load_turn_history_entry(&conn, latest.card.id)
            .unwrap()
            .unwrap();
        assert_eq!(reloaded.card.restored_at, Some(1234));
    }

    #[test]
    fn list_filters_by_folder_search_thread_archive_and_ids() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        create_folder(&conn, empty_folder("folder-1", "Designs", 0)).unwrap();
        let mut a = sample_work("work-a");
        a.title = "Alpha dashboard".into();
        a.folder_id = Some("folder-1".into());
        a.project_id = Some("project-1".into());
        a.chats.push(CanvasChatLink {
            thread_id: "thread-1".into(),
            page_id: "page-1".into(),
            used_at: 1,
        });
        create_work(&conn, a).unwrap();
        let mut b = sample_work("work-b");
        b.title = "Beta landing".into();
        create_work(&conn, b).unwrap();
        let mut c = sample_work("work-c");
        c.title = "Archived alpha".into();
        create_work(&conn, c).unwrap();
        update_entry(
            &conn,
            "work-c",
            EntryUpdate {
                archived: Some(true),
                ..Default::default()
            },
        )
        .unwrap();

        let all = list_entries(&conn, &CanvasListFilter::default()).unwrap();
        assert_eq!(all.total, 2);
        assert_eq!(all.folders.len(), 1);
        assert!(all.works.iter().all(|work| !work.archived));

        let archived = list_entries(
            &conn,
            &CanvasListFilter {
                archived: Some(true),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(archived.total, 1);
        assert_eq!(archived.works[0].id, "work-c");

        let in_folder = list_entries(
            &conn,
            &CanvasListFilter {
                folder_id: Some("folder-1".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(in_folder.works.len(), 1);
        assert_eq!(in_folder.works[0].id, "work-a");
        assert!(in_folder.works[0].cover_frame.is_some());

        let search = list_entries(
            &conn,
            &CanvasListFilter {
                search: Some("ALPHA".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(search.works.len(), 1);
        assert_eq!(search.works[0].id, "work-a");

        let by_thread = list_entries(
            &conn,
            &CanvasListFilter {
                thread_id: Some("thread-1".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(by_thread.works.len(), 1);

        let by_project = list_entries(
            &conn,
            &CanvasListFilter {
                project_id: Some("project-1".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(by_project.works.len(), 1);

        let with_missing = list_entries(
            &conn,
            &CanvasListFilter {
                ids: vec!["work-b".into(), "ghost".into()],
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(with_missing.works.len(), 1);
        assert_eq!(with_missing.unavailable_ids, vec!["ghost".to_string()]);
    }

    fn shot(work_id: &str, frame_id: &str, revision: u64, fill: &str) -> FrameShot {
        let digest = sha256_hex(fill.as_bytes());
        FrameShot {
            work_id: work_id.into(),
            page_id: "page-1".into(),
            frame_id: frame_id.into(),
            revision,
            sha256: digest,
            width: 400,
            height: 300,
            data_base64: format!("iVBORw0KGgo{fill}"),
            created_at: revision as i64,
        }
    }

    #[test]
    fn frame_shots_store_by_revision_prune_and_compare() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let mut work = sample_work("work-1");
        work.pages[0].frames[0].revision = 1;
        create_work(&conn, work).unwrap();

        let mut bad = shot("work-1", "frame-1", 1, "a");
        bad.sha256 = "nope".into();
        assert!(insert_frame_shot(&conn, &bad)
            .unwrap_err()
            .message
            .contains("SHA-256"));
        let mut zero = shot("work-1", "frame-1", 0, "a");
        zero.revision = 0;
        assert!(insert_frame_shot(&conn, &zero)
            .unwrap_err()
            .message
            .contains("positive"));
        let mut empty = shot("work-1", "frame-1", 1, "a");
        empty.data_base64.clear();
        assert!(insert_frame_shot(&conn, &empty)
            .unwrap_err()
            .message
            .contains("empty"));

        for revision in 1..=(MAX_FRAME_SHOTS_PER_FRAME as u64 + 3) {
            insert_frame_shot(
                &conn,
                &shot("work-1", "frame-1", revision, &format!("r{revision}")),
            )
            .unwrap();
        }
        let kept: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM canvas_frame_shots WHERE work_id = 'work-1' AND frame_id = 'frame-1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(kept as usize, MAX_FRAME_SHOTS_PER_FRAME);
        assert!(frame_shot_before(&conn, "work-1", "frame-1", 3)
            .unwrap()
            .is_none());
        let before = frame_shot_before(&conn, "work-1", "frame-1", 5)
            .unwrap()
            .unwrap();
        assert_eq!(before.revision, 5);
        let after = frame_shot_after(&conn, "work-1", "frame-1", 5)
            .unwrap()
            .unwrap();
        assert_eq!(after.revision, MAX_FRAME_SHOTS_PER_FRAME as u64 + 3);
        assert!(after.data_url().starts_with("data:image/png;base64,"));

        assert!(frame_shot_after(&conn, "work-1", "frame-2", 0)
            .unwrap()
            .is_none());

        let frames = vec![("frame-1".to_string(), 4u64)];
        let visual = compute_turn_visual(&conn, "work-1", &frames)
            .unwrap()
            .unwrap();
        assert!(visual.changed);
        assert_eq!(visual.frames.len(), 1);
        assert_eq!(visual.frames[0].before_revision, Some(4));
        assert_eq!(
            visual.frames[0].after_revision,
            MAX_FRAME_SHOTS_PER_FRAME as u64 + 3
        );
        assert!(
            compute_turn_visual(&conn, "work-1", &[("frame-9".into(), 1)])
                .unwrap()
                .is_none()
        );

        let latest = MAX_FRAME_SHOTS_PER_FRAME as u64 + 3;
        insert_frame_shot(
            &conn,
            &shot("work-1", "frame-1", latest + 1, &format!("r{latest}")),
        )
        .unwrap();
        insert_frame_shot(
            &conn,
            &shot("work-1", "frame-1", latest + 2, &format!("r{latest}")),
        )
        .unwrap();
        let same_frames = vec![("frame-1".to_string(), latest + 1)];
        let visual = compute_turn_visual(&conn, "work-1", &same_frames)
            .unwrap()
            .unwrap();
        assert!(!visual.changed);
        assert_eq!(visual.frames[0].before_revision, Some(latest + 1));
        assert_eq!(visual.frames[0].after_revision, latest + 2);

        delete_entry(&conn, "work-1").unwrap();
        let remaining: i64 = conn
            .query_row("SELECT COUNT(*) FROM canvas_frame_shots", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(remaining, 0);
    }

    #[test]
    fn turn_history_cards_carry_visual_change_and_detail() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let mut work = sample_work("work-1");
        work.pages[0].frames[0].revision = 2;
        create_work(&conn, work.clone()).unwrap();
        let snapshot = serde_json::to_string(&work).unwrap();
        let id = insert_turn_history(
            &conn, "thread-1", "turn-1", "work-1", "page-1", &snapshot, true,
        )
        .unwrap();
        let cards = list_turn_history(&conn, Some("thread-1"), None, None).unwrap();
        assert_eq!(cards.len(), 1);
        assert!(cards[0].visual.is_none());
        assert!(turn_visual_detail(&conn, id).unwrap().frames.is_empty());

        insert_frame_shot(&conn, &shot("work-1", "frame-1", 2, "before")).unwrap();
        insert_frame_shot(&conn, &shot("work-1", "frame-1", 3, "after")).unwrap();
        let cards = list_turn_history(&conn, Some("thread-1"), None, None).unwrap();
        let visual = cards[0].visual.as_ref().unwrap();
        assert!(visual.changed);
        assert_eq!(visual.frames[0].before_revision, Some(2));
        assert_eq!(visual.frames[0].after_revision, 3);

        let detail = turn_visual_detail(&conn, id).unwrap();
        assert!(detail.changed);
        assert_eq!(detail.frames.len(), 1);
        let before = detail.frames[0].before.as_ref().unwrap();
        let after = detail.frames[0].after.as_ref().unwrap();
        assert_eq!(before.revision, 2);
        assert_eq!(after.revision, 3);
        assert!(before.data_url.starts_with("data:image/png;base64,"));
        assert!(turn_visual_detail(&conn, 999).unwrap_err().code == "not_found");
    }

    #[test]
    fn delete_removes_work_assets_and_refuses_non_empty_folders() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        create_folder(&conn, empty_folder("folder-1", "Designs", 0)).unwrap();
        let mut work = sample_work("work-1");
        work.folder_id = Some("folder-1".into());
        create_work(&conn, work).unwrap();
        let error = delete_entry(&conn, "folder-1").unwrap_err();
        assert_eq!(error.code, "conflict");
        assert!(delete_entry(&conn, "work-1").unwrap());
        assert!(!delete_entry(&conn, "work-1").unwrap());
        assert!(delete_entry(&conn, "folder-1").unwrap());
    }
}
