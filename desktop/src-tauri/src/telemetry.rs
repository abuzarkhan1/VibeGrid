pub(crate) mod consent;
use std::io::Read;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::Manager;
use url::Url;

static UNCLEAN_EXIT: AtomicBool = AtomicBool::new(false);
const RUN_MARKER_PREFIX: &str = "telemetry-running-v1-";
const MAX_BATCH_BYTES: usize = 64 * 1024;
const MAX_RESPONSE_BYTES: u64 = 256 * 1024;

#[cfg(unix)]
fn process_alive(pid: u32) -> bool {
    if pid == 0 || pid > i32::MAX as u32 {
        return true;
    }
    // EXTERNAL(POSIX): kill(pid, 0) probes process existence without sending a signal and fails
    // with EPERM rather than ESRCH when the process exists under another user.
    let result = unsafe { libc::kill(pid as libc::pid_t, 0) };
    result == 0 || std::io::Error::last_os_error().raw_os_error() != Some(libc::ESRCH)
}

#[cfg(windows)]
fn process_alive(pid: u32) -> bool {
    pid == std::process::id()
}

#[cfg(not(any(unix, windows)))]
fn process_alive(_pid: u32) -> bool {
    true
}

fn consume_stale_markers(directory: &Path, alive: impl Fn(u32) -> bool) -> bool {
    let Ok(entries) = std::fs::read_dir(directory) else {
        return false;
    };
    let mut found = false;
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        let Some(pid) = name
            .strip_prefix(RUN_MARKER_PREFIX)
            .and_then(|s| s.parse::<u32>().ok())
        else {
            continue;
        };
        if pid == 0 || alive(pid) {
            continue;
        }
        if entry.file_type().is_ok_and(|kind| kind.is_file())
            && std::fs::remove_file(entry.path()).is_ok()
        {
            found = true;
        }
    }
    found
}

pub fn mark_process_start(app: &tauri::AppHandle) {
    let Ok(directory) = app.path().app_data_dir() else {
        return;
    };
    if std::fs::create_dir_all(&directory).is_err() {
        return;
    }
    UNCLEAN_EXIT.store(
        consume_stale_markers(&directory, process_alive),
        Ordering::Relaxed,
    );
    let marker = directory.join(format!("{RUN_MARKER_PREFIX}{}", std::process::id()));
    let _ = std::fs::write(marker, b"1");
}

pub fn mark_process_clean_exit(app: &tauri::AppHandle) {
    if let Ok(directory) = app.path().app_data_dir() {
        let _ = std::fs::remove_file(
            directory.join(format!("{RUN_MARKER_PREFIX}{}", std::process::id())),
        );
    }
}

#[tauri::command]
pub fn telemetry_take_unclean_exit() -> bool {
    UNCLEAN_EXIT.swap(false, Ordering::Relaxed)
}

fn valid_endpoint(value: &str, allow_local_http: bool) -> bool {
    let Ok(url) = Url::parse(value) else {
        return false;
    };
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "::1"));
    url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
        && (url.scheme() == "https" || (allow_local_http && local && url.scheme() == "http"))
}

pub(crate) fn endpoint() -> Option<&'static str> {
    let value = option_env!("VIBEGRID_TELEMETRY_URL").filter(|v| !v.is_empty())?;
    valid_endpoint(value, cfg!(debug_assertions)).then_some(value)
}

pub(crate) fn collector_url(analytics: &str, path: &str) -> Result<String, String> {
    let mut url = Url::parse(analytics).map_err(|_| "Analytics is unavailable in this build")?;
    if url.cannot_be_a_base() || !matches!(url.scheme(), "https" | "http") {
        return Err("Analytics is unavailable in this build".into());
    }
    url.set_path(path);
    url.set_query(None);
    url.set_fragment(None);
    Ok(url.into())
}

#[tauri::command]
pub fn telemetry_available() -> bool {
    endpoint().is_some()
}

#[tauri::command]
pub async fn telemetry_send(payload: String) -> Result<String, String> {
    deliver_json(payload, false).await
}

#[tauri::command]
pub async fn telemetry_delete(payload: String) -> Result<String, String> {
    deliver_json(payload, true).await
}

pub(crate) async fn deliver_json(payload: String, delete: bool) -> Result<String, String> {
    let endpoint = endpoint().ok_or("Analytics is unavailable in this build")?;
    if payload.len() > MAX_BATCH_BYTES || !is_json_object(&payload) {
        return Err("Invalid analytics batch".into());
    }
    tauri::async_runtime::spawn_blocking(move || deliver_to(endpoint, &payload, delete))
        .await
        .map_err(|_| "NETWORK: analytics delivery task failed".to_string())?
}

fn is_json_object(payload: &str) -> bool {
    matches!(
        serde_json::from_str::<serde_json::Value>(payload),
        Ok(serde_json::Value::Object(_))
    )
}

fn deliver_to(url: &str, payload: &str, delete: bool) -> Result<String, String> {
    let agent = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout(Duration::from_secs(8))
        .build();
    let request = if delete {
        agent.delete(url)
    } else {
        agent.post(url)
    };
    let response = request
        .set("Content-Type", "application/json")
        .send_string(payload);
    match response {
        Ok(response) if (200..300).contains(&response.status()) => {
            let mut body = Vec::new();
            response
                .into_reader()
                .take(MAX_RESPONSE_BYTES + 1)
                .read_to_end(&mut body)
                .map_err(|_| "NETWORK: could not read analytics response".to_string())?;
            if body.len() as u64 > MAX_RESPONSE_BYTES {
                return Err("NETWORK: analytics response too large".into());
            }
            let text = String::from_utf8_lossy(&body).trim().to_string();
            Ok(if text.is_empty() { "{}".into() } else { text })
        }
        Ok(response) => Err(format!("HTTP {}", response.status())),
        Err(ureq::Error::Status(code, _)) => Err(format!("HTTP {code}")),
        Err(ureq::Error::Transport(error)) => Err(format!("NETWORK: {error}")),
    }
}

pub fn install_panic_marker(app: &tauri::AppHandle) {
    let Ok(directory) = app.path().app_data_dir() else {
        return;
    };
    let marker = directory.join("last-native-panic");
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let _ = std::fs::create_dir_all(&directory);
        let _ = std::fs::write(&marker, b"1");
        previous(info);
    }));
}

#[tauri::command]
pub fn telemetry_take_native_panic(app: tauri::AppHandle) -> bool {
    let Ok(directory) = app.path().app_data_dir() else {
        return false;
    };
    let marker = directory.join("last-native-panic");
    match std::fs::remove_file(marker) {
        Ok(()) => true,
        Err(_) => false,
    }
}

#[cfg(test)]
mod tests {
    use super::{collector_url, consume_stale_markers, deliver_to, valid_endpoint};
    use std::io::{Read, Write};

    fn serve_once(status: u16, body: &str) -> (String, std::thread::JoinHandle<()>) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let body = body.to_owned();
        let handle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = Vec::new();
            let mut chunk = [0u8; 4096];
            loop {
                let n = stream.read(&mut chunk).unwrap_or(0);
                if n == 0 {
                    break;
                }
                buf.extend_from_slice(&chunk[..n]);
                if let Some(header_end) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                    let headers = String::from_utf8_lossy(&buf[..header_end]).into_owned();
                    let len = headers
                        .lines()
                        .find_map(|line| {
                            let (k, v) = line.split_once(':')?;
                            k.eq_ignore_ascii_case("content-length")
                                .then(|| v.trim().parse::<usize>().ok())?
                        })
                        .unwrap_or(0);
                    if buf.len() >= header_end + 4 + len {
                        break;
                    }
                }
            }
            let text = format!(
                "HTTP/1.1 {status} Test\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            stream.write_all(text.as_bytes()).unwrap();
        });
        (format!("http://{address}/api/telemetry"), handle)
    }

    #[test]
    fn endpoint_is_https_or_debug_loopback_only() {
        assert!(valid_endpoint("https://example.com/api/telemetry", false));
        assert!(!valid_endpoint("http://example.com/api/telemetry", true));
        assert!(!valid_endpoint("http://localhost.evil/api/telemetry", true));
        assert!(!valid_endpoint(
            "http://127.0.0.1:3100/api/telemetry",
            false
        ));
        assert!(valid_endpoint("http://127.0.0.1:3100/api/telemetry", true));
        assert!(!valid_endpoint("https://name:secret@example.com/api", true));
        assert!(!valid_endpoint("https://example.com/api?secret=1", true));
    }

    #[test]
    fn collector_url_replaces_path_instead_of_concatenating() {
        assert_eq!(
            collector_url("https://example.com/api/telemetry", "/api/consent").unwrap(),
            "https://example.com/api/consent"
        );
        assert!(collector_url("mailto:owner@example.com", "/api/consent").is_err());
    }

    #[test]
    fn deliver_to_returns_body_on_2xx_and_http_status_on_errors() {
        let (url, server) = serve_once(200, r#"{"accepted":2,"rejectedEventIds":["x"]}"#);
        let body = deliver_to(&url, r#"{"events":[]}"#, false).unwrap();
        assert!(body.contains(r#""accepted":2"#));
        server.join().unwrap();

        for status in [400, 401, 413, 429, 500, 503] {
            let (url, server) = serve_once(status, r#"{"error":"nope"}"#);
            assert_eq!(
                deliver_to(&url, r#"{"events":[]}"#, false).unwrap_err(),
                format!("HTTP {status}")
            );
            server.join().unwrap();
        }
    }

    #[test]
    fn deliver_to_does_not_treat_redirects_as_success() {
        let (url, server) = serve_once(307, "");
        assert_eq!(
            deliver_to(&url, r#"{"events":[]}"#, true).unwrap_err(),
            "HTTP 307"
        );
        server.join().unwrap();

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        assert!(deliver_to(
            &format!("http://127.0.0.1:{port}/api/telemetry"),
            "{}",
            false
        )
        .unwrap_err()
        .starts_with("NETWORK:"));
    }

    #[test]
    fn stale_markers_ignore_live_processes_and_unrelated_files() {
        let dir = std::env::temp_dir().join(format!(
            "vibegrid-marker-test-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("telemetry-running-v1-123"), b"1").unwrap();
        std::fs::write(dir.join("telemetry-running-v1-456"), b"1").unwrap();
        std::fs::write(dir.join("unrelated"), b"1").unwrap();
        assert!(consume_stale_markers(&dir, |pid| pid == 456));
        assert!(!dir.join("telemetry-running-v1-123").exists());
        assert!(dir.join("telemetry-running-v1-456").exists());
        assert!(dir.join("unrelated").exists());
        assert!(!consume_stale_markers(&dir, |_| true));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
