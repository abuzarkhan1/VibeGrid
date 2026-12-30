use std::borrow::Cow;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::notes::{save_content, Note, NoteUpsert};
use crate::session_store::{validate_id, SessionStore};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ArtifactKind {
    Document,
    Html,
}

impl ArtifactKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Document => "document",
            Self::Html => "html",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Artifact {
    pub id: String,
    pub kind: ArtifactKind,
    pub title: String,
    pub body: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_session_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_cwd: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactUpsert {
    pub id: String,
    pub kind: ArtifactKind,
    pub title: String,
    pub body: String,
    #[serde(default)]
    pub source_session_id: Option<String>,
    #[serde(default)]
    pub source_cwd: Option<String>,
}

impl Artifact {
    fn from_saved(note: Note, kind: ArtifactKind) -> Self {
        Self {
            id: note.id,
            kind,
            title: note.title,
            body: note.body,
            source_session_id: note.source_session_id,
            source_cwd: note.source_cwd,
            created_at: note.created_at,
            updated_at: note.updated_at,
        }
    }
}

#[tauri::command(async)]
pub fn artifacts_list(store: State<'_, SessionStore>) -> Result<Vec<Artifact>, String> {
    let conn = store.lock_conn()?;
    list_artifacts(&conn).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn artifacts_get(
    store: State<'_, SessionStore>,
    id: String,
) -> Result<Option<Artifact>, String> {
    validate_id(&id, "artifact")?;
    let conn = store.lock_conn()?;
    get_artifact(&conn, &id).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn artifacts_delete(
    app: AppHandle,
    store: State<'_, SessionStore>,
    id: String,
) -> Result<(), String> {
    validate_id(&id, "artifact")?;
    let conn = store.lock_conn()?;
    delete_artifact(&conn, &id).map_err(|e| e.to_string())?;
    drop(conn);
    let _ = app.emit("vibegrid:artifact-deleted", &id);
    Ok(())
}

fn delete_artifact(conn: &Connection, id: &str) -> rusqlite::Result<()> {
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "DELETE FROM notes WHERE id = ?1 AND content_kind = 'artifact'",
        [id],
    )?;
    tx.execute(
        "UPDATE mono_blocks SET block_json = json_set(block_json, '$.artifactCards',
           (SELECT json_group_array(json(card.value))
            FROM json_each(block_json, '$.artifactCards') AS card
            WHERE json_extract(card.value, '$.id') != ?1))
         WHERE instr(block_json, '\"artifactCards\"') > 0
           AND EXISTS (SELECT 1 FROM json_each(block_json, '$.artifactCards') AS card
                       WHERE json_extract(card.value, '$.id') = ?1)",
        [id],
    )?;
    tx.execute(
        "UPDATE sessions SET blocks_json = (
           SELECT json_group_array(json(CASE WHEN json_type(block.value, '$.artifactCards') = 'array'
             THEN json_set(block.value, '$.artifactCards',
               (SELECT json_group_array(json(card.value))
                FROM json_each(block.value, '$.artifactCards') AS card
                WHERE json_extract(card.value, '$.id') != ?1))
             ELSE block.value END))
           FROM json_each(blocks_json) AS block)
         WHERE instr(blocks_json, '\"artifactCards\"') > 0
           AND EXISTS (SELECT 1 FROM json_each(blocks_json) AS block,
                         json_each(block.value, '$.artifactCards') AS card
                       WHERE json_extract(card.value, '$.id') = ?1)",
        [id],
    )?;
    tx.commit()
}

pub(crate) fn retain_existing_cards<'a>(
    conn: &Connection,
    value: &'a Value,
) -> rusqlite::Result<Cow<'a, Value>> {
    let mut cleaned = Cow::Borrowed(value);
    if let Some(blocks) = value.as_array() {
        for (index, block) in blocks.iter().enumerate() {
            let next = retain_existing_cards(conn, block)?;
            if let Cow::Owned(next) = next {
                cleaned.to_mut()[index] = next;
            }
        }
    } else if let Some(cards) = value.get("artifactCards").and_then(Value::as_array) {
        let mut existing = Vec::new();
        for card in cards {
            let Some(id) = card["id"].as_str() else {
                continue;
            };
            let present: bool = conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM notes WHERE id = ?1 AND content_kind = 'artifact')",
                [id],
                |row| row.get(0),
            )?;
            if present {
                existing.push(card.clone());
            }
        }
        if existing.len() != cards.len() {
            cleaned.to_mut()["artifactCards"] = Value::Array(existing);
        }
    }
    Ok(cleaned)
}

#[tauri::command(async)]
pub fn artifacts_upsert(
    store: State<'_, SessionStore>,
    artifact: ArtifactUpsert,
) -> Result<Artifact, String> {
    let kind = artifact.kind;
    let note = NoteUpsert {
        id: artifact.id,
        title: artifact.title,
        body: artifact.body,
        tags: Vec::new(),
        source_session_id: artifact.source_session_id,
        source_cwd: artifact.source_cwd,
        finalize_slug: false,
    };
    save_content(store, note, "artifact", Some(kind.as_str()))
        .map(|saved| Artifact::from_saved(saved, kind))
}

pub const HTML_SCHEME: &str = "vibegridartifact";

const HTML_CSP: &str = "sandbox allow-scripts; default-src 'none'; \
    script-src 'unsafe-inline' https:; style-src 'unsafe-inline' https:; \
    img-src data: blob: https:; font-src data: https:; media-src data: blob: https:; \
    worker-src blob:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'";

const HTML_BOOTSTRAP: &str = r#"<script>(function(){var s=document.createElement("style"),c=document.currentScript,h;c.parentNode.insertBefore(s,c.nextSibling);var base="html{background:var(--background);color:var(--foreground);font-family:var(--font-sans)}body{margin:0}";s.textContent=base;function post(m){if(parent!==window)parent.postMessage(m,"*");}window.addEventListener("message",function(e){var d=e.data;if(e.source!==parent||!d||d.type!=="vibegrid:theme"||!d.vars)return;var css=":root{color-scheme:"+(d.scheme==="light"?"light":"dark")+";";for(var k in d.vars)if(/^--[a-z0-9-]+$/.test(k))css+=k+":"+String(d.vars[k]).replace(/[;{}<>]/g,"")+";";s.textContent=css+"}"+base;});document.addEventListener("click",function(e){var a=e.target&&e.target.closest?e.target.closest("a[href]"):null,u;if(!a)return;try{u=new URL(a.getAttribute("href"),document.baseURI);}catch(x){return;}if(!/^https?:$/.test(u.protocol))return;e.preventDefault();if(e.isTrusted)post({type:"vibegrid:open-link",url:u.href});},true);function size(){var r=document.documentElement,v=Math.ceil(r.scrollHeight>r.clientHeight?r.scrollHeight:r.getBoundingClientRect().height);if(v===h)return;h=v;post({type:"vibegrid:height",height:v});}if(window.ResizeObserver){var o=new ResizeObserver(size);o.observe(document.documentElement);document.addEventListener("DOMContentLoaded",function(){if(document.body)o.observe(document.body);});}window.addEventListener("load",size);document.addEventListener("DOMContentLoaded",size);post({type:"vibegrid:ready"});})();</script>"#;

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PreviewMode {
    Static,
    Interactive,
    Chart,
}

type PendingPreview = (String, std::time::Instant, PreviewMode, String);
static PREVIEWS: std::sync::Mutex<Vec<PendingPreview>> = std::sync::Mutex::new(Vec::new());

#[tauri::command]
pub fn prepare_file_preview(html: String, mode: PreviewMode) -> Result<String, String> {
    if html.len() > 12 * 1024 * 1024 {
        return Err("Preview exceeds 12 MB".into());
    }
    let mut pending = PREVIEWS.lock().map_err(|_| "Preview unavailable")?;
    pending.retain(|(_, time, _, _)| time.elapsed().as_secs() < 30);
    if pending.len() >= 32
        || pending.iter().map(|p| p.3.len()).sum::<usize>() + html.len() > 48 * 1024 * 1024
    {
        return Err("Too many pending previews. Try again shortly.".into());
    }
    let id = format!("filepreview-{}", uuid::Uuid::new_v4());
    pending.push((id.clone(), std::time::Instant::now(), mode, html));
    Ok(id)
}

fn take_file_preview(id: &str) -> Option<tauri::http::Response<Vec<u8>>> {
    let mut pending = PREVIEWS.lock().ok()?;
    let index = pending.iter().position(|entry| entry.0 == id)?;
    let (_, time, mode, html) = pending.swap_remove(index);
    if time.elapsed().as_secs() >= 30 {
        return None;
    }
    let scripts = match mode {
        PreviewMode::Static => "sandbox; script-src 'none'",
        PreviewMode::Interactive => "sandbox allow-scripts; script-src 'unsafe-inline'",
        PreviewMode::Chart => "sandbox allow-scripts; script-src 'unsafe-inline' 'unsafe-eval'",
    };
    tauri::http::Response::builder()
        .header("Content-Type", "text/html; charset=utf-8")
        .header("Content-Security-Policy", format!("{scripts}; default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'"))
        .header("Cache-Control", "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .header("Referrer-Policy", "no-referrer")
        .body(html.into_bytes()).ok()
}

pub fn serve_html<R: tauri::Runtime>(
    app: &AppHandle<R>,
    request: &tauri::http::Request<Vec<u8>>,
) -> tauri::http::Response<Vec<u8>> {
    let not_found = || {
        tauri::http::Response::builder()
            .status(404)
            .body(Vec::new())
            .unwrap_or_default()
    };
    if request.method() != tauri::http::Method::GET {
        return not_found();
    }
    let id = request.uri().path().trim_start_matches('/');
    if validate_id(id, "artifact").is_err() {
        return not_found();
    }
    if id.starts_with("filepreview-") {
        return take_file_preview(id).unwrap_or_else(not_found);
    }
    #[cfg(canvas_feature)]
    if id.starts_with("canvaspreview") {
        if let Some(html) = app
            .try_state::<crate::canvas_bridge::CanvasBridgeHost>()
            .and_then(|host| host.take_preview(id))
        {
            return tauri::http::Response::builder()
                .header("Content-Type", "text/html; charset=utf-8")
                .header("Content-Security-Policy", "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'")
                .header("Cache-Control", "no-store")
                .header("X-Content-Type-Options", "nosniff")
                .body(html.into_bytes())
                .unwrap_or_else(|_| not_found());
        }
    }
    let Some(store) = app.try_state::<SessionStore>() else {
        return not_found();
    };
    let artifact = match store.lock_conn() {
        Ok(conn) => get_artifact(&conn, id).ok().flatten(),
        Err(_) => None,
    };
    let Some(artifact) = artifact.filter(|a| a.kind == ArtifactKind::Html) else {
        return not_found();
    };
    tauri::http::Response::builder()
        .status(200)
        .header("Content-Type", "text/html; charset=utf-8")
        .header("Content-Security-Policy", HTML_CSP)
        .header("Cache-Control", "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .body(with_bootstrap(&artifact.body).into_bytes())
        .unwrap_or_else(|_| not_found())
}

// EXTERNAL(HTML spec): Injecting a script before the HTML doctype switches browsers into quirks
// mode, so the bootstrap script must be inserted inside <head> or after <html> or the doctype.
fn with_bootstrap(body: &str) -> String {
    // EXTERNAL(UTF-8): Full Unicode lowercasing can alter UTF-8 byte lengths, whereas
    // to_ascii_lowercase() preserves byte offsets so indices found in the lowercased string can
    // safely slice the original HTML.
    let lower = body.to_ascii_lowercase();
    let at = tag_end(&lower, "<head")
        .or_else(|| tag_end(&lower, "<html"))
        .or_else(|| {
            let start = lower.len() - lower.trim_start().len();
            lower[start..]
                .starts_with("<!doctype")
                .then(|| lower[start..].find('>').map(|end| start + end + 1))
                .flatten()
        })
        .unwrap_or(0);
    let mut page = String::with_capacity(body.len() + HTML_BOOTSTRAP.len());
    page.push_str(&body[..at]);
    page.push_str(HTML_BOOTSTRAP);
    page.push_str(&body[at..]);
    page
}

fn tag_end(lower: &str, name: &str) -> Option<usize> {
    let mut from = 0;
    while let Some(found) = lower[from..].find(name) {
        let start = from + found;
        let next = start + name.len();
        match lower.as_bytes().get(next) {
            Some(b'>' | b'/') | Some(b' ' | b'\t' | b'\n' | b'\r' | b'\x0c') => {
                return lower[next..].find('>').map(|end| next + end + 1);
            }
            _ => from = next,
        }
    }
    None
}

fn list_artifacts(conn: &Connection) -> rusqlite::Result<Vec<Artifact>> {
    let mut stmt = conn.prepare(
        "SELECT id, artifact_kind, title, body, source_session_id, source_cwd,
                created_at, updated_at
         FROM notes WHERE content_kind = 'artifact'
         ORDER BY updated_at DESC, id ASC",
    )?;
    let rows = stmt.query_map([], read_artifact)?;
    rows.collect()
}

fn get_artifact(conn: &Connection, id: &str) -> rusqlite::Result<Option<Artifact>> {
    conn.query_row(
        "SELECT id, artifact_kind, title, body, source_session_id, source_cwd,
                created_at, updated_at
         FROM notes WHERE id = ?1 AND content_kind = 'artifact'",
        params![id],
        read_artifact,
    )
    .optional()
}

fn read_artifact(row: &rusqlite::Row<'_>) -> rusqlite::Result<Artifact> {
    let kind: String = row.get(1)?;
    let kind = match kind.as_str() {
        "document" => ArtifactKind::Document,
        "html" => ArtifactKind::Html,
        _ => {
            return Err(rusqlite::Error::InvalidParameterName(
                "Unsupported artifact kind".into(),
            ));
        }
    };
    Ok(Artifact {
        id: row.get(0)?,
        kind,
        title: row.get(2)?,
        body: row.get(3)?,
        source_session_id: row.get(4)?,
        source_cwd: row.get(5)?,
        created_at: row.get(6)?,
        updated_at: row.get(7)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::notes::upsert_content;

    #[test]
    fn file_previews_are_single_use_and_isolated() {
        for mode in [
            PreviewMode::Static,
            PreviewMode::Interactive,
            PreviewMode::Chart,
        ] {
            let scripts = !matches!(mode, PreviewMode::Static);
            let eval = matches!(mode, PreviewMode::Chart);
            let id = prepare_file_preview("hello".into(), mode).unwrap();
            let response = take_file_preview(&id).unwrap();
            let csp = response.headers()["Content-Security-Policy"]
                .to_str()
                .unwrap();
            assert!(csp.contains("default-src 'none'"));
            assert!(!csp.contains("allow-same-origin"));
            assert_eq!(csp.contains("allow-scripts"), scripts);
            assert_eq!(csp.contains("unsafe-eval"), eval);
            assert!(take_file_preview(&id).is_none());
        }
    }

    #[test]
    fn html_artifacts_round_trip_their_kind() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.lock_conn().unwrap();
        let note = NoteUpsert {
            id: "artifact-html".into(),
            title: "Chart".into(),
            body: "<p>hi</p>".into(),
            tags: Vec::new(),
            source_session_id: None,
            source_cwd: None,
            finalize_slug: false,
        };
        upsert_content(&conn, &note, "artifact", Some("html")).unwrap();
        let artifact = get_artifact(&conn, &note.id).unwrap().unwrap();
        assert_eq!(artifact.kind, ArtifactKind::Html);
        assert_eq!(serde_json::to_value(artifact).unwrap()["kind"], "html");
    }

    #[test]
    fn bootstrap_goes_first_in_head_and_never_before_the_doctype() {
        let page = with_bootstrap("<!DOCTYPE html><html><HEAD><title>x</title></HEAD></html>");
        assert!(page.starts_with("<!DOCTYPE html><html><HEAD><script>"));
        let page = with_bootstrap("<!doctype html>\n<body><header>x</header></body>");
        assert!(page.starts_with("<!doctype html><script>"));
        let page = with_bootstrap("<html lang=\"en\"><body></body></html>");
        assert!(page.starts_with("<html lang=\"en\"><script>"));
        let page = with_bootstrap("<div>fragment</div>");
        assert!(page.starts_with("<script>"));
        assert!(page.ends_with("</script><div>fragment</div>"));
    }

    #[test]
    fn artifact_contract_preserves_kind_and_excludes_note_fields() {
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.lock_conn().unwrap();
        let note = NoteUpsert {
            id: "artifact-1".into(),
            title: "PR report".into(),
            body: "# Report".into(),
            tags: Vec::new(),
            source_session_id: Some("mono-1".into()),
            source_cwd: Some("/repo".into()),
            finalize_slug: false,
        };
        upsert_content(&conn, &note, "artifact", Some("document")).unwrap();
        let artifact = get_artifact(&conn, &note.id).unwrap().unwrap();
        assert_eq!(artifact.kind, ArtifactKind::Document);
        assert_eq!(artifact.body, note.body);
        assert_eq!(list_artifacts(&conn).unwrap()[0].id, note.id);
        let json = serde_json::to_value(artifact).unwrap();
        assert_eq!(json["kind"], "document");
        assert_eq!(json["sourceSessionId"], "mono-1");
        assert!(json.get("tags").is_none());
        assert!(json.get("slug").is_none());
        assert!(get_artifact(&conn, "missing").unwrap().is_none());
        assert!(serde_json::from_value::<ArtifactUpsert>(serde_json::json!({
            "id": "artifact-2", "kind": "code", "title": "Code", "body": "code"
        }))
        .is_err());
    }

    #[test]
    fn deletion_cleans_full_and_paginated_chats_and_keeps_notes_and_replies() {
        use crate::session_store::{get_session, upsert_session, SessionUpsert};
        use serde_json::json;
        let store = SessionStore::open_in_memory().unwrap();
        let conn = store.lock_conn().unwrap();
        let content = NoteUpsert {
            id: "remove".into(),
            title: "Report".into(),
            body: "Full report".into(),
            tags: Vec::new(),
            source_session_id: None,
            source_cwd: None,
            finalize_slug: false,
        };
        for id in ["remove", "keep"] {
            upsert_content(
                &conn,
                &NoteUpsert {
                    id: id.into(),
                    ..content.clone()
                },
                "artifact",
                Some("document"),
            )
            .unwrap();
        }
        upsert_content(
            &conn,
            &NoteUpsert {
                id: "personal".into(),
                ..content.clone()
            },
            "note",
            None,
        )
        .unwrap();
        let session: SessionUpsert = serde_json::from_value(json!({
            "id": "normal", "cwd": "/tmp", "harness": "codex", "model": "model",
            "modelSettings": {}, "runtimeMode": "default", "title": "Chat",
            "blocks": [
                { "id": "turn", "role": "user", "text": "Review", "artifactCards": [
                    { "id": "remove", "kind": "document", "title": "Report" },
                    { "id": "keep", "kind": "document", "title": "Other" }
                ] },
                { "id": "reply", "role": "assistant", "text": "I created a report." }
            ]
        }))
        .unwrap();
        upsert_session(&conn, &session).unwrap();
        let mono = SessionUpsert {
            id: "mono".into(),
            ..session.clone()
        };
        upsert_session(&conn, &mono).unwrap();
        crate::vibe_transcript::migrate_transcript(&conn, "mono").unwrap();
        delete_artifact(&conn, "remove").unwrap();
        delete_artifact(&conn, "remove").unwrap();
        delete_artifact(&conn, "personal").unwrap();
        assert!(get_artifact(&conn, "remove").unwrap().is_none());
        assert!(get_artifact(&conn, "keep").unwrap().is_some());
        let kept_note: String = conn
            .query_row(
                "SELECT body FROM notes WHERE id = 'personal' AND content_kind = 'note'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(kept_note, content.body);
        let blocks = get_session(&conn, "normal").unwrap().unwrap().blocks;
        assert_eq!(
            blocks[0]["artifactCards"],
            json!([{ "id": "keep", "kind": "document", "title": "Other" }])
        );
        assert_eq!(blocks[1], session.blocks[1]);
        let raw: String = conn.query_row("SELECT block_json FROM mono_blocks WHERE session_id = 'mono' AND block_id = 'turn'", [], |row| row.get(0)).unwrap();
        assert_eq!(serde_json::from_str::<Value>(&raw).unwrap(), blocks[0]);
        upsert_session(&conn, &session).unwrap();
        assert_eq!(
            get_session(&conn, "normal").unwrap().unwrap().blocks,
            blocks
        );
        let stale = retain_existing_cards(&conn, &mono.blocks).unwrap();
        assert_eq!(stale.as_ref(), &blocks);
    }
}
