use std::sync::OnceLock;

use regex::Regex;

pub const MASK: &str = "[hidden]";

fn patterns() -> &'static [Regex] {
    static PATTERNS: OnceLock<Vec<Regex>> = OnceLock::new();
    PATTERNS.get_or_init(|| {
        [
            r"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)",
            r"\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}",
            r"\bgh[pousr]_[A-Za-z0-9]{20,}",
            r"\bgithub_pat_[A-Za-z0-9_]{20,}",
            r"\bxox[abprs]-[A-Za-z0-9-]{10,}",
            r"\bA(?:KIA|SIA)[A-Z0-9]{16}\b",
            r"\bAIza[A-Za-z0-9_-]{30,}",
            r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}",
        ]
        .into_iter()
        .filter_map(|pattern| Regex::new(pattern).ok())
        .collect()
    })
}

fn labelled() -> &'static Regex {
    static LABELLED: OnceLock<Regex> = OnceLock::new();
    LABELLED.get_or_init(|| {
        Regex::new(
            r#"(?i)((?:[A-Z0-9_]*(?:password|passwd|secret|api[_-]?key|access[_-]?key|auth[_-]?token|access[_-]?token)[A-Z0-9_]*|authorization)["']?\s*[:=]\s*["']?(?:bearer\s+|basic\s+)?)([^\s"',;]{6,})"#,
        )
        .expect("the labelled secret pattern compiles")
    })
}

pub fn redact(text: &str) -> String {
    let mut out = text.to_string();
    for pattern in patterns() {
        if pattern.is_match(&out) {
            out = pattern.replace_all(&out, MASK).into_owned();
        }
    }
    labelled()
        .replace_all(&out, |found: &regex::Captures| {
            format!("{}{MASK}", &found[1])
        })
        .into_owned()
}

pub fn clip(text: &str, limit: usize) -> (String, bool) {
    match text.char_indices().nth(limit) {
        Some((at, _)) => (text[..at].to_string(), true),
        None => (text.to_string(), false),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_secret_shapes_are_masked_and_ordinary_code_is_kept() {
        let aws = format!("AKIA{}", "ABCDEFGHIJKLMNOP");
        for secret in [
            "sk-abcdefghijklmnopqrstuv",
            "ghp_abcdefghijklmnopqrstuvwxyz",
            aws.as_str(),
        ] {
            assert!(!redact(&format!("run {secret} now")).contains(secret));
        }
        assert_eq!(
            redact("API_KEY=\"hunter2hunter2\""),
            format!("API_KEY=\"{MASK}\"")
        );
        assert_eq!(
            redact("Authorization: Bearer abcdef123456"),
            format!("Authorization: Bearer {MASK}")
        );
        let code = "const total = items.reduce((a, b) => a + b.price, 0)";
        assert_eq!(redact(code), code);
    }

    #[test]
    fn clipping_never_splits_a_character() {
        assert_eq!(clip("héllo", 2), ("hé".to_string(), true));
        assert_eq!(clip("hé", 2), ("hé".to_string(), false));
    }
}
