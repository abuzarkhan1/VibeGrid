use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::browser::{popup, webmcp};
use crate::browser::{webviews::BrowserWebviews, BrowserHost};

const SESSION: &str = "lifecycle-runtime-proof-session";
const ACTIVE: &str = "canvas-preview-lifecycle-active";
const RESIDENT_A: &str = "lifecycle-resident-a";
const RESIDENT_B: &str = "lifecycle-resident-b";
const EVICTABLE: &str = "lifecycle-evictable";
const PINNED: &str = "lifecycle-pinned";
const TOOL: &str = "lifecycle-tool";
const PANES: [&str; 6] = [ACTIVE, RESIDENT_A, RESIDENT_B, EVICTABLE, PINNED, TOOL];
const TIMEOUT: Duration = Duration::from_secs(15);
const STORAGE_KEY: &str = "vibegrid_lifecycle_proof";
const STORAGE_VALUE: &str = "shared-profile-preserved";

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Report {
    #[cfg(canvas_feature)]
    canvas_capture_layers: usize,
    active_tab_visible: bool,
    background_tabs_hidden: bool,
    hidden_tabs_still_resident: bool,
    authoritative_snapshot_observed: bool,
    evicted_view_destroyed: bool,
    restored_from_snapshot: bool,
    shared_profile_marker_preserved: bool,
    pinned_tab_resident: bool,
    tool_tab_resident: bool,
    pane_close_removed_residents: bool,
    error: Option<String>,
}

impl Report {
    fn passed(&self) -> bool {
        self.active_tab_visible
            && self.background_tabs_hidden
            && self.hidden_tabs_still_resident
            && self.authoritative_snapshot_observed
            && self.evicted_view_destroyed
            && self.restored_from_snapshot
            && self.shared_profile_marker_preserved
            && self.pinned_tab_resident
            && self.tool_tab_resident
            && self.pane_close_removed_residents
            && self.error.is_none()
    }
}

struct Server {
    origin: String,
    requests: Arc<Mutex<Vec<String>>>,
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
                let Some(target) = request
                    .lines()
                    .next()
                    .and_then(|line| line.split_whitespace().nth(1))
                else {
                    continue;
                };
                if let Ok(mut log) = log.lock() {
                    log.push(target.to_string());
                }
                let path = target.split('?').next().unwrap_or(target);
                let body = format!(
                    "<!doctype html><title>Lifecycle proof</title><h1 id='proof'>{path}</h1>"
                );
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

    fn url(&self, pane: &str) -> String {
        format!("{}/page?pane={pane}", self.origin)
    }

    fn saw(&self, target: &str) -> bool {
        self.requests
            .lock()
            .map(|requests| requests.iter().any(|seen| seen == target))
            .unwrap_or(false)
    }
}

fn rect() -> crate::browser::PaneRect {
    crate::browser::PaneRect {
        x: 0.0,
        y: 0.0,
        width: 800.0,
        height: 600.0,
    }
}

fn open_pane(app: &AppHandle, pane: &str, url: &str) -> Result<(), String> {
    app.state::<BrowserWebviews>()
        .open(app, pane, url, rect())?;
    app.state::<BrowserHost>()
        .with(|registry| registry.open(pane, Some(SESSION), url))
}

fn set_visible(app: &AppHandle, pane: &str, visible: bool) -> Result<(), String> {
    app.state::<BrowserWebviews>().set_visible(pane, visible)?;
    app.state::<BrowserHost>()
        .with(|registry| registry.set_visible(pane, visible))
}

fn close_pane(app: &AppHandle, pane: &str) -> Result<(), String> {
    app.state::<popup::PopupHost>().close_parent(pane);
    app.state::<crate::browser::download::DownloadHost>()
        .close_pane(app, pane);
    app.state::<BrowserWebviews>().close(pane);
    webmcp::remove(app, pane);
    app.state::<BrowserHost>()
        .with(|registry| registry.close(pane))?;
    Ok(())
}

async fn wait_for_page(app: &AppHandle, pane: &str, url: &str) -> Result<(), String> {
    let deadline = Instant::now() + TIMEOUT;
    loop {
        if app
            .state::<BrowserWebviews>()
            .current_url(pane)
            .is_ok_and(|current| current == url)
        {
            if let Ok(value) = app.state::<BrowserWebviews>().eval_json(
                pane,
                "JSON.stringify({ ready: document.readyState, path: document.querySelector('#proof')?.textContent })",
                Duration::from_secs(1),
            ) {
                if matches!(
                    value.get("ready").and_then(Value::as_str),
                    Some("complete" | "interactive")
                ) {
                    return Ok(());
                }
            }
        }
        if Instant::now() >= deadline {
            return Err(format!("Browser pane {pane} did not finish loading."));
        }
        tokio::time::sleep(Duration::from_millis(40)).await;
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

async fn exercise(app: AppHandle, server: Server) -> Report {
    let mut report = Report::default();
    let result = async {
        for pane in PANES {
            let url = server.url(pane);
            open_pane(&app, pane, &url)?;
            wait_for_page(&app, pane, &url).await?;
            set_visible(&app, pane, pane == ACTIVE)?;
        }
        #[cfg(canvas_feature)]
        {
            let capture = crate::canvas_bridge::canvas_capture_local(
                app.clone(), ACTIVE.into(), server.origin.clone(), true,
            )?;
            let markup = capture["html"].as_str().ok_or("No local app markup")?;
            if !markup.contains("/page") || capture["origin"] != server.origin {
                return Err("Canvas captured the wrong local page".to_string());
            }
            let preview = crate::canvas_bridge::canvas_preview_markup(markup.into(), None)?;
            report.canvas_capture_layers = preview["layers"]["nodes"].as_array().map_or(0, Vec::len);
            if report.canvas_capture_layers < 2 {
                return Err("Expected editable local app layers".to_string());
            }
            #[cfg(target_os = "macos")]
            if !capture["screenshot"].as_str().is_some_and(|png| png.starts_with("iVBOR")) {
                return Err("Native local preview screenshot missing".to_string());
            }
        }
        report.active_tab_visible = app.state::<BrowserWebviews>().is_visible(ACTIVE)?;
        report.background_tabs_hidden = [RESIDENT_A, RESIDENT_B, EVICTABLE, PINNED, TOOL]
            .into_iter()
            .map(|pane| app.state::<BrowserWebviews>().is_visible(pane))
            .collect::<Result<Vec<_>, _>>()?
            .into_iter()
            .all(|visible| !visible);
        report.hidden_tabs_still_resident = [RESIDENT_A, RESIDENT_B, EVICTABLE, PINNED, TOOL]
            .iter()
            .all(|pane| {
                app.state::<BrowserWebviews>()
                    .eval_json(
                        pane,
                        "JSON.stringify(document.readyState)",
                        Duration::from_secs(1),
                    )
                    .is_ok()
            });

        let journey = format!("{}/journey?step=2", server.origin);
        app.state::<BrowserWebviews>().eval(
            EVICTABLE,
            &format!(
                "history.pushState({{}}, '', '/journey?step=2'); localStorage.setItem('{STORAGE_KEY}', '{STORAGE_VALUE}');"
            ),
        )?;
        wait_until(
            || {
                app.state::<BrowserWebviews>()
                    .current_url(EVICTABLE)
                    .is_ok_and(|url| url == journey)
            },
            "The live webview URL did not follow the committed history entry.",
        )
        .await?;
        let snapshot = app.state::<BrowserWebviews>().snapshot_url(EVICTABLE)?;
        report.authoritative_snapshot_observed = snapshot == journey;

        close_pane(&app, EVICTABLE)?;
        report.evicted_view_destroyed = app.state::<BrowserWebviews>()
            .current_url(EVICTABLE)
            .is_err()
            && app
                .state::<BrowserHost>()
                .with(|registry| registry.pane(EVICTABLE).is_none())?;

        open_pane(&app, EVICTABLE, &snapshot)?;
        wait_for_page(&app, EVICTABLE, &snapshot).await?;
        set_visible(&app, EVICTABLE, false)?;
        let restored = app.state::<BrowserWebviews>().eval_json(
            EVICTABLE,
            &format!(
                "JSON.stringify({{ path: document.querySelector('#proof')?.textContent, marker: localStorage.getItem('{STORAGE_KEY}') }})"
            ),
            Duration::from_secs(1),
        )?;
        report.restored_from_snapshot = restored.get("path").and_then(Value::as_str) == Some("/journey")
            && server.saw("/journey?step=2");
        report.shared_profile_marker_preserved =
            restored.get("marker").and_then(Value::as_str) == Some(STORAGE_VALUE);
        report.pinned_tab_resident = app.state::<BrowserWebviews>()
            .eval_json(
                PINNED,
                "JSON.stringify(document.readyState)",
                Duration::from_secs(1),
            )
            .is_ok();
        report.tool_tab_resident = app.state::<BrowserWebviews>()
            .eval_json(
                TOOL,
                "JSON.stringify(document.readyState)",
                Duration::from_secs(1),
            )
            .is_ok();

        for pane in PANES {
            close_pane(&app, pane)?;
        }
        report.pane_close_removed_residents = PANES.iter().all(|pane| {
            app.state::<BrowserWebviews>().current_url(pane).is_err()
                && app
                    .state::<BrowserHost>()
                    .with(|registry| registry.pane(pane).is_none())
                    .unwrap_or(false)
        });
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
    let (sender, receiver) = mpsc::channel::<Report>();
    let app = tauri::Builder::default()
        .setup(move |app| {
            app.manage(BrowserHost::default());
            app.manage(BrowserWebviews::default());
            app.manage(crate::browser::download::DownloadHost::default());
            app.manage(popup::PopupHost::default());
            app.manage(webmcp::WebMcpHost::default());
            crate::browser_vault::commands::init(app.handle())?;
            let main = WebviewWindowBuilder::new(
                app.handle(),
                crate::browser::webviews::MAIN_WINDOW,
                WebviewUrl::External(
                    "about:blank"
                        .parse::<tauri::Url>()
                        .map_err(|error| error.to_string())?,
                ),
            )
            .title("VibeGrid browser lifecycle runtime proof")
            .inner_size(800.0, 600.0)
            .visible(true)
            .build()?;
            let _ = main.show();
            let proof_app = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let report = exercise(proof_app.clone(), server).await;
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
            "Browser lifecycle runtime proof failed with exit code {code}: {value}"
        ));
    }
    Ok(value)
}
