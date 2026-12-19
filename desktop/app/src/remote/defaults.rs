use serde_json::Value;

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
