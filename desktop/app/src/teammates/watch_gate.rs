use chrono::{Local, TimeZone};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::io::Read;
use std::time::Duration;

use super::merge_proof::{summarize_checks, PrCheckItem};

pub const WATCH_GATE_DEFAULT_WAKES_PER_DAY: u32 = 4;
const GATED_SCHEDULE_TYPES: [&str; 6] = ["interval", "daily", "weekdays", "weekly", "cron", "once"];

pub fn validate_watch_gate_url(raw: &str) -> Result<(), String> {
    let parsed =
        url::Url::parse(raw).map_err(|_| "The watch gate URL is not a valid URL.".to_string())?;
    if parsed.scheme() != "https" {
        return Err("The watch gate URL must use https.".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("The watch gate URL cannot carry credentials.".to_string());
    }
    Ok(())
}

pub fn watch_gate_config_error(schedule_type: &str, gate: Option<&Value>) -> Option<String> {
    let gate = gate?;
    if !GATED_SCHEDULE_TYPES.contains(&schedule_type) {
        return Some(
            "A watch gate schedule must be interval, daily, weekdays, weekly, cron, or once; its first check only records a baseline."
                .to_string(),
        );
    }
    let kind = gate.get("type").and_then(Value::as_str).unwrap_or("");
    if kind == "url" {
        let Some(url) = gate.get("url").and_then(Value::as_str) else {
            return Some("The watch gate URL is not a valid URL.".to_string());
        };
        if let Err(err) = validate_watch_gate_url(url) {
            return Some(err);
        }
    } else if kind == "file-pattern" {
        let pattern = gate
            .get("pattern")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("");
        if pattern.is_empty() || pattern.len() > 240 {
            return Some("File pattern watch needs a relative file or glob pattern.".to_string());
        }
    } else if !matches!(
        kind,
        "pr-checks" | "branch-head" | "pr-comments" | "ci-failure" | "daily-digest"
    ) {
        return Some(format!("Unknown watch gate type: {kind}"));
    }
    None
}

fn clip_value(text: &str, max: usize) -> String {
    if text.chars().count() > max {
        let head: String = text.chars().take(max.saturating_sub(1)).collect();
        format!("{head}…")
    } else {
        text.to_string()
    }
}

pub fn pr_checks_gate_value(
    state: &str,
    is_draft: bool,
    merge_state_status: Option<&str>,
    mergeability: Option<&str>,
    checks: &[PrCheckItem],
) -> Value {
    let summary = summarize_checks(checks);
    let merge = if state != "open" {
        "n/a".to_string()
    } else {
        merge_state_status
            .map(|s| s.to_lowercase())
            .or_else(|| mergeability.map(|s| s.to_lowercase()))
            .unwrap_or_else(|| "unknown".to_string())
    };
    let checks_value = if summary.state == "failing" && !summary.failing.is_empty() {
        let mut names = summary.failing.clone();
        names.sort();
        clip_value(&format!("failing ({})", names.join(", ")), 200)
    } else {
        summary.state
    };
    let pr = if is_draft && state == "open" {
        "draft"
    } else {
        state
    };
    json!({ "pr": pr, "checks": checks_value, "merge": merge })
}

pub fn branch_head_gate_value(sha: &str) -> Value {
    let head: String = sha.trim().chars().take(12).collect();
    json!({ "head": head })
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

pub fn url_gate_value(status: u16, body_hash_hex: &str) -> Value {
    let body: String = body_hash_hex.chars().take(16).collect();
    json!({ "status": status.to_string(), "body": body })
}

pub fn pr_comments_gate_value(comment_count: usize, latest_comment_id: &str) -> Value {
    json!({
        "comments": comment_count.to_string(),
        "latest": clip_value(latest_comment_id.trim(), 40),
    })
}

pub fn file_pattern_gate_value(matched_files: usize, fingerprint_hex: &str) -> Value {
    let fp: String = fingerprint_hex.chars().take(16).collect();
    json!({ "files": matched_files.to_string(), "hash": fp })
}

pub fn daily_digest_gate_value(day_key: &str, activity_count: usize) -> Value {
    json!({ "day": day_key, "items": activity_count.to_string() })
}

pub fn resolve_watch_redirect(current: &str, location: &str) -> Result<String, String> {
    let base = url::Url::parse(current)
        .map_err(|_| "The watch gate URL is not a valid URL.".to_string())?;
    let next = base
        .join(location)
        .map_err(|_| "Redirect target is not a valid URL.".to_string())?;
    let next_str = next.to_string();
    validate_watch_gate_url(&next_str)?;
    Ok(next_str)
}

fn read_body_hash(resp: ureq::Response) -> Result<(u16, String), String> {
    let status = resp.status();
    let mut bytes = Vec::new();
    let mut reader = resp.into_reader().take(2 * 1024 * 1024);
    reader.read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    Ok((status, sha256_hex(&bytes)))
}

pub fn probe_https_url(raw: &str) -> Result<(u16, String), String> {
    validate_watch_gate_url(raw)?;
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(15))
        .redirects(0)
        .build();
    let mut current = raw.to_string();
    for _ in 0..=3 {
        validate_watch_gate_url(&current)?;
        match agent.get(&current).call() {
            Ok(resp) => return read_body_hash(resp),
            Err(ureq::Error::Status(301 | 302 | 303 | 307 | 308, resp)) => {
                let location = resp
                    .header("location")
                    .or_else(|| resp.header("Location"))
                    .map(str::to_string);
                match location {
                    Some(loc) if !loc.trim().is_empty() => {
                        current = resolve_watch_redirect(&current, loc.trim())?;
                        continue;
                    }
                    _ => return read_body_hash(resp),
                }
            }
            Err(ureq::Error::Status(_, resp)) => return read_body_hash(resp),
            Err(err) => return Err(err.to_string()),
        }
    }
    Err("The watch URL redirected too many times.".to_string())
}

pub fn local_day_key(now_ms: i64) -> String {
    Local
        .timestamp_millis_opt(now_ms)
        .single()
        .map(|dt| dt.format("%Y-%m-%d").to_string())
        .unwrap_or_else(|| "1970-01-01".to_string())
}

pub fn decide_watch_gate(
    state: Option<&Value>,
    observation: Result<Value, String>,
    now_ms: i64,
    wakes_per_day: Option<u32>,
) -> (bool, Value) {
    let cap = wakes_per_day.unwrap_or(WATCH_GATE_DEFAULT_WAKES_PER_DAY);
    let day = local_day_key(now_ms);
    let now_iso = Local
        .timestamp_millis_opt(now_ms)
        .single()
        .map(|dt| dt.to_rfc3339())
        .unwrap_or_default();
    let wakes_today = state
        .filter(|s| s.get("wakeDay").and_then(Value::as_str) == Some(day.as_str()))
        .and_then(|s| s.get("wakesOnDay").and_then(Value::as_u64))
        .unwrap_or(0) as u32;

    let prev_value = state
        .and_then(|s| s.get("value"))
        .cloned()
        .filter(|v| !v.is_null());
    let prev_last_change = state
        .and_then(|s| s.get("lastChange"))
        .cloned()
        .filter(|v| !v.is_null());
    let prev_errors = state
        .and_then(|s| s.get("consecutiveErrors"))
        .and_then(Value::as_u64)
        .unwrap_or(0) as u32;

    let base = |value: Option<Value>,
                last_change: Option<Value>,
                errors: u32,
                last_err: Option<String>,
                wakes: u32| {
        json!({
            "value": value,
            "checkedAt": now_iso,
            "lastChange": last_change,
            "wakeDay": day,
            "wakesOnDay": wakes,
            "consecutiveErrors": errors,
            "lastError": last_err,
        })
    };

    let observed = match observation {
        Ok(value) => value,
        Err(error) => {
            return (
                false,
                base(
                    prev_value,
                    prev_last_change,
                    prev_errors + 1,
                    Some(clip_value(&error, 500)),
                    wakes_today,
                ),
            );
        }
    };

    let Some(recorded) = prev_value else {
        return (
            false,
            base(Some(observed), prev_last_change, 0, None, wakes_today),
        );
    };
    if recorded == observed {
        return (
            false,
            base(Some(recorded), prev_last_change, 0, None, wakes_today),
        );
    }

    let change = json!({
        "from": recorded,
        "to": observed,
        "at": now_iso,
        "woke": false,
    });
    if wakes_today >= cap {
        return (
            false,
            base(Some(recorded), Some(change), 0, None, wakes_today),
        );
    }
    let mut woke_change = change;
    if let Some(obj) = woke_change.as_object_mut() {
        obj.insert("woke".to_string(), Value::Bool(true));
    }
    (
        true,
        base(Some(observed), Some(woke_change), 0, None, wakes_today + 1),
    )
}

pub fn describe_watch_gate(gate: &Value) -> String {
    let kind = gate.get("type").and_then(Value::as_str).unwrap_or("");
    match kind {
        "pr-checks" => format!(
            "PR {}#{}",
            gate.get("repository").and_then(Value::as_str).unwrap_or(""),
            gate.get("number").and_then(Value::as_i64).unwrap_or(0)
        ),
        "pr-comments" => format!(
            "PR {}#{} comments",
            gate.get("repository").and_then(Value::as_str).unwrap_or(""),
            gate.get("number").and_then(Value::as_i64).unwrap_or(0)
        ),
        "ci-failure" => format!(
            "PR {}#{} CI failure",
            gate.get("repository").and_then(Value::as_str).unwrap_or(""),
            gate.get("number").and_then(Value::as_i64).unwrap_or(0)
        ),
        "file-pattern" => {
            let pattern = gate.get("pattern").and_then(Value::as_str).unwrap_or("*");
            format!("files matching {pattern}")
        }
        "daily-digest" => "daily repo digest".to_string(),
        "branch-head" => {
            let branch = gate.get("branch").and_then(Value::as_str).unwrap_or("main");
            let remote = gate.get("remote").and_then(Value::as_str).unwrap_or("");
            if remote.is_empty() {
                format!("branch {branch}")
            } else {
                format!("branch {remote}/{branch}")
            }
        }
        "url" => gate
            .get("url")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        _ => "watch".to_string(),
    }
}

pub fn describe_watch_gate_change(from: &Value, to: &Value) -> String {
    let empty = Map::new();
    let from_obj = from.as_object().unwrap_or(&empty);
    let to_obj = to.as_object().unwrap_or(&empty);
    let mut keys: Vec<String> = from_obj.keys().cloned().collect();
    for key in to_obj.keys() {
        if !keys.contains(key) {
            keys.push(key.clone());
        }
    }
    keys.sort();
    let fmt = |v: Option<&Value>| -> String {
        match v {
            None | Some(Value::Null) => "none".to_string(),
            Some(Value::String(s)) => s.clone(),
            Some(other) => other.to_string(),
        }
    };
    let mut parts = Vec::new();
    let mut unchanged = Vec::new();
    for key in keys {
        let a = from_obj.get(&key);
        let b = to_obj.get(&key);
        if a != b {
            parts.push(format!("{key}: {} → {}", fmt(a), fmt(b)));
        } else {
            unchanged.push(format!("{key}: {}", fmt(b)));
        }
    }
    parts.extend(unchanged);
    parts.join("; ")
}

pub fn watch_gate_wake_note(
    gate: Option<&Value>,
    gate_state: Option<&Value>,
    trigger_type: &str,
    scheduled_for_ms: Option<i64>,
) -> Option<String> {
    let gate = gate?;
    let change = gate_state?.get("lastChange")?;
    if !change.get("woke").and_then(Value::as_bool).unwrap_or(false) || trigger_type != "scheduled"
    {
        return None;
    }
    if let (Some(scheduled), Some(at_str)) =
        (scheduled_for_ms, change.get("at").and_then(Value::as_str))
    {
        if let Ok(at_dt) = chrono::DateTime::parse_from_rfc3339(at_str) {
            if at_dt.timestamp_millis() < scheduled {
                return None;
            }
        }
    }
    let at = change.get("at").and_then(Value::as_str).unwrap_or("");
    let diff = describe_watch_gate_change(
        change.get("from").unwrap_or(&Value::Null),
        change.get("to").unwrap_or(&Value::Null),
    );
    Some(format!(
        "Watch gate: VibeGrid checked {} and woke you because it changed at {}: {}. VibeGrid records the new value; you do not need to.",
        describe_watch_gate(gate),
        at,
        diff
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn describes_and_validates_extended_watch_gates() {
        assert!(watch_gate_config_error(
            "interval",
            Some(&json!({ "type": "pr-comments", "number": 12 }))
        )
        .is_none());
        assert!(watch_gate_config_error(
            "interval",
            Some(&json!({ "type": "ci-failure", "number": 12 }))
        )
        .is_none());
        assert!(watch_gate_config_error(
            "interval",
            Some(&json!({ "type": "file-pattern", "pattern": "prisma/schema.prisma" }))
        )
        .is_none());
        assert!(watch_gate_config_error(
            "interval",
            Some(&json!({ "type": "file-pattern", "pattern": "" }))
        )
        .is_some());
        assert!(
            watch_gate_config_error("daily", Some(&json!({ "type": "daily-digest" }))).is_none()
        );

        assert_eq!(
            describe_watch_gate(&json!({ "type": "pr-comments", "number": 12 })),
            "PR #12 comments"
        );
        assert_eq!(
            describe_watch_gate(&json!({ "type": "ci-failure", "number": 12 })),
            "PR #12 CI failure"
        );
        assert_eq!(
            describe_watch_gate(
                &json!({ "type": "file-pattern", "pattern": "prisma/schema.prisma" })
            ),
            "files matching prisma/schema.prisma"
        );
        assert_eq!(
            describe_watch_gate(&json!({ "type": "daily-digest" })),
            "daily repo digest"
        );
    }

    #[test]
    fn url_gate_rejects_http_and_credentials() {
        assert!(validate_watch_gate_url("http://example.com/health").is_err());
        assert!(validate_watch_gate_url("https://user:pass@example.com/health").is_err());
        assert!(validate_watch_gate_url("https://example.com/health").is_ok());
        assert!(watch_gate_config_error(
            "once",
            Some(&json!({ "type": "branch-head", "branch": "main" }))
        )
        .is_none());
        assert!(watch_gate_config_error(
            "hourly",
            Some(&json!({ "type": "branch-head", "branch": "main" }))
        )
        .is_some());
        assert!(watch_gate_config_error(
            "interval",
            Some(&json!({ "type": "branch-head", "branch": "main" }))
        )
        .is_none());
    }

    #[test]
    fn silent_errors_preserve_value_and_wake_note_requires_woke() {
        let t0 = 1_766_000_000_000i64;
        let gate = json!({ "type": "branch-head", "branch": "main" });
        let (wake0, s1) = decide_watch_gate(None, Ok(json!({ "head": "aaaa" })), t0, None);
        assert!(!wake0);
        let (wake_err, s2) =
            decide_watch_gate(Some(&s1), Err("network down".into()), t0 + 60_000, None);
        assert!(!wake_err);
        assert_eq!(s2.get("value").unwrap(), s1.get("value").unwrap());
        assert_eq!(s2.get("consecutiveErrors").unwrap(), &json!(1));
        assert!(watch_gate_wake_note(Some(&gate), Some(&s2), "scheduled", Some(t0)).is_none());
        let (wake1, s3) =
            decide_watch_gate(Some(&s2), Ok(json!({ "head": "bbbb" })), t0 + 120_000, None);
        assert!(wake1);
        assert!(
            watch_gate_wake_note(Some(&gate), Some(&s3), "scheduled", Some(t0 + 120_000)).is_some()
        );
        assert!(
            watch_gate_wake_note(Some(&gate), Some(&s3), "manual", Some(t0 + 120_000)).is_none()
        );
        assert!(
            watch_gate_wake_note(Some(&gate), Some(&s3), "scheduled", Some(t0 + 120_001)).is_none()
        );
    }

    #[test]
    fn baseline_silent_then_wake_capped_per_day() {
        let t0 = 1_766_000_000_000i64;
        let (wake0, s1) = decide_watch_gate(None, Ok(json!({ "head": "aaaa" })), t0, None);
        assert!(!wake0);
        assert_eq!(s1.get("value").unwrap(), &json!({ "head": "aaaa" }));

        let (wake_same, s2) =
            decide_watch_gate(Some(&s1), Ok(json!({ "head": "aaaa" })), t0 + 60_000, None);
        assert!(!wake_same);

        let (wake_err, s_err) =
            decide_watch_gate(Some(&s2), Err("boom".into()), t0 + 120_000, None);
        assert!(!wake_err);
        assert_eq!(s_err.get("consecutiveErrors").unwrap(), &json!(1));

        let (wake1, s3) = decide_watch_gate(
            Some(&s_err),
            Ok(json!({ "head": "bbbb" })),
            t0 + 180_000,
            Some(2),
        );
        assert!(wake1);
        assert_eq!(s3.get("wakesOnDay").unwrap(), &json!(1));
        assert_eq!(
            describe_watch_gate_change(&s3["lastChange"]["from"], &s3["lastChange"]["to"]),
            "head: aaaa → bbbb"
        );

        let (wake2, s4) = decide_watch_gate(
            Some(&s3),
            Ok(json!({ "head": "cccc" })),
            t0 + 240_000,
            Some(2),
        );
        assert!(wake2);

        let (wake3, s5) = decide_watch_gate(
            Some(&s4),
            Ok(json!({ "head": "dddd" })),
            t0 + 300_000,
            Some(2),
        );
        assert!(!wake3);
        assert_eq!(s5.get("wakesOnDay").unwrap(), &json!(2));
        assert_eq!(s5["lastChange"]["woke"], json!(false));
        assert_eq!(s5["lastChange"]["to"], json!({ "head": "dddd" }));
    }
}
