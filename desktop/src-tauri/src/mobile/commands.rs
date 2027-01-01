use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State, Window};

use super::auth::InviteView;
use super::db::Db;
use super::gateway::{lock, now_ms, Core, Setup};
use super::grants::Grants;
use super::owner::{Snapshot, REQUEST_EVENT};
use super::preview::{Approved, Capture};
use super::routes;
use super::serve::{self, Cli, Problem, Route};
use super::shell::Lease;

const STATUS_EVENT: &str = "vibegrid-mobile-status";
const KEEP_AWAKE: &str = "vibegrid-mobile";
const CHECK: Duration = Duration::from_secs(15);

#[derive(Clone, Default)]
struct Link {
    state: &'static str,
    problem: Option<Problem>,
    origin: Option<String>,
}

enum Signal {
    Retry,
    Stop,
}

struct Running {
    signal: Sender<Signal>,
    thread: Option<std::thread::JoinHandle<()>>,
    server: tauri::async_runtime::JoinHandle<()>,
    cancelled: Arc<AtomicBool>,
}

pub struct Mobile {
    core: Arc<Core>,
    link: Arc<Mutex<Link>>,
    running: Mutex<Option<Running>>,
    note: PathBuf,
    awake: AtomicU64,
    awake_until: Mutex<Option<i64>>,
}

struct Panes(AppHandle);

impl Capture for Panes {
    fn url(&self, pane: &str) -> Option<String> {
        self.0
            .try_state::<crate::browser::BrowserWebviews>()?
            .current_url(pane)
            .ok()
    }

    #[cfg(target_os = "macos")]
    fn png(&self, pane: &str) -> Result<Vec<u8>, String> {
        let webviews = self
            .0
            .try_state::<crate::browser::BrowserWebviews>()
            .ok_or("Browser unavailable")?;
        let path = std::env::temp_dir().join(format!(
            "vibegrid-preview-{}.png",
            uuid::Uuid::new_v4().simple()
        ));
        let result = webviews
            .capture(pane, &path)
            .and_then(|_| std::fs::read(&path).map_err(|error| error.to_string()));
        let _ = std::fs::remove_file(&path);
        result
    }

    #[cfg(not(target_os = "macos"))]
    fn png(&self, _pane: &str) -> Result<Vec<u8>, String> {
        Err("Preview images are not available on this system.".into())
    }
}

pub fn init(app: &AppHandle) -> Result<(), String> {
    let files = app
        .path()
        .app_data_dir()
        .map_err(|_| "The mobile access directory is unavailable.".to_string())?
        .join("mobile");
    let note = files.join("serve.pid");
    let db = Db::open(&files.join("mobile.sqlite"))?;
    let host = db.host()?;
    let emitter = app.clone();
    let changed = app.clone();
    let name = hostname::get()
        .ok()
        .and_then(|name| name.into_string().ok())
        .map(|name| name.trim_end_matches(".local").to_string())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| "VibeGrid desktop".into());
    let core = Core::new(Setup {
        db,
        emit: Box::new(move |window, payload| {
            emitter
                .get_webview_window(window)
                .ok_or("That window is closed.")?
                .emit_to(window, REQUEST_EVENT, payload)
                .map_err(|error| error.to_string())
        }),
        capture: Arc::new(Panes(app.clone())),
        changed: Arc::new(move || {
            let _ = changed.emit(STATUS_EVENT, ());
        }),
        files,
        name,
    })?;
    app.manage(Mobile {
        core,
        link: Arc::new(Mutex::new(Link {
            state: "disabled",
            ..Link::default()
        })),
        running: Mutex::default(),
        note,
        awake: AtomicU64::new(0),
        awake_until: Mutex::default(),
    });
    if host.enabled {
        app.state::<Mobile>().start(host.port)?;
    }
    Ok(())
}

pub fn window_closed(app: &AppHandle, label: &str) {
    if let Some(mobile) = app.try_state::<Mobile>() {
        mobile.core.detach(label);
    }
}

pub fn shutdown(app: &AppHandle) {
    if let Some(mobile) = app.try_state::<Mobile>() {
        mobile.core.close();
        mobile.stop();
        mobile.release_awake(app);
    }
}

fn set_link(core: &Core, link: &Mutex<Link>, next: Link) {
    *lock(link) = next;
    core.notify_desktop();
}

fn supervise(
    core: Arc<Core>,
    link: Arc<Mutex<Link>>,
    port: u16,
    local: u16,
    note: PathBuf,
    cancelled: Arc<AtomicBool>,
    signals: std::sync::mpsc::Receiver<Signal>,
) {
    serve::reap(&note);
    let mut wait = Duration::from_secs(5);
    loop {
        set_link(
            &core,
            &link,
            Link {
                state: "checking",
                ..Link::default()
            },
        );
        let opened = Cli::detect().and_then(|cli| {
            let route = Route::open(&cli, port, local, &note, &cancelled)?;
            Ok((cli, route))
        });
        let mut failed = match opened {
            Ok((cli, mut route)) => {
                let origin = route.origin();
                let problem = match trusted(&core, &origin) {
                    Ok(()) => {
                        core.advertise(Some(origin.clone()));
                        wait = Duration::from_secs(5);
                        set_link(
                            &core,
                            &link,
                            Link {
                                state: "ready",
                                problem: None,
                                origin: Some(origin),
                            },
                        );
                        loop {
                            match signals.recv_timeout(CHECK) {
                                Ok(Signal::Stop) | Err(RecvTimeoutError::Disconnected) => {
                                    core.advertise(None);
                                    let _ = route.close(&cli);
                                    return;
                                }
                                Ok(Signal::Retry) | Err(RecvTimeoutError::Timeout) => {}
                            }
                            core.tick();
                            if let Err(problem) = route.check(&cli) {
                                break problem;
                            }
                        }
                    }
                    Err(problem) => problem,
                };
                core.advertise(None);
                let _ = route.close(&cli);
                problem
            }
            Err(problem) => problem,
        };
        if failed.code == "tailscale_timeout" {
            failed.detail = None;
        }
        set_link(
            &core,
            &link,
            Link {
                state: "repair",
                problem: Some(failed),
                origin: None,
            },
        );
        match signals.recv_timeout(wait) {
            Ok(Signal::Stop) | Err(RecvTimeoutError::Disconnected) => return,
            Ok(Signal::Retry) => wait = Duration::from_secs(5),
            Err(RecvTimeoutError::Timeout) => wait = (wait * 2).min(Duration::from_secs(120)),
        }
    }
}

fn trusted(core: &Core, origin: &str) -> Result<(), Problem> {
    let failed = |_| Problem {
        code: "storage_failed",
        detail: None,
    };
    let paired = !core.devices().map_err(failed)?.is_empty();
    let db = lock(&core.db);
    let host = db.host().map_err(failed)?;
    match host.origin {
        Some(known) if known != origin && paired => Err(Problem {
            code: "origin_changed",
            detail: Some(origin.into()),
        }),
        _ => db
            .set_host(host.enabled, host.port, Some(origin))
            .map_err(failed),
    }
}

impl Mobile {
    fn start(&self, port: u16) -> Result<(), String> {
        let mut running = lock(&self.running);
        if running.is_some() {
            return Ok(());
        }
        let listener = std::net::TcpListener::bind("127.0.0.1:0")
            .and_then(|listener| {
                listener.set_nonblocking(true)?;
                Ok(listener)
            })
            .map_err(|_| "Mobile access could not open its local port.".to_string())?;
        let local = listener
            .local_addr()
            .map_err(|error| error.to_string())?
            .port();
        let router = routes::router(self.core.clone());
        let server = tauri::async_runtime::spawn(async move {
            if let Ok(listener) = tokio::net::TcpListener::from_std(listener) {
                let _ = axum::serve(listener, router).await;
            }
        });
        let (signal, signals) = channel();
        let (core, link) = (self.core.clone(), self.link.clone());
        let cancelled = Arc::new(AtomicBool::new(false));
        let (note, stopping) = (self.note.clone(), cancelled.clone());
        let thread = std::thread::spawn(move || {
            supervise(core, link, port, local, note.clone(), stopping, signals);
            let _ = std::fs::remove_file(note);
        });
        *running = Some(Running {
            signal,
            thread: Some(thread),
            server,
            cancelled,
        });
        Ok(())
    }

    fn stop(&self) {
        let stopped = lock(&self.running).take();
        self.core.advertise(None);
        self.core.stop_work();
        if let Some(mut stopped) = stopped {
            stopped.cancelled.store(true, Ordering::Release);
            let _ = stopped.signal.send(Signal::Stop);
            if let Some(thread) = stopped.thread.take() {
                let _ = thread.join();
            }
            stopped.server.abort();
        }
        set_link(
            &self.core,
            &self.link,
            Link {
                state: "disabled",
                ..Link::default()
            },
        );
    }

    fn retry(&self) {
        if let Some(running) = lock(&self.running).as_ref() {
            let _ = running.signal.send(Signal::Retry);
        }
    }

    fn release_awake(&self, app: &AppHandle) {
        self.awake.fetch_add(1, Ordering::AcqRel);
        *lock(&self.awake_until) = None;
        if let Some(state) = app.try_state::<crate::keep_awake::KeepAwakeState>() {
            let _ = state.apply(KEEP_AWAKE, false);
        }
    }
}

fn managed(app: &AppHandle) -> Result<State<'_, Mobile>, String> {
    app.try_state::<Mobile>()
        .ok_or_else(|| "Mobile access is unavailable on this computer.".to_string())
}

fn workspace(window: &Window) -> Result<(), String> {
    if crate::window::is_workspace_window(window.label()) {
        Ok(())
    } else {
        Err("Mobile access is managed from a VibeGrid window.".into())
    }
}

fn status(mobile: &Mobile) -> Result<Value, String> {
    let core = &mobile.core;
    core.tick();
    let host = lock(&core.db).host()?;
    let link = lock(&mobile.link).clone();
    let site = core.site();
    let labels: BTreeMap<String, String> = core
        .devices()?
        .into_iter()
        .map(|(device, _)| (device.id, device.label))
        .collect();
    let devices: Vec<Value> = core
        .devices()?
        .into_iter()
        .map(|(device, grants)| {
            json!({
                "id": device.id, "label": device.label, "created": device.created,
                "seen": device.seen, "grants": grants,
            })
        })
        .collect();
    let (invite_open, pending) = {
        let pairing = core.pairing();
        let pending = pairing
            .pending
            .as_ref()
            .filter(|entry| entry.state == super::auth::PendingState::Pending)
            .map(|entry| {
                json!({
                    "id": entry.id, "label": entry.label, "words": entry.words,
                    "expiresAt": entry.expires,
                })
            });
        (pairing.invite_open(now_ms()), pending)
    };
    let projects: BTreeMap<String, String> = core
        .projects_known()
        .into_iter()
        .map(|path| (site.sealer.id("project", &path), path))
        .collect();
    let audit: Vec<Value> = core
        .history(None, 100)
        .into_iter()
        .map(|entry| {
            json!({
                "at": entry.at,
                "device": labels.get(&entry.device).cloned().unwrap_or_else(|| "Removed phone".into()),
                "project": projects.get(&entry.project),
                "operation": entry.operation,
                "result": entry.result,
            })
        })
        .collect();
    Ok(json!({
        "enabled": host.enabled,
        "port": host.port,
        "ports": serve::PORTS,
        "state": link.state,
        "problem": link.problem,
        "origin": link.origin,
        "hostName": site.name,
        "inviteOpen": invite_open,
        "pending": pending,
        "devices": devices,
        "leases": lock(&core.shells).leases(now_ms()),
        "previews": lock(&core.previews).list(|_| true),
        "confirmations": core.confirmations(),
        "signals": core.signals(),
        "audit": audit,
        "keepAwakeUntil": *lock(&mobile.awake_until),
    }))
}

#[tauri::command]
pub async fn mobile_status(app: AppHandle, window: Window) -> Result<Value, String> {
    workspace(&window)?;
    status(&*managed(&app)?)
}

#[tauri::command]
pub async fn mobile_enable(
    app: AppHandle,
    window: Window,
    enabled: bool,
    port: u16,
) -> Result<(), String> {
    workspace(&window)?;
    if !serve::PORTS.contains(&port) {
        return Err("Choose port 443, 8443 or 10000.".into());
    }
    let mobile = managed(&app)?;
    lock(&mobile.core.db).set_host(enabled, port, None)?;
    mobile.stop();
    if enabled {
        mobile.start(port)
    } else {
        mobile.release_awake(&app);
        Ok(())
    }
}

#[tauri::command]
pub async fn mobile_retry(app: AppHandle, window: Window) -> Result<(), String> {
    workspace(&window)?;
    managed(&app)?.retry();
    Ok(())
}

#[tauri::command]
pub async fn mobile_accept_origin(
    app: AppHandle,
    window: Window,
    origin: String,
) -> Result<(), String> {
    workspace(&window)?;
    let mobile = managed(&app)?;
    let expected = lock(&mobile.link)
        .problem
        .as_ref()
        .filter(|problem| problem.code == "origin_changed")
        .and_then(|problem| problem.detail.clone());
    if expected.as_deref() != Some(origin.as_str()) {
        return Err("The computer name changed again. Check it once more.".into());
    }
    {
        let db = lock(&mobile.core.db);
        let host = db.host()?;
        db.set_host(host.enabled, host.port, Some(&origin))?;
    }
    mobile.retry();
    Ok(())
}

#[tauri::command]
pub fn mobile_invite(mobile: State<'_, Mobile>, window: Window) -> Result<InviteView, String> {
    workspace(&window)?;
    mobile.core.invite()
}

#[tauri::command]
pub fn mobile_cancel_invite(mobile: State<'_, Mobile>, window: Window) -> Result<(), String> {
    workspace(&window)?;
    mobile.core.pairing().cancel_invite();
    mobile.core.notify_desktop();
    Ok(())
}

#[tauri::command]
pub fn mobile_answer_pairing(
    mobile: State<'_, Mobile>,
    window: Window,
    id: String,
    grants: Option<Grants>,
) -> Result<(), String> {
    workspace(&window)?;
    mobile.core.answer_pairing(&id, grants)
}

#[tauri::command]
pub fn mobile_set_grants(
    mobile: State<'_, Mobile>,
    window: Window,
    device: String,
    grants: Grants,
) -> Result<(), String> {
    workspace(&window)?;
    mobile.core.set_grants(&device, &grants)
}

#[tauri::command]
pub fn mobile_rename_device(
    mobile: State<'_, Mobile>,
    window: Window,
    device: String,
    label: String,
) -> Result<(), String> {
    workspace(&window)?;
    lock(&mobile.core.db).rename_device(&device, &super::auth::clean_label(&label))?;
    mobile.core.notify_desktop();
    Ok(())
}

#[tauri::command]
pub fn mobile_revoke(
    mobile: State<'_, Mobile>,
    window: Window,
    device: String,
) -> Result<bool, String> {
    workspace(&window)?;
    mobile.core.revoke(&device)
}

#[tauri::command]
pub fn mobile_forget_all(mobile: State<'_, Mobile>, window: Window) -> Result<(), String> {
    workspace(&window)?;
    mobile.core.forget_everything()?;
    mobile.retry();
    Ok(())
}

#[tauri::command]
pub fn mobile_grant_shell(
    mobile: State<'_, Mobile>,
    window: Window,
    device: String,
    project: String,
) -> Result<Lease, String> {
    workspace(&window)?;
    mobile.core.grant_shell(&device, &project)
}

#[tauri::command]
pub fn mobile_close_shell(
    mobile: State<'_, Mobile>,
    window: Window,
    lease: String,
) -> Result<bool, String> {
    workspace(&window)?;
    let closed = lock(&mobile.core.shells).close_where(|entry| entry.id == lease);
    mobile.core.notify_desktop();
    Ok(closed)
}

#[tauri::command]
pub fn mobile_approve_preview(
    app: AppHandle,
    mobile: State<'_, Mobile>,
    window: Window,
    pane: String,
    project: String,
) -> Result<Approved, String> {
    workspace(&window)?;
    if !mobile.core.projects_known().contains(&project) {
        return Err("That project is not open.".into());
    }
    let url = Panes(app).url(&pane).ok_or("That preview is not open.")?;
    let approved = lock(&mobile.core.previews).approve(&project, &pane, &url)?;
    mobile.core.invalidate(&project, None, &approved.id);
    mobile.core.notify_desktop();
    Ok(approved)
}

#[tauri::command]
pub fn mobile_preview_panes(app: AppHandle, window: Window) -> Result<Vec<Value>, String> {
    workspace(&window)?;
    let panes = app
        .state::<crate::browser::BrowserHost>()
        .with(|registry| registry.all().cloned().collect::<Vec<_>>())?;
    let live = Panes(app);
    Ok(panes
        .into_iter()
        .filter_map(|pane| {
            let origin = super::preview::local_origin(&live.url(&pane.id)?)?;
            Some(json!({"id": pane.id, "origin": origin, "sessionId": pane.session_id}))
        })
        .collect())
}

#[tauri::command]
pub fn mobile_login_item(app: AppHandle) -> Result<bool, String> {
    crate::crew_reliability::login_item(&app)
}

#[tauri::command]
pub fn mobile_set_login_item(
    app: AppHandle,
    window: Window,
    enabled: bool,
) -> Result<bool, String> {
    workspace(&window)?;
    crate::crew_reliability::set_login_item(&app, enabled)
}

#[tauri::command]
pub fn mobile_remove_preview(
    mobile: State<'_, Mobile>,
    window: Window,
    id: String,
) -> Result<(), String> {
    workspace(&window)?;
    lock(&mobile.core.previews).remove(&id);
    mobile.core.notify_desktop();
    Ok(())
}

#[tauri::command]
pub fn mobile_confirm(
    mobile: State<'_, Mobile>,
    window: Window,
    id: String,
    allowed: bool,
) -> Result<bool, String> {
    workspace(&window)?;
    Ok(mobile.core.answer_confirmation(&id, allowed))
}

#[tauri::command]
pub fn mobile_keep_awake(app: AppHandle, window: Window, minutes: u64) -> Result<(), String> {
    workspace(&window)?;
    let mobile = managed(&app)?;
    mobile.release_awake(&app);
    if minutes == 0 {
        mobile.core.notify_desktop();
        return Ok(());
    }
    let minutes = minutes.min(8 * 60);
    app.state::<crate::keep_awake::KeepAwakeState>()
        .apply(KEEP_AWAKE, true)?;
    let generation = mobile.awake.load(Ordering::Acquire);
    *lock(&mobile.awake_until) = Some(now_ms() + (minutes * 60_000) as i64);
    mobile.core.notify_desktop();
    let timer = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(minutes * 60)).await;
        let mobile = timer.state::<Mobile>();
        if mobile.awake.load(Ordering::Acquire) == generation {
            mobile.release_awake(&timer);
            mobile.core.notify_desktop();
        }
    });
    Ok(())
}

#[tauri::command]
pub fn mobile_owner_register(mobile: State<'_, Mobile>, window: Window) -> Result<u64, String> {
    if !crate::window::is_workspace_window(window.label()) {
        return Err("Only a VibeGrid window can answer a phone.".into());
    }
    Ok(mobile.core.register(window.label()))
}

#[tauri::command]
pub async fn mobile_owner_publish(
    app: AppHandle,
    window: Window,
    generation: u64,
    snapshot: Snapshot,
) -> Result<bool, String> {
    Ok(managed(&app)?
        .core
        .publish(window.label(), generation, snapshot))
}

#[tauri::command]
pub fn mobile_owner_reply(
    mobile: State<'_, Mobile>,
    window: Window,
    id: String,
    generation: u64,
    reply: Value,
) -> bool {
    mobile
        .core
        .owners
        .reply(window.label(), generation, &id, reply)
}
