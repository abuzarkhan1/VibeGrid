use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use ring::signature::{UnparsedPublicKey, ED25519};
use serde_json::Value;
use vibegrid_app::feedback::InstallationIdentity;

fn fixture(name: &str) -> Value {
    let path = format!(
        "{}/../../contracts/collector/fixtures/{name}",
        env!("CARGO_MANIFEST_DIR")
    );
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

#[test]
fn canonical_batches_have_identity_and_crash_shape_matches_rust_serializer() {
    for name in [
        "batch.basic.json",
        "batch.canvas.json",
        "batch.minimax-auth.json",
        "batch.crash-report.json",
    ] {
        let batch = fixture(name);
        assert!(batch["installationId"].as_str().is_some());
        assert!(batch["installationKey"].as_str().is_some());
        assert!(batch["events"]
            .as_array()
            .is_some_and(|events| !events.is_empty()));
    }
    let crash = fixture("batch.crash-report.json");
    let event = crash["events"][0].clone();
    let report: crate::crash_report::PendingCrashReport =
        serde_json::from_value(event.clone()).unwrap();
    let serialized = serde_json::to_value(report).unwrap();
    assert_eq!(serialized["signal"], event["signal"]);
    assert_eq!(serialized["arch"], event["arch"]);
    assert_eq!(serialized["osVersion"], event["osVersion"]);
    assert_eq!(serialized["fingerprint"], event["fingerprint"]);
    assert_eq!(serialized["stack"], event["stack"]);
}

#[test]
fn canonical_consent_identity_is_accepted_by_rust() {
    let consent = fixture("consent.grant.json");
    let identity = InstallationIdentity {
        installation_id: consent["installationId"].as_str().unwrap().into(),
        installation_key: consent["installationKey"].as_str().unwrap().into(),
    };
    assert!(crate::telemetry::consent::is_valid_identity(&identity));
}

#[test]
fn canonical_notice_verifies_in_rust_and_rejects_tampering() {
    let envelope = fixture("notice.envelope.json");
    let key_path = format!(
        "{}/../../contracts/collector/fixtures/notice.public-key.txt",
        env!("CARGO_MANIFEST_DIR")
    );
    let key = URL_SAFE_NO_PAD
        .decode(std::fs::read_to_string(key_path).unwrap().trim())
        .unwrap();
    let payload = URL_SAFE_NO_PAD
        .decode(envelope["payload"].as_str().unwrap())
        .unwrap();
    let signature = URL_SAFE_NO_PAD
        .decode(envelope["signature"].as_str().unwrap())
        .unwrap();
    let public_key = UnparsedPublicKey::new(&ED25519, &key);
    public_key.verify(&payload, &signature).unwrap();
    let mut tampered = payload.clone();
    tampered[0] ^= 1;
    assert!(public_key.verify(&tampered, &signature).is_err());
}
