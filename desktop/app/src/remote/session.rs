use std::collections::HashMap;
use std::sync::Mutex;

pub const RENEW_BEFORE_MS: i64 = 5 * 60_000;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SessionCredential {
    pub token: String,
    pub expires_at: i64,
}

impl SessionCredential {
    pub fn usable(&self, now: i64) -> bool {
        self.expires_at - RENEW_BEFORE_MS > now
    }
}

#[derive(Default)]
pub struct SessionCache {
    entries: Mutex<HashMap<String, SessionCredential>>,
}

impl std::fmt::Debug for SessionCache {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("SessionCache")
    }
}

impl SessionCache {
    pub fn get(&self, machine: &str, now: i64) -> Option<SessionCredential> {
        let entries = self.entries.lock().ok()?;
        entries
            .get(machine)
            .filter(|credential| credential.usable(now))
            .cloned()
    }

    pub fn put(&self, machine: &str, credential: SessionCredential) {
        if let Ok(mut entries) = self.entries.lock() {
            entries.insert(machine.to_string(), credential);
        }
    }

    pub fn forget(&self, machine: &str) {
        if let Ok(mut entries) = self.entries.lock() {
            entries.remove(machine);
        }
    }

    pub fn clear(&self) {
        if let Ok(mut entries) = self.entries.lock() {
            entries.clear();
        }
    }
}

pub fn credential_from(result: &serde_json::Value, now: i64) -> Option<SessionCredential> {
    let token = result
        .get("sessionToken")
        .and_then(serde_json::Value::as_str)
        .filter(|token| !token.is_empty())?
        .to_string();
    let expires_at = result
        .get("expiresAt")
        .and_then(serde_json::Value::as_i64)?;
    let credential = SessionCredential { token, expires_at };
    credential.usable(now).then_some(credential)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const NOW: i64 = 1_700_000_000_000;

    #[test]
    fn a_credential_is_used_until_it_is_nearly_over() {
        let credential = SessionCredential {
            token: "t".into(),
            expires_at: NOW + 60 * 60_000,
        };
        assert!(credential.usable(NOW));
        assert!(!credential.usable(NOW + 56 * 60_000));
        assert!(!credential.usable(NOW + 61 * 60_000));
    }

    #[test]
    fn the_cache_holds_one_credential_per_machine_and_forgets_on_request() {
        let cache = SessionCache::default();
        cache.put(
            "a",
            SessionCredential {
                token: "one".into(),
                expires_at: NOW + 60 * 60_000,
            },
        );
        assert_eq!(cache.get("a", NOW).unwrap().token, "one");
        assert!(cache.get("b", NOW).is_none());

        cache.forget("a");
        assert!(cache.get("a", NOW).is_none());

        cache.put(
            "a",
            SessionCredential {
                token: "old".into(),
                expires_at: NOW - 1,
            },
        );
        assert!(cache.get("a", NOW).is_none());
        assert_eq!(format!("{cache:?}"), "SessionCache");
    }

    #[test]
    fn an_answer_without_both_halves_is_not_a_credential() {
        assert!(credential_from(
            &json!({"sessionToken": "t", "expiresAt": NOW + 60 * 60_000}),
            NOW
        )
        .is_some());
        assert!(credential_from(
            &json!({"sessionToken": "t", "expiresAt": NOW + 60_000}),
            NOW
        )
        .is_none());
        assert!(credential_from(&json!({"sessionToken": "t"}), NOW).is_none());
        assert!(credential_from(&json!({"expiresAt": NOW + 60_000}), NOW).is_none());
        assert!(credential_from(&json!({"sessionToken": "t", "expiresAt": NOW}), NOW).is_none());
        assert!(credential_from(&json!({}), NOW).is_none());
    }
}
