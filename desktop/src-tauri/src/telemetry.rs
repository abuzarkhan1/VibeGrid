//! Transport for explicitly enabled, metadata-only analytics. The endpoint is
//! fixed at build time so web content cannot select an arbitrary destination.
pub(crate) mod consent;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::Manager;
use url::Url;

static UNCLEAN_EXIT: AtomicBool = AtomicBool::new(false);
const RUN_MARKER_PREFIX: &str = "telemetry-running-v1-";

#[cfg(unix)]
fn process_alive(pid: u32) -> bool {
    if pid == 0 || pid > i32::MAX as u32 {
        return true;
    }
    // Signal zero probes existence only. Permission errors mean the process
    // exists but is not ours to inspect; conservatively leave its marker.
    let result = unsafe { libc::kill(pid as libc::pid_t, 0) };
    result == 0 || std::io::Error::last_os_error().raw_os_error() != Some(libc::ESRCH)
}

// Windows uses the single-instance plugin; a second instance does not reach setup.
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

/// Records only an unexpected previous process exit. It may also mean force
/// quit or power loss, so it must never be represented as a confirmed crash.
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
    let value = option_env!("VIBEGRID_TELEMETRY_URL")?;
    valid_endpoint(value, cfg!(debug_assertions)).then_some(value)
}

#[tauri::command]
pub fn telemetry_available() -> bool {
    endpoint().is_some()
}

#[tauri::command]
pub async fn telemetry_send(payload: String) -> Result<(), String> {
    deliver_json(payload, false).await
}

#[tauri::command]
pub async fn telemetry_delete(payload: String) -> Result<(), String> {
    deliver_json(payload, true).await
}

/// Shared, bounded JSON delivery used by analytics, crash reports and consent.
/// `delete` is true only for the data-deletion endpoint, never for normal sends.
pub(crate) async fn deliver_json(payload: String, delete: bool) -> Result<(), String> {
    let endpoint = endpoint().ok_or("Analytics is unavailable in this build")?;
    if payload.len() > 64 * 1024 || serde_json::from_str::<serde_json::Value>(&payload).is_err() {
        return Err("Invalid analytics batch".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let agent = ureq::AgentBuilder::new()
            .redirects(0)
            .timeout(Duration::from_secs(8))
            .build();
        let request = if delete {
            agent.delete(endpoint)
        } else {
            agent.post(endpoint)
        };
        request
            .set("Content-Type", "application/json")
            .send_string(&payload)
            .map(|_| ())
            .map_err(|_| "Analytics delivery failed".to_string())
    })
    .await
    .map_err(|_| "Analytics delivery failed".to_string())?
}

/// A local, content-free marker only; no panic message or stack is captured.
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
    use super::{consume_stale_markers, valid_endpoint};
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
