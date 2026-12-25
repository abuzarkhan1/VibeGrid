use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use ring::signature::{UnparsedPublicKey, ED25519};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    cmp::Ordering,
    io::Read,
    path::Path,
    sync::Mutex,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::Manager;
use url::Url;

static REVISION_LOCK: Mutex<()> = Mutex::new(());
const MAX_BODY: u64 = 8192;
const MAX_SPAN_SECS: u64 = 604800;
const NOTICE_PLATFORMS: [&str; 4] = ["macos", "windows", "linux", "other"];

#[derive(Deserialize, Serialize)]
pub(crate) struct Envelope {
    pub(crate) payload: String,
    pub(crate) signature: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Payload {
    pub(crate) version: u8,
    pub(crate) revision: u32,
    pub(crate) notice: Notice,
    pub(crate) issued_at: u64,
    #[serde(default)]
    pub(crate) starts_at: Option<u64>,
    pub(crate) expires_at: u64,
    #[serde(default)]
    pub(crate) platforms: Vec<String>,
    #[serde(default)]
    pub(crate) min_version: String,
    #[serde(default)]
    pub(crate) max_version: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Notice {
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

fn valid_version_label(value: &str) -> bool {
    if value.is_empty() {
        return true;
    }
    let mut chars = value.chars();
    let Some(first) = chars.next() else {
        return true;
    };
    value.len() <= 64
        && first.is_ascii_digit()
        && chars.all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '+' | '_' | '-'))
}

pub(crate) fn compare_versions(a: &str, b: &str) -> Ordering {
    let left: Vec<&str> = a.split(['.', '+', '-']).collect();
    let right: Vec<&str> = b.split(['.', '+', '-']).collect();
    for index in 0..left.len().max(right.len()) {
        let one = left.get(index).copied().unwrap_or("");
        let two = right.get(index).copied().unwrap_or("");
        let one_number = !one.is_empty() && one.bytes().all(|b| b.is_ascii_digit());
        let two_number = !two.is_empty() && two.bytes().all(|b| b.is_ascii_digit());
        if one_number && two_number {
            let left_digits = one.trim_start_matches('0');
            let right_digits = two.trim_start_matches('0');
            let order = left_digits
                .len()
                .cmp(&right_digits.len())
                .then_with(|| left_digits.cmp(right_digits));
            if order != Ordering::Equal {
                return order;
            }
            continue;
        }
        if one.is_empty() || two.is_empty() {
            if one == two {
                continue;
            }
            return if one.is_empty() {
                Ordering::Greater
            } else {
                Ordering::Less
            };
        }
        if one != two {
            return one.cmp(two);
        }
    }
    Ordering::Equal
}

pub(crate) fn verify(
    envelope: &Envelope,
    key: &[u8],
    now: u64,
) -> Result<(Payload, String), String> {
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
    let starts_at = payload.starts_at.unwrap_or(payload.issued_at);
    if !matches!(payload.version, 1 | 2)
        || payload.revision == 0
        || payload.issued_at > now.saturating_add(300)
        || payload.expires_at <= now
        || payload.expires_at <= starts_at
        || payload.expires_at - payload.issued_at > MAX_SPAN_SECS
        || payload.platforms.len() > NOTICE_PLATFORMS.len()
        || !payload
            .platforms
            .iter()
            .all(|p| NOTICE_PLATFORMS.contains(&p.as_str()))
        || !valid_version_label(&payload.min_version)
        || !valid_version_label(&payload.max_version)
        || (!payload.min_version.is_empty()
            && !payload.max_version.is_empty()
            && compare_versions(&payload.min_version, &payload.max_version) == Ordering::Greater)
    {
        return Err("Expired or invalid notice".into());
    }
    let mut deduped = payload.platforms.clone();
    deduped.sort();
    deduped.dedup();
    if deduped.len() != payload.platforms.len() {
        return Err("Invalid notice platforms".into());
    }
    Ok((payload, format!("{:x}", Sha256::digest(&bytes))))
}

pub(crate) fn is_active_for(
    payload: &Payload,
    now: u64,
    platform: &str,
    current_version: &str,
) -> bool {
    if payload.starts_at.unwrap_or(payload.issued_at) > now
        || payload.expires_at <= now
        || payload.notice == Notice::None
    {
        return false;
    }
    if !payload.platforms.is_empty() && !payload.platforms.iter().any(|p| p == platform) {
        return false;
    }
    if !payload.min_version.is_empty()
        && compare_versions(current_version, &payload.min_version) == Ordering::Less
    {
        return false;
    }
    if !payload.max_version.is_empty()
        && compare_versions(current_version, &payload.max_version) == Ordering::Greater
    {
        return false;
    }
    true
}

fn record_revision(dir: &Path, payload: &Payload, hash: &str) -> Result<(), String> {
    let _guard = REVISION_LOCK.lock().map_err(|_| "Notice unavailable")?;
    std::fs::create_dir_all(dir).map_err(|_| "Notice unavailable")?;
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
        option_env!("VIBEGRID_REMOTE_NOTICE_URL").filter(|v| !v.is_empty()),
        option_env!("VIBEGRID_REMOTE_NOTICE_PUBLIC_KEY").filter(|v| !v.is_empty()),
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
    let version = app.package_info().version.to_string();
    let platform = platform_name();
    tauri::async_runtime::spawn_blocking(move || {
        fetch_notice(endpoint, &key, &dir, &version, platform)
    })
    .await
    .map_err(|_| "Notice unavailable".to_string())?
}

fn platform_name() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "linux") {
        "linux"
    } else {
        "other"
    }
}

fn fetch_notice(
    endpoint: &str,
    key: &[u8],
    dir: &Path,
    current_version: &str,
    platform: &str,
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
    if !is_active_for(&payload, now, platform, current_version) {
        return Ok(None);
    }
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

    fn pair() -> Ed25519KeyPair {
        let pkcs8 = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap();
        Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap()
    }

    fn v2_json(revision: u32, starts_offset: u64, platforms: &str, min: &str, max: &str) -> String {
        let now = 10_000;
        format!(
            r#"{{"version":2,"revision":{revision},"notice":"maintenance","issuedAt":{now},"startsAt":{},"expiresAt":{},"platforms":{platforms},"minVersion":"{min}","maxVersion":"{max}"}}"#,
            now + starts_offset,
            now + starts_offset + 3600
        )
    }

    #[test]
    fn verifies_node_ed25519_envelope() {
        let key = URL_SAFE_NO_PAD
            .decode("A6EHv_POEL4dcN0Y50vAmWfk1jCbpQ1fHdyGZBJVMbg")
            .unwrap();
        let envelope = Envelope {
            payload: "eyJ2ZXJzaW9uIjoxLCJyZXZpc2lvbiI6MSwibm90aWNlIjoibWFpbnRlbmFuY2UiLCJpc3N1ZWRBdCI6MTAwMCwiZXhwaXJlc0F0Ijo0NjAwfQ".into(),
            signature: "Sss8qVKjIR4NNFZGylGEGEvgYypTX8jbTnY4xODF1XrlskO2Vgb30aqkW2SWHtdL0rM63aBXosRPBvqfhU6sBQ".into(),
        };
        let (payload, _) = verify(&envelope, &key, 1100).unwrap();
        assert!(is_active_for(&payload, 1100, "macos", "0.18.0"));
    }

    #[test]
    fn fetches_and_verifies_notice_without_sending_identity() {
        use std::io::Write;
        let pair = pair();
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs();
        let payload = format!(
            r#"{{"version":2,"revision":1,"notice":"maintenance","issuedAt":{now},"startsAt":{now},"expiresAt":{},"platforms":["macos"],"minVersion":"0.9.0","maxVersion":"0.18.0"}}"#,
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
            "0.18.0",
            "macos",
        )
        .unwrap()
        .unwrap();
        assert_eq!(result["notice"], "maintenance");
        assert_eq!(result["version"], 2);
        assert!(fetch_notice(
            "http://127.0.0.1:1/notice",
            pair.public_key().as_ref(),
            &dir,
            "0.18.0",
            "macos"
        )
        .is_err());
        assert!(!dir.join("remote-notice-invalid").exists());
        server.join().unwrap();
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn targeting_respects_start_time_platform_and_version_range() {
        let pair = pair();
        let key = pair.public_key().as_ref();
        let (future, _) =
            verify(&signed(&v2_json(1, 600, "[]", "", ""), &pair), key, 10_100).unwrap();
        assert!(!is_active_for(&future, 10_100, "macos", "0.18.0"));
        assert!(is_active_for(&future, 10_600, "macos", "0.18.0"));

        let (mac_only, _) = verify(
            &signed(&v2_json(2, 0, r#"["macos"]"#, "0.17.0", "0.18.0"), &pair),
            key,
            10_100,
        )
        .unwrap();
        assert!(is_active_for(&mac_only, 10_100, "macos", "0.17.5"));
        assert!(is_active_for(&mac_only, 10_100, "macos", "0.18.0"));
        assert!(!is_active_for(&mac_only, 10_100, "windows", "0.17.5"));
        assert!(!is_active_for(&mac_only, 10_100, "macos", "0.16.9"));
        assert!(!is_active_for(&mac_only, 10_100, "macos", "0.18.1"));
    }

    #[test]
    fn notices_require_valid_signature_bounds_and_known_fields() {
        let pair = pair();
        let key = pair.public_key().as_ref();
        let good =
            r#"{"version":1,"revision":1,"notice":"maintenance","issuedAt":1000,"expiresAt":4600}"#;
        assert!(verify(&signed(good, &pair), key, 1100).is_ok());
        assert!(verify(&signed(good, &pair), key, 4600).is_err());
        assert!(verify(&signed(good, &pair), key, 1).is_err());
        assert!(verify(&signed(&v2_json(1, 0, "[]", "", ""), &pair), key, 10_100).is_ok());
        assert!(verify(
            &signed(&good.replace("\"version\":1", "\"version\":3"), &pair),
            key,
            1100
        )
        .is_err());
        assert!(verify(
            &signed(&good.replace("\"revision\":1", "\"revision\":0"), &pair),
            key,
            1100
        )
        .is_err());
        assert!(verify(
            &signed(&good.replace("maintenance", "unknown"), &pair),
            key,
            1100
        )
        .is_err());
        assert!(verify(&signed(&good.replace("4600", "9999999"), &pair), key, 1100).is_err());
        assert!(verify(
            &signed(&v2_json(1, 0, r#"["ios"]"#, "", ""), &pair),
            key,
            10_100
        )
        .is_err());
        assert!(verify(
            &signed(&v2_json(1, 0, r#"["macos","macos"]"#, "", ""), &pair),
            key,
            10_100
        )
        .is_err());
        assert!(verify(
            &signed(&v2_json(1, 0, "[]", "0.19.0", "0.18.0"), &pair),
            key,
            10_100
        )
        .is_err());
        let mut with_extra = signed(good, &pair);
        with_extra.payload =
            URL_SAFE_NO_PAD.encode(format!("{},\"extra\":1}}", good.trim_end_matches('}')));
        let mut tampered = signed(good, &pair);
        tampered.payload = URL_SAFE_NO_PAD.encode(good.replace("maintenance", "none"));
        assert!(verify(&tampered, key, 1100).is_err());
        assert!(verify(&with_extra, key, 1100).is_err());
        assert!(!validate_endpoint("http://localhost.evil/notice", true));
        assert!(!validate_endpoint(
            "https://user:pass@example.com/notice",
            false
        ));
    }

    #[test]
    fn compare_versions_matches_node_admin_semantics() {
        assert_eq!(compare_versions("0.9.9", "0.16.0"), Ordering::Less);
        assert_eq!(compare_versions("0.16.0", "0.16.0"), Ordering::Equal);
        assert_eq!(compare_versions("0.18.0", "0.18.0-beta"), Ordering::Greater);
        assert_eq!(compare_versions("0.18.0-beta", "0.18.0"), Ordering::Less);
        assert_eq!(compare_versions("1.0", "1.0.0"), Ordering::Greater);
        assert_eq!(compare_versions("01.2", "1.2"), Ordering::Equal);
    }

    #[test]
    fn revision_state_rejects_replay_and_same_revision_changes() {
        let dir =
            std::env::temp_dir().join(format!("vibegrid-notice-test-{}", uuid::Uuid::new_v4()));
        let mut payload = Payload {
            version: 2,
            revision: 2,
            notice: Notice::Maintenance,
            issued_at: 100,
            starts_at: Some(100),
            expires_at: 200,
            platforms: Vec::new(),
            min_version: String::new(),
            max_version: String::new(),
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
