use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use axum::body::{Body, Bytes, HttpBody};
use axum::extract::{DefaultBodyLimit, Path, Query, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post, put};
use axum::{Json, Router};
use flate2::write::GzEncoder;
use flate2::Compression;
use serde_json::{json, Value};

use super::auth::Ids;
use super::gateway::{lock, now_ms, Access, Core, HOLD};
use super::grants::Capability;
use super::media::PART;
use super::protocol::{
    self, major_supported, opaque, Action, ChallengeRequest, Failure, FinishUpload, OpenUpload,
    PairPoll, PairStart, Prove, SAVE_LIMIT,
};
use super::search::{self, SearchRequest};
use super::shell::Input;
use super::{actions, git, preview, resources, workspace};

type Shared = State<Arc<Core>>;
type Params = Query<HashMap<String, String>>;
type Answer = Result<Json<Value>, Failure>;

pub const PROTOCOL_HEADER: &str = "x-vibegrid-protocol";
const SQUEEZE_FROM: u64 = 1024;
const RANGE: u64 = 1024 * 1024;
const RESOURCE_LIMIT: u64 = 10 * 1024 * 1024;
const EXPORT_LIMIT: usize = 2 * 1024 * 1024;

pub fn router(core: Arc<Core>) -> Router {
    let api = Router::new()
        .route("/health", get(health))
        .route("/pair/start", post(pair_start))
        .route("/pair/status", post(pair_status))
        .route("/pair/cancel", post(pair_cancel))
        .route("/auth/challenge", post(challenge))
        .route("/auth/prove", post(prove))
        .route("/bootstrap", get(bootstrap))
        .route("/capabilities", get(capabilities))
        .route("/projects/{id}/sessions", get(project_sessions))
        .route("/sessions/{id}", get(session))
        .route("/sessions/{id}/export", get(export))
        .route("/events", get(events))
        .route("/actions", post(act))
        .route("/actions/{id}", get(receipt))
        .route("/changes", get(changes))
        .route("/diff", get(diff))
        .route("/files", get(files))
        .route("/file", get(file))
        .route("/search", post(find))
        .route("/uploads", post(open_upload))
        .route("/uploads/{id}", delete(cancel_upload))
        .route("/uploads/{id}/parts/{index}", put(upload_part))
        .route("/uploads/{id}/finish", post(finish_upload))
        .route("/resources/{id}", get(resource))
        .route("/terminal/input", post(terminal_input))
        .route("/terminal/output", get(terminal_output))
        .route("/preview", get(previews))
        .route("/preview/{id}", get(preview_image))
        .route("/activity", get(activity))
        .route("/crew", get(crew))
        .route("/tasks", get(tasks))
        .route("/usage", get(usage))
        .route("/skills", get(skills))
        .route("/goals", get(goals))
        .route("/checkpoints", get(checkpoints))
        .route("/automations", get(automations))
        .route("/worktrees", get(worktrees))
        .route("/theme", get(theme))
        .route("/devices/self/history", get(history))
        .route("/devices/forget", post(forget))
        .layer(DefaultBodyLimit::max(SAVE_LIMIT));
    Router::new()
        .nest("/mobile/v1", api)
        .fallback(|| async { Failure::MISSING })
        .layer(axum::middleware::from_fn_with_state(core.clone(), guard))
        .with_state(core)
}

fn takes_gzip(headers: &HeaderMap) -> bool {
    headers
        .get(header::ACCEPT_ENCODING)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| {
            value
                .split(',')
                .any(|part| part.trim().eq_ignore_ascii_case("gzip"))
        })
}

async fn squeeze(response: Response) -> Response {
    let json = response
        .headers()
        .get(header::CONTENT_TYPE)
        .is_some_and(|value| value.as_bytes().starts_with(b"application/json"));
    let size = response.body().size_hint().exact().unwrap_or(0);
    if !json || size < SQUEEZE_FROM {
        return response;
    }
    let (mut parts, body) = response.into_parts();
    let Ok(plain) = axum::body::to_bytes(body, usize::MAX).await else {
        return Failure::INTERNAL.into_response();
    };
    let packed = blocking(move || {
        let mut encoder = GzEncoder::new(Vec::new(), Compression::fast());
        encoder.write_all(&plain).map_err(|_| Failure::INTERNAL)?;
        encoder.finish().map_err(|_| Failure::INTERNAL)
    })
    .await;
    match packed {
        Ok(packed) => {
            parts.headers.remove(header::CONTENT_LENGTH);
            parts
                .headers
                .insert(header::CONTENT_ENCODING, HeaderValue::from_static("gzip"));
            Response::from_parts(parts, Body::from(packed))
        }
        Err(failure) => failure.into_response(),
    }
}

async fn guard(State(core): Shared, request: Request, next: Next) -> Response {
    let headers = request.headers();
    let gzip = takes_gzip(headers);
    let mut response = match admit(&core, request.uri().path(), headers) {
        Ok(()) => next.run(request).await,
        Err(failure) => failure.into_response(),
    };
    if response.status() == StatusCode::METHOD_NOT_ALLOWED {
        response = Failure::new(405, "method_not_allowed").into_response();
    }
    if gzip {
        response = squeeze(response).await;
    }
    let headers = response.headers_mut();
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("default-src 'none'; frame-ancestors 'none'"),
    );
    response
}

fn admit(core: &Core, path: &str, headers: &HeaderMap) -> Result<(), Failure> {
    if headers.contains_key(header::ORIGIN) || headers.contains_key(header::COOKIE) {
        return Err(Failure::new(403, "browser_refused"));
    }
    let text = |name: &str| headers.get(name).and_then(|value| value.to_str().ok());
    let site = core.site();
    if let Some(authority) = site.authority() {
        let host = text("host").unwrap_or_default();
        let default_port = authority.strip_suffix(":443");
        if !host.eq_ignore_ascii_case(authority)
            && !default_port.is_some_and(|bare| host.eq_ignore_ascii_case(bare))
        {
            return Err(Failure::new(421, "wrong_host"));
        }
    }
    if path == "/mobile/v1/health" {
        return Ok(());
    }
    if !major_supported(text(PROTOCOL_HEADER)) {
        return Err(Failure::UPGRADE);
    }
    if core.available() {
        Ok(())
    } else {
        Err(Failure::DISABLED)
    }
}

fn token(headers: &HeaderMap) -> Result<&str, Failure> {
    headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .ok_or(Failure::UNAUTHORIZED)
}

fn access(core: &Core, headers: &HeaderMap) -> Result<Access, Failure> {
    core.authorize(token(headers)?)
}

fn wanted<'a>(params: &'a HashMap<String, String>, name: &str) -> Result<&'a str, Failure> {
    optional(params, name)?.ok_or(Failure::INVALID)
}

fn optional<'a>(
    params: &'a HashMap<String, String>,
    name: &str,
) -> Result<Option<&'a str>, Failure> {
    match params.get(name) {
        Some(value) if value.len() <= 6000 && opaque_long(value) => Ok(Some(value)),
        Some(_) => Err(Failure::INVALID),
        None => Ok(None),
    }
}

fn opaque_long(value: &str) -> bool {
    !value.is_empty()
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._:~=-".contains(&b))
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, Failure> + Send + 'static,
) -> Result<T, Failure> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|_| Failure::INTERNAL)?
}

async fn health(State(core): Shared) -> Json<Value> {
    Json(protocol::health(core.available()))
}

fn source(headers: &HeaderMap) -> String {
    headers
        .get("x-forwarded-for")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.rsplit(',').next())
        .map(|value| value.trim().chars().take(64).collect())
        .unwrap_or_else(|| "local".into())
}

async fn pair_start(State(core): Shared, headers: HeaderMap, body: Bytes) -> Answer {
    let request: PairStart = protocol::parse(&body)?;
    if request.protocol != protocol::MAJOR {
        return Err(Failure::UPGRADE);
    }
    core.pair_start(&source(&headers), request).map(Json)
}

async fn pair_status(State(core): Shared, body: Bytes) -> Answer {
    let poll: PairPoll = protocol::parse(&body)?;
    let answer = core.pairing().status(&poll, now_ms());
    answer.map(Json)
}

async fn pair_cancel(State(core): Shared, body: Bytes) -> Answer {
    let poll: PairPoll = protocol::parse(&body)?;
    let answer = core.pairing().cancel(&poll, now_ms());
    core.notify_desktop();
    answer.map(Json)
}

async fn challenge(State(core): Shared, body: Bytes) -> Answer {
    let request: ChallengeRequest = protocol::parse(&body)?;
    if !opaque(&request.device_id) {
        return Err(Failure::INVALID);
    }
    core.challenge(&request.device_id).map(Json)
}

async fn prove(State(core): Shared, body: Bytes) -> Answer {
    let request: Prove = protocol::parse(&body)?;
    core.prove(&request).map(Json)
}

async fn bootstrap(State(core): Shared, headers: HeaderMap) -> Answer {
    let access = access(&core, &headers)?;
    let (view, cursor) = core.subscribe(&access);
    let leases = lock(&core.shells).leases(now_ms());
    workspace::bootstrap(&core, &access, &view, cursor, &leases).map(Json)
}

async fn capabilities(State(core): Shared, headers: HeaderMap, Query(params): Params) -> Answer {
    let access = access(&core, &headers)?;
    let path = access.project(wanted(&params, "project")?, Capability::View)?;
    let providers = workspace::ask(
        &core,
        None,
        "workspace",
        json!({"kind": "catalog", "projects": [path]}),
    )
    .await?;
    Ok(Json(workspace::catalog(&access, &path, providers)))
}

async fn project_sessions(
    State(core): Shared,
    headers: HeaderMap,
    Path(id): Path<String>,
    Query(params): Params,
) -> Answer {
    let access = access(&core, &headers)?;
    let path = access.project(&id, Capability::View)?;
    let archived = params.get("archived").is_some_and(|value| value == "1");
    let (sessions, next) = workspace::sessions(
        &access,
        &core.view(),
        Some(&path),
        archived,
        optional(&params, "after")?,
    )?;
    let mut answer = json!({"sessions": sessions});
    if let Some(next) = next {
        answer["nextCursor"] = json!(next);
    }
    Ok(Json(answer))
}

async fn session(
    State(core): Shared,
    headers: HeaderMap,
    Path(id): Path<String>,
    Query(params): Params,
) -> Answer {
    let access = access(&core, &headers)?;
    let found = access.session(&core.view(), &id, Capability::View)?.clone();
    let scope = format!("page:{id}");
    let sealer = access.site.sealer.clone();
    let before = match optional(&params, "after")? {
        Some(cursor) => Some(sealer.open(&scope, cursor).ok_or(Failure::RESET)?),
        None => None,
    };
    let mut page = workspace::ask(
        &core,
        Some(&id),
        "session.page",
        json!({"sessionId": id, "before": before}),
    )
    .await?;
    let current = core.authorize(token(&headers)?)?;
    let view = core.view();
    let latest = view.sessions.get(&id).unwrap_or(&found);
    if !current.allows(&latest.cwd, Capability::View) {
        return Err(Failure::MISSING);
    }
    workspace::scrub(&mut page);
    workspace::seal_attachments(&current, latest, &mut page);
    if let Some(object) = page.as_object_mut() {
        if let Some(Value::String(next)) = object.remove("before") {
            object.insert("nextCursor".into(), json!(sealer.seal(&scope, &next)));
        }
        object.insert("session".into(), workspace::session(&current, latest));
    }
    Ok(Json(page))
}

async fn export(
    State(core): Shared,
    headers: HeaderMap,
    Path(id): Path<String>,
    Query(params): Params,
) -> Answer {
    let access = access(&core, &headers)?;
    let cwd = access
        .session(&core.view(), &id, Capability::Export)?
        .cwd
        .clone();
    let mut answer = workspace::ask(
        &core,
        Some(&id),
        "session.export",
        json!({
            "sessionId": id,
            "from": optional(&params, "from")?,
            "to": optional(&params, "to")?,
        }),
    )
    .await?;
    workspace::scrub(&mut answer);
    if answer["text"].as_str().map_or(0, str::len) > EXPORT_LIMIT {
        return Err(Failure::TOO_LARGE);
    }
    core.audit(&access, &cwd, "export", "applied");
    Ok(Json(answer))
}

async fn events(State(core): Shared, headers: HeaderMap, Query(params): Params) -> Answer {
    let after = wanted(&params, "after")?;
    core.changes(token(&headers)?, after, HOLD).await.map(Json)
}

async fn act(State(core): Shared, headers: HeaderMap, body: Bytes) -> Answer {
    let access = access(&core, &headers)?;
    let action = Action::parse(&body)?;
    let receipt = actions::act(core, access, action).await?;
    Ok(Json(json!(receipt)))
}

async fn receipt(State(core): Shared, headers: HeaderMap, Path(id): Path<String>) -> Answer {
    let access = access(&core, &headers)?;
    actions::receipt(&core, &access, &id).map(|receipt| Json(json!(receipt)))
}

async fn changes(State(core): Shared, headers: HeaderMap, Query(params): Params) -> Answer {
    let access = access(&core, &headers)?;
    let path = access.project(wanted(&params, "project")?, Capability::View)?;
    let session = optional(&params, "session")?.map(str::to_string);
    let root = actions::location(&core, &access, &path, session.as_deref())?;
    blocking(move || {
        let project = access.project_id(&path);
        let ids = Ids::new(&access.site.sealer, &project, session.as_deref());
        git::changes(&ids, &root).map(Json)
    })
    .await
}

async fn diff(State(core): Shared, headers: HeaderMap, Query(params): Params) -> Answer {
    let access = access(&core, &headers)?;
    let path = access.project(wanted(&params, "project")?, Capability::View)?;
    let (root, session, relative) =
        actions::target(&core, &access, &path, wanted(&params, "file")?)?;
    let staged = params.get("staged").is_some_and(|value| value == "1");
    blocking(move || {
        let project = access.project_id(&path);
        let ids = Ids::new(&access.site.sealer, &project, session.as_deref());
        git::diff(&ids, &root, &relative, staged).map(Json)
    })
    .await
}

async fn files(State(core): Shared, headers: HeaderMap, Query(params): Params) -> Answer {
    let access = access(&core, &headers)?;
    let path = access.project(wanted(&params, "project")?, Capability::View)?;
    let (root, session, relative) = match optional(&params, "folder")? {
        Some(folder) => actions::target(&core, &access, &path, folder)?,
        None => {
            let session = optional(&params, "session")?.map(str::to_string);
            let root = actions::location(&core, &access, &path, session.as_deref())?;
            (root, session, String::new())
        }
    };
    blocking(move || {
        let project = access.project_id(&path);
        let ids = Ids::new(&access.site.sealer, &project, session.as_deref());
        resources::list(&ids, &root, &relative).map(Json)
    })
    .await
}

async fn file(State(core): Shared, headers: HeaderMap, Query(params): Params) -> Answer {
    let access = access(&core, &headers)?;
    let path = access.project(wanted(&params, "project")?, Capability::View)?;
    let (root, session, relative) =
        actions::target(&core, &access, &path, wanted(&params, "file")?)?;
    blocking(move || {
        let project = access.project_id(&path);
        let ids = Ids::new(&access.site.sealer, &project, session.as_deref());
        let mut answer = resources::read(&ids, &root, &relative)?;
        if session.is_some() || !access.allows(&path, Capability::Edit) {
            answer["editable"] = json!(false);
        }
        Ok(Json(answer))
    })
    .await
}

struct CancelOnDrop(Arc<AtomicBool>);

impl Drop for CancelOnDrop {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Release);
    }
}

async fn find(State(core): Shared, headers: HeaderMap, body: Bytes) -> Answer {
    let access = access(&core, &headers)?;
    let request: SearchRequest = protocol::parse(&body)?;
    request.validate()?;
    let mut paths = Vec::new();
    for id in &request.project_ids {
        paths.push((id.clone(), access.project(id, Capability::View)?));
    }
    let cancel = Arc::new(AtomicBool::new(false));
    let _cancel = CancelOnDrop(cancel.clone());
    let view = core.view();
    blocking(move || {
        let roots: Vec<_> = paths
            .iter()
            .filter_map(|(id, path)| Some((id, path, resources::root(path).ok()?)))
            .collect();
        let projects: Vec<search::Project> = roots
            .iter()
            .map(|(id, path, root)| search::Project {
                id,
                root,
                sessions: view
                    .sessions
                    .values()
                    .filter(|session| session.cwd == **path)
                    .collect(),
            })
            .collect();
        search::search(&access.site.sealer, &projects, &request, &cancel).map(Json)
    })
    .await
}

async fn open_upload(State(core): Shared, headers: HeaderMap, body: Bytes) -> Answer {
    let access = access(&core, &headers)?;
    let request: OpenUpload = protocol::parse(&body)?;
    access.project(&request.project_id, Capability::Chat)?;
    access.project(&request.project_id, Capability::Attach)?;
    lock(&core.uploads)
        .open(&access.device, request, now_ms())
        .map(Json)
}

fn transfer(core: &Core, headers: &HeaderMap, id: &str) -> Result<Access, Failure> {
    let access = access(core, headers)?;
    let project = lock(&core.uploads)
        .project(&access.device, id)
        .ok_or(Failure::MISSING)?;
    access.project(&project, Capability::Attach)?;
    Ok(access)
}

async fn upload_part(
    State(core): Shared,
    headers: HeaderMap,
    Path((id, index)): Path<(String, usize)>,
    body: Bytes,
) -> Answer {
    let access = transfer(&core, &headers, &id)?;
    if body.len() > PART {
        return Err(Failure::TOO_LARGE);
    }
    let digest = headers
        .get("x-content-sha256")
        .and_then(|value| value.to_str().ok())
        .ok_or(Failure::INVALID)?
        .to_string();
    blocking(move || {
        lock(&core.uploads)
            .part(&access.device, &id, index, &digest, &body, now_ms())
            .map(Json)
    })
    .await
}

async fn finish_upload(
    State(core): Shared,
    headers: HeaderMap,
    Path(id): Path<String>,
    body: Bytes,
) -> Answer {
    let access = transfer(&core, &headers, &id)?;
    let request: FinishUpload = protocol::parse(&body)?;
    blocking(move || {
        lock(&core.uploads)
            .finish(&access.device, &id, &request, now_ms())
            .map(Json)
    })
    .await
}

async fn cancel_upload(
    State(core): Shared,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<StatusCode, Failure> {
    let access = access(&core, &headers)?;
    lock(&core.uploads).cancel(&access.device, &id)?;
    Ok(StatusCode::NO_CONTENT)
}

fn passive(path: &std::path::Path) -> &'static str {
    let extension = path
        .extension()
        .and_then(|extension| extension.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    match extension.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "pdf" => "application/pdf",
        _ => "application/octet-stream",
    }
}

async fn resource(
    State(core): Shared,
    headers: HeaderMap,
    Path(id): Path<String>,
    Query(params): Params,
) -> Result<Response, Failure> {
    let access = access(&core, &headers)?;
    let project = wanted(&params, "project")?;
    let path = access.project(project, Capability::View)?;
    let value = access
        .site
        .sealer
        .open(&format!("resource:{project}"), &id)
        .ok_or(Failure::MISSING)?;
    let (session, file) = value.split_once('\n').ok_or(Failure::MISSING)?;
    let view = core.view();
    if access.session(&view, session, Capability::View)?.cwd != path {
        return Err(Failure::MISSING);
    }
    let offset: u64 = match params.get("offset") {
        Some(offset) => offset.parse().map_err(|_| Failure::INVALID)?,
        None => 0,
    };
    let file = std::path::PathBuf::from(file);
    blocking(move || {
        if !actions::contained(&file) {
            return Err(Failure::MISSING);
        }
        let mut source = std::fs::File::open(&file).map_err(|_| Failure::MISSING)?;
        let size = source.metadata().map_err(|_| Failure::MISSING)?.len();
        if size > RESOURCE_LIMIT {
            return Err(Failure::TOO_LARGE);
        }
        source
            .seek(SeekFrom::Start(offset))
            .map_err(|_| Failure::INVALID)?;
        let mut bytes = Vec::new();
        source
            .take(RANGE)
            .read_to_end(&mut bytes)
            .map_err(|_| Failure::MISSING)?;
        Response::builder()
            .header(header::CONTENT_TYPE, passive(&file))
            .header("x-total-size", size)
            .body(Body::from(bytes))
            .map_err(|_| Failure::INTERNAL)
    })
    .await
}

fn leased(core: &Core, access: &Access, lease: &str) -> Result<(), Failure> {
    let project = lock(&core.shells)
        .project(&access.device, lease)
        .ok_or(Failure::new(403, "lease_expired"))?;
    if access.allows(&project, Capability::Shell) {
        Ok(())
    } else {
        Err(Failure::FORBIDDEN)
    }
}

async fn terminal_input(State(core): Shared, headers: HeaderMap, body: Bytes) -> Answer {
    let access = access(&core, &headers)?;
    let input: Input = protocol::parse(&body)?;
    leased(&core, &access, &input.lease_id)?;
    lock(&core.shells)
        .input(&access.device, &input, now_ms())
        .map(Json)
}

async fn terminal_output(State(core): Shared, headers: HeaderMap, Query(params): Params) -> Answer {
    let bearer = token(&headers)?;
    let lease = wanted(&params, "lease")?;
    let after = optional(&params, "after")?;
    let _poll = core.poll(&core.authorize(bearer)?.device)?;
    let output = core
        .wait(HOLD, || {
            let access = core.authorize(bearer)?;
            leased(&core, &access, lease)?;
            let (page, news) = lock(&core.shells).output(
                &access.site.sealer,
                &access.device,
                lease,
                after,
                now_ms(),
            )?;
            Ok((page, news || after.is_none()))
        })
        .await?;
    Ok(Json(output))
}

async fn previews(State(core): Shared, headers: HeaderMap, Query(params): Params) -> Answer {
    let access = access(&core, &headers)?;
    let path = access.project(wanted(&params, "project")?, Capability::Preview)?;
    let list: Vec<Value> = lock(&core.previews)
        .list(|project| project == path)
        .into_iter()
        .map(|entry| json!({"id": entry.id, "origin": entry.origin}))
        .collect();
    Ok(Json(json!({"previews": list})))
}

async fn preview_image(
    State(core): Shared,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Response, Failure> {
    let access = access(&core, &headers)?;
    let approved = lock(&core.previews).get(&id).ok_or(Failure::MISSING)?;
    if !access.allows(&approved.project, Capability::Preview) {
        return Err(Failure::MISSING);
    }
    let worker = core.clone();
    let image = blocking(move || {
        let result = preview::capture(worker.capture.as_ref(), &approved);
        if result
            .as_ref()
            .is_err_and(|error| error.code == "preview_moved")
        {
            lock(&worker.previews).remove(&approved.id);
            worker.notify_desktop();
        }
        result
    })
    .await?;
    core.authorize(token(&headers)?)?;
    Ok(([(header::CONTENT_TYPE, "image/png")], image).into_response())
}

async fn records(
    core: Arc<Core>,
    headers: HeaderMap,
    params: HashMap<String, String>,
    kind: &str,
    capability: Capability,
) -> Answer {
    let access = access(&core, &headers)?;
    let paths: Vec<String> = match optional(&params, "project")? {
        Some(id) => vec![access.project(id, capability)?],
        None => access
            .grants
            .keys()
            .filter(|path| access.allows(path, capability))
            .cloned()
            .collect(),
    };
    if paths.is_empty() {
        return Err(Failure::FORBIDDEN);
    }
    let session = optional(&params, "session")?;
    if let Some(session) = session {
        let view = core.view();
        if !paths.contains(&access.session(&view, session, capability)?.cwd) {
            return Err(Failure::MISSING);
        }
    }
    let mut answer = workspace::ask(
        &core,
        session,
        "workspace",
        json!({"kind": kind, "projects": paths, "sessionId": session}),
    )
    .await?;
    let access = core.authorize(token(&headers)?)?;
    workspace::scope(&access, &mut answer, capability);
    workspace::scrub(&mut answer);
    Ok(Json(answer))
}

macro_rules! record_routes {
    ($($name:ident => $capability:ident),+ $(,)?) => {
        $(async fn $name(
            State(core): Shared,
            headers: HeaderMap,
            Query(params): Params,
        ) -> Answer {
            records(core, headers, params, stringify!($name), Capability::$capability).await
        })+
    };
}

record_routes! {
    activity => View,
    crew => View,
    tasks => View,
    usage => Usage,
    skills => View,
    goals => View,
    checkpoints => View,
    automations => View,
    worktrees => View,
}

async fn theme(State(core): Shared, headers: HeaderMap) -> Answer {
    access(&core, &headers)?;
    workspace::ask(
        &core,
        None,
        "workspace",
        json!({"kind": "theme", "projects": []}),
    )
    .await
    .map(Json)
}

async fn history(State(core): Shared, headers: HeaderMap) -> Answer {
    let access = access(&core, &headers)?;
    let events: Vec<Value> = core
        .history(Some(&access.device), 200)
        .into_iter()
        .map(|entry| {
            let mut event =
                json!({"at": entry.at, "operation": entry.operation, "result": entry.result});
            if !entry.project.is_empty() {
                event["projectId"] = json!(entry.project);
            }
            event
        })
        .collect();
    Ok(Json(json!({"events": events})))
}

async fn forget(State(core): Shared, headers: HeaderMap) -> Result<StatusCode, Failure> {
    let access = access(&core, &headers)?;
    core.revoke(&access.device).map_err(|_| Failure::INTERNAL)?;
    Ok(StatusCode::NO_CONTENT)
}
