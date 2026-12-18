//! Automated Design QA over measured frame layers.
//!
//! The renderer measures the off-screen frame (layout boxes and computed
//! styles) and sends a [`QaFrame`] snapshot; this module runs deterministic
//! checks that need no browser: WCAG text contrast, layers overflowing the
//! frame or clipping their content, interactive target size and focusable
//! accessible names. Optional `axe-core` violations collected by the renderer
//! are merged in as `axe:<rule>` issues.
//!
//! The module is pure so it can be unit-tested with `cargo test`.

use std::collections::{BTreeMap, HashMap};

use serde::{Deserialize, Serialize};

pub const MAX_QA_LAYERS: usize = 500;
pub const MAX_QA_ISSUES: usize = 100;
pub const MAX_QA_AXE_VIOLATIONS: usize = 50;

/// WCAG 2.5.8 minimum target size in CSS pixels.
pub const MIN_TAP_TARGET: f64 = 24.0;
pub const CONTRAST_NORMAL: f32 = 4.5;
pub const CONTRAST_LARGE: f32 = 3.0;
pub const LARGE_TEXT_PX: f64 = 24.0;
pub const LARGE_BOLD_TEXT_PX: f64 = 18.66;

pub const RULE_CONTRAST: &str = "contrast";
pub const RULE_OVERFLOW: &str = "overflow";
pub const RULE_CLIPPED: &str = "clipped";
pub const RULE_TAP_TARGET: &str = "tap-target";
pub const RULE_FOCUS: &str = "focus";

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QaBox {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl Default for QaBox {
    fn default() -> Self {
        Self {
            x: 0.0,
            y: 0.0,
            width: 0.0,
            height: 0.0,
        }
    }
}

/// One rendered layer as measured in the off-screen frame.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QaLayer {
    pub id: String,
    pub tag: String,
    #[serde(default)]
    pub parent: Option<String>,
    #[serde(default)]
    pub role: Option<String>,
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub aria_label: Option<String>,
    #[serde(default)]
    pub alt: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub focusable: bool,
    #[serde(default)]
    pub disabled: bool,
    #[serde(default)]
    pub tab_index: Option<i32>,
    /// True when the element clips content that overflows its box.
    #[serde(default)]
    pub clipped: bool,
    #[serde(default)]
    pub rect: QaBox,
    /// Computed styles the checks read (`color`, `background-color`,
    /// `font-size`, `font-weight`, `opacity`, `visibility`, `display`).
    #[serde(default)]
    pub styles: BTreeMap<String, String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QaAxeViolation {
    pub rule: String,
    #[serde(default)]
    pub impact: Option<String>,
    #[serde(default)]
    pub message: String,
    #[serde(default)]
    pub layer_id: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QaFrame {
    pub width: f64,
    pub height: f64,
    #[serde(default)]
    pub layers: Vec<QaLayer>,
    #[serde(default)]
    pub axe: Vec<QaAxeViolation>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QaIssue {
    pub rule: String,
    /// `error` or `warning`.
    pub severity: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layer_id: Option<String>,
    pub message: String,
}

impl QaIssue {
    fn new(rule: &str, severity: &str, layer_id: Option<&str>, message: String) -> Self {
        Self {
            rule: rule.to_string(),
            severity: severity.to_string(),
            layer_id: layer_id.map(str::to_owned),
            message,
        }
    }
}

// ---------------------------------------------------------------------------
// Color parsing and contrast
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Rgba {
    r: f32,
    g: f32,
    b: f32,
    a: f32,
}

fn named_color(name: &str) -> Option<[f32; 4]> {
    let rgb = match name {
        "transparent" => [0.0, 0.0, 0.0, 0.0],
        "black" => [0.0, 0.0, 0.0, 1.0],
        "white" => [255.0, 255.0, 255.0, 1.0],
        "red" => [255.0, 0.0, 0.0, 1.0],
        "green" => [0.0, 128.0, 0.0, 1.0],
        "blue" => [0.0, 0.0, 255.0, 1.0],
        "yellow" => [255.0, 255.0, 0.0, 1.0],
        "orange" => [255.0, 165.0, 0.0, 1.0],
        "purple" => [128.0, 0.0, 128.0, 1.0],
        "pink" => [255.0, 192.0, 203.0, 1.0],
        "gray" | "grey" => [128.0, 128.0, 128.0, 1.0],
        "silver" => [192.0, 192.0, 192.0, 1.0],
        "maroon" => [128.0, 0.0, 0.0, 1.0],
        "navy" => [0.0, 0.0, 128.0, 1.0],
        "teal" => [0.0, 128.0, 128.0, 1.0],
        "olive" => [128.0, 128.0, 0.0, 1.0],
        "lime" => [0.0, 255.0, 0.0, 1.0],
        "aqua" | "cyan" => [0.0, 255.0, 255.0, 1.0],
        "fuchsia" | "magenta" => [255.0, 0.0, 255.0, 1.0],
        _ => return None,
    };
    Some(rgb)
}

fn parse_channel(token: &str, max: f32) -> Option<f32> {
    let token = token.trim();
    if let Some(percent) = token.strip_suffix('%') {
        let value: f32 = percent.trim().parse().ok()?;
        return Some((value / 100.0 * max).clamp(0.0, max));
    }
    let value: f32 = token.parse().ok()?;
    Some(value.clamp(0.0, max))
}

fn parse_alpha(token: &str) -> Option<f32> {
    let token = token.trim();
    if let Some(percent) = token.strip_suffix('%') {
        let value: f32 = percent.trim().parse().ok()?;
        return Some((value / 100.0).clamp(0.0, 1.0));
    }
    let value: f32 = token.parse().ok()?;
    Some(value.clamp(0.0, 1.0))
}

fn parse_function_args(body: &str) -> Option<(Vec<&str>, Option<&str>)> {
    let (main, alpha) = match body.split_once('/') {
        Some((main, alpha)) => (main, Some(alpha.trim())),
        None => (body, None),
    };
    let parts: Vec<&str> = if main.contains(',') {
        main.split(',').map(str::trim).collect()
    } else {
        main.split_whitespace().collect()
    };
    Some((parts, alpha))
}

/// Parses the CSS color forms the renderer reports (`#hex`, `rgb()`,
/// `rgba()`, a few named colors). Returns `None` for values the checks cannot
/// evaluate (for example `currentColor` or gradients).
pub fn parse_css_color(raw: &str) -> Option<[f32; 4]> {
    let value = raw.trim().to_ascii_lowercase();
    if value.is_empty() {
        return None;
    }
    if let Some(hex) = value.strip_prefix('#') {
        let digits: Vec<u8> = hex
            .chars()
            .map(|c| c.to_digit(16).map(|d| d as u8))
            .collect::<Option<Vec<u8>>>()?;
        let channel = |value: u8| value as f32 * 17.0;
        return match digits.len() {
            3 => Some([
                channel(digits[0]),
                channel(digits[1]),
                channel(digits[2]),
                1.0,
            ]),
            4 => Some([
                channel(digits[0]),
                channel(digits[1]),
                channel(digits[2]),
                channel(digits[3]) / 255.0,
            ]),
            6 => Some([
                (digits[0] * 16 + digits[1]) as f32,
                (digits[2] * 16 + digits[3]) as f32,
                (digits[4] * 16 + digits[5]) as f32,
                1.0,
            ]),
            8 => Some([
                (digits[0] * 16 + digits[1]) as f32,
                (digits[2] * 16 + digits[3]) as f32,
                (digits[4] * 16 + digits[5]) as f32,
                (digits[6] * 16 + digits[7]) as f32 / 255.0,
            ]),
            _ => None,
        };
    }
    if let Some(body) = value
        .strip_prefix("rgba(")
        .or_else(|| value.strip_prefix("rgb("))
        .and_then(|rest| rest.strip_suffix(')'))
    {
        let (parts, alpha) = parse_function_args(body)?;
        if parts.len() < 3 {
            return None;
        }
        let r = parse_channel(parts[0], 255.0)?;
        let g = parse_channel(parts[1], 255.0)?;
        let b = parse_channel(parts[2], 255.0)?;
        let a = match alpha {
            Some(token) => parse_alpha(token)?,
            None if parts.len() >= 4 => parse_alpha(parts[3])?,
            None => 1.0,
        };
        return Some([r, g, b, a]);
    }
    named_color(&value)
}

fn composite(foreground: Rgba, background: Rgba) -> Rgba {
    let alpha = foreground.a + background.a * (1.0 - foreground.a);
    if alpha <= f32::EPSILON {
        return Rgba {
            r: 0.0,
            g: 0.0,
            b: 0.0,
            a: 0.0,
        };
    }
    let mix =
        |fg: f32, bg: f32| (fg * foreground.a + bg * background.a * (1.0 - foreground.a)) / alpha;
    Rgba {
        r: mix(foreground.r, background.r),
        g: mix(foreground.g, background.g),
        b: mix(foreground.b, background.b),
        a: alpha,
    }
}

fn relative_luminance(color: Rgba) -> f32 {
    let channel = |value: f32| {
        let srgb = value / 255.0;
        if srgb <= 0.04045 {
            srgb / 12.92
        } else {
            ((srgb + 0.055) / 1.055).powf(2.4)
        }
    };
    0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b)
}

/// WCAG contrast ratio between two opaque colors (1.0–21.0).
pub(crate) fn contrast_ratio(foreground: Rgba, background: Rgba) -> f32 {
    let lighter = relative_luminance(foreground).max(relative_luminance(background));
    let darker = relative_luminance(foreground).min(relative_luminance(background));
    (lighter + 0.05) / (darker + 0.05)
}

fn style<'a>(layer: &'a QaLayer, property: &str) -> &'a str {
    layer
        .styles
        .get(property)
        .map(String::as_str)
        .unwrap_or("")
        .trim()
}

fn layer_opacity(layer: &QaLayer) -> f32 {
    style(layer, "opacity")
        .parse::<f32>()
        .unwrap_or(1.0)
        .clamp(0.0, 1.0)
}

fn is_hidden(layer: &QaLayer) -> bool {
    matches!(style(layer, "display"), "none")
        || matches!(style(layer, "visibility"), "hidden" | "collapse")
        || layer_opacity(layer) <= 0.01
}

/// Effective background behind `layer`: the frame starts white and every
/// ancestor's `background-color` (and the layer's own) is composited inward.
fn effective_background(layer: &QaLayer, index: &HashMap<&str, &QaLayer>) -> Rgba {
    let mut chain: Vec<&QaLayer> = Vec::new();
    let mut cursor = Some(layer);
    let mut guard = 0usize;
    while let Some(current) = cursor {
        chain.push(current);
        if guard >= 256 {
            break;
        }
        guard += 1;
        cursor = current
            .parent
            .as_deref()
            .and_then(|parent| index.get(parent).copied());
    }
    chain.reverse();
    let mut background = Rgba {
        r: 255.0,
        g: 255.0,
        b: 255.0,
        a: 1.0,
    };
    for current in chain {
        if let Some(color) = parse_css_color(style(current, "background-color")) {
            let alpha = color[3] * layer_opacity(current);
            let painted = Rgba {
                r: color[0],
                g: color[1],
                b: color[2],
                a: alpha,
            };
            background = composite(painted, background);
        }
    }
    background
}

fn font_size_px(layer: &QaLayer) -> Option<f32> {
    let raw = style(layer, "font-size");
    if let Some(px) = raw.strip_suffix("px") {
        return px.trim().parse::<f32>().ok().filter(|value| *value > 0.0);
    }
    if let Some(rem) = raw.strip_suffix("rem") {
        return rem
            .trim()
            .parse::<f32>()
            .ok()
            .filter(|value| *value > 0.0)
            .map(|value| value * 16.0);
    }
    None
}

fn font_weight(layer: &QaLayer) -> u32 {
    match style(layer, "font-weight").to_ascii_lowercase().as_str() {
        "bold" => 700,
        other => other.parse::<u32>().unwrap_or(400),
    }
}

fn is_large_text(layer: &QaLayer) -> bool {
    let size = font_size_px(layer).unwrap_or(16.0);
    size >= LARGE_TEXT_PX as f32 || (size >= LARGE_BOLD_TEXT_PX as f32 && font_weight(layer) >= 700)
}

fn interactive_role(role: &str) -> bool {
    matches!(
        role,
        "button" | "link" | "checkbox" | "radio" | "switch" | "tab" | "menuitem" | "option"
    )
}

fn interactive_tag(tag: &str) -> bool {
    matches!(
        tag,
        "a" | "button" | "input" | "select" | "textarea" | "summary"
    )
}

fn has_text(value: &str) -> bool {
    !value.trim().is_empty()
}

fn accessible_name(layer: &QaLayer) -> bool {
    has_text(layer.aria_label.as_deref().unwrap_or(""))
        || has_text(layer.alt.as_deref().unwrap_or(""))
        || has_text(layer.title.as_deref().unwrap_or(""))
        || has_text(layer.text.as_deref().unwrap_or(""))
}

fn format_px(value: f64) -> String {
    let rounded = (value * 10.0).round() / 10.0;
    if (rounded - rounded.round()).abs() < f64::EPSILON {
        format!("{}", rounded.round() as i64)
    } else {
        format!("{rounded}")
    }
}

/// Runs every check over a frame snapshot and returns the issues found, at
/// most [`MAX_QA_ISSUES`] (errors first, then warnings, discovery order).
pub fn analyze(frame: &QaFrame) -> Vec<QaIssue> {
    let mut issues: Vec<QaIssue> = Vec::new();
    let layers: &[QaLayer] = if frame.layers.len() > MAX_QA_LAYERS {
        &frame.layers[..MAX_QA_LAYERS]
    } else {
        &frame.layers
    };
    let index: HashMap<&str, &QaLayer> = layers
        .iter()
        .map(|layer| (layer.id.as_str(), layer))
        .collect();
    let frame_width = frame.width.max(0.0);
    let frame_height = frame.height.max(0.0);

    for layer in layers {
        if is_hidden(layer) {
            continue;
        }
        let id = Some(layer.id.as_str());
        let tag = layer.tag.to_ascii_lowercase();
        let role = layer
            .role
            .as_deref()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        let interactive = interactive_tag(&tag) || interactive_role(&role);

        // Contrast: text-bearing layers with a parseable color.
        if has_text(layer.text.as_deref().unwrap_or("")) {
            if let Some(foreground) = parse_css_color(style(layer, "color")) {
                let background = effective_background(layer, &index);
                let text_alpha = foreground[3] * layer_opacity(layer);
                let painted = composite(
                    Rgba {
                        r: foreground[0],
                        g: foreground[1],
                        b: foreground[2],
                        a: text_alpha,
                    },
                    background,
                );
                let ratio = contrast_ratio(painted, background);
                let required = if is_large_text(layer) {
                    CONTRAST_LARGE
                } else {
                    CONTRAST_NORMAL
                };
                if ratio + 0.005 < required {
                    issues.push(QaIssue::new(
                        RULE_CONTRAST,
                        "error",
                        id,
                        format!(
                            "Text contrast {:.2}:1 is below {:.1}:1 for {} text",
                            ratio,
                            required,
                            if is_large_text(layer) {
                                "large"
                            } else {
                                "normal"
                            }
                        ),
                    ));
                }
            }
        }

        // Overflow: the layer box leaves the frame bounds.
        let right = layer.rect.x + layer.rect.width;
        let bottom = layer.rect.y + layer.rect.height;
        let mut overflow: Vec<String> = Vec::new();
        if layer.rect.x < -0.5 {
            overflow.push(format!("left by {}", format_px(-layer.rect.x)));
        }
        if layer.rect.y < -0.5 {
            overflow.push(format!("top by {}", format_px(-layer.rect.y)));
        }
        if frame_width > 0.0 && right > frame_width + 0.5 {
            overflow.push(format!("right by {}", format_px(right - frame_width)));
        }
        if frame_height > 0.0 && bottom > frame_height + 0.5 {
            overflow.push(format!("bottom by {}", format_px(bottom - frame_height)));
        }
        if !overflow.is_empty() {
            issues.push(QaIssue::new(
                RULE_OVERFLOW,
                "warning",
                id,
                format!("Layer extends outside the frame ({})", overflow.join(", ")),
            ));
        }

        if layer.clipped {
            issues.push(QaIssue::new(
                RULE_CLIPPED,
                "warning",
                id,
                "Content is clipped by this layer's overflow settings".into(),
            ));
        }

        if interactive
            && !layer.disabled
            && (layer.rect.width < MIN_TAP_TARGET || layer.rect.height < MIN_TAP_TARGET)
        {
            issues.push(QaIssue::new(
                RULE_TAP_TARGET,
                "warning",
                id,
                format!(
                    "Interactive target is {}×{}px; the minimum is {}×{}px",
                    format_px(layer.rect.width),
                    format_px(layer.rect.height),
                    MIN_TAP_TARGET as i64,
                    MIN_TAP_TARGET as i64
                ),
            ));
        }

        if layer.focusable && !layer.disabled {
            if interactive && !accessible_name(layer) {
                issues.push(QaIssue::new(
                    RULE_FOCUS,
                    "error",
                    id,
                    "Focusable element has no accessible name (text, aria-label, alt or title)"
                        .into(),
                ));
            }
            if layer.tab_index.is_some_and(|value| value > 0) {
                issues.push(QaIssue::new(
                    RULE_FOCUS,
                    "warning",
                    id,
                    "Positive tabIndex breaks the natural focus order".into(),
                ));
            }
        }
    }

    for violation in frame.axe.iter().take(MAX_QA_AXE_VIOLATIONS) {
        let rule = violation.rule.trim();
        if rule.is_empty() {
            continue;
        }
        let severity = match violation
            .impact
            .as_deref()
            .unwrap_or("")
            .to_ascii_lowercase()
            .as_str()
        {
            "critical" | "serious" => "error",
            _ => "warning",
        };
        let message = if violation.message.trim().is_empty() {
            format!("axe-core reported {rule}")
        } else {
            violation.message.trim().to_string()
        };
        issues.push(QaIssue::new(
            &format!("axe:{rule}"),
            severity,
            violation.layer_id.as_deref(),
            message,
        ));
    }

    // Errors first, discovery order within each severity.
    let mut ordered: Vec<QaIssue> = Vec::with_capacity(issues.len());
    for severity in ["error", "warning"] {
        for issue in &issues {
            if issue.severity == severity {
                ordered.push(issue.clone());
            }
        }
    }
    ordered.truncate(MAX_QA_ISSUES);
    ordered
}

/// Counts `(errors, warnings)` in an issue list.
pub fn counts(issues: &[QaIssue]) -> (usize, usize) {
    let errors = issues
        .iter()
        .filter(|issue| issue.severity == "error")
        .count();
    (errors, issues.len() - errors)
}

/// Strict-mode notice for a write result, or `None` when no error-level
/// issues were found.
pub fn strict_notice(issues: &[QaIssue]) -> Option<String> {
    let (errors, warnings) = counts(issues);
    if errors == 0 {
        return None;
    }
    Some(format!(
        "Design QA strict mode: {errors} error(s) and {warnings} warning(s) found. Fix the issues or add a `verdict` explaining them."
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn layer(id: &str, tag: &str) -> QaLayer {
        QaLayer {
            id: id.into(),
            tag: tag.into(),
            ..Default::default()
        }
    }

    fn styled(mut layer: QaLayer, styles: &[(&str, &str)]) -> QaLayer {
        for (property, value) in styles {
            layer
                .styles
                .insert((*property).to_string(), (*value).to_string());
        }
        layer
    }

    fn frame(layers: Vec<QaLayer>) -> QaFrame {
        QaFrame {
            width: 400.0,
            height: 300.0,
            layers,
            axe: Vec::new(),
        }
    }

    #[test]
    fn parses_hex_rgb_and_named_colors() {
        assert_eq!(parse_css_color("#fff"), Some([255.0, 255.0, 255.0, 1.0]));
        assert_eq!(parse_css_color("#112233"), Some([17.0, 34.0, 51.0, 1.0]));
        assert_eq!(
            parse_css_color("#11223380").map(|c| c[3]),
            Some((0x80 as f32) / 255.0)
        );
        assert_eq!(
            parse_css_color("rgb(17, 34, 51)"),
            Some([17.0, 34.0, 51.0, 1.0])
        );
        assert_eq!(
            parse_css_color("rgba(17, 34, 51, 0.5)"),
            Some([17.0, 34.0, 51.0, 0.5])
        );
        assert_eq!(
            parse_css_color("rgb(100% 0% 0% / 50%)"),
            Some([255.0, 0.0, 0.0, 0.5])
        );
        assert_eq!(parse_css_color("white"), Some([255.0, 255.0, 255.0, 1.0]));
        assert_eq!(parse_css_color("transparent"), Some([0.0, 0.0, 0.0, 0.0]));
        assert_eq!(parse_css_color("currentcolor"), None);
        assert_eq!(parse_css_color("linear-gradient(red, blue)"), None);
        assert_eq!(parse_css_color("#12"), None);
        assert_eq!(parse_css_color("rgb(1, 2)"), None);
    }

    #[test]
    fn contrast_ratio_matches_wcag_extremes() {
        let black = Rgba {
            r: 0.0,
            g: 0.0,
            b: 0.0,
            a: 1.0,
        };
        let white = Rgba {
            r: 255.0,
            g: 255.0,
            b: 255.0,
            a: 1.0,
        };
        assert!((contrast_ratio(black, white) - 21.0).abs() < 0.01);
        assert!((contrast_ratio(white, white) - 1.0).abs() < 0.001);
    }

    #[test]
    fn flags_low_contrast_text_and_accepts_large_or_high_contrast_text() {
        let parent = styled(layer("root", "div"), &[("background-color", "#ffffff")]);
        let low = styled(
            layer("t1", "p"),
            &[
                ("color", "#aaaaaa"),
                ("background-color", "transparent"),
                ("font-size", "16px"),
            ],
        );
        let low = QaLayer {
            parent: Some("root".into()),
            text: Some("Low".into()),
            ..low
        };
        let high = QaLayer {
            parent: Some("root".into()),
            text: Some("High".into()),
            ..styled(
                layer("t2", "p"),
                &[("color", "#112233"), ("font-size", "16px")],
            )
        };
        // #777 on white is 4.48:1: fails normal text, passes large/bold 3:1.
        let large_ok = QaLayer {
            parent: Some("root".into()),
            text: Some("Large ok".into()),
            ..styled(
                layer("t5", "h2"),
                &[("color", "#777777"), ("font-size", "28px")],
            )
        };
        let large = QaLayer {
            parent: Some("root".into()),
            text: Some("Large".into()),
            ..styled(
                layer("t3", "h1"),
                &[("color", "#aaaaaa"), ("font-size", "28px")],
            )
        };
        let bold = QaLayer {
            parent: Some("root".into()),
            text: Some("Bold".into()),
            ..styled(
                layer("t4", "span"),
                &[
                    ("color", "#aaaaaa"),
                    ("font-size", "19px"),
                    ("font-weight", "700"),
                ],
            )
        };
        let issues = analyze(&frame(vec![parent, low, high, large_ok, large, bold]));
        let contrast: Vec<&QaIssue> = issues
            .iter()
            .filter(|issue| issue.rule == RULE_CONTRAST)
            .collect();
        assert_eq!(contrast.len(), 3, "{issues:?}");
        assert_eq!(contrast[0].layer_id.as_deref(), Some("t1"));
        assert_eq!(contrast[1].layer_id.as_deref(), Some("t3"));
        assert_eq!(contrast[2].layer_id.as_deref(), Some("t4"));
        assert!(contrast[0].message.contains("below 4.5:1"));
        assert!(contrast[1].message.contains("below 3.0:1"));
        assert!(contrast[1].message.contains("large"));
        assert!(contrast[2].message.contains("large"));
    }

    #[test]
    fn composites_translucent_backgrounds_through_ancestors() {
        // White text over rgba(0,0,0,0.5) over white ≈ #808080: 3.95:1, fails.
        let root = styled(layer("root", "div"), &[("background-color", "#ffffff")]);
        let overlay = QaLayer {
            parent: Some("root".into()),
            ..styled(
                layer("overlay", "div"),
                &[("background-color", "rgba(0, 0, 0, 0.5)")],
            )
        };
        let text = QaLayer {
            parent: Some("overlay".into()),
            text: Some("Hello".into()),
            ..styled(
                layer("t1", "span"),
                &[("color", "#ffffff"), ("font-size", "16px")],
            )
        };
        let issues = analyze(&frame(vec![root, overlay, text]));
        let contrast: Vec<&QaIssue> = issues
            .iter()
            .filter(|issue| issue.rule == RULE_CONTRAST)
            .collect();
        assert_eq!(contrast.len(), 1);
        assert!(
            contrast[0].message.contains("below 4.5:1"),
            "{:?}",
            contrast[0]
        );

        // Opaque dark background makes the same text pass.
        let dark = styled(layer("overlay", "div"), &[("background-color", "#112233")]);
        let dark = QaLayer {
            parent: Some("root".into()),
            ..dark
        };
        let text = QaLayer {
            parent: Some("overlay".into()),
            text: Some("Hello".into()),
            ..styled(
                layer("t1", "span"),
                &[("color", "#ffffff"), ("font-size", "16px")],
            )
        };
        let issues = analyze(&frame(vec![
            styled(layer("root", "div"), &[("background-color", "#ffffff")]),
            dark,
            text,
        ]));
        assert!(issues.iter().all(|issue| issue.rule != RULE_CONTRAST));
    }

    #[test]
    fn flags_overflow_clipping_tap_targets_and_focus_names() {
        let overflow = QaLayer {
            rect: QaBox {
                x: 380.0,
                y: -4.0,
                width: 100.0,
                height: 40.0,
            },
            ..layer("o1", "div")
        };
        let clipped = QaLayer {
            clipped: true,
            ..styled(layer("c1", "p"), &[("overflow", "hidden")])
        };
        let small_button = QaLayer {
            focusable: true,
            rect: QaBox {
                x: 10.0,
                y: 10.0,
                width: 20.0,
                height: 20.0,
            },
            ..layer("b1", "button")
        };
        let good_button = QaLayer {
            focusable: true,
            text: Some("Save".into()),
            rect: QaBox {
                x: 40.0,
                y: 10.0,
                width: 44.0,
                height: 44.0,
            },
            ..layer("b2", "button")
        };
        let disabled_small = QaLayer {
            focusable: false,
            disabled: true,
            rect: QaBox {
                x: 90.0,
                y: 10.0,
                width: 12.0,
                height: 12.0,
            },
            ..layer("b3", "button")
        };
        let unlabeled_link = QaLayer {
            focusable: true,
            tab_index: Some(2),
            rect: QaBox {
                x: 120.0,
                y: 10.0,
                width: 60.0,
                height: 20.0,
            },
            ..layer("a1", "a")
        };
        let labelled_input = QaLayer {
            focusable: true,
            aria_label: Some("Email".into()),
            rect: QaBox {
                x: 200.0,
                y: 10.0,
                width: 200.0,
                height: 32.0,
            },
            ..layer("i1", "input")
        };
        let hidden = QaLayer {
            focusable: true,
            rect: QaBox {
                x: 0.0,
                y: 0.0,
                width: 4.0,
                height: 4.0,
            },
            ..styled(layer("h1", "button"), &[("display", "none")])
        };
        let issues = analyze(&frame(vec![
            overflow,
            clipped,
            small_button,
            good_button,
            disabled_small,
            unlabeled_link,
            labelled_input,
            hidden,
        ]));
        let rules: Vec<(&str, Option<&str>)> = issues
            .iter()
            .map(|issue| (issue.rule.as_str(), issue.layer_id.as_deref()))
            .collect();
        assert!(rules.contains(&(RULE_OVERFLOW, Some("o1"))), "{issues:?}");
        let overflow_issue = issues
            .iter()
            .find(|issue| issue.rule == RULE_OVERFLOW)
            .unwrap();
        assert!(overflow_issue.message.contains("right by 80"));
        assert!(overflow_issue.message.contains("top by 4"));
        assert!(rules.contains(&(RULE_CLIPPED, Some("c1"))));
        assert!(rules.contains(&(RULE_TAP_TARGET, Some("b1"))));
        assert!(rules.contains(&(RULE_FOCUS, Some("b1"))));
        assert!(rules.contains(&(RULE_TAP_TARGET, Some("a1"))));
        assert!(rules.contains(&(RULE_FOCUS, Some("a1"))));
        assert!(!rules.iter().any(|(_, id)| *id == Some("b2")));
        assert!(!rules.iter().any(|(_, id)| *id == Some("b3")));
        assert!(!rules.iter().any(|(_, id)| *id == Some("i1")));
        assert!(!rules.iter().any(|(_, id)| *id == Some("h1")));
        // The unlabeled link is too small, lacks a name and uses a positive tabindex.
        let link_issues: Vec<&QaIssue> = issues
            .iter()
            .filter(|issue| issue.layer_id.as_deref() == Some("a1"))
            .collect();
        assert_eq!(link_issues.len(), 3, "{link_issues:?}");
        assert!(link_issues
            .iter()
            .any(|issue| issue.message.contains("accessible name")));
        assert!(link_issues
            .iter()
            .any(|issue| issue.message.contains("tabIndex")));
        assert!(link_issues
            .iter()
            .any(|issue| issue.rule == RULE_TAP_TARGET));
    }

    #[test]
    fn merges_axe_violations_and_orders_errors_before_warnings() {
        let mut snapshot = frame(vec![QaLayer {
            rect: QaBox {
                x: 390.0,
                y: 0.0,
                width: 50.0,
                height: 10.0,
            },
            ..layer("o1", "div")
        }]);
        snapshot.axe = vec![
            QaAxeViolation {
                rule: "image-alt".into(),
                impact: Some("critical".into()),
                message: "Images must have alternate text".into(),
                layer_id: Some("img1".into()),
            },
            QaAxeViolation {
                rule: "region".into(),
                impact: Some("moderate".into()),
                message: String::new(),
                layer_id: None,
            },
            QaAxeViolation {
                rule: "  ".into(),
                impact: None,
                message: "ignored".into(),
                layer_id: None,
            },
        ];
        let issues = analyze(&snapshot);
        assert_eq!(issues[0].rule, "axe:image-alt");
        assert_eq!(issues[0].severity, "error");
        assert_eq!(issues[0].layer_id.as_deref(), Some("img1"));
        assert_eq!(issues[1].rule, RULE_OVERFLOW);
        assert_eq!(issues[2].rule, "axe:region");
        assert_eq!(issues[2].severity, "warning");
        assert_eq!(issues[2].message, "axe-core reported region");
        assert_eq!(issues.len(), 3);
        assert_eq!(counts(&issues), (1, 2));
        assert!(strict_notice(&issues)
            .unwrap()
            .contains("1 error(s) and 2 warning(s)"));
        assert_eq!(strict_notice(&issues[1..]), None);
    }

    #[test]
    fn limits_issues_and_layers() {
        let mut layers: Vec<QaLayer> = Vec::new();
        for index in 0..(MAX_QA_ISSUES + 20) {
            layers.push(QaLayer {
                rect: QaBox {
                    x: 390.0,
                    y: 0.0,
                    width: 50.0,
                    height: 10.0,
                },
                ..layer(&format!("l{index}"), "div")
            });
        }
        let issues = analyze(&frame(layers));
        assert_eq!(issues.len(), MAX_QA_ISSUES);

        let mut oversized = Vec::new();
        for index in 0..(MAX_QA_LAYERS + 10) {
            oversized.push(QaLayer {
                rect: QaBox {
                    x: 390.0,
                    y: 0.0,
                    width: 50.0,
                    height: 10.0,
                },
                ..layer(&format!("x{index}"), "div")
            });
        }
        let issues = analyze(&frame(oversized));
        assert_eq!(issues.len(), MAX_QA_ISSUES);
        assert_eq!(issues[0].layer_id.as_deref(), Some("x0"));
        assert!(issues
            .iter()
            .all(|issue| issue.layer_id.as_deref().unwrap().starts_with('x')));
    }
}
