use std::collections::HashMap;

pub mod bridge {
    use super::HashMap;
    use serde_json::{json, Value};

    pub fn instructions(_environment: &HashMap<String, String>, _deferred: bool) -> Option<String> {
        None
    }

    pub const CLAUDE_ALLOWED_TOOLS: &str = "";

    pub fn configured(_environment: &HashMap<String, String>) -> bool {
        false
    }

    pub fn mcp_server(_environment: &HashMap<String, String>) -> Option<Value> {
        None
    }

    pub fn acp_servers(_environment: &HashMap<String, String>) -> Value {
        json!([])
    }

    pub fn configure_codex(
        _command: &mut std::process::Command,
        _environment: &HashMap<String, String>,
    ) {
    }
}
