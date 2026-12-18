//! Code export for Design Canvas: React inline-style and Tailwind components
//! generated from the validated layer tree.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::canvas::model::{CanvasVariable, DesignFrame, DesignLayer};
use crate::canvas::sanitize::parse_declarations;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CodeFormat {
    ReactInline,
    Tailwind,
}

const VOID_ELEMENTS: &[&str] = &["br", "hr", "img", "input", "col", "wbr"];
const BOOLEAN_ATTRIBUTES: &[&str] = &[
    "disabled", "checked", "selected", "multiple", "inert", "required", "readonly", "hidden",
];

/// Generates a React component for a frame or subtree.
pub fn export_code(
    frame: &DesignFrame,
    format: CodeFormat,
    root_id: Option<&str>,
) -> Result<String, String> {
    export_code_with_variables(frame, format, root_id, &[])
}

/// `:root { --name: value; }` block for work-level design tokens. Returns an
/// empty string when the work has no variables.
pub fn tokens_css(variables: &[CanvasVariable]) -> String {
    if variables.is_empty() {
        return String::new();
    }
    let mut lines = vec![":root {".to_string()];
    for variable in variables {
        lines.push(format!("  --{}: {};", variable.name, variable.value.trim()));
    }
    lines.push("}".to_string());
    format!("{}\n", lines.join("\n"))
}

fn token_references(variables: &[CanvasVariable]) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for variable in variables {
        let reference = format!("var(--{})", variable.name);
        let value = variable.value.trim();
        map.entry(value.to_string())
            .or_insert_with(|| reference.clone());
        map.entry(value.to_ascii_lowercase())
            .or_insert_with(|| reference.clone());
    }
    map
}

fn apply_token(value: &str, tokens: &HashMap<String, String>) -> String {
    let trimmed = value.trim();
    if let Some(reference) = tokens.get(trimmed) {
        return reference.clone();
    }
    if let Some(reference) = tokens.get(&trimmed.to_ascii_lowercase()) {
        return reference.clone();
    }
    trimmed.to_string()
}

/// Generates a React component for a frame or subtree, replacing declaration
/// values that match a work variable with `var(--name)` and documenting the
/// `:root` token block above the component.
pub fn export_code_with_variables(
    frame: &DesignFrame,
    format: CodeFormat,
    root_id: Option<&str>,
    variables: &[CanvasVariable],
) -> Result<String, String> {
    let tokens = token_references(variables);
    let index: HashMap<&str, &DesignLayer> = frame
        .layers
        .nodes
        .iter()
        .map(|node| (node.id(), node))
        .collect();
    let roots: Vec<String> = match root_id {
        Some(id) => {
            if !index.contains_key(id) {
                return Err(format!("Layer {id} not found"));
            }
            vec![id.to_string()]
        }
        None => frame.layers.roots.clone(),
    };
    let name = component_name(&frame.title);
    let mut lines: Vec<String> = Vec::new();
    let css = tokens_css(variables);
    if !css.is_empty() {
        lines.push("/*".to_string());
        lines.push("Design tokens (add to your global CSS):".to_string());
        for line in css.trim_end().lines() {
            lines.push(line.to_string());
        }
        lines.push("*/".to_string());
    }
    lines.push(format!("export default function {name}() {{"));
    lines.push("  return (".to_string());
    if roots.is_empty() {
        lines.push("    null".into());
    } else if roots.len() == 1 {
        write_node(&index, &roots[0], format, 2, &tokens, &mut lines);
    } else {
        lines.push("    <>".into());
        for root in &roots {
            write_node(&index, root, format, 3, &tokens, &mut lines);
        }
        lines.push("    </>".into());
    }
    lines.push("  );".into());
    lines.push("}".into());
    Ok(format!("{}\n", lines.join("\n")))
}

pub fn component_name(title: &str) -> String {
    let mut name = String::new();
    for word in title.split(|c: char| !c.is_ascii_alphanumeric()) {
        if word.is_empty() {
            continue;
        }
        let mut chars = word.chars();
        if let Some(first) = chars.next() {
            name.push(first.to_ascii_uppercase());
            name.extend(chars.map(|c| c.to_ascii_lowercase()));
        }
    }
    if name.is_empty() || name.as_bytes()[0].is_ascii_digit() {
        format!("Design{name}")
    } else {
        name
    }
}

fn write_node(
    index: &HashMap<&str, &DesignLayer>,
    id: &str,
    format: CodeFormat,
    depth: usize,
    tokens: &HashMap<String, String>,
    lines: &mut Vec<String>,
) {
    let Some(node) = index.get(id) else {
        return;
    };
    let indent = "  ".repeat(depth);
    match node {
        DesignLayer::Text { text, .. } => {
            lines.push(format!("{indent}{}", jsx_text(text)));
        }
        DesignLayer::Element {
            tag,
            attributes,
            children,
            ..
        } => {
            let is_svg = is_svg_tag(tag);
            let opening = element_opening(tag, attributes, format, is_svg, tokens);
            let is_void = !is_svg && VOID_ELEMENTS.contains(&tag.as_str());
            if children.is_empty() {
                if is_void || is_svg {
                    lines.push(format!("{indent}<{opening} />"));
                } else {
                    lines.push(format!("{indent}<{opening}></{tag}>"));
                }
                return;
            }
            if children
                .iter()
                .all(|child| matches!(index.get(child.as_str()), Some(DesignLayer::Text { .. })))
            {
                let inline: String = children
                    .iter()
                    .filter_map(|child| match index.get(child.as_str()) {
                        Some(DesignLayer::Text { text, .. }) => Some(jsx_text(text)),
                        _ => None,
                    })
                    .collect();
                lines.push(format!("{indent}<{opening}>{inline}</{tag}>"));
                return;
            }
            lines.push(format!("{indent}<{opening}>"));
            for child in children {
                write_node(index, child, format, depth + 1, tokens, lines);
            }
            lines.push(format!("{indent}</{tag}>"));
        }
    }
}

fn element_opening(
    tag: &str,
    attributes: &std::collections::BTreeMap<String, String>,
    format: CodeFormat,
    is_svg: bool,
    tokens: &HashMap<String, String>,
) -> String {
    let mut rendered: Vec<String> = Vec::new();
    let mut class_name = attributes.get("class").cloned().unwrap_or_default();
    let mut style_attr = attributes.get("style").cloned().unwrap_or_default();
    let declarations = parse_declarations(&style_attr);
    let mut tailwind_classes: Vec<String> = Vec::new();
    let mut remaining_declarations: Vec<(String, String)> = Vec::new();
    match format {
        CodeFormat::ReactInline => {
            remaining_declarations = declarations
                .into_iter()
                .map(|(property, value, _)| (property, apply_token(&value, tokens)))
                .collect();
        }
        CodeFormat::Tailwind => {
            for (property, value, _) in declarations {
                let value = apply_token(&value, tokens);
                match tailwind_class(&property, &value) {
                    Some(class) => tailwind_classes.push(class),
                    None => remaining_declarations.push((property, value)),
                }
            }
        }
    }
    if format == CodeFormat::Tailwind && !tailwind_classes.is_empty() {
        let combined = if class_name.trim().is_empty() {
            tailwind_classes.join(" ")
        } else {
            format!("{} {}", class_name.trim(), tailwind_classes.join(" "))
        };
        class_name = combined;
        style_attr.clear();
    }
    let _ = &mut style_attr;

    if !class_name.trim().is_empty() {
        rendered.push(format!(
            "className={}",
            jsx_attribute_value(class_name.trim())
        ));
    }
    for (name, value) in attributes {
        if name == "class" || name == "style" {
            continue;
        }
        let mapped = jsx_attribute_name(tag, name, is_svg);
        if BOOLEAN_ATTRIBUTES.contains(&name.to_lowercase().as_str()) {
            if value != "false" {
                rendered.push(mapped);
            }
            continue;
        }
        rendered.push(format!("{mapped}={}", jsx_attribute_value(value)));
    }
    if !remaining_declarations.is_empty() {
        let entries: Vec<String> = remaining_declarations
            .iter()
            .map(|(property, value)| format!("{}: {}", jsx_style_key(property), json_string(value)))
            .collect();
        rendered.push(format!("style={{{{ {} }}}}", entries.join(", ")));
    }
    if rendered.is_empty() {
        tag.to_string()
    } else {
        format!("{tag} {}", rendered.join(" "))
    }
}

fn is_svg_tag(tag: &str) -> bool {
    crate::canvas::sanitize::allowed_svg_tag(&tag.to_ascii_lowercase()).is_some()
        && !crate::canvas::sanitize::is_allowed_html_tag(&tag.to_ascii_lowercase())
}

fn jsx_attribute_name(tag: &str, name: &str, is_svg: bool) -> String {
    if is_svg {
        return hyphen_to_camel(name);
    }
    match name.to_lowercase().as_str() {
        "for" => "htmlFor".into(),
        "tabindex" => "tabIndex".into(),
        "readonly" => "readOnly".into(),
        "colspan" => "colSpan".into(),
        "rowspan" => "rowSpan".into(),
        "maxlength" => "maxLength".into(),
        "autocomplete" => "autoComplete".into(),
        "srcset" => "srcSet".into(),
        "crossorigin" => "crossOrigin".into(),
        "contenteditable" => "contentEditable".into(),
        "spellcheck" => "spellCheck".into(),
        "datetime" => "dateTime".into(),
        "value" if matches!(tag, "input" | "textarea" | "select") => "defaultValue".into(),
        "checked" if tag == "input" => "defaultChecked".into(),
        _ => name.to_string(),
    }
}

fn hyphen_to_camel(name: &str) -> String {
    if !name.contains('-') {
        return name.to_string();
    }
    let mut output = String::with_capacity(name.len());
    let mut upper = false;
    for character in name.chars() {
        if character == '-' {
            upper = true;
            continue;
        }
        if upper {
            output.extend(character.to_uppercase());
            upper = false;
        } else {
            output.push(character);
        }
    }
    output
}

fn jsx_attribute_value(value: &str) -> String {
    let simple = !value.is_empty()
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || " _.,#%()/:+-[]*".contains(c));
    if simple {
        format!("\"{value}\"")
    } else {
        format!("{{{}}}", json_string(value))
    }
}

fn jsx_text(text: &str) -> String {
    let simple = !text.is_empty()
        && !text.contains(['<', '>', '{', '}', '&', '\n', '\r'])
        && text.trim() == text
        && !text.contains("  ");
    if simple {
        text.to_string()
    } else {
        format!("{{{}}}", json_string(text))
    }
}

fn jsx_style_key(property: &str) -> String {
    let trimmed = property.trim();
    if trimmed.starts_with("--") {
        return json_string(trimmed);
    }
    let camel = hyphen_to_camel(&trimmed.to_ascii_lowercase());
    let camel = if camel.starts_with("-webkit-") || camel.starts_with("-moz-") {
        let mut chars = camel.chars();
        chars
            .next()
            .map(|first| first.to_ascii_uppercase().to_string() + chars.as_str())
            .unwrap_or(camel)
    } else {
        camel
    };
    let valid = camel
        .chars()
        .next()
        .is_some_and(|c| c.is_ascii_alphabetic() || c == '_')
        && camel.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
    if valid {
        camel
    } else {
        json_string(&camel)
    }
}

fn json_string(value: &str) -> String {
    serde_json::to_string(value).unwrap_or_else(|_| format!("\"{value}\""))
}

fn arbitrary(value: &str) -> Option<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.contains(['"', '\'', ';', '\\', '\n', '\r']) {
        return None;
    }
    Some(trimmed.replace(' ', "_"))
}

fn tailwind_class(property: &str, value: &str) -> Option<String> {
    let property = property.trim().to_ascii_lowercase();
    let value = value.trim();
    let lower = value.to_ascii_lowercase();
    let arb = arbitrary(value)?;
    let mapped = match property.as_str() {
        "display" => match lower.as_str() {
            "flex" => "flex".into(),
            "block" => "block".into(),
            "inline" => "inline".into(),
            "inline-block" => "inline-block".into(),
            "inline-flex" => "inline-flex".into(),
            "grid" => "grid".into(),
            "inline-grid" => "inline-grid".into(),
            "none" => "hidden".into(),
            "contents" => "contents".into(),
            "flow-root" => "flow-root".into(),
            _ => return None,
        },
        "position" => match lower.as_str() {
            "relative" => "relative".into(),
            "absolute" => "absolute".into(),
            "sticky" => "sticky".into(),
            "static" => "static".into(),
            _ => return None,
        },
        "flex-direction" => match lower.as_str() {
            "row" => "flex-row".into(),
            "row-reverse" => "flex-row-reverse".into(),
            "column" => "flex-col".into(),
            "column-reverse" => "flex-col-reverse".into(),
            _ => return None,
        },
        "flex-wrap" => match lower.as_str() {
            "wrap" => "flex-wrap".into(),
            "nowrap" => "flex-nowrap".into(),
            "wrap-reverse" => "flex-wrap-reverse".into(),
            _ => return None,
        },
        "align-items" => match lower.as_str() {
            "center" => "items-center".into(),
            "flex-start" | "start" => "items-start".into(),
            "flex-end" | "end" => "items-end".into(),
            "stretch" => "items-stretch".into(),
            "baseline" => "items-baseline".into(),
            _ => return None,
        },
        "justify-content" => match lower.as_str() {
            "center" => "justify-center".into(),
            "flex-start" | "start" => "justify-start".into(),
            "flex-end" | "end" => "justify-end".into(),
            "space-between" => "justify-between".into(),
            "space-around" => "justify-around".into(),
            "space-evenly" => "justify-evenly".into(),
            _ => return None,
        },
        "flex-grow" => {
            if lower == "0" {
                "grow-0".into()
            } else if lower == "1" {
                "grow".into()
            } else {
                format!("grow-[{arb}]")
            }
        }
        "flex-shrink" => {
            if lower == "0" {
                "shrink-0".into()
            } else if lower == "1" {
                "shrink".into()
            } else {
                format!("shrink-[{arb}]")
            }
        }
        "flex-basis" => format!("basis-[{arb}]"),
        "gap" => format!("gap-[{arb}]"),
        "row-gap" => format!("gap-y-[{arb}]"),
        "column-gap" => format!("gap-x-[{arb}]"),
        "padding" => format!("p-[{arb}]"),
        "padding-top" => format!("pt-[{arb}]"),
        "padding-right" => format!("pr-[{arb}]"),
        "padding-bottom" => format!("pb-[{arb}]"),
        "padding-left" => format!("pl-[{arb}]"),
        "padding-inline" => format!("px-[{arb}]"),
        "padding-block" => format!("py-[{arb}]"),
        "margin" => format!("m-[{arb}]"),
        "margin-top" => format!("mt-[{arb}]"),
        "margin-right" => format!("mr-[{arb}]"),
        "margin-bottom" => format!("mb-[{arb}]"),
        "margin-left" => format!("ml-[{arb}]"),
        "margin-inline" => format!("mx-[{arb}]"),
        "margin-block" => format!("my-[{arb}]"),
        "width" => format!("w-[{arb}]"),
        "height" => format!("h-[{arb}]"),
        "min-width" => format!("min-w-[{arb}]"),
        "max-width" => format!("max-w-[{arb}]"),
        "min-height" => format!("min-h-[{arb}]"),
        "max-height" => format!("max-h-[{arb}]"),
        "font-size" => format!("text-[{arb}]"),
        "font-weight" => match lower.as_str() {
            "100" => "font-thin".into(),
            "200" => "font-extralight".into(),
            "300" => "font-light".into(),
            "400" | "normal" => "font-normal".into(),
            "500" => "font-medium".into(),
            "600" => "font-semibold".into(),
            "700" | "bold" => "font-bold".into(),
            "800" => "font-extrabold".into(),
            "900" => "font-black".into(),
            _ => format!("font-[{arb}]"),
        },
        "line-height" => format!("leading-[{arb}]"),
        "letter-spacing" => format!("tracking-[{arb}]"),
        "text-align" => match lower.as_str() {
            "left" => "text-left".into(),
            "center" => "text-center".into(),
            "right" => "text-right".into(),
            "justify" => "text-justify".into(),
            _ => return None,
        },
        "text-decoration" => match lower.as_str() {
            "underline" => "underline".into(),
            "line-through" => "line-through".into(),
            "none" => "no-underline".into(),
            _ => return None,
        },
        "text-transform" => match lower.as_str() {
            "uppercase" => "uppercase".into(),
            "lowercase" => "lowercase".into(),
            "capitalize" => "capitalize".into(),
            "none" => "normal-case".into(),
            _ => return None,
        },
        "font-style" => match lower.as_str() {
            "italic" => "italic".into(),
            "normal" => "not-italic".into(),
            _ => return None,
        },
        "color" => format!("text-[{arb}]"),
        "background-color" => format!("bg-[{arb}]"),
        "border-radius" => format!("rounded-[{arb}]"),
        "border-top-left-radius" => format!("rounded-tl-[{arb}]"),
        "border-top-right-radius" => format!("rounded-tr-[{arb}]"),
        "border-bottom-left-radius" => format!("rounded-bl-[{arb}]"),
        "border-bottom-right-radius" => format!("rounded-br-[{arb}]"),
        "border-width" | "border-color" => format!("border-[{arb}]"),
        "border-style" => match lower.as_str() {
            "solid" => "border-solid".into(),
            "dashed" => "border-dashed".into(),
            "dotted" => "border-dotted".into(),
            "none" => "border-none".into(),
            _ => return None,
        },
        "opacity" => format!("opacity-[{arb}]"),
        "overflow" => match lower.as_str() {
            "hidden" => "overflow-hidden".into(),
            "auto" => "overflow-auto".into(),
            "visible" => "overflow-visible".into(),
            "scroll" => "overflow-scroll".into(),
            "clip" => "overflow-clip".into(),
            _ => return None,
        },
        "overflow-x" => format!("overflow-x-[{arb}]"),
        "overflow-y" => format!("overflow-y-[{arb}]"),
        "object-fit" => match lower.as_str() {
            "cover" => "object-cover".into(),
            "contain" => "object-contain".into(),
            "fill" => "object-fill".into(),
            "none" => "object-none".into(),
            "scale-down" => "object-scale-down".into(),
            _ => return None,
        },
        "white-space" => match lower.as_str() {
            "normal" => "whitespace-normal".into(),
            "nowrap" => "whitespace-nowrap".into(),
            "pre" => "whitespace-pre".into(),
            "pre-wrap" => "whitespace-pre-wrap".into(),
            "pre-line" => "whitespace-pre-line".into(),
            _ => return None,
        },
        "box-sizing" => match lower.as_str() {
            "border-box" => "box-border".into(),
            "content-box" => "box-content".into(),
            _ => return None,
        },
        "z-index" => format!("z-[{arb}]"),
        "top" => format!("top-[{arb}]"),
        "right" => format!("right-[{arb}]"),
        "bottom" => format!("bottom-[{arb}]"),
        "left" => format!("left-[{arb}]"),
        _ => return None,
    };
    Some(mapped)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::canvas::html::import_html;

    fn frame(html: &str, css: Option<&str>) -> DesignFrame {
        let outcome = import_html(html, css).unwrap();
        DesignFrame {
            id: "f1".into(),
            title: "Hero card".into(),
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
    fn react_inline_export_maps_attributes_styles_and_text() {
        let frame = frame(
            r#"<div class="card" data-name="Hero" hidden><h1>Hello &lt;world&gt; &amp; friends</h1><img src="vg-asset:hero-1" alt="A &quot;hero&quot;"><button disabled>Go</button><input type="text" value="x" placeholder="Name"></div>"#,
            Some(".card { display: flex; padding: 16px; background-color: #102030; --brand: #ff0000 }"),
        );
        let code = export_code(&frame, CodeFormat::ReactInline, None).unwrap();
        assert!(code.starts_with("export default function HeroCard() {\n  return (\n"));
        assert!(
            code.contains("<div className=\"card\" data-name=\"Hero\" hidden style={{"),
            "code: {code}"
        );
        assert!(code.contains("display: \"flex\""));
        assert!(code.contains("padding: \"16px\""));
        assert!(code.contains("backgroundColor: \"#102030\""));
        assert!(code.contains("\"--vc-brand\": \"#ff0000\""));
        assert!(
            code.contains("<h1>{\"Hello <world> & friends\"}</h1>"),
            "code: {code}"
        );
        assert!(code.contains("<img alt={\"A \\\"hero\\\"\"} src=\"vg-asset:hero-1\" />"));
        assert!(code.contains("<button disabled>Go</button>"));
        assert!(code.contains("<input placeholder=\"Name\" type=\"text\" defaultValue=\"x\" />"));
        assert!(code.ends_with("  );\n}\n"));
    }

    #[test]
    fn tailwind_export_converts_known_declarations_and_keeps_the_rest_inline() {
        let frame = frame(
            r#"<div class="card"><span>Hi</span></div>"#,
            Some(".card { display: flex; flex-direction: column; gap: 8px; padding: 16px; background-color: #102030; border-radius: 12px; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2); font-weight: 600; width: 100% }"),
        );
        let code = export_code(&frame, CodeFormat::Tailwind, None).unwrap();
        assert!(code.contains(
            "className=\"card flex flex-col gap-[8px] p-[16px] bg-[#102030] rounded-[12px] font-semibold w-[100%]\""
        ));
        assert!(code.contains("style={{ boxShadow: \"0 1px 2px rgba(0, 0, 0, 0.2)\" }}"));
    }

    #[test]
    fn svg_attributes_become_camel_case_and_subtree_roots_are_supported() {
        let frame = frame(
            r##"<div><svg viewBox="0 0 10 10"><path d="M0 0L10 10Z" stroke-width="2" fill-rule="evenodd"/></svg></div>"##,
            None,
        );
        let code = export_code(&frame, CodeFormat::ReactInline, Some("l1")).unwrap();
        // The frame has a single root, so root_id l1 returns the div with the svg inside.
        assert!(code.contains("<svg viewBox=\"0 0 10 10\">"));
        assert!(code.contains("<path d=\"M0 0L10 10Z\""));
        assert!(code.contains("strokeWidth=\"2\""));
        assert!(code.contains("fillRule=\"evenodd\""), "code: {code}");
    }

    #[test]
    fn tokens_export_as_css_variables_and_replace_matching_values() {
        let frame = frame(
            r#"<div class="card"><h1>Hello</h1></div>"#,
            Some(".card { display: flex; gap: 16px; padding: 16px; background-color: #102030; color: #f0f0f0; border-radius: 12px }"),
        );
        let variables = vec![
            CanvasVariable {
                id: "var-1".into(),
                name: "color-surface".into(),
                kind: crate::canvas::model::CanvasVariableKind::Color,
                value: "#102030".into(),
            },
            CanvasVariable {
                id: "var-2".into(),
                name: "space-md".into(),
                kind: crate::canvas::model::CanvasVariableKind::Space,
                value: "16px".into(),
            },
        ];
        let css = tokens_css(&variables);
        assert_eq!(
            css,
            ":root {\n  --color-surface: #102030;\n  --space-md: 16px;\n}\n"
        );
        assert_eq!(tokens_css(&[]), "");

        let inline =
            export_code_with_variables(&frame, CodeFormat::ReactInline, None, &variables).unwrap();
        assert!(inline.starts_with("/*\nDesign tokens"), "code: {inline}");
        assert!(inline.contains("  --color-surface: #102030;"));
        assert!(
            inline.contains("backgroundColor: \"var(--color-surface)\""),
            "code: {inline}"
        );
        assert!(
            inline.contains("padding: \"var(--space-md)\""),
            "code: {inline}"
        );
        assert!(
            inline.contains("gap: \"var(--space-md)\""),
            "code: {inline}"
        );
        assert!(inline.contains("color: \"#f0f0f0\""), "code: {inline}");
        assert!(inline.contains("borderRadius: \"12px\""), "code: {inline}");

        let tailwind =
            export_code_with_variables(&frame, CodeFormat::Tailwind, None, &variables).unwrap();
        assert!(
            tailwind.contains("bg-[var(--color-surface)]"),
            "code: {tailwind}"
        );
        assert!(tailwind.contains("p-[var(--space-md)]"), "code: {tailwind}");
        assert!(
            tailwind.contains("gap-[var(--space-md)]"),
            "code: {tailwind}"
        );
        // Without variables the output is unchanged.
        assert_eq!(
            export_code(&frame, CodeFormat::ReactInline, None).unwrap(),
            export_code_with_variables(&frame, CodeFormat::ReactInline, None, &[]).unwrap()
        );
        assert!(!export_code(&frame, CodeFormat::ReactInline, None)
            .unwrap()
            .contains(":root"));
    }

    #[test]
    fn empty_frames_and_unknown_roots_are_handled() {
        let empty = frame("   ", None);
        let code = export_code(&empty, CodeFormat::ReactInline, None).unwrap();
        assert!(code.contains("    null"));
        let error = export_code(&empty, CodeFormat::ReactInline, Some("missing")).unwrap_err();
        assert!(error.contains("missing"));
    }
}
