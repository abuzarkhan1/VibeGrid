use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::extract::State;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::{json, Value};

use super::db::Db;
use super::gateway::{lock, Core, Setup};
use super::grants::Capability;
use super::preview::Capture;
use super::routes;

const WINDOW: &str = "main";

struct Pane(Vec<u8>);

impl Capture for Pane {
    fn url(&self, _: &str) -> Option<String> {
        Some("http://localhost:3000/".into())
    }
    fn png(&self, _: &str) -> Result<Vec<u8>, String> {
        Ok(self.0.clone())
    }
}

struct Desk {
    core: Arc<Core>,
    queue: Arc<Mutex<VecDeque<Value>>>,
}

type Shared = State<Arc<Desk>>;

async fn next(State(desk): Shared) -> Json<Value> {
    for _ in 0..200 {
        if let Some(request) = lock(&desk.queue).pop_front() {
            return Json(request);
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    Json(Value::Null)
}

fn command(core: &Core, name: &str, body: &Value) -> Result<Value, String> {
    let text = |key: &str| body[key].as_str().unwrap_or_default();
    let every = |key: &str| {
        body[key]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(|path| (path.to_string(), Capability::ALL.into_iter().collect()))
            .collect()
    };
    let number = || body["generation"].as_u64().unwrap_or_default();
    match name {
        "register" => Ok(json!(core.register(WINDOW))),
        "detach" => {
            core.detach(WINDOW);
            Ok(Value::Null)
        }
        "publish" => {
            let snapshot = serde_json::from_value(body["snapshot"].clone())
                .map_err(|error| error.to_string())?;
            Ok(json!(core.publish(WINDOW, number(), snapshot)))
        }
        "reply" => {
            let reply = body["reply"].clone();
            Ok(json!(core.owners.reply(
                WINDOW,
                number(),
                text("id"),
                reply
            )))
        }
        "invite" => core.invite().map(|invite| json!(invite)),
        "pending" => Ok(json!(core
            .pairing()
            .pending
            .as_ref()
            .map(|entry| json!({"id": entry.id, "words": entry.words, "state": entry.state})))),
        "approve" => core
            .answer_pairing(text("id"), Some(every("projects")))
            .map(|()| Value::Null),
        "deny" => core.answer_pairing(text("id"), None).map(|()| Value::Null),
        "devices" => Ok(json!(core
            .devices()?
            .into_iter()
            .map(|(device, grants)| json!({"id": device.id, "revoked": device.revoked, "grants": grants}))
            .collect::<Vec<_>>())),
        "grants" => core
            .set_grants(text("device"), &every("projects"))
            .map(|()| Value::Null),
        "revoke" => core.revoke(text("device")).map(|done| json!(done)),
        "shell" => core
            .grant_shell(text("device"), text("project"))
            .map(|lease| json!({"id": lease.id})),
        "preview" => lock(&core.previews)
            .approve(text("project"), "pane", text("url"))
            .map(|entry| json!(entry)),
        "confirmations" => Ok(json!(core.confirmations())),
        "confirm" => Ok(json!(core.answer_confirmation(
            text("id"),
            body["allowed"] == true
        ))),
        "advertise" => {
            core.advertise(body["origin"].as_str().map(str::to_string));
            Ok(Value::Null)
        }
        _ => Err("unknown command".into()),
    }
}

async fn desk(State(desk): Shared, Json(body): Json<Value>) -> Json<Value> {
    let name = body["command"].as_str().unwrap_or_default().to_string();
    Json(match command(&desk.core, &name, &body) {
        Ok(value) => json!({"ok": true, "value": value}),
        Err(error) => json!({"ok": false, "error": error}),
    })
}

#[test]
#[ignore = "serves the real gateway for mobile/tools/live until it is stopped"]
fn serve() {
    let variable = |name: &str| std::env::var(name).expect(name);
    let port = |name: &str| -> u16 { variable(name).parse().expect(name) };
    let root = PathBuf::from(variable("VIBEGRID_LIVE_ROOT"));
    let queue: Arc<Mutex<VecDeque<Value>>> = Arc::default();
    let sent = queue.clone();
    let core = Core::new(Setup {
        db: Db::open(&root.join("mobile.db")).unwrap(),
        emit: Box::new(move |_, request| {
            lock(&sent).push_back(request);
            Ok(())
        }),
        capture: Arc::new(Pane(
            std::fs::read(root.join("preview.png")).unwrap_or_default(),
        )),
        changed: Arc::new(|| {}),
        files: root.join("files"),
        name: "Studio Mac".into(),
    })
    .unwrap();
    core.advertise(Some(variable("VIBEGRID_LIVE_ORIGIN")));
    let state = Arc::new(Desk {
        core: core.clone(),
        queue,
    });
    let desk = Router::new()
        .route("/next", get(next))
        .route("/command", post(desk))
        .with_state(state);
    tokio::runtime::Runtime::new().unwrap().block_on(async {
        let listen = |port| tokio::net::TcpListener::bind(("127.0.0.1", port));
        let gateway = listen(port("VIBEGRID_LIVE_PORT")).await.unwrap();
        let control = listen(port("VIBEGRID_LIVE_DESK_PORT")).await.unwrap();
        tokio::spawn(async move { axum::serve(control, desk).await });
        println!("live gateway ready");
        axum::serve(gateway, routes::router(core)).await.unwrap();
    });
}
