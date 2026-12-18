//! Design Canvas agent tools: definitions, input normalization, schema
//! validation, activity classification and the review-nudge gateway.
//!
//! The tools are pure metadata here; the Tauri host implements
//! [`CanvasToolBackend`] against the canvas store and render channel. Keeping
//! the tool contract in the app crate lets tests guard every schema and the
//! golden sequence without a Tauri runtime.

use std::collections::HashMap;
use std::sync::Mutex;

use serde_json::{json, Map, Value};

use crate::canvas::guide;

/// Maximum remembered sessions for the verdict nudge (bounded gateway state).
pub const MAX_NUDGE_SESSIONS: usize = 256;

/// MCP server name providers see.
pub const SERVER_NAME: &str = "vibegrid_canvas";

/// Notice attached to a successful write that followed a screenshot without a
/// `verdict` field.
pub const VERDICT_NOTICE: &str = "You reviewed a screenshot before this write. Confirm the result with a fresh canvas_screenshot and include a one-line `verdict` on your next write: \"Verdict: <what passes>; fixing <what fails>\".";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ActivityKind {
    Read,
    Write,
    Edit,
    Delete,
}

impl ActivityKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Read => "read",
            Self::Write => "write",
            Self::Edit => "edit",
            Self::Delete => "delete",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ToolClass {
    Read,
    Write,
    Edit,
}

struct ToolSpec {
    name: &'static str,
    description: &'static str,
    class: ToolClass,
    schema: fn() -> Value,
}

fn verdict_prop() -> Value {
    json!({
        "type": "string",
        "maxLength": 240,
        "description": "One-line review verdict when this write follows a screenshot: \"Verdict: <what passes>; fixing <what fails>\"."
    })
}

fn id_prop(description: &str) -> Value {
    json!({"type": "string", "minLength": 1, "maxLength": 80, "description": description})
}

fn object_schema(properties: Value, required: &[&str]) -> Value {
    let mut schema = json!({
        "type": "object",
        "properties": properties,
        "additionalProperties": false
    });
    if !required.is_empty() {
        schema["required"] = json!(required);
    }
    schema
}

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

fn schema_guide() -> Value {
    object_schema(
        json!({
            "topic": {"type": "string", "description": "Guide topic: \"guide\" (default) or \"mobile-status-bar\"."}
        }),
        &[],
    )
}

fn schema_list() -> Value {
    object_schema(
        json!({
            "folderId": {"type": "string", "description": "Only entries in this folder."},
            "projectId": {"type": "string", "description": "Only entries linked to this project."},
            "query": {"type": "string", "maxLength": 200, "description": "Case-insensitive title search."},
            "archived": {"type": "boolean", "description": "List archived entries instead of active ones."},
            "limit": {"type": "integer", "minimum": 1, "maximum": 500},
            "offset": {"type": "integer", "minimum": 0}
        }),
        &[],
    )
}

fn schema_create() -> Value {
    object_schema(
        json!({
            "title": {"type": "string", "minLength": 1, "maxLength": 120},
            "id": id_prop("Optional work id; generated when omitted."),
            "folderId": {"type": "string"},
            "projectId": {"type": "string"},
            "verdict": verdict_prop()
        }),
        &["title"],
    )
}

fn schema_create_folder() -> Value {
    object_schema(
        json!({
            "title": {"type": "string", "minLength": 1, "maxLength": 120},
            "id": id_prop("Optional folder id; generated when omitted."),
            "folderId": {"type": "string"},
            "verdict": verdict_prop()
        }),
        &["title"],
    )
}

fn schema_duplicate() -> Value {
    object_schema(
        json!({
            "id": id_prop("Work or folder id to duplicate."),
            "title": {"type": "string", "maxLength": 120},
            "verdict": verdict_prop()
        }),
        &["id"],
    )
}

fn schema_delete() -> Value {
    object_schema(
        json!({
            "id": id_prop("Work or empty folder id to delete permanently."),
            "verdict": verdict_prop()
        }),
        &["id"],
    )
}

fn schema_open() -> Value {
    object_schema(
        json!({
            "workId": id_prop("Work to open and link to this chat."),
            "pageId": {"type": "string", "description": "Page to open; defaults to the linked or first page."}
        }),
        &["workId"],
    )
}

fn schema_read() -> Value {
    object_schema(
        json!({
            "workId": id_prop("Work to read.")
        }),
        &["workId"],
    )
}

fn schema_put_view() -> Value {
    object_schema(
        json!({
            "workId": id_prop("Work to write the frame into."),
            "pageId": {"type": "string", "description": "Target page; defaults to the chat's linked page or the first page."},
            "frameId": {"type": "string", "description": "Replace this existing frame; omit to create a new frame."},
            "title": {"type": "string", "minLength": 1, "maxLength": 120},
            "x": {"type": "number"},
            "y": {"type": "number"},
            "width": {"type": "integer", "minimum": 16, "maximum": 4096},
            "height": {"type": "integer", "minimum": 16, "maximum": 16384},
            "html": {"type": "string", "minLength": 1, "maxLength": 196608},
            "css": {"type": "string", "maxLength": 196608},
            "expectedRevision": {"type": "integer", "minimum": 0},
            "verdict": verdict_prop()
        }),
        &["workId", "title", "html"],
    )
}

fn schema_update() -> Value {
    object_schema(
        json!({
            "workId": id_prop("Work or folder id to update."),
            "title": {"type": "string", "maxLength": 120},
            "folderId": {"type": "string", "description": "Move into this folder; null moves to the library root."},
            "projectId": {"type": "string", "description": "Link to this project; null clears the link."},
            "archived": {"type": "boolean"},
            "verdict": verdict_prop()
        }),
        &["workId"],
    )
}

fn schema_update_variables() -> Value {
    object_schema(
        json!({
            "workId": id_prop("Work whose design tokens change."),
            "variables": {
                "type": "array",
                "maxItems": 64,
                "items": {
                    "type": "object",
                    "required": ["name", "kind", "value"],
                    "properties": {
                        "id": {"type": "string", "maxLength": 80, "description": "Optional variable id; generated when omitted."},
                        "name": {"type": "string", "minLength": 1, "maxLength": 48, "description": "CSS custom property name without the -- prefix (lowercase letters, digits, single hyphens)."},
                        "kind": {"type": "string", "enum": ["color", "font", "space"]},
                        "value": {"type": "string", "minLength": 1, "maxLength": 200}
                    }
                }
            },
            "verdict": verdict_prop()
        }),
        &["workId", "variables"],
    )
}

fn schema_update_pages() -> Value {
    object_schema(
        json!({
            "workId": id_prop("Work whose pages change."),
            "operations": {
                "type": "array",
                "minItems": 1,
                "maxItems": 32,
                "items": {
                    "type": "object",
                    "required": ["op"],
                    "properties": {
                        "op": {"type": "string", "enum": ["add", "rename", "delete", "reorder", "set_icon"]}
                    }
                }
            },
            "verdict": verdict_prop()
        }),
        &["workId", "operations"],
    )
}

fn schema_update_layout() -> Value {
    object_schema(
        json!({
            "workId": id_prop("Work whose layout changes."),
            "pageId": {"type": "string", "minLength": 1},
            "frames": {
                "type": "array",
                "maxItems": 48,
                "items": {
                    "type": "object",
                    "required": ["frameId"],
                    "properties": {
                        "frameId": {"type": "string"},
                        "x": {"type": "number"},
                        "y": {"type": "number"},
                        "width": {"type": "integer", "minimum": 16, "maximum": 4096},
                        "height": {"type": "integer", "minimum": 16, "maximum": 16384},
                        "hidden": {"type": "boolean"},
                        "locked": {"type": "boolean"},
                        "title": {"type": "string"}
                    }
                }
            },
            "frameOrder": {"type": "array", "items": {"type": "string"}},
            "pageColor": {"type": "string"},
            "exportSettings": {"type": "object"},
            "expectedRevision": {"type": "integer", "minimum": 0},
            "verdict": verdict_prop()
        }),
        &["workId", "pageId"],
    )
}

fn schema_read_layers() -> Value {
    object_schema(
        json!({
            "workId": id_prop("Work containing the frame."),
            "pageId": {"type": "string"},
            "frameId": {"type": "string", "minLength": 1},
            "rootId": {"type": "string", "description": "Read only this subtree."},
            "format": {"type": "string", "enum": ["tree", "html"]},
            "depth": {"type": "integer", "minimum": 1, "maximum": 64},
            "maxLines": {"type": "integer", "minimum": 10, "maximum": 400}
        }),
        &["workId", "frameId"],
    )
}

fn schema_find_layers() -> Value {
    object_schema(
        json!({
            "workId": id_prop("Work containing the frame."),
            "pageId": {"type": "string"},
            "frameId": {"type": "string", "minLength": 1},
            "query": {"type": "string", "minLength": 1, "maxLength": 200},
            "rootId": {"type": "string"},
            "limit": {"type": "integer", "minimum": 1, "maximum": 200}
        }),
        &["workId", "frameId", "query"],
    )
}

fn schema_edit_layers() -> Value {
    object_schema(
        json!({
            "workId": id_prop("Work containing the frame."),
            "pageId": {"type": "string", "minLength": 1},
            "frameId": {"type": "string", "minLength": 1},
            "operations": {
                "type": "array",
                "minItems": 1,
                "maxItems": 100,
                "items": {
                    "type": "object",
                    "required": ["op"],
                    "properties": {
                        "op": {
                            "type": "string",
                            "enum": [
                                "set_text", "set_styles", "set_frame_styles", "set_attributes",
                                "insert_html", "insert_layers", "move", "delete", "duplicate",
                                "replace_html"
                            ]
                        }
                    }
                }
            },
            "expectedRevision": {"type": "integer", "minimum": 0},
            "mutationId": {"type": "string", "maxLength": 80},
            "verdict": verdict_prop()
        }),
        &["workId", "pageId", "frameId", "operations"],
    )
}

fn schema_read_styles() -> Value {
    object_schema(
        json!({
            "workId": id_prop("Work containing the frame."),
            "pageId": {"type": "string"},
            "frameId": {"type": "string", "minLength": 1},
            "layerIds": {
                "type": "array",
                "minItems": 1,
                "maxItems": 20,
                "items": {"type": "string"}
            },
            "includeStyles": {"type": "boolean", "description": "Include the 49 computed style properties; defaults to true."}
        }),
        &["workId", "frameId", "layerIds"],
    )
}

fn schema_screenshot() -> Value {
    object_schema(
        json!({
            "workId": id_prop("Work containing the frame."),
            "pageId": {"type": "string"},
            "frameId": {"type": "string", "minLength": 1},
            "layerId": {"type": "string", "description": "Crop the screenshot to this layer."},
            "scale": {"type": "integer", "enum": [1, 2]},
            "maxSide": {"type": "integer", "minimum": 64, "maximum": 4096}
        }),
        &["workId", "frameId"],
    )
}

fn schema_read_code() -> Value {
    object_schema(
        json!({
            "workId": id_prop("Work containing the frame."),
            "pageId": {"type": "string"},
            "frameId": {"type": "string", "minLength": 1},
            "format": {"type": "string", "enum": ["react_inline", "tailwind"]},
            "layerId": {"type": "string", "description": "Export only this subtree."}
        }),
        &["workId", "frameId"],
    )
}

fn schema_read_selection() -> Value {
    object_schema(
        json!({
            "threadId": {"type": "string", "description": "Chat thread to inspect; defaults to this session."}
        }),
        &[],
    )
}

fn schema_add_font() -> Value {
    object_schema(
        json!({
            "workId": id_prop("Work that owns the font asset."),
            "family": {"type": "string", "minLength": 1, "maxLength": 80},
            "weight": {"type": "integer", "minimum": 100, "maximum": 900},
            "style": {"type": "string", "enum": ["normal", "italic"]},
            "name": {"type": "string", "maxLength": 120},
            "dataBase64": {"type": "string", "minLength": 1, "description": "WOFF2 font bytes, base64 encoded."},
            "verdict": verdict_prop()
        }),
        &["workId", "family", "dataBase64"],
    )
}

fn schema_import_asset() -> Value {
    object_schema(
        json!({
            "workId": id_prop("Work that owns the image asset."),
            "name": {"type": "string", "maxLength": 120},
            "dataBase64": {"type": "string", "minLength": 1, "description": "Image bytes, base64 encoded."},
            "mimeType": {"type": "string", "enum": ["image/png", "image/jpeg", "image/gif", "image/webp"]},
            "width": {"type": "integer", "minimum": 1, "maximum": 8192},
            "height": {"type": "integer", "minimum": 1, "maximum": 8192},
            "verdict": verdict_prop()
        }),
        &["workId", "dataBase64"],
    )
}

fn schema_list_comments() -> Value {
    object_schema(
        json!({
            "workId": id_prop("Work whose comments to list."),
            "pageId": {"type": "string"},
            "status": {"type": "string", "enum": ["open", "resolved", "all"]}
        }),
        &["workId"],
    )
}

fn schema_reply_comment() -> Value {
    object_schema(
        json!({
            "workId": id_prop("Work containing the thread."),
            "pageId": {"type": "string", "minLength": 1},
            "threadId": {"type": "string", "minLength": 1},
            "text": {"type": "string", "minLength": 1, "maxLength": 10000},
            "messageId": {"type": "string", "description": "Optional stable message id; generated when omitted."},
            "resolve": {"type": "boolean", "description": "Resolve the thread after replying."},
            "verdict": verdict_prop()
        }),
        &["workId", "pageId", "threadId", "text"],
    )
}

const SPECS: &[ToolSpec] = &[
    ToolSpec {
        name: "canvas_guide",
        description: "Read the Design Canvas method and rules once per chat before the first design write: brief, seven-check review with a one-line verdict, taste, colour and text, content, building in visible steps, reading and editing layers, HTML/CSS rules, layout, typography, devices, limits. topic: \"guide\" (default) or \"mobile-status-bar\" (paste-ready status bar markup).",
        class: ToolClass::Read,
        schema: schema_guide,
    },
    ToolSpec {
        name: "canvas_list",
        description: "List Design Canvas works and folders in the library. Filter by folder, project, title query or archived state.",
        class: ToolClass::Read,
        schema: schema_list,
    },
    ToolSpec {
        name: "canvas_create",
        description: "Create an empty Design Canvas work with one page. Returns the work id, page id and revision.",
        class: ToolClass::Write,
        schema: schema_create,
    },
    ToolSpec {
        name: "canvas_create_folder",
        description: "Create a folder in the Design Canvas library.",
        class: ToolClass::Write,
        schema: schema_create_folder,
    },
    ToolSpec {
        name: "canvas_duplicate",
        description: "Duplicate a Design Canvas work or folder, optionally with a new title.",
        class: ToolClass::Write,
        schema: schema_duplicate,
    },
    ToolSpec {
        name: "canvas_delete",
        description: "Permanently delete a Design Canvas work or empty folder with its frames, comments and assets. Prefer canvas_update with archived=true to archive; only delete when the user explicitly asks for permanent removal.",
        class: ToolClass::Write,
        schema: schema_delete,
    },
    ToolSpec {
        name: "canvas_open",
        description: "Link this chat to a work and page and open the canvas pane for the user. Returns a receipt with the linked work, page and title.",
        class: ToolClass::Read,
        schema: schema_open,
    },
    ToolSpec {
        name: "canvas_read",
        description: "Read a work's pages, frames summary (ids, titles, bounds, revisions, layer counts), comment counts and assets. Call before editing.",
        class: ToolClass::Read,
        schema: schema_read,
    },
    ToolSpec {
        name: "canvas_put_view",
        description: "Create or replace a frame from semantic HTML plus optional CSS. Post a short brief before the first design write; build one visual group per write (about 12 elements or 1,200 characters of HTML) and keep existing layer ids when replacing. Returns the frame, created flag, revision, any dropped entries and design QA issues found in the rendered frame. Prefer this for the first version of a screen; refine with canvas_edit_layers.",
        class: ToolClass::Write,
        schema: schema_put_view,
    },
    ToolSpec {
        name: "canvas_update",
        description: "Update a work's title, folder, project link or archived state.",
        class: ToolClass::Write,
        schema: schema_update,
    },
    ToolSpec {
        name: "canvas_update_variables",
        description: "Replace a work's design tokens (color, font and space variables exported as CSS custom properties). Literal values matching a token become var(--name) in code export.",
        class: ToolClass::Edit,
        schema: schema_update_variables,
    },
    ToolSpec {
        name: "canvas_update_pages",
        description: "Change a work's page list: add, rename, delete, reorder or set an icon on pages.",
        class: ToolClass::Write,
        schema: schema_update_pages,
    },
    ToolSpec {
        name: "canvas_update_layout",
        description: "Change frame position, size, order, hidden/locked state, page color or export settings for a page.",
        class: ToolClass::Write,
        schema: schema_update_layout,
    },
    ToolSpec {
        name: "canvas_read_layers",
        description: "Read the compact layer tree (ids, tags, text, styles) or sanitized HTML for a frame or subtree. Depth-limited and capped at 400 lines.",
        class: ToolClass::Read,
        schema: schema_read_layers,
    },
    ToolSpec {
        name: "canvas_find_layers",
        description: "Search layers by text, tag or name inside a frame or subtree. Returns matching layer ids, kinds and snippets.",
        class: ToolClass::Read,
        schema: schema_find_layers,
    },
    ToolSpec {
        name: "canvas_edit_layers",
        description: "Apply a batch of atomic layer edits (set_styles, set_text, set_attributes, insert_html, insert_layers, move, delete, duplicate, replace_html, set_frame_styles; at most 100) to a frame. Build one visual group per write and fix review failures with targeted edits; after a screenshot review include the one-line `verdict` on this write. Returns created ids, duplicates (with idMap), dropped entries, the applied delta and design QA issues found in the rendered frame. Keep existing layer ids.",
        class: ToolClass::Edit,
        schema: schema_edit_layers,
    },
    ToolSpec {
        name: "canvas_read_styles",
        description: "Measure 1–20 layers in a frame: layout boxes plus computed styles. Use instead of guessing sizes.",
        class: ToolClass::Read,
        schema: schema_read_styles,
    },
    ToolSpec {
        name: "canvas_screenshot",
        description: "Render a frame (or a layer crop) to a PNG at scale 1 or 2 for visual review. Judge it against the checklist (spacing, type, contrast, colour, lanes, fit, sameness), send one line \"Verdict: <what passes>; fixing <what fails>\" as `verdict` on your next write, then fix what fails. Returns the image size, base64 PNG data, the review line and design QA issues (contrast, overflow, clipping, tap targets, focus).",
        class: ToolClass::Read,
        schema: schema_screenshot,
    },
    ToolSpec {
        name: "canvas_read_code",
        description: "Export a frame or subtree as React inline styles or React + Tailwind source, with matching design token values replaced by CSS variables and the work's token CSS included.",
        class: ToolClass::Read,
        schema: schema_read_code,
    },
    ToolSpec {
        name: "canvas_read_selection",
        description: "Read the frame and layer ids the user has selected for this chat, with their tags and labels.",
        class: ToolClass::Read,
        schema: schema_read_selection,
    },
    ToolSpec {
        name: "canvas_add_font",
        description: "Add a WOFF2 font face to a work as a font asset.",
        class: ToolClass::Write,
        schema: schema_add_font,
    },
    ToolSpec {
        name: "canvas_import_asset",
        description: "Import an image into a work as an asset and return its id and `vg-asset:` reference.",
        class: ToolClass::Write,
        schema: schema_import_asset,
    },
    ToolSpec {
        name: "canvas_list_comments",
        description: "List comment threads on a work's pages with status, anchor and message previews.",
        class: ToolClass::Read,
        schema: schema_list_comments,
    },
    ToolSpec {
        name: "canvas_reply_comment",
        description: "Reply to a comment thread as the agent and optionally resolve it.",
        class: ToolClass::Write,
        schema: schema_reply_comment,
    },
];

fn spec(name: &str) -> Option<&'static ToolSpec> {
    SPECS.iter().find(|spec| spec.name == name)
}

pub fn tool_names() -> Vec<&'static str> {
    SPECS.iter().map(|spec| spec.name).collect()
}

pub fn is_tool(name: &str) -> bool {
    spec(name).is_some()
}

pub fn is_write_tool(name: &str) -> bool {
    spec(name).is_some_and(|spec| spec.class != ToolClass::Read)
}

/// MCP tool definitions: every tool advertises an object input schema.
pub fn tool_definitions() -> Vec<Value> {
    SPECS
        .iter()
        .map(|spec| {
            let read_only = spec.class == ToolClass::Read;
            json!({
                "name": spec.name,
                "description": spec.description,
                "inputSchema": (spec.schema)(),
                "annotations": {
                    "readOnlyHint": read_only,
                    "destructiveHint": spec.name == "canvas_delete",
                    "openWorldHint": false
                }
            })
        })
        .collect()
}

// ---------------------------------------------------------------------------
// Input normalization and validation
// ---------------------------------------------------------------------------

/// Normalizes tool arguments: an absent/null input becomes `{}`, and object
/// members (and array items) set to `null` are removed recursively so
/// optional fields decode as absent instead of explicit null.
pub fn normalize_input(input: Value) -> Result<Value, String> {
    let input = match input {
        Value::Null => json!({}),
        other => other,
    };
    if !input.is_object() {
        return Err("Tool input must be a JSON object".into());
    }
    Ok(strip_nulls(input))
}

fn strip_nulls(value: Value) -> Value {
    match value {
        Value::Object(map) => {
            let mut out = Map::new();
            for (key, item) in map {
                if item.is_null() {
                    continue;
                }
                out.insert(key, strip_nulls(item));
            }
            Value::Object(out)
        }
        Value::Array(items) => Value::Array(
            items
                .into_iter()
                .filter(|item| !item.is_null())
                .map(strip_nulls)
                .collect(),
        ),
        other => other,
    }
}

fn type_matches(expected: &str, value: &Value) -> bool {
    match expected {
        "object" => value.is_object(),
        "array" => value.is_array(),
        "string" => value.is_string(),
        "boolean" => value.is_boolean(),
        "null" => value.is_null(),
        "number" => value.is_number(),
        "integer" => value.is_i64() || value.is_u64(),
        _ => true,
    }
}

/// Validates `value` against the subset of JSON Schema the tool schemas use.
/// Top-level unknown properties are rejected; nested operation objects stay
/// open so tagged edit/comment operations can carry their own fields.
pub fn validate_input(schema: &Value, value: &Value) -> Result<(), String> {
    validate_value(schema, value, "", true)
}

fn validate_value(schema: &Value, value: &Value, path: &str, strict: bool) -> Result<(), String> {
    let at = if path.is_empty() {
        "input".to_string()
    } else {
        path.to_string()
    };
    if let Some(kind) = schema.get("type") {
        let ok = match kind {
            Value::String(name) => type_matches(name, value),
            Value::Array(names) => names
                .iter()
                .filter_map(Value::as_str)
                .any(|name| type_matches(name, value)),
            _ => true,
        };
        if !ok {
            return Err(format!("{at} has the wrong type"));
        }
    }
    if let Some(options) = schema.get("enum").and_then(Value::as_array) {
        if !options.iter().any(|option| option == value) {
            return Err(format!("{at} is not one of the allowed values"));
        }
    }
    match value {
        Value::String(text) => {
            let len = text.chars().count();
            if let Some(min) = schema.get("minLength").and_then(Value::as_u64) {
                if (len as u64) < min {
                    return Err(format!("{at} must be at least {min} characters"));
                }
            }
            if let Some(max) = schema.get("maxLength").and_then(Value::as_u64) {
                if (len as u64) > max {
                    return Err(format!("{at} must be at most {max} characters"));
                }
            }
        }
        Value::Number(number) => {
            if let Some(min) = schema.get("minimum").and_then(Value::as_f64) {
                if number.as_f64().is_some_and(|n| n < min) {
                    return Err(format!("{at} must be at least {min}"));
                }
            }
            if let Some(max) = schema.get("maximum").and_then(Value::as_f64) {
                if number.as_f64().is_some_and(|n| n > max) {
                    return Err(format!("{at} must be at most {max}"));
                }
            }
        }
        Value::Array(items) => {
            if let Some(min) = schema.get("minItems").and_then(Value::as_u64) {
                if (items.len() as u64) < min {
                    return Err(format!("{at} must contain at least {min} items"));
                }
            }
            if let Some(max) = schema.get("maxItems").and_then(Value::as_u64) {
                if (items.len() as u64) > max {
                    return Err(format!("{at} must contain at most {max} items"));
                }
            }
            if let Some(item_schema) = schema.get("items") {
                for (index, item) in items.iter().enumerate() {
                    validate_value(item_schema, item, &format!("{at}[{index}]"), false)?;
                }
            }
        }
        Value::Object(map) => {
            if let Some(required) = schema.get("required").and_then(Value::as_array) {
                for key in required.iter().filter_map(Value::as_str) {
                    if !map.contains_key(key) {
                        return Err(format!("{at}.{key} is required"));
                    }
                }
            }
            let properties = schema.get("properties").and_then(Value::as_object);
            for (key, item) in map {
                match properties.and_then(|props| props.get(key)) {
                    Some(prop_schema) => {
                        validate_value(prop_schema, item, &format!("{at}.{key}"), false)?
                    }
                    None if strict
                        && schema.get("additionalProperties") == Some(&Value::Bool(false)) =>
                    {
                        return Err(format!("{at}.{key} is not a supported field"));
                    }
                    None => {}
                }
            }
        }
        _ => {}
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Activity classification
// ---------------------------------------------------------------------------

fn has_delete_operations(input: &Value) -> bool {
    input
        .get("operations")
        .and_then(Value::as_array)
        .is_some_and(|ops| {
            !ops.is_empty()
                && ops.iter().all(|op| {
                    let name = op.get("op").and_then(Value::as_str).unwrap_or("");
                    name == "delete" || name == "delete_page"
                })
        })
}

/// Activity kind reported to the canvas UI for a successful call.
pub fn activity_for(tool: &str, input: &Value) -> ActivityKind {
    match tool {
        "canvas_edit_layers" => {
            if has_delete_operations(input) {
                ActivityKind::Delete
            } else {
                ActivityKind::Edit
            }
        }
        "canvas_update" => {
            if input.get("archived").and_then(Value::as_bool) == Some(true) {
                ActivityKind::Delete
            } else {
                ActivityKind::Write
            }
        }
        "canvas_update_pages" => {
            if has_delete_operations(input) {
                ActivityKind::Delete
            } else {
                ActivityKind::Edit
            }
        }
        "canvas_update_variables" => ActivityKind::Edit,
        "canvas_delete" => ActivityKind::Delete,
        "canvas_create"
        | "canvas_create_folder"
        | "canvas_duplicate"
        | "canvas_put_view"
        | "canvas_update_layout"
        | "canvas_add_font"
        | "canvas_import_asset"
        | "canvas_reply_comment" => ActivityKind::Write,
        _ => ActivityKind::Read,
    }
}

// ---------------------------------------------------------------------------
// Gateway
// ---------------------------------------------------------------------------

/// Host implementation of the tools (canvas store, render channel, selection).
pub trait CanvasToolBackend: Send + Sync {
    fn call(&self, session: &str, tool: &str, input: &Value) -> Result<Value, String>;
}

#[derive(Clone, Debug)]
pub struct ToolOutcome {
    pub value: Value,
    pub activity: ActivityKind,
    pub work_id: Option<String>,
    pub page_id: Option<String>,
    pub frame_ids: Vec<String>,
    pub layer_ids: Vec<String>,
}

impl ToolOutcome {
    pub fn is_write(&self) -> bool {
        self.activity != ActivityKind::Read
    }
}

/// Executes tool calls with input normalization, schema validation and the
/// bounded review nudge ("screenshot then write without a verdict").
pub struct ToolGateway {
    /// Sessions whose last review was a screenshot without a following write.
    pending_verdict: Mutex<HashMap<String, bool>>,
}

impl Default for ToolGateway {
    fn default() -> Self {
        Self::new()
    }
}

impl ToolGateway {
    pub fn new() -> Self {
        Self {
            pending_verdict: Mutex::new(HashMap::new()),
        }
    }

    pub fn execute(
        &self,
        backend: &dyn CanvasToolBackend,
        session: &str,
        tool: &str,
        input: Value,
    ) -> Result<ToolOutcome, String> {
        let spec = spec(tool).ok_or_else(|| format!("Unknown canvas tool: {tool}"))?;
        let schema = (spec.schema)();
        let input = normalize_input(input)?;
        validate_input(&schema, &input).map_err(|error| format!("{tool}: {error}"))?;
        if tool == "canvas_guide" {
            let topic = input.get("topic").and_then(Value::as_str);
            let text = guide::guide(topic)?;
            return Ok(ToolOutcome {
                value: json!({
                    "topic": topic.unwrap_or(guide::TOPIC_GUIDE),
                    "topics": guide::topics(),
                    "guide": text
                }),
                activity: ActivityKind::Read,
                work_id: None,
                page_id: None,
                frame_ids: Vec::new(),
                layer_ids: Vec::new(),
            });
        }
        let mut value = backend.call(session, tool, &input)?;
        let activity = activity_for(tool, &input);
        if tool == "canvas_screenshot" {
            self.set_pending(session, true);
            value = attach_review(value);
        } else if spec.class != ToolClass::Read {
            let verdict = input
                .get("verdict")
                .and_then(Value::as_str)
                .map(str::trim)
                .is_some_and(|text| !text.is_empty());
            let pending = self.take_pending(session);
            if pending && !verdict {
                value = attach_notice(value);
            }
        }
        let (work_id, page_id, frame_ids, layer_ids) = locate(&input, &value);
        Ok(ToolOutcome {
            value,
            activity,
            work_id,
            page_id,
            frame_ids,
            layer_ids,
        })
    }

    fn set_pending(&self, session: &str, pending: bool) {
        if let Ok(mut map) = self.pending_verdict.lock() {
            if !pending {
                map.remove(session);
                return;
            }
            if map.len() >= MAX_NUDGE_SESSIONS && !map.contains_key(session) {
                if let Some(oldest) = map.keys().next().cloned() {
                    map.remove(&oldest);
                }
            }
            map.insert(session.to_string(), true);
        }
    }

    fn take_pending(&self, session: &str) -> bool {
        self.pending_verdict
            .lock()
            .ok()
            .map(|mut map| map.remove(session).unwrap_or(false))
            .unwrap_or(false)
    }

    /// Clears per-session state when a turn ends.
    pub fn clear_session(&self, session: &str) {
        self.set_pending(session, false);
    }
}

fn attach_notice(value: Value) -> Value {
    match value {
        Value::Object(mut map) => {
            // Keep a notice already attached by the host (for example a design
            // QA strict-mode notice) and append the review nudge.
            let merged = match map.get("notice").and_then(Value::as_str) {
                Some(existing) if !existing.is_empty() => {
                    format!("{existing} {VERDICT_NOTICE}")
                }
                _ => VERDICT_NOTICE.to_string(),
            };
            map.insert("notice".into(), Value::String(merged));
            Value::Object(map)
        }
        other => json!({"result": other, "notice": VERDICT_NOTICE}),
    }
}

/// Attaches the review line to every screenshot result: the review is the
/// verdict on the next write, not the image itself.
fn attach_review(value: Value) -> Value {
    match value {
        Value::Object(mut map) => {
            map.insert(
                "review".into(),
                Value::String(guide::SCREENSHOT_REVIEW.to_string()),
            );
            Value::Object(map)
        }
        other => json!({"result": other, "review": guide::SCREENSHOT_REVIEW}),
    }
}

fn locate(
    input: &Value,
    result: &Value,
) -> (Option<String>, Option<String>, Vec<String>, Vec<String>) {
    let string = |source: &Value, keys: &[&str]| -> Option<String> {
        keys.iter()
            .find_map(|key| source.get(*key).and_then(Value::as_str).map(str::to_owned))
    };
    let work_id = string(input, &["workId", "id"]).or_else(|| string(result, &["workId", "id"]));
    let page_id = string(input, &["pageId"]).or_else(|| string(result, &["pageId"]));
    let frame_id = string(input, &["frameId"]).or_else(|| string(result, &["frameId"]));
    let mut frame_ids = Vec::new();
    if let Some(frame_id) = frame_id {
        frame_ids.push(frame_id);
    }
    if let Some(layer_id) = string(input, &["layerId"]) {
        return (work_id, page_id, frame_ids, vec![layer_id]);
    }
    let layer_ids = input
        .get("layerIds")
        .and_then(Value::as_array)
        .map(|ids| {
            ids.iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    (work_id, page_id, frame_ids, layer_ids)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct EchoBackend;

    impl CanvasToolBackend for EchoBackend {
        fn call(&self, _session: &str, tool: &str, input: &Value) -> Result<Value, String> {
            Ok(json!({"tool": tool, "input": input}))
        }
    }

    #[test]
    fn every_tool_advertises_an_object_schema() {
        let definitions = tool_definitions();
        let names = tool_names();
        assert_eq!(definitions.len(), names.len());
        assert_eq!(names.len(), 24);
        let mut unique = std::collections::HashSet::new();
        for (definition, name) in definitions.iter().zip(names.iter()) {
            assert!(unique.insert(*name), "duplicate tool {name}");
            assert_eq!(definition["name"], *name);
            assert!(
                name.starts_with("canvas_"),
                "tool {name} needs the canvas_ prefix"
            );
            let schema = &definition["inputSchema"];
            assert_eq!(schema["type"], "object", "{name} schema must be an object");
            assert_eq!(
                schema["additionalProperties"], false,
                "{name} must close its schema"
            );
            let properties = schema["properties"].as_object().expect("properties object");
            if let Some(required) = schema.get("required").and_then(Value::as_array) {
                for field in required.iter().filter_map(Value::as_str) {
                    assert!(
                        properties.contains_key(field),
                        "{name} requires {field} without declaring it"
                    );
                }
            }
            assert!(
                definition["description"]
                    .as_str()
                    .is_some_and(|text| text.len() > 20),
                "{name} needs a useful description"
            );
            // Write tools accept an optional verdict for the review nudge.
            if is_write_tool(name) && *name != "canvas_open" {
                assert!(properties.contains_key("verdict"), "{name} needs verdict");
            }
        }
        // Discovery stays compact: the whole catalog is well under 64 KiB.
        let bytes = serde_json::to_string(&definitions).unwrap().len();
        assert!(bytes < 64 * 1024, "tool catalog is {bytes} bytes");
    }

    #[test]
    fn guide_tool_returns_topics_and_rejects_unknown_topics() {
        let gateway = ToolGateway::new();
        let backend = EchoBackend;
        let outcome = gateway
            .execute(&backend, "s1", "canvas_guide", json!({}))
            .unwrap();
        assert_eq!(outcome.activity, ActivityKind::Read);
        assert_eq!(outcome.value["topic"], "guide");
        assert!(outcome.value["guide"]
            .as_str()
            .unwrap()
            .contains("## Method"));
        let mobile = gateway
            .execute(
                &backend,
                "s1",
                "canvas_guide",
                json!({"topic": "mobile-status-bar"}),
            )
            .unwrap();
        let mobile_guide = mobile.value["guide"].as_str().unwrap();
        assert!(mobile_guide.contains("54px"));
        assert!(mobile_guide.contains("data-name=\"Status bar\""));
        let error = gateway
            .execute(&backend, "s1", "canvas_guide", json!({"topic": "motion"}))
            .unwrap_err();
        assert!(error.contains("Unknown guide topic"));
    }

    #[test]
    fn normalizes_null_optionals_and_validates_inputs() {
        let normalized = normalize_input(json!({"workId": "w1", "pageId": null, "nested": {"a": null, "b": [1, null, {"c": null}]}})).unwrap();
        assert_eq!(
            normalized,
            json!({"workId": "w1", "nested": {"b": [1, {}]}})
        );
        assert_eq!(normalize_input(Value::Null).unwrap(), json!({}));
        assert!(normalize_input(json!([1, 2])).is_err());

        let gateway = ToolGateway::new();
        let backend = EchoBackend;
        let missing = gateway
            .execute(&backend, "s1", "canvas_read", json!({}))
            .unwrap_err();
        assert!(missing.contains("workId is required"), "{missing}");
        let wrong = gateway
            .execute(&backend, "s1", "canvas_list", json!({"limit": "ten"}))
            .unwrap_err();
        assert!(wrong.contains("wrong type"), "{wrong}");
        let extra = gateway
            .execute(
                &backend,
                "s1",
                "canvas_read",
                json!({"workId": "w1", "bogus": 1}),
            )
            .unwrap_err();
        assert!(extra.contains("not a supported field"), "{extra}");
        let unknown = gateway
            .execute(&backend, "s1", "canvas_nope", json!({}))
            .unwrap_err();
        assert!(unknown.contains("Unknown canvas tool"));
    }

    struct FrameBackend {
        frame: std::sync::Mutex<crate::canvas::model::DesignFrame>,
        writes: std::sync::atomic::AtomicUsize,
    }

    impl FrameBackend {
        fn new() -> Self {
            Self {
                frame: std::sync::Mutex::new(crate::canvas::model::DesignFrame {
                    id: "frame-1".into(),
                    title: "Home".into(),
                    x: 0.0,
                    y: 0.0,
                    width: 1440,
                    height: 900,
                    revision: 0,
                    style: None,
                    layers: Default::default(),
                    last_layer_edit: None,
                    hidden: None,
                    locked: None,
                }),
                writes: std::sync::atomic::AtomicUsize::new(0),
            }
        }
    }

    impl CanvasToolBackend for FrameBackend {
        fn call(&self, _session: &str, tool: &str, input: &Value) -> Result<Value, String> {
            match tool {
                "canvas_put_view" => {
                    let outcome = crate::canvas::html::import_html(
                        input["html"].as_str().unwrap_or_default(),
                        input.get("css").and_then(Value::as_str),
                    )?;
                    let mut frame = self.frame.lock().map_err(|_| "frame locked")?;
                    frame.revision += 1;
                    frame.layers = outcome.layers;
                    let layer_count = frame.layers.nodes.len();
                    let revision = frame.revision;
                    self.writes
                        .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    Ok(json!({
                        "workId": input["workId"],
                        "pageId": input["pageId"],
                        "frameId": frame.id,
                        "frameRevision": revision,
                        "layerCount": layer_count,
                        "created": true,
                        "dropped": outcome.dropped,
                    }))
                }
                "canvas_edit_layers" => {
                    let mut payload = input.clone();
                    if payload.get("mutationId").is_none() {
                        payload["mutationId"] = json!("mutation-1");
                    }
                    let edit: crate::canvas::edit::CanvasEditLayersInput =
                        serde_json::from_value(payload).map_err(|error| error.to_string())?;
                    let mut frame = self.frame.lock().map_err(|_| "frame locked")?;
                    let before = frame.revision;
                    let outcome = crate::canvas::edit::apply_layer_edits(&mut frame, &edit)?;
                    if outcome.revision != before || !outcome.delta.is_empty() {
                        self.writes
                            .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    }
                    Ok(json!({
                        "frameId": frame.id,
                        "revision": outcome.revision,
                        "createdNodeIds": outcome.created_node_ids,
                        "delta": !outcome.delta.is_empty(),
                        "dropped": outcome.dropped,
                    }))
                }
                "canvas_read_layers" => {
                    let frame = self.frame.lock().map_err(|_| "frame locked")?;
                    let result = crate::canvas::read::read_layers(
                        &frame,
                        input.get("rootId").and_then(Value::as_str),
                        crate::canvas::read::LayerReadFormat::Tree,
                        None,
                        None,
                    )?;
                    Ok(json!({
                        "frameId": frame.id,
                        "revision": frame.revision,
                        "text": result.text,
                        "layerCount": result.layer_count,
                        "truncated": result.truncated,
                    }))
                }
                other => Err(format!("unexpected tool {other}")),
            }
        }
    }

    #[test]
    fn golden_sequence_creates_edits_and_reads_a_frame_without_renumbering() {
        let gateway = ToolGateway::new();
        let backend = FrameBackend::new();
        let put = gateway
            .execute(
                &backend,
                "turn-1",
                "canvas_put_view",
                json!({
                    "workId": "w1",
                    "pageId": "page-1",
                    "title": "Home",
                    "html": "<main class=\"page\"><div class=\"card\"><h1>Plan</h1><p>Start here</p></div></main>"
                }),
            )
            .unwrap();
        assert_eq!(put.activity, ActivityKind::Write);
        assert_eq!(put.value["frameRevision"], 1);
        assert_eq!(put.work_id.as_deref(), Some("w1"));
        assert_eq!(put.page_id.as_deref(), Some("page-1"));
        assert_eq!(put.frame_ids, vec!["frame-1".to_string()]);
        assert!(put.value["layerCount"].as_u64().unwrap() >= 4);

        let first = gateway
            .execute(
                &backend,
                "turn-1",
                "canvas_read_layers",
                json!({"workId": "w1", "frameId": "frame-1"}),
            )
            .unwrap();
        assert_eq!(first.activity, ActivityKind::Read);
        let text = first.value["text"].as_str().unwrap().to_string();
        assert!(text.contains("<main>"), "{text}");
        assert!(text.contains("<div>"), "{text}");
        let first_line = text.lines().next().unwrap().trim_start();
        let root_id = first_line.split_whitespace().next().unwrap().to_string();
        let card_id = text
            .lines()
            .find(|line| line.contains("<div>"))
            .unwrap()
            .split_whitespace()
            .next()
            .unwrap()
            .to_string();
        assert_ne!(root_id, card_id);
        let layer_count = first.value["layerCount"].clone();

        // Restyle one layer without passing expectedRevision; the tree keeps
        // every layer id, order and parent.
        let edit = gateway
            .execute(
                &backend,
                "turn-1",
                "canvas_edit_layers",
                json!({
                    "workId": "w1",
                    "pageId": "page-1",
                    "frameId": "frame-1",
                    "operations": [{
                        "op": "set_styles",
                        "layerId": card_id,
                        "styles": {"background-color": "#112233"}
                    }]
                }),
            )
            .unwrap();
        assert_eq!(edit.activity, ActivityKind::Edit);
        assert_eq!(edit.value["revision"], 2);
        assert_eq!(edit.value["delta"], true);

        let second = gateway
            .execute(
                &backend,
                "turn-1",
                "canvas_read_layers",
                json!({"workId": "w1", "frameId": "frame-1"}),
            )
            .unwrap();
        assert_eq!(second.activity, ActivityKind::Read);
        assert_eq!(second.value["revision"], 2);
        // IDs, order and parents are unchanged; only the style attribute moved.
        let structure = |text: &str| -> Vec<String> {
            text.lines()
                .map(|line| {
                    let indent = line.len() - line.trim_start().len();
                    let mut parts = line.split_whitespace();
                    let id = parts.next().unwrap_or_default();
                    let tag = parts.next().unwrap_or_default();
                    format!("{indent}:{id}:{tag}")
                })
                .collect()
        };
        assert_eq!(
            structure(second.value["text"].as_str().unwrap()),
            structure(first.value["text"].as_str().unwrap())
        );
        assert!(second.value["text"]
            .as_str()
            .unwrap()
            .contains("style=\"background-color: #112233\""));
        assert_eq!(second.value["layerCount"], layer_count);
        let second_root = second.value["text"]
            .as_str()
            .unwrap()
            .lines()
            .next()
            .unwrap()
            .split_whitespace()
            .next()
            .unwrap()
            .to_string();
        assert_eq!(second_root, root_id);
        assert_eq!(backend.writes.load(std::sync::atomic::Ordering::SeqCst), 2);

        // The same mutation id with the same input replays without a write.
        let replay = gateway
            .execute(
                &backend,
                "turn-1",
                "canvas_edit_layers",
                json!({
                    "workId": "w1",
                    "pageId": "page-1",
                    "frameId": "frame-1",
                    "mutationId": "mutation-1",
                    "operations": [{
                        "op": "set_styles",
                        "layerId": card_id,
                        "styles": {"background-color": "#112233"}
                    }]
                }),
            )
            .unwrap();
        assert_eq!(replay.activity, ActivityKind::Edit);
        assert_eq!(replay.value["revision"], 2);
        assert_eq!(replay.value["delta"], false);
        assert_eq!(backend.writes.load(std::sync::atomic::Ordering::SeqCst), 2);
    }

    #[test]
    fn verdict_nudge_follows_a_screenshot_until_the_next_write() {
        let gateway = ToolGateway::new();
        let backend = EchoBackend;
        // A write before any screenshot has no notice.
        let first = gateway
            .execute(
                &backend,
                "s1",
                "canvas_update",
                json!({"workId": "w1", "title": "A"}),
            )
            .unwrap();
        assert!(first.value.get("notice").is_none());
        // Screenshot arms the nudge and carries the review line.
        let shot = gateway
            .execute(
                &backend,
                "s1",
                "canvas_screenshot",
                json!({"workId": "w1", "frameId": "f1"}),
            )
            .unwrap();
        assert_eq!(shot.value["review"], guide::SCREENSHOT_REVIEW);
        let nudged = gateway
            .execute(
                &backend,
                "s1",
                "canvas_update",
                json!({"workId": "w1", "title": "B"}),
            )
            .unwrap();
        assert_eq!(nudged.value["notice"], VERDICT_NOTICE);
        // The nudge is consumed by one write.
        let after = gateway
            .execute(
                &backend,
                "s1",
                "canvas_update",
                json!({"workId": "w1", "title": "C"}),
            )
            .unwrap();
        assert!(after.value.get("notice").is_none());
        // A verdict satisfies the review without a notice.
        gateway
            .execute(
                &backend,
                "s1",
                "canvas_screenshot",
                json!({"workId": "w1", "frameId": "f1"}),
            )
            .unwrap();
        let with_verdict = gateway
            .execute(
                &backend,
                "s1",
                "canvas_update",
                json!({"workId": "w1", "title": "D", "verdict": "Checked spacing"}),
            )
            .unwrap();
        assert!(with_verdict.value.get("notice").is_none());
        // Sessions are independent and bounded.
        gateway
            .execute(
                &backend,
                "s2",
                "canvas_screenshot",
                json!({"workId": "w1", "frameId": "f1"}),
            )
            .unwrap();
        assert!(gateway
            .execute(&backend, "s1", "canvas_update", json!({"workId": "w1"}))
            .unwrap()
            .value
            .get("notice")
            .is_none());
        for index in 0..(MAX_NUDGE_SESSIONS + 20) {
            gateway
                .execute(
                    &backend,
                    &format!("bulk-{index}"),
                    "canvas_screenshot",
                    json!({"workId": "w1", "frameId": "f1"}),
                )
                .unwrap();
        }
        assert!(gateway.pending_verdict.lock().unwrap().len() <= MAX_NUDGE_SESSIONS);
    }

    #[test]
    fn activity_kinds_distinguish_reads_writes_edits_and_deletes() {
        assert_eq!(activity_for("canvas_read", &json!({})), ActivityKind::Read);
        assert_eq!(
            activity_for("canvas_screenshot", &json!({})),
            ActivityKind::Read
        );
        assert_eq!(
            activity_for("canvas_put_view", &json!({})),
            ActivityKind::Write
        );
        assert_eq!(
            activity_for(
                "canvas_edit_layers",
                &json!({"operations": [{"op": "set_text"}]})
            ),
            ActivityKind::Edit
        );
        assert_eq!(
            activity_for(
                "canvas_edit_layers",
                &json!({"operations": [{"op": "delete"}]})
            ),
            ActivityKind::Delete
        );
        assert_eq!(
            activity_for("canvas_update", &json!({"archived": true})),
            ActivityKind::Delete
        );
        assert_eq!(
            activity_for(
                "canvas_update_pages",
                &json!({"operations": [{"op": "rename"}]})
            ),
            ActivityKind::Edit
        );
        let gateway = ToolGateway::new();
        let outcome = gateway
            .execute(
                &EchoBackend,
                "s1",
                "canvas_edit_layers",
                json!({
                    "workId": "w1", "pageId": "p1", "frameId": "f1",
                    "operations": [{"op": "set_text", "layerId": "t1", "text": "Hi"}]
                }),
            )
            .unwrap();
        assert_eq!(outcome.activity, ActivityKind::Edit);
        assert_eq!(outcome.work_id.as_deref(), Some("w1"));
        assert_eq!(outcome.page_id.as_deref(), Some("p1"));
        assert_eq!(outcome.frame_ids, vec!["f1".to_string()]);
    }
}
