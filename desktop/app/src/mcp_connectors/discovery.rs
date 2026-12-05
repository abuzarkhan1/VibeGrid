//! Connect-time discovery: probe a URL with an anonymous `initialize`, then
//! follow its 401 challenge through RFC 9728 (protected resource) and RFC 8414
//! (authorization server) documents to the endpoints the host needs before it
//! can open a sign-in.

use serde_json::{json, Value};
use url::Url;

use super::catalog::normalize_url;
use super::oauth::{self, AsMetadata};
use super::proxy::{
    exchange, header, HttpTransport, ProxyBody, ProxyError, ProxyMethod, ProxyRequest,
};
use super::rpc;

pub enum ProbeOutcome {
    /// The server answered a real MCP initialize without asking for a token.
    Open,
    /// The server wants a bearer token; the challenge names where to look.
    Oauth {
        resource_metadata_url: Option<String>,
        scope: Option<String>,
    },
    Unavailable(String),
}

fn initialize_request(url: &str, client_version: &str, display_name: &str) -> ProxyRequest {
    ProxyRequest {
        url: url.to_string(),
        method: ProxyMethod::Post,
        body: Some(json!({
            "jsonrpc": "2.0",
            "id": 0,
            "method": "initialize",
            "params": {
                "protocolVersion": rpc::PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": {"name": "VibeGrid", "version": client_version},
            },
        })),
        session_id: None,
        protocol_version: None,
        access_token: None,
        display_name: display_name.to_string(),
    }
}

/// Sends an anonymous `initialize` (id 0) and reads the server's answer. A
/// website, login page or broken JSON-RPC must not read as a working server.
pub fn probe(
    transport: &dyn HttpTransport,
    url: &str,
    client_version: &str,
    display_name: &str,
) -> ProbeOutcome {
    let result = match exchange(
        transport,
        &initialize_request(url, client_version, display_name),
    ) {
        Ok(result) => result,
        Err(error) => return ProbeOutcome::Unavailable(error.message(display_name)),
    };
    if result.status == 401 {
        let challenge = header(&result.headers, "www-authenticate").unwrap_or_default();
        return ProbeOutcome::Oauth {
            resource_metadata_url: oauth::resource_metadata_from_challenge(challenge),
            scope: authenticate_parameter(challenge, "scope").map(str::to_string),
        };
    }
    if (200..300).contains(&result.status) {
        if let Some(session_id) = &result.session_id {
            let mut close = initialize_request(url, client_version, display_name);
            close.method = ProxyMethod::Delete;
            close.body = None;
            close.session_id = Some(session_id.clone());
            let _ = exchange(transport, &close);
        }
        if is_initialize_answer(&result.body) {
            return ProbeOutcome::Open;
        }
        return ProbeOutcome::Unavailable(format!(
            "{display_name} did not return a valid MCP initialize response."
        ));
    }
    match result.status {
        403 => ProbeOutcome::Unavailable(format!("{display_name} refused the connection.")),
        404 | 405 => ProbeOutcome::Unavailable("No MCP server answered at this URL.".to_string()),
        status => ProbeOutcome::Unavailable(format!("{display_name} answered with HTTP {status}.")),
    }
}

fn authenticate_parameter<'a>(header: &'a str, name: &str) -> Option<&'a str> {
    let marker = format!("{name}=\"");
    let start = header.find(&marker)? + marker.len();
    let rest = &header[start..];
    let end = rest.find('"')?;
    (!rest[..end].is_empty()).then(|| &rest[..end])
}

fn is_initialize_answer(body: &ProxyBody) -> bool {
    let ProxyBody::Json(answer) = body else {
        return false;
    };
    answer.get("jsonrpc").and_then(Value::as_str) == Some("2.0")
        && answer.get("id") == Some(&json!(0))
        && answer.get("error").is_none()
        && answer.get("result").is_some_and(|result| {
            result
                .get("protocolVersion")
                .and_then(Value::as_str)
                .is_some()
                && result.get("capabilities").is_some_and(Value::is_object)
                && result.get("serverInfo").is_some_and(|info| {
                    info.get("name").and_then(Value::as_str).is_some()
                        && info.get("version").and_then(Value::as_str).is_some()
                })
        })
}

/// The RFC 9728 well-known URL: the suffix goes between origin and path.
pub fn well_known_protected_resource(url: &str) -> Result<String, String> {
    let mut parsed = Url::parse(url).map_err(|_| "The server address is invalid.".to_string())?;
    let path = parsed.path().trim_end_matches('/').to_string();
    parsed.set_path(&format!("/.well-known/oauth-protected-resource{path}"));
    parsed.set_query(None);
    parsed.set_fragment(None);
    Ok(parsed.to_string())
}

#[derive(Debug, Clone, PartialEq)]
pub struct SignInDiscovery {
    /// The canonical resource the token will be bound to (RFC 8707).
    pub resource: String,
    pub authorization: AsMetadata,
    pub scope: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Discovery {
    NoSignIn,
    SignIn(SignInDiscovery),
}

/// Probe, then walk the metadata documents. Errors are user-facing copy.
pub fn discover(
    transport: &dyn HttpTransport,
    url: &str,
    client_version: &str,
    display_name: &str,
) -> Result<Discovery, String> {
    let (resource_metadata_url, scope) = match probe(transport, url, client_version, display_name) {
        ProbeOutcome::Open => return Ok(Discovery::NoSignIn),
        ProbeOutcome::Unavailable(message) => return Err(message),
        ProbeOutcome::Oauth {
            resource_metadata_url,
            scope,
        } => (resource_metadata_url, scope),
    };
    let metadata_url = match resource_metadata_url {
        Some(url) => url,
        None => well_known_protected_resource(url)?,
    };
    let document = fetch_document(transport, &metadata_url, "The server's sign-in document")?;
    let protected = oauth::parse_protected_resource(&document)
        .map_err(|_| "The server's sign-in document could not be read.".to_string())?;
    let expected = normalize_url(url).map_err(|_| "The server address is invalid.".to_string())?;
    let named = normalize_url(&protected.resource)
        .map_err(|_| "The server's sign-in document names an invalid resource.".to_string())?;
    if named != expected {
        return Err("The server's sign-in document names a different resource.".into());
    }
    let issuer = protected
        .authorization_servers
        .first()
        .ok_or_else(|| "The server's sign-in document names no sign-in server.".to_string())?;
    let as_url = oauth::well_known_oauth(issuer)?;
    let document = fetch_document(transport, &as_url, "The sign-in server's metadata")?;
    let authorization = oauth::parse_as_metadata(&document, issuer)?;
    Ok(Discovery::SignIn(SignInDiscovery {
        resource: named,
        authorization,
        scope,
    }))
}

fn fetch_document(transport: &dyn HttpTransport, url: &str, what: &str) -> Result<String, String> {
    let request = ProxyRequest {
        url: url.to_string(),
        method: ProxyMethod::Get,
        body: None,
        session_id: None,
        protocol_version: None,
        access_token: None,
        display_name: String::new(),
    };
    let result = exchange(transport, &request).map_err(|error| match error {
        ProxyError::Timeout => "The sign-in server did not answer in time.".to_string(),
        _ => "VibeGrid could not reach the sign-in server.".to_string(),
    })?;
    if !(200..300).contains(&result.status) {
        return Err(format!("{what} could not be read."));
    }
    match result.body {
        ProxyBody::Json(value) => Ok(value.to_string()),
        ProxyBody::Text { value, .. } => Ok(value),
        ProxyBody::Empty => Err(format!("{what} could not be read.")),
    }
}

#[cfg(test)]
mod tests {
    use super::super::proxy::test_support::*;
    use super::super::proxy::OutgoingResponse;
    use super::super::rpc;
    use super::*;

    const MCP_URL: &str = "https://mcp.example.com/mcp";
    const RESOURCE_METADATA_URL: &str =
        "https://mcp.example.com/.well-known/oauth-protected-resource";

    fn initialize_answer() -> Vec<u8> {
        br#"{"jsonrpc":"2.0","id":0,"result":{"protocolVersion":"2025-06-18","capabilities":{},"serverInfo":{"name":"acme","version":"1.0"}}}"#.to_vec()
    }

    #[test]
    fn an_open_server_needs_no_sign_in() {
        let http = ScriptedHttp::new(|recorded| {
            if recorded.method == ProxyMethod::Delete {
                return Ok(empty_response(204));
            }
            Ok(bytes_response(
                200,
                &[
                    ("content-type", "application/json"),
                    ("mcp-session-id", "session-1"),
                ],
                initialize_answer(),
            ))
        });
        let outcome = probe(&http, MCP_URL, "1.0.0", "Acme");
        assert!(matches!(outcome, ProbeOutcome::Open));

        let calls = http.calls();
        assert_eq!(calls.len(), 2, "initialize then a best-effort DELETE");
        assert_eq!(calls[1].method, ProxyMethod::Delete);
        assert_eq!(calls[1].headers["mcp-session-id"], "session-1");
        let sent: Value = serde_json::from_str(&calls[0].body).unwrap();
        assert_eq!(sent["method"], "initialize");
        assert_eq!(sent["id"], 0);
        assert_eq!(sent["params"]["clientInfo"]["name"], "VibeGrid");
        assert_eq!(sent["params"]["protocolVersion"], rpc::PROTOCOL_VERSION);
        assert!(!calls[0].headers.contains_key("authorization"));
    }

    #[test]
    fn an_initialize_over_sse_is_accepted() {
        let http = ScriptedHttp::new(|_| {
            Ok(sse_response(
                b"data: {\"jsonrpc\":\"2.0\",\"id\":0,\"result\":{\"protocolVersion\":\"2025-06-18\",\"capabilities\":{},\"serverInfo\":{\"name\":\"acme\",\"version\":\"1\"}}}\n\n".to_vec(),
            ))
        });
        assert!(matches!(
            probe(&http, MCP_URL, "1.0.0", "Acme"),
            ProbeOutcome::Open
        ));
    }

    #[test]
    fn a_website_is_not_an_mcp_server() {
        let http = ScriptedHttp::new(|_| {
            Ok(bytes_response(
                200,
                &[("content-type", "application/json")],
                br#"{"hello":true}"#.to_vec(),
            ))
        });
        match probe(&http, MCP_URL, "1.0.0", "Acme") {
            ProbeOutcome::Unavailable(message) => assert_eq!(
                message,
                "Acme did not return a valid MCP initialize response."
            ),
            _ => panic!("a non-MCP answer must not read as open"),
        }
    }

    #[test]
    fn a_401_returns_the_challenge_details() {
        let http = ScriptedHttp::new(|_| {
            Ok(bytes_response(
                401,
                &[(
                    "www-authenticate",
                    r#"Bearer error="invalid_token", resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource", scope="read write""#,
                )],
                Vec::new(),
            ))
        });
        match probe(&http, MCP_URL, "1.0.0", "Acme") {
            ProbeOutcome::Oauth {
                resource_metadata_url,
                scope,
            } => {
                assert_eq!(
                    resource_metadata_url.as_deref(),
                    Some(RESOURCE_METADATA_URL)
                );
                assert_eq!(scope.as_deref(), Some("read write"));
            }
            _ => panic!("a 401 must read as an OAuth challenge"),
        }
    }

    #[test]
    fn http_error_statuses_read_as_unavailable() {
        let refused = ScriptedHttp::new(|_| Ok(empty_response(403)));
        match probe(&refused, MCP_URL, "1.0.0", "Acme") {
            ProbeOutcome::Unavailable(message) => {
                assert_eq!(message, "Acme refused the connection.")
            }
            _ => panic!("403 must be unavailable"),
        }
        let missing = ScriptedHttp::new(|_| Ok(empty_response(404)));
        match probe(&missing, MCP_URL, "1.0.0", "Acme") {
            ProbeOutcome::Unavailable(message) => {
                assert_eq!(message, "No MCP server answered at this URL.")
            }
            _ => panic!("404 must be unavailable"),
        }
        let broken = ScriptedHttp::new(|_| Ok(empty_response(500)));
        match probe(&broken, MCP_URL, "1.0.0", "Acme") {
            ProbeOutcome::Unavailable(message) => {
                assert_eq!(message, "Acme answered with HTTP 500.")
            }
            _ => panic!("500 must be unavailable"),
        }
    }

    #[test]
    fn a_transport_failure_reads_as_unreachable() {
        let http = ScriptedHttp::new(|_| Err(ProxyError::Timeout));
        match probe(&http, MCP_URL, "1.0.0", "Acme") {
            ProbeOutcome::Unavailable(message) => {
                assert_eq!(message, "Acme did not answer in time.")
            }
            _ => panic!("a timeout must be unavailable"),
        }
    }

    #[test]
    fn the_well_known_resource_url_keeps_the_path() {
        assert_eq!(
            well_known_protected_resource(MCP_URL).unwrap(),
            "https://mcp.example.com/.well-known/oauth-protected-resource/mcp"
        );
        assert_eq!(
            well_known_protected_resource("https://mcp.example.com").unwrap(),
            "https://mcp.example.com/.well-known/oauth-protected-resource"
        );
        assert!(well_known_protected_resource("not a url").is_err());
    }

    fn discovery_http(scope: &'static str) -> ScriptedHttp {
        ScriptedHttp::new(move |recorded| match recorded.url.as_str() {
            MCP_URL => {
                let challenge = format!(
                    r#"Bearer resource_metadata="{RESOURCE_METADATA_URL}", scope="{scope}""#
                );
                Ok(bytes_response(
                    401,
                    &[("www-authenticate", challenge.as_str())],
                    Vec::new(),
                ))
            }
            RESOURCE_METADATA_URL => Ok(json_response(
                200,
                json!({
                    "resource": "https://mcp.example.com/mcp",
                    "authorization_servers": ["https://auth.example.com"]
                }),
            )),
            "https://auth.example.com/.well-known/oauth-authorization-server" => Ok(json_response(
                200,
                json!({
                    "issuer": "https://auth.example.com",
                    "authorization_endpoint": "https://auth.example.com/authorize",
                    "token_endpoint": "https://auth.example.com/token",
                    "registration_endpoint": "https://auth.example.com/register"
                }),
            )),
            other => panic!("unexpected request to {other}"),
        })
    }

    #[test]
    fn discovery_follows_the_challenge_through_both_documents() {
        let http = discovery_http("read write");
        let discovery = discover(&http, MCP_URL, "1.0.0", "Acme").unwrap();
        let Discovery::SignIn(sign_in) = discovery else {
            panic!("an OAuth server must yield sign-in details");
        };
        assert_eq!(sign_in.resource, MCP_URL);
        assert_eq!(sign_in.scope.as_deref(), Some("read write"));
        assert_eq!(
            sign_in.authorization.authorization_endpoint,
            "https://auth.example.com/authorize"
        );
        assert_eq!(
            sign_in.authorization.token_endpoint,
            "https://auth.example.com/token"
        );
        assert_eq!(
            sign_in.authorization.registration_endpoint.as_deref(),
            Some("https://auth.example.com/register")
        );

        let urls: Vec<String> = http.calls().into_iter().map(|call| call.url).collect();
        assert_eq!(
            urls,
            vec![
                MCP_URL.to_string(),
                RESOURCE_METADATA_URL.to_string(),
                "https://auth.example.com/.well-known/oauth-authorization-server".to_string(),
            ]
        );
    }

    #[test]
    fn discovery_derives_the_well_known_resource_url_when_the_challenge_omits_it() {
        const DERIVED: &str = "https://mcp.example.com/.well-known/oauth-protected-resource/mcp";
        let http = ScriptedHttp::new(move |recorded| match recorded.url.as_str() {
            MCP_URL => Ok(empty_response(401)),
            DERIVED => Ok(json_response(
                200,
                json!({
                    "resource": "https://mcp.example.com/mcp",
                    "authorization_servers": ["https://auth.example.com"]
                }),
            )),
            "https://auth.example.com/.well-known/oauth-authorization-server" => Ok(json_response(
                200,
                json!({
                    "issuer": "https://auth.example.com",
                    "authorization_endpoint": "https://auth.example.com/authorize",
                    "token_endpoint": "https://auth.example.com/token"
                }),
            )),
            other => panic!("unexpected request to {other}"),
        });
        let discovery = discover(&http, MCP_URL, "1.0.0", "Acme").unwrap();
        let Discovery::SignIn(sign_in) = discovery else {
            panic!("expected sign-in details");
        };
        assert_eq!(sign_in.authorization.registration_endpoint, None);
        let urls: Vec<String> = http.calls().into_iter().map(|call| call.url).collect();
        assert_eq!(urls[1], DERIVED);
    }

    fn challenge_response() -> OutgoingResponse {
        let challenge = format!(r#"Bearer resource_metadata="{RESOURCE_METADATA_URL}""#);
        bytes_response(401, &[("www-authenticate", challenge.as_str())], Vec::new())
    }

    #[test]
    fn discovery_refuses_a_resource_that_is_not_this_connector() {
        let http = ScriptedHttp::new(|recorded| match recorded.url.as_str() {
            MCP_URL => Ok(challenge_response()),
            RESOURCE_METADATA_URL => Ok(json_response(
                200,
                json!({
                    "resource": "https://other.example/mcp",
                    "authorization_servers": ["https://auth.example.com"]
                }),
            )),
            other => panic!("unexpected request to {other}"),
        });
        assert_eq!(
            discover(&http, MCP_URL, "1.0.0", "Acme").unwrap_err(),
            "The server's sign-in document names a different resource."
        );
    }

    #[test]
    fn an_unreadable_sign_in_document_is_an_error() {
        let http = ScriptedHttp::new(|recorded| match recorded.url.as_str() {
            MCP_URL => Ok(challenge_response()),
            _ => Ok(empty_response(404)),
        });
        assert_eq!(
            discover(&http, MCP_URL, "1.0.0", "Acme").unwrap_err(),
            "The server's sign-in document could not be read."
        );
    }

    #[test]
    fn an_issuer_mismatch_is_an_error() {
        let http = ScriptedHttp::new(|recorded| match recorded.url.as_str() {
            MCP_URL => Ok(challenge_response()),
            RESOURCE_METADATA_URL => Ok(json_response(
                200,
                json!({
                    "resource": "https://mcp.example.com/mcp",
                    "authorization_servers": ["https://auth.example.com"]
                }),
            )),
            other => {
                assert!(other.contains("well-known"));
                Ok(json_response(
                    200,
                    json!({
                        "issuer": "https://evil.example",
                        "authorization_endpoint": "https://evil.example/authorize",
                        "token_endpoint": "https://evil.example/token"
                    }),
                ))
            }
        });
        assert_eq!(
            discover(&http, MCP_URL, "1.0.0", "Acme").unwrap_err(),
            "The sign-in server named a different issuer."
        );
    }

    #[test]
    fn an_unreachable_sign_in_server_is_an_error() {
        let http = ScriptedHttp::new(|recorded| match recorded.url.as_str() {
            MCP_URL => Ok(challenge_response()),
            RESOURCE_METADATA_URL => Err(ProxyError::Unreachable),
            other => panic!("unexpected request to {other}"),
        });
        assert_eq!(
            discover(&http, MCP_URL, "1.0.0", "Acme").unwrap_err(),
            "VibeGrid could not reach the sign-in server."
        );
    }

    #[test]
    fn discovery_stops_when_the_probe_is_unavailable() {
        let http = ScriptedHttp::new(|_| Ok(empty_response(404)));
        assert_eq!(
            discover(&http, MCP_URL, "1.0.0", "Acme").unwrap_err(),
            "No MCP server answered at this URL."
        );
        assert_eq!(http.calls().len(), 1);
    }

    #[test]
    fn discovery_reports_an_open_server() {
        let http = ScriptedHttp::new(|recorded| {
            if recorded.method == ProxyMethod::Delete {
                return Ok(empty_response(204));
            }
            Ok(bytes_response(
                200,
                &[("content-type", "application/json")],
                initialize_answer(),
            ))
        });
        assert_eq!(
            discover(&http, MCP_URL, "1.0.0", "Acme").unwrap(),
            Discovery::NoSignIn
        );
    }

    #[test]
    fn a_server_name_is_never_taken_from_the_document() {
        // The stored label comes from the catalog, not from `serverInfo.name`;
        // the exhaustive destructure pins that these are the only fields.
        let http = discovery_http("read");
        let Discovery::SignIn(sign_in) = discover(&http, MCP_URL, "1.0.0", "Acme").unwrap() else {
            panic!("expected sign-in details");
        };
        let SignInDiscovery {
            resource,
            authorization,
            scope,
        } = sign_in;
        assert_eq!(resource, MCP_URL);
        assert_eq!(scope.as_deref(), Some("read"));
        assert_eq!(authorization.issuer, "https://auth.example.com");
    }
}
