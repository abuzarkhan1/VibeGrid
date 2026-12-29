use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::session_store::SessionStore;

pub(crate) fn ensure_trace_tables(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        r#"
CREATE TABLE IF NOT EXISTS teammate_trace_spans (
  span_id TEXT PRIMARY KEY,
  root_id TEXT NOT NULL,
  parent_span_id TEXT,
  teammate_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  label TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cached_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0.0,
  failed INTEGER NOT NULL DEFAULT 0,
  estimated INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_trace_spans_root ON teammate_trace_spans(root_id, started_at ASC);
"#,
    )?;
    let mut stmt = conn.prepare("PRAGMA table_info(teammate_trace_spans)")?;
    let has_estimated = stmt
        .query_map([], |r| r.get::<_, String>(1))?
        .filter_map(Result::ok)
        .any(|col| col == "estimated");
    if !has_estimated {
        conn.execute(
            "ALTER TABLE teammate_trace_spans ADD COLUMN estimated INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }
    Ok(())
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceSpanRecord {
    pub span_id: String,
    pub root_id: String,
    pub parent_span_id: Option<String>,
    pub teammate_id: String,
    pub kind: String,
    pub label: String,
    pub started_at: i64,
    pub ended_at: Option<i64>,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cached_tokens: i64,
    pub cost_usd: f64,
    pub failed: bool,
    #[serde(default)]
    pub estimated: bool,
}

fn looks_like_secret_token(tok: &str) -> bool {
    let clean =
        tok.trim_matches(|c: char| matches!(c, '"' | '\'' | ',' | ';' | ')' | '(' | '[' | ']'));
    let lower = clean.to_ascii_lowercase();
    let prefixes = [
        "sk-",
        "pk_live_",
        "rk_live_",
        "ghp_",
        "gho_",
        "ghu_",
        "ghs_",
        "github_pat_",
        "glpat-",
        "xoxb-",
        "xoxp-",
        "xoxa-",
        "xoxr-",
        "xoxs-",
        "akia",
        "asia",
        "aiza",
        "vg_local_",
        "eyj",
    ];
    if prefixes.iter().any(|p| lower.starts_with(p)) {
        return true;
    }
    let key_patterns = [
        "token=",
        "password=",
        "passwd=",
        "pwd=",
        "secret=",
        "api_key=",
        "apikey=",
        "access_key=",
        "authorization:",
        "x-api-key:",
    ];
    if key_patterns.iter().any(|p| lower.contains(p)) {
        return true;
    }
    if clean.len() >= 32
        && !clean.contains('/')
        && !clean.contains('.')
        && clean
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        let has_digit = clean.chars().any(|c| c.is_ascii_digit());
        let has_alpha = clean.chars().any(|c| c.is_ascii_alphabetic());
        if has_digit && has_alpha {
            return true;
        }
    }
    false
}

fn redact_word_stream(raw: &str) -> String {
    let words: Vec<&str> = raw.split_whitespace().collect();
    let mut out = Vec::with_capacity(words.len());
    let mut skip_next = false;
    for (idx, word) in words.iter().enumerate() {
        if skip_next {
            out.push("[REDACTED]");
            skip_next = false;
            continue;
        }
        let lower = word.to_ascii_lowercase();
        if (lower == "bearer" || lower == "basic") && idx + 1 < words.len() {
            out.push(word);
            skip_next = true;
            continue;
        }
        if looks_like_secret_token(word) {
            out.push("[REDACTED]");
        } else {
            out.push(word);
        }
    }
    out.join(" ")
}

pub fn redact_secret_tokens(raw: &str) -> String {
    let runtime_redacted = crate::crew_vault::redact_runtime_secrets(raw);
    redact_word_stream(&runtime_redacted)
        .chars()
        .take(240)
        .collect()
}

pub fn redact_secret_multiline(raw: &str, max_chars: usize) -> String {
    let runtime_redacted = crate::crew_vault::redact_runtime_secrets(raw);
    runtime_redacted
        .lines()
        .map(redact_word_stream)
        .collect::<Vec<_>>()
        .join("\n")
        .chars()
        .take(max_chars)
        .collect()
}

pub(crate) fn record_span_db(conn: &Connection, span: &TraceSpanRecord) -> rusqlite::Result<()> {
    ensure_trace_tables(conn)?;
    let safe_label = redact_secret_tokens(&span.label);
    conn.execute(
        "INSERT OR REPLACE INTO teammate_trace_spans
         (span_id, root_id, parent_span_id, teammate_id, kind, label, started_at, ended_at, input_tokens, output_tokens, cached_tokens, cost_usd, failed, estimated)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
        params![
            span.span_id,
            span.root_id,
            span.parent_span_id,
            span.teammate_id,
            span.kind,
            safe_label,
            span.started_at,
            span.ended_at,
            span.input_tokens,
            span.output_tokens,
            span.cached_tokens,
            span.cost_usd,
            if span.failed { 1 } else { 0 },
            if span.estimated { 1 } else { 0 },
        ],
    )?;
    Ok(())
}

pub(crate) fn list_spans_db(
    conn: &Connection,
    root_id: &str,
) -> rusqlite::Result<Vec<TraceSpanRecord>> {
    ensure_trace_tables(conn)?;
    let mut stmt = conn.prepare(
        "SELECT span_id, root_id, parent_span_id, teammate_id, kind, label, started_at, ended_at,
                input_tokens, output_tokens, cached_tokens, cost_usd, failed, estimated
         FROM teammate_trace_spans
         WHERE root_id = ?1
         ORDER BY started_at ASC
         LIMIT 500",
    )?;
    let rows = stmt
        .query_map(params![root_id], |r| {
            Ok(TraceSpanRecord {
                span_id: r.get(0)?,
                root_id: r.get(1)?,
                parent_span_id: r.get(2)?,
                teammate_id: r.get(3)?,
                kind: r.get(4)?,
                label: r.get(5)?,
                started_at: r.get(6)?,
                ended_at: r.get(7)?,
                input_tokens: r.get(8)?,
                output_tokens: r.get(9)?,
                cached_tokens: r.get(10)?,
                cost_usd: r.get(11)?,
                failed: r.get::<_, i64>(12)? != 0,
                estimated: r.get::<_, i64>(13)? != 0,
            })
        })?
        .filter_map(Result::ok)
        .collect();
    Ok(rows)
}

#[tauri::command]
pub fn teammates_trace_record(app: AppHandle, span: TraceSpanRecord) -> Result<(), String> {
    if span.span_id.trim().is_empty() || span.root_id.trim().is_empty() {
        return Err("span_id and root_id are required".to_string());
    }
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    record_span_db(&conn, &span).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn teammates_trace_list(
    app: AppHandle,
    root_id: String,
) -> Result<Vec<TraceSpanRecord>, String> {
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    list_spans_db(&conn, &root_id).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stores_nested_spans_and_redacts_secrets() {
        let conn = Connection::open_in_memory().expect("in-memory sqlite");
        let redacted = redact_secret_tokens(
            "curl -H 'Authorization: Bearer mytopsecret999' xoxb-123456 AKIAIOSFODNN7EXAMPLE password=hunter2 sk-abc",
        );
        assert!(!redacted.contains("mytopsecret999"));
        assert!(!redacted.contains("xoxb-123456"));
        assert!(!redacted.contains("AKIAIOSFODNN7EXAMPLE"));
        assert!(!redacted.contains("hunter2"));
        assert!(!redacted.contains("sk-abc"));

        let root_span = TraceSpanRecord {
            span_id: "sp-lead".into(),
            root_id: "task-1".into(),
            parent_span_id: None,
            teammate_id: "tm-lead".into(),
            kind: "model".into(),
            label: "Plan release with sk-secret123".into(),
            started_at: 1_000,
            ended_at: Some(4_000),
            input_tokens: 400,
            output_tokens: 180,
            cached_tokens: 100,
            cost_usd: 0.012,
            failed: false,
            estimated: false,
        };
        let handoff_span = TraceSpanRecord {
            span_id: "sp-handoff".into(),
            root_id: "task-1".into(),
            parent_span_id: Some("sp-lead".into()),
            teammate_id: "tm-lead".into(),
            kind: "handoff".into(),
            label: "Handoff Lead -> QA".into(),
            started_at: 1_200,
            ended_at: Some(3_600),
            input_tokens: 0,
            output_tokens: 0,
            cached_tokens: 0,
            cost_usd: 0.0,
            failed: false,
            estimated: false,
        };
        let qa_span = TraceSpanRecord {
            span_id: "sp-qa".into(),
            root_id: "task-1".into(),
            parent_span_id: Some("sp-handoff".into()),
            teammate_id: "tm-qa".into(),
            kind: "model".into(),
            label: "Verify release checklist".into(),
            started_at: 1_300,
            ended_at: Some(3_400),
            input_tokens: 300,
            output_tokens: 120,
            cached_tokens: 50,
            cost_usd: 0.008,
            failed: false,
            estimated: true,
        };
        let tool_span = TraceSpanRecord {
            span_id: "sp-tool".into(),
            root_id: "task-1".into(),
            parent_span_id: Some("sp-qa".into()),
            teammate_id: "tm-qa".into(),
            kind: "tool".into(),
            label: "vitest run".into(),
            started_at: 1_500,
            ended_at: Some(2_400),
            input_tokens: 0,
            output_tokens: 0,
            cached_tokens: 0,
            cost_usd: 0.0,
            failed: false,
            estimated: false,
        };
        let other_root = TraceSpanRecord {
            span_id: "sp-other".into(),
            root_id: "task-2".into(),
            parent_span_id: None,
            teammate_id: "tm-lead".into(),
            kind: "model".into(),
            label: "Unrelated task".into(),
            started_at: 1_100,
            ended_at: Some(1_900),
            input_tokens: 50,
            output_tokens: 20,
            cached_tokens: 0,
            cost_usd: 0.001,
            failed: false,
            estimated: false,
        };
        record_span_db(&conn, &root_span).unwrap();
        record_span_db(&conn, &handoff_span).unwrap();
        record_span_db(&conn, &qa_span).unwrap();
        record_span_db(&conn, &tool_span).unwrap();
        record_span_db(&conn, &other_root).unwrap();

        let spans = list_spans_db(&conn, "task-1").unwrap();
        assert_eq!(spans.len(), 4);
        assert_eq!(spans[0].span_id, "sp-lead");
        assert!(spans[0].label.contains("[REDACTED]"));
        assert!(!spans[0].label.contains("sk-secret123"));
        assert!(!spans[0].estimated);
        assert_eq!(spans[1].parent_span_id.as_deref(), Some("sp-lead"));
        assert_eq!(spans[2].parent_span_id.as_deref(), Some("sp-handoff"));
        assert!(spans[2].estimated);
        assert_eq!(spans[3].parent_span_id.as_deref(), Some("sp-qa"));

        let other_spans = list_spans_db(&conn, "task-2").unwrap();
        assert_eq!(other_spans.len(), 1);
        assert_eq!(other_spans[0].span_id, "sp-other");
    }

    #[test]
    fn migrates_legacy_trace_table_without_estimated_column() {
        let conn = Connection::open_in_memory().expect("in-memory sqlite");
        conn.execute_batch(
            r#"
CREATE TABLE teammate_trace_spans (
  span_id TEXT PRIMARY KEY,
  root_id TEXT NOT NULL,
  parent_span_id TEXT,
  teammate_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  label TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cached_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0.0,
  failed INTEGER NOT NULL DEFAULT 0
);
INSERT INTO teammate_trace_spans
  (span_id, root_id, parent_span_id, teammate_id, kind, label, started_at, ended_at, input_tokens, output_tokens, cached_tokens, cost_usd, failed)
VALUES
  ('sp-legacy', 'root-legacy', NULL, 'tm-lead', 'model', 'Legacy turn', 1000, 2000, 120, 40, 10, 0.003, 0);
"#,
        )
        .unwrap();

        ensure_trace_tables(&conn).unwrap();
        ensure_trace_tables(&conn).unwrap();

        let new_span = TraceSpanRecord {
            span_id: "sp-new-est".into(),
            root_id: "root-legacy".into(),
            parent_span_id: Some("sp-legacy".into()),
            teammate_id: "tm-qa".into(),
            kind: "model".into(),
            label: "Estimated follow-up".into(),
            started_at: 2_100,
            ended_at: Some(2_900),
            input_tokens: 80,
            output_tokens: 30,
            cached_tokens: 0,
            cost_usd: 0.001,
            failed: false,
            estimated: true,
        };
        record_span_db(&conn, &new_span).unwrap();

        let spans = list_spans_db(&conn, "root-legacy").unwrap();
        assert_eq!(spans.len(), 2);
        assert_eq!(spans[0].span_id, "sp-legacy");
        assert!(!spans[0].estimated);
        assert_eq!(spans[1].span_id, "sp-new-est");
        assert!(spans[1].estimated);
    }

    #[test]
    fn redacts_process_wide_runtime_secrets_even_without_known_prefix() {
        crate::crew_vault::register_runtime_secret("opaque-vault-secret-xyz-999");
        let redacted = redact_secret_tokens(
            "POST https://api.telegram.org/botopaque-vault-secret-xyz-999/sendMessage failed",
        );
        assert!(!redacted.contains("opaque-vault-secret-xyz-999"));
        assert!(redacted.contains("[REDACTED]"));
    }
}
