//! Native URL policy for the integrated browser.
//!
//! One policy, two callers. The tool surface is strict: an agent may ask for an
//! absolute `http`/`https` URL and nothing else. The address bar is lenient: a
//! bare host or a search phrase is a person typing, not a URL. Both end in
//! [`navigation_allowed`], which is also what the child webview's navigation
//! handler consults, so a page cannot talk its way past the toolbar.

use url::Url;

/// Tool-surface error contract. The strings are the contract: the sidecar
/// passes them through as MCP tool errors, so they are asserted in tests.
pub const NO_PANE: &str = "No browser pane open for this session. Ask the user to open one.";
pub const ACCESS_OFF: &str = "Browser access is off for this session";
pub const TAKEN_OVER: &str = "User took over control. Wait until they hand back.";
pub const HIDDEN: &str = "Browser pane is not visible. Switch to its tab and try again.";
pub const STALE_REF: &str = "Ref is stale; take a new snapshot.";
pub const UNSUPPORTED_SCHEME: &str = "Only http and https URLs are allowed in a browser pane.";
/// Returned by `browser_screenshot` on platforms without a capture path.
#[allow(dead_code)] // used on every non-macOS build
pub const SCREENSHOT_UNSUPPORTED: &str =
    "Screenshots are only supported on macOS in this version. Use browser_snapshot.";

const SEARCH_PREFIX: &str = "https://www.google.com/search?q=";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ToolError {
    message: String,
}

impl ToolError {
    pub fn new(message: &str) -> Self {
        Self {
            message: message.to_string(),
        }
    }

    pub fn message(&self) -> &str {
        &self.message
    }
}

impl std::fmt::Display for ToolError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for ToolError {}

/// Strict policy: the input must already be an absolute http(s) URL.
pub fn navigation_allowed(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(UNSUPPORTED_SCHEME.into());
    }
    let url = Url::parse(trimmed).map_err(|_| UNSUPPORTED_SCHEME.to_string())?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(UNSUPPORTED_SCHEME.into());
    }
    if url.host_str().is_none_or(str::is_empty) {
        return Err(UNSUPPORTED_SCHEME.into());
    }
    Ok(url.to_string())
}

/// What a brand-new pane may show before anyone has navigated: a blank
/// document, or an ordinary http(s) URL. Everything a page later asks for
/// still goes through [`navigation_allowed`].
pub fn initial_document(raw: &str) -> Result<String, String> {
    if raw.trim() == "about:blank" {
        return Ok("about:blank".into());
    }
    navigation_allowed(raw)
}

/// Address-bar policy: a URL, a bare host, or a search phrase.
pub fn address_bar_target(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Enter a URL or a search".into());
    }
    if trimmed.contains("://") {
        return navigation_allowed(trimmed);
    }
    if let Some(rest) = trimmed.strip_prefix("//") {
        return navigation_allowed(&format!("https://{rest}"));
    }
    if looks_like_host(trimmed) {
        let scheme = if is_loopback_host(trimmed) {
            "http"
        } else {
            "https"
        };
        return navigation_allowed(&format!("{scheme}://{trimmed}"));
    }
    Ok(format!("{SEARCH_PREFIX}{}", encode_query(trimmed)))
}

fn looks_like_host(value: &str) -> bool {
    if value.contains(char::is_whitespace) {
        return false;
    }
    let host = authority_host(value);
    if host.is_empty() || host.starts_with('.') {
        return false;
    }
    if is_loopback_host(host) || host.parse::<std::net::IpAddr>().is_ok() {
        return true;
    }
    if host.starts_with('[') {
        let inner = host.trim_start_matches('[').trim_end_matches(']');
        return inner.parse::<std::net::Ipv6Addr>().is_ok();
    }
    if !host.contains('.') {
        return false;
    }
    host.split('.').all(|label| {
        !label.is_empty()
            && label
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    })
}

/// The host part of an authority, with an IPv6 literal kept bracketed so
/// `[::1]:3000` is one host instead of an empty label before its first colon.
fn authority_host(value: &str) -> &str {
    let authority = value.split(['/', '?', '#']).next().unwrap_or_default();
    if let Some(rest) = authority.strip_prefix('[') {
        if let Some(close) = rest.find(']') {
            return &authority[..close + 2];
        }
    }
    authority.split(':').next().unwrap_or_default()
}

fn is_loopback_host(value: &str) -> bool {
    let host = authority_host(value);
    host.eq_ignore_ascii_case("localhost")
        || matches!(host, "127.0.0.1" | "0.0.0.0" | "[::1]" | "::1")
}

fn encode_query(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.as_bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*byte as char)
            }
            b' ' => out.push('+'),
            other => out.push_str(&format!("%{other:02X}")),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn http_and_https_are_allowed() {
        assert_eq!(
            navigation_allowed("https://example.com/a?b=1").unwrap(),
            "https://example.com/a?b=1"
        );
        assert_eq!(
            navigation_allowed("  http://localhost:3000/  ").unwrap(),
            "http://localhost:3000/"
        );
    }

    #[test]
    fn privileged_and_local_schemes_are_refused() {
        for raw in [
            "file:///etc/passwd",
            "data:text/html,<h1>hi</h1>",
            "javascript:alert(1)",
            "vibegridartifact://index.html",
            "about:blank",
            "",
            "   ",
            "example.com",
            "/tmp/page.html",
        ] {
            assert_eq!(
                navigation_allowed(raw).unwrap_err(),
                UNSUPPORTED_SCHEME,
                "{raw} must be refused"
            );
        }
    }

    #[test]
    fn only_a_blank_document_is_allowed_before_navigation() {
        assert_eq!(initial_document("about:blank").unwrap(), "about:blank");
        assert_eq!(
            initial_document("http://localhost:3000").unwrap(),
            "http://localhost:3000/"
        );
        assert_eq!(
            initial_document("file:///etc/passwd").unwrap_err(),
            UNSUPPORTED_SCHEME
        );
    }

    #[test]
    fn address_bar_sends_loopback_to_http() {
        assert_eq!(
            address_bar_target("localhost:3000").unwrap(),
            "http://localhost:3000/"
        );
        assert_eq!(
            address_bar_target("127.0.0.1:8080/app").unwrap(),
            "http://127.0.0.1:8080/app"
        );
    }

    #[test]
    fn address_bar_recognizes_loopback_in_any_case() {
        // Host names are case-insensitive, and the scheme decision happens
        // before the URL parser lowercases anything. Sending LOCALHOST to
        // https would fail to connect.
        assert_eq!(
            address_bar_target("LOCALHOST:3000").unwrap(),
            "http://localhost:3000/"
        );
    }

    #[test]
    fn address_bar_sends_bracketed_ipv6_loopback_to_http() {
        assert_eq!(
            address_bar_target("[::1]:3000").unwrap(),
            "http://[::1]:3000/"
        );
    }

    #[test]
    fn address_bar_accepts_a_bracketed_ipv6_host() {
        // A bracket is what tells a person's input apart from a search phrase;
        // without it the address bar would search for the literal text.
        assert_eq!(
            address_bar_target("[2001:db8::1]:8080").unwrap(),
            "https://[2001:db8::1]:8080/"
        );
    }

    #[test]
    fn address_bar_sends_hosts_to_https() {
        assert_eq!(
            address_bar_target("example.com/docs").unwrap(),
            "https://example.com/docs"
        );
    }

    #[test]
    fn address_bar_treats_a_phrase_as_a_search() {
        let target = address_bar_target("tauri child webview").unwrap();
        assert!(target.starts_with(SEARCH_PREFIX), "{target}");
        assert!(target.ends_with("tauri+child+webview"), "{target}");
    }

    #[test]
    fn address_bar_keeps_an_explicit_scheme_but_still_policies_it() {
        assert_eq!(
            address_bar_target("https://example.com").unwrap(),
            "https://example.com/"
        );
        assert_eq!(
            address_bar_target("file:///etc/passwd").unwrap_err(),
            UNSUPPORTED_SCHEME
        );
    }

    #[test]
    fn address_bar_searches_with_the_default_engine() {
        // A new pane starts at Google, so a phrase must not take a detour
        // through another provider.
        let target = address_bar_target("tauri child webview").unwrap();
        assert_eq!(
            target,
            "https://www.google.com/search?q=tauri+child+webview"
        );
    }
}
