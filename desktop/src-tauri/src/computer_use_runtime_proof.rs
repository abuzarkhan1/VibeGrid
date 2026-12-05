use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use objc2::rc::autoreleasepool;
use objc2::MainThreadMarker;
use objc2_app_kit::{NSApplication, NSButton, NSView};
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use uuid::Uuid;
use vibegrid_app_core::computer_use::{
    ActionDelivery, ActionInput, ActionKind, ActionRequest, ComputerUseError, Grant, GrantRequest,
    Observation, ObservationContent, TargetWindow, UiElement,
};

use crate::computer_use::{self, ComputerUseHost, ComputerUseStatus};

const TIMEOUT: Duration = Duration::from_secs(20);
const SESSION: &str = "computer-use-runtime-proof-session";

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Report {
    platform_supported: bool,
    permission_granted: bool,
    accessibility_permission_granted: bool,
    target_resolved: bool,
    temporary_document_opened: bool,
    native_approval_observed: bool,
    grant_redeemed: bool,
    settings_revoke_returned: bool,
    revoked_grant_rejected: bool,
    focus_window_returned: bool,
    observation_returned: bool,
    capture_returned: bool,
    capture_png_verified: bool,
    inspect_returned: bool,
    element_focus_returned: bool,
    element_press_returned: bool,
    background_delivery_kept_focus: bool,
    move_returned: bool,
    double_click_returned: bool,
    click_returned: bool,
    drag_returned: bool,
    scroll_returned: bool,
    type_returned: bool,
    typed_text_observed: bool,
    saved_text_verified: bool,
    temporary_window_closed: bool,
    temporary_file_removed: bool,
    kill_engaged: bool,
    stale_grant_rejected: bool,
    rearm_confirmed: bool,
    error: Option<String>,
}

impl Report {
    fn passed(&self) -> bool {
        self.platform_supported
            && self.permission_granted
            && self.accessibility_permission_granted
            && self.target_resolved
            && self.temporary_document_opened
            && self.native_approval_observed
            && self.grant_redeemed
            && self.settings_revoke_returned
            && self.revoked_grant_rejected
            && self.focus_window_returned
            && self.observation_returned
            && self.capture_returned
            && self.capture_png_verified
            && self.inspect_returned
            && self.element_focus_returned
            && self.element_press_returned
            && self.background_delivery_kept_focus
            && self.move_returned
            && self.double_click_returned
            && self.click_returned
            && self.drag_returned
            && self.scroll_returned
            && self.type_returned
            && self.typed_text_observed
            && self.saved_text_verified
            && self.temporary_window_closed
            && self.temporary_file_removed
            && self.kill_engaged
            && self.stale_grant_rejected
            && self.rearm_confirmed
            && self.error.is_none()
    }
}

fn click_button(view: &NSView, title: &str) -> bool {
    if let Some(button) = view.downcast_ref::<NSButton>() {
        if button.title().to_string() == title {
            unsafe { button.performClick(None) };
            return true;
        }
    }
    view.subviews()
        .iter()
        .any(|subview| click_button(&subview, title))
}

fn button_titles(view: &NSView, titles: &mut Vec<String>) {
    if let Some(button) = view.downcast_ref::<NSButton>() {
        titles.push(button.title().to_string());
    }
    for subview in view.subviews().iter() {
        button_titles(&subview, titles);
    }
}

fn click_dialog_button(app: &AppHandle, title: &str) -> Result<(bool, String), String> {
    let (sender, receiver) = mpsc::channel();
    let title = title.to_string();
    app.run_on_main_thread(move || {
        let result = autoreleasepool(|_| {
            let Some(marker) = MainThreadMarker::new() else {
                return Err("The dialog probe did not run on the main thread.".to_string());
            };
            let application = NSApplication::sharedApplication(marker);
            application.activate();
            let mut clicked = false;
            let mut diagnostics = Vec::new();
            for window in application.windows().iter() {
                let mut titles = Vec::new();
                if let Some(sheet) = window.attachedSheet() {
                    if let Some(content) = sheet.contentView() {
                        clicked |= click_button(&content, &title);
                        button_titles(&content, &mut titles);
                    }
                }
                if let Some(content) = window.contentView() {
                    clicked |= click_button(&content, &title);
                    button_titles(&content, &mut titles);
                }
                diagnostics.push(format!("{}: {}", window.title(), titles.join(",")));
            }
            Ok((clicked, diagnostics.join(" | ")))
        });
        let _ = sender.send(result);
    })
    .map_err(|error| error.to_string())?;
    receiver
        .recv_timeout(Duration::from_secs(2))
        .map_err(|_| "The native dialog probe did not respond.".to_string())?
}

fn automate_dialog(app: &AppHandle, button: &str) -> Result<(), String> {
    let deadline = Instant::now() + Duration::from_secs(12);
    loop {
        let (clicked, diagnostics) = click_dialog_button(app, button)?;
        if clicked {
            return Ok(());
        }
        if Instant::now() >= deadline {
            return Err(format!(
                "The native {button} dialog was not available; {diagnostics}"
            ));
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

fn open_textedit_document() -> Result<(PathBuf, String, TargetWindow), String> {
    let id = Uuid::new_v4().simple().to_string();
    let path = std::env::temp_dir().join(format!("vibegrid-computer-use-{id}.txt"));
    let title = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or("The temporary document name was not valid UTF-8.")?
        .to_string();
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|error| error.to_string())?;
    file.flush().map_err(|error| error.to_string())?;
    drop(file);

    let status = std::process::Command::new("open")
        .args(["-n", "-a", "TextEdit"])
        .arg(&path)
        .status()
        .map_err(|error| error.to_string())?;
    if !status.success() {
        let _ = std::fs::remove_file(&path);
        return Err("The temporary document could not be opened in TextEdit.".into());
    }
    let deadline = Instant::now() + TIMEOUT;
    loop {
        let target = autoreleasepool(|_| {
            let window = vibegrid_app_core::appsnap::macos::list_windows(&[])
                .into_iter()
                .find(|window| window.title == title)?;
            if window.bundle_id.as_deref() != Some("com.apple.TextEdit") || window.owner_pid <= 0 {
                return None;
            }
            Some(TargetWindow {
                window_id: window.id,
                pid: window.owner_pid,
                bundle_id: "com.apple.TextEdit".into(),
            })
        });
        if let Some(target) = target {
            return Ok((path, title, target));
        }
        if Instant::now() >= deadline {
            return Err(format!(
                "The exact temporary TextEdit document window was not available; the temporary document was retained at {}.",
                path.display()
            ));
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

fn document_window_exists(title: &str, target: &TargetWindow) -> bool {
    vibegrid_app_core::appsnap::macos::find_window_by_id(target.window_id)
        .map(|window| {
            window.bundle_id.as_deref() == Some("com.apple.TextEdit") && window.title == *title
        })
        .unwrap_or(false)
}

fn focus_proof_webview(webview: &WebviewWindow, target_pid: i32) -> Result<(), String> {
    webview.set_focus().map_err(|error| error.to_string())?;
    let own_pid = std::process::id() as i32;
    let deadline = Instant::now() + Duration::from_secs(2);
    loop {
        if vibegrid_app_core::appsnap::macos::frontmost()
            .is_some_and(|app| app.pid == own_pid && app.pid != target_pid)
        {
            return Ok(());
        }
        if Instant::now() >= deadline {
            return Err("The VibeGrid proof window did not become frontmost.".into());
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[derive(Debug, PartialEq, Eq)]
enum DocumentCleanup {
    Done,
    RequestClose,
    Confirm,
}

fn document_cleanup_action(window_exists: bool, close_requested: bool) -> DocumentCleanup {
    if !window_exists {
        DocumentCleanup::Done
    } else if close_requested {
        DocumentCleanup::Confirm
    } else {
        DocumentCleanup::RequestClose
    }
}

async fn cleanup_temporary_document(
    app: &AppHandle,
    window: &tauri::Window,
    grant: &Grant,
    title: &str,
    target: &TargetWindow,
) -> Result<(), String> {
    let action = |kind: ActionKind| ActionRequest {
        grant_id: grant.id.clone(),
        session_id: SESSION.into(),
        kind,
        target: target.clone(),
        input: ActionInput::None,
        delivery: ActionDelivery::Background,
    };
    let receipt = |observation: &Observation, kind: ActionKind| {
        observation.untrusted()
            && matches!(
                &observation.content,
                ObservationContent::Action {
                    target: observed_target,
                    action: observed_action,
                } if observed_target == target && *observed_action == kind
            )
    };
    let mut close_requested = false;
    loop {
        match document_cleanup_action(document_window_exists(title, target), close_requested) {
            DocumentCleanup::Done => return Ok(()),
            DocumentCleanup::RequestClose => {
                let focused = computer_use::computer_use_action(
                    window.clone(),
                    app.state::<Arc<ComputerUseHost>>(),
                    action(ActionKind::FocusWindow),
                )
                .await
                .map_err(|error| error.to_string())?;
                if !receipt(&focused, ActionKind::FocusWindow) {
                    return Err("The cleanup focus action did not return an action receipt.".into());
                }
                let mut request = action(ActionKind::KeyPress);
                request.input = ActionInput::Key {
                    value: "cmd+w".into(),
                };
                let closed = computer_use::computer_use_action(
                    window.clone(),
                    app.state::<Arc<ComputerUseHost>>(),
                    request,
                )
                .await
                .map_err(|error| error.to_string())?;
                if !receipt(&closed, ActionKind::KeyPress) {
                    return Err("The cleanup close action did not return an action receipt.".into());
                }
                close_requested = true;
                if wait_for_document_close(title, target) {
                    return Ok(());
                }
            }
            DocumentCleanup::Confirm => {
                let mut request = action(ActionKind::KeyPress);
                request.input = ActionInput::Key {
                    value: "enter".into(),
                };
                let confirmed = computer_use::computer_use_action(
                    window.clone(),
                    app.state::<Arc<ComputerUseHost>>(),
                    request,
                )
                .await
                .map_err(|error| error.to_string())?;
                if !receipt(&confirmed, ActionKind::KeyPress) {
                    return Err("The cleanup confirmation did not return an action receipt.".into());
                }
                if wait_for_document_close(title, target) {
                    return Ok(());
                }
                return Err("The exact temporary TextEdit window could not be closed.".into());
            }
        }
    }
}

fn wait_for_document_close(title: &str, target: &TargetWindow) -> bool {
    let deadline = Instant::now() + Duration::from_secs(3);
    while document_window_exists(title, target) {
        if Instant::now() >= deadline {
            return false;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    true
}

fn append_error(report: &mut Report, error: String) {
    report.error = Some(match report.error.take() {
        Some(current) => format!("{current}; {error}"),
        None => error,
    });
}

fn remove_temporary_file(path: &Path, window_closed: bool) -> std::io::Result<bool> {
    if !window_closed {
        return Ok(false);
    }
    match std::fs::remove_file(path) {
        Ok(()) => Ok(true),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(true),
        Err(error) => Err(error),
    }
}

fn saved_text_contains(path: &Path, marker: &str) -> bool {
    std::fs::read_to_string(path)
        .map(|text| text.contains(marker))
        .unwrap_or(false)
}

fn wait_for_saved_text(path: &Path, marker: &str) -> bool {
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        if saved_text_contains(path, marker) {
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

fn capture_png_verified(content: &ObservationContent) -> bool {
    let ObservationContent::Capture {
        width,
        height,
        png_base64,
        ..
    } = content
    else {
        return false;
    };
    if *width == 0 || *height == 0 {
        return false;
    }
    let Ok(bytes) = BASE64.decode(png_base64) else {
        return false;
    };
    if bytes.len() > vibegrid_app_core::appsnap::MAX_CAPTURE_BYTES {
        return false;
    }
    let Ok(mut reader) = png::Decoder::new(std::io::Cursor::new(bytes)).read_info() else {
        return false;
    };
    if reader.info().width != *width || reader.info().height != *height {
        return false;
    }
    let Some(buffer_size) = reader.output_buffer_size() else {
        return false;
    };
    let mut frame = vec![0; buffer_size];
    reader.next_frame(&mut frame).is_ok()
}

fn text_area(elements: &[UiElement]) -> Option<&UiElement> {
    elements
        .iter()
        .find(|element| element.role == "AXTextArea")
        .or_else(|| {
            elements
                .iter()
                .find(|element| element.role == "AXTextField")
        })
}

async fn exercise(app: AppHandle, webview: WebviewWindow) -> Report {
    let mut report = Report::default();
    let mut temporary_path: Option<PathBuf> = None;
    let mut temporary_title: Option<String> = None;
    let mut temporary_target: Option<TargetWindow> = None;
    let mut temporary_grant: Option<Grant> = None;
    let mut stage = "initial status";
    let window = webview.as_ref().window();
    let result = async {
        let status: ComputerUseStatus =
            computer_use::computer_use_status(window.clone(), app.state::<Arc<ComputerUseHost>>())
                .map_err(|error| error.to_string())?;
        report.platform_supported = status.supported;
        report.permission_granted = status.permission_granted;
        report.accessibility_permission_granted = status.accessibility_permission_granted;
        if !status.supported || !status.permission_granted || !status.accessibility_permission_granted
        {
            return Err(
                "Computer Use needs macOS Screen Recording and Accessibility permissions before this proof can run."
                    .into(),
            );
        }

        stage = "open temporary document";
        let (path, title, target) = open_textedit_document()?;
        temporary_path = Some(path.clone());
        temporary_title = Some(title.clone());
        temporary_target = Some(target.clone());
        report.target_resolved = true;
        report.temporary_document_opened = true;
        let request = GrantRequest {
            caller: "main".into(),
            session_id: SESSION.into(),
            target: target.clone(),
            actions: vec![
                ActionKind::Observe,
                ActionKind::Capture,
                ActionKind::Inspect,
                ActionKind::FocusWindow,
                ActionKind::Move,
                ActionKind::DoubleClick,
                ActionKind::Click,
                ActionKind::Drag,
                ActionKind::Scroll,
                ActionKind::Type,
                ActionKind::KeyPress,
            ],
            ttl_ms: 120_000,
            action_budget: 32,
        };
        let mut approval = {
            let app = app.clone();
            let window = window.clone();
            let request = request.clone();
            tauri::async_runtime::spawn(async move {
                computer_use::computer_use_request_approval(
                    window,
                    app.state::<Arc<ComputerUseHost>>(),
                    request,
                )
                .await
            })
        };
        if let Ok(result) = tokio::time::timeout(Duration::from_secs(1), &mut approval).await {
            return Err(format!(
                "The approval command returned before native confirmation: {result:?}"
            ));
        }
        automate_dialog(&app, "Allow")?;
        let ticket = approval
            .await
            .map_err(|error| error.to_string())?
            .map_err(|error| error.to_string())?;
        report.native_approval_observed = !ticket.is_empty();

        let grant = computer_use::computer_use_grant(
            window.clone(),
            app.state::<Arc<ComputerUseHost>>(),
            request,
            ticket,
        )
        .map_err(|error| error.to_string())?;
        report.grant_redeemed = true;
        temporary_grant = Some(grant.clone());

        let read_request = GrantRequest {
            caller: "main".into(),
            session_id: SESSION.into(),
            target: target.clone(),
            actions: vec![ActionKind::Observe],
            ttl_ms: 120_000,
            action_budget: 2,
        };
        let mut read_approval = {
            let app = app.clone();
            let window = window.clone();
            let request = read_request.clone();
            tauri::async_runtime::spawn(async move {
                computer_use::computer_use_request_approval(
                    window,
                    app.state::<Arc<ComputerUseHost>>(),
                    request,
                )
                .await
            })
        };
        if let Ok(result) = tokio::time::timeout(Duration::from_secs(1), &mut read_approval).await {
            return Err(format!(
                "The read-only approval returned before native confirmation: {result:?}"
            ));
        }
        automate_dialog(&app, "Allow")?;
        let read_ticket = read_approval
            .await
            .map_err(|error| error.to_string())?
            .map_err(|error| error.to_string())?;
        let read_grant = computer_use::computer_use_grant(
            window.clone(),
            app.state::<Arc<ComputerUseHost>>(),
            read_request,
            read_ticket,
        )
        .map_err(|error| error.to_string())?;
        computer_use::computer_use_revoke(
            window.clone(),
            app.state::<Arc<ComputerUseHost>>(),
            read_grant.id.clone(),
        )
        .map_err(|error| error.to_string())?;
        report.settings_revoke_returned = true;
        let revoked_request = ActionRequest {
            grant_id: read_grant.id,
            session_id: SESSION.into(),
            kind: ActionKind::Observe,
            target: target.clone(),
            input: ActionInput::None,
            delivery: ActionDelivery::Background,
        };
        match computer_use::computer_use_observe(
            window.clone(),
            app.state::<Arc<ComputerUseHost>>(),
            revoked_request,
        )
        .await
        {
            Err(ComputerUseError::GrantNotFound) => report.revoked_grant_rejected = true,
            Err(error) => return Err(error.to_string()),
            Ok(_) => {
                return Err("The Settings-revoked grant still authorized an observation.".into())
            }
        }

        stage = "native action sequence";
        let action = |kind: ActionKind| ActionRequest {
            grant_id: grant.id.clone(),
            session_id: SESSION.into(),
            kind,
            target: target.clone(),
            input: ActionInput::None,
            delivery: ActionDelivery::Background,
        };
        let receipt = |observation: &Observation, kind: ActionKind| {
            observation.untrusted()
                && matches!(
                    &observation.content,
                    ObservationContent::Action {
                        target: observed_target,
                        action: observed_action,
                    } if observed_target == &target && *observed_action == kind
                )
        };

        let focus = computer_use::computer_use_action(
            window.clone(),
            app.state::<Arc<ComputerUseHost>>(),
            action(ActionKind::FocusWindow),
        )
        .await
        .map_err(|error| error.to_string())?;
        report.focus_window_returned = receipt(&focus, ActionKind::FocusWindow);

        let observation = computer_use::computer_use_observe(
            window.clone(),
            app.state::<Arc<ComputerUseHost>>(),
            action(ActionKind::Observe),
        )
        .await
        .map_err(|error| error.to_string())?;
        report.observation_returned = observation.untrusted()
            && matches!(
                &observation.content,
                ObservationContent::Windows { windows }
                    if windows.iter().any(|entry| entry.target == target)
            );
        let (point, drag_to) = match &observation.content {
            ObservationContent::Windows { windows } => {
                let bounds = windows
                    .iter()
                    .find(|entry| entry.target == target)
                    .and_then(|entry| entry.bounds.as_ref())
                    .ok_or("The observed TextEdit window had no bounds.")?;
                let x = (bounds.x + bounds.width / 2.0).round() as i32;
                let y = (bounds.y + bounds.height / 2.0).round() as i32;
                let to_x = (x + 20).min((bounds.x + bounds.width - 1.0).floor() as i32);
                let to_y = (y + 20).min((bounds.y + bounds.height - 1.0).floor() as i32);
                ((x, y), (to_x.max(x), to_y.max(y)))
            }
            _ => return Err("The observation did not contain TextEdit window bounds.".into()),
        };

        let capture = computer_use::computer_use_observe(
            window.clone(),
            app.state::<Arc<ComputerUseHost>>(),
            action(ActionKind::Capture),
        )
        .await
        .map_err(|error| error.to_string())?;
        report.capture_returned = capture.untrusted()
            && matches!(
                &capture.content,
                ObservationContent::Capture { width, height, .. }
                    if *width > 0 && *height > 0
            );
        report.capture_png_verified = capture_png_verified(&capture.content);
        focus_proof_webview(&webview, target.pid)?;

        // The element path: address a control instead of a pixel, and take the
        // keyboard route only once its id came from this inspection.
        let inspected = computer_use::computer_use_observe(
            window.clone(),
            app.state::<Arc<ComputerUseHost>>(),
            action(ActionKind::Inspect),
        )
        .await
        .map_err(|error| error.to_string())?;
        let elements = match &inspected.content {
            ObservationContent::Elements { target: inspected_target, elements }
                if inspected_target == &target =>
            {
                elements.clone()
            }
            _ => Vec::new(),
        };
        // TextEdit always exposes a text area or its window, but an empty tree
        // is reported rather than failed: this is one app on one build.
        report.inspect_returned = !elements.is_empty();
        if let Some(field) = text_area(&elements) {
            let mut element_focus_request = action(ActionKind::FocusWindow);
            element_focus_request.input = ActionInput::Element { id: field.id };
            element_focus_request.delivery = ActionDelivery::Background;
            let focused = computer_use::computer_use_action(
                window.clone(),
                app.state::<Arc<ComputerUseHost>>(),
                element_focus_request,
            )
            .await
            .map_err(|error| error.to_string())?;
            report.element_focus_returned = receipt(&focused, ActionKind::FocusWindow);
        }
        if let Some(control) = elements
            .iter()
            .find(|element| element.role == "AXMenuButton")
        {
            let mut element_request = action(ActionKind::Click);
            element_request.input = ActionInput::Element { id: control.id };
            element_request.delivery = ActionDelivery::Background;
            let pressed = computer_use::computer_use_action(
                window.clone(),
                app.state::<Arc<ComputerUseHost>>(),
                element_request,
            )
            .await
            .map_err(|error| error.to_string())?;
            report.element_press_returned = receipt(&pressed, ActionKind::Click);
            let own_pid = std::process::id() as i32;
            report.background_delivery_kept_focus = report.element_press_returned
                && vibegrid_app_core::appsnap::macos::frontmost()
                    .is_some_and(|app| app.pid == own_pid && app.pid != target.pid);
            let mut dismiss_request = action(ActionKind::KeyPress);
            dismiss_request.input = ActionInput::Key {
                value: "escape".into(),
            };
            let _ = computer_use::computer_use_action(
                window.clone(),
                app.state::<Arc<ComputerUseHost>>(),
                dismiss_request,
            )
            .await
            .map_err(|error| error.to_string())?;
        }

        let mut move_request = action(ActionKind::Move);
        move_request.input = ActionInput::Point {
            x: point.0,
            y: point.1,
        };
        let moved = computer_use::computer_use_action(
            window.clone(),
            app.state::<Arc<ComputerUseHost>>(),
            move_request,
        )
        .await
        .map_err(|error| error.to_string())?;
        report.move_returned = receipt(&moved, ActionKind::Move);

        let mut double_click_request = action(ActionKind::DoubleClick);
        double_click_request.input = ActionInput::Point {
            x: point.0,
            y: point.1,
        };
        let double_click = computer_use::computer_use_action(
            window.clone(),
            app.state::<Arc<ComputerUseHost>>(),
            double_click_request,
        )
        .await
        .map_err(|error| error.to_string())?;
        report.double_click_returned = receipt(&double_click, ActionKind::DoubleClick);

        let mut click_request = action(ActionKind::Click);
        click_request.input = ActionInput::Point {
            x: point.0,
            y: point.1,
        };
        let clicked = computer_use::computer_use_action(
            window.clone(),
            app.state::<Arc<ComputerUseHost>>(),
            click_request,
        )
        .await
        .map_err(|error| error.to_string())?;
        report.click_returned = receipt(&clicked, ActionKind::Click);

        let mut drag_request = action(ActionKind::Drag);
        drag_request.input = ActionInput::Drag {
            from_x: point.0,
            from_y: point.1,
            to_x: drag_to.0,
            to_y: drag_to.1,
        };
        let dragged = computer_use::computer_use_action(
            window.clone(),
            app.state::<Arc<ComputerUseHost>>(),
            drag_request,
        )
        .await
        .map_err(|error| error.to_string())?;
        report.drag_returned = receipt(&dragged, ActionKind::Drag);

        let mut scroll_request = action(ActionKind::Scroll);
        scroll_request.input = ActionInput::Scroll {
            delta_x: 0,
            delta_y: -1,
        };
        let scrolled = computer_use::computer_use_action(
            window.clone(),
            app.state::<Arc<ComputerUseHost>>(),
            scroll_request,
        )
        .await
        .map_err(|error| error.to_string())?;
        report.scroll_returned = receipt(&scrolled, ActionKind::Scroll);

        let _ = computer_use::computer_use_action(
            window.clone(),
            app.state::<Arc<ComputerUseHost>>(),
            action(ActionKind::FocusWindow),
        )
        .await
        .map_err(|error| error.to_string())?;
        let refocused = computer_use::computer_use_observe(
            window.clone(),
            app.state::<Arc<ComputerUseHost>>(),
            action(ActionKind::Inspect),
        )
        .await
        .map_err(|error| error.to_string())?;
        let ObservationContent::Elements {
            target: refocused_target,
            elements,
        } = &refocused.content
        else {
            return Err("The pre-typing inspection did not return elements.".into());
        };
        if refocused_target != &target {
            return Err("The pre-typing inspection returned another window.".into());
        }
        let field = text_area(elements).ok_or("The pre-typing inspection had no text field.")?;
        let mut refocus_request = action(ActionKind::FocusWindow);
        refocus_request.input = ActionInput::Element { id: field.id };
        refocus_request.delivery = ActionDelivery::Background;
        let _ = computer_use::computer_use_action(
            window.clone(),
            app.state::<Arc<ComputerUseHost>>(),
            refocus_request,
        )
        .await
        .map_err(|error| error.to_string())?;

        let marker = format!("VibeGrid Computer Use proof {} ✓", Uuid::new_v4().simple());
        let mut type_request = action(ActionKind::Type);
        type_request.input = ActionInput::Text {
            value: marker.clone(),
        };
        let typed = computer_use::computer_use_action(
            window.clone(),
            app.state::<Arc<ComputerUseHost>>(),
            type_request,
        )
        .await
        .map_err(|error| error.to_string())?;
        report.type_returned = receipt(&typed, ActionKind::Type);
        tokio::time::sleep(Duration::from_millis(250)).await;
        let typed_observation = computer_use::computer_use_observe(
            window.clone(),
            app.state::<Arc<ComputerUseHost>>(),
            action(ActionKind::Inspect),
        )
        .await
        .map_err(|error| error.to_string())?;
        report.typed_text_observed = matches!(
            &typed_observation.content,
            ObservationContent::Elements { target: typed_target, elements }
                if typed_target == &target && elements.iter().any(|element| {
                    element.role == "AXTextArea"
                        && element.value.contains(&marker)
                })
        );

        stage = "focus before save";
        let _ = computer_use::computer_use_action(
            window.clone(),
            app.state::<Arc<ComputerUseHost>>(),
            action(ActionKind::FocusWindow),
        )
        .await
        .map_err(|error| error.to_string())?;
        stage = "save temporary document";
        let mut save_request = action(ActionKind::KeyPress);
        save_request.input = ActionInput::Key {
            value: "cmd+s".into(),
        };
        let saved = computer_use::computer_use_action(
            window.clone(),
            app.state::<Arc<ComputerUseHost>>(),
            save_request,
        )
        .await
        .map_err(|error| error.to_string())?;
        if !receipt(&saved, ActionKind::KeyPress) {
            return Err("The save shortcut did not return an action receipt.".into());
        }
        report.saved_text_verified = wait_for_saved_text(&path, &marker);

        stage = "focus after save";
        let _ = computer_use::computer_use_action(
            window.clone(),
            app.state::<Arc<ComputerUseHost>>(),
            action(ActionKind::FocusWindow),
        )
        .await
        .map_err(|error| error.to_string())?;
        stage = "close temporary document";
        let mut close_request = action(ActionKind::KeyPress);
        close_request.input = ActionInput::Key {
            value: "cmd+w".into(),
        };
        let closed = computer_use::computer_use_action(
            window.clone(),
            app.state::<Arc<ComputerUseHost>>(),
            close_request,
        )
        .await
        .map_err(|error| error.to_string())?;
        if !receipt(&closed, ActionKind::KeyPress) {
            return Err("The close shortcut did not return an action receipt.".into());
        }
        report.temporary_window_closed = wait_for_document_close(&title, &target);
        if !report.temporary_window_closed {
            return Err("The exact temporary TextEdit window did not close.".into());
        }
        if !report.saved_text_verified {
            return Err("The typed marker was not verified in the saved temporary document.".into());
        }

        stage = "kill and re-arm";
        let killed =
            computer_use::computer_use_kill(window.clone(), app.state::<Arc<ComputerUseHost>>())
                .map_err(|error| error.to_string())?;
        report.kill_engaged = killed.killed && killed.grants.is_empty();

        let mut rearm = {
            let app = app.clone();
            let window = window.clone();
            tauri::async_runtime::spawn(async move {
                computer_use::computer_use_request_rearm(
                    window,
                    app.state::<Arc<ComputerUseHost>>(),
                )
                .await
            })
        };
        if let Ok(result) = tokio::time::timeout(Duration::from_secs(1), &mut rearm).await {
            return Err(format!(
                "The re-arm command returned before native confirmation: {result:?}"
            ));
        }
        automate_dialog(&app, "Re-arm")?;
        let rearmed = rearm
            .await
            .map_err(|error| error.to_string())?
            .map_err(|error| error.to_string())?;
        report.rearm_confirmed = !rearmed.killed && rearmed.grants.is_empty();
        match computer_use::computer_use_observe(
            window.clone(),
            app.state::<Arc<ComputerUseHost>>(),
            action(ActionKind::Observe),
        )
        .await
        {
            Err(ComputerUseError::GrantNotFound) => report.stale_grant_rejected = true,
            Err(error) => return Err(error.to_string()),
            Ok(_) => {
                return Err("The pre-kill grant still authorized an observation after re-arm.".into())
            }
        }
        Ok::<(), String>(())
    }
    .await;
    if let Err(error) = result {
        report.error = Some(format!("{stage}: {error}"));
    }
    if !report.temporary_window_closed {
        if let (Some(title), Some(target)) = (temporary_title, temporary_target) {
            report.temporary_window_closed = if !document_window_exists(&title, &target) {
                true
            } else if let Some(grant) = temporary_grant {
                match cleanup_temporary_document(&app, &window, &grant, &title, &target).await {
                    Ok(()) => true,
                    Err(error) => {
                        append_error(
                            &mut report,
                            format!("temporary document cleanup failed: {error}"),
                        );
                        false
                    }
                }
            } else {
                append_error(
                    &mut report,
                    "The temporary document remained open without an approved cleanup grant."
                        .into(),
                );
                false
            };
        }
    }
    if let Some(path) = temporary_path {
        match remove_temporary_file(&path, report.temporary_window_closed) {
            Ok(removed) => report.temporary_file_removed = removed,
            Err(error) => append_error(
                &mut report,
                format!("The temporary document could not be removed: {error}"),
            ),
        }
        if !report.temporary_file_removed {
            append_error(
                &mut report,
                format!("The temporary document was retained at {}.", path.display()),
            );
        }
    }
    report
}

pub fn run(context: tauri::Context) -> Result<Value, String> {
    let (sender, receiver) = mpsc::channel::<Report>();
    let app = tauri::Builder::default()
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(crate::hotkeys::dispatched)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .setup(move |app| {
            computer_use::init(app.handle());
            let window = WebviewWindowBuilder::new(
                app.handle(),
                "main",
                WebviewUrl::External(
                    "about:blank"
                        .parse::<tauri::Url>()
                        .map_err(|error| error.to_string())?,
                ),
            )
            .title("VibeGrid Computer Use runtime proof")
            .inner_size(720.0, 520.0)
            .visible(true)
            .build()?;
            let _ = window.show();
            let _ = window.set_focus();
            let proof_app = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let report = exercise(proof_app.clone(), window).await;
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
    let value = serde_json::to_value(&report).map_err(|error| error.to_string())?;
    if code != 0 || !report.passed() {
        return Err(format!(
            "Computer Use runtime proof failed (exit code {code}): {value}"
        ));
    }
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn png_proof_requires_a_complete_frame_with_matching_dimensions() {
        let bytes = png_bytes(32, 32);
        assert!(bytes.len() > 1_024);
        let encoded = BASE64.encode(&bytes);
        assert!(capture_png_verified(&capture(32, 32, &encoded)));
        assert!(!capture_png_verified(&capture(31, 32, &encoded)));
        assert!(!capture_png_verified(&capture(32, 33, &encoded)));
        assert!(!capture_png_verified(&capture(
            32,
            32,
            &BASE64.encode(&bytes[..bytes.len() - 16]),
        )));
        assert!(!capture_png_verified(&capture(
            32,
            32,
            &BASE64.encode(corrupt_idat(bytes)),
        )));
    }

    fn capture(width: u32, height: u32, png_base64: &str) -> ObservationContent {
        ObservationContent::Capture {
            target: TargetWindow {
                window_id: 42,
                pid: 200,
                bundle_id: "com.apple.TextEdit".into(),
            },
            width,
            height,
            png_base64: png_base64.into(),
        }
    }

    fn png_bytes(width: u32, height: u32) -> Vec<u8> {
        let mut output = Cursor::new(Vec::new());
        let mut encoder = png::Encoder::new(&mut output, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().unwrap();
        let mut state = 0x9e37_79b9u32;
        let pixels: Vec<u8> = (0..width * height * 4)
            .map(|_| {
                state ^= state << 13;
                state ^= state >> 17;
                state ^= state << 5;
                state as u8
            })
            .collect();
        writer.write_image_data(&pixels).unwrap();
        writer.finish().unwrap();
        output.into_inner()
    }

    fn corrupt_idat(mut bytes: Vec<u8>) -> Vec<u8> {
        let mut offset = 8;
        while offset + 12 <= bytes.len() {
            let length = u32::from_be_bytes(bytes[offset..offset + 4].try_into().unwrap()) as usize;
            if &bytes[offset + 4..offset + 8] == b"IDAT" {
                bytes[offset + 8] ^= 0xff;
                let crc = crc32(&bytes[offset + 4..offset + 8 + length]);
                bytes[offset + 8 + length..offset + 12 + length]
                    .copy_from_slice(&crc.to_be_bytes());
                return bytes;
            }
            offset += length + 12;
        }
        panic!("PNG had no IDAT chunk");
    }

    fn crc32(bytes: &[u8]) -> u32 {
        let mut crc = u32::MAX;
        for byte in bytes {
            crc ^= u32::from(*byte);
            for _ in 0..8 {
                crc = (crc >> 1) ^ (0xedb8_8320 & (0u32.wrapping_sub(crc & 1)));
            }
        }
        !crc
    }

    #[test]
    fn cleanup_retains_the_backing_file_until_the_document_window_closes() {
        let path = std::env::temp_dir().join(format!(
            "vibegrid-computer-use-cleanup-test-{}.txt",
            Uuid::new_v4().simple()
        ));
        std::fs::write(&path, "retain me").unwrap();
        assert!(!remove_temporary_file(&path, false).unwrap());
        assert!(path.exists());
        assert!(remove_temporary_file(&path, true).unwrap());
        assert!(!path.exists());
    }

    #[test]
    fn cleanup_failure_preserves_the_original_error() {
        let mut report = Report {
            error: Some("native approval failed".into()),
            ..Report::default()
        };
        append_error(&mut report, "temporary document cleanup failed".into());
        assert_eq!(
            report.error.as_deref(),
            Some("native approval failed; temporary document cleanup failed")
        );
    }

    #[test]
    fn a_failed_report_cannot_pass_without_native_revoke_and_stale_grant_checks() {
        let mut report = complete_report();
        report.settings_revoke_returned = false;
        assert!(!Report::passed(&report));
        report.settings_revoke_returned = true;
        report.revoked_grant_rejected = false;
        assert!(!Report::passed(&report));
        report.revoked_grant_rejected = true;
        assert!(Report::passed(&report));
    }

    #[test]
    fn a_failed_report_cannot_pass_with_a_missing_stale_grant_check() {
        let mut report = complete_report();
        report.stale_grant_rejected = false;
        assert!(!Report::passed(&report));
        report.stale_grant_rejected = true;
        assert!(Report::passed(&report));
    }

    #[test]
    fn cleanup_only_confirms_a_document_that_is_still_open() {
        assert_eq!(document_cleanup_action(false, false), DocumentCleanup::Done);
        assert_eq!(
            document_cleanup_action(true, false),
            DocumentCleanup::RequestClose
        );
        assert_eq!(
            document_cleanup_action(true, true),
            DocumentCleanup::Confirm
        );
    }

    #[test]
    fn a_failed_report_cannot_pass_without_verified_input_and_cleanup() {
        let mut report = complete_report();
        report.type_returned = false;
        assert!(!Report::passed(&report));
        report.type_returned = true;
        report.typed_text_observed = false;
        assert!(!Report::passed(&report));
        report.typed_text_observed = true;
        report.saved_text_verified = false;
        assert!(!Report::passed(&report));
        report.saved_text_verified = true;
        report.temporary_window_closed = false;
        assert!(!Report::passed(&report));
        report.temporary_window_closed = true;
        report.temporary_file_removed = false;
        assert!(!Report::passed(&report));
    }

    #[test]
    fn a_failed_report_cannot_pass_without_verified_background_element_control() {
        let mut report = complete_report();
        report.inspect_returned = false;
        assert!(!Report::passed(&report));
        report.inspect_returned = true;
        report.element_focus_returned = false;
        assert!(!Report::passed(&report));
        report.element_focus_returned = true;
        report.element_press_returned = false;
        assert!(!Report::passed(&report));
        report.element_press_returned = true;
        report.background_delivery_kept_focus = false;
        assert!(!Report::passed(&report));
    }

    fn complete_report() -> Report {
        Report {
            platform_supported: true,
            permission_granted: true,
            accessibility_permission_granted: true,
            target_resolved: true,
            temporary_document_opened: true,
            native_approval_observed: true,
            grant_redeemed: true,
            settings_revoke_returned: true,
            revoked_grant_rejected: true,
            focus_window_returned: true,
            observation_returned: true,
            capture_returned: true,
            capture_png_verified: true,
            inspect_returned: true,
            element_focus_returned: true,
            element_press_returned: true,
            background_delivery_kept_focus: true,
            move_returned: true,
            double_click_returned: true,
            click_returned: true,
            drag_returned: true,
            scroll_returned: true,
            type_returned: true,
            typed_text_observed: true,
            saved_text_verified: true,
            temporary_window_closed: true,
            temporary_file_removed: true,
            kill_engaged: true,
            stale_grant_rejected: true,
            rearm_confirmed: true,
            error: None,
        }
    }
}
