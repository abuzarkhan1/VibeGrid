//! The macOS capture channel for a Tauri browser pane.
//!
//! A native WKScriptMessageHandler receives the submitted sign-in the fixed
//! capture script posts. The origin is the webview's own URL — never a value
//! the page chose — and the password goes straight to the vault host, never
//! into the React frontend. The frontend only ever sees pane, origin, username.

use objc2::rc::Retained;
use objc2::runtime::ProtocolObject;
use objc2::{define_class, msg_send, DefinedClass, MainThreadMarker, MainThreadOnly};
use objc2_foundation::{NSObject, NSObjectProtocol, NSString};
use objc2_web_kit::{WKScriptMessage, WKScriptMessageHandler, WKUserContentController, WKWebView};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::browser_vault::commands::VaultHost;

pub const OFFER_EVENT: &str = "vibegrid://browser-vault-offer";
pub const HANDLER_NAME: &str = "vaultCapture";

/// The save prompt the frontend sees: which pane, site and username — never
/// the password. The host holds the captured password until accept or dismiss.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OfferPayload {
    pub pane: String,
    pub origin: String,
    pub username: String,
}

/// Where a captured sign-in goes. The Tauri app hands it to the vault host and
/// emits the redacted offer; the runtime probe records it so the live WebKit
/// boundary can be exercised without an app handle.
pub trait CaptureSink: Send + 'static {
    fn captured(&self, origin: &str, username: &str, password: &str);
}

struct CaptureIvars {
    sink: Box<dyn CaptureSink>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[name = "VibeGridVaultCapture"]
    #[thread_kind = MainThreadOnly]
    #[ivars = CaptureIvars]
    struct CaptureHandler;
    unsafe impl NSObjectProtocol for CaptureHandler {}
    unsafe impl WKScriptMessageHandler for CaptureHandler {
        // The page handed us a submitted sign-in. The origin is the webview's
        // own URL and the password goes straight to the host; only the redacted
        // offer is emitted to the frontend.
        #[unsafe(method(userContentController:didReceiveScriptMessage:))]
        unsafe fn captured(&self, _: &WKUserContentController, message: &WKScriptMessage) {
            let body = unsafe { message.body() };
            let Some(text) = body.downcast_ref::<NSString>() else {
                return;
            };
            let Some(captured) =
                vibegrid_app_core::browser_vault::capture::parse(&text.to_string())
            else {
                return;
            };
            let origin = unsafe { message.webView() }
                .and_then(|web| unsafe { web.URL() })
                .and_then(|url| url.absoluteString())
                .map(|url| url.to_string());
            let Some(origin) = origin else {
                return;
            };
            self.ivars()
                .sink
                .captured(&origin, &captured.username, &captured.password);
        }
    }
);

/// The host's sink: the vault decides whether to offer saving, and only the
/// redacted offer reaches the frontend.
struct TauriSink {
    app: AppHandle,
    pane: String,
}

impl CaptureSink for TauriSink {
    fn captured(&self, origin: &str, username: &str, password: &str) {
        let host = self.app.state::<VaultHost>();
        let offer = host.offer_capture(origin, username, password);
        if let Ok(Some(offer)) = offer {
            let _ = self.app.emit(
                OFFER_EVENT,
                OfferPayload {
                    pane: self.pane.clone(),
                    origin: offer.origin,
                    username: offer.username,
                },
            );
        }
    }
}

/// Register the capture handler on a live pane's webview. WKWebView copies its
/// configuration at init, so the handler is added to the webview's own live
/// controller here; the capture script itself is injected by the builder before
/// init. The controller retains the handler for the webview's lifetime.
pub fn register(webview: &tauri::Webview, app: &AppHandle, pane: &str) {
    let sink = Box::new(TauriSink {
        app: app.clone(),
        pane: pane.to_string(),
    });
    let _ = webview.with_webview(move |platform| {
        // Safety: Tauri hands back the WKWebView this child was created with,
        // and the handle stays alive for the call.
        let view: &WKWebView = unsafe { &*platform.inner().cast::<WKWebView>() };
        let controller = unsafe { view.configuration().userContentController() };
        register_on_controller(&controller, sink);
    });
}

/// Add the capture handler to a controller on the main thread. Kept separate
/// from `register` so the runtime probe can drive the same handler on a
/// webview it owns.
pub fn register_on_controller(controller: &WKUserContentController, sink: Box<dyn CaptureSink>) {
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let handler = CaptureHandler::alloc(mtm).set_ivars(CaptureIvars { sink });
    unsafe {
        let handler: Retained<CaptureHandler> = msg_send![super(handler), init];
        controller.addScriptMessageHandler_name(
            ProtocolObject::from_ref(&*handler),
            &NSString::from_str(HANDLER_NAME),
        );
        // The controller holds its own retain; dropping ours here would
        // release the handler while the page can still post to it.
        std::mem::forget(handler);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_offer_payload_carries_no_password_field() {
        let payload = OfferPayload {
            pane: "pane-a".to_string(),
            origin: "https://example.com".to_string(),
            username: "ada".to_string(),
        };
        let json = serde_json::to_value(&payload).unwrap();
        assert_eq!(json.get("pane").unwrap(), "pane-a");
        assert_eq!(json.get("origin").unwrap(), "https://example.com");
        assert_eq!(json.get("username").unwrap(), "ada");
        assert!(json.get("password").is_none());
        assert!(json.get("p").is_none());
    }

    #[test]
    fn the_capture_script_posts_to_the_registered_handler_name() {
        let script = vibegrid_app_core::browser_vault::capture::script(&format!(
            "window.webkit.messageHandlers.{HANDLER_NAME}.postMessage(payload)"
        ));
        assert!(script.contains(HANDLER_NAME));
        assert!(script.contains("postMessage(payload)"));
    }
}
