//! In-app feedback: the categories, the privacy-safe diagnostics summary, and
//! delivery to the public feedback endpoint. Both shells post the same JSON.

use serde::{Deserialize, Serialize};
use std::time::Duration;

pub const CATEGORIES: [Category; 6] = [
    Category {
        value: "bug",
        label: "Bug",
        lead: "I ran into a bug",
    },
    Category {
        value: "session",
        label: "Session",
        lead: "I hit a session problem",
    },
    Category {
        value: "ui",
        label: "UI",
        lead: "Something looked wrong",
    },
    Category {
        value: "performance",
        label: "Performance",
        lead: "VibeGrid felt slow",
    },
    Category {
        value: "idea",
        label: "Idea",
        lead: "I have an idea",
    },
    Category {
        value: "other",
        label: "Other",
        lead: "I have some feedback",
    },
];

pub const UNCATEGORIZED_LEAD: &str = "I have some feedback";
pub const MAX_DETAILS: usize = 5_000;
const ENDPOINT_ENV: &str = "VIBEGRID_FEEDBACK_ENDPOINT";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Category {
    pub value: &'static str,
    pub label: &'static str,
    pub lead: &'static str,
}

impl Category {
    pub fn find(value: &str) -> Option<Self> {
        CATEGORIES.iter().copied().find(|c| c.value == value)
    }
}

/// What the reporter was doing, as far as the shell can tell. Every field is
/// optional because the native shell knows less than the webview; empty rows
/// are dropped from the summary rather than reported as blanks.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ThreadContext {
    pub provider: Option<String>,
    pub model: Option<String>,
    pub environment_mode: Option<String>,
    pub runtime_mode: Option<String>,
    pub interaction_mode: Option<String>,
    pub session_status: Option<String>,
    pub latest_turn_state: Option<String>,
    pub message_count: Option<usize>,
    pub activity_count: Option<usize>,
    pub has_pending_approval: bool,
    pub has_pending_user_input: bool,
    pub has_thread_error: bool,
}

/// Webview-only facts, supplied by the shell that hosts the dialog.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Client {
    pub user_agent: Option<String>,
    pub platform: Option<String>,
    pub language: Option<String>,
    pub viewport: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Diagnostics {
    #[serde(flatten)]
    pub thread: ThreadContext,
    pub app_version: String,
    pub submitted_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_agent: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub platform: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub viewport: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Submission {
    /// A category id from `CATEGORIES`, or `None` when none was picked.
    pub category: Option<String>,
    pub details: String,
    /// Reader-facing rendering of `diagnostics`; the reporter never sees it.
    pub summary: String,
    pub diagnostics: Diagnostics,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub installation: Option<InstallationIdentity>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub contact_consent: Option<bool>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InstallationIdentity {
    pub installation_id: String,
    pub installation_key: String,
}

/// Renders diagnostics as the report a maintainer reads first, since incoming
/// feedback arrives without any context about what the reporter was doing.
pub fn format_summary(category: Option<&str>, diagnostics: &Diagnostics) -> String {
    let category = category.and_then(Category::find);
    let lead = category.map_or(UNCATEGORIZED_LEAD, |category| category.lead);
    let thread = &diagnostics.thread;
    let usage = match (&thread.provider, &thread.model) {
        (Some(provider), Some(model)) => format!(", using {provider} with {model}"),
        (Some(provider), None) => format!(", using {provider}"),
        _ => " outside an active chat".into(),
    };
    let rows: Vec<(&str, Option<String>)> = vec![
        (
            "Report type",
            Some(
                category
                    .map_or("Unspecified", |category| category.label)
                    .into(),
            ),
        ),
        ("App version", non_empty(&diagnostics.app_version)),
        ("Provider", thread.provider.clone()),
        ("Model", thread.model.clone()),
        ("Environment mode", thread.environment_mode.clone()),
        ("Runtime mode", thread.runtime_mode.clone()),
        ("Interaction mode", thread.interaction_mode.clone()),
        ("Session status", thread.session_status.clone()),
        ("Latest turn state", thread.latest_turn_state.clone()),
        (
            "Thread size",
            match (thread.message_count, thread.activity_count) {
                (Some(messages), Some(activities)) => {
                    Some(format!("{messages} messages, {activities} activities"))
                }
                _ => None,
            },
        ),
        ("At submission", Some(state_flags(thread))),
        (
            "Platform",
            match (&diagnostics.platform, &diagnostics.viewport) {
                (Some(platform), Some(viewport)) => {
                    Some(format!("{platform}, viewport {viewport}"))
                }
                (Some(platform), None) => Some(platform.clone()),
                (None, Some(viewport)) => Some(format!("viewport {viewport}")),
                (None, None) => None,
            },
        ),
        ("Language", diagnostics.language.clone()),
        ("User agent", diagnostics.user_agent.clone()),
        ("Submitted at", non_empty(&diagnostics.submitted_at)),
    ];
    let mut summary = format!(
        "{lead} in VibeGrid {}{usage}.",
        diagnostics.app_version.trim()
    );
    let details: Vec<String> = rows
        .into_iter()
        .filter_map(|(label, value)| {
            let value = value?;
            let value = value.trim();
            (!value.is_empty()).then(|| format!("{label}: {value}"))
        })
        .collect();
    if !details.is_empty() {
        summary.push_str("\n\n");
        summary.push_str(&details.join("\n"));
    }
    summary
}

fn non_empty(value: &str) -> Option<String> {
    let value = value.trim();
    (!value.is_empty()).then(|| value.to_owned())
}

fn state_flags(thread: &ThreadContext) -> String {
    let mut flags = Vec::new();
    if thread.has_thread_error {
        flags.push("the thread was in an error state");
    }
    if thread.has_pending_approval {
        flags.push("an approval was pending");
    }
    if thread.has_pending_user_input {
        flags.push("the agent was waiting for input");
    }
    if flags.is_empty() {
        "nothing pending.".into()
    } else {
        format!("{}.", flags.join(", "))
    }
}

fn submitted_at(now_ms: u64) -> String {
    chrono::DateTime::from_timestamp_millis(now_ms as i64)
        .map(|time| time.to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
        .unwrap_or_default()
}

/// Trims and validates the typed details, then assembles the request body.
pub fn submission(
    category: Option<&str>,
    details: &str,
    context: ThreadContext,
    client: Client,
    app_version: &str,
    now_ms: u64,
) -> Result<Submission, String> {
    let details = details.trim();
    if details.is_empty() {
        return Err("Write a few details before sending.".into());
    }
    if details.chars().count() > MAX_DETAILS {
        return Err(format!(
            "Feedback details are limited to {MAX_DETAILS} characters."
        ));
    }
    let category = category
        .and_then(Category::find)
        .map(|category| category.value.to_owned());
    let diagnostics = Diagnostics {
        thread: context,
        app_version: app_version.trim().to_owned(),
        submitted_at: submitted_at(now_ms),
        user_agent: client.user_agent,
        platform: client.platform,
        language: client.language,
        viewport: client.viewport,
    };
    Ok(Submission {
        summary: format_summary(category.as_deref(), &diagnostics),
        category,
        details: details.to_owned(),
        diagnostics,
        installation: None,
        contact_consent: None,
    })
}

/// The endpoint to post to, overridable for local development.
pub fn endpoint() -> Result<String, String> {
    std::env::var(ENDPOINT_ENV)
        .ok()
        .or_else(|| option_env!("VIBEGRID_FEEDBACK_ENDPOINT").map(str::to_owned))
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
        .ok_or_else(|| "Feedback delivery is not configured. Your report has not been sent.".into())
}

/// The report id the server acknowledged, when it really is a UUID.
fn report_id(value: &serde_json::Value) -> Option<String> {
    let id = value["id"].as_str()?;
    const WIDTHS: [usize; 5] = [8, 4, 4, 4, 12];
    let parts = id.split('-').collect::<Vec<_>>();
    (parts.len() == WIDTHS.len()
        && parts.iter().zip(WIDTHS).all(|(part, width)| {
            part.len() == width && part.chars().all(|ch| ch.is_ascii_hexdigit())
        }))
    .then(|| id.to_owned())
}

/// Posts one submission, maps the endpoint's own error text back to the UI, and
/// returns the server's report id when it acknowledged one, so the shell can
/// attach redacted diagnostics to that same report.
pub fn submit(submission: &Submission, endpoint: &str) -> Result<Option<String>, String> {
    let body = serde_json::to_string(submission).map_err(|error| error.to_string())?;
    let agent = ureq::AgentBuilder::new()
        .timeout(REQUEST_TIMEOUT)
        .redirects(0)
        .build();
    match agent
        .post(endpoint)
        .set("Content-Type", "application/json")
        .set("User-Agent", "VibeGrid")
        .set("x-vibegrid-feedback", "1")
        .send_string(&body)
    {
        Ok(response) => {
            if !(200..300).contains(&response.status()) {
                return Err(format!(
                    "Feedback could not be sent ({}).",
                    response.status()
                ));
            }
            let json = response.header("Content-Type").is_some_and(|value| {
                value
                    .split(';')
                    .next()
                    .is_some_and(|kind| kind.trim().eq_ignore_ascii_case("application/json"))
            });
            if json {
                let mut body = String::new();
                use std::io::Read;
                response
                    .into_reader()
                    .take(8193)
                    .read_to_string(&mut body)
                    .map_err(|_| "Feedback delivery was not acknowledged.".to_string())?;
                let value = serde_json::from_str::<serde_json::Value>(&body).ok();
                if body.len() <= 8192 && value.as_ref().is_some_and(|value| value["ok"] == true) {
                    return Ok(value.as_ref().and_then(report_id));
                }
            }
            Err(
                "Feedback delivery was not acknowledged. Your report may not have been received."
                    .into(),
            )
        }
        Err(ureq::Error::Status(code, response)) => {
            let text = response.into_string().unwrap_or_default();
            let message = serde_json::from_str::<serde_json::Value>(&text)
                .ok()
                .and_then(|payload| payload["error"].as_str().map(str::trim).map(str::to_owned))
                .filter(|message| !message.is_empty());
            Err(message.unwrap_or_else(|| format!("Feedback could not be sent ({code}).")))
        }
        Err(error) => {
            // ureq's timeout text is the only signal for an aborted request.
            if error.to_string().contains("timed out") {
                Err("Feedback delivery timed out. Please try again.".into())
            } else {
                Err(format!("Feedback could not be sent: {error}"))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    fn diagnostics() -> Diagnostics {
        Diagnostics {
            thread: ThreadContext {
                provider: Some("claude".into()),
                model: Some("claude-opus-4".into()),
                environment_mode: Some("worktree".into()),
                runtime_mode: Some("supervised".into()),
                interaction_mode: Some("plan".into()),
                session_status: Some("running".into()),
                latest_turn_state: Some("running".into()),
                message_count: Some(12),
                activity_count: Some(30),
                has_pending_approval: true,
                has_pending_user_input: false,
                has_thread_error: false,
            },
            app_version: "0.1.4".into(),
            submitted_at: "2026-11-10T09:30:00.000Z".into(),
            user_agent: Some("Mozilla/5.0".into()),
            platform: Some("macOS".into()),
            language: Some("en-US".into()),
            viewport: Some("1440x900".into()),
        }
    }

    #[test]
    fn categories_match_vibegrid_and_speak_as_the_reporter() {
        let values: Vec<_> = CATEGORIES.iter().map(|c| c.value).collect();
        assert_eq!(
            values,
            ["bug", "session", "ui", "performance", "idea", "other"]
        );
        assert_eq!(
            Category::find("performance").unwrap().lead,
            "VibeGrid felt slow"
        );
        assert!(Category::find("unknown").is_none());
    }

    #[test]
    fn summary_opens_in_the_reporter_voice_and_lists_the_live_thread() {
        let summary = format_summary(Some("bug"), &diagnostics());
        assert_eq!(
            summary,
            "I ran into a bug in VibeGrid 0.1.4, using claude with claude-opus-4.\n\
             \n\
             Report type: Bug\n\
             App version: 0.1.4\n\
             Provider: claude\n\
             Model: claude-opus-4\n\
             Environment mode: worktree\n\
             Runtime mode: supervised\n\
             Interaction mode: plan\n\
             Session status: running\n\
             Latest turn state: running\n\
             Thread size: 12 messages, 30 activities\n\
             At submission: an approval was pending.\n\
             Platform: macOS, viewport 1440x900\n\
             Language: en-US\n\
             User agent: Mozilla/5.0\n\
             Submitted at: 2026-11-10T09:30:00.000Z"
        );
    }

    #[test]
    fn summary_drops_missing_rows_and_falls_back_outside_a_chat() {
        let diagnostics = Diagnostics {
            thread: ThreadContext::default(),
            app_version: "0.1.4".into(),
            submitted_at: "2026-11-10T09:30:00.000Z".into(),
            user_agent: None,
            platform: Some("macOS".into()),
            language: None,
            viewport: None,
        };
        assert_eq!(
            format_summary(Some("nonsense"), &diagnostics),
            "I have some feedback in VibeGrid 0.1.4 outside an active chat.\n\
             \n\
             Report type: Unspecified\n\
             App version: 0.1.4\n\
             At submission: nothing pending.\n\
             Platform: macOS\n\
             Submitted at: 2026-11-10T09:30:00.000Z"
        );
    }

    #[test]
    fn details_are_trimmed_empty_reports_are_rejected_and_overlong_ones_are_not_sent() {
        let build = |details: &str| {
            submission(
                Some("bug"),
                details,
                ThreadContext::default(),
                Client::default(),
                "0.1.4",
                1_700_000_000_000,
            )
        };
        assert_eq!(
            build("   ").unwrap_err(),
            "Write a few details before sending."
        );
        assert_eq!(
            build(&"x".repeat(MAX_DETAILS + 1)).unwrap_err(),
            "Feedback details are limited to 5000 characters."
        );
        assert_eq!(
            build("  the picker is stale  ").unwrap().details,
            "the picker is stale"
        );
    }

    #[test]
    fn a_report_carries_the_summary_the_diagnostics_and_no_transcript_text() {
        let report = submission(
            Some("ui"),
            "The model picker shows a stale name.",
            diagnostics().thread.clone(),
            Client {
                user_agent: Some("Mozilla/5.0".into()),
                platform: Some("macOS".into()),
                language: Some("en-US".into()),
                viewport: Some("1440x900".into()),
            },
            "0.1.4",
            1_700_000_000_000,
        )
        .unwrap();
        assert_eq!(report.category.as_deref(), Some("ui"));
        assert_eq!(report.diagnostics.submitted_at, "2023-11-14T22:13:20.000Z");
        assert!(report
            .summary
            .starts_with("Something looked wrong in VibeGrid 0.1.4, using claude"));
        assert!(report.summary.contains("Report type: UI"));
        assert!(!report.summary.contains("stale name"));

        let unknown = submission(
            Some("bogus"),
            "Still worth reading.",
            ThreadContext::default(),
            Client::default(),
            "0.1.4",
            0,
        )
        .unwrap();
        assert_eq!(unknown.category, None);
        assert!(unknown
            .summary
            .starts_with("I have some feedback in VibeGrid"));
    }

    #[test]
    fn serialized_diagnostics_use_camel_case_and_skip_absent_client_fields() {
        let report = submission(
            None,
            "Hi",
            ThreadContext {
                message_count: Some(3),
                has_thread_error: true,
                ..ThreadContext::default()
            },
            Client::default(),
            "0.1.4",
            0,
        )
        .unwrap();
        let body = serde_json::to_value(&report).unwrap();
        assert_eq!(body["category"], serde_json::Value::Null);
        assert_eq!(body["diagnostics"]["messageCount"], 3);
        assert_eq!(body["diagnostics"]["hasThreadError"], true);
        assert_eq!(body["diagnostics"]["appVersion"], "0.1.4");
        assert!(body["diagnostics"].get("userAgent").is_none());
    }

    #[test]
    fn delivery_rejects_html_and_missing_or_negative_acknowledgements() {
        let report = submission(
            None,
            "Report",
            ThreadContext::default(),
            Client::default(),
            "test",
            0,
        )
        .unwrap();
        for (kind, body) in [
            ("text/html", "<html>Landing</html>"),
            ("application/json", "{}"),
            ("application/json", "{\"ok\":false}"),
            ("application/json", ""),
        ] {
            let response = format!(
                "HTTP/1.1 200 OK\r\ncontent-type: {kind}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            );
            let (endpoint, request) = serve(&response);
            let result = submit(&report, &endpoint);
            request.join().unwrap();
            assert!(result.is_err(), "must reject {kind} {body}");
        }
    }

    #[test]
    fn delivery_does_not_follow_redirects() {
        let report = submission(
            None,
            "Report",
            ThreadContext::default(),
            Client::default(),
            "test",
            0,
        )
        .unwrap();
        let (endpoint, request) = serve(
            "HTTP/1.1 301 Moved Permanently\r\nlocation: http://127.0.0.1:1/landing\r\ncontent-length: 0\r\nconnection: close\r\n\r\n",
        );
        let error = submit(&report, &endpoint).unwrap_err();
        request.join().unwrap();
        assert!(error.contains("301"), "{error}");
    }

    #[test]
    fn delivery_posts_the_json_body_and_feedback_header() {
        let (endpoint, request) = serve(
            "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 11\r\nconnection: close\r\n\r\n{\"ok\":true}",
        );
        let report = submission(
            Some("bug"),
            "A real problem",
            ThreadContext::default(),
            Client::default(),
            "0.1.4",
            0,
        )
        .unwrap();
        submit(&report, &endpoint).unwrap();
        let request = request.join().unwrap();
        let (head, body) = request.split_once("\r\n\r\n").unwrap();
        assert!(head.starts_with("POST /feedback HTTP/1.1"));
        assert!(head
            .to_lowercase()
            .contains("content-type: application/json"));
        assert!(head.to_lowercase().contains("x-vibegrid-feedback: 1"));
        let body: serde_json::Value = serde_json::from_str(body).unwrap();
        assert_eq!(body["category"], "bug");
        assert_eq!(body["details"], "A real problem");
        assert!(body["summary"]
            .as_str()
            .unwrap()
            .contains("Report type: Bug"));
    }

    #[test]
    fn delivery_returns_the_report_id_for_attachments() {
        let id = "0af7c2d3-93b1-4f2a-9c11-2b8f0d7e5a66";
        let body = format!("{{\"ok\":true,\"id\":\"{id}\"}}");
        let (endpoint, request) = serve(&format!(
            "HTTP/1.1 201 Created\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
            body.len()
        ));
        let report = submission(
            Some("bug"),
            "A real problem",
            ThreadContext::default(),
            Client::default(),
            "0.1.4",
            0,
        )
        .unwrap();
        assert_eq!(submit(&report, &endpoint).unwrap().as_deref(), Some(id));
        request.join().unwrap();

        let body = "{\"ok\":true,\"id\":\"not-a-uuid\"}";
        let (endpoint, request) = serve(&format!(
            "HTTP/1.1 201 Created\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
            body.len()
        ));
        assert_eq!(submit(&report, &endpoint).unwrap(), None);
        request.join().unwrap();
    }

    #[test]
    fn delivery_surfaces_the_endpoint_error_text_then_falls_back_to_the_status() {
        let (endpoint, request) = serve(
            "HTTP/1.1 429 Too Many Requests\r\ncontent-type: application/json\r\ncontent-length: 35\r\nconnection: close\r\n\r\n{\"error\":\"Too many reports today.\"}",
        );
        let report = submission(
            None,
            "Hi",
            ThreadContext::default(),
            Client::default(),
            "0.1.4",
            0,
        )
        .unwrap();
        assert_eq!(
            submit(&report, &endpoint).unwrap_err(),
            "Too many reports today."
        );
        request.join().unwrap();

        let (endpoint, request) = serve(
            "HTTP/1.1 500 Internal Server Error\r\ncontent-length: 0\r\nconnection: close\r\n\r\n",
        );
        assert_eq!(
            submit(&report, &endpoint).unwrap_err(),
            "Feedback could not be sent (500)."
        );
        request.join().unwrap();
    }

    #[test]
    fn the_receiver_script_speaks_the_delivery_protocol() {
        use std::io::{BufRead, BufReader};
        use std::process::{Command, Stdio};

        let script = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../scripts/feedback-receiver.mjs");
        let log = std::env::temp_dir().join(format!(
            "vibegrid-feedback-{}-receiver.jsonl",
            std::process::id()
        ));
        let _ = std::fs::remove_file(&log);
        let mut child = Command::new("node")
            .arg(&script)
            .args(["--port", "0", "--log"])
            .arg(&log)
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .expect("node is needed to run the feedback receiver");
        let endpoint = BufReader::new(child.stdout.take().unwrap())
            .lines()
            .map_while(Result::ok)
            .find_map(|line| line.strip_prefix("POST ").map(str::to_owned))
            .expect("the receiver prints its endpoint");
        let report = submission(
            Some("bug"),
            "A receiver check",
            ThreadContext::default(),
            Client::default(),
            "test",
            0,
        )
        .unwrap();
        let result = submit(&report, &endpoint);
        let _ = child.kill();
        let _ = child.wait();
        result.unwrap();
        let line = std::fs::read_to_string(&log).unwrap();
        let body: serde_json::Value = serde_json::from_str(line.trim()).unwrap();
        assert_eq!(body["category"], "bug");
        assert_eq!(body["details"], "A receiver check");
        let _ = std::fs::remove_file(&log);
    }

    fn serve(response: &str) -> (String, std::thread::JoinHandle<String>) {
        let response = response.to_owned();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let handle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = Vec::new();
            let mut buffer = [0u8; 4096];
            loop {
                let read = stream.read(&mut buffer).unwrap();
                if read == 0 {
                    break;
                }
                request.extend_from_slice(&buffer[..read]);
                let text = String::from_utf8_lossy(&request);
                if let Some((head, body)) = text.split_once("\r\n\r\n") {
                    let length = head
                        .lines()
                        .find_map(|line| {
                            line.to_lowercase()
                                .strip_prefix("content-length:")
                                .and_then(|value| value.trim().parse::<usize>().ok())
                        })
                        .unwrap_or(0);
                    if body.len() >= length {
                        break;
                    }
                }
            }
            stream.write_all(response.as_bytes()).unwrap();
            String::from_utf8_lossy(&request).into_owned()
        });
        (format!("http://{address}/feedback"), handle)
    }
}
