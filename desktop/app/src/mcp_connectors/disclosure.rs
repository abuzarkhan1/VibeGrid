//! Progressive MCP tool disclosure.
//!
//! Connectors with large catalogs (more than [`DISCLOSURE_THRESHOLD`] tools)
//! would otherwise send every tool schema to the model on each session, wasting
//! context. The connector host keeps the full catalog upstream and advertises:
//!
//! * a bounded window of fully-specified tools,
//! * compact entries (name, short description, placeholder schema) for the
//!   rest, so their names stay callable, and
//! * a `tool_search` meta-tool that returns matching full definitions on demand.
//!
//! Disclosure happens in the host, which every provider's connector sidecar
//! already routes through, so it applies across providers without per-provider
//! work.

use serde_json::{json, Value};

/// Catalogs at or below this size are forwarded unchanged.
pub const DISCLOSURE_THRESHOLD: usize = 64;
/// Tools that keep their full schema in the first `tools/list` response.
pub const INITIAL_WINDOW: usize = 16;
/// Name of the on-demand search meta-tool.
pub const SEARCH_TOOL_NAME: &str = "tool_search";
pub const SEARCH_LIMIT_DEFAULT: usize = 8;
pub const SEARCH_LIMIT_MAX: usize = 24;
/// How much of a deferred tool's description stays in the compact listing.
pub const DEFERRED_DESCRIPTION_CHARS: usize = 160;
/// Upper bound on upstream pages merged into one catalog.
pub const MAX_CATALOG_PAGES: usize = 16;

/// A parsed `tool_search` invocation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SearchRequest {
    pub query: String,
    pub limit: usize,
}

/// Rewrite a `tools/list` result when its catalog exceeds the threshold.
/// Returns `true` when disclosure was applied.
pub fn disclose_catalog(result: &mut Value) -> bool {
    let Some(tools) = result.get("tools").and_then(Value::as_array) else {
        return false;
    };
    let total = tools.len();
    if total <= DISCLOSURE_THRESHOLD {
        return false;
    }
    let mut disclosed: Vec<Value> = Vec::with_capacity(total + 1);
    disclosed.push(search_tool_definition());
    for (index, tool) in tools.iter().enumerate() {
        if index < INITIAL_WINDOW {
            disclosed.push(tool.clone());
        } else {
            disclosed.push(deferred_tool(tool));
        }
    }
    result["tools"] = Value::Array(disclosed);
    result["_meta"] = json!({
        "vibegrid/disclosure": {
            "total": total,
            "loaded": INITIAL_WINDOW,
            "threshold": DISCLOSURE_THRESHOLD,
            "searchTool": SEARCH_TOOL_NAME,
        }
    });
    true
}

/// The full definition advertised for the `tool_search` meta-tool.
pub fn search_tool_definition() -> Value {
    json!({
        "name": SEARCH_TOOL_NAME,
        "description": "Search this connector's tool catalog and load full input schemas on demand. Use it when a needed capability is not in the initially loaded tools; pass keywords describing what you want to do.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": "Keywords describing the capability you need, e.g. 'create issue' or 'query table'."
                },
                "limit": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": SEARCH_LIMIT_MAX,
                    "description": "Maximum number of tools to return (default 8)."
                }
            },
            "required": ["query"]
        }
    })
}

/// Compact representation of a deferred tool: name and summary stay visible so
/// the model knows the tool exists and can call it, while the bulky schema is
/// only returned by `tool_search`.
pub fn deferred_tool(tool: &Value) -> Value {
    let name = tool.get("name").cloned().unwrap_or(Value::Null);
    let description = tool
        .get("description")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let mut compact = json!({
        "name": name,
        "description": truncate_description(description, DEFERRED_DESCRIPTION_CHARS),
        "inputSchema": { "type": "object", "additionalProperties": true },
        "_meta": { "vibegrid/deferred": true },
    });
    if let Some(title) = tool.get("title").cloned() {
        compact["title"] = title;
    }
    compact
}

fn truncate_description(description: &str, max_chars: usize) -> String {
    let trimmed = description.trim();
    if trimmed.chars().count() <= max_chars {
        return trimmed.to_string();
    }
    let mut out: String = trimmed.chars().take(max_chars).collect();
    out.push('…');
    out
}

/// Recognize a `tools/call` for the `tool_search` meta-tool.
pub fn search_request(method: &str, params: &Value) -> Option<SearchRequest> {
    if method != "tools/call" {
        return None;
    }
    if params.get("name").and_then(Value::as_str) != Some(SEARCH_TOOL_NAME) {
        return None;
    }
    let arguments = match params.get("arguments") {
        Some(Value::String(text)) => serde_json::from_str::<Value>(text).unwrap_or(Value::Null),
        Some(other) => other.clone(),
        None => Value::Null,
    };
    let query = arguments
        .get("query")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim()
        .to_string();
    let limit = arguments
        .get("limit")
        .and_then(Value::as_u64)
        .map(|value| value as usize)
        .unwrap_or(SEARCH_LIMIT_DEFAULT)
        .clamp(1, SEARCH_LIMIT_MAX);
    Some(SearchRequest { query, limit })
}

/// Rank tools for a query. Name matches outweigh description matches, and
/// input-schema matches act as a tie-breaker.
pub fn search_tools(tools: &[Value], query: &str, limit: usize) -> Vec<Value> {
    let terms: Vec<String> = query
        .to_lowercase()
        .split(|character: char| !character.is_alphanumeric())
        .filter(|term| !term.is_empty())
        .map(str::to_string)
        .collect();
    if terms.is_empty() || limit == 0 {
        return Vec::new();
    }
    let mut scored: Vec<(usize, usize, Value)> = Vec::new();
    for (index, tool) in tools.iter().enumerate() {
        let name = tool
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_lowercase();
        let description = tool
            .get("description")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_lowercase();
        let schema = tool
            .get("inputSchema")
            .map(Value::to_string)
            .unwrap_or_default()
            .to_lowercase();
        let mut score = 0usize;
        for term in &terms {
            if name == *term {
                score += 8;
            } else if name.contains(term) {
                score += 4;
            }
            if description.contains(term) {
                score += 2;
            }
            if schema.contains(term) {
                score += 1;
            }
        }
        if score > 0 {
            scored.push((score, index, tool.clone()));
        }
    }
    scored.sort_by(|left, right| right.0.cmp(&left.0).then(left.1.cmp(&right.1)));
    scored
        .into_iter()
        .take(limit)
        .map(|(_, _, tool)| tool)
        .collect()
}

/// Build the MCP `CallToolResult` for a `tool_search` call.
pub fn search_result(catalog: &Value, request: &SearchRequest) -> Value {
    let tools = catalog
        .get("tools")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    let query = request.query.trim();
    if query.is_empty() {
        return tool_text_result(
            json!({
                "error": "Provide a query describing the capability you need.",
                "available": tools.len(),
            }),
            true,
        );
    }
    let matches = search_tools(tools, query, request.limit);
    tool_text_result(
        json!({
            "query": query,
            "total": tools.len(),
            "matches": matches,
        }),
        false,
    )
}

fn tool_text_result(payload: Value, is_error: bool) -> Value {
    let text = serde_json::to_string(&payload).unwrap_or_else(|_| "{}".to_string());
    let mut result = json!({
        "content": [{ "type": "text", "text": text }],
    });
    if is_error {
        result["isError"] = Value::Bool(true);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn catalog(count: usize) -> Value {
        let tools: Vec<Value> = (0..count)
            .map(|index| {
                json!({
                    "name": format!("tool_{index:03}"),
                    "description": format!("Does capability number {index} for the workspace. {}", "detail ".repeat(30)),
                    "inputSchema": {
                        "type": "object",
                        "properties": {
                            "query": { "type": "string" },
                            "limit": { "type": "integer" }
                        },
                        "required": ["query"]
                    }
                })
            })
            .collect();
        json!({ "tools": tools })
    }

    #[test]
    fn catalogs_at_or_below_threshold_pass_through() {
        let mut small = catalog(DISCLOSURE_THRESHOLD);
        let before = small.clone();
        assert!(!disclose_catalog(&mut small));
        assert_eq!(small, before);
    }

    #[test]
    fn large_catalogs_disclose_a_window_and_a_search_tool() {
        let mut large = catalog(100);
        assert!(disclose_catalog(&mut large));
        let tools = large["tools"].as_array().unwrap();
        assert_eq!(tools.len(), 101);
        assert_eq!(tools[0]["name"], SEARCH_TOOL_NAME);
        assert!(tools[0]["inputSchema"]["properties"]["query"].is_object());

        let full = &tools[1..=INITIAL_WINDOW];
        for tool in full {
            assert!(tool["inputSchema"]["properties"]["query"].is_object());
            assert!(tool["_meta"].is_null());
        }
        let deferred = &tools[INITIAL_WINDOW + 1..];
        assert_eq!(deferred.len(), 100 - INITIAL_WINDOW);
        for tool in deferred {
            assert_eq!(tool["_meta"]["vibegrid/deferred"], true);
            assert_eq!(tool["inputSchema"]["additionalProperties"], true);
            assert!(tool["inputSchema"]["properties"].is_null());
            let description = tool["description"].as_str().unwrap();
            assert!(description.chars().count() <= DEFERRED_DESCRIPTION_CHARS + 1);
        }
        assert_eq!(large["_meta"]["vibegrid/disclosure"]["total"], 100);
        assert_eq!(
            large["_meta"]["vibegrid/disclosure"]["loaded"],
            INITIAL_WINDOW
        );
    }

    #[test]
    fn search_request_only_matches_the_meta_tool() {
        assert_eq!(
            search_request("tools/call", &json!({"name": "tool_000", "arguments": {}})),
            None
        );
        assert_eq!(
            search_request("tools/list", &json!({"name": SEARCH_TOOL_NAME})),
            None
        );
        let request = search_request(
            "tools/call",
            &json!({"name": SEARCH_TOOL_NAME, "arguments": {"query": "  issue  ", "limit": 500}}),
        )
        .unwrap();
        assert_eq!(request.query, "issue");
        assert_eq!(request.limit, SEARCH_LIMIT_MAX);
        let string_args = search_request(
            "tools/call",
            &json!({"name": SEARCH_TOOL_NAME, "arguments": "{\"query\":\"table\"}"}),
        )
        .unwrap();
        assert_eq!(string_args.query, "table");
        assert_eq!(string_args.limit, SEARCH_LIMIT_DEFAULT);
    }

    #[test]
    fn search_ranks_name_matches_above_description_matches() {
        let tools = vec![
            json!({"name": "list_issues", "description": "List items", "inputSchema": {"type": "object"}}),
            json!({"name": "create_page", "description": "Create an issue tracker entry", "inputSchema": {"type": "object"}}),
            json!({"name": "deploy", "description": "Ship code", "inputSchema": {"type": "object"}}),
        ];
        let matches = search_tools(&tools, "issues", 8);
        assert_eq!(matches.len(), 1);
        assert_eq!(matches[0]["name"], "list_issues");

        let matches = search_tools(&tools, "issue", 8);
        assert_eq!(matches.len(), 2);
        assert_eq!(matches[0]["name"], "list_issues");
        assert_eq!(matches[1]["name"], "create_page");

        let matches = search_tools(&tools, "ship", 8);
        assert_eq!(matches[0]["name"], "deploy");
    }

    #[test]
    fn search_returns_full_schemas_and_bounds_results() {
        let catalog = catalog(100);
        let request = SearchRequest {
            query: "capability 42".to_string(),
            limit: 3,
        };
        let result = search_result(&catalog, &request);
        assert!(result["isError"].is_null());
        let text = result["content"][0]["text"].as_str().unwrap();
        let payload: Value = serde_json::from_str(text).unwrap();
        assert_eq!(payload["total"], 100);
        let matches = payload["matches"].as_array().unwrap();
        assert!(!matches.is_empty());
        assert!(matches.len() <= 3);
        assert_eq!(matches[0]["name"], "tool_042");
        assert!(matches[0]["inputSchema"]["properties"]["query"].is_object());
    }

    #[test]
    fn search_without_query_is_a_tool_error() {
        let result = search_result(
            &catalog(70),
            &SearchRequest {
                query: "   ".to_string(),
                limit: 8,
            },
        );
        assert_eq!(result["isError"], true);
    }

    #[test]
    fn deferred_tool_handles_missing_description() {
        let compact = deferred_tool(&json!({"name": "bare"}));
        assert_eq!(compact["description"], "");
        assert_eq!(compact["_meta"]["vibegrid/deferred"], true);
    }
}
