use std::collections::BTreeSet;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::Duration;

use serde_json::{json, Value};

use super::auth::{self, sha256_hex, testing::Phone};
use super::db::Db;
use super::gateway::{lock, now_ms, Core, Setup};
use super::grants::{Capability, Grants};
use super::owner::Snapshot;
use super::preview::Capture;
use super::routes;

const ORIGIN: &str = "https://studio.tail1234.ts.net:8443";
const HOST: &str = "studio.tail1234.ts.net:8443";

struct NoPanes;

impl Capture for NoPanes {
    fn url(&self, _: &str) -> Option<String> {
        Some("http://localhost:3000/".into())
    }
    fn png(&self, _: &str) -> Result<Vec<u8>, String> {
        Ok(b"png".to_vec())
    }
}

type Handler = Arc<dyn Fn(&str, &Value) -> Option<Value> + Send + Sync>;

struct Lab {
    core: Arc<Core>,
    base: String,
    agent: ureq::Agent,
    generation: u64,
    root: PathBuf,
    calls: Arc<AtomicUsize>,
    handler: Arc<Mutex<Handler>>,
    _runtime: tokio::runtime::Runtime,
    _dir: tempfile::TempDir,
}

struct Client<'a> {
    lab: &'a Lab,
    phone: Phone,
    device: String,
    token: String,
}

fn grants(entries: &[(&str, &[Capability])]) -> Grants {
    entries
        .iter()
        .map(|(path, held)| {
            (
                path.to_string(),
                held.iter().copied().collect::<BTreeSet<_>>(),
            )
        })
        .collect()
}

fn session(id: &str, cwd: &str, status: &str) -> Value {
    json!({
        "id": id, "cwd": cwd, "title": format!("Title {id}"), "provider": "codex",
        "providerLabel": "Codex", "model": "m", "status": status, "runId": "run-1",
        "revision": "r1", "turnRevision": "run-1:r", "updatedAt": 5, "live": true,
        "canSteer": true,
    })
}

fn approval(id: &str, session: &str, decidable: bool) -> Value {
    json!({
        "id": id, "kind": "approval", "sessionId": session, "runId": "run-1",
        "title": "Run a command", "detail": "npm test", "category": "command",
        "decidable": decidable, "createdAt": 1,
    })
}

impl Lab {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        for name in ["shop", "secret"] {
            std::fs::create_dir(root.join(name)).unwrap();
            std::fs::write(root.join(name).join("a.txt"), "one").unwrap();
        }
        let calls = Arc::new(AtomicUsize::new(0));
        let handler: Arc<Mutex<Handler>> = Arc::new(Mutex::new(Arc::new(|_, _| {
            Some(json!({"ok": true, "result": {"state": "applied"}}))
        })));
        let shared: Arc<Mutex<Weak<Core>>> = Arc::default();
        let (counter, answer, target) = (calls.clone(), handler.clone(), shared.clone());
        let core = Core::new(Setup {
            db: Db::memory(),
            emit: Box::new(move |window, request| {
                counter.fetch_add(1, Ordering::SeqCst);
                let handler = lock(&answer).clone();
                let core = lock(&target).clone();
                let window = window.to_string();
                std::thread::spawn(move || {
                    let method = request["method"].as_str().unwrap();
                    if let (Some(reply), Some(core)) =
                        (handler(method, &request["params"]), core.upgrade())
                    {
                        core.owners.reply(
                            &window,
                            request["generation"].as_u64().unwrap(),
                            request["id"].as_str().unwrap(),
                            reply,
                        );
                    }
                });
                Ok(())
            }),
            capture: Arc::new(NoPanes),
            changed: Arc::new(|| {}),
            files: root.join("app"),
            name: "studio".into(),
        })
        .unwrap();
        *lock(&shared) = Arc::downgrade(&core);
        let generation = core.register("main");
        core.advertise(Some(ORIGIN.into()));
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()
            .unwrap();
        let listener = runtime
            .block_on(tokio::net::TcpListener::bind("127.0.0.1:0"))
            .unwrap();
        let base = format!("http://{}/mobile/v1", listener.local_addr().unwrap());
        let router = routes::router(core.clone());
        runtime.spawn(async move { axum::serve(listener, router).await });
        let lab = Self {
            core,
            base,
            agent: ureq::AgentBuilder::new().redirects(0).build(),
            generation,
            root,
            calls,
            handler,
            _runtime: runtime,
            _dir: dir,
        };
        lab.publish(&[], json!([]));
        lab
    }

    fn path(&self, name: &str) -> String {
        self.root.join(name).to_string_lossy().into_owned()
    }

    fn publish(&self, sessions: &[Value], pending: Value) {
        let snapshot: Snapshot = serde_json::from_value(json!({
            "projects": [
                {"path": self.path("shop"), "name": "shop"},
                {"path": self.path("secret"), "name": "secret"},
            ],
            "sessions": sessions,
            "pending": pending,
        }))
        .unwrap();
        assert!(self.core.publish("main", self.generation, snapshot));
    }

    fn answer(&self, handler: impl Fn(&str, &Value) -> Option<Value> + Send + Sync + 'static) {
        *lock(&self.handler) = Arc::new(handler);
    }

    fn send(
        &self,
        method: &str,
        path: &str,
        headers: &[(&str, &str)],
        body: Option<&[u8]>,
    ) -> (u16, Value) {
        let mut request = self.agent.request(method, &format!("{}{path}", self.base));
        if !headers.iter().any(|(name, _)| *name == "host") {
            request = request.set("host", HOST);
        }
        for (name, value) in headers {
            request = request.set(name, value);
        }
        let result = match body {
            Some(body) => request.send_bytes(body),
            None => request.call(),
        };
        let response = match result {
            Ok(response) | Err(ureq::Error::Status(_, response)) => response,
            Err(error) => panic!("{error}"),
        };
        let status = response.status();
        assert_eq!(response.header("cache-control"), Some("no-store"));
        let text = response.into_string().unwrap();
        (status, serde_json::from_str(&text).unwrap_or(Value::Null))
    }

    fn post(&self, path: &str, body: Value) -> (u16, Value) {
        self.send("POST", path, &[], Some(&serde_json::to_vec(&body).unwrap()))
    }

    fn pair(&self, held: Grants) -> Client<'_> {
        let phone = Phone::new();
        let invite = self.core.invite().unwrap();
        let payload: Value = serde_json::from_str(&invite.payload).unwrap();
        let (status, started) = self.post(
            "/pair/start",
            json!({
                "inviteId": payload["i"], "secret": payload["s"], "publicJwk": phone.jwk(),
                "label": "Pixel", "protocol": 1,
            }),
        );
        assert_eq!(status, 200, "{started}");
        let poll = json!({
            "pendingId": started["pendingId"], "pollSecret": started["pollSecret"],
        });
        assert_eq!(
            self.post("/pair/status", poll.clone()).1["state"],
            "pending"
        );
        self.core
            .answer_pairing(started["pendingId"].as_str().unwrap(), Some(held))
            .unwrap();
        let approved = self.post("/pair/status", poll).1;
        assert_eq!(approved["state"], "approved");
        assert!(approved.get("token").is_none());
        let mut client = Client {
            lab: self,
            phone,
            device: approved["deviceId"].as_str().unwrap().into(),
            token: String::new(),
        };
        client.token = client.prove().1["token"].as_str().unwrap().into();
        client
    }

    fn calls(&self) -> usize {
        self.calls.load(Ordering::SeqCst)
    }
}

impl Client<'_> {
    fn prove(&self) -> (u16, Value) {
        let (_, challenge) = self
            .lab
            .post("/auth/challenge", json!({"deviceId": self.device}));
        let nonce = challenge["nonce"].as_str().unwrap();
        let message = auth::proof_message(
            challenge["hostId"].as_str().unwrap(),
            &self.device,
            challenge["audience"].as_str().unwrap(),
            nonce,
        );
        self.lab.post(
            "/auth/prove",
            json!({
                "deviceId": self.device, "nonce": nonce, "signature": self.phone.sign(&message),
            }),
        )
    }

    fn call(&self, method: &str, path: &str, body: Option<Value>) -> (u16, Value) {
        let bearer = format!("Bearer {}", self.token);
        let body = body.map(|body| serde_json::to_vec(&body).unwrap());
        self.lab
            .send(method, path, &[("authorization", &bearer)], body.as_deref())
    }

    fn get(&self, path: &str) -> (u16, Value) {
        self.call("GET", path, None)
    }

    fn project(&self) -> String {
        self.get("/bootstrap").1["projects"][0]["id"]
            .as_str()
            .unwrap()
            .into()
    }

    fn act(&self, id: u32, revision: &str, op: Value) -> (u16, Value) {
        self.call(
            "POST",
            "/actions",
            Some(json!({
                "id": format!("00000000-0000-4000-8000-{id:012}"),
                "epoch": self.lab.core.epoch, "expectedRevision": revision, "op": op,
            })),
        )
    }
}

const ALL: &[Capability] = &Capability::ALL;

#[test]
fn a_phone_sees_only_approved_projects_and_loses_access_when_revoked() {
    let lab = Lab::new();
    lab.publish(
        &[
            session("s1", &lab.path("shop"), "running"),
            session("hidden-session", &lab.path("secret"), "running"),
        ],
        json!([
            approval("p1", "s1", true),
            approval("hidden-approval", "hidden-session", true)
        ]),
    );
    let phone = lab.pair(grants(&[(&lab.path("shop"), &[Capability::View])]));
    let (status, home) = phone.get("/bootstrap");
    assert_eq!(status, 200);
    let text = home.to_string();
    for hidden in ["secret", "hidden-session", "hidden-approval"] {
        assert!(!text.contains(hidden), "the phone saw {hidden}");
    }
    assert!(!text.contains(&*lab.root.to_string_lossy()));
    assert_eq!(home["pending"][0]["decidable"], false);
    assert_eq!(phone.get("/sessions/hidden-session").0, 404);
    let other = lab.core.site().sealer.id("project", &lab.path("secret"));
    assert_eq!(phone.get(&format!("/files?project={other}")).0, 404);
    assert_eq!(lab.core.revoke(&phone.device), Ok(true));
    assert_eq!(phone.get("/bootstrap").0, 401);
    assert_eq!(phone.prove().0, 401);
}

#[test]
fn unauthenticated_browser_and_misrouted_requests_are_refused() {
    let lab = Lab::new();
    let (status, health) = lab.send("GET", "/health", &[], None);
    assert_eq!((status, &health["available"]), (200, &json!(true)));
    assert_eq!(lab.send("GET", "/bootstrap", &[], None).0, 401);
    for (header, value, expected) in [
        ("origin", "https://evil.example", 403),
        ("cookie", "a=b", 403),
        ("host", "evil.example", 421),
        ("x-vibegrid-protocol", "2.0", 426),
        ("authorization", "Bearer nope", 401),
        ("tailscale-user-login", "owner@example.com", 401),
    ] {
        let (status, body) = lab.send("GET", "/bootstrap", &[(header, value)], None);
        assert_eq!(status, expected, "{header}");
        assert!(body["requestId"].is_string());
    }
    assert_eq!(
        lab.send("POST", "/pair/start", &[], Some(&vec![b' '; 70_000]))
            .0,
        413
    );
    lab.core.advertise(None);
    assert_eq!(lab.send("GET", "/bootstrap", &[], None).0, 503);
    assert_eq!(lab.send("GET", "/health", &[], None).1["available"], false);
}

#[test]
fn a_decision_reaches_the_desktop_once_and_a_repeat_returns_the_same_receipt() {
    let lab = Lab::new();
    lab.publish(
        &[session("s1", &lab.path("shop"), "waiting")],
        json!([approval("p1", "s1", true), approval("p2", "s1", false)]),
    );
    let phone = lab.pair(grants(&[(&lab.path("shop"), ALL)]));
    let project = phone.project();
    let decide = |pending: &str, run: &str| {
        json!({
            "kind": "decide", "projectId": project, "sessionId": "s1", "decisionId": pending,
            "runId": run, "answer": "once",
        })
    };
    let before = lab.calls();
    let first = phone.act(1, "p1", decide("p1", "run-1"));
    assert_eq!((first.0, &first.1["state"]), (200, &json!("applied")));
    assert_eq!(phone.act(1, "p1", decide("p1", "run-1")), first);
    assert_eq!(lab.calls(), before + 1);
    let mut changed = decide("p1", "run-1");
    changed["answer"] = json!("deny");
    assert_eq!(phone.act(1, "p1", changed).1["code"], "action_reused");
    assert_eq!(
        phone.act(2, "p2", decide("p2", "run-1")).1["code"],
        "desktop_only"
    );
    assert_eq!(
        phone.act(3, "p1", decide("p1", "run-0")).1["code"],
        "stale_revision"
    );
    lab.publish(&[session("s1", &lab.path("shop"), "running")], json!([]));
    assert_eq!(
        phone.act(4, "p1", decide("p1", "run-1")).1["code"],
        "already_resolved"
    );
    assert_eq!(lab.calls(), before + 1);
    let id = first.1["id"].as_str().unwrap();
    assert_eq!(phone.get(&format!("/actions/{id}")).1, first.1);
    assert_eq!(phone.get("/actions/unknown-action-id").0, 404);
}

#[test]
fn a_closed_window_leaves_the_result_unknown_and_never_sends_twice() {
    let lab = Lab::new();
    lab.publish(&[session("s1", &lab.path("shop"), "idle")], json!([]));
    let phone = lab.pair(grants(&[(&lab.path("shop"), ALL)]));
    let project = phone.project();
    let send = json!({"kind": "send", "projectId": project, "sessionId": "s1", "text": "hi"});
    let core = lab.core.clone();
    lab.answer(move |_, _| {
        core.detach("main");
        None
    });
    let before = lab.calls();
    let first = phone.act(1, "run-1:r", send.clone());
    assert_eq!(first.1["state"], "unknown");
    assert_eq!(phone.act(1, "run-1:r", send.clone()).1["state"], "unknown");
    assert_eq!(lab.calls(), before + 1);
    assert_eq!(phone.act(2, "run-1:r", send).0, 404);
}

#[test]
fn each_capability_is_enforced_on_its_own() {
    let lab = Lab::new();
    let shop = lab.path("shop");
    lab.publish(&[session("s1", &shop, "idle")], json!([]));
    let phone = lab.pair(grants(&[(&shop, &[Capability::View])]));
    let project = phone.project();
    let ops = [
        json!({"kind": "send", "projectId": project, "sessionId": "s1", "text": "hi"}),
        json!({"kind": "save", "projectId": project, "fileId": "x", "text": "hi"}),
        json!({"kind": "stage", "projectId": project, "fileIds": ["x"]}),
        json!({"kind": "openShell", "projectId": project, "leaseId": "x"}),
        json!({"kind": "rename", "projectId": project, "sessionId": "s1", "title": "x"}),
        json!({"kind": "delegate", "projectId": project, "teammateId": "x", "task": "y"}),
    ];
    let before = lab.calls();
    for (index, op) in ops.into_iter().enumerate() {
        assert_eq!(phone.act(index as u32, "", op.clone()).0, 403, "{op}");
    }
    assert_eq!(phone.get(&format!("/usage?project={project}")).0, 403);
    assert_eq!(phone.get(&format!("/preview?project={project}")).0, 403);
    assert_eq!(phone.get("/sessions/s1/export").0, 403);
    assert_eq!(lab.calls(), before);
}

#[test]
fn files_are_read_and_saved_by_opaque_id_with_a_revision() {
    let lab = Lab::new();
    let shop = lab.path("shop");
    let phone = lab.pair(grants(&[(&shop, ALL)]));
    let project = phone.project();
    let listed = phone.get(&format!("/files?project={project}")).1;
    let id = listed["entries"][0]["id"].as_str().unwrap().to_string();
    let read = phone.get(&format!("/file?project={project}&file={id}")).1;
    assert_eq!(
        (&read["text"], &read["editable"]),
        (&json!("one"), &json!(true))
    );
    let save = json!({"kind": "save", "projectId": project, "fileId": id, "text": "two"});
    let revision = read["revision"].as_str().unwrap();
    assert_eq!(phone.act(1, revision, save.clone()).1["state"], "applied");
    assert_eq!(phone.act(2, revision, save).1["code"], "stale_revision");
    assert_eq!(
        std::fs::read_to_string(Path::new(&shop).join("a.txt")).unwrap(),
        "two"
    );
    let raw = phone.get(&format!("/file?project={project}&file=a.txt"));
    assert_eq!(raw.0, 404);
}

#[test]
fn a_waiting_poll_wakes_on_change_and_stops_on_revoke() {
    let lab = Lab::new();
    let shop = lab.path("shop");
    lab.publish(&[session("s1", &shop, "running")], json!([]));
    let phone = lab.pair(grants(&[(&shop, &[Capability::View])]));
    let cursor = phone.get("/bootstrap").1["cursor"]
        .as_str()
        .unwrap()
        .to_string();
    std::thread::scope(|scope| {
        let poll = scope.spawn(|| phone.get(&format!("/events?after={cursor}")));
        std::thread::sleep(Duration::from_millis(200));
        lab.publish(
            &[session("s1", &shop, "running")],
            json!([approval("p1", "s1", true)]),
        );
        let (status, page) = poll.join().unwrap();
        assert_eq!(status, 200);
        assert_eq!(page["changes"][0]["kind"], "pending");
        let next = format!("/events?after={}", page["cursor"].as_str().unwrap());
        let phone = &phone;
        let started = std::time::Instant::now();
        let poll = scope.spawn(move || phone.get(&next).0);
        std::thread::sleep(Duration::from_millis(200));
        lab.core.revoke(&phone.device).unwrap();
        assert_eq!(poll.join().unwrap(), 401);
        assert!(started.elapsed() < Duration::from_secs(5));
    });
}

#[test]
fn an_attachment_is_uploaded_verified_and_handed_to_one_turn() {
    let lab = Lab::new();
    let shop = lab.path("shop");
    lab.publish(&[session("s1", &shop, "idle")], json!([]));
    let phone = lab.pair(grants(&[(&shop, ALL)]));
    let project = phone.project();
    let slot = phone
        .call(
            "POST",
            "/uploads",
            Some(json!({
                "projectId": project, "name": "../notes.txt", "mimeType": "text/plain", "size": 5,
            })),
        )
        .1;
    let id = slot["uploadId"].as_str().unwrap();
    let bearer = format!("Bearer {}", phone.token);
    let digest = sha256_hex(b"hello");
    let (status, _) = lab.send(
        "PUT",
        &format!("/uploads/{id}/parts/0"),
        &[("authorization", &bearer), ("x-content-sha256", &digest)],
        Some(b"hello"),
    );
    assert_eq!(status, 200);
    let finished = phone.call(
        "POST",
        &format!("/uploads/{id}/finish"),
        Some(json!({"sha256": digest})),
    );
    assert_eq!(finished.1["name"], "notes.txt");
    let seen: Arc<Mutex<Value>> = Arc::default();
    let record = seen.clone();
    lab.answer(move |_, params| {
        *lock(&record) = params.clone();
        Some(json!({"ok": true, "result": {"runId": "run-2"}}))
    });
    let receipt = phone.act(
        1,
        "run-1:r",
        json!({
            "kind": "send", "projectId": project, "sessionId": "s1", "text": "see",
            "resourceIds": [id],
        }),
    );
    assert_eq!(receipt.1["runId"], "run-2");
    let file = lock(&seen)["files"][0].as_str().unwrap().to_string();
    assert!(file.ends_with("notes.txt"));
    assert_eq!(std::fs::read(file).unwrap(), b"hello");
}

#[test]
fn deleting_waits_for_the_person_at_the_desktop() {
    let lab = Lab::new();
    let shop = lab.path("shop");
    lab.publish(&[session("s1", &shop, "idle")], json!([]));
    let phone = lab.pair(grants(&[(&shop, ALL)]));
    let project = phone.project();
    let delete = |title: &str| {
        json!({
            "kind": "deleteSession", "projectId": project, "sessionId": "s1",
            "confirmTitle": title,
        })
    };
    assert_eq!(
        phone.act(1, "run-1:r", delete("wrong")).1["code"],
        "title_mismatch"
    );
    for (action, allowed, expected) in [(2, false, "rejected"), (3, true, "applied")] {
        std::thread::scope(|scope| {
            let waiting = scope.spawn(|| phone.act(action, "run-1:r", delete("Title s1")));
            let id = loop {
                if let Some(entry) = lab.core.confirmations().first() {
                    break entry.id.clone();
                }
                std::thread::sleep(Duration::from_millis(20));
            };
            assert!(lab.core.answer_confirmation(&id, allowed));
            assert_eq!(waiting.join().unwrap().1["state"], expected);
        });
    }
}

#[test]
fn access_removed_while_an_action_or_page_waits_is_enforced() {
    let lab = Lab::new();
    let (shop, secret) = (lab.path("shop"), lab.path("secret"));
    lab.publish(&[session("s1", &shop, "idle")], json!([]));
    let phone = lab.pair(grants(&[(&shop, ALL)]));
    let project = phone.project();
    let before = lab.calls();
    std::thread::scope(|scope| {
        let waiting = scope.spawn(|| {
            phone.act(
                1,
                "run-1:r",
                json!({
                    "kind": "deleteSession", "projectId": project, "sessionId": "s1",
                    "confirmTitle": "Title s1",
                }),
            )
        });
        let id = loop {
            if let Some(entry) = lab.core.confirmations().first() {
                break entry.id.clone();
            }
            std::thread::sleep(Duration::from_millis(20));
        };
        let queued = scope.spawn(|| {
            phone.act(
                2,
                "run-1:r",
                json!({
                    "kind": "send", "projectId": project, "sessionId": "s1", "text": "x",
                    "resourceIds": [],
                }),
            )
        });
        std::thread::sleep(Duration::from_millis(300));
        lab.core
            .set_grants(&phone.device, &grants(&[(&shop, &[Capability::View])]))
            .unwrap();
        assert!(lab.core.answer_confirmation(&id, true));
        assert_eq!(waiting.join().unwrap().1["code"], "forbidden");
        assert_eq!(queued.join().unwrap().0, 403);
    });
    assert_eq!(lab.calls(), before);

    let (core, device) = (Arc::downgrade(&lab.core), phone.device.clone());
    lab.answer(move |_, _| {
        core.upgrade()
            .unwrap()
            .set_grants(&device, &grants(&[(&secret, &[Capability::View])]))
            .unwrap();
        Some(json!({"ok": true, "result": {"blocks": [{"text": "private"}]}}))
    });
    let (status, page) = phone.get("/sessions/s1");
    assert_eq!(status, 404);
    assert!(!page.to_string().contains("private"));
}

#[test]
fn workspace_records_from_another_project_are_removed() {
    let lab = Lab::new();
    let (shop, secret) = (lab.path("shop"), lab.path("secret"));
    let phone = lab.pair(grants(&[(&shop, ALL)]));
    let (mine, other) = (shop.clone(), secret.clone());
    lab.answer(move |_, _| {
        Some(json!({"ok": true, "result": {"tasks": [
            {"id": "t1", "title": "Mine", "status": "active", "projectPath": mine},
            {"id": "t2", "title": "Other", "status": "active", "projectPath": other},
        ]}}))
    });
    let tasks = phone.get("/tasks").1;
    assert_eq!(tasks["tasks"].as_array().unwrap().len(), 1);
    assert!(!tasks.to_string().contains(&*lab.root.to_string_lossy()));
}

#[test]
fn a_shell_needs_a_desktop_lease_and_closes_when_the_grant_goes() {
    let lab = Lab::new();
    let shop = lab.path("shop");
    let phone = lab.pair(grants(&[(&shop, &[Capability::View, Capability::Chat])]));
    assert!(lab.core.grant_shell(&phone.device, &shop).is_err());
    lab.core
        .set_grants(&phone.device, &grants(&[(&shop, ALL)]))
        .unwrap();
    let lease = lab.core.grant_shell(&phone.device, &shop).unwrap();
    let project = phone.project();
    let home = phone.get("/bootstrap").1;
    assert_eq!(home["leases"][0]["id"], json!(lease.id));
    let open = json!({"kind": "openShell", "projectId": project, "leaseId": lease.id});
    assert_eq!(phone.act(1, "", open).1["state"], "applied");
    let output = format!("/terminal/output?lease={}", lease.id);
    assert_eq!(phone.get(&output).0, 200);
    lab.core
        .set_grants(&phone.device, &grants(&[(&shop, &[Capability::View])]))
        .unwrap();
    assert_eq!(phone.get(&output).1["code"], "lease_expired");
    assert!(lock(&lab.core.shells).leases(now_ms()).is_empty());
}

#[test]
fn a_mismatched_or_replayed_proof_never_yields_a_token() {
    let lab = Lab::new();
    let phone = lab.pair(grants(&[(&lab.path("shop"), &[Capability::View])]));
    let challenge = lab
        .post("/auth/challenge", json!({"deviceId": phone.device}))
        .1;
    let nonce = challenge["nonce"].as_str().unwrap();
    let host = challenge["hostId"].as_str().unwrap();
    let wrong = auth::proof_message(host, &phone.device, "https://other.ts.net", nonce);
    let body = |message: &str| {
        json!({
            "deviceId": phone.device, "nonce": nonce, "signature": phone.phone.sign(message),
        })
    };
    assert_eq!(lab.post("/auth/prove", body(&wrong)).0, 401);
    let right = auth::proof_message(host, &phone.device, ORIGIN, nonce);
    assert_eq!(lab.post("/auth/prove", body(&right)).0, 401);
    assert_eq!(lab.core.signals()["proof"], 2);
}

#[test]
fn long_answers_are_compressed_only_for_phones_that_ask() {
    let lab = Lab::new();
    let sessions: Vec<_> = (0..30)
        .map(|index| session(&format!("s{index}"), &lab.path("shop"), "running"))
        .collect();
    lab.publish(&sessions, json!([]));
    let phone = lab.pair(grants(&[(&lab.path("shop"), &[Capability::View])]));
    let (address, prefix) = lab
        .base
        .trim_start_matches("http://")
        .split_once('/')
        .unwrap();
    let read = |path: &str, encoding: &str| {
        let mut wire = TcpStream::connect(address).unwrap();
        write!(
            wire,
            "GET /{prefix}{path} HTTP/1.1\r\nhost: {HOST}\r\nx-vibegrid-protocol: 1\r\n\
             authorization: Bearer {}\r\naccept-encoding: {encoding}\r\nconnection: close\r\n\r\n",
            phone.token
        )
        .unwrap();
        let mut bytes = Vec::new();
        wire.read_to_end(&mut bytes).unwrap();
        let end = bytes
            .windows(4)
            .position(|part| part == b"\r\n\r\n")
            .unwrap();
        let head = String::from_utf8(bytes[..end].to_vec())
            .unwrap()
            .to_lowercase();
        assert!(head.starts_with("http/1.1 200") && head.contains("cache-control: no-store"));
        (
            head.contains("content-encoding: gzip"),
            bytes[end + 4..].to_vec(),
        )
    };
    let (packed, plain) = read("/bootstrap", "identity");
    assert!(!packed && plain.len() > 1024);
    let (packed, small) = read("/bootstrap", "br, gzip");
    assert!(
        packed && small.len() * 3 < plain.len(),
        "{} of {}",
        small.len(),
        plain.len()
    );
    let mut text = String::new();
    flate2::read::GzDecoder::new(&small[..])
        .read_to_string(&mut text)
        .unwrap();
    let opened: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(opened["sessions"].as_array().unwrap().len(), 30);
    assert!(!read("/health", "gzip").0);
}
