//! The defaults a computer applies to new work, when the caller brought none.
//!
//! A host keeps a small settings document (`settings.get`) that names the
//! provider and model its own new conversations start with. A desktop that
//! opens a project there reads it rather than inventing an answer from its own
//! catalog, so "the defaults for new work on this computer" means what it says.
//!
//! The caller always wins: these values are a fallback for a request that named
//! no model, never an override of one that did.

use serde_json::Value;

/// The model this host applies to new work for `provider`.
///
/// `None` when the document names no model, when it names a different provider
/// than the one this project runs, or when the model belongs to another
/// provider — a model name that belongs to a harness this session cannot start
/// would produce a request the host must refuse.
pub fn host_default_model(document: &Value, provider: &str) -> Option<String> {
    let provider = provider.trim();
    let model = document.get("defaultModel")?.as_str()?.trim();
    if model.is_empty() || provider.is_empty() {
        return None;
    }
    if let Some(stated) = document.get("defaultProvider").and_then(Value::as_str) {
        let stated = stated.trim();
        if !stated.is_empty() && stated != provider {
            return None;
        }
    }
    // A provider-qualified name says which harness it belongs to; a bare name
    // is that harness's own short name for the model. A name that qualifies
    // with nothing on one side is neither.
    match model.split_once(':') {
        Some((prefix, rest)) => {
            if prefix.is_empty() || rest.is_empty() {
                return None;
            }
            (prefix == provider).then(|| model.to_owned())
        }
        None => Some(model.to_owned()),
    }
}

#[cfg(test)]
mod tests {
    use super::host_default_model;
    use serde_json::json;

    #[test]
    fn reads_the_model_the_host_stores_for_new_work() {
        let document = json!({"defaultProvider":"codex","defaultModel":"codex:gpt-5"});
        assert_eq!(
            host_default_model(&document, "codex").as_deref(),
            Some("codex:gpt-5")
        );
    }

    #[test]
    fn ignores_a_model_belonging_to_another_harness() {
        // "claude:opus" cannot start on codex, and a silent substitution would
        // hand the host a request it must refuse.
        let document = json!({"defaultModel":"claude:opus"});
        assert_eq!(host_default_model(&document, "codex"), None);
        assert_eq!(
            host_default_model(&document, "claude").as_deref(),
            Some("claude:opus")
        );
    }

    #[test]
    fn ignores_a_document_that_names_another_provider() {
        let document = json!({"defaultProvider":"claude","defaultModel":"claude:opus"});
        assert_eq!(host_default_model(&document, "codex"), None);
    }

    #[test]
    fn keeps_a_bare_model_name_for_the_provider_asked_for() {
        let document = json!({"defaultModel":"gpt-5"});
        assert_eq!(
            host_default_model(&document, "codex").as_deref(),
            Some("gpt-5")
        );
    }

    #[test]
    fn answers_nothing_for_a_host_that_stores_nothing_usable() {
        for document in [
            json!({}),
            json!({"defaultModel":""}),
            json!({"defaultModel":"   "}),
            json!({"defaultModel":42}),
            json!({"defaultModel":":"}),
            json!({"defaultProvider":"codex"}),
        ] {
            assert_eq!(host_default_model(&document, "codex"), None, "{document}");
        }
    }
}
