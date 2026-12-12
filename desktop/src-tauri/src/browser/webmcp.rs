//! WebMCP page tools for a browser pane.
//!
//! A page registers tools through the injected shim, which posts to the
//! `vibegridWebMcp` message handler — a dedicated native channel, never Tauri
//! IPC. This host keeps the per-pane state (validated list, consent switch,
//! pending calls), answers `browser_webmcp_list`/`browser_webmcp_call` for the
//! agent, and feeds the pane chrome's Page tools section.

use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::mpsc::Receiver;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager};

use super::webviews::BrowserWebviews;
#[cfg(any(target_os = "macos", test))]
use vibegrid_app::webmcp::PageMessage;
use vibegrid_app::webmcp::{self, PaneTools};

pub const EVENT: &str = "vibegrid://browser-webmcp";
/// The shim answers synchronously, so this only covers a wedged main thread.
const ACCEPT_TIMEOUT: Duration = Duration::from_secs(2);
/// The page's own timeout fires first; this grace lets that answer win.
const TIMEOUT_GRACE: Duration = Duration::from_millis(750);

#[derive(Default)]
pub struct WebMcpHost {
    panes: Mutex<HashMap<String, PaneTools>>,
}

impl WebMcpHost {
    fn with<T>(&self, pane: &str, f: impl FnOnce(&mut PaneTools) -> T) -> T {
        let mut panes = match self.panes.lock() {
            Ok(panes) => panes,
            Err(poisoned) => poisoned.into_inner(),
        };
        f(panes.entry(pane.to_string()).or_default())
    }

    /// One message from the pane's shim. Returns the new list payload when the
    /// list changed, so the channel can refresh the pane chrome.
    #[cfg(any(target_os = "macos", test))]
    pub fn message(&self, pane: &str, origin: &str, text: &str) -> Option<Value> {
        // An oversized report is the page's own doing and the user should see
        // it; anything else on this channel that does not parse is noise.
        if text.len() > webmcp::MAX_MESSAGE_BYTES {
            self.with(pane, |state| {
                state.record_error("The page sent a page-tool message over the 160 KiB limit.");
            });
            return Some(self.list(pane));
        }
        match webmcp::parse_message(text)? {
            PageMessage::Tools(tools) => {
                self.apply_json(pane, origin, &json!({ "tools": tools }));
                Some(self.list(pane))
            }
            PageMessage::Result { call_id, answer } => {
                // A page's answer becomes the model's input; the core caps it.
                let answer = answer.and_then(webmcp::sane_result);
                self.resolve(pane, call_id, answer);
                None
            }
        }
    }

    pub fn apply_json(&self, pane: &str, origin: &str, payload: &Value) {
        self.with(pane, |state| state.apply_json(origin, payload));
    }

    #[cfg(any(target_os = "macos", test))]
    pub fn resolve(&self, pane: &str, call_id: u64, answer: Result<Value, String>) -> bool {
        self.with(pane, |state| state.resolve(call_id, answer))
    }

    pub fn list(&self, pane: &str) -> Value {
        let mut payload = self.with(pane, |state| state.list_payload());
        if let Some(object) = payload.as_object_mut() {
            object.insert("pane".to_string(), json!(pane));
        }
        payload
    }

    pub fn set_enabled(&self, pane: &str, enabled: bool, origin: &str) -> Value {
        self.with(pane, |state| state.set_enabled(enabled, origin));
        self.list(pane)
    }

    pub fn reset(&self, pane: &str, reason: &str) {
        self.with(pane, |state| state.reset(reason));
    }

    pub fn remove(&self, pane: &str) {
        if let Ok(mut panes) = self.panes.lock() {
            panes.remove(pane);
        }
    }

    pub fn begin_call(
        &self,
        pane: &str,
        name: &str,
        confirm: bool,
        now_ms: u64,
        live_url: &str,
    ) -> Result<(u64, Receiver<Result<Value, String>>), String> {
        self.with(pane, |state| {
            state.begin_call_for_origin(name, confirm, now_ms, live_url)
        })
    }

    pub fn cancel(&self, pane: &str, call_id: u64, reason: &str) {
        self.with(pane, |state| state.cancel(call_id, reason));
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or_default()
}

/// The script that starts one page tool call. It answers synchronously with
/// whether the bridge exists; the result arrives on the message channel.
fn invoke_script(call_id: u64, name: &str, arguments: &Value, timeout_ms: u64) -> String {
    let name = serde_json::to_string(name).unwrap_or_else(|_| "\"\"".to_string());
    let args = serde_json::to_string(arguments).unwrap_or_else(|_| "{}".to_string());
    let args = serde_json::to_string(&args).unwrap_or_else(|_| "\"{}\"".to_string());
    format!(
        "(function(){{ var bridge = window.__vibegridWebMcp; \
         if (!bridge) {{ return JSON.stringify({{accepted:false}}); }} \
         bridge.invoke({call_id}, {name}, {args}, {timeout_ms}); \
         return JSON.stringify({{accepted:true}}); }})()"
    )
}

/// The agent-facing call. Runs inside the pane's serial lock and the registry's
/// epoch guard, so a takeover or a closed pane cancels it like any other tool.
pub fn call_tool(app: &AppHandle, pane: &str, args: &Value) -> Result<Value, String> {
    let name = args
        .get("name")
        .and_then(Value::as_str)
        .filter(|name| !name.is_empty())
        .ok_or("This tool needs a non-empty `name`")?;
    let arguments = args.get("arguments").cloned().unwrap_or_else(|| json!({}));
    let confirm = args
        .get("confirm")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let timeout_ms = webmcp::timeout_ms(args.get("timeout_ms").and_then(Value::as_u64));

    let host = app.state::<WebMcpHost>();
    let live_url = super::current_url(app, pane)?;
    let (call_id, receiver) = host.begin_call(pane, name, confirm, now_ms(), &live_url)?;
    let script = invoke_script(call_id, name, &arguments, timeout_ms);
    let accepted = app
        .state::<BrowserWebviews>()
        .eval_json(pane, &script, ACCEPT_TIMEOUT)
        .map(|value| {
            value
                .get("accepted")
                .and_then(Value::as_bool)
                .unwrap_or(false)
        })
        .unwrap_or(false);
    if !accepted {
        host.cancel(pane, call_id, "The page has no tool bridge yet.");
        return Err("The page has no tool bridge yet.".into());
    }
    match receiver.recv_timeout(Duration::from_millis(timeout_ms) + TIMEOUT_GRACE) {
        Ok(Ok(value)) => Ok(json!({ "ok": true, "result": value, "untrusted": true })),
        Ok(Err(message)) => Err(message),
        Err(_) => {
            // The page's own timeout should have answered; this is the backstop.
            host.cancel(pane, call_id, "The page did not answer in time.");
            app.state::<BrowserWebviews>()
                .eval(
                    pane,
                    &format!(
                        "window.__vibegridWebMcp && window.__vibegridWebMcp.cancel({call_id})"
                    ),
                )
                .ok();
            Err("The page did not answer in time.".into())
        }
    }
}

/// What the pane chrome shows: refresh from the live document first, so a
/// re-enabled or reloaded page reports its current tools.
pub fn page_tools(app: &AppHandle, pane: &str) -> Value {
    let host = app.state::<WebMcpHost>();
    let origin = super::current_url(app, pane).unwrap_or_default();
    let script = "(window.__vibegridWebMcp ? window.__vibegridWebMcp.list() : \"{}\")";
    if let Ok(value) = app
        .state::<BrowserWebviews>()
        .eval_json(pane, script, ACCEPT_TIMEOUT)
    {
        if value.get("tools").is_some() {
            host.apply_json(pane, &origin, &value);
        }
    }
    host.list(pane)
}

pub fn reset(app: &AppHandle, pane: &str, reason: &str) {
    if let Some(host) = app.try_state::<WebMcpHost>() {
        host.reset(pane, reason);
        let _ = app.emit(EVENT, host.list(pane));
    }
}

pub fn remove(app: &AppHandle, pane: &str) {
    if let Some(host) = app.try_state::<WebMcpHost>() {
        host.remove(pane);
    }
}

#[cfg(target_os = "macos")]
mod channel {
    use objc2::rc::Retained;
    use objc2::runtime::ProtocolObject;
    use objc2::{DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send};
    use objc2_foundation::{NSObject, NSObjectProtocol, NSString};
    use objc2_web_kit::{
        WKScriptMessage, WKScriptMessageHandler, WKUserContentController, WKWebView,
    };
    use tauri::{AppHandle, Emitter, Manager};

    use super::{EVENT, WebMcpHost};

    struct Ivars {
        app: AppHandle,
        pane: String,
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[name = "VibeGridWebMcp"]
        #[thread_kind = MainThreadOnly]
        #[ivars = Ivars]
        struct MessageHandler;
        unsafe impl NSObjectProtocol for MessageHandler {}
        unsafe impl WKScriptMessageHandler for MessageHandler {
            // A page will register and answer on this channel; the origin is
            // the webview's own URL, never a value the page chose.
            #[unsafe(method(userContentController:didReceiveScriptMessage:))]
            unsafe fn captured(&self, _: &WKUserContentController, message: &WKScriptMessage) {
                let body = unsafe { message.body() };
                let Some(text) = body.downcast_ref::<NSString>() else {
                    return;
                };
                let origin = unsafe { message.webView() }
                    .and_then(|web| unsafe { web.URL() })
                    .and_then(|url| url.absoluteString())
                    .map(|url| url.to_string());
                let Some(origin) = origin else {
                    return;
                };
                let app = &self.ivars().app;
                let Some(host) = app.try_state::<WebMcpHost>() else {
                    return;
                };
                if let Some(payload) = host.message(&self.ivars().pane, &origin, &text.to_string())
                {
                    let _ = app.emit(EVENT, payload);
                }
            }
        }
    );

    /// Add the page-tool handler to a live pane's webview, like the capture
    /// handler: the shim itself ships through the builder's init script.
    pub fn register(webview: &tauri::Webview, app: &AppHandle, pane: &str) {
        let app = app.clone();
        let pane = pane.to_string();
        let _ = webview.with_webview(move |platform| {
            // Safety: Tauri hands back the WKWebView this child was created
            // with, and the handle stays alive for the call.
            let view: &WKWebView = unsafe { &*platform.inner().cast::<WKWebView>() };
            let controller = unsafe { view.configuration().userContentController() };
            register_on_controller(&controller, app.clone(), &pane);
        });
    }

    pub fn register_on_controller(
        controller: &WKUserContentController,
        app: AppHandle,
        pane: &str,
    ) {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        let ivars = Ivars {
            app,
            pane: pane.to_string(),
        };
        let handler = MessageHandler::alloc(mtm).set_ivars(ivars);
        unsafe {
            let handler: Retained<MessageHandler> = msg_send![super(handler), init];
            controller.addScriptMessageHandler_name(
                ProtocolObject::from_ref(&*handler),
                &NSString::from_str(vibegrid_app::webmcp::HANDLER_NAME),
            );
            // The controller retains the handler for the webview's lifetime.
            std::mem::forget(handler);
        }
    }
}

#[cfg(target_os = "macos")]
pub use channel::register;

#[cfg(test)]
mod tests {
    use super::*;

    fn registered(host: &WebMcpHost) -> Value {
        host.message(
            "pane-a",
            "https://example.com",
            &json!({
                "kind": "tools",
                "tools": [{
                    "name": "lookup",
                    "description": "Find a record.",
                    "inputSchema": {"type": "object"},
                }],
            })
            .to_string(),
        )
        .expect("a tools message answers with the new list")
    }

    #[test]
    fn a_page_registration_becomes_the_list_payload_for_that_pane() {
        let host = WebMcpHost::default();
        let payload = registered(&host);

        assert_eq!(payload["pane"], "pane-a");
        assert_eq!(payload["origin"], "https://example.com");
        assert_eq!(payload["tools"][0]["name"], "lookup");
        assert_eq!(payload["untrusted"], true);
        // Off until the user turns page tools on for this pane.
        assert_eq!(payload["enabled"], false);
    }

    #[test]
    fn a_result_resolves_the_waiting_call_and_a_late_one_is_dropped() {
        let host = WebMcpHost::default();
        registered(&host);
        host.set_enabled("pane-a", true, "https://example.com");
        let (call_id, receiver) = host
            .begin_call("pane-a", "lookup", false, 0, "https://example.com")
            .unwrap();

        let changed = host.message(
            "pane-a",
            "https://example.com",
            &json!({"kind": "result", "callId": call_id, "ok": true, "result": {"id": 7}})
                .to_string(),
        );
        assert!(changed.is_none(), "a result is not a list change");
        assert_eq!(
            receiver.recv_timeout(Duration::from_millis(50)).unwrap(),
            Ok(json!({"id": 7}))
        );
        assert!(!host.resolve("pane-a", call_id, Ok(json!(1))));
    }

    #[test]
    fn an_oversized_result_is_refused_with_the_limit_named() {
        let host = WebMcpHost::default();
        registered(&host);
        host.set_enabled("pane-a", true, "https://example.com");
        let (call_id, receiver) = host
            .begin_call("pane-a", "lookup", false, 0, "https://example.com")
            .unwrap();

        host.message(
            "pane-a",
            "https://example.com",
            &json!({
                "kind": "result",
                "callId": call_id,
                "ok": true,
                "result": { "text": "z".repeat(70_000) },
            })
            .to_string(),
        );

        let error = receiver
            .recv_timeout(Duration::from_millis(50))
            .unwrap()
            .unwrap_err();
        assert!(error.contains("64 KiB"), "{error}");
    }

    #[test]
    fn navigation_resets_the_list_and_fails_waiting_calls() {
        let host = WebMcpHost::default();
        registered(&host);
        host.set_enabled("pane-a", true, "https://example.com");
        let (_, receiver) = host
            .begin_call("pane-a", "lookup", false, 0, "https://example.com")
            .unwrap();

        host.reset("pane-a", "The page changed.");

        assert_eq!(
            receiver.recv_timeout(Duration::from_millis(50)).unwrap(),
            Err("The page changed.".to_string())
        );
        let payload = host.list("pane-a");
        assert_eq!(payload["tools"].as_array().unwrap().len(), 0);
    }

    #[test]
    fn calls_are_refused_until_the_pane_enables_them_and_unknown_names_are_named() {
        let host = WebMcpHost::default();
        registered(&host);
        assert_eq!(
            host.begin_call("pane-a", "lookup", false, 0, "https://example.com")
                .unwrap_err(),
            "Page tools are off for this pane."
        );
        host.set_enabled("pane-a", true, "https://example.com");
        assert_eq!(
            host.begin_call("pane-a", "missing", false, 0, "https://example.com")
                .unwrap_err(),
            "No page tool named missing on this pane."
        );
        assert!(
            host.begin_call("pane-a", "lookup", false, 0, "https://example.com")
                .is_ok()
        );
    }

    #[test]
    fn removing_a_pane_forgets_its_tools_and_switch() {
        let host = WebMcpHost::default();
        registered(&host);
        host.set_enabled("pane-a", true, "https://example.com");

        host.remove("pane-a");

        let payload = host.list("pane-a");
        assert_eq!(payload["enabled"], false);
        assert_eq!(payload["tools"].as_array().unwrap().len(), 0);
    }

    #[test]
    fn the_invoke_script_names_the_bridge_and_embeds_the_arguments() {
        let script = invoke_script(9, "look\"up", &json!({"q": "a b"}), 5000);
        assert!(script.contains("__vibegridWebMcp"));
        assert!(script.contains("bridge.invoke(9,"));
        assert!(script.contains("look\\\"up"));
        assert!(script.contains("5000"));
        assert!(script.contains("accepted:false"));
    }

    #[test]
    fn an_oversized_page_message_is_named_in_the_list_payload() {
        let host = WebMcpHost::default();
        let payload = host
            .message(
                "pane-a",
                "https://example.com",
                &"z".repeat(webmcp::MAX_MESSAGE_BYTES + 1),
            )
            .expect("an oversized message refreshes the chrome");
        assert_eq!(
            payload["lastError"],
            "The page sent a page-tool message over the 160 KiB limit."
        );
    }

    #[test]
    fn noise_on_the_channel_is_ignored() {
        let host = WebMcpHost::default();
        assert!(
            host.message("pane-a", "https://example.com", "not json")
                .is_none()
        );
        assert!(
            host.message("pane-a", "https://example.com", r#"{"kind":"hello"}"#)
                .is_none()
        );
    }
}
