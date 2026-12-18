//! Deny-by-default allowlists for Design Canvas HTML, attributes, CSS
//! declarations and inline SVG.
//!
//! Everything an agent writes, pastes or imports into a design passes through
//! these rules. The web renderer repeats the attribute and style checks as a
//! second line of defense, so a mistake here never lets markup reach the app
//! DOM unfiltered.

use std::collections::BTreeMap;

use crate::canvas::model::valid_id;

/// Pseudo-URL for a work-owned asset, rewritten by the renderer and export path.
pub const ASSET_URL_PREFIX: &str = "vg-asset:";
/// Custom properties are prefixed so a design cannot shadow app variables.
pub const CUSTOM_PROPERTY_PREFIX: &str = "--vc-";

const MAX_ATTRIBUTE_VALUE_BYTES: usize = 4096;
const MAX_SVG_PATH_BYTES: usize = 64 * 1024;
const MAX_DECLARATION_VALUE_BYTES: usize = 4096;
const MAX_STYLE_BYTES: usize = 16 * 1024;
const MAX_ATTRIBUTES_PER_ELEMENT: usize = 64;

/// Structural and text tags a design layer may use.
pub const ALLOWED_HTML_TAGS: &[&str] = &[
    "a",
    "abbr",
    "article",
    "aside",
    "b",
    "blockquote",
    "br",
    "button",
    "caption",
    "cite",
    "code",
    "col",
    "colgroup",
    "dd",
    "del",
    "div",
    "dl",
    "dt",
    "em",
    "figcaption",
    "figure",
    "footer",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "header",
    "hr",
    "i",
    "img",
    "input",
    "ins",
    "kbd",
    "label",
    "legend",
    "li",
    "main",
    "mark",
    "nav",
    "ol",
    "option",
    "p",
    "pre",
    "q",
    "s",
    "samp",
    "section",
    "select",
    "small",
    "span",
    "strong",
    "sub",
    "sup",
    "table",
    "tbody",
    "td",
    "textarea",
    "tfoot",
    "th",
    "thead",
    "time",
    "tr",
    "u",
    "ul",
    "var",
    "wbr",
];

/// Tags whose whole subtree is dropped: they run, load or embed content.
pub const DROPPED_SUBTREE_TAGS: &[&str] = &[
    "applet", "area", "audio", "base", "canvas", "dialog", "embed", "form", "frame", "frameset",
    "head", "iframe", "link", "map", "math", "meta", "noscript", "object", "param", "portal",
    "script", "slot", "source", "style", "template", "title", "track", "video",
];

/// Attributes accepted on any allowed HTML element.
const GLOBAL_ATTRIBUTES: &[&str] = &[
    "class", "dir", "hidden", "id", "lang", "role", "style", "title",
];

fn tag_attributes(tag: &str) -> &'static [&'static str] {
    match tag {
        "a" => &["href", "rel"],
        "button" => &["disabled", "type"],
        "col" | "colgroup" => &["span"],
        "img" => &["alt", "height", "src", "width"],
        "input" => &[
            "checked",
            "disabled",
            "max",
            "min",
            "name",
            "placeholder",
            "step",
            "type",
            "value",
        ],
        "li" => &["value"],
        "ol" => &["start"],
        "option" => &["disabled", "selected", "value"],
        "select" => &["disabled", "multiple", "name"],
        "td" | "th" => &["colspan", "rowspan"],
        "textarea" => &["cols", "disabled", "name", "placeholder", "rows"],
        "time" => &["datetime"],
        _ => &[],
    }
}

pub fn is_allowed_html_tag(tag: &str) -> bool {
    ALLOWED_HTML_TAGS.contains(&tag)
}

pub fn drops_subtree(tag: &str) -> bool {
    DROPPED_SUBTREE_TAGS.contains(&tag)
}

/// Declarations an inline `<span>` inside a text block may carry: typography
/// only (font, size, weight, style, colour, spacing, line height, case,
/// decoration, text stroke). Backgrounds, padding, layout and positioning
/// belong to a block layer, not to a styled text range.
pub const INLINE_SPAN_TYPOGRAPHY_PROPERTIES: &[&str] = &[
    "color",
    "font",
    "font-family",
    "font-size",
    "font-style",
    "font-weight",
    "letter-spacing",
    "line-height",
    "text-transform",
    "text-decoration",
    "text-decoration-line",
    "text-decoration-style",
    "text-decoration-color",
    "text-decoration-thickness",
    "text-decoration-skip-ink",
    "text-underline-offset",
    "text-underline-position",
    "-webkit-text-stroke",
    "-webkit-text-stroke-width",
    "-webkit-text-stroke-color",
    "paint-order",
];

/// Whether `property` is a declaration a styled text range may carry.
pub fn is_inline_span_typography_property(property: &str) -> bool {
    INLINE_SPAN_TYPOGRAPHY_PROPERTIES.contains(&property)
}

/// Whether an element lays its children out as text flow, where inline spans
/// are styled ranges (typography only), or as separate boxes (flex and grid
/// containers, select/option/textarea content), where a span is a layer of its
/// own and may carry any allowed style.
pub fn text_flow_container(tag: &str, style: Option<&str>) -> bool {
    if matches!(tag, "select" | "option" | "optgroup" | "textarea") {
        return false;
    }
    let Some(style) = style else {
        return true;
    };
    for (property, value, _) in parse_declarations(style) {
        if property.trim().eq_ignore_ascii_case("display") {
            let value = value.to_ascii_lowercase();
            if value.contains("flex") || value.contains("grid") {
                return false;
            }
        }
    }
    true
}

/// Sanitizes an inline `style` attribute for a `<span>` inside a text block:
/// typography declarations only; anything else is dropped and reported.
pub fn sanitize_inline_span_style_attr(style: &str) -> (String, Vec<String>) {
    let mut kept: Vec<String> = Vec::new();
    let mut dropped: Vec<String> = Vec::new();
    let mut bytes = 0usize;
    for (property, value, important) in parse_declarations(style) {
        match sanitize_declaration(&property, &value, important) {
            Ok(declaration) => {
                if !is_inline_span_typography_property(&declaration.property) {
                    dropped.push(format!(
                        "property {:?} dropped (an inline span inside a text block allows typography only)",
                        declaration.property
                    ));
                    continue;
                }
                let inline = declaration.to_inline();
                if bytes + inline.len() + 2 > MAX_STYLE_BYTES {
                    dropped.push(format!(
                        "property {:?} dropped (style limit reached)",
                        property
                    ));
                    continue;
                }
                bytes += inline.len() + 2;
                kept.push(inline);
            }
            Err(reason) => dropped.push(format!("property {:?} dropped ({reason})", property)),
        }
    }
    (kept.join("; "), dropped)
}

/// Sanitizes the attributes of a `<span>` that sits inline inside a text block:
/// only a typography `style`; classes, layer names and other attributes are
/// dropped and reported, matching the rich-text rebuild the editor writes.
pub fn sanitize_inline_span_attributes(attrs: &[(String, String)]) -> AttributeOutcome {
    let mut outcome = AttributeOutcome::default();
    for (raw_name, raw_value) in attrs {
        let name = raw_name.to_ascii_lowercase();
        if name == "style" {
            let (style, dropped) = sanitize_inline_span_style_attr(raw_value);
            for entry in dropped {
                outcome.dropped.push(format!("style on <span>: {entry}"));
            }
            if !style.is_empty() {
                outcome.attributes.insert("style".into(), style);
            }
            continue;
        }
        if name.starts_with("on") {
            outcome.dropped.push(format!(
                "attribute \"{name}\" on <span> dropped (event handler)"
            ));
        } else {
            outcome.dropped.push(format!(
                "attribute \"{name}\" on <span> dropped (an inline span inside a text block allows typography only)"
            ));
        }
    }
    outcome
}

/// Canonical camel-case name of an allowed inline SVG element.
pub fn allowed_svg_tag(tag_lower: &str) -> Option<&'static str> {
    const TAGS: &[&str] = &[
        "svg",
        "g",
        "path",
        "rect",
        "circle",
        "ellipse",
        "line",
        "polyline",
        "polygon",
        "defs",
        "linearGradient",
        "radialGradient",
        "stop",
        "clipPath",
        "mask",
        "title",
        "desc",
        "text",
        "tspan",
        "use",
        "symbol",
        "pattern",
        "marker",
    ];
    TAGS.iter()
        .copied()
        .find(|name| name.eq_ignore_ascii_case(tag_lower))
}

const SVG_ATTRIBUTES: &[&str] = &[
    "cx",
    "cy",
    "d",
    "dx",
    "dy",
    "fill",
    "fill-opacity",
    "fill-rule",
    "font-family",
    "font-size",
    "font-style",
    "font-weight",
    "fr",
    "fx",
    "fy",
    "gradientTransform",
    "gradientUnits",
    "height",
    "href",
    "id",
    "letter-spacing",
    "markerHeight",
    "markerUnits",
    "markerWidth",
    "maskUnits",
    "maskContentUnits",
    "offset",
    "opacity",
    "orient",
    "patternContentUnits",
    "patternUnits",
    "points",
    "preserveAspectRatio",
    "r",
    "refX",
    "refY",
    "rotate",
    "rx",
    "ry",
    "spreadMethod",
    "stop-color",
    "stop-opacity",
    "stroke",
    "stroke-dasharray",
    "stroke-dashoffset",
    "stroke-linecap",
    "stroke-linejoin",
    "stroke-miterlimit",
    "stroke-opacity",
    "stroke-width",
    "text-anchor",
    "textLength",
    "lengthAdjust",
    "transform",
    "viewBox",
    "width",
    "x",
    "x1",
    "x2",
    "y",
    "y1",
    "y2",
    "clip-path",
    "clipPathUnits",
    "clip-rule",
    "color",
    "dominant-baseline",
    "mask",
    "paint-order",
    "vector-effect",
];

/// Whether `name` may appear on the canonical SVG tag `tag`.
pub fn is_allowed_svg_attribute(tag: &str, name: &str) -> bool {
    if GLOBAL_ATTRIBUTES.contains(&name) || is_aria_attribute(name) || name == "data-name" {
        return true;
    }
    if SVG_ATTRIBUTES.contains(&name) {
        return true;
    }
    // `xmlns` is harmless and needed on a standalone <svg> root.
    tag == "svg" && name == "xmlns"
}

fn is_aria_attribute(name: &str) -> bool {
    let Some(rest) = name.strip_prefix("aria-") else {
        return false;
    };
    !rest.is_empty()
        && rest.len() <= 32
        && rest
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
}

fn is_allowed_attribute(tag: &str, name: &str) -> bool {
    GLOBAL_ATTRIBUTES.contains(&name)
        || tag_attributes(tag).contains(&name)
        || is_aria_attribute(name)
        || name == "data-name"
}

/// Result of sanitizing one element's attributes.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct AttributeOutcome {
    pub attributes: BTreeMap<String, String>,
    pub dropped: Vec<String>,
}

/// Validates a URL-bearing attribute value. Only work-owned assets, inline
/// raster images and (outside CSS) same-document anchors are accepted.
pub fn sanitize_url(value: &str) -> Result<String, &'static str> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err("empty URL");
    }
    let lower = trimmed.to_ascii_lowercase();
    if let Some(rest) = lower.strip_prefix(ASSET_URL_PREFIX) {
        if valid_id(rest) {
            return Ok(trimmed.to_string());
        }
        return Err("invalid asset reference");
    }
    if lower.starts_with("data:image/") {
        if is_inline_image(trimmed) {
            return Ok(trimmed.to_string());
        }
        return Err("unsupported data URL");
    }
    if trimmed.starts_with('#') && is_anchor(trimmed) {
        return Ok(trimmed.to_string());
    }
    Err("external or unsupported URL")
}

fn is_inline_image(value: &str) -> bool {
    const PREFIXES: &[&str] = &[
        "data:image/png;base64,",
        "data:image/jpeg;base64,",
        "data:image/gif;base64,",
        "data:image/webp;base64,",
    ];
    let lower = value.to_ascii_lowercase();
    let Some(prefix) = PREFIXES.iter().find(|prefix| lower.starts_with(**prefix)) else {
        return false;
    };
    let payload = &value[prefix.len()..];
    !payload.is_empty()
        && payload.len() <= crate::canvas::model::MAX_ASSET_BYTES
        && payload
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'+' | b'/' | b'='))
}

fn is_anchor(value: &str) -> bool {
    value.len() > 1
        && value.len() <= 128
        && value[1..]
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b':'))
}

/// Sanitizes one attribute value for `tag` and `name`.
fn sanitize_attribute_value(tag: &str, name: &str, value: &str) -> Result<String, String> {
    if value.contains('\0') {
        return Err("contains a NUL character".into());
    }
    match name {
        "href" | "src" => sanitize_url(value).map_err(|reason| reason.to_string()),
        "fill" | "stroke" | "clip-path" | "mask" | "color" => {
            sanitize_paint_value(value).map_err(|reason| reason.to_string())
        }
        "d" | "points" => {
            if value.len() > MAX_SVG_PATH_BYTES {
                return Err("is too long".into());
            }
            if !value.bytes().all(|byte| {
                byte.is_ascii_alphanumeric()
                    || matches!(byte, b'.' | b',' | b'+' | b'-' | b' ' | b'\t' | b'\n')
            }) {
                return Err("contains unsupported characters".into());
            }
            Ok(value.to_string())
        }
        "transform" | "gradientTransform" => {
            if value.len() > MAX_ATTRIBUTE_VALUE_BYTES {
                return Err("is too long".into());
            }
            if !value.bytes().all(|byte| {
                byte.is_ascii_alphanumeric()
                    || matches!(byte, b'.' | b',' | b'(' | b')' | b' ' | b'-' | b'+' | b'%')
            }) {
                return Err("contains unsupported characters".into());
            }
            Ok(value.to_string())
        }
        _ => {
            if value.len() > MAX_ATTRIBUTE_VALUE_BYTES {
                return Err("is too long".into());
            }
            if (tag == "svg" || allowed_svg_tag(tag).is_some())
                && value
                    .bytes()
                    .any(|byte| matches!(byte, b'<' | b'>' | b'{' | b'}' | b'\\'))
            {
                return Err("contains unsupported characters".into());
            }
            Ok(value.to_string())
        }
    }
}

/// Allows plain paint values and internal `url(#id)` references only.
fn sanitize_paint_value(value: &str) -> Result<String, &'static str> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_ATTRIBUTE_VALUE_BYTES {
        return Err("invalid paint value");
    }
    let lower = trimmed.to_ascii_lowercase();
    if let Some(index) = lower.find("url(") {
        // Only one internal fragment reference is accepted.
        let rest = &trimmed[index + 4..];
        let Some(end) = rest.find(')') else {
            return Err("unterminated url()");
        };
        let target = rest[..end].trim().trim_matches(['"', '\'']).trim();
        if !target.starts_with('#') || !is_anchor(target) {
            return Err("external url()");
        }
        if lower[index + 4 + end + 1..].contains("url(") {
            return Err("multiple url() values");
        }
        return Ok(trimmed.to_string());
    }
    if trimmed
        .bytes()
        .any(|byte| matches!(byte, b'<' | b'>' | b'{' | b'}' | b';' | b'\\' | b'@'))
    {
        return Err("unsupported characters in paint value");
    }
    Ok(trimmed.to_string())
}

/// Sanitizes an HTML element's attributes.
pub fn sanitize_html_attributes(tag: &str, attrs: &[(String, String)]) -> AttributeOutcome {
    let mut outcome = AttributeOutcome::default();
    let mut kept = 0usize;
    for (raw_name, raw_value) in attrs {
        let name = raw_name.to_ascii_lowercase();
        if name.starts_with("on") {
            outcome.dropped.push(format!(
                "attribute \"{name}\" on <{tag}> dropped (event handler)"
            ));
            continue;
        }
        if name == "style" {
            let (style, dropped) = sanitize_style_attr(raw_value);
            for entry in dropped {
                outcome.dropped.push(format!("style on <{tag}>: {entry}"));
            }
            if !style.is_empty() && kept < MAX_ATTRIBUTES_PER_ELEMENT {
                outcome.attributes.insert("style".into(), style);
                kept += 1;
            }
            continue;
        }
        if !is_allowed_attribute(tag, &name) {
            outcome.dropped.push(format!(
                "attribute \"{name}\" on <{tag}> dropped (not allowed)"
            ));
            continue;
        }
        if kept >= MAX_ATTRIBUTES_PER_ELEMENT {
            outcome.dropped.push(format!(
                "attribute \"{name}\" on <{tag}> dropped (attribute limit)"
            ));
            continue;
        }
        match sanitize_attribute_value(tag, &name, raw_value) {
            Ok(value) => {
                outcome.attributes.insert(name, value);
                kept += 1;
            }
            Err(reason) => outcome.dropped.push(format!(
                "attribute \"{name}\" on <{tag}> dropped ({reason})"
            )),
        }
    }
    outcome
}

/// Canonical attribute name: folds `xlink:href` into `href` and restores the
/// camel-case spelling of SVG presentation attributes (`viewBox`, `refX`, …).
pub fn canonical_svg_attribute_name(raw: &str) -> String {
    if raw.eq_ignore_ascii_case("xlink:href") {
        return "href".into();
    }
    if let Some(canonical) = SVG_ATTRIBUTES
        .iter()
        .find(|name| name.eq_ignore_ascii_case(raw))
    {
        return (*canonical).to_string();
    }
    raw.to_ascii_lowercase()
}

/// Sanitizes an inline SVG element's attributes. `xlink:href` is folded into
/// `href`; references must point inside the same SVG.
pub fn sanitize_svg_attributes(tag: &str, attrs: &[(String, String)]) -> AttributeOutcome {
    let mut outcome = AttributeOutcome::default();
    let mut kept = 0usize;
    for (raw_name, raw_value) in attrs {
        let name = canonical_svg_attribute_name(raw_name);
        if name.starts_with("on") {
            outcome.dropped.push(format!(
                "attribute \"{name}\" on <{tag}> dropped (event handler)"
            ));
            continue;
        }
        if name == "style" {
            let (style, dropped) = sanitize_style_attr(raw_value);
            for entry in dropped {
                outcome.dropped.push(format!("style on <{tag}>: {entry}"));
            }
            if !style.is_empty() && kept < MAX_ATTRIBUTES_PER_ELEMENT {
                outcome.attributes.insert("style".into(), style);
                kept += 1;
            }
            continue;
        }
        if !is_allowed_svg_attribute(tag, &name) {
            outcome.dropped.push(format!(
                "attribute \"{name}\" on <{tag}> dropped (not allowed)"
            ));
            continue;
        }
        if kept >= MAX_ATTRIBUTES_PER_ELEMENT {
            outcome.dropped.push(format!(
                "attribute \"{name}\" on <{tag}> dropped (attribute limit)"
            ));
            continue;
        }
        let result = if name == "href" {
            let trimmed = raw_value.trim();
            if trimmed.starts_with('#') && is_anchor(trimmed) {
                Ok(trimmed.to_string())
            } else {
                Err("external or unsupported URL".to_string())
            }
        } else {
            sanitize_attribute_value(tag, &name, raw_value)
        };
        match result {
            Ok(value) => {
                outcome.attributes.insert(name, value);
                kept += 1;
            }
            Err(reason) => outcome.dropped.push(format!(
                "attribute \"{name}\" on <{tag}> dropped ({reason})"
            )),
        }
    }
    outcome
}

/// One sanitized CSS declaration. `!important` is tracked for cascade
/// resolution and stripped from the stored inline style.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SanitizedDeclaration {
    pub property: String,
    pub value: String,
    pub important: bool,
}

impl SanitizedDeclaration {
    pub fn to_inline(&self) -> String {
        format!("{}: {}", self.property, self.value)
    }
}

/// Splits a declaration list on `;` outside strings and parentheses, returning
/// `(property, value, important)` triples. Invalid chunks are skipped.
pub fn parse_declarations(source: &str) -> Vec<(String, String, bool)> {
    let mut declarations = Vec::new();
    for chunk in split_top_level(source, b';') {
        let Some((property, value)) = split_first_colon(chunk) else {
            continue;
        };
        let property = property.trim();
        if property.is_empty() {
            continue;
        }
        let mut value = value.trim().to_string();
        let mut important = false;
        if let Some(rest) = strip_important(&value) {
            value = rest;
            important = true;
        }
        if value.is_empty() {
            continue;
        }
        declarations.push((property.to_string(), value, important));
    }
    declarations
}

pub(crate) fn split_top_level(source: &str, separator: u8) -> Vec<&str> {
    let bytes = source.as_bytes();
    let mut parts = Vec::new();
    let mut start = 0usize;
    let mut depth = 0i32;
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
            b'\\' => {
                index += 2;
                continue;
            }
            b'(' => depth += 1,
            b')' => depth = (depth - 1).max(0),
            _ if byte == separator && depth == 0 => {
                parts.push(&source[start..index]);
                start = index + 1;
            }
            _ => {}
        }
        index += 1;
    }
    parts.push(&source[start..]);
    parts
}

fn split_first_colon(chunk: &str) -> Option<(&str, &str)> {
    let bytes = chunk.as_bytes();
    let mut depth = 0i32;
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
            b'(' => depth += 1,
            b')' => depth = (depth - 1).max(0),
            b':' if depth == 0 => return Some((&chunk[..index], &chunk[index + 1..])),
            _ => {}
        }
        index += 1;
    }
    None
}

fn strip_important(value: &str) -> Option<String> {
    let trimmed = value.trim_end();
    let lower = trimmed.to_ascii_lowercase();
    let index = lower.rfind("!important")?;
    if !lower[index + "!important".len()..].trim().is_empty() {
        return None;
    }
    Some(trimmed[..index].trim_end().to_string())
}

const BLOCKED_PROPERTIES: &[&str] = &[
    "-moz-binding",
    "-webkit-app-region",
    "-webkit-user-select",
    "anchor-name",
    "app-region",
    "behavior",
    "container",
    "container-name",
    "container-type",
    "cursor",
    "pointer-events",
    "position-anchor",
    "touch-action",
    "user-select",
    "view-transition-name",
];

const BLOCKED_FUNCTIONS: &[&str] = &[
    "-moz-binding",
    "attr",
    "cross-fade",
    "element",
    "expression",
    "image-set",
    "paint",
    "src",
];

/// Why a declaration was left out.
pub fn sanitize_declaration(
    property: &str,
    value: &str,
    important: bool,
) -> Result<SanitizedDeclaration, String> {
    let raw_property = property.trim();
    let lower = raw_property.to_ascii_lowercase();
    let (property, is_custom) = if let Some(rest) = lower.strip_prefix("--") {
        if rest.is_empty() || rest.len() > 64 {
            return Err("invalid custom property name".into());
        }
        if !rest
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
        {
            return Err("invalid custom property name".into());
        }
        let prefixed = if lower.starts_with(CUSTOM_PROPERTY_PREFIX) {
            lower.clone()
        } else {
            format!("{CUSTOM_PROPERTY_PREFIX}{rest}")
        };
        (prefixed, true)
    } else {
        let valid = !lower.is_empty()
            && lower.len() <= 64
            && lower
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
            && (!lower.starts_with('-') || lower.starts_with("-webkit-"));
        if !valid {
            return Err("invalid property name".into());
        }
        (lower, false)
    };
    if !is_custom && BLOCKED_PROPERTIES.contains(&property.as_str()) {
        return Err("blocked property".into());
    }
    let value = value.trim();
    if value.is_empty() {
        return Err("empty value".into());
    }
    if value.len() > MAX_DECLARATION_VALUE_BYTES {
        return Err("value is too long".into());
    }
    // URLs are rewritten to a normalized quoted form first, so a data URL's
    // `;` and `:` never trip the structural character checks below.
    let rewritten = rewrite_css_urls(value)?;
    if has_unsafe_css_characters(&rewritten) {
        return Err("unsupported characters in value".into());
    }
    if !is_custom {
        if property == "position" && rewritten.trim().eq_ignore_ascii_case("fixed") {
            return Err("fixed positioning is not allowed".into());
        }
        let unquoted = unquoted_text(&rewritten);
        if contains_blocked_function(&unquoted) {
            return Err("blocked CSS function".into());
        }
        if contains_viewport_unit(&unquoted) {
            return Err("viewport units are not allowed".into());
        }
    }
    Ok(SanitizedDeclaration {
        property,
        value: rewritten,
        important,
    })
}

/// Rejects characters that could break out of an inline declaration list or
/// hide rules from review. Quoted strings may hold `;` and `:` (data URLs,
/// `content` text); escapes and control characters are always refused.
fn has_unsafe_css_characters(value: &str) -> bool {
    let bytes = value.as_bytes();
    let mut quote: Option<u8> = None;
    for &byte in bytes {
        if byte == b'\0' || (byte.is_ascii_control() && !matches!(byte, b'\t' | b'\n' | b'\r')) {
            return true;
        }
        if byte == b'\\' {
            return true;
        }
        if let Some(active) = quote {
            if byte == active {
                quote = None;
            }
            continue;
        }
        match byte {
            b'"' | b'\'' => quote = Some(byte),
            b';' | b'{' | b'}' | b'<' | b'>' => return true,
            _ => {}
        }
    }
    false
}

/// The value with quoted strings blanked out, so function and unit checks do
/// not trip over ordinary text in `content`.
fn unquoted_text(value: &str) -> String {
    let mut output = String::with_capacity(value.len());
    let mut quote: Option<char> = None;
    for ch in value.chars() {
        if let Some(active) = quote {
            if ch == active {
                quote = None;
            }
            output.push(' ');
            continue;
        }
        if ch == '"' || ch == '\'' {
            quote = Some(ch);
            output.push(' ');
            continue;
        }
        output.push(ch);
    }
    output
}

fn contains_blocked_function(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    for function in BLOCKED_FUNCTIONS {
        let needle = format!("{function}(");
        let mut from = 0usize;
        while let Some(found) = lower[from..].find(&needle) {
            let at = from + found;
            let boundary = at == 0
                || !matches!(lower.as_bytes()[at - 1], b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_');
            if boundary {
                return true;
            }
            from = at + needle.len();
        }
    }
    false
}

fn contains_viewport_unit(value: &str) -> bool {
    const UNITS: &[&str] = &[
        "vw", "vh", "vmin", "vmax", "vi", "vb", "svw", "svh", "lvw", "lvh", "dvw", "dvh",
    ];
    let bytes = value.as_bytes();
    let mut index = 0usize;
    let mut quote: Option<u8> = None;
    while index < bytes.len() {
        let byte = bytes[index];
        if let Some(active) = quote {
            if byte == active {
                quote = None;
            }
            index += 1;
            continue;
        }
        if byte == b'"' || byte == b'\'' {
            quote = Some(byte);
            index += 1;
            continue;
        }
        if byte.is_ascii_digit() || byte == b'.' {
            // Skip the number, then read its unit.
            let mut cursor = index;
            while cursor < bytes.len()
                && (bytes[cursor].is_ascii_digit()
                    || bytes[cursor] == b'.'
                    || bytes[cursor] == b'%')
            {
                cursor += 1;
            }
            let start = cursor;
            while cursor < bytes.len() && bytes[cursor].is_ascii_alphabetic() {
                cursor += 1;
            }
            if cursor > start {
                let unit = value[start..cursor].to_ascii_lowercase();
                if UNITS.contains(&unit.as_str()) {
                    return true;
                }
            }
            index = cursor.max(index + 1);
            continue;
        }
        index += 1;
    }
    false
}

/// Rewrites `url(...)` values: work assets and inline raster images stay,
/// anything else drops the declaration.
fn rewrite_css_urls(value: &str) -> Result<String, String> {
    let mut output = String::with_capacity(value.len());
    let mut rest = value;
    let mut quote: Option<char> = None;
    while !rest.is_empty() {
        let ch = rest.chars().next().expect("rest is non-empty");
        if let Some(active) = quote {
            output.push(ch);
            if ch == active {
                quote = None;
            }
            rest = &rest[ch.len_utf8()..];
            continue;
        }
        if ch == '"' || ch == '\'' {
            quote = Some(ch);
            output.push(ch);
            rest = &rest[ch.len_utf8()..];
            continue;
        }
        if rest.len() >= 4 && rest.as_bytes()[..4].eq_ignore_ascii_case(b"url(") {
            let after = &rest[4..];
            let bytes = after.as_bytes();
            let mut cursor = 0usize;
            let mut inner_quote: Option<u8> = None;
            let mut closing = None;
            while cursor < bytes.len() {
                let current = bytes[cursor];
                if let Some(active) = inner_quote {
                    if current == active {
                        inner_quote = None;
                    }
                    cursor += 1;
                    continue;
                }
                if current == b'"' || current == b'\'' {
                    inner_quote = Some(current);
                    cursor += 1;
                    continue;
                }
                if current == b')' {
                    closing = Some(cursor);
                    break;
                }
                cursor += 1;
            }
            let Some(end) = closing else {
                return Err("unterminated url()".into());
            };
            let inner = after[..end].trim().trim_matches(['"', '\'']).trim();
            let target =
                sanitize_url(inner).map_err(|reason| format!("url() dropped: {reason}"))?;
            if target.starts_with('#') {
                return Err("url() references must be work assets or inline images".into());
            }
            output.push_str("url(\"");
            output.push_str(&target);
            output.push_str("\")");
            rest = &after[end + 1..];
            continue;
        }
        output.push(ch);
        rest = &rest[ch.len_utf8()..];
    }
    Ok(output)
}

/// Sanitizes an inline `style` attribute value.
pub fn sanitize_style_attr(style: &str) -> (String, Vec<String>) {
    let mut kept: Vec<String> = Vec::new();
    let mut dropped: Vec<String> = Vec::new();
    let mut bytes = 0usize;
    for (property, value, important) in parse_declarations(style) {
        match sanitize_declaration(&property, &value, important) {
            Ok(declaration) => {
                let inline = declaration.to_inline();
                if bytes + inline.len() + 2 > MAX_STYLE_BYTES {
                    dropped.push(format!(
                        "property {:?} dropped (style limit reached)",
                        property
                    ));
                    continue;
                }
                bytes += inline.len() + 2;
                kept.push(inline);
            }
            Err(reason) => dropped.push(format!("property {:?} dropped ({reason})", property)),
        }
    }
    (kept.join("; "), dropped)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn attrs(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
        pairs
            .iter()
            .map(|(name, value)| ((*name).to_string(), (*value).to_string()))
            .collect()
    }

    #[test]
    fn tag_allowlists_separate_allowed_dropped_and_unwrapped() {
        assert!(is_allowed_html_tag("div"));
        assert!(is_allowed_html_tag("button"));
        assert!(!is_allowed_html_tag("script"));
        assert!(drops_subtree("script"));
        assert!(drops_subtree("iframe"));
        assert!(drops_subtree("form"));
        assert!(drops_subtree("style"));
        assert!(!drops_subtree("marquee"));
        assert!(!is_allowed_html_tag("marquee"));
        assert_eq!(allowed_svg_tag("lineargradient"), Some("linearGradient"));
        assert_eq!(allowed_svg_tag("clippath"), Some("clipPath"));
        assert_eq!(allowed_svg_tag("foreignobject"), None);
    }

    #[test]
    fn event_handlers_and_unknown_attributes_are_dropped() {
        let outcome = sanitize_html_attributes(
            "div",
            &attrs(&[
                ("onclick", "alert(1)"),
                ("onmouseover", "x()"),
                ("data-name", "Hero"),
                ("contenteditable", "true"),
                ("class", "card"),
            ]),
        );
        assert_eq!(outcome.attributes.get("data-name").unwrap(), "Hero");
        assert_eq!(outcome.attributes.get("class").unwrap(), "card");
        assert!(!outcome.attributes.contains_key("onclick"));
        assert!(!outcome.attributes.contains_key("contenteditable"));
        assert_eq!(outcome.dropped.len(), 3);
        assert!(outcome
            .dropped
            .iter()
            .any(|entry| entry.contains("event handler")));
    }

    #[test]
    fn hidden_is_allowed_on_html_and_svg_elements() {
        let html = sanitize_html_attributes(
            "div",
            &attrs(&[("hidden", ""), ("data-name", "Hidden card")]),
        );
        assert_eq!(html.attributes.get("hidden").map(String::as_str), Some(""));
        assert_eq!(
            html.attributes.get("data-name").map(String::as_str),
            Some("Hidden card")
        );
        assert!(html.dropped.is_empty());
        let svg = sanitize_svg_attributes("g", &attrs(&[("hidden", "")]));
        assert_eq!(svg.attributes.get("hidden").map(String::as_str), Some(""));
    }

    #[test]
    fn url_attributes_only_accept_owned_assets_inline_images_and_anchors() {
        assert!(sanitize_url("vg-asset:hero-1").is_ok());
        assert!(sanitize_url("data:image/png;base64,iVBORw0KGgo=").is_ok());
        assert!(sanitize_url("#section-1").is_ok());

        for bad in [
            "https://example.com/a.png",
            "http://example.com/a.png",
            "javascript:alert(1)",
            "data:text/html;base64,PHNjcmlwdD4=",
            "data:image/svg+xml;base64,PHN2Zz4=",
            "//cdn.example.com/a.png",
            "vg-asset:bad id",
            "",
        ] {
            assert!(sanitize_url(bad).is_err(), "{bad} should be rejected");
        }

        let outcome = sanitize_html_attributes(
            "img",
            &attrs(&[
                ("src", "https://example.com/a.png"),
                ("alt", "Hero"),
                ("width", "320"),
            ]),
        );
        assert!(!outcome.attributes.contains_key("src"));
        assert_eq!(outcome.attributes.get("alt").unwrap(), "Hero");
        assert!(outcome.dropped.iter().any(|entry| entry.contains("src")));
    }

    #[test]
    fn css_declarations_filter_properties_functions_urls_and_units() {
        let kept = sanitize_declaration("background-color", "#ff0000", true).unwrap();
        assert_eq!(kept.property, "background-color");
        assert_eq!(kept.value, "#ff0000");
        assert!(kept.important);
        assert_eq!(kept.to_inline(), "background-color: #ff0000");

        let asset =
            sanitize_declaration("background-image", "url(vg-asset:hero-1)", false).unwrap();
        assert_eq!(asset.value, "url(\"vg-asset:hero-1\")");

        let custom = sanitize_declaration("--brand", "#ff0000", false).unwrap();
        assert_eq!(custom.property, "--vc-brand");
        let already_prefixed = sanitize_declaration("--vc-brand", "#ff0000", false).unwrap();
        assert_eq!(already_prefixed.property, "--vc-brand");

        for (property, value) in [
            ("cursor", "pointer"),
            ("pointer-events", "auto"),
            ("-webkit-app-region", "drag"),
            ("app-region", "drag"),
            ("background-image", "url(https://example.com/a.png)"),
            ("background", "image-set(url(a.png) 1x)"),
            ("width", "expression(alert(1))"),
            ("content", "attr(data-x)"),
            ("width", "100vw"),
            ("height", "50vh"),
            ("position", "fixed"),
            ("color", "red; background: blue"),
            ("color", "red } body {"),
            ("color", "red\\65 xpression"),
            ("-moz-binding", "url(x)"),
            ("-o-link", "x"),
            ("", "red"),
            ("color", ""),
        ] {
            assert!(
                sanitize_declaration(property, value, false).is_err(),
                "{property}: {value} should be rejected"
            );
        }

        let ok = sanitize_declaration("width", "calc(100% - 16px)", false).unwrap();
        assert_eq!(ok.value, "calc(100% - 16px)");
        let var = sanitize_declaration("color", "var(--vc-brand)", false).unwrap();
        assert_eq!(var.value, "var(--vc-brand)");
    }

    #[test]
    fn style_attribute_reports_each_dropped_declaration() {
        let (style, dropped) = sanitize_style_attr(
            "color: #111; cursor: pointer; background-image: url(https://evil.test/x.png); --gap: 8px; padding: 4px !important",
        );
        assert_eq!(style, "color: #111; --vc-gap: 8px; padding: 4px");
        assert_eq!(dropped.len(), 2);
        assert!(dropped[0].contains("cursor"));
        assert!(dropped[1].contains("background-image"));
    }

    #[test]
    fn style_attribute_quotes_and_data_urls_survive_parsing() {
        let (style, dropped) = sanitize_style_attr(
            "background-image: url('data:image/png;base64,iVBORw0KGgo='); content: \"a;b:c\"",
        );
        assert!(dropped.is_empty(), "{dropped:?}");
        assert_eq!(
            style,
            "background-image: url(\"data:image/png;base64,iVBORw0KGgo=\"); content: \"a;b:c\""
        );
    }

    #[test]
    fn svg_attributes_drop_events_external_refs_and_foreign_constructs() {
        let outcome = sanitize_svg_attributes(
            "svg",
            &attrs(&[
                ("viewBox", "0 0 24 24"),
                ("xmlns", "http://www.w3.org/2000/svg"),
                ("onload", "alert(1)"),
                ("href", "https://example.com/icon.svg"),
                ("xlink:href", "#gradient-1"),
                ("fill", "url(#gradient-1)"),
            ]),
        );
        assert_eq!(outcome.attributes.get("viewBox").unwrap(), "0 0 24 24");
        assert_eq!(outcome.attributes.get("href").unwrap(), "#gradient-1");
        assert_eq!(outcome.attributes.get("fill").unwrap(), "url(#gradient-1)");
        assert!(!outcome.attributes.contains_key("onload"));
        assert!(outcome.dropped.iter().any(|entry| entry.contains("onload")));

        let external_fill = sanitize_svg_attributes(
            "path",
            &attrs(&[
                ("d", "M0 0L10 10Z"),
                ("fill", "url(https://evil.test/x.svg#a)"),
            ]),
        );
        assert!(external_fill.attributes.contains_key("d"));
        assert!(!external_fill.attributes.contains_key("fill"));

        let bad_path = sanitize_svg_attributes("path", &attrs(&[("d", "M0 0 <script>")]));
        assert!(!bad_path.attributes.contains_key("d"));

        let bad_tag = sanitize_svg_attributes("foreignObject", &attrs(&[("onclick", "x()")]));
        assert!(!bad_tag.attributes.contains_key("onclick"));
    }

    #[test]
    fn paint_values_accept_internal_references_only() {
        assert!(sanitize_paint_value("#fff").is_ok());
        assert!(sanitize_paint_value("currentColor").is_ok());
        assert!(sanitize_paint_value("url(#grad-1)").is_ok());
        assert!(sanitize_paint_value("url('#grad-1')").is_ok());
        assert!(sanitize_paint_value("url(https://example.com/x)").is_err());
        assert!(sanitize_paint_value("url(#a) url(#b)").is_err());
        assert!(sanitize_paint_value("red; background: blue").is_err());
    }

    #[test]
    fn rich_text_inline_tags_and_formatting_declarations_are_preserved() {
        for tag in ["span", "strong", "em", "b", "i", "u", "s", "mark", "small"] {
            assert!(is_allowed_html_tag(tag), "inline tag {tag} must be allowed");
        }
        let outcome = sanitize_html_attributes(
            "span",
            &attrs(&[
                ("style", "font-weight: 700; font-style: italic; text-decoration: underline; color: #ff0000"),
                ("onclick", "alert(1)"),
                ("data-name", "Emphasis"),
            ]),
        );
        let style = outcome.attributes.get("style").expect("style kept");
        assert!(style.contains("font-weight: 700"), "{style}");
        assert!(style.contains("font-style: italic"), "{style}");
        assert!(style.contains("text-decoration: underline"), "{style}");
        assert!(style.contains("color: #ff0000"), "{style}");
        assert!(!outcome.attributes.contains_key("onclick"));

        let (style, dropped) = sanitize_style_attr(
            "font-weight: 600; text-decoration-line: line-through; -webkit-text-stroke: 1px #000; text-shadow: 0 1px 2px rgba(0, 0, 0, 0.4); box-shadow: inset 0 1px 0 #fff; filter: blur(2px)",
        );
        assert!(dropped.is_empty(), "{dropped:?}");
        assert!(style.contains("font-weight: 600"));
        assert!(style.contains("text-decoration-line: line-through"));
        assert!(style.contains("-webkit-text-stroke: 1px #000"));
        assert!(style.contains("text-shadow: 0 1px 2px rgba(0, 0, 0, 0.4)"));
        assert!(style.contains("box-shadow: inset 0 1px 0 #fff"));
        assert!(style.contains("filter: blur(2px)"));
    }

    #[test]
    fn inline_span_styles_allow_typography_only() {
        let (style, dropped) = sanitize_inline_span_style_attr(
            "font-weight: 700; color: #2F6F4E; letter-spacing: 0.02em; line-height: 28px; text-transform: uppercase; -webkit-text-stroke: 1px #000; background: #ffeeee; padding: 4px 8px; display: block; border-radius: 999px; --vc-gap: 8px",
        );
        assert_eq!(
            style,
            "font-weight: 700; color: #2F6F4E; letter-spacing: 0.02em; line-height: 28px; text-transform: uppercase; -webkit-text-stroke: 1px #000"
        );
        for property in [
            "background",
            "padding",
            "display",
            "border-radius",
            "--vc-gap",
        ] {
            assert!(
                dropped
                    .iter()
                    .any(|entry| entry.contains(property) && entry.contains("typography only")),
                "{property}: {dropped:?}"
            );
        }

        let outcome = sanitize_inline_span_attributes(&attrs(&[
            ("class", "hot"),
            ("data-name", "Speed"),
            ("style", "color: #111111; background: #000000"),
        ]));
        assert_eq!(outcome.attributes.get("style").unwrap(), "color: #111111");
        assert!(!outcome.attributes.contains_key("class"));
        assert!(!outcome.attributes.contains_key("data-name"));
        assert!(outcome
            .dropped
            .iter()
            .any(|entry| entry.contains("class") && entry.contains("typography only")));
        assert!(outcome
            .dropped
            .iter()
            .any(|entry| entry.contains("data-name") && entry.contains("typography only")));
    }

    #[test]
    fn text_flow_containers_exclude_flex_grid_and_form_controls() {
        assert!(text_flow_container("p", None));
        assert!(text_flow_container(
            "div",
            Some("padding: 8px; color: #111")
        ));
        assert!(!text_flow_container("div", Some("display: flex; gap: 8px")));
        assert!(!text_flow_container("span", Some("display: inline-grid")));
        assert!(!text_flow_container("select", None));
        assert!(!text_flow_container("option", None));
        assert!(!text_flow_container("textarea", None));
    }
}
