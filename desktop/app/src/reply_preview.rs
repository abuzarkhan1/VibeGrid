//! Plain-text latest-reply previews for board cards, mirroring the React
//! helper (`src/features/sessions/model/replyPreview.ts`).
use std::cell::RefCell;
use std::sync::OnceLock;

use regex::{Captures, Regex};
use unicode_segmentation::UnicodeSegmentation;

/// Longest preview kept for a board card's latest-reply line, ellipsis included.
pub const REPLY_PREVIEW_MAX_LENGTH: usize = 240;

/// Characters of a stored row body read to build one preview
/// (`Store::latest_reply_text` bounds its query to this window). A cut landing
/// inside a link URL or an unclosed fence can leave a little raw markup; the
/// residual cleanup in `reply_preview_text` softens it, and the web helper
/// reads the same bounded window so both hosts agree.
pub const REPLY_PREVIEW_READ_CHARS: usize = REPLY_PREVIEW_MAX_LENGTH * 3;

fn fence() -> &'static Regex {
    static PATTERN: OnceLock<Regex> = OnceLock::new();
    PATTERN.get_or_init(|| Regex::new(r"(?s)```[^\n]*\n?(.*?)```").unwrap())
}

fn escape() -> &'static Regex {
    static PATTERN: OnceLock<Regex> = OnceLock::new();
    PATTERN.get_or_init(|| Regex::new(r"\\([\\`*_{}\[\]()#+\-.!~>|])").unwrap())
}

fn inline_code() -> &'static Regex {
    static PATTERN: OnceLock<Regex> = OnceLock::new();
    PATTERN.get_or_init(|| Regex::new(r"`([^`\n]+)`").unwrap())
}

fn image() -> &'static Regex {
    static PATTERN: OnceLock<Regex> = OnceLock::new();
    PATTERN.get_or_init(|| Regex::new(r"!\[[^\]]*\]\([^)]*\)").unwrap())
}

fn link() -> &'static Regex {
    static PATTERN: OnceLock<Regex> = OnceLock::new();
    PATTERN.get_or_init(|| Regex::new(r"\[([^\]]*)\]\([^)]*\)").unwrap())
}

fn heading() -> &'static Regex {
    static PATTERN: OnceLock<Regex> = OnceLock::new();
    PATTERN.get_or_init(|| Regex::new(r"(?m)^\s{0,3}#{1,6}\s+").unwrap())
}

fn quote() -> &'static Regex {
    static PATTERN: OnceLock<Regex> = OnceLock::new();
    PATTERN.get_or_init(|| Regex::new(r"(?m)^\s{0,3}>\s?").unwrap())
}

fn list_marker() -> &'static Regex {
    static PATTERN: OnceLock<Regex> = OnceLock::new();
    PATTERN.get_or_init(|| Regex::new(r"(?m)^\s{0,3}(?:[-*+]|\d{1,9}[.)])\s+").unwrap())
}

// Asterisk/tilde/double-underscore markers strip freely; a single underscore
// only strips at a word boundary so `snake_case` identifiers keep theirs.
fn emphasis() -> &'static Regex {
    static PATTERN: OnceLock<Regex> = OnceLock::new();
    PATTERN.get_or_init(|| Regex::new(r"\*\*|__|~~|\*").unwrap())
}

fn underscore_delim() -> &'static Regex {
    static PATTERN: OnceLock<Regex> = OnceLock::new();
    PATTERN.get_or_init(|| Regex::new(r"(^|[^0-9A-Za-z_])_|_([^0-9A-Za-z_]|$)").unwrap())
}

fn placeholder() -> &'static Regex {
    static PATTERN: OnceLock<Regex> = OnceLock::new();
    PATTERN.get_or_init(|| Regex::new(r"\x00(\d+)\x00").unwrap())
}

fn guard(text: &str, pattern: &Regex, guarded: &RefCell<Vec<String>>) -> String {
    pattern
        .replace_all(text, |caps: &Captures| {
            let mut values = guarded.borrow_mut();
            values.push(
                caps.get(1)
                    .map_or(String::new(), |m| m.as_str().to_string()),
            );
            format!("\x00{}\x00", values.len() - 1)
        })
        .into_owned()
}

fn truncate_graphemes(value: &str, budget: usize) -> String {
    let mut used = 0;
    let mut cut = String::new();
    for grapheme in value.graphemes(true) {
        let width = grapheme.chars().count();
        if used + width > budget {
            break;
        }
        used += width;
        cut.push_str(grapheme);
    }
    cut
}

/// Flatten provider markdown into one readable line for a preview.
pub fn reply_preview_text(markdown: &str) -> String {
    let guarded: RefCell<Vec<String>> = RefCell::new(Vec::new());
    let mut text = guard(markdown, fence(), &guarded);
    text = guard(&text, escape(), &guarded);
    text = guard(&text, inline_code(), &guarded);
    text = image().replace_all(&text, "").into_owned();
    text = link().replace_all(&text, "$1").into_owned();
    text = heading().replace_all(&text, "").into_owned();
    text = quote().replace_all(&text, "").into_owned();
    text = list_marker().replace_all(&text, "· ").into_owned();
    text = emphasis().replace_all(&text, "").into_owned();
    text = underscore_delim().replace_all(&text, "$1$2").into_owned();
    let values = guarded.into_inner();
    // A guarded span can itself hold an earlier placeholder (inline code with
    // an escaped character), so restore in a bounded loop until none remain
    // instead of a single pass that would leak NUL bytes and a stray digit.
    for _ in 0..10 {
        if !text.contains('\x00') {
            break;
        }
        text = placeholder()
            .replace_all(&text, |caps: &Captures| {
                caps.get(1)
                    .and_then(|m| m.as_str().parse::<usize>().ok())
                    .and_then(|index| values.get(index).cloned())
                    .unwrap_or_default()
            })
            .into_owned();
    }
    let text = placeholder().replace_all(&text, "").into_owned();
    let text = text.replace(['\x00', '`'], "");
    let collapsed = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.chars().count() <= REPLY_PREVIEW_MAX_LENGTH {
        return collapsed;
    }
    let cut = truncate_graphemes(&collapsed, REPLY_PREVIEW_MAX_LENGTH - 1);
    format!("{}…", cut.trim_end())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_headings_quotes_and_list_markers() {
        assert_eq!(
            reply_preview_text("## Summary\n\n> quoted line\n\n- one\n- two"),
            "Summary quoted line · one · two"
        );
    }

    #[test]
    fn keeps_fenced_code_content_without_the_fences() {
        assert_eq!(
            reply_preview_text("Run this:\n\n```bash\npnpm test\n```"),
            "Run this: pnpm test"
        );
    }

    #[test]
    fn unwraps_links_and_drops_images() {
        assert_eq!(
            reply_preview_text("See [the docs](https://example.com) for details."),
            "See the docs for details."
        );
        assert_eq!(
            reply_preview_text("![chart](https://img.example/c.png)"),
            ""
        );
    }

    #[test]
    fn drops_emphasis_markers_but_keeps_the_words() {
        assert_eq!(
            reply_preview_text("**bold** *italic* ~~struck~~ __under__ _em_"),
            "bold italic struck under em"
        );
    }

    #[test]
    fn keeps_inline_code_content() {
        assert_eq!(
            reply_preview_text("The fix is in `src/a.ts`."),
            "The fix is in src/a.ts."
        );
    }

    #[test]
    fn collapses_whitespace_into_single_spaces() {
        assert_eq!(
            reply_preview_text("one\n\n two\tthree   four"),
            "one two three four"
        );
    }

    #[test]
    fn caps_the_preview_at_the_max_length_including_the_ellipsis() {
        let text = "word ".repeat(100);
        let preview = reply_preview_text(&text);
        assert_eq!(preview.chars().count(), REPLY_PREVIEW_MAX_LENGTH);
        assert!(preview.ends_with('…'));
        let expected_prefix: String = text.chars().take(239).collect();
        assert_eq!(preview.trim_end_matches('…'), expected_prefix);
    }

    #[test]
    fn never_splits_an_emoji_grapheme() {
        let family = "👨‍👩‍👧‍👦";
        let text = format!("{}{}{}", "x".repeat(236), family, "y".repeat(10));
        assert_eq!(reply_preview_text(&text), format!("{}…", "x".repeat(236)));
    }

    #[test]
    fn restores_an_escaped_char_nested_inside_inline_code() {
        assert_eq!(
            reply_preview_text("Use the `\\*` wildcard"),
            "Use the * wildcard"
        );
    }

    #[test]
    fn keeps_intraword_underscores_in_identifiers() {
        assert_eq!(
            reply_preview_text("some_variable_name here"),
            "some_variable_name here"
        );
        assert_eq!(reply_preview_text("_em_ and __bold__"), "em and bold");
    }

    #[test]
    fn a_literal_placeholder_collision_restores_to_empty() {
        assert_eq!(reply_preview_text("a\x000\x00b"), "ab");
    }

    #[test]
    fn truncates_emoji_by_code_points_like_the_web_helper() {
        let text = "🎉".repeat(250);
        let preview = reply_preview_text(&text);
        assert_eq!(preview, format!("{}…", "🎉".repeat(239)));
        assert_eq!(preview.chars().count(), REPLY_PREVIEW_MAX_LENGTH);
    }
}
