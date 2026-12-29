// EXTERNAL(Tauri): Native child webviews float above the main webview and cannot be z-ordered
// by CSS, so they must be explicitly hidden when inactive or covered by overlays.

use std::collections::HashMap;
use std::sync::{mpsc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::webview::{NewWindowResponse, PageLoadEvent, Webview, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, WebviewUrl};

use super::policy;

pub const STATE_EVENT: &str = "vibegrid://browser-pane-state";
pub const CREW_BROWSER_NEEDS_HUMAN_EVENT: &str = "crew-browser-needs-human";
pub const CREW_BROWSER_LOGIN_CLEARED_EVENT: &str = "crew-browser-login-cleared";
pub const MAIN_WINDOW: &str = "main";
const HARDENING_SCRIPT: &str = include_str!("page_hardening.js");

// EXTERNAL(WebKit): WKWebView identifies persistent data stores by a fixed 16-byte UUID rather
// than a filesystem path, and wry falls back to the default store on macOS versions below 14.
#[cfg(target_os = "macos")]
pub(crate) const DATA_STORE_ID: [u8; 16] = *b"vibegrid-browser";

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
    pub fn sanitized(self) -> Self {
        Self {
            x: self.x.max(0.0).floor(),
            y: self.y.max(0.0).floor(),
            width: self.width.max(1.0).floor(),
            height: self.height.max(1.0).floor(),
        }
    }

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

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CrewBrowserNeedsHumanPayload {
    pub session_id: String,
    pub pane_id: String,
    pub url: String,
    pub host: String,
    pub reason: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CrewBrowserLoginClearedPayload {
    pub session_id: String,
    pub pane_id: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum LoginTransition {
    NeedsHuman { host: String, reason: &'static str },
    Cleared,
    Unchanged,
}

fn strip_segment_ext(segment: &str) -> &str {
    for ext in [".php", ".html", ".htm", ".aspx", ".jsp"] {
        if let Some(stem) = segment.strip_suffix(ext) {
            return stem;
        }
    }
    segment
}

fn query_has_key(query: &str, keys: &[&str]) -> bool {
    query.split('&').any(|pair| {
        let key = pair.split('=').next().unwrap_or("");
        keys.contains(&key)
    })
}

pub fn detect_login_or_2fa_url(raw: &str) -> Option<(String, &'static str)> {
    let parsed = url::Url::parse(raw).ok()?;
    match parsed.scheme() {
        "http" | "https" => {}
        _ => return None,
    }
    let host = parsed.host_str()?.to_ascii_lowercase();
    if host.is_empty() {
        return None;
    }
    let path = parsed.path().to_ascii_lowercase();
    let query = parsed.query().unwrap_or("").to_ascii_lowercase();
    let segments: Vec<&str> = path
        .split('/')
        .filter(|segment| !segment.is_empty())
        .map(strip_segment_ext)
        .collect();

    let is_sso_host = matches!(
        host.as_str(),
        "accounts.google.com"
            | "login.microsoftonline.com"
            | "login.live.com"
            | "appleid.apple.com"
            | "idmsa.apple.com"
    ) || host.ends_with(".okta.com")
        || host.ends_with(".oktapreview.com")
        || host.ends_with(".auth0.com")
        || host.ends_with(".onelogin.com")
        || host.ends_with(".duosecurity.com")
        || host.ends_with(".pingidentity.com")
        || host.ends_with(".jumpcloud.com")
        || host.ends_with(".b2clogin.com")
        || host.ends_with(".amazoncognito.com")
        || host.starts_with("sso.")
        || host.starts_with("idp.")
        || host.starts_with("identity.");

    let is_login_host = host.starts_with("login.")
        || host.starts_with("signin.")
        || host.starts_with("sign-in.")
        || host.starts_with("auth.")
        || host.starts_with("accounts.");

    let is_doc_section = segments.first().is_some_and(|first| {
        matches!(
            *first,
            "docs"
                | "doc"
                | "blog"
                | "help"
                | "support"
                | "wiki"
                | "articles"
                | "guide"
                | "guides"
                | "learn"
                | "changelog"
                | "pricing"
        )
    });

    let is_callback = segments
        .last()
        .is_some_and(|last| matches!(*last, "callback" | "cb"));

    let has_2fa_segment = segments.iter().any(|segment| {
        matches!(
            *segment,
            "2fa"
                | "two-factor"
                | "two_factor"
                | "twofactor"
                | "mfa"
                | "totp"
                | "otp"
                | "webauthn"
                | "passkey"
                | "step-up"
                | "stepup"
                | "second-factor"
                | "verify-device"
                | "device-verification"
                | "authenticator"
        )
    });

    let has_auth_challenge = segments.contains(&"challenge")
        && (is_sso_host
            || is_login_host
            || segments.iter().any(|segment| {
                matches!(
                    *segment,
                    "login" | "signin" | "sign-in" | "auth" | "sessions" | "v3"
                )
            }));

    if (has_2fa_segment
        || has_auth_challenge
        || query_has_key(&query, &["2fa", "mfa", "totp", "otp"]))
        && !(is_doc_section && !is_sso_host && !is_login_host)
    {
        return Some((host, "2fa"));
    }

    if is_callback && !is_sso_host {
        return None;
    }

    if is_sso_host {
        return Some((host, "sso"));
    }

    if is_doc_section && !is_login_host {
        return None;
    }

    let has_sso_segment = segments.iter().any(|segment| {
        matches!(
            *segment,
            "sso" | "saml" | "saml2" | "oauth" | "oauth2" | "oidc" | "adfs"
        )
    });
    let has_oauth_authorize = segments.contains(&"authorize")
        && query_has_key(&query, &["client_id", "response_type", "redirect_uri"]);
    if has_sso_segment || has_oauth_authorize {
        return Some((host, "sso"));
    }

    if is_login_host {
        return Some((host, "login"));
    }

    let has_login_segment = segments.iter().any(|segment| {
        matches!(
            *segment,
            "login"
                | "log-in"
                | "log_in"
                | "signin"
                | "sign-in"
                | "sign_in"
                | "signon"
                | "sign-on"
                | "wp-login"
                | "authenticate"
        )
    });
    let is_session_login = segments.as_slice() == ["session"]
        || segments.as_slice() == ["sessions", "new"]
        || (segments.first() == Some(&"auth") && !is_callback);
    if has_login_segment || is_session_login {
        return Some((host, "login"));
    }

    None
}

pub fn evaluate_login_transition(
    active_login_panes: &mut HashMap<String, String>,
    pane_id: &str,
    url: &str,
) -> LoginTransition {
    if let Some((host, reason)) = detect_login_or_2fa_url(url) {
        active_login_panes.insert(pane_id.to_string(), host.clone());
        return LoginTransition::NeedsHuman { host, reason };
    }
    if active_login_panes.remove(pane_id).is_some() {
        LoginTransition::Cleared
    } else {
        LoginTransition::Unchanged
    }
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
    login_panes: std::sync::Arc<Mutex<HashMap<String, String>>>,
    #[cfg(target_os = "macos")]
    pointers: std::sync::Arc<Mutex<HashMap<usize, String>>>,
}

impl BrowserWebviews {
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

    fn fit(app: &AppHandle, rect: PaneRect) -> PaneRect {
        let rect = rect.sanitized();
        match Self::window_rect(app) {
            Some(window) => rect.clamped_to(window),
            None => rect,
        }
    }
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
        self.open_with_session(app, pane, None, url, rect)
    }

    pub fn open_with_session(
        &self,
        app: &AppHandle,
        pane: &str,
        session_id: Option<&str>,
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
        let loaded_session = session_id.map(str::to_string);
        let login_panes = self.login_panes.clone();
        let titled = app.clone();
        let titled_pane = pane.to_string();
        let popup = app.clone();
        let popup_pane = pane.to_string();
        let download = app.clone();
        let download_pane = pane.to_string();
        let builder = WebviewBuilder::new(label, WebviewUrl::External(parsed))
            // EXTERNAL(Tauri): Tauri injects and re-injects its IPC globals into child webviews
            // after builder initialization scripts run, so isolation depends strictly on
            // capability ACLs never granting commands to browser panes.
            .on_navigation(|url| policy::navigation_allowed(url.as_str()).is_ok())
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
                    super::webmcp::reset(&loaded, &loaded_pane, "The page changed.");
                }
                let committed = committed_url(started, payload.url().as_str());
                if let Some(url) = committed.as_deref() {
                    let owner_session = {
                        let host = loaded.state::<crate::browser::BrowserHost>();
                        host.with(|registry| {
                            registry.set_url(&loaded_pane, url);
                            registry
                                .pane(&loaded_pane)
                                .and_then(|pane| pane.session_id.clone())
                        })
                        .ok()
                        .flatten()
                        .or_else(|| loaded_session.clone())
                    };
                    if let Some(sid) = owner_session {
                        if crate::teammates_browser::is_teammate_owned_session(&loaded, &sid) {
                            let transition = if let Ok(mut active) = login_panes.lock() {
                                evaluate_login_transition(&mut active, &loaded_pane, url)
                            } else {
                                LoginTransition::Unchanged
                            };
                            if let Some(target) = crate::window::primary_workspace_window(&loaded) {
                                match transition {
                                    LoginTransition::NeedsHuman { host, reason } => {
                                        let _ = target.emit(
                                            CREW_BROWSER_NEEDS_HUMAN_EVENT,
                                            CrewBrowserNeedsHumanPayload {
                                                session_id: sid,
                                                pane_id: loaded_pane.clone(),
                                                url: url.to_string(),
                                                host,
                                                reason: reason.to_string(),
                                            },
                                        );
                                    }
                                    LoginTransition::Cleared => {
                                        let _ = target.emit(
                                            CREW_BROWSER_LOGIN_CLEARED_EVENT,
                                            CrewBrowserLoginClearedPayload {
                                                session_id: sid,
                                                pane_id: loaded_pane.clone(),
                                            },
                                        );
                                    }
                                    LoginTransition::Unchanged => {}
                                }
                            }
                        }
                    }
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
            .initialization_script(vibegrid_app::webmcp::SHIM_SCRIPT);
        #[cfg(target_os = "macos")]
        let builder = builder.initialization_script(vibegrid_app::browser_vault::capture::script(
            "window.webkit.messageHandlers.vaultCapture.postMessage(payload)",
        ));
        let builder = if pane.starts_with("crew-teach-") {
            builder.initialization_script(include_str!("teach.js"))
        } else {
            builder
        };
        let isolated_profile = session_id.and_then(|sid| {
            crate::teammates_browser::resolve_browser_profile_for_session(app, sid)
        });
        #[cfg(target_os = "macos")]
        let builder = builder.data_store_identifier(match isolated_profile.as_deref() {
            Some(slug) => crate::teammates_browser::data_store_uuid_for_profile(slug),
            None => DATA_STORE_ID,
        });
        #[cfg(not(target_os = "macos"))]
        let builder = builder.data_directory(match isolated_profile.as_deref() {
            Some(slug) => {
                let base = app
                    .path()
                    .app_data_dir()
                    .unwrap_or_else(|_| std::env::temp_dir());
                let dir = crate::teammates_browser::profiles_root(&base).join(slug);
                let _ = std::fs::create_dir_all(&dir);
                dir
            }
            None => browser_profile_dir(app),
        });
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
            #[cfg(target_os = "macos")]
            {
                super::capture::unregister(&previous);
                super::webmcp::unregister(&previous);
            }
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
            Value::String(inner) => serde_json::from_str(&inner)
                .map_err(|_| "The page returned an unreadable answer.".to_string()),
            other => Ok(other),
        }
    }

    pub fn close(&self, pane: &str) {
        if let Ok(mut panes) = self.panes.lock() {
            if let Some(webview) = panes.remove(pane) {
                #[cfg(target_os = "macos")]
                {
                    super::capture::unregister(&webview);
                    super::webmcp::unregister(&webview);
                }
                let _ = webview.close();
            }
        }
        if let Ok(mut active) = self.login_panes.lock() {
            active.remove(pane);
        }
        #[cfg(target_os = "macos")]
        self.forget_pointer(pane);
    }

    pub fn close_all(&self) {
        if let Ok(mut panes) = self.panes.lock() {
            for (_, webview) in panes.drain() {
                #[cfg(target_os = "macos")]
                {
                    super::capture::unregister(&webview);
                    super::webmcp::unregister(&webview);
                }
                let _ = webview.close();
            }
        }
        if let Ok(mut active) = self.login_panes.lock() {
            active.clear();
        }
        #[cfg(target_os = "macos")]
        if let Ok(mut pointers) = self.pointers.lock() {
            pointers.clear();
        }
    }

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

    #[test]
    fn detects_login_2fa_and_sso_urls_and_ignores_normal_pages() {
        assert_eq!(
            detect_login_or_2fa_url("https://github.com/login"),
            Some(("github.com".to_string(), "login"))
        );
        assert_eq!(
            detect_login_or_2fa_url("https://github.com/sessions/two-factor/app"),
            Some(("github.com".to_string(), "2fa"))
        );
        assert_eq!(
            detect_login_or_2fa_url("https://accounts.google.com/v3/signin/challenge/totp"),
            Some(("accounts.google.com".to_string(), "2fa"))
        );
        assert_eq!(
            detect_login_or_2fa_url("https://acme.okta.com/app/UserHome"),
            Some(("acme.okta.com".to_string(), "sso"))
        );
        assert_eq!(
            detect_login_or_2fa_url("https://app.example.com/oauth2/authorize?client_id=abc"),
            Some(("app.example.com".to_string(), "sso"))
        );
        assert_eq!(
            detect_login_or_2fa_url("https://login.example.com/"),
            Some(("login.example.com".to_string(), "login"))
        );
        assert_eq!(
            detect_login_or_2fa_url("https://github.com/org/repo/pull/42"),
            None
        );
        assert_eq!(
            detect_login_or_2fa_url("https://docs.example.com/guide/authentication"),
            None
        );
        assert_eq!(
            detect_login_or_2fa_url("https://app.example.com/auth/callback?code=xyz"),
            None
        );
        assert_eq!(detect_login_or_2fa_url("about:blank"), None);
        assert_eq!(detect_login_or_2fa_url("file:///etc/passwd"), None);
    }

    #[test]
    fn login_transition_emits_needs_human_and_clears_only_after_leaving_login_flow() {
        let mut active = HashMap::new();
        assert_eq!(
            evaluate_login_transition(&mut active, "pane-1", "https://example.com/dashboard"),
            LoginTransition::Unchanged
        );
        assert_eq!(
            evaluate_login_transition(&mut active, "pane-1", "https://github.com/login"),
            LoginTransition::NeedsHuman {
                host: "github.com".to_string(),
                reason: "login",
            }
        );
        assert_eq!(
            evaluate_login_transition(
                &mut active,
                "pane-1",
                "https://github.com/sessions/two-factor/app"
            ),
            LoginTransition::NeedsHuman {
                host: "github.com".to_string(),
                reason: "2fa",
            }
        );
        assert_eq!(
            evaluate_login_transition(&mut active, "pane-1", "https://github.com/org/repo"),
            LoginTransition::Cleared
        );
        assert_eq!(
            evaluate_login_transition(&mut active, "pane-1", "https://github.com/org/repo/issues"),
            LoginTransition::Unchanged
        );
    }
}
