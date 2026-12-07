//! Discover existing Claude Code and Codex conversations so they can be imported
//! into VibeGrid as resumable sessions. Layout knowledge lives here once; both the
//! desktop host and the native app call these functions instead of re-parsing.
//!
//! Claude keeps `projects/<encoded-cwd>/<uuid>.jsonl`; Codex records thread
//! metadata in its highest-version `state_*.sqlite`. Subagent and sidechain
//! transcripts are never offered as ordinary conversations.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::tool::{ToolCall, ToolState};
use crate::transcript::{Row, Transcript};

/// A provider conversation offered for import. `provider_id` is the resume id the
/// provider CLI reads from its own transcript on disk.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportSession {
    pub provider: String,
    pub provider_id: String,
    pub title: String,
    pub cwd: String,
    /// Unix milliseconds; zero when the source records no time.
    pub created_at: u64,
    pub updated_at: u64,
    pub archived: bool,
}

/// Bound the metadata scan so a huge transcript cannot stall discovery.
const MAX_METADATA_BYTES: u64 = 32 * 1024 * 1024;
const MAX_LINE_BYTES: usize = 8 * 1024 * 1024;
const TITLE_CHARS: usize = 80;

pub fn discover(provider: &str, home: &Path) -> Result<Vec<ImportSession>, String> {
    match provider {
        "claude" => discover_claude(home),
        "codex" => discover_codex(home),
        _ => Err("Project import is not available for this provider".into()),
    }
}

pub fn discover_claude(home: &Path) -> Result<Vec<ImportSession>, String> {
    let projects = home.join("projects");
    let entries = match std::fs::read_dir(&projects) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e.to_string()),
    };
    // The same session id can appear under several project directories after a
    // cwd change; the newest file is the one the provider would resume.
    let mut newest: HashMap<String, (PathBuf, u64)> = HashMap::new();
    for project in entries.flatten() {
        let path = project.path();
        if !path.is_dir() {
            continue;
        }
        let Ok(files) = std::fs::read_dir(&path) else {
            continue;
        };
        for file in files.flatten() {
            let file_path = file.path();
            if !file_path.is_file() {
                continue;
            }
            let name = file.file_name().to_string_lossy().into_owned();
            if !is_claude_session_file(&name) {
                continue;
            }
            let id = name.strip_suffix(".jsonl").unwrap_or(&name).to_owned();
            let mtime = mtime_ms(&file_path);
            if newest.get(&id).is_some_and(|(_, prev)| *prev >= mtime) {
                continue;
            }
            newest.insert(id, (file_path, mtime));
        }
    }
    let mut sessions = Vec::new();
    for (id, (path, mtime)) in newest {
        let Some(meta) = claude_metadata(&path) else {
            continue;
        };
        let title = meta.title.unwrap_or_else(|| basename(&meta.cwd));
        sessions.push(ImportSession {
            provider: "claude".into(),
            provider_id: id,
            title,
            cwd: meta.cwd,
            created_at: meta.created_at,
            updated_at: mtime.max(meta.created_at),
            archived: false,
        });
    }
    sessions.sort_by(|a, b| {
        b.updated_at
            .cmp(&a.updated_at)
            .then(a.provider_id.cmp(&b.provider_id))
    });
    Ok(sessions)
}

struct ClaudeMeta {
    cwd: String,
    created_at: u64,
    title: Option<String>,
}

fn claude_metadata(path: &Path) -> Option<ClaudeMeta> {
    let mut cwd: Option<String> = None;
    let mut created_at: u64 = 0;
    let mut summary: Option<String> = None;
    let mut first_user: Option<String> = None;
    scan_jsonl_head(path, MAX_METADATA_BYTES, |entry| {
        if entry.get("isSidechain").and_then(Value::as_bool) == Some(true) {
            return true;
        }
        if cwd.is_none() {
            if let Some(value) = entry.get("cwd").and_then(Value::as_str) {
                if Path::new(value).is_absolute() {
                    cwd = Some(value.to_owned());
                }
            }
        }
        if created_at == 0 {
            if let Some(ts) = entry.get("timestamp").and_then(Value::as_str) {
                created_at = iso_to_ms(ts).unwrap_or(0);
            }
        }
        let kind = entry.get("type").and_then(Value::as_str).unwrap_or("");
        if summary.is_none() && kind == "summary" {
            if let Some(text) = entry.get("summary").and_then(Value::as_str) {
                let title = truncate_title(text);
                if !title.is_empty() {
                    summary = Some(title);
                }
            }
        }
        if first_user.is_none() && kind == "user" {
            if let Some(text) = message_text(&entry["message"]) {
                let title = truncate_title(&text);
                if !title.is_empty() {
                    first_user = Some(title);
                }
            }
        }
        !(cwd.is_some() && created_at != 0 && summary.is_some())
    });
    let cwd = cwd?;
    Some(ClaudeMeta {
        cwd,
        created_at,
        title: summary.or(first_user),
    })
}

/// Visit parsed JSONL records from the head of a file until `visit` returns false
/// or the byte budget is exhausted. Oversized and malformed lines are skipped.
fn scan_jsonl_head(path: &Path, max_bytes: u64, mut visit: impl FnMut(&Value) -> bool) {
    use std::io::BufRead;
    let Ok(file) = std::fs::File::open(path) else {
        return;
    };
    let reader = std::io::BufReader::new(file);
    let mut consumed: u64 = 0;
    for line in reader.lines() {
        let Ok(line) = line else {
            break;
        };
        consumed += line.len() as u64 + 1;
        if consumed > max_bytes {
            break;
        }
        if line.len() > MAX_LINE_BYTES || line.trim().is_empty() {
            continue;
        }
        if let Ok(value) = serde_json::from_str::<Value>(&line) {
            if value.is_object() && !visit(&value) {
                break;
            }
        }
    }
}

/// Concatenate the text blocks of a Claude message content (string or array).
fn message_text(message: &Value) -> Option<String> {
    join_text(message.get("content")?)
}

/// Join a content value's text: a plain string, or an array of text blocks
/// (Claude `text`, Codex `input_text`/`output_text`, reasoning `summary_text`).
fn join_text(content: &Value) -> Option<String> {
    if let Some(text) = content.as_str() {
        return if text.is_empty() {
            None
        } else {
            Some(text.to_owned())
        };
    }
    let blocks = content.as_array()?;
    let mut out = String::new();
    for block in blocks {
        let kind = block.get("type").and_then(Value::as_str).unwrap_or("");
        if matches!(kind, "text" | "input_text" | "output_text" | "summary_text") {
            if let Some(text) = block.get("text").and_then(Value::as_str) {
                if !out.is_empty() {
                    out.push('\n');
                }
                out.push_str(text);
            }
        }
    }
    if out.is_empty() {
        None
    } else {
        Some(out)
    }
}

fn basename(path: &str) -> String {
    Path::new(path)
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_owned())
}

pub fn discover_codex(home: &Path) -> Result<Vec<ImportSession>, String> {
    let Some(db_path) = codex_state_db(home) else {
        return Ok(Vec::new());
    };
    let db =
        rusqlite::Connection::open_with_flags(&db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|e| e.to_string())?;
    db.busy_timeout(std::time::Duration::from_secs(5))
        .map_err(|e| e.to_string())?;
    let has_threads: bool = db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='threads')",
            [],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    if !has_threads {
        return Ok(Vec::new());
    }
    let columns: HashSet<String> = db
        .prepare("PRAGMA table_info(threads)")
        .map_err(|e| e.to_string())?
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<HashSet<_>>>()
        .map_err(|e| e.to_string())?;
    if !columns.contains("id") || !columns.contains("cwd") {
        return Ok(Vec::new());
    }
    let mut children: HashSet<String> = HashSet::new();
    let has_edges: bool = db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='thread_spawn_edges')",
            [],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    if has_edges {
        let mut statement = db
            .prepare("SELECT child_thread_id FROM thread_spawn_edges")
            .map_err(|e| e.to_string())?;
        let rows = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        for row in rows.flatten() {
            children.insert(row);
        }
    }
    let mut select = String::from("id,cwd");
    for column in [
        "name",
        "title",
        "source",
        "thread_source",
        "parent_thread_id",
        "archived",
        "created_at",
        "updated_at",
        "created_at_ms",
        "updated_at_ms",
    ] {
        select.push(',');
        select.push_str(if columns.contains(column) {
            column
        } else {
            "NULL"
        });
    }
    let mut statement = db
        .prepare(&format!("SELECT {select} FROM threads"))
        .map_err(|e| e.to_string())?;
    let rows = statement
        .query_map([], |row| {
            Ok(CodexRow {
                id: row.get(0)?,
                cwd: row.get(1)?,
                name: row.get(2)?,
                title: row.get(3)?,
                source: row.get(4)?,
                thread_source: row.get(5)?,
                parent_thread_id: row.get(6)?,
                archived: row.get::<_, Option<i64>>(7)?.unwrap_or(0),
                created_at: row.get(8)?,
                updated_at: row.get(9)?,
                created_at_ms: row.get(10)?,
                updated_at_ms: row.get(11)?,
            })
        })
        .map_err(|e| e.to_string())?;
    let mut sessions = Vec::new();
    for row in rows {
        let row = row.map_err(|e| e.to_string())?;
        if row.cwd.trim().is_empty() || is_internal_codex_thread(&row, &children) {
            continue;
        }
        let title = row
            .name
            .filter(|name| !name.trim().is_empty())
            .or(row.title.filter(|title| !title.trim().is_empty()))
            .unwrap_or_else(|| row.id.clone());
        sessions.push(ImportSession {
            provider: "codex".into(),
            provider_id: row.id,
            title,
            cwd: row.cwd,
            created_at: codex_ms(row.created_at_ms, row.created_at),
            updated_at: codex_ms(row.updated_at_ms, row.updated_at),
            archived: row.archived != 0,
        });
    }
    sessions.sort_by(|a, b| {
        b.updated_at
            .cmp(&a.updated_at)
            .then(a.provider_id.cmp(&b.provider_id))
    });
    Ok(sessions)
}

struct CodexRow {
    id: String,
    cwd: String,
    name: Option<String>,
    title: Option<String>,
    source: Option<String>,
    thread_source: Option<String>,
    parent_thread_id: Option<String>,
    archived: i64,
    created_at: Option<i64>,
    updated_at: Option<i64>,
    created_at_ms: Option<i64>,
    updated_at_ms: Option<i64>,
}

fn codex_state_db(home: &Path) -> Option<PathBuf> {
    let entries = std::fs::read_dir(home).ok()?;
    let mut best: Option<(u32, PathBuf)> = None;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some(version) = name
            .strip_prefix("state_")
            .and_then(|rest| rest.strip_suffix(".sqlite"))
            .and_then(|rest| rest.parse::<u32>().ok())
        else {
            continue;
        };
        if !entry.path().is_file() {
            continue;
        }
        if best.as_ref().is_none_or(|(prev, _)| version > *prev) {
            best = Some((version, entry.path()));
        }
    }
    best.map(|(_, path)| path)
}

fn codex_ms(milliseconds: Option<i64>, seconds: Option<i64>) -> u64 {
    if let Some(ms) = milliseconds.filter(|value| *value > 0) {
        return ms as u64;
    }
    if let Some(secs) = seconds.filter(|value| *value > 0) {
        return (secs * 1000) as u64;
    }
    0
}

fn is_internal_codex_thread(row: &CodexRow, children: &HashSet<String>) -> bool {
    if children.contains(&row.id) {
        return true;
    }
    if row
        .parent_thread_id
        .as_deref()
        .is_some_and(|parent| !parent.trim().is_empty())
    {
        return true;
    }
    let source = row
        .source
        .as_deref()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    if source.starts_with("subagent") || source.starts_with("sub_agent") {
        return true;
    }
    let thread_source = row
        .thread_source
        .as_deref()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    if thread_source.starts_with("subagent")
        || thread_source.starts_with("sub_agent")
        || thread_source.starts_with("guardian")
    {
        return true;
    }
    if source.starts_with('{') {
        if let Ok(value) = serde_json::from_str::<Value>(&source) {
            if value.get("subagent").is_some() {
                return true;
            }
        }
    }
    false
}

pub struct ParsedImport {
    pub transcript: Transcript,
    /// Base64 image blocks carried into attachment manifests.
    pub images: usize,
    /// Image or attachment blocks the provider stored in a form we cannot carry.
    pub skipped_attachments: usize,
}

pub fn parse_transcript(provider: &str, path: &Path) -> Result<Transcript, String> {
    Ok(parse_transcript_with_attachments(provider, path)?.transcript)
}

/// Parse a provider transcript, carrying base64 image blocks into attachment
/// manifests beside their user message. Remote sources and non-image
/// attachments are skipped and counted instead of silently dropped.
pub fn parse_transcript_with_attachments(
    provider: &str,
    path: &Path,
) -> Result<ParsedImport, String> {
    match provider {
        "claude" => parse_claude_transcript(path),
        "codex" => parse_codex_transcript(path),
        _ => Err("Project import is not available for this provider".into()),
    }
}

/// One honest line for a finished import; `None` when nothing was left out.
/// The desktop and native surfaces both show this wording verbatim.
pub fn attachment_notice(images: usize, skipped: usize) -> Option<String> {
    if skipped == 0 {
        return None;
    }
    let skipped = if skipped == 1 {
        "1 attachment could not be imported.".to_string()
    } else {
        format!("{skipped} attachments could not be imported.")
    };
    Some(match images {
        0 => skipped,
        1 => format!("1 image imported. {skipped}"),
        _ => format!("{images} images imported. {skipped}"),
    })
}

/// Locate the on-disk transcript a provider would resume for `id`. Claude keeps
/// the newest `projects/<cwd>/<id>.jsonl`; Codex keeps a rollout under `sessions`
/// or `archived_sessions`, optionally zstd-compressed.
pub fn transcript_path(provider: &str, home: &Path, id: &str) -> Result<PathBuf, String> {
    match provider {
        "claude" => claude_transcript_path(home, id),
        "codex" => codex_transcript_path(home, id),
        _ => Err("Project import is not available for this provider".into()),
    }
}

fn claude_transcript_path(home: &Path, id: &str) -> Result<PathBuf, String> {
    let name = format!("{id}.jsonl");
    let mut best: Option<(PathBuf, u64)> = None;
    if let Ok(entries) = std::fs::read_dir(home.join("projects")) {
        for project in entries.flatten() {
            let candidate = project.path().join(&name);
            if candidate.is_file() {
                let mtime = mtime_ms(&candidate);
                if best.as_ref().is_none_or(|(_, prev)| mtime > *prev) {
                    best = Some((candidate, mtime));
                }
            }
        }
    }
    best.map(|(path, _)| path)
        .ok_or_else(|| "Could not find the Claude conversation to import".into())
}

fn codex_transcript_path(home: &Path, id: &str) -> Result<PathBuf, String> {
    for root in ["sessions", "archived_sessions"] {
        if let Some(path) = find_rollout(&home.join(root), id) {
            return Ok(path);
        }
    }
    Err("Could not find the Codex conversation to import".into())
}

fn find_rollout(dir: &Path, id: &str) -> Option<PathBuf> {
    for entry in std::fs::read_dir(dir).ok()?.flatten() {
        let path = entry.path();
        if path.is_dir() {
            if let Some(found) = find_rollout(&path, id) {
                return Some(found);
            }
        } else if rollout_matches(&path, id) {
            return Some(path);
        }
    }
    None
}

fn rollout_matches(path: &Path, id: &str) -> bool {
    path.file_name().is_some_and(|name| {
        let name = name.to_string_lossy();
        name.ends_with(&format!("-{id}.jsonl")) || name.ends_with(&format!("-{id}.jsonl.zst"))
    })
}

fn parse_claude_transcript(path: &Path) -> Result<ParsedImport, String> {
    let mut transcript = Transcript::default();
    let mut tools: HashMap<String, usize> = HashMap::new();
    let mut stats = ImageStats::default();
    for_each_record(path, |entry| {
        if entry.get("isSidechain").and_then(Value::as_bool) == Some(true) {
            return;
        }
        let role = match entry.get("type").and_then(Value::as_str) {
            Some("user") => "user",
            Some("assistant") => "assistant",
            _ => return,
        };
        let sent_at = entry
            .get("timestamp")
            .and_then(Value::as_str)
            .and_then(iso_to_ms);
        let Some(content) = entry.get("message").and_then(|m| m.get("content")) else {
            return;
        };
        emit_content(
            &mut transcript,
            &mut tools,
            role,
            content,
            sent_at,
            &mut stats,
        );
    });
    Ok(ParsedImport {
        transcript,
        images: stats.images,
        skipped_attachments: stats.skipped,
    })
}

fn parse_codex_transcript(path: &Path) -> Result<ParsedImport, String> {
    let mut transcript = Transcript::default();
    let mut tools: HashMap<String, usize> = HashMap::new();
    let mut stats = ImageStats::default();
    for_each_record(path, |entry| {
        // `event_msg` records echo the same turns as `response_item`; reading both
        // would duplicate every message, so only the canonical items are parsed.
        if entry.get("type").and_then(Value::as_str) != Some("response_item") {
            return;
        }
        let Some(payload) = entry.get("payload") else {
            return;
        };
        let sent_at = entry
            .get("timestamp")
            .and_then(Value::as_str)
            .and_then(iso_to_ms);
        match payload.get("type").and_then(Value::as_str).unwrap_or("") {
            "message" => {
                let role = match payload.get("role").and_then(Value::as_str) {
                    Some("user") => "user",
                    Some("assistant") => "assistant",
                    _ => return,
                };
                if let Some(content) = payload.get("content") {
                    emit_content(
                        &mut transcript,
                        &mut tools,
                        role,
                        content,
                        sent_at,
                        &mut stats,
                    );
                }
            }
            "reasoning" => {
                if let Some(text) = payload.get("summary").and_then(join_text) {
                    push_text(&mut transcript, "reasoning", &text, sent_at);
                }
            }
            "function_call" => {
                let id = payload.get("call_id").and_then(Value::as_str).unwrap_or("");
                let name = payload
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or("tool");
                let mut call = ToolCall::new(id, name);
                call.input = payload
                    .get("arguments")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_owned();
                call.state = ToolState::Completed;
                let ix = push_tool(&mut transcript, &call, sent_at);
                if !id.is_empty() {
                    tools.insert(id.to_owned(), ix);
                }
            }
            "function_call_output" => {
                let id = payload.get("call_id").and_then(Value::as_str).unwrap_or("");
                if let Some(&ix) = tools.get(id) {
                    let output = payload.get("output").and_then(Value::as_str).unwrap_or("");
                    update_tool(&mut transcript, ix, output, false);
                }
            }
            _ => {}
        }
    });
    Ok(ParsedImport {
        transcript,
        images: stats.images,
        skipped_attachments: stats.skipped,
    })
}

#[derive(Default)]
struct ImageStats {
    images: usize,
    skipped: usize,
}

/// Read one image block into an attachment entry. Providers store pasted images
/// as base64 blocks (Claude `image`, Codex `input_image`); remote URLs and
/// documents cannot travel into the session, so they count as skipped.
fn image_attachment(block: &Value, id: usize) -> Option<Value> {
    let (mime, data) = match block.get("type").and_then(Value::as_str)? {
        "image" => {
            let source = block.get("source")?;
            if source.get("type").and_then(Value::as_str) != Some("base64") {
                return None;
            }
            (
                source.get("media_type").and_then(Value::as_str)?,
                source.get("data").and_then(Value::as_str)?,
            )
        }
        "input_image" => {
            let raw = block.get("image_url").and_then(|value| {
                value
                    .as_str()
                    .or_else(|| value.get("url").and_then(Value::as_str))
            })?;
            let rest = raw.strip_prefix("data:")?;
            rest.split_once(";base64,")?
        }
        _ => return None,
    };
    if !mime.starts_with("image/") || data.is_empty() {
        return None;
    }
    let extension = mime.strip_prefix("image/")?.replace(['+', '.'], "-");
    Some(serde_json::json!({
        "id": format!("imported-{id}"),
        "name": format!("image-{id}.{extension}"),
        "mimeType": mime,
        "kind": "image",
        "size": decoded_len(data),
        "data": data,
    }))
}

/// Approximate decoded byte length of a base64 payload, for the stored size.
fn decoded_len(data: &str) -> usize {
    data.trim_end_matches('=').len() * 3 / 4
}

/// Walk a message's content in order, emitting text, reasoning and tool rows.
/// Consecutive text blocks join into one row; a tool or thinking block flushes
/// the pending text first so row order matches the source.
fn emit_content(
    transcript: &mut Transcript,
    tools: &mut HashMap<String, usize>,
    role: &str,
    content: &Value,
    sent_at: Option<u64>,
    stats: &mut ImageStats,
) {
    if let Some(text) = content.as_str() {
        push_text(transcript, role, text, sent_at);
        return;
    }
    let Some(blocks) = content.as_array() else {
        return;
    };
    let start = transcript.rows.len();
    let mut text = String::new();
    let mut images: Vec<Value> = Vec::new();
    for block in blocks {
        match block.get("type").and_then(Value::as_str).unwrap_or("") {
            "text" | "input_text" | "output_text" => {
                if let Some(part) = block.get("text").and_then(Value::as_str) {
                    if !text.is_empty() {
                        text.push('\n');
                    }
                    text.push_str(part);
                }
            }
            "image" | "input_image" => {
                if role != "user" {
                    stats.skipped += 1;
                    continue;
                }
                match image_attachment(block, stats.images + images.len() + 1) {
                    Some(file) => images.push(file),
                    None => stats.skipped += 1,
                }
            }
            "thinking" => {
                flush_text(transcript, role, &mut text, sent_at);
                let thought = block
                    .get("thinking")
                    .and_then(Value::as_str)
                    .or_else(|| block.get("text").and_then(Value::as_str));
                if let Some(thought) = thought {
                    push_text(transcript, "reasoning", thought, sent_at);
                }
            }
            "tool_use" => {
                flush_text(transcript, role, &mut text, sent_at);
                let id = block.get("id").and_then(Value::as_str).unwrap_or("");
                let name = block.get("name").and_then(Value::as_str).unwrap_or("tool");
                let mut call = ToolCall::new(id, name);
                call.input = block.get("input").map(Value::to_string).unwrap_or_default();
                call.state = ToolState::Completed;
                let ix = push_tool(transcript, &call, sent_at);
                if !id.is_empty() {
                    tools.insert(id.to_owned(), ix);
                }
            }
            "tool_result" => {
                flush_text(transcript, role, &mut text, sent_at);
                let id = block
                    .get("tool_use_id")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                if let Some(&ix) = tools.get(id) {
                    let output = block.get("content").and_then(join_text).unwrap_or_default();
                    let failed = block.get("is_error").and_then(Value::as_bool) == Some(true);
                    update_tool(transcript, ix, &output, failed);
                }
            }
            _ => {}
        }
    }
    flush_text(transcript, role, &mut text, sent_at);
    if images.is_empty() {
        return;
    }
    let has_own_user_row = transcript.rows[start..]
        .iter()
        .any(|row| row.role == "user");
    let ends_user = transcript.rows.last().is_some_and(|row| row.role == "user");
    if !(has_own_user_row && ends_user) {
        // An image-only prompt still needs a user block to own its attachments.
        let ix = transcript.begin("user");
        transcript.rows[ix].sent_at = sent_at;
    }
    stats.images += images.len();
    transcript.rows.push(Row {
        role: crate::transcript::attachments::ROLE.into(),
        text: Value::Array(images).to_string(),
        first: true,
        sent_at: None,
    });
}

fn flush_text(transcript: &mut Transcript, role: &str, text: &mut String, sent_at: Option<u64>) {
    let owned = std::mem::take(text);
    push_text(transcript, role, &owned, sent_at);
}

fn push_text(transcript: &mut Transcript, role: &str, text: &str, sent_at: Option<u64>) {
    if text.trim().is_empty() {
        return;
    }
    let ix = transcript.begin(role);
    transcript.append(text);
    // Imported history keeps its original send time, never today's clock.
    transcript.rows[ix].sent_at = sent_at;
}

fn push_tool(transcript: &mut Transcript, call: &ToolCall, sent_at: Option<u64>) -> usize {
    let ix = transcript.begin("tool");
    transcript.rows[ix].text = serde_json::to_string(call).unwrap_or_default();
    transcript.rows[ix].sent_at = sent_at;
    ix
}

fn update_tool(transcript: &mut Transcript, ix: usize, output: &str, failed: bool) {
    let Ok(mut call) = serde_json::from_str::<ToolCall>(&transcript.rows[ix].text) else {
        return;
    };
    call.output = output.to_owned();
    call.state = if failed {
        ToolState::Failed
    } else {
        ToolState::Completed
    };
    call.bound_output();
    transcript.rows[ix].text = serde_json::to_string(&call).unwrap_or_default();
}

/// Stream every JSON object record from a JSONL file, transparently decoding
/// `.zst` rollouts. Oversized and malformed lines are skipped.
fn for_each_record(path: &Path, mut visit: impl FnMut(&Value)) {
    use std::io::BufRead;
    let Ok(file) = std::fs::File::open(path) else {
        return;
    };
    let reader: Box<dyn std::io::Read> = if path.extension().is_some_and(|ext| ext == "zst") {
        match zstd::stream::read::Decoder::new(file) {
            Ok(decoder) => Box::new(decoder),
            Err(_) => return,
        }
    } else {
        Box::new(file)
    };
    let reader = std::io::BufReader::new(reader);
    for line in reader.lines() {
        let Ok(line) = line else {
            break;
        };
        if line.len() > MAX_LINE_BYTES || line.trim().is_empty() {
            continue;
        }
        if let Ok(value) = serde_json::from_str::<Value>(&line) {
            if value.is_object() {
                visit(&value);
            }
        }
    }
}

fn iso_to_ms(value: &str) -> Option<u64> {
    chrono::DateTime::parse_from_rfc3339(value)
        .ok()
        .map(|date| date.timestamp_millis().max(0) as u64)
}

fn mtime_ms(path: &Path) -> u64 {
    std::fs::metadata(path)
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|dur| dur.as_millis() as u64)
        .unwrap_or(0)
}

fn truncate_title(text: &str) -> String {
    let trimmed = text.trim();
    let mut end = trimmed.len().min(TITLE_CHARS);
    while !trimmed.is_char_boundary(end) {
        end -= 1;
    }
    trimmed[..end].trim().to_owned()
}

fn is_claude_session_file(name: &str) -> bool {
    let Some(stem) = name.strip_suffix(".jsonl") else {
        return false;
    };
    let bytes = stem.as_bytes();
    if bytes.len() != 36 {
        return false;
    }
    for (ix, byte) in bytes.iter().enumerate() {
        match ix {
            8 | 13 | 18 | 23 => {
                if *byte != b'-' {
                    return false;
                }
            }
            _ => {
                if !byte.is_ascii_hexdigit() {
                    return false;
                }
            }
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tool::{ToolCall, ToolState};

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let dir = std::env::temp_dir()
                .join(format!("vibegrid-provider-import-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
        fn home(&self) -> PathBuf {
            self.0.join("home")
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn test_absolute_path(path: &str) -> String {
        if cfg!(windows) {
            format!("C:{path}")
        } else {
            path.to_owned()
        }
    }

    fn write_claude(home: &Path, project: &str, id: &str, lines: &[serde_json::Value]) {
        let dir = home.join("projects").join(project);
        std::fs::create_dir_all(&dir).unwrap();
        let body = lines
            .iter()
            .map(|line| {
                let mut line = line.clone();
                if let Some(cwd) = line.get("cwd").and_then(serde_json::Value::as_str) {
                    line["cwd"] = serde_json::Value::String(test_absolute_path(cwd));
                }
                line.to_string()
            })
            .collect::<Vec<_>>()
            .join("\n");
        std::fs::write(dir.join(format!("{id}.jsonl")), format!("{body}\n")).unwrap();
    }

    const ID: &str = "11111111-2222-3333-4444-555555555555";

    #[test]
    fn claude_discovery_reads_cwd_title_and_timestamps() {
        let fixture = Fixture::new();
        write_claude(
            &fixture.home(),
            "-Users-me-app",
            ID,
            &[
                serde_json::json!({"type":"summary","summary":"Build the app","leafUuid":"x"}),
                serde_json::json!({"type":"user","cwd":"/Users/me/app","timestamp":"2026-10-08T10:00:00.000Z","message":{"role":"user","content":[{"type":"text","text":"Build the app"}]}}),
                serde_json::json!({"type":"assistant","cwd":"/Users/me/app","timestamp":"2026-10-08T10:00:05.000Z","message":{"role":"assistant","content":[{"type":"text","text":"Done"}]}}),
            ],
        );
        let sessions = discover_claude(&fixture.home()).unwrap();
        assert_eq!(sessions.len(), 1);
        let session = &sessions[0];
        assert_eq!(session.provider, "claude");
        assert_eq!(session.provider_id, ID);
        assert_eq!(session.cwd, test_absolute_path("/Users/me/app"));
        assert_eq!(session.title, "Build the app");
        assert_eq!(
            session.created_at,
            iso_to_ms("2026-10-08T10:00:00.000Z").unwrap()
        );
        assert!(session.updated_at >= session.created_at);
        assert!(!session.archived);
    }

    #[test]
    fn claude_discovery_falls_back_to_first_user_text_for_title() {
        let fixture = Fixture::new();
        write_claude(
            &fixture.home(),
            "-Users-me-app",
            ID,
            &[
                serde_json::json!({"type":"user","cwd":"/Users/me/app","timestamp":"2026-10-08T10:00:00.000Z","message":{"role":"user","content":[{"type":"text","text":"Refactor the parser please"}]}}),
            ],
        );
        let sessions = discover_claude(&fixture.home()).unwrap();
        assert_eq!(sessions[0].title, "Refactor the parser please");
    }

    #[test]
    fn claude_discovery_keeps_the_newest_copy_of_an_id() {
        let fixture = Fixture::new();
        write_claude(
            &fixture.home(),
            "-old",
            ID,
            &[
                serde_json::json!({"type":"user","cwd":"/old","timestamp":"2026-10-08T10:00:00.000Z","message":{"role":"user","content":[{"type":"text","text":"Old"}]}}),
            ],
        );
        write_claude(
            &fixture.home(),
            "-new",
            ID,
            &[
                serde_json::json!({"type":"user","cwd":"/new","timestamp":"2026-10-09T10:00:00.000Z","message":{"role":"user","content":[{"type":"text","text":"New"}]}}),
            ],
        );
        // Force the newer project's file to have the later mtime.
        let newer = fixture
            .home()
            .join("projects")
            .join("-new")
            .join(format!("{ID}.jsonl"));
        let future = std::time::SystemTime::now() + std::time::Duration::from_secs(3600);
        std::fs::File::options()
            .write(true)
            .open(&newer)
            .unwrap()
            .set_modified(future)
            .unwrap();
        let sessions = discover_claude(&fixture.home()).unwrap();
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].cwd, test_absolute_path("/new"));
    }

    #[test]
    fn claude_discovery_ignores_non_uuid_files_and_missing_projects() {
        let fixture = Fixture::new();
        let dir = fixture.home().join("projects").join("-Users-me-app");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("notes.jsonl"), "{}\n").unwrap();
        std::fs::write(dir.join("agent-sub.jsonl"), "{}\n").unwrap();
        assert!(discover_claude(&fixture.home()).unwrap().is_empty());
        assert!(discover_claude(&fixture.0.join("absent"))
            .unwrap()
            .is_empty());
    }

    #[test]
    fn claude_discovery_skips_sidechain_only_transcripts() {
        let fixture = Fixture::new();
        write_claude(
            &fixture.home(),
            "-Users-me-app",
            ID,
            &[
                serde_json::json!({"type":"user","isSidechain":true,"cwd":"/Users/me/app","timestamp":"2026-10-08T10:00:00.000Z","message":{"role":"user","content":[{"type":"text","text":"Subagent work"}]}}),
            ],
        );
        assert!(discover_claude(&fixture.home()).unwrap().is_empty());
    }

    #[test]
    fn claude_session_filename_matcher_accepts_uuids_only() {
        assert!(is_claude_session_file(&format!("{ID}.jsonl")));
        assert!(is_claude_session_file(&format!(
            "{}.jsonl",
            ID.to_uppercase()
        )));
        assert!(!is_claude_session_file("notes.jsonl"));
        assert!(!is_claude_session_file("agent-1.jsonl"));
        assert!(!is_claude_session_file(ID));
        assert!(!is_claude_session_file(
            "11111111-2222-3333-4444-555555555555.txt"
        ));
    }

    fn codex_db(home: &Path, version: u32) -> rusqlite::Connection {
        std::fs::create_dir_all(home).unwrap();
        let db = rusqlite::Connection::open(home.join(format!("state_{version}.sqlite"))).unwrap();
        db.execute_batch(
            "CREATE TABLE threads(id TEXT PRIMARY KEY, cwd TEXT NOT NULL, name TEXT, title TEXT, \
             source TEXT, thread_source TEXT, parent_thread_id TEXT, archived INTEGER DEFAULT 0, \
             created_at INTEGER, updated_at INTEGER, created_at_ms INTEGER, updated_at_ms INTEGER);",
        )
        .unwrap();
        db
    }

    #[test]
    fn codex_discovery_reads_threads_and_skips_internal() {
        let fixture = Fixture::new();
        let db = codex_db(&fixture.home(), 5);
        db.execute_batch(
            "CREATE TABLE thread_spawn_edges(parent_thread_id TEXT, child_thread_id TEXT PRIMARY KEY, status TEXT); \
             INSERT INTO threads(id,cwd,name,created_at_ms,updated_at_ms,archived) VALUES('root','/Users/me/app','Saved thread',1000,2000,0); \
             INSERT INTO threads(id,cwd,name,created_at_ms,updated_at_ms,source) VALUES('sub','/Users/me/app','Subagent',1000,2000,'subagent'); \
             INSERT INTO threads(id,cwd,name,created_at_ms,updated_at_ms,parent_thread_id) VALUES('child','/Users/me/app','Child',1000,2000,'root'); \
             INSERT INTO threads(id,cwd,name,created_at_ms,updated_at_ms) VALUES('spawned','/Users/me/app','Spawned',1000,2000); \
             INSERT INTO thread_spawn_edges VALUES('root','spawned','closed');",
        )
        .unwrap();
        drop(db);
        let sessions = discover_codex(&fixture.home()).unwrap();
        assert_eq!(sessions.len(), 1);
        let session = &sessions[0];
        assert_eq!(session.provider, "codex");
        assert_eq!(session.provider_id, "root");
        assert_eq!(session.cwd, "/Users/me/app");
        assert_eq!(session.title, "Saved thread");
        assert_eq!(session.created_at, 1000);
        assert_eq!(session.updated_at, 2000);
        assert!(!session.archived);
    }

    #[test]
    fn codex_discovery_prefers_the_highest_state_version() {
        let fixture = Fixture::new();
        let old = codex_db(&fixture.home(), 3);
        old.execute_batch("INSERT INTO threads(id,cwd,name,created_at_ms,updated_at_ms) VALUES('old','/old','Old',1,2);").unwrap();
        drop(old);
        let new = codex_db(&fixture.home(), 5);
        new.execute_batch("INSERT INTO threads(id,cwd,name,created_at_ms,updated_at_ms) VALUES('new','/new','New',3,4);").unwrap();
        drop(new);
        let sessions = discover_codex(&fixture.home()).unwrap();
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].provider_id, "new");
    }

    #[test]
    fn codex_discovery_without_a_database_is_empty() {
        let fixture = Fixture::new();
        assert!(discover_codex(&fixture.home()).unwrap().is_empty());
        assert!(discover_codex(&fixture.0.join("absent"))
            .unwrap()
            .is_empty());
    }

    #[test]
    fn codex_discovery_falls_back_to_second_timestamps_and_archived() {
        let fixture = Fixture::new();
        let db = codex_db(&fixture.home(), 5);
        db.execute_batch(
            "INSERT INTO threads(id,cwd,title,created_at,updated_at,archived) VALUES('root','/Users/me/app','Archived thread',10,20,1);",
        )
        .unwrap();
        drop(db);
        let sessions = discover_codex(&fixture.home()).unwrap();
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].title, "Archived thread");
        assert_eq!(sessions[0].created_at, 10_000);
        assert_eq!(sessions[0].updated_at, 20_000);
        assert!(sessions[0].archived);
    }

    #[test]
    fn codex_discovery_skips_threads_without_a_cwd() {
        let fixture = Fixture::new();
        let db = codex_db(&fixture.home(), 5);
        db.execute_batch(
            "INSERT INTO threads(id,cwd,name,created_at_ms,updated_at_ms) VALUES('blank','','Blank',1,2);",
        )
        .unwrap();
        drop(db);
        assert!(discover_codex(&fixture.home()).unwrap().is_empty());
    }

    fn write_lines(path: &Path, lines: &[serde_json::Value]) {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).unwrap();
        }
        let body = lines
            .iter()
            .map(|line| line.to_string())
            .collect::<Vec<_>>()
            .join("\n");
        std::fs::write(path, format!("{body}\n")).unwrap();
    }

    fn tool_row(row: &crate::transcript::Row) -> ToolCall {
        assert_eq!(row.role, "tool");
        serde_json::from_str(&row.text).unwrap()
    }

    #[test]
    fn claude_transcript_parses_text_tools_and_timestamps() {
        let fixture = Fixture::new();
        let path = fixture
            .home()
            .join("projects")
            .join("-app")
            .join(format!("{ID}.jsonl"));
        write_lines(
            &path,
            &[
                serde_json::json!({"type":"user","cwd":"/Users/me/app","timestamp":"2026-10-08T10:00:00.000Z","message":{"role":"user","content":[{"type":"text","text":"Build the app"}]}}),
                serde_json::json!({"type":"assistant","timestamp":"2026-10-08T10:00:05.000Z","message":{"role":"assistant","content":[{"type":"thinking","thinking":"Let me plan"},{"type":"text","text":"Sure"},{"type":"tool_use","id":"toolu_1","name":"Bash","input":{"command":"ls"}}]}}),
                serde_json::json!({"type":"user","timestamp":"2026-10-08T10:00:06.000Z","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_1","content":[{"type":"text","text":"file.txt"}]}]}}),
                serde_json::json!({"type":"assistant","timestamp":"2026-10-08T10:00:07.000Z","message":{"role":"assistant","content":[{"type":"text","text":"Done"}]}}),
                serde_json::json!({"type":"user","isSidechain":true,"timestamp":"2026-10-08T10:00:08.000Z","message":{"role":"user","content":[{"type":"text","text":"Subagent work"}]}}),
            ],
        );
        let transcript = parse_transcript("claude", &path).unwrap();
        let rows = &transcript.rows;
        assert_eq!(rows.len(), 5);
        assert_eq!(rows[0].role, "user");
        assert_eq!(rows[0].text, "Build the app");
        assert_eq!(rows[0].sent_at, iso_to_ms("2026-10-08T10:00:00.000Z"));
        assert_eq!(rows[1].role, "reasoning");
        assert_eq!(rows[1].text, "Let me plan");
        assert_eq!(rows[2].role, "assistant");
        assert_eq!(rows[2].text, "Sure");
        let tool = tool_row(&rows[3]);
        assert_eq!(tool.id, "toolu_1");
        assert_eq!(tool.name, "Bash");
        assert_eq!(tool.output, "file.txt");
        assert_eq!(tool.state, ToolState::Completed);
        assert_eq!(
            serde_json::from_str::<Value>(&tool.input).unwrap()["command"],
            "ls"
        );
        assert_eq!(rows[4].role, "assistant");
        assert_eq!(rows[4].text, "Done");
        assert_eq!(rows[4].sent_at, iso_to_ms("2026-10-08T10:00:07.000Z"));
    }

    #[test]
    fn claude_transcript_marks_failed_tool_results_and_skips_empty() {
        let fixture = Fixture::new();
        let path = fixture.home().join(format!("{ID}.jsonl"));
        write_lines(
            &path,
            &[
                serde_json::json!({"type":"user","timestamp":"2026-10-08T10:00:00.000Z","message":{"role":"user","content":[{"type":"text","text":"   "}]}}),
                serde_json::json!({"type":"assistant","message":{"role":"assistant","content":[{"type":"tool_use","id":"t","name":"Bash","input":{}}]}}),
                serde_json::json!({"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t","is_error":true,"content":"boom"}]}}),
            ],
        );
        let transcript = parse_transcript("claude", &path).unwrap();
        assert_eq!(transcript.rows.len(), 1);
        let tool = tool_row(&transcript.rows[0]);
        assert_eq!(tool.output, "boom");
        assert_eq!(tool.state, ToolState::Failed);
    }

    #[test]
    fn claude_transcript_imports_image_attachments_best_effort() {
        let fixture = Fixture::new();
        let path = fixture.home().join(format!("{ID}.jsonl"));
        write_lines(
            &path,
            &[
                serde_json::json!({"type":"user","timestamp":"2026-10-08T10:00:00.000Z","message":{"role":"user","content":[
                    {"type":"image","source":{"type":"base64","media_type":"image/png","data":"aGVsbG8="}},
                    {"type":"text","text":"What is this?"}
                ]}}),
                serde_json::json!({"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"A screenshot"}]}}),
            ],
        );
        let parsed = parse_transcript_with_attachments("claude", &path).unwrap();
        assert_eq!(parsed.images, 1);
        assert_eq!(parsed.skipped_attachments, 0);
        let rows = &parsed.transcript.rows;
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[0].role, "user");
        assert_eq!(rows[0].text, "What is this?");
        assert_eq!(rows[1].role, crate::transcript::attachments::ROLE);
        let files: Value = serde_json::from_str(&rows[1].text).unwrap();
        assert_eq!(files[0]["kind"], "image");
        assert_eq!(files[0]["mimeType"], "image/png");
        assert_eq!(files[0]["data"], "aGVsbG8=");
        assert_eq!(files[0]["size"], 5);
        assert!(files[0]["name"].as_str().unwrap().ends_with(".png"));
        let blocks = crate::store::transcript_blocks(rows).unwrap();
        assert_eq!(blocks[0]["attachments"][0]["data"], "aGVsbG8=");
    }

    #[test]
    fn an_image_only_prompt_keeps_a_user_block() {
        let fixture = Fixture::new();
        let path = fixture.home().join(format!("{ID}.jsonl"));
        write_lines(
            &path,
            &[
                serde_json::json!({"type":"user","message":{"role":"user","content":[
                    {"type":"image","source":{"type":"base64","media_type":"image/webp","data":"AAAA"}}
                ]}}),
            ],
        );
        let parsed = parse_transcript_with_attachments("claude", &path).unwrap();
        assert_eq!(parsed.images, 1);
        let rows = &parsed.transcript.rows;
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].role, "user");
        assert_eq!(rows[0].text, "");
        assert_eq!(rows[1].role, crate::transcript::attachments::ROLE);
        let blocks = crate::store::transcript_blocks(rows).unwrap();
        assert_eq!(blocks[0]["role"], "user");
        assert_eq!(blocks[0]["attachments"][0]["mimeType"], "image/webp");
    }

    #[test]
    fn a_remote_image_source_is_skipped_and_counted() {
        let fixture = Fixture::new();
        let path = fixture.home().join(format!("{ID}.jsonl"));
        write_lines(
            &path,
            &[
                serde_json::json!({"type":"user","message":{"role":"user","content":[
                    {"type":"image","source":{"type":"url","url":"https://example.com/a.png"}},
                    {"type":"text","text":"Look"}
                ]}}),
            ],
        );
        let parsed = parse_transcript_with_attachments("claude", &path).unwrap();
        assert_eq!(parsed.images, 0);
        assert_eq!(parsed.skipped_attachments, 1);
        assert_eq!(parsed.transcript.rows.len(), 1);
        assert_eq!(parsed.transcript.rows[0].role, "user");
    }

    #[test]
    fn codex_transcript_imports_data_url_images() {
        let fixture = Fixture::new();
        let path = fixture.home().join("rollout.jsonl");
        write_lines(
            &path,
            &[
                serde_json::json!({"timestamp":"2026-10-08T10:00:00.000Z","type":"response_item","payload":{"type":"message","role":"user","content":[
                    {"type":"input_text","text":"Look"},
                    {"type":"input_image","image_url":"data:image/jpeg;base64,AAAA"}
                ]}}),
            ],
        );
        let parsed = parse_transcript_with_attachments("codex", &path).unwrap();
        assert_eq!(parsed.images, 1);
        assert_eq!(parsed.skipped_attachments, 0);
        let rows = &parsed.transcript.rows;
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].text, "Look");
        let files: Value = serde_json::from_str(&rows[1].text).unwrap();
        assert_eq!(files[0]["mimeType"], "image/jpeg");
        assert_eq!(files[0]["data"], "AAAA");
        assert!(files[0]["name"].as_str().unwrap().ends_with(".jpeg"));
    }

    #[test]
    fn attachment_notice_reports_only_what_was_left_out() {
        assert_eq!(attachment_notice(0, 0), None);
        assert_eq!(attachment_notice(3, 0), None);
        assert_eq!(
            attachment_notice(0, 1).as_deref(),
            Some("1 attachment could not be imported.")
        );
        assert_eq!(
            attachment_notice(0, 4).as_deref(),
            Some("4 attachments could not be imported.")
        );
        assert_eq!(
            attachment_notice(1, 1).as_deref(),
            Some("1 image imported. 1 attachment could not be imported.")
        );
        assert_eq!(
            attachment_notice(2, 3).as_deref(),
            Some("2 images imported. 3 attachments could not be imported.")
        );
    }

    fn codex_rollout_lines() -> Vec<serde_json::Value> {
        vec![
            serde_json::json!({"type":"session_meta","payload":{"id":"root","cwd":"/Users/me/app"}}),
            serde_json::json!({"timestamp":"2026-10-08T10:00:00.000Z","type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"Build the app"}]}}),
            serde_json::json!({"timestamp":"2026-10-08T10:00:05.000Z","type":"response_item","payload":{"type":"reasoning","summary":[{"type":"summary_text","text":"Planning"}]}}),
            serde_json::json!({"timestamp":"2026-10-08T10:00:05.000Z","type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Sure"}]}}),
            serde_json::json!({"timestamp":"2026-10-08T10:00:06.000Z","type":"response_item","payload":{"type":"function_call","name":"shell","arguments":"{\"command\":\"ls\"}","call_id":"call_1"}}),
            serde_json::json!({"timestamp":"2026-10-08T10:00:06.000Z","type":"response_item","payload":{"type":"function_call_output","call_id":"call_1","output":"file.txt"}}),
            serde_json::json!({"timestamp":"2026-10-08T10:00:07.000Z","type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Done"}]}}),
            serde_json::json!({"timestamp":"2026-10-08T10:00:08.000Z","type":"event_msg","payload":{"type":"agent_message","message":"Done"}}),
        ]
    }

    fn assert_codex_rows(transcript: &Transcript) {
        let rows = &transcript.rows;
        assert_eq!(rows.len(), 5);
        assert_eq!(rows[0].role, "user");
        assert_eq!(rows[0].text, "Build the app");
        assert_eq!(rows[0].sent_at, iso_to_ms("2026-10-08T10:00:00.000Z"));
        assert_eq!(rows[1].role, "reasoning");
        assert_eq!(rows[1].text, "Planning");
        assert_eq!(rows[2].role, "assistant");
        assert_eq!(rows[2].text, "Sure");
        let tool = tool_row(&rows[3]);
        assert_eq!(tool.id, "call_1");
        assert_eq!(tool.name, "shell");
        assert_eq!(tool.input, "{\"command\":\"ls\"}");
        assert_eq!(tool.output, "file.txt");
        assert_eq!(tool.state, ToolState::Completed);
        assert_eq!(rows[4].role, "assistant");
        assert_eq!(rows[4].text, "Done");
    }

    #[test]
    fn codex_transcript_parses_messages_and_function_calls() {
        let fixture = Fixture::new();
        let path = fixture.home().join("sessions").join("rollout-root.jsonl");
        write_lines(&path, &codex_rollout_lines());
        let transcript = parse_transcript("codex", &path).unwrap();
        assert_codex_rows(&transcript);
    }

    #[test]
    fn codex_transcript_reads_zstd_rollout() {
        let fixture = Fixture::new();
        let path = fixture
            .home()
            .join("sessions")
            .join("rollout-root.jsonl.zst");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        let body = codex_rollout_lines()
            .iter()
            .map(|line| line.to_string())
            .collect::<Vec<_>>()
            .join("\n");
        let encoded = zstd::stream::encode_all(format!("{body}\n").as_bytes(), 0).unwrap();
        std::fs::write(&path, encoded).unwrap();
        let transcript = parse_transcript("codex", &path).unwrap();
        assert_codex_rows(&transcript);
    }

    #[test]
    fn parse_transcript_rejects_unknown_provider() {
        let fixture = Fixture::new();
        let path = fixture.home().join("x.jsonl");
        write_lines(&path, &[]);
        assert!(parse_transcript("opencode", &path).is_err());
    }

    #[test]
    fn claude_transcript_path_finds_the_newest_copy() {
        let fixture = Fixture::new();
        write_claude(
            &fixture.home(),
            "-old",
            ID,
            &[
                serde_json::json!({"type":"user","cwd":"/old","message":{"role":"user","content":"Old"}}),
            ],
        );
        write_claude(
            &fixture.home(),
            "-new",
            ID,
            &[
                serde_json::json!({"type":"user","cwd":"/new","message":{"role":"user","content":"New"}}),
            ],
        );
        let newer = fixture
            .home()
            .join("projects")
            .join("-new")
            .join(format!("{ID}.jsonl"));
        let future = std::time::SystemTime::now() + std::time::Duration::from_secs(3600);
        std::fs::File::options()
            .write(true)
            .open(&newer)
            .unwrap()
            .set_modified(future)
            .unwrap();
        let found = transcript_path("claude", &fixture.home(), ID).unwrap();
        assert_eq!(found, newer);
        assert!(transcript_path("claude", &fixture.home(), "missing").is_err());
    }

    #[test]
    fn codex_transcript_path_finds_plain_and_zstd_rollouts() {
        let fixture = Fixture::new();
        let plain = fixture
            .home()
            .join("sessions")
            .join("2026")
            .join("10")
            .join("08")
            .join(format!("rollout-2026-10-08T10-00-00-{ID}.jsonl"));
        write_lines(&plain, &[]);
        assert_eq!(
            transcript_path("codex", &fixture.home(), ID).unwrap(),
            plain
        );

        let compressed = fixture
            .home()
            .join("archived_sessions")
            .join(format!("rollout-2026-10-08T10-00-00-{ID}.jsonl.zst"));
        std::fs::create_dir_all(compressed.parent().unwrap()).unwrap();
        std::fs::write(
            &compressed,
            zstd::stream::encode_all(&b"{}\n"[..], 0).unwrap(),
        )
        .unwrap();
        std::fs::remove_file(&plain).unwrap();
        assert_eq!(
            transcript_path("codex", &fixture.home(), ID).unwrap(),
            compressed
        );
        assert!(transcript_path("codex", &fixture.home(), "missing").is_err());
    }
}
