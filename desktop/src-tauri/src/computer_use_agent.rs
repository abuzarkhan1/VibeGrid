//! Agent-facing Computer Use: the tool surface a coding harness drives.
//!
//! The workspace webview already reaches the same [`ComputerUseHost`] through
//! Tauri commands, with its window label as the caller. A harness reaches it
//! through the loopback bridge, whose bearer token is minted per session, so
//! its identity is `agent:<session>`: a different caller, the same
//! authorization state, the same grants, the same kill switch and the same
//! approvals the settings panel shows.
//!
//! Nothing here widens what Computer Use can do. Every action still needs a live
//! grant, a grant still comes only from a native dialog the user answers, and a
//! window VibeGrid owns can never be a target. What this module adds is the part
//! an agent needs to work at all: a way to see which windows exist, a way to
//! address controls instead of guessing pixels, and an answer that says what
//! actually happened rather than that something was sent.

use std::sync::{Arc, Mutex};

use serde_json::{Value, json};
use tauri::Manager;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

use vibegrid_app::computer_use::{
    ActionDelivery, ActionInput, ActionKind, ActionRequest, ComputerUseError, GrantRequest,
    TargetWindow, validate_action_input,
};

use crate::computer_use::ComputerUseHost;

/// Tools this module owns. The bridge serves them next to the `browser_*`
/// family, so a harness discovers one server for both capabilities.
pub const TOOL_NAMES: [&str; 6] = [
    "computer_status",
    "computer_windows",
    "computer_observe",
    "computer_act",
    "computer_kill",
    "computer_release",
];

pub fn handles(tool: &str) -> bool {
    TOOL_NAMES.contains(&tool)
}

/// How long one approval covers reads of a target: five minutes, the ceiling
/// the core puts on a grant.
const READ_TTL_MS: u64 = 5 * 60_000;
const READ_BUDGET: u32 = 60;
/// Mutations get less rope than reads, and fewer actions.
const ACT_TTL_MS: u64 = 3 * 60_000;
const ACT_BUDGET: u32 = 40;
const READ_ACTIONS: [ActionKind; 3] = [
    ActionKind::Observe,
    ActionKind::Capture,
    ActionKind::Inspect,
];
const ACT_ACTIONS: [ActionKind; 8] = [
    ActionKind::Click,
    ActionKind::DoubleClick,
    ActionKind::Move,
    ActionKind::Drag,
    ActionKind::Type,
    ActionKind::KeyPress,
    ActionKind::Scroll,
    ActionKind::FocusWindow,
];
/// What an agent may ask for by name, in the words the approval card uses.
const LISTED_ACTIONS: &str = "click, double-click, move, drag, type, keys, scroll and focus";
static APPROVAL_GATE: Mutex<()> = Mutex::new(());

/// `agent:<session>` is the caller a bridge request acts as.
fn caller_for(session: &str) -> String {
    format!("agent:{session}")
}

/// Dispatch one Computer tool call from the bridge.
pub fn call(
    app: &tauri::AppHandle,
    session: &str,
    tool: &str,
    args: &Value,
) -> Result<Value, String> {
    let host = app.state::<Arc<ComputerUseHost>>();
    let caller = caller_for(session);
    match tool {
        "computer_status" => Ok(json!({
            "status": host.status_for_agent(&caller, session),
            "hint": "Read computer_windows before acting; every window id comes from there.",
        })),
        "computer_kill" => Ok(json!({
            "authorization": host.kill_for_agent(&caller, session)
        })),
        "computer_release" => {
            let revoked = host.release_for_agent(&caller, session);
            Ok(json!({ "revoked": revoked }))
        }
        "computer_windows" => list(app, &host, session, &args.clone()),
        "computer_observe" => observe(app, &host, session, &caller, args),
        "computer_act" => act(app, &host, session, &caller, args),
        other => Err(format!("Unknown tool: {other}")),
    }
}

/// Answer the window inventory, after the user has allowed that once.
fn list(
    app: &tauri::AppHandle,
    host: &ComputerUseHost,
    session: &str,
    _args: &Value,
) -> Result<Value, String> {
    let caller = caller_for(session);
    if !host.listing_allowed(&caller) {
        with_approval(&APPROVAL_GATE, || {
            if host.listing_allowed(&caller) {
                return Ok(());
            }
            let generation = host.authorization_generation();
            let release_epoch = host.approval_epoch(&caller).map_err(error_text)?;
            let allowed = ask(
                app,
                "VibeGrid Computer Use",
                "Allow the agent to list the windows open on this desktop?\n\nIt sees each window's app, id and size — never a screenshot.",
                "Allow",
            )?;
            if !allowed {
                return Err("The user declined to list windows; ask before trying again.".into());
            }
            host.approve_listing_at(&caller, generation, release_epoch)
                .map_err(error_text)?;
            Ok(())
        })?;
    }
    let windows = host.targets_for_agent(&caller).map_err(error_text)?;
    Ok(json!({
        "windows": windows,
        "hint": "Pass windowId, pid and bundleId to computer_observe or computer_act. Prefer an element id from computer_observe over coordinates.",
    }))
}

fn observe(
    app: &tauri::AppHandle,
    host: &ComputerUseHost,
    session: &str,
    caller: &str,
    args: &Value,
) -> Result<Value, String> {
    let with_capture = bool_arg(args, "capture", true)?;
    let target = target_from(args)?;
    let observed = host
        .find_window_for_agent(caller, &target)
        .map_err(error_text)?
        .ok_or_else(|| "The target window is no longer available.".to_string())?;
    let kind = if with_capture {
        ActionKind::Capture
    } else {
        ActionKind::Inspect
    };
    let grant = ensure_grant(app, host, session, caller, &observed, kind, false)?;
    let request = ActionRequest {
        grant_id: grant,
        session_id: session.to_string(),
        kind,
        target,
        input: ActionInput::None,
        delivery: ActionDelivery::Background,
    };
    let observation = host
        .observe_for_agent(&request, caller, session)
        .map_err(error_text)?;
    Ok(json!({
        "observation": observation,
        "window": observed,
    }))
}

fn act(
    app: &tauri::AppHandle,
    host: &ComputerUseHost,
    session: &str,
    caller: &str,
    args: &Value,
) -> Result<Value, String> {
    let verify = bool_arg(args, "verify", true)?;
    let target = target_from(args)?;
    let observed = host
        .find_window_for_agent(caller, &target)
        .map_err(error_text)?
        .ok_or_else(|| "The target window is no longer available.".to_string())?;
    let kind = action_kind(args)?;
    let input = action_input(args, kind)?;
    let delivery = match args.get("delivery").and_then(Value::as_str) {
        None | Some("background") => ActionDelivery::Background,
        Some("foreground") => ActionDelivery::Foreground,
        Some(other) => return Err(format!("Unknown delivery: {other}")),
    };
    let grant = ensure_grant(app, host, session, caller, &observed, kind, true)?;
    let request = ActionRequest {
        grant_id: grant.clone(),
        session_id: session.to_string(),
        kind,
        target: target.clone(),
        input,
        delivery,
    };
    let observation = host
        .action_for_agent(&request, caller, session)
        .map_err(error_text)?;
    // Verification is a fresh read with its own approval, never an implicit
    // capability hidden inside the control grant.
    let verification_kind = post_action_kind(host.status_for_agent(caller, session).platform);
    Ok(action_receipt(observation, verify, || {
        let read_grant = ensure_grant(
            app,
            host,
            session,
            caller,
            &observed,
            verification_kind,
            false,
        )?;
        let request = ActionRequest {
            grant_id: read_grant,
            session_id: session.to_string(),
            kind: verification_kind,
            target,
            input: ActionInput::None,
            delivery: ActionDelivery::Background,
        };
        host.observe_for_agent(&request, caller, session)
            .map_err(error_text)
    }))
}

fn post_action_kind(platform: &str) -> ActionKind {
    match platform {
        "macos" => ActionKind::Inspect,
        "windows" => ActionKind::Capture,
        _ => ActionKind::Observe,
    }
}

fn action_receipt(
    observation: vibegrid_app::computer_use::Observation,
    verify: bool,
    verification: impl FnOnce() -> Result<vibegrid_app::computer_use::Observation, String>,
) -> Value {
    act_response(observation, verify.then(verification))
}

fn act_response(
    observation: vibegrid_app::computer_use::Observation,
    verification: Option<Result<vibegrid_app::computer_use::Observation, String>>,
) -> Value {
    match verification {
        None => json!({
            "observation": observation,
            "effect": "dispatched",
            "observedAfter": false,
            "verification": null,
            "hint": "No post-action read was requested; compare a fresh observation with what you expected.",
        }),
        Some(verification) => json!({
            "observation": observation,
            "effect": "dispatched",
            "observedAfter": verification.is_ok(),
            "verification": verification.as_ref().ok(),
            "verificationError": verification.as_ref().err(),
            "hint": "Compare the post-action read with what you expected; observing the window does not prove the intended effect.",
        }),
    }
}

/// A live grant for this target and action, or a fresh approval.
fn ensure_grant(
    app: &tauri::AppHandle,
    host: &ComputerUseHost,
    session: &str,
    caller: &str,
    observed: &vibegrid_app::computer_use::ObservedWindow,
    kind: ActionKind,
    mutating: bool,
) -> Result<String, String> {
    if let Some(grant) = live_grant(host, caller, session, &observed.target, kind) {
        return Ok(grant);
    }
    with_approval(&APPROVAL_GATE, || {
        if let Some(grant) = live_grant(host, caller, session, &observed.target, kind) {
            return Ok(grant);
        }
        let (actions, ttl_ms, budget) = if mutating {
            (ACT_ACTIONS.to_vec(), ACT_TTL_MS, ACT_BUDGET)
        } else {
            (READ_ACTIONS.to_vec(), READ_TTL_MS, READ_BUDGET)
        };
        let request = GrantRequest {
            caller: caller.to_string(),
            session_id: session.to_string(),
            target: observed.target.clone(),
            actions,
            ttl_ms,
            action_budget: budget,
        };
        let message = approval_message(observed, mutating);
        let generation = host.authorization_generation();
        let release_epoch = host.approval_epoch(caller).map_err(error_text)?;
        let allowed = ask(app, "Computer Use approval", &message, "Allow")?;
        if !allowed {
            return Err("The user declined this Computer Use request; nothing was sent.".into());
        }
        let ticket = host
            .approve_for_generation_at(
                request.clone(),
                std::process::id() as i32,
                generation,
                release_epoch,
            )
            .map_err(error_text)?;
        let grant = host
            .grant_for_agent(request, &ticket, &caller_for(session))
            .map_err(error_text)?;
        Ok(grant.id)
    })
}

fn live_grant(
    host: &ComputerUseHost,
    caller: &str,
    session: &str,
    target: &TargetWindow,
    kind: ActionKind,
) -> Option<String> {
    host.status_for_agent(caller, session)
        .authorization
        .grants
        .into_iter()
        .find(|grant| {
            &grant.target == target && grant.actions.contains(&kind) && grant.remaining_actions > 0
        })
        .map(|grant| grant.id)
}

fn approval_message(
    observed: &vibegrid_app::computer_use::ObservedWindow,
    mutating: bool,
) -> String {
    let app = if observed.app_name.trim().is_empty() {
        observed.target.bundle_id.clone()
    } else {
        observed.app_name.clone()
    };
    if mutating {
        format!(
            "Allow the VibeGrid agent to control \"{app}\"?\n\nIt could {LISTED_ACTIONS} in that window.\n\nThe approval lasts {} minutes, active permissions are shown under Settings → Computer Use, and the kill switch ends them now.",
            ACT_TTL_MS / 60_000
        )
    } else {
        format!(
            "Allow the VibeGrid agent to read \"{app}\"?\n\nIt could take a screenshot and read that window's controls.\n\nThe approval lasts {} minutes, and the kill switch ends it now.",
            READ_TTL_MS / 60_000
        )
    }
}

/// One native question on the app, from a bridge thread.
fn ask(app: &tauri::AppHandle, title: &str, message: &str, allow: &str) -> Result<bool, String> {
    let app = app.clone();
    let title = title.to_string();
    let message = message.to_string();
    let allow = allow.to_string();
    // `blocking_show` must not run on the main thread; a bridge call already
    // runs on its own worker, so it is asked there and the answer is awaited.
    let answer = tauri::async_runtime::block_on(tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .message(message)
            .title(title)
            .buttons(MessageDialogButtons::OkCancelCustom(allow, "Cancel".into()))
            .blocking_show()
    }))
    .map_err(|_| unavailable())?;
    Ok(answer)
}

fn target_from(args: &Value) -> Result<TargetWindow, String> {
    let window_id = args
        .get("windowId")
        .and_then(Value::as_u64)
        .filter(|id| *id > 0 && *id <= u32::MAX as u64)
        .ok_or_else(|| "This tool needs a windowId from computer_windows".to_string())?;
    let pid = args
        .get("pid")
        .and_then(Value::as_i64)
        .filter(|pid| *pid > 0 && *pid <= i32::MAX as i64)
        .ok_or_else(|| "This tool needs the pid from computer_windows".to_string())?;
    let bundle_id = args
        .get("bundleId")
        .and_then(Value::as_str)
        .filter(|bundle| !bundle.is_empty() && bundle.len() <= 256)
        .ok_or_else(|| "This tool needs the bundleId from computer_windows".to_string())?;
    Ok(TargetWindow {
        window_id: window_id as u32,
        pid: pid as i32,
        bundle_id: bundle_id.to_string(),
    })
}

fn action_kind(args: &Value) -> Result<ActionKind, String> {
    let name = args
        .get("action")
        .and_then(Value::as_str)
        .ok_or_else(|| "computer_act needs an action".to_string())?;
    match name {
        "click" => Ok(ActionKind::Click),
        "double_click" | "doubleClick" => Ok(ActionKind::DoubleClick),
        "move" => Ok(ActionKind::Move),
        "drag" => Ok(ActionKind::Drag),
        "type" => Ok(ActionKind::Type),
        "key" | "press_key" | "keyPress" => Ok(ActionKind::KeyPress),
        "scroll" => Ok(ActionKind::Scroll),
        "focus" | "focus_window" => Ok(ActionKind::FocusWindow),
        other => Err(format!("Unknown action: {other}")),
    }
}

fn action_input(args: &Value, kind: ActionKind) -> Result<ActionInput, String> {
    let element = match args.get("elementId") {
        None => None,
        Some(value) => Some(
            value
                .as_u64()
                .filter(|id| *id > 0)
                .ok_or_else(|| "elementId must be a positive whole number".to_string())?,
        ),
    };
    if element.is_some()
        && !matches!(
            kind,
            ActionKind::Click
                | ActionKind::DoubleClick
                | ActionKind::Move
                | ActionKind::FocusWindow
                | ActionKind::Type
        )
    {
        return Err(
            "elementId is only supported for click, double-click, move, focus and type".into(),
        );
    }
    let input = match kind {
        ActionKind::Click
        | ActionKind::DoubleClick
        | ActionKind::Move
        | ActionKind::FocusWindow => {
            if let Some(id) = element {
                ActionInput::Element { id }
            } else if kind == ActionKind::FocusWindow {
                ActionInput::None
            } else {
                let (x, y) = point(args)?;
                ActionInput::Point { x, y }
            }
        }
        ActionKind::Drag => ActionInput::Drag {
            from_x: required_i32(args, "fromX")?,
            from_y: required_i32(args, "fromY")?,
            to_x: required_i32(args, "toX")?,
            to_y: required_i32(args, "toY")?,
        },
        ActionKind::Type => {
            let value = args
                .get("text")
                .and_then(Value::as_str)
                .filter(|text| !text.is_empty())
                .ok_or_else(|| "Typing needs non-empty text".to_string())?;
            if let Some(id) = element {
                ActionInput::ElementText {
                    id,
                    value: value.to_string(),
                }
            } else {
                ActionInput::Text {
                    value: value.to_string(),
                }
            }
        }
        ActionKind::KeyPress => ActionInput::Key {
            value: args
                .get("key")
                .and_then(Value::as_str)
                .filter(|key| !key.is_empty())
                .ok_or_else(|| "A key press needs a key, such as enter or cmd+s".to_string())?
                .to_string(),
        },
        ActionKind::Scroll => {
            let delta_x = required_i32(args, "deltaX")?;
            let delta_y = required_i32(args, "deltaY")?;
            if (delta_x == 0 && delta_y == 0)
                || delta_x.unsigned_abs() > 1_000
                || delta_y.unsigned_abs() > 1_000
            {
                return Err("Scroll deltas must be non-zero and within ±1000".into());
            }
            ActionInput::Scroll { delta_x, delta_y }
        }
        ActionKind::Observe | ActionKind::Capture | ActionKind::Inspect => ActionInput::None,
    };
    validate_action_input(kind, &input).map_err(error_text)?;
    Ok(input)
}

fn point(args: &Value) -> Result<(i32, i32), String> {
    Ok((required_i32(args, "x")?, required_i32(args, "y")?))
}

fn required_i32(args: &Value, name: &str) -> Result<i32, String> {
    args.get(name)
        .and_then(Value::as_i64)
        .filter(|value| *value >= i32::MIN as i64 && *value <= i32::MAX as i64)
        .map(|value| value as i32)
        .ok_or_else(|| format!("This tool needs a whole-number `{name}`"))
}

fn bool_arg(args: &Value, name: &str, default: bool) -> Result<bool, String> {
    match args.get(name) {
        None => Ok(default),
        Some(Value::Bool(value)) => Ok(*value),
        Some(_) => Err(format!("`{name}` must be a boolean")),
    }
}

fn error_text(error: ComputerUseError) -> String {
    format!("{} ({})", error.message(), error.as_str())
}

fn unavailable() -> String {
    "Computer Use state is unavailable.".into()
}

fn with_approval<T>(
    gate: &Mutex<()>,
    work: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    let _guard = gate.try_lock().map_err(|_| {
        "Another Computer Use approval is already open; wait for it to finish.".to_string()
    })?;
    work()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Mutex, mpsc};

    #[test]
    fn only_one_native_approval_can_be_in_flight() {
        let gate = Arc::new(Mutex::new(()));
        let (started_tx, started_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let first_gate = gate.clone();
        let first = std::thread::spawn(move || {
            with_approval(&first_gate, || {
                started_tx.send(()).unwrap();
                release_rx.recv().unwrap();
                Ok(42)
            })
        });
        started_rx
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap();

        let second = with_approval(&gate, || Ok(7));
        assert!(second.is_err());
        assert!(second.unwrap_err().contains("already open"));

        release_tx.send(()).unwrap();
        assert_eq!(first.join().unwrap(), Ok(42));
    }

    #[test]
    fn every_owned_tool_is_dispatched_and_nothing_else_is_claimed() {
        for tool in TOOL_NAMES {
            assert!(handles(tool), "{tool} must be handled");
        }
        assert!(!handles("browser_click"));
        assert!(!handles("computer_"));
        assert!(!handles("Computer_act"));
    }

    #[test]
    fn an_agent_caller_is_namespaced_by_its_bridge_session() {
        assert_eq!(caller_for("session-a"), "agent:session-a");
        // The namespace is what keeps a harness grant from ever matching a
        // window's own grant, even when both name the same session.
        assert_ne!(caller_for("main"), "main");
    }

    #[test]
    fn a_target_needs_all_three_identity_fields_and_refuses_bad_numbers() {
        let good = json!({"windowId": 42, "pid": 200, "bundleId": "com.example.notes"});
        assert_eq!(target_from(&good).unwrap().window_id, 42);
        assert!(target_from(&json!({"pid": 200, "bundleId": "b"})).is_err());
        assert!(target_from(&json!({"windowId": 0, "pid": 200, "bundleId": "b"})).is_err());
        assert!(target_from(&json!({"windowId": 42, "pid": -1, "bundleId": "b"})).is_err());
        assert!(target_from(&json!({"windowId": 42, "pid": 200, "bundleId": ""})).is_err());
    }

    #[test]
    fn an_element_id_wins_over_a_point_and_text_goes_to_that_element() {
        let by_element = json!({"elementId": 7, "x": 1, "y": 2});
        assert_eq!(
            action_input(&by_element, ActionKind::Click).unwrap(),
            ActionInput::Element { id: 7 }
        );
        let typed = json!({"elementId": 7, "text": "hello"});
        assert_eq!(
            action_input(&typed, ActionKind::Type).unwrap(),
            ActionInput::ElementText {
                id: 7,
                value: "hello".into()
            }
        );
        let free_text = json!({"text": "hello"});
        assert_eq!(
            action_input(&free_text, ActionKind::Type).unwrap(),
            ActionInput::Text {
                value: "hello".into()
            }
        );
        assert!(action_input(&json!({"x": 1}), ActionKind::Click).is_err());
        assert!(action_input(&json!({"text": ""}), ActionKind::Type).is_err());
        assert!(action_input(&json!({"text": "line\nbreak"}), ActionKind::Type).is_err());
        assert!(
            action_input(
                &json!({"text": "x".repeat(16 * 1024 + 1)}),
                ActionKind::Type
            )
            .is_err()
        );
        assert!(action_input(&json!({"key": "cmd+cmd+s"}), ActionKind::KeyPress).is_err());
        assert!(action_input(&json!({"key": "a+b+c+d+e+f"}), ActionKind::KeyPress).is_err());
    }

    #[test]
    fn element_ids_are_rejected_for_actions_that_cannot_address_elements() {
        let drag = json!({
            "elementId": 7,
            "fromX": 1,
            "fromY": 2,
            "toX": 3,
            "toY": 4
        });
        assert!(action_input(&drag, ActionKind::Drag).is_err());
        assert!(
            action_input(
                &json!({"elementId": 7, "key": "enter"}),
                ActionKind::KeyPress
            )
            .is_err()
        );
        assert!(
            action_input(
                &json!({"elementId": 7, "deltaX": 1, "deltaY": 0}),
                ActionKind::Scroll
            )
            .is_err()
        );
    }

    #[test]
    fn unknown_actions_and_deliveries_are_named_rather_than_guessed() {
        assert_eq!(
            action_kind(&json!({"action": "doubleClick"})).unwrap(),
            ActionKind::DoubleClick
        );
        assert!(action_kind(&json!({"action": "teleport"})).is_err());
        assert!(action_kind(&json!({})).is_err());
    }

    #[test]
    fn boolean_arguments_are_strict_instead_of_silently_defaulting() {
        assert!(bool_arg(&json!({}), "capture", true).unwrap());
        assert!(!bool_arg(&json!({"capture": false}), "capture", true).unwrap());
        for value in [json!("false"), json!(0), json!(null), json!([])] {
            assert!(bool_arg(&json!({"capture": value}), "capture", true).is_err());
            assert!(bool_arg(&json!({"verify": value}), "verify", true).is_err());
        }
    }

    #[test]
    fn default_post_action_reads_use_each_platforms_supported_observation() {
        assert_eq!(post_action_kind("macos"), ActionKind::Inspect);
        assert_eq!(post_action_kind("windows"), ActionKind::Capture);
        assert_eq!(post_action_kind("linux"), ActionKind::Observe);
        assert_eq!(post_action_kind("unknown"), ActionKind::Observe);
    }

    #[test]
    fn action_receipt_survives_a_failed_post_action_read() {
        use vibegrid_app::computer_use::{Observation, ObservationContent};

        let target = target_from(&json!({
            "windowId": 42,
            "pid": 200,
            "bundleId": "com.example.notes"
        }))
        .unwrap();
        let receipt = Observation::new(
            ObservationContent::Action {
                target,
                action: ActionKind::Click,
            },
            0,
        );
        let response = action_receipt(receipt, true, || {
            Err("The post-action read is unsupported on this platform.".into())
        });
        assert_eq!(response["effect"], "dispatched");
        assert_eq!(response["observedAfter"], false);
        assert_eq!(
            response["verificationError"],
            "The post-action read is unsupported on this platform."
        );
    }

    #[test]
    fn post_action_read_is_not_claimed_as_effect_verification() {
        use vibegrid_app::computer_use::{Observation, ObservationContent};

        let target = target_from(&json!({
            "windowId": 42,
            "pid": 200,
            "bundleId": "com.example.notes"
        }))
        .unwrap();
        let receipt = || {
            Observation::new(
                ObservationContent::Action {
                    target: target.clone(),
                    action: ActionKind::Click,
                },
                0,
            )
        };
        let observed = act_response(receipt(), Some(Ok(receipt())));
        assert_eq!(observed["effect"], "dispatched");
        assert_eq!(observed["observedAfter"], true);
        assert!(observed.get("verified").is_none());

        let skipped = act_response(receipt(), None);
        assert_eq!(skipped["observedAfter"], false);
        assert!(skipped["verification"].is_null());

        let failed = act_response(receipt(), Some(Err("read denied".into())));
        assert_eq!(failed["observedAfter"], false);
        assert_eq!(failed["verificationError"], "read denied");
    }

    #[test]
    fn act_approval_contains_only_control_capabilities() {
        assert!(ACT_ACTIONS.contains(&ActionKind::FocusWindow));
        for read in READ_ACTIONS {
            assert!(
                !ACT_ACTIONS.contains(&read),
                "{read:?} needs a read approval"
            );
        }
    }

    #[test]
    fn malformed_element_ids_and_scroll_values_are_rejected() {
        for value in [json!(-1), json!(1.5), json!("7"), json!(0)] {
            assert!(
                action_input(
                    &json!({"elementId": value, "x": 1, "y": 2}),
                    ActionKind::Click
                )
                .is_err()
            );
            assert!(
                action_input(
                    &json!({"elementId": value, "text": "hello"}),
                    ActionKind::Type
                )
                .is_err()
            );
        }
        for value in [json!(i64::MAX), json!(i64::MIN), json!(1.5), json!("2")] {
            assert!(
                action_input(&json!({"deltaX": value, "deltaY": 1}), ActionKind::Scroll).is_err()
            );
            assert!(
                action_input(&json!({"deltaX": 1, "deltaY": value}), ActionKind::Scroll).is_err()
            );
        }
        assert!(action_input(&json!({"deltaX": 1}), ActionKind::Scroll).is_err());
    }
}
