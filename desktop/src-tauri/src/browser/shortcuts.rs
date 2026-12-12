//! Tab shortcuts for a focused browser page.
//!
//! A child webview keeps the keyboard: AppKit delivers key equivalents to the
//! page, and React's keydown handler never sees them. The host intercepts the
//! chords that belong to the browser's own tabs and reports them to the main
//! webview, which owns the tab model.

use serde::Serialize;

#[cfg(target_os = "macos")]
pub const SHORTCUT_EVENT: &str = "vibegrid://browser-shortcut";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
// Variant names are the wire format the webview matches on.
#[allow(clippy::enum_variant_names)]
pub enum BrowserCommand {
    NewTab,
    CloseTab,
    /// Zero-based position, as `tabCommand` encodes ⌘1–8.
    ActivateTab(usize),
    ActivateLastTab,
}

/// Only the bare Command chord is a browser shortcut; every other modifier
/// combination belongs to the page or the system.
pub fn shortcut_for(
    key: &str,
    command: bool,
    control: bool,
    alternate: bool,
    shift: bool,
) -> Option<BrowserCommand> {
    if !command || control || alternate || shift {
        return None;
    }
    match key.to_ascii_lowercase().as_str() {
        "t" => Some(BrowserCommand::NewTab),
        "w" => Some(BrowserCommand::CloseTab),
        "9" => Some(BrowserCommand::ActivateLastTab),
        digit => digit
            .parse::<usize>()
            .ok()
            .filter(|position| (1..=8).contains(position))
            .map(|position| BrowserCommand::ActivateTab(position - 1)),
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutEvent {
    pub pane: String,
    pub action: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub index: Option<i32>,
}

impl ShortcutEvent {
    pub fn for_pane(pane: &str, command: BrowserCommand) -> Self {
        match command {
            BrowserCommand::NewTab => Self {
                pane: pane.to_string(),
                action: "new",
                index: None,
            },
            BrowserCommand::CloseTab => Self {
                pane: pane.to_string(),
                action: "close",
                index: None,
            },
            BrowserCommand::ActivateTab(index) => Self {
                pane: pane.to_string(),
                action: "activate",
                index: Some(index as i32),
            },
            BrowserCommand::ActivateLastTab => Self {
                pane: pane.to_string(),
                action: "activate",
                index: Some(-1),
            },
        }
    }
}

/// Intercepts the browser chords before AppKit hands them to the page, but
/// only while the first responder sits inside one of our child webviews — the
/// main webview keeps its own keydown handling.
#[cfg(target_os = "macos")]
pub fn install(app: &tauri::AppHandle) -> Result<(), String> {
    use std::collections::HashMap;
    use std::sync::Mutex;

    use block2::RcBlock;
    use objc2::MainThreadMarker;
    use objc2::rc::Retained;
    use objc2_app_kit::{
        NSApplication, NSEvent, NSEventMask, NSEventModifierFlags, NSResponder, NSView,
    };
    use tauri::{Emitter, Manager};

    fn focused_pane(pointers: &Mutex<HashMap<usize, String>>) -> Option<String> {
        let mtm = MainThreadMarker::new()?;
        let application = NSApplication::sharedApplication(mtm);
        let window = application.keyWindow()?;
        let responder: Retained<NSResponder> = window.firstResponder()?;
        let mut view = responder.downcast::<NSView>().ok()?;
        loop {
            let pointer = Retained::as_ptr(&view) as usize;
            if let Some(pane) = pointers
                .lock()
                .ok()
                .and_then(|map| map.get(&pointer).cloned())
            {
                return Some(pane);
            }
            view = unsafe { view.superview()? };
        }
    }

    MainThreadMarker::new().ok_or("The keyboard monitor needs the main thread")?;
    let pointers = app.state::<super::BrowserWebviews>().pointer_index();
    let handle = app.clone();
    let block = RcBlock::new(move |event: std::ptr::NonNull<NSEvent>| -> *mut NSEvent {
        let event_ref = unsafe { event.as_ref() };
        let Some(pane) = focused_pane(&pointers) else {
            return event.as_ptr();
        };
        let flags = event_ref.modifierFlags();
        let key = event_ref
            .charactersIgnoringModifiers()
            .map(|value| value.to_string())
            .unwrap_or_default();
        let Some(command) = shortcut_for(
            &key,
            flags.contains(NSEventModifierFlags::Command),
            flags.contains(NSEventModifierFlags::Control),
            flags.contains(NSEventModifierFlags::Option),
            flags.contains(NSEventModifierFlags::Shift),
        ) else {
            return event.as_ptr();
        };
        let _ = handle.emit(SHORTCUT_EVENT, ShortcutEvent::for_pane(&pane, command));
        std::ptr::null_mut()
    });
    // The monitor copies the block into itself; keeping ours alive as well
    // costs nothing and rules out a use-after-free in AppKit.
    let monitor = unsafe {
        NSEvent::addLocalMonitorForEventsMatchingMask_handler(NSEventMask::KeyDown, &block)
    };
    std::mem::forget(block);
    monitor
        .map(|_| ())
        .ok_or_else(|| "The keyboard monitor was not installed".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bare_command_chords_map_to_browser_commands() {
        assert_eq!(
            shortcut_for("t", true, false, false, false),
            Some(BrowserCommand::NewTab)
        );
        assert_eq!(
            shortcut_for("w", true, false, false, false),
            Some(BrowserCommand::CloseTab)
        );
        assert_eq!(
            shortcut_for("1", true, false, false, false),
            Some(BrowserCommand::ActivateTab(0))
        );
        assert_eq!(
            shortcut_for("8", true, false, false, false),
            Some(BrowserCommand::ActivateTab(7))
        );
        assert_eq!(
            shortcut_for("9", true, false, false, false),
            Some(BrowserCommand::ActivateLastTab)
        );
    }

    #[test]
    fn other_modifier_chords_belong_to_the_page_or_the_system() {
        assert_eq!(shortcut_for("t", false, false, false, false), None);
        assert_eq!(shortcut_for("t", true, true, false, false), None);
        assert_eq!(shortcut_for("t", true, false, true, false), None);
        assert_eq!(shortcut_for("t", true, false, false, true), None);
        assert_eq!(shortcut_for("a", true, false, false, false), None);
        assert_eq!(shortcut_for("0", true, false, false, false), None);
    }

    #[test]
    fn the_event_names_the_action_the_webview_expects() {
        assert_eq!(
            ShortcutEvent::for_pane("pane-1", BrowserCommand::NewTab).action,
            "new"
        );
        assert_eq!(
            ShortcutEvent::for_pane("pane-1", BrowserCommand::CloseTab).action,
            "close"
        );
        let activate = ShortcutEvent::for_pane("pane-1", BrowserCommand::ActivateTab(2));
        assert_eq!(activate.action, "activate");
        assert_eq!(activate.index, Some(2));
        let last = ShortcutEvent::for_pane("pane-1", BrowserCommand::ActivateLastTab);
        assert_eq!(last.action, "activate");
        assert_eq!(last.index, Some(-1));
    }
}
