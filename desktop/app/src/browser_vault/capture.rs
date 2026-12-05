//! The fixed script injected into a pane to offer saving a login on sign-in.
//! It reads the submitted username and password and hands them straight to the
//! host channel; it never logs, never submits, and never reaches the frontend.

use serde::Deserialize;

/// What the page hands the host channel. The host supplies the authoritative
/// page origin itself; the page never gets to name the site it is saving for.
#[derive(Debug, Deserialize)]
pub struct Captured {
    #[serde(rename = "u")]
    pub username: String,
    #[serde(rename = "p")]
    pub password: String,
}

pub fn parse(text: &str) -> Option<Captured> {
    serde_json::from_str(text).ok()
}

/// `sink` is the one host-channel statement that sends the `payload` string:
/// a WebKit message handler on macOS, a custom-scheme beacon under Tauri. The
/// password travels page-to-host only, never into the React frontend.
pub fn script(sink: &str) -> String {
    format!(
        r#"(() => {{
  const send = (payload) => {{ {sink} }};
  const visible = (element) => !element.disabled && element.getClientRects().length > 0;
  const hint = (element) =>
    ((element.name || "") + " " + (element.id || "") + " " + (element.placeholder || "")).toLowerCase();
  const gather = (form) => {{
    const passwords = Array.from(form.querySelectorAll('input[type="password"]')).filter(visible);
    const password = passwords[0];
    if (!password || !password.value) return null;
    const users = Array.from(form.querySelectorAll("input")).filter(
      (element) =>
        element !== password &&
        element.type !== "password" &&
        element.type !== "hidden" &&
        visible(element) &&
        (element.autocomplete === "username" ||
          element.autocomplete === "email" ||
          /user|email|login|account/.test(hint(element)))
    );
    const username = users[0] ? users[0].value : "";
    return {{ u: username, p: password.value }};
  }};
  document.addEventListener("submit", (event) => {{
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    const credential = gather(form);
    if (!credential) return;
    send(JSON.stringify(credential));
  }}, true);
}})()"#
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_script_never_submits_or_logs() {
        let source = script("window.webkit.messageHandlers.vaultCapture.postMessage(payload)");
        for forbidden in [
            ".submit(",
            "requestSubmit",
            "click(",
            "form.submit",
            "console.",
        ] {
            assert!(!source.contains(forbidden), "{forbidden} must not appear");
        }
    }

    #[test]
    fn the_script_reads_the_password_field_and_sends_through_the_sink() {
        let sink = "navigator.sendBeacon(\"vibegrid-vault://capture\", payload)";
        let source = script(sink);
        assert!(
            source.contains("input[type=\\\"password\\\"]")
                || source.contains("input[type=\"password\"]")
        );
        assert!(
            source.contains(sink),
            "the host channel must be the only sink"
        );
        assert!(source.contains("JSON.stringify"));
        assert!(source.contains("addEventListener(\"submit\""));
    }

    #[test]
    fn the_script_only_sends_when_a_password_was_actually_typed() {
        let source = script("sink(payload)");
        assert!(source.contains("!password.value"));
    }

    #[test]
    fn parse_reads_the_username_and_password_the_page_sent() {
        let captured = parse(r#"{"u":"ada@example.com","p":"hunter2"}"#).unwrap();
        assert_eq!(captured.username, "ada@example.com");
        assert_eq!(captured.password, "hunter2");
    }

    #[test]
    fn parse_survives_awkward_credentials() {
        let text = serde_json::json!({ "u": "a\"b\\c", "p": "line\nbreak\u{2028}with \"quotes\"" })
            .to_string();
        let captured = parse(&text).unwrap();
        assert_eq!(captured.username, "a\"b\\c");
        assert_eq!(captured.password, "line\nbreak\u{2028}with \"quotes\"");
    }

    #[test]
    fn parse_drops_malformed_or_incomplete_payloads() {
        assert!(parse("nonsense").is_none());
        assert!(parse("{}").is_none());
        assert!(parse(r#"{"u":"ada"}"#).is_none());
        assert!(parse(r#"{"p":"pw"}"#).is_none());
    }
}
