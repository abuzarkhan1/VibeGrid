//! OAuth 2.1 protocol pieces with no network and no clock of their own: PKCE,
//! discovery parsing, the authorize and token requests, and callback
//! validation. The hosts own the HTTP calls and the system browser.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use url::Url;

use super::catalog::normalize_url;

const VERIFIER_BYTES: usize = 32;

/// A PKCE pair (RFC 7636): a 43-character verifier and its S256 challenge.
pub fn pkce_pair() -> (String, String) {
    let verifier =
        URL_SAFE_NO_PAD.encode(crate::browser_vault::crypto::random_bytes::<VERIFIER_BYTES>());
    let challenge = challenge_for(&verifier);
    (verifier, challenge)
}

/// S256: base64url(sha256(verifier)) without padding.
pub fn challenge_for(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

/// An opaque `state` value: 32 random bytes, base64url.
pub fn state_token() -> String {
    URL_SAFE_NO_PAD.encode(crate::browser_vault::crypto::random_bytes::<VERIFIER_BYTES>())
}

/// Pulls the RFC 9728 `resource_metadata` URL out of a `WWW-Authenticate`
/// header. `None` when the header is not a Bearer challenge carrying one.
pub fn resource_metadata_from_challenge(header: &str) -> Option<String> {
    const MARKER: &str = "resource_metadata=\"";
    let start = header.find(MARKER)? + MARKER.len();
    let rest = &header[start..];
    let end = rest.find('"')?;
    let value = &rest[..end];
    (!value.is_empty()).then(|| value.to_string())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProtectedResource {
    pub resource: String,
    pub authorization_servers: Vec<String>,
}

#[derive(Deserialize)]
struct RawProtectedResource {
    resource: String,
    authorization_servers: Vec<String>,
}

pub fn parse_protected_resource(json: &str) -> Result<ProtectedResource, String> {
    let raw: RawProtectedResource = serde_json::from_str(json)
        .map_err(|_| "The server's sign-in document is unreadable.".to_string())?;
    if raw.resource.is_empty() || raw.authorization_servers.is_empty() {
        return Err("The server's sign-in document is incomplete.".into());
    }
    let mut authorization_servers = Vec::with_capacity(raw.authorization_servers.len());
    for server in &raw.authorization_servers {
        authorization_servers.push(
            normalize_url(server)
                .map_err(|_| "The server named an invalid sign-in server.".to_string())?,
        );
    }
    Ok(ProtectedResource {
        resource: raw.resource,
        authorization_servers,
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AsMetadata {
    pub issuer: String,
    pub authorization_endpoint: String,
    pub token_endpoint: String,
    pub registration_endpoint: Option<String>,
    pub revocation_endpoint: Option<String>,
}

#[derive(Deserialize)]
struct RawAsMetadata {
    issuer: String,
    authorization_endpoint: String,
    token_endpoint: String,
    #[serde(default)]
    registration_endpoint: Option<String>,
    #[serde(default)]
    revocation_endpoint: Option<String>,
}

/// Parses authorization-server metadata (RFC 8414) and insists the document's
/// `issuer` is the one discovery started from.
pub fn parse_as_metadata(json: &str, expected_issuer: &str) -> Result<AsMetadata, String> {
    let raw: RawAsMetadata = serde_json::from_str(json)
        .map_err(|_| "The sign-in server's metadata is unreadable.".to_string())?;
    if !same_url(&raw.issuer, expected_issuer) {
        return Err("The sign-in server named a different issuer.".into());
    }
    let invalid = || "The sign-in server named an invalid endpoint.".to_string();
    Ok(AsMetadata {
        issuer: raw.issuer,
        authorization_endpoint: normalize_url(&raw.authorization_endpoint)
            .map_err(|_| invalid())?,
        token_endpoint: normalize_url(&raw.token_endpoint).map_err(|_| invalid())?,
        registration_endpoint: raw
            .registration_endpoint
            .as_deref()
            .map(normalize_url)
            .transpose()
            .map_err(|_| invalid())?,
        revocation_endpoint: raw
            .revocation_endpoint
            .as_deref()
            .map(normalize_url)
            .transpose()
            .map_err(|_| invalid())?,
    })
}

fn same_url(left: &str, right: &str) -> bool {
    match (Url::parse(left), Url::parse(right)) {
        (Ok(left), Ok(right)) => left == right,
        _ => left == right,
    }
}

/// RFC 8414 well-known URL: the suffix goes between the origin and any path.
pub fn well_known_oauth(issuer: &str) -> Result<String, String> {
    let mut url = Url::parse(issuer).map_err(|_| "The issuer address is invalid.".to_string())?;
    let path = url.path().trim_end_matches('/').to_string();
    url.set_path(&format!("/.well-known/oauth-authorization-server{path}"));
    url.set_query(None);
    url.set_fragment(None);
    Ok(url.to_string())
}

pub struct AuthorizeParams<'a> {
    pub authorization_endpoint: &'a str,
    pub client_id: &'a str,
    pub redirect_uri: &'a str,
    pub state: &'a str,
    pub challenge: &'a str,
    pub resource: &'a str,
    pub scope: Option<&'a str>,
}

pub fn authorize_url(params: &AuthorizeParams<'_>) -> String {
    let mut pairs = vec![
        ("response_type", "code"),
        ("client_id", params.client_id),
        ("redirect_uri", params.redirect_uri),
        ("state", params.state),
        ("code_challenge", params.challenge),
        ("code_challenge_method", "S256"),
        ("resource", params.resource),
    ];
    if let Some(scope) = params.scope {
        pairs.push(("scope", scope));
    }
    let query = url::form_urlencoded::Serializer::new(String::new())
        .extend_pairs(pairs)
        .finish();
    let separator = if params.authorization_endpoint.contains('?') {
        '&'
    } else {
        '?'
    };
    format!("{}{separator}{query}", params.authorization_endpoint)
}

pub fn token_request_body(
    code: &str,
    verifier: &str,
    client_id: &str,
    redirect_uri: &str,
    resource: &str,
    client_secret: Option<&str>,
) -> Vec<(String, String)> {
    let mut pairs: Vec<(String, String)> = vec![
        ("grant_type".into(), "authorization_code".into()),
        ("code".into(), code.into()),
        ("code_verifier".into(), verifier.into()),
        ("client_id".into(), client_id.into()),
        ("redirect_uri".into(), redirect_uri.into()),
        ("resource".into(), resource.into()),
    ];
    if let Some(secret) = client_secret {
        pairs.push(("client_secret".into(), secret.into()));
    }
    pairs
}

pub fn refresh_request_body(
    refresh_token: &str,
    client_id: &str,
    resource: &str,
    client_secret: Option<&str>,
) -> Vec<(String, String)> {
    let mut pairs: Vec<(String, String)> = vec![
        ("grant_type".into(), "refresh_token".into()),
        ("refresh_token".into(), refresh_token.into()),
        ("client_id".into(), client_id.into()),
        ("resource".into(), resource.into()),
    ];
    if let Some(secret) = client_secret {
        pairs.push(("client_secret".into(), secret.into()));
    }
    pairs
}

#[derive(Debug, Clone, Deserialize)]
pub struct TokenResponse {
    pub access_token: String,
    #[serde(default)]
    pub refresh_token: Option<String>,
    #[serde(default)]
    pub expires_in: Option<u64>,
    #[serde(default)]
    pub scope: Option<String>,
    #[serde(default)]
    pub token_type: Option<String>,
}

impl TokenResponse {
    pub fn parse(json: &str) -> Result<Self, String> {
        let response: Self = serde_json::from_str(json)
            .map_err(|_| "The sign-in server's token response is unreadable.".to_string())?;
        if response.access_token.is_empty() {
            return Err("The sign-in server returned no access token.".into());
        }
        if let Some(token_type) = &response.token_type {
            if !token_type.eq_ignore_ascii_case("bearer") {
                return Err("The sign-in server returned a non-Bearer token.".into());
            }
        }
        Ok(response)
    }

    /// `scope: "read write"` -> `["read", "write"]`.
    pub fn scopes(&self) -> Vec<String> {
        self.scope
            .as_deref()
            .unwrap_or_default()
            .split_whitespace()
            .map(str::to_string)
            .collect()
    }
}

/// Dynamic client registration (RFC 7591) metadata. A fresh client is
/// registered per sign-in because the loopback redirect URL changes with the
/// port; a cached registration would strand the user on the vendor's page.
pub fn registration_body(
    client_name: &str,
    client_uri: &str,
    redirect_uri: &str,
) -> serde_json::Value {
    serde_json::json!({
        "client_name": client_name,
        "client_uri": client_uri,
        "redirect_uris": [redirect_uri],
        "grant_types": ["authorization_code", "refresh_token"],
        "response_types": ["code"],
        "token_endpoint_auth_method": "none",
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClientRegistration {
    pub client_id: String,
    pub client_secret: Option<String>,
}

#[derive(Deserialize)]
struct RawClientRegistration {
    client_id: String,
    #[serde(default)]
    client_secret: Option<String>,
}

impl ClientRegistration {
    pub fn parse(json: &str) -> Result<Self, String> {
        let raw: RawClientRegistration = serde_json::from_str(json)
            .map_err(|_| "The sign-in server did not register the app.".to_string())?;
        if raw.client_id.is_empty() {
            return Err("The sign-in server did not register the app.".into());
        }
        Ok(Self {
            client_id: raw.client_id,
            client_secret: raw.client_secret,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CallbackError {
    StateMismatch,
    IssuerMismatch,
}

impl CallbackError {
    pub fn code(self) -> &'static str {
        match self {
            CallbackError::StateMismatch => "state-mismatch",
            CallbackError::IssuerMismatch => "issuer-mismatch",
        }
    }
}

/// `iss` (RFC 9207) is checked only when the authorization server sent one.
pub fn validate_callback(
    state: &str,
    iss: Option<&str>,
    expected_state: &str,
    issuer: &str,
) -> Result<(), CallbackError> {
    if !constant_time_eq(state.as_bytes(), expected_state.as_bytes()) {
        return Err(CallbackError::StateMismatch);
    }
    if let Some(iss) = iss {
        if !same_url(iss, issuer) {
            return Err(CallbackError::IssuerMismatch);
        }
    }
    Ok(())
}

pub fn expires_at_ms(now_ms: u64, expires_in_secs: Option<u64>) -> Option<u64> {
    expires_in_secs.map(|secs| now_ms.saturating_add(secs.saturating_mul(1000)))
}

/// Length-safe comparison that does not return at the first difference.
pub fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() {
        return false;
    }
    let mut difference = 0u8;
    for (one, other) in left.iter().zip(right) {
        difference |= one ^ other;
    }
    difference == 0
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    /// RFC 7636 Appendix B.
    const RFC_VERIFIER: &str = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    const RFC_CHALLENGE: &str = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

    fn query(url: &str) -> HashMap<String, String> {
        Url::parse(url)
            .unwrap()
            .query_pairs()
            .into_owned()
            .collect()
    }

    fn body_pairs(pairs: &[(String, String)]) -> HashMap<String, String> {
        pairs.iter().cloned().collect()
    }

    #[test]
    fn s256_matches_the_rfc_vector() {
        assert_eq!(challenge_for(RFC_VERIFIER), RFC_CHALLENGE);
    }

    #[test]
    fn a_pkce_pair_is_url_safe_and_fresh_each_call() {
        let (verifier, challenge) = pkce_pair();
        assert_eq!(verifier.len(), 43);
        assert!(verifier
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_'));
        assert_eq!(challenge_for(&verifier), challenge);
        let (other, _) = pkce_pair();
        assert_ne!(verifier, other);
        assert_eq!(state_token().len(), 43);
    }

    #[test]
    fn the_challenge_header_yields_the_metadata_url() {
        let header = r#"Bearer error="invalid_token", resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource""#;
        assert_eq!(
            resource_metadata_from_challenge(header).as_deref(),
            Some("https://mcp.example.com/.well-known/oauth-protected-resource")
        );
        assert_eq!(resource_metadata_from_challenge("Bearer"), None);
        assert_eq!(resource_metadata_from_challenge(""), None);
    }

    #[test]
    fn protected_resource_metadata_parses_and_validates_servers() {
        let json = r#"{"resource":"https://mcp.example.com/mcp","authorization_servers":["https://auth.example.com"]}"#;
        let parsed = parse_protected_resource(json).unwrap();
        assert_eq!(parsed.resource, "https://mcp.example.com/mcp");
        // Canonical form, same as the reference's `new URL(...).href`.
        assert_eq!(
            parsed.authorization_servers,
            vec!["https://auth.example.com/"]
        );

        assert!(parse_protected_resource(r#"{"resource":"https://x.example"}"#).is_err());
        assert!(parse_protected_resource("nope").is_err());
    }

    #[test]
    fn as_metadata_must_name_the_expected_issuer() {
        let json = r#"{
            "issuer": "https://auth.example",
            "authorization_endpoint": "https://auth.example/authorize",
            "token_endpoint": "https://auth.example/token",
            "registration_endpoint": "https://auth.example/register",
            "revocation_endpoint": "https://auth.example/revoke"
        }"#;
        let metadata = parse_as_metadata(json, "https://auth.example/").unwrap();
        assert_eq!(metadata.token_endpoint, "https://auth.example/token");
        assert_eq!(
            metadata.registration_endpoint.as_deref(),
            Some("https://auth.example/register")
        );
        assert_eq!(
            metadata.revocation_endpoint.as_deref(),
            Some("https://auth.example/revoke")
        );
        assert_eq!(
            parse_as_metadata(json, "https://other.example").unwrap_err(),
            "The sign-in server named a different issuer."
        );
    }

    #[test]
    fn as_metadata_accepts_loopback_http_for_local_tests_only() {
        let json = r#"{
            "issuer": "http://127.0.0.1:9000",
            "authorization_endpoint": "http://127.0.0.1:9000/authorize",
            "token_endpoint": "http://127.0.0.1:9000/token"
        }"#;
        assert!(parse_as_metadata(json, "http://127.0.0.1:9000").is_ok());
        let public_http = json.replace("127.0.0.1", "auth.example");
        assert!(parse_as_metadata(&public_http, "http://auth.example").is_err());
    }

    #[test]
    fn the_well_known_url_keeps_the_issuer_path_behind_the_suffix() {
        assert_eq!(
            well_known_oauth("https://auth.example.com").unwrap(),
            "https://auth.example.com/.well-known/oauth-authorization-server"
        );
        assert_eq!(
            well_known_oauth("https://auth.example.com/tenant").unwrap(),
            "https://auth.example.com/.well-known/oauth-authorization-server/tenant"
        );
        assert!(well_known_oauth("not a url").is_err());
    }

    #[test]
    fn the_authorize_url_carries_pkce_state_and_resource() {
        let url = authorize_url(&AuthorizeParams {
            authorization_endpoint: "https://auth.example/authorize",
            client_id: "client-abc",
            redirect_uri: "http://127.0.0.1:41100/callback",
            state: "state-1",
            challenge: "challenge-1",
            resource: "https://mcp.example.com/mcp",
            scope: Some("read write"),
        });
        let pairs = query(&url);
        assert_eq!(pairs["response_type"], "code");
        assert_eq!(pairs["client_id"], "client-abc");
        assert_eq!(pairs["code_challenge"], "challenge-1");
        assert_eq!(pairs["code_challenge_method"], "S256");
        assert_eq!(pairs["state"], "state-1");
        assert_eq!(pairs["resource"], "https://mcp.example.com/mcp");
        assert_eq!(pairs["scope"], "read write");
        assert_eq!(pairs["redirect_uri"], "http://127.0.0.1:41100/callback");
    }

    #[test]
    fn the_token_request_carries_the_verifier_and_resource() {
        let pairs = token_request_body(
            "code-1",
            RFC_VERIFIER,
            "client-abc",
            "http://127.0.0.1:41100/callback",
            "https://mcp.example.com/mcp",
            None,
        );
        let body = body_pairs(&pairs);
        assert_eq!(body["grant_type"], "authorization_code");
        assert_eq!(body["code"], "code-1");
        assert_eq!(body["code_verifier"], RFC_VERIFIER);
        assert_eq!(body["client_id"], "client-abc");
        assert_eq!(body["resource"], "https://mcp.example.com/mcp");
        assert!(!body.contains_key("client_secret"));

        let secret = token_request_body(
            "code-1",
            RFC_VERIFIER,
            "client-abc",
            "http://127.0.0.1:41100/callback",
            "https://mcp.example.com/mcp",
            Some("shh"),
        );
        assert_eq!(body_pairs(&secret)["client_secret"], "shh");
    }

    #[test]
    fn the_refresh_request_repeats_the_resource_binding() {
        let pairs = refresh_request_body(
            "refresh-1",
            "client-abc",
            "https://mcp.example.com/mcp",
            None,
        );
        let body = body_pairs(&pairs);
        assert_eq!(body["grant_type"], "refresh_token");
        assert_eq!(body["refresh_token"], "refresh-1");
        assert_eq!(body["resource"], "https://mcp.example.com/mcp");
        assert!(!body.contains_key("client_secret"));
    }

    #[test]
    fn a_token_response_needs_a_bearer_access_token() {
        let response = TokenResponse::parse(
            r#"{"access_token":"a","token_type":"Bearer","expires_in":3600,"scope":"read write"}"#,
        )
        .unwrap();
        assert_eq!(response.scopes(), vec!["read", "write"]);
        assert_eq!(expires_at_ms(1_000, response.expires_in), Some(3_601_000));
        assert!(TokenResponse::parse(r#"{"token_type":"Bearer"}"#).is_err());
        assert!(TokenResponse::parse(r#"{"access_token":"a","token_type":"mac"}"#).is_err());
        assert_eq!(expires_at_ms(1_000, None), None);
    }

    #[test]
    fn registration_metadata_is_public_and_bound_to_this_redirect() {
        let body = registration_body(
            "VibeGrid",
            "https://vibegrid.dev",
            "http://127.0.0.1:41100/callback",
        );
        assert_eq!(body["client_name"], "VibeGrid");
        assert_eq!(body["client_uri"], "https://vibegrid.dev");
        assert_eq!(
            body["redirect_uris"],
            serde_json::json!(["http://127.0.0.1:41100/callback"])
        );
        assert_eq!(
            body["grant_types"],
            serde_json::json!(["authorization_code", "refresh_token"])
        );
        assert_eq!(body["response_types"], serde_json::json!(["code"]));
        assert_eq!(body["token_endpoint_auth_method"], "none");
        assert!(body.get("client_secret").is_none());
    }

    #[test]
    fn a_registration_response_needs_a_client_id() {
        let parsed =
            ClientRegistration::parse(r#"{"client_id":"abc","client_secret":"s"}"#).unwrap();
        assert_eq!(parsed.client_id, "abc");
        assert_eq!(parsed.client_secret.as_deref(), Some("s"));
        assert_eq!(
            ClientRegistration::parse(r#"{"client_id":"abc"}"#)
                .unwrap()
                .client_secret,
            None
        );
        assert_eq!(
            ClientRegistration::parse(r#"{"client_secret":"s"}"#).unwrap_err(),
            "The sign-in server did not register the app."
        );
        assert!(ClientRegistration::parse("nope").is_err());
    }

    #[test]
    fn the_callback_checks_state_and_an_explicit_issuer() {
        assert_eq!(
            validate_callback("state-1", None, "state-1", "https://auth.example"),
            Ok(())
        );
        assert_eq!(
            validate_callback(
                "state-1",
                Some("https://auth.example/"),
                "state-1",
                "https://auth.example"
            ),
            Ok(())
        );
        assert_eq!(
            validate_callback("state-1", None, "state-2", "https://auth.example"),
            Err(CallbackError::StateMismatch)
        );
        assert_eq!(
            validate_callback(
                "state-1",
                Some("https://evil.example"),
                "state-1",
                "https://auth.example"
            ),
            Err(CallbackError::IssuerMismatch)
        );
        assert_eq!(CallbackError::StateMismatch.code(), "state-mismatch");
        assert_eq!(CallbackError::IssuerMismatch.code(), "issuer-mismatch");
    }

    #[test]
    fn constant_time_equality_compares_contents() {
        assert!(constant_time_eq(b"abcdef", b"abcdef"));
        assert!(!constant_time_eq(b"abcdef", b"abcdeg"));
        assert!(!constant_time_eq(b"abcdef", b"abcde"));
    }

    #[test]
    fn endpoint_normalization_is_shared_with_the_catalog() {
        // The metadata parser refuses public plaintext endpoints, which is the
        // same rule the connector URL goes through.
        assert!(normalize_url("http://auth.example/token").is_err());
    }
}
