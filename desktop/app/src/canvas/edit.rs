//! Layer edit operations for Design Canvas.
//!
//! A batch of edits applies atomically to a cloned frame: any failing
//! operation aborts the whole batch, naming the failing operation index. Each
//! successful batch bumps the frame revision, records a receipt keyed by
//! `mutationId` (so retries return the original result) and produces an
//! applied delta for live subscribers.

use std::collections::{BTreeMap, HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::canvas::html::import_html;
use crate::canvas::model::{
    valid_id, validate_frame, validate_id, validate_layer_tree, DesignFrame, DesignLayer,
    DesignLayerDuplicate, DesignLayerEditReceipt, DesignLayerTree, MAX_FRAME_STYLE_BYTES,
    MAX_LAYERS, MAX_SOURCE_BYTES,
};
use crate::canvas::sanitize::{
    allowed_svg_tag, canonical_svg_attribute_name, is_allowed_html_tag, parse_declarations,
    sanitize_declaration, sanitize_html_attributes, sanitize_inline_span_attributes,
    sanitize_inline_span_style_attr, sanitize_svg_attributes, text_flow_container,
    CUSTOM_PROPERTY_PREFIX,
};

pub const MAX_EDIT_OPERATIONS: usize = 100;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasEditLayersInput {
    pub work_id: String,
    pub page_id: String,
    pub frame_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expected_revision: Option<u64>,
    pub mutation_id: String,
    pub operations: Vec<DesignLayerEdit>,
}

/// One layer edit. Placement fields treat an omitted/`null` `parentId` as the
/// frame root; `beforeId` inserts before that sibling, else appends.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum DesignLayerEdit {
    SetText {
        layer_id: String,
        text: String,
    },
    SetStyles {
        layer_id: String,
        /// Property -> value; `null` or an empty value removes the property.
        styles: BTreeMap<String, Option<String>>,
    },
    SetFrameStyles {
        styles: BTreeMap<String, Option<String>>,
    },
    SetAttributes {
        layer_id: String,
        /// Attribute -> value; `null` removes the attribute.
        attributes: BTreeMap<String, Option<String>>,
    },
    InsertHtml {
        #[serde(default)]
        parent_id: Option<String>,
        #[serde(default)]
        before_id: Option<String>,
        html: String,
        #[serde(default)]
        css: Option<String>,
    },
    InsertLayers {
        #[serde(default)]
        parent_id: Option<String>,
        #[serde(default)]
        before_id: Option<String>,
        layers: DesignLayerTree,
    },
    Move {
        layer_id: String,
        #[serde(default)]
        parent_id: Option<String>,
        #[serde(default)]
        before_id: Option<String>,
    },
    Delete {
        layer_id: String,
    },
    Duplicate {
        layer_id: String,
        #[serde(default)]
        parent_id: Option<String>,
        #[serde(default)]
        before_id: Option<String>,
    },
    ReplaceHtml {
        layer_id: String,
        html: String,
        #[serde(default)]
        css: Option<String>,
    },
}

/// Applied change for subscribers. Style edits are full `set_attributes`
/// snapshots so applying a delta never needs to re-parse CSS.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum CanvasLayerDelta {
    SetText {
        layer_id: String,
        text: String,
    },
    SetAttributes {
        layer_id: String,
        attributes: BTreeMap<String, String>,
    },
    SetFrameStyle {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        style: Option<String>,
    },
    InsertLayers {
        #[serde(default)]
        parent_id: Option<String>,
        #[serde(default)]
        before_id: Option<String>,
        layers: DesignLayerTree,
    },
    Move {
        layer_id: String,
        #[serde(default)]
        parent_id: Option<String>,
        #[serde(default)]
        before_id: Option<String>,
    },
    Delete {
        layer_id: String,
    },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasEditOutcome {
    pub created_node_ids: Vec<String>,
    pub dropped: Vec<String>,
    pub duplicates: Vec<DesignLayerDuplicate>,
    pub delta: Vec<CanvasLayerDelta>,
    pub receipt: DesignLayerEditReceipt,
    pub revision: u64,
}

/// Stable fingerprint of a batch, used to reject a reused `mutationId` with
/// different edits. FNV-1a over the frame id and serialized operations.
pub fn input_fingerprint(input: &CanvasEditLayersInput) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    let mut feed = |bytes: &[u8]| {
        for byte in bytes {
            hash ^= u64::from(*byte);
            hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
        }
    };
    feed(input.frame_id.as_bytes());
    feed(&[0]);
    if let Ok(bytes) = serde_json::to_vec(&input.operations) {
        feed(&bytes);
    }
    format!("{hash:016x}")
}

pub fn op_name(operation: &DesignLayerEdit) -> &'static str {
    match operation {
        DesignLayerEdit::SetText { .. } => "set_text",
        DesignLayerEdit::SetStyles { .. } => "set_styles",
        DesignLayerEdit::SetFrameStyles { .. } => "set_frame_styles",
        DesignLayerEdit::SetAttributes { .. } => "set_attributes",
        DesignLayerEdit::InsertHtml { .. } => "insert_html",
        DesignLayerEdit::InsertLayers { .. } => "insert_layers",
        DesignLayerEdit::Move { .. } => "move",
        DesignLayerEdit::Delete { .. } => "delete",
        DesignLayerEdit::Duplicate { .. } => "duplicate",
        DesignLayerEdit::ReplaceHtml { .. } => "replace_html",
    }
}

/// Applies `input.operations` to `frame` atomically.
pub fn apply_layer_edits(
    frame: &mut DesignFrame,
    input: &CanvasEditLayersInput,
) -> Result<CanvasEditOutcome, String> {
    validate_id(&input.work_id, "Work ID")?;
    validate_id(&input.page_id, "Page ID")?;
    validate_id(&input.frame_id, "Frame ID")?;
    validate_id(&input.mutation_id, "Mutation ID")?;
    if input.frame_id != frame.id {
        return Err(format!(
            "Frame {} was requested but frame {} was loaded",
            input.frame_id, frame.id
        ));
    }
    if input.operations.is_empty() {
        return Err("Edit batch must contain at least one operation".into());
    }
    if input.operations.len() > MAX_EDIT_OPERATIONS {
        return Err(format!(
            "Edit batch holds at most {MAX_EDIT_OPERATIONS} operations (got {})",
            input.operations.len()
        ));
    }
    let fingerprint = input_fingerprint(input);
    if let Some(receipt) = &frame.last_layer_edit {
        if receipt.mutation_id == input.mutation_id {
            if receipt.fingerprint != fingerprint {
                return Err(format!(
                    "Mutation ID {} was already used with different edits",
                    input.mutation_id
                ));
            }
            return Ok(CanvasEditOutcome {
                created_node_ids: receipt.created_node_ids.clone(),
                dropped: receipt.dropped.clone().unwrap_or_default(),
                duplicates: receipt.duplicates.clone().unwrap_or_default(),
                delta: Vec::new(),
                receipt: receipt.clone(),
                revision: frame.revision,
            });
        }
    }
    if let Some(expected) = input.expected_revision {
        if expected != frame.revision {
            return Err(format!(
                "Revision conflict: expected {expected}, found {}",
                frame.revision
            ));
        }
    }

    let mut editor = Editor::new(frame.clone());
    for (index, operation) in input.operations.iter().enumerate() {
        editor.apply(operation).map_err(|error| {
            format!("Operation {} ({}): {error}", index + 1, op_name(operation))
        })?;
    }
    let mut working = editor.frame.clone();
    working.revision = frame.revision.saturating_add(1);
    working.last_layer_edit = None;
    validate_frame(&working)?;

    let receipt = DesignLayerEditReceipt {
        mutation_id: input.mutation_id.clone(),
        fingerprint,
        created_node_ids: editor.created.clone(),
        duplicates: (!editor.duplicates.is_empty()).then(|| editor.duplicates.clone()),
        dropped: (!editor.dropped.is_empty()).then(|| editor.dropped.clone()),
    };
    working.last_layer_edit = Some(receipt.clone());
    let outcome = CanvasEditOutcome {
        created_node_ids: editor.created,
        dropped: editor.dropped,
        duplicates: editor.duplicates,
        delta: editor.delta,
        receipt,
        revision: working.revision,
    };
    *frame = working;
    Ok(outcome)
}

struct Editor {
    frame: DesignFrame,
    used_ids: HashSet<String>,
    next_layer_number: u64,
    created: Vec<String>,
    dropped: Vec<String>,
    duplicates: Vec<DesignLayerDuplicate>,
    delta: Vec<CanvasLayerDelta>,
}

impl Editor {
    fn new(frame: DesignFrame) -> Self {
        let mut used_ids = HashSet::new();
        let mut highest = 0u64;
        for node in &frame.layers.nodes {
            used_ids.insert(node.id().to_string());
            if let Some(number) = node
                .id()
                .strip_prefix('l')
                .and_then(|rest| rest.parse::<u64>().ok())
            {
                highest = highest.max(number);
            }
        }
        Self {
            frame,
            used_ids,
            next_layer_number: highest + 1,
            created: Vec::new(),
            dropped: Vec::new(),
            duplicates: Vec::new(),
            delta: Vec::new(),
        }
    }

    fn allocate_id(&mut self) -> String {
        loop {
            let id = format!("l{}", self.next_layer_number);
            self.next_layer_number += 1;
            if self.used_ids.insert(id.clone()) {
                return id;
            }
        }
    }

    fn index_of(&self, layer_id: &str) -> Result<usize, String> {
        self.frame
            .layers
            .nodes
            .iter()
            .position(|node| node.id() == layer_id)
            .ok_or_else(|| format!("Layer {layer_id} not found"))
    }

    fn node(&self, layer_id: &str) -> Result<&DesignLayer, String> {
        Ok(&self.frame.layers.nodes[self.index_of(layer_id)?])
    }

    fn parents(&self) -> HashMap<String, Option<String>> {
        let mut parents = HashMap::new();
        for root in &self.frame.layers.roots {
            parents.insert(root.clone(), None);
        }
        for node in &self.frame.layers.nodes {
            if let DesignLayer::Element { id, children, .. } = node {
                for child in children {
                    parents.insert(child.clone(), Some(id.clone()));
                }
            }
        }
        parents
    }

    fn subtree_ids(&self, root: &str) -> Result<HashSet<String>, String> {
        self.index_of(root)?;
        let mut seen = HashSet::new();
        let mut stack = vec![root.to_string()];
        while let Some(id) = stack.pop() {
            if !seen.insert(id.clone()) {
                continue;
            }
            if let Some(DesignLayer::Element { children, .. }) =
                self.frame.layers.nodes.iter().find(|node| node.id() == id)
            {
                stack.extend(children.iter().cloned());
            }
        }
        Ok(seen)
    }

    fn ensure_element(&self, layer_id: &str) -> Result<&DesignLayer, String> {
        let node = self.node(layer_id)?;
        match node {
            DesignLayer::Element { .. } => Ok(node),
            DesignLayer::Text { .. } => Err(format!(
                "Layer {layer_id} is a text layer and has no attributes"
            )),
        }
    }

    /// Whether `layer_id` is an inline `<span>` inside a text block: its parent
    /// lays its children out as text flow, so the span is a styled text range
    /// and may carry typography only (no class, background, padding or layout).
    fn is_inline_span(&self, layer_id: &str) -> bool {
        let Ok(DesignLayer::Element { tag, .. }) = self.node(layer_id) else {
            return false;
        };
        if !tag.eq_ignore_ascii_case("span") {
            return false;
        }
        let parents = self.parents();
        let Some(Some(parent_id)) = parents.get(layer_id) else {
            return false;
        };
        let Ok(DesignLayer::Element {
            tag: parent_tag,
            attributes,
            ..
        }) = self.node(parent_id)
        else {
            return false;
        };
        text_flow_container(
            &parent_tag.to_ascii_lowercase(),
            attributes.get("style").map(String::as_str),
        )
    }

    /// Whether the layer new children are inserted into lays out as text flow.
    fn parent_is_text_flow(&self, parent_id: Option<&str>) -> bool {
        let Some(parent_id) = parent_id else {
            return false;
        };
        match self.node(parent_id) {
            Ok(DesignLayer::Element {
                tag, attributes, ..
            }) => text_flow_container(
                &tag.to_ascii_lowercase(),
                attributes.get("style").map(String::as_str),
            ),
            _ => false,
        }
    }

    fn detach_layer(&mut self, layer_id: &str) -> Result<(), String> {
        let parents = self.parents();
        match parents.get(layer_id).cloned().flatten() {
            Some(parent_id) => {
                if let Some(DesignLayer::Element { children, .. }) = self
                    .frame
                    .layers
                    .nodes
                    .iter_mut()
                    .find(|node| node.id() == parent_id)
                {
                    children.retain(|child| child != layer_id);
                }
            }
            None => {
                self.frame.layers.roots.retain(|root| root != layer_id);
            }
        }
        Ok(())
    }

    fn remove_layer(&mut self, layer_id: &str) -> Result<(), String> {
        let subtree = self.subtree_ids(layer_id)?;
        self.detach_layer(layer_id)?;
        self.frame
            .layers
            .nodes
            .retain(|node| !subtree.contains(node.id()));
        for id in &subtree {
            self.used_ids.remove(id);
        }
        Ok(())
    }

    fn insert_nodes(
        &mut self,
        parent_id: Option<&str>,
        before_id: Option<&str>,
        nodes: Vec<DesignLayer>,
        roots: Vec<String>,
    ) -> Result<(), String> {
        if let Some(before) = before_id {
            if roots.iter().any(|root| root == before) {
                return Err(format!("Layer {before} cannot be inserted before itself"));
            }
        }
        if let Some(parent) = parent_id {
            let parent_node = self
                .frame
                .layers
                .nodes
                .iter()
                .find(|node| node.id() == parent)
                .ok_or_else(|| format!("Parent layer {parent} not found"))?;
            if !matches!(parent_node, DesignLayer::Element { .. }) {
                return Err(format!("Parent layer {parent} is not an element"));
            }
        }
        let siblings: Vec<String> = match parent_id {
            Some(parent) => match self
                .frame
                .layers
                .nodes
                .iter()
                .find(|node| node.id() == parent)
            {
                Some(DesignLayer::Element { children, .. }) => children.clone(),
                _ => Vec::new(),
            },
            None => self.frame.layers.roots.clone(),
        };
        let position = match before_id {
            Some(before) => siblings
                .iter()
                .position(|sibling| sibling == before)
                .ok_or_else(|| match parent_id {
                    Some(parent) => {
                        format!("Layer {before} is not a child of layer {parent}")
                    }
                    None => format!("Layer {before} is not a root layer"),
                })?,
            None => siblings.len(),
        };
        if self.frame.layers.nodes.len() + nodes.len() > MAX_LAYERS {
            return Err(format!(
                "A frame holds at most {MAX_LAYERS} layers (would have {})",
                self.frame.layers.nodes.len() + nodes.len()
            ));
        }
        self.frame.layers.nodes.extend(nodes);
        match parent_id {
            Some(parent) => {
                if let Some(DesignLayer::Element { children, .. }) = self
                    .frame
                    .layers
                    .nodes
                    .iter_mut()
                    .find(|node| node.id() == parent)
                {
                    for (offset, root) in roots.into_iter().enumerate() {
                        children.insert(position + offset, root);
                    }
                }
            }
            None => {
                for (offset, root) in roots.into_iter().enumerate() {
                    self.frame.layers.roots.insert(position + offset, root);
                }
            }
        }
        Ok(())
    }

    fn insert_imported(
        &mut self,
        parent_id: Option<&str>,
        before_id: Option<&str>,
        mut imported: DesignLayerTree,
    ) -> Result<DesignLayerTree, String> {
        validate_layer_tree(&imported)?;
        if imported.nodes.is_empty() || imported.roots.is_empty() {
            return Err("No layers were produced".into());
        }
        let parent_text_flow = self.parent_is_text_flow(parent_id);
        let mut dropped = Vec::new();
        restrict_inline_spans(&mut imported, parent_text_flow, &mut dropped);
        self.dropped.extend(dropped);
        let mut id_map: HashMap<String, String> = HashMap::new();
        for node in &imported.nodes {
            id_map.insert(node.id().to_string(), self.allocate_id());
        }
        let nodes: Vec<DesignLayer> = imported
            .nodes
            .iter()
            .map(|node| match node {
                DesignLayer::Text { id, text } => DesignLayer::Text {
                    id: id_map[id].clone(),
                    text: text.clone(),
                },
                DesignLayer::Element {
                    id,
                    tag,
                    attributes,
                    children,
                } => DesignLayer::Element {
                    id: id_map[id].clone(),
                    tag: tag.clone(),
                    attributes: attributes.clone(),
                    children: children.iter().map(|child| id_map[child].clone()).collect(),
                },
            })
            .collect();
        let roots: Vec<String> = imported
            .roots
            .iter()
            .map(|root| id_map[root].clone())
            .collect();
        let inserted = DesignLayerTree {
            roots: roots.clone(),
            nodes: nodes.clone(),
        };
        let created: Vec<String> = imported
            .nodes
            .iter()
            .map(|node| id_map[node.id()].clone())
            .collect();
        self.insert_nodes(parent_id, before_id, nodes, roots)?;
        self.created.extend(created);
        self.delta.push(CanvasLayerDelta::InsertLayers {
            parent_id: parent_id.map(str::to_string),
            before_id: before_id.map(str::to_string),
            layers: inserted.clone(),
        });
        Ok(inserted)
    }

    /// Inserts a pre-built layer tree (clipboard paste, rich-text runs, undo
    /// re-inserts). Client-provided ids are kept when they are valid and not
    /// already used, so callers (and undo stacks) can address the inserted
    /// layers by the ids they sent; colliding or invalid ids get fresh ones.
    fn insert_layers_preserving_ids(
        &mut self,
        parent_id: Option<&str>,
        before_id: Option<&str>,
        mut imported: DesignLayerTree,
    ) -> Result<DesignLayerTree, String> {
        validate_layer_tree(&imported)?;
        if imported.nodes.is_empty() || imported.roots.is_empty() {
            return Err("No layers were produced".into());
        }
        let parent_text_flow = self.parent_is_text_flow(parent_id);
        let mut dropped = Vec::new();
        restrict_inline_spans(&mut imported, parent_text_flow, &mut dropped);
        self.dropped.extend(dropped);
        let mut id_map: HashMap<String, String> = HashMap::new();
        for node in &imported.nodes {
            let old = node.id();
            let next = if valid_id(old) && !self.used_ids.contains(old) {
                self.used_ids.insert(old.to_string());
                old.to_string()
            } else {
                self.allocate_id()
            };
            id_map.insert(old.to_string(), next);
        }
        let nodes: Vec<DesignLayer> = imported
            .nodes
            .iter()
            .map(|node| match node {
                DesignLayer::Text { id, text } => DesignLayer::Text {
                    id: id_map[id].clone(),
                    text: text.clone(),
                },
                DesignLayer::Element {
                    id,
                    tag,
                    attributes,
                    children,
                } => DesignLayer::Element {
                    id: id_map[id].clone(),
                    tag: tag.clone(),
                    attributes: attributes.clone(),
                    children: children.iter().map(|child| id_map[child].clone()).collect(),
                },
            })
            .collect();
        let roots: Vec<String> = imported
            .roots
            .iter()
            .map(|root| id_map[root].clone())
            .collect();
        let inserted = DesignLayerTree {
            roots: roots.clone(),
            nodes: nodes.clone(),
        };
        let created: Vec<String> = imported
            .nodes
            .iter()
            .map(|node| id_map[node.id()].clone())
            .collect();
        self.insert_nodes(parent_id, before_id, nodes, roots)?;
        self.created.extend(created);
        self.delta.push(CanvasLayerDelta::InsertLayers {
            parent_id: parent_id.map(str::to_string),
            before_id: before_id.map(str::to_string),
            layers: inserted.clone(),
        });
        Ok(inserted)
    }

    fn apply(&mut self, operation: &DesignLayerEdit) -> Result<(), String> {
        match operation {
            DesignLayerEdit::SetText { layer_id, text } => {
                if text.len() > MAX_SOURCE_BYTES {
                    return Err(format!("Text exceeds {MAX_SOURCE_BYTES} bytes"));
                }
                let index = self.index_of(layer_id)?;
                match &mut self.frame.layers.nodes[index] {
                    DesignLayer::Text { text: slot, .. } => *slot = text.clone(),
                    DesignLayer::Element { .. } => {
                        return Err(format!(
                            "Layer {layer_id} is an element; use set_text on a text layer"
                        ))
                    }
                }
                self.delta.push(CanvasLayerDelta::SetText {
                    layer_id: layer_id.clone(),
                    text: text.clone(),
                });
                Ok(())
            }
            DesignLayerEdit::SetStyles { layer_id, styles } => {
                self.ensure_element(layer_id)?;
                let existing = self
                    .node(layer_id)?
                    .element()
                    .and_then(|(_, attributes, _)| attributes.get("style"))
                    .cloned()
                    .unwrap_or_default();
                let mut style = merge_declarations(&existing, styles)?;
                if self.is_inline_span(layer_id) {
                    let (restricted, dropped) = sanitize_inline_span_style_attr(&style);
                    for entry in dropped {
                        self.dropped.push(format!("style on <span>: {entry}"));
                    }
                    style = restricted;
                }
                let index = self.index_of(layer_id)?;
                if let DesignLayer::Element { attributes, .. } = &mut self.frame.layers.nodes[index]
                {
                    if style.is_empty() {
                        attributes.remove("style");
                    } else {
                        attributes.insert("style".into(), style);
                    }
                }
                let attributes = self
                    .node(layer_id)?
                    .element()
                    .map(|(_, attributes, _)| attributes.clone())
                    .unwrap_or_default();
                self.delta.push(CanvasLayerDelta::SetAttributes {
                    layer_id: layer_id.clone(),
                    attributes,
                });
                Ok(())
            }
            DesignLayerEdit::SetFrameStyles { styles } => {
                let existing = self.frame.style.clone().unwrap_or_default();
                let style = merge_declarations(&existing, styles)?;
                self.frame.style = (!style.is_empty()).then_some(style);
                self.delta.push(CanvasLayerDelta::SetFrameStyle {
                    style: self.frame.style.clone(),
                });
                Ok(())
            }
            DesignLayerEdit::SetAttributes {
                layer_id,
                attributes,
            } => {
                let node = self.ensure_element(layer_id)?;
                let tag = node.element().map(|(tag, _, _)| tag.to_string()).unwrap();
                let lower = tag.to_ascii_lowercase();
                let is_svg = allowed_svg_tag(&lower).is_some() && !is_allowed_html_tag(&lower);
                let mut entries: Vec<(String, String)> = node
                    .element()
                    .map(|(_, attributes, _)| {
                        attributes
                            .iter()
                            .map(|(name, value)| (name.clone(), value.clone()))
                            .collect()
                    })
                    .unwrap_or_default();
                for (raw_name, raw_value) in attributes {
                    let target = if is_svg {
                        canonical_svg_attribute_name(raw_name)
                    } else {
                        raw_name.to_ascii_lowercase()
                    };
                    entries.retain(|(name, _)| {
                        if is_svg {
                            name != &target && !name.eq_ignore_ascii_case(&target)
                        } else {
                            name != &target
                        }
                    });
                    if let Some(value) = raw_value {
                        entries.push((target, value.clone()));
                    }
                }
                let outcome = if is_svg {
                    sanitize_svg_attributes(&tag, &entries)
                } else if self.is_inline_span(layer_id) {
                    sanitize_inline_span_attributes(&entries)
                } else {
                    sanitize_html_attributes(&lower, &entries)
                };
                self.dropped.extend(outcome.dropped);
                let index = self.index_of(layer_id)?;
                if let DesignLayer::Element { attributes, .. } = &mut self.frame.layers.nodes[index]
                {
                    *attributes = outcome.attributes.clone();
                }
                self.delta.push(CanvasLayerDelta::SetAttributes {
                    layer_id: layer_id.clone(),
                    attributes: outcome.attributes,
                });
                Ok(())
            }
            DesignLayerEdit::InsertHtml {
                parent_id,
                before_id,
                html,
                css,
            } => {
                let imported = import_html(html, css.as_deref())?;
                self.dropped.extend(imported.dropped);
                self.insert_imported(parent_id.as_deref(), before_id.as_deref(), imported.layers)?;
                Ok(())
            }
            DesignLayerEdit::InsertLayers {
                parent_id,
                before_id,
                layers,
            } => {
                self.insert_layers_preserving_ids(
                    parent_id.as_deref(),
                    before_id.as_deref(),
                    layers.clone(),
                )?;
                Ok(())
            }
            DesignLayerEdit::Move {
                layer_id,
                parent_id,
                before_id,
            } => {
                let subtree = self.subtree_ids(layer_id)?;
                if let Some(parent) = parent_id {
                    if subtree.contains(parent) {
                        return Err(format!(
                            "Cannot move layer {layer_id} into itself or its own subtree"
                        ));
                    }
                    let parent_node = self.node(parent)?;
                    if !matches!(parent_node, DesignLayer::Element { .. }) {
                        return Err(format!("Parent layer {parent} is not an element"));
                    }
                }
                if let Some(before) = before_id {
                    if subtree.contains(before) {
                        return Err(format!(
                            "Cannot insert layer {layer_id} before itself or its own subtree"
                        ));
                    }
                    if Some(before.as_str()) == parent_id.as_deref() {
                        return Err("A layer cannot be placed before its own parent".into());
                    }
                }
                self.detach_layer(layer_id)?;
                self.insert_nodes(
                    parent_id.as_deref(),
                    before_id.as_deref(),
                    Vec::new(),
                    vec![layer_id.clone()],
                )?;
                self.delta.push(CanvasLayerDelta::Move {
                    layer_id: layer_id.clone(),
                    parent_id: parent_id.clone(),
                    before_id: before_id.clone(),
                });
                Ok(())
            }
            DesignLayerEdit::Delete { layer_id } => {
                self.remove_layer(layer_id)?;
                self.delta.push(CanvasLayerDelta::Delete {
                    layer_id: layer_id.clone(),
                });
                Ok(())
            }
            DesignLayerEdit::Duplicate {
                layer_id,
                parent_id,
                before_id,
            } => {
                let subtree = self.subtree_ids(layer_id)?;
                if let Some(parent) = parent_id {
                    if subtree.contains(parent) {
                        return Err(format!(
                            "Cannot duplicate layer {layer_id} into itself or its own subtree"
                        ));
                    }
                }
                let order = self.collect_subtree_order(layer_id);
                let mut id_map: BTreeMap<String, String> = BTreeMap::new();
                for old in &order {
                    id_map.insert(old.clone(), self.allocate_id());
                }
                let mut nodes = Vec::with_capacity(order.len());
                for old in &order {
                    let node = self.node(old)?;
                    let cloned = match node {
                        DesignLayer::Text { text, .. } => DesignLayer::Text {
                            id: id_map[old].clone(),
                            text: text.clone(),
                        },
                        DesignLayer::Element {
                            tag,
                            attributes,
                            children,
                            ..
                        } => DesignLayer::Element {
                            id: id_map[old].clone(),
                            tag: tag.clone(),
                            attributes: attributes
                                .iter()
                                .map(|(name, value)| {
                                    (name.clone(), rewrite_scoped_ids(value, &id_map))
                                })
                                .collect(),
                            children: children.iter().map(|child| id_map[child].clone()).collect(),
                        },
                    };
                    nodes.push(cloned);
                }
                let new_root = id_map[layer_id].clone();
                let tree = DesignLayerTree {
                    roots: vec![new_root.clone()],
                    nodes: nodes.clone(),
                };
                let created: Vec<String> = order.iter().map(|old| id_map[old].clone()).collect();
                self.insert_nodes(
                    parent_id.as_deref(),
                    before_id.as_deref(),
                    nodes,
                    vec![new_root.clone()],
                )?;
                self.created.extend(created);
                self.duplicates.push(DesignLayerDuplicate {
                    source_id: layer_id.clone(),
                    new_id: new_root.clone(),
                    id_map,
                });
                self.delta.push(CanvasLayerDelta::InsertLayers {
                    parent_id: parent_id.clone(),
                    before_id: before_id.clone(),
                    layers: tree,
                });
                Ok(())
            }
            DesignLayerEdit::ReplaceHtml {
                layer_id,
                html,
                css,
            } => {
                self.index_of(layer_id)?;
                let parents = self.parents();
                let parent_id = parents.get(layer_id).cloned().flatten();
                let siblings: Vec<String> = match &parent_id {
                    Some(parent) => match self.node(parent)? {
                        DesignLayer::Element { children, .. } => children.clone(),
                        DesignLayer::Text { .. } => Vec::new(),
                    },
                    None => self.frame.layers.roots.clone(),
                };
                let position = siblings
                    .iter()
                    .position(|sibling| sibling == layer_id)
                    .unwrap_or(siblings.len());
                let after = siblings.get(position + 1).cloned();
                self.remove_layer(layer_id)?;
                self.delta.push(CanvasLayerDelta::Delete {
                    layer_id: layer_id.clone(),
                });
                let imported = import_html(html, css.as_deref())?;
                self.dropped.extend(imported.dropped);
                self.insert_imported(parent_id.as_deref(), after.as_deref(), imported.layers)?;
                Ok(())
            }
        }
    }

    fn collect_subtree_order(&self, root: &str) -> Vec<String> {
        let mut order = Vec::new();
        let mut stack = vec![root.to_string()];
        while let Some(id) = stack.pop() {
            order.push(id.clone());
            if let Some(DesignLayer::Element { children, .. }) =
                self.frame.layers.nodes.iter().find(|node| node.id() == id)
            {
                for child in children.iter().rev() {
                    stack.push(child.clone());
                }
            }
        }
        order
    }
}

/// Restricts spans that end up inline inside a text block: only a typography
/// style is kept, everything else is dropped and reported. `parent_text_flow`
/// says whether the insertion parent lays its children out as text flow.
fn restrict_inline_spans(
    tree: &mut DesignLayerTree,
    parent_text_flow: bool,
    dropped: &mut Vec<String>,
) {
    let mut index: HashMap<String, usize> = HashMap::with_capacity(tree.nodes.len());
    for (position, node) in tree.nodes.iter().enumerate() {
        index.insert(node.id().to_string(), position);
    }
    let mut stack: Vec<(String, bool)> = tree
        .roots
        .iter()
        .map(|id| (id.clone(), parent_text_flow))
        .collect();
    while let Some((id, text_flow)) = stack.pop() {
        let Some(&position) = index.get(&id) else {
            continue;
        };
        let (tag, mut attributes, children) = match &tree.nodes[position] {
            DesignLayer::Element {
                tag,
                attributes,
                children,
                ..
            } => (tag.clone(), attributes.clone(), children.clone()),
            DesignLayer::Text { .. } => continue,
        };
        if tag.eq_ignore_ascii_case("span") && text_flow {
            let pairs: Vec<(String, String)> = attributes
                .iter()
                .map(|(name, value)| (name.clone(), value.clone()))
                .collect();
            let outcome = sanitize_inline_span_attributes(&pairs);
            dropped.extend(outcome.dropped);
            attributes = outcome.attributes;
        }
        let next_text_flow = text_flow_container(
            &tag.to_ascii_lowercase(),
            attributes.get("style").map(String::as_str),
        );
        if let DesignLayer::Element {
            attributes: slot, ..
        } = &mut tree.nodes[position]
        {
            *slot = attributes;
        }
        for child in children {
            stack.push((child, next_text_flow));
        }
    }
}

fn canonical_property(raw: &str) -> String {
    let property = raw.trim().to_ascii_lowercase();
    if let Some(rest) = property.strip_prefix("--") {
        if property.starts_with(CUSTOM_PROPERTY_PREFIX) {
            property
        } else {
            format!("{CUSTOM_PROPERTY_PREFIX}{rest}")
        }
    } else {
        property
    }
}

fn merge_declarations(
    existing: &str,
    changes: &BTreeMap<String, Option<String>>,
) -> Result<String, String> {
    let mut entries: Vec<(String, String)> = parse_declarations(existing)
        .into_iter()
        .map(|(property, value, _)| (property, value))
        .collect();
    for (raw_property, raw_value) in changes {
        let property = canonical_property(raw_property);
        let remove = raw_value
            .as_deref()
            .map(|value| value.trim().is_empty())
            .unwrap_or(true);
        if remove {
            entries.retain(|(name, _)| name != &property);
            continue;
        }
        let value = raw_value.as_deref().unwrap_or_default();
        let declaration = sanitize_declaration(&property, value, false)
            .map_err(|reason| format!("style {property:?} rejected ({reason})"))?;
        if let Some(existing) = entries
            .iter_mut()
            .find(|(name, _)| name == &declaration.property)
        {
            existing.1 = declaration.value;
        } else {
            entries.push((declaration.property, declaration.value));
        }
    }
    let style = entries
        .iter()
        .map(|(property, value)| format!("{property}: {value}"))
        .collect::<Vec<_>>()
        .join("; ");
    if style.len() > MAX_FRAME_STYLE_BYTES {
        return Err(format!(
            "Style exceeds {MAX_FRAME_STYLE_BYTES} bytes ({})",
            style.len()
        ));
    }
    Ok(style)
}

/// Rewrites scoped SVG ids (`vc.<layerId>.<id>`) for duplicated subtrees.
fn rewrite_scoped_ids(value: &str, id_map: &BTreeMap<String, String>) -> String {
    let mut output = value.to_string();
    for (old, new) in id_map {
        let needle = format!("vc.{old}.");
        if output.contains(&needle) {
            output = output.replace(&needle, &format!("vc.{new}."));
        }
    }
    output
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::canvas::model::{DesignFrame, DesignLayerTree};

    fn frame_with_html(html: &str) -> DesignFrame {
        let outcome = import_html(html, None).unwrap();
        DesignFrame {
            id: "f1".into(),
            title: "Frame".into(),
            x: 0.0,
            y: 0.0,
            width: 320,
            height: 200,
            revision: 1,
            style: None,
            layers: outcome.layers,
            last_layer_edit: None,
            hidden: None,
            locked: None,
        }
    }

    fn input(operations: Vec<DesignLayerEdit>) -> CanvasEditLayersInput {
        CanvasEditLayersInput {
            work_id: "w1".into(),
            page_id: "p1".into(),
            frame_id: "f1".into(),
            expected_revision: None,
            mutation_id: "m1".into(),
            operations,
        }
    }

    fn layer<'a>(frame: &'a DesignFrame, id: &str) -> &'a DesignLayer {
        frame
            .layers
            .nodes
            .iter()
            .find(|node| node.id() == id)
            .unwrap()
    }

    fn element<'a>(
        frame: &'a DesignFrame,
        id: &str,
    ) -> (&'a str, &'a BTreeMap<String, String>, &'a [String]) {
        layer(frame, id).element().unwrap()
    }

    #[test]
    fn set_text_and_set_styles_update_the_frame_and_emit_deltas() {
        let mut frame = frame_with_html(r#"<div class="card"><p>Hello</p></div>"#);
        let outcome = apply_layer_edits(
            &mut frame,
            &input(vec![
                DesignLayerEdit::SetText {
                    layer_id: "l3".into(),
                    text: "Updated".into(),
                },
                DesignLayerEdit::SetStyles {
                    layer_id: "l1".into(),
                    styles: BTreeMap::from([
                        ("padding".into(), Some("24px".into())),
                        ("--brand".into(), Some("#ff0000".into())),
                        ("background-color".into(), Some("#ffffff".into())),
                    ]),
                },
            ]),
        )
        .unwrap();
        assert_eq!(frame.revision, 2);
        assert_eq!(
            layer(&frame, "l3"),
            &DesignLayer::Text {
                id: "l3".into(),
                text: "Updated".into()
            }
        );
        let (_, attrs, _) = element(&frame, "l1");
        assert_eq!(
            attrs.get("style").unwrap(),
            "--vc-brand: #ff0000; background-color: #ffffff; padding: 24px"
        );
        assert_eq!(outcome.created_node_ids, Vec::<String>::new());
        assert_eq!(outcome.delta.len(), 2);
        assert!(matches!(
            &outcome.delta[0],
            CanvasLayerDelta::SetText { layer_id, text } if layer_id == "l3" && text == "Updated"
        ));
        assert!(matches!(
            &outcome.delta[1],
            CanvasLayerDelta::SetAttributes { layer_id, attributes }
                if layer_id == "l1" && attributes.contains_key("style")
        ));
        assert_eq!(frame.last_layer_edit.as_ref().unwrap().mutation_id, "m1");

        // Removing a style property and clearing text are both allowed.
        let mut second = input(vec![
            DesignLayerEdit::SetStyles {
                layer_id: "l1".into(),
                styles: BTreeMap::from([("padding".into(), None)]),
            },
            DesignLayerEdit::SetText {
                layer_id: "l3".into(),
                text: String::new(),
            },
        ]);
        second.mutation_id = "m2".into();
        apply_layer_edits(&mut frame, &second).unwrap();
        let (_, attrs, _) = element(&frame, "l1");
        assert_eq!(
            attrs.get("style").unwrap(),
            "--vc-brand: #ff0000; background-color: #ffffff"
        );
    }

    #[test]
    fn frame_styles_merge_and_reject_unsafe_values() {
        let mut frame = frame_with_html("<div>Hi</div>");
        let outcome = apply_layer_edits(
            &mut frame,
            &input(vec![DesignLayerEdit::SetFrameStyles {
                styles: BTreeMap::from([
                    ("background-color".into(), Some("#101010".into())),
                    ("color".into(), Some("#eeeeee".into())),
                ]),
            }]),
        )
        .unwrap();
        assert_eq!(
            frame.style.as_deref(),
            Some("background-color: #101010; color: #eeeeee")
        );
        assert_eq!(
            outcome.delta,
            vec![CanvasLayerDelta::SetFrameStyle {
                style: Some("background-color: #101010; color: #eeeeee".into())
            }]
        );

        let mut bad = input(vec![DesignLayerEdit::SetFrameStyles {
            styles: BTreeMap::from([("position".into(), Some("fixed".into()))]),
        }]);
        bad.mutation_id = "m-bad".into();
        let error = apply_layer_edits(&mut frame, &bad).unwrap_err();
        assert!(error.contains("position"), "{error}");
        assert_eq!(frame.revision, 2);
    }

    #[test]
    fn attributes_are_sanitized_and_report_dropped_entries() {
        let mut frame = frame_with_html(r#"<a href="https://example.com">Link</a>"#);
        let outcome = apply_layer_edits(
            &mut frame,
            &input(vec![DesignLayerEdit::SetAttributes {
                layer_id: "l1".into(),
                attributes: BTreeMap::from([
                    ("href".into(), Some("vg-asset:hero".into())),
                    ("title".into(), Some("Hero".into())),
                    ("onclick".into(), Some("steal()".into())),
                ]),
            }]),
        )
        .unwrap();
        let (_, attrs, _) = element(&frame, "l1");
        assert_eq!(attrs.get("href").unwrap(), "vg-asset:hero");
        assert_eq!(attrs.get("title").unwrap(), "Hero");
        assert!(!attrs.contains_key("onclick"));
        assert!(outcome
            .dropped
            .iter()
            .any(|entry| entry.contains("onclick")));

        let mut remove = input(vec![DesignLayerEdit::SetAttributes {
            layer_id: "l1".into(),
            attributes: BTreeMap::from([("title".into(), None)]),
        }]);
        remove.mutation_id = "m2".into();
        apply_layer_edits(&mut frame, &remove).unwrap();
        assert!(!element(&frame, "l1").1.contains_key("title"));
    }

    #[test]
    fn insert_html_assigns_fresh_ids_and_inserts_at_position() {
        let mut frame = frame_with_html(r#"<div><p>One</p><p>Two</p></div>"#);
        // l1 div, l2 p, l3 text One, l4 p, l5 text Two
        let outcome = apply_layer_edits(
            &mut frame,
            &input(vec![DesignLayerEdit::InsertHtml {
                parent_id: Some("l1".into()),
                before_id: Some("l4".into()),
                html: r#"<div class="badge">New</div>"#.into(),
                css: Some(".badge { color: #ff0000 }".into()),
            }]),
        )
        .unwrap();
        let (_, _, children) = element(&frame, "l1");
        assert_eq!(children.len(), 3);
        let inserted_id = children[1].clone();
        assert_eq!(inserted_id, "l6");
        let (tag, attrs, inserted_children) = element(&frame, "l6");
        assert_eq!(tag, "div");
        assert_eq!(attrs.get("class").unwrap(), "badge");
        assert_eq!(attrs.get("style").unwrap(), "color: #ff0000");
        assert_eq!(inserted_children, &["l7".to_string()]);
        assert_eq!(
            layer(&frame, "l7"),
            &DesignLayer::Text {
                id: "l7".into(),
                text: "New".into()
            }
        );
        assert_eq!(outcome.created_node_ids, vec!["l6", "l7"]);
        assert!(matches!(
            &outcome.delta[0],
            CanvasLayerDelta::InsertLayers { parent_id: Some(parent), before_id: Some(before), layers }
                if parent == "l1" && before == "l4" && layers.roots == vec!["l6".to_string()]
        ));
    }

    #[test]
    fn move_delete_and_duplicate_maintain_a_valid_tree() {
        let mut frame = frame_with_html(r#"<div><p>One</p><p>Two</p></div>"#);
        let outcome = apply_layer_edits(
            &mut frame,
            &input(vec![
                DesignLayerEdit::Move {
                    layer_id: "l4".into(),
                    parent_id: None,
                    before_id: Some("l1".into()),
                },
                DesignLayerEdit::Duplicate {
                    layer_id: "l2".into(),
                    parent_id: None,
                    before_id: None,
                },
            ]),
        )
        .unwrap();
        assert_eq!(frame.layers.roots, vec!["l4", "l1", "l6"]);
        assert_eq!(element(&frame, "l4").1.get("style"), None);
        let duplicate = &outcome.duplicates[0];
        assert_eq!(duplicate.source_id, "l2");
        assert_eq!(duplicate.new_id, "l6");
        assert_eq!(duplicate.id_map.get("l2").unwrap(), "l6");
        assert_eq!(duplicate.id_map.get("l3").unwrap(), "l7");
        assert_eq!(
            layer(&frame, "l7"),
            &DesignLayer::Text {
                id: "l7".into(),
                text: "One".into()
            }
        );

        let mut delete = input(vec![DesignLayerEdit::Delete {
            layer_id: "l1".into(),
        }]);
        delete.mutation_id = "m2".into();
        let outcome = apply_layer_edits(&mut frame, &delete).unwrap();
        assert!(outcome.delta.iter().any(
            |delta| matches!(delta, CanvasLayerDelta::Delete { layer_id } if layer_id == "l1")
        ));
        assert!(frame
            .layers
            .nodes
            .iter()
            .all(|node| node.id() != "l1" && node.id() != "l2"));
        validate_layer_tree(&frame.layers).unwrap();
    }

    #[test]
    fn duplicate_rewrites_scoped_svg_references() {
        let mut frame = frame_with_html(
            r##"<svg viewBox="0 0 10 10"><defs><linearGradient id="g"><stop offset="0"/></linearGradient></defs><path d="M0 0L10 10Z" fill="url(#g)"/></svg>"##,
        );
        let gradient_id = frame
            .layers
            .nodes
            .iter()
            .find(|node| {
                node.element()
                    .is_some_and(|(tag, _, _)| tag == "linearGradient")
            })
            .unwrap()
            .id()
            .to_string();
        let outcome = apply_layer_edits(
            &mut frame,
            &input(vec![DesignLayerEdit::Duplicate {
                layer_id: "l1".into(),
                parent_id: None,
                before_id: None,
            }]),
        )
        .unwrap();
        let duplicate = &outcome.duplicates[0];
        let new_gradient_id = duplicate.id_map.get(&gradient_id).unwrap();
        let cloned_gradient = layer(&frame, new_gradient_id);
        let cloned_id_attr = cloned_gradient.element().unwrap().1.get("id").unwrap();
        assert_eq!(cloned_id_attr, &format!("vc.{new_gradient_id}.g"));
        let new_path = layer(&frame, duplicate.id_map.get("l5").unwrap());
        let fill = new_path.element().unwrap().1.get("fill").unwrap();
        assert_eq!(fill, &format!("url(#vc.{new_gradient_id}.g)"));
    }

    #[test]
    fn replace_html_swaps_the_subtree_in_place() {
        let mut frame = frame_with_html(r#"<div><p>One</p><p>Two</p></div>"#);
        let outcome = apply_layer_edits(
            &mut frame,
            &input(vec![DesignLayerEdit::ReplaceHtml {
                layer_id: "l2".into(),
                html: "<h2>Replaced</h2>".into(),
                css: None,
            }]),
        )
        .unwrap();
        let (_, _, children) = element(&frame, "l1");
        assert_eq!(children, &vec!["l6".to_string(), "l4".to_string()]);
        assert_eq!(element(&frame, "l6").0, "h2");
        assert_eq!(element(&frame, "l6").2, &["l7".to_string()]);
        assert!(outcome.delta.iter().any(
            |delta| matches!(delta, CanvasLayerDelta::Delete { layer_id } if layer_id == "l2")
        ));
        assert!(matches!(
            outcome.delta.last(),
            Some(CanvasLayerDelta::InsertLayers { parent_id: Some(parent), before_id: Some(before), .. })
                if parent == "l1" && before == "l4"
        ));
        validate_layer_tree(&frame.layers).unwrap();
    }

    #[test]
    fn batches_are_atomic_and_name_the_failing_operation() {
        let mut frame = frame_with_html("<div><p>One</p></div>");
        let original = frame.clone();
        let error = apply_layer_edits(
            &mut frame,
            &input(vec![
                DesignLayerEdit::SetText {
                    layer_id: "l3".into(),
                    text: "Changed".into(),
                },
                DesignLayerEdit::Delete {
                    layer_id: "missing".into(),
                },
            ]),
        )
        .unwrap_err();
        assert!(error.contains("Operation 2 (delete)"), "{error}");
        assert!(error.contains("missing"), "{error}");
        assert_eq!(frame, original);
    }

    #[test]
    fn move_into_own_subtree_is_refused() {
        let mut frame = frame_with_html("<div><p>One</p></div>");
        let error = apply_layer_edits(
            &mut frame,
            &input(vec![DesignLayerEdit::Move {
                layer_id: "l1".into(),
                parent_id: Some("l2".into()),
                before_id: None,
            }]),
        )
        .unwrap_err();
        assert!(error.contains("own subtree"), "{error}");
        assert_eq!(frame.revision, 1);
    }

    #[test]
    fn expected_revision_conflicts_are_refused() {
        let mut frame = frame_with_html("<div>Hi</div>");
        let mut stale = input(vec![DesignLayerEdit::Delete {
            layer_id: "l2".into(),
        }]);
        stale.expected_revision = Some(7);
        let error = apply_layer_edits(&mut frame, &stale).unwrap_err();
        assert!(error.contains("Revision conflict"), "{error}");
        assert_eq!(frame.revision, 1);
    }

    #[test]
    fn retrying_a_mutation_returns_the_same_receipt_without_applying_again() {
        let mut frame = frame_with_html("<div>Hi</div>");
        let batch = input(vec![DesignLayerEdit::InsertHtml {
            parent_id: Some("l1".into()),
            before_id: None,
            html: "<span>Child</span>".into(),
            css: None,
        }]);
        let first = apply_layer_edits(&mut frame, &batch).unwrap();
        assert_eq!(frame.revision, 2);
        assert_eq!(first.created_node_ids, vec!["l3", "l4"]);
        let snapshot = frame.clone();
        let retry = apply_layer_edits(&mut frame, &batch).unwrap();
        assert_eq!(retry.created_node_ids, first.created_node_ids);
        assert!(retry.delta.is_empty());
        assert_eq!(retry.revision, 2);
        assert_eq!(frame, snapshot);

        let mut different = batch.clone();
        different.operations = vec![DesignLayerEdit::Delete {
            layer_id: "l2".into(),
        }];
        let error = apply_layer_edits(&mut frame, &different).unwrap_err();
        assert!(error.contains("different edits"), "{error}");
        assert_eq!(frame, snapshot);
    }

    #[test]
    fn insert_layers_remaps_ids_and_rejects_invalid_trees() {
        let mut frame = frame_with_html("<div>Hi</div>");
        let incoming = DesignLayerTree {
            roots: vec!["l1".into()],
            nodes: vec![
                DesignLayer::Element {
                    id: "l1".into(),
                    tag: "section".into(),
                    attributes: BTreeMap::from([("class".into(), "note".into())]),
                    children: vec!["l2".into()],
                },
                DesignLayer::Text {
                    id: "l2".into(),
                    text: "Pasted".into(),
                },
            ],
        };
        let outcome = apply_layer_edits(
            &mut frame,
            &input(vec![DesignLayerEdit::InsertLayers {
                parent_id: None,
                before_id: None,
                layers: incoming,
            }]),
        )
        .unwrap();
        assert_eq!(frame.layers.roots, vec!["l1", "l3"]);
        assert_eq!(outcome.created_node_ids, vec!["l3", "l4"]);
        assert_eq!(element(&frame, "l3").0, "section");
        assert_eq!(element(&frame, "l3").2, &["l4".to_string()]);

        let broken = DesignLayerTree {
            roots: vec!["x1".into()],
            nodes: vec![DesignLayer::Element {
                id: "x1".into(),
                tag: "div".into(),
                attributes: BTreeMap::new(),
                children: vec!["missing".into()],
            }],
        };
        let mut bad = input(vec![DesignLayerEdit::InsertLayers {
            parent_id: None,
            before_id: None,
            layers: broken,
        }]);
        bad.mutation_id = "m2".into();
        assert!(apply_layer_edits(&mut frame, &bad).is_err());
    }

    #[test]
    fn operation_limit_and_input_ids_are_enforced() {
        let mut frame = frame_with_html("<div>Hi</div>");
        let mut too_many = input(
            (0..=MAX_EDIT_OPERATIONS)
                .map(|_| DesignLayerEdit::Delete {
                    layer_id: "l2".into(),
                })
                .collect(),
        );
        too_many.mutation_id = "m-many".into();
        assert!(apply_layer_edits(&mut frame, &too_many)
            .unwrap_err()
            .contains("at most 100 operations"));

        let mut wrong_frame = input(vec![DesignLayerEdit::Delete {
            layer_id: "l2".into(),
        }]);
        wrong_frame.frame_id = "other".into();
        assert!(apply_layer_edits(&mut frame, &wrong_frame)
            .unwrap_err()
            .contains("Frame other was requested"));
    }

    #[test]
    fn inline_span_styles_stay_typography_only_through_edits() {
        let mut frame = frame_with_html(
            r#"<p>Hello <span style="color: #ff0000">red</span> world</p><div style="display:flex"><span style="background: #eeeeee; padding: 4px">Chip</span></div>"#,
        );
        // l1 p, l2 text "Hello", l3 span, l4 text "red", l5 text "world",
        // l6 flex div, l7 span, l8 text "Chip".
        let mut batch = input(vec![DesignLayerEdit::SetStyles {
            layer_id: "l3".into(),
            styles: BTreeMap::from([
                ("background".into(), Some("#000000".into())),
                ("padding".into(), Some("4px".into())),
                ("font-weight".into(), Some("700".into())),
            ]),
        }]);
        batch.mutation_id = "m-span-1".into();
        let outcome = apply_layer_edits(&mut frame, &batch).unwrap();
        let (_, attrs, _) = element(&frame, "l3");
        assert_eq!(
            attrs.get("style").unwrap(),
            "color: #ff0000; font-weight: 700"
        );
        assert!(outcome
            .dropped
            .iter()
            .any(|entry| entry.contains("background") && entry.contains("typography only")));
        assert!(outcome
            .dropped
            .iter()
            .any(|entry| entry.contains("padding") && entry.contains("typography only")));

        // The flex chip span is its own box layer and keeps box styles.
        let mut batch = input(vec![DesignLayerEdit::SetStyles {
            layer_id: "l7".into(),
            styles: BTreeMap::from([("border-radius".into(), Some("999px".into()))]),
        }]);
        batch.mutation_id = "m-span-2".into();
        let outcome = apply_layer_edits(&mut frame, &batch).unwrap();
        let (_, attrs, _) = element(&frame, "l7");
        let style = attrs.get("style").unwrap();
        assert!(style.contains("background: #eeeeee"), "{style}");
        assert!(style.contains("border-radius: 999px"), "{style}");
        assert!(outcome.dropped.is_empty(), "{:?}", outcome.dropped);

        // set_attributes drops classes and non-typography declarations on it.
        let mut batch = input(vec![DesignLayerEdit::SetAttributes {
            layer_id: "l3".into(),
            attributes: BTreeMap::from([
                ("class".into(), Some("hot".into())),
                (
                    "style".into(),
                    Some("color: #00ff00; background: #000000".into()),
                ),
            ]),
        }]);
        batch.mutation_id = "m-span-3".into();
        let outcome = apply_layer_edits(&mut frame, &batch).unwrap();
        let (_, attrs, _) = element(&frame, "l3");
        assert!(!attrs.contains_key("class"));
        assert_eq!(attrs.get("style").unwrap(), "color: #00ff00");
        assert!(outcome
            .dropped
            .iter()
            .any(|entry| entry.contains("class") && entry.contains("typography only")));
        assert!(outcome
            .dropped
            .iter()
            .any(|entry| entry.contains("background") && entry.contains("typography only")));

        // insert_html into a text block restricts the inline span; into a flex
        // row the span is a box of its own and keeps its look.
        let mut batch = input(vec![
            DesignLayerEdit::InsertHtml {
                parent_id: Some("l1".into()),
                before_id: None,
                html: r#"<span class="badge" style="background: #000000; font-weight: 600">new</span>"#
                    .into(),
                css: None,
            },
            DesignLayerEdit::InsertHtml {
                parent_id: Some("l6".into()),
                before_id: None,
                html: r#"<span class="badge" style="background: #000000">box</span>"#.into(),
                css: None,
            },
        ]);
        batch.mutation_id = "m-span-4".into();
        let outcome = apply_layer_edits(&mut frame, &batch).unwrap();
        let (_, _, paragraph_children) = element(&frame, "l1");
        let inline_id = paragraph_children.last().unwrap().clone();
        let (tag, attrs, _) = element(&frame, &inline_id);
        assert_eq!(tag, "span");
        assert!(!attrs.contains_key("class"));
        assert_eq!(attrs.get("style").unwrap(), "font-weight: 600");
        let (_, _, row_children) = element(&frame, "l6");
        let box_id = row_children.last().unwrap().clone();
        let (tag, attrs, _) = element(&frame, &box_id);
        assert_eq!(tag, "span");
        assert_eq!(attrs.get("class").unwrap(), "badge");
        assert_eq!(attrs.get("style").unwrap(), "background: #000000");
        assert!(outcome
            .dropped
            .iter()
            .any(|entry| entry.contains("background") && entry.contains("typography only")));

        // insert_layers follows the same rule for the destination parent.
        let tree = DesignLayerTree {
            roots: vec!["s1".into()],
            nodes: vec![
                DesignLayer::Element {
                    id: "s1".into(),
                    tag: "span".into(),
                    attributes: BTreeMap::from([
                        ("class".into(), "badge".into()),
                        ("style".into(), "color: #112233; background: #000000".into()),
                    ]),
                    children: vec!["t1".into()],
                },
                DesignLayer::Text {
                    id: "t1".into(),
                    text: "run".into(),
                },
            ],
        };
        let mut batch = input(vec![DesignLayerEdit::InsertLayers {
            parent_id: Some("l1".into()),
            before_id: None,
            layers: tree.clone(),
        }]);
        batch.mutation_id = "m-span-5".into();
        let outcome = apply_layer_edits(&mut frame, &batch).unwrap();
        let (_, _, paragraph_children) = element(&frame, "l1");
        let run_id = paragraph_children.last().unwrap().clone();
        let (_, attrs, _) = element(&frame, &run_id);
        assert!(!attrs.contains_key("class"));
        assert_eq!(attrs.get("style").unwrap(), "color: #112233");
        assert!(outcome
            .dropped
            .iter()
            .any(|entry| entry.contains("background") && entry.contains("typography only")));

        let mut batch = input(vec![DesignLayerEdit::InsertLayers {
            parent_id: Some("l6".into()),
            before_id: None,
            layers: tree,
        }]);
        batch.mutation_id = "m-span-6".into();
        let outcome = apply_layer_edits(&mut frame, &batch).unwrap();
        let (_, _, row_children) = element(&frame, "l6");
        let run_id = row_children.last().unwrap().clone();
        let (_, attrs, _) = element(&frame, &run_id);
        assert_eq!(attrs.get("class").unwrap(), "badge");
        assert!(attrs.get("style").unwrap().contains("background: #000000"));
        assert!(outcome.dropped.is_empty(), "{:?}", outcome.dropped);
    }

    #[test]
    fn rich_text_spans_import_and_keep_their_formatting_through_edits() {
        let mut frame = frame_with_html(
            r#"<p>Hello <strong>bold</strong> and <span style="color: #ff0000; font-style: italic">red</span></p>"#,
        );
        // l1 = p, l2 = text "Hello ", l3 = strong, l4 = text "bold",
        // l5 = text " and ", l6 = span, l7 = text "red".
        let (tag, _, children) = element(&frame, "l1");
        assert_eq!(tag, "p");
        assert_eq!(children, &["l2", "l3", "l5", "l6"]);
        assert_eq!(element(&frame, "l3").0, "strong");
        assert_eq!(element(&frame, "l3").2, &["l4"]);
        let (span_tag, span_attrs, span_children) = element(&frame, "l6");
        assert_eq!(span_tag, "span");
        assert_eq!(span_children, &["l7"]);
        let span_style = span_attrs.get("style").expect("span style");
        assert!(span_style.contains("color: #ff0000"), "{span_style}");
        assert!(span_style.contains("font-style: italic"), "{span_style}");

        // Editing the text inside a styled span keeps the span wrapper.
        let outcome = apply_layer_edits(
            &mut frame,
            &input(vec![DesignLayerEdit::SetText {
                layer_id: "l7".into(),
                text: "crimson".into(),
            }]),
        )
        .unwrap();
        assert_eq!(
            layer(&frame, "l7"),
            &DesignLayer::Text {
                id: "l7".into(),
                text: "crimson".into()
            }
        );
        assert_eq!(element(&frame, "l6").2, &["l7"]);
        assert!(outcome.delta.iter().any(
            |delta| matches!(delta, CanvasLayerDelta::SetText { layer_id, .. } if layer_id == "l7")
        ));

        // Replacing a range with formatted runs inserts inline layers under the
        // paragraph in order and reports the created ids.
        let mut insert = input(vec![DesignLayerEdit::InsertLayers {
            parent_id: Some("l1".into()),
            before_id: Some("l2".into()),
            layers: DesignLayerTree {
                roots: vec!["r1".into()],
                nodes: vec![
                    DesignLayer::Element {
                        id: "r1".into(),
                        tag: "u".into(),
                        attributes: BTreeMap::new(),
                        children: vec!["r2".into()],
                    },
                    DesignLayer::Text {
                        id: "r2".into(),
                        text: "Styled".into(),
                    },
                ],
            },
        }]);
        insert.mutation_id = "m2".into();
        let outcome = apply_layer_edits(&mut frame, &insert).unwrap();
        // `insert_layers` keeps valid unused client ids, so callers can address
        // the inserted layers (and undo them) by the ids they sent.
        assert_eq!(
            outcome.created_node_ids,
            vec!["r1".to_string(), "r2".to_string()]
        );
        let children = element(&frame, "l1").2;
        assert_eq!(children[0], "r1");
        assert_eq!(element(&frame, "r1").0, "u");
        assert_eq!(element(&frame, "r1").2, &["r2".to_string()]);
        assert_eq!(
            layer(&frame, "r2"),
            &DesignLayer::Text {
                id: "r2".into(),
                text: "Styled".into()
            }
        );
        validate_layer_tree(&frame.layers).unwrap();
    }

    #[test]
    fn edit_operations_and_deltas_serialize_with_camel_case_fields() {
        let input = CanvasEditLayersInput {
            work_id: "work-1".into(),
            page_id: "page-1".into(),
            frame_id: "frame-1".into(),
            expected_revision: Some(2),
            mutation_id: "mut-1".into(),
            operations: vec![
                DesignLayerEdit::SetText {
                    layer_id: "l2".into(),
                    text: "Hi".into(),
                },
                DesignLayerEdit::Move {
                    layer_id: "l2".into(),
                    parent_id: Some("l1".into()),
                    before_id: None,
                },
            ],
        };
        let json = serde_json::to_value(&input).unwrap();
        assert_eq!(json["workId"], "work-1");
        assert_eq!(json["expectedRevision"], 2);
        assert_eq!(json["operations"][0]["op"], "set_text");
        assert_eq!(json["operations"][0]["layerId"], "l2");
        assert_eq!(json["operations"][1]["parentId"], "l1");
        assert!(json["operations"][1].get("beforeId").is_some());
        let delta = serde_json::to_value(vec![
            CanvasLayerDelta::SetText {
                layer_id: "l2".into(),
                text: "Hi".into(),
            },
            CanvasLayerDelta::SetFrameStyle {
                style: Some("color: red".into()),
            },
            CanvasLayerDelta::InsertLayers {
                parent_id: None,
                before_id: Some("l1".into()),
                layers: DesignLayerTree::default(),
            },
        ])
        .unwrap();
        assert_eq!(delta[0]["layerId"], "l2");
        assert_eq!(delta[1]["op"], "set_frame_style");
        assert_eq!(delta[1]["style"], "color: red");
        assert_eq!(delta[2]["beforeId"], "l1");
    }
}
