// EXTERNAL(WKWebView / AppKit): WKWebView with allowsMagnification off does not reliably emit
// DOM events for trackpad pinch gestures, so AppKit NSEvent magnify deltas (scale *= 1 + delta)
// must be forwarded instead.

use std::collections::HashMap;
use std::ptr::NonNull;
use std::sync::{Mutex, Once, OnceLock};

use block2::RcBlock;
use objc2_app_kit::{NSEvent, NSEventMask};
use tauri::{AppHandle, Emitter, Manager, Window};

static APP: OnceLock<AppHandle> = OnceLock::new();
static INSTALL: Once = Once::new();
static ENABLED: Mutex<Option<HashMap<isize, String>>> = Mutex::new(None);

pub fn set_enabled(window: &Window, enabled: bool) {
    let Some(ns_window) = crate::macos::ns_window(window) else {
        return;
    };
    let number = ns_window.windowNumber();
    let mut map = ENABLED.lock().unwrap_or_else(|e| e.into_inner());
    let map = map.get_or_insert_with(HashMap::new);
    if enabled {
        map.insert(number, window.label().to_string());
    } else {
        map.remove(&number);
    }
    if enabled {
        let _ = APP.set(window.app_handle().clone());
        // EXTERNAL(AppKit): AppKit local event monitors must be registered on the main thread.
        let _ = window.run_on_main_thread(|| INSTALL.call_once(install_monitor));
    }
}

fn install_monitor() {
    let handler = RcBlock::new(|event: NonNull<NSEvent>| -> *mut NSEvent {
        let ns_event = unsafe { event.as_ref() };
        let label = ENABLED
            .lock()
            .ok()
            .and_then(|map| map.as_ref()?.get(&ns_event.windowNumber()).cloned());
        let (Some(label), Some(app)) = (label, APP.get()) else {
            return event.as_ptr();
        };
        let _ = app.emit_to(label.as_str(), "trackpad_magnify", ns_event.magnification());
        std::ptr::null_mut()
    });
    let monitor = unsafe {
        NSEvent::addLocalMonitorForEventsMatchingMask_handler(NSEventMask::Magnify, &handler)
    };
    std::mem::forget(monitor);
}
