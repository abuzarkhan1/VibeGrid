//! Signed, bounded notices; no identifiers or user content are sent.
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use ring::signature::{ED25519, UnparsedPublicKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    io::Read,
    path::Path,
    sync::Mutex,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::Manager;
use url::Url;

static REVISION_LOCK: Mutex<()> = Mutex::new(());
const MAX_BODY: u64 = 8192;
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    payload: String,
    signature: String,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Payload {
    version: u8,
    revision: u32,
    notice: Notice,
    issued_at: u64,
    expires_at: u64,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Notice {
    None,
    ServiceDegraded,
    Maintenance,
    UpdateRecommended,
}

fn validate_endpoint(value: &str, debug: bool) -> bool {
    let Ok(url) = Url::parse(value) else {
        return false;
    };
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "::1"));
    url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
        && (url.scheme() == "https" || (debug && local && url.scheme() == "http"))
}
fn verify(envelope: &Envelope, key: &[u8], now: u64) -> Result<(Payload, String), String> {
    if key.len() != 32 || envelope.payload.len() > 4096 || envelope.signature.len() > 128 {
        return Err("Invalid notice".into());
    }
    let bytes = URL_SAFE_NO_PAD
        .decode(&envelope.payload)
        .map_err(|_| "Invalid notice")?;
    let signature = URL_SAFE_NO_PAD
        .decode(&envelope.signature)
        .map_err(|_| "Invalid notice")?;
    UnparsedPublicKey::new(&ED25519, key)
        .verify(&bytes, &signature)
        .map_err(|_| "Invalid notice")?;
    let payload: Payload = serde_json::from_slice(&bytes).map_err(|_| "Invalid notice")?;
    if payload.version != 1
        || payload.revision == 0
        || payload.issued_at > now.saturating_add(300)
        || payload.expires_at <= now
        || payload.expires_at <= payload.issued_at
        || payload.expires_at - payload.issued_at > 604800
    {
        return Err("Expired or invalid notice".into());
    }
    Ok((payload, format!("{:x}", Sha256::digest(&bytes))))
}
fn record_revision(dir: &Path, payload: &Payload, hash: &str) -> Result<(), String> {
    let _guard = REVISION_LOCK.lock().map_err(|_| "Notice unavailable")?;
    std::fs::create_dir_all(dir).map_err(|_| "Notice unavailable")?;
    // Coordinate separate application processes as well as threads. A busy
    // lock fails closed and the next refresh can retry.
    let lock = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(dir.join("remote-notice-v1.lock"))
        .map_err(|_| "Notice unavailable")?;
    fs2::FileExt::try_lock_exclusive(&lock).map_err(|_| "Notice unavailable")?;
    let file = dir.join("remote-notice-revision-v1");
    match std::fs::read_to_string(&file) {
        Ok(value) => {
            let (rev, stored) = value.split_once(' ').ok_or("Notice state invalid")?;
            let rev: u32 = rev.parse().map_err(|_| "Notice state invalid")?;
            if payload.revision < rev || (payload.revision == rev && stored != hash) {
                return Err("Notice replay rejected".into());
            }
            if payload.revision == rev {
                return Ok(());
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return Err("Notice unavailable".into()),
    }
    let temporary = dir.join(format!("remote-notice-{}-tmp", std::process::id()));
    std::fs::write(&temporary, format!("{} {}", payload.revision, hash))
        .map_err(|_| "Notice unavailable")?;
    std::fs::rename(&temporary, &file).map_err(|_| "Notice unavailable")?;
    Ok(())
}
#[tauri::command]
pub async fn remote_notice_fetch(
    app: tauri::AppHandle,
) -> Result<Option<serde_json::Value>, String> {
    let (Some(endpoint), Some(key)) = (
        option_env!("VIBEGRID_REMOTE_NOTICE_URL"),
        option_env!("VIBEGRID_REMOTE_NOTICE_PUBLIC_KEY"),
    ) else {
        return Ok(None);
    };
    if !validate_endpoint(endpoint, cfg!(debug_assertions)) {
        return Err("Notice unavailable".into());
    }
    let key = URL_SAFE_NO_PAD
        .decode(key)
        .map_err(|_| "Notice unavailable")?;
    if key.len() != 32 {
        return Err("Notice unavailable".into());
    }
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| "Notice unavailable")?;
    tauri::async_runtime::spawn_blocking(move || fetch_notice(endpoint, &key, &dir))
        .await
        .map_err(|_| "Notice unavailable".to_string())?
}
fn fetch_notice(
    endpoint: &str,
    key: &[u8],
    dir: &Path,
) -> Result<Option<serde_json::Value>, String> {
    let agent = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout(Duration::from_secs(8))
        .build();
    let response = agent
        .get(endpoint)
        .call()
        .map_err(|_| "Notice unavailable")?;
    if response.status() == 204 {
        return Ok(None);
    }
    let mut bytes = Vec::new();
    response
        .into_reader()
        .take(MAX_BODY + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Notice unavailable")?;
    if bytes.len() as u64 > MAX_BODY {
        return Err("Invalid notice".into());
    }
    let envelope: Envelope = serde_json::from_slice(&bytes).map_err(|_| "Invalid notice")?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "Notice unavailable")?
        .as_secs();
    let (payload, hash) = verify(&envelope, key, now)?;
    record_revision(dir, &payload, &hash)?;
    serde_json::to_value(payload)
        .map(Some)
        .map_err(|_| "Notice unavailable".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::{
        rand::SystemRandom,
        signature::{Ed25519KeyPair, KeyPair},
    };
    fn signed(json: &str, pair: &Ed25519KeyPair) -> Envelope {
        Envelope {
            payload: URL_SAFE_NO_PAD.encode(json),
            signature: URL_SAFE_NO_PAD.encode(pair.sign(json.as_bytes()).as_ref()),
        }
    }
    #[test]
    fn verifies_node_ed25519_envelope() {
        // Fixture is signed by Node's Ed25519 implementation using a public test seed.
        let key = URL_SAFE_NO_PAD
            .decode("A6EHv_POEL4dcN0Y50vAmWfk1jCbpQ1fHdyGZBJVMbg")
            .unwrap();
        let envelope = Envelope {
            payload: "eyJ2ZXJzaW9uIjoxLCJyZXZpc2lvbiI6MSwibm90aWNlIjoibWFpbnRlbmFuY2UiLCJpc3N1ZWRBdCI6MTAwMCwiZXhwaXJlc0F0Ijo0NjAwfQ".into(),
            signature: "Sss8qVKjIR4NNFZGylGEGEvgYypTX8jbTnY4xODF1XrlskO2Vgb30aqkW2SWHtdL0rM63aBXosRPBvqfhU6sBQ".into(),
        };
        assert!(verify(&envelope, &key, 1100).is_ok());
    }
    #[test]
    fn fetches_and_verifies_notice_without_sending_identity() {
        use std::io::{Read, Write};
        let pkcs8 = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap();
        let pair = Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs();
        let payload = format!(
            r#"{{"version":1,"revision":1,"notice":"maintenance","issuedAt":{},"expiresAt":{}}}"#,
            now,
            now + 60
        );
        let body = serde_json::to_string(&signed(&payload, &pair)).unwrap();
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0u8; 2048];
            let n = stream.read(&mut request).unwrap();
            let text = String::from_utf8_lossy(&request[..n]);
            assert!(text.starts_with("GET /notice HTTP/1.1"));
            assert!(!text.to_lowercase().contains("authorization:"));
            write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body).unwrap();
        });
        let dir =
            std::env::temp_dir().join(format!("vibegrid-notice-fetch-{}", uuid::Uuid::new_v4()));
        let result = fetch_notice(
            &format!("http://{address}/notice"),
            pair.public_key().as_ref(),
            &dir,
        )
        .unwrap()
        .unwrap();
        assert_eq!(result["notice"], "maintenance");
        server.join().unwrap();
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn notices_require_valid_signature_bounds_and_known_fields() {
        let pkcs8 = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap();
        let pair = Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
        let key = pair.public_key().as_ref();
        let good =
            r#"{"version":1,"revision":1,"notice":"maintenance","issuedAt":1000,"expiresAt":4600}"#;
        assert!(verify(&signed(good, &pair), key, 1100).is_ok());
        assert!(verify(&signed(good, &pair), key, 4600).is_err());
        assert!(verify(&signed(good, &pair), key, 1).is_err());
        assert!(
            verify(
                &signed(&good.replace("\"version\":1", "\"version\":2"), &pair),
                key,
                1100
            )
            .is_err()
        );
        assert!(
            verify(
                &signed(&good.replace("\"revision\":1", "\"revision\":0"), &pair),
                key,
                1100
            )
            .is_err()
        );
        assert!(
            verify(
                &signed(&good.replace("maintenance", "unknown"), &pair),
                key,
                1100
            )
            .is_err()
        );
        assert!(verify(&signed(&good.replace("4600", "9999999"), &pair), key, 1100).is_err());
        let mut tampered = signed(good, &pair);
        tampered.payload = URL_SAFE_NO_PAD.encode(good.replace("maintenance", "none"));
        assert!(verify(&tampered, key, 1100).is_err());
        assert!(!validate_endpoint("http://localhost.evil/notice", true));
        assert!(!validate_endpoint(
            "https://user:pass@example.com/notice",
            false
        ));
    }
    #[test]
    fn revision_state_rejects_replay_and_same_revision_changes() {
        let dir =
            std::env::temp_dir().join(format!("vibegrid-notice-test-{}", uuid::Uuid::new_v4()));
        let mut payload = Payload {
            version: 1,
            revision: 2,
            notice: Notice::Maintenance,
            issued_at: 100,
            expires_at: 200,
        };
        record_revision(&dir, &payload, "hash-a").unwrap();
        assert!(record_revision(&dir, &payload, "hash-a").is_ok());
        assert!(record_revision(&dir, &payload, "hash-b").is_err());
        payload.revision = 1;
        assert!(record_revision(&dir, &payload, "hash-a").is_err());
        payload.revision = 3;
        assert!(record_revision(&dir, &payload, "hash-c").is_ok());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
