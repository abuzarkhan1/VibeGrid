use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::webview::DownloadEvent as NativeDownloadEvent;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
use url::Url;

use super::policy;

pub const EVENT: &str = "vibegrid://browser-download";
const MAX_REQUESTS: usize = 8;
pub(crate) const REQUEST_LIFETIME: Duration = Duration::from_secs(300);
pub(crate) const APPROVAL_LIFETIME: Duration = Duration::from_secs(30);
const ACTIVE_LIFETIME: Duration = Duration::from_secs(600);

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DownloadPhase {
    Requested,
    Started,
    Completed,
    Failed,
    Dismissed,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadEvent {
    pub request_id: String,
    pub pane: String,
    pub url: String,
    pub source_url: String,
    pub filename: String,
    pub destination: Option<String>,
    pub phase: DownloadPhase,
    pub error: Option<String>,
}

enum RequestStatus {
    Pending,
    Choosing,
    Approved {
        destination: PathBuf,
        expires_at: Instant,
    },
    Started {
        destination: PathBuf,
        started_at: Instant,
    },
}

struct DownloadRequest {
    pane: String,
    url: String,
    source_url: String,
    filename: String,
    created_at: Instant,
    status: RequestStatus,
}

impl DownloadRequest {
    fn event(&self, id: &str, phase: DownloadPhase, error: Option<String>) -> DownloadEvent {
        let destination = match &self.status {
            RequestStatus::Approved { destination, .. }
            | RequestStatus::Started { destination, .. } => Some(destination.display().to_string()),
            _ => None,
        };
        DownloadEvent {
            request_id: id.to_string(),
            pane: self.pane.clone(),
            url: self.url.clone(),
            source_url: self.source_url.clone(),
            filename: self.filename.clone(),
            destination,
            phase,
            error,
        }
    }
}

#[derive(Default)]
struct DownloadState {
    requests: HashMap<String, DownloadRequest>,
}

pub(crate) struct StartedDownload {
    pub destination: PathBuf,
    pub event: DownloadEvent,
}

struct RetryTarget {
    source_url: String,
    url: String,
}

impl DownloadState {
    fn request(
        &mut self,
        id: &str,
        pane: &str,
        raw_url: &str,
        source_url: &str,
        filename: &str,
        now: Instant,
    ) -> Option<DownloadEvent> {
        let url = download_allowed(source_url, raw_url).ok()?;
        if self.requests.len() >= MAX_REQUESTS
            || self
                .requests
                .values()
                .any(|request| request.pane == pane && request.url == url)
        {
            return None;
        }
        let request = DownloadRequest {
            pane: pane.to_string(),
            url,
            source_url: source_url.to_string(),
            filename: sanitize_filename(filename),
            created_at: now,
            status: RequestStatus::Pending,
        };
        let event = request.event(id, DownloadPhase::Requested, None);
        self.requests.insert(id.to_string(), request);
        Some(event)
    }

    fn begin_choice(
        &mut self,
        id: &str,
        pane: &str,
        now: Instant,
    ) -> Result<DownloadEvent, String> {
        let request = self
            .requests
            .get_mut(id)
            .filter(|request| request.pane == pane)
            .ok_or("That download request is no longer available.")?;
        if !matches!(request.status, RequestStatus::Pending)
            || now.duration_since(request.created_at) >= REQUEST_LIFETIME
        {
            return Err("That download request is no longer available.".into());
        }
        request.status = RequestStatus::Choosing;
        Ok(request.event(id, DownloadPhase::Requested, None))
    }

    fn choose(
        &mut self,
        id: &str,
        pane: &str,
        destination: &Path,
        now: Instant,
    ) -> Result<RetryTarget, String> {
        let destination = validate_destination(destination)?;
        let request = self
            .requests
            .get_mut(id)
            .filter(|request| request.pane == pane)
            .ok_or("That download request is no longer available.")?;
        if !matches!(request.status, RequestStatus::Choosing)
            || now.duration_since(request.created_at) >= REQUEST_LIFETIME
        {
            return Err("That download request is no longer available.".into());
        }
        let target = RetryTarget {
            source_url: request.source_url.clone(),
            url: request.url.clone(),
        };
        request.status = RequestStatus::Approved {
            destination,
            expires_at: now + APPROVAL_LIFETIME,
        };
        Ok(target)
    }

    fn consume(
        &mut self,
        pane: &str,
        url: &str,
        source_url: &str,
        now: Instant,
    ) -> Result<StartedDownload, String> {
        let (id, request) = self
            .requests
            .iter_mut()
            .find(|(_, request)| {
                request.pane == pane
                    && request.url == url
                    && matches!(
                        request.status,
                        RequestStatus::Approved { expires_at, .. } if now < expires_at
                    )
            })
            .ok_or("The approved download is no longer available.")?;
        if request.source_url != source_url {
            return Err("The page changed. Approve the download again.".into());
        }
        let RequestStatus::Approved { destination, .. } = &request.status else {
            unreachable!();
        };
        let started = StartedDownload {
            destination: destination.clone(),
            event: request.event(id, DownloadPhase::Started, None),
        };
        request.status = RequestStatus::Started {
            destination: started.destination.clone(),
            started_at: now,
        };
        Ok(started)
    }

    fn finish(
        &mut self,
        pane: &str,
        url: &str,
        path: Option<&Path>,
        success: bool,
    ) -> Option<DownloadEvent> {
        let (id, request) = self.requests.iter().find(|(_, request)| {
            request.pane == pane
                && request.url == url
                && matches!(request.status, RequestStatus::Started { .. })
        })?;
        let mut event = request.event(
            id,
            if success {
                DownloadPhase::Completed
            } else {
                DownloadPhase::Failed
            },
            (!success).then(|| "The browser could not finish the download.".to_string()),
        );
        if let Some(path) = path.filter(|path| !path.as_os_str().is_empty()) {
            event.destination = Some(path.display().to_string());
        }
        let owned_id = id.clone();
        self.requests.remove(&owned_id);
        Some(event)
    }

    fn cancel(&mut self, id: &str, pane: &str) -> Option<DownloadEvent> {
        let request = self
            .requests
            .get(id)
            .filter(|request| request.pane == pane)
            .filter(|request| !matches!(request.status, RequestStatus::Started { .. }))?;
        let event = request.event(id, DownloadPhase::Dismissed, None);
        self.requests.remove(id);
        Some(event)
    }

    fn fail(&mut self, id: &str, pane: &str, error: String) -> Option<DownloadEvent> {
        let request = self
            .requests
            .get(id)
            .filter(|request| request.pane == pane)?;
        let event = request.event(id, DownloadPhase::Failed, Some(error));
        self.requests.remove(id);
        Some(event)
    }

    fn expire(&mut self, id: &str, now: Instant) -> Option<DownloadEvent> {
        let request = self.requests.get(id)?;
        let (phase, expired) = match &request.status {
            RequestStatus::Pending | RequestStatus::Choosing => (
                DownloadPhase::Dismissed,
                now.duration_since(request.created_at) >= REQUEST_LIFETIME,
            ),
            RequestStatus::Approved { expires_at, .. } => {
                (DownloadPhase::Failed, now >= *expires_at)
            }
            RequestStatus::Started { started_at, .. } => (
                DownloadPhase::Failed,
                now.duration_since(*started_at) >= ACTIVE_LIFETIME,
            ),
        };
        if !expired {
            return None;
        }
        let event = request.event(
            id,
            phase,
            (phase == DownloadPhase::Failed)
                .then(|| "The download did not finish before its approval expired.".to_string()),
        );
        self.requests.remove(id);
        Some(event)
    }

    fn expire_all(&mut self, now: Instant) -> Vec<DownloadEvent> {
        let ids: Vec<String> = self.requests.keys().cloned().collect();
        ids.into_iter()
            .filter_map(|id| self.expire(&id, now))
            .collect()
    }

    fn close_pane(&mut self, pane: &str) -> Vec<DownloadEvent> {
        let ids: Vec<String> = self
            .requests
            .iter()
            .filter(|(_, request)| request.pane == pane)
            .map(|(id, _)| id.clone())
            .collect();
        ids.into_iter()
            .filter_map(|id| {
                let request = self.requests.get(&id)?;
                let event = request.event(&id, DownloadPhase::Dismissed, None);
                self.requests.remove(&id);
                Some(event)
            })
            .collect()
    }

    fn close_all(&mut self) -> Vec<DownloadEvent> {
        let ids: Vec<String> = self.requests.keys().cloned().collect();
        ids.into_iter()
            .filter_map(|id| {
                let request = self.requests.get(&id)?;
                let event = request.event(&id, DownloadPhase::Dismissed, None);
                self.requests.remove(&id);
                Some(event)
            })
            .collect()
    }
}

#[derive(Default)]
pub struct DownloadHost {
    inner: Mutex<DownloadState>,
    next: AtomicU64,
}

impl DownloadHost {
    fn lock(&self) -> Result<std::sync::MutexGuard<'_, DownloadState>, String> {
        self.inner
            .lock()
            .map_err(|_| "Download state unavailable".into())
    }

    fn emit(&self, app: &AppHandle, event: DownloadEvent) {
        let _ = app.emit(EVENT, event);
    }

    fn emit_all(&self, app: &AppHandle, events: Vec<DownloadEvent>) {
        for event in events {
            self.emit(app, event);
        }
    }

    fn schedule_expiry(app: &AppHandle, id: String, delay: Duration) {
        let timer_app = app.clone();
        let timer_id = id;
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(delay).await;
            if let Some(host) = timer_app.try_state::<DownloadHost>() {
                host.expire(&timer_app, &timer_id, Instant::now());
            }
        });
    }

    fn expire(&self, app: &AppHandle, id: &str, now: Instant) {
        let event = self.lock().ok().and_then(|mut state| state.expire(id, now));
        if let Some(event) = event {
            self.emit(app, event);
        }
    }

    pub fn native_event(
        &self,
        app: &AppHandle,
        pane: &str,
        event: NativeDownloadEvent<'_>,
    ) -> bool {
        match event {
            NativeDownloadEvent::Requested { url, destination } => {
                let source_url = super::current_url(app, pane).unwrap_or_default();
                let now = Instant::now();
                let started = self
                    .lock()
                    .ok()
                    .and_then(|mut state| state.consume(pane, url.as_str(), &source_url, now).ok());
                if let Some(started) = started {
                    *destination = started.destination;
                    Self::schedule_expiry(app, started.event.request_id.clone(), ACTIVE_LIFETIME);
                    self.emit(app, started.event);
                    return true;
                }
                let filename = destination
                    .file_name()
                    .map(|name| name.to_string_lossy().into_owned())
                    .unwrap_or_else(|| "download".to_string());
                let expired = self
                    .lock()
                    .ok()
                    .map(|mut state| state.expire_all(now))
                    .unwrap_or_default();
                self.emit_all(app, expired);
                let id = format!("download-{}", self.next.fetch_add(1, Ordering::Relaxed));
                let requested = self.lock().ok().and_then(|mut state| {
                    state.request(&id, pane, url.as_str(), &source_url, &filename, now)
                });
                if let Some(event) = requested {
                    self.emit(app, event);
                    Self::schedule_expiry(app, id, REQUEST_LIFETIME);
                }
                false
            }
            NativeDownloadEvent::Finished { url, path, success } => {
                let completed = self.lock().ok().and_then(|mut state| {
                    state.finish(pane, url.as_str(), path.as_deref(), success)
                });
                if let Some(event) = completed {
                    self.emit(app, event);
                }
                false
            }
            _ => false,
        }
    }

    pub fn approve(&self, app: &AppHandle, request_id: &str, pane: &str) -> Result<(), String> {
        let now = Instant::now();
        let expired = self
            .lock()
            .ok()
            .map(|mut state| state.expire_all(now))
            .unwrap_or_default();
        self.emit_all(app, expired);
        let request = self.lock()?.begin_choice(request_id, pane, now)?;
        let dialog_app = app.clone();
        let dialog_id = request_id.to_string();
        let dialog_pane = pane.to_string();
        let mut dialog = app.dialog().file().set_file_name(request.filename.clone());
        if let Some(window) = app.get_window(super::webviews::MAIN_WINDOW) {
            dialog = dialog.set_parent(&window);
        }
        dialog.save_file(move |selected| {
            let Some(selected) = selected else {
                if let Some(host) = dialog_app.try_state::<DownloadHost>() {
                    let event = host
                        .lock()
                        .ok()
                        .and_then(|mut state| state.cancel(&dialog_id, &dialog_pane));
                    if let Some(event) = event {
                        host.emit(&dialog_app, event);
                    }
                }
                return;
            };
            let result = selected
                .into_path()
                .map_err(|error| error.to_string())
                .and_then(|destination| {
                    dialog_app.state::<DownloadHost>().choose(
                        &dialog_app,
                        &dialog_id,
                        &dialog_pane,
                        &destination,
                    )
                });
            if let Err(error) = result {
                if let Some(host) = dialog_app.try_state::<DownloadHost>() {
                    let event = host
                        .lock()
                        .ok()
                        .and_then(|mut state| state.fail(&dialog_id, &dialog_pane, error));
                    if let Some(event) = event {
                        host.emit(&dialog_app, event);
                    }
                }
            }
        });
        Ok(())
    }

    fn choose(
        &self,
        app: &AppHandle,
        request_id: &str,
        pane: &str,
        destination: &Path,
    ) -> Result<(), String> {
        let now = Instant::now();
        let target = self.lock()?.choose(request_id, pane, destination, now)?;
        let script = retry_script(&target.source_url, &target.url);
        app.state::<super::BrowserWebviews>().eval(pane, &script)?;
        Self::schedule_expiry(app, request_id.to_string(), APPROVAL_LIFETIME);
        Ok(())
    }

    pub fn cancel(&self, app: &AppHandle, request_id: &str, pane: &str) {
        let event = self
            .lock()
            .ok()
            .and_then(|mut state| state.cancel(request_id, pane));
        if let Some(event) = event {
            self.emit(app, event);
        }
    }

    pub fn close_pane(&self, app: &AppHandle, pane: &str) {
        let events = self
            .lock()
            .ok()
            .map(|mut state| state.close_pane(pane))
            .unwrap_or_default();
        self.emit_all(app, events);
    }

    pub fn close_all(&self, app: &AppHandle) {
        let events = self
            .lock()
            .ok()
            .map(|mut state| state.close_all())
            .unwrap_or_default();
        self.emit_all(app, events);
    }
}

fn same_origin(left: &Url, right: &Url) -> bool {
    left.scheme() == right.scheme()
        && left.host_str() == right.host_str()
        && left.port_or_known_default() == right.port_or_known_default()
}

fn download_allowed(source_url: &str, raw_url: &str) -> Result<String, String> {
    let source = policy::navigation_allowed(source_url)?
        .parse::<Url>()
        .map_err(|_| policy::UNSUPPORTED_SCHEME)?;
    let target = Url::parse(raw_url.trim()).map_err(|_| policy::UNSUPPORTED_SCHEME)?;
    match target.scheme() {
        "http" | "https" => policy::navigation_allowed(target.as_str()),
        "blob" => {
            let inner = target
                .as_str()
                .strip_prefix("blob:")
                .and_then(|raw| Url::parse(raw).ok())
                .filter(|url| matches!(url.scheme(), "http" | "https"))
                .ok_or(policy::UNSUPPORTED_SCHEME)?;
            if !same_origin(&source, &inner) {
                return Err(policy::UNSUPPORTED_SCHEME.into());
            }
            Ok(target.to_string())
        }
        _ => Err(policy::UNSUPPORTED_SCHEME.into()),
    }
}

fn sanitize_filename(raw: &str) -> String {
    let basename = raw.rsplit(['/', '\\']).next().unwrap_or(raw);
    let cleaned: String = basename.chars().filter(|ch| !ch.is_control()).collect();
    let cleaned = cleaned.trim_matches(|ch| ch == ' ' || ch == '.');
    if cleaned.is_empty() {
        return "download".into();
    }
    let (stem, extension) = cleaned
        .rsplit_once('.')
        .filter(|(stem, _)| !stem.is_empty())
        .map(|(stem, extension)| (stem, format!(".{}", extension)))
        .unwrap_or((cleaned, String::new()));
    let stem = stem.trim_matches(|ch| ch == ' ' || ch == '.');
    let reserved = [
        "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
        "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    ];
    let stem = if stem.is_empty() || reserved.iter().any(|name| stem.eq_ignore_ascii_case(name)) {
        "download"
    } else {
        stem
    };
    let mut extension = extension.chars().take(24).collect::<String>();
    while extension.len() > 24 {
        extension.pop();
    }
    let stem_budget = 180usize.saturating_sub(extension.len());
    let mut stem = stem.to_string();
    while stem.len() > stem_budget {
        stem.pop();
    }
    if stem.is_empty() {
        stem.push_str("download");
    }
    format!("{stem}{extension}")
}

fn validate_destination(path: &Path) -> Result<PathBuf, String> {
    if !path.is_absolute() || path.file_name().is_none() {
        return Err("Choose an absolute download destination.".into());
    }
    let _parent = path
        .parent()
        .and_then(|parent| parent.canonicalize().ok())
        .filter(|parent| parent.is_dir())
        .ok_or("The download destination folder is not available.")?;
    match std::fs::symlink_metadata(path) {
        Ok(metadata) if metadata.file_type().is_symlink() || metadata.is_dir() => {
            Err("Choose a regular file destination.".into())
        }
        Ok(_) => Ok(path.to_path_buf()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(path.to_path_buf()),
        Err(error) => Err(error.to_string()),
    }
}

pub(crate) fn retry_script(source_url: &str, url: &str) -> String {
    let data = serde_json::json!({ "sourceUrl": source_url, "url": url });
    format!(
        "(() => {{ const data = {data}; if (location.href !== data.sourceUrl) return; const anchor = document.createElement('a'); anchor.href = data.url; anchor.download = ''; anchor.rel = 'noopener'; anchor.style.display = 'none'; document.body.appendChild(anchor); anchor.click(); anchor.remove(); }})();"
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{Duration, Instant};

    static NEXT_DIR: AtomicU64 = AtomicU64::new(0);

    struct TestDir(PathBuf);

    impl TestDir {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!(
                "vibegrid-download-test-{}-{}",
                std::process::id(),
                NEXT_DIR.fetch_add(1, Ordering::Relaxed)
            ));
            std::fs::create_dir(&path).unwrap();
            Self(path)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn request(
        state: &mut DownloadState,
        id: &str,
        pane: &str,
        url: &str,
        source: &str,
        now: Instant,
    ) -> Option<DownloadEvent> {
        state.request(id, pane, url, source, "export.csv", now)
    }

    #[test]
    fn only_http_and_same_origin_blob_downloads_are_eligible() {
        let source = "https://example.com/reports";
        assert!(download_allowed(source, "https://example.com/export.csv").is_ok());
        assert!(download_allowed(source, "https://cdn.example/export.csv").is_ok());
        assert!(
            download_allowed(
                source,
                "blob:https://example.com/2c7d0ca4-e1c7-4f81-a41c-0a313f978665"
            )
            .is_ok()
        );
        for raw in [
            "blob:https://other.example/2c7d0ca4-e1c7-4f81-a41c-0a313f978665",
            "blob:https://example.com:444/2c7d0ca4-e1c7-4f81-a41c-0a313f978665",
            "data:text/csv,hello",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "about:blank",
        ] {
            assert!(
                download_allowed(source, raw).is_err(),
                "{raw} must be refused"
            );
        }
    }

    #[test]
    fn a_blob_from_a_default_port_matches_its_http_source() {
        assert!(
            download_allowed(
                "http://example.com/reports",
                "blob:http://example.com:80/2c7d0ca4-e1c7-4f81-a41c-0a313f978665"
            )
            .is_ok()
        );
    }

    #[test]
    fn suggested_filenames_cannot_escape_or_impersonate_system_files() {
        assert_eq!(sanitize_filename("../../export.csv"), "export.csv");
        assert_eq!(sanitize_filename("..\\..\\export.csv"), "export.csv");
        assert_eq!(sanitize_filename(" report\n.csv "), "report.csv");
        assert_eq!(sanitize_filename("CON.txt"), "download.txt");
        assert_eq!(sanitize_filename("lpt1.csv"), "download.csv");
        assert_eq!(sanitize_filename("..."), "download");
        assert_eq!(sanitize_filename(""), "download");
        let long = sanitize_filename(&format!("{}.csv", "a".repeat(400)));
        assert!(long.len() <= 180);
        assert!(long.ends_with(".csv"));
    }

    #[test]
    fn a_destination_needs_an_absolute_existing_parent_and_a_regular_target() {
        let dir = TestDir::new();
        assert!(validate_destination(Path::new("export.csv")).is_err());
        assert!(validate_destination(&dir.path().join("missing/export.csv")).is_err());
        assert!(validate_destination(dir.path()).is_err());
        let chosen = dir.path().join("export.csv");
        assert_eq!(validate_destination(&chosen).unwrap(), chosen);
    }

    #[cfg(unix)]
    #[test]
    fn a_destination_cannot_follow_a_final_symlink() {
        use std::os::unix::fs::symlink;

        let dir = TestDir::new();
        let target = dir.path().join("target.csv");
        let link = dir.path().join("export.csv");
        std::fs::write(&target, b"keep").unwrap();
        symlink(&target, &link).unwrap();
        assert!(validate_destination(&link).is_err());
        assert_eq!(std::fs::read(&target).unwrap(), b"keep");
    }

    #[test]
    fn pending_downloads_are_bounded_and_duplicate_urls_share_one_decision() {
        let mut state = DownloadState::default();
        let now = Instant::now();
        for index in 0..MAX_REQUESTS {
            assert!(
                request(
                    &mut state,
                    &format!("download-{index}"),
                    "pane-1",
                    &format!("https://example.com/{index}.csv"),
                    "https://example.com/reports",
                    now,
                )
                .is_some()
            );
        }
        assert!(
            request(
                &mut state,
                "download-overflow",
                "pane-1",
                "https://example.com/overflow.csv",
                "https://example.com/reports",
                now,
            )
            .is_none()
        );

        let mut duplicate = DownloadState::default();
        assert!(
            request(
                &mut duplicate,
                "download-1",
                "pane-1",
                "https://example.com/export.csv",
                "https://example.com/reports",
                now,
            )
            .is_some()
        );
        assert!(
            request(
                &mut duplicate,
                "download-2",
                "pane-1",
                "https://example.com/export.csv",
                "https://example.com/reports",
                now,
            )
            .is_none()
        );
    }

    #[test]
    fn an_approval_is_bound_to_its_pane_and_consumed_once() {
        let mut state = DownloadState::default();
        let now = Instant::now();
        let dir = TestDir::new();
        let destination = dir.path().join("export.csv");
        request(
            &mut state,
            "download-1",
            "pane-1",
            "https://example.com/export.csv",
            "https://example.com/reports",
            now,
        );
        assert!(state.begin_choice("download-1", "pane-2", now).is_err());
        assert!(state.begin_choice("download-1", "pane-1", now).is_ok());
        assert!(
            state
                .choose("download-1", "pane-1", &destination, now)
                .is_ok()
        );
        assert!(
            state
                .consume(
                    "pane-1",
                    "https://example.com/export.csv",
                    "https://example.com/other",
                    now,
                )
                .is_err()
        );
        let started = state
            .consume(
                "pane-1",
                "https://example.com/export.csv",
                "https://example.com/reports",
                now,
            )
            .unwrap();
        assert_eq!(started.destination, destination);
        assert_eq!(started.event.phase, DownloadPhase::Started);
        assert!(
            state
                .consume(
                    "pane-1",
                    "https://example.com/export.csv",
                    "https://example.com/reports",
                    now,
                )
                .is_err()
        );
    }

    #[test]
    fn cancel_requires_the_owning_pane_and_emits_one_dismissal() {
        let mut state = DownloadState::default();
        let now = Instant::now();
        request(
            &mut state,
            "download-1",
            "pane-1",
            "https://example.com/export.csv",
            "https://example.com/reports",
            now,
        );
        assert!(state.cancel("download-1", "pane-2").is_none());
        let event = state.cancel("download-1", "pane-1").unwrap();
        assert_eq!(event.phase, DownloadPhase::Dismissed);
        assert!(state.cancel("download-1", "pane-1").is_none());
    }

    #[test]
    fn an_unanswered_request_expires_without_leaking_a_slot() {
        let mut state = DownloadState::default();
        let now = Instant::now();
        request(
            &mut state,
            "download-1",
            "pane-1",
            "https://example.com/export.csv",
            "https://example.com/reports",
            now,
        );
        assert!(
            state
                .expire(
                    "download-1",
                    now + REQUEST_LIFETIME - Duration::from_secs(1)
                )
                .is_none()
        );
        let event = state.expire("download-1", now + REQUEST_LIFETIME).unwrap();
        assert_eq!(event.phase, DownloadPhase::Dismissed);
        assert!(
            request(
                &mut state,
                "download-2",
                "pane-1",
                "https://example.com/next.csv",
                "https://example.com/reports",
                now + REQUEST_LIFETIME,
            )
            .is_some()
        );
    }

    #[test]
    fn an_approval_expires_before_it_can_start_a_write() {
        let mut state = DownloadState::default();
        let now = Instant::now();
        let dir = TestDir::new();
        request(
            &mut state,
            "download-1",
            "pane-1",
            "https://example.com/export.csv",
            "https://example.com/reports",
            now,
        );
        state.begin_choice("download-1", "pane-1", now).unwrap();
        state
            .choose("download-1", "pane-1", &dir.path().join("export.csv"), now)
            .unwrap();
        let event = state.expire("download-1", now + APPROVAL_LIFETIME).unwrap();
        assert_eq!(event.phase, DownloadPhase::Failed);
        assert!(
            state
                .consume(
                    "pane-1",
                    "https://example.com/export.csv",
                    "https://example.com/reports",
                    now + APPROVAL_LIFETIME,
                )
                .is_err()
        );
    }

    #[test]
    fn completion_uses_the_approved_path_when_the_platform_reports_none() {
        let mut state = DownloadState::default();
        let now = Instant::now();
        let dir = TestDir::new();
        let destination = dir.path().join("export.csv");
        request(
            &mut state,
            "download-1",
            "pane-1",
            "https://example.com/export.csv",
            "https://example.com/reports",
            now,
        );
        state.begin_choice("download-1", "pane-1", now).unwrap();
        state
            .choose("download-1", "pane-1", &destination, now)
            .unwrap();
        state
            .consume(
                "pane-1",
                "https://example.com/export.csv",
                "https://example.com/reports",
                now,
            )
            .unwrap();
        let event = state
            .finish("pane-1", "https://example.com/export.csv", None, true)
            .unwrap();
        assert_eq!(event.phase, DownloadPhase::Completed);
        assert_eq!(event.destination.as_deref(), destination.to_str());
        assert!(
            state
                .finish("pane-1", "https://example.com/export.csv", None, true)
                .is_none()
        );
    }

    #[test]
    fn a_failed_completion_keeps_provenance_and_does_not_retry() {
        let mut state = DownloadState::default();
        let now = Instant::now();
        let dir = TestDir::new();
        let destination = dir.path().join("export.csv");
        request(
            &mut state,
            "download-1",
            "pane-1",
            "https://example.com/export.csv",
            "https://example.com/reports",
            now,
        );
        state.begin_choice("download-1", "pane-1", now).unwrap();
        state
            .choose("download-1", "pane-1", &destination, now)
            .unwrap();
        state
            .consume(
                "pane-1",
                "https://example.com/export.csv",
                "https://example.com/reports",
                now,
            )
            .unwrap();
        let event = state
            .finish("pane-1", "https://example.com/export.csv", None, false)
            .unwrap();
        assert_eq!(event.phase, DownloadPhase::Failed);
        assert_eq!(event.destination.as_deref(), destination.to_str());
        assert!(event.error.is_some());
    }
}
