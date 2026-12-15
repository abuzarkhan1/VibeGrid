//! One native child webview per browser pane.
//!
//! Rust owns the webview; React owns the chrome around it and reports the
//! content rect it carved out. The webview floats above the React surface, so
//! it must be hidden whenever its tab is inactive or an app overlay covers it —
//! a native view cannot be z-ordered by CSS.

use std::collections::HashMap;
use std::sync::{mpsc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::webview::{NewWindowResponse, PageLoadEvent, Webview, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, WebviewUrl};

use super::policy;

pub const STATE_EVENT: &str = "vibegrid://browser-pane-state";
pub const MAIN_WINDOW: &str = "main";
/// Runs before every pane document's own script; see the file for what it takes
/// away and why Tauri has no permission manifest entry to do it instead.
const HARDENING_SCRIPT: &str = include_str!("page_hardening.js");

/// One shared profile for every browser pane, so a cookie or a login survives a
/// tab switch, a pane, a session and a restart — the whole point of a shared
/// browser. WKWebView has no data directory, so macOS identifies the same store
/// by a fixed UUID; below macOS 14 wry falls back to the default store.
#[cfg(target_os = "macos")]
pub(crate) const DATA_STORE_ID: [u8; 16] = *b"vibegrid-browser";

/// The store lives under the app's data directory rather than the main
/// webview's store.
#[cfg(not(target_os = "macos"))]
pub(crate) fn browser_profile_dir(app: &AppHandle) -> std::path::PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir())
        .join("browser-profile")
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PaneRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl PaneRect {
    /// CSS pixels are logical; negatives and zero collapse to the smallest
    /// view a webview will accept rather than erroring on every sash drag.
    pub fn sanitized(self) -> Self {
        Self {
            x: self.x.max(0.0).floor(),
            y: self.y.max(0.0).floor(),
            width: self.width.max(1.0).floor(),
            height: self.height.max(1.0).floor(),
        }
    }

    /// A rect measured while a panel is still animating in can outlive the box
    /// it was measured in. Clamping to the window keeps the native view inside
    /// the surface that owns it instead of drawing over the chrome or hanging
    /// off the edge, which a child view is free to do.
    pub fn clamped_to(self, window: Self) -> Self {
        let x = self.x.min(window.width).max(0.0);
        let y = self.y.min(window.height).max(0.0);
        Self {
            x,
            y,
            width: self.width.min(window.width - x).max(1.0).floor(),
            height: self.height.min(window.height - y).max(1.0).floor(),
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PaneState {
    pane: String,
    url: Option<String>,
    title: Option<String>,
    loading: Option<bool>,
}
fn committed_url(started: bool, raw: &str) -> Option<String> {
    if started {
        return None;
    }
    policy::navigation_allowed(raw).ok()
}

#[derive(Default)]
pub struct BrowserWebviews {
    panes: Mutex<HashMap<String, Webview>>,
    /// The platform view behind each pane, so the keyboard monitor can tell
    /// which page holds focus. Keyed by pointer because AppKit hands back the
    /// first responder, not the pane.
    #[cfg(target_os = "macos")]
    pointers: std::sync::Arc<Mutex<HashMap<usize, String>>>,
}

impl BrowserWebviews {
    /// The window's content area in the same logical pixels a pane rect uses.
    fn window_rect(app: &AppHandle) -> Option<PaneRect> {
        let window = app.get_window(MAIN_WINDOW)?;
        let size = window.inner_size().ok()?;
        let scale = window.scale_factor().ok()?;
        if scale <= 0.0 {
            return None;
        }
        Some(PaneRect {
            x: 0.0,
            y: 0.0,
            width: size.width as f64 / scale,
            height: size.height as f64 / scale,
        })
    }

    /// Every rect the native view is given passes through here: sanitized, then
    /// held inside the window. Without the window size there is nothing to
    /// clamp against, and the sanitized rect still applies.
    fn fit(app: &AppHandle, rect: PaneRect) -> PaneRect {
        let rect = rect.sanitized();
        match Self::window_rect(app) {
            Some(window) => rect.clamped_to(window),
            None => rect,
        }
    }
    /// The label is the only handle a browser page has to itself, so it never
    /// carries a session id.
    pub fn label(pane: &str) -> String {
        format!("browser-{pane}")
    }

    pub fn open(
        &self,
        app: &AppHandle,
        pane: &str,
        url: &str,
        rect: PaneRect,
    ) -> Result<(), String> {
        let target = policy::initial_document(url)?;
        let parsed = target
            .parse()
            .map_err(|_| policy::UNSUPPORTED_SCHEME.to_string())?;
        let window = app
            .get_window(MAIN_WINDOW)
            .ok_or("The main window is not available")?;
        let bounds = Self::fit(app, rect);
        let label = Self::label(pane);
        let loaded = app.clone();
        let loaded_pane = pane.to_string();
        let titled = app.clone();
        let titled_pane = pane.to_string();
        let popup = app.clone();
        let popup_pane = pane.to_string();
        let download = app.clone();
        let download_pane = pane.to_string();
        let builder = WebviewBuilder::new(label, WebviewUrl::External(parsed))
            // Tauri injects its IPC globals into every webview it
            // creates, child webviews included, and it re-injects them
            // after any builder initialization script — measured with
            // a probe on macOS, so deleting the global here would be
            // theatre. The boundary that does hold is the ACL: the
            // same probe asked for an app command from inside a page
            // and was refused with "not allowed". A browser page must
            // therefore never be given a capability entry.
            //
            // The policy is enforced here, not only in the toolbar: a
            // link, a redirect or a page's own script all pass through.
            .on_navigation(|url| policy::navigation_allowed(url.as_str()).is_ok())
            // OAuth commonly needs a real child window. Rust owns its label,
            // profile, navigation policy and lifetime; pages never get an
            // unregistered native window or a nested popup budget.
            .on_new_window(move |url, features| {
                match popup.state::<super::popup::PopupHost>().open(
                    &popup,
                    &popup_pane,
                    false,
                    url.as_str(),
                    features,
                ) {
                    Ok(window) => NewWindowResponse::Create { window },
                    Err(_) => NewWindowResponse::Deny,
                }
            })
            .on_page_load(move |_webview, payload| {
                let started = payload.event() == PageLoadEvent::Started;
                if started {
                    // A new document drops the previous page's tools and fails
                    // any call still waiting on them.
                    super::webmcp::reset(&loaded, &loaded_pane, "The page changed.");
                }
                let committed = committed_url(started, payload.url().as_str());
                if let Some(url) = committed.as_deref() {
                    let host = loaded.state::<crate::browser::BrowserHost>();
                    let _ = host.with(|registry| registry.set_url(&loaded_pane, url));
                }
                let _ = loaded.emit(
                    STATE_EVENT,
                    PaneState {
                        pane: loaded_pane.clone(),
                        url: committed,
                        title: None,
                        loading: Some(started),
                    },
                );
            })
            .on_document_title_changed(move |_webview, title| {
                // The registry is what `browser_status` reports, so a
                // title change belongs there and not only in the pane
                // chrome's own event.
                let host = titled.state::<crate::browser::BrowserHost>();
                let _ = host.with(|registry| registry.set_title(&titled_pane, &title));
                let _ = titled.emit(
                    STATE_EVENT,
                    PaneState {
                        pane: titled_pane.clone(),
                        url: None,
                        title: Some(title),
                        loading: None,
                    },
                );
            })
            .on_download(move |_webview, event| {
                download
                    .state::<super::download::DownloadHost>()
                    .native_event(&download, &download_pane, event)
            })
            .initialization_script(HARDENING_SCRIPT)
            // WebMCP shim: a page registers tools through it, and it posts to
            // the vibegridWebMcp handler registered below. The host decides
            // whether anything may run; the shim only carries messages.
            .initialization_script(vibegrid_app::webmcp::SHIM_SCRIPT);
        // The capture script watches for a submitted sign-in and posts it to
        // the native vaultCapture handler registered below. macOS only: the
        // handler is a WKScriptMessageHandler, and the GPUI browser is macOS
        // only too. The password travels page-to-host, never to the frontend.
        #[cfg(target_os = "macos")]
        let builder = builder.initialization_script(vibegrid_app::browser_vault::capture::script(
            "window.webkit.messageHandlers.vaultCapture.postMessage(payload)",
        ));
        #[cfg(target_os = "macos")]
        let builder = builder.data_store_identifier(DATA_STORE_ID);
        #[cfg(not(target_os = "macos"))]
        let builder = builder.data_directory(browser_profile_dir(app));
        let webview = window
            .add_child(
                builder,
                LogicalPosition::new(bounds.x, bounds.y),
                LogicalSize::new(bounds.width, bounds.height),
            )
            .map_err(|error| error.to_string())?;
        #[cfg(target_os = "macos")]
        {
            let pointers = self.pointers.clone();
            let pane_id = pane.to_string();
            let _ = webview.with_webview(move |platform| {
                if let Ok(mut pointers) = pointers.lock() {
                    pointers.retain(|_, value| value != &pane_id);
                    pointers.insert(platform.inner() as usize, pane_id.clone());
                }
            });
            super::capture::register(&webview, app, pane);
            super::webmcp::register(&webview, app, pane);
        }

        let mut panes = self.panes.lock().map_err(|_| "Browser unavailable")?;
        if let Some(previous) = panes.insert(pane.to_string(), webview) {
            let _ = previous.close();
        }
        Ok(())
    }

    pub fn set_rect(&self, app: &AppHandle, pane: &str, rect: PaneRect) -> Result<(), String> {
        let panes = self.panes.lock().map_err(|_| "Browser unavailable")?;
        let webview = panes.get(pane).ok_or("That browser pane is not open")?;
        let bounds = Self::fit(app, rect);
        webview
            .set_bounds(tauri::Rect {
                position: LogicalPosition::new(bounds.x, bounds.y).into(),
                size: LogicalSize::new(bounds.width, bounds.height).into(),
            })
            .map_err(|error| error.to_string())
    }

    pub fn set_visible(&self, pane: &str, visible: bool) -> Result<(), String> {
        let panes = self.panes.lock().map_err(|_| "Browser unavailable")?;
        let Some(webview) = panes.get(pane) else {
            return Ok(());
        };
        if visible {
            webview.show()
        } else {
            webview.hide()
        }
        .map_err(|error| error.to_string())
    }

    #[cfg(all(target_os = "macos", feature = "runtime-proof"))]
    pub fn is_visible(&self, pane: &str) -> Result<bool, String> {
        let webview = self
            .panes
            .lock()
            .map_err(|_| "Browser unavailable")?
            .get(pane)
            .cloned()
            .ok_or("That browser pane is not open")?;
        let (sender, receiver) = mpsc::channel();
        webview
            .with_webview(move |platform| {
                use objc2_web_kit::WKWebView;
                let view: &WKWebView = unsafe { &*platform.inner().cast::<WKWebView>() };
                let _ = sender.send(!view.isHidden());
            })
            .map_err(|error| error.to_string())?;
        receiver
            .recv_timeout(Duration::from_secs(2))
            .map_err(|_| "The native webview did not report its visibility.".to_string())
    }

    pub fn current_url(&self, pane: &str) -> Result<String, String> {
        let panes = self.panes.lock().map_err(|_| "Browser unavailable")?;
        panes
            .get(pane)
            .ok_or("That browser pane is not open")?
            .url()
            .map(|url| url.to_string())
            .map_err(|error| error.to_string())
    }

    pub fn snapshot_url(&self, pane: &str) -> Result<String, String> {
        policy::initial_document(&self.current_url(pane)?)
    }

    pub fn navigate(&self, pane: &str, url: &str) -> Result<(), String> {
        let target = policy::navigation_allowed(url)?;
        let parsed = target
            .parse()
            .map_err(|_| policy::UNSUPPORTED_SCHEME.to_string())?;
        let panes = self.panes.lock().map_err(|_| "Browser unavailable")?;
        panes
            .get(pane)
            .ok_or("That browser pane is not open")?
            .navigate(parsed)
            .map_err(|error| error.to_string())
    }

    /// Snapshot the pane through WKWebView itself, so the file is the page and
    /// not the app window around it. The registry has already decided the call
    /// is allowed; the lock is released before the capture waits so a bounds
    /// update is never held up by a slow page.
    #[cfg(target_os = "macos")]
    pub fn capture(&self, pane: &str, destination: &std::path::Path) -> Result<(), String> {
        let webview = {
            let panes = self.panes.lock().map_err(|_| "Browser unavailable")?;
            panes
                .get(pane)
                .cloned()
                .ok_or("That browser pane is not open")?
        };
        super::screenshot::capture(&webview, destination)
    }

    pub fn eval(&self, pane: &str, script: &str) -> Result<(), String> {
        let panes = self.panes.lock().map_err(|_| "Browser unavailable")?;
        panes
            .get(pane)
            .ok_or("That browser pane is not open")?
            .eval(script)
            .map_err(|error| error.to_string())
    }

    /// Evaluate script and wait for its answer. `eval_with_callback` is a
    /// Rust-side callback, so the page needs no IPC and holds no token; the
    /// answer is a JSON string produced by `agent_script.js`.
    pub fn eval_json(&self, pane: &str, script: &str, timeout: Duration) -> Result<Value, String> {
        let (sender, receiver) = mpsc::channel::<String>();
        {
            let panes = self.panes.lock().map_err(|_| "Browser unavailable")?;
            let webview = panes.get(pane).ok_or("That browser pane is not open")?;
            webview
                .eval_with_callback(script.to_string(), move |raw| {
                    let _ = sender.send(raw);
                })
                .map_err(|error| error.to_string())?;
        }
        let raw = receiver
            .recv_timeout(timeout)
            .map_err(|_| "The page did not answer in time.".to_string())?;
        let outer: Value = serde_json::from_str(&raw)
            .map_err(|_| "The page returned an unreadable answer.".to_string())?;
        match outer {
            // The script returns a JSON string; the wrapper encodes it again.
            Value::String(inner) => serde_json::from_str(&inner)
                .map_err(|_| "The page returned an unreadable answer.".to_string()),
            other => Ok(other),
        }
    }

    /// Destroying the webview is the only way to guarantee no orphan native
    /// view is left behind when a tab, pane or session closes.
    pub fn close(&self, pane: &str) {
        if let Ok(mut panes) = self.panes.lock() {
            if let Some(webview) = panes.remove(pane) {
                let _ = webview.close();
            }
        }
        #[cfg(target_os = "macos")]
        self.forget_pointer(pane);
    }

    pub fn close_all(&self) {
        if let Ok(mut panes) = self.panes.lock() {
            for (_, webview) in panes.drain() {
                let _ = webview.close();
            }
        }
        #[cfg(target_os = "macos")]
        if let Ok(mut pointers) = self.pointers.lock() {
            pointers.clear();
        }
    }

    /// The pointer map the keyboard monitor walks the responder chain against.
    #[cfg(target_os = "macos")]
    pub fn pointer_index(&self) -> std::sync::Arc<Mutex<HashMap<usize, String>>> {
        self.pointers.clone()
    }

    #[cfg(target_os = "macos")]
    fn forget_pointer(&self, pane: &str) {
        if let Ok(mut pointers) = self.pointers.lock() {
            pointers.retain(|_, value| value != pane);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_finished_navigation_commits_an_origin() {
        assert_eq!(committed_url(true, "https://redirect.example/"), None);
        assert_eq!(
            committed_url(false, "https://redirect.example/signed-in"),
            Some("https://redirect.example/signed-in".to_string())
        );
    }

    #[test]
    fn a_committed_navigation_cannot_smuggle_in_a_local_scheme() {
        assert_eq!(committed_url(false, "file:///etc/passwd"), None);
        assert_eq!(committed_url(false, "about:blank"), None);
    }

    #[test]
    fn the_hardening_script_refuses_every_permission_a_page_can_raise() {
        for needle in [
            "getUserMedia",
            "getDisplayMedia",
            "geolocation",
            "Notification",
            "type === 'file'",
            "dataTransfer",
        ] {
            assert!(
                HARDENING_SCRIPT.contains(needle),
                "the hardening script no longer refuses {needle}"
            );
        }
    }

    #[test]
    fn a_rect_measured_mid_animation_is_pulled_back_inside_the_window() {
        // What the right panel reported on its first frame, mid slide-in.
        let stale = PaneRect {
            x: 1497.0,
            y: 96.0,
            width: 705.0,
            height: 900.0,
        };
        let window = PaneRect {
            x: 0.0,
            y: 0.0,
            width: 1595.0,
            height: 1000.0,
        };
        assert_eq!(
            stale.sanitized().clamped_to(window),
            PaneRect {
                x: 1497.0,
                y: 96.0,
                width: 98.0,
                height: 900.0,
            }
        );
    }

    #[test]
    fn a_rect_that_starts_past_the_window_still_asks_for_a_visible_view() {
        let window = PaneRect {
            x: 0.0,
            y: 0.0,
            width: 800.0,
            height: 600.0,
        };
        let past = PaneRect {
            x: 900.0,
            y: 700.0,
            width: 400.0,
            height: 300.0,
        };
        let fitted = past.sanitized().clamped_to(window);
        assert_eq!((fitted.x, fitted.y), (800.0, 600.0));
        assert_eq!((fitted.width, fitted.height), (1.0, 1.0));
    }

    #[test]
    fn a_pane_rect_never_asks_for_a_negative_or_empty_view() {
        let rect = PaneRect {
            x: -20.0,
            y: -3.0,
            width: 0.0,
            height: 0.0,
        };
        assert_eq!(
            rect.sanitized(),
            PaneRect {
                x: 0.0,
                y: 0.0,
                width: 1.0,
                height: 1.0,
            }
        );
    }
}
