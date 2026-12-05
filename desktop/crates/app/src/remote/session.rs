//! The short-lived credential a device trades its own for.
//!
//! A device credential is meant to live on a machine for as long as that machine
//! is connected, so a copy taken from a proxy or a log stays useful for as long
//! as nobody notices. A host that advertises `auth.sessionCredential` will issue
//! a credential that expires instead, and stop accepting the long-lived one for
//! anything but opening the next session.
//!
//! The desktop never asks for one up front. It uses the credential it has until
//! a host refuses it, and opens a session then — which means an older host, a
//! device that has not opted in, and this cache all cost nothing when they are
//! not in use.

use std::collections::HashMap;
use std::sync::Mutex;

/// Renew this long before the host would refuse the credential, so a request
/// does not fail on a session that had a minute left.
pub const RENEW_BEFORE_MS: i64 = 5 * 60_000;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SessionCredential {
    pub token: String,
    /// When the host stops accepting it, in ms since the Unix epoch.
    pub expires_at: i64,
}

impl SessionCredential {
    /// Whether it can still be used for a request starting now.
    pub fn usable(&self, now: i64) -> bool {
        self.expires_at - RENEW_BEFORE_MS > now
    }
}

/// One credential per machine, held in memory only: it expires within a working
/// day, so it is not worth writing to the keystore, and a stale one on disk is a
/// credential left lying around.
#[derive(Default)]
pub struct SessionCache {
    entries: Mutex<HashMap<String, SessionCredential>>,
}

impl std::fmt::Debug for SessionCache {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // Never print the credential itself.
        f.write_str("SessionCache")
    }
}

impl SessionCache {
    /// The credential for a machine, if it is still worth using.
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

/// When a host's answer adds up to a usable session credential. `None` for an
/// answer that is missing either half: a token with no expiry would be used
/// forever, which is the opposite of the point.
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
        // Renewing early is cheaper than a request that fails on the boundary.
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

        // An expired entry is dropped rather than handed out, so a host that
        // revoked it early cannot leave a stale token in play.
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
        // One about to expire is not used: it would fail mid-request.
        assert!(credential_from(
            &json!({"sessionToken": "t", "expiresAt": NOW + 60_000}),
            NOW
        )
        .is_none());
        // A token with no expiry would be used forever: refuse it instead.
        assert!(credential_from(&json!({"sessionToken": "t"}), NOW).is_none());
        assert!(credential_from(&json!({"expiresAt": NOW + 60_000}), NOW).is_none());
        // One that is already over is not worth a retry loop.
        assert!(credential_from(&json!({"sessionToken": "t", "expiresAt": NOW}), NOW).is_none());
        assert!(credential_from(&json!({}), NOW).is_none());
    }
}
