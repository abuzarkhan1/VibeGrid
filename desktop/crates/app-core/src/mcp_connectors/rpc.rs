//! JSON-RPC pieces for forwarding one MCP exchange: request-id extraction, a
//! bounded `text/event-stream` collector that stops at the last expected
//! answer, and JSON-RPC error results so a transport failure reaches the model
//! as a readable tool error.

use std::collections::{HashMap, HashSet};

use serde_json::{json, Value};

/// Advertised by the probe; servers negotiate down when they need to.
pub const PROTOCOL_VERSION: &str = "2025-06-18";
pub const ERROR_CODE: i64 = -32001;

/// The JSON form of an id, so `1` and `"1"` stay distinct.
pub fn request_id_key(id: &Value) -> String {
    id.to_string()
}

/// Keys of the request ids a body expects answers for; notifications have none.
pub fn request_ids(body: &Value) -> Vec<String> {
    let messages: Vec<&Value> = match body {
        Value::Array(items) => items.iter().collect(),
        single => vec![single],
    };
    messages
        .iter()
        .filter(|message| message.get("method").and_then(Value::as_str).is_some())
        .filter_map(|message| message_id(message))
        .collect()
}

/// A JSON-RPC error for every request in `body`, so the provider reads the
/// reason instead of an opaque transport failure.
pub fn error_result(body: &Value, message: &str) -> Value {
    let messages: Vec<&Value> = match body {
        Value::Array(items) => items.iter().collect(),
        single => vec![single],
    };
    let errors: Vec<Value> = messages
        .iter()
        .filter(|entry| entry.get("method").and_then(Value::as_str).is_some())
        .filter_map(|entry| {
            let id = entry.get("id")?;
            if id.is_null() {
                return None;
            }
            Some(json!({
                "jsonrpc": "2.0",
                "id": id,
                "error": {"code": ERROR_CODE, "message": message},
            }))
        })
        .collect();
    if errors.is_empty() {
        return json!({
            "jsonrpc": "2.0",
            "id": null,
            "error": {"code": ERROR_CODE, "message": message},
        });
    }
    if body.is_array() {
        Value::Array(errors)
    } else {
        errors.into_iter().next().unwrap()
    }
}

pub struct SseCollector {
    expected: Vec<String>,
    pending: HashSet<String>,
    raw: Vec<u8>,
    pending_carriage_return: bool,
    buffer: String,
    messages: Vec<Value>,
}

impl SseCollector {
    pub fn new(expected: Vec<String>) -> Self {
        Self {
            pending: expected.iter().cloned().collect(),
            expected,
            raw: Vec::new(),
            pending_carriage_return: false,
            buffer: String::new(),
            messages: Vec::new(),
        }
    }

    /// Feeds one chunk; true once every expected response was seen.
    pub fn push(&mut self, chunk: &[u8]) -> bool {
        self.raw.extend_from_slice(chunk);
        let mut text = match std::str::from_utf8(&self.raw) {
            Ok(text) => {
                let owned = text.to_string();
                self.raw.clear();
                owned
            }
            Err(error) => {
                // A multi-byte character split across chunks stays raw.
                let valid = error.valid_up_to();
                let owned = String::from_utf8_lossy(&self.raw[..valid]).into_owned();
                self.raw.drain(..valid);
                owned
            }
        };
        if self.pending_carriage_return {
            text.insert(0, '\r');
        }
        self.pending_carriage_return = text.ends_with('\r');
        if self.pending_carriage_return {
            text.pop();
        }
        self.buffer
            .push_str(&text.replace("\r\n", "\n").replace('\r', "\n"));
        while let Some(boundary) = self.buffer.find("\n\n") {
            let event = self.buffer[..boundary].to_string();
            self.buffer.drain(..boundary + 2);
            self.read_event(&event);
        }
        self.is_complete()
    }

    /// Drains whatever arrived when the stream closed early.
    pub fn finish(&mut self) {
        let mut rest = std::mem::take(&mut self.buffer);
        let tail = String::from_utf8_lossy(&self.raw).into_owned();
        self.raw.clear();
        if self.pending_carriage_return {
            rest.push('\r');
            self.pending_carriage_return = false;
        }
        rest.push_str(&tail.replace("\r\n", "\n").replace('\r', "\n"));
        if !rest.trim().is_empty() {
            self.read_event(&rest);
        }
    }

    pub fn is_complete(&self) -> bool {
        !self.expected.is_empty() && self.pending.is_empty()
    }

    /// Responses to the expected ids, in request order, last answer winning.
    pub fn responses(&self) -> Vec<Value> {
        let mut by_id: HashMap<String, Value> = HashMap::new();
        for message in &self.messages {
            if is_response(message) {
                if let Some(id) = message_id(message) {
                    by_id.insert(id, message.clone());
                }
            }
        }
        self.expected
            .iter()
            .filter_map(|id| by_id.get(id).cloned())
            .collect()
    }

    fn read_event(&mut self, raw: &str) {
        let data = raw
            .lines()
            .filter(|line| line.starts_with("data:"))
            .map(|line| line.strip_prefix("data: ").unwrap_or(&line[5..]))
            .collect::<Vec<_>>()
            .join("\n");
        if data.trim().is_empty() {
            return;
        }
        let Ok(parsed) = serde_json::from_str::<Value>(&data) else {
            return;
        };
        let messages: Vec<Value> = match parsed {
            Value::Array(items) => items,
            single => vec![single],
        };
        for message in messages {
            if is_response(&message) {
                if let Some(id) = message_id(&message) {
                    self.pending.remove(&id);
                }
            }
            self.messages.push(message);
        }
    }
}

fn message_id(message: &Value) -> Option<String> {
    let id = message.get("id")?;
    if id.is_null() {
        return None;
    }
    Some(request_id_key(id))
}

fn is_response(message: &Value) -> bool {
    message.get("result").is_some() || message.get("error").is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn feed(collector: &mut SseCollector, chunks: &[&[u8]]) -> bool {
        let mut complete = false;
        for chunk in chunks {
            complete = collector.push(chunk);
        }
        complete
    }

    #[test]
    fn request_ids_cover_requests_but_not_notifications() {
        let body = json!([
            {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}},
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": "x", "method": "tools/call", "params": {}}
        ]);
        assert_eq!(
            request_ids(&body),
            vec!["1".to_string(), "\"x\"".to_string()]
        );
        assert_eq!(
            request_ids(&json!({"jsonrpc": "2.0", "id": 0, "method": "m"})),
            vec!["0".to_string()]
        );
        assert_eq!(
            request_ids(&json!({"jsonrpc": "2.0", "method": "notifications/initialized"})),
            Vec::<String>::new()
        );
        assert_eq!(request_id_key(&json!("a")), "\"a\"");
    }

    #[test]
    fn an_error_result_answers_each_request_in_a_batch() {
        let body = json!([
            {"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/call"}
        ]);
        let result = error_result(&body, "Acme did not answer.");
        let rows = result.as_array().unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["id"], 1);
        assert_eq!(rows[0]["error"]["code"], ERROR_CODE);
        assert_eq!(rows[0]["error"]["message"], "Acme did not answer.");
        assert_eq!(rows[1]["id"], 2);

        let single = error_result(&json!({"jsonrpc": "2.0", "id": 7, "method": "m"}), "x");
        assert_eq!(single["id"], 7);
        assert!(single.get("error").is_some());

        let nothing = error_result(&json!({"jsonrpc": "2.0", "method": "n"}), "x");
        assert!(nothing["id"].is_null());
        assert_eq!(nothing["error"]["code"], ERROR_CODE);
    }

    #[test]
    fn a_final_event_without_a_trailing_blank_line_parses_on_finish() {
        let mut collector = SseCollector::new(vec!["1".into()]);
        assert!(!collector.push(br#"data: {"jsonrpc":"2.0","id":1,"result":{"ok":true}}"#));
        collector.finish();
        assert!(collector.is_complete());
        assert_eq!(collector.responses()[0]["result"]["ok"], true);
    }

    #[test]
    fn a_stream_split_at_every_byte_still_parses() {
        let stream = concat!(
            "event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"a\":1}}\n\n",
            "event: message\r\ndata: {\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"b\":2}}\r\n\r\n"
        );
        let mut collector = SseCollector::new(vec!["1".into(), "2".into()]);
        let mut complete = false;
        for byte in stream.as_bytes() {
            complete = collector.push(&[*byte]);
        }
        assert!(complete);
        let responses = collector.responses();
        assert_eq!(responses.len(), 2);
        assert_eq!(responses[0]["id"], 1);
        assert_eq!(responses[1]["id"], 2);
    }

    #[test]
    fn responses_come_back_in_request_order() {
        let stream = concat!(
            "data: {\"jsonrpc\":\"2.0\",\"id\":2,\"result\":\"second\"}\n\n",
            "data: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":\"first\"}\n\n"
        );
        let mut collector = SseCollector::new(vec!["1".into(), "2".into()]);
        assert!(collector.push(stream.as_bytes()));
        let responses = collector.responses();
        assert_eq!(responses[0]["result"], "first");
        assert_eq!(responses[1]["result"], "second");
    }

    #[test]
    fn a_multi_line_data_block_joins_with_newlines() {
        let stream = "data: {\"jsonrpc\":\"2.0\",\ndata: \"id\":1,\"result\":true}\n\n";
        let mut collector = SseCollector::new(vec!["1".into()]);
        assert!(collector.push(stream.as_bytes()));
        assert_eq!(collector.responses()[0]["result"], true);
    }

    #[test]
    fn a_stream_that_ends_early_is_incomplete() {
        let mut collector = SseCollector::new(vec!["1".into(), "2".into()]);
        let complete = feed(
            &mut collector,
            &[b"data: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":1}\n\n"],
        );
        assert!(!complete);
        collector.finish();
        assert!(!collector.is_complete());
        assert_eq!(collector.responses().len(), 1);
    }

    #[test]
    fn garbage_and_notifications_are_ignored() {
        let stream = concat!(
            "data: not json\n\n",
            "data: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/progress\"}\n\n",
            "data: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":[]}\n\n"
        );
        let mut collector = SseCollector::new(vec!["1".into()]);
        assert!(collector.push(stream.as_bytes()));
        assert_eq!(collector.messages.len(), 2);
        assert_eq!(collector.responses()[0]["result"], json!([]));
    }

    #[test]
    fn an_empty_expectation_is_never_complete() {
        let mut collector = SseCollector::new(Vec::new());
        assert!(!collector.push(b"data: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":1}\n\n"));
        assert!(!collector.is_complete());
    }

    #[test]
    fn a_utf8_character_split_across_chunks_survives() {
        let stream = "data: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":\"héllo\"}\n\n";
        let bytes = stream.as_bytes();
        let split = bytes.iter().position(|byte| *byte >= 0xc3).unwrap() + 1;
        let mut collector = SseCollector::new(vec!["1".into()]);
        collector.push(&bytes[..split]);
        assert!(collector.push(&bytes[split..]));
        assert_eq!(collector.responses()[0]["result"], "héllo");
    }

    #[test]
    fn the_last_answer_for_an_id_wins() {
        let stream = concat!(
            "data: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":\"first\"}\n\n",
            "data: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":\"last\"}\n\n"
        );
        let mut collector = SseCollector::new(vec!["1".into()]);
        assert!(collector.push(stream.as_bytes()));
        assert_eq!(collector.responses()[0]["result"], "last");
    }

    #[test]
    fn response_detection_needs_result_or_error() {
        assert!(is_response(&json!({"id": 1, "result": null})));
        assert!(is_response(&json!({"id": 1, "error": {"code": -1}})));
        assert!(!is_response(&json!({"id": 1, "method": "x"})));
    }
}
