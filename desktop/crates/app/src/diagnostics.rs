//! Local diagnostics bundle: a capped, redacted error ring and a folder export.
//! Nothing leaves the machine; the bundle is written where the user chooses.

use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::io;
use std::path::{Path, PathBuf};

pub const BUFFER_CAPACITY: usize = 200;

pub const README: &str = "\
VibeGrid diagnostics bundle

Included:
- app.json: app version, OS, architecture, locale and uptime.
- providers.json: provider ids, configured binary file names, and sign-in state when known.
- state.json: non-secret settings and storage sizes.
- errors.json: the most recent warnings and errors, redacted.

Not included:
- chats, prompts or message content
- API keys or tokens
- absolute home paths (written as ~)
- project file contents

Nothing in this folder is uploaded anywhere.
";

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Entry {
    pub at_ms: u64,
    pub code: String,
    pub message: String,
}

#[derive(Debug)]
pub struct Buffer {
    capacity: usize,
    entries: VecDeque<Entry>,
}

impl Buffer {
    pub fn new(capacity: usize) -> Self {
        Self {
            capacity: capacity.max(1),
            entries: VecDeque::new(),
        }
    }

    /// Secrets and absolute home paths are stripped before they reach the ring,
    /// so a record can never hold them even if the export is never run.
    pub fn record(&mut self, code: &str, message: &str, home: Option<&str>, at_ms: u64) {
        if self.entries.len() == self.capacity {
            self.entries.pop_front();
        }
        self.entries.push_back(Entry {
            at_ms,
            code: code.to_owned(),
            message: redact(message, home),
        });
    }

    pub fn snapshot(&self) -> Vec<Entry> {
        self.entries.iter().cloned().collect()
    }
}

pub fn redact(text: &str, home: Option<&str>) -> String {
    let mut out = text.to_owned();
    if let Some(home) = home.map(str::trim).filter(|home| !home.is_empty()) {
        out = out.replace(home, "~");
    }
    mask_tokens(&strip_url_queries(&out))
}

/// Sizes of the storage files a bundle reports, walked two levels below the
/// data directory so a stray checkout there cannot make an export slow.
pub fn storage_usage(dir: &Path) -> Vec<serde_json::Value> {
    fn walk(dir: &Path, depth: usize, files: &mut Vec<(String, u64)>) {
        if depth > 2 {
            return;
        }
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            if meta.is_dir() {
                walk(&path, depth + 1, files);
                continue;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            let tracked = [".db", ".db-wal", ".db-shm", ".sqlite"]
                .iter()
                .any(|suffix| name.ends_with(suffix));
            if tracked {
                files.push((name, meta.len()));
            }
        }
    }
    let mut files = Vec::new();
    walk(dir, 0, &mut files);
    files.sort();
    files
        .into_iter()
        .map(|(name, bytes)| serde_json::json!({"name": name, "bytes": bytes}))
        .collect()
}

/// Provider rows for `providers.json`: ids and binary file names, never paths.
pub fn provider_rows(paths: impl IntoIterator<Item = (String, String)>) -> serde_json::Value {
    let mut rows: Vec<serde_json::Value> = paths
        .into_iter()
        .map(|(id, path)| {
            let binary = Path::new(path.trim())
                .file_name()
                .map(|name| name.to_string_lossy().into_owned());
            serde_json::json!({"id": id, "binary": binary, "auth": "unknown"})
        })
        .collect();
    rows.sort_by_key(|row| row["id"].as_str().unwrap_or_default().to_owned());
    serde_json::Value::Array(rows)
}

fn strip_url_queries(text: &str) -> String {
    const END: [char; 9] = [' ', '\n', '\t', '"', '\'', ')', ']', '>', ','];
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(start) = rest.find("http://").or_else(|| rest.find("https://")) {
        out.push_str(&rest[..start]);
        let tail = &rest[start..];
        let end = tail.find(END).unwrap_or(tail.len());
        let url = &tail[..end];
        let cut = url.find('?').or_else(|| url.find('#')).unwrap_or(url.len());
        out.push_str(&url[..cut]);
        rest = &tail[end..];
    }
    out.push_str(rest);
    out
}

fn mask_tokens(text: &str) -> String {
    const PREFIXES: [&str; 11] = [
        "sk-",
        "ghp_",
        "gho_",
        "ghu_",
        "ghs_",
        "ghr_",
        "github_pat_",
        "xoxb-",
        "xoxp-",
        "AKIA",
        "AIza",
    ];
    const MIN_SECRET: usize = 8;
    let mut out = String::with_capacity(text.len());
    let chars: Vec<char> = text.chars().collect();
    let mut index = 0;
    while index < chars.len() {
        let boundary = index == 0 || !chars[index - 1].is_ascii_alphanumeric();
        let consumed = boundary
            .then(|| {
                PREFIXES.iter().find_map(|prefix| {
                    let prefix: Vec<char> = prefix.chars().collect();
                    let matches = chars[index..].starts_with(&prefix);
                    if !matches {
                        return None;
                    }
                    let mut end = index + prefix.len();
                    while end < chars.len()
                        && (chars[end].is_ascii_alphanumeric()
                            || matches!(chars[end], '_' | '-' | '.'))
                    {
                        end += 1;
                    }
                    (end - index - prefix.len() >= MIN_SECRET).then_some(end)
                })
            })
            .flatten()
            .or_else(|| {
                let bearer: Vec<char> = "Bearer ".chars().collect();
                (boundary && chars[index..].starts_with(&bearer)).then(|| {
                    let mut end = index + bearer.len();
                    while end < chars.len()
                        && (chars[end].is_ascii_alphanumeric()
                            || matches!(chars[end], '_' | '-' | '.' | '~' | '+'))
                    {
                        end += 1;
                    }
                    (end > index + bearer.len()).then_some(end)
                })?
            });
        if let Some(end) = consumed {
            out.push_str("[redacted]");
            index = end;
        } else {
            out.push(chars[index]);
            index += 1;
        }
    }
    out
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AppInfo {
    pub version: String,
    pub os: String,
    pub arch: String,
    pub locale: String,
    pub uptime_s: u64,
}

impl AppInfo {
    pub fn new(version: &str, uptime_s: u64) -> Self {
        let locale = ["LC_ALL", "LC_MESSAGES", "LANG"]
            .iter()
            .find_map(|key| std::env::var(key).ok())
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| "unknown".into());
        Self {
            version: version.to_owned(),
            os: std::env::consts::OS.into(),
            arch: std::env::consts::ARCH.into(),
            locale,
            uptime_s,
        }
    }
}

#[derive(Debug)]
pub struct Bundle {
    pub created_ms: u64,
    pub app: AppInfo,
    pub providers: serde_json::Value,
    pub state: serde_json::Value,
    pub errors: Vec<Entry>,
}

pub fn write_bundle(root: &Path, bundle: &Bundle, home: Option<&str>) -> io::Result<PathBuf> {
    std::fs::create_dir_all(root)?;
    // Two exports can share a millisecond; claim a fresh directory instead
    // of overwriting the earlier bundle.
    let mut suffix = 1;
    let dir = loop {
        let name = if suffix == 1 {
            format!("diagnostics-{}", bundle.created_ms)
        } else {
            format!("diagnostics-{}-{suffix}", bundle.created_ms)
        };
        let candidate = root.join(name);
        match std::fs::create_dir(&candidate) {
            Ok(()) => break candidate,
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => suffix += 1,
            Err(error) => return Err(error),
        }
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700))?;
    }
    let files = [
        (
            "app.json",
            serde_json::to_string_pretty(&bundle.app).unwrap_or_default(),
        ),
        (
            "providers.json",
            serde_json::to_string_pretty(&bundle.providers).unwrap_or_default(),
        ),
        (
            "state.json",
            serde_json::to_string_pretty(&bundle.state).unwrap_or_default(),
        ),
        (
            "errors.json",
            serde_json::to_string_pretty(&bundle.errors).unwrap_or_default(),
        ),
        ("README.txt", README.to_owned()),
    ];
    for (name, body) in files {
        std::fs::write(dir.join(name), redact(&body, home))?;
    }
    Ok(dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redaction_strips_home_tokens_and_query_strings() {
        let home = Some("/Users/example");
        assert_eq!(
            redact("open /Users/example/work/app.rs failed", home),
            "open ~/work/app.rs failed"
        );
        assert_eq!(
            redact("key sk-ant-api03-AbC123def456 leaked", home),
            "key [redacted] leaked"
        );
        assert_eq!(
            redact("token ghp_abcdefghijklmnopqrstuvwxyz0123456789 sent", home),
            "token [redacted] sent"
        );
        assert_eq!(redact("akia AKIAIOSFODNN7EXAMPLE", home), "akia [redacted]");
        assert_eq!(
            redact(
                "call https://api.example.com/v1/run?token=abc&x=1 now",
                home
            ),
            "call https://api.example.com/v1/run now"
        );
        assert_eq!(
            redact("Authorization: Bearer eyJhbGciOiJIUzI1NiJ9", home),
            "Authorization: [redacted]"
        );
        assert_eq!(
            redact("task-based work is fine", home),
            "task-based work is fine"
        );
        assert_eq!(
            redact("home is C:\\Users\\ana\\proj", Some("C:\\Users\\ana")),
            "home is ~\\proj"
        );
        assert_eq!(redact("nothing to hide", None), "nothing to hide");
    }

    #[test]
    fn buffer_keeps_the_newest_entries_and_redacts_on_record() {
        let mut buffer = Buffer::new(3);
        for index in 0..5 {
            buffer.record(
                "provider-spawn",
                &format!("spawn failed {index} under /Users/example/work"),
                Some("/Users/example"),
                1_000 + index as u64,
            );
        }
        let entries = buffer.snapshot();
        assert_eq!(entries.len(), 3);
        assert_eq!(entries[0].at_ms, 1_002);
        assert_eq!(entries[2].at_ms, 1_004);
        assert!(entries
            .iter()
            .all(|entry| !entry.message.contains("/Users/example")));
        assert!(entries[0].message.contains("~/work"));
        let mut tiny = Buffer::new(0);
        tiny.record("code", "message", None, 7);
        assert_eq!(
            tiny.snapshot(),
            vec![Entry {
                at_ms: 7,
                code: "code".into(),
                message: "message".into(),
            }]
        );
    }

    #[test]
    fn storage_usage_walks_two_levels_and_keeps_known_files() {
        use std::time::{SystemTime, UNIX_EPOCH};
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("vibegrid-storage-{stamp}"));
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("usage.db"), b"0123456789").unwrap();
        std::fs::write(root.join("usage.db-wal"), b"abc").unwrap();
        std::fs::write(root.join("notes.txt"), b"ignore me").unwrap();
        let nested = root.join("chats/project");
        std::fs::create_dir_all(&nested).unwrap();
        std::fs::write(nested.join("store.db"), b"01234").unwrap();
        let rows = storage_usage(&root);
        let names: Vec<&str> = rows.iter().filter_map(|row| row["name"].as_str()).collect();
        assert_eq!(names, ["store.db", "usage.db", "usage.db-wal"]);
        let usage = rows.iter().find(|row| row["name"] == "usage.db").unwrap();
        assert_eq!(usage["bytes"], 10);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn provider_rows_carry_names_not_absolute_paths() {
        let rows = provider_rows([
            (
                "claude".to_string(),
                "/Users/ana/.local/bin/claude".to_string(),
            ),
            ("codex".to_string(), "/opt/homebrew/bin/codex".to_string()),
        ]);
        assert_eq!(rows[0]["id"], "claude");
        assert_eq!(rows[0]["binary"], "claude");
        assert_eq!(rows[0]["auth"], "unknown");
        assert_eq!(rows[1]["id"], "codex");
        assert!(!rows.to_string().contains("/Users/ana"));
        assert!(!rows.to_string().contains("/opt/homebrew"));
    }

    #[test]
    fn two_bundles_in_the_same_millisecond_keep_separate_directories() {
        let root = tempfile::tempdir().unwrap();
        let bundle = Bundle {
            created_ms: 1_700_000_000_000,
            app: AppInfo::new("1.2.3", 42),
            providers: serde_json::json!([]),
            state: serde_json::json!({}),
            errors: vec![],
        };
        let first = write_bundle(root.path(), &bundle, None).unwrap();
        let second = write_bundle(root.path(), &bundle, None).unwrap();
        assert_ne!(
            first, second,
            "a second export must not overwrite the first"
        );
        assert!(first.join("app.json").exists());
        assert!(second.join("app.json").exists());
    }

    #[test]
    fn bundle_writes_the_documented_file_set() {
        let root = tempfile::tempdir().unwrap();
        let bundle = Bundle {
            created_ms: 1_700_000_000_000,
            app: AppInfo::new("1.2.3", 42),
            providers: serde_json::json!([{"id": "claude", "binary": "claude"}]),
            state: serde_json::json!({"storage": [{"name": "usage.db", "bytes": 2048}]}),
            errors: vec![Entry {
                at_ms: 99,
                code: "provider-spawn".into(),
                message: "failed".into(),
            }],
        };
        let dir = write_bundle(root.path(), &bundle, Some("/Users/example")).unwrap();
        assert_eq!(
            dir.file_name().unwrap().to_str().unwrap(),
            "diagnostics-1700000000000"
        );
        let mut names: Vec<String> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        assert_eq!(
            names,
            [
                "README.txt",
                "app.json",
                "errors.json",
                "providers.json",
                "state.json"
            ]
        );
        let app: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(dir.join("app.json")).unwrap()).unwrap();
        assert_eq!(app["version"], "1.2.3");
        assert_eq!(app["os"], std::env::consts::OS);
        assert_eq!(app["uptime_s"], 42);
        let readme = std::fs::read_to_string(dir.join("README.txt")).unwrap();
        assert!(readme.contains("Nothing in this folder is uploaded"));
        assert!(readme.contains("API keys"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&dir).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o700);
        }
    }

    #[test]
    fn bundle_redacts_every_file_body() {
        let root = tempfile::tempdir().unwrap();
        let bundle = Bundle {
            created_ms: 5,
            app: AppInfo::new("1.0.0", 1),
            providers: serde_json::json!([{"binary": "/Users/example/bin/claude"}]),
            state: serde_json::json!({
                "home": "/Users/example/work/project",
                "key": concat!("sk-live-", "exampleexampleexampleexample1234"),
                "url": "https://example.com/hook?secret=abc",
            }),
            errors: vec![Entry {
                at_ms: 1,
                code: "spawn".into(),
                message: "no /Users/example/bin/codex".into(),
            }],
        };
        let dir = write_bundle(root.path(), &bundle, Some("/Users/example")).unwrap();
        for name in ["providers.json", "state.json", "errors.json"] {
            let body = std::fs::read_to_string(dir.join(name)).unwrap();
            assert!(
                !body.contains("/Users/example"),
                "{name} leaked the home path"
            );
            assert!(!body.contains("sk-live-"), "{name} leaked a token");
            assert!(!body.contains("secret=abc"), "{name} leaked a query string");
            serde_json::from_str::<serde_json::Value>(&body).unwrap_or_else(|error| {
                panic!("{name} is not valid JSON after redaction: {error}")
            });
        }
    }
}
