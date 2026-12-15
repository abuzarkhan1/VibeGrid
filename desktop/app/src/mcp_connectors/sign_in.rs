//! One-shot loopback OAuth: the system browser finishes the sign-in and this
//! module catches exactly one callback on `127.0.0.1`. The authorization code
//! is exchanged here; the caller only ever receives a token bundle destined
//! for the keyring.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::time::{Duration, Instant};

use crate::mcp_connectors::{
    discovery::SignInDiscovery,
    oauth::{self, AsMetadata, ClientRegistration, TokenResponse},
    proxy::{HttpTransport, OutgoingRequest, ProxyMethod},
    tokens::TokenBundle,
};

pub const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(5 * 60);
const TOKEN_MAX_BYTES: usize = 1024 * 1024;
const CLIENT_NAME: &str = "VibeGrid";
/// RFC 8252 native clients identify themselves with a loopback URI.
const CLIENT_URI: &str = "http://127.0.0.1";

const SUCCESS_PAGE: &str = "<!doctype html><meta charset=\"utf-8\"><title>VibeGrid</title><p>Signed in. You can close this tab and return to VibeGrid.</p>";
const FAILURE_PAGE: &str = "<!doctype html><meta charset=\"utf-8\"><title>VibeGrid</title><p>Sign-in did not complete. Return to VibeGrid and try again.</p>";

pub fn sign_in(
    transport: &dyn HttpTransport,
    discovery: &SignInDiscovery,
    display_name: &str,
    client_id: Option<&str>,
    open: &dyn Fn(&str) -> Result<(), String>,
) -> Result<TokenBundle, String> {
    sign_in_with_deadline(
        transport,
        discovery,
        display_name,
        client_id,
        open,
        SIGN_IN_TIMEOUT,
    )
}

pub fn sign_in_with_deadline(
    transport: &dyn HttpTransport,
    discovery: &SignInDiscovery,
    display_name: &str,
    client_id: Option<&str>,
    open: &dyn Fn(&str) -> Result<(), String>,
    deadline: Duration,
) -> Result<TokenBundle, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|_| "VibeGrid could not open the sign-in listener.".to_string())?;
    listener
        .set_nonblocking(true)
        .map_err(|_| "VibeGrid could not open the sign-in listener.".to_string())?;
    let port = listener
        .local_addr()
        .map_err(|_| "VibeGrid could not open the sign-in listener.".to_string())?
        .port();
    let redirect_uri = format!("http://127.0.0.1:{port}/callback");

    let registration = match client_id {
        Some(id) => ClientRegistration {
            client_id: id.to_string(),
            client_secret: None,
        },
        None => register_client(transport, &discovery.authorization, &redirect_uri)?,
    };
    let (verifier, challenge) = oauth::pkce_pair();
    let state = oauth::state_token();
    let authorize = oauth::authorize_url(&oauth::AuthorizeParams {
        authorization_endpoint: &discovery.authorization.authorization_endpoint,
        client_id: &registration.client_id,
        redirect_uri: &redirect_uri,
        state: &state,
        challenge: &challenge,
        resource: &discovery.resource,
        scope: discovery.scope.as_deref(),
    });
    open(&authorize)?;

    let code = wait_for_code(
        &listener,
        &state,
        &discovery.authorization.issuer,
        deadline,
        display_name,
    )?;
    exchange_code(
        transport,
        discovery,
        &registration,
        &code,
        &verifier,
        &redirect_uri,
        display_name,
    )
}

fn register_client(
    transport: &dyn HttpTransport,
    authorization: &AsMetadata,
    redirect_uri: &str,
) -> Result<ClientRegistration, String> {
    let endpoint = authorization.registration_endpoint.as_deref().ok_or(
        "This server does not register apps automatically. Enter your app's client ID to continue."
            .to_string(),
    )?;
    let body = oauth::registration_body(CLIENT_NAME, CLIENT_URI, redirect_uri);
    let response = transport
        .send(OutgoingRequest {
            url: endpoint.to_string(),
            method: ProxyMethod::Post,
            headers: vec![
                ("content-type".to_string(), "application/json".to_string()),
                ("accept".to_string(), "application/json".to_string()),
            ],
            body: Some(body.to_string().into_bytes()),
        })
        .map_err(|_| "The sign-in server could not be reached.".to_string())?;
    if !(200..300).contains(&response.status) {
        return Err("The sign-in server did not register the app.".to_string());
    }
    let mut bytes = Vec::new();
    response
        .reader
        .take(TOKEN_MAX_BYTES as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| "The sign-in server did not register the app.".to_string())?;
    ClientRegistration::parse(&String::from_utf8_lossy(&bytes))
}

fn wait_for_code(
    listener: &TcpListener,
    expected_state: &str,
    issuer: &str,
    deadline: Duration,
    display_name: &str,
) -> Result<String, String> {
    let started = Instant::now();
    loop {
        if started.elapsed() > deadline {
            return Err("The sign-in timed out. Try connecting again.".to_string());
        }
        match listener.accept() {
            Ok((stream, _)) => {
                let _ = stream.set_nonblocking(false);
                let Some((_method, target, _body)) = read_request(&stream) else {
                    continue;
                };
                let Some(query) = callback_query(&target) else {
                    respond(&stream, 404, "Not found");
                    continue;
                };
                // Only a request that proves it is our reply may end the wait;
                // otherwise any local process could abort the sign-in.
                let Some(state) = query.get("state") else {
                    respond(&stream, 400, FAILURE_PAGE);
                    continue;
                };
                if !oauth::constant_time_eq(state.as_bytes(), expected_state.as_bytes()) {
                    respond(&stream, 400, FAILURE_PAGE);
                    continue;
                }
                if let Some(iss) = query.get("iss") {
                    if let Err(error) =
                        oauth::validate_callback(state, Some(iss), expected_state, issuer)
                    {
                        respond(&stream, 400, FAILURE_PAGE);
                        return Err(match error {
                            oauth::CallbackError::IssuerMismatch => {
                                "The sign-in came from a different authorization server."
                                    .to_string()
                            }
                            oauth::CallbackError::StateMismatch => {
                                "The sign-in could not be verified. Try connecting again."
                                    .to_string()
                            }
                        });
                    }
                }
                if query.contains_key("error") {
                    respond(&stream, 400, FAILURE_PAGE);
                    return Err(format!("{display_name} refused the sign-in."));
                }
                let Some(code) = query.get("code") else {
                    respond(&stream, 400, FAILURE_PAGE);
                    return Err(
                        "The sign-in reply was incomplete. Try connecting again.".to_string()
                    );
                };
                respond(&stream, 200, SUCCESS_PAGE);
                return Ok(code.clone());
            }
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(_) => {
                return Err("VibeGrid could not keep the sign-in listener open.".to_string());
            }
        }
    }
}

fn exchange_code(
    transport: &dyn HttpTransport,
    discovery: &SignInDiscovery,
    registration: &ClientRegistration,
    code: &str,
    verifier: &str,
    redirect_uri: &str,
    display_name: &str,
) -> Result<TokenBundle, String> {
    let authorization = &discovery.authorization;
    let form = oauth::token_request_body(
        code,
        verifier,
        &registration.client_id,
        redirect_uri,
        &discovery.resource,
        registration.client_secret.as_deref(),
    );
    let form = url::form_urlencoded::Serializer::new(String::new())
        .extend_pairs(form)
        .finish();
    let response = transport
        .send(OutgoingRequest {
            url: authorization.token_endpoint.clone(),
            method: ProxyMethod::Post,
            headers: vec![
                (
                    "content-type".to_string(),
                    "application/x-www-form-urlencoded".to_string(),
                ),
                ("accept".to_string(), "application/json".to_string()),
            ],
            body: Some(form.into_bytes()),
        })
        .map_err(|error| error.message(display_name))?;
    if !(200..300).contains(&response.status) {
        return Err(format!("{display_name} did not accept the sign-in."));
    }
    let mut bytes = Vec::new();
    response
        .reader
        .take(TOKEN_MAX_BYTES as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| format!("{display_name} did not return a usable token."))?;
    let token = TokenResponse::parse(&String::from_utf8_lossy(&bytes))
        .map_err(|_| format!("{display_name} did not return a usable token."))?;
    let scopes = token.scopes();
    Ok(TokenBundle {
        access_token: token.access_token,
        refresh_token: token.refresh_token,
        token_endpoint: authorization.token_endpoint.clone(),
        client_id: registration.client_id.clone(),
        client_secret: registration.client_secret.clone(),
        resource: discovery.resource.clone(),
        scopes: if scopes.is_empty() {
            discovery
                .scope
                .as_deref()
                .unwrap_or_default()
                .split_whitespace()
                .map(str::to_string)
                .collect()
        } else {
            scopes
        },
        issuer: Some(authorization.issuer.clone()),
        revocation_endpoint: authorization.revocation_endpoint.clone(),
        expires_at_ms: oauth::expires_at_ms(crate::mcp_connectors::now_ms(), token.expires_in),
    })
}

/// `GET /callback?code=…&state=…` -> the query pairs; every other path is
/// something else the browser asked for and must not end the wait.
fn callback_query(target: &str) -> Option<HashMap<String, String>> {
    let query = target.strip_prefix("/callback?")?;
    Some(
        url::form_urlencoded::parse(query.as_bytes())
            .into_owned()
            .collect(),
    )
}

fn read_request(stream: &TcpStream) -> Option<(String, String, String)> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let mut reader = BufReader::new(stream.try_clone().ok()?);
    let mut line = String::new();
    if reader.read_line(&mut line).ok()? == 0 {
        return None;
    }
    let mut parts = line.split_whitespace();
    let method = parts.next()?.to_string();
    let target = parts.next()?.to_string();
    let mut content_length = 0usize;
    loop {
        let mut header = String::new();
        if reader.read_line(&mut header).ok()? == 0 {
            break;
        }
        let trimmed = header.trim_end();
        if trimmed.is_empty() {
            break;
        }
        if let Some((name, value)) = trimmed.split_once(':') {
            if name.trim().eq_ignore_ascii_case("content-length") {
                content_length = value.trim().parse().ok()?;
            }
        }
    }
    let mut body = vec![0u8; content_length.min(64 * 1024)];
    if content_length > 0 {
        reader.read_exact(&mut body).ok()?;
    }
    Some((method, target, String::from_utf8_lossy(&body).into_owned()))
}

fn respond(stream: &TcpStream, status: u16, body: &str) {
    let reason = match status {
        200 => "OK",
        400 => "Bad Request",
        404 => "Not Found",
        _ => "Error",
    };
    let head = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let mut stream = stream;
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(body.as_bytes());
    let _ = stream.flush();
}

#[cfg(test)]
mod tests {
    use std::io::BufRead;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};
    use std::thread::JoinHandle;

    use crate::mcp_connectors::proxy::{self as proxy_api, ProxyError};
    use serde_json::json;

    use super::*;

    struct FakeAuthServer {
        base: String,
        requests: Arc<Mutex<Vec<(String, String)>>>,
        stop: Arc<AtomicBool>,
        handle: Option<JoinHandle<()>>,
    }

    impl FakeAuthServer {
        fn start() -> Self {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            listener.set_nonblocking(true).unwrap();
            let base = format!("http://{}", listener.local_addr().unwrap());
            let requests = Arc::new(Mutex::new(Vec::new()));
            let stop = Arc::new(AtomicBool::new(false));
            let serve_requests = requests.clone();
            let serving = stop.clone();
            let handle = std::thread::spawn(move || {
                while !serving.load(Ordering::SeqCst) {
                    match listener.accept() {
                        Ok((mut stream, _)) => {
                            let requests = serve_requests.clone();
                            // Handle each connection independently so a slow
                            // client cannot stall the callback or token calls.
                            std::thread::spawn(move || {
                                let _ = stream.set_nonblocking(false);
                                let Some((target, body)) = read_simple(&stream) else {
                                    return;
                                };
                                requests.lock().unwrap().push((target.clone(), body));
                                let (status, payload) = match target.as_str() {
                                    "/register" => (
                                        201,
                                        json!({"client_id": "client-abc", "client_secret": "secret-xyz"})
                                            .to_string(),
                                    ),
                                    "/token" => (
                                        200,
                                        json!({"access_token": "at-1", "refresh_token": "rt-1",
                                               "token_type": "Bearer", "expires_in": 3600,
                                               "scope": "read write"})
                                        .to_string(),
                                    ),
                                    _ => (404, "{}".to_string()),
                                };
                                respond_json(&mut stream, status, &payload);
                            });
                        }
                        Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                            std::thread::sleep(Duration::from_millis(5));
                        }
                        Err(_) => break,
                    }
                }
            });
            Self {
                base,
                requests,
                stop,
                handle: Some(handle),
            }
        }

        fn discovery(&self, registration: bool) -> SignInDiscovery {
            SignInDiscovery {
                resource: "https://mcp.example/mcp".to_string(),
                authorization: AsMetadata {
                    issuer: self.base.clone(),
                    authorization_endpoint: format!("{}/authorize", self.base),
                    token_endpoint: format!("{}/token", self.base),
                    registration_endpoint: registration.then(|| format!("{}/register", self.base)),
                    revocation_endpoint: Some(format!("{}/revoke", self.base)),
                },
                scope: Some("read".to_string()),
            }
        }

        fn requests(&self) -> Vec<(String, String)> {
            self.requests.lock().unwrap().clone()
        }
    }

    impl Drop for FakeAuthServer {
        fn drop(&mut self) {
            self.stop.store(true, Ordering::SeqCst);
            if let Some(handle) = self.handle.take() {
                let _ = handle.join();
            }
        }
    }

    fn read_simple(stream: &TcpStream) -> Option<(String, String)> {
        let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
        let mut reader = BufReader::new(stream.try_clone().ok()?);
        let mut line = String::new();
        if reader.read_line(&mut line).ok()? == 0 {
            return None;
        }
        let target = line.split_whitespace().nth(1)?.to_string();
        let mut content_length = 0usize;
        loop {
            let mut header = String::new();
            if reader.read_line(&mut header).ok()? == 0 {
                break;
            }
            let trimmed = header.trim_end();
            if trimmed.is_empty() {
                break;
            }
            if let Some((name, value)) = trimmed.split_once(':') {
                if name.trim().eq_ignore_ascii_case("content-length") {
                    content_length = value.trim().parse().ok()?;
                }
            }
        }
        let mut body = vec![0u8; content_length.min(64 * 1024)];
        if content_length > 0 {
            reader.read_exact(&mut body).ok()?;
        }
        Some((target, String::from_utf8_lossy(&body).into_owned()))
    }

    fn respond_json(stream: &mut TcpStream, status: u16, payload: &str) {
        let head = format!(
            "HTTP/1.1 {status} OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            payload.len()
        );
        let _ = stream.write_all(head.as_bytes());
        let _ = stream.write_all(payload.as_bytes());
        let _ = stream.flush();
    }

    /// Follows the authorize URL the way a browser would: GET the redirect
    /// with a chosen query. Runs on its own thread so the accept loop is
    /// already waiting when the callback lands.
    fn browser_follow(extra: &'static str) -> impl Fn(&str) -> Result<(), String> {
        move |authorize: &str| {
            let parsed = url::Url::parse(authorize).unwrap();
            let mut redirect = parsed
                .query_pairs()
                .find(|(key, _)| key == "redirect_uri")
                .map(|(_, value)| value.into_owned())
                .ok_or("the authorize URL has no redirect_uri")?;
            let state = parsed
                .query_pairs()
                .find(|(key, _)| key == "state")
                .map(|(_, value)| value.into_owned())
                .ok_or("the authorize URL has no state")?;
            assert_eq!(
                parsed
                    .query_pairs()
                    .find(|(key, _)| key == "code_challenge_method")
                    .map(|(_, value)| value.into_owned())
                    .as_deref(),
                Some("S256")
            );
            let separator = if redirect.contains('?') { '&' } else { '?' };
            redirect.push(separator);
            redirect.push_str(&format!("state={state}"));
            redirect.push_str(extra);
            std::thread::spawn(move || {
                let _ = ureq::get(&redirect).timeout(Duration::from_secs(5)).call();
            });
            Ok(())
        }
    }

    #[test]
    fn a_full_sign_in_returns_a_keyring_ready_bundle() {
        let server = FakeAuthServer::start();
        let discovery = server.discovery(true);
        let transport = proxy_api::UreqTransport::with_timeout(Duration::from_secs(15));

        let bundle = sign_in_with_deadline(
            &transport,
            &discovery,
            "Acme",
            None,
            &browser_follow("&code=the-code"),
            Duration::from_secs(30),
        )
        .unwrap();

        assert_eq!(bundle.access_token, "at-1");
        assert_eq!(bundle.refresh_token.as_deref(), Some("rt-1"));
        assert_eq!(bundle.client_id, "client-abc");
        assert_eq!(bundle.client_secret.as_deref(), Some("secret-xyz"));
        assert_eq!(bundle.resource, "https://mcp.example/mcp");
        assert_eq!(bundle.issuer.as_deref(), Some(server.base.as_str()));
        assert_eq!(bundle.token_endpoint, format!("{}/token", server.base));
        assert_eq!(
            bundle.revocation_endpoint,
            Some(format!("{}/revoke", server.base))
        );
        assert_eq!(bundle.scopes, vec!["read", "write"]);
        assert!(bundle.expires_at_ms.is_some());

        let requests = server.requests();
        let register = requests
            .iter()
            .find(|(path, _)| path == "/register")
            .unwrap();
        assert!(register
            .1
            .contains("\"token_endpoint_auth_method\":\"none\""));
        assert!(register.1.contains("http://127.0.0.1:"));
        let token = requests.iter().find(|(path, _)| path == "/token").unwrap();
        assert!(token.1.contains("grant_type=authorization_code"));
        assert!(token.1.contains("code=the-code"));
        assert!(token.1.contains("code_verifier="));
        assert!(token.1.contains("resource=https%3A%2F%2Fmcp.example%2Fmcp"));
        assert!(token.1.contains("client_secret=secret-xyz"));
    }

    #[test]
    fn a_client_id_override_skips_registration() {
        let server = FakeAuthServer::start();
        let discovery = server.discovery(false);
        let transport = proxy_api::UreqTransport::with_timeout(Duration::from_secs(5));

        let bundle = sign_in_with_deadline(
            &transport,
            &discovery,
            "Acme",
            Some("bring-your-own"),
            &browser_follow("&code=the-code"),
            Duration::from_secs(10),
        )
        .unwrap();

        assert_eq!(bundle.client_id, "bring-your-own");
        assert_eq!(bundle.client_secret, None);
        let requests = server.requests();
        assert!(!requests.iter().any(|(path, _)| path == "/register"));
        let token = requests.iter().find(|(path, _)| path == "/token").unwrap();
        assert!(token.1.contains("client_id=bring-your-own"));
    }

    #[test]
    fn a_forged_state_callback_is_ignored_and_the_wait_times_out() {
        let server = FakeAuthServer::start();
        let discovery = server.discovery(false);
        let transport = proxy_api::UreqTransport::with_timeout(Duration::from_secs(5));

        let error = sign_in_with_deadline(
            &transport,
            &discovery,
            "Acme",
            Some("client-1"),
            &|authorize: &str| {
                let parsed = url::Url::parse(authorize).unwrap();
                let redirect = parsed
                    .query_pairs()
                    .find(|(key, _)| key == "redirect_uri")
                    .map(|(_, value)| value.into_owned())
                    .unwrap();
                let redirect = format!("{redirect}?state=forged&code=the-code");
                std::thread::spawn(move || {
                    let _ = ureq::get(&redirect).timeout(Duration::from_secs(5)).call();
                });
                Ok(())
            },
            Duration::from_millis(300),
        )
        .unwrap_err();

        assert_eq!(error, "The sign-in timed out. Try connecting again.");
        let requests = server.requests();
        assert!(!requests.iter().any(|(path, _)| path == "/token"));
    }

    #[test]
    fn an_error_callback_without_our_state_does_not_end_the_wait() {
        let server = FakeAuthServer::start();
        let discovery = server.discovery(false);
        let transport = proxy_api::UreqTransport::with_timeout(Duration::from_secs(5));

        let bundle = sign_in_with_deadline(
            &transport,
            &discovery,
            "Acme",
            Some("client-1"),
            &|authorize: &str| {
                let parsed = url::Url::parse(authorize).unwrap();
                let redirect = parsed
                    .query_pairs()
                    .find(|(key, _)| key == "redirect_uri")
                    .map(|(_, value)| value.into_owned())
                    .unwrap();
                let state = parsed
                    .query_pairs()
                    .find(|(key, _)| key == "state")
                    .map(|(_, value)| value.into_owned())
                    .unwrap();
                std::thread::spawn(move || {
                    let forged = format!("{redirect}?state=forged&error=access_denied");
                    let _ = ureq::get(&forged).timeout(Duration::from_secs(5)).call();
                    let real = format!("{redirect}?state={state}&code=the-code");
                    let _ = ureq::get(&real).timeout(Duration::from_secs(5)).call();
                });
                Ok(())
            },
            Duration::from_secs(10),
        )
        .unwrap();

        assert_eq!(bundle.access_token, "at-1");
    }

    #[test]
    fn an_error_callback_ends_the_wait_with_copy() {
        let server = FakeAuthServer::start();
        let discovery = server.discovery(false);
        let transport = proxy_api::UreqTransport::with_timeout(Duration::from_secs(5));

        let error = sign_in_with_deadline(
            &transport,
            &discovery,
            "Acme",
            Some("client-1"),
            &browser_follow("&error=access_denied"),
            Duration::from_secs(10),
        )
        .unwrap_err();

        assert_eq!(error, "Acme refused the sign-in.");
    }

    #[test]
    fn a_server_without_registration_needs_a_client_id() {
        let server = FakeAuthServer::start();
        let discovery = server.discovery(false);
        let transport = proxy_api::UreqTransport::with_timeout(Duration::from_secs(5));
        let opened = Arc::new(AtomicBool::new(false));
        let visited = opened.clone();

        let error = sign_in_with_deadline(
            &transport,
            &discovery,
            "Acme",
            None,
            &move |_url: &str| {
                visited.store(true, Ordering::SeqCst);
                Ok(())
            },
            Duration::from_secs(1),
        )
        .unwrap_err();

        assert!(error.contains("Enter your app's client ID"));
        assert!(!opened.load(Ordering::SeqCst), "the browser must not open");
    }

    #[test]
    fn a_quiet_callback_window_times_out() {
        let server = FakeAuthServer::start();
        let discovery = server.discovery(false);
        let transport = proxy_api::UreqTransport::with_timeout(Duration::from_secs(5));

        let error = sign_in_with_deadline(
            &transport,
            &discovery,
            "Acme",
            Some("client-1"),
            &|_url: &str| Ok(()),
            Duration::from_millis(200),
        )
        .unwrap_err();

        assert_eq!(error, "The sign-in timed out. Try connecting again.");
    }

    #[test]
    fn unrelated_requests_do_not_end_the_wait() {
        let server = FakeAuthServer::start();
        let discovery = server.discovery(false);
        let transport = proxy_api::UreqTransport::with_timeout(Duration::from_secs(5));

        let bundle = sign_in_with_deadline(
            &transport,
            &discovery,
            "Acme",
            Some("client-1"),
            &|authorize: &str| {
                let parsed = url::Url::parse(authorize).unwrap();
                let redirect = parsed
                    .query_pairs()
                    .find(|(key, _)| key == "redirect_uri")
                    .map(|(_, value)| value.into_owned())
                    .unwrap();
                let state = parsed
                    .query_pairs()
                    .find(|(key, _)| key == "state")
                    .map(|(_, value)| value.into_owned())
                    .unwrap();
                std::thread::spawn(move || {
                    let base = redirect.trim_end_matches("/callback").to_string();
                    let _ = ureq::get(&format!("{base}/favicon.ico"))
                        .timeout(Duration::from_secs(5))
                        .call();
                    let _ = ureq::get(&format!("{redirect}?state={state}&code=the-code"))
                        .timeout(Duration::from_secs(5))
                        .call();
                });
                Ok(())
            },
            Duration::from_secs(10),
        )
        .unwrap();

        assert_eq!(bundle.access_token, "at-1");
    }

    #[test]
    fn an_unreachable_token_endpoint_reads_as_a_transport_failure() {
        let discovery = SignInDiscovery {
            resource: "https://mcp.example/mcp".to_string(),
            authorization: AsMetadata {
                issuer: "http://127.0.0.1:1".to_string(),
                authorization_endpoint: "http://127.0.0.1:1/authorize".to_string(),
                token_endpoint: "http://127.0.0.1:1/token".to_string(),
                registration_endpoint: None,
                revocation_endpoint: None,
            },
            scope: None,
        };
        let transport = proxy_api::UreqTransport::with_timeout(Duration::from_secs(2));

        let error = sign_in_with_deadline(
            &transport,
            &discovery,
            "Acme",
            Some("client-1"),
            &browser_follow("&code=the-code"),
            Duration::from_secs(10),
        )
        .unwrap_err();

        assert_eq!(error, ProxyError::Unreachable.message("Acme"));
    }
}
