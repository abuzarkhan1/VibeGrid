#[cfg(canvas_feature)]
mod fixture {
    use std::{
        io::{BufRead, BufReader, Read, Write},
        net::{TcpListener, TcpStream},
        path::Path,
        sync::{
            atomic::{AtomicBool, Ordering},
            Arc, Mutex,
        },
        time::{Duration, SystemTime, UNIX_EPOCH},
    };

    use serde_json::{json, Value};
    use vibegrid_app::canvas::{
        bridge::{self, Server},
        edit, html,
        model::{CanvasPage, CanvasWork, DesignFrame, DesignViewport},
        read,
        tools::{ActivityKind, CanvasToolBackend, ToolGateway},
    };

    const DEFAULT_WORK_ID: &str = "work-e2e";
    const DEFAULT_PAGE_ID: &str = "page-1";
    const DEFAULT_SESSION: &str = "canvas-e2e-session";

    struct FixtureState {
        work: CanvasWork,
        work_revision: u64,
        activity: Vec<Value>,
        ended: bool,
        clock: i64,
    }

    impl FixtureState {
        fn new() -> Self {
            let now = now_ms();
            let work = CanvasWork {
                version: 1,
                kind: Default::default(),
                id: DEFAULT_WORK_ID.into(),
                title: "Agent E2E".into(),
                folder_id: None,
                project_id: None,
                archived_at: None,
                created_at: now,
                updated_at: now,
                pages: vec![CanvasPage {
                    id: DEFAULT_PAGE_ID.into(),
                    title: "Page 1".into(),
                    viewport: DesignViewport::default(),
                    frames: Vec::new(),
                    comments: Vec::new(),
                    export_settings: None,
                    color: None,
                    icon: None,
                }],
                chats: Vec::new(),
                assets: Vec::new(),
                cover: None,
                variables: Vec::new(),
                dividers: Vec::new(),
            };
            Self {
                work,
                work_revision: 0,
                activity: Vec::new(),
                ended: false,
                clock: now,
            }
        }

        fn touch(&mut self) {
            self.clock = (now_ms()).max(self.clock + 1);
            self.work.updated_at = self.clock;
            self.work_revision += 1;
        }

        fn snapshot(&self) -> Value {
            json!({
                "work": self.work,
                "workRevision": self.work_revision,
                "activity": self.activity,
                "ended": self.ended,
            })
        }
    }

    fn now_ms() -> i64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|elapsed| elapsed.as_millis() as i64)
            .unwrap_or(0)
    }

    struct FixtureBackend {
        state: Arc<Mutex<FixtureState>>,
    }

    impl FixtureBackend {
        fn lock(&self) -> Result<std::sync::MutexGuard<'_, FixtureState>, String> {
            self.state
                .lock()
                .map_err(|_| "fixture state unavailable".into())
        }
    }

    fn page_index(work: &CanvasWork, page_id: Option<&str>) -> Result<usize, String> {
        let page_id = page_id.unwrap_or(DEFAULT_PAGE_ID);
        work.pages
            .iter()
            .position(|page| page.id == page_id)
            .ok_or_else(|| format!("Canvas page {page_id} not found"))
    }

    impl CanvasToolBackend for FixtureBackend {
        fn call(&self, _session: &str, tool: &str, input: &Value) -> Result<Value, String> {
            match tool {
                "canvas_read" => {
                    let state = self.lock()?;
                    Ok(json!({
                        "work": {
                            "id": state.work.id,
                            "title": state.work.title,
                            "updatedAt": state.work.updated_at,
                            "pages": state.work.pages.iter().map(|page| json!({
                                "id": page.id,
                                "title": page.title,
                                "frames": page.frames.iter().map(|frame| json!({
                                    "id": frame.id,
                                    "title": frame.title,
                                    "width": frame.width,
                                    "height": frame.height,
                                    "revision": frame.revision,
                                })).collect::<Vec<_>>(),
                            })).collect::<Vec<_>>(),
                        }
                    }))
                }
                "canvas_put_view" => {
                    let outcome = html::import_html(
                        input["html"].as_str().unwrap_or_default(),
                        input.get("css").and_then(Value::as_str),
                    )?;
                    let mut state = self.lock()?;
                    let page_id = input
                        .get("pageId")
                        .and_then(Value::as_str)
                        .unwrap_or(DEFAULT_PAGE_ID);
                    let index = page_index(&state.work, Some(page_id))?;
                    let existing =
                        input
                            .get("frameId")
                            .and_then(Value::as_str)
                            .and_then(|frame_id| {
                                state.work.pages[index]
                                    .frames
                                    .iter()
                                    .position(|frame| frame.id == frame_id)
                            });
                    let title = input["title"].as_str().unwrap_or("Screen").to_string();
                    let frame = if let Some(position) = existing {
                        let frame = &mut state.work.pages[index].frames[position];
                        frame.title = title;
                        frame.revision += 1;
                        frame.layers = outcome.layers;
                        frame.last_layer_edit = None;
                        frame.clone()
                    } else {
                        let frame_id = input
                            .get("frameId")
                            .and_then(Value::as_str)
                            .map(str::to_owned)
                            .unwrap_or_else(|| {
                                format!("frame-{}", state.work.pages[index].frames.len() + 1)
                            });
                        let frame = DesignFrame {
                            id: frame_id,
                            title,
                            x: input.get("x").and_then(Value::as_f64).unwrap_or(0.0),
                            y: input.get("y").and_then(Value::as_f64).unwrap_or(0.0),
                            width: input.get("width").and_then(Value::as_u64).unwrap_or(1440)
                                as u32,
                            height: input.get("height").and_then(Value::as_u64).unwrap_or(900)
                                as u32,
                            revision: 1,
                            style: None,
                            layers: outcome.layers,
                            last_layer_edit: None,
                            hidden: None,
                            locked: None,
                        };
                        state.work.pages[index].frames.push(frame.clone());
                        frame
                    };
                    state.touch();
                    Ok(json!({
                        "workId": state.work.id,
                        "pageId": state.work.pages[index].id,
                        "frameId": frame.id,
                        "frameRevision": frame.revision,
                        "layerCount": frame.layers.nodes.len(),
                        "created": existing.is_none(),
                        "dropped": outcome.dropped,
                    }))
                }
                "canvas_edit_layers" => {
                    let mut payload = input.clone();
                    if payload.get("mutationId").is_none() {
                        payload["mutationId"] =
                            json!(format!("fixture-{:032x}", rand::random::<u128>()));
                    }
                    let edit: edit::CanvasEditLayersInput =
                        serde_json::from_value(payload).map_err(|error| error.to_string())?;
                    let mut state = self.lock()?;
                    let index = page_index(&state.work, Some(&edit.page_id))?;
                    let frame = state.work.pages[index]
                        .frames
                        .iter_mut()
                        .find(|frame| frame.id == edit.frame_id)
                        .ok_or_else(|| format!("Canvas frame {} not found", edit.frame_id))?;
                    let before = frame.revision;
                    let outcome = edit::apply_layer_edits(frame, &edit)?;
                    let revision = outcome.revision;
                    let created = outcome.created_node_ids;
                    let dropped = outcome.dropped;
                    let delta = !outcome.delta.is_empty();
                    if revision != before || delta {
                        state.touch();
                    }
                    Ok(json!({
                        "workId": state.work.id,
                        "pageId": state.work.pages[index].id,
                        "frameId": edit.frame_id,
                        "revision": revision,
                        "workRevision": state.work_revision,
                        "createdNodeIds": created,
                        "delta": delta,
                        "dropped": dropped,
                    }))
                }
                "canvas_read_layers" => {
                    let state = self.lock()?;
                    let index =
                        page_index(&state.work, input.get("pageId").and_then(Value::as_str))?;
                    let frame_id = input["frameId"].as_str().unwrap_or_default();
                    let frame = state.work.pages[index]
                        .frames
                        .iter()
                        .find(|frame| frame.id == frame_id)
                        .ok_or_else(|| format!("Canvas frame {frame_id} not found"))?;
                    let format = match input.get("format").and_then(Value::as_str) {
                        Some("html") => read::LayerReadFormat::Html,
                        _ => read::LayerReadFormat::Tree,
                    };
                    let result = read::read_layers(
                        frame,
                        input.get("rootId").and_then(Value::as_str),
                        format,
                        input
                            .get("depth")
                            .and_then(Value::as_u64)
                            .map(|value| value as usize),
                        input
                            .get("maxLines")
                            .and_then(Value::as_u64)
                            .map(|value| value as usize),
                    )?;
                    Ok(json!({
                        "workId": state.work.id,
                        "pageId": state.work.pages[index].id,
                        "frameId": frame.id,
                        "revision": frame.revision,
                        "text": result.text,
                        "layerCount": result.layer_count,
                        "truncated": result.truncated,
                    }))
                }
                other => Err(format!(
                    "{other} is not implemented by the canvas bridge fixture"
                )),
            }
        }
    }

    fn activity_entry(
        tool: &str,
        activity: ActivityKind,
        work_id: Option<String>,
        page_id: Option<String>,
        frame_ids: Vec<String>,
        layer_ids: Vec<String>,
        error: Option<&str>,
    ) -> Value {
        json!({
            "tool": tool,
            "activity": activity.as_str(),
            "workId": work_id,
            "pageId": page_id,
            "frameIds": frame_ids,
            "layerIds": layer_ids,
            "ok": error.is_none(),
            "error": error,
        })
    }

    fn serve_http(stream: &mut TcpStream, state: &Arc<Mutex<FixtureState>>) -> Result<(), String> {
        let mut reader = BufReader::new(stream.try_clone().map_err(|e| e.to_string())?);
        let mut request_line = String::new();
        reader
            .read_line(&mut request_line)
            .map_err(|e| e.to_string())?;
        let mut size = 0usize;
        loop {
            let mut header = String::new();
            if reader.read_line(&mut header).map_err(|e| e.to_string())? == 0
                || header == "\r\n"
                || header == "\n"
            {
                break;
            }
            if let Some((name, value)) = header.split_once(':') {
                if name.eq_ignore_ascii_case("content-length") {
                    size = value.trim().parse().unwrap_or(0);
                }
            }
        }
        let path = request_line.split_whitespace().nth(1).unwrap_or("/");
        let (status, body) = if path == "/state" {
            let body = state
                .lock()
                .map_err(|_| "fixture state unavailable".to_string())?
                .snapshot();
            ("200 OK", body.to_string())
        } else if path == "/preview" && request_line.starts_with("POST ") && size <= 262144 {
            let mut bytes = vec![0; size];
            reader.read_exact(&mut bytes).map_err(|e| e.to_string())?;
            let input: Value = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
            match html::import_html(
                input["html"].as_str().unwrap_or_default(),
                input["css"].as_str(),
            ) {
                Ok(result) => (
                    "200 OK",
                    json!({"layers":result.layers,"dropped":result.dropped}).to_string(),
                ),
                Err(error) => ("400 Bad Request", json!({"error":error}).to_string()),
            }
        } else {
            ("404 Not Found", json!({"error": "not found"}).to_string())
        };
        let response = format!(
            "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        stream
            .write_all(response.as_bytes())
            .map_err(|e| e.to_string())?;
        stream.flush().map_err(|e| e.to_string())
    }

    fn start_http(state: Arc<Mutex<FixtureState>>) -> Result<String, String> {
        let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
        let address = listener.local_addr().map_err(|e| e.to_string())?;
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let state = state.clone();
                std::thread::spawn(move || {
                    let _ = serve_http(&mut stream, &state);
                });
            }
        });
        Ok(format!("http://{address}"))
    }

    fn host() -> Result<(), String> {
        let session = std::env::var("VIBEGRID_CANVAS_FIXTURE_SESSION")
            .unwrap_or_else(|_| DEFAULT_SESSION.into());
        let state = Arc::new(Mutex::new(FixtureState::new()));
        let server = Arc::new(Server::start(&session)?);
        let gateway = Arc::new(ToolGateway::new());
        let backend = Arc::new(FixtureBackend {
            state: state.clone(),
        });
        let http = start_http(state.clone())?;
        let environment = server.environment(Path::new("vibegrid-canvas-fixture"));
        println!(
            "{}",
            json!({"http": http, "session": session, "env": environment})
        );
        std::io::stdout().flush().map_err(|e| e.to_string())?;

        let stop = Arc::new(AtomicBool::new(false));
        let worker = server.clone();
        let worker_state = state.clone();
        let worker_stop = stop.clone();
        let worker_session = session.clone();
        let worker = std::thread::spawn(move || {
            while !worker_stop.load(Ordering::SeqCst) {
                let invocation = match worker.recv_timeout(Duration::from_millis(100)) {
                    vibegrid_app::canvas::bridge::RecvOutcome::Invocation(invocation) => invocation,
                    vibegrid_app::canvas::bridge::RecvOutcome::Idle => continue,
                    vibegrid_app::canvas::bridge::RecvOutcome::Ended => break,
                };
                let tool = invocation.tool.clone();
                let input = invocation.input.clone();
                match gateway.execute(backend.as_ref(), &worker_session, &tool, input) {
                    Ok(outcome) => {
                        if let Ok(mut guard) = worker_state.lock() {
                            guard.activity.push(activity_entry(
                                &tool,
                                outcome.activity,
                                outcome.work_id.clone(),
                                outcome.page_id.clone(),
                                outcome.frame_ids.clone(),
                                outcome.layer_ids.clone(),
                                None,
                            ));
                        }
                        invocation.respond(Ok(outcome.value));
                    }
                    Err(error) => {
                        if let Ok(mut guard) = worker_state.lock() {
                            guard.activity.push(activity_entry(
                                &tool,
                                ActivityKind::Read,
                                None,
                                None,
                                Vec::new(),
                                Vec::new(),
                                Some(&error),
                            ));
                        }
                        invocation.respond(Err(error));
                    }
                }
            }
        });

        let mut input = std::io::stdin().lock();
        let mut line = String::new();
        loop {
            line.clear();
            let read = input.read_line(&mut line).map_err(|e| e.to_string())?;
            if read == 0 {
                break;
            }
            if line.trim() == "end" {
                server.stop();
                if let Ok(mut guard) = state.lock() {
                    guard.ended = true;
                }
                break;
            }
        }
        stop.store(true, Ordering::SeqCst);
        let _ = worker.join();
        let mut sink = String::new();
        let _ = input.read_line(&mut sink);
        Ok(())
    }

    pub fn run() -> Result<(), String> {
        if std::env::args().nth(1).as_deref() == Some("--mcp-stdio") {
            return bridge::mcp_stdio();
        }
        host()
    }
}

fn main() {
    #[cfg(canvas_feature)]
    {
        if let Err(error) = fixture::run() {
            eprintln!("{error}");
            std::process::exit(1);
        }
    }
    #[cfg(not(canvas_feature))]
    {
        eprintln!(
            "canvas_bridge_fixture needs the Design Canvas feature; build with VIBEGRID_INCLUDE_CANVAS=1."
        );
        std::process::exit(1);
    }
}
