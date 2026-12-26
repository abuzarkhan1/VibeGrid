use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;

use tauri::{AppHandle, Emitter, EventTarget, Manager, WebviewWindowBuilder, Window};

static WINDOW_COUNTER: AtomicU32 = AtomicU32::new(1);

pub const QUICK_COMPOSER_LABEL: &str = "quick-composer";
pub const QUICK_COMPOSER_GIT_LABEL: &str = "quick-composer-git";
pub const MONO_CHAT_PREFIX: &str = "mono-chat-";
static ALLOW_EXIT: AtomicBool = AtomicBool::new(false);

const QUIT_POLL: &str = "quit_poll";
const QUIT_CONFIRM: &str = "quit_confirm";
const QUIT_COMMIT: &str = "quit_commit";
const QUIT_ABORTED: &str = "quit_aborted";

const POLL_TIMEOUT: Duration = Duration::from_secs(2);
const COMMIT_TIMEOUT: Duration = Duration::from_secs(10);
const CONFIRM_TIMEOUT: Duration = Duration::from_secs(300);

#[derive(Clone, Copy, PartialEq)]
enum Stage {
    Polling,
    Confirming,
    Committing,
}

struct QuitRun {
    id: u32,
    stage: Stage,
    pending: HashSet<String>,
    replied: HashSet<String>,
    in_flight: u32,
    chats: Vec<String>,
    prompt: Option<String>,
}

static QUIT_RUN: Mutex<Option<QuitRun>> = Mutex::new(None);
static QUIT_COUNTER: AtomicU32 = AtomicU32::new(1);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct QuitConfirm {
    id: u32,
    in_flight: u32,
    chats: Vec<String>,
}

pub fn open_new_window(app: &AppHandle) -> Result<(), String> {
    open_session_window(app, true).map(|_| ())
}

fn configure_session_window(config: &mut tauri::utils::config::WindowConfig, reveal: bool) {
    config.visible = reveal;
    config.focus = reveal;
}

pub fn open_session_window(app: &AppHandle, reveal: bool) -> Result<Window, String> {
    let mut config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == "main")
        .ok_or("missing main window config")?
        .clone();

    configure_session_window(&mut config, reveal);
    let id = WINDOW_COUNTER.fetch_add(1, Ordering::Relaxed);
    config.label = if reveal {
        format!("window-{id}")
    } else {
        format!("quick-session-{}", uuid::Uuid::new_v4())
    };

    let build = || {
        WebviewWindowBuilder::from_config(app, &config)
            .map_err(|err| err.to_string())?
            .build()
            .map_err(|err| err.to_string())
    };
    #[cfg(target_os = "macos")]
    let built = if reveal {
        build()?
    } else {
        crate::macos_background::without_activation(build)?
    };
    #[cfg(not(target_os = "macos"))]
    let built = build()?;
    // EXTERNAL(Tauri): When a workspace window hosts child webviews (such as browser panes),
    // only the Window handle remains resolvable rather than WebviewWindow.
    let window = app
        .get_window(built.label())
        .ok_or_else(|| "missing session window".to_string())?;

    #[cfg(target_os = "macos")]
    crate::macos::install(&window);

    #[cfg(not(target_os = "macos"))]
    {
        let _ = window.set_decorations(false);
        let _ = window.set_shadow(true);
    }

    if reveal {
        let _ = window.set_focus();
    }
    Ok(window)
}

#[tauri::command]
pub fn hide_window(window: Window) -> Result<(), String> {
    window.hide().map_err(|err| err.to_string())
}

// EXTERNAL(Tauri): Calling Window::close re-emits CloseRequested and would loop inside a close
// handler, whereas Window::destroy bypasses it.
#[tauri::command]
pub fn destroy_window(window: Window) -> Result<(), String> {
    window.destroy().map_err(|err| err.to_string())
}

pub fn is_workspace_window(label: &str) -> bool {
    label != QUICK_COMPOSER_LABEL
        && label != QUICK_COMPOSER_GIT_LABEL
        && label != "canvas-render-worker"
        && label != "mono-chat"
        && !label.starts_with(MONO_CHAT_PREFIX)
        && label != "crew-dynamic-island"
        && label != "crew-agent-dock"
        && label != "crew-screen-ask"
        && !label.starts_with("crew-detached-")
}

pub fn workspace_windows(app: &AppHandle) -> Vec<Window> {
    let mut windows: Vec<Window> = app
        .windows()
        .into_values()
        .filter(|window| is_workspace_window(window.label()))
        .collect();
    windows.sort_by(|a, b| a.label().cmp(b.label()));
    windows
}

pub(crate) fn select_primary_window_label(candidates: &[(&str, bool, bool)]) -> Option<String> {
    if let Some((label, _, _)) = candidates.iter().find(|(_, focused, _)| *focused) {
        return Some((*label).to_string());
    }
    if let Some((label, _, _)) = candidates.iter().find(|(_, _, visible)| *visible) {
        return Some((*label).to_string());
    }
    candidates.first().map(|(label, _, _)| (*label).to_string())
}

pub fn primary_workspace_window(app: &AppHandle) -> Option<Window> {
    let windows = workspace_windows(app);
    let specs: Vec<(&str, bool, bool)> = windows
        .iter()
        .map(|w| {
            (
                w.label(),
                w.is_focused().unwrap_or(false),
                w.is_visible().unwrap_or(false),
            )
        })
        .collect();
    let chosen = select_primary_window_label(&specs)?;
    windows.into_iter().find(|w| w.label() == chosen)
}

fn workspace_labels(app: &AppHandle) -> Vec<String> {
    workspace_windows(app)
        .iter()
        .map(|window| window.label().to_string())
        .collect()
}

pub fn show_hidden_or_open_new(app: &AppHandle) -> Result<(), String> {
    let windows = workspace_windows(app);
    if windows.is_empty() {
        return open_new_window(app);
    }
    for window in &windows {
        let _ = window.unminimize();
        let _ = window.show();
    }
    windows
        .first()
        .ok_or_else(|| "missing window".to_string())?
        .set_focus()
        .map_err(|err| err.to_string())
}

// EXTERNAL(tauri-plugin-window-state): tauri-plugin-window-state can restore a window as hidden
// on launch if the app previously quit while hidden.
pub fn ensure_launch_window_visible(app: &AppHandle) {
    let windows = workspace_windows(app);
    if windows.is_empty() {
        return;
    }
    let any_visible = windows
        .iter()
        .any(|window| window.is_visible().unwrap_or(false));
    if any_visible {
        return;
    }
    let _ = show_hidden_or_open_new(app);
}

pub fn allow_exit() -> bool {
    ALLOW_EXIT.load(Ordering::SeqCst)
}

#[derive(Debug, PartialEq)]
enum Next {
    Wait,
    Confirm,
    Exit,
    Abort,
}

fn begin_run(slot: &mut Option<QuitRun>, id: u32, labels: Vec<String>) -> bool {
    if slot.is_some() {
        return false;
    }
    *slot = Some(QuitRun {
        id,
        stage: Stage::Polling,
        pending: labels.into_iter().collect(),
        replied: HashSet::new(),
        in_flight: 0,
        chats: Vec::new(),
        prompt: None,
    });
    true
}

fn record_reply(
    slot: &mut Option<QuitRun>,
    id: u32,
    label: &str,
    in_flight: u32,
    chats: Vec<String>,
) -> Next {
    let Some(run) = slot.as_mut() else {
        return Next::Wait;
    };
    if run.id != id || run.stage != Stage::Polling {
        return Next::Wait;
    }
    run.pending.remove(label);
    run.replied.insert(label.to_string());
    run.in_flight += in_flight;
    run.chats.extend(chats);
    if run.pending.is_empty() {
        Next::Confirm
    } else {
        Next::Wait
    }
}

fn close_poll(slot: &mut Option<QuitRun>, id: u32) -> Option<u32> {
    let run = slot
        .as_mut()
        .filter(|run| run.id == id && run.stage == Stage::Polling)?;
    run.in_flight += run.pending.len() as u32;
    run.pending.clear();
    run.stage = Stage::Confirming;
    Some(run.in_flight)
}

fn open_commit(slot: &mut Option<QuitRun>, id: u32, labels: Vec<String>) -> bool {
    let Some(run) = slot.as_mut().filter(|run| run.id == id) else {
        return false;
    };
    run.stage = Stage::Committing;
    run.pending = labels.into_iter().collect();
    true
}

fn record_ready(slot: &mut Option<QuitRun>, id: u32, label: &str) -> Next {
    let Some(run) = slot.as_mut() else {
        return Next::Wait;
    };
    if run.id != id || run.stage != Stage::Committing {
        return Next::Wait;
    }
    run.pending.remove(label);
    if run.pending.is_empty() {
        *slot = None;
        Next::Exit
    } else {
        Next::Wait
    }
}

fn drop_window(slot: &mut Option<QuitRun>, label: &str) -> Next {
    let Some(run) = slot.as_mut() else {
        return Next::Wait;
    };
    if run.stage == Stage::Confirming {
        return if run.prompt.as_deref() == Some(label) {
            Next::Abort
        } else {
            Next::Wait
        };
    }
    run.pending.remove(label);
    if !run.pending.is_empty() {
        return Next::Wait;
    }
    if run.stage == Stage::Polling {
        Next::Confirm
    } else {
        *slot = None;
        Next::Exit
    }
}

fn take_run(slot: &mut Option<QuitRun>, id: u32, stage: Stage) -> Option<QuitRun> {
    if !slot
        .as_ref()
        .is_some_and(|run| run.id == id && run.stage == stage)
    {
        return None;
    }
    slot.take()
}

fn consume_run(app: &AppHandle, id: u32, stage: Stage) -> Option<bool> {
    let mut guard = QUIT_RUN.lock().unwrap();
    take_run(&mut guard, id, stage)?;
    Some(crate::app_update::restart_pending(app))
}

pub fn request_quit(app: &AppHandle) {
    if crate::crew_reliability::intercept_quit_if_needed(app) {
        return;
    }
    let labels = workspace_labels(app);
    if labels.is_empty() {
        let restart = crate::app_update::restart_pending(app);
        confirm_quit(app.clone(), restart);
        return;
    }
    let id = QUIT_COUNTER.fetch_add(1, Ordering::Relaxed);
    if !begin_run(&mut QUIT_RUN.lock().unwrap(), id, labels) {
        resurface_prompt(app);
        return;
    }
    let _ = app.emit(QUIT_POLL, id);
    watch_stage(app, id, Stage::Polling, POLL_TIMEOUT);
}

#[tauri::command]
pub fn quit_poll_reply(
    app: AppHandle,
    window: Window,
    id: u32,
    in_flight: u32,
    chats: Vec<String>,
) {
    let next = record_reply(
        &mut QUIT_RUN.lock().unwrap(),
        id,
        window.label(),
        in_flight,
        chats,
    );
    if next == Next::Confirm {
        start_confirm(&app, id);
    }
}

fn resurface_prompt(app: &AppHandle) {
    let label = {
        let guard = QUIT_RUN.lock().unwrap();
        let Some(run) = guard.as_ref() else { return };
        if run.stage != Stage::Confirming {
            return;
        }
        run.prompt.clone()
    };
    let Some(window) = label.and_then(|label| app.get_window(&label)) else {
        return;
    };
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

#[tauri::command]
pub fn quit_decision(app: AppHandle, window: Window, id: u32, confirmed: bool) {
    {
        let guard = QUIT_RUN.lock().unwrap();
        let Some(run) = guard.as_ref() else { return };
        if run.id != id || run.stage != Stage::Confirming {
            return;
        }
        if run.prompt.as_deref() != Some(window.label()) {
            return;
        }
    }
    if confirmed {
        start_commit(&app, id);
    } else {
        abort_run(&app, id, Stage::Confirming, None);
    }
}

#[tauri::command]
pub fn quit_ready(app: AppHandle, window: Window, id: u32, persisted: bool) {
    if !persisted {
        abort_run(
            &app,
            id,
            Stage::Committing,
            Some("Could not save your workspace. Restart again when it is saved."),
        );
        return;
    }
    let exit = {
        let mut guard = QUIT_RUN.lock().unwrap();
        let next = record_ready(&mut guard, id, window.label());
        if next == Next::Exit {
            Some(crate::app_update::restart_pending(&app))
        } else {
            None
        }
    };
    if let Some(restart) = exit {
        confirm_quit(app, restart);
    }
}

pub fn forget_quit_window(app: &AppHandle, label: &str) {
    let (id, next, restart) = {
        let mut guard = QUIT_RUN.lock().unwrap();
        let Some(id) = guard.as_ref().map(|run| run.id) else {
            return;
        };
        let next = drop_window(&mut guard, label);
        let restart = next == Next::Exit && crate::app_update::restart_pending(app);
        (id, next, restart)
    };
    match next {
        Next::Confirm => start_confirm(app, id),
        Next::Exit => confirm_quit(app.clone(), restart),
        Next::Abort => abort_run(app, id, Stage::Confirming, None),
        Next::Wait => {}
    }
}

fn start_confirm(app: &AppHandle, id: u32) {
    let Some(in_flight) = close_poll(&mut QUIT_RUN.lock().unwrap(), id) else {
        return;
    };
    if in_flight == 0 {
        start_commit(app, id);
        return;
    }
    if workspace_windows(app).is_empty() {
        if let Some(restart) = consume_run(app, id, Stage::Confirming) {
            confirm_quit(app.clone(), restart);
        }
        return;
    }
    let _ = show_hidden_or_open_new(app);
    let (replied, chats) = {
        let guard = QUIT_RUN.lock().unwrap();
        guard
            .as_ref()
            .filter(|run| run.id == id)
            .map(|run| (run.replied.clone(), run.chats.clone()))
            .unwrap_or_default()
    };
    let Some(label) = prompt_window(app, &replied) else {
        if let Some(restart) = consume_run(app, id, Stage::Confirming) {
            confirm_quit(app.clone(), restart);
        }
        return;
    };
    if let Some(run) = QUIT_RUN.lock().unwrap().as_mut() {
        if run.id == id {
            run.prompt = Some(label.clone());
        }
    }
    let payload = QuitConfirm {
        id,
        in_flight,
        chats,
    };
    if app
        .emit_to(EventTarget::webview_window(&label), QUIT_CONFIRM, payload)
        .is_err()
    {
        abort_run(app, id, Stage::Confirming, None);
        return;
    }
    watch_stage(app, id, Stage::Confirming, CONFIRM_TIMEOUT);
}

fn start_commit(app: &AppHandle, id: u32) {
    let labels = workspace_labels(app);
    let empty = labels.is_empty();
    if !open_commit(&mut QUIT_RUN.lock().unwrap(), id, labels) {
        return;
    }
    if empty {
        if let Some(restart) = consume_run(app, id, Stage::Committing) {
            confirm_quit(app.clone(), restart);
        }
        return;
    }
    let _ = app.emit(QUIT_COMMIT, id);
    watch_stage(app, id, Stage::Committing, COMMIT_TIMEOUT);
}

fn prompt_window(app: &AppHandle, replied: &HashSet<String>) -> Option<String> {
    let windows = app.windows();
    let labels = workspace_labels(app);
    let answered: Vec<String> = labels
        .iter()
        .filter(|label| replied.contains(*label))
        .cloned()
        .collect();
    let pool = if answered.is_empty() {
        &labels
    } else {
        &answered
    };
    let focused = pool.iter().find(|label| {
        windows
            .get(*label)
            .is_some_and(|window| window.is_focused().unwrap_or(false))
    });
    if let Some(label) = focused {
        return Some(label.clone());
    }
    let visible = pool.iter().find(|label| {
        windows
            .get(*label)
            .is_some_and(|window| window.is_visible().unwrap_or(false))
    });
    if let Some(label) = visible {
        return Some(label.clone());
    }
    pool.first().cloned()
}

fn watch_stage(app: &AppHandle, id: u32, stage: Stage, wait: Duration) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(wait);
        let stalled = QUIT_RUN
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(|run| run.id == id && run.stage == stage);
        if !stalled {
            return;
        }
        match stage {
            Stage::Polling => start_confirm(&app, id),
            Stage::Committing => {
                let Some(restart) = consume_run(&app, id, Stage::Committing) else {
                    return;
                };
                if restart {
                    crate::app_update::defer_restart(
                        &app,
                        Some("Workspace save timed out. Try restarting again."),
                    );
                    let _ = app.emit(QUIT_ABORTED, ());
                } else {
                    confirm_quit(app, false);
                }
            }
            Stage::Confirming => abort_run(&app, id, Stage::Confirming, None),
        }
    });
}

pub(crate) fn emit_quit_aborted(app: &AppHandle) {
    let _ = app.emit(QUIT_ABORTED, ());
}

fn abort_run(app: &AppHandle, id: u32, stage: Stage, error: Option<&str>) {
    let cleared = {
        let mut guard = QUIT_RUN.lock().unwrap();
        if take_run(&mut guard, id, stage).is_none() {
            return;
        }
        crate::app_update::defer_restart(app, error);
        true
    };
    if cleared {
        crate::crew_reliability::reset_quit_bypass(app);
        emit_quit_aborted(app);
    }
}

pub(crate) fn cleanup_before_exit(app: &AppHandle) {
    // EXTERNAL(macOS / Tauri): A macOS terminate path that skips the run loop will not reach
    // Tauri's RunEvent::Exit, requiring explicit child reaping before exit.
    if let Some(host) = app.try_state::<crate::harness::HarnessHost>() {
        host.kill_all();
    }
    if let Some(host) = app.try_state::<crate::pty::PtyHost>() {
        host.kill_all();
    }
}

// EXTERNAL(tauri-plugin-window-state): Windows must be shown before quitting so
// tauri-plugin-window-state does not persist them as hidden for the next launch.
pub fn confirm_quit(app: AppHandle, restart: bool) {
    for window in workspace_windows(&app) {
        let _ = window.show();
    }
    cleanup_before_exit(&app);
    if restart {
        if let Err(error) = crate::app_update::install_pending(&app) {
            crate::app_update::defer_restart(&app, Some(&error));
            let _ = app.emit(QUIT_ABORTED, ());
            return;
        }
    }
    ALLOW_EXIT.store(true, Ordering::SeqCst);
    if restart {
        app.request_restart();
    } else {
        app.exit(0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // EXTERNAL(Tauri): Tauri's WebviewWindow command argument fails its downcast once a window
    // hosts child webviews, so commands must accept Window instead.
    #[test]
    fn commands_ask_for_a_window_not_a_webview_window() {
        fn sources(dir: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
            for entry in std::fs::read_dir(dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    sources(&path, out);
                } else if path.extension().is_some_and(|ext| ext == "rs") {
                    out.push(path);
                }
            }
        }

        let mut files = Vec::new();
        sources(
            &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src"),
            &mut files,
        );
        let mut offenders = Vec::new();
        for file in files {
            let source = std::fs::read_to_string(&file).unwrap();
            let mut rest = source.as_str();
            while let Some(index) = rest.find("#[tauri::command]") {
                let after = &rest[index..];
                let signature = after.split_once('{').map_or(after, |(head, _)| head);
                let compact: String = signature.chars().filter(|c| !c.is_whitespace()).collect();
                if compact.contains("window:WebviewWindow")
                    || compact.contains("window:tauri::WebviewWindow")
                {
                    offenders.push(file.display().to_string());
                    break;
                }
                rest = &after["#[tauri::command]".len()..];
            }
        }
        assert!(
            offenders.is_empty(),
            "these commands break while a child webview exists: {offenders:?}"
        );
    }

    #[test]
    fn floating_mono_windows_are_excluded_from_workspace_lifecycle() {
        assert!(is_workspace_window("main"));
        assert!(is_workspace_window("session-123"));
        assert!(!is_workspace_window("mono-chat-first"));
        assert!(!is_workspace_window("mono-chat-second"));
        assert!(!is_workspace_window(QUICK_COMPOSER_LABEL));
        assert!(!is_workspace_window(QUICK_COMPOSER_GIT_LABEL));
        assert!(!is_workspace_window("canvas-render-worker"));
    }

    #[test]
    fn background_session_creation_overrides_main_windows_visible_and_focus_defaults() {
        let mut config = tauri::utils::config::WindowConfig {
            visible: true,
            focus: true,
            ..Default::default()
        };
        configure_session_window(&mut config, false);
        assert!(!config.visible);
        assert!(!config.focus);
    }

    #[test]
    fn explicit_reveal_creates_a_visible_focused_session_window() {
        let mut config = tauri::utils::config::WindowConfig {
            visible: false,
            focus: false,
            ..Default::default()
        };
        configure_session_window(&mut config, true);
        assert!(config.visible);
        assert!(config.focus);
    }

    fn polling(labels: &[&str]) -> Option<QuitRun> {
        let mut slot = None;
        let owned = labels.iter().map(|label| label.to_string()).collect();
        assert!(begin_run(&mut slot, 1, owned));
        slot
    }

    fn in_flight(slot: &Option<QuitRun>) -> Option<u32> {
        slot.as_ref().map(|run| run.in_flight)
    }

    #[test]
    fn one_window_answering_does_not_decide_for_the_others() {
        let mut slot = polling(&["main", "window-2"]);
        assert_eq!(record_reply(&mut slot, 1, "main", 0, vec![]), Next::Wait);
        assert_eq!(
            record_reply(&mut slot, 1, "window-2", 2, vec![]),
            Next::Confirm
        );
        assert_eq!(close_poll(&mut slot, 1), Some(2));
    }

    #[test]
    fn a_window_that_never_answers_counts_as_busy() {
        let mut slot = polling(&["main", "window-2"]);
        record_reply(&mut slot, 1, "main", 0, vec![]);
        assert_eq!(close_poll(&mut slot, 1), Some(1));
    }

    #[test]
    fn replies_from_a_stale_run_are_ignored() {
        let mut slot = polling(&["main"]);
        assert_eq!(record_reply(&mut slot, 99, "main", 5, vec![]), Next::Wait);
        assert_eq!(in_flight(&slot), Some(0));
    }

    #[test]
    fn a_second_quit_while_polling_is_ignored() {
        let mut slot = polling(&["main"]);
        assert!(!begin_run(&mut slot, 2, vec!["main".to_string()]));
        assert_eq!(slot.as_ref().map(|run| run.id), Some(1));
    }

    #[test]
    fn a_second_quit_leaves_the_open_dialog_in_charge() {
        let mut slot = polling(&["main"]);
        record_reply(&mut slot, 1, "main", 1, vec![]);
        close_poll(&mut slot, 1);
        assert!(!begin_run(&mut slot, 2, vec!["main".to_string()]));
        assert_eq!(slot.as_ref().map(|run| run.id), Some(1));
    }

    #[test]
    fn only_windows_that_answered_are_offered_the_dialog() {
        let mut slot = polling(&["main", "window-2"]);
        record_reply(&mut slot, 1, "window-2", 1, vec![]);
        let replied = slot.as_ref().map(|run| run.replied.clone());
        assert_eq!(replied, Some(HashSet::from(["window-2".to_string()])));
    }

    #[test]
    fn a_final_reply_and_the_timeout_cannot_both_close_the_poll() {
        let mut slot = polling(&["main"]);
        record_reply(&mut slot, 1, "main", 1, vec![]);
        assert_eq!(close_poll(&mut slot, 1), Some(1));
        assert_eq!(close_poll(&mut slot, 1), None);
    }

    #[test]
    fn the_app_exits_only_once_every_window_has_persisted() {
        let mut slot = polling(&["main", "window-2"]);
        record_reply(&mut slot, 1, "main", 1, vec![]);
        record_reply(&mut slot, 1, "window-2", 0, vec![]);
        close_poll(&mut slot, 1);
        let labels = vec!["main".to_string(), "window-2".to_string()];
        assert!(open_commit(&mut slot, 1, labels));
        assert_eq!(record_ready(&mut slot, 1, "main"), Next::Wait);
        assert_eq!(record_ready(&mut slot, 1, "window-2"), Next::Exit);
    }

    #[test]
    fn a_window_closing_mid_poll_is_not_waited_on() {
        let mut slot = polling(&["main", "window-2"]);
        record_reply(&mut slot, 1, "main", 0, vec![]);
        assert_eq!(drop_window(&mut slot, "window-2"), Next::Confirm);
    }

    #[test]
    fn closing_the_window_holding_the_dialog_aborts_the_quit() {
        let mut slot = polling(&["main"]);
        record_reply(&mut slot, 1, "main", 1, vec![]);
        close_poll(&mut slot, 1);
        if let Some(run) = slot.as_mut() {
            run.prompt = Some("main".to_string());
        }
        assert_eq!(drop_window(&mut slot, "main"), Next::Abort);
    }

    #[test]
    fn the_last_ready_window_consumes_the_run_atomically() {
        let mut slot = polling(&["main"]);
        record_reply(&mut slot, 1, "main", 1, vec![]);
        close_poll(&mut slot, 1);
        assert!(open_commit(&mut slot, 1, vec!["main".to_string()]));
        assert_eq!(record_ready(&mut slot, 1, "main"), Next::Exit);
        assert!(slot.is_none());
        assert_eq!(record_ready(&mut slot, 1, "main"), Next::Wait);
    }

    #[test]
    fn a_closed_committing_window_consumes_the_run() {
        let mut slot = polling(&["main", "window-2"]);
        record_reply(&mut slot, 1, "main", 0, vec![]);
        record_reply(&mut slot, 1, "window-2", 0, vec![]);
        close_poll(&mut slot, 1);
        assert!(open_commit(&mut slot, 1, vec!["main".to_string()]));
        assert_eq!(drop_window(&mut slot, "main"), Next::Exit);
        assert!(slot.is_none());
        assert_eq!(drop_window(&mut slot, "main"), Next::Wait);
    }

    #[test]
    fn aborting_requires_the_matching_committing_stage() {
        let mut slot = polling(&["main"]);
        record_reply(&mut slot, 1, "main", 0, vec![]);
        assert!(take_run(&mut slot, 1, Stage::Committing).is_none());
        assert!(slot.is_some());
        assert!(open_commit(&mut slot, 1, vec!["main".to_string()]));
        assert!(take_run(&mut slot, 1, Stage::Committing).is_some());
        assert!(slot.is_none());
    }

    #[test]
    fn another_window_closing_leaves_the_dialog_alone() {
        let mut slot = polling(&["main", "window-2"]);
        record_reply(&mut slot, 1, "main", 1, vec![]);
        record_reply(&mut slot, 1, "window-2", 0, vec![]);
        close_poll(&mut slot, 1);
        if let Some(run) = slot.as_mut() {
            run.prompt = Some("main".to_string());
        }
        assert_eq!(drop_window(&mut slot, "window-2"), Next::Wait);
    }

    #[test]
    fn primary_workspace_window_prefers_focused_then_visible_then_first() {
        assert_eq!(
            select_primary_window_label(&[("main", false, true), ("window-2", true, true),])
                .as_deref(),
            Some("window-2")
        );
        assert_eq!(
            select_primary_window_label(&[("main", false, false), ("window-2", false, true),])
                .as_deref(),
            Some("window-2")
        );
        assert_eq!(
            select_primary_window_label(&[("main", false, false), ("window-2", false, false),])
                .as_deref(),
            Some("main")
        );
        assert_eq!(select_primary_window_label(&[]), None);
    }
}
