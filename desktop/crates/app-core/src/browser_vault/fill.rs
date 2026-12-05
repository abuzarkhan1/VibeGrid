//! The fixed script injected into a pane to fill one saved login. It reads
//! nothing from the page, never submits, and only touches the top document.

pub fn payload(origin: &str, username: &str, password: &str) -> String {
    let payload = serde_json::json!({ "origin": origin, "u": username, "p": password }).to_string();
    payload
        .replace('\u{2028}', "\\u2028")
        .replace('\u{2029}', "\\u2029")
}

pub fn script(origin: &str, username: &str, password: &str) -> String {
    let data = payload(origin, username, password);
    format!(
        r#"(() => {{
  const data = {data};
  if (location.origin !== data.origin) {{
    return JSON.stringify({{ error: "The page changed. Review the site before filling this login." }});
  }}
  const visible = (element) => !element.disabled && element.getClientRects().length > 0;
  const setValue = (element, value) => {{
    const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
    descriptor.set.call(element, value);
    element.dispatchEvent(new Event("input", {{ bubbles: true }}));
    element.dispatchEvent(new Event("change", {{ bubbles: true }}));
  }};
  const passwords = Array.from(document.querySelectorAll('input[type="password"]')).filter(visible);
  const password = passwords[0] || null;
  const scope = (password && password.form) || document;
  const hint = (element) =>
    ((element.name || "") + " " + (element.id || "") + " " + (element.placeholder || "")).toLowerCase();
  const users = Array.from(scope.querySelectorAll("input")).filter(
    (element) =>
      element !== password &&
      element.type !== "password" &&
      element.type !== "hidden" &&
      visible(element) &&
      (element.autocomplete === "username" ||
        element.autocomplete === "email" ||
        /user|email|login|account/.test(hint(element)))
  );
  const username = users[0] || null;
  if (username) setValue(username, String(data.u));
  if (password) setValue(password, String(data.p));
  return JSON.stringify({{
    filledUsername: Boolean(username),
    filledPassword: Boolean(password)
  }});
}})()"#
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn awkward_credentials_survive_the_payload_encoding() {
        let username = "a\"b\\c<script>&";
        let password = "line\nbreak\u{2028}\u{2029}with \"quotes\" and \\slashes\\";
        let encoded = payload("https://example.com", username, password);

        assert!(
            !encoded.contains('\n'),
            "a raw newline would break the script"
        );
        assert!(!encoded.contains('\u{2028}'));
        assert!(!encoded.contains('\u{2029}'));
        let value: serde_json::Value = serde_json::from_str(&encoded).unwrap();
        assert_eq!(value["u"], username);
        assert_eq!(value["p"], password);
    }

    #[test]
    fn the_script_never_submits_the_form() {
        let source = script("https://example.com", "ada", "hunter2");
        for forbidden in [".submit(", "requestSubmit", "click(", "form.submit"] {
            assert!(!source.contains(forbidden), "{forbidden} must not appear");
        }
    }

    #[test]
    fn the_script_sets_values_through_native_setters_and_announces_them() {
        let source = script("https://example.com", "ada", "hunter2");
        assert!(source.contains("HTMLInputElement.prototype"));
        assert!(source.contains("\"input\""));
        assert!(source.contains("\"change\""));
        assert!(
            source.contains("input[type=\\\"password\\\"]")
                || source.contains("input[type=\"password\"]")
        );
    }

    #[test]
    fn a_document_change_refuses_before_touching_any_input() {
        let source = script("https://example.com", "ada", "hunter2");
        let guard = source.find("location.origin !== data.origin").unwrap();
        let refusal = source.find("The page changed").unwrap();
        let inputs = source.find("querySelectorAll").unwrap();
        assert!(guard < refusal && refusal < inputs);
    }

    #[test]
    fn the_password_appears_once_inside_the_payload() {
        let password = "distinct-credential-4f2a";
        let source = script("https://example.com", "ada", password);
        assert_eq!(source.matches(password).count(), 1);
    }
}
