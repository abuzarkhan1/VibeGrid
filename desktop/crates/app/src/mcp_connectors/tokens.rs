//! OAuth token material lives in the OS keyring, one entry per connector.
//! `TokenBundle` has a hand-written `Debug` so a stray `{:?}` cannot print a
//! live secret; hosts pass the bundle around opaquely through `TokenStore`.

use std::fmt;

use serde::{Deserialize, Serialize};

const KEYRING_SERVICE_PREFIX: &str = "com.vibegrid.connector";
const KEYRING_ACCOUNT: &str = "tokens";

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenBundle {
    pub access_token: String,
    #[serde(default)]
    pub refresh_token: Option<String>,
    pub token_endpoint: String,
    pub client_id: String,
    #[serde(default)]
    pub client_secret: Option<String>,
    /// The MCP endpoint this token is bound to (RFC 8707 `resource`).
    pub resource: String,
    #[serde(default)]
    pub scopes: Vec<String>,
    #[serde(default)]
    pub issuer: Option<String>,
    /// RFC 7009 endpoint, used once at disconnect (best effort).
    #[serde(default)]
    pub revocation_endpoint: Option<String>,
    #[serde(default)]
    pub expires_at_ms: Option<u64>,
}

impl fmt::Debug for TokenBundle {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("TokenBundle")
            .field("token_endpoint", &self.token_endpoint)
            .field("client_id", &self.client_id)
            .field("resource", &self.resource)
            .field("scopes", &self.scopes)
            .field("issuer", &self.issuer)
            .field("revocation_endpoint", &self.revocation_endpoint)
            .field("expires_at_ms", &self.expires_at_ms)
            .field("access_token", &Redacted)
            .field(
                "refresh_token",
                &self.refresh_token.as_ref().map(|_| Redacted),
            )
            .field(
                "client_secret",
                &self.client_secret.as_ref().map(|_| Redacted),
            )
            .finish()
    }
}

struct Redacted;

impl fmt::Debug for Redacted {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("***")
    }
}

pub trait TokenStore: Send + Sync {
    fn save(&self, connector: &str, bundle: &TokenBundle) -> Result<(), String>;
    fn load(&self, connector: &str) -> Result<Option<TokenBundle>, String>;
    fn delete(&self, connector: &str) -> Result<(), String>;
}

pub struct KeyringTokens;

impl Default for KeyringTokens {
    fn default() -> Self {
        Self
    }
}

impl KeyringTokens {
    pub fn new() -> Self {
        Self
    }

    fn entry(&self, connector: &str) -> Result<keyring::Entry, String> {
        keyring::Entry::new(
            &format!("{KEYRING_SERVICE_PREFIX}.{connector}"),
            KEYRING_ACCOUNT,
        )
        .map_err(|_| "The OS keyring is unavailable.".to_string())
    }
}

impl TokenStore for KeyringTokens {
    fn save(&self, connector: &str, bundle: &TokenBundle) -> Result<(), String> {
        let encoded = serde_json::to_string(bundle)
            .map_err(|_| "The token bundle could not be encoded.".to_string())?;
        self.entry(connector)?
            .set_password(&encoded)
            .map_err(|_| "The token bundle could not be saved.".to_string())
    }

    fn load(&self, connector: &str) -> Result<Option<TokenBundle>, String> {
        match self.entry(connector)?.get_password() {
            Ok(encoded) => serde_json::from_str(&encoded)
                .map(Some)
                .map_err(|_| "The stored token bundle is unreadable.".to_string()),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err("The token bundle could not be read.".to_string()),
        }
    }

    fn delete(&self, connector: &str) -> Result<(), String> {
        match self.entry(connector)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err("The token bundle could not be deleted.".to_string()),
        }
    }
}

#[cfg(test)]
pub(crate) mod test_support {
    use super::*;
    use std::collections::HashMap;
    use std::sync::Mutex;

    #[derive(Default)]
    pub struct MemoryTokens {
        bundles: Mutex<HashMap<String, TokenBundle>>,
    }

    impl MemoryTokens {
        pub fn len(&self) -> usize {
            self.bundles.lock().unwrap().len()
        }
    }

    impl TokenStore for MemoryTokens {
        fn save(&self, connector: &str, bundle: &TokenBundle) -> Result<(), String> {
            self.bundles
                .lock()
                .unwrap()
                .insert(connector.to_string(), bundle.clone());
            Ok(())
        }

        fn load(&self, connector: &str) -> Result<Option<TokenBundle>, String> {
            Ok(self.bundles.lock().unwrap().get(connector).cloned())
        }

        fn delete(&self, connector: &str) -> Result<(), String> {
            self.bundles.lock().unwrap().remove(connector);
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::test_support::MemoryTokens;
    use super::*;

    fn bundle() -> TokenBundle {
        TokenBundle {
            access_token: "access-secret-1".into(),
            refresh_token: Some("refresh-secret-2".into()),
            token_endpoint: "https://auth.example/token".into(),
            client_id: "client-abc".into(),
            client_secret: Some("client-secret-3".into()),
            resource: "https://mcp.supabase.com/mcp".into(),
            scopes: vec!["read".into(), "write".into()],
            issuer: Some("https://auth.example".into()),
            revocation_endpoint: Some("https://auth.example/revoke".into()),
            expires_at_ms: Some(1_700_000_000_000),
        }
    }

    #[test]
    fn debug_output_redacts_every_secret() {
        let printed = format!("{:?}", bundle());
        for secret in ["access-secret-1", "refresh-secret-2", "client-secret-3"] {
            assert!(!printed.contains(secret), "Debug leaked {secret}");
        }
        assert!(printed.contains("***"));
        assert!(printed.contains("https://auth.example/token"));
    }

    #[test]
    fn the_bundle_round_trips_through_json() {
        let encoded = serde_json::to_string(&bundle()).unwrap();
        let decoded: TokenBundle = serde_json::from_str(&encoded).unwrap();
        assert_eq!(decoded, bundle());
    }

    #[test]
    fn a_memory_store_saves_loads_and_deletes() {
        let store = MemoryTokens::default();
        assert_eq!(store.load("supabase").unwrap(), None);

        store.save("supabase", &bundle()).unwrap();
        assert_eq!(store.load("supabase").unwrap(), Some(bundle()));
        assert_eq!(store.len(), 1);

        store.delete("supabase").unwrap();
        assert_eq!(store.load("supabase").unwrap(), None);
        assert_eq!(store.len(), 0);
        store.delete("supabase").unwrap();
    }
}
