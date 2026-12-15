//! Hosted MCP connectors: the curated catalog, URL rules, token storage and
//! the OAuth-backed proxy shared by the Tauri and GPUI hosts.

pub mod catalog;
pub mod disclosure;
pub mod discovery;
pub mod endpoint;
pub mod host;
pub mod naming;
pub mod oauth;
pub mod proxy;
pub mod registration;
pub mod rpc;
pub mod sidecar;
pub mod sign_in;
pub mod store;
pub mod tokens;

use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use store::ConnectorRecord;

pub(crate) fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or_default()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConnectorStatus {
    Connected,
    Expired,
    ReauthRequired,
    Error,
}

/// What the UI and IPC see. Deliberately holds no token, secret or endpoint
/// material; the test below pins that shape.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectorView {
    pub id: String,
    pub preset: Option<String>,
    pub label: String,
    pub url: String,
    pub account_label: Option<String>,
    pub status: ConnectorStatus,
    pub error_code: Option<String>,
    pub created_at_ms: u64,
    pub last_used_at_ms: Option<u64>,
}

impl From<&ConnectorRecord> for ConnectorView {
    fn from(record: &ConnectorRecord) -> Self {
        Self {
            id: record.id.clone(),
            preset: record.preset.clone(),
            label: record.label.clone(),
            url: record.url.clone(),
            account_label: record.account_label.clone(),
            status: record.status,
            error_code: record.error_code.clone(),
            created_at_ms: record.created_at_ms,
            last_used_at_ms: record.last_used_at_ms,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record() -> ConnectorRecord {
        ConnectorRecord {
            id: "supabase".into(),
            preset: Some("supabase".into()),
            label: "Supabase".into(),
            url: "https://mcp.supabase.com/mcp".into(),
            status: ConnectorStatus::Connected,
            error_code: None,
            account_label: Some("acme".into()),
            created_at_ms: 1_700_000_000_000,
            last_used_at_ms: None,
        }
    }

    #[test]
    fn a_view_carries_no_token_shaped_key() {
        let json = serde_json::to_string(&ConnectorView::from(&record())).unwrap();
        for needle in [
            "accessToken",
            "refreshToken",
            "clientSecret",
            "tokenEndpoint",
            "\"token\"",
        ] {
            assert!(!json.contains(needle), "the view leaked {needle}");
        }
        assert!(json.contains("\"status\":\"connected\""));
        assert!(json.contains("\"createdAtMs\":1700000000000"));
        assert!(json.contains("\"accountLabel\":\"acme\""));
    }
}
