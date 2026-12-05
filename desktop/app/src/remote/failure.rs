//! Why a host request failed, and what can be done about it.
//!
//! A remote host is reached through a tunnel or a forwarded port, so a failure
//! is rarely about the host itself: a proxy or an edge network can answer before
//! the host ever sees the request. Cloudflare, in particular, serves a challenge
//! page with a 403 (or a 429/503 under load) and a `cf-ray` header, which looks
//! exactly like a host rejection to a caller that only reads the status code.
//!
//! Every failure is therefore classified once, here, into a category that names
//! what happened and whether a retry can plausibly help. The RPC client retries
//! only the edge category, with a short bounded backoff, and turns everything
//! else into the message the user sees. Nothing here touches the network.

use std::time::Duration;

/// Edge answers that a retry resolves are retried this many times in total.
pub const EDGE_RETRY_ATTEMPTS: u32 = 3;

/// The subset of response headers that identifies an edge block. Missing
/// headers are `None`; an empty string counts as absent.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct EdgeHeaders {
    /// Cloudflare's `cf-mitigated`, set to `challenge` on an interstitial.
    pub mitigated: Option<String>,
    /// Every Cloudflare response carries one, challenge pages included.
    pub ray: Option<String>,
    /// `server: cloudflare` on responses that came through their network.
    pub server: Option<String>,
}

impl EdgeHeaders {
    pub fn new(mitigated: Option<&str>, ray: Option<&str>, server: Option<&str>) -> Self {
        // An empty header is what a proxy without the field sends, not evidence.
        let keep = |value: Option<&str>| {
            value
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(str::to_owned)
        };
        Self {
            mitigated: keep(mitigated),
            ray: keep(ray),
            server: keep(server),
        }
    }
    fn through_cloudflare(&self) -> bool {
        self.ray.is_some()
            || self
                .server
                .as_deref()
                .is_some_and(|server| server.to_ascii_lowercase().contains("cloudflare"))
    }
    fn challenge(&self) -> bool {
        self.mitigated.is_some() || self.through_cloudflare()
    }
}

/// One request's outcome, as the user should understand it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RemoteFailure {
    /// The forwarding listener or the tunnel is gone.
    Unreachable,
    /// An edge network (Cloudflare) answered instead of the host. Retryable:
    /// the challenge is usually per-request, and the host is fine.
    EdgeBlocked {
        status: u16,
        /// Cloudflare's own request id, quoted so support can trace it.
        ray: Option<String>,
    },
    /// The host, or the edge in front of it, rejected the credential.
    Unauthorized { status: u16 },
    /// The host asked for a slower pace.
    RateLimited { retry_after: Option<Duration> },
    /// The host answered with an error of its own.
    Host { status: u16, message: String },
    /// The response was not the JSON envelope the protocol defines.
    Malformed,
}

impl RemoteFailure {
    /// Whether the RPC client may send the same request again unchanged.
    pub fn retryable(&self) -> bool {
        match self {
            Self::EdgeBlocked { .. } | Self::RateLimited { .. } => true,
            Self::Unreachable | Self::Unauthorized { .. } | Self::Host { .. } | Self::Malformed => {
                false
            }
        }
    }
    /// The one-line message the user sees. Each category reads differently so
    /// "the edge blocked us" is never reported as "the host is down".
    pub fn message(&self) -> String {
        match self {
            Self::Unreachable => {
                "Machine is unreachable. Check the host and SSH tunnel, then reconnect.".into()
            }
            Self::EdgeBlocked { status, ray } => {
                let ray = ray
                    .as_deref()
                    .map(|ray| format!(" (Cloudflare Ray ID {ray})"))
                    .unwrap_or_default();
                format!(
                    "A network edge blocked this request with HTTP {status}{ray}. Retry in a moment; if it keeps happening, reach the host over SSH instead."
                )
            }
            Self::Unauthorized { status } => format!(
                "The host rejected this machine's credential (HTTP {status}). Add this machine again to refresh it."
            ),
            Self::RateLimited { retry_after } => retry_after.map_or_else(
                || "The host is rate limiting requests. Wait a moment and retry.".into(),
                |wait| {
                    format!(
                        "The host is rate limiting requests. Retry in {}s.",
                        wait.as_secs().max(1)
                    )
                },
            ),
            Self::Host { status, message } => {
                format!("Host rejected request: {message} (HTTP {status})")
            }
            Self::Malformed => "The host sent a response that is not this protocol. Check its version.".into(),
        }
    }
}

/// The body markers an edge interstitial carries. `Attention Required` is the
/// 403 page, `Just a moment` the JS challenge, and `cf-error-details` the
/// origin-side error page; the host itself never sends any of them.
const EDGE_BODY_MARKERS: [&str; 4] = [
    "attention required",
    "just a moment",
    "cf-error-details",
    "cf-chl-",
];

/// Classify one response. `body` is read as text for the markers only; a JSON
/// envelope from the host classifies as a host failure, never as an edge block.
pub fn classify(status: u16, headers: &EdgeHeaders, body: &str) -> Option<RemoteFailure> {
    if (200..300).contains(&status) {
        return None;
    }
    let lowered = body.to_ascii_lowercase();
    let marker = EDGE_BODY_MARKERS
        .iter()
        .any(|needle| lowered.contains(needle));
    // A 403/429/503 is only an edge block when something says an edge is there:
    // a challenge marker, a Cloudflare header, or Cloudflare's own page.
    let edge_status = matches!(status, 403 | 429 | 503);
    if edge_status && (marker || headers.challenge()) {
        return Some(RemoteFailure::EdgeBlocked {
            status,
            ray: headers.ray.clone(),
        });
    }
    match status {
        401 | 403 => Some(RemoteFailure::Unauthorized { status }),
        429 => Some(RemoteFailure::RateLimited { retry_after: None }),
        _ => Some(RemoteFailure::Host {
            status,
            message: host_message(body),
        }),
    }
}

/// The host's own error string, when it sent one, so the message stays useful.
fn host_message(body: &str) -> String {
    if let Ok(value) = serde_json::from_str::<serde_json::Value>(body) {
        if let Some(error) = value.get("error").and_then(|error| error.as_str()) {
            return error.to_owned();
        }
    }
    String::new()
}

/// How long to wait before the `attempt`-th retry (1-based). Short and bounded:
/// an edge challenge is either resolved on the next request or not at all, and
/// the user is waiting on a UI action, not a background job.
pub fn edge_backoff(attempt: u32) -> Duration {
    match attempt {
        0 | 1 => Duration::from_millis(250),
        2 => Duration::from_millis(750),
        _ => Duration::from_millis(1500),
    }
}

/// Parse `Retry-After`, seconds or an HTTP date. Only the seconds form is
/// honoured; a date says nothing useful to a request that is about to be
/// retried or abandoned.
pub fn host_retry_after(value: Option<&str>) -> Option<Duration> {
    let seconds = value?.trim().parse::<u64>().ok()?;
    // A host that asks for minutes would block the UI; cap the wait.
    Some(Duration::from_secs(seconds.min(30)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cf() -> EdgeHeaders {
        EdgeHeaders::new(Some("challenge"), Some("8f2c1e"), Some("cloudflare"))
    }

    #[test]
    fn a_successful_response_is_not_a_failure() {
        assert_eq!(classify(200, &EdgeHeaders::default(), "{}"), None);
        assert_eq!(classify(204, &cf(), ""), None);
    }

    #[test]
    fn a_cloudflare_challenge_is_an_edge_block_with_its_ray_id() {
        let failure = classify(403, &cf(), "<title>Just a moment...</title>").unwrap();
        assert_eq!(
            failure,
            RemoteFailure::EdgeBlocked {
                status: 403,
                ray: Some("8f2c1e".into())
            }
        );
        assert!(failure.retryable());
        assert!(failure.message().contains("Ray ID 8f2c1e"));
    }

    #[test]
    fn the_challenge_page_is_recognised_without_headers() {
        // A proxy may strip headers; Cloudflare's own page still says what it is.
        let failure = classify(
            403,
            &EdgeHeaders::default(),
            "<h1>Attention Required! | Cloudflare</h1>",
        )
        .unwrap();
        assert!(matches!(failure, RemoteFailure::EdgeBlocked { .. }));
    }

    #[test]
    fn a_rate_limited_edge_answer_is_retried_but_a_plain_host_refusal_is_not() {
        let edge = classify(429, &cf(), "slow down").unwrap();
        assert!(edge.retryable(), "the edge asked for a slower pace");
        let refused = classify(403, &EdgeHeaders::default(), "{\"error\":\"no\"}").unwrap();
        assert_eq!(refused, RemoteFailure::Unauthorized { status: 403 });
        assert!(!refused.retryable(), "a rejected credential stays rejected");
    }

    #[test]
    fn a_host_error_keeps_the_hosts_own_message() {
        let failure = classify(
            500,
            &EdgeHeaders::default(),
            "{\"error\":\"worktree is locked\"}",
        )
        .unwrap();
        assert_eq!(
            failure,
            RemoteFailure::Host {
                status: 500,
                message: "worktree is locked".into()
            }
        );
        assert!(failure.message().contains("worktree is locked"));
    }

    #[test]
    fn empty_headers_are_not_evidence_of_an_edge() {
        let headers = EdgeHeaders::new(Some(""), Some("  "), None);
        assert_eq!(headers, EdgeHeaders::default());
        assert_eq!(
            classify(503, &headers, "{\"error\":\"busy\"}"),
            Some(RemoteFailure::Host {
                status: 503,
                message: "busy".into()
            })
        );
    }

    #[test]
    fn the_backoff_grows_then_holds() {
        assert_eq!(edge_backoff(1), Duration::from_millis(250));
        assert_eq!(edge_backoff(2), Duration::from_millis(750));
        assert_eq!(edge_backoff(3), Duration::from_millis(1500));
        assert_eq!(edge_backoff(9), Duration::from_millis(1500));
    }

    #[test]
    fn retry_after_reads_seconds_and_caps_them() {
        assert_eq!(host_retry_after(Some("2")), Some(Duration::from_secs(2)));
        assert_eq!(host_retry_after(Some("900")), Some(Duration::from_secs(30)));
        assert_eq!(
            host_retry_after(Some("Wed, 21 Oct 2015 07:28:00 GMT")),
            None
        );
        assert_eq!(host_retry_after(None), None);
    }

    #[test]
    fn every_category_reads_as_its_own_problem() {
        let messages = [
            RemoteFailure::Unreachable.message(),
            RemoteFailure::EdgeBlocked {
                status: 403,
                ray: None,
            }
            .message(),
            RemoteFailure::Unauthorized { status: 401 }.message(),
            RemoteFailure::RateLimited { retry_after: None }.message(),
            RemoteFailure::Host {
                status: 500,
                message: "x".into(),
            }
            .message(),
            RemoteFailure::Malformed.message(),
        ];
        let unique: std::collections::HashSet<&String> = messages.iter().collect();
        assert_eq!(unique.len(), messages.len(), "no two categories read alike");
    }
}
