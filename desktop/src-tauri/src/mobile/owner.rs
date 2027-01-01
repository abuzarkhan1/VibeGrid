use std::collections::{BTreeMap, HashMap};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::oneshot;

use super::events::ChangeKind;

pub const REQUEST_EVENT: &str = "vibegrid-mobile-request";
const PENDING_CAP: usize = 64;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnerProject {
    pub path: String,
    pub name: String,
    #[serde(default)]
    pub branch: Option<String>,
    #[serde(default)]
    pub pinned: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnerSession {
    pub id: String,
    pub cwd: String,
    pub title: String,
    pub provider: String,
    pub provider_label: String,
    pub model: String,
    pub status: String,
    #[serde(default)]
    pub run_id: Option<String>,
    pub revision: String,
    pub turn_revision: String,
    pub updated_at: i64,
    #[serde(default)]
    pub started_at: Option<i64>,
    #[serde(default)]
    pub live: bool,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub archived: bool,
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default)]
    pub branch: Option<String>,
    #[serde(default)]
    pub last_tool: Option<String>,
    #[serde(default)]
    pub can_steer: bool,
    #[serde(default)]
    pub work_cwd: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnerPending {
    pub id: String,
    pub kind: String,
    pub session_id: String,
    pub run_id: String,
    pub title: String,
    pub detail: String,
    #[serde(default)]
    pub paths: Vec<String>,
    pub category: String,
    pub decidable: bool,
    #[serde(default)]
    pub reason: Option<String>,
    pub created_at: i64,
    #[serde(default)]
    pub questions: Vec<Value>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    #[serde(default)]
    pub projects: Vec<OwnerProject>,
    #[serde(default)]
    pub sessions: Vec<OwnerSession>,
    #[serde(default)]
    pub pending: Vec<OwnerPending>,
}

struct Window {
    label: String,
    generation: u64,
    snapshot: Option<Snapshot>,
}

struct Waiting {
    window: String,
    generation: u64,
    reply: oneshot::Sender<Value>,
}

#[derive(Default)]
struct Inner {
    windows: Vec<Window>,
    next: u64,
    pending: HashMap<String, Waiting>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CallError {
    Missing,
    Busy,
    Lost,
    TimedOut,
    Rejected(String),
}

pub type Emit = Box<dyn Fn(&str, Value) -> Result<(), String> + Send + Sync>;

pub struct Owners {
    inner: Mutex<Inner>,
    emit: Emit,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct View {
    pub projects: BTreeMap<String, OwnerProject>,
    pub sessions: BTreeMap<String, OwnerSession>,
    pub pending: Vec<OwnerPending>,
}

pub struct Update {
    pub cwd: String,
    pub session: Option<String>,
    pub revision: String,
    pub kind: ChangeKind,
}

impl Owners {
    pub fn new(emit: Emit) -> Self {
        Self {
            inner: Mutex::new(Inner::default()),
            emit,
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|error| error.into_inner())
    }

    pub fn register(&self, label: &str) -> u64 {
        let mut inner = self.lock();
        inner.next += 1;
        let generation = inner.next;
        inner.pending.retain(|_, waiting| waiting.window != label);
        match inner.windows.iter_mut().find(|entry| entry.label == label) {
            Some(window) => {
                window.generation = generation;
                window.snapshot = None;
            }
            None => inner.windows.push(Window {
                label: label.into(),
                generation,
                snapshot: None,
            }),
        }
        generation
    }

    pub fn detach(&self, label: &str) {
        let mut inner = self.lock();
        inner.windows.retain(|window| window.label != label);
        inner.pending.retain(|_, waiting| waiting.window != label);
    }

    pub fn publish(&self, label: &str, generation: u64, snapshot: Snapshot) -> bool {
        let mut inner = self.lock();
        match inner
            .windows
            .iter_mut()
            .find(|window| window.label == label && window.generation == generation)
        {
            Some(window) => {
                window.snapshot = Some(snapshot);
                true
            }
            None => false,
        }
    }

    pub fn ready(&self) -> bool {
        self.lock()
            .windows
            .iter()
            .any(|window| window.snapshot.is_some())
    }

    fn holder<'a>(inner: &'a Inner, session: &str) -> Option<&'a Window> {
        let holds = |window: &&Window, live: bool| {
            window.snapshot.as_ref().is_some_and(|snapshot| {
                snapshot
                    .sessions
                    .iter()
                    .any(|entry| entry.id == session && (entry.live || !live))
            })
        };
        inner
            .windows
            .iter()
            .find(|window| holds(window, true))
            .or_else(|| inner.windows.iter().find(|window| holds(window, false)))
    }

    pub fn view(&self) -> View {
        let inner = self.lock();
        let mut view = View::default();
        for window in &inner.windows {
            let Some(snapshot) = &window.snapshot else {
                continue;
            };
            for project in &snapshot.projects {
                view.projects
                    .entry(project.path.clone())
                    .or_insert_with(|| project.clone());
            }
            for session in &snapshot.sessions {
                let owned = Self::holder(&inner, &session.id)
                    .is_some_and(|holder| holder.label == window.label);
                if owned {
                    view.sessions.insert(session.id.clone(), session.clone());
                }
            }
            view.pending.extend(
                snapshot
                    .pending
                    .iter()
                    .filter(|pending| {
                        Self::holder(&inner, &pending.session_id)
                            .is_some_and(|holder| holder.label == window.label)
                    })
                    .cloned(),
            );
        }
        view.pending.sort_by_key(|pending| pending.created_at);
        view
    }

    pub async fn call(
        &self,
        session: Option<&str>,
        method: &str,
        params: Value,
        wait: Duration,
    ) -> Result<Value, CallError> {
        let id = uuid::Uuid::new_v4().to_string();
        let (sender, receiver) = oneshot::channel();
        let (window, generation) = {
            let mut inner = self.lock();
            if inner.pending.len() >= PENDING_CAP {
                return Err(CallError::Busy);
            }
            let window = match session {
                Some(session) => Self::holder(&inner, session),
                None => inner
                    .windows
                    .iter()
                    .find(|window| window.snapshot.is_some()),
            }
            .ok_or(CallError::Missing)?;
            let target = (window.label.clone(), window.generation);
            inner.pending.insert(
                id.clone(),
                Waiting {
                    window: target.0.clone(),
                    generation: target.1,
                    reply: sender,
                },
            );
            target
        };
        let request = json!({
            "id": id, "generation": generation, "method": method, "params": params,
        });
        if (self.emit)(&window, request).is_err() {
            self.lock().pending.remove(&id);
            return Err(CallError::Missing);
        }
        let answer = tokio::time::timeout(wait, receiver).await;
        self.lock().pending.remove(&id);
        match answer {
            Ok(Ok(value)) => {
                if value["ok"].as_bool() == Some(true) {
                    Ok(value.get("result").cloned().unwrap_or(Value::Null))
                } else {
                    Err(CallError::Rejected(
                        value["code"]
                            .as_str()
                            .filter(|code| {
                                code.len() <= 64
                                    && code.bytes().all(|b| b.is_ascii_lowercase() || b == b'_')
                            })
                            .unwrap_or("rejected")
                            .into(),
                    ))
                }
            }
            Ok(Err(_)) => Err(CallError::Lost),
            Err(_) => Err(CallError::TimedOut),
        }
    }

    pub fn reply(&self, label: &str, generation: u64, id: &str, value: Value) -> bool {
        let mut inner = self.lock();
        let matches = inner
            .pending
            .get(id)
            .is_some_and(|waiting| waiting.window == label && waiting.generation == generation);
        if !matches {
            return false;
        }
        inner
            .pending
            .remove(id)
            .is_some_and(|waiting| waiting.reply.send(value).is_ok())
    }
}

fn working(status: &str) -> bool {
    matches!(status, "running" | "waiting")
}

pub fn updates(before: &View, after: &View) -> Vec<Update> {
    let mut out = Vec::new();
    let mut push = |cwd: &str, session: Option<&str>, revision: &str, kind| {
        out.push(Update {
            cwd: cwd.into(),
            session: session.map(str::to_string),
            revision: revision.into(),
            kind,
        });
    };
    for (path, project) in &after.projects {
        if before.projects.get(path) != Some(project) {
            push(path, None, "", ChangeKind::Invalidate);
        }
    }
    for (path, _) in before
        .projects
        .iter()
        .filter(|(path, _)| !after.projects.contains_key(*path))
    {
        push(path, None, "", ChangeKind::Invalidate);
    }
    for (id, session) in &after.sessions {
        let old = before.sessions.get(id);
        if old == Some(session) {
            continue;
        }
        if old.is_none_or(|old| old.revision != session.revision) {
            push(&session.cwd, Some(id), &session.revision, ChangeKind::Block);
        }
        push(
            &session.cwd,
            Some(id),
            &session.revision,
            ChangeKind::Summary,
        );
        if old.is_some_and(|old| working(&old.status)) && !working(&session.status) {
            push(
                &session.cwd,
                Some(id),
                &session.turn_revision,
                ChangeKind::Finished,
            );
        }
    }
    for (id, session) in &before.sessions {
        if !after.sessions.contains_key(id) {
            push(&session.cwd, Some(id), "", ChangeKind::Invalidate);
        }
    }
    let cwd = |view: &View, pending: &OwnerPending| {
        view.sessions
            .get(&pending.session_id)
            .map(|session| session.cwd.clone())
    };
    for pending in &after.pending {
        if !before.pending.iter().any(|old| old.id == pending.id) {
            if let Some(path) = cwd(after, pending) {
                push(
                    &path,
                    Some(&pending.session_id),
                    &pending.id,
                    ChangeKind::Pending,
                );
            }
        }
    }
    for pending in &before.pending {
        if !after.pending.iter().any(|new| new.id == pending.id) {
            if let Some(path) = cwd(before, pending) {
                push(
                    &path,
                    Some(&pending.session_id),
                    &pending.id,
                    ChangeKind::Resolved,
                );
            }
        }
    }
    out
}

#[cfg(test)]
pub mod testing {
    use super::*;

    pub fn session(id: &str, cwd: &str, status: &str, live: bool) -> OwnerSession {
        serde_json::from_value(json!({
            "id": id, "cwd": cwd, "title": "Cart", "provider": "codex",
            "providerLabel": "Codex", "model": "gpt-5", "status": status,
            "runId": "run-1", "revision": "1", "turnRevision": "run-1:r",
            "updatedAt": 1, "live": live,
        }))
        .unwrap()
    }

    pub fn snapshot(sessions: Vec<OwnerSession>) -> Snapshot {
        Snapshot {
            projects: vec![
                OwnerProject {
                    path: "/work/shop".into(),
                    name: "shop".into(),
                    branch: None,
                    pinned: false,
                },
                OwnerProject {
                    path: "/work/secret".into(),
                    name: "secret".into(),
                    branch: None,
                    pinned: false,
                },
            ],
            sessions,
            pending: Vec::new(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::testing::*;
    use super::*;
    use std::sync::{Arc, OnceLock};

    #[tokio::test]
    async fn each_live_session_is_answered_by_the_window_that_runs_it() {
        let slot: Arc<OnceLock<Arc<Owners>>> = Arc::default();
        let inside = slot.clone();
        let owners = Arc::new(Owners::new(Box::new(move |label, request| {
            inside.get().unwrap().reply(
                label,
                request["generation"].as_u64().unwrap(),
                request["id"].as_str().unwrap(),
                json!({"ok": true, "result": label}),
            );
            Ok(())
        })));
        let _ = slot.set(owners.clone());
        let main = owners.register("main");
        let second = owners.register("second");
        owners.publish(
            "main",
            main,
            snapshot(vec![
                session("a", "/work/shop", "running", true),
                session("b", "/work/shop", "idle", false),
            ]),
        );
        owners.publish(
            "second",
            second,
            snapshot(vec![session("b", "/work/shop", "running", true)]),
        );
        let ask = |id: &'static str| {
            let owners = owners.clone();
            async move {
                owners
                    .call(Some(id), "x", Value::Null, Duration::from_secs(1))
                    .await
            }
        };
        assert_eq!(ask("a").await.unwrap(), "main");
        assert_eq!(ask("b").await.unwrap(), "second");
        assert_eq!(owners.view().sessions["b"].status, "running");
        owners.detach("second");
        assert_eq!(ask("b").await.unwrap(), "main");
        owners.detach("main");
        assert_eq!(ask("a").await.unwrap_err(), CallError::Missing);
    }

    #[tokio::test]
    async fn a_reply_from_a_stale_generation_is_ignored() {
        let sent: Arc<Mutex<Option<Value>>> = Arc::default();
        let keep = sent.clone();
        let owners = Arc::new(Owners::new(Box::new(move |_, request| {
            *keep.lock().unwrap() = Some(request);
            Ok(())
        })));
        let old = owners.register("main");
        owners.publish("main", old, snapshot(vec![]));
        let calling = {
            let owners = owners.clone();
            tokio::spawn(async move {
                owners
                    .call(None, "x", Value::Null, Duration::from_millis(500))
                    .await
            })
        };
        while sent.lock().unwrap().is_none() {
            tokio::task::yield_now().await;
        }
        let id = sent.lock().unwrap().clone().unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string();
        let fresh = owners.register("main");
        assert!(!owners.reply("main", old, &id, json!({"ok": true})));
        assert!(!owners.reply("main", fresh, &id, json!({"ok": true})));
        assert_eq!(calling.await.unwrap().unwrap_err(), CallError::Lost);
        assert!(!owners.publish("main", old, snapshot(vec![])));
    }

    #[test]
    fn a_finished_run_and_a_resolved_request_are_reported_once() {
        let owners = Owners::new(Box::new(|_, _| Ok(())));
        let generation = owners.register("main");
        let mut waiting = snapshot(vec![session("a", "/work/shop", "waiting", true)]);
        waiting.pending.push(
            serde_json::from_value(json!({
                "id": "d1", "kind": "approval", "sessionId": "a", "runId": "run-1",
                "title": "Run tests", "detail": "npm test", "category": "command",
                "decidable": true, "createdAt": 1,
            }))
            .unwrap(),
        );
        owners.publish("main", generation, waiting);
        let before = owners.view();
        owners.publish(
            "main",
            generation,
            snapshot(vec![session("a", "/work/shop", "completed", true)]),
        );
        let after = owners.view();
        let kinds: Vec<ChangeKind> = updates(&before, &after)
            .iter()
            .map(|update| update.kind)
            .collect();
        assert_eq!(
            kinds,
            [
                ChangeKind::Summary,
                ChangeKind::Finished,
                ChangeKind::Resolved
            ]
        );
        assert!(updates(&after, &after).is_empty());
    }
}
