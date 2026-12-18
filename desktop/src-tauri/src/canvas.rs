//! Design Canvas Tauri commands, change events and the `vibegridcanvas` asset
//! scheme.
//!
//! Commands stay thin: they lock the store, call a `do_*` function that runs
//! the whole mutation in one transaction, then emit `vibegrid:canvas-changed`.
//! The `do_*` functions take `&Connection` so they can be unit-tested against
//! an in-memory store.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Mutex;
use std::time::Duration;

use base64::Engine as _;
use rusqlite::Connection;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, State};
use vibegrid_app::canvas::code::{export_code_with_variables, tokens_css, CodeFormat};
use vibegrid_app::canvas::edit::{apply_layer_edits, CanvasEditLayersInput, CanvasLayerDelta};
use vibegrid_app::canvas::html::import_html;
use vibegrid_app::canvas::model::{
    validate_frame, validate_id, validate_title, validate_viewport, CanvasAsset, CanvasAssetFont,
    CanvasChatLink, CanvasCommentAuthor, CanvasCommentMessage, CanvasCommentStatus,
    CanvasCommentThread, CanvasExportRow, CanvasFolder, CanvasPage, CanvasPageDivider,
    CanvasVariable, CanvasWork, CanvasWorkCover, DesignFrame, DesignViewport, MAX_ASSETS,
    MAX_ASSET_BYTES, MAX_CHATS_PER_WORK, MAX_COMMENT_MESSAGES, MAX_COMMENT_THREADS, MAX_COORDINATE,
    MAX_DELTA_BYTES, MAX_FRAMES_PER_PAGE, MAX_PAGES, MAX_PAGE_DIVIDERS,
};

use crate::canvas_locks::CanvasWorkLocks;
use crate::canvas_store::{
    self, CanvasListFilter, CanvasListResult, CanvasStoreError, EntryDoc, EntryUpdate,
    TurnHistoryCard,
};
use crate::session_store::{now_millis, SessionStore};

pub const CANVAS_SCHEME: &str = "vibegridcanvas";
pub const EVENT_CHANGED: &str = "vibegrid:canvas-changed";
#[allow(dead_code)]
pub const EVENT_ACTIVITY: &str = "vibegrid:canvas-activity";
pub const EVENT_RENDER: &str = "vibegrid:canvas-render";
#[allow(dead_code)]
pub const EVENT_PANE_REQUEST: &str = "vibegrid:canvas-pane-request";

const MAX_COMMENT_TEXT_CHARS: usize = 10_000;
const MAX_ASSET_NAME_CHARS: usize = 120;
const MAX_DROPPED_ENTRIES: usize = 200;
const RENDER_IMAGE_TIMEOUT_MS: u64 = 20_000;
const RENDER_MEASURE_TIMEOUT_MS: u64 = 5_000;

fn invalid(message: impl Into<String>) -> CanvasStoreError {
    CanvasStoreError::invalid(message)
}

fn double_option<'de, D, T>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

pub(crate) fn fresh_id(prefix: &str) -> String {
    let raw = uuid::Uuid::new_v4().simple().to_string();
    format!("{prefix}{}", &raw[..20])
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasChangedEvent {
    /// `work` or `library`.
    pub scope: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub work_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub frame_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revision: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub previous_updated_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mutation_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub delta: Option<Vec<CanvasLayerDelta>>,
}

impl CanvasChangedEvent {
    fn library(work_id: Option<&str>, revision: Option<i64>, updated_at: Option<i64>) -> Self {
        Self {
            scope: "library".into(),
            work_id: work_id.map(str::to_string),
            revision: revision.map(|value| value.max(0) as u64),
            updated_at,
            ..Default::default()
        }
    }

    fn work(work_id: &str, revision: u64, previous_updated_at: i64, updated_at: i64) -> Self {
        Self {
            scope: "work".into(),
            work_id: Some(work_id.to_string()),
            revision: Some(revision),
            previous_updated_at: Some(previous_updated_at),
            updated_at: Some(updated_at),
            ..Default::default()
        }
    }

    fn with_page(mut self, page_id: &str) -> Self {
        self.page_id = Some(page_id.to_string());
        self
    }

    fn with_frame(mut self, frame_id: &str) -> Self {
        self.frame_id = Some(frame_id.to_string());
        self
    }
}

pub(crate) fn emit_changed(app: &AppHandle, event: &CanvasChangedEvent) {
    let _ = app.emit(EVENT_CHANGED, event);
}

// ---------------------------------------------------------------------------
// Response payloads
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasEntryPayload {
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub work: Option<CanvasWork>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder: Option<Value>,
    pub read_only: bool,
    pub revision: i64,
}

impl CanvasEntryPayload {
    fn from_work(work: CanvasWork, read_only: bool, revision: i64) -> Self {
        Self {
            kind: canvas_store::KIND_WORK.into(),
            work: Some(work),
            folder: None,
            read_only,
            revision,
        }
    }

    fn from_folder(folder: &CanvasFolder, read_only: bool, revision: i64) -> Self {
        Self {
            kind: canvas_store::KIND_FOLDER.into(),
            work: None,
            folder: Some(canvas_store::folder_value(folder)),
            read_only,
            revision,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasWorkResult {
    pub work: CanvasWork,
    pub revision: i64,
    pub updated_at: i64,
    pub previous_updated_at: i64,
    pub read_only: bool,
}

impl CanvasWorkResult {
    fn new(saved: canvas_store::SavedWork, read_only: bool) -> Self {
        Self {
            work: saved.work,
            revision: saved.revision,
            updated_at: saved.updated_at,
            previous_updated_at: saved.previous_updated_at,
            read_only,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasDuplicateResult {
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub work: Option<CanvasWork>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder: Option<Value>,
    pub id_map: BTreeMap<String, String>,
    pub revision: i64,
}

// ---------------------------------------------------------------------------
// Library: list, get, create, update, duplicate
// ---------------------------------------------------------------------------

#[tauri::command(async)]
pub fn canvas_list(
    store: State<'_, SessionStore>,
    filter: CanvasListFilter,
) -> Result<CanvasListResult, CanvasStoreError> {
    let conn = store.lock_conn().map_err(CanvasStoreError::unavailable)?;
    canvas_store::list_entries(&conn, &filter)
}

#[tauri::command(async)]
pub fn canvas_get(
    store: State<'_, SessionStore>,
    id: String,
) -> Result<CanvasEntryPayload, CanvasStoreError> {
    let conn = store.lock_conn().map_err(CanvasStoreError::unavailable)?;
    let row = canvas_store::load_entry_required(&conn, &id)?;
    let read_only = canvas_store::archived_state(&conn, &row)?;
    match row.kind.as_str() {
        canvas_store::KIND_WORK => {
            let work = canvas_store::decode_work(&row)?;
            Ok(CanvasEntryPayload::from_work(work, read_only, row.revision))
        }
        canvas_store::KIND_FOLDER => {
            let folder = canvas_store::decode_folder(&row)?;
            Ok(CanvasEntryPayload::from_folder(
                &folder,
                read_only,
                row.revision,
            ))
        }
        _ => Err(CanvasStoreError::not_found(format!(
            "Canvas {id} not found"
        ))),
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CanvasCreateInput {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub folder_id: Option<String>,
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub pages: Option<Vec<CanvasPage>>,
}

fn default_page() -> CanvasPage {
    CanvasPage {
        id: "page-1".into(),
        title: "Page 1".into(),
        viewport: DesignViewport::default(),
        frames: Vec::new(),
        comments: Vec::new(),
        export_settings: None,
        color: None,
        icon: None,
    }
}

pub(crate) fn do_create(
    conn: &Connection,
    input: CanvasCreateInput,
) -> Result<CanvasEntryPayload, CanvasStoreError> {
    validate_id(&input.id, "Canvas ID").map_err(invalid)?;
    let now = now_millis();
    let work = CanvasWork {
        version: vibegrid_app::canvas::model::DOCUMENT_VERSION,
        kind: vibegrid_app::canvas::model::CanvasWorkKind::Work,
        id: input.id,
        title: input.title.trim().to_string(),
        folder_id: input.folder_id,
        project_id: input.project_id,
        archived_at: None,
        created_at: now,
        updated_at: now,
        pages: input.pages.unwrap_or_else(|| vec![default_page()]),
        dividers: Vec::new(),
        chats: Vec::new(),
        assets: Vec::new(),
        cover: None,
        variables: Vec::new(),
    };
    let created = canvas_store::create_work(conn, work)?;
    Ok(CanvasEntryPayload::from_work(
        created.work,
        false,
        created.revision,
    ))
}

#[tauri::command(async)]
pub fn canvas_create(
    store: State<'_, SessionStore>,
    locks: State<'_, CanvasWorkLocks>,
    app: AppHandle,
    input: CanvasCreateInput,
) -> Result<CanvasEntryPayload, CanvasStoreError> {
    let work_id = input.id.clone();
    locks.with_work_lock(&work_id, || {
        let conn = store.lock_conn().map_err(CanvasStoreError::unavailable)?;
        let payload = do_create(&conn, input)?;
        let updated_at = payload.work.as_ref().map(|work| work.updated_at);
        emit_changed(
            &app,
            &CanvasChangedEvent::library(
                payload.work.as_ref().map(|work| work.id.as_str()),
                Some(payload.revision),
                updated_at,
            ),
        );
        Ok(payload)
    })
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CanvasCreateFolderInput {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub folder_id: Option<String>,
}

pub(crate) fn do_create_folder(
    conn: &Connection,
    input: CanvasCreateFolderInput,
) -> Result<CanvasEntryPayload, CanvasStoreError> {
    validate_id(&input.id, "Folder ID").map_err(invalid)?;
    let now = now_millis();
    let folder = CanvasFolder {
        id: input.id,
        title: input.title.trim().to_string(),
        folder_id: input.folder_id,
        archived_at: None,
        created_at: now,
        updated_at: now,
    };
    let created = canvas_store::create_folder(conn, folder)?;
    Ok(CanvasEntryPayload::from_folder(
        &created.folder,
        false,
        created.revision,
    ))
}

#[tauri::command(async)]
pub fn canvas_create_folder(
    store: State<'_, SessionStore>,
    locks: State<'_, CanvasWorkLocks>,
    app: AppHandle,
    input: CanvasCreateFolderInput,
) -> Result<CanvasEntryPayload, CanvasStoreError> {
    let folder_id = input.id.clone();
    locks.with_work_lock(&folder_id, || {
        let conn = store.lock_conn().map_err(CanvasStoreError::unavailable)?;
        let payload = do_create_folder(&conn, input)?;
        let updated_at = payload
            .folder
            .as_ref()
            .and_then(|folder| folder.get("updatedAt"))
            .and_then(Value::as_i64);
        emit_changed(
            &app,
            &CanvasChangedEvent::library(None, Some(payload.revision), updated_at),
        );
        Ok(payload)
    })
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CanvasUpdateInput {
    pub id: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default, deserialize_with = "double_option")]
    pub folder_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "double_option")]
    pub project_id: Option<Option<String>>,
    #[serde(default)]
    pub archived: Option<bool>,
    #[serde(default, deserialize_with = "double_option")]
    pub cover: Option<Option<CanvasWorkCover>>,
}

pub(crate) fn do_update(
    conn: &Connection,
    input: CanvasUpdateInput,
) -> Result<(CanvasEntryPayload, Option<CanvasChangedEvent>), CanvasStoreError> {
    let result = canvas_store::update_entry(
        conn,
        &input.id,
        EntryUpdate {
            title: input.title,
            folder_id: input.folder_id,
            project_id: input.project_id,
            archived: input.archived,
            cover: input.cover,
        },
    )?;
    let payload = match &result.doc {
        EntryDoc::Work(work) => {
            CanvasEntryPayload::from_work(work.clone(), result.read_only, result.revision)
        }
        EntryDoc::Folder(folder) => {
            CanvasEntryPayload::from_folder(folder, result.read_only, result.revision)
        }
    };
    let event = if result.changed {
        let mut event = CanvasChangedEvent::library(
            payload.work.as_ref().map(|work| work.id.as_str()),
            Some(result.revision),
            Some(result.updated_at),
        );
        event.previous_updated_at = Some(result.previous_updated_at);
        Some(event)
    } else {
        None
    };
    Ok((payload, event))
}

#[tauri::command(async)]
pub fn canvas_update(
    store: State<'_, SessionStore>,
    locks: State<'_, CanvasWorkLocks>,
    app: AppHandle,
    input: CanvasUpdateInput,
) -> Result<CanvasEntryPayload, CanvasStoreError> {
    let entry_id = input.id.clone();
    locks.with_work_lock(&entry_id, || {
        let conn = store.lock_conn().map_err(CanvasStoreError::unavailable)?;
        let (payload, event) = do_update(&conn, input)?;
        if let Some(event) = event {
            emit_changed(&app, &event);
        }
        Ok(payload)
    })
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasDeleteResult {
    pub id: String,
    pub deleted: bool,
}

pub(crate) fn do_delete(
    conn: &Connection,
    id: &str,
) -> Result<CanvasDeleteResult, CanvasStoreError> {
    let deleted = canvas_store::delete_entry(conn, id)?;
    if !deleted {
        return Err(CanvasStoreError::not_found(format!(
            "Canvas {id} not found"
        )));
    }
    Ok(CanvasDeleteResult {
        id: id.to_string(),
        deleted: true,
    })
}

/// Permanently deletes a work (with its assets and frame shots) or an empty
/// folder. Archive stays the default workflow; this is an explicit action.
#[tauri::command(async)]
pub fn canvas_delete(
    store: State<'_, SessionStore>,
    locks: State<'_, CanvasWorkLocks>,
    app: AppHandle,
    id: String,
) -> Result<CanvasDeleteResult, CanvasStoreError> {
    locks.with_work_lock(&id, || {
        let conn = store.lock_conn().map_err(CanvasStoreError::unavailable)?;
        let result = do_delete(&conn, &id)?;
        emit_changed(
            &app,
            &CanvasChangedEvent::library(None, None, Some(now_millis())),
        );
        Ok(result)
    })
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CanvasVariablesInput {
    pub work_id: String,
    #[serde(default)]
    pub variables: Vec<CanvasVariable>,
}

pub(crate) fn do_set_variables(
    conn: &Connection,
    input: CanvasVariablesInput,
) -> Result<(CanvasEntryPayload, CanvasChangedEvent), CanvasStoreError> {
    let loaded = canvas_store::load_work(conn, &input.work_id)?;
    canvas_store::require_writable(conn, &loaded.row)?;
    let mut work = loaded.work.clone();
    work.variables = input.variables;
    let saved = canvas_store::persist_work(conn, &loaded.row, &work)?;
    let payload = CanvasEntryPayload::from_work(saved.work.clone(), false, saved.revision);
    let event = CanvasChangedEvent::work(
        &saved.work.id,
        saved.revision.max(0) as u64,
        saved.previous_updated_at,
        saved.updated_at,
    );
    Ok((payload, event))
}

#[tauri::command(async)]
pub fn canvas_set_variables(
    store: State<'_, SessionStore>,
    locks: State<'_, CanvasWorkLocks>,
    app: AppHandle,
    input: CanvasVariablesInput,
) -> Result<CanvasEntryPayload, CanvasStoreError> {
    let work_id = input.work_id.clone();
    locks.with_work_lock(&work_id, || {
        let conn = store.lock_conn().map_err(CanvasStoreError::unavailable)?;
        let (payload, event) = do_set_variables(&conn, input)?;
        emit_changed(&app, &event);
        Ok(payload)
    })
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CanvasDuplicateInput {
    pub id: String,
    pub new_id: String,
    #[serde(default)]
    pub title: Option<String>,
}

pub(crate) fn do_duplicate(
    conn: &Connection,
    input: CanvasDuplicateInput,
) -> Result<CanvasDuplicateResult, CanvasStoreError> {
    let result = canvas_store::duplicate_entry(conn, &input.id, &input.new_id, input.title)?;
    Ok(CanvasDuplicateResult {
        kind: result.kind,
        work: result.work,
        folder: result
            .folder
            .map(|folder| canvas_store::folder_value(&folder)),
        id_map: result.id_map,
        revision: result.revision,
    })
}

#[tauri::command(async)]
pub fn canvas_duplicate(
    store: State<'_, SessionStore>,
    locks: State<'_, CanvasWorkLocks>,
    app: AppHandle,
    input: CanvasDuplicateInput,
) -> Result<CanvasDuplicateResult, CanvasStoreError> {
    let source_id = input.id.clone();
    let new_id = input.new_id.clone();
    locks.with_work_locks(&[&source_id, &new_id], || {
        let conn = store.lock_conn().map_err(CanvasStoreError::unavailable)?;
        let result = do_duplicate(&conn, input)?;
        let updated_at = result
            .work
            .as_ref()
            .map(|work| work.updated_at)
            .or_else(|| {
                result
                    .folder
                    .as_ref()
                    .and_then(|folder| folder.get("updatedAt"))
                    .and_then(Value::as_i64)
            });
        emit_changed(
            &app,
            &CanvasChangedEvent::library(
                result.work.as_ref().map(|work| work.id.as_str()),
                Some(result.revision),
                updated_at,
            ),
        );
        Ok(result)
    })
}

// ---------------------------------------------------------------------------
// Shared helpers for work document mutations
// ---------------------------------------------------------------------------

fn conflict_revision(expected: u64, found: i64) -> CanvasStoreError {
    CanvasStoreError::conflict(format!(
        "Revision conflict: expected {expected}, found {found}"
    ))
}

fn check_expected_revision(expected: Option<u64>, found: i64) -> Result<(), CanvasStoreError> {
    if let Some(expected) = expected {
        if expected != found.max(0) as u64 {
            return Err(conflict_revision(expected, found));
        }
    }
    Ok(())
}

fn find_page_index(work: &CanvasWork, page_id: &str) -> Result<usize, CanvasStoreError> {
    work.pages
        .iter()
        .position(|page| page.id == page_id)
        .ok_or_else(|| CanvasStoreError::not_found(format!("Page {page_id} not found")))
}

fn find_frame_index(page: &CanvasPage, frame_id: &str) -> Result<usize, CanvasStoreError> {
    page.frames
        .iter()
        .position(|frame| frame.id == frame_id)
        .ok_or_else(|| CanvasStoreError::not_found(format!("Frame {frame_id} not found")))
}

fn validate_comment_text(text: &str) -> Result<String, CanvasStoreError> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Err(invalid("Comment text must not be empty"));
    }
    if trimmed.chars().count() > MAX_COMMENT_TEXT_CHARS {
        return Err(CanvasStoreError::limit(format!(
            "Comment text must be at most {MAX_COMMENT_TEXT_CHARS} characters"
        )));
    }
    if trimmed
        .chars()
        .any(|c| c.is_control() && c != '\n' && c != '\r' && c != '\t')
    {
        return Err(invalid("Comment text must not contain control characters"));
    }
    Ok(trimmed.to_string())
}

fn validate_page_color(value: &str) -> Result<String, CanvasStoreError> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.len() > 64 {
        return Err(invalid("Page color is invalid"));
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower == "transparent" {
        return Ok(trimmed.to_string());
    }
    if let Some(hex) = lower.strip_prefix('#') {
        if (3..=8).contains(&hex.len()) && hex.chars().all(|c| c.is_ascii_hexdigit()) {
            return Ok(trimmed.to_string());
        }
        return Err(invalid("Page color must be a hex color"));
    }
    let functional = lower.starts_with("rgb(")
        || lower.starts_with("rgba(")
        || lower.starts_with("hsl(")
        || lower.starts_with("hsla(");
    if functional
        && lower.ends_with(')')
        && lower
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "#%(),. /+-".contains(c))
    {
        return Ok(trimmed.to_string());
    }
    Err(invalid(
        "Page color must be a hex, rgb()/hsl() color or transparent",
    ))
}

fn validate_page_icon(value: &str) -> Result<String, CanvasStoreError> {
    let trimmed = value.trim();
    if trimmed.chars().count() > 16 || trimmed.chars().any(|c| c.is_control()) {
        return Err(invalid("Page icon must be at most 16 characters"));
    }
    Ok(trimmed.to_string())
}

fn validate_export_settings(
    page: &CanvasPage,
    settings: &BTreeMap<String, Vec<CanvasExportRow>>,
) -> Result<(), CanvasStoreError> {
    for (key, rows) in settings {
        if let Some(frame_id) = key.strip_prefix("frame:") {
            if !page.frames.iter().any(|frame| frame.id == frame_id) {
                return Err(invalid(format!(
                    "Export settings name missing frame {frame_id}"
                )));
            }
        } else if let Some(rest) = key.strip_prefix("layer:") {
            let mut parts = rest.splitn(2, ':');
            let frame_id = parts.next().unwrap_or_default();
            let layer_id = parts.next().unwrap_or_default();
            let Some(frame) = page.frames.iter().find(|frame| frame.id == frame_id) else {
                return Err(invalid(format!(
                    "Export settings name missing frame {frame_id}"
                )));
            };
            if layer_id.is_empty() || !frame.layers.nodes.iter().any(|node| node.id() == layer_id) {
                return Err(invalid(format!(
                    "Export settings name missing layer {layer_id}"
                )));
            }
        } else {
            return Err(invalid(format!(
                "Export settings key {key:?} must start with frame: or layer:"
            )));
        }
        if rows.len() > 32 {
            return Err(CanvasStoreError::limit(format!(
                "Export settings for {key} hold too many rows"
            )));
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub(crate) enum CanvasPageOperation {
    Add {
        page: CanvasPage,
    },
    Rename {
        page_id: String,
        title: String,
    },
    Delete {
        page_id: String,
    },
    Reorder {
        page_ids: Vec<String>,
    },
    SetIcon {
        page_id: String,
        icon: Option<String>,
    },
    SetColor {
        page_id: String,
        color: Option<String>,
    },
    AddDivider {
        id: String,
        before_page_id: Option<String>,
    },
    DeleteDivider {
        id: String,
    },
    /// Puts a page or divider right before `before_page_id` (null: last).
    Move {
        id: String,
        before_page_id: Option<String>,
    },
}

/// Moves a page or divider within the combined page/divider list. Dividers
/// anchor to the page that follows them; trailing dividers anchor to none.
fn move_page_list_item(
    work: &mut CanvasWork,
    id: &str,
    before_id: Option<&str>,
) -> Result<(), CanvasStoreError> {
    if before_id == Some(id) {
        return Ok(());
    }
    let page_ids: HashSet<String> = work.pages.iter().map(|page| page.id.clone()).collect();
    let mut above: HashMap<String, Vec<String>> = HashMap::new();
    let mut trailing: Vec<String> = Vec::new();
    for divider in &work.dividers {
        match &divider.before_page_id {
            Some(before) if page_ids.contains(before) => above
                .entry(before.clone())
                .or_default()
                .push(divider.id.clone()),
            _ => trailing.push(divider.id.clone()),
        }
    }
    // (true, id) for pages, (false, id) for dividers.
    let mut items: Vec<(bool, String)> = Vec::new();
    for page in &work.pages {
        if let Some(list) = above.get(&page.id) {
            for divider_id in list {
                items.push((false, divider_id.clone()));
            }
        }
        items.push((true, page.id.clone()));
    }
    for divider_id in trailing {
        items.push((false, divider_id));
    }
    let Some(position) = items.iter().position(|(_, item_id)| item_id == id) else {
        return Err(CanvasStoreError::not_found(format!(
            "Page or divider {id} not found"
        )));
    };
    let moving = items.remove(position);
    let insert_at = match before_id {
        None => items.len(),
        Some(before) => items
            .iter()
            .position(|(_, item_id)| item_id == before)
            .ok_or_else(|| CanvasStoreError::not_found(format!("Page {before} not found")))?,
    };
    items.insert(insert_at, moving);

    let mut pages_by_id: HashMap<String, CanvasPage> = work
        .pages
        .drain(..)
        .map(|page| (page.id.clone(), page))
        .collect();
    let mut next_pages: Vec<CanvasPage> = Vec::with_capacity(pages_by_id.len());
    let mut next_dividers: Vec<CanvasPageDivider> = Vec::new();
    let mut pending: Vec<String> = Vec::new();
    for (is_page, item_id) in items {
        if is_page {
            if let Some(page) = pages_by_id.remove(&item_id) {
                next_pages.push(page);
            }
            for divider_id in pending.drain(..) {
                next_dividers.push(CanvasPageDivider {
                    id: divider_id,
                    before_page_id: Some(item_id.clone()),
                });
            }
        } else {
            pending.push(item_id);
        }
    }
    for divider_id in pending {
        next_dividers.push(CanvasPageDivider {
            id: divider_id,
            before_page_id: None,
        });
    }
    work.pages = next_pages;
    work.dividers = next_dividers;
    Ok(())
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CanvasPagesInput {
    pub work_id: String,
    pub operations: Vec<CanvasPageOperation>,
}

pub(crate) fn do_change_pages(
    conn: &Connection,
    input: CanvasPagesInput,
) -> Result<(CanvasWorkResult, Option<CanvasChangedEvent>), CanvasStoreError> {
    if input.operations.is_empty() {
        return Err(invalid("No page operations were provided"));
    }
    canvas_store::transact(conn, |tx| {
        let loaded = canvas_store::load_work(tx, &input.work_id)?;
        canvas_store::require_writable(tx, &loaded.row)?;
        let mut work = loaded.work;
        let mut touched_page: Option<String> = None;
        for operation in input.operations {
            match operation {
                CanvasPageOperation::Add { page } => {
                    if work.pages.len() >= MAX_PAGES {
                        return Err(CanvasStoreError::limit(format!(
                            "A canvas holds at most {MAX_PAGES} pages"
                        )));
                    }
                    if work.pages.iter().any(|existing| existing.id == page.id) {
                        return Err(CanvasStoreError::invalid(format!(
                            "Duplicate page ID {}",
                            page.id
                        )));
                    }
                    touched_page = Some(page.id.clone());
                    work.pages.push(page);
                }
                CanvasPageOperation::Rename { page_id, title } => {
                    let trimmed = title.trim();
                    validate_title(trimmed, "Page title").map_err(invalid)?;
                    let index = find_page_index(&work, &page_id)?;
                    work.pages[index].title = trimmed.to_string();
                    touched_page = Some(page_id);
                }
                CanvasPageOperation::Delete { page_id } => {
                    if work.pages.len() <= 1 {
                        return Err(invalid("A canvas needs at least one page"));
                    }
                    let index = find_page_index(&work, &page_id)?;
                    work.pages.remove(index);
                    work.chats.retain(|chat| chat.page_id != page_id);
                    for divider in &mut work.dividers {
                        if divider.before_page_id.as_deref() == Some(page_id.as_str()) {
                            divider.before_page_id = None;
                        }
                    }
                    if work
                        .cover
                        .as_ref()
                        .is_some_and(|cover| cover.page_id == page_id)
                    {
                        work.cover = None;
                    }
                    touched_page = Some(page_id);
                }
                CanvasPageOperation::Reorder { page_ids } => {
                    if page_ids.len() != work.pages.len() {
                        return Err(invalid("Page order must list every page exactly once"));
                    }
                    let existing: HashSet<&str> =
                        work.pages.iter().map(|page| page.id.as_str()).collect();
                    let requested: HashSet<&str> = page_ids.iter().map(String::as_str).collect();
                    if existing != requested {
                        return Err(invalid("Page order must list every page exactly once"));
                    }
                    let mut by_id: HashMap<String, CanvasPage> = work
                        .pages
                        .into_iter()
                        .map(|page| (page.id.clone(), page))
                        .collect();
                    let mut reordered = Vec::with_capacity(page_ids.len());
                    for page_id in page_ids {
                        if let Some(page) = by_id.remove(&page_id) {
                            reordered.push(page);
                        }
                    }
                    work.pages = reordered;
                }
                CanvasPageOperation::SetIcon { page_id, icon } => {
                    let index = find_page_index(&work, &page_id)?;
                    let next = match icon {
                        Some(value) if !value.trim().is_empty() => {
                            Some(validate_page_icon(&value)?)
                        }
                        _ => None,
                    };
                    work.pages[index].icon = next;
                    touched_page = Some(page_id);
                }
                CanvasPageOperation::SetColor { page_id, color } => {
                    let index = find_page_index(&work, &page_id)?;
                    let next = match color {
                        Some(value) if !value.trim().is_empty() => {
                            Some(validate_page_color(&value)?)
                        }
                        _ => None,
                    };
                    work.pages[index].color = next;
                    touched_page = Some(page_id);
                }
                CanvasPageOperation::AddDivider { id, before_page_id } => {
                    if work.dividers.len() >= MAX_PAGE_DIVIDERS {
                        return Err(CanvasStoreError::limit(format!(
                            "A canvas holds at most {MAX_PAGE_DIVIDERS} page dividers"
                        )));
                    }
                    validate_id(&id, "Page divider ID").map_err(invalid)?;
                    if work.dividers.iter().any(|divider| divider.id == id) {
                        return Err(invalid(format!("Duplicate page divider ID {id}")));
                    }
                    if let Some(before) = &before_page_id {
                        find_page_index(&work, before)?;
                    }
                    work.dividers.push(CanvasPageDivider { id, before_page_id });
                }
                CanvasPageOperation::DeleteDivider { id } => {
                    let Some(position) = work.dividers.iter().position(|divider| divider.id == id)
                    else {
                        return Err(CanvasStoreError::not_found(format!(
                            "Page divider {id} not found"
                        )));
                    };
                    work.dividers.remove(position);
                }
                CanvasPageOperation::Move { id, before_page_id } => {
                    move_page_list_item(&mut work, &id, before_page_id.as_deref())?;
                }
            }
        }
        let saved = canvas_store::persist_work(tx, &loaded.row, &work)?;
        let mut event = CanvasChangedEvent::work(
            &saved.work.id,
            saved.revision.max(0) as u64,
            saved.previous_updated_at,
            saved.updated_at,
        );
        if let Some(page_id) = touched_page {
            event = event.with_page(&page_id);
        }
        Ok((CanvasWorkResult::new(saved, false), Some(event)))
    })
}

#[tauri::command(async)]
pub fn canvas_change_pages(
    store: State<'_, SessionStore>,
    locks: State<'_, CanvasWorkLocks>,
    app: AppHandle,
    input: CanvasPagesInput,
) -> Result<CanvasWorkResult, CanvasStoreError> {
    let work_id = input.work_id.clone();
    locks.with_work_lock(&work_id, || {
        let conn = store.lock_conn().map_err(CanvasStoreError::unavailable)?;
        let (result, event) = do_change_pages(&conn, input)?;
        if let Some(event) = event {
            emit_changed(&app, &event);
        }
        Ok(result)
    })
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CanvasFrameLayout {
    pub frame_id: String,
    #[serde(default)]
    pub x: Option<f64>,
    #[serde(default)]
    pub y: Option<f64>,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
    #[serde(default)]
    pub hidden: Option<bool>,
    #[serde(default)]
    pub locked: Option<bool>,
    #[serde(default)]
    pub title: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CanvasLayoutInput {
    pub work_id: String,
    pub page_id: String,
    #[serde(default)]
    pub expected_revision: Option<u64>,
    #[serde(default)]
    pub frames: Vec<CanvasFrameLayout>,
    #[serde(default)]
    pub frame_order: Option<Vec<String>>,
    #[serde(default, deserialize_with = "double_option")]
    pub page_color: Option<Option<String>>,
    #[serde(default, deserialize_with = "double_option")]
    pub export_settings: Option<Option<BTreeMap<String, Vec<CanvasExportRow>>>>,
    #[serde(default)]
    pub viewport: Option<DesignViewport>,
}

pub(crate) fn do_layout(
    conn: &Connection,
    input: CanvasLayoutInput,
) -> Result<(CanvasWorkResult, Option<CanvasChangedEvent>), CanvasStoreError> {
    canvas_store::transact(conn, |tx| {
        let loaded = canvas_store::load_work(tx, &input.work_id)?;
        canvas_store::require_writable(tx, &loaded.row)?;
        check_expected_revision(input.expected_revision, loaded.row.revision)?;
        let mut work = loaded.work;
        let page_index = find_page_index(&work, &input.page_id)?;

        if let Some(order) = &input.frame_order {
            let page = &work.pages[page_index];
            if order.len() != page.frames.len() {
                return Err(invalid(
                    "Frame order must list every frame on the page exactly once",
                ));
            }
            let existing: HashSet<&str> =
                page.frames.iter().map(|frame| frame.id.as_str()).collect();
            let requested: HashSet<&str> = order.iter().map(String::as_str).collect();
            if existing != requested {
                return Err(invalid(
                    "Frame order must list every frame on the page exactly once",
                ));
            }
        }

        {
            let page = &mut work.pages[page_index];
            for layout in &input.frames {
                let index = find_frame_index(page, &layout.frame_id)?;
                let frame = &mut page.frames[index];
                if let Some(x) = layout.x {
                    frame.x = x;
                }
                if let Some(y) = layout.y {
                    frame.y = y;
                }
                if let Some(width) = layout.width {
                    frame.width = width;
                }
                if let Some(height) = layout.height {
                    frame.height = height;
                }
                if let Some(hidden) = layout.hidden {
                    frame.hidden = Some(hidden);
                }
                if let Some(locked) = layout.locked {
                    frame.locked = Some(locked);
                }
                if let Some(title) = &layout.title {
                    let trimmed = title.trim();
                    validate_title(trimmed, "Frame title").map_err(invalid)?;
                    frame.title = trimmed.to_string();
                }
                validate_frame(frame).map_err(invalid)?;
            }
            if let Some(order) = &input.frame_order {
                let mut by_id: HashMap<String, DesignFrame> = page
                    .frames
                    .drain(..)
                    .map(|frame| (frame.id.clone(), frame))
                    .collect();
                for frame_id in order {
                    if let Some(frame) = by_id.remove(frame_id) {
                        page.frames.push(frame);
                    }
                }
            }
            if let Some(color) = &input.page_color {
                page.color = match color {
                    Some(value) if !value.trim().is_empty() => Some(validate_page_color(value)?),
                    _ => None,
                };
            }
            if let Some(settings) = &input.export_settings {
                match settings {
                    Some(value) => {
                        validate_export_settings(page, value)?;
                        page.export_settings = Some(value.clone());
                    }
                    None => page.export_settings = None,
                }
            }
            if let Some(viewport) = &input.viewport {
                validate_viewport(viewport).map_err(invalid)?;
                page.viewport = viewport.clone();
            }
        }

        let saved = canvas_store::persist_work(tx, &loaded.row, &work)?;
        let event = CanvasChangedEvent::work(
            &saved.work.id,
            saved.revision.max(0) as u64,
            saved.previous_updated_at,
            saved.updated_at,
        )
        .with_page(&input.page_id);
        Ok((CanvasWorkResult::new(saved, false), Some(event)))
    })
}

#[tauri::command(async)]
pub fn canvas_layout(
    store: State<'_, SessionStore>,
    locks: State<'_, CanvasWorkLocks>,
    app: AppHandle,
    input: CanvasLayoutInput,
) -> Result<CanvasWorkResult, CanvasStoreError> {
    let work_id = input.work_id.clone();
    locks.with_work_lock(&work_id, || {
        let conn = store.lock_conn().map_err(CanvasStoreError::unavailable)?;
        let (result, event) = do_layout(&conn, input)?;
        if let Some(event) = event {
            emit_changed(&app, &event);
        }
        Ok(result)
    })
}

// ---------------------------------------------------------------------------
// Put frame / restore frames
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CanvasPutFrameInput {
    pub work_id: String,
    pub page_id: String,
    #[serde(default)]
    pub frame_id: Option<String>,
    pub title: String,
    #[serde(default)]
    pub x: Option<f64>,
    #[serde(default)]
    pub y: Option<f64>,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
    pub html: String,
    #[serde(default)]
    pub css: Option<String>,
    #[serde(default)]
    pub expected_revision: Option<u64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasPutFrameResult {
    pub work: CanvasWork,
    pub frame: DesignFrame,
    pub dropped: Vec<String>,
    pub created: bool,
    pub revision: i64,
    pub updated_at: i64,
    pub previous_updated_at: i64,
}

pub(crate) fn do_put_frame(
    conn: &Connection,
    input: CanvasPutFrameInput,
) -> Result<(CanvasPutFrameResult, CanvasChangedEvent), CanvasStoreError> {
    let frame_id = match &input.frame_id {
        Some(id) => {
            validate_id(id, "Frame ID").map_err(invalid)?;
            id.clone()
        }
        None => fresh_id("f"),
    };
    validate_title(input.title.trim(), "Frame title").map_err(invalid)?;
    let imported = import_html(&input.html, input.css.as_deref()).map_err(invalid)?;
    let dropped: Vec<String> = imported
        .dropped
        .into_iter()
        .take(MAX_DROPPED_ENTRIES)
        .collect();

    canvas_store::transact(conn, |tx| {
        let loaded = canvas_store::load_work(tx, &input.work_id)?;
        canvas_store::require_writable(tx, &loaded.row)?;
        let mut work = loaded.work;
        let page_index = find_page_index(&work, &input.page_id)?;
        let page = &mut work.pages[page_index];
        let existing_index = page.frames.iter().position(|frame| frame.id == frame_id);
        let (revision, created) = if let Some(index) = existing_index {
            let existing = &page.frames[index];
            check_expected_revision(input.expected_revision, existing.revision as i64)?;
            (existing.revision + 1, false)
        } else {
            if page.frames.len() >= MAX_FRAMES_PER_PAGE {
                return Err(CanvasStoreError::limit(format!(
                    "A page holds at most {MAX_FRAMES_PER_PAGE} frames"
                )));
            }
            (1, true)
        };
        let frame = DesignFrame {
            id: frame_id.clone(),
            title: input.title.trim().to_string(),
            x: input.x.unwrap_or(0.0),
            y: input.y.unwrap_or(0.0),
            width: input.width.unwrap_or(1440),
            height: input.height.unwrap_or(900),
            revision,
            style: existing_index
                .map(|index| page.frames[index].style.clone())
                .unwrap_or(None),
            layers: imported.layers,
            last_layer_edit: None,
            hidden: existing_index.and_then(|index| page.frames[index].hidden),
            locked: existing_index.and_then(|index| page.frames[index].locked),
        };
        validate_frame(&frame).map_err(invalid)?;
        match existing_index {
            Some(index) => page.frames[index] = frame.clone(),
            None => page.frames.push(frame.clone()),
        }
        let saved = canvas_store::persist_work(tx, &loaded.row, &work)?;
        let event = CanvasChangedEvent::work(
            &saved.work.id,
            frame.revision,
            saved.previous_updated_at,
            saved.updated_at,
        )
        .with_page(&input.page_id)
        .with_frame(&frame_id);
        Ok((
            CanvasPutFrameResult {
                work: saved.work,
                frame,
                dropped,
                created,
                revision: saved.revision,
                updated_at: saved.updated_at,
                previous_updated_at: saved.previous_updated_at,
            },
            event,
        ))
    })
}

#[tauri::command(async)]
pub fn canvas_put_frame(
    store: State<'_, SessionStore>,
    locks: State<'_, CanvasWorkLocks>,
    app: AppHandle,
    input: CanvasPutFrameInput,
) -> Result<CanvasPutFrameResult, CanvasStoreError> {
    let work_id = input.work_id.clone();
    locks.with_work_lock(&work_id, || {
        let conn = store.lock_conn().map_err(CanvasStoreError::unavailable)?;
        let (result, event) = do_put_frame(&conn, input)?;
        emit_changed(&app, &event);
        Ok(result)
    })
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasRestoreFramesInput {
    pub work_id: String,
    pub page_id: String,
    #[serde(default)]
    pub frames: Vec<DesignFrame>,
    #[serde(default)]
    pub remove_frame_ids: Vec<String>,
    #[serde(default)]
    pub expected_revision: Option<u64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasRestoreFramesResult {
    pub work: CanvasWork,
    pub frames: Vec<DesignFrame>,
    pub removed_frame_ids: Vec<String>,
    pub revision: i64,
    pub updated_at: i64,
    pub previous_updated_at: i64,
}

fn do_restore_frames(
    conn: &Connection,
    input: CanvasRestoreFramesInput,
) -> Result<(CanvasRestoreFramesResult, CanvasChangedEvent), CanvasStoreError> {
    canvas_store::transact(conn, |tx| {
        let loaded = canvas_store::load_work(tx, &input.work_id)?;
        canvas_store::require_writable(tx, &loaded.row)?;
        check_expected_revision(input.expected_revision, loaded.row.revision)?;
        let mut work = loaded.work;
        let page_index = find_page_index(&work, &input.page_id)?;
        let mut removed: Vec<String> = Vec::new();
        {
            let page = &mut work.pages[page_index];
            for frame_id in &input.remove_frame_ids {
                if let Some(index) = page.frames.iter().position(|frame| frame.id == *frame_id) {
                    page.frames.remove(index);
                    page.comments.retain(|thread| thread.frame_id != *frame_id);
                    if page
                        .export_settings
                        .as_ref()
                        .is_some_and(|settings| settings.contains_key(&format!("frame:{frame_id}")))
                    {
                        if let Some(settings) = page.export_settings.as_mut() {
                            settings.remove(&format!("frame:{frame_id}"));
                        }
                    }
                    removed.push(frame_id.clone());
                }
            }
            let mut restored: Vec<DesignFrame> = Vec::new();
            for frame in input.frames {
                validate_id(&frame.id, "Frame ID").map_err(invalid)?;
                let existing_index = page.frames.iter().position(|item| item.id == frame.id);
                let mut next = frame;
                if let Some(index) = existing_index {
                    next.revision = page.frames[index].revision + 1;
                    validate_frame(&next).map_err(invalid)?;
                    page.frames[index] = next.clone();
                } else {
                    if page.frames.len() >= MAX_FRAMES_PER_PAGE {
                        return Err(CanvasStoreError::limit(format!(
                            "A page holds at most {MAX_FRAMES_PER_PAGE} frames"
                        )));
                    }
                    if next.revision == 0 {
                        next.revision = 1;
                    }
                    validate_frame(&next).map_err(invalid)?;
                    page.frames.push(next.clone());
                }
                restored.push(next);
            }
            let saved = canvas_store::persist_work(tx, &loaded.row, &work)?;
            let event = CanvasChangedEvent::work(
                &saved.work.id,
                saved.revision.max(0) as u64,
                saved.previous_updated_at,
                saved.updated_at,
            )
            .with_page(&input.page_id);
            Ok((
                CanvasRestoreFramesResult {
                    work: saved.work,
                    frames: restored,
                    removed_frame_ids: removed,
                    revision: saved.revision,
                    updated_at: saved.updated_at,
                    previous_updated_at: saved.previous_updated_at,
                },
                event,
            ))
        }
    })
}

#[tauri::command(async)]
pub fn canvas_restore_frames(
    store: State<'_, SessionStore>,
    locks: State<'_, CanvasWorkLocks>,
    app: AppHandle,
    input: CanvasRestoreFramesInput,
) -> Result<CanvasRestoreFramesResult, CanvasStoreError> {
    let work_id = input.work_id.clone();
    locks.with_work_lock(&work_id, || {
        let conn = store.lock_conn().map_err(CanvasStoreError::unavailable)?;
        let (result, event) = do_restore_frames(&conn, input)?;
        emit_changed(&app, &event);
        Ok(result)
    })
}

// ---------------------------------------------------------------------------
// Layer edits
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasEditLayersResult {
    pub work: CanvasWork,
    /// Frame revision after the edit.
    pub revision: u64,
    pub work_revision: i64,
    pub updated_at: i64,
    pub previous_updated_at: i64,
    pub created_node_ids: Vec<String>,
    pub dropped: Vec<String>,
    pub duplicates: Vec<vibegrid_app::canvas::model::DesignLayerDuplicate>,
    /// `null` when the delta exceeded the event size budget; clients refetch.
    pub delta: Option<Vec<CanvasLayerDelta>>,
}

fn edit_error(error: String) -> CanvasStoreError {
    if error.starts_with("Revision conflict") || error.starts_with("Mutation ID") {
        CanvasStoreError::conflict(error)
    } else {
        invalid(error)
    }
}

pub(crate) fn do_edit_layers(
    conn: &Connection,
    input: CanvasEditLayersInput,
) -> Result<(CanvasEditLayersResult, Option<CanvasChangedEvent>), CanvasStoreError> {
    canvas_store::transact(conn, |tx| {
        let loaded = canvas_store::load_work(tx, &input.work_id)?;
        canvas_store::require_writable(tx, &loaded.row)?;
        let mut work = loaded.work;
        let page_index = find_page_index(&work, &input.page_id)?;
        let frame_index = find_frame_index(&work.pages[page_index], &input.frame_id)?;
        let original_revision = work.pages[page_index].frames[frame_index].revision;
        let outcome = {
            let frame = &mut work.pages[page_index].frames[frame_index];
            apply_layer_edits(frame, &input).map_err(edit_error)?
        };
        let replayed = outcome.revision == original_revision && outcome.delta.is_empty();
        if replayed {
            return Ok((
                CanvasEditLayersResult {
                    work,
                    revision: outcome.revision,
                    work_revision: loaded.row.revision,
                    updated_at: loaded.row.updated_at,
                    previous_updated_at: loaded.row.updated_at,
                    created_node_ids: outcome.created_node_ids,
                    dropped: outcome.dropped,
                    duplicates: outcome.duplicates,
                    delta: Some(Vec::new()),
                },
                None,
            ));
        }
        let delta_json_len = serde_json::to_vec(&outcome.delta)
            .map(|bytes| bytes.len())
            .unwrap_or(usize::MAX);
        let delta = if delta_json_len <= MAX_DELTA_BYTES {
            Some(outcome.delta.clone())
        } else {
            None
        };
        let saved = canvas_store::persist_work(tx, &loaded.row, &work)?;
        let mut event = CanvasChangedEvent::work(
            &saved.work.id,
            outcome.revision,
            saved.previous_updated_at,
            saved.updated_at,
        )
        .with_page(&input.page_id)
        .with_frame(&input.frame_id);
        event.mutation_id = Some(input.mutation_id.clone());
        event.delta = delta.clone();
        Ok((
            CanvasEditLayersResult {
                work: saved.work,
                revision: outcome.revision,
                work_revision: saved.revision,
                updated_at: saved.updated_at,
                previous_updated_at: saved.previous_updated_at,
                created_node_ids: outcome.created_node_ids,
                dropped: outcome.dropped,
                duplicates: outcome.duplicates,
                delta,
            },
            Some(event),
        ))
    })
}

#[tauri::command(async)]
pub fn canvas_edit_layers(
    store: State<'_, SessionStore>,
    locks: State<'_, CanvasWorkLocks>,
    app: AppHandle,
    input: CanvasEditLayersInput,
) -> Result<CanvasEditLayersResult, CanvasStoreError> {
    let work_id = input.work_id.clone();
    locks.with_work_lock(&work_id, || {
        let conn = store.lock_conn().map_err(CanvasStoreError::unavailable)?;
        let (result, event) = do_edit_layers(&conn, input)?;
        if let Some(event) = event {
            emit_changed(&app, &event);
        }
        Ok(result)
    })
}

// ---------------------------------------------------------------------------
// Code export
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CanvasReadCodeInput {
    pub work_id: String,
    pub page_id: String,
    pub frame_id: String,
    pub format: String,
    #[serde(default)]
    pub layer_id: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasReadCodeResult {
    pub code: String,
    pub format: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layer_id: Option<String>,
    /// `:root { --name: value; }` block for the work's design tokens, when
    /// the work defines variables.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tokens_css: Option<String>,
}

fn parse_code_format(format: &str) -> Result<CodeFormat, CanvasStoreError> {
    match format.trim().to_ascii_lowercase().as_str() {
        "react" | "react_inline" | "react-inline" => Ok(CodeFormat::ReactInline),
        "tailwind" => Ok(CodeFormat::Tailwind),
        other => Err(invalid(format!(
            "Unknown code format {other} (use react_inline or tailwind)"
        ))),
    }
}

pub(crate) fn do_read_code(
    conn: &Connection,
    input: CanvasReadCodeInput,
) -> Result<CanvasReadCodeResult, CanvasStoreError> {
    let format = parse_code_format(&input.format)?;
    let loaded = canvas_store::load_work(conn, &input.work_id)?;
    let page_index = find_page_index(&loaded.work, &input.page_id)?;
    let frame_index = find_frame_index(&loaded.work.pages[page_index], &input.frame_id)?;
    let frame = &loaded.work.pages[page_index].frames[frame_index];
    let variables = &loaded.work.variables;
    let code = export_code_with_variables(frame, format, input.layer_id.as_deref(), variables)
        .map_err(|error| {
            if error.contains("not found") {
                CanvasStoreError::not_found(error)
            } else {
                invalid(error)
            }
        })?;
    let tokens = tokens_css(variables);
    Ok(CanvasReadCodeResult {
        code,
        format: match format {
            CodeFormat::ReactInline => "react_inline".into(),
            CodeFormat::Tailwind => "tailwind".into(),
        },
        layer_id: input.layer_id,
        tokens_css: if tokens.is_empty() {
            None
        } else {
            Some(tokens)
        },
    })
}

#[tauri::command(async)]
pub fn canvas_read_code(
    store: State<'_, SessionStore>,
    input: CanvasReadCodeInput,
) -> Result<CanvasReadCodeResult, CanvasStoreError> {
    let conn = store.lock_conn().map_err(CanvasStoreError::unavailable)?;
    do_read_code(&conn, input)
}

// ---------------------------------------------------------------------------
// Git-aware workspace export
// ---------------------------------------------------------------------------

const MAX_EXPORT_FILE_BYTES: usize = 512 * 1024;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasExportToWorkspaceInput {
    pub work_id: String,
    pub page_id: String,
    pub frame_id: String,
    #[serde(default)]
    pub format: Option<String>,
    #[serde(default)]
    pub layer_id: Option<String>,
    pub directory: String,
    #[serde(default)]
    pub file_name: Option<String>,
    #[serde(default)]
    pub include_tokens: Option<bool>,
    #[serde(default)]
    pub checkpoint: Option<bool>,
    #[serde(default)]
    pub session_id: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasWorkspaceFile {
    pub path: String,
    pub relative: String,
    pub created: bool,
    pub changed: bool,
    pub bytes: usize,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasExportCheckpoint {
    pub requested: bool,
    pub created: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasExportToWorkspaceResult {
    pub directory: String,
    pub format: String,
    pub files: Vec<CanvasWorkspaceFile>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tokens_css: Option<String>,
    pub checkpoint: CanvasExportCheckpoint,
}

fn sanitize_export_stem(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    let stripped = trimmed
        .strip_suffix(".tsx")
        .or_else(|| trimmed.strip_suffix(".jsx"))
        .or_else(|| trimmed.strip_suffix(".ts"))
        .unwrap_or(trimmed);
    let base = stripped
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(stripped)
        .trim();
    let mut cleaned = String::new();
    for ch in base.chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_') {
            cleaned.push(ch);
        } else if !cleaned.is_empty() && !cleaned.ends_with('-') {
            cleaned.push('-');
        }
    }
    let cleaned = cleaned.trim_matches('-').to_string();
    if cleaned.is_empty() {
        return None;
    }
    Some(cleaned.chars().take(80).collect())
}

fn write_export_file(
    directory: &std::path::Path,
    relative: &str,
    content: &str,
) -> Result<(), CanvasStoreError> {
    if relative.contains('/') || relative.contains('\\') || relative.contains("..") {
        return Err(invalid("Export file name is invalid"));
    }
    let target = directory.join(relative);
    let temp = directory.join(format!(".{relative}.tmp-{}", uuid::Uuid::new_v4().simple()));
    std::fs::write(&temp, content.as_bytes()).map_err(|error| {
        CanvasStoreError::unavailable(format!("Could not write {relative}: {error}"))
    })?;
    if let Err(error) = std::fs::rename(&temp, &target) {
        let _ = std::fs::remove_file(&temp);
        return Err(CanvasStoreError::unavailable(format!(
            "Could not write {relative}: {error}"
        )));
    }
    Ok(())
}

pub(crate) fn do_export_to_workspace(
    conn: &Connection,
    input: &CanvasExportToWorkspaceInput,
    checkpoints: Option<&crate::checkpoint::CheckpointStore>,
) -> Result<CanvasExportToWorkspaceResult, CanvasStoreError> {
    let format = parse_code_format(input.format.as_deref().unwrap_or("react_inline"))?;
    let loaded = canvas_store::load_work(conn, &input.work_id)?;
    let page_index = find_page_index(&loaded.work, &input.page_id)?;
    let frame_index = find_frame_index(&loaded.work.pages[page_index], &input.frame_id)?;
    let frame = &loaded.work.pages[page_index].frames[frame_index];
    let code = export_code_with_variables(
        frame,
        format,
        input.layer_id.as_deref(),
        &loaded.work.variables,
    )
    .map_err(|error| {
        if error.contains("not found") {
            CanvasStoreError::not_found(error)
        } else {
            invalid(error)
        }
    })?;
    if code.len() > MAX_EXPORT_FILE_BYTES {
        return Err(CanvasStoreError::limit(format!(
            "Exported code exceeds {MAX_EXPORT_FILE_BYTES} bytes"
        )));
    }
    let raw_dir = input.directory.trim();
    if raw_dir.is_empty() {
        return Err(invalid("Export directory is required"));
    }
    let directory = crate::fs::expand_home(raw_dir);
    if !directory.is_absolute() {
        return Err(invalid("Export directory must be an absolute path"));
    }
    if !directory.is_dir() {
        return Err(invalid(format!(
            "Export directory {} is not a directory",
            directory.display()
        )));
    }
    let canonical = directory
        .canonicalize()
        .map_err(|error| invalid(format!("Export directory is invalid: {error}")))?;
    let stem = match input
        .file_name
        .as_deref()
        .map(str::trim)
        .filter(|name| !name.is_empty())
    {
        Some(name) => {
            sanitize_export_stem(name).ok_or_else(|| invalid("Export file name is invalid"))?
        }
        None => sanitize_export_stem(&vibegrid_app::canvas::code::component_name(&frame.title))
            .unwrap_or_else(|| "Design".to_string()),
    };
    let tokens = tokens_css(&loaded.work.variables);
    let mut files_to_write: Vec<(String, String)> = vec![(format!("{stem}.tsx"), code)];
    if input.include_tokens.unwrap_or(true) && !tokens.is_empty() {
        files_to_write.push(("design-tokens.css".to_string(), tokens.clone()));
    }
    struct Planned {
        path: std::path::PathBuf,
        relative: String,
        content: String,
        created: bool,
        changed: bool,
    }
    let mut planned = Vec::with_capacity(files_to_write.len());
    for (relative, content) in files_to_write {
        let path = canonical.join(&relative);
        let existing = std::fs::read_to_string(&path).ok();
        let created = !path.exists();
        let changed = existing.as_deref() != Some(content.as_str());
        planned.push(Planned {
            path,
            relative,
            content,
            created,
            changed,
        });
    }
    let abs_paths: Vec<String> = planned
        .iter()
        .map(|item| item.path.to_string_lossy().into_owned())
        .collect();
    let dir_string = canonical.to_string_lossy().into_owned();
    let mut checkpoint = CanvasExportCheckpoint {
        requested: input.checkpoint.unwrap_or(false),
        created: false,
        reason: None,
    };
    let session_id = input
        .session_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let mut checkpoint_ready = false;
    if checkpoint.requested {
        match (checkpoints, session_id) {
            (Some(store), Some(session_id)) => {
                match store.checkpoint_before_export(session_id, &dir_string, &abs_paths) {
                    Ok(true) => checkpoint_ready = true,
                    Ok(false) => {
                        checkpoint.reason =
                            Some("Skipped: the folder has no git HEAD to checkpoint".into());
                    }
                    Err(error) => {
                        checkpoint.reason = Some(format!("Skipped: {error}"));
                    }
                }
            }
            (_, None) => {
                checkpoint.reason = Some("Skipped: no active chat session".into());
            }
            _ => {
                checkpoint.reason = Some("Skipped: checkpoints are unavailable".into());
            }
        }
    }
    let mut files = Vec::with_capacity(planned.len());
    for item in &planned {
        if item.changed {
            write_export_file(&canonical, &item.relative, &item.content)?;
        }
        files.push(CanvasWorkspaceFile {
            path: item.path.to_string_lossy().into_owned(),
            relative: item.relative.clone(),
            created: item.created,
            changed: item.changed,
            bytes: item.content.len(),
        });
    }
    if checkpoint_ready {
        if let (Some(store), Some(session_id)) = (checkpoints, session_id) {
            match store.checkpoint_after_export(session_id, &dir_string, &abs_paths) {
                Ok(()) => checkpoint.created = true,
                Err(error) => {
                    checkpoint.reason = Some(format!("Checkpoint capture failed: {error}"));
                }
            }
        }
    }
    Ok(CanvasExportToWorkspaceResult {
        directory: dir_string,
        format: match format {
            CodeFormat::ReactInline => "react_inline".into(),
            CodeFormat::Tailwind => "tailwind".into(),
        },
        files,
        tokens_css: if tokens.is_empty() {
            None
        } else {
            Some(tokens)
        },
        checkpoint,
    })
}

#[tauri::command(async)]
pub fn canvas_export_to_workspace(
    store: State<'_, SessionStore>,
    locks: State<'_, CanvasWorkLocks>,
    checkpoints: State<'_, crate::checkpoint::CheckpointStore>,
    input: CanvasExportToWorkspaceInput,
) -> Result<CanvasExportToWorkspaceResult, CanvasStoreError> {
    let work_id = input.work_id.clone();
    locks.with_work_lock(&work_id, || {
        let conn = store.lock_conn().map_err(CanvasStoreError::unavailable)?;
        do_export_to_workspace(&conn, &input, Some(checkpoints.inner()))
    })
}

// ---------------------------------------------------------------------------
// Chat binding and selection
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CanvasBindChatInput {
    pub work_id: String,
    pub thread_id: String,
    pub page_id: String,
    #[serde(default)]
    pub used_at: Option<i64>,
}

pub(crate) fn do_bind_chat(
    conn: &Connection,
    input: CanvasBindChatInput,
) -> Result<(CanvasWorkResult, CanvasChangedEvent), CanvasStoreError> {
    let thread_id = input.thread_id.trim();
    if thread_id.is_empty() || thread_id.len() > 128 {
        return Err(invalid("Chat thread ID is invalid"));
    }
    canvas_store::transact(conn, |tx| {
        let loaded = canvas_store::load_work(tx, &input.work_id)?;
        canvas_store::require_writable(tx, &loaded.row)?;
        let mut work = loaded.work;
        let _ = find_page_index(&work, &input.page_id)?;
        let used_at = input.used_at.unwrap_or_else(now_millis);
        if let Some(chat) = work
            .chats
            .iter_mut()
            .find(|chat| chat.thread_id == thread_id)
        {
            chat.page_id = input.page_id.clone();
            chat.used_at = used_at;
        } else {
            if work.chats.len() >= MAX_CHATS_PER_WORK {
                return Err(CanvasStoreError::limit(format!(
                    "A canvas holds at most {MAX_CHATS_PER_WORK} chat links"
                )));
            }
            work.chats.push(CanvasChatLink {
                thread_id: thread_id.to_string(),
                page_id: input.page_id.clone(),
                used_at,
            });
        }
        let saved = canvas_store::persist_work(tx, &loaded.row, &work)?;
        let event = CanvasChangedEvent::work(
            &saved.work.id,
            saved.revision.max(0) as u64,
            saved.previous_updated_at,
            saved.updated_at,
        )
        .with_page(&input.page_id);
        Ok((CanvasWorkResult::new(saved, false), event))
    })
}

#[tauri::command(async)]
pub fn canvas_bind_chat(
    store: State<'_, SessionStore>,
    locks: State<'_, CanvasWorkLocks>,
    app: AppHandle,
    input: CanvasBindChatInput,
) -> Result<CanvasWorkResult, CanvasStoreError> {
    let work_id = input.work_id.clone();
    locks.with_work_lock(&work_id, || {
        let conn = store.lock_conn().map_err(CanvasStoreError::unavailable)?;
        let (result, event) = do_bind_chat(&conn, input)?;
        emit_changed(&app, &event);
        Ok(result)
    })
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChatSelection {
    pub thread_id: String,
    pub work_id: String,
    pub page_id: String,
    pub frame_ids: Vec<String>,
    pub layer_ids: Vec<String>,
    pub updated_at: i64,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatSelectionInput {
    pub thread_id: String,
    pub work_id: String,
    pub page_id: String,
    #[serde(default)]
    pub frame_ids: Vec<String>,
    #[serde(default)]
    pub layer_ids: Vec<String>,
}

#[derive(Default)]
pub struct ChatSelectionStore {
    selections: Mutex<HashMap<String, ChatSelection>>,
}

impl ChatSelectionStore {
    #[allow(dead_code)]
    pub fn get(&self, thread_id: &str) -> Option<ChatSelection> {
        self.selections
            .lock()
            .ok()
            .and_then(|map| map.get(thread_id).cloned())
    }
}

fn validate_selection(
    conn: &Connection,
    input: &ChatSelectionInput,
) -> Result<Option<ChatSelection>, CanvasStoreError> {
    let thread_id = input.thread_id.trim();
    if thread_id.is_empty() || thread_id.len() > 128 {
        return Err(invalid("Chat thread ID is invalid"));
    }
    if input.frame_ids.is_empty() && input.layer_ids.is_empty() {
        return Ok(None);
    }
    let loaded = canvas_store::load_work(conn, &input.work_id)?;
    let link = loaded
        .work
        .chats
        .iter()
        .find(|chat| chat.thread_id == thread_id)
        .ok_or_else(|| {
            invalid(format!(
                "Chat {thread_id} is not linked to canvas {}",
                input.work_id
            ))
        })?;
    if link.page_id != input.page_id {
        return Err(invalid(format!(
            "Chat {thread_id} is linked to page {}",
            link.page_id
        )));
    }
    let page = loaded
        .work
        .pages
        .iter()
        .find(|page| page.id == input.page_id)
        .ok_or_else(|| CanvasStoreError::not_found(format!("Page {} not found", input.page_id)))?;
    let mut frame_ids: Vec<String> = Vec::new();
    for frame_id in &input.frame_ids {
        if !page.frames.iter().any(|frame| frame.id == *frame_id) {
            return Err(CanvasStoreError::not_found(format!(
                "Frame {frame_id} not found"
            )));
        }
        if !frame_ids.contains(frame_id) {
            frame_ids.push(frame_id.clone());
        }
    }
    let mut layer_ids: Vec<String> = Vec::new();
    let search_frames: Vec<&DesignFrame> = if frame_ids.is_empty() {
        page.frames.iter().collect()
    } else {
        page.frames
            .iter()
            .filter(|frame| frame_ids.contains(&frame.id))
            .collect()
    };
    for layer_id in &input.layer_ids {
        if !search_frames
            .iter()
            .any(|frame| frame.layers.nodes.iter().any(|node| node.id() == layer_id))
        {
            return Err(CanvasStoreError::not_found(format!(
                "Layer {layer_id} not found in the selected frames"
            )));
        }
        if !layer_ids.contains(layer_id) {
            layer_ids.push(layer_id.clone());
        }
    }
    Ok(Some(ChatSelection {
        thread_id: thread_id.to_string(),
        work_id: input.work_id.clone(),
        page_id: input.page_id.clone(),
        frame_ids,
        layer_ids,
        updated_at: now_millis(),
    }))
}

#[tauri::command(async)]
pub fn canvas_set_chat_selection(
    store: State<'_, SessionStore>,
    selections: State<'_, ChatSelectionStore>,
    input: ChatSelectionInput,
) -> Result<Option<ChatSelection>, CanvasStoreError> {
    let conn = store.lock_conn().map_err(CanvasStoreError::unavailable)?;
    let selection = validate_selection(&conn, &input)?;
    let mut map = selections
        .selections
        .lock()
        .map_err(|_| CanvasStoreError::unavailable("Chat selection store is locked"))?;
    match &selection {
        Some(value) => {
            map.insert(value.thread_id.clone(), value.clone());
        }
        None => {
            map.remove(input.thread_id.trim());
        }
    }
    Ok(selection)
}

// ---------------------------------------------------------------------------
// Comments
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub(crate) enum CommentOperation {
    Create {
        thread_id: String,
        frame_id: String,
        #[serde(default)]
        layer_id: Option<String>,
        x: f64,
        y: f64,
        message_id: String,
        #[serde(default)]
        author: Option<CanvasCommentAuthor>,
        text: String,
    },
    Reply {
        thread_id: String,
        message_id: String,
        #[serde(default)]
        author: Option<CanvasCommentAuthor>,
        text: String,
    },
    Edit {
        thread_id: String,
        message_id: String,
        text: String,
    },
    Delete {
        thread_id: String,
        #[serde(default)]
        message_id: Option<String>,
    },
    Resolve {
        thread_id: String,
    },
    Reopen {
        thread_id: String,
    },
    Move {
        thread_id: String,
        x: f64,
        y: f64,
        #[serde(default, deserialize_with = "double_option")]
        layer_id: Option<Option<String>>,
    },
    MarkRead {
        #[serde(default)]
        thread_id: Option<String>,
    },
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CanvasCommentsInput {
    pub work_id: String,
    pub page_id: String,
    pub operation: CommentOperation,
}

fn check_comment_position(x: f64, y: f64) -> Result<(), CanvasStoreError> {
    if !x.is_finite() || !y.is_finite() || x.abs() > MAX_COORDINATE || y.abs() > MAX_COORDINATE {
        return Err(invalid("Comment position must be a finite coordinate"));
    }
    Ok(())
}

fn comment_thread_index(page: &CanvasPage, thread_id: &str) -> Result<usize, CanvasStoreError> {
    page.comments
        .iter()
        .position(|thread| thread.id == thread_id)
        .ok_or_else(|| CanvasStoreError::not_found(format!("Comment thread {thread_id} not found")))
}

pub(crate) fn do_change_comments(
    conn: &Connection,
    input: CanvasCommentsInput,
) -> Result<(CanvasWorkResult, CanvasChangedEvent), CanvasStoreError> {
    canvas_store::transact(conn, |tx| {
        let loaded = canvas_store::load_work(tx, &input.work_id)?;
        canvas_store::require_writable(tx, &loaded.row)?;
        let mut work = loaded.work;
        let page_index = find_page_index(&work, &input.page_id)?;
        let now = now_millis();
        {
            let page = &mut work.pages[page_index];
            match input.operation {
                CommentOperation::Create {
                    thread_id,
                    frame_id,
                    layer_id,
                    x,
                    y,
                    message_id,
                    author,
                    text,
                } => {
                    validate_id(&thread_id, "Comment thread ID").map_err(invalid)?;
                    validate_id(&message_id, "Comment message ID").map_err(invalid)?;
                    check_comment_position(x, y)?;
                    let text = validate_comment_text(&text)?;
                    if page.comments.len() >= MAX_COMMENT_THREADS {
                        return Err(CanvasStoreError::limit(format!(
                            "A page holds at most {MAX_COMMENT_THREADS} comment threads"
                        )));
                    }
                    if page.comments.iter().any(|thread| thread.id == thread_id) {
                        return Err(CanvasStoreError::conflict(format!(
                            "Comment thread {thread_id} already exists"
                        )));
                    }
                    let frame = page
                        .frames
                        .iter()
                        .find(|frame| frame.id == frame_id)
                        .ok_or_else(|| {
                            CanvasStoreError::not_found(format!("Frame {frame_id} not found"))
                        })?;
                    if let Some(layer_id) = &layer_id {
                        if !frame.layers.nodes.iter().any(|node| node.id() == layer_id) {
                            return Err(CanvasStoreError::not_found(format!(
                                "Layer {layer_id} not found"
                            )));
                        }
                    }
                    page.comments.push(CanvasCommentThread {
                        id: thread_id,
                        frame_id,
                        layer_id,
                        x,
                        y,
                        status: CanvasCommentStatus::Open,
                        created_at: now,
                        updated_at: now,
                        read_at: None,
                        messages: vec![CanvasCommentMessage {
                            id: message_id,
                            author: author.unwrap_or(CanvasCommentAuthor::User),
                            text,
                            created_at: now,
                        }],
                    });
                }
                CommentOperation::Reply {
                    thread_id,
                    message_id,
                    author,
                    text,
                } => {
                    validate_id(&message_id, "Comment message ID").map_err(invalid)?;
                    let text = validate_comment_text(&text)?;
                    let index = comment_thread_index(page, &thread_id)?;
                    let thread = &mut page.comments[index];
                    if thread.messages.len() >= MAX_COMMENT_MESSAGES {
                        return Err(CanvasStoreError::limit(format!(
                            "A comment thread holds at most {MAX_COMMENT_MESSAGES} messages"
                        )));
                    }
                    if thread
                        .messages
                        .iter()
                        .any(|message| message.id == message_id)
                    {
                        return Err(CanvasStoreError::conflict(format!(
                            "Comment message {message_id} already exists"
                        )));
                    }
                    thread.messages.push(CanvasCommentMessage {
                        id: message_id,
                        author: author.unwrap_or(CanvasCommentAuthor::User),
                        text,
                        created_at: now,
                    });
                    thread.updated_at = now;
                }
                CommentOperation::Edit {
                    thread_id,
                    message_id,
                    text,
                } => {
                    let text = validate_comment_text(&text)?;
                    let index = comment_thread_index(page, &thread_id)?;
                    let thread = &mut page.comments[index];
                    let message = thread
                        .messages
                        .iter_mut()
                        .find(|message| message.id == message_id)
                        .ok_or_else(|| {
                            CanvasStoreError::not_found(format!(
                                "Comment message {message_id} not found"
                            ))
                        })?;
                    message.text = text;
                    thread.updated_at = now;
                }
                CommentOperation::Delete {
                    thread_id,
                    message_id,
                } => {
                    let index = comment_thread_index(page, &thread_id)?;
                    match message_id {
                        Some(message_id) => {
                            let thread = &mut page.comments[index];
                            let before = thread.messages.len();
                            thread.messages.retain(|message| message.id != message_id);
                            if thread.messages.len() == before {
                                return Err(CanvasStoreError::not_found(format!(
                                    "Comment message {message_id} not found"
                                )));
                            }
                            if thread.messages.is_empty() {
                                page.comments.remove(index);
                            } else {
                                thread.updated_at = now;
                            }
                        }
                        None => {
                            page.comments.remove(index);
                        }
                    }
                }
                CommentOperation::Resolve { thread_id } => {
                    let index = comment_thread_index(page, &thread_id)?;
                    let thread = &mut page.comments[index];
                    thread.status = CanvasCommentStatus::Resolved;
                    thread.updated_at = now;
                }
                CommentOperation::Reopen { thread_id } => {
                    let index = comment_thread_index(page, &thread_id)?;
                    let thread = &mut page.comments[index];
                    thread.status = CanvasCommentStatus::Open;
                    thread.updated_at = now;
                }
                CommentOperation::Move {
                    thread_id,
                    x,
                    y,
                    layer_id,
                } => {
                    check_comment_position(x, y)?;
                    let index = comment_thread_index(page, &thread_id)?;
                    let thread = &page.comments[index];
                    let frame_id = thread.frame_id.clone();
                    let layer_changed = layer_id.clone();
                    if let Some(Some(layer_id)) = &layer_changed {
                        let frame = page
                            .frames
                            .iter()
                            .find(|frame| frame.id == frame_id)
                            .ok_or_else(|| {
                                CanvasStoreError::not_found(format!("Frame {frame_id} not found"))
                            })?;
                        if !frame.layers.nodes.iter().any(|node| node.id() == layer_id) {
                            return Err(CanvasStoreError::not_found(format!(
                                "Layer {layer_id} not found"
                            )));
                        }
                    }
                    let thread = &mut page.comments[index];
                    thread.x = x;
                    thread.y = y;
                    if let Some(layer_id) = layer_changed {
                        thread.layer_id = layer_id;
                    }
                    thread.updated_at = now;
                }
                CommentOperation::MarkRead { thread_id } => match thread_id {
                    Some(thread_id) => {
                        let index = comment_thread_index(page, &thread_id)?;
                        page.comments[index].read_at = Some(now);
                    }
                    None => {
                        for thread in &mut page.comments {
                            thread.read_at = Some(now);
                        }
                    }
                },
            }
        }
        let saved = canvas_store::persist_work(tx, &loaded.row, &work)?;
        let event = CanvasChangedEvent::work(
            &saved.work.id,
            saved.revision.max(0) as u64,
            saved.previous_updated_at,
            saved.updated_at,
        )
        .with_page(&input.page_id);
        Ok((CanvasWorkResult::new(saved, false), event))
    })
}

#[tauri::command(async)]
pub fn canvas_change_comments(
    store: State<'_, SessionStore>,
    locks: State<'_, CanvasWorkLocks>,
    app: AppHandle,
    input: CanvasCommentsInput,
) -> Result<CanvasWorkResult, CanvasStoreError> {
    let work_id = input.work_id.clone();
    locks.with_work_lock(&work_id, || {
        let conn = store.lock_conn().map_err(CanvasStoreError::unavailable)?;
        let (result, event) = do_change_comments(&conn, input)?;
        emit_changed(&app, &event);
        Ok(result)
    })
}

// ---------------------------------------------------------------------------
// Assets: images, fonts, get, copy
// ---------------------------------------------------------------------------

const MAX_IMAGE_DIMENSION: u32 = 32_768;

fn decode_base64_payload(
    data: &str,
    mime_hint: Option<&str>,
) -> Result<(Vec<u8>, Option<String>), CanvasStoreError> {
    let trimmed = data.trim();
    let (payload, detected_hint) = if let Some(rest) = trimmed.strip_prefix("data:") {
        let Some((header, body)) = rest.split_once(',') else {
            return Err(invalid("Data URL is malformed"));
        };
        let mime = header
            .strip_suffix(";base64")
            .map(|value| value.trim().to_string());
        if !header.ends_with(";base64") {
            return Err(invalid("Data URL must be base64 encoded"));
        }
        (body, mime)
    } else {
        (trimmed, None)
    };
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload.trim())
        .map_err(|_| invalid("Base64 payload is invalid"))?;
    let mime = mime_hint
        .map(|value| value.trim().to_ascii_lowercase())
        .filter(|value| !value.is_empty())
        .or(detected_hint);
    Ok((bytes, mime))
}

fn detect_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]) {
        return Some("image/png");
    }
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        return Some("image/jpeg");
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return Some("image/gif");
    }
    if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    None
}

fn validate_asset_name(name: Option<&str>) -> Result<Option<String>, CanvasStoreError> {
    match name {
        Some(value) => {
            let trimmed = value.trim();
            if trimmed.is_empty() {
                return Ok(None);
            }
            if trimmed.chars().count() > MAX_ASSET_NAME_CHARS
                || trimmed.chars().any(|c| c.is_control())
            {
                return Err(invalid(format!(
                    "Asset name must be at most {MAX_ASSET_NAME_CHARS} characters"
                )));
            }
            Ok(Some(trimmed.to_string()))
        }
        None => Ok(None),
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CanvasImportImageInput {
    pub work_id: String,
    pub id: String,
    #[serde(default)]
    pub name: Option<String>,
    pub data_base64: String,
    #[serde(default)]
    pub mime_type: Option<String>,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasAssetResult {
    pub work: CanvasWork,
    pub asset: CanvasAsset,
    pub revision: i64,
    pub updated_at: i64,
    pub previous_updated_at: i64,
}

pub(crate) fn do_import_image(
    conn: &Connection,
    input: CanvasImportImageInput,
) -> Result<(CanvasAssetResult, CanvasChangedEvent), CanvasStoreError> {
    validate_id(&input.id, "Asset ID").map_err(invalid)?;
    let name = validate_asset_name(input.name.as_deref())?;
    let (bytes, mime_hint) = decode_base64_payload(&input.data_base64, input.mime_type.as_deref())?;
    if bytes.is_empty() {
        return Err(invalid("Image data is empty"));
    }
    if bytes.len() > MAX_ASSET_BYTES {
        return Err(CanvasStoreError::limit(format!(
            "Image exceeds {MAX_ASSET_BYTES} bytes"
        )));
    }
    let detected = detect_image_mime(&bytes)
        .ok_or_else(|| invalid("Unsupported image format (PNG, JPEG, GIF or WebP only)"))?;
    if let Some(hint) = &mime_hint {
        let normalized = if hint == "image/jpg" {
            "image/jpeg".to_string()
        } else {
            hint.clone()
        };
        if normalized != detected {
            return Err(invalid(format!(
                "Declared image type {hint} does not match the image data ({detected})"
            )));
        }
    }
    for dimension in [input.width, input.height].into_iter().flatten() {
        if dimension == 0 || dimension > MAX_IMAGE_DIMENSION {
            return Err(invalid(format!(
                "Image dimensions must be between 1 and {MAX_IMAGE_DIMENSION}"
            )));
        }
    }
    let sha256 = canvas_store::sha256_hex(&bytes);
    let size_bytes = bytes.len() as u64;

    canvas_store::transact(conn, |tx| {
        let loaded = canvas_store::load_work(tx, &input.work_id)?;
        canvas_store::require_writable(tx, &loaded.row)?;
        let mut work = loaded.work;
        if work.assets.len() >= MAX_ASSETS {
            return Err(CanvasStoreError::limit(format!(
                "A canvas holds at most {MAX_ASSETS} assets"
            )));
        }
        if work.assets.iter().any(|asset| asset.id == input.id) {
            return Err(CanvasStoreError::conflict(format!(
                "Asset {} already exists",
                input.id
            )));
        }
        canvas_store::store_asset_blob(tx, &sha256, &bytes)?;
        let asset = CanvasAsset {
            id: input.id.clone(),
            sha256,
            mime_type: detected.to_string(),
            name,
            width: input.width,
            height: input.height,
            font: None,
            size_bytes,
        };
        work.assets.push(asset.clone());
        let saved = canvas_store::persist_work(tx, &loaded.row, &work)?;
        let event = CanvasChangedEvent::work(
            &saved.work.id,
            saved.revision.max(0) as u64,
            saved.previous_updated_at,
            saved.updated_at,
        );
        Ok((
            CanvasAssetResult {
                work: saved.work,
                asset,
                revision: saved.revision,
                updated_at: saved.updated_at,
                previous_updated_at: saved.previous_updated_at,
            },
            event,
        ))
    })
}

#[tauri::command(async)]
pub fn canvas_import_image(
    store: State<'_, SessionStore>,
    locks: State<'_, CanvasWorkLocks>,
    app: AppHandle,
    input: CanvasImportImageInput,
) -> Result<CanvasAssetResult, CanvasStoreError> {
    let work_id = input.work_id.clone();
    locks.with_work_lock(&work_id, || {
        let conn = store.lock_conn().map_err(CanvasStoreError::unavailable)?;
        let (result, event) = do_import_image(&conn, input)?;
        emit_changed(&app, &event);
        Ok(result)
    })
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasFontCatalogEntry {
    pub family: String,
    pub category: String,
    pub weights: Vec<u32>,
    pub styles: Vec<String>,
    pub bundled: bool,
}

#[tauri::command(async)]
pub fn canvas_font_catalog() -> Vec<CanvasFontCatalogEntry> {
    let entry =
        |family: &str, category: &str, weights: &[u32], bundled: bool| CanvasFontCatalogEntry {
            family: family.to_string(),
            category: category.to_string(),
            weights: weights.to_vec(),
            styles: vec!["normal".into(), "italic".into()],
            bundled,
        };
    vec![
        entry("Geist", "sans-serif", &[400, 500, 600, 700], true),
        entry("System UI", "sans-serif", &[400, 500, 600, 700], true),
        entry("Georgia", "serif", &[400, 700], true),
        entry("Times New Roman", "serif", &[400, 700], true),
        entry("Courier New", "monospace", &[400, 700], true),
        entry("Inter", "sans-serif", &[400, 500, 600, 700], false),
        entry("JetBrains Mono", "monospace", &[400, 500, 700], false),
        entry("Playfair Display", "serif", &[400, 600, 700], false),
        entry("DM Sans", "sans-serif", &[400, 500, 700], false),
    ]
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CanvasAddFontInput {
    pub work_id: String,
    pub id: String,
    pub family: String,
    pub weight: u32,
    pub style: String,
    pub data_base64: String,
    #[serde(default)]
    pub name: Option<String>,
}

pub(crate) fn do_add_font(
    conn: &Connection,
    input: CanvasAddFontInput,
) -> Result<(CanvasAssetResult, CanvasChangedEvent), CanvasStoreError> {
    validate_id(&input.id, "Font asset ID").map_err(invalid)?;
    let family = input.family.trim();
    if family.is_empty() || family.chars().count() > MAX_ASSET_NAME_CHARS {
        return Err(invalid("Font family must be 1–120 characters"));
    }
    if family.chars().any(|c| c.is_control()) {
        return Err(invalid("Font family must not contain control characters"));
    }
    if !(1..=1000).contains(&input.weight) {
        return Err(invalid("Font weight must be between 1 and 1000"));
    }
    let style = input.style.trim().to_ascii_lowercase();
    if !matches!(style.as_str(), "normal" | "italic" | "oblique") {
        return Err(invalid("Font style must be normal, italic or oblique"));
    }
    let name = validate_asset_name(input.name.as_deref())?;
    let (bytes, _) = decode_base64_payload(&input.data_base64, None)?;
    if bytes.is_empty() {
        return Err(invalid("Font data is empty"));
    }
    if bytes.len() > MAX_ASSET_BYTES {
        return Err(CanvasStoreError::limit(format!(
            "Font exceeds {MAX_ASSET_BYTES} bytes"
        )));
    }
    if !bytes.starts_with(b"wOF2") {
        return Err(invalid("Fonts must be WOFF2 files"));
    }
    let sha256 = canvas_store::sha256_hex(&bytes);
    let size_bytes = bytes.len() as u64;

    canvas_store::transact(conn, |tx| {
        let loaded = canvas_store::load_work(tx, &input.work_id)?;
        canvas_store::require_writable(tx, &loaded.row)?;
        let mut work = loaded.work;
        if work.assets.len() >= MAX_ASSETS {
            return Err(CanvasStoreError::limit(format!(
                "A canvas holds at most {MAX_ASSETS} assets"
            )));
        }
        if work.assets.iter().any(|asset| asset.id == input.id) {
            return Err(CanvasStoreError::conflict(format!(
                "Asset {} already exists",
                input.id
            )));
        }
        canvas_store::store_asset_blob(tx, &sha256, &bytes)?;
        let asset = CanvasAsset {
            id: input.id.clone(),
            sha256,
            mime_type: "font/woff2".into(),
            name: name.or_else(|| Some(format!("{family} {} {style}", input.weight))),
            width: None,
            height: None,
            font: Some(CanvasAssetFont {
                family: family.to_string(),
                weight: input.weight,
                style,
            }),
            size_bytes,
        };
        work.assets.push(asset.clone());
        let saved = canvas_store::persist_work(tx, &loaded.row, &work)?;
        let event = CanvasChangedEvent::work(
            &saved.work.id,
            saved.revision.max(0) as u64,
            saved.previous_updated_at,
            saved.updated_at,
        );
        Ok((
            CanvasAssetResult {
                work: saved.work,
                asset,
                revision: saved.revision,
                updated_at: saved.updated_at,
                previous_updated_at: saved.previous_updated_at,
            },
            event,
        ))
    })
}

#[tauri::command(async)]
pub fn canvas_add_font(
    store: State<'_, SessionStore>,
    locks: State<'_, CanvasWorkLocks>,
    app: AppHandle,
    input: CanvasAddFontInput,
) -> Result<CanvasAssetResult, CanvasStoreError> {
    let work_id = input.work_id.clone();
    locks.with_work_lock(&work_id, || {
        let conn = store.lock_conn().map_err(CanvasStoreError::unavailable)?;
        let (result, event) = do_add_font(&conn, input)?;
        emit_changed(&app, &event);
        Ok(result)
    })
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasAssetPayload {
    pub asset: CanvasAsset,
    pub data_base64: String,
}

#[tauri::command(async)]
pub fn canvas_get_asset(
    store: State<'_, SessionStore>,
    work_id: String,
    asset_id: String,
) -> Result<CanvasAssetPayload, CanvasStoreError> {
    let conn = store.lock_conn().map_err(CanvasStoreError::unavailable)?;
    let stored = canvas_store::load_work_asset(&conn, &work_id, &asset_id)?
        .ok_or_else(|| CanvasStoreError::not_found(format!("Asset {asset_id} not found")))?;
    Ok(CanvasAssetPayload {
        asset: stored.asset,
        data_base64: base64::engine::general_purpose::STANDARD.encode(stored.bytes),
    })
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasCopyAssetsInput {
    pub source_work_id: String,
    pub target_work_id: String,
    pub asset_ids: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasCopyAssetsResult {
    pub work: CanvasWork,
    pub assets: Vec<CanvasAsset>,
    pub id_map: BTreeMap<String, String>,
    pub revision: i64,
    pub updated_at: i64,
    pub previous_updated_at: i64,
}

fn do_copy_assets(
    conn: &Connection,
    input: CanvasCopyAssetsInput,
) -> Result<(CanvasCopyAssetsResult, Option<CanvasChangedEvent>), CanvasStoreError> {
    if input.asset_ids.is_empty() {
        return Err(invalid("No asset IDs were provided"));
    }
    canvas_store::transact(conn, |tx| {
        let source = canvas_store::load_work(tx, &input.source_work_id)?;
        let target = canvas_store::load_work(tx, &input.target_work_id)?;
        canvas_store::require_writable(tx, &target.row)?;
        let mut work = target.work;
        let mut id_map: BTreeMap<String, String> = BTreeMap::new();
        let mut copied: Vec<CanvasAsset> = Vec::new();
        for asset_id in &input.asset_ids {
            let source_asset = source
                .work
                .assets
                .iter()
                .find(|asset| asset.id == *asset_id)
                .ok_or_else(|| {
                    CanvasStoreError::not_found(format!("Asset {asset_id} not found"))
                })?;
            if !canvas_store::has_asset_blob(tx, &source_asset.sha256)? {
                return Err(CanvasStoreError::not_found(format!(
                    "Asset {asset_id} bytes are unavailable"
                )));
            }
            if let Some(existing) = work.assets.iter().find(|asset| asset.id == *asset_id) {
                if existing.sha256 == source_asset.sha256 {
                    id_map.insert(asset_id.clone(), existing.id.clone());
                    continue;
                }
            }
            let mut next_id = asset_id.clone();
            while work.assets.iter().any(|asset| asset.id == next_id) {
                next_id = fresh_id("a");
            }
            if work.assets.len() >= MAX_ASSETS {
                return Err(CanvasStoreError::limit(format!(
                    "A canvas holds at most {MAX_ASSETS} assets"
                )));
            }
            let mut asset = source_asset.clone();
            asset.id = next_id.clone();
            work.assets.push(asset.clone());
            id_map.insert(asset_id.clone(), next_id);
            copied.push(asset);
        }
        if copied.is_empty() {
            return Ok((
                CanvasCopyAssetsResult {
                    work,
                    assets: copied,
                    id_map,
                    revision: target.row.revision,
                    updated_at: target.row.updated_at,
                    previous_updated_at: target.row.updated_at,
                },
                None,
            ));
        }
        let saved = canvas_store::persist_work(tx, &target.row, &work)?;
        let event = CanvasChangedEvent::work(
            &saved.work.id,
            saved.revision.max(0) as u64,
            saved.previous_updated_at,
            saved.updated_at,
        );
        Ok((
            CanvasCopyAssetsResult {
                work: saved.work,
                assets: copied,
                id_map,
                revision: saved.revision,
                updated_at: saved.updated_at,
                previous_updated_at: saved.previous_updated_at,
            },
            Some(event),
        ))
    })
}

#[tauri::command(async)]
pub fn canvas_copy_assets(
    store: State<'_, SessionStore>,
    locks: State<'_, CanvasWorkLocks>,
    app: AppHandle,
    input: CanvasCopyAssetsInput,
) -> Result<CanvasCopyAssetsResult, CanvasStoreError> {
    let source_work_id = input.source_work_id.clone();
    let target_work_id = input.target_work_id.clone();
    locks.with_work_locks(&[&source_work_id, &target_work_id], || {
        let conn = store.lock_conn().map_err(CanvasStoreError::unavailable)?;
        let (result, event) = do_copy_assets(&conn, input)?;
        if let Some(event) = event {
            emit_changed(&app, &event);
        }
        Ok(result)
    })
}

// ---------------------------------------------------------------------------
// Turn history
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CanvasTurnActivityInput {
    pub thread_id: Option<String>,
    pub work_id: Option<String>,
    pub limit: Option<usize>,
}

#[tauri::command(async)]
pub fn canvas_turn_activity(
    store: State<'_, SessionStore>,
    input: CanvasTurnActivityInput,
) -> Result<Vec<TurnHistoryCard>, CanvasStoreError> {
    let conn = store.lock_conn().map_err(CanvasStoreError::unavailable)?;
    canvas_store::list_turn_history(
        &conn,
        input.thread_id.as_deref(),
        input.work_id.as_deref(),
        input.limit,
    )
}

/// Before/after frame screenshots for one turn history card (diff viewer).
#[tauri::command(async)]
pub fn canvas_turn_visual(
    store: State<'_, SessionStore>,
    history_id: i64,
) -> Result<canvas_store::CanvasTurnVisual, CanvasStoreError> {
    let conn = store.lock_conn().map_err(CanvasStoreError::unavailable)?;
    canvas_store::turn_visual_detail(&conn, history_id)
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CanvasRestoreTurnInput {
    pub thread_id: Option<String>,
    pub turn_id: Option<String>,
    pub history_id: Option<i64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasRestoreTurnResult {
    pub work: CanvasWork,
    pub revision: i64,
    pub updated_at: i64,
    pub previous_updated_at: i64,
    pub restored_at: i64,
    pub history_id: i64,
}

fn parse_snapshot_work(json: &str) -> Result<CanvasWork, CanvasStoreError> {
    if let Ok(work) = serde_json::from_str::<CanvasWork>(json) {
        return Ok(work);
    }
    #[derive(Deserialize)]
    struct SnapshotWrapper {
        work: CanvasWork,
    }
    serde_json::from_str::<SnapshotWrapper>(json)
        .map(|wrapper| wrapper.work)
        .map_err(|error| invalid(format!("Turn snapshot is corrupt: {error}")))
}

fn do_restore_turn(
    conn: &Connection,
    input: CanvasRestoreTurnInput,
) -> Result<(CanvasRestoreTurnResult, CanvasChangedEvent), CanvasStoreError> {
    let entry = if let Some(history_id) = input.history_id {
        canvas_store::load_turn_history_entry(conn, history_id)?
    } else if let (Some(thread_id), Some(turn_id)) = (&input.thread_id, &input.turn_id) {
        canvas_store::find_turn_history(conn, thread_id, turn_id)?
    } else {
        return Err(invalid(
            "Provide historyId or both threadId and turnId to restore a turn",
        ));
    }
    .ok_or_else(|| CanvasStoreError::not_found("Turn restore point not found"))?;
    if !entry.card.restorable {
        return Err(CanvasStoreError::conflict(
            "Turn restore point is not restorable",
        ));
    }
    let snapshot = parse_snapshot_work(&entry.snapshot_json)?;
    canvas_store::transact(conn, |tx| {
        let loaded = canvas_store::load_work(tx, &entry.card.work_id)?;
        canvas_store::require_writable(tx, &loaded.row)?;
        let mut restored = snapshot;
        restored.id = loaded.work.id.clone();
        restored.folder_id = loaded.work.folder_id.clone();
        restored.project_id = loaded.work.project_id.clone();
        restored.archived_at = loaded.work.archived_at;
        let saved = canvas_store::persist_work(tx, &loaded.row, &restored)?;
        let restored_at = now_millis();
        canvas_store::mark_turn_restored(tx, entry.card.id, restored_at)?;
        let event = CanvasChangedEvent::work(
            &saved.work.id,
            saved.revision.max(0) as u64,
            saved.previous_updated_at,
            saved.updated_at,
        )
        .with_page(&entry.card.page_id);
        Ok((
            CanvasRestoreTurnResult {
                work: saved.work,
                revision: saved.revision,
                updated_at: saved.updated_at,
                previous_updated_at: saved.previous_updated_at,
                restored_at,
                history_id: entry.card.id,
            },
            event,
        ))
    })
}

fn resolve_restore_turn_work_id(
    conn: &Connection,
    input: &CanvasRestoreTurnInput,
) -> Result<String, CanvasStoreError> {
    let entry = if let Some(history_id) = input.history_id {
        canvas_store::load_turn_history_entry(conn, history_id)?
    } else if let (Some(thread_id), Some(turn_id)) = (&input.thread_id, &input.turn_id) {
        canvas_store::find_turn_history(conn, thread_id, turn_id)?
    } else {
        return Err(invalid(
            "Provide historyId or both threadId and turnId to restore a turn",
        ));
    }
    .ok_or_else(|| CanvasStoreError::not_found("Turn restore point not found"))?;
    Ok(entry.card.work_id)
}

#[tauri::command(async)]
pub fn canvas_restore_turn(
    store: State<'_, SessionStore>,
    locks: State<'_, CanvasWorkLocks>,
    app: AppHandle,
    input: CanvasRestoreTurnInput,
) -> Result<CanvasRestoreTurnResult, CanvasStoreError> {
    let work_id = {
        let conn = store.lock_conn().map_err(CanvasStoreError::unavailable)?;
        resolve_restore_turn_work_id(&conn, &input)?
    };
    locks.with_work_lock(&work_id, || {
        let conn = store.lock_conn().map_err(CanvasStoreError::unavailable)?;
        let (result, event) = do_restore_turn(&conn, input)?;
        emit_changed(&app, &event);
        Ok(result)
    })
}

// ---------------------------------------------------------------------------
// Render/measure channel
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasRenderRequest {
    pub request_id: String,
    pub work_id: String,
    pub page_id: String,
    pub frame_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layer_id: Option<String>,
    pub max_side: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scale: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub measure: Option<bool>,
    /// Asks the renderer to include a `qa` snapshot (measured layers and
    /// optional axe-core violations) in its answer for design QA checks.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub qa: Option<bool>,
}

/// Hidden webview label that renders frames when no app window answers.
pub const RENDER_WORKER_LABEL: &str = "canvas-render-worker";
const MAX_CONCURRENT_RENDERS: usize = 2;
const RENDER_WINDOW_PROBE_MS: u64 = 400;
const RENDER_WORKER_READY_TIMEOUT_MS: u64 = 8_000;

pub struct RenderHub {
    pending: Mutex<HashMap<String, tokio::sync::oneshot::Sender<Value>>>,
    /// Bounds concurrent renders (queued requests wait for a slot).
    slots: tokio::sync::Semaphore,
    worker_ready: tokio::sync::Notify,
    worker_ready_flag: std::sync::atomic::AtomicBool,
    worker_spawn: tokio::sync::Mutex<()>,
}

impl Default for RenderHub {
    fn default() -> Self {
        Self {
            pending: Mutex::new(HashMap::new()),
            slots: tokio::sync::Semaphore::new(MAX_CONCURRENT_RENDERS),
            worker_ready: tokio::sync::Notify::new(),
            worker_ready_flag: std::sync::atomic::AtomicBool::new(false),
            worker_spawn: tokio::sync::Mutex::new(()),
        }
    }
}

impl RenderHub {
    pub fn register(
        &self,
        request_id: &str,
    ) -> Result<tokio::sync::oneshot::Receiver<Value>, CanvasStoreError> {
        let mut pending = self
            .pending
            .lock()
            .map_err(|_| CanvasStoreError::unavailable("Render hub is locked"))?;
        if pending.contains_key(request_id) {
            return Err(CanvasStoreError::conflict(format!(
                "Render request {request_id} is already pending"
            )));
        }
        let (sender, receiver) = tokio::sync::oneshot::channel();
        pending.insert(request_id.to_string(), sender);
        Ok(receiver)
    }

    pub fn resolve(&self, request_id: &str, result: Value) -> bool {
        let sender = self
            .pending
            .lock()
            .ok()
            .and_then(|mut pending| pending.remove(request_id));
        match sender {
            Some(sender) => sender.send(result).is_ok(),
            None => false,
        }
    }

    pub fn cancel(&self, request_id: &str) {
        if let Ok(mut pending) = self.pending.lock() {
            pending.remove(request_id);
        }
    }

    /// Cancels every pending render (for example when a turn ends) and
    /// returns how many were dropped.
    #[allow(dead_code)]
    pub fn cancel_all(&self) -> usize {
        let Ok(mut pending) = self.pending.lock() else {
            return 0;
        };
        let count = pending.len();
        pending.clear();
        count
    }

    pub fn mark_worker_ready(&self) {
        self.worker_ready_flag
            .store(true, std::sync::atomic::Ordering::SeqCst);
        self.worker_ready.notify_waiters();
    }

    pub fn worker_is_ready(&self) -> bool {
        self.worker_ready_flag
            .load(std::sync::atomic::Ordering::SeqCst)
    }

    fn reset_worker(&self) {
        self.worker_ready_flag
            .store(false, std::sync::atomic::Ordering::SeqCst);
    }

    #[allow(dead_code)]
    pub fn pending_count(&self) -> usize {
        self.pending
            .lock()
            .map(|pending| pending.len())
            .unwrap_or(0)
    }
}

#[tauri::command(async)]
pub fn canvas_submit_render(
    hub: State<'_, RenderHub>,
    request_id: String,
    result: Value,
) -> Result<bool, CanvasStoreError> {
    Ok(hub.resolve(&request_id, result))
}

/// Called once by the hidden render worker webview when its responder is
/// listening for render requests.
#[tauri::command(async)]
pub fn canvas_render_worker_ready(hub: State<'_, RenderHub>) -> bool {
    hub.mark_worker_ready();
    true
}

/// Where render requests are delivered. The app windows answer first; the
/// hidden render worker covers the case where no window answers (closed,
/// hidden or busy).
#[allow(async_fn_in_trait)]
pub trait RenderTransport: Send + Sync {
    fn emit_window(&self, request: &CanvasRenderRequest) -> Result<(), String>;
    async fn ensure_worker(&self) -> Result<(), String>;
    fn emit_worker(&self, request: &CanvasRenderRequest) -> Result<(), String>;
}

#[derive(Clone, Copy, Debug)]
pub struct RenderLimits {
    pub window_probe: Duration,
    pub measure_timeout: Duration,
    pub image_timeout: Duration,
}

impl Default for RenderLimits {
    fn default() -> Self {
        Self {
            window_probe: Duration::from_millis(RENDER_WINDOW_PROBE_MS),
            measure_timeout: Duration::from_millis(RENDER_MEASURE_TIMEOUT_MS),
            image_timeout: Duration::from_millis(RENDER_IMAGE_TIMEOUT_MS),
        }
    }
}

pub struct TauriRenderTransport<'a> {
    app: &'a AppHandle,
    hub: &'a RenderHub,
}

impl RenderTransport for TauriRenderTransport<'_> {
    fn emit_window(&self, request: &CanvasRenderRequest) -> Result<(), String> {
        let labels: Vec<String> = self
            .app
            .webview_windows()
            .into_keys()
            .filter(|label| label != RENDER_WORKER_LABEL)
            .collect();
        if labels.is_empty() {
            return Err("No app window is open".into());
        }
        let mut delivered = 0usize;
        let mut last_error = String::new();
        for label in labels {
            match self.app.emit_to(label.as_str(), EVENT_RENDER, request) {
                Ok(()) => delivered += 1,
                Err(error) => last_error = error.to_string(),
            }
        }
        if delivered > 0 {
            Ok(())
        } else {
            Err(last_error)
        }
    }

    async fn ensure_worker(&self) -> Result<(), String> {
        let _guard = self.hub.worker_spawn.lock().await;
        if self.app.get_webview_window(RENDER_WORKER_LABEL).is_none() {
            self.hub.reset_worker();
            let window = tauri::WebviewWindowBuilder::new(
                self.app,
                RENDER_WORKER_LABEL,
                tauri::WebviewUrl::App("canvas-render-worker.html".into()),
            )
            .title("Canvas Render")
            .visible(false)
            .focused(false)
            .inner_size(1440.0, 900.0)
            .build()
            .map_err(|error| format!("Could not start the render worker: {error}"))?;
            let _ = window.hide();
        }
        if self.hub.worker_is_ready() {
            return Ok(());
        }
        let deadline =
            tokio::time::Instant::now() + Duration::from_millis(RENDER_WORKER_READY_TIMEOUT_MS);
        loop {
            if self.hub.worker_is_ready() {
                return Ok(());
            }
            let notified = self.hub.worker_ready.notified();
            if self.hub.worker_is_ready() {
                return Ok(());
            }
            if tokio::time::timeout_at(deadline, notified).await.is_err() {
                return Err("The render worker did not become ready in time".into());
            }
        }
    }

    fn emit_worker(&self, request: &CanvasRenderRequest) -> Result<(), String> {
        self.app
            .emit_to(RENDER_WORKER_LABEL, EVENT_RENDER, request)
            .map_err(|error| error.to_string())
    }
}

/// Queues one render request, asks the app windows first and falls back to
/// the hidden render worker. First answer wins; a request with no answer
/// before its timeout is cancelled and reported as `unavailable`.
pub async fn request_render_with<T: RenderTransport>(
    hub: &RenderHub,
    transport: &T,
    request: CanvasRenderRequest,
    limits: RenderLimits,
) -> Result<Value, CanvasStoreError> {
    let _permit = hub
        .slots
        .acquire()
        .await
        .map_err(|_| CanvasStoreError::unavailable("Render queue is closed"))?;
    let request_id = request.request_id.clone();
    let mut receiver = hub.register(&request_id)?;
    let total = if request.measure.unwrap_or(false) {
        limits.measure_timeout
    } else {
        limits.image_timeout
    };
    let deadline = tokio::time::Instant::now() + total;
    if transport.emit_window(&request).is_ok() {
        let probe = limits.window_probe.min(total);
        match tokio::time::timeout(probe, &mut receiver).await {
            Ok(Ok(value)) => return Ok(value),
            Ok(Err(_)) => {
                return Err(CanvasStoreError::unavailable(
                    "Render request was cancelled",
                ));
            }
            Err(_) => {
                // No app window answered in time; try the headless worker.
            }
        }
    }
    if let Err(error) = transport.ensure_worker().await {
        hub.cancel(&request_id);
        return Err(CanvasStoreError::unavailable(format!(
            "No window answered the render request ({error})"
        )));
    }
    if let Err(error) = transport.emit_worker(&request) {
        hub.cancel(&request_id);
        return Err(CanvasStoreError::unavailable(format!(
            "Could not publish render request: {error}"
        )));
    }
    let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
    match tokio::time::timeout(remaining, &mut receiver).await {
        Ok(Ok(value)) => Ok(value),
        Ok(Err(_)) => Err(CanvasStoreError::unavailable(
            "Render request was cancelled",
        )),
        Err(_) => {
            hub.cancel(&request_id);
            Err(CanvasStoreError::unavailable(
                "No window answered the render request",
            ))
        }
    }
}

/// Publishes a render request to the app windows (then the hidden render
/// worker) and waits for an answer.
pub async fn request_render(
    app: &AppHandle,
    hub: &RenderHub,
    request: CanvasRenderRequest,
) -> Result<Value, CanvasStoreError> {
    request_render_with_limits(app, hub, request, RenderLimits::default()).await
}

pub async fn request_render_with_limits(
    app: &AppHandle,
    hub: &RenderHub,
    request: CanvasRenderRequest,
    limits: RenderLimits,
) -> Result<Value, CanvasStoreError> {
    let transport = TauriRenderTransport { app, hub };
    request_render_with(hub, &transport, request, limits).await
}

// ---------------------------------------------------------------------------
// Asset URI scheme
// ---------------------------------------------------------------------------

fn asset_response(
    status: u16,
    content_type: &str,
    body: Vec<u8>,
) -> tauri::http::Response<Vec<u8>> {
    tauri::http::Response::builder()
        .status(status)
        .header("Content-Type", content_type)
        .header("Cache-Control", "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .header("Content-Security-Policy", "default-src 'none'; sandbox")
        .body(body)
        .unwrap_or_default()
}

pub fn serve_asset<R: tauri::Runtime>(
    app: &AppHandle<R>,
    request: &tauri::http::Request<Vec<u8>>,
) -> tauri::http::Response<Vec<u8>> {
    let not_found = || asset_response(404, "text/plain", Vec::new());
    if request.method() != tauri::http::Method::GET {
        return not_found();
    }
    let asset_id = request.uri().path().trim_start_matches('/');
    if validate_id(asset_id, "Asset ID").is_err() {
        return not_found();
    }
    let Some(store) = app.try_state::<SessionStore>() else {
        return not_found();
    };
    let found = match store.lock_conn() {
        Ok(conn) => canvas_store::load_asset_any(&conn, asset_id).ok().flatten(),
        Err(_) => None,
    };
    let Some((mime_type, _sha256, bytes)) = found else {
        return not_found();
    };
    let lower = mime_type.to_ascii_lowercase();
    if !lower.starts_with("image/") && !lower.starts_with("font/") {
        return not_found();
    }
    asset_response(200, &mime_type, bytes)
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use crate::canvas_store::{
        comment_thread, create_folder, create_work, empty_folder, empty_work, load_work,
        store_asset_blob, FrameShot,
    };
    use vibegrid_app::canvas::edit::DesignLayerEdit;
    use vibegrid_app::canvas::model::{DesignLayer, MAX_COMMENT_MESSAGES};

    fn store() -> SessionStore {
        SessionStore::open_in_memory().unwrap()
    }

    fn sample_frame(id: &str, html: &str) -> DesignFrame {
        let outcome = import_html(html, None).unwrap();
        DesignFrame {
            id: id.into(),
            title: "Hero".into(),
            x: 0.0,
            y: 0.0,
            width: 1440,
            height: 900,
            revision: 1,
            style: None,
            layers: outcome.layers,
            last_layer_edit: None,
            hidden: None,
            locked: None,
        }
    }

    fn seed_work(conn: &Connection, id: &str) -> CanvasWork {
        let mut work = empty_work(id, "Landing page", "page-1", "Page 1", 0);
        work.pages[0].frames.push(sample_frame(
            "frame-1",
            r#"<div class="card"><h1>Title</h1><p>Body</p></div>"#,
        ));
        create_work(conn, work).unwrap().work
    }

    fn edit_input(work_id: &str, frame_id: &str, mutation_id: &str) -> CanvasEditLayersInput {
        CanvasEditLayersInput {
            work_id: work_id.into(),
            page_id: "page-1".into(),
            frame_id: frame_id.into(),
            expected_revision: None,
            mutation_id: mutation_id.into(),
            operations: vec![DesignLayerEdit::SetText {
                layer_id: "l3".into(),
                text: "Updated title".into(),
            }],
        }
    }

    #[test]
    fn delete_removes_work_assets_and_shots_and_rejects_missing_entries() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let work = seed_work(&conn, "work-1");
        let sha = "a".repeat(64);
        store_asset_blob(&conn, &sha, &[1, 2, 3]).unwrap();
        canvas_store::sync_work_assets(
            &conn,
            "work-1",
            &[CanvasAsset {
                id: "asset-1".into(),
                sha256: sha.clone(),
                mime_type: "image/png".into(),
                name: Some("image.png".into()),
                width: Some(1),
                height: Some(1),
                font: None,
                size_bytes: 3,
            }],
        )
        .unwrap();
        canvas_store::insert_frame_shot(
            &conn,
            &FrameShot {
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                frame_id: "frame-1".into(),
                revision: 1,
                sha256: "b".repeat(64),
                width: 10,
                height: 10,
                data_base64: "AQID".into(),
                created_at: 1,
            },
        )
        .unwrap();

        let deleted = do_delete(&conn, &work.id).unwrap();
        assert_eq!(deleted.id, "work-1");
        assert!(deleted.deleted);
        let assets: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM canvas_assets WHERE work_id = 'work-1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let shots: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM canvas_frame_shots WHERE work_id = 'work-1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(assets, 0);
        assert_eq!(shots, 0);
        let error = do_delete(&conn, "work-1").unwrap_err();
        assert_eq!(error.code, "not_found");

        // Folders only delete once empty.
        create_folder(&conn, empty_folder("folder-1", "Designs", 0)).unwrap();
        create_folder(&conn, empty_folder("folder-2", "Child", 0)).unwrap();
        let mut child = empty_work("work-2", "Child work", "page-1", "Page 1", 0);
        child.folder_id = Some("folder-2".into());
        create_work(&conn, child).unwrap();
        let error = do_delete(&conn, "folder-2").unwrap_err();
        assert_eq!(error.code, "conflict");
        assert!(do_delete(&conn, "work-2").unwrap().deleted);
        assert!(do_delete(&conn, "folder-2").unwrap().deleted);
        assert!(do_delete(&conn, "folder-1").unwrap().deleted);
    }

    #[test]
    fn edit_layers_applies_ops_bumps_revisions_and_is_idempotent() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        seed_work(&conn, "work-1");

        let (result, event) =
            do_edit_layers(&conn, edit_input("work-1", "frame-1", "mut-1")).unwrap();
        assert_eq!(result.revision, 2);
        assert_eq!(result.work_revision, 2);
        assert!(result.delta.as_ref().is_some_and(|delta| delta.len() == 1));
        let event = event.unwrap();
        assert_eq!(event.scope, "work");
        assert_eq!(event.frame_id.as_deref(), Some("frame-1"));
        assert_eq!(event.mutation_id.as_deref(), Some("mut-1"));
        assert!(event.delta.is_some());

        let loaded = load_work(&conn, "work-1").unwrap();
        assert_eq!(loaded.row.revision, 2);
        let frame = &loaded.work.pages[0].frames[0];
        assert_eq!(frame.revision, 2);
        let text = frame
            .layers
            .nodes
            .iter()
            .find(|node| node.id() == "l3")
            .unwrap();
        assert!(matches!(text, DesignLayer::Text { text, .. } if text == "Updated title"));

        // Retrying the same mutation returns the stored receipt without bumping revisions.
        let (replay, replay_event) =
            do_edit_layers(&conn, edit_input("work-1", "frame-1", "mut-1")).unwrap();
        assert_eq!(replay.revision, 2);
        assert_eq!(replay.work_revision, 2);
        assert_eq!(replay.created_node_ids, result.created_node_ids);
        assert!(replay_event.is_none());
        assert_eq!(load_work(&conn, "work-1").unwrap().row.revision, 2);

        // Reusing the mutation ID with different edits conflicts.
        let mut changed = edit_input("work-1", "frame-1", "mut-1");
        changed.operations = vec![DesignLayerEdit::SetText {
            layer_id: "l3".into(),
            text: "Different".into(),
        }];
        let error = do_edit_layers(&conn, changed).unwrap_err();
        assert_eq!(error.code, "conflict");
    }

    #[test]
    fn edit_layers_reports_revision_conflicts_and_oversized_deltas() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        seed_work(&conn, "work-1");

        let mut stale = edit_input("work-1", "frame-1", "mut-1");
        stale.expected_revision = Some(5);
        let error = do_edit_layers(&conn, stale).unwrap_err();
        assert_eq!(error.code, "conflict");
        assert!(error.message.contains("Revision conflict"));
        assert_eq!(load_work(&conn, "work-1").unwrap().row.revision, 1);

        let big_text = "x".repeat(70_000);
        let mut big = edit_input("work-1", "frame-1", "mut-2");
        big.operations = vec![DesignLayerEdit::SetText {
            layer_id: "l3".into(),
            text: big_text,
        }];
        let (result, event) = do_edit_layers(&conn, big).unwrap();
        assert!(result.delta.is_none());
        assert!(event.unwrap().delta.is_none());
        assert_eq!(result.revision, 2);
    }

    #[test]
    fn archived_work_refuses_all_mutations() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        seed_work(&conn, "work-1");
        canvas_store::update_entry(
            &conn,
            "work-1",
            EntryUpdate {
                archived: Some(true),
                ..Default::default()
            },
        )
        .unwrap();

        let error = do_edit_layers(&conn, edit_input("work-1", "frame-1", "mut-1")).unwrap_err();
        assert_eq!(error.code, "archived");
        let error = do_layout(
            &conn,
            CanvasLayoutInput {
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                expected_revision: None,
                frames: vec![],
                frame_order: None,
                page_color: Some(Some("#ffffff".into())),
                export_settings: None,
                viewport: None,
            },
        )
        .unwrap_err();
        assert_eq!(error.code, "archived");
        let error = do_bind_chat(
            &conn,
            CanvasBindChatInput {
                work_id: "work-1".into(),
                thread_id: "thread-1".into(),
                page_id: "page-1".into(),
                used_at: None,
            },
        )
        .unwrap_err();
        assert_eq!(error.code, "archived");
    }

    #[test]
    fn layout_updates_geometry_flags_order_color_and_viewport() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let mut work = empty_work("work-1", "Layout", "page-1", "Page 1", 0);
        work.pages[0]
            .frames
            .push(sample_frame("frame-1", "<div>A</div>"));
        work.pages[0]
            .frames
            .push(sample_frame("frame-2", "<div>B</div>"));
        create_work(&conn, work).unwrap();

        let (result, event) = do_layout(
            &conn,
            CanvasLayoutInput {
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                expected_revision: Some(1),
                frames: vec![CanvasFrameLayout {
                    frame_id: "frame-1".into(),
                    x: Some(120.0),
                    y: Some(-40.0),
                    width: Some(390),
                    height: Some(844),
                    hidden: Some(true),
                    locked: Some(true),
                    title: Some("Mobile".into()),
                }],
                frame_order: Some(vec!["frame-2".into(), "frame-1".into()]),
                page_color: Some(Some("#f5f5f5".into())),
                export_settings: Some(Some(BTreeMap::from([(
                    "frame:frame-1".into(),
                    vec![CanvasExportRow {
                        format: "png".into(),
                        size: Some("2x".into()),
                        scale: Some(2.0),
                        width: None,
                        height: None,
                        suffix: None,
                        color_space: None,
                        quality: None,
                    }],
                )]))),
                viewport: Some(DesignViewport {
                    x: 10.0,
                    y: 20.0,
                    zoom: 1.5,
                }),
            },
        )
        .unwrap();
        assert_eq!(result.revision, 2);
        assert!(event.is_some());
        let page = &result.work.pages[0];
        assert_eq!(page.frames[0].id, "frame-2");
        let frame = &page.frames[1];
        assert_eq!(frame.title, "Mobile");
        assert_eq!(frame.x, 120.0);
        assert_eq!(frame.width, 390);
        assert_eq!(frame.hidden, Some(true));
        assert_eq!(page.color.as_deref(), Some("#f5f5f5"));
        assert_eq!(page.viewport.zoom, 1.5);
        assert!(page.export_settings.is_some());

        let bad_color = do_layout(
            &conn,
            CanvasLayoutInput {
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                expected_revision: None,
                frames: vec![],
                frame_order: None,
                page_color: Some(Some("url(https://example.com)".into())),
                export_settings: None,
                viewport: None,
            },
        )
        .unwrap_err();
        assert_eq!(bad_color.code, "invalid");

        let bad_key = do_layout(
            &conn,
            CanvasLayoutInput {
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                expected_revision: None,
                frames: vec![],
                frame_order: None,
                page_color: None,
                export_settings: Some(Some(BTreeMap::from([("frame:missing".into(), vec![])]))),
                viewport: None,
            },
        )
        .unwrap_err();
        assert_eq!(bad_key.code, "invalid");

        let stale = do_layout(
            &conn,
            CanvasLayoutInput {
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                expected_revision: Some(1),
                frames: vec![],
                frame_order: None,
                page_color: None,
                export_settings: None,
                viewport: None,
            },
        )
        .unwrap_err();
        assert_eq!(stale.code, "conflict");
    }

    #[test]
    fn pages_operations_add_rename_reorder_icon_and_delete() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        seed_work(&conn, "work-1");

        let (result, _) = do_change_pages(
            &conn,
            CanvasPagesInput {
                work_id: "work-1".into(),
                operations: vec![
                    CanvasPageOperation::Add {
                        page: CanvasPage {
                            id: "page-2".into(),
                            title: "About".into(),
                            viewport: DesignViewport::default(),
                            frames: Vec::new(),
                            comments: Vec::new(),
                            export_settings: None,
                            color: None,
                            icon: None,
                        },
                    },
                    CanvasPageOperation::Rename {
                        page_id: "page-1".into(),
                        title: "Home".into(),
                    },
                    CanvasPageOperation::SetIcon {
                        page_id: "page-2".into(),
                        icon: Some("📄".into()),
                    },
                    CanvasPageOperation::Reorder {
                        page_ids: vec!["page-2".into(), "page-1".into()],
                    },
                ],
            },
        )
        .unwrap();
        assert_eq!(result.work.pages[0].id, "page-2");
        assert_eq!(result.work.pages[0].icon.as_deref(), Some("📄"));
        assert_eq!(result.work.pages[1].title, "Home");

        let duplicate = do_change_pages(
            &conn,
            CanvasPagesInput {
                work_id: "work-1".into(),
                operations: vec![CanvasPageOperation::Add {
                    page: default_page(),
                }],
            },
        )
        .unwrap_err();
        assert_eq!(duplicate.code, "invalid");

        let bad_order = do_change_pages(
            &conn,
            CanvasPagesInput {
                work_id: "work-1".into(),
                operations: vec![CanvasPageOperation::Reorder {
                    page_ids: vec!["page-1".into()],
                }],
            },
        )
        .unwrap_err();
        assert_eq!(bad_order.code, "invalid");

        let (deleted, _) = do_change_pages(
            &conn,
            CanvasPagesInput {
                work_id: "work-1".into(),
                operations: vec![CanvasPageOperation::Delete {
                    page_id: "page-1".into(),
                }],
            },
        )
        .unwrap();
        assert_eq!(deleted.work.pages.len(), 1);
        let error = do_change_pages(
            &conn,
            CanvasPagesInput {
                work_id: "work-1".into(),
                operations: vec![CanvasPageOperation::Delete {
                    page_id: "page-2".into(),
                }],
            },
        )
        .unwrap_err();
        assert_eq!(error.code, "invalid");
    }

    #[test]
    fn comments_create_reply_edit_resolve_move_and_delete() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        seed_work(&conn, "work-1");

        let (result, _) = do_change_comments(
            &conn,
            CanvasCommentsInput {
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                operation: CommentOperation::Create {
                    thread_id: "thread-1".into(),
                    frame_id: "frame-1".into(),
                    layer_id: Some("l3".into()),
                    x: 10.0,
                    y: 20.0,
                    message_id: "message-1".into(),
                    author: None,
                    text: "  Make this bigger  ".into(),
                },
            },
        )
        .unwrap();
        let thread = &result.work.pages[0].comments[0];
        assert_eq!(thread.messages[0].text, "Make this bigger");
        assert_eq!(thread.messages[0].author, CanvasCommentAuthor::User);
        assert_eq!(thread.status, CanvasCommentStatus::Open);

        do_change_comments(
            &conn,
            CanvasCommentsInput {
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                operation: CommentOperation::Reply {
                    thread_id: "thread-1".into(),
                    message_id: "message-2".into(),
                    author: Some(CanvasCommentAuthor::Agent),
                    text: "Done".into(),
                },
            },
        )
        .unwrap();
        do_change_comments(
            &conn,
            CanvasCommentsInput {
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                operation: CommentOperation::Edit {
                    thread_id: "thread-1".into(),
                    message_id: "message-2".into(),
                    text: "Fixed".into(),
                },
            },
        )
        .unwrap();
        let (resolved, _) = do_change_comments(
            &conn,
            CanvasCommentsInput {
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                operation: CommentOperation::Resolve {
                    thread_id: "thread-1".into(),
                },
            },
        )
        .unwrap();
        assert_eq!(
            resolved.work.pages[0].comments[0].status,
            CanvasCommentStatus::Resolved
        );
        let (moved, _) = do_change_comments(
            &conn,
            CanvasCommentsInput {
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                operation: CommentOperation::Move {
                    thread_id: "thread-1".into(),
                    x: 40.0,
                    y: 50.0,
                    layer_id: Some(Some("l4".into())),
                },
            },
        )
        .unwrap();
        let thread = &moved.work.pages[0].comments[0];
        assert_eq!(thread.x, 40.0);
        assert_eq!(thread.layer_id.as_deref(), Some("l4"));

        let (read, _) = do_change_comments(
            &conn,
            CanvasCommentsInput {
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                operation: CommentOperation::MarkRead { thread_id: None },
            },
        )
        .unwrap();
        assert!(read.work.pages[0].comments[0].read_at.is_some());

        let (deleted, _) = do_change_comments(
            &conn,
            CanvasCommentsInput {
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                operation: CommentOperation::Delete {
                    thread_id: "thread-1".into(),
                    message_id: Some("message-1".into()),
                },
            },
        )
        .unwrap();
        assert_eq!(deleted.work.pages[0].comments[0].messages.len(), 1);
        let (deleted, _) = do_change_comments(
            &conn,
            CanvasCommentsInput {
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                operation: CommentOperation::Delete {
                    thread_id: "thread-1".into(),
                    message_id: None,
                },
            },
        )
        .unwrap();
        assert!(deleted.work.pages[0].comments.is_empty());

        // Message and thread limits.
        let mut work = deleted.work.clone();
        work.pages[0].comments.push(CanvasCommentThread {
            id: "thread-full".into(),
            frame_id: "frame-1".into(),
            layer_id: None,
            x: 0.0,
            y: 0.0,
            status: CanvasCommentStatus::Open,
            created_at: 1,
            updated_at: 1,
            read_at: None,
            messages: (0..MAX_COMMENT_MESSAGES)
                .map(|index| CanvasCommentMessage {
                    id: format!("m{index}"),
                    author: CanvasCommentAuthor::User,
                    text: "x".into(),
                    created_at: 1,
                })
                .collect(),
        });
        let loaded = load_work(&conn, "work-1").unwrap();
        canvas_store::persist_work(&conn, &loaded.row, &work).unwrap();
        let full = do_change_comments(
            &conn,
            CanvasCommentsInput {
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                operation: CommentOperation::Reply {
                    thread_id: "thread-full".into(),
                    message_id: "overflow".into(),
                    author: None,
                    text: "One more".into(),
                },
            },
        )
        .unwrap_err();
        assert_eq!(full.code, "limit");
    }

    #[test]
    fn restore_frames_replaces_and_removes_frames_and_their_comments() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let mut work = seed_work(&conn, "work-1");
        work.pages[0].comments.push(comment_thread(
            "thread-1",
            "frame-1",
            None,
            1.0,
            2.0,
            "message-1",
            CanvasCommentAuthor::User,
            "Note",
            1,
        ));
        let loaded = load_work(&conn, "work-1").unwrap();
        let saved = canvas_store::persist_work(&conn, &loaded.row, &work).unwrap();
        work = saved.work;

        let restored_frame = sample_frame("frame-2", "<div>Restored</div>");
        let (result, _) = do_restore_frames(
            &conn,
            CanvasRestoreFramesInput {
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                frames: vec![restored_frame],
                remove_frame_ids: vec!["frame-1".into()],
                expected_revision: None,
            },
        )
        .unwrap();
        assert_eq!(result.removed_frame_ids, vec!["frame-1".to_string()]);
        assert_eq!(result.frames.len(), 1);
        assert_eq!(result.frames[0].id, "frame-2");
        let page = &result.work.pages[0];
        assert_eq!(page.frames.len(), 1);
        assert_eq!(page.frames[0].id, "frame-2");
        assert!(page.comments.is_empty());

        // Restoring over an existing frame bumps its revision.
        let mut replacement = sample_frame("frame-2", "<div>Replaced</div>");
        replacement.revision = 99;
        let (result, _) = do_restore_frames(
            &conn,
            CanvasRestoreFramesInput {
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                frames: vec![replacement],
                remove_frame_ids: vec![],
                expected_revision: None,
            },
        )
        .unwrap();
        assert_eq!(result.frames[0].revision, 2);
        let _ = work;
    }

    #[test]
    fn put_frame_creates_replaces_and_respects_page_limits() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        create_work(&conn, empty_work("work-1", "Put", "page-1", "Page 1", 0)).unwrap();

        let (result, event) = do_put_frame(
            &conn,
            CanvasPutFrameInput {
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                frame_id: Some("frame-1".into()),
                title: "Hero".into(),
                x: Some(10.0),
                y: Some(20.0),
                width: Some(1440),
                height: Some(900),
                html: r#"<div class="card"><h1>Hello</h1><script>alert(1)</script></div>"#.into(),
                css: Some(".card { padding: 16px }".into()),
                expected_revision: None,
            },
        )
        .unwrap();
        assert!(result.created);
        assert_eq!(result.frame.revision, 1);
        assert_eq!(result.frame.layers.nodes.len(), 3);
        assert!(result.dropped.iter().any(|entry| entry.contains("script")));
        assert_eq!(event.frame_id.as_deref(), Some("frame-1"));

        let stale = do_put_frame(
            &conn,
            CanvasPutFrameInput {
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                frame_id: Some("frame-1".into()),
                title: "Hero".into(),
                x: None,
                y: None,
                width: None,
                height: None,
                html: "<div>Again</div>".into(),
                css: None,
                expected_revision: Some(5),
            },
        )
        .unwrap_err();
        assert_eq!(stale.code, "conflict");

        let (replaced, _) = do_put_frame(
            &conn,
            CanvasPutFrameInput {
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                frame_id: Some("frame-1".into()),
                title: "Hero".into(),
                x: None,
                y: None,
                width: None,
                height: None,
                html: "<div>Again</div>".into(),
                css: None,
                expected_revision: Some(1),
            },
        )
        .unwrap();
        assert!(!replaced.created);
        assert_eq!(replaced.frame.revision, 2);
        assert_eq!(replaced.work.pages[0].frames.len(), 1);
    }

    #[test]
    fn import_image_validates_bytes_and_get_asset_returns_owned_bytes() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        seed_work(&conn, "work-1");
        let png = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4];
        let data = base64::engine::general_purpose::STANDARD.encode(&png);

        let (result, _) = do_import_image(
            &conn,
            CanvasImportImageInput {
                work_id: "work-1".into(),
                id: "asset-1".into(),
                name: Some("hero.png".into()),
                data_base64: data.clone(),
                mime_type: None,
                width: Some(12),
                height: Some(12),
            },
        )
        .unwrap();
        assert_eq!(result.asset.mime_type, "image/png");
        assert_eq!(result.asset.size_bytes, png.len() as u64);
        assert_eq!(result.work.assets.len(), 1);

        let stored = canvas_store::load_work_asset(&conn, "work-1", "asset-1")
            .unwrap()
            .unwrap();
        assert_eq!(stored.bytes, png);

        let duplicate = do_import_image(
            &conn,
            CanvasImportImageInput {
                work_id: "work-1".into(),
                id: "asset-1".into(),
                name: None,
                data_base64: data.clone(),
                mime_type: None,
                width: None,
                height: None,
            },
        )
        .unwrap_err();
        assert_eq!(duplicate.code, "conflict");

        let wrong_mime = do_import_image(
            &conn,
            CanvasImportImageInput {
                work_id: "work-1".into(),
                id: "asset-2".into(),
                name: None,
                data_base64: data.clone(),
                mime_type: Some("image/jpeg".into()),
                width: None,
                height: None,
            },
        )
        .unwrap_err();
        assert_eq!(wrong_mime.code, "invalid");

        let unsupported = do_import_image(
            &conn,
            CanvasImportImageInput {
                work_id: "work-1".into(),
                id: "asset-3".into(),
                name: None,
                data_base64: base64::engine::general_purpose::STANDARD.encode(b"<svg/>"),
                mime_type: None,
                width: None,
                height: None,
            },
        )
        .unwrap_err();
        assert_eq!(unsupported.code, "invalid");

        let data_url = format!("data:image/png;base64,{}", data);
        let (from_url, _) = do_import_image(
            &conn,
            CanvasImportImageInput {
                work_id: "work-1".into(),
                id: "asset-4".into(),
                name: None,
                data_base64: data_url,
                mime_type: None,
                width: None,
                height: None,
            },
        )
        .unwrap();
        assert_eq!(from_url.asset.mime_type, "image/png");

        // Another work cannot read work-1's asset through the work-scoped loader.
        create_work(&conn, empty_work("work-2", "Other", "page-1", "Page 1", 0)).unwrap();
        assert!(canvas_store::load_work_asset(&conn, "work-2", "asset-1")
            .unwrap()
            .is_none());
        let any = canvas_store::load_asset_any(&conn, "asset-1")
            .unwrap()
            .unwrap();
        assert_eq!(any.0, "image/png");
        assert_eq!(any.2, png);
    }

    #[test]
    fn add_font_validates_woff2_and_copy_assets_between_works() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        seed_work(&conn, "work-1");
        seed_work(&conn, "work-2");
        let woff2 = b"wOF2fakefontdata".to_vec();
        let data = base64::engine::general_purpose::STANDARD.encode(&woff2);

        let not_font = do_add_font(
            &conn,
            CanvasAddFontInput {
                work_id: "work-1".into(),
                id: "font-bad".into(),
                family: "Inter".into(),
                weight: 400,
                style: "normal".into(),
                data_base64: base64::engine::general_purpose::STANDARD.encode(b"not a font"),
                name: None,
            },
        )
        .unwrap_err();
        assert_eq!(not_font.code, "invalid");

        let (result, _) = do_add_font(
            &conn,
            CanvasAddFontInput {
                work_id: "work-1".into(),
                id: "font-1".into(),
                family: "Inter".into(),
                weight: 600,
                style: "normal".into(),
                data_base64: data,
                name: None,
            },
        )
        .unwrap();
        assert_eq!(result.asset.mime_type, "font/woff2");
        let font = result.asset.font.as_ref().unwrap();
        assert_eq!(font.family, "Inter");
        assert_eq!(font.weight, 600);

        let (copied, _) = do_copy_assets(
            &conn,
            CanvasCopyAssetsInput {
                source_work_id: "work-1".into(),
                target_work_id: "work-2".into(),
                asset_ids: vec!["font-1".into()],
            },
        )
        .unwrap();
        assert_eq!(copied.assets.len(), 1);
        assert_eq!(copied.work.assets.len(), 1);
        assert!(canvas_store::load_work_asset(&conn, "work-2", "font-1")
            .unwrap()
            .is_some());

        // Copying again with the same hash is a no-op.
        let (again, event) = do_copy_assets(
            &conn,
            CanvasCopyAssetsInput {
                source_work_id: "work-1".into(),
                target_work_id: "work-2".into(),
                asset_ids: vec!["font-1".into()],
            },
        )
        .unwrap();
        assert!(again.assets.is_empty());
        assert!(event.is_none());

        let missing = do_copy_assets(
            &conn,
            CanvasCopyAssetsInput {
                source_work_id: "work-1".into(),
                target_work_id: "work-2".into(),
                asset_ids: vec!["ghost".into()],
            },
        )
        .unwrap_err();
        assert_eq!(missing.code, "not_found");
    }

    #[test]
    fn chat_binding_and_selection_validate_binding_frames_and_layers() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        seed_work(&conn, "work-1");
        let (bound, _) = do_bind_chat(
            &conn,
            CanvasBindChatInput {
                work_id: "work-1".into(),
                thread_id: "thread-1".into(),
                page_id: "page-1".into(),
                used_at: Some(42),
            },
        )
        .unwrap();
        assert_eq!(bound.work.chats.len(), 1);
        assert_eq!(bound.work.chats[0].used_at, 42);

        let selection = validate_selection(
            &conn,
            &ChatSelectionInput {
                thread_id: "thread-1".into(),
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                frame_ids: vec!["frame-1".into()],
                layer_ids: vec!["l3".into()],
            },
        )
        .unwrap()
        .unwrap();
        assert_eq!(selection.frame_ids, vec!["frame-1".to_string()]);
        assert_eq!(selection.layer_ids, vec!["l3".to_string()]);

        let unbound = validate_selection(
            &conn,
            &ChatSelectionInput {
                thread_id: "thread-2".into(),
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                frame_ids: vec!["frame-1".into()],
                layer_ids: vec![],
            },
        )
        .unwrap_err();
        assert_eq!(unbound.code, "invalid");

        let missing_frame = validate_selection(
            &conn,
            &ChatSelectionInput {
                thread_id: "thread-1".into(),
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                frame_ids: vec!["ghost".into()],
                layer_ids: vec![],
            },
        )
        .unwrap_err();
        assert_eq!(missing_frame.code, "not_found");

        let missing_layer = validate_selection(
            &conn,
            &ChatSelectionInput {
                thread_id: "thread-1".into(),
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                frame_ids: vec!["frame-1".into()],
                layer_ids: vec!["ghost".into()],
            },
        )
        .unwrap_err();
        assert_eq!(missing_layer.code, "not_found");

        let cleared = validate_selection(
            &conn,
            &ChatSelectionInput {
                thread_id: "thread-1".into(),
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                frame_ids: vec![],
                layer_ids: vec![],
            },
        )
        .unwrap();
        assert!(cleared.is_none());
    }

    #[test]
    fn restore_turn_restores_snapshot_and_marks_history_restored() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let original = seed_work(&conn, "work-1");
        let snapshot = serde_json::to_string(&serde_json::json!({
            "work": original,
            "pageId": "page-1",
            "frameIds": ["frame-1"],
        }))
        .unwrap();
        let history_id = canvas_store::insert_turn_history(
            &conn, "thread-1", "turn-1", "work-1", "page-1", &snapshot, true,
        )
        .unwrap();

        // Mutate the frame.
        do_edit_layers(&conn, edit_input("work-1", "frame-1", "mut-1")).unwrap();
        let changed = load_work(&conn, "work-1").unwrap().work;
        assert!(matches!(
            &changed.pages[0].frames[0].layers.nodes[2],
            DesignLayer::Text { text, .. } if text == "Updated title"
        ));

        let (restored, event) = do_restore_turn(
            &conn,
            CanvasRestoreTurnInput {
                thread_id: Some("thread-1".into()),
                turn_id: Some("turn-1".into()),
                history_id: None,
            },
        )
        .unwrap();
        assert_eq!(event.page_id.as_deref(), Some("page-1"));
        let text = &restored.work.pages[0].frames[0].layers.nodes[2];
        assert!(matches!(text, DesignLayer::Text { text, .. } if text == "Title"));
        assert_eq!(restored.history_id, history_id);
        let cards = canvas_store::list_turn_history(&conn, Some("thread-1"), None, None).unwrap();
        assert_eq!(cards[0].restored_at, Some(restored.restored_at));

        let missing = do_restore_turn(
            &conn,
            CanvasRestoreTurnInput {
                thread_id: Some("thread-1".into()),
                turn_id: Some("missing".into()),
                history_id: None,
            },
        )
        .unwrap_err();
        assert_eq!(missing.code, "not_found");
    }

    #[test]
    fn folders_and_works_can_be_created_updated_and_listed_through_do_functions() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let folder = do_create_folder(
            &conn,
            CanvasCreateFolderInput {
                id: "folder-1".into(),
                title: "Designs".into(),
                folder_id: None,
            },
        )
        .unwrap();
        assert_eq!(folder.kind, "folder");
        assert_eq!(
            folder
                .folder
                .as_ref()
                .unwrap()
                .get("kind")
                .and_then(Value::as_str),
            Some("folder")
        );

        let created = do_create(
            &conn,
            CanvasCreateInput {
                id: "work-1".into(),
                title: "Landing".into(),
                folder_id: Some("folder-1".into()),
                project_id: Some("project-1".into()),
                pages: None,
            },
        )
        .unwrap();
        let work = created.work.as_ref().unwrap();
        assert_eq!(work.pages.len(), 1);
        assert_eq!(work.pages[0].id, "page-1");

        let (updated, event) = do_update(
            &conn,
            CanvasUpdateInput {
                id: "work-1".into(),
                title: Some("Landing v2".into()),
                folder_id: Some(None),
                project_id: None,
                archived: None,
                cover: None,
            },
        )
        .unwrap();
        assert!(event.is_some());
        let work = updated.work.as_ref().unwrap();
        assert_eq!(work.title, "Landing v2");
        assert!(work.folder_id.is_none());

        let listed = canvas_store::list_entries(&conn, &CanvasListFilter::default()).unwrap();
        assert_eq!(listed.works.len(), 1);
        assert_eq!(listed.folders.len(), 1);

        let duplicate = do_duplicate(
            &conn,
            CanvasDuplicateInput {
                id: "work-1".into(),
                new_id: "work-2".into(),
                title: None,
            },
        )
        .unwrap();
        assert_eq!(duplicate.kind, "work");
        assert_eq!(duplicate.work.as_ref().unwrap().title, "Landing v2 (copy)");
        assert_eq!(duplicate.revision, 1);

        let missing = do_duplicate(
            &conn,
            CanvasDuplicateInput {
                id: "work-1".into(),
                new_id: "work-2".into(),
                title: None,
            },
        )
        .unwrap_err();
        assert_eq!(missing.code, "conflict");
    }

    #[test]
    fn asset_blobs_survive_asset_copy_and_scheme_lookup_requires_known_id() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let bytes = vec![1u8, 2, 3];
        let sha = canvas_store::sha256_hex(&bytes);
        store_asset_blob(&conn, &sha, &bytes).unwrap();
        create_folder(&conn, empty_folder("folder-1", "Designs", 0)).unwrap();
        assert!(canvas_store::load_asset_any(&conn, "unknown")
            .unwrap()
            .is_none());
        // Seed a work with an asset row to exercise the lookup path used by the scheme.
        let mut work = seed_work(&conn, "work-1");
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
        let loaded = load_work(&conn, "work-1").unwrap();
        canvas_store::persist_work(&conn, &loaded.row, &work).unwrap();
        let (mime, found_sha, found_bytes) = canvas_store::load_asset_any(&conn, "asset-1")
            .unwrap()
            .unwrap();
        assert_eq!(mime, "image/png");
        assert_eq!(found_sha, sha);
        assert_eq!(found_bytes, bytes);
    }

    #[test]
    fn render_hub_delivers_first_answer_and_rejects_duplicate_ids() {
        let hub = RenderHub::default();
        let receiver = hub.register("req-1").unwrap();
        assert_eq!(hub.pending_count(), 1);
        assert_eq!(hub.register("req-1").unwrap_err().code, "conflict");
        assert!(hub.resolve("req-1", serde_json::json!({"ok": true})));
        assert_eq!(
            receiver.blocking_recv().unwrap(),
            serde_json::json!({"ok": true})
        );
        assert!(!hub.resolve("req-1", serde_json::json!({"late": true})));
        assert_eq!(hub.pending_count(), 0);

        let _receiver = hub.register("req-2").unwrap();
        hub.cancel("req-2");
        assert_eq!(hub.pending_count(), 0);

        let _first = hub.register("a").unwrap();
        let _second = hub.register("b").unwrap();
        assert_eq!(hub.cancel_all(), 2);
        assert_eq!(hub.pending_count(), 0);
        assert!(!hub.worker_is_ready());
        hub.mark_worker_ready();
        assert!(hub.worker_is_ready());
    }

    // -----------------------------------------------------------------------
    // Render channel tests (fake transport, no webview required)
    // -----------------------------------------------------------------------

    struct FakeTransport {
        hub: std::sync::Arc<RenderHub>,
        window_emit_ok: bool,
        window_answer: bool,
        window_cancel: bool,
        ensure_ok: bool,
        worker_emit_ok: bool,
        worker_answer: bool,
        delay: std::time::Duration,
        window_calls: std::sync::atomic::AtomicUsize,
        ensure_calls: std::sync::atomic::AtomicUsize,
        worker_calls: std::sync::atomic::AtomicUsize,
        active: std::sync::Arc<std::sync::atomic::AtomicUsize>,
        max_active: std::sync::Arc<std::sync::atomic::AtomicUsize>,
    }

    impl FakeTransport {
        fn worker_only(hub: std::sync::Arc<RenderHub>, delay: std::time::Duration) -> Self {
            Self {
                hub,
                window_emit_ok: false,
                window_answer: false,
                window_cancel: false,
                ensure_ok: true,
                worker_emit_ok: true,
                worker_answer: true,
                delay,
                window_calls: Default::default(),
                ensure_calls: Default::default(),
                worker_calls: Default::default(),
                active: Default::default(),
                max_active: Default::default(),
            }
        }

        fn calls(counter: &std::sync::atomic::AtomicUsize) -> usize {
            counter.load(std::sync::atomic::Ordering::SeqCst)
        }
    }

    impl RenderTransport for FakeTransport {
        fn emit_window(&self, request: &CanvasRenderRequest) -> Result<(), String> {
            self.window_calls
                .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            if !self.window_emit_ok {
                return Err("No app window is open".into());
            }
            if self.window_answer || self.window_cancel {
                let hub = self.hub.clone();
                let request_id = request.request_id.clone();
                let cancel = self.window_cancel;
                let delay = self.delay;
                let answer = move || {
                    if cancel {
                        hub.cancel(&request_id);
                    } else {
                        hub.resolve(
                            &request_id,
                            serde_json::json!({"kind": "image", "source": "window"}),
                        );
                    }
                };
                if delay.is_zero() {
                    answer();
                } else {
                    std::thread::spawn(move || {
                        std::thread::sleep(delay);
                        answer();
                    });
                }
            }
            Ok(())
        }

        async fn ensure_worker(&self) -> Result<(), String> {
            self.ensure_calls
                .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            if self.ensure_ok {
                self.hub.mark_worker_ready();
                Ok(())
            } else {
                Err("The render worker did not become ready in time".into())
            }
        }

        fn emit_worker(&self, request: &CanvasRenderRequest) -> Result<(), String> {
            self.worker_calls
                .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            if !self.worker_emit_ok {
                return Err("worker webview is gone".into());
            }
            if self.worker_answer {
                let hub = self.hub.clone();
                let request_id = request.request_id.clone();
                let delay = self.delay;
                let active = self.active.clone();
                let max_active = self.max_active.clone();
                std::thread::spawn(move || {
                    let now = active.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
                    max_active.fetch_max(now, std::sync::atomic::Ordering::SeqCst);
                    std::thread::sleep(delay);
                    // Release the fake worker slot before answering, so a
                    // completed request implies no worker is still busy.
                    active.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
                    hub.resolve(
                        &request_id,
                        serde_json::json!({"kind": "image", "source": "worker"}),
                    );
                });
            }
            Ok(())
        }
    }

    fn render_request(id: &str, measure: bool) -> CanvasRenderRequest {
        CanvasRenderRequest {
            request_id: id.into(),
            work_id: "work-1".into(),
            page_id: "page-1".into(),
            frame_id: "frame-1".into(),
            layer_id: None,
            max_side: 1024,
            scale: None,
            measure: Some(measure),
            qa: None,
        }
    }

    fn render_test_limits() -> RenderLimits {
        RenderLimits {
            window_probe: Duration::from_millis(150),
            measure_timeout: Duration::from_millis(1_500),
            image_timeout: Duration::from_millis(1_500),
        }
    }

    #[test]
    fn render_prefers_an_app_window_answer_over_the_worker() {
        let hub = std::sync::Arc::new(RenderHub::default());
        let transport = FakeTransport {
            window_emit_ok: true,
            window_answer: true,
            delay: Duration::ZERO,
            ..FakeTransport::worker_only(hub.clone(), Duration::from_millis(10))
        };
        let answer = tauri::async_runtime::block_on(request_render_with(
            &hub,
            &transport,
            render_request("r-win", false),
            render_test_limits(),
        ))
        .unwrap();
        assert_eq!(answer["source"], "window");
        assert_eq!(FakeTransport::calls(&transport.window_calls), 1);
        assert_eq!(FakeTransport::calls(&transport.ensure_calls), 0);
        assert_eq!(FakeTransport::calls(&transport.worker_calls), 0);
        assert_eq!(hub.pending_count(), 0);
    }

    #[test]
    fn render_falls_back_to_the_hidden_worker_when_no_window_answers() {
        let hub = std::sync::Arc::new(RenderHub::default());
        // No app window at all.
        let transport = FakeTransport::worker_only(hub.clone(), Duration::from_millis(5));
        let answer = tauri::async_runtime::block_on(request_render_with(
            &hub,
            &transport,
            render_request("r-nowin", false),
            render_test_limits(),
        ))
        .unwrap();
        assert_eq!(answer["source"], "worker");
        assert_eq!(FakeTransport::calls(&transport.window_calls), 1);
        assert_eq!(FakeTransport::calls(&transport.ensure_calls), 1);
        assert_eq!(FakeTransport::calls(&transport.worker_calls), 1);
        assert_eq!(hub.pending_count(), 0);

        // A window accepted the event but never answered before the probe.
        let silent = FakeTransport {
            window_emit_ok: true,
            window_answer: false,
            ..FakeTransport::worker_only(hub.clone(), Duration::from_millis(5))
        };
        let answer = tauri::async_runtime::block_on(request_render_with(
            &hub,
            &silent,
            render_request("r-silent", true),
            render_test_limits(),
        ))
        .unwrap();
        assert_eq!(answer["source"], "worker");
        assert_eq!(FakeTransport::calls(&silent.window_calls), 1);
        assert_eq!(FakeTransport::calls(&silent.ensure_calls), 1);
        assert_eq!(FakeTransport::calls(&silent.worker_calls), 1);
        assert_eq!(hub.pending_count(), 0);
    }

    #[test]
    fn render_reports_unavailable_when_the_worker_cannot_answer() {
        let hub = std::sync::Arc::new(RenderHub::default());
        let not_ready = FakeTransport {
            ensure_ok: false,
            ..FakeTransport::worker_only(hub.clone(), Duration::from_millis(5))
        };
        let error = tauri::async_runtime::block_on(request_render_with(
            &hub,
            &not_ready,
            render_request("r-not-ready", false),
            render_test_limits(),
        ))
        .unwrap_err();
        assert_eq!(error.code, "unavailable");
        assert!(error.message.contains("No window answered"));
        assert_eq!(FakeTransport::calls(&not_ready.worker_calls), 0);
        assert_eq!(hub.pending_count(), 0);

        let emit_fails = FakeTransport {
            window_emit_ok: true,
            worker_emit_ok: false,
            ..FakeTransport::worker_only(hub.clone(), Duration::from_millis(5))
        };
        let error = tauri::async_runtime::block_on(request_render_with(
            &hub,
            &emit_fails,
            render_request("r-emit", false),
            render_test_limits(),
        ))
        .unwrap_err();
        assert_eq!(error.code, "unavailable");
        assert!(error.message.contains("Could not publish"));
        assert_eq!(hub.pending_count(), 0);

        // Worker accepted the request but never answered: timeout cancels it.
        let silent_worker = FakeTransport {
            window_emit_ok: false,
            worker_answer: false,
            ..FakeTransport::worker_only(hub.clone(), Duration::from_millis(5))
        };
        let limits = RenderLimits {
            window_probe: Duration::from_millis(20),
            measure_timeout: Duration::from_millis(80),
            image_timeout: Duration::from_millis(80),
        };
        let error = tauri::async_runtime::block_on(request_render_with(
            &hub,
            &silent_worker,
            render_request("r-timeout", false),
            limits,
        ))
        .unwrap_err();
        assert_eq!(error.code, "unavailable");
        assert!(error.message.contains("No window answered"));
        assert_eq!(hub.pending_count(), 0);
        assert_eq!(FakeTransport::calls(&silent_worker.worker_calls), 1);
    }

    #[test]
    fn render_cancellation_surfaces_and_drops_the_pending_request() {
        let hub = std::sync::Arc::new(RenderHub::default());
        let transport = FakeTransport {
            window_emit_ok: true,
            window_cancel: true,
            delay: Duration::ZERO,
            ..FakeTransport::worker_only(hub.clone(), Duration::from_millis(5))
        };
        let limits = RenderLimits {
            window_probe: Duration::from_millis(300),
            measure_timeout: Duration::from_millis(600),
            image_timeout: Duration::from_millis(600),
        };
        let error = tauri::async_runtime::block_on(request_render_with(
            &hub,
            &transport,
            render_request("r-cancel", false),
            limits,
        ))
        .unwrap_err();
        assert_eq!(error.code, "unavailable");
        assert!(error.message.contains("cancelled"));
        assert_eq!(FakeTransport::calls(&transport.ensure_calls), 0);
        assert_eq!(hub.pending_count(), 0);
    }

    #[test]
    fn render_requests_queue_and_run_at_most_two_at_a_time() {
        let hub = std::sync::Arc::new(RenderHub::default());
        let transport = std::sync::Arc::new(FakeTransport::worker_only(
            hub.clone(),
            Duration::from_millis(120),
        ));
        let limits = RenderLimits {
            window_probe: Duration::from_millis(10),
            measure_timeout: Duration::from_millis(2_000),
            image_timeout: Duration::from_millis(2_000),
        };
        let handles: Vec<_> = (0..4)
            .map(|index| {
                let hub = hub.clone();
                let transport = transport.clone();
                std::thread::spawn(move || {
                    tauri::async_runtime::block_on(request_render_with(
                        &hub,
                        transport.as_ref(),
                        render_request(&format!("r-queue-{index}"), false),
                        limits,
                    ))
                })
            })
            .collect();
        for handle in handles {
            let answer = handle.join().unwrap().unwrap();
            assert_eq!(answer["source"], "worker");
        }
        assert_eq!(FakeTransport::calls(&transport.worker_calls), 4);
        assert_eq!(
            transport
                .max_active
                .load(std::sync::atomic::Ordering::SeqCst),
            MAX_CONCURRENT_RENDERS
        );
        assert_eq!(
            transport.active.load(std::sync::atomic::Ordering::SeqCst),
            0
        );
        assert_eq!(hub.pending_count(), 0);
    }

    #[test]
    fn read_code_exports_react_and_tailwind_for_a_frame_or_subtree() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        seed_work(&conn, "work-1");

        let react = do_read_code(
            &conn,
            CanvasReadCodeInput {
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                frame_id: "frame-1".into(),
                format: "react_inline".into(),
                layer_id: None,
            },
        )
        .unwrap();
        assert_eq!(react.format, "react_inline");
        assert!(react.code.contains("export default function"));
        assert!(react.code.contains("className=\"card\""));
        assert!(react.code.contains("<h1>Title</h1>"));

        let tailwind = do_read_code(
            &conn,
            CanvasReadCodeInput {
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                frame_id: "frame-1".into(),
                format: "tailwind".into(),
                layer_id: Some("l3".into()),
            },
        )
        .unwrap();
        assert_eq!(tailwind.layer_id.as_deref(), Some("l3"));
        assert!(tailwind.code.contains("Title"));

        let missing = do_read_code(
            &conn,
            CanvasReadCodeInput {
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                frame_id: "frame-1".into(),
                format: "tailwind".into(),
                layer_id: Some("ghost".into()),
            },
        )
        .unwrap_err();
        assert_eq!(missing.code, "not_found");

        let bad_format = do_read_code(
            &conn,
            CanvasReadCodeInput {
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                frame_id: "frame-1".into(),
                format: "vue".into(),
                layer_id: None,
            },
        )
        .unwrap_err();
        assert_eq!(bad_format.code, "invalid");
    }

    struct TempExportDir(std::path::PathBuf);

    impl TempExportDir {
        fn new(label: &str) -> Self {
            let path = std::env::temp_dir().join(format!(
                "vibegrid-canvas-export-{label}-{}",
                uuid::Uuid::new_v4().simple()
            ));
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for TempExportDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn design_tokens_update_read_code_and_export_to_workspace() {
        use vibegrid_app::canvas::model::{CanvasVariable, CanvasVariableKind};
        let store = store();
        let conn = store.lock_conn().unwrap();
        seed_work(&conn, "work-1");

        // Variables are validated and persisted.
        let invalid = do_set_variables(
            &conn,
            CanvasVariablesInput {
                work_id: "work-1".into(),
                variables: vec![CanvasVariable {
                    id: "var-bad".into(),
                    name: "Bad Name".into(),
                    kind: CanvasVariableKind::Color,
                    value: "#112233".into(),
                }],
            },
        )
        .unwrap_err();
        assert_eq!(invalid.code, "invalid");

        let (payload, event) = do_set_variables(
            &conn,
            CanvasVariablesInput {
                work_id: "work-1".into(),
                variables: vec![
                    CanvasVariable {
                        id: "var-1".into(),
                        name: "color-primary".into(),
                        kind: CanvasVariableKind::Color,
                        value: "#112233".into(),
                    },
                    CanvasVariable {
                        id: "var-2".into(),
                        name: "space-md".into(),
                        kind: CanvasVariableKind::Space,
                        value: "16px".into(),
                    },
                ],
            },
        )
        .unwrap();
        assert_eq!(event.scope, "work");
        assert_eq!(payload.work.as_ref().unwrap().variables.len(), 2);

        // Code export includes the token CSS block and returns `tokensCss`.
        let code = do_read_code(
            &conn,
            CanvasReadCodeInput {
                work_id: "work-1".into(),
                page_id: "page-1".into(),
                frame_id: "frame-1".into(),
                format: "react_inline".into(),
                layer_id: None,
            },
        )
        .unwrap();
        assert!(code.code.contains("Design tokens"));
        let tokens = code.tokens_css.expect("tokens css");
        assert!(tokens.contains("--color-primary: #112233;"));
        assert!(tokens.contains("--space-md: 16px;"));

        // Export to a workspace folder writes the component and token CSS.
        let dir = TempExportDir::new("basic");
        let directory = dir.0.to_string_lossy().into_owned();
        let input = CanvasExportToWorkspaceInput {
            work_id: "work-1".into(),
            page_id: "page-1".into(),
            frame_id: "frame-1".into(),
            format: Some("tailwind".into()),
            layer_id: None,
            directory: directory.clone(),
            file_name: None,
            include_tokens: None,
            checkpoint: Some(true),
            session_id: None,
        };
        let first = do_export_to_workspace(&conn, &input, None).unwrap();
        assert_eq!(first.format, "tailwind");
        assert_eq!(first.files.len(), 2);
        let component = first
            .files
            .iter()
            .find(|file| file.relative == "Hero.tsx")
            .unwrap();
        assert!(component.created && component.changed);
        let tokens_file = first
            .files
            .iter()
            .find(|file| file.relative == "design-tokens.css")
            .unwrap();
        assert!(tokens_file.changed);
        let written = std::fs::read_to_string(dir.0.join("Hero.tsx")).unwrap();
        assert!(written.contains("Design tokens"));
        assert_eq!(
            std::fs::read_to_string(dir.0.join("design-tokens.css")).unwrap(),
            first.tokens_css.clone().unwrap()
        );
        // Without a checkpoint store the checkpoint is skipped, not failed.
        assert!(first.checkpoint.requested);
        assert!(!first.checkpoint.created);
        assert!(first
            .checkpoint
            .reason
            .as_deref()
            .unwrap_or("")
            .contains("Skipped"));

        // A second export is a no-op for unchanged files.
        let second = do_export_to_workspace(&conn, &input, None).unwrap();
        assert!(second
            .files
            .iter()
            .all(|file| !file.changed && !file.created));

        // File names are sanitized to a single path segment.
        let mut named = input.clone();
        named.file_name = Some("../My Screen.tsx".into());
        named.include_tokens = Some(false);
        let third = do_export_to_workspace(&conn, &named, None).unwrap();
        assert_eq!(third.files.len(), 1);
        assert_eq!(third.files[0].relative, "My-Screen.tsx");
        assert!(dir.0.join("My-Screen.tsx").exists());

        // Invalid destinations and missing frames are rejected.
        let mut bad_dir = input.clone();
        bad_dir.directory = dir.0.join("missing").to_string_lossy().into_owned();
        assert_eq!(
            do_export_to_workspace(&conn, &bad_dir, None)
                .unwrap_err()
                .code,
            "invalid"
        );
        let mut relative_dir = input.clone();
        relative_dir.directory = "relative/path".into();
        assert_eq!(
            do_export_to_workspace(&conn, &relative_dir, None)
                .unwrap_err()
                .code,
            "invalid"
        );
        let mut missing_frame = input.clone();
        missing_frame.frame_id = "ghost".into();
        assert_eq!(
            do_export_to_workspace(&conn, &missing_frame, None)
                .unwrap_err()
                .code,
            "not_found"
        );
    }

    #[test]
    fn font_catalog_entries_are_well_formed() {
        let catalog = canvas_font_catalog();
        assert!(catalog.len() >= 4);
        for entry in &catalog {
            assert!(!entry.family.is_empty());
            assert!(!entry.weights.is_empty());
            assert!(entry.styles.contains(&"normal".to_string()));
        }
    }
}
