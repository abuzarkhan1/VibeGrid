// EXTERNAL(macOS AppKit): A standard NSWindow must activate the application to accept
// keystrokes (pulling workspace windows forward), whereas a non-activating NSPanel takes keys
// over active apps and full-screen Spaces.

mod delivery;
pub mod git_popup;
pub mod screenshots;

use std::collections::HashMap;
use std::str::FromStr;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex, OnceLock,
};

use objc2::runtime::{AnyClass, AnyObject, Bool, ClassBuilder, Sel};
use objc2::{msg_send, sel, ClassType, MainThreadMarker};
use objc2_app_kit::{
    NSApplication, NSPanel, NSStatusWindowLevel, NSWindow, NSWindowCollectionBehavior,
    NSWindowStyleMask,
};
use objc2_foundation::NSObjectProtocol;
use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, State, WebviewUrl, WebviewWindowBuilder, Window,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Modifiers, Shortcut};

use crate::window::{workspace_windows, QUICK_COMPOSER_LABEL};

const WIDTH: f64 = 680.0;
const INITIAL_HEIGHT: f64 = 128.0;
const MAX_HEIGHT: f64 = 520.0;
const TOP_FRACTION: f64 = 0.22;
const MAX_PROMPT_BYTES: usize = 256 * 1024;

const LAUNCH: &str = "quick_composer_launch";
const SHOWN: &str = "quick_composer_shown";
pub(crate) const DEFAULT_SHORTCUT: &str = "Command+Shift+Space";

pub(crate) fn parse_shortcut(value: &str) -> Result<Shortcut, String> {
    let shortcut = Shortcut::from_str(value).map_err(|err| err.to_string())?;
    if !shortcut
        .mods
        .intersects(Modifiers::SUPER | Modifiers::CONTROL)
    {
        return Err("Use Command or Control with another key.".into());
    }
    Ok(shortcut)
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickLaunch {
    prompt: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    draft: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    intent: Option<String>,
    cwd: String,
    harness: String,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    model_settings: HashMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    runtime_mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    workspace_mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    worktree_base: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    worktree_cwd: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    attachments: Vec<QuickAttachment>,
    reveal: bool,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct QuickAttachment {
    id: String,
    name: String,
    mime_type: String,
    kind: String,
    size: u64,
    path: String,
}

#[derive(Default)]
pub struct QuickComposerState {
    pending: Mutex<delivery::LaunchQueue>,
    capturing: AtomicBool,
    shortcut: Mutex<Option<Shortcut>>,
    adopted_capture: Mutex<Option<String>>,
}

pub fn init(app: &AppHandle) -> tauri::Result<()> {
    app.manage(QuickComposerState::default());
    app.manage(git_popup::PopupState::default());
    app.manage(screenshots::Captures::default());
    std::thread::spawn(screenshots::cleanup_abandoned);
    Ok(())
}

// EXTERNAL(wry): wry activates the application when creating a webview, so native focus must be
// rechecked at execution time to avoid stealing focus.
#[tauri::command]
pub async fn quick_composer_prepare(app: AppHandle, window: Window) -> Result<bool, String> {
    if !crate::window::is_workspace_window(window.label()) {
        return Err("Only a workspace can prepare the composer.".into());
    }
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let result = (|| {
            if handle.get_webview_window(QUICK_COMPOSER_LABEL).is_some()
                && handle
                    .get_webview_window(crate::window::QUICK_COMPOSER_GIT_LABEL)
                    .is_some()
            {
                return Ok(true);
            }
            let Some(mtm) = MainThreadMarker::new() else {
                return Ok(false);
            };
            if !NSApplication::sharedApplication(mtm).isActive()
                || !window.is_visible().unwrap_or(false)
                || !window.is_focused().unwrap_or(false)
            {
                return Ok(false);
            }
            prepare(&handle)
                .map(|()| true)
                .map_err(|err| err.to_string())
        })();
        let _ = tx.try_send(result);
    })
    .map_err(|err| err.to_string())?;
    rx.recv()
        .await
        .ok_or_else(|| "Composer preparation was interrupted.".to_string())?
}

fn prepare(app: &AppHandle) -> tauri::Result<()> {
    let panel = match app.get_window(QUICK_COMPOSER_LABEL) {
        Some(panel) => panel,
        None => build(app)?,
    };
    git_popup::prepare(app, &panel)?;
    Ok(())
}

#[tauri::command]
pub fn quick_composer_set_enabled(
    app: AppHandle,
    enabled: bool,
    shortcut: Option<String>,
) -> Result<(), String> {
    let next = parse_shortcut(shortcut.as_deref().unwrap_or(DEFAULT_SHORTCUT))?;
    let shortcuts = app.global_shortcut();
    let state = app.state::<QuickComposerState>();
    let mut current = state.shortcut.lock().map_err(|err| err.to_string())?;
    if enabled {
        if *current == Some(next) {
            return Ok(());
        }
        shortcuts
            .register(next)
            .map_err(|err| format!("Could not claim {next}: {err}"))?;
        if let Some(previous) = *current {
            if let Err(err) = shortcuts.unregister(previous) {
                let _ = shortcuts.unregister(next);
                return Err(format!("Could not release {previous}: {err}"));
            }
        }
        *current = Some(next);
    } else if let Some(previous) = *current {
        shortcuts
            .unregister(previous)
            .map_err(|err| err.to_string())?;
        *current = None;
        if let Some(panel) = app.get_window(QUICK_COMPOSER_LABEL) {
            git_popup::dismiss(&app, false);
            let _ = panel.hide();
        }
    }
    Ok(())
}

#[tauri::command]
pub fn quick_composer_fit(window: Window, height: f64) -> Result<(), String> {
    if window.label() != QUICK_COMPOSER_LABEL || !height.is_finite() {
        return Ok(());
    }
    let panel = window.clone();
    window
        .run_on_main_thread(move || {
            let Some(ns_window) = crate::macos::ns_window(&panel) else {
                return;
            };
            // EXTERNAL(macOS AppKit): AppKit uses a bottom-left coordinate origin, so height
            // changes shift the top edge unless origin and size are updated in one frame call.
            let mut frame = ns_window.frame();
            let height = height.clamp(1.0, MAX_HEIGHT);
            frame.origin.y += frame.size.height - height;
            frame.size.width = WIDTH;
            frame.size.height = height;
            ns_window.setFrame_display(frame, false);
            ns_window.invalidateShadow();
            ns_window.displayIfNeeded();
        })
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub async fn quick_composer_submit(
    app: AppHandle,
    window: Window,
    mut request: QuickLaunch,
) -> Result<(), String> {
    if window.label() != QUICK_COMPOSER_LABEL {
        return Err("Only the quick composer can start quick sessions.".into());
    }
    if request.prompt.trim().is_empty() && request.attachments.is_empty() {
        return Err("Write a prompt first.".into());
    }
    if request.prompt.len() > MAX_PROMPT_BYTES {
        return Err("That prompt is too long for the quick composer.".into());
    }
    if request.cwd.trim().is_empty() {
        return Err("Pick a project first.".into());
    }

    validate_workspace(&request)?;
    validate_attachments(&request.attachments, &request.harness)?;
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let result = (|| {
            let state = handle.state::<QuickComposerState>();
            if !state
                .pending
                .lock()
                .map_err(|err| err.to_string())?
                .has_capacity()
            {
                return Err(
                    "Too many sessions are waiting to start. Please try again shortly.".into(),
                );
            }
            let target = target_or_create(launch_target(&handle), request.reveal, |reveal| {
                crate::window::open_session_window(&handle, reveal)
            })?;
            screenshots::persist(&handle, &mut request.attachments)?;
            let reveal = request.reveal;
            state
                .pending
                .lock()
                .map_err(|err| err.to_string())?
                .push(request, target.label().to_string());
            git_popup::dismiss(&handle, false);
            let _ = window.hide();
            if reveal {
                let _ = target.unminimize();
                let _ = target.show();
                let _ = target.set_focus();
            }
            let _ = target.emit(LAUNCH, ());
            Ok(())
        })();
        let _ = tx.try_send(result);
    })
    .map_err(|err| err.to_string())?;
    rx.recv()
        .await
        .ok_or_else(|| "Session submission was interrupted.".to_string())?
}

fn validate_workspace(request: &QuickLaunch) -> Result<(), String> {
    if request
        .workspace_mode
        .as_deref()
        .is_some_and(|mode| !matches!(mode, "current" | "worktree"))
        || request.worktree_base.as_deref().is_some_and(|base| {
            base.trim().is_empty() || request.workspace_mode.as_deref() != Some("worktree")
        })
        || (request.workspace_mode.as_deref() == Some("worktree") && request.worktree_cwd.is_some())
    {
        return Err("Select a valid workspace for this session.".into());
    }
    if let Some(path) = &request.worktree_cwd {
        if path.trim().is_empty() || !std::path::Path::new(path).is_dir() {
            return Err(
                "This worktree is no longer available. Select another working copy.".into(),
            );
        }
    }
    Ok(())
}

fn validate_attachments(files: &[QuickAttachment], harness: &str) -> Result<(), String> {
    if files.len() > 20 {
        return Err("You can attach up to 20 files.".into());
    }
    if !files.is_empty() && harness == "fx" {
        return Err("This provider does not support attachments.".into());
    }
    for file in files {
        if file.id.is_empty()
            || file.name.is_empty()
            || file.mime_type.is_empty()
            || !matches!(file.kind.as_str(), "image" | "audio" | "file")
            || !std::path::Path::new(&file.path).is_file()
        {
            return Err(format!("Could not read attachment: {}", file.name));
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn quick_composer_capture(
    window: Window,
    state: State<'_, QuickComposerState>,
) -> Result<Option<String>, String> {
    if window.label() != QUICK_COMPOSER_LABEL {
        return Err("Only the quick composer can capture an attachment.".into());
    }
    if state.capturing.swap(true, Ordering::SeqCst) {
        return Err("A screenshot is already in progress.".into());
    }
    git_popup::dismiss(window.app_handle(), false);
    if let Err(err) = window.hide() {
        state.capturing.store(false, Ordering::SeqCst);
        return Err(err.to_string());
    }
    let result = tauri::async_runtime::spawn_blocking(capture_screenshot)
        .await
        .map_err(|err| err.to_string())
        .and_then(|result| result);
    if let Ok(Some(path)) = &result {
        screenshots::register(window.app_handle(), path);
    }
    let panel = window.clone();
    let restored = window.run_on_main_thread(move || present(&panel));
    state.capturing.store(false, Ordering::SeqCst);
    if let Err(err) = restored {
        if let Ok(Some(path)) = &result {
            screenshots::discard(window.app_handle(), path);
        }
        return Err(err.to_string());
    }
    result
}

fn capture_screenshot() -> Result<Option<String>, String> {
    let path = screenshots::new_path()?;
    let dir = path.parent().ok_or("Missing capture directory")?;
    // EXTERNAL(macOS WindowServer): macOS WindowServer removes hidden panels asynchronously, so
    // a brief delay is needed before invoking /usr/sbin/screencapture to avoid capturing the
    // panel.
    std::thread::sleep(std::time::Duration::from_millis(150));
    let result = std::process::Command::new("/usr/sbin/screencapture")
        .args(["-i", "-x", "-t", "png"])
        .arg(&path)
        .output();
    if path.is_file() {
        return Ok(Some(path.to_string_lossy().into_owned()));
    }
    let _ = std::fs::remove_dir(dir);
    let output = result.map_err(|err| format!("Could not take a screenshot: {err}"))?;
    let error = String::from_utf8_lossy(&output.stderr);
    if !output.status.success() && !error.trim().is_empty() {
        return Err(format!("Could not take a screenshot: {}", error.trim()));
    }
    Ok(None)
}

#[tauri::command]
pub async fn workspace_screenshot_capture(app: AppHandle) -> Result<Option<String>, String> {
    let result = tauri::async_runtime::spawn_blocking(capture_screenshot)
        .await
        .map_err(|err| err.to_string())
        .and_then(|result| result);
    if let Ok(Some(path)) = &result {
        screenshots::register(&app, path);
    }
    result
}

#[tauri::command]
pub fn quick_composer_stage_adopt(
    app: tauri::AppHandle,
    state: State<'_, QuickComposerState>,
    path: String,
) -> Result<(), String> {
    let mut slot = state
        .adopted_capture
        .lock()
        .map_err(|_| "Quick composer state unavailable")?;
    if let Some(previous) = slot.take() {
        if previous != path {
            screenshots::discard(&app, &previous);
        }
    }
    *slot = Some(path);
    Ok(())
}

#[tauri::command]
pub fn quick_composer_take_adopt(
    state: State<'_, QuickComposerState>,
) -> Result<Option<String>, String> {
    Ok(state
        .adopted_capture
        .lock()
        .map_err(|_| "Quick composer state unavailable")?
        .take())
}

#[tauri::command]
pub fn quick_composer_take(
    app: AppHandle,
    window: Window,
    state: State<'_, QuickComposerState>,
) -> Result<Option<delivery::Delivery>, String> {
    if !crate::window::is_workspace_window(window.label()) {
        return Ok(None);
    }
    Ok(state
        .pending
        .lock()
        .map_err(|err| err.to_string())?
        .claim(window.label(), |label| app.get_window(label).is_some()))
}

#[tauri::command]
pub fn quick_composer_ack(
    window: Window,
    state: State<'_, QuickComposerState>,
    id: String,
) -> Result<(), String> {
    if !crate::window::is_workspace_window(window.label()) {
        return Err("Only a workspace can acknowledge a session.".into());
    }
    state
        .pending
        .lock()
        .map_err(|err| err.to_string())?
        .acknowledge(window.label(), &id);
    Ok(())
}

fn target_or_create<T>(
    existing: Option<T>,
    reveal: bool,
    create: impl FnOnce(bool) -> Result<T, String>,
) -> Result<T, String> {
    match existing {
        Some(window) => Ok(window),
        None => create(reveal),
    }
}

fn launch_target(app: &AppHandle) -> Option<Window> {
    let windows = workspace_windows(app);
    windows
        .iter()
        .find(|window| window.is_focused().unwrap_or(false))
        .or_else(|| {
            windows
                .iter()
                .find(|window| window.is_visible().unwrap_or(false))
        })
        .or(windows.first())
        .cloned()
}

pub(crate) fn toggle(app: &AppHandle) {
    reveal(app, true);
}

#[tauri::command]
pub fn quick_composer_open(app: AppHandle) -> Result<(), String> {
    open(&app);
    Ok(())
}

pub fn open(app: &AppHandle) {
    reveal(app, false);
}

fn reveal(app: &AppHandle, toggle: bool) {
    if app
        .state::<QuickComposerState>()
        .capturing
        .load(Ordering::SeqCst)
    {
        return;
    }
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(panel) = handle.get_window(QUICK_COMPOSER_LABEL) {
            if toggle && panel.is_visible().unwrap_or(false) {
                git_popup::dismiss(&handle, false);
                let _ = panel.hide();
                return;
            }
            show(&handle, &panel);
            return;
        }
        match build(&handle) {
            Ok(panel) => show(&handle, &panel),
            Err(err) => eprintln!("vibegrid: quick composer: {err}"),
        }
    });
}

fn build(app: &AppHandle) -> tauri::Result<Window> {
    let built = WebviewWindowBuilder::new(
        app,
        QUICK_COMPOSER_LABEL,
        WebviewUrl::App("quick-composer.html".into()),
    )
    .title("VibeGrid")
    .inner_size(WIDTH, INITIAL_HEIGHT)
    .resizable(false)
    .maximizable(false)
    .minimizable(false)
    .decorations(false)
    .transparent(true)
    .shadow(true)
    .always_on_top(true)
    .visible_on_all_workspaces(true)
    .skip_taskbar(true)
    .visible(false)
    .focused(false)
    .build()?;
    let panel = app
        .get_window(built.label())
        .ok_or(tauri::Error::WindowNotFound)?;

    make_panel(&panel);

    Ok(panel)
}

fn show(app: &AppHandle, panel: &Window) {
    place(app, panel);
    present(panel);
    let _ = panel.emit(SHOWN, ());
    if let Err(err) = git_popup::prepare(app, panel) {
        eprintln!("vibegrid: prepare git picker: {err}");
    }
}

pub(crate) fn present(panel: &Window) {
    match crate::macos::ns_window(panel) {
        Some(ns_window) if is_panel(&ns_window) => {
            ns_window.orderFrontRegardless();
            ns_window.makeKeyWindow();
        }
        _ => {
            let _ = panel.show();
            let _ = panel.set_focus();
        }
    }
}

fn place(app: &AppHandle, panel: &Window) {
    let monitor = app
        .cursor_position()
        .ok()
        .and_then(|point| app.monitor_from_point(point.x, point.y).ok().flatten())
        .or_else(|| panel.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else {
        let _ = panel.center();
        return;
    };
    let area = monitor.work_area();
    let width = (WIDTH * monitor.scale_factor()).round() as i32;
    let x = area.position.x + (area.size.width as i32 - width) / 2;
    let y = area.position.y + (area.size.height as f64 * TOP_FRACTION).round() as i32;
    let _ = panel.set_position(PhysicalPosition::new(x, y));
}

// EXTERNAL(Tao / objc2): objc2 requires identical instance sizes when re-classing an allocated
// object, and Tao reads a named focusable ivar on its window class.
fn panel_class() -> Option<&'static AnyClass> {
    static CLASS: OnceLock<Option<&'static AnyClass>> = OnceLock::new();
    *CLASS.get_or_init(|| {
        let mut builder = ClassBuilder::new(c"VibeGridQuickComposerPanel", NSPanel::class())?;
        builder.add_ivar::<Bool>(c"focusable");
        unsafe {
            // EXTERNAL(macOS AppKit): AppKit borderless windows return NO for
            // canBecomeKeyWindow by default and must override it to accept keyboard input.
            builder.add_method(
                sel!(canBecomeKeyWindow),
                can_become_key_window as extern "C-unwind" fn(_, _) -> _,
            );
            // EXTERNAL(macOS AppKit): Overriding canBecomeMainWindow to return NO prevents
            // AppKit from activating and pulling the app's main workspace window forward.
            builder.add_method(
                sel!(canBecomeMainWindow),
                can_become_main_window as extern "C-unwind" fn(_, _) -> _,
            );
        }
        Some(builder.register())
    })
}

extern "C-unwind" fn can_become_key_window(_this: &AnyObject, _cmd: Sel) -> Bool {
    Bool::YES
}

extern "C-unwind" fn can_become_main_window(_this: &AnyObject, _cmd: Sel) -> Bool {
    Bool::NO
}

fn is_panel(ns_window: &NSWindow) -> bool {
    panel_class().is_some_and(|class| ns_window.isKindOfClass(class))
}

pub(crate) fn make_panel(window: &Window) {
    let Some(ns_window) = crate::macos::ns_window(window) else {
        return;
    };
    let Some(panel_class) = panel_class() else {
        return;
    };
    // EXTERNAL(Tao / objc2): Re-classing a Tao-allocated window into a class with a different
    // instance size is undefined behavior and panics in objc2.
    if panel_class.instance_size() != ns_window.class().instance_size() {
        eprintln!("vibegrid: quick composer: panel class does not match Tao's window size");
        return;
    }
    unsafe {
        let object: &AnyObject = ns_window.as_ref();
        AnyObject::set_class(object, panel_class);
    }
    let Some(panel) = ns_window.downcast_ref::<NSPanel>() else {
        return;
    };
    panel.setStyleMask(panel.styleMask() | NSWindowStyleMask::NonactivatingPanel);
    // EXTERNAL(macOS AppKit): Updating the non-activating style mask after window creation does
    // not update WindowServer's activation tag unless _setPreventsActivation: is called.
    let prevents = sel!(_setPreventsActivation:);
    let responds: bool = unsafe { msg_send![panel, respondsToSelector: prevents] };
    if responds {
        unsafe {
            let _: () = msg_send![panel, _setPreventsActivation: Bool::YES];
        }
    }
    panel.setFloatingPanel(true);
    panel.setBecomesKeyOnlyIfNeeded(false);
    panel.setHidesOnDeactivate(false);
    panel.setLevel(NSStatusWindowLevel);
    panel.setCollectionBehavior(
        NSWindowCollectionBehavior::CanJoinAllSpaces
            | NSWindowCollectionBehavior::FullScreenAuxiliary
            | NSWindowCollectionBehavior::Transient
            | NSWindowCollectionBehavior::IgnoresCycle,
    );
}

#[cfg(test)]
mod tests {
    use super::{
        parse_shortcut, target_or_create, validate_attachments, validate_workspace, QuickLaunch,
        DEFAULT_SHORTCUT,
    };
    use tauri_plugin_global_shortcut::{Code, Modifiers};

    #[test]
    fn quick_composer_shortcut_requires_a_non_shift_modifier() {
        let original = parse_shortcut(DEFAULT_SHORTCUT).unwrap();
        assert_eq!(original.key, Code::Space);
        assert_eq!(original.mods, Modifiers::SUPER | Modifiers::SHIFT);
        let custom = parse_shortcut("Control+Option+KeyK").unwrap();
        assert_eq!(custom.key, Code::KeyK);
        assert_eq!(custom.mods, Modifiers::CONTROL | Modifiers::ALT);
        assert_eq!(
            parse_shortcut("Command+KeyK").unwrap().mods,
            Modifiers::SUPER
        );
        assert_eq!(
            parse_shortcut("Control+KeyK").unwrap().mods,
            Modifiers::CONTROL
        );
        assert!(parse_shortcut("Shift+Space").is_err());
        assert!(parse_shortcut("Option+KeyK").is_err());
        assert!(parse_shortcut("Command+InvalidKey").is_err());
    }

    #[test]
    fn no_workspace_return_requests_hidden_creation_and_cmd_return_requests_reveal() {
        for reveal in [false, true] {
            let target = target_or_create(None, reveal, |visibility| {
                assert_eq!(visibility, reveal);
                Ok("new-workspace")
            })
            .unwrap();
            assert_eq!(target, "new-workspace");
        }
        let existing = target_or_create(Some("mounting-workspace"), false, |_| {
            panic!("A second submission must reuse the mounting workspace");
        })
        .unwrap();
        assert_eq!(existing, "mounting-workspace");
    }

    #[test]
    fn launch_preserves_model_settings_across_windows() {
        let input = serde_json::json!({
            "prompt": "fix the test",
            "cwd": "/tmp/project",
            "harness": "claude",
            "model": "claude-opus",
            "modelSettings": { "effort": "high", "fast": "true" },
            "runtimeMode": "auto-accept-edits",
            "reveal": false
        });
        let request: QuickLaunch = serde_json::from_value(input.clone()).unwrap();
        assert_eq!(request.model_settings.get("effort").unwrap(), "high");
        assert_eq!(serde_json::to_value(request).unwrap(), input);
    }

    #[test]
    fn attachments_round_trip_without_webview_local_data() {
        let input = serde_json::json!({
            "prompt": "", "cwd": "/tmp/project", "harness": "codex", "model": null,
            "modelSettings": {}, "reveal": false,
            "attachments": [{ "id": "shot", "name": "Screenshot.png", "mimeType": "image/png",
                "kind": "image", "size": 4, "path": "/tmp/Screenshot.png" }]
        });
        let request: QuickLaunch = serde_json::from_value(input.clone()).unwrap();
        assert_eq!(request.attachments.len(), 1);
        assert_eq!(serde_json::to_value(request).unwrap(), input);
    }

    #[test]
    fn missing_files_and_unsupported_providers_cannot_launch() {
        let request: QuickLaunch = serde_json::from_value(serde_json::json!({
            "prompt": "look", "cwd": "/tmp/project", "harness": "codex", "reveal": false,
            "attachments": [{ "id": "shot", "name": "Screenshot.png", "mimeType": "image/png",
                "kind": "image", "size": 4, "path": "/missing/vibegrid-test.png" }]
        }))
        .unwrap();
        assert!(validate_attachments(&request.attachments, "codex").is_err());
        assert!(validate_attachments(&request.attachments, "fx").is_err());
        assert!(validate_attachments(&vec![request.attachments[0].clone(); 21], "codex").is_err());
        assert!(validate_attachments(&[], "codex").is_ok());
    }

    #[test]
    fn workspace_choices_round_trip_and_conflicts_are_rejected() {
        let input = serde_json::json!({
            "prompt": "fix it", "cwd": "/tmp/project", "harness": "codex", "model": null,
            "modelSettings": {}, "reveal": false,
            "workspaceMode": "worktree", "worktreeBase": "origin/develop"
        });
        let mut request: QuickLaunch = serde_json::from_value(input.clone()).unwrap();
        assert!(validate_workspace(&request).is_ok());
        assert_eq!(serde_json::to_value(&request).unwrap(), input);
        request.worktree_cwd = Some("/tmp/existing".into());
        assert!(validate_workspace(&request).is_err());
        request.workspace_mode = None;
        assert!(validate_workspace(&request).is_err());
        request.worktree_base = None;
        request.worktree_cwd = Some("/missing/vibegrid-worktree-test".into());
        assert!(validate_workspace(&request).is_err());
        request.worktree_cwd = Some(std::env::temp_dir().to_string_lossy().into_owned());
        assert!(validate_workspace(&request).is_ok());
    }

    #[test]
    fn older_launches_without_settings_remain_valid() {
        let request: QuickLaunch = serde_json::from_value(serde_json::json!({
            "prompt": "fix the test", "cwd": "/tmp/project", "harness": "claude", "reveal": false
        }))
        .unwrap();
        assert!(request.model_settings.is_empty());
        assert!(request.runtime_mode.is_none());
    }
}
