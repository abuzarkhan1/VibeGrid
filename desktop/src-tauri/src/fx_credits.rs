//! fx reads its Vercel AI Gateway credits from the official REST endpoint.
//! The gateway key is resolved in the host process and never reaches the
//! webview.

use serde::Serialize;
use serde_json::Value;
use std::io::Read;
use std::time::Duration;

const CREDITS_URL: &str = "https://ai-gateway.vercel.sh/v1/credits";
const MAX_BYTES: u64 = 1024 * 1024;
const HTTP_TIMEOUT: Duration = Duration::from_secs(10);
const KEY_NAMES: [&str; 3] = [
    "AI_GATEWAY_API_KEY",
    "FX_AI_GATEWAY_API_KEY",
    "VERCEL_OIDC_TOKEN",
];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FxCreditsResult {
    pub status: String,
    pub balance_usd: Option<f64>,
    pub total_used_usd: Option<f64>,
    pub error: Option<String>,
}

#[tauri::command]
pub async fn fetch_fx_credits() -> FxCreditsResult {
    tauri::async_runtime::spawn_blocking(fetch_fx_credits_sync)
        .await
        .unwrap_or_else(|_| error("Could not read fx credits. Try refreshing."))
}

fn fetch_fx_credits_sync() -> FxCreditsResult {
    let Some(key) = gateway_key() else {
        return unavailable(
            "No Vercel AI Gateway key found. Set AI_GATEWAY_API_KEY or sign in through fx.",
        );
    };
    request_credits(&key, CREDITS_URL)
}

fn gateway_key() -> Option<String> {
    gateway_key_from(
        |name| std::env::var(name).ok(),
        crate::harness::login_shell_env,
    )
}

fn gateway_key_from(
    process: impl Fn(&str) -> Option<String>,
    shell: impl Fn(&str) -> Option<String>,
) -> Option<String> {
    let clean = |value: String| {
        let value = value.trim().to_string();
        valid_header(&value).then_some(value)
    };
    for name in KEY_NAMES {
        if let Some(value) = process(name).and_then(&clean) {
            return Some(value);
        }
    }
    for name in KEY_NAMES {
        if let Some(value) = shell(name).and_then(&clean) {
            return Some(value);
        }
    }
    None
}

fn valid_header(value: &str) -> bool {
    !value.trim().is_empty() && value.bytes().all(|c| (0x21..=0x7e).contains(&c))
}

fn request_credits(key: &str, url: &str) -> FxCreditsResult {
    let agent = ureq::AgentBuilder::new()
        .timeout(HTTP_TIMEOUT)
        .redirects(0)
        .build();
    let response = match agent
        .get(url)
        .set("Authorization", &format!("Bearer {key}"))
        .set("User-Agent", "vibegrid")
        .call()
    {
        Ok(response) if response.status() == 200 => response,
        Err(ureq::Error::Status(401, _)) | Err(ureq::Error::Status(403, _)) => {
            return unavailable("The Vercel AI Gateway key is not authorized for credits.");
        }
        _ => return error("Could not fetch fx credits. Try refreshing."),
    };
    let mut body = String::new();
    if response
        .into_reader()
        .take(MAX_BYTES + 1)
        .read_to_string(&mut body)
        .is_err()
        || body.len() as u64 > MAX_BYTES
    {
        return error("fx credits response was too large or unreadable.");
    }
    match parse_credits(&body) {
        Some((balance, used)) => FxCreditsResult {
            status: "ok".into(),
            balance_usd: Some(balance),
            total_used_usd: Some(used),
            error: None,
        },
        None => error("fx credits response was unexpected. Try refreshing."),
    }
}

fn parse_credits(body: &str) -> Option<(f64, f64)> {
    let value: Value = serde_json::from_str(body).ok()?;
    Some((
        usd_amount(&value["balance"])?,
        usd_amount(&value["total_used"])?,
    ))
}

fn usd_amount(value: &Value) -> Option<f64> {
    let amount = match value {
        Value::Number(number) => number.as_f64()?,
        Value::String(text) => text.trim().parse::<f64>().ok()?,
        _ => return None,
    };
    (amount.is_finite() && amount >= 0.0).then_some(amount)
}

fn unavailable(message: &str) -> FxCreditsResult {
    FxCreditsResult {
        status: "unavailable".into(),
        balance_usd: None,
        total_used_usd: None,
        error: Some(message.into()),
    }
}

fn error(message: &str) -> FxCreditsResult {
    FxCreditsResult {
        status: "error".into(),
        balance_usd: None,
        total_used_usd: None,
        error: Some(message.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_decimal_strings_from_the_official_payload() {
        assert_eq!(
            parse_credits(r#"{"balance":"95.50","total_used":"4.50"}"#),
            Some((95.5, 4.5))
        );
        assert_eq!(
            parse_credits(r#"{"balance":0,"total_used":0}"#),
            Some((0.0, 0.0))
        );
    }

    #[test]
    fn rejects_malformed_or_negative_balances() {
        for body in [
            "{}",
            "not JSON",
            r#"{"balance":"95.50"}"#,
            r#"{"balance":"-1","total_used":"4.50"}"#,
            r#"{"balance":"NaN","total_used":"4.50"}"#,
            r#"{"balance":"95.50","total_used":null}"#,
        ] {
            assert_eq!(parse_credits(body), None, "{body}");
        }
    }

    #[test]
    fn process_keys_win_over_the_login_shell() {
        let process = |name: &str| match name {
            "FX_AI_GATEWAY_API_KEY" => Some("process-key".into()),
            _ => None,
        };
        let shell = |name: &str| match name {
            "AI_GATEWAY_API_KEY" => Some("shell-key".into()),
            _ => None,
        };
        assert_eq!(
            gateway_key_from(process, shell).as_deref(),
            Some("process-key")
        );
    }

    #[test]
    fn login_shell_fills_missing_process_keys_and_blank_keys_are_skipped() {
        let process = |name: &str| match name {
            "AI_GATEWAY_API_KEY" => Some("   ".into()),
            _ => None,
        };
        let shell = |name: &str| match name {
            "VERCEL_OIDC_TOKEN" => Some("oidc-token".into()),
            _ => None,
        };
        assert_eq!(
            gateway_key_from(process, shell).as_deref(),
            Some("oidc-token")
        );
        assert_eq!(
            gateway_key_from(|_| None, |_| None),
            None,
            "no key means unavailable, not an empty request"
        );
    }

    fn serve(status: &str, body: String) -> (String, std::thread::JoinHandle<String>) {
        use std::io::{BufRead, BufReader, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/v1/credits", listener.local_addr().unwrap());
        let response = format!(
            "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        let worker = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(2)))
                .unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut request = String::new();
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                if line == "\r\n" || line.is_empty() {
                    break;
                }
                request.push_str(&line);
            }
            let _ = stream.write_all(response.as_bytes());
            request
        });
        (url, worker)
    }

    #[test]
    fn sends_the_bearer_key_and_parses_credits() {
        let (url, worker) = serve(
            "200 OK",
            r#"{"balance":"95.50","total_used":"4.50"}"#.into(),
        );
        let result = request_credits("synthetic-gateway-key", &url);
        assert_eq!(result.status, "ok");
        assert_eq!(result.balance_usd, Some(95.5));
        assert_eq!(result.total_used_usd, Some(4.5));
        let request = worker.join().unwrap().to_lowercase();
        assert!(request.contains("authorization: bearer synthetic-gateway-key\r\n"));
        assert!(
            !serde_json::to_string(&result)
                .unwrap()
                .contains("synthetic-gateway-key")
        );
    }

    #[test]
    fn unauthorized_is_unavailable_and_server_errors_stay_errors() {
        let (url, worker) = serve("401 Unauthorized", "private upstream detail".into());
        let result = request_credits("synthetic", &url);
        assert_eq!(result.status, "unavailable");
        assert!(
            !serde_json::to_string(&result)
                .unwrap()
                .contains("private upstream detail")
        );
        worker.join().unwrap();

        let (url, worker) = serve(
            "500 Internal Server Error",
            "private upstream detail".into(),
        );
        let result = request_credits("synthetic", &url);
        assert_eq!(result.status, "error");
        assert!(
            !serde_json::to_string(&result)
                .unwrap()
                .contains("private upstream detail")
        );
        worker.join().unwrap();
    }

    #[test]
    fn redirects_never_forward_the_gateway_key() {
        let target = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        target.set_nonblocking(true).unwrap();
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/v1/credits", listener.local_addr().unwrap());
        let location = format!(
            "Location: http://{}/steal\r\n",
            target.local_addr().unwrap()
        );
        let response = format!(
            "HTTP/1.1 302 Found\r\n{location}Content-Length: 0\r\nConnection: close\r\n\r\n"
        );
        let worker = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buffer = [0_u8; 1024];
            use std::io::Read;
            let _ = stream.read(&mut buffer);
            use std::io::Write;
            let _ = stream.write_all(response.as_bytes());
        });
        let result = request_credits("synthetic", &url);
        assert_eq!(result.status, "error");
        worker.join().unwrap();
        assert_eq!(
            target.accept().unwrap_err().kind(),
            std::io::ErrorKind::WouldBlock
        );
    }

    #[test]
    fn oversized_responses_are_rejected() {
        let (url, worker) = serve("200 OK", " ".repeat(MAX_BYTES as usize + 1));
        let result = request_credits("synthetic", &url);
        assert_eq!(result.status, "error");
        worker.join().unwrap();
    }
}
