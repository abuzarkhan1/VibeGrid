use std::time::{Duration, SystemTime};

pub const DEFAULT_RATE_LIMIT_WAIT: Duration = Duration::from_secs(60);

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum GhFailure {
    NotInstalled,
    NotAuthenticated,
    RateLimited { retry_after: Option<Duration> },
    NotFound,
    Other(String),
}

impl GhFailure {
    pub fn code(&self) -> &'static str {
        match self {
            Self::NotInstalled => "gh-not-installed",
            Self::NotAuthenticated => "gh-not-authenticated",
            Self::RateLimited { .. } => "rate-limited",
            Self::NotFound => "not-found",
            Self::Other(_) => "other",
        }
    }

    pub fn message(&self) -> String {
        match self {
            Self::NotInstalled => {
                "GitHub CLI (`gh`) is not installed. Install it with `brew install gh` (or your package manager), then try again.".into()
            }
            Self::NotAuthenticated => {
                "GitHub CLI is not signed in. Run `gh auth login`, then try again.".into()
            }
            Self::RateLimited { retry_after } => retry_after.map_or_else(
                || "GitHub is rate limiting this account. Wait for the limit to reset, then try again.".into(),
                |wait| {
                    format!(
                        "GitHub is rate limiting this account. Try again in {}.",
                        humanize(wait)
                    )
                },
            ),
            Self::NotFound => {
                "That pull request or repository was not found. Check the number, or run `gh auth login` if it may be private.".into()
            }
            Self::Other(message) => message.clone(),
        }
    }
}

fn humanize(wait: Duration) -> String {
    let seconds = wait.as_secs().max(1);
    if seconds < 90 {
        return format!("{seconds} seconds");
    }
    let minutes = seconds.div_ceil(60);
    if minutes == 1 {
        "1 minute".into()
    } else {
        format!("{minutes} minutes")
    }
}

// EXTERNAL(GitHub CLI): The gh CLI writes some refusal messages to stdout instead of stderr.
pub fn classify(stderr: &str, now: SystemTime) -> GhFailure {
    let lower = stderr.to_ascii_lowercase();
    let has = |needle: &str| lower.contains(needle);

    if has("command not found: gh")
        || has("gh: command not found")
        || (has("is not installed") && has("gh"))
    {
        return GhFailure::NotInstalled;
    }
    if has("authentication failed")
        || has("not logged in")
        || has("gh auth login")
        || has("no oauth token")
        || has("bad credentials")
        || has("http 401")
        || has("401 unauthorized")
        || has("requires authentication")
    {
        return GhFailure::NotAuthenticated;
    }
    if rate_limited(&lower) {
        return GhFailure::RateLimited {
            retry_after: reset_in(&lower, now),
        };
    }
    if has("could not resolve to a pullrequest")
        || has("repository.pullrequest")
        || has("no pull requests found for branch")
        || has("pull request not found")
        || has("could not resolve to a repository")
        || has("http 404")
    {
        return GhFailure::NotFound;
    }
    GhFailure::Other(stderr.trim().to_string())
}

fn rate_limited(lower: &str) -> bool {
    lower.contains("api rate limit")
        || lower.contains("secondary rate limit")
        || lower.contains("rate limit exceeded")
        || lower.contains("rate limit already exceeded")
        || lower.contains("http 429")
        || (lower.contains("http 403") && lower.contains("rate limit"))
}

// EXTERNAL(GitHub CLI): gh surfaces GitHub REST API X-RateLimit-Reset refusals as prose
// containing "(retry after ...)" and sometimes omits any duration.
fn reset_in(lower: &str, _now: SystemTime) -> Option<Duration> {
    if !lower.contains("retry after") {
        return None;
    }
    let rest = lower.split("retry after").nth(1)?.trim_start();
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    let amount: u64 = digits.parse().ok()?;
    if rest[digits.len()..].trim_start().starts_with("minute") {
        Some(Duration::from_secs(amount.saturating_mul(60)))
    } else {
        Some(Duration::from_secs(amount))
    }
}

pub fn rate_limit_wait(retry_after: Option<Duration>) -> Duration {
    retry_after.unwrap_or(DEFAULT_RATE_LIMIT_WAIT)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn now() -> SystemTime {
        SystemTime::UNIX_EPOCH + Duration::from_secs(1_700_000_000)
    }

    #[test]
    fn a_missing_cli_names_its_install_command() {
        for error in ["Command not found: gh", "gh: command not found"] {
            let failure = classify(error, now());
            assert_eq!(failure.code(), "gh-not-installed", "{error}");
            assert!(failure.message().contains("brew install gh"));
        }
    }

    #[test]
    fn a_signed_out_cli_names_its_login_command() {
        for error in [
            "authentication failed: run gh auth login",
            "To get started with GitHub CLI, please run: gh auth login",
            "no oauth token found for github.com",
            "HTTP 401: Bad credentials (https://api.github.com/graphql)",
            "401 Unauthorized",
            "This repository requires authentication",
        ] {
            let failure = classify(error, now());
            assert_eq!(failure.code(), "gh-not-authenticated", "{error}");
            assert!(failure.message().contains("gh auth login"));
        }
    }

    #[test]
    fn a_rate_limit_carries_a_wait_to_report() {
        let failure = classify(
            "HTTP 403: API rate limit exceeded for user ID 1. (retry after 90 seconds)",
            now(),
        );
        assert_eq!(failure.code(), "rate-limited");
        assert_eq!(
            failure.message(),
            "GitHub is rate limiting this account. Try again in 2 minutes."
        );
        assert_eq!(
            rate_limit_wait(match &failure {
                GhFailure::RateLimited { retry_after } => *retry_after,
                _ => None,
            }),
            Duration::from_secs(90)
        );

        let bare = classify("secondary rate limit exceeded", now());
        assert_eq!(bare.code(), "rate-limited");
        assert!(bare.message().contains("Wait for the limit"));
    }

    #[test]
    fn a_missing_item_is_not_reported_as_a_rate_limit() {
        let failure = classify(
            "GraphQL: Could not resolve to a PullRequest with the number of 9.",
            now(),
        );
        assert_eq!(failure.code(), "not-found");
        assert!(failure.message().contains("was not found"));
    }

    #[test]
    fn an_unrecognised_failure_keeps_the_cli_text() {
        let failure = classify("gh: something new happened", now());
        assert_eq!(failure.code(), "other");
        assert_eq!(failure.message(), "gh: something new happened");
        assert_eq!(classify("", now()), GhFailure::Other(String::new()));
    }

    #[test]
    fn codes_are_stable_strings() {
        assert_eq!(GhFailure::NotInstalled.code(), "gh-not-installed");
        assert_eq!(GhFailure::NotAuthenticated.code(), "gh-not-authenticated");
        assert_eq!(GhFailure::NotFound.code(), "not-found");
        assert_eq!(GhFailure::Other("x".into()).code(), "other");
    }
}
