use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::webview::{NewWindowFeatures, NewWindowResponse, PageLoadEvent, WebviewWindowBuilder};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WindowEvent};

use super::policy;

pub const EVENT: &str = "vibegrid://browser-popup";
pub const MAX_POPUPS: usize = 4;
pub(crate) const POPUP_LIFETIME: Duration = Duration::from_secs(600);
const HARDENING_SCRIPT: &str = include_str!("page_hardening.js");

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PopupPhase {
    Opened,
    Navigated,
    Returned,
    Closed,
    TimedOut,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PopupEvent {
    pub popup: String,
    pub pane: String,
    pub url: Option<String>,
    pub title: Option<String>,
    pub phase: PopupPhase,
}

struct PopupRecord {
    window: WebviewWindow,
    pane: String,
    url: String,
    title: String,
    opened_at: Instant,
}

impl PopupRecord {
    fn event(&self, id: &str, phase: PopupPhase) -> PopupEvent {
        PopupEvent {
            popup: id.to_string(),
            pane: self.pane.clone(),
            url: Some(self.url.clone()),
            title: (!self.title.is_empty()).then(|| self.title.clone()),
            phase,
        }
    }
}

#[derive(Default)]
struct PopupState {
    records: HashMap<String, PopupRecord>,
    pending: usize,
}

#[derive(Default)]
pub struct PopupHost {
    inner: Mutex<PopupState>,
    next: AtomicU64,
}

impl PopupHost {
    fn lock(&self) -> Result<std::sync::MutexGuard<'_, PopupState>, String> {
        self.inner
            .lock()
            .map_err(|_| "Popup state unavailable".into())
    }

    fn reserve(&self) -> Result<(), String> {
        let mut state = self.lock()?;
        if state.records.len() + state.pending >= MAX_POPUPS {
            return Err("Too many popup windows are open.".into());
        }
        state.pending += 1;
        Ok(())
    }

    fn release(&self) {
        if let Ok(mut state) = self.lock() {
            state.pending = state.pending.saturating_sub(1);
        }
    }

    fn insert(&self, id: String, record: PopupRecord) -> Result<(), String> {
        let mut state = self.lock()?;
        state.pending = state.pending.saturating_sub(1);
        state.records.insert(id, record);
        Ok(())
    }

    pub fn open(
        &self,
        app: &AppHandle,
        pane: &str,
        child: bool,
        raw: &str,
        features: NewWindowFeatures,
    ) -> Result<WebviewWindow, String> {
        let target = popup_decision(child, raw)?;
        let info = app
            .state::<super::BrowserHost>()
            .with(|registry| registry.pane(pane).cloned())?
            .ok_or("That browser pane is not open")?;
        if !info.visible {
            return Err("Switch to the browser tab before opening its popup.".into());
        }
        let opener_url = app
            .state::<super::BrowserWebviews>()
            .current_url(pane)
            .unwrap_or(info.url);
        let parsed = target
            .parse()
            .map_err(|_| policy::UNSUPPORTED_SCHEME.to_string())?;
        self.reserve()?;
        let id = format!("popup-{}", self.next.fetch_add(1, Ordering::Relaxed));
        let label = format!("browser-popup-{id}");
        let loaded_app = app.clone();
        let loaded_id = id.clone();
        let loaded_opener = opener_url.clone();
        let titled_app = app.clone();
        let titled_id = id.clone();
        let closed_app = app.clone();
        let closed_id = id.clone();
        let mut builder = WebviewWindowBuilder::new(app, label, WebviewUrl::External(parsed))
            .title("Sign in")
            .inner_size(560.0, 760.0)
            .min_inner_size(360.0, 480.0)
            .resizable(true)
            .on_navigation(|url| policy::navigation_allowed(url.as_str()).is_ok())
            .on_new_window(|_, _| NewWindowResponse::Deny)
            .on_download(|_, _| false)
            .on_page_load(move |_window, payload| {
                if payload.event() != PageLoadEvent::Finished {
                    return;
                }
                let Ok(url) = policy::navigation_allowed(payload.url().as_str()) else {
                    return;
                };
                if let Some(host) = loaded_app.try_state::<PopupHost>() {
                    if let Some(phase) = navigation_phase(&loaded_opener, &url) {
                        host.navigated(&loaded_id, url, phase);
                    } else {
                        host.set_url(&loaded_id, url);
                    }
                }
            })
            .on_document_title_changed(move |window, title| {
                let _ = window.set_title(&title);
                if let Some(host) = titled_app.try_state::<PopupHost>() {
                    host.set_title(&titled_id, title);
                }
            })
            .initialization_script(HARDENING_SCRIPT);
        #[cfg(target_os = "macos")]
        {
            builder =
                builder.with_webview_configuration(features.opener().target_configuration.clone());
        }
        #[cfg(windows)]
        {
            builder = builder.with_environment(features.opener().environment.clone());
        }
        #[cfg(target_os = "linux")]
        {
            builder = builder.with_related_view(features.opener().webview.clone());
        }
        #[cfg(not(target_os = "macos"))]
        {
            builder = builder.data_directory(super::webviews::browser_profile_dir(app));
        }
        let window = match builder.build() {
            Ok(window) => window,
            Err(error) => {
                self.release();
                return Err(error.to_string());
            }
        };
        window.on_window_event(move |event| {
            if matches!(event, WindowEvent::CloseRequested { .. }) {
                if let Some(host) = closed_app.try_state::<PopupHost>() {
                    host.remove(&closed_id, PopupPhase::Closed);
                }
            }
        });
        let record = PopupRecord {
            window: window.clone(),
            pane: pane.to_string(),
            url: target,
            title: String::new(),
            opened_at: Instant::now(),
        };
        let event = record.event(&id, PopupPhase::Opened);
        if let Err(error) = self.insert(id.clone(), record) {
            let _ = window.close();
            return Err(error);
        }
        let _ = app.emit(EVENT, event);
        let timer_app = app.clone();
        let timer_id = id;
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(POPUP_LIFETIME).await;
            if let Some(host) = timer_app.try_state::<PopupHost>() {
                host.expire(&timer_id);
            }
        });
        Ok(window)
    }

    fn set_url(&self, id: &str, url: String) {
        if let Ok(mut state) = self.lock() {
            if let Some(record) = state.records.get_mut(id) {
                record.url = url;
            }
        }
    }

    fn set_title(&self, id: &str, title: String) {
        if let Ok(mut state) = self.lock() {
            if let Some(record) = state.records.get_mut(id) {
                record.title = title;
            }
        }
    }

    fn navigated(&self, id: &str, url: String, phase: PopupPhase) {
        let emitted = match self.lock() {
            Ok(mut state) => state.records.get_mut(id).map(|record| {
                record.url = url;
                let event = record.event(id, phase);
                (record.window.app_handle().clone(), event)
            }),
            Err(_) => None,
        };
        if let Some((app, event)) = emitted {
            let _ = app.emit(EVENT, event);
        }
    }

    fn remove(&self, id: &str, phase: PopupPhase) {
        let removed = match self.lock() {
            Ok(mut state) => state.records.remove(id).map(|record| {
                let event = record.event(id, phase);
                (record.window.app_handle().clone(), event)
            }),
            Err(_) => None,
        };
        if let Some((app, event)) = removed {
            let _ = app.emit(EVENT, event);
        }
    }

    fn expire(&self, id: &str) {
        let expired = match self.lock() {
            Ok(state) => state
                .records
                .get(id)
                .is_some_and(|record| lifecycle_expired(record.opened_at, Instant::now())),
            Err(_) => false,
        };
        if expired {
            self.close(id, PopupPhase::TimedOut);
        }
    }

    pub fn close(&self, id: &str, phase: PopupPhase) {
        let removed = match self.lock() {
            Ok(mut state) => state.records.remove(id).map(|record| {
                let app = record.window.app_handle().clone();
                let event = record.event(id, phase);
                (record.window, app, event)
            }),
            Err(_) => None,
        };
        if let Some((window, app, event)) = removed {
            let _ = app.emit(EVENT, event);
            let _ = window.close();
        }
    }

    pub fn close_parent(&self, pane: &str) {
        let ids: Vec<String> = match self.lock() {
            Ok(state) => state
                .records
                .iter()
                .filter(|(_, record)| record.pane == pane)
                .map(|(id, _)| id.clone())
                .collect(),
            Err(_) => Vec::new(),
        };
        for id in ids {
            self.close(&id, PopupPhase::Closed);
        }
    }

    pub fn close_all(&self) {
        let ids: Vec<String> = match self.lock() {
            Ok(state) => state.records.keys().cloned().collect(),
            Err(_) => Vec::new(),
        };
        for id in ids {
            self.close(&id, PopupPhase::Closed);
        }
    }
}

fn popup_decision(child: bool, raw: &str) -> Result<String, String> {
    if child {
        return Err("Popup windows cannot open more windows.".into());
    }
    if raw.trim() == "about:blank" {
        return Ok("about:blank".into());
    }
    policy::navigation_allowed(raw)
}

fn navigation_phase(opener_url: &str, current_url: &str) -> Option<PopupPhase> {
    let current = policy::navigation_allowed(current_url).ok()?;
    if current == opener_url {
        return None;
    }
    let opener = url::Url::parse(opener_url).ok()?;
    let current = url::Url::parse(&current).ok()?;
    Some(if opener.origin() == current.origin() {
        PopupPhase::Returned
    } else {
        PopupPhase::Navigated
    })
}

fn lifecycle_expired(opened_at: Instant, now: Instant) -> bool {
    now.duration_since(opened_at) >= POPUP_LIFETIME
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    #[test]
    fn oauth_may_defer_its_url_but_local_schemes_are_refused() {
        assert_eq!(popup_decision(false, "about:blank").unwrap(), "about:blank");
        assert_eq!(
            popup_decision(false, "https://accounts.example/oauth").unwrap(),
            "https://accounts.example/oauth"
        );
        for raw in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,hi",
            "",
        ] {
            assert!(popup_decision(false, raw).is_err(), "{raw} must be refused");
        }
    }

    #[test]
    fn popups_are_bounded_and_cannot_spawn_nested_windows() {
        assert!(popup_decision(true, "https://example.com").is_err());
    }

    #[test]
    fn the_budget_reserves_slots_before_a_window_exists() {
        let host = PopupHost::default();
        for _ in 0..MAX_POPUPS {
            host.reserve().unwrap();
        }
        assert!(host.reserve().is_err());
        host.release();
        host.reserve().unwrap();
    }

    #[test]
    fn only_a_callback_to_the_opener_origin_is_a_return() {
        assert_eq!(
            navigation_phase(
                "https://example.com/login",
                "https://example.com/callback?code=1"
            ),
            Some(PopupPhase::Returned)
        );
        assert_eq!(
            navigation_phase(
                "https://example.com/login",
                "https://accounts.example/consent"
            ),
            Some(PopupPhase::Navigated)
        );
        assert_eq!(
            navigation_phase("https://example.com/login", "https://example.com/login"),
            None
        );
        assert_eq!(navigation_phase("about:blank", "file:///etc/passwd"), None);
    }

    #[test]
    fn an_unfinished_popup_expires_at_the_lifetime_budget() {
        let opened = Instant::now();
        assert!(!lifecycle_expired(
            opened,
            opened + POPUP_LIFETIME - Duration::from_secs(1)
        ));
        assert!(lifecycle_expired(opened, opened + POPUP_LIFETIME));
    }
}
