//! HTML import: parses untrusted HTML (with optional CSS) into the Design
//! Canvas layer model.
//!
//! Parsing happens once, here, with `html5ever` through `dom_query`. Styles
//! resolve into inline declarations before the tree is built, refused markup
//! is dropped and reported, and inline SVG is reduced to its allowlisted
//! subset with per-SVG scoped IDs. The web renderer consumes only the
//! resulting layer tree and never sees raw HTML.

use dom_query::{Document, NodeRef};

use crate::canvas::css::resolve_styles;
use crate::canvas::model::{
    validate_layer_tree, DesignLayer, DesignLayerTree, MAX_DEPTH, MAX_LAYERS, MAX_SOURCE_BYTES,
    MAX_SVG_LAYERS,
};
use crate::canvas::sanitize::{
    allowed_svg_tag, drops_subtree, is_allowed_html_tag, sanitize_html_attributes,
    sanitize_inline_span_attributes, sanitize_svg_attributes, text_flow_container,
};

/// Result of importing one frame source.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImportOutcome {
    pub layers: DesignLayerTree,
    pub dropped: Vec<String>,
}

/// Imports `html` (and an optional extra stylesheet) into a layer tree.
pub fn import_html(html: &str, css: Option<&str>) -> Result<ImportOutcome, String> {
    if html.len() > MAX_SOURCE_BYTES {
        return Err(format!(
            "HTML exceeds {MAX_SOURCE_BYTES} bytes (got {})",
            html.len()
        ));
    }
    if let Some(css) = css {
        if css.len() > MAX_SOURCE_BYTES {
            return Err(format!(
                "CSS exceeds {MAX_SOURCE_BYTES} bytes (got {})",
                css.len()
            ));
        }
    }
    let doc = Document::from(html);
    let mut dropped = Vec::new();
    let mut sheets: Vec<String> = Vec::new();
    for style in doc.select("style").iter() {
        let text = style.text();
        if !text.trim().is_empty() {
            sheets.push(text.to_string());
        }
    }
    if let Some(css) = css {
        if !css.trim().is_empty() {
            sheets.push(css.to_string());
        }
    }
    if !sheets.is_empty() {
        resolve_styles(&doc, &sheets, &mut dropped);
    }

    let mut builder = Builder {
        nodes: Vec::new(),
        counter: 0,
        svg_layers: 0,
        dropped: Vec::new(),
    };
    let mut roots = Vec::new();
    if let Some(body) = doc.body() {
        builder.walk_children(&body, &mut roots, 1, false, false)?;
    }
    let mut all_dropped = dropped;
    all_dropped.append(&mut builder.dropped);
    let tree = DesignLayerTree {
        roots,
        nodes: builder.nodes,
    };
    validate_layer_tree(&tree)?;
    let bytes = serde_json::to_vec(&tree)
        .map_err(|error| format!("Could not measure imported layers: {error}"))?;
    if bytes.len() > MAX_SOURCE_BYTES {
        return Err(format!(
            "Imported layers exceed {MAX_SOURCE_BYTES} bytes ({})",
            bytes.len()
        ));
    }
    Ok(ImportOutcome {
        layers: tree,
        dropped: all_dropped,
    })
}

struct Builder {
    nodes: Vec<DesignLayer>,
    counter: usize,
    svg_layers: usize,
    dropped: Vec<String>,
}

impl Builder {
    fn next_id(&mut self) -> Result<String, String> {
        if self.nodes.len() >= MAX_LAYERS {
            return Err(format!("A frame holds at most {MAX_LAYERS} layers"));
        }
        self.counter += 1;
        Ok(format!("l{}", self.counter))
    }

    fn walk_children(
        &mut self,
        parent: &NodeRef<'_>,
        out: &mut Vec<String>,
        depth: usize,
        preserve_whitespace: bool,
        text_flow: bool,
    ) -> Result<(), String> {
        if depth > MAX_DEPTH {
            return Err(format!("Layer tree is deeper than {MAX_DEPTH} levels"));
        }
        for child in parent.children() {
            if child.is_text() {
                let raw = child.immediate_text();
                let text = if preserve_whitespace {
                    raw.trim_matches('\n').to_string()
                } else {
                    collapse_whitespace(&raw)
                };
                if text.trim().is_empty() {
                    continue;
                }
                let id = self.next_id()?;
                self.nodes.push(DesignLayer::Text {
                    id: id.clone(),
                    text,
                });
                out.push(id);
                continue;
            }
            if !child.is_element() {
                continue;
            }
            let Some(tag) = child.node_name() else {
                continue;
            };
            let tag = tag.to_ascii_lowercase();
            if tag == "style" {
                // Consumed as a stylesheet above.
                continue;
            }
            if drops_subtree(&tag) {
                self.dropped
                    .push(format!("<{tag}> dropped with its content"));
                continue;
            }
            if tag == "svg" {
                if let Some(id) = self.build_svg(&child, depth)? {
                    out.push(id);
                }
                continue;
            }
            if !is_allowed_html_tag(&tag) {
                self.dropped.push(format!("<{tag}> unwrapped"));
                self.walk_children(&child, out, depth, preserve_whitespace, text_flow)?;
                continue;
            }
            let id = self.next_id()?;
            let attributes = if tag == "span" && text_flow {
                self.sanitize_inline_span_attributes(&child)
            } else {
                self.sanitize_attributes(&tag, &child)
            };
            let child_text_flow =
                text_flow_container(&tag, attributes.get("style").map(String::as_str));
            let index = self.nodes.len();
            self.nodes.push(DesignLayer::Element {
                id: id.clone(),
                tag: tag.clone(),
                attributes,
                children: Vec::new(),
            });
            let mut children = Vec::new();
            self.walk_children(
                &child,
                &mut children,
                depth + 1,
                tag == "pre",
                child_text_flow,
            )?;
            if let DesignLayer::Element { children: slot, .. } = &mut self.nodes[index] {
                *slot = children;
            }
            out.push(id);
        }
        Ok(())
    }

    fn sanitize_attributes(
        &mut self,
        tag: &str,
        node: &NodeRef<'_>,
    ) -> std::collections::BTreeMap<String, String> {
        let attrs = raw_attributes(node);
        let outcome = sanitize_html_attributes(tag, &attrs);
        for entry in outcome.dropped {
            self.dropped.push(entry);
        }
        outcome.attributes
    }

    fn sanitize_inline_span_attributes(
        &mut self,
        node: &NodeRef<'_>,
    ) -> std::collections::BTreeMap<String, String> {
        let attrs = raw_attributes(node);
        let outcome = sanitize_inline_span_attributes(&attrs);
        for entry in outcome.dropped {
            self.dropped.push(entry);
        }
        outcome.attributes
    }

    fn build_svg(&mut self, node: &NodeRef<'_>, depth: usize) -> Result<Option<String>, String> {
        let created_from = self.nodes.len();
        let mut id_map = std::collections::HashMap::new();
        let root = self.build_svg_node(node, depth, &mut id_map)?;
        if root.is_none() {
            self.nodes.truncate(created_from);
            return Ok(None);
        }
        rewrite_svg_references(&mut self.nodes[created_from..], &id_map);
        Ok(root)
    }

    fn build_svg_node(
        &mut self,
        node: &NodeRef<'_>,
        depth: usize,
        id_map: &mut std::collections::HashMap<String, String>,
    ) -> Result<Option<String>, String> {
        if depth > MAX_DEPTH {
            return Err(format!("Layer tree is deeper than {MAX_DEPTH} levels"));
        }
        let Some(raw_tag) = node.node_name() else {
            return Ok(None);
        };
        let tag_lower = raw_tag.to_ascii_lowercase();
        let Some(tag) = allowed_svg_tag(&tag_lower) else {
            self.dropped
                .push(format!("svg <{tag_lower}> dropped with its content"));
            return Ok(None);
        };
        if self.svg_layers >= MAX_SVG_LAYERS {
            return Err(format!(
                "An inline SVG holds at most {MAX_SVG_LAYERS} layers"
            ));
        }
        self.svg_layers += 1;
        let layer_id = self.next_id()?;
        let attrs = raw_attributes(node);
        let outcome = sanitize_svg_attributes(tag, &attrs);
        for entry in outcome.dropped {
            self.dropped.push(entry);
        }
        let mut attributes = outcome.attributes;
        if let Some(original) = attributes.get("id").cloned() {
            let scoped = format!("vc.{layer_id}.{original}");
            id_map.insert(original, scoped.clone());
            attributes.insert("id".into(), scoped);
        }
        let index = self.nodes.len();
        self.nodes.push(DesignLayer::Element {
            id: layer_id.clone(),
            tag: tag.to_string(),
            attributes,
            children: Vec::new(),
        });
        let mut children = Vec::new();
        for child in node.children() {
            if child.is_text() {
                let text = collapse_whitespace(&child.immediate_text());
                if text.is_empty() {
                    continue;
                }
                let text_id = self.next_id()?;
                self.nodes.push(DesignLayer::Text {
                    id: text_id.clone(),
                    text,
                });
                children.push(text_id);
                continue;
            }
            if child.is_element() {
                if let Some(child_id) = self.build_svg_node(&child, depth + 1, id_map)? {
                    children.push(child_id);
                }
            }
        }
        if let DesignLayer::Element { children: slot, .. } = &mut self.nodes[index] {
            *slot = children;
        }
        Ok(Some(layer_id))
    }
}

fn raw_attributes(node: &NodeRef<'_>) -> Vec<(String, String)> {
    node.attrs()
        .into_iter()
        .map(|attr| {
            let local = attr.name.local.as_ref();
            let name = match attr.name.prefix {
                Some(prefix) if !prefix.is_empty() => format!("{prefix}:{local}"),
                _ => local.to_string(),
            };
            (name, attr.value.to_string())
        })
        .collect()
}

fn collapse_whitespace(raw: &str) -> String {
    raw.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Rewrites internal references (`href="#id"` and `url(#id)` paints) to the
/// scoped IDs created for this SVG.
fn rewrite_svg_references(
    nodes: &mut [DesignLayer],
    id_map: &std::collections::HashMap<String, String>,
) {
    if id_map.is_empty() {
        return;
    }
    for node in nodes {
        let DesignLayer::Element { attributes, .. } = node else {
            continue;
        };
        if let Some(href) = attributes.get("href").cloned() {
            if let Some(original) = href.strip_prefix('#') {
                if let Some(scoped) = id_map.get(original) {
                    attributes.insert("href".into(), format!("#{scoped}"));
                }
            }
        }
        for name in ["fill", "stroke", "clip-path", "mask", "color"] {
            let Some(value) = attributes.get(name).cloned() else {
                continue;
            };
            let Some(updated) = rewrite_url_fragment(&value, id_map) else {
                continue;
            };
            attributes.insert(name.to_string(), updated);
        }
    }
}

fn rewrite_url_fragment(
    value: &str,
    id_map: &std::collections::HashMap<String, String>,
) -> Option<String> {
    let lower = value.to_ascii_lowercase();
    let start = lower.find("url(")?;
    let rest = &value[start + 4..];
    let end = rest.find(')')?;
    let target = rest[..end].trim().trim_matches(['"', '\'']).trim();
    let original = target.strip_prefix('#')?;
    let scoped = id_map.get(original)?;
    let mut output = String::with_capacity(value.len() + scoped.len());
    output.push_str(&value[..start]);
    output.push_str("url(#");
    output.push_str(scoped);
    output.push(')');
    output.push_str(&rest[end + 1..]);
    Some(output)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn find<'a>(outcome: &'a ImportOutcome, id: &str) -> &'a DesignLayer {
        outcome
            .layers
            .nodes
            .iter()
            .find(|node| node.id() == id)
            .unwrap_or_else(|| panic!("layer {id} missing"))
    }

    #[test]
    fn builds_a_layer_tree_with_sanitized_attributes_and_collapsed_text() {
        let outcome = import_html(
            r#"<div class="card" data-name="Card" onclick="steal()">
                 <h1>  Hello   world </h1>
                 <p>Second <strong>line</strong></p>
               </div>"#,
            None,
        )
        .unwrap();
        assert_eq!(outcome.layers.roots, vec!["l1"]);
        let card = find(&outcome, "l1");
        let (tag, attrs, children) = card.element().unwrap();
        assert_eq!(tag, "div");
        assert_eq!(attrs.get("class").unwrap(), "card");
        assert_eq!(attrs.get("data-name").unwrap(), "Card");
        assert!(!attrs.contains_key("onclick"));
        assert_eq!(children.len(), 2);
        assert!(outcome
            .dropped
            .iter()
            .any(|entry| entry.contains("onclick")));

        let heading = find(&outcome, &children[0]);
        let (_, _, heading_children) = heading.element().unwrap();
        assert_eq!(heading_children.len(), 1);
        assert_eq!(
            find(&outcome, &heading_children[0]),
            &DesignLayer::Text {
                id: "l3".into(),
                text: "Hello world".into()
            }
        );

        let paragraph = find(&outcome, &children[1]);
        let (_, _, paragraph_children) = paragraph.element().unwrap();
        assert_eq!(
            find(&outcome, &paragraph_children[0]),
            &DesignLayer::Text {
                id: "l5".into(),
                text: "Second".into()
            }
        );
        let strong = find(&outcome, &paragraph_children[1]);
        assert_eq!(strong.element().unwrap().0, "strong");
        let (_, _, strong_children) = strong.element().unwrap();
        assert_eq!(
            find(&outcome, &strong_children[0]),
            &DesignLayer::Text {
                id: "l7".into(),
                text: "line".into()
            }
        );
    }

    #[test]
    fn style_blocks_resolve_into_inline_styles_and_dynamic_rules_are_reported() {
        let outcome = import_html(
            r#"<style>.card { padding: 16px; background-color: #ffffff } .card:hover { color: red }</style>
               <div class="card"><span class="label">Hi</span></div>"#,
            Some(".label { color: #222222; font-weight: 600 }"),
        )
        .unwrap();
        let card = find(&outcome, "l1");
        let (_, attrs, _) = card.element().unwrap();
        assert_eq!(
            attrs.get("style").unwrap(),
            "padding: 16px; background-color: #ffffff"
        );
        let span = find(&outcome, "l2");
        let (_, span_attrs, _) = span.element().unwrap();
        assert_eq!(
            span_attrs.get("style").unwrap(),
            "color: #222222; font-weight: 600"
        );
        assert!(outcome
            .dropped
            .iter()
            .any(|entry| entry.contains(".card:hover")));
    }

    #[test]
    fn inline_spans_inside_text_blocks_keep_typography_only() {
        let outcome = import_html(
            r#"<div>
                 <p>Ship <span class="hot" data-name="Speed" style="font-weight: 700; color: #2F6F4E; letter-spacing: 0.02em; line-height: 28px; text-transform: uppercase; background: #ffeeee; padding: 2px 6px; display: block">twice as fast</span> today</p>
                 <div style="display: flex; gap: 8px"><span class="chip" style="background: #eeeeee; padding: 4px 8px; border-radius: 999px">New</span></div>
               </div>"#,
            None,
        )
        .unwrap();
        let (_, _, children) = find(&outcome, "l1").element().unwrap();
        let (_, _, paragraph_children) = find(&outcome, &children[0]).element().unwrap();
        let span = find(&outcome, &paragraph_children[1]);
        let (tag, attrs, _) = span.element().unwrap();
        assert_eq!(tag, "span");
        assert!(!attrs.contains_key("class"));
        assert!(!attrs.contains_key("data-name"));
        assert_eq!(
            attrs.get("style").unwrap(),
            "font-weight: 700; color: #2F6F4E; letter-spacing: 0.02em; line-height: 28px; text-transform: uppercase"
        );
        assert!(outcome
            .dropped
            .iter()
            .any(|entry| { entry.contains("background") && entry.contains("typography only") }));
        assert!(outcome
            .dropped
            .iter()
            .any(|entry| entry.contains("padding") && entry.contains("typography only")));
        assert!(outcome
            .dropped
            .iter()
            .any(|entry| entry.contains("display") && entry.contains("typography only")));
        assert!(outcome
            .dropped
            .iter()
            .any(|entry| entry.contains("class") && entry.contains("typography only")));
        assert!(outcome
            .dropped
            .iter()
            .any(|entry| entry.contains("data-name") && entry.contains("typography only")));

        // A span inside a flex row is a box of its own and keeps its look.
        let (_, _, row_children) = find(&outcome, &children[1]).element().unwrap();
        let chip = find(&outcome, &row_children[0]);
        let (chip_tag, chip_attrs, _) = chip.element().unwrap();
        assert_eq!(chip_tag, "span");
        assert_eq!(chip_attrs.get("class").unwrap(), "chip");
        assert_eq!(
            chip_attrs.get("style").unwrap(),
            "background: #eeeeee; padding: 4px 8px; border-radius: 999px"
        );
    }

    #[test]
    fn dangerous_markup_is_dropped_and_reported() {
        let outcome = import_html(
            r#"<div>
                 <script>alert(1)</script>
                 <iframe src="https://example.com"></iframe>
                 <img src="https://example.com/tracker.png" alt="ok" onerror="x()">
                 <img src="data:image/png;base64,iVBORw0KGgo=" alt="inline">
                 <marquee>Scrolling</marquee>
                 <a href="javascript:alert(1)">Bad</a>
                 <a href="vg-asset:hero-1">Good</a>
               </div>"#,
            None,
        )
        .unwrap();
        let (_, _, children) = find(&outcome, "l1").element().unwrap();
        // script and iframe are gone; marquee is unwrapped into its text child.
        let element_ids: Vec<&str> = children
            .iter()
            .filter(|id| find(&outcome, id).element().is_some())
            .map(|id| id.as_str())
            .collect();
        let tags: Vec<&str> = element_ids
            .iter()
            .map(|id| find(&outcome, id).element().map(|(tag, _, _)| tag).unwrap())
            .collect();
        assert_eq!(tags, vec!["img", "img", "a", "a"]);
        assert!(outcome
            .dropped
            .iter()
            .any(|entry| entry.contains("<script> dropped")));
        assert!(outcome
            .dropped
            .iter()
            .any(|entry| entry.contains("<iframe> dropped")));
        assert!(outcome
            .dropped
            .iter()
            .any(|entry| entry.contains("<marquee> unwrapped")));

        let first_img = find(&outcome, element_ids[0]);
        let (_, attrs, _) = first_img.element().unwrap();
        assert!(!attrs.contains_key("src"));
        assert!(!attrs.contains_key("onerror"));
        assert_eq!(attrs.get("alt").unwrap(), "ok");

        let second_img = find(&outcome, element_ids[1]);
        assert!(second_img
            .element()
            .unwrap()
            .1
            .get("src")
            .unwrap()
            .starts_with("data:image/png;base64,"));

        let bad_link = find(&outcome, element_ids[2]);
        assert!(!bad_link.element().unwrap().1.contains_key("href"));
        let good_link = find(&outcome, element_ids[3]);
        assert_eq!(
            good_link.element().unwrap().1.get("href").unwrap(),
            "vg-asset:hero-1"
        );
    }

    #[test]
    fn inline_svg_keeps_the_subset_and_scopes_ids_and_references() {
        let outcome = import_html(
            r##"<div>
                  <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" onload="x()">
                    <defs><linearGradient id="grad"><stop offset="0" stop-color="#fff"/></linearGradient></defs>
                    <path d="M0 0L24 24Z" fill="url(#grad)" stroke="#111"/>
                    <use xlink:href="#grad"/>
                    <foreignObject width="10" height="10"><div>bad</div></foreignObject>
                    <script>alert(1)</script>
                  </svg>
                </div>"##,
            None,
        )
        .unwrap();
        let (_, _, children) = find(&outcome, "l1").element().unwrap();
        assert_eq!(children.len(), 1);
        let svg = find(&outcome, &children[0]);
        let (tag, attrs, svg_children) = svg.element().unwrap();
        assert_eq!(tag, "svg");
        assert_eq!(attrs.get("viewBox").unwrap(), "0 0 24 24");
        assert!(!attrs.contains_key("onload"));
        // defs, path, use — foreignObject and script dropped.
        assert_eq!(svg_children.len(), 3);

        let defs = find(&outcome, &svg_children[0]);
        let (_, _, defs_children) = defs.element().unwrap();
        let gradient = find(&outcome, &defs_children[0]);
        let (gradient_tag, gradient_attrs, _) = gradient.element().unwrap();
        assert_eq!(gradient_tag, "linearGradient");
        let scoped_gradient = gradient_attrs.get("id").unwrap().clone();
        assert!(scoped_gradient.starts_with("vc.l"), "{scoped_gradient}");

        let path = find(&outcome, &svg_children[1]);
        let (_, path_attrs, _) = path.element().unwrap();
        assert_eq!(
            path_attrs.get("fill").unwrap(),
            &format!("url(#{scoped_gradient})")
        );
        let use_node = find(&outcome, &svg_children[2]);
        let (use_tag, use_attrs, _) = use_node.element().unwrap();
        assert_eq!(use_tag, "use");
        assert_eq!(
            use_attrs.get("href").unwrap(),
            &format!("#{scoped_gradient}")
        );
        assert!(outcome
            .dropped
            .iter()
            .any(|entry| entry.contains("foreignobject")));
        assert!(outcome
            .dropped
            .iter()
            .any(|entry| entry.contains("svg <script>")));
    }

    #[test]
    fn preformatted_text_keeps_its_line_structure() {
        let outcome = import_html("<pre>line one\nline two</pre>", None).unwrap();
        let (_, _, children) = find(&outcome, "l1").element().unwrap();
        assert_eq!(
            find(&outcome, &children[0]),
            &DesignLayer::Text {
                id: "l2".into(),
                text: "line one\nline two".into()
            }
        );
    }

    #[test]
    fn empty_html_produces_an_empty_tree() {
        let outcome = import_html("   ", None).unwrap();
        assert!(outcome.layers.roots.is_empty());
        assert!(outcome.layers.nodes.is_empty());
        assert!(outcome.dropped.is_empty());
    }

    #[test]
    fn oversized_input_is_refused() {
        let html = format!("<div>{}</div>", "x".repeat(MAX_SOURCE_BYTES));
        let error = import_html(&html, None).unwrap_err();
        assert!(error.contains("exceeds"));
    }

    #[test]
    fn deep_nesting_is_refused() {
        let mut html = String::new();
        for _ in 0..(MAX_DEPTH + 4) {
            html.push_str("<div>");
        }
        html.push('x');
        for _ in 0..(MAX_DEPTH + 4) {
            html.push_str("</div>");
        }
        let error = import_html(&html, None).unwrap_err();
        assert!(error.contains("deeper than"));
    }
}
