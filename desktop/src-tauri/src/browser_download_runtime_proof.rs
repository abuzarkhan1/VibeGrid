use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::Path;
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Listener, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::browser::download::{self, DownloadEvent, DownloadHost, DownloadPhase};
use crate::browser::{BrowserHost, webviews::BrowserWebviews};
use crate::browser::{popup, webmcp};

const PANE: &str = "download-runtime-proof-pane";
const SESSION: &str = "download-runtime-proof-session";
const TIMEOUT: Duration = Duration::from_secs(15);
const FILE_BODY: &str = "proof,ok\n";

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Report {
    request_observed: bool,
    save_dialog_automated: bool,
    retry_request_observed: bool,
    started_observed: bool,
    completed_observed: bool,
    completion_path_present: bool,
    file_content_verified: bool,
    cancellation_observed: bool,
    changed_source_retry_refused: bool,
    guard_request_count: usize,
    guard_event_count: usize,
    error: Option<String>,
}

impl Report {
    fn passed(&self) -> bool {
        self.request_observed
            && self.save_dialog_automated
            && self.retry_request_observed
            && self.started_observed
            && self.completed_observed
            && self.completion_path_present
            && self.file_content_verified
            && self.cancellation_observed
            && self.changed_source_retry_refused
            && self.error.is_none()
    }
}

struct Server {
    origin: String,
    filename: String,
    requests: Arc<Mutex<Vec<String>>>,
}

impl Server {
    fn start() -> Result<Self, String> {
        let listener = TcpListener::bind("127.0.0.1:0").map_err(|error| error.to_string())?;
        let port = listener
            .local_addr()
            .map_err(|error| error.to_string())?
            .port();
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|error| error.to_string())?
            .as_nanos();
        let filename = format!("vibegrid-download-proof-{}-{nonce}.csv", std::process::id());
        let requests = Arc::new(Mutex::new(Vec::new()));
        let log = requests.clone();
        let response_filename = filename.clone();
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
                let path = target.split('?').next().unwrap_or(target).to_string();
                if let Ok(mut log) = log.lock() {
                    log.push(path.clone());
                }
                let (content_type, body) = match path.as_str() {
                    "/download" => (
                        "text/html; charset=utf-8",
                        format!(
                            "<!doctype html><title>Download proof</title><a id='download' href='/export.csv?proof={nonce}' download='{response_filename}'>Export</a><a id='cancel' href='/cancel.csv?proof={nonce}' download='{response_filename}'>Cancel</a>"
                        ),
                    ),
                    "/export.csv" | "/cancel.csv" => ("text/csv", FILE_BODY.to_string()),
                    _ => (
                        "text/html; charset=utf-8",
                        "<!doctype html><title>Other</title>".to_string(),
                    ),
                };
                let disposition = if path == "/export.csv" || path == "/cancel.csv" {
                    format!("Content-Disposition: attachment; filename=\"{response_filename}\"\r\n")
                } else {
                    String::new()
                };
                let response = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\n{disposition}Content-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                stream.write_all(response.as_bytes()).ok();
            }
        });
        Ok(Self {
            origin: format!("http://127.0.0.1:{port}"),
            filename,
            requests,
        })
    }

    fn url(&self, path: &str) -> String {
        format!("{}{path}", self.origin)
    }

    fn count(&self, path: &str) -> usize {
        self.requests
            .lock()
            .map(|requests| requests.iter().filter(|seen| seen.as_str() == path).count())
            .unwrap_or(0)
    }
}

async fn wait_for_page(app: &AppHandle, url: &str) -> Result<(), String> {
    let deadline = Instant::now() + TIMEOUT;
    loop {
        if app
            .state::<BrowserWebviews>()
            .current_url(PANE)
            .is_ok_and(|current| current == url)
        {
            if let Ok(value) = app.state::<BrowserWebviews>().eval_json(
                PANE,
                "JSON.stringify({ href: location.href, ready: document.readyState })",
                Duration::from_secs(1),
            ) {
                if value.get("href").and_then(Value::as_str) == Some(url)
                    && matches!(
                        value.get("ready").and_then(Value::as_str),
                        Some("complete" | "interactive")
                    )
                {
                    return Ok(());
                }
            }
        }
        if Instant::now() >= deadline {
            return Err("The download proof page did not finish loading.".into());
        }
        tokio::time::sleep(Duration::from_millis(40)).await;
    }
}

async fn wait_for_download(
    events: &Arc<Mutex<Vec<DownloadEvent>>>,
    predicate: impl Fn(&DownloadEvent) -> bool,
) -> Result<DownloadEvent, String> {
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
            return Err("Timed out waiting for a native download event.".into());
        }
        tokio::time::sleep(Duration::from_millis(40)).await;
    }
}

fn approve_on_main(app: &AppHandle, request_id: &str, pane: &str) -> Result<(), String> {
    let (sender, receiver) = mpsc::channel::<Result<(), String>>();
    let dialog_app = app.clone();
    let dialog_id = request_id.to_string();
    let dialog_pane = pane.to_string();
    app.run_on_main_thread(move || {
        let result =
            dialog_app
                .state::<DownloadHost>()
                .approve(&dialog_app, &dialog_id, &dialog_pane);
        let _ = sender.send(result);
    })
    .map_err(|error| error.to_string())?;
    receiver
        .recv_timeout(Duration::from_secs(2))
        .map_err(|_| "The save dialog did not open.".to_string())?
}

fn automate_save_dialog() -> Result<(), String> {
    let executable = std::env::current_exe().map_err(|error| error.to_string())?;
    let process = executable
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or("The proof process has no name.")?;
    let script = format!(
        r#"tell application "System Events"
  if not (exists process "{process}") then error "proof process not found"
  tell process "{process}"
    set frontmost to true
    set deadline to (current date) + 12
    repeat
      try
        if exists sheet 1 of window 1 then exit repeat
      end try
      if (count of windows) > 1 then exit repeat
      if (current date) > deadline then error "save dialog not found"
      delay 0.1
    end repeat
    keystroke return
  end tell
end tell"#
    );
    let output = std::process::Command::new("osascript")
        .args(["-e", &script])
        .output()
        .map_err(|error| error.to_string())?;
    if output.status.success() {
        Ok(())
    } else {
        Err(String::from_utf8_lossy(&output.stderr).trim().to_string())
    }
}

async fn exercise(
    app: AppHandle,
    server: Server,
    events: Arc<Mutex<Vec<DownloadEvent>>>,
) -> Report {
    let mut report = Report::default();
    let result = async {
        let download_page = server.url("/download");
        app.state::<BrowserWebviews>()
            .navigate(PANE, &download_page)?;
        wait_for_page(&app, &download_page).await?;
        app.state::<BrowserWebviews>()
            .eval(PANE, "document.getElementById('download').click()")?;
        let requested = wait_for_download(&events, |event| {
            event.pane == PANE
                && event.phase == DownloadPhase::Requested
                && event.url.contains("/export.csv")
        })
        .await?;
        report.request_observed = true;
        let before_retry = server.count("/export.csv");
        approve_on_main(&app, &requested.request_id, PANE)?;
        automate_save_dialog()?;
        report.save_dialog_automated = true;
        let started = wait_for_download(&events, |event| {
            event.request_id == requested.request_id && event.phase == DownloadPhase::Started
        })
        .await?;
        report.started_observed = true;
        if started.destination.is_none() {
            return Err("The started download had no selected destination.".into());
        }
        let completed = wait_for_download(&events, |event| {
            event.request_id == requested.request_id && event.phase == DownloadPhase::Completed
        })
        .await?;
        report.completed_observed = true;
        report.retry_request_observed = server.count("/export.csv") > before_retry;
        let destination = completed
            .destination
            .as_deref()
            .ok_or("The completed download had no destination.")?;
        report.completion_path_present = Path::new(destination).is_file();
        report.file_content_verified = std::fs::read(destination)
            .map(|bytes| bytes == FILE_BODY.as_bytes())
            .unwrap_or(false);
        if Path::new(destination)
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name == server.filename)
        {
            let _ = std::fs::remove_file(destination);
        }

        app.state::<BrowserWebviews>()
            .navigate(PANE, &download_page)?;
        wait_for_page(&app, &download_page).await?;
        app.state::<BrowserWebviews>()
            .eval(PANE, "document.getElementById('cancel').click()")?;
        let cancelled = wait_for_download(&events, |event| {
            event.pane == PANE
                && event.phase == DownloadPhase::Requested
                && event.url.contains("/cancel.csv")
        })
        .await?;
        app.state::<DownloadHost>()
            .cancel(&app, &cancelled.request_id, PANE);
        wait_for_download(&events, |event| {
            event.request_id == cancelled.request_id && event.phase == DownloadPhase::Dismissed
        })
        .await?;
        report.cancellation_observed = true;

        let other = server.url("/other");
        app.state::<BrowserWebviews>().navigate(PANE, &other)?;
        wait_for_page(&app, &other).await?;
        let before_guard = server.count("/export.csv");
        let events_before_guard = events.lock().map(|events| events.len()).unwrap_or(0);
        app.state::<BrowserWebviews>().eval(
            PANE,
            &download::retry_script(&download_page, &completed.url),
        )?;
        tokio::time::sleep(Duration::from_millis(600)).await;
        report.guard_request_count = server.count("/export.csv");
        report.guard_event_count = events.lock().map(|events| events.len()).unwrap_or(0);
        report.changed_source_retry_refused = report.guard_request_count == before_guard
            && report.guard_event_count == events_before_guard;
        Ok::<(), String>(())
    }
    .await;
    if let Err(error) = result {
        report.error = Some(error);
    }
    if let Ok(events) = events.lock() {
        for event in events
            .iter()
            .filter(|event| event.phase == DownloadPhase::Started)
            .filter_map(|event| event.destination.as_deref())
        {
            if Path::new(event)
                .file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.starts_with("vibegrid-download-proof-"))
            {
                let _ = std::fs::remove_file(event);
            }
        }
    }
    report
}

pub fn run(context: tauri::Context) -> Result<Value, String> {
    let server = Server::start()?;
    let opener = server.url("/download");
    let events = Arc::new(Mutex::new(Vec::<DownloadEvent>::new()));
    let event_log = events.clone();
    let (sender, receiver) = mpsc::channel::<Report>();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(move |app| {
            app.manage(BrowserHost::default());
            app.manage(BrowserWebviews::default());
            app.manage(DownloadHost::default());
            app.manage(popup::PopupHost::default());
            app.manage(webmcp::WebMcpHost::default());
            crate::browser_vault::commands::init(app.handle())?;
            app.listen(download::EVENT, move |event| {
                if let Ok(payload) = serde_json::from_str::<DownloadEvent>(event.payload()) {
                    if let Ok(mut events) = event_log.lock() {
                        events.push(payload);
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
            .title("VibeGrid download runtime proof")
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
            "Browser download runtime proof failed with exit code {code}: {value}"
        ));
    }
    Ok(value)
}
