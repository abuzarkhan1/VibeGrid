//! AppSnap host: captures the frontmost app window on an explicit gesture,
//! stages the PNG in the quick composer's capture root, and feeds the
//! level-only audio trail to whichever window is listening. Window rules,
//! caps and validation live in `vibegrid_app::appsnap`.
use std::collections::HashSet;
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Window};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

use vibegrid_app::appsnap::macos::{self, LevelTrailHandle, MicStatus};
use vibegrid_app::appsnap::{AppSnapError, CaptureMetadata, CaptureQueue, ErrorCode, WindowInfo};

use crate::quick_composer::screenshots;

const DEFAULT_SHORTCUT: &str = "Command+Option+Digit6";

/// Broadcast events. The React workspace routes them exactly like a button
/// capture; no other window subscribes.
const CAPTURED: &str = "appsnap:captured";
const PICKER: &str = "appsnap:picker";
const ERROR: &str = "appsnap:error";
const LEVEL: &str = "appsnap:level";

pub const SCREEN_RECORDING_PANE: &str =
    "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture";
pub const MICROPHONE_PANE: &str =
    "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone";
const ACCESSIBILITY_PANE: &str =
    "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility";

#[derive(Default)]
pub struct AppSnapState {
    queue: Mutex<CaptureQueue>,
    shortcut: Mutex<Option<Shortcut>>,
    /// Exclusions for shortcut captures; explicit captures carry their own.
    exclusions: Mutex<Vec<String>>,
}

pub fn init(app: &AppHandle) {
    app.manage(AppSnapState::default());
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSnapStatus {
    screen_recording: bool,
    microphone: &'static str,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum CaptureOutcome {
    Captured { path: String, meta: CaptureMetadata },
    Picker { windows: Vec<WindowInfo> },
    Superseded,
    Error { code: ErrorCode, message: String },
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct LevelEvent {
    db: f32,
    elapsed_ms: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CapturedEvent {
    path: String,
    meta: CaptureMetadata,
}

#[derive(Clone, Serialize)]
struct PickerEvent {
    windows: Vec<WindowInfo>,
}

#[derive(Clone, Serialize)]
struct ErrorEvent {
    code: ErrorCode,
    message: String,
}

fn ensure_caller(label: &str) -> Result<(), String> {
    if crate::window::is_workspace_window(label) || label == crate::window::QUICK_COMPOSER_LABEL {
        Ok(())
    } else {
        Err("AppSnap is only available from a workspace or the quick composer.".into())
    }
}

fn clean_exclusions(values: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    values
        .into_iter()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty() && seen.insert(value.clone()))
        .collect()
}

fn permission_url(pane: &str) -> Result<&'static str, String> {
    match pane {
        "screen-recording" => Ok(SCREEN_RECORDING_PANE),
        "microphone" => Ok(MICROPHONE_PANE),
        "accessibility" => Ok(ACCESSIBILITY_PANE),
        _ => Err("Unknown permission pane.".into()),
    }
}

fn microphone_name(status: MicStatus) -> &'static str {
    match status {
        MicStatus::Granted => "granted",
        MicStatus::Denied => "denied",
        MicStatus::NotDetermined => "not_determined",
    }
}

fn outcome_error(code: ErrorCode, message: impl Into<String>) -> CaptureOutcome {
    CaptureOutcome::Error {
        code,
        message: message.into(),
    }
}

fn is_current(app: &AppHandle, id: u64) -> bool {
    app.state::<AppSnapState>()
        .queue
        .lock()
        .map(|queue| queue.is_current(id))
        .unwrap_or(false)
}

fn begin_capture(app: &AppHandle) -> Result<u64, String> {
    app.state::<AppSnapState>()
        .queue
        .lock()
        .map(|mut queue| queue.begin())
        .map_err(|_| "AppSnap state is unavailable.".to_string())
}

fn remove_capture(path: &str) {
    let path = std::path::Path::new(path);
    let _ = std::fs::remove_file(path);
    if let Some(dir) = path.parent() {
        let _ = std::fs::remove_dir(dir);
    }
}

fn start_level_events(app: &AppHandle) -> Option<LevelTrailHandle> {
    let handle = app.clone();
    macos::start_level_trail(move |sample| {
        let _ = handle.emit(
            LEVEL,
            LevelEvent {
                db: sample.db,
                elapsed_ms: sample.elapsed_ms,
            },
        );
    })
    .ok()
}

/// List + permission + capture, without registering anything. `run_capture`
/// decides whether the result is still wanted.
fn capture_attempt(
    app: &AppHandle,
    id: u64,
    target: Option<u32>,
    trail: bool,
    exclusions: &[String],
) -> CaptureOutcome {
    if !macos::screen_recording_granted() {
        return outcome_error(
            ErrorCode::PermissionDenied,
            "Allow VibeGrid to record the screen in System Settings › Privacy & Security › Screen Recording.",
        );
    }
    let window_id = match target {
        Some(window_id) => {
            let windows = macos::list_windows(exclusions);
            if !windows.iter().any(|window| window.id == window_id) {
                return outcome_error(ErrorCode::NoWindows, "That window is no longer available.");
            }
            window_id
        }
        None => match macos::current_window_id(exclusions) {
            Some(window_id) => window_id,
            None => {
                let windows = macos::list_windows(exclusions);
                if windows.is_empty() {
                    return outcome_error(ErrorCode::NoWindows, "No capturable windows are open.");
                }
                return CaptureOutcome::Picker { windows };
            }
        },
    };
    if !is_current(app, id) {
        return CaptureOutcome::Superseded;
    }
    let meter = if trail { start_level_events(app) } else { None };
    let result = capture_file(window_id);
    if let Some(meter) = meter {
        meter.stop();
    }
    match result {
        Ok((path, meta)) => CaptureOutcome::Captured { path, meta },
        Err(err) => CaptureOutcome::Error {
            code: err.code,
            message: err.message,
        },
    }
}

fn capture_file(window_id: u32) -> Result<(String, CaptureMetadata), AppSnapError> {
    let path = screenshots::new_path()
        .map_err(|message| AppSnapError::new(ErrorCode::CaptureFailed, message))?;
    let meta = macos::capture_window(window_id, &screenshots::root(), &path)?;
    Ok((path.to_string_lossy().into_owned(), meta))
}

fn run_capture(
    app: &AppHandle,
    id: u64,
    target: Option<u32>,
    trail: bool,
    exclusions: Vec<String>,
) -> CaptureOutcome {
    let outcome = capture_attempt(app, id, target, trail, &exclusions);
    let accepted = app
        .state::<AppSnapState>()
        .queue
        .lock()
        .map(|mut queue| queue.finish(id))
        .unwrap_or(false);
    if accepted {
        if let CaptureOutcome::Captured { path, .. } = &outcome {
            screenshots::register(app, path);
        }
        outcome
    } else {
        if let CaptureOutcome::Captured { path, .. } = &outcome {
            remove_capture(path);
        }
        CaptureOutcome::Superseded
    }
}

/// The queue id is taken on the command thread so request order is the call
/// order; the platform work then runs off the runtime.
async fn capture_in_background(
    app: &AppHandle,
    target: Option<u32>,
    trail: bool,
    exclusions: Vec<String>,
) -> Result<CaptureOutcome, String> {
    let id = begin_capture(app)?;
    let exclusions = clean_exclusions(exclusions);
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || run_capture(&app, id, target, trail, exclusions))
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub fn appsnap_status(window: Window) -> Result<AppSnapStatus, String> {
    ensure_caller(window.label())?;
    Ok(AppSnapStatus {
        screen_recording: macos::screen_recording_granted(),
        microphone: microphone_name(macos::microphone_status()),
    })
}

#[tauri::command]
pub async fn appsnap_request_screen_recording(window: Window) -> Result<bool, String> {
    ensure_caller(window.label())?;
    tauri::async_runtime::spawn_blocking(macos::request_screen_recording)
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub async fn appsnap_request_microphone(window: Window) -> Result<&'static str, String> {
    ensure_caller(window.label())?;
    tauri::async_runtime::spawn_blocking(|| {
        microphone_name(macos::request_microphone(Duration::from_secs(5)))
    })
    .await
    .map_err(|err| err.to_string())
}

#[tauri::command]
pub fn appsnap_open_permission_settings(window: Window, pane: String) -> Result<(), String> {
    ensure_caller(window.label())?;
    let url = permission_url(&pane)?;
    std::process::Command::new("open")
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub async fn appsnap_list_windows(
    window: Window,
    exclusions: Vec<String>,
) -> Result<Vec<WindowInfo>, String> {
    ensure_caller(window.label())?;
    let exclusions = clean_exclusions(exclusions);
    tauri::async_runtime::spawn_blocking(move || macos::list_windows(&exclusions))
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub async fn appsnap_capture_current(
    app: AppHandle,
    window: Window,
    exclusions: Vec<String>,
    trail: bool,
) -> Result<CaptureOutcome, String> {
    ensure_caller(window.label())?;
    capture_in_background(&app, None, trail, exclusions).await
}

#[tauri::command]
pub async fn appsnap_capture_window(
    app: AppHandle,
    window: Window,
    id: u32,
    exclusions: Vec<String>,
    trail: bool,
) -> Result<CaptureOutcome, String> {
    ensure_caller(window.label())?;
    capture_in_background(&app, Some(id), trail, exclusions).await
}

/// Minimal view of the global shortcut manager so the claim/release order is
/// testable without touching the OS registry.
trait ShortcutRegistry {
    fn register(&self, shortcut: Shortcut) -> Result<(), String>;
    fn unregister(&self, shortcut: Shortcut) -> Result<(), String>;
}

impl<R: tauri::Runtime> ShortcutRegistry for tauri_plugin_global_shortcut::GlobalShortcut<R> {
    fn register(&self, shortcut: Shortcut) -> Result<(), String> {
        tauri_plugin_global_shortcut::GlobalShortcut::<R>::register(self, shortcut)
            .map_err(|err| format!("Could not claim {shortcut}: {err}"))
    }

    fn unregister(&self, shortcut: Shortcut) -> Result<(), String> {
        tauri_plugin_global_shortcut::GlobalShortcut::<R>::unregister(self, shortcut)
            .map_err(|err| err.to_string())
    }
}

/// Claim the replacement before releasing the previous one so a rejected edit
/// keeps the old shortcut active. Returns the shortcut now claimed.
fn apply_shortcut(
    registry: &impl ShortcutRegistry,
    current: Option<Shortcut>,
    enabled: bool,
    next: Shortcut,
) -> Result<Option<Shortcut>, String> {
    if enabled {
        if current == Some(next) {
            return Ok(current);
        }
        registry.register(next)?;
        if let Some(previous) = current {
            if let Err(err) = registry.unregister(previous) {
                let _ = registry.unregister(next);
                return Err(format!("Could not release {previous}: {err}"));
            }
        }
        Ok(Some(next))
    } else {
        if let Some(previous) = current {
            registry.unregister(previous)?;
        }
        Ok(None)
    }
}

#[tauri::command]
pub fn appsnap_set_enabled(
    app: AppHandle,
    window: Window,
    enabled: bool,
    shortcut: Option<String>,
    exclusions: Vec<String>,
) -> Result<(), String> {
    ensure_caller(window.label())?;
    let next =
        crate::quick_composer::parse_shortcut(shortcut.as_deref().unwrap_or(DEFAULT_SHORTCUT))?;
    let state = app.state::<AppSnapState>();
    let mut current = state.shortcut.lock().map_err(|err| err.to_string())?;
    let updated = apply_shortcut(app.global_shortcut(), *current, enabled, next)?;
    *current = updated;
    *state.exclusions.lock().map_err(|err| err.to_string())? = clean_exclusions(exclusions);
    Ok(())
}

/// Called from the global-shortcut handler thread. Returns true when the press
/// belongs to AppSnap; the capture then runs on that thread and reports through
/// events, never through a return value.
pub fn shortcut_pressed(app: &AppHandle, shortcut: Shortcut) -> bool {
    let state = app.state::<AppSnapState>();
    let claimed = state.shortcut.lock().map(|slot| *slot).unwrap_or(None);
    if claimed != Some(shortcut) {
        return false;
    }
    let exclusions = state
        .exclusions
        .lock()
        .map(|list| list.clone())
        .unwrap_or_default();
    let Ok(id) = begin_capture(app) else {
        return true;
    };
    match run_capture(app, id, None, false, exclusions) {
        CaptureOutcome::Captured { path, meta } => {
            let _ = app.emit(CAPTURED, CapturedEvent { path, meta });
        }
        CaptureOutcome::Picker { windows } => {
            let _ = app.emit(PICKER, PickerEvent { windows });
        }
        CaptureOutcome::Error { code, message } => {
            let _ = app.emit(ERROR, ErrorEvent { code, message });
        }
        CaptureOutcome::Superseded => {}
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use vibegrid_app::appsnap::Bounds;

    fn window(id: u32, app: &str, frontmost: bool) -> WindowInfo {
        WindowInfo {
            id,
            owner_pid: 0,
            app_name: app.into(),
            bundle_id: Some(format!("com.example.{app}")),
            title: format!("{app} window"),
            bounds: Bounds {
                x: 0.0,
                y: 0.0,
                width: 400.0,
                height: 300.0,
            },
            frontmost,
            icon_png: None,
        }
    }

    fn key(value: &str) -> Shortcut {
        crate::quick_composer::parse_shortcut(value).unwrap()
    }

    #[derive(Default)]
    struct FakeRegistry {
        registered: RefCell<Vec<String>>,
        fail_register: bool,
        /// Fail only for this shortcut's release, so a rollback can succeed.
        fail_unregister_for: Option<String>,
    }

    impl ShortcutRegistry for FakeRegistry {
        fn register(&self, shortcut: Shortcut) -> Result<(), String> {
            if self.fail_register {
                return Err("Could not claim: already registered".into());
            }
            self.registered.borrow_mut().push(shortcut.to_string());
            Ok(())
        }

        fn unregister(&self, shortcut: Shortcut) -> Result<(), String> {
            let text = shortcut.to_string();
            if self.fail_unregister_for.as_deref() == Some(text.as_str()) {
                return Err("wedged".into());
            }
            self.registered.borrow_mut().retain(|item| item != &text);
            Ok(())
        }
    }

    #[test]
    fn callers_are_gated_to_workspace_and_composer_windows() {
        assert!(ensure_caller("main").is_ok());
        assert!(ensure_caller("session-2").is_ok());
        assert!(ensure_caller(crate::window::QUICK_COMPOSER_LABEL).is_ok());
        assert!(ensure_caller(crate::window::QUICK_COMPOSER_GIT_LABEL).is_err());
        assert!(ensure_caller("mono-chat").is_err());
        assert!(ensure_caller("mono-chat-1").is_err());
    }

    #[test]
    fn exclusions_are_trimmed_deduplicated_and_ordered() {
        let cleaned = clean_exclusions(vec![
            " com.a ".into(),
            "".into(),
            "com.b".into(),
            "com.a".into(),
            "   ".into(),
        ]);
        assert_eq!(cleaned, vec!["com.a".to_string(), "com.b".to_string()]);
        assert!(clean_exclusions(Vec::new()).is_empty());
    }

    #[test]
    fn permission_panes_are_whitelisted() {
        assert!(
            permission_url("screen-recording")
                .unwrap()
                .ends_with("Privacy_ScreenCapture")
        );
        assert!(
            permission_url("microphone")
                .unwrap()
                .ends_with("Privacy_Microphone")
        );
        assert!(
            permission_url("accessibility")
                .unwrap()
                .ends_with("Privacy_Accessibility")
        );
        assert!(permission_url("full-disk-access").is_err());
        assert!(permission_url("").is_err());
    }

    #[test]
    fn microphone_status_names_match_the_frontend_contract() {
        assert_eq!(microphone_name(MicStatus::Granted), "granted");
        assert_eq!(microphone_name(MicStatus::Denied), "denied");
        assert_eq!(microphone_name(MicStatus::NotDetermined), "not_determined");
    }

    #[test]
    fn outcomes_serialize_as_tagged_results() {
        let captured = CaptureOutcome::Captured {
            path: "/tmp/a.png".into(),
            meta: CaptureMetadata {
                window_id: 5,
                app_name: "Safari".into(),
                bundle_id: None,
                title: "Page".into(),
                width: 10,
                height: 20,
            },
        };
        let json = serde_json::to_value(&captured).unwrap();
        assert_eq!(json["status"], "captured");
        assert_eq!(json["path"], "/tmp/a.png");
        assert_eq!(json["meta"]["windowId"], 5);
        assert_eq!(json["meta"]["appName"], "Safari");

        let picker = CaptureOutcome::Picker {
            windows: vec![window(3, "Notes", false)],
        };
        let json = serde_json::to_value(&picker).unwrap();
        assert_eq!(json["status"], "picker");
        assert_eq!(json["windows"][0]["id"], 3);
        assert_eq!(json["windows"][0]["appName"], "Notes");

        assert_eq!(
            serde_json::to_value(CaptureOutcome::Superseded).unwrap()["status"],
            "superseded"
        );

        let error = CaptureOutcome::Error {
            code: ErrorCode::ProtectedWindow,
            message: "blank".into(),
        };
        let json = serde_json::to_value(&error).unwrap();
        assert_eq!(json["status"], "error");
        assert_eq!(json["code"], "protected_window");
        let round: CaptureOutcome = serde_json::from_value(json).unwrap();
        assert!(matches!(
            round,
            CaptureOutcome::Error {
                code: ErrorCode::ProtectedWindow,
                ..
            }
        ));
    }

    #[test]
    fn level_events_carry_camel_case_timing() {
        let json = serde_json::to_value(LevelEvent {
            db: -60.0,
            elapsed_ms: 33,
        })
        .unwrap();
        assert_eq!(json, serde_json::json!({ "db": -60.0, "elapsedMs": 33 }));
    }

    #[test]
    fn the_default_shortcut_parses_and_is_distinct_from_the_composer() {
        let default = key(DEFAULT_SHORTCUT);
        let composer = key(crate::quick_composer::DEFAULT_SHORTCUT);
        assert_ne!(default, composer);
    }

    #[test]
    fn shortcut_claims_the_replacement_before_releasing_the_previous_one() {
        let first = key("Command+Option+Digit6");
        let second = key("Command+Option+Digit7");
        let registry = FakeRegistry::default();

        let current = apply_shortcut(&registry, None, true, first).unwrap();
        assert_eq!(current, Some(first));

        let current = apply_shortcut(&registry, current, true, first).unwrap();
        assert_eq!(current, Some(first), "re-enabling the same key is a no-op");
        assert_eq!(registry.registered.borrow().len(), 1);

        let current = apply_shortcut(&registry, current, true, second).unwrap();
        assert_eq!(current, Some(second));
        assert_eq!(&*registry.registered.borrow(), &[second.to_string()]);

        let current = apply_shortcut(&registry, current, false, second).unwrap();
        assert_eq!(current, None);
        assert!(registry.registered.borrow().is_empty());
    }

    #[test]
    fn a_rejected_replacement_keeps_the_previous_shortcut_active() {
        let first = key("Command+Option+Digit6");
        let second = key("Command+Option+Digit7");

        let rejecting = FakeRegistry {
            fail_register: true,
            ..Default::default()
        };
        assert!(apply_shortcut(&rejecting, Some(first), true, second).is_err());

        let failing_release = FakeRegistry {
            fail_unregister_for: Some(first.to_string()),
            ..Default::default()
        };
        apply_shortcut(&failing_release, None, true, first).unwrap();
        assert!(apply_shortcut(&failing_release, Some(first), true, second).is_err());
        assert_eq!(
            &*failing_release.registered.borrow(),
            &[first.to_string()],
            "the rejected replacement is released again"
        );
    }
}
