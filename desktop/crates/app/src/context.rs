//! Context-window accounting, matching sessions/model/contextUsage.ts.
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Usage {
    pub used: u64,
    pub window: Option<u64>,
    /// Prompt-cache accounting of the last request, when the provider reports it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cache: Option<CacheObservation>,
}
impl Usage {
    pub fn ratio(self) -> Option<f32> {
        self.window
            .filter(|w| *w > 0)
            .map(|w| (self.used as f64 / w as f64).min(1.) as f32)
    }
    pub fn merge(&mut self, used: Option<u64>, window: Option<u64>) {
        if let Some(used) = used {
            self.used = used;
        }
        if let Some(window) = window.filter(|w| *w > 0) {
            self.window = Some(window);
        }
    }
}

/// Prompt-cache accounting of one completed request, matching
/// sessions/model/claudeCache.ts. The provider reports cache lifetimes only in
/// the nested `cache_creation` breakdown; the scalar totals carry no TTL.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheObservation {
    /// Epoch ms when the request's usage was reported.
    pub at: u64,
    #[serde(default)]
    pub input_tokens: u64,
    #[serde(default)]
    pub cache_read_tokens: u64,
    #[serde(default)]
    pub cache_write_tokens: u64,
    /// Longest prompt-cache lifetime the request wrote, in seconds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ttl_seconds: Option<u64>,
    /// A shorter lifetime also written, when the request wrote both buckets.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub partial_ttl_seconds: Option<u64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CacheState {
    Warm,
    Expired,
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CacheAssessment {
    pub state: CacheState,
    pub idle_seconds: u64,
    pub ttl_seconds: Option<u64>,
    pub partial_ttl_seconds: Option<u64>,
    /// Cacheable tokens in the last request: read + written.
    pub context_tokens: u64,
}

impl CacheObservation {
    /// Warm is claimed only inside the observed lifetime; expired only once
    /// the longest written lifetime has certainly elapsed.
    pub fn assess(&self, now_ms: u64) -> CacheAssessment {
        let idle_seconds = now_ms.saturating_sub(self.at) / 1000;
        let state = match self.ttl_seconds {
            None => CacheState::Unknown,
            Some(ttl) if idle_seconds < ttl => CacheState::Warm,
            Some(_) => CacheState::Expired,
        };
        CacheAssessment {
            state,
            idle_seconds,
            ttl_seconds: self.ttl_seconds,
            partial_ttl_seconds: self.partial_ttl_seconds,
            context_tokens: self.cache_read_tokens + self.cache_write_tokens,
        }
    }
}

/// Lifetimes written by a request, read from the nested `cache_creation` object.
pub fn observed_ttl(usage: &Value) -> (Option<u64>, Option<u64>) {
    let breakdown = &usage["cache_creation"];
    let one_hour = breakdown["ephemeral_1h_input_tokens"]
        .as_u64()
        .is_some_and(|tokens| tokens > 0);
    let five_minutes = breakdown["ephemeral_5m_input_tokens"]
        .as_u64()
        .is_some_and(|tokens| tokens > 0);
    match (one_hour, five_minutes) {
        (true, true) => (Some(3600), Some(300)),
        (true, false) => (Some(3600), None),
        (false, true) => (Some(300), None),
        (false, false) => (None, None),
    }
}

/// A cache observation from one usage object, or `None` when the provider
/// reported no cache fields at all.
pub fn cache_observation(usage: &Value, at_ms: u64) -> Option<CacheObservation> {
    let reported = usage.get("cache_read_input_tokens").is_some()
        || usage.get("cache_creation_input_tokens").is_some();
    if !reported {
        return None;
    }
    let (ttl_seconds, partial_ttl_seconds) = observed_ttl(usage);
    Some(CacheObservation {
        at: at_ms,
        input_tokens: usage["input_tokens"].as_u64().unwrap_or(0),
        cache_read_tokens: usage["cache_read_input_tokens"].as_u64().unwrap_or(0),
        cache_write_tokens: usage["cache_creation_input_tokens"].as_u64().unwrap_or(0),
        ttl_seconds,
        partial_ttl_seconds,
    })
}

pub const CACHE_ESTIMATE_NOTE: &str =
    "Estimated from the last turn's token report, not a provider guarantee.";

pub fn claude_used(usage: &Value) -> Option<u64> {
    let used = [
        "input_tokens",
        "cache_creation_input_tokens",
        "cache_read_input_tokens",
        "output_tokens",
    ]
    .iter()
    .map(|key| usage[key].as_u64().unwrap_or(0))
    .sum();
    (used > 0).then_some(used)
}

pub fn format_tokens(count: u64) -> String {
    let (value, suffix) = if count >= 1_000_000 {
        (count as f64 / 1_000_000., "M")
    } else if count >= 1000 {
        (count as f64 / 1000., "K")
    } else {
        return count.to_string();
    };
    if value < 10. {
        format!(
            "{}{suffix}",
            format!("{value:.1}")
                .trim_end_matches('0')
                .trim_end_matches('.')
        )
    } else {
        format!("{value:.0}{suffix}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const AT: u64 = 1_700_000_000_000;

    fn observation() -> CacheObservation {
        CacheObservation {
            at: AT,
            input_tokens: 1_204,
            cache_read_tokens: 12_941,
            cache_write_tokens: 2_002,
            ttl_seconds: Some(300),
            partial_ttl_seconds: None,
        }
    }

    #[test]
    fn observed_ttl_reads_the_nested_breakdown() {
        assert_eq!(
            observed_ttl(&json!({"cache_creation": {
                "ephemeral_1h_input_tokens": 200,
                "ephemeral_5m_input_tokens": 800
            }})),
            (Some(3600), Some(300))
        );
        assert_eq!(
            observed_ttl(&json!({"cache_creation": {"ephemeral_5m_input_tokens": 800}})),
            (Some(300), None)
        );
        assert_eq!(
            observed_ttl(&json!({"cache_creation": {"ephemeral_1h_input_tokens": 0}})),
            (None, None)
        );
        assert_eq!(
            observed_ttl(&json!({"cache_creation_input_tokens": 900})),
            (None, None)
        );
        assert_eq!(observed_ttl(&json!({})), (None, None));
    }

    #[test]
    fn cache_observation_needs_reported_cache_fields() {
        assert_eq!(
            cache_observation(
                &json!({
                    "input_tokens": 1_204,
                    "cache_read_input_tokens": 12_941,
                    "cache_creation_input_tokens": 2_002,
                    "cache_creation": {"ephemeral_5m_input_tokens": 2_002}
                }),
                AT
            ),
            Some(observation())
        );
        assert_eq!(
            cache_observation(
                &json!({"input_tokens": 900, "cache_read_input_tokens": 0, "cache_creation_input_tokens": 0}),
                AT
            ),
            Some(CacheObservation {
                at: AT,
                input_tokens: 900,
                ..CacheObservation::default()
            })
        );
        assert_eq!(cache_observation(&json!({"input_tokens": 900}), AT), None);
    }

    #[test]
    fn assessment_turns_expired_only_after_the_lifetime() {
        let assessed = observation().assess(AT + 120_000);
        assert_eq!(assessed.state, CacheState::Warm);
        assert_eq!(assessed.idle_seconds, 120);
        assert_eq!(observation().assess(AT + 299_000).state, CacheState::Warm);
        assert_eq!(
            observation().assess(AT + 300_000).state,
            CacheState::Expired
        );
        assert_eq!(
            CacheObservation {
                ttl_seconds: None,
                ..observation()
            }
            .assess(AT + 3_600_000)
            .state,
            CacheState::Unknown
        );
        assert_eq!(observation().assess(AT - 5_000).idle_seconds, 0);
    }

    #[test]
    fn assessment_keeps_both_lifetimes() {
        let assessed = CacheObservation {
            ttl_seconds: Some(3600),
            partial_ttl_seconds: Some(300),
            ..observation()
        }
        .assess(AT + 60_000);
        assert_eq!(
            (assessed.ttl_seconds, assessed.partial_ttl_seconds),
            (Some(3600), Some(300))
        );
    }

    #[test]
    fn observation_serde_matches_the_web_shape() {
        let value = serde_json::to_value(observation()).unwrap();
        assert_eq!(
            value,
            json!({
                "at": AT,
                "inputTokens": 1_204,
                "cacheReadTokens": 12_941,
                "cacheWriteTokens": 2_002,
                "ttlSeconds": 300
            })
        );
        assert_eq!(
            serde_json::from_value::<CacheObservation>(value).unwrap(),
            observation()
        );
    }

    #[test]
    fn usage_serde_tolerates_readings_saved_before_the_cache_field() {
        let old: Usage = serde_json::from_str(r#"{"used":1200,"window":200000}"#).unwrap();
        assert_eq!(
            old,
            Usage {
                used: 1200,
                window: Some(200_000),
                cache: None
            }
        );
        let with_cache = Usage {
            cache: Some(observation()),
            ..old
        };
        let value = serde_json::to_value(with_cache).unwrap();
        assert_eq!(value["cache"]["ttlSeconds"], 300);
        assert_eq!(serde_json::from_value::<Usage>(value).unwrap(), with_cache);
        assert_eq!(serde_json::to_value(old).unwrap().get("cache"), None);
    }
}
