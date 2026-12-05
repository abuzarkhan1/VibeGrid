//! Cloudflare tunnel pairing for hosts published at a public hostname. The
//! handshake carries a single-use code and returns the device credential the
//! host issues; this desktop never sends one.
use serde_json::{json, Value};
use std::io::Read;
use std::time::Duration;

const MAX_HOSTNAME: usize = 253;
const MAX_RESPONSE_BYTES: u64 = 16 * 1024 * 1024;
const UPDATE_HOST: &str = "This host does not support tunnel pairing. Update VibeGrid Host on that machine and try again.";

pub struct Paired {
    pub environment_id: String,
    pub name: String,
    pub token: String,
}

/// Mirrors the host's public hostname rules so a typo fails before the
/// network request and the same value is stored on both sides.
pub fn hostname(value: &str) -> Result<String, String> {
    let host = value.trim().to_ascii_lowercase();
    if host.is_empty() {
        return Err("Enter the tunnel's public hostname".into());
    }
    if host.len() > MAX_HOSTNAME {
        return Err("That hostname is too long".into());
    }
    if host.starts_with('.') || host.ends_with('.') {
        return Err("Enter a hostname without a leading or trailing dot".into());
    }
    let labels: Vec<&str> = host.split('.').collect();
    if labels.len() < 2 {
        return Err("Enter the full public hostname, such as mac-mini.example.com".into());
    }
    let tld = labels[labels.len() - 1];
    if tld.bytes().all(|b| b.is_ascii_digit()) || host.starts_with('[') {
        return Err("Enter a hostname, not an IP address".into());
    }
    for label in &labels {
        let bytes = label.as_bytes();
        let valid = !bytes.is_empty()
            && bytes.len() <= 63
            && bytes[0].is_ascii_alphanumeric()
            && bytes[bytes.len() - 1].is_ascii_alphanumeric()
            && bytes
                .iter()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-');
        if !valid {
            return Err("Enter a hostname with letters, digits, dots, and hyphens only".into());
        }
    }
    if tld == "localhost" {
        return Err("Enter the tunnel's public hostname".into());
    }
    Ok(host)
}

/// Exchanges a pairing code at an https endpoint. Host rejections keep the
/// host's generic copy so an invalid code is indistinguishable from expiry.
pub fn exchange(endpoint: &str, device_name: &str, code: &str) -> Result<Paired, String> {
    exchange_with_key(endpoint, device_name, code, None)
}

/// Pairing that also hands the host this device's public key, so every later
/// request can be proved to come from the device that paired. A host that
/// predates proofs ignores the field and keeps the bearer behaviour.
pub fn exchange_with_key(
    endpoint: &str,
    device_name: &str,
    code: &str,
    public_jwk: Option<&crate::remote::device_key::DevicePublicJwk>,
) -> Result<Paired, String> {
    if code.trim().is_empty() {
        return Err("Enter the pairing code from the host".into());
    }
    let agent = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout_connect(Duration::from_secs(5))
        .timeout(Duration::from_secs(10))
        .build();
    let payload = json!({
        "version": 1,
        "method": "pair.exchange",
        "params": {
            "code": code,
            "deviceName": device_name,
            "publicJwk": public_jwk,
        },
    });
    let response = agent
        .post(&format!("{endpoint}/rpc"))
        .set("Content-Type", "application/json")
        .send_string(&payload.to_string());
    let response = match response {
        Ok(response) => response,
        Err(ureq::Error::Status(_, response)) => response,
        Err(_) => {
            return Err(
                "The host could not be reached. Check the tunnel hostname and try again.".into(),
            );
        }
    };
    let status = response.status();
    let mut bytes = Vec::new();
    response
        .into_reader()
        .take(MAX_RESPONSE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_RESPONSE_BYTES {
        return Err("Host response is too large".into());
    }
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| "Invalid host response")?;
    if let Some(error) = value.get("error").and_then(Value::as_str) {
        return Err(format!("Host rejected pairing: {error}"));
    }
    if status != 200 {
        return Err(format!("Host returned HTTP {status}"));
    }
    let result = value.get("result").ok_or("Invalid host response")?;
    if result.get("protocolVersion").and_then(Value::as_u64) != Some(1) {
        return Err(UPDATE_HOST.into());
    }
    let supports_tunnel = result
        .get("capabilities")
        .and_then(Value::as_array)
        .is_some_and(|entries| {
            entries
                .iter()
                .any(|entry| entry.as_str() == Some("tunnel.v2"))
        });
    if !supports_tunnel {
        return Err(UPDATE_HOST.into());
    }
    let environment_id = result
        .get("environmentId")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .ok_or("Host identity is missing")?
        .to_string();
    let token = result
        .get("device")
        .and_then(|device| device.get("token"))
        .and_then(Value::as_str)
        .filter(|token| {
            token.len() == 43
                && token
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        })
        .ok_or("Host returned an invalid device credential")?
        .to_string();
    let name = result
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    Ok(Paired {
        environment_id,
        name,
        token,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_hostnames_are_normalized_and_plain_dns_names() {
        for (input, expected) in [
            (" Mac-Mini.Example.com ", "mac-mini.example.com"),
            ("a-b.example.co.uk", "a-b.example.co.uk"),
        ] {
            assert_eq!(hostname(input).unwrap(), expected);
        }
        for input in [
            "",
            "localhost",
            "example",
            "example.localhost",
            "192.168.1.10",
            "::1",
            "[::1]",
            "https://mac.example.com",
            "mac.example.com/path",
            "mac.example.com:3774",
            "user@mac.example.com",
            "mac..example.com",
            ".example.com",
            "example.com.",
            "mac_example.com",
            "-mac.example.com",
            "mac-.example.com",
            "mac.123",
        ] {
            assert!(hostname(input).is_err(), "{input}");
        }
    }

    #[test]
    fn an_empty_code_is_rejected_before_any_request() {
        let Err(error) = exchange("http://127.0.0.1:9", "Desktop", "  ") else {
            panic!("an empty code must not reach the network");
        };
        assert!(error.contains("pairing code"));
    }
}
