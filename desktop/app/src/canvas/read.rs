//! Read helpers for Design Canvas: compact layer tree text, reconstructed
//! sanitized HTML and layer search.

use serde::{Deserialize, Serialize};

use crate::canvas::model::{DesignFrame, DesignLayer};

pub const MAX_READ_LINES: usize = 400;
pub const DEFAULT_READ_DEPTH: usize = 8;
pub const MAX_READ_DEPTH: usize = 64;
pub const DEFAULT_FIND_LIMIT: usize = 50;
pub const MAX_FIND_LIMIT: usize = 200;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LayerReadFormat {
    Tree,
    Html,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayerReadResult {
    pub text: String,
    pub layer_count: usize,
    pub truncated: bool,
    pub max_depth: usize,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayerMatch {
    pub layer_id: String,
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tag: Option<String>,
    pub snippet: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<String>,
}

struct NodeIndex<'a> {
    nodes: std::collections::HashMap<&'a str, &'a DesignLayer>,
}

impl<'a> NodeIndex<'a> {
    fn new(frame: &'a DesignFrame) -> Self {
        Self {
            nodes: frame
                .layers
                .nodes
                .iter()
                .map(|node| (node.id(), node))
                .collect(),
        }
    }

    fn get(&self, id: &str) -> Option<&'a DesignLayer> {
        self.nodes.get(id).copied()
    }
}

/// Reads the layer tree (or sanitized HTML) for a frame or subtree.
pub fn read_layers(
    frame: &DesignFrame,
    root_id: Option<&str>,
    format: LayerReadFormat,
    max_depth: Option<usize>,
    max_lines: Option<usize>,
) -> Result<LayerReadResult, String> {
    let depth_limit = max_depth
        .unwrap_or(DEFAULT_READ_DEPTH)
        .clamp(1, MAX_READ_DEPTH);
    let line_limit = max_lines.unwrap_or(MAX_READ_LINES).clamp(1, MAX_READ_LINES);
    let index = NodeIndex::new(frame);
    let roots: Vec<String> = match root_id {
        Some(id) => {
            if index.get(id).is_none() {
                return Err(format!("Layer {id} not found"));
            }
            vec![id.to_string()]
        }
        None => frame.layers.roots.clone(),
    };
    let mut state = ReadState {
        index: &index,
        depth_limit,
        line_limit,
        lines: Vec::new(),
        layer_count: 0,
        truncated: false,
    };
    match format {
        LayerReadFormat::Tree => {
            for root in &roots {
                state.write_tree(root, 0);
            }
        }
        LayerReadFormat::Html => {
            for root in &roots {
                state.write_html(root, 0);
            }
        }
    }
    Ok(LayerReadResult {
        text: state.lines.join("\n"),
        layer_count: state.layer_count,
        truncated: state.truncated,
        max_depth: depth_limit,
    })
}

struct ReadState<'a> {
    index: &'a NodeIndex<'a>,
    depth_limit: usize,
    line_limit: usize,
    lines: Vec<String>,
    layer_count: usize,
    truncated: bool,
}

impl ReadState<'_> {
    fn push_line(&mut self, line: String) -> bool {
        if self.lines.len() >= self.line_limit {
            self.truncated = true;
            return false;
        }
        self.lines.push(line);
        true
    }

    fn write_tree(&mut self, id: &str, depth: usize) {
        if self.lines.len() >= self.line_limit {
            self.truncated = true;
            return;
        }
        let Some(node) = self.index.get(id) else {
            return;
        };
        let indent = "  ".repeat(depth);
        let line = match node {
            DesignLayer::Text { text, .. } => {
                format!("{indent}{id} #text {:?}", truncate_chars(text, 120))
            }
            DesignLayer::Element {
                tag,
                attributes,
                children,
                ..
            } => {
                let mut line = format!("{indent}{id} <{tag}>");
                for (name, value) in attributes {
                    line.push(' ');
                    line.push_str(name);
                    line.push_str("=\"");
                    line.push_str(&truncate_chars(value, 80).replace('"', "&quot;"));
                    line.push('"');
                }
                if !children.is_empty() && depth + 1 >= self.depth_limit {
                    self.truncated = true;
                    line.push_str(" …");
                }
                line
            }
        };
        if !self.push_line(line) {
            return;
        }
        self.layer_count += 1;
        if let DesignLayer::Element { children, .. } = node {
            if depth + 1 >= self.depth_limit {
                if !children.is_empty() {
                    self.truncated = true;
                }
                return;
            }
            for child in children {
                if self.lines.len() >= self.line_limit {
                    self.truncated = true;
                    break;
                }
                self.write_tree(child, depth + 1);
            }
        }
    }

    fn write_html(&mut self, id: &str, depth: usize) {
        if self.lines.len() >= self.line_limit {
            self.truncated = true;
            return;
        }
        let Some(node) = self.index.get(id) else {
            return;
        };
        let indent = "  ".repeat(depth);
        match node {
            DesignLayer::Text { text, .. } => {
                if self.push_line(format!("{indent}{}", escape_text(text))) {
                    self.layer_count += 1;
                }
            }
            DesignLayer::Element {
                tag,
                attributes,
                children,
                ..
            } => {
                let attrs: String = attributes
                    .iter()
                    .map(|(name, value)| format!(" {name}=\"{}\"", escape_attribute(value)))
                    .collect();
                if children.is_empty() {
                    if self.push_line(format!("{indent}<{tag}{attrs}></{tag}>")) {
                        self.layer_count += 1;
                    }
                    return;
                }
                if depth + 1 >= self.depth_limit {
                    self.truncated = true;
                    if self.push_line(format!("{indent}<{tag}{attrs}>…</{tag}>")) {
                        self.layer_count += 1;
                    }
                    return;
                }
                if !self.push_line(format!("{indent}<{tag}{attrs}>")) {
                    return;
                }
                self.layer_count += 1;
                for child in children {
                    if self.lines.len() >= self.line_limit {
                        self.truncated = true;
                        break;
                    }
                    self.write_html(child, depth + 1);
                }
                if self.lines.len() < self.line_limit {
                    self.lines.push(format!("{indent}</{tag}>"));
                } else {
                    self.truncated = true;
                }
            }
        }
    }
}

/// Reconstructs sanitized HTML from a frame or subtree (for reads and copy).
pub fn frame_html(frame: &DesignFrame, root_id: Option<&str>) -> Result<String, String> {
    let index = NodeIndex::new(frame);
    let roots: Vec<String> = match root_id {
        Some(id) => {
            if index.get(id).is_none() {
                return Err(format!("Layer {id} not found"));
            }
            vec![id.to_string()]
        }
        None => frame.layers.roots.clone(),
    };
    let mut output = String::new();
    for root in &roots {
        write_html_node(&index, root, &mut output);
    }
    Ok(output)
}

fn write_html_node(index: &NodeIndex<'_>, id: &str, output: &mut String) {
    let Some(node) = index.get(id) else {
        return;
    };
    match node {
        DesignLayer::Text { text, .. } => output.push_str(&escape_text(text)),
        DesignLayer::Element {
            tag,
            attributes,
            children,
            ..
        } => {
            output.push('<');
            output.push_str(tag);
            for (name, value) in attributes {
                output.push(' ');
                output.push_str(name);
                output.push_str("=\"");
                output.push_str(&escape_attribute(value));
                output.push('"');
            }
            output.push('>');
            for child in children {
                write_html_node(index, child, output);
            }
            output.push_str("</");
            output.push_str(tag);
            output.push('>');
        }
    }
}

/// Searches layers by tag, attribute text or text-layer content.
pub fn find_layers(
    frame: &DesignFrame,
    query: &str,
    root_id: Option<&str>,
    limit: Option<usize>,
) -> Result<Vec<LayerMatch>, String> {
    let needle = query.trim().to_lowercase();
    if needle.is_empty() {
        return Err("Search query must not be empty".into());
    }
    let limit = limit.unwrap_or(DEFAULT_FIND_LIMIT).clamp(1, MAX_FIND_LIMIT);
    let index = NodeIndex::new(frame);
    let roots: Vec<String> = match root_id {
        Some(id) => {
            if index.get(id).is_none() {
                return Err(format!("Layer {id} not found"));
            }
            vec![id.to_string()]
        }
        None => frame.layers.roots.clone(),
    };
    let mut matches = Vec::new();
    for root in &roots {
        collect_matches(&index, root, None, &needle, limit, &mut matches);
    }
    Ok(matches)
}

fn collect_matches(
    index: &NodeIndex<'_>,
    id: &str,
    parent_id: Option<&str>,
    needle: &str,
    limit: usize,
    matches: &mut Vec<LayerMatch>,
) {
    if matches.len() >= limit {
        return;
    }
    let Some(node) = index.get(id) else {
        return;
    };
    match node {
        DesignLayer::Text { text, .. } => {
            if text.to_lowercase().contains(needle) {
                matches.push(LayerMatch {
                    layer_id: id.to_string(),
                    kind: "text".into(),
                    tag: None,
                    snippet: truncate_chars(text, 120),
                    parent_id: parent_id.map(str::to_string),
                });
            }
        }
        DesignLayer::Element {
            tag,
            attributes,
            children,
            ..
        } => {
            let mut hit: Option<String> = None;
            if tag.to_lowercase().contains(needle) {
                hit = Some(format!("<{tag}>"));
            }
            if hit.is_none() {
                for (name, value) in attributes {
                    if name.to_lowercase().contains(needle) || value.to_lowercase().contains(needle)
                    {
                        hit = Some(format!("{name}=\"{}\"", truncate_chars(value, 80)));
                        break;
                    }
                }
            }
            if let Some(snippet) = hit {
                matches.push(LayerMatch {
                    layer_id: id.to_string(),
                    kind: "element".into(),
                    tag: Some(tag.clone()),
                    snippet,
                    parent_id: parent_id.map(str::to_string),
                });
            }
            if matches.len() >= limit {
                return;
            }
            for child in children {
                collect_matches(index, child, Some(id), needle, limit, matches);
                if matches.len() >= limit {
                    return;
                }
            }
        }
    }
}

fn truncate_chars(value: &str, limit: usize) -> String {
    let count = value.chars().count();
    if count <= limit {
        return value.to_string();
    }
    let mut output: String = value.chars().take(limit.saturating_sub(1)).collect();
    output.push('…');
    output
}

fn escape_text(value: &str) -> String {
    let mut output = String::with_capacity(value.len());
    for character in value.chars() {
        match character {
            '&' => output.push_str("&amp;"),
            '<' => output.push_str("&lt;"),
            '>' => output.push_str("&gt;"),
            _ => output.push(character),
        }
    }
    output
}

fn escape_attribute(value: &str) -> String {
    let mut output = String::with_capacity(value.len());
    for character in value.chars() {
        match character {
            '&' => output.push_str("&amp;"),
            '<' => output.push_str("&lt;"),
            '>' => output.push_str("&gt;"),
            '"' => output.push_str("&quot;"),
            _ => output.push(character),
        }
    }
    output
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::canvas::html::import_html;

    fn frame(html: &str) -> DesignFrame {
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

    #[test]
    fn tree_read_is_indented_depth_limited_and_line_capped() {
        let frame =
            frame(r#"<div class="card"><h1>Title</h1><p>Body <strong>bold</strong></p></div>"#);
        let full = read_layers(&frame, None, LayerReadFormat::Tree, None, None).unwrap();
        assert!(!full.truncated);
        assert_eq!(full.layer_count, 7);
        let lines: Vec<&str> = full.text.lines().collect();
        assert_eq!(lines[0], "l1 <div> class=\"card\"");
        assert_eq!(lines[1], "  l2 <h1>");
        assert_eq!(lines[2], "    l3 #text \"Title\"");
        assert!(lines[3].starts_with("  l4 <p>"));
        assert_eq!(lines[6], "      l7 #text \"bold\"");

        let shallow = read_layers(&frame, None, LayerReadFormat::Tree, Some(2), None).unwrap();
        assert!(shallow.truncated);
        assert!(shallow.text.contains('…'));
        assert!(!shallow.text.contains("Title"));

        let capped = read_layers(&frame, Some("l1"), LayerReadFormat::Tree, None, Some(3)).unwrap();
        assert!(capped.truncated);
        assert_eq!(capped.text.lines().count(), 3);
        assert_eq!(capped.layer_count, 3);

        let subtree = read_layers(&frame, Some("l2"), LayerReadFormat::Tree, None, None).unwrap();
        assert_eq!(subtree.layer_count, 2);
        assert!(subtree.text.starts_with("l2 <h1>"));
        assert!(read_layers(&frame, Some("missing"), LayerReadFormat::Tree, None, None).is_err());
    }

    #[test]
    fn html_read_escapes_text_and_attributes() {
        let frame = frame(
            r#"<div class="card" data-name="A &amp; B"><p>1 &lt; 2 &amp; 3 &gt; 2</p></div>"#,
        );
        let read = read_layers(&frame, None, LayerReadFormat::Html, None, None).unwrap();
        assert!(read
            .text
            .contains("<div class=\"card\" data-name=\"A &amp; B\">"));
        assert!(
            read.text
                .contains("<p>\n    1 &lt; 2 &amp; 3 &gt; 2\n  </p>"),
            "text: {}",
            read.text
        );
        let html = frame_html(&frame, Some("l2")).unwrap();
        assert_eq!(html, "<p>1 &lt; 2 &amp; 3 &gt; 2</p>", "html: {html}");
    }

    #[test]
    fn find_layers_matches_tags_attributes_and_text() {
        let frame = frame(
            r#"<div class="card" data-name="Hero Card"><h1>Hello world</h1><p>Second line</p><button aria-label="Close dialog">x</button></div>"#,
        );
        let by_tag = find_layers(&frame, "button", None, None).unwrap();
        assert_eq!(by_tag.len(), 1);
        assert_eq!(by_tag[0].tag.as_deref(), Some("button"));
        assert_eq!(by_tag[0].parent_id.as_deref(), Some("l1"));

        let by_text = find_layers(&frame, "HELLO", None, None).unwrap();
        assert_eq!(by_text.len(), 1);
        assert_eq!(by_text[0].kind, "text");
        assert_eq!(by_text[0].layer_id, "l3");
        assert_eq!(by_text[0].parent_id.as_deref(), Some("l2"));

        let by_attr = find_layers(&frame, "close dialog", None, None).unwrap();
        assert_eq!(by_attr.len(), 1);
        assert!(by_attr[0].snippet.contains("aria-label"));

        let by_name = find_layers(&frame, "hero card", None, None).unwrap();
        assert_eq!(by_name[0].layer_id, "l1");

        let limited = find_layers(&frame, "l", None, Some(1)).unwrap();
        assert_eq!(limited.len(), 1);
        assert!(find_layers(&frame, "   ", None, None).is_err());
    }
}
