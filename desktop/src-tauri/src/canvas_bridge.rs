use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::Engine as _;
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State};

use vibegrid_app::canvas::bridge::{self, Server, ToolInvocation};
use vibegrid_app::canvas::edit::{CanvasEditLayersInput, DesignLayerEdit};
use vibegrid_app::canvas::model::{
    CanvasCommentAuthor, CanvasCommentStatus, CanvasExportRow, CanvasVariable, CanvasWork,
};
use vibegrid_app::canvas::qa;
use vibegrid_app::canvas::read::{self, LayerReadFormat};
use vibegrid_app::canvas::tools::{CanvasToolBackend, ToolGateway, ToolOutcome};

use crate::canvas::{
    self, CanvasAddFontInput, CanvasBindChatInput, CanvasCommentsInput, CanvasCreateFolderInput,
    CanvasCreateInput, CanvasDuplicateInput, CanvasFrameLayout, CanvasImportImageInput,
    CanvasLayoutInput, CanvasPageOperation, CanvasPagesInput, CanvasPutFrameInput,
    CanvasReadCodeInput, CanvasRenderRequest, CanvasUpdateInput, CanvasVariablesInput,
    CommentOperation, RenderHub, EVENT_ACTIVITY, EVENT_PANE_REQUEST,
};
use crate::canvas_store::{self, CanvasListFilter, CanvasStoreError, FrameShot, LoadedWork};
use crate::session_store::{now_millis, SessionStore};

const ENV_ENDPOINT: &str = "VIBEGRID_CANVAS_ENDPOINT";
const ENV_TOKEN: &str = "VIBEGRID_CANVAS_TOKEN";
const ENV_SESSION: &str = "VIBEGRID_CANVAS_SESSION";
const ENV_EXECUTABLE: &str = "VIBEGRID_CANVAS_EXECUTABLE";
const ENV_KEYS: [&str; 4] = [ENV_ENDPOINT, ENV_TOKEN, ENV_SESSION, ENV_EXECUTABLE];
const SERVER_NAME: &str = "vibegrid_canvas";
const ACTIVITY_TTL_MS: i64 = 15_000;
const CLI_TIMEOUT: Duration = Duration::from_secs(15);

struct LiveTurn {
    server: Arc<Server>,
    #[allow(dead_code)]
    thread_id: String,
}

#[derive(Default)]
pub struct CanvasBridgeHost {
    previews: Mutex<HashMap<String, (std::time::Instant, String)>>,
    review: Mutex<HashSet<String>>,
    decisions: Mutex<HashMap<String, std::sync::mpsc::Sender<ReviewDecision>>>,
    paused: Mutex<HashSet<String>>,
    resumed: std::sync::Condvar,
    turns: Mutex<HashMap<String, LiveTurn>>,
}

#[derive(Default)]
pub struct CanvasQaSettings {
    strict: std::sync::atomic::AtomicBool,
}

impl CanvasQaSettings {
    pub fn strict_enabled(&self) -> bool {
        self.strict.load(std::sync::atomic::Ordering::SeqCst)
    }
}

#[tauri::command(async)]
pub fn canvas_set_qa_strict(settings: State<'_, CanvasQaSettings>, enabled: bool) -> bool {
    settings
        .strict
        .store(enabled, std::sync::atomic::Ordering::SeqCst);
    enabled
}

// EXTERNAL(WebView): a srcdoc iframe would inherit the desktop app's restriction on inline scripts.
#[tauri::command]
pub fn canvas_run_app(host: State<'_, CanvasBridgeHost>, html: String) -> Result<String, String> {
    if html.len() > 32 * 1024 * 1024 {
        return Err("Web app exceeds the 32 MB preview limit".into());
    }
    let mut entries = host.previews.lock().map_err(|_| "Preview unavailable")?;
    entries.retain(|_, (created, _)| created.elapsed() < Duration::from_secs(30));
    if entries.len() >= 4 {
        return Err("Too many pending previews. Try again shortly.".into());
    }
    let id = fresh_id("canvaspreview");
    entries.insert(id.clone(), (std::time::Instant::now(), html));
    Ok(id)
}

impl CanvasBridgeHost {
    pub fn take_preview(&self, id: &str) -> Option<String> {
        let (created, html) = self.previews.lock().ok()?.remove(id)?;
        (created.elapsed() < Duration::from_secs(30)).then_some(html)
    }
}

#[tauri::command]
pub fn canvas_review_mode(
    host: State<'_, CanvasBridgeHost>,
    key: String,
    enabled: Option<bool>,
) -> Result<bool, String> {
    let mut active = host.review.lock().map_err(|_| "Review unavailable")?;
    if let Some(value) = enabled {
        if value {
            active.insert(key.clone());
        } else {
            active.remove(&key);
        }
    }
    Ok(active.contains(&key))
}

struct ReviewDecision {
    accept: bool,
    selected: Option<Vec<usize>>,
}

fn approved_edits(
    operations: &[DesignLayerEdit],
    selected: &[usize],
) -> Result<Vec<DesignLayerEdit>, String> {
    if selected.is_empty() || selected.windows(2).any(|pair| pair[0] >= pair[1]) {
        return Err("Choose at least one edit, in original order".into());
    }
    selected
        .iter()
        .map(|&index| {
            operations
                .get(index)
                .cloned()
                .ok_or_else(|| "Invalid review selection".to_string())
        })
        .collect()
}

#[tauri::command(async)]
pub fn canvas_preview_edits(
    mut frame: vibegrid_app::canvas::model::DesignFrame,
    operations: Vec<DesignLayerEdit>,
) -> Result<vibegrid_app::canvas::model::DesignFrame, String> {
    let edit = CanvasEditLayersInput {
        work_id: "preview".into(),
        page_id: "preview".into(),
        frame_id: frame.id.clone(),
        expected_revision: Some(frame.revision),
        mutation_id: fresh_id("preview"),
        operations,
    };
    vibegrid_app::canvas::edit::apply_layer_edits(&mut frame, &edit)?;
    Ok(frame)
}

#[tauri::command]
pub fn canvas_decide(
    host: State<'_, CanvasBridgeHost>,
    id: String,
    accept: bool,
    selected: Option<Vec<usize>>,
) -> Result<(), String> {
    let send = host
        .decisions
        .lock()
        .map_err(|_| "Review unavailable")?
        .remove(&id)
        .ok_or("Review expired")?;
    send.send(ReviewDecision { accept, selected })
        .map_err(|_| "Review expired".into())
}

#[tauri::command(async)]
pub fn canvas_studio_record(
    store: State<'_, SessionStore>,
    key: String,
    value: Option<String>,
) -> Result<Option<String>, String> {
    let conn = store.lock_conn().map_err(|e| e.to_string())?;
    canvas_store::studio_record(&conn, key, value)
}

#[tauri::command(async)]
pub fn canvas_preview_markup(html: String, css: Option<String>) -> Result<Value, String> {
    let result = vibegrid_app::canvas::html::import_html(&html, css.as_deref())?;
    Ok(json!({"layers":result.layers,"dropped":result.dropped}))
}

#[tauri::command]
pub fn canvas_review_frame(frame: qa::QaFrame) -> Vec<qa::QaIssue> {
    qa::analyze(&frame)
}

#[tauri::command]
pub fn canvas_pause_writes(
    host: State<'_, CanvasBridgeHost>,
    work_id: String,
    paused: Option<bool>,
) -> Result<bool, String> {
    let mut pending = host.paused.lock().map_err(|_| "Canvas pause unavailable")?;
    match paused {
        Some(true) => {
            pending.insert(work_id.clone());
        }
        Some(false) => {
            pending.remove(&work_id);
            host.resumed.notify_all();
        }
        None => {}
    }
    Ok(pending.contains(&work_id))
}

impl CanvasBridgeHost {
    fn wait_for_resume(&self, work: &str, session: &str) -> Result<(), String> {
        let pending = self.paused.lock().map_err(|_| "Canvas pause unavailable")?;
        if !pending.contains(work) {
            return Ok(());
        }
        let (pending, _) = self
            .resumed
            .wait_timeout_while(pending, Duration::from_secs(35), |paused| {
                paused.contains(work) && self.is_active(session)
            })
            .map_err(|_| "Canvas pause unavailable")?;
        if !self.is_active(session) {
            return Err("Canvas session ended".into());
        }
        if pending.contains(work) {
            return Err("Design paused. Retry this group after the user resumes.".into());
        }
        Ok(())
    }
}

impl CanvasBridgeHost {
    #[allow(dead_code)]
    fn is_active(&self, session: &str) -> bool {
        self.turns
            .lock()
            .map(|turns| turns.contains_key(session))
            .unwrap_or(false)
    }
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CanvasBridgeStartInput {
    pub session_id: String,
    pub thread_id: String,
    pub turn_id: String,
}

fn fresh_id(prefix: &str) -> String {
    let raw = uuid::Uuid::new_v4().simple().to_string();
    format!("{prefix}{}", &raw[..20])
}

fn get_str<'a>(input: &'a Value, key: &str) -> Option<&'a str> {
    input.get(key).and_then(Value::as_str)
}

fn get_string(input: &Value, key: &str) -> Option<String> {
    get_str(input, key).map(str::to_string)
}

fn required(input: &Value, key: &str) -> Result<String, String> {
    get_str(input, key)
        .map(str::to_string)
        .ok_or_else(|| format!("{key} is required"))
}

fn get_u64(input: &Value, key: &str) -> Option<u64> {
    input.get(key).and_then(Value::as_u64)
}

fn get_bool(input: &Value, key: &str) -> Option<bool> {
    input.get(key).and_then(Value::as_bool)
}

fn emit_pane_request(app: &AppHandle, work_id: &str, page_id: Option<&str>, thread_id: &str) {
    let _ = app.emit(
        EVENT_PANE_REQUEST,
        json!({"workId": work_id, "pageId": page_id, "threadId": thread_id}),
    );
}

fn emit_activity(app: &AppHandle, thread_id: &str, outcome: &ToolOutcome) {
    let _ = app.emit(
        EVENT_ACTIVITY,
        json!({
            "threadId": thread_id,
            "kind": outcome.activity.as_str(),
            "workId": outcome.work_id,
            "pageId": outcome.page_id,
            "frameIds": outcome.frame_ids,
            "layerIds": outcome.layer_ids,
            "expiresAt": now_millis() + ACTIVITY_TTL_MS,
        }),
    );
}

fn emit_ended(app: &AppHandle, thread_id: &str) {
    let _ = app.emit(
        EVENT_ACTIVITY,
        json!({"threadId": thread_id, "ended": true}),
    );
}

struct TauriCanvasBackend {
    app: AppHandle,
    thread_id: String,
    turn_id: String,
    cards: Mutex<HashSet<String>>,
}

impl TauriCanvasBackend {
    fn review_write(
        &self,
        session: &str,
        work: &str,
        page: &str,
        before: Option<&vibegrid_app::canvas::model::DesignFrame>,
        after: &vibegrid_app::canvas::model::DesignFrame,
        operations: &[DesignLayerEdit],
    ) -> Result<Option<Vec<usize>>, String> {
        let host = self.app.state::<CanvasBridgeHost>();
        let id = fresh_id("proposal");
        let (send, recv) = std::sync::mpsc::channel();
        host.decisions
            .lock()
            .map_err(|_| "Review unavailable")?
            .insert(id.clone(), send);
        let sent = self.app.emit(
            "vibegrid:canvas-review",
            json!({"id":id,"workId":work,"pageId":page,"before":before,"after":after,"operations":operations}),
        );
        let start = std::time::Instant::now();
        let accepted = loop {
            if sent.is_err()
                || !host.is_active(session)
                || start.elapsed() >= Duration::from_secs(60)
            {
                break None;
            }
            match recv.recv_timeout(Duration::from_millis(250)) {
                Ok(value) => {
                    break (value.accept && host.is_active(session)).then_some(value.selected)
                }
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break None,
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
            }
        };
        host.decisions
            .lock()
            .map_err(|_| "Review unavailable")?
            .remove(&id);
        let _ = self.app.emit("vibegrid:canvas-review-ended", &id);
        if let Some(selection) = accepted {
            return Ok(selection);
        }
        Err("Designer declined the proposal or review expired. Do not retry without asking.".into())
    }
    fn reviewing(&self, work: &str, page: &str) -> Result<bool, String> {
        let host = self.app.state::<CanvasBridgeHost>();
        let review = host.review.lock().map_err(|_| "Review unavailable")?;
        Ok(review.contains(&format!("{work}/{page}")))
    }

    fn announce_frame(
        &self,
        work: &str,
        page: &str,
        frame: &str,
        revision: u64,
        kind: &str,
        layers: &[String],
    ) {
        let _ = self.app.emit(
            EVENT_ACTIVITY,
            json!({
                "threadId": self.thread_id,
                "kind": kind,
                "workId": work,
                "pageId": page,
                "frameIds": [frame],
                "frameRevision": revision,
                "layerIds": layers,
                "expiresAt": now_millis() + ACTIVITY_TTL_MS,
            }),
        );
    }

    fn conn(&self) -> Result<std::sync::MutexGuard<'_, rusqlite::Connection>, String> {
        let store = self
            .app
            .try_state::<SessionStore>()
            .ok_or_else(|| "Canvas store is unavailable".to_string())?;
        store.inner().lock_conn().map_err(|error| error.to_string())
    }

    fn snapshot(&self, conn: &rusqlite::Connection, work_id: &str) -> Option<CanvasWork> {
        canvas_store::load_work(conn, work_id)
            .ok()
            .map(|loaded| loaded.work)
    }

    fn record_turn_card(
        &self,
        conn: &rusqlite::Connection,
        work_id: &str,
        page_id: &str,
        before: Option<&CanvasWork>,
    ) {
        let Some(before) = before else {
            return;
        };
        if self.thread_id.trim().is_empty() {
            return;
        }
        let Ok(mut cards) = self.cards.lock() else {
            return;
        };
        if cards.contains(work_id) {
            return;
        }
        let Ok(snapshot) = serde_json::to_string(before) else {
            return;
        };
        if canvas_store::insert_turn_history(
            conn,
            self.thread_id.trim(),
            self.turn_id.trim(),
            work_id,
            page_id,
            &snapshot,
            true,
        )
        .is_ok()
        {
            cards.insert(work_id.to_string());
        }
    }

    fn selection_page(&self, work: &CanvasWork, page_id: Option<&str>) -> Result<String, String> {
        if let Some(page_id) = page_id.filter(|id| !id.is_empty()) {
            if work.pages.iter().any(|page| page.id == page_id) {
                return Ok(page_id.to_string());
            }
            return Err(format!("Page {page_id} not found"));
        }
        if let Some(selection) = self
            .app
            .try_state::<canvas::ChatSelectionStore>()
            .and_then(|store| store.get(self.thread_id.trim()))
        {
            if selection.work_id == work.id
                && work.pages.iter().any(|page| page.id == selection.page_id)
            {
                return Ok(selection.page_id);
            }
        }
        if let Some(link) = work
            .chats
            .iter()
            .find(|chat| chat.thread_id == self.thread_id.trim())
        {
            if work.pages.iter().any(|page| page.id == link.page_id) {
                return Ok(link.page_id.clone());
            }
        }
        work.pages
            .first()
            .map(|page| page.id.clone())
            .ok_or_else(|| "Canvas has no pages".to_string())
    }

    fn loaded(&self, conn: &rusqlite::Connection, work_id: &str) -> Result<LoadedWork, String> {
        canvas_store::load_work(conn, work_id).map_err(|error| error.to_string())
    }

    fn qa_strict(&self) -> bool {
        self.app
            .try_state::<CanvasQaSettings>()
            .is_some_and(|settings| settings.strict_enabled())
    }

    fn render_frame_qa(
        &self,
        work_id: &str,
        page_id: &str,
        frame_id: &str,
    ) -> Option<FrameRenderOutcome> {
        let hub = self.app.try_state::<RenderHub>()?;
        let request = CanvasRenderRequest {
            request_id: fresh_id("r"),
            work_id: work_id.to_string(),
            page_id: page_id.to_string(),
            frame_id: frame_id.to_string(),
            layer_id: None,
            max_side: 1024,
            scale: Some(1.0),
            measure: Some(false),
            qa: Some(true),
        };
        let answer =
            tauri::async_runtime::block_on(canvas::request_render(&self.app, &hub, request))
                .ok()?;
        if answer.get("kind").and_then(Value::as_str) != Some("image") {
            return None;
        }
        let issues = answer
            .get("qa")
            .cloned()
            .and_then(|raw| serde_json::from_value::<qa::QaFrame>(raw).ok())
            .map(|frame| qa::analyze(&frame));
        Some(FrameRenderOutcome {
            issues,
            shot: shot_from_answer(&answer),
        })
    }

    fn store_frame_shot(
        &self,
        work_id: &str,
        page_id: &str,
        frame_id: &str,
        revision: u64,
        shot: &CapturedShot,
    ) -> bool {
        let Ok(conn) = self.conn() else {
            return false;
        };
        canvas_store::insert_frame_shot(
            &conn,
            &FrameShot {
                work_id: work_id.to_string(),
                page_id: page_id.to_string(),
                frame_id: frame_id.to_string(),
                revision,
                sha256: shot.sha256.clone(),
                width: shot.width,
                height: shot.height,
                data_base64: shot.data_base64.clone(),
                created_at: now_millis(),
            },
        )
        .is_ok()
    }

    fn attach_qa_result(&self, value: &mut Value, issues: &[qa::QaIssue], verdict_present: bool) {
        let (errors, warnings) = qa::counts(issues);
        let Some(object) = value.as_object_mut() else {
            return;
        };
        object.insert(
            "issues".into(),
            serde_json::to_value(issues).unwrap_or_else(|_| json!([])),
        );
        object.insert(
            "issueCounts".into(),
            json!({"errors": errors, "warnings": warnings}),
        );
        if self.qa_strict() && !verdict_present {
            if let Some(notice) = qa::strict_notice(issues) {
                let merged = match object.get("notice").and_then(Value::as_str) {
                    Some(existing) if !existing.is_empty() => format!("{existing} {notice}"),
                    _ => notice,
                };
                object.insert("notice".into(), json!(merged));
            }
        }
    }
}

struct CapturedShot {
    sha256: String,
    width: u32,
    height: u32,
    data_base64: String,
}

struct FrameRenderOutcome {
    issues: Option<Vec<qa::QaIssue>>,
    shot: Option<CapturedShot>,
}

fn shot_from_answer(answer: &Value) -> Option<CapturedShot> {
    let data_base64 = answer.get("dataBase64").and_then(Value::as_str)?;
    if data_base64.is_empty() {
        return None;
    }
    let width = answer.get("width").and_then(Value::as_u64)? as u32;
    let height = answer.get("height").and_then(Value::as_u64)? as u32;
    if width == 0 || height == 0 {
        return None;
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data_base64.as_bytes())
        .ok()?;
    Some(CapturedShot {
        sha256: canvas_store::sha256_hex(&bytes),
        width,
        height,
        data_base64: data_base64.to_string(),
    })
}

fn verdict_present(input: &Value) -> bool {
    input
        .get("verdict")
        .and_then(Value::as_str)
        .map(str::trim)
        .is_some_and(|text| !text.is_empty())
}

fn tool_err(error: CanvasStoreError) -> String {
    error.to_string()
}

fn page_json(page: &vibegrid_app::canvas::model::CanvasPage) -> Value {
    json!({
        "pageId": page.id,
        "title": page.title,
        "color": page.color,
        "icon": page.icon,
        "frames": page.frames.iter().map(|frame| json!({
            "frameId": frame.id,
            "title": frame.title,
            "x": frame.x,
            "y": frame.y,
            "width": frame.width,
            "height": frame.height,
            "revision": frame.revision,
            "hidden": frame.hidden.unwrap_or(false),
            "locked": frame.locked.unwrap_or(false),
            "layerCount": frame.layers.nodes.len(),
        })).collect::<Vec<_>>(),
        "commentCount": page.comments.len(),
    })
}

fn find_frame<'a>(
    loaded: &'a LoadedWork,
    page_id: &str,
    frame_id: &str,
) -> Result<
    (
        &'a vibegrid_app::canvas::model::CanvasPage,
        &'a vibegrid_app::canvas::model::DesignFrame,
    ),
    String,
> {
    let page = loaded
        .work
        .pages
        .iter()
        .find(|page| page.id == page_id)
        .ok_or_else(|| format!("Page {page_id} not found"))?;
    let frame = page
        .frames
        .iter()
        .find(|frame| frame.id == frame_id)
        .ok_or_else(|| format!("Frame {frame_id} not found"))?;
    Ok((page, frame))
}

impl CanvasToolBackend for TauriCanvasBackend {
    fn call(&self, _session: &str, tool: &str, input: &Value) -> Result<Value, String> {
        match tool {
            "canvas_list" => {
                let conn = self.conn()?;
                let filter = CanvasListFilter {
                    project_id: get_string(input, "projectId"),
                    folder_id: get_string(input, "folderId"),
                    thread_id: None,
                    search: get_string(input, "query"),
                    archived: get_bool(input, "archived"),
                    ids: Vec::new(),
                    limit: get_u64(input, "limit").map(|value| value as usize),
                    offset: get_u64(input, "offset").map(|value| value as usize),
                };
                let result = canvas_store::list_entries(&conn, &filter).map_err(tool_err)?;
                Ok(serde_json::to_value(result).unwrap_or_else(|_| json!({})))
            }
            "canvas_create" => {
                let conn = self.conn()?;
                let id = get_string(input, "id").unwrap_or_else(|| fresh_id("w"));
                let payload = canvas::do_create(
                    &conn,
                    CanvasCreateInput {
                        id: id.clone(),
                        title: required(input, "title")?,
                        folder_id: get_string(input, "folderId"),
                        project_id: get_string(input, "projectId"),
                        pages: None,
                    },
                )
                .map_err(tool_err)?;
                let page_id = payload
                    .work
                    .as_ref()
                    .and_then(|work| work.pages.first())
                    .map(|page| page.id.clone());
                let revision = payload.revision;
                canvas::emit_changed(
                    &self.app,
                    &canvas::CanvasChangedEvent {
                        scope: "library".into(),
                        work_id: Some(id.clone()),
                        revision: Some(revision.max(0) as u64),
                        updated_at: Some(now_millis()),
                        ..Default::default()
                    },
                );
                Ok(json!({
                    "workId": id,
                    "pageId": page_id,
                    "title": required(input, "title")?,
                    "revision": revision,
                }))
            }
            "canvas_create_folder" => {
                let conn = self.conn()?;
                let id = get_string(input, "id").unwrap_or_else(|| fresh_id("fld"));
                let payload = canvas::do_create_folder(
                    &conn,
                    CanvasCreateFolderInput {
                        id: id.clone(),
                        title: required(input, "title")?,
                        folder_id: get_string(input, "folderId"),
                    },
                )
                .map_err(tool_err)?;
                canvas::emit_changed(
                    &self.app,
                    &canvas::CanvasChangedEvent {
                        scope: "library".into(),
                        revision: Some(payload.revision.max(0) as u64),
                        updated_at: Some(now_millis()),
                        ..Default::default()
                    },
                );
                Ok(json!({
                    "folderId": id,
                    "title": required(input, "title")?,
                    "revision": payload.revision,
                }))
            }
            "canvas_duplicate" => {
                let conn = self.conn()?;
                let source_id = required(input, "id")?;
                let new_id = fresh_id("w");
                let result = canvas::do_duplicate(
                    &conn,
                    CanvasDuplicateInput {
                        id: source_id,
                        new_id: new_id.clone(),
                        title: get_string(input, "title"),
                    },
                )
                .map_err(tool_err)?;
                canvas::emit_changed(
                    &self.app,
                    &canvas::CanvasChangedEvent {
                        scope: "library".into(),
                        work_id: result.work.as_ref().map(|work| work.id.clone()),
                        revision: Some(result.revision.max(0) as u64),
                        updated_at: Some(now_millis()),
                        ..Default::default()
                    },
                );
                let mut value = serde_json::to_value(&result).unwrap_or_else(|_| json!({}));
                if let Some(object) = value.as_object_mut() {
                    object.insert("newId".into(), json!(new_id));
                }
                Ok(value)
            }
            "canvas_delete" => {
                let conn = self.conn()?;
                let id = required(input, "id")?;
                let result = canvas::do_delete(&conn, &id).map_err(tool_err)?;
                canvas::emit_changed(
                    &self.app,
                    &canvas::CanvasChangedEvent {
                        scope: "library".into(),
                        work_id: Some(id.clone()),
                        revision: None,
                        updated_at: Some(now_millis()),
                        ..Default::default()
                    },
                );
                Ok(json!({
                    "id": result.id,
                    "deleted": result.deleted,
                }))
            }
            "canvas_open" => {
                let conn = self.conn()?;
                let work_id = required(input, "workId")?;
                let loaded = self.loaded(&conn, &work_id)?;
                let page_id = self.selection_page(&loaded.work, get_str(input, "pageId"))?;
                let thread_id = self.thread_id.trim().to_string();
                if thread_id.is_empty() {
                    return Err("No chat thread is attached to this turn".into());
                }
                let (result, event) = canvas::do_bind_chat(
                    &conn,
                    CanvasBindChatInput {
                        work_id: work_id.clone(),
                        thread_id: thread_id.clone(),
                        page_id: page_id.clone(),
                        used_at: None,
                    },
                )
                .map_err(tool_err)?;
                canvas::emit_changed(&self.app, &event);
                emit_pane_request(&self.app, &work_id, Some(&page_id), &thread_id);
                let page = result
                    .work
                    .pages
                    .iter()
                    .find(|page| page.id == page_id)
                    .map(page_json)
                    .unwrap_or(Value::Null);
                Ok(json!({
                    "workId": work_id,
                    "pageId": page_id,
                    "title": result.work.title,
                    "revision": result.revision,
                    "readOnly": result.read_only,
                    "pages": result.work.pages.iter().map(|page| json!({
                        "pageId": page.id, "title": page.title, "frameCount": page.frames.len()
                    })).collect::<Vec<_>>(),
                    "page": page,
                }))
            }
            "canvas_read" => {
                let conn = self.conn()?;
                let work_id = required(input, "workId")?;
                let loaded = self.loaded(&conn, &work_id)?;
                let work = &loaded.work;
                Ok(json!({
                    "workId": work.id,
                    "title": work.title,
                    "revision": loaded.row.revision,
                    "readOnly": loaded.read_only,
                    "folderId": work.folder_id,
                    "projectId": work.project_id,
                    "archived": work.archived_at.is_some(),
                    "pages": work.pages.iter().map(page_json).collect::<Vec<_>>(),
                    "assets": work.assets.len(),
                    "variables": work.variables,
                    "chats": work.chats.iter().map(|chat| json!({
                        "threadId": chat.thread_id, "pageId": chat.page_id, "usedAt": chat.used_at
                    })).collect::<Vec<_>>(),
                }))
            }
            "canvas_put_view" => {
                let conn = self.conn()?;
                let work_id = required(input, "workId")?;
                let loaded = self.loaded(&conn, &work_id)?;
                let page_id = self.selection_page(&loaded.work, get_str(input, "pageId"))?;
                if let Some(id) = get_str(input, "frameId") {
                    if find_frame(&loaded, &page_id, id).is_ok_and(|(_, f)| f.locked == Some(true))
                    {
                        return Err("Frame is locked by the designer".into());
                    }
                }
                let conn = if self.reviewing(&work_id, &page_id)? {
                    let current = get_str(input, "frameId")
                        .and_then(|id| find_frame(&loaded, &page_id, id).ok().map(|(_, f)| f));
                    let draft = vibegrid_app::canvas::model::DesignFrame {
                        id: get_string(input, "frameId").unwrap_or_else(|| fresh_id("draft")),
                        title: required(input, "title")?,
                        x: 0.0,
                        y: 0.0,
                        width: get_u64(input, "width").unwrap_or(1440) as u32,
                        height: get_u64(input, "height").unwrap_or(900) as u32,
                        revision: current.map_or(1, |f| f.revision + 1),
                        style: current.and_then(|f| f.style.clone()),
                        layers: vibegrid_app::canvas::html::import_html(
                            &required(input, "html")?,
                            get_str(input, "css"),
                        )?
                        .layers,
                        last_layer_edit: None,
                        hidden: None,
                        locked: None,
                    };
                    drop(conn);
                    self.review_write(_session, &work_id, &page_id, current, &draft, &[])?;
                    let conn = self.conn()?;
                    if self.loaded(&conn, &work_id)?.row.revision != loaded.row.revision {
                        return Err("Canvas changed during review. Request a fresh preview.".into());
                    }
                    conn
                } else {
                    conn
                };
                let before = self.snapshot(&conn, &work_id);
                let (result, event) = canvas::do_put_frame(
                    &conn,
                    CanvasPutFrameInput {
                        work_id: work_id.clone(),
                        page_id: page_id.clone(),
                        frame_id: get_string(input, "frameId"),
                        title: required(input, "title")?,
                        x: input.get("x").and_then(Value::as_f64),
                        y: input.get("y").and_then(Value::as_f64),
                        width: get_u64(input, "width").map(|value| value as u32),
                        height: get_u64(input, "height").map(|value| value as u32),
                        html: required(input, "html")?,
                        css: get_string(input, "css"),
                        expected_revision: get_u64(input, "expectedRevision"),
                    },
                )
                .map_err(tool_err)?;
                self.announce_frame(
                    &work_id,
                    &page_id,
                    &result.frame.id,
                    result.frame.revision,
                    "write",
                    &[],
                );
                canvas::emit_changed(&self.app, &event);
                self.record_turn_card(&conn, &work_id, &page_id, before.as_ref());
                let frame_revision = result.frame.revision;
                drop(conn);
                let mut value = json!({
                    "workId": work_id,
                    "pageId": page_id,
                    "frameId": result.frame.id,
                    "frame": {
                        "frameId": result.frame.id,
                        "title": result.frame.title,
                        "x": result.frame.x,
                        "y": result.frame.y,
                        "width": result.frame.width,
                        "height": result.frame.height,
                        "revision": frame_revision,
                        "layerCount": result.frame.layers.nodes.len(),
                    },
                    "created": result.created,
                    "dropped": result.dropped,
                    "revision": result.revision,
                    "frameRevision": frame_revision,
                    "updatedAt": result.updated_at,
                });
                if let Some(rendered) = self.render_frame_qa(&work_id, &page_id, &result.frame.id) {
                    if let Some(shot) = &rendered.shot {
                        self.store_frame_shot(
                            &work_id,
                            &page_id,
                            &result.frame.id,
                            frame_revision,
                            shot,
                        );
                    }
                    if let Some(issues) = &rendered.issues {
                        self.attach_qa_result(&mut value, issues, verdict_present(input));
                    }
                }
                Ok(value)
            }
            "canvas_update" => {
                let conn = self.conn()?;
                let id = required(input, "workId")?;
                let before = self.snapshot(&conn, &id);
                let (payload, event) = canvas::do_update(
                    &conn,
                    CanvasUpdateInput {
                        id: id.clone(),
                        title: get_string(input, "title"),
                        folder_id: get_string(input, "folderId").map(Some),
                        project_id: get_string(input, "projectId").map(Some),
                        archived: get_bool(input, "archived"),
                        cover: None,
                    },
                )
                .map_err(tool_err)?;
                if let Some(event) = &event {
                    canvas::emit_changed(&self.app, event);
                }
                if let Some(work) = &payload.work {
                    let page_id = work
                        .pages
                        .first()
                        .map(|page| page.id.clone())
                        .unwrap_or_default();
                    self.record_turn_card(&conn, &id, &page_id, before.as_ref());
                }
                Ok(json!({
                    "workId": id,
                    "kind": payload.kind,
                    "title": payload.work.as_ref().map(|work| work.title.clone()),
                    "archived": payload.work.as_ref().and_then(|work| work.archived_at).is_some(),
                    "revision": payload.revision,
                    "readOnly": payload.read_only,
                }))
            }
            "canvas_update_variables" => {
                let conn = self.conn()?;
                let work_id = required(input, "workId")?;
                let before = self.snapshot(&conn, &work_id);
                let raw = input.get("variables").cloned().unwrap_or_else(|| json!([]));
                let mut variables: Vec<CanvasVariable> = serde_json::from_value(raw)
                    .map_err(|error| format!("Invalid variables: {error}"))?;
                for variable in &mut variables {
                    if variable.id.trim().is_empty() {
                        variable.id = fresh_id("var");
                    }
                }
                let (payload, event) = canvas::do_set_variables(
                    &conn,
                    CanvasVariablesInput {
                        work_id: work_id.clone(),
                        variables: variables.clone(),
                    },
                )
                .map_err(tool_err)?;
                canvas::emit_changed(&self.app, &event);
                let page_id = payload
                    .work
                    .as_ref()
                    .and_then(|work| work.pages.first().map(|page| page.id.clone()))
                    .unwrap_or_default();
                self.record_turn_card(&conn, &work_id, &page_id, before.as_ref());
                Ok(json!({
                    "workId": work_id,
                    "revision": payload.revision,
                    "variables": variables,
                    "tokensCss": vibegrid_app::canvas::code::tokens_css(&variables),
                }))
            }
            "canvas_update_pages" => {
                let conn = self.conn()?;
                let work_id = required(input, "workId")?;
                let operations: Vec<CanvasPageOperation> =
                    serde_json::from_value(input.get("operations").cloned().unwrap_or(Value::Null))
                        .map_err(|error| format!("Invalid page operation: {error}"))?;
                let before = self.snapshot(&conn, &work_id);
                let (result, event) = canvas::do_change_pages(
                    &conn,
                    CanvasPagesInput {
                        work_id: work_id.clone(),
                        operations,
                    },
                )
                .map_err(tool_err)?;
                if let Some(event) = &event {
                    canvas::emit_changed(&self.app, event);
                }
                let page_id = result
                    .work
                    .pages
                    .first()
                    .map(|page| page.id.clone())
                    .unwrap_or_default();
                self.record_turn_card(&conn, &work_id, &page_id, before.as_ref());
                Ok(json!({
                    "workId": work_id,
                    "revision": result.revision,
                    "pages": result.work.pages.iter().map(|page| json!({
                        "pageId": page.id, "title": page.title, "frameCount": page.frames.len(),
                        "icon": page.icon, "color": page.color,
                    })).collect::<Vec<_>>(),
                }))
            }
            "canvas_update_layout" => {
                let conn = self.conn()?;
                let work_id = required(input, "workId")?;
                let page_id = required(input, "pageId")?;
                let frames: Vec<CanvasFrameLayout> = match input.get("frames") {
                    Some(value) if !value.is_null() => serde_json::from_value(value.clone())
                        .map_err(|error| format!("Invalid frame layout: {error}"))?,
                    _ => Vec::new(),
                };
                let loaded = self.loaded(&conn, &work_id)?;
                for patch in &frames {
                    if find_frame(&loaded, &page_id, &patch.frame_id)?.1.locked == Some(true) {
                        return Err("Frame is locked by the designer".into());
                    }
                }
                let frame_order: Option<Vec<String>> = match input.get("frameOrder") {
                    Some(value) if !value.is_null() => Some(
                        serde_json::from_value(value.clone())
                            .map_err(|error| format!("Invalid frameOrder: {error}"))?,
                    ),
                    _ => None,
                };
                let export_settings: Option<Option<BTreeMap<String, Vec<CanvasExportRow>>>> =
                    match input.get("exportSettings") {
                        Some(value) if !value.is_null() => Some(Some(
                            serde_json::from_value(value.clone())
                                .map_err(|error| format!("Invalid exportSettings: {error}"))?,
                        )),
                        _ => None,
                    };
                let before = self.snapshot(&conn, &work_id);
                let (result, event) = canvas::do_layout(
                    &conn,
                    CanvasLayoutInput {
                        work_id: work_id.clone(),
                        page_id: page_id.clone(),
                        expected_revision: get_u64(input, "expectedRevision"),
                        frames,
                        frame_order,
                        page_color: get_string(input, "pageColor").map(Some),
                        export_settings,
                        viewport: None,
                    },
                )
                .map_err(tool_err)?;
                if let Some(event) = &event {
                    canvas::emit_changed(&self.app, event);
                }
                self.record_turn_card(&conn, &work_id, &page_id, before.as_ref());
                let page = result
                    .work
                    .pages
                    .iter()
                    .find(|page| page.id == page_id)
                    .map(page_json)
                    .unwrap_or(Value::Null);
                Ok(json!({
                    "workId": work_id,
                    "pageId": page_id,
                    "revision": result.revision,
                    "page": page,
                }))
            }
            "canvas_read_layers" => {
                let conn = self.conn()?;
                let work_id = required(input, "workId")?;
                let frame_id = required(input, "frameId")?;
                let loaded = self.loaded(&conn, &work_id)?;
                let page_id = self.selection_page(&loaded.work, get_str(input, "pageId"))?;
                let (_, frame) = find_frame(&loaded, &page_id, &frame_id)?;
                let format = match get_str(input, "format") {
                    Some("html") => LayerReadFormat::Html,
                    _ => LayerReadFormat::Tree,
                };
                let result = read::read_layers(
                    frame,
                    get_str(input, "rootId"),
                    format,
                    get_u64(input, "depth").map(|value| value as usize),
                    get_u64(input, "maxLines").map(|value| value as usize),
                )?;
                Ok(json!({
                    "workId": work_id,
                    "pageId": page_id,
                    "frameId": frame_id,
                    "revision": frame.revision,
                    "format": match format { LayerReadFormat::Html => "html", LayerReadFormat::Tree => "tree" },
                    "text": result.text,
                    "layerCount": result.layer_count,
                    "truncated": result.truncated,
                    "maxDepth": result.max_depth,
                }))
            }
            "canvas_find_layers" => {
                let conn = self.conn()?;
                let work_id = required(input, "workId")?;
                let frame_id = required(input, "frameId")?;
                let query = required(input, "query")?;
                let loaded = self.loaded(&conn, &work_id)?;
                let page_id = self.selection_page(&loaded.work, get_str(input, "pageId"))?;
                let (_, frame) = find_frame(&loaded, &page_id, &frame_id)?;
                let matches = read::find_layers(
                    frame,
                    &query,
                    get_str(input, "rootId"),
                    get_u64(input, "limit").map(|value| value as usize),
                )?;
                Ok(json!({
                    "workId": work_id,
                    "pageId": page_id,
                    "frameId": frame_id,
                    "query": query,
                    "matches": matches,
                }))
            }
            "canvas_edit_layers" => {
                let conn = self.conn()?;
                let work_id = required(input, "workId")?;
                let page_id = required(input, "pageId")?;
                let frame_id = required(input, "frameId")?;
                let loaded = self.loaded(&conn, &work_id)?;
                if find_frame(&loaded, &page_id, &frame_id)?.1.locked == Some(true) {
                    return Err("Frame is locked by the designer".into());
                }
                let operations: Vec<DesignLayerEdit> =
                    serde_json::from_value(input.get("operations").cloned().unwrap_or(Value::Null))
                        .map_err(|error| format!("Invalid layer edit: {error}"))?;
                let mut edit = CanvasEditLayersInput {
                    work_id: work_id.clone(),
                    page_id: page_id.clone(),
                    frame_id: frame_id.clone(),
                    expected_revision: get_u64(input, "expectedRevision"),
                    mutation_id: get_string(input, "mutationId").unwrap_or_else(|| fresh_id("mut")),
                    operations,
                };
                let mut approved = None;
                let conn = if self.reviewing(&work_id, &page_id)? {
                    let current = find_frame(&loaded, &page_id, &frame_id)?.1;
                    let mut draft = current.clone();
                    vibegrid_app::canvas::edit::apply_layer_edits(&mut draft, &edit)?;
                    drop(conn);
                    if let Some(indices) = self.review_write(
                        _session,
                        &work_id,
                        &page_id,
                        Some(current),
                        &draft,
                        &edit.operations,
                    )? {
                        edit.operations = approved_edits(&edit.operations, &indices)?;
                        approved = Some(indices);
                    }
                    let conn = self.conn()?;
                    if self.loaded(&conn, &work_id)?.row.revision != loaded.row.revision {
                        return Err("Canvas changed during review. Request a fresh preview.".into());
                    }
                    conn
                } else {
                    conn
                };
                let before = self.snapshot(&conn, &work_id);
                let mut reviewed_input = input.clone();
                reviewed_input["operations"] = json!(&edit.operations);
                let (result, event) = canvas::do_edit_layers(&conn, edit).map_err(tool_err)?;
                if let Some(event) = &event {
                    if result.created_node_ids.is_empty() {
                        let ids: Vec<String> = reviewed_input["operations"]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .filter_map(|op| get_string(op, "layerId"))
                            .collect();
                        let kind = vibegrid_app::canvas::tools::activity_for(
                            "canvas_edit_layers",
                            &reviewed_input,
                        );
                        self.announce_frame(
                            &work_id,
                            &page_id,
                            &frame_id,
                            result.revision,
                            kind.as_str(),
                            &ids,
                        );
                    } else {
                        self.announce_frame(
                            &work_id,
                            &page_id,
                            &frame_id,
                            result.revision,
                            "write",
                            &result.created_node_ids,
                        );
                    }
                    canvas::emit_changed(&self.app, event);
                }
                self.record_turn_card(&conn, &work_id, &page_id, before.as_ref());
                let frame_revision = result.revision;
                drop(conn);
                let mut value = json!({
                    "workId": work_id,
                    "pageId": page_id,
                    "frameId": frame_id,
                    "revision": result.revision,
                    "workRevision": result.work_revision,
                    "createdNodeIds": result.created_node_ids,
                    "dropped": result.dropped,
                    "duplicates": result.duplicates,
                    "delta": result.delta.is_some(),
                    "approvedOperationIndices": approved,
                    "updatedAt": result.updated_at,
                });
                if let Some(rendered) = self.render_frame_qa(&work_id, &page_id, &frame_id) {
                    if let Some(shot) = &rendered.shot {
                        self.store_frame_shot(&work_id, &page_id, &frame_id, frame_revision, shot);
                    }
                    if let Some(issues) = &rendered.issues {
                        self.attach_qa_result(&mut value, issues, verdict_present(input));
                    }
                }
                Ok(value)
            }
            "canvas_read_styles" => {
                let conn = self.conn()?;
                let work_id = required(input, "workId")?;
                let frame_id = required(input, "frameId")?;
                let loaded = self.loaded(&conn, &work_id)?;
                let page_id = self.selection_page(&loaded.work, get_str(input, "pageId"))?;
                let (_, frame) = find_frame(&loaded, &page_id, &frame_id)?;
                let layer_ids: Vec<String> = match input.get("layerIds") {
                    Some(value) if !value.is_null() => serde_json::from_value(value.clone())
                        .map_err(|error| format!("Invalid layerIds: {error}"))?,
                    _ => Vec::new(),
                };
                if layer_ids.is_empty() {
                    return Err("layerIds must contain at least one layer".into());
                }
                for layer_id in &layer_ids {
                    if !frame.layers.nodes.iter().any(|node| node.id() == layer_id) {
                        return Err(format!("Layer {layer_id} not found"));
                    }
                }
                drop(conn);
                let include_styles = get_bool(input, "includeStyles").unwrap_or(true);
                let hub = self
                    .app
                    .try_state::<RenderHub>()
                    .ok_or_else(|| "Render hub is unavailable".to_string())?;
                let mut layers: Vec<Value> = Vec::new();
                let mut frame_size = Value::Null;
                for layer_id in &layer_ids {
                    let request = CanvasRenderRequest {
                        request_id: fresh_id("r"),
                        work_id: work_id.clone(),
                        page_id: page_id.clone(),
                        frame_id: frame_id.clone(),
                        layer_id: Some(layer_id.clone()),
                        max_side: 0,
                        scale: None,
                        measure: Some(true),
                        qa: None,
                    };
                    let answer = tauri::async_runtime::block_on(canvas::request_render(
                        &self.app, &hub, request,
                    ))
                    .map_err(tool_err)?;
                    match answer.get("kind").and_then(Value::as_str) {
                        Some("error") => {
                            return Err(answer
                                .get("error")
                                .and_then(Value::as_str)
                                .unwrap_or("Style measurement failed")
                                .to_string());
                        }
                        Some("measure") => {
                            frame_size = answer.get("frame").cloned().unwrap_or(Value::Null);
                            if let Some(items) = answer.get("layers").and_then(Value::as_array) {
                                for mut item in items.clone() {
                                    if !include_styles {
                                        if let Some(object) = item.as_object_mut() {
                                            object.remove("styles");
                                        }
                                    }
                                    layers.push(item);
                                }
                            }
                        }
                        _ => return Err("Unexpected render answer".into()),
                    }
                }
                Ok(json!({
                    "workId": work_id,
                    "pageId": page_id,
                    "frameId": frame_id,
                    "frame": frame_size,
                    "layers": layers,
                }))
            }
            "canvas_screenshot" => {
                let conn = self.conn()?;
                let work_id = required(input, "workId")?;
                let frame_id = required(input, "frameId")?;
                let loaded = self.loaded(&conn, &work_id)?;
                let page_id = self.selection_page(&loaded.work, get_str(input, "pageId"))?;
                let (_, frame) = find_frame(&loaded, &page_id, &frame_id)?;
                let layer_id = get_string(input, "layerId");
                if let Some(layer_id) = &layer_id {
                    if !frame.layers.nodes.iter().any(|node| node.id() == layer_id) {
                        return Err(format!("Layer {layer_id} not found"));
                    }
                }
                let frame_revision = frame.revision;
                drop(conn);
                let scale = input
                    .get("scale")
                    .and_then(Value::as_f64)
                    .unwrap_or(1.0)
                    .clamp(1.0, 2.0);
                let max_side = get_u64(input, "maxSide").unwrap_or(2048).min(4096) as u32;
                let hub = self
                    .app
                    .try_state::<RenderHub>()
                    .ok_or_else(|| "Render hub is unavailable".to_string())?;
                let request = CanvasRenderRequest {
                    request_id: fresh_id("r"),
                    work_id: work_id.clone(),
                    page_id: page_id.clone(),
                    frame_id: frame_id.clone(),
                    layer_id: layer_id.clone(),
                    max_side,
                    scale: Some(scale),
                    measure: Some(false),
                    qa: Some(true),
                };
                let answer = tauri::async_runtime::block_on(canvas::request_render(
                    &self.app, &hub, request,
                ))
                .map_err(tool_err)?;
                match answer.get("kind").and_then(Value::as_str) {
                    Some("image") => {
                        let mut value = json!({
                            "workId": work_id,
                            "pageId": page_id,
                            "frameId": frame_id,
                            "layerId": layer_id,
                            "mimeType": answer.get("mimeType").cloned().unwrap_or(json!("image/png")),
                            "width": answer.get("width").cloned().unwrap_or(Value::Null),
                            "height": answer.get("height").cloned().unwrap_or(Value::Null),
                            "dataBase64": answer.get("dataBase64").cloned().unwrap_or(Value::Null),
                        });
                        if layer_id.is_none() {
                            if let Some(shot) = shot_from_answer(&answer) {
                                self.store_frame_shot(
                                    &work_id,
                                    &page_id,
                                    &frame_id,
                                    frame_revision,
                                    &shot,
                                );
                            }
                        }
                        if let Some(issues) = answer
                            .get("qa")
                            .cloned()
                            .and_then(|raw| serde_json::from_value::<qa::QaFrame>(raw).ok())
                            .map(|frame| qa::analyze(&frame))
                        {
                            self.attach_qa_result(&mut value, &issues, true);
                        }
                        Ok(value)
                    }
                    Some("error") => Err(answer
                        .get("error")
                        .and_then(Value::as_str)
                        .unwrap_or("Screenshot failed")
                        .to_string()),
                    _ => Err("Unexpected render answer".into()),
                }
            }
            "canvas_read_code" => {
                let conn = self.conn()?;
                let work_id = required(input, "workId")?;
                let frame_id = required(input, "frameId")?;
                let loaded = self.loaded(&conn, &work_id)?;
                let page_id = self.selection_page(&loaded.work, get_str(input, "pageId"))?;
                let result = canvas::do_read_code(
                    &conn,
                    CanvasReadCodeInput {
                        work_id,
                        page_id,
                        frame_id,
                        format: get_string(input, "format")
                            .unwrap_or_else(|| "react_inline".into()),
                        layer_id: get_string(input, "layerId"),
                    },
                )
                .map_err(tool_err)?;
                Ok(serde_json::to_value(result).unwrap_or_else(|_| json!({})))
            }
            "canvas_read_selection" => {
                let thread_id = get_string(input, "threadId")
                    .filter(|value| !value.trim().is_empty())
                    .unwrap_or_else(|| self.thread_id.clone());
                let selection = self
                    .app
                    .try_state::<canvas::ChatSelectionStore>()
                    .and_then(|store| store.get(thread_id.trim()))
                    .map(|selection| serde_json::to_value(selection).unwrap_or(Value::Null));
                Ok(json!({
                    "threadId": thread_id,
                    "selection": selection.unwrap_or(Value::Null),
                }))
            }
            "canvas_add_font" => {
                let conn = self.conn()?;
                let work_id = required(input, "workId")?;
                let before = self.snapshot(&conn, &work_id);
                let id = fresh_id("font");
                let (result, event) = canvas::do_add_font(
                    &conn,
                    CanvasAddFontInput {
                        work_id: work_id.clone(),
                        id: id.clone(),
                        family: required(input, "family")?,
                        weight: get_u64(input, "weight").unwrap_or(400) as u32,
                        style: get_string(input, "style").unwrap_or_else(|| "normal".into()),
                        data_base64: required(input, "dataBase64")?,
                        name: get_string(input, "name"),
                    },
                )
                .map_err(tool_err)?;
                canvas::emit_changed(&self.app, &event);
                let page_id = before
                    .as_ref()
                    .and_then(|work| work.pages.first().map(|page| page.id.clone()))
                    .unwrap_or_default();
                self.record_turn_card(&conn, &work_id, &page_id, before.as_ref());
                Ok(json!({
                    "workId": work_id,
                    "assetId": result.asset.id,
                    "family": result.asset.font.as_ref().map(|font| font.family.clone()),
                    "weight": result.asset.font.as_ref().map(|font| font.weight),
                    "style": result.asset.font.as_ref().map(|font| font.style.clone()),
                    "ref": format!("vg-asset:{}", result.asset.id),
                    "revision": result.revision,
                }))
            }
            "canvas_import_asset" => {
                let conn = self.conn()?;
                let work_id = required(input, "workId")?;
                let before = self.snapshot(&conn, &work_id);
                let id = fresh_id("img");
                let (result, event) = canvas::do_import_image(
                    &conn,
                    CanvasImportImageInput {
                        work_id: work_id.clone(),
                        id: id.clone(),
                        name: get_string(input, "name"),
                        data_base64: required(input, "dataBase64")?,
                        mime_type: get_string(input, "mimeType"),
                        width: get_u64(input, "width").map(|value| value as u32),
                        height: get_u64(input, "height").map(|value| value as u32),
                    },
                )
                .map_err(tool_err)?;
                canvas::emit_changed(&self.app, &event);
                let page_id = self
                    .snapshot(&conn, &work_id)
                    .and_then(|work| work.pages.first().map(|page| page.id.clone()))
                    .unwrap_or_default();
                self.record_turn_card(&conn, &work_id, &page_id, before.as_ref());
                Ok(json!({
                    "workId": work_id,
                    "assetId": result.asset.id,
                    "mimeType": result.asset.mime_type,
                    "name": result.asset.name,
                    "width": result.asset.width,
                    "height": result.asset.height,
                    "sizeBytes": result.asset.size_bytes,
                    "ref": format!("vg-asset:{}", result.asset.id),
                    "revision": result.revision,
                }))
            }
            "canvas_list_comments" => {
                let conn = self.conn()?;
                let work_id = required(input, "workId")?;
                let loaded = self.loaded(&conn, &work_id)?;
                let page_filter = get_string(input, "pageId");
                let status = get_string(input, "status").unwrap_or_else(|| "open".into());
                let mut threads: Vec<Value> = Vec::new();
                for page in &loaded.work.pages {
                    if page_filter.as_deref().is_some_and(|id| id != page.id) {
                        continue;
                    }
                    for thread in &page.comments {
                        let keep = match status.as_str() {
                            "all" => true,
                            "resolved" => thread.status == CanvasCommentStatus::Resolved,
                            _ => thread.status == CanvasCommentStatus::Open,
                        };
                        if !keep {
                            continue;
                        }
                        let mut value = serde_json::to_value(thread).unwrap_or(Value::Null);
                        if let Some(object) = value.as_object_mut() {
                            object.insert("pageId".into(), json!(page.id));
                        }
                        threads.push(value);
                    }
                }
                Ok(json!({
                    "workId": work_id,
                    "status": status,
                    "threads": threads,
                }))
            }
            "canvas_reply_comment" => {
                let conn = self.conn()?;
                let work_id = required(input, "workId")?;
                let page_id = required(input, "pageId")?;
                let thread_id = required(input, "threadId")?;
                let message_id = get_string(input, "messageId").unwrap_or_else(|| fresh_id("msg"));
                let before = self.snapshot(&conn, &work_id);
                let (_, event) = canvas::do_change_comments(
                    &conn,
                    CanvasCommentsInput {
                        work_id: work_id.clone(),
                        page_id: page_id.clone(),
                        operation: CommentOperation::Reply {
                            thread_id: thread_id.clone(),
                            message_id: message_id.clone(),
                            author: Some(CanvasCommentAuthor::Agent),
                            text: required(input, "text")?,
                        },
                    },
                )
                .map_err(tool_err)?;
                canvas::emit_changed(&self.app, &event);
                let resolve = get_bool(input, "resolve").unwrap_or(false);
                if resolve {
                    let (_, event) = canvas::do_change_comments(
                        &conn,
                        CanvasCommentsInput {
                            work_id: work_id.clone(),
                            page_id: page_id.clone(),
                            operation: CommentOperation::Resolve {
                                thread_id: thread_id.clone(),
                            },
                        },
                    )
                    .map_err(tool_err)?;
                    canvas::emit_changed(&self.app, &event);
                }
                self.record_turn_card(&conn, &work_id, &page_id, before.as_ref());
                Ok(json!({
                    "workId": work_id,
                    "pageId": page_id,
                    "threadId": thread_id,
                    "messageId": message_id,
                    "resolved": resolve,
                }))
            }
            other => Err(format!("Unknown canvas tool: {other}")),
        }
    }
}

#[tauri::command(async)]
pub fn canvas_bridge_start(
    app: AppHandle,
    host: State<'_, CanvasBridgeHost>,
    input: CanvasBridgeStartInput,
) -> Result<Value, CanvasStoreError> {
    let session_id = input.session_id.trim().to_string();
    if session_id.is_empty() || session_id.len() > 128 {
        return Err(CanvasStoreError::invalid("Canvas session id is invalid"));
    }
    let thread_id = input.thread_id.trim().to_string();
    let turn_id = if input.turn_id.trim().is_empty() {
        fresh_id("turn")
    } else {
        input.turn_id.trim().to_string()
    };
    let server = Arc::new(Server::start(&session_id).map_err(CanvasStoreError::conflict)?);
    {
        let mut turns = host
            .turns
            .lock()
            .map_err(|_| CanvasStoreError::unavailable("Canvas bridge is locked"))?;
        if turns.contains_key(&session_id) {
            server.stop();
            return Err(CanvasStoreError::conflict(
                "A canvas turn is already active for this session",
            ));
        }
        turns.insert(
            session_id.clone(),
            LiveTurn {
                server: server.clone(),
                thread_id: thread_id.clone(),
            },
        );
    }
    let backend = TauriCanvasBackend {
        app: app.clone(),
        thread_id: thread_id.clone(),
        turn_id: turn_id.clone(),
        cards: Mutex::new(HashSet::new()),
    };
    let gateway = ToolGateway::new();
    let worker = server.clone();
    let worker_app = app.clone();
    let worker_thread = thread_id.clone();
    let spawned = std::thread::Builder::new()
        .name("canvas-bridge".into())
        .spawn(move || {
            let session = worker.session().to_string();
            loop {
                let invocation = match worker.recv_timeout(Duration::from_millis(200)) {
                    vibegrid_app::canvas::bridge::RecvOutcome::Invocation(invocation) => invocation,
                    vibegrid_app::canvas::bridge::RecvOutcome::Idle => continue,
                    vibegrid_app::canvas::bridge::RecvOutcome::Ended => break,
                };
                run_invocation(
                    &worker_app,
                    &gateway,
                    &backend,
                    &worker_thread,
                    &session,
                    invocation,
                );
            }
            emit_ended(&worker_app, &worker_thread);
        });
    if let Err(error) = spawned {
        if let Ok(mut turns) = host.turns.lock() {
            turns.remove(&session_id);
        }
        server.stop();
        return Err(CanvasStoreError::unavailable(format!(
            "Could not start the canvas turn: {error}"
        )));
    }
    Ok(json!({
        "sessionId": session_id,
        "threadId": thread_id,
        "turnId": turn_id,
    }))
}

#[cfg(feature = "runtime-proof")]
pub(crate) fn runtime_proof_tool(
    app: &AppHandle,
    session: &str,
    tool: &str,
    input: Value,
) -> Result<Value, String> {
    let backend = TauriCanvasBackend {
        app: app.clone(),
        thread_id: "canvas-worker-proof".into(),
        turn_id: "canvas-worker-proof-turn".into(),
        cards: Mutex::new(HashSet::new()),
    };
    let gateway = ToolGateway::new();
    gateway
        .execute(&backend, session, tool, input)
        .map(|outcome| outcome.value)
}

fn run_invocation(
    app: &AppHandle,
    gateway: &ToolGateway,
    backend: &TauriCanvasBackend,
    thread_id: &str,
    session: &str,
    invocation: ToolInvocation,
) {
    let write = matches!(
        invocation.tool.as_str(),
        "canvas_put_view" | "canvas_edit_layers"
    );
    let job = fresh_id("job");
    let input = &invocation.input;
    let publish = |phase: &str| {
        if write {
            let _ = app.emit("vibegrid:canvas-step", json!({
                "id":job, "workId":input["workId"], "pageId":input["pageId"],
                "threadId":thread_id, "frameId":input["frameId"],
                "title":get_str(input,"group").or_else(||get_str(input,"title")).unwrap_or("Layer update"),
                "phase":phase
            }));
        }
    };
    if write && (input["html"].is_string() || input["operations"].is_array()) {
        let _ = app.emit(
            "vibegrid:canvas-draft",
            json!({"id":job,"raw":input.to_string(),"complete":true}),
        );
    }
    publish("Preparing");
    let outcome = (|| {
        if vibegrid_app::canvas::tools::is_write_tool(&invocation.tool) {
            if let Some(work) = get_str(input, "workId") {
                let host = app.state::<CanvasBridgeHost>();
                host.wait_for_resume(work, session)?;
            }
        }
        publish("Building");
        gateway.execute(backend, session, &invocation.tool, invocation.input.clone())
    })();
    publish(match &outcome {
        Ok(_) => "Complete",
        Err(message) if message.contains("Designer declined") => "Declined",
        Err(_) => "Failed",
    });

    match &outcome {
        Ok(outcome) => {
            if !matches!(
                invocation.tool.as_str(),
                "canvas_put_view" | "canvas_edit_layers"
            ) {
                emit_activity(app, thread_id, outcome);
            }
            if outcome.is_write() {
                if let Some(work_id) = &outcome.work_id {
                    emit_pane_request(app, work_id, outcome.page_id.as_deref(), thread_id);
                }
            }
        }
        Err(_) => {
            let _ = app.emit(
                EVENT_ACTIVITY,
                json!({"threadId": thread_id, "kind": "read", "expiresAt": now_millis() + ACTIVITY_TTL_MS}),
            );
        }
    }
    invocation.respond(outcome.map(|outcome| outcome.value));
}

#[tauri::command(async)]
pub fn canvas_bridge_stop(
    host: State<'_, CanvasBridgeHost>,
    session_id: String,
) -> Result<bool, String> {
    let turn = host
        .turns
        .lock()
        .map_err(|_| "Canvas bridge is locked".to_string())?
        .remove(session_id.trim());
    host.resumed.notify_all();
    match turn {
        Some(turn) => {
            turn.server.stop();
            Ok(true)
        }
        None => Ok(false),
    }
}

#[tauri::command]
pub fn canvas_register_session(
    app: AppHandle,
    session_id: String,
    provider: String,
    cwd: String,
) -> Result<(), String> {
    if provider != "opencode" {
        return Err("canvas_register_session supports the opencode provider only".into());
    }
    if app.try_state::<CanvasBridgeHost>().is_none() {
        return Err("Canvas bridge host is not available".into());
    }
    if session_id.trim().is_empty() || cwd.trim().is_empty() {
        return Err("canvas_register_session needs a session and a directory".into());
    }
    let executable = std::env::current_exe().map_err(|error| error.to_string())?;
    let environment = bridge::session_environment(&session_id, &executable)?;
    let command = environment
        .get(ENV_EXECUTABLE)
        .cloned()
        .unwrap_or_else(|| executable.to_string_lossy().into_owned());
    let mut carried = serde_json::Map::new();
    for key in ENV_KEYS {
        if let Some(value) = environment.get(key) {
            carried.insert(key.to_string(), json!(value));
        }
    }
    let entry = json!({
        "type": "local",
        "command": [command, "canvas-mcp"],
        "environment": Value::Object(carried),
    });
    let path = std::path::Path::new(&cwd).join("opencode.json");
    crate::browser::mcp::merge_opencode_server(&path, SERVER_NAME, entry)?;
    if let Ok(mut registered) = opencode_registrations().lock() {
        let session = session_id.trim().to_string();
        if !registered
            .iter()
            .any(|(known, owner)| *known == path && *owner == session)
        {
            registered.push((path, session));
        }
    }
    Ok(())
}

fn opencode_registrations() -> &'static Mutex<Vec<(std::path::PathBuf, String)>> {
    static REGISTRATIONS: std::sync::OnceLock<Mutex<Vec<(std::path::PathBuf, String)>>> =
        std::sync::OnceLock::new();
    REGISTRATIONS.get_or_init(|| Mutex::new(Vec::new()))
}

#[tauri::command(async)]
pub fn canvas_mcp_server(session_id: String) -> Result<Value, String> {
    let executable = std::env::current_exe().map_err(|error| error.to_string())?;
    let environment = bridge::session_environment(&session_id, &executable)?;
    let mut env = serde_json::Map::new();
    for (key, value) in &environment {
        env.insert(key.clone(), json!(value));
    }
    Ok(json!({
        "name": SERVER_NAME,
        "command": executable.to_string_lossy(),
        "args": ["canvas-mcp"],
        "env": env,
    }))
}

pub fn child_environment(app: &AppHandle, session: &str) -> Option<HashMap<String, String>> {
    app.try_state::<CanvasBridgeHost>()?;
    let executable = std::env::current_exe().ok()?;
    bridge::session_environment(session, &executable).ok()
}

pub fn configure_child(app: &AppHandle, session: &str, cmd: &mut Command) {
    for key in ENV_KEYS {
        cmd.env_remove(key);
    }
    if session.starts_with("vibegrid-") {
        return;
    }
    let Some(environment) = child_environment(app, session) else {
        return;
    };
    for (key, value) in environment {
        cmd.env(key, value);
    }
}

fn additional_args(
    provider: &str,
    args: &[String],
    environment: &HashMap<String, String>,
) -> Option<Vec<String>> {
    let server = bridge::mcp_server(environment)?;
    match provider {
        "claude" => {
            if args
                .iter()
                .any(|arg| arg == "--mcp-config" || arg == "--strict-mcp-config")
            {
                return None;
            }
            let mut entry = server;
            if let Some(object) = entry.as_object_mut() {
                let mut carried = serde_json::Map::new();
                for key in ENV_KEYS {
                    if let Some(value) = environment.get(key) {
                        carried.insert(key.to_string(), json!(value));
                    }
                }
                object.insert("env".into(), Value::Object(carried));
            }
            let config = json!({ "mcpServers": { SERVER_NAME: entry } }).to_string();
            let mut next = Vec::new();
            next.push("--mcp-config".into());
            next.push(config);
            if !args
                .iter()
                .any(|arg| arg == "--allowedTools" || arg == "--allowed-tools")
            {
                next.push("--allowedTools".into());
                next.push(bridge::CLAUDE_ALLOWED_TOOLS.into());
            }
            Some(next)
        }
        "codex" => {
            if args.first().is_none_or(|arg| arg != "app-server") {
                return None;
            }
            let prefix = format!("mcp_servers.{SERVER_NAME}");
            if args.windows(2).any(|pair| {
                pair[0] == "-c"
                    && pair[1]
                        .strip_prefix(&prefix)
                        .is_some_and(|suffix| suffix.starts_with(['.', '=']))
            }) {
                return None;
            }
            let mut next = Vec::new();
            for (key, value) in [
                ("command", json!(environment[ENV_EXECUTABLE])),
                ("args", json!(["canvas-mcp"])),
                ("env_vars", json!(ENV_KEYS)),
            ] {
                // EXTERNAL(Codex CLI): Codex CLI -c overrides expect TOML literals, and JSON
                // strings and string arrays are valid TOML syntax for these config values.
                next.push("-c".into());
                next.push(format!("{prefix}.{key}={value}"));
            }
            Some(next)
        }
        _ => None,
    }
}

pub fn augment_child(
    app: &AppHandle,
    session: &str,
    provider: Option<&str>,
    args: &[String],
    cmd: &mut Command,
) {
    let Some(provider) = provider else {
        return;
    };
    if session.starts_with("vibegrid-") {
        return;
    }
    let Some(environment) = child_environment(app, session) else {
        return;
    };
    if let Some(next) = additional_args(provider, args, &environment) {
        cmd.args(next);
    }
}

fn env_value(env: &[(String, String)], key: &str) -> Option<String> {
    env.iter()
        .find(|(name, _)| name == key)
        .map(|(_, value)| value.clone())
        .filter(|value| !value.is_empty())
}

fn config_dir(provider: &str, env: &[(String, String)]) -> Option<PathBuf> {
    let key = match provider {
        "claude" => "CLAUDE_CONFIG_DIR",
        "codex" => "CODEX_HOME",
        _ => return None,
    };
    env_value(env, key).map(PathBuf::from)
}

fn canvas_mcp_config(env: &[(String, String)]) -> Option<Value> {
    let command = env_value(env, ENV_EXECUTABLE)?;
    let mut carried = serde_json::Map::new();
    for key in ENV_KEYS {
        if let Some(value) = env_value(env, key) {
            carried.insert(key.to_string(), json!(value));
        }
    }
    Some(json!({
        "type": "stdio",
        "command": command,
        "args": ["canvas-mcp"],
        "env": Value::Object(carried),
    }))
}

fn run_cli(
    binary: &Path,
    args: &[String],
    cwd: &Path,
    env: &[(String, String)],
) -> Result<(), String> {
    let (sender, receiver) = std::sync::mpsc::channel();
    let mut command = Command::new(binary);
    command
        .args(args)
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for (key, value) in env {
        command.env(key, value);
    }
    std::thread::spawn(move || {
        let outcome = command
            .output()
            .map(|output| output.status.success())
            .map_err(|error| error.to_string());
        let _ = sender.send(outcome);
    });
    match receiver.recv_timeout(CLI_TIMEOUT) {
        Ok(Ok(true)) => Ok(()),
        Ok(Ok(false)) => Err(format!("{} rejected {SERVER_NAME}", binary.display())),
        Ok(Err(error)) => Err(error),
        Err(_) => Err("registering the canvas server timed out".into()),
    }
}

pub fn register_for_harness(
    app: &AppHandle,
    session: &str,
    provider: &str,
    cwd: &Path,
    env: &[(String, String)],
) {
    if app.try_state::<CanvasBridgeHost>().is_none() || session.starts_with("vibegrid-") {
        return;
    }
    let Some(config) = canvas_mcp_config(env) else {
        return;
    };
    if matches!(provider, "claude" | "codex") && config_dir(provider, env).is_some() {
        if let Ok((binary, args)) = crate::harness::mcp_remove_args(provider, SERVER_NAME, None) {
            let _ = run_cli(&binary, &args, cwd, env);
        }
        if let Ok((binary, args)) =
            crate::harness::mcp_add_args(provider, "user", SERVER_NAME, &config, None)
        {
            let _ = run_cli(&binary, &args, cwd, env);
        }
        return;
    }
    if provider == "opencode" {
        if let (Some(bin), Some(executable)) = (
            env_value(env, ENV_EXECUTABLE),
            env_value(env, ENV_EXECUTABLE),
        ) {
            let mut environment = serde_json::Map::new();
            for key in ENV_KEYS {
                if let Some(value) = env_value(env, key) {
                    environment.insert(key.to_string(), json!(value));
                }
            }
            let entry = json!({
                "type": "local",
                "command": [executable, "canvas-mcp"],
                "environment": Value::Object(environment),
            });
            let _ = crate::browser::mcp::merge_opencode_server(
                &cwd.join("opencode.json"),
                SERVER_NAME,
                entry,
            );
            let _ = bin;
        }
    }
}

pub fn shutdown(app: &AppHandle) {
    if let Some(host) = app.try_state::<CanvasBridgeHost>() {
        if let Ok(mut turns) = host.turns.lock() {
            for (_, turn) in turns.drain() {
                turn.server.stop();
            }
        }
    }
    if let Ok(mut registered) = opencode_registrations().lock() {
        for (path, session) in registered.drain(..) {
            let _ = crate::browser::mcp::remove_opencode_server(&path, SERVER_NAME, &session, true);
        }
    }
}

#[tauri::command(async)]
pub fn canvas_capture_local(
    app: AppHandle,
    pane: String,
    origin: String,
    screenshot: bool,
) -> Result<Value, String> {
    let views = app.state::<crate::browser::BrowserWebviews>();
    let url = tauri::Url::parse(&views.current_url(&pane)?).map_err(|e| e.to_string())?;
    if !pane.starts_with("canvas-preview-")
        || !matches!(url.scheme(), "http" | "https")
        || !matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
        || url.origin().ascii_serialization() != origin
    {
        return Err("Open the local app in Canvas first".into());
    }
    let mut result = views.eval_json(
        &pane,
        include_str!("canvas_capture.js"),
        Duration::from_secs(5),
    )?;
    if result["origin"].as_str() != Some(origin.as_str()) {
        return Err("Waiting for the local page".into());
    }
    if result["html"].as_str().is_none_or(|s| s.len() > 192 * 1024) {
        return Err("Capture exceeds 192 KB. Try a smaller viewport.".into());
    }
    if screenshot {
        #[cfg(target_os = "macos")]
        {
            let file = std::env::temp_dir().join(format!("{}.png", fresh_id("canvas")));
            let captured = views
                .capture(&pane, &file)
                .and_then(|()| std::fs::read(&file).map_err(|e| e.to_string()));
            let _ = std::fs::remove_file(file);
            if let Ok(bytes) = captured {
                result["screenshot"] =
                    json!(base64::engine::general_purpose::STANDARD.encode(bytes));
            }
        }
        #[cfg(not(target_os = "macos"))]
        {
            result["screenshot"] = Value::Null;
        }
    }
    Ok(result)
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selected_preview_changes_only_the_approved_text() {
        let frame: vibegrid_app::canvas::model::DesignFrame = serde_json::from_value(json!({
          "id":"frame1","title":"Checkout","revision":1,"width":400,"height":300,"x":0,"y":0,
          "layers":{"roots":["headline","caption"],"nodes":[
            {"type":"text","id":"headline","text":"Buy"},
            {"type":"text","id":"caption","text":"Free shipping"}
          ]}
        }))
        .unwrap();
        let edits = vec![
            DesignLayerEdit::SetText {
                layer_id: "headline".into(),
                text: "Pay now".into(),
            },
            DesignLayerEdit::SetText {
                layer_id: "caption".into(),
                text: "Fees apply".into(),
            },
        ];
        let preview =
            canvas_preview_edits(frame.clone(), approved_edits(&edits, &[0]).unwrap()).unwrap();
        assert_eq!(json!(preview)["layers"]["nodes"][0]["text"], "Pay now");
        assert_eq!(
            json!(preview)["layers"]["nodes"][1]["text"],
            "Free shipping"
        );
        assert_eq!(json!(frame)["layers"]["nodes"][0]["text"], "Buy");
    }

    #[test]
    fn review_preserves_order_and_rejects_invalid_subsets() {
        let changes = vec![
            DesignLayerEdit::Delete {
                layer_id: "a".into(),
            },
            DesignLayerEdit::Delete {
                layer_id: "b".into(),
            },
        ];
        assert_eq!(approved_edits(&changes, &[1]).unwrap(), changes[1..]);
        for invalid in [vec![], vec![2], vec![1, 0], vec![0, 0]] {
            assert!(approved_edits(&changes, &invalid).is_err());
        }
    }

    #[test]
    fn web_app_preview_is_single_use_and_expires() {
        let host = CanvasBridgeHost::default();
        let now = std::time::Instant::now();
        let mut previews = host.previews.lock().unwrap();
        previews.insert("fresh".into(), (now, "preview".into()));
        previews.insert(
            "expired".into(),
            (now - Duration::from_secs(40), "old".into()),
        );
        drop(previews);
        assert_eq!(host.take_preview("fresh").as_deref(), Some("preview"));
        assert!(host.take_preview("fresh").is_none());
        assert!(host.take_preview("expired").is_none());
    }

    #[test]
    fn canvas_mcp_config_carries_the_capability_environment() {
        let env = vec![
            (ENV_ENDPOINT.to_string(), "127.0.0.1:9".to_string()),
            (ENV_TOKEN.to_string(), "secret".to_string()),
            (ENV_SESSION.to_string(), "session-a".to_string()),
            (ENV_EXECUTABLE.to_string(), "/opt/VibeGrid".to_string()),
        ];
        let config = canvas_mcp_config(&env).unwrap();
        assert_eq!(config["args"], json!(["canvas-mcp"]));
        assert_eq!(config["command"], "/opt/VibeGrid");
        assert_eq!(config["env"][ENV_TOKEN], "secret");
        assert!(canvas_mcp_config(&[]).is_none());
    }

    #[test]
    fn config_dirs_only_apply_to_mcp_harnesses() {
        let env = vec![
            ("CLAUDE_CONFIG_DIR".to_string(), "/tmp/claude".to_string()),
            ("CODEX_HOME".to_string(), "/tmp/codex".to_string()),
        ];
        assert_eq!(
            config_dir("claude", &env),
            Some(PathBuf::from("/tmp/claude"))
        );
        assert_eq!(config_dir("codex", &env), Some(PathBuf::from("/tmp/codex")));
        assert_eq!(config_dir("opencode", &env), None);
    }

    fn capability_env() -> HashMap<String, String> {
        ENV_KEYS
            .into_iter()
            .map(|key| {
                let value = match key {
                    ENV_ENDPOINT => "127.0.0.1:9",
                    ENV_TOKEN => "secret",
                    ENV_SESSION => "session-a",
                    _ => "/opt/VibeGrid",
                };
                (key.to_string(), value.to_string())
            })
            .collect()
    }

    #[test]
    fn claude_interactive_spawn_gets_canvas_mcp_config() {
        let env = capability_env();
        let args = vec!["--output-format".to_string(), "stream-json".to_string()];
        let next = additional_args("claude", &args, &env).expect("claude args augmented");
        assert!(!next.contains(&args[0]));
        let flag = next.iter().position(|arg| arg == "--mcp-config").unwrap();
        let config: Value = serde_json::from_str(&next[flag + 1]).unwrap();
        let server = &config["mcpServers"][SERVER_NAME];
        assert_eq!(server["command"], "/opt/VibeGrid");
        assert_eq!(server["args"], json!(["canvas-mcp"]));
        assert_eq!(server["env"][ENV_TOKEN], "secret");
        let allowed = next.iter().position(|arg| arg == "--allowedTools").unwrap();
        assert_eq!(next[allowed + 1], bridge::CLAUDE_ALLOWED_TOOLS);
    }

    #[test]
    fn claude_spawns_with_their_own_mcp_config_are_untouched() {
        let env = capability_env();
        let isolated: Vec<String> = ["--strict-mcp-config", "--mcp-config", "{\"mcpServers\":{}}"]
            .iter()
            .map(|arg| arg.to_string())
            .collect();
        assert!(additional_args("claude", &isolated, &env).is_none());
        let already: Vec<String> = ["--mcp-config", "{\"mcpServers\":{}}"]
            .iter()
            .map(|arg| arg.to_string())
            .collect();
        assert!(additional_args("claude", &already, &env).is_none());
    }

    #[test]
    fn codex_app_server_spawn_gets_canvas_mcp_overrides() {
        let env = capability_env();
        let args = vec!["app-server".to_string()];
        let next = additional_args("codex", &args, &env).expect("codex args augmented");
        assert!(!next.contains(&args[0]));
        let mut child = Command::new("codex");
        child.args(&args).args(&next);
        assert_eq!(
            child.get_args().filter(|arg| *arg == "app-server").count(),
            1
        );
        let overrides: Vec<&String> = next
            .windows(2)
            .filter(|pair| pair[0] == "-c")
            .map(|pair| &pair[1])
            .collect();
        assert_eq!(overrides.len(), 3);
        assert!(overrides
            .iter()
            .any(|value| value.starts_with("mcp_servers.vibegrid_canvas.command=")));
        assert!(overrides
            .iter()
            .any(|value| value.contains("\"/opt/VibeGrid\"")));
        assert!(overrides
            .iter()
            .any(|value| value.starts_with("mcp_servers.vibegrid_canvas.env_vars=")));
        assert!(additional_args("codex", &["exec".to_string()], &env).is_none());
        assert!(additional_args("opencode", &args, &env).is_none());
        assert!(additional_args("cursor", &args, &env).is_none());
        assert!(additional_args("pi", &args, &env).is_none());
        assert!(additional_args("claude", &args, &HashMap::new()).is_none());
    }
}
