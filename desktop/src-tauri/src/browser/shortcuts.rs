// EXTERNAL(macOS): AppKit delivers key equivalents directly to a focused child WKWebView,
// preventing the main webview's React keydown handler from seeing them.

use serde::Serialize;

#[cfg(target_os = "macos")]
pub const SHORTCUT_EVENT: &str = "vibegrid://browser-shortcut";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[allow(clippy::enum_variant_names)]
pub enum BrowserCommand {
    NewTab,
    CloseTab,
    ActivateTab(usize),
    ActivateLastTab,
}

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

impl BrowserCommand {
    fn binding(self) -> &'static str {
        match self {
            Self::NewTab => "Tab: New",
            Self::CloseTab => "Pane: Close",
            Self::ActivateTab(_) => "Tab: Activate 1–8",
            Self::ActivateLastTab => "Tab: Activate Last",
        }
    }
}

#[derive(Default)]
struct Bindings {
    replaced: Vec<&'static str>,
    custom: std::collections::HashMap<String, BrowserCommand>,
}

impl Bindings {
    fn replace(&mut self, action: BrowserCommand, shortcut: Option<&str>) {
        self.replaced.push(action.binding());
        let Some(shortcut) = shortcut else { return };
        if let BrowserCommand::ActivateTab(_) = action {
            if let Some((mods, _)) = shortcut.rsplit_once("+Digit") {
                for index in 0..8 {
                    self.custom.insert(
                        format!("{mods}+Digit{}", index + 1),
                        BrowserCommand::ActivateTab(index),
                    );
                }
            }
        } else {
            self.custom.insert(shortcut.to_owned(), action);
        }
    }

    fn resolve(&self, chord: &str, default: Option<BrowserCommand>) -> Option<BrowserCommand> {
        self.custom
            .get(chord)
            .copied()
            .or_else(|| default.filter(|action| !self.replaced.contains(&action.binding())))
    }
}

#[cfg(target_os = "macos")]
static BINDINGS: std::sync::LazyLock<std::sync::RwLock<Bindings>> =
    std::sync::LazyLock::new(Default::default);

#[cfg(target_os = "macos")]
pub fn update_bindings(
    overrides: &std::collections::HashMap<String, crate::menu::KeybindingOverride>,
) {
    let mut bindings = Bindings::default();
    for action in [
        BrowserCommand::NewTab,
        BrowserCommand::CloseTab,
        BrowserCommand::ActivateTab(0),
        BrowserCommand::ActivateLastTab,
    ] {
        if let Some(value) = overrides.get(action.binding()) {
            bindings.replace(
                action,
                if value.disabled == Some(true) {
                    None
                } else {
                    value.shortcut.as_deref()
                },
            );
        }
    }
    *BINDINGS.write().unwrap_or_else(|err| err.into_inner()) = bindings;
}

// EXTERNAL(AppKit): NSEvent.keyCode is a physical macOS virtual key. Match the recorder's
// KeyboardEvent.code even for shifted punctuation and non-US layouts.
#[cfg(target_os = "macos")]
fn physical_code(key: u16) -> &'static str {
    match key {
        0 => "KeyA",
        1 => "KeyS",
        2 => "KeyD",
        3 => "KeyF",
        4 => "KeyH",
        5 => "KeyG",
        6 => "KeyZ",
        7 => "KeyX",
        8 => "KeyC",
        9 => "KeyV",
        11 => "KeyB",
        12 => "KeyQ",
        13 => "KeyW",
        14 => "KeyE",
        15 => "KeyR",
        16 => "KeyY",
        17 => "KeyT",
        18 => "Digit1",
        19 => "Digit2",
        20 => "Digit3",
        21 => "Digit4",
        22 => "Digit6",
        23 => "Digit5",
        24 => "Equal",
        25 => "Digit9",
        26 => "Digit7",
        27 => "Minus",
        28 => "Digit8",
        29 => "Digit0",
        30 => "BracketRight",
        31 => "KeyO",
        32 => "KeyU",
        33 => "BracketLeft",
        34 => "KeyI",
        35 => "KeyP",
        36 => "Enter",
        37 => "KeyL",
        38 => "KeyJ",
        39 => "Quote",
        40 => "KeyK",
        41 => "Semicolon",
        42 => "Backslash",
        43 => "Comma",
        44 => "Slash",
        45 => "KeyN",
        46 => "KeyM",
        47 => "Period",
        48 => "Tab",
        49 => "Space",
        50 => "Backquote",
        51 => "Backspace",
        64 => "F17",
        76 => "NumpadEnter",
        79 => "F18",
        80 => "F19",
        90 => "F20",
        96 => "F5",
        97 => "F6",
        98 => "F7",
        99 => "F3",
        100 => "F8",
        101 => "F9",
        103 => "F11",
        105 => "F13",
        106 => "F16",
        107 => "F14",
        109 => "F10",
        111 => "F12",
        113 => "F15",
        115 => "Home",
        116 => "PageUp",
        117 => "Delete",
        118 => "F4",
        119 => "End",
        120 => "F2",
        121 => "PageDown",
        122 => "F1",
        123 => "ArrowLeft",
        124 => "ArrowRight",
        125 => "ArrowDown",
        126 => "ArrowUp",
        _ => "",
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

#[cfg(target_os = "macos")]
pub fn install(app: &tauri::AppHandle) -> Result<(), String> {
    use std::collections::HashMap;
    use std::sync::Mutex;

    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::MainThreadMarker;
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
        let default = shortcut_for(
            &key,
            flags.contains(NSEventModifierFlags::Command),
            flags.contains(NSEventModifierFlags::Control),
            flags.contains(NSEventModifierFlags::Option),
            flags.contains(NSEventModifierFlags::Shift),
        );
        let bindings = BINDINGS.read().unwrap_or_else(|err| err.into_inner());
        let mut chord = String::new();
        if !bindings.custom.is_empty() {
            for (flag, name) in [
                (NSEventModifierFlags::Command, "Command+"),
                (NSEventModifierFlags::Control, "Control+"),
                (NSEventModifierFlags::Option, "Option+"),
                (NSEventModifierFlags::Shift, "Shift+"),
            ] {
                if flags.contains(flag) {
                    chord.push_str(name);
                }
            }
            chord.push_str(physical_code(event_ref.keyCode()));
        }
        let Some(command) = bindings.resolve(&chord, default) else {
            return event.as_ptr();
        };
        drop(bindings);
        let _ = handle.emit(SHORTCUT_EVENT, ShortcutEvent::for_pane(&pane, command));
        std::ptr::null_mut()
    });
    // EXTERNAL(macOS): Keeping the local NSEvent monitor block alive prevents potential
    // use-after-free issues in AppKit's event monitor handling.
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
    fn respects_disabled_reassigned_and_grouped_bindings() {
        let mut bindings = super::Bindings::default();
        bindings.replace(BrowserCommand::CloseTab, None);
        bindings.replace(BrowserCommand::NewTab, Some("Command+KeyW"));
        bindings.replace(BrowserCommand::ActivateTab(0), Some("Control+Digit4"));
        assert_eq!(
            bindings.resolve("Command+KeyT", Some(BrowserCommand::NewTab)),
            None
        );
        assert_eq!(
            bindings.resolve("Command+KeyW", Some(BrowserCommand::CloseTab)),
            Some(BrowserCommand::NewTab)
        );
        assert_eq!(
            bindings.resolve("Control+Digit8", None),
            Some(BrowserCommand::ActivateTab(7))
        );
        assert_eq!(
            bindings.resolve("Command+Digit2", Some(BrowserCommand::ActivateTab(1))),
            None
        );
        assert_eq!(
            bindings.resolve("Command+Digit9", Some(BrowserCommand::ActivateLastTab)),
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
