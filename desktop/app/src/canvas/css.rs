//! Import-time CSS cascade resolution.
//!
//! Agent stylesheets are resolved once, when a frame is imported, into inline
//! declarations on the layer model. Rules that only make sense in a live
//! browser (dynamic pseudo-classes, pseudo-elements, at-rules) are dropped and
//! reported; declarations pass the sanitizer before they can win the cascade.

use std::collections::{HashMap, HashSet};

use dom_query::{Document, Matcher, NodeId};

use crate::canvas::sanitize::{parse_declarations, sanitize_declaration, split_top_level};

const MAX_SELECTOR_BYTES: usize = 512;

#[derive(Clone, Debug)]
struct Rule {
    selector: String,
    specificity: (u32, u32, u32),
    declarations: Vec<(String, String, bool)>,
}

#[derive(Clone, Debug)]
struct Candidate {
    property: String,
    value: String,
    important: bool,
    inline: bool,
    specificity: u64,
    order: usize,
    origin: String,
}

fn rank(candidate: &Candidate) -> (u8, u8, u64, usize) {
    (
        u8::from(candidate.important),
        u8::from(candidate.inline),
        candidate.specificity,
        candidate.order,
    )
}

fn pack_specificity((ids, classes, tags): (u32, u32, u32)) -> u64 {
    u64::from(ids) * 1_000_000 + u64::from(classes) * 1_000 + u64::from(tags)
}

/// Parses a stylesheet into flat rules. At-rules and unsupported selectors are
/// reported and skipped; declarations are kept raw until they are matched.
fn parse_rules(source: &str, dropped: &mut Vec<String>) -> Vec<Rule> {
    let cleaned = strip_comments(source);
    let bytes = cleaned.as_bytes();
    let mut rules = Vec::new();
    let mut index = 0usize;
    while index < bytes.len() {
        // Skip whitespace between rules.
        while index < bytes.len() && bytes[index].is_ascii_whitespace() {
            index += 1;
        }
        if index >= bytes.len() {
            break;
        }
        if bytes[index] == b'@' {
            let start = index;
            let mut cursor = index;
            while cursor < bytes.len() && bytes[cursor] != b'{' && bytes[cursor] != b';' {
                cursor += 1;
            }
            if cursor >= bytes.len() || bytes[cursor] == b';' {
                let name = at_rule_name(&cleaned[start..cursor.min(cleaned.len())]);
                dropped.push(format!(
                    "at-rule \"@{name}\" dropped (not supported at import)"
                ));
                index = (cursor + 1).min(bytes.len());
                continue;
            }
            let end = skip_block(&cleaned, cursor);
            let name = at_rule_name(&cleaned[start..cursor]);
            dropped.push(format!(
                "at-rule \"@{name}\" dropped (not supported at import)"
            ));
            index = end;
            continue;
        }
        let selector_start = index;
        let mut cursor = index;
        while cursor < bytes.len() && bytes[cursor] != b'{' {
            cursor += 1;
        }
        if cursor >= bytes.len() {
            // Trailing text without a block: nothing can match it.
            break;
        }
        let selector_list = cleaned[selector_start..cursor].trim();
        let end = skip_block(&cleaned, cursor);
        let body = &cleaned[cursor + 1..end.saturating_sub(1).max(cursor + 1)];
        index = end;
        if selector_list.is_empty() {
            continue;
        }
        let declarations = parse_declarations(body);
        if declarations.is_empty() {
            continue;
        }
        for raw_selector in split_top_level(selector_list, b',') {
            let selector = raw_selector.trim();
            if selector.is_empty() {
                continue;
            }
            if selector.len() > MAX_SELECTOR_BYTES {
                dropped.push(format!(
                    "selector \"{}\" dropped (selector is too long)",
                    preview(selector)
                ));
                continue;
            }
            if contains_dynamic_selector(selector) {
                dropped.push(format!(
                    "selector \"{selector}\" dropped (dynamic or unsupported)"
                ));
                continue;
            }
            let Some(specificity) = selector_specificity(selector) else {
                dropped.push(format!(
                    "selector \"{selector}\" dropped (unsupported syntax)"
                ));
                continue;
            };
            if Matcher::new(selector).is_err() {
                dropped.push(format!(
                    "selector \"{selector}\" dropped (invalid selector)"
                ));
                continue;
            }
            rules.push(Rule {
                selector: selector.to_string(),
                specificity,
                declarations: declarations.clone(),
            });
        }
    }
    rules
}

fn at_rule_name(header: &str) -> String {
    header
        .trim_start_matches('@')
        .split(|c: char| c.is_ascii_whitespace() || c == '(' || c == '{')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase()
}

fn preview(selector: &str) -> String {
    selector.chars().take(60).collect()
}

/// Index just past the `}` matching the `{` at `open`, respecting strings.
fn skip_block(source: &str, open: usize) -> usize {
    let bytes = source.as_bytes();
    let mut depth = 0i32;
    let mut quote: Option<u8> = None;
    let mut index = open;
    while index < bytes.len() {
        let byte = bytes[index];
        if let Some(active) = quote {
            if byte == b'\\' {
                index += 2;
                continue;
            }
            if byte == active {
                quote = None;
            }
            index += 1;
            continue;
        }
        match byte {
            b'"' | b'\'' => quote = Some(byte),
            b'\\' => {
                index += 2;
                continue;
            }
            b'{' => depth += 1,
            b'}' => {
                depth -= 1;
                if depth == 0 {
                    return index + 1;
                }
            }
            _ => {}
        }
        index += 1;
    }
    bytes.len()
}

fn strip_comments(source: &str) -> String {
    let mut output = String::with_capacity(source.len());
    let mut chars = source.chars().peekable();
    let mut quote: Option<char> = None;
    while let Some(ch) = chars.next() {
        if let Some(active) = quote {
            output.push(ch);
            if ch == '\\' {
                if let Some(next) = chars.next() {
                    output.push(next);
                }
                continue;
            }
            if ch == active {
                quote = None;
            }
            continue;
        }
        if ch == '"' || ch == '\'' {
            quote = Some(ch);
            output.push(ch);
            continue;
        }
        if ch == '/' && chars.peek() == Some(&'*') {
            chars.next();
            let mut previous = '\0';
            for current in chars.by_ref() {
                if previous == '*' && current == '/' {
                    break;
                }
                previous = current;
            }
            continue;
        }
        output.push(ch);
    }
    output
}

/// Selectors with pseudo-classes or pseudo-elements are dynamic (`:hover`,
/// `:focus`, `::before`, `:nth-child(...)`) and cannot be resolved to one
/// static inline style.
fn contains_dynamic_selector(selector: &str) -> bool {
    let bytes = selector.as_bytes();
    let mut quote: Option<u8> = None;
    let mut index = 0usize;
    while index < bytes.len() {
        let byte = bytes[index];
        if let Some(active) = quote {
            if byte == b'\\' {
                index += 2;
                continue;
            }
            if byte == active {
                quote = None;
            }
            index += 1;
            continue;
        }
        match byte {
            b'"' | b'\'' => quote = Some(byte),
            b':' => return true,
            b'\\' => return true,
            _ => {}
        }
        index += 1;
    }
    false
}

/// Specificity `(ids, classes/attributes, tags)` for simple selectors with
/// descendant, child and sibling combinators. Returns `None` for syntax this
/// resolver does not understand, so the rule is reported instead of guessed.
fn selector_specificity(selector: &str) -> Option<(u32, u32, u32)> {
    let mut ids = 0u32;
    let mut classes = 0u32;
    let mut tags = 0u32;
    let bytes = selector.as_bytes();
    let mut index = 0usize;
    let mut expect_simple = true;
    while index < bytes.len() {
        let byte = bytes[index];
        if byte.is_ascii_whitespace() {
            index += 1;
            continue;
        }
        if matches!(byte, b'>' | b'+' | b'~') {
            if expect_simple {
                return None;
            }
            expect_simple = true;
            index += 1;
            continue;
        }
        if matches!(byte, b'<' | b'{' | b'}' | b';' | b',' | b':') {
            return None;
        }
        match byte {
            b'*' => {
                index += 1;
            }
            b'#' | b'.' => {
                let start = index + 1;
                let mut cursor = start;
                while cursor < bytes.len() && is_ident_byte(bytes[cursor]) {
                    cursor += 1;
                }
                if cursor == start {
                    return None;
                }
                if byte == b'#' {
                    ids += 1;
                } else {
                    classes += 1;
                }
                index = cursor;
            }
            b'[' => {
                let mut cursor = index + 1;
                let mut quote: Option<u8> = None;
                let mut closed = false;
                while cursor < bytes.len() {
                    let current = bytes[cursor];
                    if let Some(active) = quote {
                        if current == b'\\' {
                            cursor += 2;
                            continue;
                        }
                        if current == active {
                            quote = None;
                        }
                    } else if current == b'"' || current == b'\'' {
                        quote = Some(current);
                    } else if current == b']' {
                        closed = true;
                        cursor += 1;
                        break;
                    } else if matches!(current, b'<' | b'>' | b'{' | b'}' | b';') {
                        return None;
                    }
                    cursor += 1;
                }
                if !closed {
                    return None;
                }
                classes += 1;
                index = cursor;
            }
            _ if is_ident_byte(byte) => {
                let start = index;
                let mut cursor = start;
                while cursor < bytes.len() && is_ident_byte(bytes[cursor]) {
                    cursor += 1;
                }
                tags += 1;
                index = cursor;
            }
            _ => return None,
        }
        expect_simple = false;
    }
    if expect_simple {
        return None;
    }
    Some((ids, classes, tags))
}

fn is_ident_byte(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_'
}

/// Resolves `sheets` (in order) onto `doc`'s elements as inline `style`
/// attributes. The caller then walks the DOM into the layer model.
pub fn resolve_styles(doc: &Document, sheets: &[String], dropped: &mut Vec<String>) {
    let mut candidates: HashMap<NodeId, Vec<Candidate>> = HashMap::new();
    let mut order = 0usize;
    let mut reported: HashSet<String> = HashSet::new();
    for sheet in sheets {
        let rules = parse_rules(sheet, dropped);
        for rule in rules {
            let Ok(matcher) = Matcher::new(&rule.selector) else {
                continue;
            };
            let selection = doc.select_matcher(&matcher);
            for node in selection.nodes() {
                let entry = candidates.entry(node.id).or_default();
                for (property, value, important) in &rule.declarations {
                    entry.push(Candidate {
                        property: property.clone(),
                        value: value.clone(),
                        important: *important,
                        inline: false,
                        specificity: pack_specificity(rule.specificity),
                        order,
                        origin: rule.selector.clone(),
                    });
                    order += 1;
                }
            }
            order += 1;
        }
    }

    let elements = doc.select("*");
    let nodes: Vec<_> = elements.nodes().to_vec();
    for node in nodes {
        let mut entries = candidates.remove(&node.id).unwrap_or_default();
        if let Some(inline) = node.attr("style") {
            let mut inline_order = order;
            for (property, value, important) in parse_declarations(&inline) {
                entries.push(Candidate {
                    property,
                    value,
                    important,
                    inline: true,
                    specificity: 0,
                    order: inline_order,
                    origin: "inline style".into(),
                });
                inline_order += 1;
            }
            order = inline_order;
        }
        if entries.is_empty() {
            continue;
        }
        let mut winners: HashMap<String, Candidate> = HashMap::new();
        for candidate in entries {
            let sanitized = match sanitize_declaration(
                &candidate.property,
                &candidate.value,
                candidate.important,
            ) {
                Ok(declaration) => declaration,
                Err(reason) => {
                    let message = format!(
                        "{}: property {:?} dropped ({reason})",
                        candidate.origin, candidate.property
                    );
                    if reported.insert(message.clone()) {
                        dropped.push(message);
                    }
                    continue;
                }
            };
            let winner = Candidate {
                property: sanitized.property,
                value: sanitized.value,
                important: sanitized.important,
                ..candidate
            };
            let replace = match winners.get(&winner.property) {
                Some(existing) => rank(&winner) > rank(existing),
                None => true,
            };
            if replace {
                winners.insert(winner.property.clone(), winner);
            }
        }
        let mut ordered: Vec<Candidate> = winners.into_values().collect();
        ordered.sort_by_key(rank);
        let mut style = String::new();
        for candidate in ordered {
            let declaration = format!("{}: {}", candidate.property, candidate.value);
            if style.len() + declaration.len() + 2 > crate::canvas::model::MAX_FRAME_STYLE_BYTES {
                let message = format!(
                    "style on <{}> truncated (style limit reached)",
                    node.node_name().unwrap_or_default()
                );
                if reported.insert(message.clone()) {
                    dropped.push(message);
                }
                break;
            }
            if !style.is_empty() {
                style.push_str("; ");
            }
            style.push_str(&declaration);
        }
        if style.is_empty() {
            node.remove_attr("style");
        } else {
            node.set_attr("style", &style);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn style_of(doc: &Document, selector: &str) -> Option<String> {
        doc.select_single(selector)
            .attr("style")
            .map(|value| value.to_string())
    }

    #[test]
    fn class_tag_id_and_descendant_rules_resolve_to_inline_styles() {
        let doc = Document::from(
            "<body><div class=\"card\" id=\"hero\"><p class=\"title\">Hi</p></div></body>",
        );
        let mut dropped = Vec::new();
        resolve_styles(
            &doc,
            &[".card { padding: 16px; background-color: #ffffff } p.title { color: #111111 } #hero { border-radius: 8px } div p { margin: 0 }".into()],
            &mut dropped,
        );
        assert!(dropped.is_empty(), "{dropped:?}");
        let card = style_of(&doc, ".card").unwrap();
        assert!(card.contains("padding: 16px"));
        assert!(card.contains("background-color: #ffffff"));
        assert!(card.contains("border-radius: 8px"));
        let title = style_of(&doc, "p.title").unwrap();
        assert!(title.contains("color: #111111"));
        assert!(title.contains("margin: 0"));
    }

    #[test]
    fn specificity_and_importance_decide_winners() {
        let doc = Document::from("<body><p class=\"lead\" id=\"intro\">Hi</p></body>");
        let mut dropped = Vec::new();
        resolve_styles(
            &doc,
            &["p { color: red } .lead { color: green } #intro { color: blue } p { color: yellow !important }".into()],
            &mut dropped,
        );
        assert!(dropped.is_empty(), "{dropped:?}");
        let style = style_of(&doc, "p").unwrap();
        // The important tag rule beats the more specific normal rules.
        assert!(style.contains("color: yellow"), "{style}");
        assert!(!style.contains("blue"));
    }

    #[test]
    fn inline_style_beats_stylesheet_rules_but_not_important_rules() {
        let doc = Document::from(
            "<body><p class=\"lead\" style=\"color: purple\">Hi</p><span style=\"margin: 4px\"></span></body>",
        );
        let mut dropped = Vec::new();
        resolve_styles(
            &doc,
            &[".lead { color: red; font-size: 14px } span { margin: 8px !important }".into()],
            &mut dropped,
        );
        let style = style_of(&doc, "p").unwrap();
        assert!(style.contains("color: purple"), "{style}");
        assert!(style.contains("font-size: 14px"), "{style}");
        let span = style_of(&doc, "span").unwrap();
        assert!(span.contains("margin: 8px"), "{span}");
    }

    #[test]
    fn dynamic_selectors_at_rules_and_bad_syntax_are_dropped_and_reported() {
        let doc = Document::from("<body><a class=\"link\" href=\"#\">x</a></body>");
        let mut dropped = Vec::new();
        resolve_styles(
            &doc,
            &[
                "@media (max-width: 600px) { a { color: red } }".into(),
                "@keyframes spin { from { opacity: 0 } to { opacity: 1 } }".into(),
                "a:hover { color: red }".into(),
                "a::before { content: \"x\" }".into(),
                "a > > b { color: red }".into(),
                ".link { color: #222222 }".into(),
            ],
            &mut dropped,
        );
        assert!(dropped.iter().any(|entry| entry.contains("@media")));
        assert!(dropped.iter().any(|entry| entry.contains("@keyframes")));
        assert!(dropped.iter().any(|entry| entry.contains("a:hover")));
        assert!(dropped.iter().any(|entry| entry.contains("a::before")));
        let style = style_of(&doc, "a").unwrap();
        assert_eq!(style, "color: #222222");
    }

    #[test]
    fn refused_declarations_never_reach_the_element() {
        let doc = Document::from("<body><div class=\"box\"></div></body>");
        let mut dropped = Vec::new();
        resolve_styles(
            &doc,
            &[".box { background-image: url(https://evil.test/a.png); cursor: pointer; width: 100vw; padding: 8px; --brand: #ff0000 }".into()],
            &mut dropped,
        );
        let style = style_of(&doc, ".box").unwrap();
        assert_eq!(style, "padding: 8px; --vc-brand: #ff0000");
        assert!(dropped
            .iter()
            .any(|entry| entry.contains("background-image")));
        assert!(dropped.iter().any(|entry| entry.contains("cursor")));
        assert!(dropped.iter().any(|entry| entry.contains("width")));
        assert!(dropped.iter().any(|entry| entry.contains(".box")));
    }

    #[test]
    fn comments_and_quoted_semicolons_parse_cleanly() {
        let doc = Document::from("<body><p class=\"note\">x</p></body>");
        let mut dropped = Vec::new();
        resolve_styles(
            &doc,
            &[
                "/* header */ .note { content: \"a;b:c\"; color: #333333; /* inline */ font-size: 12px }".into(),
            ],
            &mut dropped,
        );
        assert!(dropped.is_empty(), "{dropped:?}");
        let style = style_of(&doc, "p").unwrap();
        assert!(style.contains("content: \"a;b:c\""), "{style}");
        assert!(style.contains("color: #333333"));
        assert!(style.contains("font-size: 12px"));
    }

    #[test]
    fn specificity_packing_orders_ids_over_classes_over_tags() {
        assert!(pack_specificity((1, 0, 0)) > pack_specificity((0, 10, 10)));
        assert!(pack_specificity((0, 1, 0)) > pack_specificity((0, 0, 10)));
        assert_eq!(selector_specificity("#a .b span"), Some((1, 1, 1)));
        assert_eq!(
            selector_specificity("ul > li[data-x=\"1\"]"),
            Some((0, 1, 2))
        );
        assert_eq!(selector_specificity("*"), Some((0, 0, 0)));
        assert_eq!(selector_specificity("div + p ~ span"), Some((0, 0, 3)));
        assert_eq!(selector_specificity("a:focus"), None);
        assert_eq!(selector_specificity("a > > b"), None);
    }
}
