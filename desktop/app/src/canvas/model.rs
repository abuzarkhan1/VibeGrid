//! Design Canvas documents, limits and validation.
//!
//! Mirrors `desktop/src/features/canvas/model/types.ts`. Persisted work documents
//! and command inputs cross these types, so validation here is the single source
//! of truth for shape and limits. Unknown fields are tolerated on read so newer
//! documents keep loading in older builds.

use std::collections::{BTreeMap, HashMap, HashSet};

use serde::{Deserialize, Serialize};

pub const DOCUMENT_VERSION: u32 = 1;

pub const MAX_FRAMES_PER_PAGE: usize = 48;
pub const MAX_PAGES: usize = 32;
pub const MAX_PAGE_DIVIDERS: usize = 32;
pub const MAX_SOURCE_BYTES: usize = 192 * 1024;
pub const MAX_FRAME_STYLE_BYTES: usize = 16 * 1024;
pub const MAX_LAYERS: usize = 3000;
pub const MAX_SVG_LAYERS: usize = 1000;
pub const MAX_DEPTH: usize = 64;
pub const MAX_WORK_BYTES: usize = 8 * 1024 * 1024;
pub const MAX_ASSETS: usize = 192;
pub const MAX_ASSET_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_DELTA_BYTES: usize = 64 * 1024;
pub const MAX_COMMENT_THREADS: usize = 200;
pub const MAX_COMMENT_MESSAGES: usize = 100;
pub const MAX_TURN_HISTORY: usize = 40;
pub const MAX_CHATS_PER_WORK: usize = 200;
pub const MAX_VARIABLES: usize = 64;
pub const MAX_VARIABLE_NAME_LEN: usize = 48;
pub const MAX_VARIABLE_VALUE_LEN: usize = 200;

pub const FRAME_MIN_SIZE: u32 = 16;
pub const FRAME_MAX_WIDTH: u32 = 4096;
pub const FRAME_MAX_HEIGHT: u32 = 16384;
pub const MIN_ZOOM: f64 = 0.05;
pub const MAX_ZOOM: f64 = 8.0;
pub const MAX_COORDINATE: f64 = 1_000_000.0;
pub const MAX_TITLE_CHARS: usize = 120;
pub const MAX_LAYER_TAG_LEN: usize = 32;
pub const MAX_ATTRIBUTE_NAME_LEN: usize = 64;

/// `^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$`
pub const MAX_ID_LEN: usize = 80;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CanvasWorkKind {
    #[default]
    Work,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesignViewport {
    pub x: f64,
    pub y: f64,
    pub zoom: f64,
}

impl Default for DesignViewport {
    fn default() -> Self {
        Self {
            x: 0.0,
            y: 0.0,
            zoom: 1.0,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum DesignLayer {
    #[serde(rename = "element")]
    Element {
        id: String,
        tag: String,
        #[serde(default)]
        attributes: BTreeMap<String, String>,
        #[serde(default)]
        children: Vec<String>,
    },
    #[serde(rename = "text")]
    Text { id: String, text: String },
}

impl DesignLayer {
    pub fn id(&self) -> &str {
        match self {
            Self::Element { id, .. } | Self::Text { id, .. } => id,
        }
    }

    pub fn element(&self) -> Option<(&str, &BTreeMap<String, String>, &[String])> {
        match self {
            Self::Element {
                tag,
                attributes,
                children,
                ..
            } => Some((tag, attributes, children)),
            Self::Text { .. } => None,
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesignLayerTree {
    #[serde(default)]
    pub roots: Vec<String>,
    #[serde(default)]
    pub nodes: Vec<DesignLayer>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesignLayerDuplicate {
    pub source_id: String,
    pub new_id: String,
    pub id_map: BTreeMap<String, String>,
}

/// The last layer edit a frame applied, so a retried mutation ID returns the same result.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesignLayerEditReceipt {
    pub mutation_id: String,
    pub fingerprint: String,
    #[serde(default)]
    pub created_node_ids: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duplicates: Option<Vec<DesignLayerDuplicate>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dropped: Option<Vec<String>>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesignFrame {
    pub id: String,
    pub title: String,
    pub x: f64,
    pub y: f64,
    pub width: u32,
    pub height: u32,
    pub revision: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style: Option<String>,
    #[serde(default)]
    pub layers: DesignLayerTree,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_layer_edit: Option<DesignLayerEditReceipt>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hidden: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub locked: Option<bool>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CanvasCommentAuthor {
    User,
    Agent,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CanvasCommentStatus {
    Open,
    Resolved,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasCommentMessage {
    pub id: String,
    pub author: CanvasCommentAuthor,
    pub text: String,
    pub created_at: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasCommentThread {
    pub id: String,
    pub frame_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layer_id: Option<String>,
    pub x: f64,
    pub y: f64,
    pub status: CanvasCommentStatus,
    pub created_at: i64,
    pub updated_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub read_at: Option<i64>,
    pub messages: Vec<CanvasCommentMessage>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasExportRow {
    /// `png`, `jpg`, `webp`, `avif`, `svg` or `pdf`.
    pub format: String,
    /// Size expression: `2x`, `0.5x`, `512w`, `512h`, `1080p` (`px` means width).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scale: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub suffix: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color_space: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quality: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasPage {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub viewport: DesignViewport,
    #[serde(default)]
    pub frames: Vec<DesignFrame>,
    #[serde(default)]
    pub comments: Vec<CanvasCommentThread>,
    /// Export rows keyed `frame:<id>` or `layer:<frame>:<layer>`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub export_settings: Option<BTreeMap<String, Vec<CanvasExportRow>>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasAssetFont {
    pub family: String,
    pub weight: u32,
    pub style: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasAsset {
    pub id: String,
    /// Lower-case hex SHA-256 of the asset bytes (content-addressed storage).
    pub sha256: String,
    pub mime_type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font: Option<CanvasAssetFont>,
    pub size_bytes: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasChatLink {
    pub thread_id: String,
    pub page_id: String,
    pub used_at: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasWorkCover {
    pub page_id: String,
    pub frame_id: String,
}

/// A separator line in the page list. It sits right above `before_page_id`, or
/// after the last page when that is absent; dividers naming one page keep their
/// array order. Dividers are not pages: frames, comments and exports ignore them.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasPageDivider {
    pub id: String,
    #[serde(default)]
    pub before_page_id: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CanvasVariableKind {
    Color,
    Font,
    Space,
}

/// A work-level design token exported as a CSS custom property. `name` is the
/// property name without the `--` prefix (for example `color-primary`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasVariable {
    #[serde(default)]
    pub id: String,
    pub name: String,
    pub kind: CanvasVariableKind,
    pub value: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasWork {
    #[serde(default)]
    pub version: u32,
    #[serde(default)]
    pub kind: CanvasWorkKind,
    pub id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub archived_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
    pub pages: Vec<CanvasPage>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub dividers: Vec<CanvasPageDivider>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub chats: Vec<CanvasChatLink>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub assets: Vec<CanvasAsset>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover: Option<CanvasWorkCover>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub variables: Vec<CanvasVariable>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasFolder {
    pub id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub archived_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

/// `^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$`
pub fn valid_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= MAX_ID_LEN
        && bytes[0].is_ascii_alphanumeric()
        && bytes[1..]
            .iter()
            .all(|byte| byte.is_ascii_alphanumeric() || *byte == b'_' || *byte == b'-')
}

pub fn validate_id(id: &str, what: &str) -> Result<(), String> {
    if valid_id(id) {
        Ok(())
    } else {
        Err(format!(
            "{what} must be 1–{MAX_ID_LEN} ASCII letters, digits, underscores or hyphens, starting with a letter or digit"
        ))
    }
}

pub fn validate_title(title: &str, what: &str) -> Result<(), String> {
    let trimmed = title.trim();
    if trimmed.is_empty() {
        return Err(format!("{what} must not be empty"));
    }
    if trimmed.chars().count() > MAX_TITLE_CHARS {
        return Err(format!(
            "{what} must be at most {MAX_TITLE_CHARS} characters"
        ));
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err(format!("{what} must not contain control characters"));
    }
    Ok(())
}

fn finite_within(value: f64, limit: f64, what: &str) -> Result<(), String> {
    if !value.is_finite() || value.abs() > limit {
        Err(format!("{what} must be a finite number within ±{limit}"))
    } else {
        Ok(())
    }
}

pub fn validate_viewport(viewport: &DesignViewport) -> Result<(), String> {
    finite_within(viewport.x, MAX_COORDINATE, "Viewport x")?;
    finite_within(viewport.y, MAX_COORDINATE, "Viewport y")?;
    if !viewport.zoom.is_finite() || !(MIN_ZOOM..=MAX_ZOOM).contains(&viewport.zoom) {
        return Err(format!(
            "Viewport zoom must be between {MIN_ZOOM} and {MAX_ZOOM}"
        ));
    }
    Ok(())
}

/// Validates a layer forest: unique IDs, every reference present, no shared or
/// cyclic children, depth and size limits.
pub fn validate_layer_tree(tree: &DesignLayerTree) -> Result<(), String> {
    if tree.nodes.len() > MAX_LAYERS {
        return Err(format!(
            "A frame holds at most {MAX_LAYERS} layers (got {})",
            tree.nodes.len()
        ));
    }
    if tree.roots.len() > MAX_LAYERS {
        return Err(format!("A frame holds at most {MAX_LAYERS} root layers"));
    }
    let mut index: HashMap<&str, &DesignLayer> = HashMap::with_capacity(tree.nodes.len());
    for node in &tree.nodes {
        let id = node.id();
        validate_id(id, "Layer ID")?;
        if index.insert(id, node).is_some() {
            return Err(format!("Duplicate layer ID {id}"));
        }
        match node {
            DesignLayer::Element {
                tag,
                attributes,
                children,
                ..
            } => {
                if tag.is_empty() || tag.len() > MAX_LAYER_TAG_LEN {
                    return Err(format!(
                        "Layer {id} tag must be 1–{MAX_LAYER_TAG_LEN} characters"
                    ));
                }
                let mut bytes = tag.bytes();
                let first_ok = bytes.next().is_some_and(|byte| byte.is_ascii_lowercase());
                let rest_ok = bytes.all(|byte| byte.is_ascii_alphanumeric() || byte == b'-');
                if !first_ok || !rest_ok {
                    return Err(format!("Layer {id} tag {tag:?} is not a valid tag name"));
                }
                if children.len() > MAX_LAYERS {
                    return Err(format!("Layer {id} holds too many children"));
                }
                for (name, value) in attributes {
                    if name.is_empty() || name.len() > MAX_ATTRIBUTE_NAME_LEN {
                        return Err(format!("Layer {id} has an invalid attribute name"));
                    }
                    if value.len() > MAX_SOURCE_BYTES {
                        return Err(format!("Layer {id} attribute {name} is too long"));
                    }
                }
            }
            DesignLayer::Text { text, .. } => {
                if text.len() > MAX_SOURCE_BYTES {
                    return Err(format!("Layer {id} text is too long"));
                }
            }
        }
    }
    let mut seen: HashSet<&str> = HashSet::with_capacity(tree.nodes.len());
    let mut stack: Vec<(&str, usize)> = tree.roots.iter().map(|id| (id.as_str(), 1)).collect();
    while let Some((id, depth)) = stack.pop() {
        if depth > MAX_DEPTH {
            return Err(format!("Layer tree is deeper than {MAX_DEPTH} levels"));
        }
        let Some(node) = index.get(id) else {
            return Err(format!("Layer {id} is referenced but missing"));
        };
        if !seen.insert(id) {
            return Err(format!(
                "Layer {id} is referenced more than once (shared or cyclic children)"
            ));
        }
        if let DesignLayer::Element { children, .. } = node {
            for child in children {
                stack.push((child.as_str(), depth + 1));
            }
        }
    }
    if seen.len() != tree.nodes.len() {
        return Err("Layer tree has layers that no root reaches".into());
    }
    Ok(())
}

/// Serialized inline-styled layer bytes plus the frame's own style.
pub fn frame_source_bytes(frame: &DesignFrame) -> Result<usize, String> {
    let layers = serde_json::to_vec(&frame.layers)
        .map_err(|error| format!("Could not measure frame source: {error}"))?;
    Ok(layers.len() + frame.style.as_ref().map_or(0, String::len))
}

pub fn validate_frame(frame: &DesignFrame) -> Result<(), String> {
    validate_id(&frame.id, "Frame ID")?;
    validate_title(&frame.title, "Frame title")?;
    finite_within(frame.x, MAX_COORDINATE, "Frame x")?;
    finite_within(frame.y, MAX_COORDINATE, "Frame y")?;
    if !(FRAME_MIN_SIZE..=FRAME_MAX_WIDTH).contains(&frame.width) {
        return Err(format!(
            "Frame width must be between {FRAME_MIN_SIZE} and {FRAME_MAX_WIDTH} px"
        ));
    }
    if !(FRAME_MIN_SIZE..=FRAME_MAX_HEIGHT).contains(&frame.height) {
        return Err(format!(
            "Frame height must be between {FRAME_MIN_SIZE} and {FRAME_MAX_HEIGHT} px"
        ));
    }
    if frame.revision == 0 {
        return Err("Frame revision must be at least 1".into());
    }
    if let Some(style) = &frame.style {
        if style.len() > MAX_FRAME_STYLE_BYTES {
            return Err(format!(
                "Frame style must be at most {MAX_FRAME_STYLE_BYTES} bytes"
            ));
        }
        if style.contains('\0') {
            return Err("Frame style must not contain NUL characters".into());
        }
    }
    validate_layer_tree(&frame.layers)?;
    let source_bytes = frame_source_bytes(frame)?;
    if source_bytes > MAX_SOURCE_BYTES {
        return Err(format!(
            "Frame exceeds {MAX_SOURCE_BYTES} bytes of inline-styled HTML ({source_bytes} bytes)"
        ));
    }
    Ok(())
}

fn validate_page(page: &CanvasPage) -> Result<(), String> {
    validate_id(&page.id, "Page ID")?;
    validate_title(&page.title, "Page title")?;
    validate_viewport(&page.viewport)?;
    if let Some(color) = &page.color {
        if color.trim().is_empty() || color.len() > 64 {
            return Err("Page color is invalid".into());
        }
    }
    if let Some(icon) = &page.icon {
        if icon.chars().count() > 16 || icon.chars().any(|c| c.is_control()) {
            return Err("Page icon must be at most 16 characters".into());
        }
    }
    if page.frames.len() > MAX_FRAMES_PER_PAGE {
        return Err(format!(
            "A page holds at most {MAX_FRAMES_PER_PAGE} frames (got {})",
            page.frames.len()
        ));
    }
    let mut frame_ids: HashSet<&str> = HashSet::with_capacity(page.frames.len());
    for frame in &page.frames {
        validate_frame(frame)?;
        if !frame_ids.insert(&frame.id) {
            return Err(format!("Duplicate frame ID {}", frame.id));
        }
    }
    if page.comments.len() > MAX_COMMENT_THREADS {
        return Err(format!(
            "A page holds at most {MAX_COMMENT_THREADS} comment threads"
        ));
    }
    let mut thread_ids: HashSet<&str> = HashSet::with_capacity(page.comments.len());
    for thread in &page.comments {
        validate_id(&thread.id, "Comment thread ID")?;
        if !thread_ids.insert(&thread.id) {
            return Err(format!("Duplicate comment thread ID {}", thread.id));
        }
        let Some(frame) = page.frames.iter().find(|frame| frame.id == thread.frame_id) else {
            return Err(format!(
                "Comment thread {} names missing frame {}",
                thread.id, thread.frame_id
            ));
        };
        if let Some(layer_id) = &thread.layer_id {
            if !frame.layers.nodes.iter().any(|node| node.id() == layer_id) {
                return Err(format!(
                    "Comment thread {} names missing layer {layer_id}",
                    thread.id
                ));
            }
        }
        finite_within(thread.x, MAX_COORDINATE, "Comment x")?;
        finite_within(thread.y, MAX_COORDINATE, "Comment y")?;
        if thread.messages.is_empty() || thread.messages.len() > MAX_COMMENT_MESSAGES {
            return Err(format!(
                "Comment thread {} must hold 1–{MAX_COMMENT_MESSAGES} messages",
                thread.id
            ));
        }
        let mut message_ids: HashSet<&str> = HashSet::with_capacity(thread.messages.len());
        for message in &thread.messages {
            validate_id(&message.id, "Comment message ID")?;
            if !message_ids.insert(&message.id) {
                return Err(format!(
                    "Duplicate comment message ID {} in thread {}",
                    message.id, thread.id
                ));
            }
        }
    }
    if let Some(settings) = &page.export_settings {
        for (key, rows) in settings {
            if key.is_empty() || key.len() > 256 {
                return Err("Export settings key is invalid".into());
            }
            if rows.len() > 32 {
                return Err(format!("Export settings for {key} hold too many rows"));
            }
            for row in rows {
                if row.format.is_empty() || row.format.len() > 16 {
                    return Err(format!("Export row format {:?} is invalid", row.format));
                }
                if let Some(size) = &row.size {
                    if !valid_export_size(size) {
                        return Err(format!("Export row size {size:?} is invalid"));
                    }
                }
                if let Some(scale) = row.scale {
                    if !scale.is_finite() || !(0.05..=8.0).contains(&scale) {
                        return Err("Export row scale must be between 0.05 and 8".into());
                    }
                }
                if row.width == Some(0) || row.height == Some(0) {
                    return Err("Export row size must not be zero".into());
                }
            }
        }
    }
    Ok(())
}

/// An export size expression: a positive number with an optional unit.
/// `x` is a scale multiplier, `w`/`px` a width, `h` a height and `p` the
/// shorter side; width, height and `p` values are whole pixels.
pub fn valid_export_size(size: &str) -> bool {
    if size.is_empty() || size.len() > 16 {
        return false;
    }
    let lower = size.to_ascii_lowercase();
    let (number, unit) = if let Some(rest) = lower.strip_suffix("px") {
        (rest, 'w')
    } else {
        let Some(last) = lower.chars().last() else {
            return false;
        };
        if matches!(last, 'x' | 'w' | 'h' | 'p') {
            (&lower[..lower.len() - 1], last)
        } else {
            (lower.as_str(), 'x')
        }
    };
    if number.is_empty() {
        return false;
    }
    let mut dot = false;
    for ch in number.chars() {
        if ch == '.' {
            if dot {
                return false;
            }
            dot = true;
        } else if !ch.is_ascii_digit() {
            return false;
        }
    }
    let Ok(value) = number.parse::<f64>() else {
        return false;
    };
    if !value.is_finite() || value <= 0.0 {
        return false;
    }
    if unit != 'x' && value.fract() != 0.0 {
        return false;
    }
    true
}

/// Serialized document size, checked against the per-work storage limit.
pub fn work_document_bytes(work: &CanvasWork) -> Result<usize, String> {
    serde_json::to_vec(work)
        .map(|bytes| bytes.len())
        .map_err(|error| format!("Could not measure canvas work: {error}"))
}

/// A variable name becomes a CSS custom property (`--<name>`): lowercase
/// ASCII letters, digits and single hyphens, starting with a letter.
pub fn valid_variable_name(name: &str) -> bool {
    let bytes = name.as_bytes();
    if bytes.is_empty() || bytes.len() > MAX_VARIABLE_NAME_LEN {
        return false;
    }
    if !bytes[0].is_ascii_lowercase() || *bytes.last().unwrap() == b'-' {
        return false;
    }
    let mut previous_hyphen = false;
    for &byte in bytes {
        if byte == b'-' {
            if previous_hyphen {
                return false;
            }
            previous_hyphen = true;
            continue;
        }
        previous_hyphen = false;
        if !(byte.is_ascii_lowercase() || byte.is_ascii_digit()) {
            return false;
        }
    }
    true
}

fn valid_color_variable(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    if let Some(hex) = lower.strip_prefix('#') {
        return matches!(hex.len(), 3 | 4 | 6 | 8) && hex.bytes().all(|b| b.is_ascii_hexdigit());
    }
    if lower.bytes().all(|b| b.is_ascii_lowercase()) && !lower.is_empty() {
        return true;
    }
    for function in [
        "rgb(", "rgba(", "hsl(", "hsla(", "oklch(", "oklab(", "lab(", "lch(", "color(",
    ] {
        if lower.starts_with(function) && lower.ends_with(')') {
            return true;
        }
    }
    false
}

fn valid_space_variable(value: &str) -> bool {
    let split = value
        .find(|c: char| !(c.is_ascii_digit() || c == '.' || c == '-' || c == '+'))
        .unwrap_or(value.len());
    let (number, unit) = value.split_at(split);
    let Ok(number) = number.parse::<f64>() else {
        return false;
    };
    if !number.is_finite() || number < 0.0 {
        return false;
    }
    matches!(unit, "" | "px" | "rem" | "em" | "%" | "pt") && (!unit.is_empty() || number == 0.0)
}

pub fn validate_variable(variable: &CanvasVariable) -> Result<(), String> {
    validate_id(&variable.id, "Variable ID")?;
    if !valid_variable_name(&variable.name) {
        return Err(format!(
            "Variable name \"{}\" must use lowercase letters, digits and single hyphens (max {MAX_VARIABLE_NAME_LEN})",
            variable.name
        ));
    }
    let value = variable.value.trim();
    if value.is_empty() || value.chars().count() > MAX_VARIABLE_VALUE_LEN {
        return Err(format!(
            "Variable {} must have a value of 1–{MAX_VARIABLE_VALUE_LEN} characters",
            variable.name
        ));
    }
    if value.chars().any(char::is_control) {
        return Err(format!(
            "Variable {} must not contain control characters",
            variable.name
        ));
    }
    let property = match variable.kind {
        CanvasVariableKind::Color => "color",
        CanvasVariableKind::Font => "font-family",
        CanvasVariableKind::Space => "gap",
    };
    crate::canvas::sanitize::sanitize_declaration(property, value, false)
        .map_err(|error| format!("Variable {} has an invalid value: {error}", variable.name))?;
    match variable.kind {
        CanvasVariableKind::Color if !valid_color_variable(value) => Err(format!(
            "Variable {} must be a hex, named or functional color",
            variable.name
        )),
        CanvasVariableKind::Space if !valid_space_variable(value) => Err(format!(
            "Variable {} must be a non-negative length (px, rem, em, %, pt)",
            variable.name
        )),
        _ => Ok(()),
    }
}

pub fn validate_variables(variables: &[CanvasVariable]) -> Result<(), String> {
    if variables.len() > MAX_VARIABLES {
        return Err(format!(
            "A canvas holds at most {MAX_VARIABLES} variables (got {})",
            variables.len()
        ));
    }
    let mut ids: HashSet<&str> = HashSet::with_capacity(variables.len());
    let mut names: HashSet<&str> = HashSet::with_capacity(variables.len());
    for variable in variables {
        validate_variable(variable)?;
        if !ids.insert(&variable.id) {
            return Err(format!("Duplicate variable ID {}", variable.id));
        }
        if !names.insert(&variable.name) {
            return Err(format!("Duplicate variable name --{}", variable.name));
        }
    }
    Ok(())
}

pub fn validate_work(work: &CanvasWork) -> Result<(), String> {
    if work.version != DOCUMENT_VERSION {
        return Err(format!(
            "Unsupported canvas document version {} (expected {DOCUMENT_VERSION})",
            work.version
        ));
    }
    validate_id(&work.id, "Canvas ID")?;
    validate_title(&work.title, "Canvas title")?;
    if let Some(folder_id) = &work.folder_id {
        validate_id(folder_id, "Folder ID")?;
    }
    if let Some(project_id) = &work.project_id {
        if project_id.trim().is_empty() || project_id.len() > 256 {
            return Err("Project ID is invalid".into());
        }
    }
    validate_variables(&work.variables)?;
    if work.pages.is_empty() {
        return Err("A canvas needs at least one page".into());
    }
    if work.pages.len() > MAX_PAGES {
        return Err(format!("A canvas holds at most {MAX_PAGES} pages"));
    }
    let mut page_ids: HashSet<&str> = HashSet::with_capacity(work.pages.len());
    for page in &work.pages {
        validate_page(page)?;
        if !page_ids.insert(&page.id) {
            return Err(format!("Duplicate page ID {}", page.id));
        }
    }
    if work.dividers.len() > MAX_PAGE_DIVIDERS {
        return Err(format!(
            "A canvas holds at most {MAX_PAGE_DIVIDERS} page dividers"
        ));
    }
    let mut divider_ids: HashSet<&str> = HashSet::with_capacity(work.dividers.len());
    for divider in &work.dividers {
        validate_id(&divider.id, "Page divider ID")?;
        if !divider_ids.insert(&divider.id) {
            return Err(format!("Duplicate page divider ID {}", divider.id));
        }
        if let Some(before) = &divider.before_page_id {
            if !page_ids.contains(before.as_str()) {
                return Err(format!(
                    "Page divider {} names missing page {before}",
                    divider.id
                ));
            }
        }
    }
    if work.chats.len() > MAX_CHATS_PER_WORK {
        return Err(format!(
            "A canvas holds at most {MAX_CHATS_PER_WORK} chat links"
        ));
    }
    let mut thread_ids: HashSet<&str> = HashSet::with_capacity(work.chats.len());
    for chat in &work.chats {
        if chat.thread_id.trim().is_empty() || chat.thread_id.len() > 128 {
            return Err("Chat thread ID is invalid".into());
        }
        if !thread_ids.insert(&chat.thread_id) {
            return Err(format!("Duplicate chat link for thread {}", chat.thread_id));
        }
        if !page_ids.contains(chat.page_id.as_str()) {
            return Err(format!("Chat link names missing page {}", chat.page_id));
        }
    }
    if work.assets.len() > MAX_ASSETS {
        return Err(format!(
            "A canvas holds at most {MAX_ASSETS} assets (got {})",
            work.assets.len()
        ));
    }
    let mut asset_ids: HashSet<&str> = HashSet::with_capacity(work.assets.len());
    for asset in &work.assets {
        validate_id(&asset.id, "Asset ID")?;
        if !asset_ids.insert(&asset.id) {
            return Err(format!("Duplicate asset ID {}", asset.id));
        }
        if asset.sha256.len() != 64
            || !asset
                .sha256
                .bytes()
                .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
        {
            return Err(format!("Asset {} has an invalid SHA-256", asset.id));
        }
        if asset.mime_type.is_empty() || asset.mime_type.len() > 64 {
            return Err(format!("Asset {} has an invalid MIME type", asset.id));
        }
        if asset.size_bytes as usize > MAX_ASSET_BYTES {
            return Err(format!(
                "Asset {} exceeds {MAX_ASSET_BYTES} bytes",
                asset.id
            ));
        }
    }
    if let Some(cover) = &work.cover {
        let Some(page) = work.pages.iter().find(|page| page.id == cover.page_id) else {
            return Err(format!("Cover names missing page {}", cover.page_id));
        };
        if !page.frames.iter().any(|frame| frame.id == cover.frame_id) {
            return Err(format!("Cover names missing frame {}", cover.frame_id));
        }
    }
    let bytes = work_document_bytes(work)?;
    if bytes > MAX_WORK_BYTES {
        return Err(format!(
            "Canvas exceeds its {} MiB storage limit ({bytes} bytes)",
            MAX_WORK_BYTES / (1024 * 1024)
        ));
    }
    Ok(())
}

pub fn validate_folder(folder: &CanvasFolder) -> Result<(), String> {
    validate_id(&folder.id, "Folder ID")?;
    validate_title(&folder.title, "Folder title")?;
    if let Some(parent) = &folder.folder_id {
        validate_id(parent, "Folder parent ID")?;
        if parent == &folder.id {
            return Err("A folder cannot be its own parent".into());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text_layer(id: &str, text: &str) -> DesignLayer {
        DesignLayer::Text {
            id: id.into(),
            text: text.into(),
        }
    }

    fn element_layer(id: &str, tag: &str, children: &[&str]) -> DesignLayer {
        DesignLayer::Element {
            id: id.into(),
            tag: tag.into(),
            attributes: BTreeMap::new(),
            children: children.iter().map(|child| (*child).to_string()).collect(),
        }
    }

    fn sample_work() -> CanvasWork {
        let frame = DesignFrame {
            id: "frame-1".into(),
            title: "Home".into(),
            x: 0.0,
            y: 0.0,
            width: 1440,
            height: 900,
            revision: 1,
            style: Some("background-color: #ffffff".into()),
            layers: DesignLayerTree {
                roots: vec!["l1".into()],
                nodes: vec![
                    element_layer("l1", "div", &["l2", "l3"]),
                    text_layer("l2", "Hello"),
                    element_layer("l3", "img", &[]),
                ],
            },
            last_layer_edit: None,
            hidden: None,
            locked: Some(false),
        };
        let page = CanvasPage {
            id: "page-main".into(),
            title: "Page 1".into(),
            viewport: DesignViewport::default(),
            frames: vec![frame],
            comments: vec![CanvasCommentThread {
                id: "thread-1".into(),
                frame_id: "frame-1".into(),
                layer_id: Some("l2".into()),
                x: 12.0,
                y: 24.0,
                status: CanvasCommentStatus::Open,
                created_at: 1000,
                updated_at: 1000,
                read_at: None,
                messages: vec![CanvasCommentMessage {
                    id: "message-1".into(),
                    author: CanvasCommentAuthor::User,
                    text: "Make this bigger".into(),
                    created_at: 1000,
                }],
            }],
            export_settings: Some(BTreeMap::from([(
                "frame:frame-1".into(),
                vec![CanvasExportRow {
                    format: "png".into(),
                    size: Some("2x".into()),
                    scale: Some(2.0),
                    width: None,
                    height: None,
                    suffix: Some("@2x".into()),
                    color_space: None,
                    quality: None,
                }],
            )])),
            color: Some("#f5f5f5".into()),
            icon: None,
        };
        CanvasWork {
            version: DOCUMENT_VERSION,
            kind: CanvasWorkKind::Work,
            id: "work-1".into(),
            title: "Landing page".into(),
            folder_id: Some("folder-1".into()),
            project_id: Some("project-1".into()),
            archived_at: None,
            created_at: 1000,
            updated_at: 2000,
            pages: vec![page],
            dividers: vec![CanvasPageDivider {
                id: "divider-1".into(),
                before_page_id: Some("page-main".into()),
            }],
            chats: vec![CanvasChatLink {
                thread_id: "thread-1".into(),
                page_id: "page-main".into(),
                used_at: 2000,
            }],
            assets: vec![CanvasAsset {
                id: "asset-1".into(),
                sha256: "a".repeat(64),
                mime_type: "image/png".into(),
                name: Some("hero.png".into()),
                width: Some(800),
                height: Some(600),
                font: None,
                size_bytes: 1024,
            }],
            cover: Some(CanvasWorkCover {
                page_id: "page-main".into(),
                frame_id: "frame-1".into(),
            }),
            variables: vec![CanvasVariable {
                id: "var-1".into(),
                name: "color-primary".into(),
                kind: CanvasVariableKind::Color,
                value: "#112233".into(),
            }],
        }
    }

    #[test]
    fn work_round_trips_through_json_with_camel_case_fields() {
        let work = sample_work();
        validate_work(&work).unwrap();
        let json = serde_json::to_string(&work).unwrap();
        assert!(json.contains("\"kind\":\"work\""));
        assert!(json.contains("\"lastLayerEdit\"") || json.contains("\"frameId\""));
        assert!(json.contains("\"folderId\":\"folder-1\""));
        assert!(json.contains("\"type\":\"element\""));
        assert!(json.contains("\"type\":\"text\""));
        let decoded: CanvasWork = serde_json::from_str(&json).unwrap();
        assert_eq!(decoded, work);
    }

    #[test]
    fn unknown_fields_are_tolerated_for_forward_compatibility() {
        let mut value = serde_json::to_value(sample_work()).unwrap();
        value["futureField"] = serde_json::json!({ "anything": true });
        value["pages"][0]["futurePageField"] = serde_json::json!(1);
        let decoded: CanvasWork = serde_json::from_value(value).unwrap();
        validate_work(&decoded).unwrap();
    }

    #[test]
    fn missing_version_defaults_to_zero_and_is_refused() {
        let mut value = serde_json::to_value(sample_work()).unwrap();
        value.as_object_mut().unwrap().remove("version");
        let decoded: CanvasWork = serde_json::from_value(value).unwrap();
        assert_eq!(decoded.version, 0);
        let error = validate_work(&decoded).unwrap_err();
        assert!(error.contains("Unsupported canvas document version"));
    }

    #[test]
    fn export_sizes_accept_scale_width_height_and_shorter_side_units() {
        for size in [
            "1x", "0.5x", "1.5", "2", "512w", "512px", "512h", "1080p", ".5x",
        ] {
            assert!(valid_export_size(size), "{size} should be valid");
        }
        for size in [
            "", "0x", "0w", "0.4w", "512.5w", "big", "2q", "1.2.3x", "1x2", "-2x",
        ] {
            assert!(!valid_export_size(size), "{size} should be invalid");
        }
    }

    #[test]
    fn ids_follow_the_documented_pattern() {
        assert!(valid_id("a"));
        assert!(valid_id("frame_1-ok"));
        assert!(valid_id(&"a".repeat(MAX_ID_LEN)));
        assert!(!valid_id(""));
        assert!(!valid_id("-leading"));
        assert!(!valid_id("has space"));
        assert!(!valid_id("slash/name"));
        assert!(!valid_id(&"a".repeat(MAX_ID_LEN + 1)));
    }

    #[test]
    fn titles_reject_empty_long_and_control_characters() {
        assert!(validate_title("Home", "Title").is_ok());
        assert!(validate_title(&"a".repeat(MAX_TITLE_CHARS), "Title").is_ok());
        assert!(validate_title("   ", "Title").is_err());
        assert!(validate_title(&"a".repeat(MAX_TITLE_CHARS + 1), "Title").is_err());
        assert!(validate_title("bad\nname", "Title").is_err());
    }

    #[test]
    fn layer_tree_rejects_duplicate_missing_shared_and_cyclic_children() {
        let duplicate = DesignLayerTree {
            roots: vec!["l1".into()],
            nodes: vec![
                element_layer("l1", "div", &[]),
                element_layer("l1", "span", &[]),
            ],
        };
        assert!(validate_layer_tree(&duplicate)
            .unwrap_err()
            .contains("Duplicate layer ID"));

        let missing = DesignLayerTree {
            roots: vec!["l1".into()],
            nodes: vec![element_layer("l1", "div", &["ghost"])],
        };
        assert!(validate_layer_tree(&missing)
            .unwrap_err()
            .contains("referenced but missing"));

        let shared = DesignLayerTree {
            roots: vec!["l1".into(), "l2".into()],
            nodes: vec![
                element_layer("l1", "div", &["l3"]),
                element_layer("l2", "div", &["l3"]),
                element_layer("l3", "span", &[]),
            ],
        };
        assert!(validate_layer_tree(&shared)
            .unwrap_err()
            .contains("referenced more than once"));

        let cycle = DesignLayerTree {
            roots: vec!["l1".into()],
            nodes: vec![
                element_layer("l1", "div", &["l2"]),
                element_layer("l2", "div", &["l1"]),
            ],
        };
        assert!(validate_layer_tree(&cycle).is_err());
    }

    #[test]
    fn layer_tree_rejects_unreachable_nodes_and_deep_trees() {
        let unreachable = DesignLayerTree {
            roots: vec!["l1".into()],
            nodes: vec![
                element_layer("l1", "div", &[]),
                element_layer("l2", "div", &[]),
            ],
        };
        assert!(validate_layer_tree(&unreachable)
            .unwrap_err()
            .contains("no root reaches"));

        let mut nodes = Vec::new();
        for index in 0..=MAX_DEPTH {
            let id = format!("l{index}");
            let child = if index == MAX_DEPTH {
                Vec::new()
            } else {
                vec![format!("l{}", index + 1)]
            };
            nodes.push(DesignLayer::Element {
                id,
                tag: "div".into(),
                attributes: BTreeMap::new(),
                children: child,
            });
        }
        let deep = DesignLayerTree {
            roots: vec!["l0".into()],
            nodes,
        };
        assert!(validate_layer_tree(&deep)
            .unwrap_err()
            .contains("deeper than"));
    }

    #[test]
    fn layer_tree_enforces_tag_and_layer_limits() {
        let bad_tag = DesignLayerTree {
            roots: vec!["l1".into()],
            nodes: vec![DesignLayer::Element {
                id: "l1".into(),
                tag: "DIV".into(),
                attributes: BTreeMap::new(),
                children: Vec::new(),
            }],
        };
        assert!(validate_layer_tree(&bad_tag)
            .unwrap_err()
            .contains("not a valid tag name"));

        let nodes = (0..=MAX_LAYERS)
            .map(|index| text_layer(&format!("l{index}"), "x"))
            .collect::<Vec<_>>();
        let too_many = DesignLayerTree {
            roots: vec!["l0".into()],
            nodes,
        };
        assert!(validate_layer_tree(&too_many)
            .unwrap_err()
            .contains("at most"));
    }

    #[test]
    fn frame_limits_are_enforced() {
        let base = sample_work().pages.remove(0).frames.remove(0);

        let mut bad_size = base.clone();
        bad_size.width = FRAME_MAX_WIDTH + 1;
        assert!(validate_frame(&bad_size).unwrap_err().contains("width"));

        let mut too_small = base.clone();
        too_small.height = FRAME_MIN_SIZE - 1;
        assert!(validate_frame(&too_small).unwrap_err().contains("height"));

        let mut bad_revision = base.clone();
        bad_revision.revision = 0;
        assert!(validate_frame(&bad_revision)
            .unwrap_err()
            .contains("revision"));

        let mut too_wide = base.clone();
        too_wide.style = Some("a".repeat(MAX_FRAME_STYLE_BYTES + 1));
        assert!(validate_frame(&too_wide).unwrap_err().contains("style"));

        let mut oversized = base.clone();
        oversized.layers = DesignLayerTree {
            roots: vec!["l1".into()],
            nodes: vec![text_layer("l1", &"x".repeat(MAX_SOURCE_BYTES))],
        };
        assert!(validate_frame(&oversized)
            .unwrap_err()
            .contains("inline-styled HTML"));
    }

    #[test]
    fn work_validation_checks_references_and_assets() {
        let mut work = sample_work();
        work.cover = Some(CanvasWorkCover {
            page_id: "page-main".into(),
            frame_id: "missing".into(),
        });
        assert!(validate_work(&work)
            .unwrap_err()
            .contains("Cover names missing frame"));

        let mut work = sample_work();
        work.pages[0].comments[0].layer_id = Some("missing".into());
        assert!(validate_work(&work)
            .unwrap_err()
            .contains("names missing layer"));

        let mut work = sample_work();
        work.assets[0].sha256 = "not-a-hash".into();
        assert!(validate_work(&work).unwrap_err().contains("SHA-256"));

        let mut work = sample_work();
        work.pages.clear();
        assert!(validate_work(&work)
            .unwrap_err()
            .contains("at least one page"));

        let mut work = sample_work();
        work.version = 2;
        assert!(validate_work(&work).unwrap_err().contains("version"));
    }

    #[test]
    fn variables_validate_names_values_kinds_and_uniqueness() {
        let variable =
            |id: &str, name: &str, kind: CanvasVariableKind, value: &str| CanvasVariable {
                id: id.into(),
                name: name.into(),
                kind,
                value: value.into(),
            };
        validate_variables(&[
            variable(
                "var-1",
                "color-primary",
                CanvasVariableKind::Color,
                "#112233",
            ),
            variable("var-2", "space-md", CanvasVariableKind::Space, "16px"),
            variable(
                "var-3",
                "font-body",
                CanvasVariableKind::Font,
                "Inter, sans-serif",
            ),
        ])
        .unwrap();

        assert!(valid_variable_name("color-primary"));
        assert!(valid_variable_name("brand2"));
        assert!(!valid_variable_name("Color-Primary"));
        assert!(!valid_variable_name("2brand"));
        assert!(!valid_variable_name("color--primary"));
        assert!(!valid_variable_name("color-primary-"));
        assert!(!valid_variable_name("color primary"));
        assert!(!valid_variable_name(""));

        let invalid = |kind, value: &str| {
            validate_variables(&[variable("var-1", "token", kind, value)]).unwrap_err()
        };
        assert!(invalid(CanvasVariableKind::Color, "notacolor()")
            .contains("hex, named or functional color"));
        assert!(
            invalid(CanvasVariableKind::Color, "#12345").contains("hex, named or functional color")
        );
        assert!(invalid(CanvasVariableKind::Color, "#112233; color: red").contains("invalid value"));
        assert!(invalid(CanvasVariableKind::Space, "16furlong").contains("non-negative length"));
        assert!(invalid(CanvasVariableKind::Space, "-4px").contains("non-negative length"));
        assert!(invalid(CanvasVariableKind::Space, "12vw").contains("invalid value"));
        assert!(invalid(CanvasVariableKind::Font, "   ").contains("1–200 characters"));

        let duplicate = validate_variables(&[
            variable(
                "var-1",
                "color-primary",
                CanvasVariableKind::Color,
                "#112233",
            ),
            variable(
                "var-2",
                "color-primary",
                CanvasVariableKind::Color,
                "#445566",
            ),
        ])
        .unwrap_err();
        assert!(duplicate.contains("Duplicate variable name"));
        let duplicate_id = validate_variables(&[
            variable(
                "var-1",
                "color-primary",
                CanvasVariableKind::Color,
                "#112233",
            ),
            variable(
                "var-1",
                "color-secondary",
                CanvasVariableKind::Color,
                "#445566",
            ),
        ])
        .unwrap_err();
        assert!(duplicate_id.contains("Duplicate variable ID"));

        let mut work = sample_work();
        work.variables.push(CanvasVariable {
            id: "var-bad".into(),
            name: "Bad Name".into(),
            kind: CanvasVariableKind::Color,
            value: "#fff".into(),
        });
        assert!(validate_work(&work).unwrap_err().contains("Variable name"));

        // Older documents without variables still load.
        let mut json = serde_json::to_value(sample_work()).unwrap();
        json.as_object_mut().unwrap().remove("variables");
        let decoded: CanvasWork = serde_json::from_value(json).unwrap();
        assert!(decoded.variables.is_empty());
    }

    #[test]
    fn folder_validation_rejects_self_parenting() {
        let folder = CanvasFolder {
            id: "folder-1".into(),
            title: "Designs".into(),
            folder_id: Some("folder-1".into()),
            archived_at: None,
            created_at: 1,
            updated_at: 2,
        };
        assert!(validate_folder(&folder)
            .unwrap_err()
            .contains("its own parent"));
    }
}
