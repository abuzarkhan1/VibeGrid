//! A local-only audit trail of vault use: which login was revealed or filled
//! and when. It records identifiers and event names, never a password, cookie
//! or username, and it never leaves this machine.

use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;

use super::files;

pub const AUDIT_MAX_BYTES: usize = 256 * 1024;
const AUDIT_FILE: &str = "audit.jsonl";

#[derive(Serialize)]
struct Entry {
    at: i64,
    event: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    origin: Option<String>,
}

/// Append one event. Best-effort: an audit write must never fail the vault
/// operation it describes.
pub fn record(directory: &Path, event: &'static str, id: Option<&str>, origin: Option<&str>) {
    let entry = Entry {
        at: now_ms(),
        event,
        id: id.map(str::to_string),
        origin: origin.map(str::to_string),
    };
    let Ok(line) = serde_json::to_string(&entry) else {
        return;
    };
    let path = directory.join(AUDIT_FILE);
    let mut text = match files::read_private(&path, AUDIT_MAX_BYTES) {
        Ok(Some(bytes)) => String::from_utf8(bytes.to_vec()).unwrap_or_default(),
        _ => String::new(),
    };
    text.push_str(&line);
    text.push('\n');
    let text = trim_to_cap(&text);
    let _ = files::write_private(directory, &path, text.as_bytes());
}

/// Keep the newest lines that fit the cap so the trail cannot grow unbounded.
fn trim_to_cap(text: &str) -> String {
    if text.len() <= AUDIT_MAX_BYTES {
        return text.to_string();
    }
    let mut kept: Vec<&str> = Vec::new();
    let mut size = 0;
    for line in text.lines().rev() {
        let len = line.len() + 1;
        if size + len > AUDIT_MAX_BYTES {
            break;
        }
        size += len;
        kept.push(line);
    }
    kept.reverse();
    let mut out = kept.join("\n");
    out.push('\n');
    out
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(label: &str) -> std::path::PathBuf {
        let root = std::env::temp_dir().join(format!(
            "vibegrid-vault-audit-{label}-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    #[test]
    fn an_event_records_identifiers_but_never_a_secret() {
        let root = scratch("event");
        record(
            &root,
            "reveal",
            Some("login-1"),
            Some("https://example.com"),
        );
        let text = std::fs::read_to_string(root.join(AUDIT_FILE)).unwrap();
        assert!(text.contains("\"event\":\"reveal\""));
        assert!(text.contains("\"id\":\"login-1\""));
        assert!(text.contains("https://example.com"));
        assert!(!text.contains("password"));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn the_trail_stays_within_its_cap_and_keeps_the_newest_events() {
        let root = scratch("cap");
        for index in 0..5_000 {
            record(&root, "fill", Some(&format!("login-{index}")), None);
        }
        let path = root.join(AUDIT_FILE);
        let bytes = std::fs::read(&path).unwrap();
        assert!(bytes.len() <= AUDIT_MAX_BYTES);
        let text = String::from_utf8(bytes).unwrap();
        assert!(text.contains("login-4999"));
        assert!(!text.contains("\"login-0\""));
        std::fs::remove_dir_all(root).unwrap();
    }
}
