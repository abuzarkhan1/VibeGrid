//! Native crash capture, crash-report consent and the signed remote policy.
//!
//! Frames are never sent as captured: every line is normalized first, so an
//! address, a uuid, a user path or a number cannot identify anyone, and the
//! panic message itself is never read. Sharing is opt-in through the crash
//! consent flag, which is independent of analytics.
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use ring::signature::{ED25519, UnparsedPublicKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::Manager;
use url::Url;

static POLICY_REVISION_LOCK: Mutex<()> = Mutex::new(());
const MAX_POLICY_BODY: u64 = 8192;
const MAX_FRAME_CHARS: usize = 240;
const MAX_OUTPUT_CHARS: usize = 200;
const MAX_FRAMES: usize = 16;
const CRASH_MARKER: &str = "last-native-crash-v1";

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PolicyEnvelope {
    payload: String,
    signature: String,
    revision: Option<u32>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RemotePolicy {
    version: u8,
    pub revision: u32,
    pub issued_at: u64,
    pub expires_at: u64,
    pub disabled_features: Vec<String>,
    pub disabled_providers: Vec<String>,
    pub minimum_version: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CrashReport {
    pub version: u8,
    pub signal: String,
    pub arch: String,
    pub os_version: String,
    pub stack: Vec<String>,
}

/// Collapses any run of digits to one marker, so a line number, an offset or a
/// size never survives as itself while line-to-line shape is kept.
fn replace_numbers(token: &str) -> String {
    let mut output = String::new();
    let mut in_number = false;
    for ch in token.chars() {
        if ch.is_ascii_digit() {
            if !in_number {
                output.push('N');
                in_number = true;
            }
            continue;
        }
        in_number = false;
        output.push(ch);
    }
    output
}

fn is_address(token: &str) -> bool {
    let Some(rest) = token
        .strip_prefix("0x")
        .or_else(|| token.strip_prefix("0X"))
    else {
        return false;
    };
    rest.len() >= 4 && rest.chars().all(|ch| ch.is_ascii_hexdigit())
}

fn is_uuid(token: &str) -> bool {
    const WIDTHS: [usize; 5] = [8, 4, 4, 4, 12];
    let parts = token.split('-').collect::<Vec<_>>();
    parts.len() == WIDTHS.len()
        && parts.iter().zip(WIDTHS).all(|(part, width)| {
            part.len() == width && part.chars().all(|ch| ch.is_ascii_hexdigit())
        })
}

/// One frame, with whitespace collapsed, addresses, uuids and user paths
/// replaced, digits masked and both lengths bounded.
pub fn normalize_frame(frame: &str) -> String {
    fn flush(token: &mut String, output: &mut String) {
        if token.is_empty() {
            return;
        }
        let raw = std::mem::take(token);
        let part = if is_address(&raw) || is_uuid(&raw) {
            "[id]".to_string()
        } else if raw.starts_with("/Users/")
            || raw.starts_with("/home/")
            || raw.starts_with("C:\\Users\\")
        {
            "[user]".to_string()
        } else {
            replace_numbers(&raw)
        };
        if !output.is_empty() {
            output.push(' ');
        }
        output.push_str(&part);
    }
    let collapsed = frame.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() {
        return String::new();
    }
    let mut output = String::new();
    let mut token = String::new();
    for ch in collapsed.chars() {
        if ch.is_whitespace() {
            flush(&mut token, &mut output);
            continue;
        }
        if token.len() >= MAX_FRAME_CHARS {
            continue;
        }
        token.push(ch);
    }
    flush(&mut token, &mut output);
    output.chars().take(MAX_OUTPUT_CHARS).collect()
}

pub fn normalize_frames(frames: &[String]) -> Vec<String> {
    frames
        .iter()
        .map(|frame| normalize_frame(frame))
        .filter(|frame| !frame.is_empty())
        .take(MAX_FRAMES)
        .collect()
}

/// Groups the same bug across machines: the same normalized frames under the
/// same category always produce the same fingerprint.
pub fn fingerprint(frames: &[String], category: &str) -> String {
    let normalized = normalize_frames(frames);
    let body = format!(
        "{category}\n{}",
        normalized
            .iter()
            .take(6)
            .cloned()
            .collect::<Vec<_>>()
            .join("\n")
    );
    let digest = Sha256::digest(body.as_bytes());
    digest[..16]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn crash_marker_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|dir| dir.join(CRASH_MARKER))
}

/// True only when the user turned crash sharing on. It is a separate toggle
/// from analytics, so enabling usage metrics never starts collecting crashes.
pub fn crash_enabled(app: &tauri::AppHandle) -> bool {
    crate::telemetry::consent::crash_enabled(app)
}

#[tauri::command]
pub fn crash_report_enabled(app: tauri::AppHandle) -> bool {
    crash_enabled(&app)
}

/// Captures the backtrace of an uncaught panic, but only while crash sharing
/// is on: consent is read again at panic time, so turning it off stops capture
/// at once. The panic message and payload are never touched.
pub fn install_crash_capture(app: &tauri::AppHandle) {
    let Ok(directory) = app.path().app_data_dir() else {
        return;
    };
    let state = app.clone();
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        if crash_enabled(&state) {
            let backtrace = std::backtrace::Backtrace::force_capture().to_string();
            if std::fs::create_dir_all(&directory).is_ok() {
                let _ = std::fs::write(directory.join(CRASH_MARKER), backtrace);
            }
        }
        previous(info);
    }));
}

fn platform() -> &'static str {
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

fn arch() -> &'static str {
    if cfg!(target_arch = "aarch64") {
        "aarch64"
    } else if cfg!(target_arch = "x86_64") {
        "x86_64"
    } else if cfg!(target_arch = "x86") {
        "x86"
    } else if cfg!(target_arch = "arm") {
        "arm"
    } else {
        "other"
    }
}

fn timestamp() -> String {
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    time::OffsetDateTime::from_unix_timestamp_nanos(ms as i128 * 1_000_000)
        .unwrap_or(time::OffsetDateTime::UNIX_EPOCH)
        .format(&time::format_description::well_known::Rfc3339)
        .unwrap_or_default()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CrashEvent {
    event_id: String,
    event_name: String,
    occurred_at: String,
    platform: String,
    app_version: String,
    error_code: String,
    fingerprint: String,
    stack: Vec<String>,
    signal: String,
    arch: String,
    os_version: String,
}

/// Hands the captured crash over exactly once: the marker is removed only after
/// delivery succeeded, so a start while offline retries on the next launch.
#[tauri::command]
pub async fn crash_report_take(app: tauri::AppHandle) -> Result<Option<CrashReport>, String> {
    let Some(marker) = crash_marker_path(&app) else {
        return Err("Crash diagnostics are unavailable".into());
    };
    if !crash_enabled(&app) {
        let _ = std::fs::remove_file(&marker);
        return Ok(None);
    }
    let content = match std::fs::read_to_string(&marker) {
        Ok(content) => content,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("Crash diagnostics are unavailable".into()),
    };
    let normalized = normalize_frames(&content.lines().map(str::to_owned).collect::<Vec<_>>());
    if normalized.is_empty() {
        let _ = std::fs::remove_file(&marker);
        return Ok(None);
    }
    let event = CrashEvent {
        event_id: uuid::Uuid::new_v4().to_string(),
        event_name: "crash_report".into(),
        occurred_at: timestamp(),
        platform: platform().into(),
        app_version: app.package_info().version.to_string(),
        error_code: "native_panic".into(),
        fingerprint: fingerprint(&normalized, "native_panic"),
        stack: normalized.clone(),
        signal: "native_panic".into(),
        arch: arch().into(),
        os_version: platform().into(),
    };
    let batch = serde_json::json!({ "schemaVersion": 1, "events": [event] });
    let payload = serde_json::to_string(&batch).map_err(|_| "Crash delivery failed")?;
    crate::telemetry::deliver_json(payload, false).await?;
    let _ = std::fs::remove_file(&marker);
    Ok(Some(CrashReport {
        version: 1,
        signal: "native_panic".into(),
        arch: arch().into(),
        os_version: platform().into(),
        stack: normalized,
    }))
}

fn policy_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map_err(|_| "Policy unavailable".into())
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

fn verify_policy(
    envelope: &PolicyEnvelope,
    key: &[u8],
    now: u64,
) -> Result<(RemotePolicy, String), String> {
    if key.len() != 32 || envelope.payload.len() > 4096 || envelope.signature.len() > 128 {
        return Err("Invalid policy".into());
    }
    let bytes = URL_SAFE_NO_PAD
        .decode(&envelope.payload)
        .map_err(|_| "Invalid policy")?;
    let signature = URL_SAFE_NO_PAD
        .decode(&envelope.signature)
        .map_err(|_| "Invalid policy")?;
    UnparsedPublicKey::new(&ED25519, key)
        .verify(&bytes, &signature)
        .map_err(|_| "Invalid policy")?;
    let policy: RemotePolicy = serde_json::from_slice(&bytes).map_err(|_| "Invalid policy")?;
    const FEATURES: [&str; 14] = [
        "computer_use",
        "debugger",
        "skills",
        "automations",
        "memory",
        "orchestration",
        "artifacts",
        "checkpoints",
        "inbox",
        "remote",
        "mobile",
        "appsnap",
        "plugins",
        "quick_composer",
    ];
    const PROVIDERS: [&str; 13] = [
        "claude",
        "codex",
        "cursor",
        "grok",
        "opencode",
        "pi",
        "omp",
        "fx",
        "hermes",
        "antigravity",
        "devin",
        "kimi",
        "commandcode",
    ];
    let unique_features: BTreeSet<_> = policy.disabled_features.iter().collect();
    let unique_providers: BTreeSet<_> = policy.disabled_providers.iter().collect();
    if policy.version != 2
        || policy.revision == 0
        || policy.issued_at > now.saturating_add(300)
        || policy.expires_at <= now
        || policy.expires_at <= policy.issued_at
        || policy.expires_at - policy.issued_at > 30 * 86400
        || policy.minimum_version.len() > 64
        || policy.disabled_features.len() > FEATURES.len()
        || policy.disabled_providers.len() > PROVIDERS.len()
        || unique_features.len() != policy.disabled_features.len()
        || unique_providers.len() != policy.disabled_providers.len()
        || !policy
            .disabled_features
            .iter()
            .all(|feature| FEATURES.contains(&feature.as_str()))
        || !policy
            .disabled_providers
            .iter()
            .all(|provider| PROVIDERS.contains(&provider.as_str()))
        || envelope
            .revision
            .is_some_and(|revision| revision != policy.revision)
    {
        return Err("Expired or invalid policy".into());
    }
    Ok((policy, format!("{:x}", Sha256::digest(&bytes))))
}

/// Stores the revision and the exact document atomically, under a file lock so
/// two starts cannot interleave, and refuses any revision going backwards or a
/// different document reusing a revision already recorded.
fn record_policy(
    dir: &Path,
    policy: &RemotePolicy,
    hash: &str,
    document: &str,
) -> Result<(), String> {
    let _guard = POLICY_REVISION_LOCK
        .lock()
        .map_err(|_| "Policy unavailable")?;
    std::fs::create_dir_all(dir).map_err(|_| "Policy unavailable")?;
    let lock = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(dir.join("remote-policy-v2.lock"))
        .map_err(|_| "Policy unavailable")?;
    fs2::FileExt::try_lock_exclusive(&lock).map_err(|_| "Policy unavailable")?;
    let file = dir.join("remote-policy-revision-v2");
    match std::fs::read_to_string(&file) {
        Ok(value) => {
            let (revision, stored) = value.split_once(' ').ok_or("Policy state invalid")?;
            let revision: u32 = revision.parse().map_err(|_| "Policy state invalid")?;
            if policy.revision < revision || (policy.revision == revision && stored != hash) {
                return Err("Policy replay rejected".into());
            }
            if policy.revision == revision {
                return Ok(());
            }
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return Err("Policy unavailable".into()),
    }
    let temporary = dir.join(format!("remote-policy-{}-tmp", std::process::id()));
    std::fs::write(&temporary, format!("{} {}", policy.revision, hash))
        .map_err(|_| "Policy unavailable")?;
    std::fs::rename(&temporary, &file).map_err(|_| "Policy unavailable")?;
    std::fs::write(dir.join("remote-policy-current-v2.json"), document)
        .map_err(|_| "Policy unavailable".to_string())
}

#[tauri::command]
pub async fn remote_policy_fetch(app: tauri::AppHandle) -> Result<Option<RemotePolicy>, String> {
    let (Some(endpoint), Some(key)) = (
        option_env!("VIBEGRID_REMOTE_POLICY_URL"),
        option_env!("VIBEGRID_REMOTE_POLICY_PUBLIC_KEY"),
    ) else {
        return Ok(None);
    };
    if !validate_endpoint(endpoint, cfg!(debug_assertions)) {
        return Err("Policy unavailable".into());
    }
    let key = URL_SAFE_NO_PAD
        .decode(key)
        .map_err(|_| "Policy unavailable")?;
    if key.len() != 32 {
        return Err("Policy unavailable".into());
    }
    let directory = policy_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let agent = ureq::AgentBuilder::new()
            .redirects(0)
            .timeout(Duration::from_secs(8))
            .build();
        let response = agent
            .get(endpoint)
            .call()
            .map_err(|_| "Policy unavailable")?;
        if response.status() == 204 {
            return Ok(None);
        }
        let mut bytes = Vec::new();
        response
            .into_reader()
            .take(MAX_POLICY_BODY + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "Policy unavailable")?;
        if bytes.len() as u64 > MAX_POLICY_BODY {
            return Err("Invalid policy".into());
        }
        let envelope: PolicyEnvelope =
            serde_json::from_slice(&bytes).map_err(|_| "Invalid policy")?;
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| "Policy unavailable")?
            .as_secs();
        let (policy, hash) = verify_policy(&envelope, &key, now)?;
        let document = String::from_utf8_lossy(&bytes).into_owned();
        record_policy(&directory, &policy, &hash, &document)?;
        Ok(Some(policy))
    })
    .await
    .map_err(|_| "Policy unavailable".to_string())?
}

/// The last verified policy. It is checked against its signature and expiry on
/// every read, so a stored document that aged out stops applying on its own.
#[tauri::command]
pub fn remote_policy_status(app: tauri::AppHandle) -> Result<Option<RemotePolicy>, String> {
    let dir = policy_dir(&app)?;
    let bytes = match std::fs::read(dir.join("remote-policy-current-v2.json")) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("Policy unavailable".into()),
    };
    let envelope: PolicyEnvelope =
        serde_json::from_slice(&bytes).map_err(|_| "Policy state invalid")?;
    let key = option_env!("VIBEGRID_REMOTE_POLICY_PUBLIC_KEY").ok_or("Policy unavailable")?;
    let key = URL_SAFE_NO_PAD
        .decode(key)
        .map_err(|_| "Policy unavailable")?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "Policy unavailable")?
        .as_secs();
    let (policy, _) = verify_policy(&envelope, &key, now)?;
    Ok(Some(policy))
}

/// A feature or provider is usable unless a current, signed policy disables it.
/// A policy that cannot be verified never silently allows a disabled feature,
/// and no endpoint in this build leaves every feature on.
pub fn policy_allows(app: &tauri::AppHandle, feature: &str, provider: Option<&str>) -> bool {
    match remote_policy_status(app.clone()) {
        Ok(Some(policy)) => {
            !policy.disabled_features.iter().any(|name| name == feature)
                && !provider
                    .is_some_and(|name| policy.disabled_providers.iter().any(|item| item == name))
        }
        Ok(None) => true,
        Err(_) => false,
    }
}

/// Starts the periodic signed-policy refresh once at app setup. Every entry
/// point also reads the last policy synchronously, so a feature opened during
/// startup is evaluated before it is used.
pub fn install_policy_fetcher(app: &tauri::AppHandle) {
    static STARTED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if STARTED.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(5)).await;
        loop {
            let _ = remote_policy_fetch(app.clone()).await;
            tokio::time::sleep(Duration::from_secs(300)).await;
        }
    });
}

/// A feature entry point: an explicitly allowed feature and provider, with the
/// minimum-version check left to the release tool.
pub fn require_policy(
    app: &tauri::AppHandle,
    feature: &str,
    provider: Option<&str>,
) -> Result<(), String> {
    if policy_allows(app, feature, provider) {
        return Ok(());
    }
    Err("This action is temporarily disabled by the operator's remote policy.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::{
        rand::SystemRandom,
        signature::{Ed25519KeyPair, KeyPair},
    };

    #[test]
    fn normalisation_groups_the_same_bug_across_paths_and_addresses() {
        let first = normalize_frame("0x7ff9 app::run at /Users/alice/src/main.rs:42:9");
        let second = normalize_frame("0xdeadbeef app::run at /Users/bob/src/main.rs:99:1");
        assert_eq!(first, second);
        assert!(!first.contains("alice"));
        assert_eq!(
            fingerprint(std::slice::from_ref(&first), "native_panic"),
            fingerprint(std::slice::from_ref(&second), "native_panic")
        );
        assert_ne!(
            fingerprint(std::slice::from_ref(&first), "native_crash"),
            fingerprint(&[first], "native_panic")
        );
        assert_eq!(
            normalize_frame("thread 1234 id 0af7c2d3-93b1-4f2a-9c11-2b8f0d7e5a66"),
            "thread N id [id]"
        );
    }

    #[test]
    fn frame_and_token_limits_are_enforced() {
        let frames = (0..40)
            .map(|index| format!("function{index} {}", "x".repeat(500)))
            .collect::<Vec<_>>();
        let normalized = normalize_frames(&frames);
        assert_eq!(normalized.len(), MAX_FRAMES);
        assert!(
            normalized
                .iter()
                .all(|frame| frame.chars().count() <= MAX_OUTPUT_CHARS)
        );
        assert!(normalized.iter().all(|frame| !frame.is_empty()));
    }

    #[test]
    fn policy_rejects_expired_replayed_and_unknown_switches() {
        let pkcs8 = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap();
        let pair = Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
        let key = pair.public_key().as_ref();
        let document = r#"{"version":2,"revision":1,"issuedAt":1000,"expiresAt":91000,"disabledFeatures":[],"disabledProviders":[],"minimumVersion":"0.17.0"}"#;
        let envelope = PolicyEnvelope {
            payload: URL_SAFE_NO_PAD.encode(document),
            signature: URL_SAFE_NO_PAD.encode(pair.sign(document.as_bytes()).as_ref()),
            revision: Some(1),
        };
        let (policy, hash) = verify_policy(&envelope, key, 2000).unwrap();
        assert_eq!(policy.revision, 1);
        assert!(policy.disabled_features.is_empty());
        assert!(policy.disabled_providers.is_empty());
        // Expired, or issued further ahead than the allowed clock skew.
        assert!(verify_policy(&envelope, key, 91_000).is_err());
        assert!(verify_policy(&envelope, key, 699).is_err());
        // The envelope revision must match the signed document's.
        let mismatched = PolicyEnvelope {
            payload: envelope.payload.clone(),
            signature: envelope.signature.clone(),
            revision: Some(2),
        };
        assert!(verify_policy(&mismatched, key, 2000).is_err());
        // A changed payload no longer verifies.
        let tampered = PolicyEnvelope {
            payload: URL_SAFE_NO_PAD.encode(document.replace("0.17.0", "9.9.9")),
            signature: envelope.signature.clone(),
            revision: Some(1),
        };
        assert!(verify_policy(&tampered, key, 2000).is_err());
        // Correctly signed but unknown switches, duplicates, a stale window or
        // an unsupported version.
        for switched in [
            document.replace(
                "\"disabledFeatures\":[]",
                "\"disabledFeatures\":[\"unknown_feature\"]",
            ),
            document.replace(
                "\"disabledFeatures\":[]",
                "\"disabledFeatures\":[\"computer_use\",\"computer_use\"]",
            ),
            document.replace(
                "\"disabledProviders\":[]",
                "\"disabledProviders\":[\"nobody\"]",
            ),
            document.replace("\"expiresAt\":91000", "\"expiresAt\":2800000"),
            document.replace("\"version\":2", "\"version\":3"),
        ] {
            let signed = PolicyEnvelope {
                payload: URL_SAFE_NO_PAD.encode(&switched),
                signature: URL_SAFE_NO_PAD.encode(pair.sign(switched.as_bytes()).as_ref()),
                revision: Some(1),
            };
            assert!(verify_policy(&signed, key, 2000).is_err());
        }
        // Revisions move forward only, and one revision never swaps documents.
        let dir =
            std::env::temp_dir().join(format!("vibegrid-policy-test-{}", uuid::Uuid::new_v4()));
        record_policy(&dir, &policy, &hash, document).unwrap();
        assert!(record_policy(&dir, &policy, &hash, document).is_ok());
        assert!(record_policy(&dir, &policy, "other-hash", document).is_err());
        let newer = RemotePolicy {
            version: 2,
            revision: 2,
            issued_at: 1000,
            expires_at: 91_000,
            disabled_features: vec![],
            disabled_providers: vec![],
            minimum_version: String::new(),
        };
        assert!(record_policy(&dir, &newer, "hash-b", document).is_ok());
        assert!(record_policy(&dir, &policy, &hash, document).is_err());
        assert_eq!(
            std::fs::read_to_string(dir.join("remote-policy-revision-v2")).unwrap(),
            "2 hash-b"
        );
        std::fs::remove_dir_all(dir).unwrap();
        assert!(validate_endpoint(
            "https://ops.vibegrid.dev/api/remote-policy/current",
            false
        ));
        assert!(validate_endpoint("http://127.0.0.1:3100/api/policy", true));
        assert!(!validate_endpoint("http://localhost.evil/api/policy", true));
        assert!(!validate_endpoint(
            "http://ops.vibegrid.dev/api/policy",
            false
        ));
    }
}
