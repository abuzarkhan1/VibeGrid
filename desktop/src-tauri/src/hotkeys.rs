//! One global-shortcut handler for every native hotkey in the app.
//!
//! The plugin is installed once, at builder time, because three separate
//! features claim a system-wide chord: Computer Use's kill switch, AppSnap's
//! capture, and the quick composer. A second `app.plugin(...)` call would
//! install a second handler, and whichever chord arrived would be handled by
//! both — so dispatch lives here instead and each owner answers only for the
//! shortcut it registered.
//!
//! The callback runs inside a Carbon event callback. Doing real work there
//! would run it inline on a C frame, where any panic aborts, so the press is
//! handed to a plain thread and processed like any other task.

use tauri::AppHandle;
use tauri_plugin_global_shortcut::{Shortcut, ShortcutEvent, ShortcutState};

/// Route one global chord to the feature that registered it.
pub fn dispatched(app: &AppHandle, shortcut: &Shortcut, event: ShortcutEvent) {
    if event.state != ShortcutState::Pressed {
        // A release for a chord pressed before the app was ready is the common
        // case, and it must not toggle anything.
        return;
    }
    let shortcut = *shortcut;
    let app = app.clone();
    std::thread::spawn(move || route(&app, shortcut));
}

fn route(app: &AppHandle, shortcut: Shortcut) {
    // The kill switch answers first: a chord the user pressed to stop computer
    // control must never also open a panel.
    if crate::computer_use::hotkey_pressed(app, shortcut) {
        return;
    }
    #[cfg(target_os = "macos")]
    {
        if crate::appsnap::shortcut_pressed(app, shortcut) {
            return;
        }
        crate::quick_composer::toggle(app);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = shortcut;
    }
}
