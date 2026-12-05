//! A live WebKit proof for the browser vault's runtime boundary.
//!
//! Unit tests cover the scripts and the host state machine, but only a real
//! WKWebView can prove that the injected capture script reaches a registered
//! handler with the authoritative origin, that the fill script lands in the
//! page's inputs, and that a cookie written to the pane's data store rides the
//! next request. This module builds that webview, serves a loopback login page
//! and an echo page, and reports what actually happened. Run it with
//! `npm run native:proof`.

use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2::{class, msg_send, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{NSApplication, NSBackingStoreType, NSWindow, NSWindowStyleMask};
use objc2_foundation::{
    NSDate, NSDefaultRunLoopMode, NSError, NSHTTPCookie, NSMutableDictionary, NSPoint, NSRect,
    NSRunLoop, NSSize, NSString, NSURLRequest, NSURL, NSUUID,
};
use objc2_web_kit::{
    WKUserScript, WKUserScriptInjectionTime, WKWebView, WKWebViewConfiguration, WKWebsiteDataStore,
};
use serde::Serialize;
use vibegrid_app_core::browser_vault::cookies::{self, Cookie, PropertyValue, SameSite};

use crate::browser::capture::{self, CaptureSink};

const PROBE_STORE: [u8; 16] = *b"vibegrid-proof!!";
const PROBE_USERNAME: &str = "probe-user";
const PROBE_PASSWORD: &str = "probe-secret-4f2a";
const FILL_USERNAME: &str = "probe-fill-user";
const FILL_PASSWORD: &str = "probe-fill-secret-5b3c";
const PROBE_COOKIE: &str = "vibegrid_probe";
const PROBE_COOKIE_VALUE: &str = "probe-cookie-9d1e";
const PAGE_TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Clone)]
struct Recording {
    origin: String,
    username: String,
    password: String,
}

#[derive(Clone, Default)]
struct RecordingSink {
    capture: Arc<Mutex<Option<Recording>>>,
}

impl CaptureSink for RecordingSink {
    fn captured(&self, origin: &str, username: &str, password: &str) {
        let mut slot = self.capture.lock().unwrap();
        if slot.is_none() {
            *slot = Some(Recording {
                origin: origin.to_string(),
                username: username.to_string(),
                password: password.to_string(),
            });
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub webview_loaded: bool,
    pub capture_fired: bool,
    pub capture_origin_matches_page: bool,
    pub capture_username_matches: bool,
    pub capture_password_matches: bool,
    pub fill_returned_ok: bool,
    pub fill_username_matches: bool,
    pub fill_password_matches: bool,
    pub fill_did_not_submit: bool,
    pub cookie_built: bool,
    pub cookie_stored: bool,
    pub echo_requests_seen: usize,
    pub cookie_in_request: bool,
}

impl Report {
    pub fn passed(&self) -> bool {
        self.webview_loaded
            && self.capture_fired
            && self.capture_origin_matches_page
            && self.capture_username_matches
            && self.capture_password_matches
            && self.fill_returned_ok
            && self.fill_username_matches
            && self.fill_password_matches
            && self.fill_did_not_submit
            && self.cookie_built
            && self.cookie_stored
            && self.cookie_in_request
    }
}

struct Server {
    port: u16,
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
                let Ok(mut stream) = stream else {
                    continue;
                };
                let mut raw = Vec::new();
                let mut buffer = [0u8; 4096];
                loop {
                    match stream.read(&mut buffer) {
                        Ok(0) => break,
                        Ok(read) => {
                            raw.extend_from_slice(&buffer[..read]);
                            if raw.windows(4).any(|window| window == b"\r\n\r\n") {
                                break;
                            }
                        }
                        Err(_) => break,
                    }
                }
                let text = String::from_utf8_lossy(&raw).to_string();
                let mut lines = text.split("\r\n");
                let request_line = lines.next().unwrap_or_default();
                let path = request_line
                    .split_whitespace()
                    .nth(1)
                    .unwrap_or_default()
                    .to_string();
                if path.is_empty() {
                    continue;
                }
                let mut cookie = String::new();
                for line in lines {
                    if let Some(value) = line
                        .strip_prefix("Cookie: ")
                        .or_else(|| line.strip_prefix("cookie: "))
                    {
                        cookie = value.to_string();
                    }
                }
                log.lock().unwrap().push((path.clone(), cookie.clone()));
                let body = match path.as_str() {
                    "/login" => LOGIN_PAGE.to_string(),
                    "/echo" => format!(
                        "<!doctype html><html><body><pre id=\"cookie\">{}</pre></body></html>",
                        escape(&cookie)
                    ),
                    "/submitted" => {
                        "<!doctype html><html><body>submitted</body></html>".to_string()
                    }
                    _ => "<!doctype html><html><body>missing</body></html>".to_string(),
                };
                let status = if path == "/login" || path == "/echo" || path == "/submitted" {
                    "200 OK"
                } else {
                    "404 Not Found"
                };
                let response = format!(
                    "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(response.as_bytes());
                let _ = stream.flush();
                let _ = stream.shutdown(std::net::Shutdown::Both);
            }
        });
        Ok(Self { port, requests })
    }

    fn url(&self, path: &str) -> String {
        format!("http://127.0.0.1:{}{path}", self.port)
    }

    fn count(&self, path: &str) -> usize {
        self.requests
            .lock()
            .unwrap()
            .iter()
            .filter(|(seen, _)| seen == path)
            .count()
    }

    fn cookie_seen(&self, path: &str, name: &str) -> bool {
        self.requests
            .lock()
            .unwrap()
            .iter()
            .filter(|(seen, _)| seen == path)
            .any(|(_, cookie)| cookie.contains(&format!("{name}={PROBE_COOKIE_VALUE}")))
    }
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

const LOGIN_PAGE: &str = r#"<!doctype html>
<html><head><meta charset="utf-8"><title>Probe login</title></head>
<body>
<form id="signin" action="/submitted" method="post" onsubmit="return false">
  <label>Email <input name="email" autocomplete="username"></label>
  <label>Password <input name="secret" type="password" autocomplete="current-password"></label>
  <button type="submit">Sign in</button>
</form>
</body></html>"#;

fn pump(run_loop: &NSRunLoop, seconds: f64) {
    let mode = unsafe { NSDefaultRunLoopMode };
    run_loop.runMode_beforeDate(mode, &NSDate::dateWithTimeIntervalSinceNow(seconds));
}

fn eval(webview: &WKWebView, script: &str, timeout: Duration) -> Result<String, String> {
    let slot: Arc<Mutex<Option<Result<String, String>>>> = Arc::new(Mutex::new(None));
    let write = slot.clone();
    let block: RcBlock<dyn Fn(*mut AnyObject, *mut NSError)> =
        RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
            let outcome = if !error.is_null() {
                Err("The page evaluation failed.".to_string())
            } else if value.is_null() {
                Ok("null".to_string())
            } else {
                let object = unsafe { &*value };
                Ok(object
                    .downcast_ref::<NSString>()
                    .map(|text| text.to_string())
                    .unwrap_or_else(|| "null".to_string()))
            };
            *write.lock().unwrap() = Some(outcome);
        });
    unsafe {
        webview.evaluateJavaScript_completionHandler(&NSString::from_str(script), Some(&block))
    };
    let run_loop = NSRunLoop::currentRunLoop();
    let deadline = Instant::now() + timeout;
    loop {
        if let Some(outcome) = slot.lock().unwrap().take() {
            return outcome;
        }
        if Instant::now() >= deadline {
            return Err("The page did not answer in time.".to_string());
        }
        pump(&run_loop, 0.03);
    }
}

fn navigate(webview: &WKWebView, url: &str, timeout: Duration) -> Result<(), String> {
    let ns_url = NSURL::URLWithString(&NSString::from_str(url))
        .ok_or_else(|| "The probe URL is invalid.".to_string())?;
    let request = NSURLRequest::requestWithURL(&ns_url);
    let _ = unsafe { webview.loadRequest(&request) };
    let run_loop = NSRunLoop::currentRunLoop();
    let deadline = Instant::now() + timeout;
    loop {
        if let Ok(state) = eval(
            webview,
            "JSON.stringify({ href: String(location.href), ready: document.readyState })",
            Duration::from_secs(2),
        ) {
            if let Ok(value) = serde_json::from_str::<serde_json::Value>(&state) {
                if value["href"] == url && value["ready"] == "complete" {
                    return Ok(());
                }
            }
        }
        if Instant::now() >= deadline {
            return Err(format!("The probe page did not load: {url}"));
        }
        pump(&run_loop, 0.05);
    }
}

fn set_cookie(
    store: &WKWebsiteDataStore,
    run_loop: &NSRunLoop,
    timeout: Duration,
    name: &str,
) -> (bool, bool) {
    let cookie = Cookie {
        name: name.to_string(),
        value: PROBE_COOKIE_VALUE.to_string(),
        domain: "127.0.0.1".to_string(),
        path: "/".to_string(),
        secure: false,
        http_only: true,
        same_site: SameSite::Lax,
        expires_unix: Some(vibegrid_app_core::time::now_ms() as i64 / 1000 + 3600),
    };
    let dictionary: Retained<NSMutableDictionary> = NSMutableDictionary::new();
    for (key, value) in cookies::properties(&cookie) {
        let key = NSString::from_str(key);
        match value {
            PropertyValue::Text(text) => {
                let text = NSString::from_str(&text);
                let _: () = unsafe { msg_send![&dictionary, setObject: &*text, forKey: &*key] };
            }
            PropertyValue::Date(seconds) => {
                let date = NSDate::dateWithTimeIntervalSince1970(seconds);
                let _: () = unsafe { msg_send![&dictionary, setObject: &*date, forKey: &*key] };
            }
        }
    }
    let cookie: Option<Retained<NSHTTPCookie>> =
        unsafe { msg_send![class!(NSHTTPCookie), cookieWithProperties: &*dictionary] };
    let Some(cookie) = cookie else {
        return (false, false);
    };
    let done = Arc::new(Mutex::new(false));
    let flag = done.clone();
    let completion = RcBlock::new(move || {
        *flag.lock().unwrap() = true;
    });
    let http_store = unsafe { store.httpCookieStore() };
    unsafe { http_store.setCookie_completionHandler(&cookie, Some(&completion)) };
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if *done.lock().unwrap() {
            return (true, true);
        }
        pump(run_loop, 0.03);
    }
    (true, false)
}

/// Drive a real WKWebView through capture, fill and cookie phases. Must run on
/// the main thread.
pub fn run() -> Result<Report, String> {
    let mtm = MainThreadMarker::new()
        .ok_or_else(|| "The runtime proof must run on the main thread.".to_string())?;
    let app = NSApplication::sharedApplication(mtm);
    let _ = &app;
    let server = Server::start()?;

    let window = unsafe {
        NSWindow::initWithContentRect_styleMask_backing_defer(
            NSWindow::alloc(mtm),
            NSRect::new(NSPoint::new(40.0, 40.0), NSSize::new(720.0, 560.0)),
            NSWindowStyleMask::Borderless,
            NSBackingStoreType::Buffered,
            false,
        )
    };
    unsafe { window.setReleasedWhenClosed(false) };
    window.setAlphaValue(0.0);

    let configuration = unsafe { WKWebViewConfiguration::new(mtm) };
    let store = unsafe {
        WKWebsiteDataStore::dataStoreForIdentifier(&NSUUID::from_bytes(PROBE_STORE), mtm)
    };
    unsafe { configuration.setWebsiteDataStore(&store) };
    let controller = unsafe { configuration.userContentController() };

    let capture_script = vibegrid_app_core::browser_vault::capture::script(
        "window.webkit.messageHandlers.vaultCapture.postMessage(payload)",
    );
    let user_script = unsafe {
        WKUserScript::initWithSource_injectionTime_forMainFrameOnly(
            WKUserScript::alloc(mtm),
            &NSString::from_str(&capture_script),
            WKUserScriptInjectionTime::AtDocumentStart,
            true,
        )
    };
    unsafe { controller.addUserScript(&user_script) };

    let sink = RecordingSink::default();
    capture::register_on_controller(&controller, Box::new(sink.clone()));

    let frame = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(720.0, 560.0));
    let webview = unsafe {
        WKWebView::initWithFrame_configuration(WKWebView::alloc(mtm), frame, &configuration)
    };
    window.setContentView(Some(&webview));
    window.orderFrontRegardless();

    let run_loop = NSRunLoop::currentRunLoop();
    let login_url = server.url("/login");
    navigate(&webview, &login_url, PAGE_TIMEOUT)?;
    let webview_loaded = unsafe { webview.URL() }.is_some();

    let dispatch_submit = format!(
        r#"(() => {{
  const form = document.getElementById("signin");
  form.querySelector('input[name="email"]').value = "{PROBE_USERNAME}";
  form.querySelector('input[type="password"]').value = "{PROBE_PASSWORD}";
  form.dispatchEvent(new Event("submit", {{ bubbles: true, cancelable: true }}));
  return "dispatched";
}})()"#
    );
    let _ = eval(&webview, &dispatch_submit, PAGE_TIMEOUT);
    let capture = {
        let deadline = Instant::now() + PAGE_TIMEOUT;
        loop {
            if let Some(capture) = sink.capture.lock().unwrap().clone() {
                break Some(capture);
            }
            if Instant::now() >= deadline {
                break None;
            }
            pump(&run_loop, 0.03);
        }
    };

    let clear = r#"(() => {
  document.querySelector('input[name="email"]').value = "";
  document.querySelector('input[type="password"]').value = "";
  return "cleared";
})()"#;
    let _ = eval(&webview, clear, PAGE_TIMEOUT);
    let submitted_before = server.count("/submitted");

    let fill_origin = vibegrid_app_core::browser_vault::store::normalize_origin(&login_url)?;
    let fill_script =
        vibegrid_app_core::browser_vault::fill::script(&fill_origin, FILL_USERNAME, FILL_PASSWORD);
    let fill_returned = eval(&webview, &fill_script, PAGE_TIMEOUT)?;
    let fill_returned_ok = serde_json::from_str::<serde_json::Value>(&fill_returned)
        .map(|value| value["filledUsername"] == true && value["filledPassword"] == true)
        .unwrap_or(false);
    let read_back = eval(
        &webview,
        r#"JSON.stringify({
  u: document.querySelector('input[name="email"]').value,
  p: document.querySelector('input[type="password"]').value
})"#,
        PAGE_TIMEOUT,
    )?;
    let values: serde_json::Value =
        serde_json::from_str(&read_back).unwrap_or(serde_json::Value::Null);
    let fill_username_matches = values["u"] == FILL_USERNAME;
    let fill_password_matches = values["p"] == FILL_PASSWORD;
    let fill_did_not_submit = server.count("/submitted") == submitted_before;

    // The probe store outlives the process, so a stale cookie from an earlier
    // run must not satisfy this run's echo check.
    let probe_cookie = format!(
        "{PROBE_COOKIE}_{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|elapsed| elapsed.as_millis())
            .unwrap_or(0)
    );
    let (cookie_built, cookie_stored) = set_cookie(&store, &run_loop, PAGE_TIMEOUT, &probe_cookie);
    let echo_url = server.url("/echo");
    let _ = navigate(&webview, &echo_url, PAGE_TIMEOUT);
    let cookie_in_request = server.cookie_seen("/echo", &probe_cookie);

    let (capture_fired, capture_origin, capture_username, capture_password) = capture
        .map(|capture| (true, capture.origin, capture.username, capture.password))
        .unwrap_or((false, String::new(), String::new(), String::new()));

    Ok(Report {
        webview_loaded,
        capture_fired,
        capture_origin_matches_page: capture_origin == login_url,
        capture_username_matches: capture_username == PROBE_USERNAME,
        capture_password_matches: capture_password == PROBE_PASSWORD,
        fill_returned_ok,
        fill_username_matches,
        fill_password_matches,
        fill_did_not_submit,
        cookie_built,
        cookie_stored,
        echo_requests_seen: server.count("/echo"),
        cookie_in_request,
    })
}
