//! Tool execution against a browser pane.
//!
//! Every call goes through the pane registry first, so ownership, visibility,
//! the access toggle and takeover are decided before a webview is touched. The
//! DOM work happens in `agent_script.js`; its answer comes back through
//! `eval_with_callback`, which is a Rust-side callback and not a page channel.

use std::time::Duration;

use serde::Serialize;
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager};

use super::BrowserHost;
use super::policy;
use super::webviews::BrowserWebviews;

const SCRIPT: &str = include_str!("agent_script.js");
const CALL_TIMEOUT: Duration = Duration::from_secs(8);
/// How often a wait re-probes the page while it is waiting for a condition.
const WAIT_POLL_MS: u64 = 100;
/// The chrome shows which call is running, so a burst of tool calls never looks
/// like an idle pane that is doing something on its own.
pub const ACTIVITY_EVENT: &str = "vibegrid://browser-tool-activity";
const TEXT_DEFAULT: u64 = 20_000;
const TEXT_MIN: u64 = 1_000;
const TEXT_MAX: u64 = 100_000;
const SCROLL_PAGES_DEFAULT: f64 = 1.0;
const SCROLL_PAGES_MIN: f64 = 0.1;
const SCROLL_PAGES_MAX: f64 = 10.0;

#[derive(Clone, Serialize)]
struct ToolActivity<'a> {
    pane: &'a str,
    tool: &'a str,
    active: bool,
}

fn announce(app: &AppHandle, pane: &str, tool: &str, active: bool) {
    let _ = app.emit(ACTIVITY_EVENT, ToolActivity { pane, tool, active });
}

pub fn status(app: &AppHandle, session: &str) -> Result<Value, String> {
    let host = app.state::<BrowserHost>();
    host.with(|registry| {
        json!({
            "panes": registry.panes_for(session),
            "access": registry.access_enabled(session),
            "takenOver": registry.taken_over(session),
            "defaultPane": registry.resolve(session, None).ok().map(|pane| pane.id),
            "hasPanes": !registry.panes_for(session).is_empty(),
        })
    })
}

pub fn execute(app: &AppHandle, session: &str, tool: &str, args: &Value) -> Result<Value, String> {
    if tool == "browser_status" {
        return status(app, session);
    }
    // The Computer family shares this bridge: one authenticated loopback, one
    // session identity, two capabilities. It never touches a pane.
    if crate::computer_use_agent::handles(tool) {
        return crate::computer_use_agent::call(app, session, tool, args);
    }

    let host = app.state::<BrowserHost>();
    let pane_arg = args.get("pane").and_then(Value::as_str);
    // `with` answers with the registry's own Result nested in its lock guard.
    let guard = host
        .with(|registry| registry.begin_call(session, pane_arg))?
        .map_err(|error| error.message().to_string())?;

    // One call at a time per pane: snapshots would otherwise interleave with a
    // click that is still scrolling the page.
    let serial = host.pane_lock(&guard.pane);
    let held = serial.lock().map_err(|_| "Browser pane is unavailable")?;
    announce(app, &guard.pane, tool, true);
    let outcome = run(app, &guard.pane, tool, args);
    drop(held);
    // Paired with the start even on failure, so the chrome never keeps a chip
    // for a call that already ended.
    announce(app, &guard.pane, tool, false);

    let value = outcome?;
    host.with(|registry| registry.finish_call(&guard, value))?
        .map_err(|error| error.message().to_string())
}

fn run(app: &AppHandle, pane: &str, tool: &str, args: &Value) -> Result<Value, String> {
    match tool {
        "browser_navigate" => {
            let url = text_arg(args, "url")?;
            let target = policy::navigation_allowed(&url)?;
            let webviews = app.state::<BrowserWebviews>();
            webviews.navigate(pane, &target)?;
            let value = call_js(app, pane, "navigate", &json!({"url": target}))?;
            let host = app.state::<BrowserHost>();
            let reported = value
                .get("url")
                .and_then(Value::as_str)
                .unwrap_or(&target)
                .to_string();
            host.with(|registry| {
                registry.set_url(pane, &reported);
                registry.note_focus(pane);
            })?;
            Ok(value)
        }
        "browser_snapshot" => call_js(app, pane, "snapshot", &json!({})),
        "browser_back" => call_js(app, pane, "back", &json!({})),
        "browser_forward" => call_js(app, pane, "forward", &json!({})),
        "browser_reload" => call_js(app, pane, "reload", &json!({})),
        "browser_click" => {
            let reference = text_arg(args, "ref")?;
            call_js(app, pane, "click", &json!({"ref": reference}))
        }
        "browser_type" => {
            let reference = text_arg(args, "ref")?;
            let text = args.get("text").and_then(Value::as_str).unwrap_or_default();
            let submit = args.get("submit").and_then(Value::as_bool).unwrap_or(false);
            call_js(
                app,
                pane,
                "type",
                &json!({"ref": reference, "text": text, "submit": submit}),
            )
        }
        "browser_press" => {
            let key = text_arg(args, "key")?;
            call_js(app, pane, "press", &json!({"key": key}))
        }
        "browser_hover" => {
            let reference = text_arg(args, "ref")?;
            call_js(app, pane, "hover", &json!({"ref": reference}))
        }
        "browser_scroll" => {
            let direction = scroll_direction(args)?;
            let pages = scroll_pages(args);
            let reference = args.get("ref").and_then(Value::as_str);
            call_js(
                app,
                pane,
                "scroll",
                &json!({"direction": direction, "pages": pages, "ref": reference}),
            )
        }
        "browser_text" => {
            let max_chars = page_text_limit(args);
            call_js(app, pane, "text", &json!({"max_chars": max_chars}))
        }
        "browser_select" => {
            let reference = text_arg(args, "ref")?;
            let value = text_arg(args, "value")?;
            call_js(
                app,
                pane,
                "select",
                &json!({"ref": reference, "value": value}),
            )
        }
        "browser_wait" => {
            let text = args.get("text").and_then(Value::as_str);
            let reference = args.get("ref").and_then(Value::as_str);
            let subject = match (text, reference) {
                (Some(text), _) if !text.is_empty() => format!("text \"{text}\""),
                (_, Some(reference)) if !reference.is_empty() => format!("ref {reference}"),
                _ => return Err("browser_wait needs text or a ref".into()),
            };
            let timeout_ms = args
                .get("timeout_ms")
                .and_then(Value::as_u64)
                .unwrap_or(5_000)
                .clamp(100, 30_000);
            // The page cannot block for us, so the deadline lives here and
            // every iteration asks for a cheap synchronous probe.
            let waited_ms = wait_for_condition(
                &mut SystemClock,
                Duration::from_millis(timeout_ms),
                &subject,
                || {
                    let value = call_js(
                        app,
                        pane,
                        "wait_probe",
                        &json!({"text": text, "ref": reference}),
                    )?;
                    Ok(value.get("ok").and_then(Value::as_bool).unwrap_or(false))
                },
            )?;
            Ok(json!({ "ok": true, "waited_ms": waited_ms }))
        }
        "browser_screenshot" => {
            #[cfg(target_os = "macos")]
            {
                let cache = app
                    .path()
                    .app_cache_dir()
                    .map_err(|error| error.to_string())?;
                let path = super::screenshot::destination(&cache, pane);
                app.state::<BrowserWebviews>().capture(pane, &path)?;
                Ok(json!({ "ok": true, "format": "png", "path": path }))
            }
            #[cfg(not(target_os = "macos"))]
            Err(policy::SCREENSHOT_UNSUPPORTED.into())
        }
        "browser_webmcp_list" => Ok(super::webmcp::page_tools(app, pane)),
        "browser_webmcp_call" => super::webmcp::call_tool(app, pane, args),
        other => Err(format!("Unknown tool: {other}")),
    }
}

/// What a wait loop needs from time. Real runs sleep on the calling thread; a
/// test advances a counter instead of waiting in real time.
trait WaitClock {
    fn now_ms(&self) -> u64;
    fn sleep_ms(&mut self, millis: u64);
}

struct SystemClock;

impl WaitClock for SystemClock {
    fn now_ms(&self) -> u64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|elapsed| elapsed.as_millis() as u64)
            .unwrap_or_default()
    }

    fn sleep_ms(&mut self, millis: u64) {
        std::thread::sleep(Duration::from_millis(millis));
    }
}

/// `browser_wait` cannot loop inside the page: wry's macOS
/// `eval_with_callback` serializes the script's synchronous completion value
/// and never awaits a Promise, so a page-side timer returns `{}` before it
/// settles and every wait reports success. The page answers a synchronous
/// probe instead and this loop owns the deadline, so a real timeout is a
/// timeout and a satisfied condition reports how long it took.
fn wait_for_condition(
    clock: &mut impl WaitClock,
    timeout: Duration,
    subject: &str,
    mut probe: impl FnMut() -> Result<bool, String>,
) -> Result<u64, String> {
    let timeout_ms = timeout.as_millis() as u64;
    let started = clock.now_ms();
    loop {
        if probe()? {
            return Ok(clock.now_ms().saturating_sub(started));
        }
        let elapsed = clock.now_ms().saturating_sub(started);
        if elapsed >= timeout_ms {
            return Err(format!(
                "Timed out waiting for {subject} after {timeout_ms}ms"
            ));
        }
        // Never sleep past the deadline, so short timeouts stay short.
        clock.sleep_ms(WAIT_POLL_MS.min(timeout_ms - elapsed));
    }
}

fn text_arg(args: &Value, name: &str) -> Result<String, String> {
    match args.get(name).and_then(Value::as_str) {
        Some(value) if !value.is_empty() => Ok(value.to_string()),
        _ => Err(format!("This tool needs a non-empty `{name}`")),
    }
}

/// One `browser_text` answer lands in the agent's context, so the caller sets
/// the ceiling but never below a useful snippet or above a sane one.
fn page_text_limit(args: &Value) -> u64 {
    args.get("max_chars")
        .and_then(Value::as_u64)
        .unwrap_or(TEXT_DEFAULT)
        .clamp(TEXT_MIN, TEXT_MAX)
}

fn scroll_direction(args: &Value) -> Result<String, String> {
    let direction = args
        .get("direction")
        .and_then(Value::as_str)
        .unwrap_or("down");
    match direction {
        "up" | "down" | "top" | "bottom" => Ok(direction.to_string()),
        other => Err(format!("Unknown scroll direction: {other}")),
    }
}

fn scroll_pages(args: &Value) -> f64 {
    args.get("pages")
        .and_then(Value::as_f64)
        .unwrap_or(SCROLL_PAGES_DEFAULT)
        .clamp(SCROLL_PAGES_MIN, SCROLL_PAGES_MAX)
}

fn call_js(app: &AppHandle, pane: &str, action: &str, args: &Value) -> Result<Value, String> {
    let action = serde_json::to_string(action).map_err(|error| error.to_string())?;
    let args = serde_json::to_string(args).map_err(|error| error.to_string())?;
    let script = format!("(function(){{\n{SCRIPT}\n;return __vgRun({action}, {args});}})()");
    let webviews = app.state::<BrowserWebviews>();
    let value = webviews.eval_json(pane, &script, CALL_TIMEOUT)?;
    match value.get("error").and_then(Value::as_str) {
        Some("stale_ref") => Err(policy::STALE_REF.into()),
        Some(message) => Err(message.to_string()),
        None => Ok(value),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missing_argument_is_named() {
        assert_eq!(
            text_arg(&json!({}), "ref").unwrap_err(),
            "This tool needs a non-empty `ref`"
        );
        assert_eq!(
            text_arg(&json!({"ref": ""}), "ref").unwrap_err(),
            "This tool needs a non-empty `ref`"
        );
        assert_eq!(text_arg(&json!({"ref": "e3"}), "ref").unwrap(), "e3");
    }

    struct FakeClock {
        millis: u64,
    }

    impl WaitClock for FakeClock {
        fn now_ms(&self) -> u64 {
            self.millis
        }

        fn sleep_ms(&mut self, millis: u64) {
            self.millis += millis;
        }
    }

    #[test]
    fn a_wait_stops_as_soon_as_the_probe_is_satisfied() {
        let mut clock = FakeClock { millis: 0 };
        let mut probes = 0;
        let waited = wait_for_condition(
            &mut clock,
            Duration::from_millis(5_000),
            "text \"Saved\"",
            || {
                probes += 1;
                Ok(probes == 3)
            },
        )
        .unwrap();
        assert_eq!(probes, 3);
        assert_eq!(waited, 200);
        assert_eq!(clock.millis, 200);
    }

    #[test]
    fn a_wait_reports_the_subject_and_the_deadline_when_it_times_out() {
        let mut clock = FakeClock { millis: 0 };
        let error = wait_for_condition(&mut clock, Duration::from_millis(250), "ref e12", || {
            Ok(false)
        })
        .unwrap_err();
        assert_eq!(error, "Timed out waiting for ref e12 after 250ms");
        // It stops at the deadline rather than overshooting it by a poll.
        assert_eq!(clock.millis, 250);
    }

    #[test]
    fn a_probe_failure_ends_the_wait_at_once() {
        let mut clock = FakeClock { millis: 0 };
        let error = wait_for_condition(
            &mut clock,
            Duration::from_millis(1_000),
            "text \"x\"",
            || Err("stale_ref".into()),
        )
        .unwrap_err();
        assert_eq!(error, "stale_ref");
        assert_eq!(clock.millis, 0);
    }

    #[test]
    fn the_injected_script_carries_the_actions_and_the_stale_marker() {
        for needle in [
            "__vgRun",
            "stale_ref",
            "data-vibegrid-ref",
            "requestSubmit",
            "wait_probe",
            "JSON.stringify",
            "tool === 'back'",
            "tool === 'forward'",
            "tool === 'reload'",
            "tool === 'hover'",
            "tool === 'scroll'",
            "tool === 'text'",
        ] {
            assert!(SCRIPT.contains(needle), "agent script is missing {needle}");
        }
    }

    #[test]
    fn page_text_is_bounded_so_one_call_cannot_flood_the_agent() {
        assert_eq!(page_text_limit(&json!({})), TEXT_DEFAULT);
        assert_eq!(page_text_limit(&json!({ "max_chars": 5_000 })), 5_000);
        assert_eq!(page_text_limit(&json!({ "max_chars": 10 })), TEXT_MIN);
        assert_eq!(
            page_text_limit(&json!({ "max_chars": 10_000_000 })),
            TEXT_MAX
        );
        assert_eq!(
            page_text_limit(&json!({ "max_chars": "5000" })),
            TEXT_DEFAULT
        );
    }

    #[test]
    fn scroll_defaults_to_one_page_down_and_refuses_unknown_directions() {
        assert_eq!(scroll_direction(&json!({})).unwrap(), "down");
        assert_eq!(
            scroll_direction(&json!({ "direction": "up" })).unwrap(),
            "up"
        );
        assert_eq!(
            scroll_direction(&json!({ "direction": "sideways" })).unwrap_err(),
            "Unknown scroll direction: sideways"
        );
        assert_eq!(scroll_pages(&json!({})), 1.0);
        assert_eq!(scroll_pages(&json!({ "pages": 2.5 })), 2.5);
        assert_eq!(scroll_pages(&json!({ "pages": 0.0 })), 0.1);
        assert_eq!(scroll_pages(&json!({ "pages": 50.0 })), 10.0);
    }
}
