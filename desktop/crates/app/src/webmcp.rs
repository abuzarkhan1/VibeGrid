//! WebMCP page tools: what a page in a browser pane registered, and the rules
//! between its `execute` and the agent that calls it. The page's code runs in
//! the page; this module validates, caps and gates whatever it reports.

use std::collections::{HashMap, HashSet};
use std::sync::mpsc::{self, Receiver, Sender};

use serde_json::{json, Value};

pub const SHIM_SCRIPT: &str = include_str!("../assets/webmcp-shim.js");
pub const HANDLER_NAME: &str = "vibegridWebMcp";
pub const MAX_TOOLS: usize = 64;
pub const MAX_NAME_BYTES: usize = 128;
pub const MAX_TITLE_BYTES: usize = 1024;
pub const MAX_DESCRIPTION_BYTES: usize = 4096;
pub const MAX_SCHEMA_BYTES: usize = 16 * 1024;
pub const MAX_LIST_BYTES: usize = 24 * 1024;
pub const MAX_RESULT_BYTES: usize = 64 * 1024;
pub const MAX_RESULT_DEPTH: usize = 20;
pub const MAX_MESSAGE_BYTES: usize = 160 * 1024;
pub const CALLS_PER_MINUTE: u32 = 60;
pub const DEFAULT_TIMEOUT_MS: u64 = 30_000;
pub const MIN_TIMEOUT_MS: u64 = 1_000;
pub const MAX_TIMEOUT_MS: u64 = 60_000;

#[derive(Clone, Debug, PartialEq)]
pub struct PageTool {
    pub name: String,
    pub title: String,
    pub description: String,
    pub input_schema: Value,
    pub read_only: bool,
    pub consequential: bool,
    pub signature: String,
}

impl PageTool {
    /// The wire shape the model sees. `untrustedContentHint` is always true: a
    /// page's own annotation never gets to lower the warning.
    pub fn to_json(&self) -> Value {
        json!({
            "name": self.name,
            "title": self.title,
            "description": self.description,
            "inputSchema": self.input_schema,
            "signature": self.signature,
            "readOnlyHint": self.read_only,
            "untrustedContentHint": true,
            "consequentialHint": self.consequential,
        })
    }
}

#[derive(Default, Debug)]
pub struct ParsedTools {
    pub tools: Vec<PageTool>,
    pub dropped: usize,
}

#[derive(Debug, PartialEq)]
pub enum PageMessage {
    Tools(Vec<Value>),
    Result {
        call_id: u64,
        answer: Result<Value, String>,
    },
}

/// Validate a page's tool report. Anything outside the documented caps is
/// dropped and counted — never clamped into something the page did not mean.
pub fn parse_tools(value: &Value) -> ParsedTools {
    let mut parsed = ParsedTools::default();
    let Some(items) = value.as_array() else {
        return parsed;
    };
    let mut seen = HashSet::new();
    for item in items {
        if parsed.tools.len() >= MAX_TOOLS {
            parsed.dropped += 1;
            continue;
        }
        let owned;
        let raw = match item {
            Value::String(text) => match serde_json::from_str::<Value>(text) {
                Ok(value) => {
                    owned = value;
                    &owned
                }
                Err(_) => {
                    parsed.dropped += 1;
                    continue;
                }
            },
            other => other,
        };
        match page_tool(raw) {
            Some(tool) if seen.insert(tool.name.clone()) => parsed.tools.push(tool),
            _ => parsed.dropped += 1,
        }
    }
    parsed
}

fn page_tool(raw: &Value) -> Option<PageTool> {
    let object = raw.as_object()?;
    let name = object.get("name")?.as_str()?.to_string();
    if !valid_name(&name) {
        return None;
    }
    let title = object
        .get("title")
        .and_then(Value::as_str)
        .unwrap_or(&name)
        .to_string();
    if byte_len(&title) > MAX_TITLE_BYTES {
        return None;
    }
    let description = object.get("description")?.as_str()?.trim().to_string();
    if description.is_empty() || byte_len(&description) > MAX_DESCRIPTION_BYTES {
        return None;
    }
    let input_schema = object
        .get("inputSchema")
        .cloned()
        .unwrap_or_else(|| json!({"type": "object"}));
    if !valid_schema(&input_schema) {
        return None;
    }
    let annotations = object.get("annotations").and_then(Value::as_object);
    let hint = |key: &str| {
        annotations
            .and_then(|annotations| annotations.get(key))
            .or_else(|| object.get(key))
            .and_then(Value::as_bool)
            .unwrap_or(false)
    };
    let signature = object
        .get("signature")
        .and_then(Value::as_str)
        .filter(|signature| {
            signature.len() == 8 && signature.chars().all(|c| c.is_ascii_hexdigit())
        })
        .map(str::to_string)
        .unwrap_or_else(|| signature(&name, &input_schema, &description));
    Some(PageTool {
        name,
        title,
        description,
        input_schema,
        read_only: hint("readOnlyHint"),
        consequential: hint("consequentialHint"),
        signature,
    })
}

fn valid_schema(schema: &Value) -> bool {
    let Some(object) = schema.as_object() else {
        return false;
    };
    let type_ok = match object.get("type") {
        None => true,
        Some(Value::String(kind)) => kind == "object",
        Some(_) => false,
    };
    // `to_string` cannot fail for a parsed value; the size check is the point.
    let size_ok = serde_json::to_string(schema)
        .map(|text| text.len())
        .unwrap_or(usize::MAX)
        <= MAX_SCHEMA_BYTES;
    type_ok && size_ok
}

fn byte_len(text: &str) -> usize {
    text.len()
}

pub fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= MAX_NAME_BYTES
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
}

/// FNV-1a over the parts that make a tool's identity; the shim posts the same
/// shape so the UI can tell a re-registered tool from a stale one.
pub fn signature(name: &str, schema: &Value, description: &str) -> String {
    let mut hash: u32 = 0x811c_9dc5;
    let mut feed = |text: &str| {
        for byte in text.bytes() {
            hash ^= u32::from(byte);
            hash = hash.wrapping_mul(0x0100_0193);
        }
    };
    feed(name);
    feed("\0");
    feed(description);
    feed("\0");
    feed(&serde_json::to_string(schema).unwrap_or_default());
    format!("{hash:08x}")
}

pub fn parse_message(text: &str) -> Option<PageMessage> {
    if text.len() > MAX_MESSAGE_BYTES {
        return None;
    }
    let value: Value = serde_json::from_str(text).ok()?;
    match value.get("kind").and_then(Value::as_str) {
        Some("tools") => Some(PageMessage::Tools(
            value
                .get("tools")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default(),
        )),
        Some("result") => {
            let call_id = value.get("callId").and_then(Value::as_u64)?;
            let answer = if value.get("ok").and_then(Value::as_bool) == Some(true) {
                Ok(value.get("result").cloned().unwrap_or(Value::Null))
            } else {
                Err(value
                    .get("error")
                    .and_then(Value::as_str)
                    .unwrap_or("The page tool failed.")
                    .to_string())
            };
            Some(PageMessage::Result { call_id, answer })
        }
        _ => None,
    }
}

/// A page tool's answer becomes the model's input, so both limits are refused
/// with the limit named rather than silently trimmed.
pub fn sane_result(value: Value) -> Result<Value, String> {
    if depth(&value) > MAX_RESULT_DEPTH {
        return Err(format!(
            "The page tool result is deeper than the {MAX_RESULT_DEPTH}-level depth limit."
        ));
    }
    let bytes = serde_json::to_string(&value)
        .map(|text| text.len())
        .unwrap_or(usize::MAX);
    if bytes > MAX_RESULT_BYTES {
        return Err(format!(
            "The page tool result is over the {} KiB limit.",
            MAX_RESULT_BYTES / 1024
        ));
    }
    Ok(value)
}

fn depth(value: &Value) -> usize {
    match value {
        Value::Array(items) => 1 + items.iter().map(depth).max().unwrap_or(0),
        Value::Object(map) => 1 + map.values().map(depth).max().unwrap_or(0),
        _ => 0,
    }
}

pub fn timeout_ms(requested: Option<u64>) -> u64 {
    requested
        .unwrap_or(DEFAULT_TIMEOUT_MS)
        .clamp(MIN_TIMEOUT_MS, MAX_TIMEOUT_MS)
}

/// One pane's page-tool state: the last validated list, the consent switch and
/// every call that is waiting on the page.
#[derive(Default)]
pub struct PaneTools {
    enabled: bool,
    origin: String,
    tools: Vec<PageTool>,
    dropped: usize,
    last_error: Option<String>,
    minute_start: u64,
    calls: u32,
    in_flight: HashSet<String>,
    pending: HashMap<u64, (String, Sender<Result<Value, String>>)>,
    next_call: u64,
}

impl PaneTools {
    pub fn enabled(&self) -> bool {
        self.enabled
    }

    pub fn origin(&self) -> &str {
        &self.origin
    }

    pub fn tool_count(&self) -> usize {
        self.tools.len()
    }

    pub fn last_error(&self) -> Option<&str> {
        self.last_error.as_deref()
    }

    /// The user's explicit switch for this pane and document.
    pub fn set_enabled(&mut self, enabled: bool, origin: &str) {
        if enabled {
            self.enabled = true;
            self.origin = origin.to_string();
        } else {
            self.disable();
        }
    }

    pub fn disable(&mut self) {
        self.enabled = false;
        self.fail_pending("Page tools were turned off.");
        self.tools.clear();
        self.dropped = 0;
        self.last_error = None;
    }

    /// A new document: the previous page's tools, calls, and consent are gone.
    pub fn reset(&mut self, reason: &str) {
        self.fail_pending(reason);
        self.tools.clear();
        self.dropped = 0;
        self.last_error = None;
        self.enabled = false;
        self.origin.clear();
    }

    pub fn apply_tools(&mut self, origin: &str, tools: Vec<PageTool>, dropped: usize) {
        self.origin = origin.to_string();
        self.tools = tools;
        self.dropped = dropped;
        self.last_error = None;
    }

    pub fn apply_json(&mut self, origin: &str, payload: &Value) {
        let parsed = parse_tools(payload.get("tools").unwrap_or(&Value::Null));
        let reported = payload.get("dropped").and_then(Value::as_u64).unwrap_or(0) as usize;
        self.apply_tools(origin, parsed.tools, parsed.dropped + reported);
    }

    pub fn record_error(&mut self, error: &str) {
        self.last_error = Some(error.to_string());
    }

    pub fn begin_call_for_origin(
        &mut self,
        name: &str,
        confirm: bool,
        now_ms: u64,
        live_url: &str,
    ) -> Result<(u64, Receiver<Result<Value, String>>), String> {
        if self.enabled && self.origin != live_url {
            return Err("The page changed. Review page tools for this document.".into());
        }
        self.begin_call(name, confirm, now_ms)
    }

    pub fn begin_call(
        &mut self,
        name: &str,
        confirm: bool,
        now_ms: u64,
    ) -> Result<(u64, Receiver<Result<Value, String>>), String> {
        if !self.enabled {
            return Err("Page tools are off for this pane.".to_string());
        }
        let Some(tool) = self.tools.iter().find(|tool| tool.name == name) else {
            return Err(format!("No page tool named {name} on this pane."));
        };
        if tool.consequential && !confirm {
            return Err(format!(
                "{name} may make changes. Ask the user, then call it again with confirm: true."
            ));
        }
        if now_ms.saturating_sub(self.minute_start) >= 60_000 {
            self.minute_start = now_ms;
            self.calls = 0;
        }
        if self.calls >= CALLS_PER_MINUTE {
            return Err("Too many page tool calls for this pane; wait a minute.".to_string());
        }
        if self.in_flight.contains(name) {
            return Err("That page tool is already running on this page.".to_string());
        }
        self.calls += 1;
        self.next_call += 1;
        let call_id = self.next_call;
        let (sender, receiver) = mpsc::channel();
        self.in_flight.insert(name.to_string());
        self.pending.insert(call_id, (name.to_string(), sender));
        Ok((call_id, receiver))
    }

    /// The page answered. A late answer for a call that was reset, cancelled or
    /// already finished is dropped.
    pub fn resolve(&mut self, call_id: u64, answer: Result<Value, String>) -> bool {
        let Some((name, sender)) = self.pending.remove(&call_id) else {
            return false;
        };
        self.in_flight.remove(&name);
        sender.send(answer).is_ok()
    }

    pub fn cancel(&mut self, call_id: u64, reason: &str) {
        if let Some((name, sender)) = self.pending.remove(&call_id) {
            self.in_flight.remove(&name);
            let _ = sender.send(Err(reason.to_string()));
        }
    }

    pub fn is_pending(&self, call_id: u64) -> bool {
        self.pending.contains_key(&call_id)
    }

    /// What the agent and the pane chrome see. The list is trimmed to the byte
    /// budget with a `truncated` marker rather than failing outright.
    pub fn list_payload(&self) -> Value {
        let mut tools: Vec<Value> = self.tools.iter().map(PageTool::to_json).collect();
        let mut truncated = false;
        loop {
            let payload = self.payload_with(&tools, truncated);
            let bytes = serde_json::to_string(&payload)
                .map(|text| text.len())
                .unwrap_or(usize::MAX);
            if bytes <= MAX_LIST_BYTES || tools.is_empty() {
                return payload;
            }
            tools.pop();
            truncated = true;
        }
    }

    fn payload_with(&self, tools: &[Value], truncated: bool) -> Value {
        json!({
            "origin": self.origin,
            "enabled": self.enabled,
            "tools": tools,
            "dropped": self.dropped,
            "truncated": truncated,
            "untrusted": true,
            "lastError": self.last_error.as_deref(),
        })
    }

    fn fail_pending(&mut self, reason: &str) {
        for (_, (_, sender)) in self.pending.drain() {
            let _ = sender.send(Err(reason.to_string()));
        }
        self.in_flight.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::time::Duration;

    fn raw_tool(name: &str, description: &str) -> Value {
        json!({
            "name": name,
            "title": name,
            "description": description,
            "inputSchema": {"type": "object", "properties": {}},
            "annotations": {"readOnlyHint": true},
            "signature": "0badc0de",
        })
    }

    fn parsed_tool(name: &str, consequential: bool) -> PageTool {
        PageTool {
            name: name.to_string(),
            title: name.to_string(),
            description: format!("{name} tool."),
            input_schema: json!({"type": "object"}),
            read_only: false,
            consequential,
            signature: "0badc0de".to_string(),
        }
    }

    #[test]
    fn a_clean_list_keeps_every_tool_and_forces_untrusted_on_the_wire() {
        let parsed = parse_tools(&json!([raw_tool("lookup", "Look something up.")]));
        assert_eq!(parsed.dropped, 0);
        assert_eq!(parsed.tools.len(), 1);
        let tool = &parsed.tools[0];
        assert_eq!(tool.name, "lookup");
        assert!(tool.read_only);
        assert!(!tool.consequential);
        let wire = tool.to_json();
        assert_eq!(wire["untrustedContentHint"], true);
        assert_eq!(wire["readOnlyHint"], true);
    }

    #[test]
    fn invalid_tools_are_dropped_and_counted_never_coerced() {
        let long = "x".repeat(200);
        let parsed = parse_tools(&json!([
            raw_tool("ok", "Fine."),
            raw_tool("bad name", "Spaces are not allowed."),
            raw_tool("", "Empty name."),
            raw_tool(&long, "Name over the cap."),
            json!({"name": "no-desc", "description": "", "inputSchema": {"type": "object"}}),
            json!({"name": "wrong-schema", "description": "x", "inputSchema": {"type": "array"}}),
            json!({"name": "big-desc", "description": "y".repeat(5000), "inputSchema": {"type": "object"}}),
            "not an object",
        ]));
        assert_eq!(parsed.tools.len(), 1);
        assert_eq!(parsed.tools[0].name, "ok");
        assert_eq!(parsed.dropped, 7);
    }

    #[test]
    fn a_duplicate_name_keeps_the_first_report_only() {
        let parsed = parse_tools(&json!([
            raw_tool("lookup", "First."),
            raw_tool("lookup", "Second."),
        ]));
        assert_eq!(parsed.tools.len(), 1);
        assert_eq!(parsed.tools[0].description, "First.");
        assert_eq!(parsed.dropped, 1);
    }

    #[test]
    fn the_tool_cap_drops_the_tail_and_counts_it() {
        let tools = (0..70)
            .map(|index| raw_tool(&format!("t{index}"), "Tool."))
            .collect::<Vec<_>>();
        let parsed = parse_tools(&Value::Array(tools));
        assert_eq!(parsed.tools.len(), MAX_TOOLS);
        assert_eq!(parsed.dropped, 6);
    }

    #[test]
    fn a_json_string_tool_is_accepted_for_the_legacy_navigator_shape() {
        let inner = serde_json::to_string(&raw_tool("legacy", "Old shape.")).unwrap();
        let parsed = parse_tools(&json!([inner]));
        assert_eq!(parsed.tools.len(), 1);
        assert_eq!(parsed.tools[0].name, "legacy");
    }

    #[test]
    fn names_are_restricted_to_a_safe_alphabet_and_byte_budget() {
        for name in [
            "lookup",
            "get_user.v2",
            "a-b_c",
            &"x".repeat(MAX_NAME_BYTES),
        ] {
            assert!(valid_name(name), "{name} should be valid");
        }
        for name in [
            "",
            " ",
            "a b",
            "a/b",
            "a\nb",
            &"x".repeat(MAX_NAME_BYTES + 1),
        ] {
            assert!(!valid_name(name), "{name:?} should be invalid");
        }
    }

    #[test]
    fn a_signature_is_stable_for_the_same_tool_and_moves_when_anything_changes() {
        let schema = json!({"type": "object"});
        let first = signature("lookup", &schema, "Look up a record.");
        assert_eq!(first, signature("lookup", &schema, "Look up a record."));
        assert_ne!(first, signature("lookup", &schema, "Look up two records."));
        assert_ne!(
            first,
            signature(
                "lookup",
                &json!({"type": "object", "properties": {}}),
                "Look up a record."
            )
        );
        assert_eq!(first.len(), 8);
        assert!(first.chars().all(|c| c.is_ascii_hexdigit()));
    }

    #[test]
    fn a_tools_message_and_a_result_message_parse_but_noise_does_not() {
        match parse_message(r#"{"kind":"tools","tools":[{"name":"a"}]}"#) {
            Some(PageMessage::Tools(tools)) => assert_eq!(tools.len(), 1),
            other => panic!("expected a tools message, got {other:?}"),
        }
        match parse_message(r#"{"kind":"result","callId":7,"ok":true,"result":{"x":1}}"#) {
            Some(PageMessage::Result { call_id, answer }) => {
                assert_eq!(call_id, 7);
                assert_eq!(answer.unwrap(), json!({"x": 1}));
            }
            other => panic!("expected a result message, got {other:?}"),
        }
        match parse_message(r#"{"kind":"result","callId":8,"ok":false,"error":"boom"}"#) {
            Some(PageMessage::Result { call_id, answer }) => {
                assert_eq!(call_id, 8);
                assert_eq!(answer.unwrap_err(), "boom");
            }
            other => panic!("expected an error result, got {other:?}"),
        }
        assert!(parse_message("not json").is_none());
        assert!(parse_message(r#"{"kind":"hello"}"#).is_none());
        assert!(parse_message(r#"{"kind":"result","callId":"x","ok":true}"#).is_none());
        // A page cannot flood the channel with an arbitrarily large post.
        let huge = format!(
            r#"{{"kind":"result","callId":1,"ok":true,"result":"{}"}}"#,
            "z".repeat(200_000)
        );
        assert!(parse_message(&huge).is_none());
    }

    #[test]
    fn a_result_that_is_too_deep_or_too_large_is_refused_with_the_limit_named() {
        let mut deep = json!(1);
        for _ in 0..25 {
            deep = json!([deep]);
        }
        let error = sane_result(deep).unwrap_err();
        assert!(error.contains("depth"), "{error}");

        let large = json!({ "text": "z".repeat(70_000) });
        let error = sane_result(large).unwrap_err();
        assert!(error.contains("64 KiB"), "{error}");

        assert_eq!(
            sane_result(json!({"ok": true})).unwrap(),
            json!({"ok": true})
        );
    }

    #[test]
    fn timeouts_default_to_thirty_seconds_and_clamp_to_the_documented_range() {
        assert_eq!(timeout_ms(None), 30_000);
        assert_eq!(timeout_ms(Some(500)), 1_000);
        assert_eq!(timeout_ms(Some(45_000)), 45_000);
        assert_eq!(timeout_ms(Some(300_000)), 60_000);
    }

    fn enabled_pane(tools: Vec<PageTool>) -> PaneTools {
        let mut pane = PaneTools::default();
        pane.set_enabled(true, "https://example.com");
        pane.apply_tools("https://example.com", tools, 0);
        pane
    }

    #[test]
    fn page_tools_start_off_and_calls_are_refused_until_the_user_turns_them_on() {
        let mut pane = PaneTools::default();
        pane.apply_tools("https://example.com", vec![parsed_tool("lookup", false)], 0);
        assert_eq!(
            pane.begin_call("lookup", false, 0).unwrap_err(),
            "Page tools are off for this pane."
        );
        pane.set_enabled(true, "https://example.com");
        assert!(pane.begin_call("lookup", false, 0).is_ok());
    }

    #[test]
    fn an_unknown_name_is_named_in_the_refusal() {
        let mut pane = enabled_pane(vec![parsed_tool("lookup", false)]);
        assert_eq!(
            pane.begin_call("missing", false, 0).unwrap_err(),
            "No page tool named missing on this pane."
        );
    }

    #[test]
    fn a_consequential_tool_needs_the_confirm_flag() {
        let mut pane = enabled_pane(vec![parsed_tool("delete", true)]);
        let error = pane.begin_call("delete", false, 0).unwrap_err();
        assert!(error.contains("confirm: true"), "{error}");
        assert!(pane.begin_call("delete", true, 0).is_ok());
    }

    #[test]
    fn one_in_flight_call_per_tool_until_the_page_answers() {
        let mut pane = enabled_pane(vec![parsed_tool("lookup", false)]);
        let (call_id, receiver) = pane.begin_call("lookup", false, 0).unwrap();
        assert_eq!(
            pane.begin_call("lookup", false, 0).unwrap_err(),
            "That page tool is already running on this page."
        );
        assert!(pane.resolve(call_id, Ok(json!({"ok": true}))));
        receiver
            .recv_timeout(Duration::from_millis(50))
            .unwrap()
            .unwrap();
        assert!(pane.begin_call("lookup", false, 0).is_ok());
    }

    #[test]
    fn a_minute_budget_refuses_the_sixty_first_call_until_the_window_moves() {
        let tools = (0..70)
            .map(|index| parsed_tool(&format!("t{index}"), false))
            .collect::<Vec<_>>();
        let mut pane = enabled_pane(tools);
        for index in 0..CALLS_PER_MINUTE {
            let (call_id, _receiver) = pane.begin_call(&format!("t{index}"), false, 0).unwrap();
            pane.resolve(call_id, Ok(Value::Null));
        }
        assert_eq!(
            pane.begin_call("t60", false, 59_999).unwrap_err(),
            "Too many page tool calls for this pane; wait a minute."
        );
        assert!(pane.begin_call("t60", false, 60_000).is_ok());
    }

    #[test]
    fn a_call_rechecks_the_live_document_before_using_consented_tools() {
        let mut pane = enabled_pane(vec![parsed_tool("lookup", false)]);
        assert_eq!(
            pane.begin_call_for_origin("lookup", false, 0, "https://example.com/next")
                .unwrap_err(),
            "The page changed. Review page tools for this document."
        );
        assert!(pane
            .begin_call_for_origin("lookup", false, 0, "https://example.com")
            .is_ok());
    }

    #[test]
    fn a_navigation_resets_the_list_and_fails_waiting_calls() {
        let mut pane = enabled_pane(vec![parsed_tool("lookup", false)]);
        let (_, receiver) = pane.begin_call("lookup", false, 0).unwrap();
        pane.reset("The page changed.");
        assert_eq!(
            receiver
                .recv_timeout(Duration::from_millis(50))
                .unwrap()
                .unwrap_err(),
            "The page changed."
        );
        assert_eq!(pane.tool_count(), 0);
        assert!(
            !pane.enabled(),
            "consent was for the old document, not the next one"
        );
        assert_eq!(
            pane.begin_call("lookup", false, 0).unwrap_err(),
            "Page tools are off for this pane."
        );
    }

    #[test]
    fn turning_page_tools_off_fails_waiting_calls_and_clears_the_list() {
        let mut pane = enabled_pane(vec![parsed_tool("lookup", false)]);
        let (_, receiver) = pane.begin_call("lookup", false, 0).unwrap();
        pane.set_enabled(false, "https://example.com");
        assert_eq!(
            receiver
                .recv_timeout(Duration::from_millis(50))
                .unwrap()
                .unwrap_err(),
            "Page tools were turned off."
        );
        assert!(!pane.enabled());
        assert_eq!(pane.tool_count(), 0);
    }

    #[test]
    fn a_late_answer_for_a_reset_call_is_dropped() {
        let mut pane = enabled_pane(vec![parsed_tool("lookup", false)]);
        let (call_id, _receiver) = pane.begin_call("lookup", false, 0).unwrap();
        pane.reset("The page changed.");
        assert!(!pane.resolve(call_id, Ok(json!(1))));
        assert!(!pane.is_pending(call_id));
    }

    #[test]
    fn an_oversized_list_is_trimmed_to_the_budget_with_a_marker() {
        let tools = (0..MAX_TOOLS)
            .map(|index| {
                let mut tool = parsed_tool(&format!("t{index}"), false);
                tool.description = "d".repeat(MAX_DESCRIPTION_BYTES);
                tool
            })
            .collect::<Vec<_>>();
        let pane = enabled_pane(tools);
        let payload = pane.list_payload();
        let bytes = serde_json::to_string(&payload).unwrap().len();
        assert!(bytes <= MAX_LIST_BYTES, "list is {bytes} bytes");
        assert_eq!(payload["truncated"], true);
        assert!(payload["tools"].as_array().unwrap().len() < MAX_TOOLS);
    }

    #[test]
    fn the_list_payload_names_the_origin_and_marks_results_untrusted() {
        let pane = enabled_pane(vec![parsed_tool("lookup", false)]);
        let payload = pane.list_payload();
        assert_eq!(payload["origin"], "https://example.com");
        assert_eq!(payload["enabled"], true);
        assert_eq!(payload["untrusted"], true);
        assert_eq!(payload["tools"][0]["name"], "lookup");
    }

    #[test]
    fn the_shim_is_bundled_and_never_posts_anywhere_but_the_named_handler() {
        for needle in [
            "vibegridWebMcp",
            "registerTool",
            "unregisterTool",
            "provideContext",
            "executeTool",
            "toolchange",
            "window.top !== window",
            "AbortController",
        ] {
            assert!(SHIM_SCRIPT.contains(needle), "the shim is missing {needle}");
        }
        assert!(
            !SHIM_SCRIPT.contains("__TAURI__"),
            "the shim must not touch app globals"
        );
    }
}
