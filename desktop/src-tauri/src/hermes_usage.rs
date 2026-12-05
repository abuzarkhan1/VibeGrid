//! Hermes Agent reports subscription usage through its official CLI:
//! `hermes usage --json`. VibeGrid runs that command in the host process and
//! parses the documented JSON; no cookies, browser storage, or internal
//! endpoints are involved.

use serde::Serialize;
use serde_json::Value;
use std::io::Read;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const MAX_BYTES: u64 = 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(20);
const MAX_WINDOWS: usize = 12;
const MAX_DETAILS: usize = 10;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HermesWindow {
    pub label: String,
    pub used_percent: f64,
    pub resets_at: Option<i64>,
    pub detail: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HermesUsageResult {
    pub status: String,
    pub provider: Option<String>,
    pub title: Option<String>,
    pub plan: Option<String>,
    pub windows: Vec<HermesWindow>,
    pub details: Vec<String>,
    pub error: Option<String>,
}

#[tauri::command]
pub async fn fetch_hermes_usage() -> HermesUsageResult {
    tauri::async_runtime::spawn_blocking(fetch_hermes_usage_sync)
        .await
        .unwrap_or_else(|_| error("Could not read Hermes usage. Try refreshing."))
}

fn fetch_hermes_usage_sync() -> HermesUsageResult {
    let Ok(binary) = crate::harness::harness_resolve_hermes() else {
        return unavailable("Hermes CLI not found. Install Hermes Agent, then retry.");
    };
    let mut cmd = Command::new(&binary.path);
    cmd.args(["usage", "--json"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    if let Some(path) = crate::harness::login_shell_env("PATH") {
        cmd.env("PATH", path);
    }
    let Some((success, stdout)) = run_bounded(cmd) else {
        return error("Hermes usage timed out. Try refreshing.");
    };
    parse_output(success, &stdout)
}

fn run_bounded(mut cmd: Command) -> Option<(bool, String)> {
    let started = Instant::now();
    let mut child = cmd.spawn().ok()?;
    let status = loop {
        match child.try_wait().ok()? {
            Some(status) => break status,
            None if started.elapsed() > TIMEOUT => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
            None => std::thread::sleep(Duration::from_millis(25)),
        }
    };
    let mut out = String::new();
    child
        .stdout
        .take()?
        .take(MAX_BYTES + 1)
        .read_to_string(&mut out)
        .ok()?;
    if out.len() as u64 > MAX_BYTES {
        return None;
    }
    Some((status.success(), out))
}

fn parse_output(success: bool, stdout: &str) -> HermesUsageResult {
    let value: Value = match serde_json::from_str::<Value>(stdout.trim()) {
        Ok(value) if value.is_object() => value,
        _ => return error("Hermes usage output was not JSON. Try refreshing."),
    };
    if let Some(reason) = text(&value, "unavailable_reason") {
        return unavailable(&reason);
    }
    if !success {
        return error("Hermes could not report usage. Try refreshing.");
    }
    let windows: Vec<HermesWindow> = value
        .get("windows")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(parse_window)
                .take(MAX_WINDOWS)
                .collect()
        })
        .unwrap_or_default();
    if windows.is_empty() {
        return error("Hermes usage response was unexpected. Try refreshing.");
    }
    let details: Vec<String> = value
        .get("details")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::trim)
                .filter(|item| !item.is_empty())
                .map(|item| item.chars().take(300).collect())
                .take(MAX_DETAILS)
                .collect()
        })
        .unwrap_or_default();
    HermesUsageResult {
        status: "ok".into(),
        provider: text(&value, "provider"),
        title: text(&value, "title"),
        plan: text(&value, "plan"),
        windows,
        details,
        error: None,
    }
}

fn parse_window(value: &Value) -> Option<HermesWindow> {
    let label = text(value, "label")?;
    let used_percent = value
        .get("used_percent")?
        .as_f64()
        .filter(|percent| percent.is_finite() && (0.0..=100.0).contains(percent))?;
    Some(HermesWindow {
        label: label.chars().take(80).collect(),
        used_percent,
        resets_at: value.get("resets_at").and_then(timestamp),
        detail: text(value, "detail"),
    })
}

fn text(value: &Value, key: &str) -> Option<String> {
    let value = value.get(key)?.as_str()?.trim();
    (!value.is_empty()).then(|| value.chars().take(200).collect())
}

fn timestamp(value: &Value) -> Option<i64> {
    let numeric = match value {
        Value::Number(number) => number.as_i64().or_else(|| {
            number
                .as_f64()
                .filter(|value| value.is_finite())
                .map(|value| value as i64)
        }),
        Value::String(text) => {
            let text = text.trim();
            text.parse::<i64>().ok().or_else(|| {
                time::OffsetDateTime::parse(text, &time::format_description::well_known::Rfc3339)
                    .ok()
                    .and_then(|date| i64::try_from(date.unix_timestamp_nanos() / 1_000_000).ok())
            })
        }
        _ => None,
    }?;
    if numeric <= 0 {
        return None;
    }
    // 1e10 sits between a seconds epoch and a milliseconds epoch.
    Some(if numeric > 10_000_000_000 {
        numeric
    } else {
        numeric * 1000
    })
}

fn unavailable(message: &str) -> HermesUsageResult {
    HermesUsageResult {
        status: "unavailable".into(),
        provider: None,
        title: None,
        plan: None,
        windows: Vec::new(),
        details: Vec::new(),
        error: Some(message.into()),
    }
}

fn error(message: &str) -> HermesUsageResult {
    HermesUsageResult {
        status: "error".into(),
        provider: None,
        title: None,
        plan: None,
        windows: Vec::new(),
        details: Vec::new(),
        error: Some(message.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn document() -> String {
        serde_json::json!({
            "provider": "claude",
            "source": "oauth",
            "title": "Claude Pro",
            "plan": "pro",
            "fetched_at": 1_793_665_800,
            "windows": [
                {"label": "5-hour", "used_percent": 42.5, "resets_at": 1_793_667_600_i64, "detail": "resets soon"},
                {"label": "Weekly", "used_percent": 12, "resets_at": "2026-11-10T00:30:00Z", "detail": null}
            ],
            "details": ["Sonnet 4.5", "Opus 4.1"],
            "unavailable_reason": null
        })
        .to_string()
    }

    #[test]
    fn parses_the_documented_usage_document() {
        let result = parse_output(true, &document());
        let value = serde_json::to_value(&result).unwrap();
        assert_eq!(value["status"], "ok");
        assert_eq!(value["title"], "Claude Pro");
        assert_eq!(value["plan"], "pro");
        assert_eq!(value["windows"][0]["label"], "5-hour");
        assert_eq!(value["windows"][0]["usedPercent"], 42.5);
        assert_eq!(value["windows"][0]["resetsAt"], 1_793_667_600_000_i64);
        assert_eq!(value["windows"][0]["detail"], "resets soon");
        assert_eq!(value["windows"][1]["resetsAt"], 1_794_270_600_000_i64);
        assert_eq!(value["details"][1], "Opus 4.1");
    }

    #[test]
    fn unavailable_reason_wins_over_windows_and_exit_status() {
        let body = serde_json::json!({
            "windows": [],
            "unavailable_reason": "No OAuth credentials for this provider."
        })
        .to_string();
        let result = parse_output(false, &body);
        assert_eq!(result.status, "unavailable");
        assert_eq!(
            result.error.as_deref(),
            Some("No OAuth credentials for this provider.")
        );
        assert!(result.windows.is_empty());
    }

    #[test]
    fn malformed_or_empty_output_is_never_zero_usage() {
        for body in ["", "private upstream detail", "[]", r#"{"windows":[]}"#] {
            let result = parse_output(true, body);
            assert_eq!(result.status, "error", "{body}");
            if !body.is_empty() {
                assert!(!result.error.as_deref().unwrap_or_default().contains(body));
            }
        }
    }

    #[test]
    fn failed_exit_without_a_reason_is_an_error() {
        let result = parse_output(false, &document());
        assert_eq!(result.status, "error");
    }

    #[test]
    fn invalid_windows_are_dropped_and_a_valid_sibling_keeps_the_snapshot() {
        let body = serde_json::json!({
            "windows": [
                {"label": "Bad", "used_percent": 150, "resets_at": null},
                {"label": "Good", "used_percent": 0, "resets_at": null},
                {"label": "  ", "used_percent": 20, "resets_at": null}
            ]
        })
        .to_string();
        let result = parse_output(true, &body);
        assert_eq!(result.status, "ok");
        assert_eq!(result.windows.len(), 1);
        assert_eq!(result.windows[0].label, "Good");
        assert_eq!(result.windows[0].used_percent, 0.0);
    }

    #[test]
    fn resets_accept_seconds_milliseconds_and_rfc3339() {
        assert_eq!(
            timestamp(&serde_json::json!(1_793_667_600_i64)),
            Some(1_793_667_600_000)
        );
        assert_eq!(
            timestamp(&serde_json::json!(1_793_667_600_000_i64)),
            Some(1_793_667_600_000)
        );
        assert_eq!(
            timestamp(&serde_json::json!("2026-11-10T00:30:00Z")),
            Some(1_794_270_600_000)
        );
        assert_eq!(timestamp(&serde_json::json!("bad")), None);
        assert_eq!(timestamp(&serde_json::json!(0)), None);
    }

    #[test]
    fn windows_and_details_are_bounded() {
        let windows: Vec<Value> = (0..20)
            .map(|index| serde_json::json!({"label": format!("w{index}"), "used_percent": 1}))
            .collect();
        let details: Vec<String> = (0..20).map(|index| format!("d{index}")).collect();
        let body = serde_json::json!({"windows": windows, "details": details}).to_string();
        let result = parse_output(true, &body);
        assert_eq!(result.status, "ok");
        assert_eq!(result.windows.len(), MAX_WINDOWS);
        assert_eq!(result.details.len(), MAX_DETAILS);
    }
}
