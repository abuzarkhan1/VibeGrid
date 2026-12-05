//! Provider-facing connector names. The `<slug>_connector` suffix exists so a
//! connector never shares a server name with one the user configured directly:
//! Codex deep-merges same-named tables into one invalid entry. A name that
//! could pass for the app's own server gets a `custom_` prefix, because tool
//! policy may treat that name as trusted.

use unicode_normalization::char::is_combining_mark;
use unicode_normalization::UnicodeNormalization;
use url::Url;

pub const MAX_SLUG_LENGTH: usize = 24;
pub const MAX_NAME_LENGTH: usize = 60;
pub const SERVER_NAME_SUFFIX: &str = "_connector";

pub fn slug(name: &str) -> String {
    let folded = name.nfkd().collect::<String>().to_lowercase();
    let mut slug = String::with_capacity(folded.len());
    let mut in_run = true;
    for ch in folded.chars() {
        if is_combining_mark(ch) {
            continue;
        }
        if ch.is_ascii_lowercase() || ch.is_ascii_digit() {
            slug.push(ch);
            in_run = false;
        } else if !in_run {
            slug.push('_');
            in_run = true;
        }
    }
    trim_trailing_underscores(&mut slug);
    if !slug.starts_with(|ch: char| ch.is_ascii_lowercase()) {
        slug.insert_str(0, "mcp_");
        trim_trailing_underscores(&mut slug);
    }
    if slug.starts_with("vibegrid") {
        slug.insert_str(0, "custom_");
    }
    slug.truncate(MAX_SLUG_LENGTH);
    trim_trailing_underscores(&mut slug);
    slug
}

fn trim_trailing_underscores(slug: &mut String) {
    while slug.ends_with('_') {
        slug.pop();
    }
}

/// `supabase` -> `supabase_connector`.
pub fn server_name(slug: &str) -> String {
    format!("{slug}{SERVER_NAME_SUFFIX}")
}

/// A readable default name for a custom server: its host without
/// `mcp.`/`api.`/`www.`.
pub fn default_name(url: &str) -> Option<String> {
    let parsed = Url::parse(url).ok()?;
    let host = parsed.host_str()?;
    let host = host
        .strip_prefix("mcp.")
        .or_else(|| host.strip_prefix("api."))
        .or_else(|| host.strip_prefix("www."))
        .unwrap_or(host);
    Some(host.chars().take(MAX_NAME_LENGTH).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn punctuation_collapses_to_single_underscores() {
        assert_eq!(slug("Hugging Face"), "hugging_face");
        assert_eq!(slug("  Supabase  "), "supabase");
        assert_eq!(slug("a--b__c"), "a_b_c");
        assert_eq!(slug("Ünïcode Café"), "unicode_cafe");
    }

    #[test]
    fn a_leading_non_letter_gets_the_mcp_prefix() {
        assert_eq!(slug("1password"), "mcp_1password");
        assert_eq!(slug("---"), "mcp");
    }

    #[test]
    fn a_name_that_reads_as_the_apps_own_gets_the_custom_prefix() {
        assert_eq!(slug("VibeGrid Tools"), "custom_vibegrid_tools");
        assert_eq!(slug("vibegrid"), "custom_vibegrid");
    }

    #[test]
    fn the_slug_is_capped_without_a_trailing_underscore() {
        assert_eq!(slug(&"a".repeat(30)), "a".repeat(MAX_SLUG_LENGTH));
        let capped = slug(&format!("{} b", "a".repeat(23)));
        assert_eq!(capped, "a".repeat(23));
    }

    #[test]
    fn the_server_name_carries_the_connector_suffix() {
        assert_eq!(server_name("supabase"), "supabase_connector");
    }

    #[test]
    fn the_default_name_drops_the_host_prefix() {
        assert_eq!(
            default_name("https://mcp.supabase.com/mcp").as_deref(),
            Some("supabase.com")
        );
        assert_eq!(
            default_name("https://www.example.com/x").as_deref(),
            Some("example.com")
        );
        assert_eq!(
            default_name("https://netlify-mcp.netlify.app/mcp").as_deref(),
            Some("netlify-mcp.netlify.app")
        );
        assert_eq!(default_name("not a url"), None);
    }

    #[test]
    fn the_default_name_is_capped() {
        let host = format!("{}.example.com", "a".repeat(80));
        let name = default_name(&format!("https://{host}/mcp")).unwrap();
        assert_eq!(name.len(), MAX_NAME_LENGTH);
    }
}
