use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Listener, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::browser::{BrowserHost, webviews::BrowserWebviews};
use crate::browser::{popup, webmcp};

const PANE: &str = "runtime-proof-pane";
const SESSION: &str = "runtime-proof-session";
const TIMEOUT: Duration = Duration::from_secs(12);
const COOKIE: &str = "vibegrid_popup_probe=1";

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Report {
    native_child_created: bool,
    popup_id: Option<String>,
    cross_origin_navigation_observed: bool,
    shared_profile_cookie_observed: bool,
    same_origin_return_observed: bool,
    nested_popup_denied: bool,
    local_scheme_denied: bool,
    parent_close_removed_child: bool,
    error: Option<String>,
}

impl Report {
    fn passed(&self) -> bool {
        self.error.is_none()
            && self.native_child_created
            && self.cross_origin_navigation_observed
            && self.shared_profile_cookie_observed
            && self.same_origin_return_observed
            && self.nested_popup_denied
            && self.local_scheme_denied
            && self.parent_close_removed_child
    }
}

struct Server {
    origin: String,
    requests: Arc<Mutex<Vec<(String, String)>>>,
}

impl Server {
    fn start() -> Result<Self, String> {
        let listener = TcpListener::bind("127.0.0.1:0").map_err(|error| error.to_string())?;
        let port = listener
            .local_addr()
            .map_err(|error| error.to_string())?
            .port();
        let requests = Arc::new(Mutex::new(Vec::new()));
        let log = requests.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { continue };
                stream.set_read_timeout(Some(Duration::from_secs(2))).ok();
                let mut bytes = Vec::new();
                let mut buffer = [0_u8; 2048];
                let request = loop {
                    let Ok(count) = stream.read(&mut buffer) else {
                        break String::new();
                    };
                    if count == 0 {
                        break String::new();
                    }
                    bytes.extend_from_slice(&buffer[..count]);
                    if bytes.windows(4).any(|window| window == b"\r\n\r\n") {
                        break String::from_utf8_lossy(&bytes).into_owned();
                    }
                    if bytes.len() > 16_384 {
                        break String::new();
                    }
                };
                let mut lines = request.lines();
                let target = lines.next().and_then(|line| line.split_whitespace().nth(1));
                let Some(target) = target else { continue };
                let path = target.split('?').next().unwrap_or(target).to_string();
                let cookie = lines
                    .find_map(|line| {
                        line.strip_prefix("Cookie:")
                            .or_else(|| line.strip_prefix("cookie:"))
                    })
                    .unwrap_or_default()
                    .trim()
                    .to_string();
                if let Ok(mut log) = log.lock() {
                    log.push((path.clone(), cookie));
                }
                let body = match path.as_str() {
                    "/opener" => {
                        "<!doctype html><title>Popup proof</title><button id='open'>Open sign in</button><script>document.cookie='vibegrid_popup_probe=1; Path=/; SameSite=Lax';</script>"
                    }
                    "/consent" => "<!doctype html><title>Consent</title><h1>Consent</h1>",
                    "/callback" => "<!doctype html><title>Returned</title><h1>Returned</h1>",
                    _ => "<!doctype html><title>Not found</title>",
                };
                let response = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                stream.write_all(response.as_bytes()).ok();
            }
        });
        Ok(Self {
            origin: format!("http://127.0.0.1:{port}"),
            requests,
        })
    }

    fn url(&self, path: &str) -> String {
        format!("{}{path}", self.origin)
    }

    fn cross_origin_url(&self, path: &str) -> String {
        self.url(path).replacen("127.0.0.1", "localhost", 1)
    }

    fn saw_cookie(&self, path: &str) -> bool {
        self.requests
            .lock()
            .map(|requests| {
                requests
                    .iter()
                    .any(|(seen, cookie)| seen == path && cookie.contains(COOKIE))
            })
            .unwrap_or(false)
    }
}

#[derive(Clone)]
struct SeenPopup {
    popup: String,
    url: Option<String>,
    phase: String,
}

fn popup_window(app: &AppHandle, id: &str) -> Result<WebviewWindow, String> {
    app.get_webview_window(&format!("browser-popup-{id}"))
        .ok_or_else(|| "The native child window is not registered with Tauri.".to_string())
}

async fn wait_for_popup(
    events: &Arc<Mutex<Vec<SeenPopup>>>,
    predicate: impl Fn(&SeenPopup) -> bool,
) -> Result<SeenPopup, String> {
    let deadline = Instant::now() + TIMEOUT;
    loop {
        if let Some(event) = events
            .lock()
            .ok()
            .and_then(|events| events.iter().find(|event| predicate(event)).cloned())
        {
            return Ok(event);
        }
        if Instant::now() >= deadline {
            return Err("Timed out waiting for a native popup event.".to_string());
        }
        tokio::time::sleep(Duration::from_millis(40)).await;
    }
}

async fn wait_for_page(app: &AppHandle) -> Result<(), String> {
    let deadline = Instant::now() + TIMEOUT;
    loop {
        if let Ok(value) = app.state::<BrowserWebviews>().eval_json(
            PANE,
            "JSON.stringify(document.readyState)",
            Duration::from_secs(1),
        ) {
            if value.as_str() == Some("complete") || value.as_str() == Some("interactive") {
                return Ok(());
            }
        }
        if Instant::now() >= deadline {
            return Err("The opener pane did not finish loading.".to_string());
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

async fn wait_until(mut predicate: impl FnMut() -> bool, message: &str) -> Result<(), String> {
    let deadline = Instant::now() + TIMEOUT;
    loop {
        if predicate() {
            return Ok(());
        }
        if Instant::now() >= deadline {
            return Err(message.to_string());
        }
        tokio::time::sleep(Duration::from_millis(40)).await;
    }
}

async fn exercise(app: AppHandle, server: Server, events: Arc<Mutex<Vec<SeenPopup>>>) -> Report {
    let mut report = Report::default();
    let result = async {
        wait_for_page(&app).await?;
        let opened = app.state::<BrowserWebviews>().eval_json(
            PANE,
            "JSON.stringify({ opened: !!window.open('about:blank') })",
            Duration::from_secs(2),
        )?;
        if opened.get("opened").and_then(Value::as_bool) != Some(true) {
            return Err("window.open did not return a child handle.".to_string());
        }
        let event = wait_for_popup(&events, |event| event.phase == "opened").await?;
        report.native_child_created = true;
        report.popup_id = Some(event.popup.clone());
        let window = popup_window(&app, &event.popup)?;

        window
            .navigate(
                server
                    .url("/consent")
                    .parse::<tauri::Url>()
                    .map_err(|error| error.to_string())?,
            )
            .map_err(|error| error.to_string())?;
        wait_for_popup(&events, |event| {
            event.popup == report.popup_id.as_deref().unwrap_or_default()
                && event.phase == "returned"
                && event
                    .url
                    .as_deref()
                    .is_some_and(|url| url.contains("/consent"))
        })
        .await?;
        report.shared_profile_cookie_observed = server.saw_cookie("/consent");

        window
            .navigate(
                server
                    .cross_origin_url("/consent")
                    .parse::<tauri::Url>()
                    .map_err(|error| error.to_string())?,
            )
            .map_err(|error| error.to_string())?;
        wait_for_popup(&events, |event| {
            event.popup == report.popup_id.as_deref().unwrap_or_default()
                && event.phase == "navigated"
                && event
                    .url
                    .as_deref()
                    .is_some_and(|url| url.starts_with("http://localhost:"))
        })
        .await?;
        report.cross_origin_navigation_observed = true;

        window
            .navigate(
                server
                    .url("/callback")
                    .parse::<tauri::Url>()
                    .map_err(|error| error.to_string())?,
            )
            .map_err(|error| error.to_string())?;
        wait_for_popup(&events, |event| {
            event.popup == report.popup_id.as_deref().unwrap_or_default()
                && event.phase == "returned"
                && event
                    .url
                    .as_deref()
                    .is_some_and(|url| url.contains("/callback"))
        })
        .await?;
        report.same_origin_return_observed = true;

        let before_nested = app.webview_windows().len();
        window
            .eval("window.open('about:blank')")
            .map_err(|error| error.to_string())?;
        tokio::time::sleep(Duration::from_millis(500)).await;
        report.nested_popup_denied = app.webview_windows().len() == before_nested;

        let before_local = window.url().map_err(|error| error.to_string())?;
        let _ = window.eval("location.href='file:///etc/passwd'");
        tokio::time::sleep(Duration::from_millis(500)).await;
        let after_local = window.url().map_err(|error| error.to_string())?;
        report.local_scheme_denied =
            before_local == after_local && after_local.as_str().starts_with(&server.origin);

        app.state::<popup::PopupHost>().close_parent(PANE);
        wait_until(
            || {
                app.get_webview_window(&format!(
                    "browser-popup-{}",
                    report.popup_id.as_deref().unwrap_or_default()
                ))
                .is_none()
            },
            "The child window survived its parent pane closing.",
        )
        .await?;
        wait_for_popup(&events, |event| {
            event.popup == report.popup_id.as_deref().unwrap_or_default() && event.phase == "closed"
        })
        .await?;
        report.parent_close_removed_child = true;
        Ok::<(), String>(())
    }
    .await;
    if let Err(error) = result {
        report.error = Some(error);
    }
    report
}

pub fn run(context: tauri::Context) -> Result<Value, String> {
    let server = Server::start()?;
    let opener = server.url("/opener");
    let events = Arc::new(Mutex::new(Vec::<SeenPopup>::new()));
    let event_log = events.clone();
    let (sender, receiver) = mpsc::channel::<Report>();

    let app = tauri::Builder::default()
        .setup(move |app| {
            app.manage(BrowserHost::default());
            app.manage(BrowserWebviews::default());
            app.manage(crate::browser::download::DownloadHost::default());
            app.manage(popup::PopupHost::default());
            app.manage(webmcp::WebMcpHost::default());
            crate::browser_vault::commands::init(app.handle())?;
            app.listen(popup::EVENT, move |event| {
                if let Ok(payload) = serde_json::from_str::<Value>(event.payload()) {
                    let seen = SeenPopup {
                        popup: payload
                            .get("popup")
                            .and_then(Value::as_str)
                            .unwrap_or_default()
                            .to_string(),
                        url: payload
                            .get("url")
                            .and_then(Value::as_str)
                            .map(str::to_string),
                        phase: payload
                            .get("phase")
                            .and_then(Value::as_str)
                            .unwrap_or_default()
                            .to_string(),
                    };
                    if let Ok(mut events) = event_log.lock() {
                        events.push(seen);
                    }
                }
            });
            let main = WebviewWindowBuilder::new(
                app.handle(),
                crate::browser::webviews::MAIN_WINDOW,
                WebviewUrl::External(
                    "about:blank"
                        .parse::<tauri::Url>()
                        .map_err(|error| error.to_string())?,
                ),
            )
            .title("VibeGrid browser runtime proof")
            .inner_size(800.0, 600.0)
            .visible(true)
            .build()?;
            let _ = main.show();
            let handle = app.handle().clone();
            handle.state::<BrowserWebviews>().open(
                &handle,
                PANE,
                &opener,
                crate::browser::PaneRect {
                    x: 0.0,
                    y: 0.0,
                    width: 800.0,
                    height: 600.0,
                },
            )?;
            handle.state::<BrowserHost>().with(|registry| {
                registry.open(PANE, Some(SESSION), &opener);
            })?;
            let proof_app = handle.clone();
            let proof_events = events.clone();
            tauri::async_runtime::spawn(async move {
                let report = exercise(proof_app.clone(), server, proof_events).await;
                let code = i32::from(!report.passed());
                let _ = sender.send(report);
                proof_app.exit(code);
            });
            Ok(())
        })
        .build(context)
        .map_err(|error| error.to_string())?;
    let code = app.run_return(|_, _| {});
    let report = receiver
        .recv_timeout(Duration::from_secs(2))
        .map_err(|_| "The runtime proof exited without a report.")?;
    let value = serde_json::to_value(report).map_err(|error| error.to_string())?;
    if code != 0 {
        return Err(format!(
            "Browser popup runtime proof failed with exit code {code}: {value}"
        ));
    }
    Ok(value)
}
