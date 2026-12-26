// EXTERNAL(macOS / Tauri): `tauri-plugin-global-shortcut` installs duplicate handlers if
// registered more than once, and its callback executes inside a Carbon C event frame where any
// panic aborts the process.

use tauri::AppHandle;
use tauri_plugin_global_shortcut::{Shortcut, ShortcutEvent, ShortcutState};

pub fn dispatched(app: &AppHandle, shortcut: &Shortcut, event: ShortcutEvent) {
    if event.state != ShortcutState::Pressed {
        return;
    }
    let shortcut = *shortcut;
    let app = app.clone();
    std::thread::spawn(move || route(&app, shortcut));
}

fn route(app: &AppHandle, shortcut: Shortcut) {
    if crate::computer_use::hotkey_pressed(app, shortcut) {
        return;
    }
    #[cfg(target_os = "macos")]
    {
        if crate::appsnap::shortcut_pressed(app, shortcut) {
            return;
        }
        if crate::screen_ask::shortcut_pressed(app, shortcut) {
            return;
        }
        crate::quick_composer::toggle(app);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = shortcut;
    }
}
