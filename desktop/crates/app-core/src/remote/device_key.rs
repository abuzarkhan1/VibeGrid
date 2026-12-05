//! The key that proves which device is asking.
//!
//! A machine credential today is a bearer token: whoever reads it can use it,
//! and nothing on the wire says the request came from the device that paired.
//! This module gives a device a P-256 keypair that never leaves the platform
//! keystore, publishes only its public half, and signs every request so the host
//! can tell a real device from a copy of its token.
//!
//! The shapes are deliberately plain — a JWK and a signature, no token format —
//! because both ends of this link are ours. What binds a proof is:
//!
//! * the **method** and the **body**: a proof for one request cannot be moved to
//!   another (the same reasoning as DPoP's `htu`/`htm`/`ath`),
//! * the **host**: the environment id is part of what is signed, so a proof
//!   addressed to one machine is not accepted by another,
//! * the **moment**: `iat` is checked against a small window, and `jti` is
//!   remembered so a proof is not replayable inside it.
//!
//! The private key is stored as PKCS#8 in the OS keyring, under its own service
//! so a credential rotation never touches it.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use p256::ecdsa::signature::{Signer, Verifier};
use p256::ecdsa::{Signature, SigningKey, VerifyingKey};
use p256::pkcs8::{DecodePrivateKey, EncodePrivateKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

/// Bumped only if the signed string changes shape.
pub const PROOF_VERSION: &str = "vibegrid-req/v1";
/// How far a proof's `iat` may be from the host's clock, each way.
pub const PROOF_WINDOW_SECS: i64 = 60;
const KEYRING_SERVICE: &str = "com.vibegrid.device";

/// The public half, as a JWK. `x` and `y` are base64url without padding, which
/// is what RFC 7518 requires and what a JWK thumbprint is defined over.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct DevicePublicJwk {
    pub kty: String,
    pub crv: String,
    pub x: String,
    pub y: String,
}

impl DevicePublicJwk {
    /// RFC 7638 thumbprint: SHA-256 over the required members in lexicographic
    /// order, base64url. This is the device's id on the host — not the token.
    pub fn thumbprint(&self) -> String {
        let canonical = format!(
            "{{\"crv\":\"{}\",\"kty\":\"{}\",\"x\":\"{}\",\"y\":\"{}\"}}",
            self.crv, self.kty, self.x, self.y
        );
        URL_SAFE_NO_PAD.encode(Sha256::digest(canonical.as_bytes()))
    }

    /// Rejects anything the host cannot verify. A key that is not an EC P-256
    /// point is a client that should re-pair, not a request to half-accept.
    pub fn validate(&self) -> Result<(), String> {
        if self.kty != "EC" || self.crv != "P-256" {
            return Err("Device key must be an EC P-256 key".into());
        }
        for (name, value) in [("x", &self.x), ("y", &self.y)] {
            let bytes = URL_SAFE_NO_PAD
                .decode(value)
                .map_err(|_| format!("Device key {name} is not base64url"))?;
            if bytes.len() != 32 {
                return Err(format!("Device key {name} must be 32 bytes"));
            }
        }
        self.verifying_key().map(|_| ())
    }

    fn verifying_key(&self) -> Result<VerifyingKey, String> {
        let x = URL_SAFE_NO_PAD
            .decode(&self.x)
            .map_err(|_| "Device key x is not base64url".to_string())?;
        let y = URL_SAFE_NO_PAD
            .decode(&self.y)
            .map_err(|_| "Device key y is not base64url".to_string())?;
        let mut point = vec![0x04];
        point.extend_from_slice(&x);
        point.extend_from_slice(&y);
        VerifyingKey::from_sec1_bytes(&point).map_err(|_| "Device key is not a P-256 point".into())
    }
}

/// One device's signing key.
#[derive(Clone)]
pub struct DeviceKey {
    signing: SigningKey,
    public: DevicePublicJwk,
}

impl std::fmt::Debug for DeviceKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("DeviceKey")
    }
}

impl DeviceKey {
    /// A fresh keypair. The private half is only ever exported into the keystore.
    pub fn generate() -> Self {
        // Drawn from the same OS entropy source the rest of the app uses. A
        // scalar outside the curve's range is rejected by `from_bytes`; the odds
        // are about 2^-128, so a fresh draw is the honest recovery.
        loop {
            let bytes: [u8; 32] = rand::random();
            if let Ok(signing) = SigningKey::from_bytes((&bytes).into()) {
                return Self::from_signing(signing);
            }
        }
    }

    fn from_signing(signing: SigningKey) -> Self {
        let point = signing.verifying_key().to_sec1_point(false);
        let public = DevicePublicJwk {
            kty: "EC".into(),
            crv: "P-256".into(),
            x: URL_SAFE_NO_PAD.encode(point.x().map(|x| x.as_slice()).unwrap_or_default()),
            y: URL_SAFE_NO_PAD.encode(point.y().map(|y| y.as_slice()).unwrap_or_default()),
        };
        Self { signing, public }
    }

    pub fn public(&self) -> &DevicePublicJwk {
        &self.public
    }

    pub fn thumbprint(&self) -> String {
        self.public.thumbprint()
    }

    /// The private half, for the keystore. PKCS#8 in base64.
    pub fn to_secret(&self) -> Result<String, String> {
        let der = self
            .signing
            .to_pkcs8_der()
            .map_err(|_| "Device key could not be exported")?;
        Ok(URL_SAFE_NO_PAD.encode(der.as_bytes()))
    }

    pub fn from_secret(secret: &str) -> Result<Self, String> {
        let der = URL_SAFE_NO_PAD
            .decode(secret.trim())
            .map_err(|_| "Stored device key is not valid".to_string())?;
        let signing = SigningKey::from_pkcs8_der(&der)
            .map_err(|_| "Stored device key is not valid".to_string())?;
        Ok(Self::from_signing(signing))
    }

    /// Sign one request. `body` is the exact request text the host will hash.
    pub fn sign_request(
        &self,
        method: &str,
        body: &str,
        environment_id: &str,
        at: i64,
        jti: &str,
    ) -> String {
        let message = proof_message(method, body, environment_id, at, jti);
        let signature: Signature = self.signing.sign(message.as_bytes());
        URL_SAFE_NO_PAD.encode(signature.to_bytes())
    }
}

/// What a proof says, and the signature over it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeviceProof {
    /// The moment it was made, in seconds since the Unix epoch.
    pub iat: i64,
    /// Unique per proof, so one inside the window cannot be replayed.
    pub jti: String,
    /// base64url of the 64-byte `r||s` signature (P1363).
    pub sig: String,
}

impl DeviceProof {
    /// The string both ends sign. A golden test on each side holds them together.
    pub fn message(method: &str, body: &str, environment_id: &str, iat: i64, jti: &str) -> String {
        proof_message(method, body, environment_id, iat, jti)
    }
}

fn proof_message(method: &str, body: &str, environment_id: &str, iat: i64, jti: &str) -> String {
    format!(
        "{PROOF_VERSION}\n{method}\n{}\n{environment_id}\n{iat}\n{jti}",
        hex(&Sha256::digest(body.as_bytes()))
    )
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Verify one proof against the key its device paired with.
pub fn verify_proof(
    public: &DevicePublicJwk,
    method: &str,
    body: &str,
    environment_id: &str,
    proof: &DeviceProof,
    now: i64,
) -> Result<(), String> {
    let drift = (now - proof.iat).abs();
    if drift > PROOF_WINDOW_SECS {
        return Err(
            "This request was signed too long ago. Check the clocks on both computers.".into(),
        );
    }
    let signature = URL_SAFE_NO_PAD
        .decode(proof.sig.trim())
        .map_err(|_| "This request's signature is not valid".to_string())?;
    let signature = Signature::from_slice(&signature)
        .map_err(|_| "This request's signature is not valid".to_string())?;
    let key = public.verifying_key()?;
    key.verify(
        proof_message(method, body, environment_id, proof.iat, &proof.jti).as_bytes(),
        &signature,
    )
    .map_err(|_| "This request was not signed by this device. Pair it again.".to_string())
}

/// Where a device key lives. Separate from [`crate::remote::MachineTokens`] so a
/// credential rotation never rewrites the key, and so the key survives a
/// re-pair only when the device keeps it.
pub trait DeviceKeys: Send + Sync {
    fn get(&self, machine_id: &str) -> Result<Option<String>, String>;
    fn set(&self, machine_id: &str, secret: &str) -> Result<(), String>;
    fn delete(&self, machine_id: &str) -> Result<(), String>;
}

pub struct KeyringDeviceKeys;

impl KeyringDeviceKeys {
    fn entry(machine_id: &str) -> Result<keyring::Entry, String> {
        keyring::Entry::new(KEYRING_SERVICE, machine_id)
            .map_err(|_| "The OS keyring is unavailable.".to_string())
    }
}

impl DeviceKeys for KeyringDeviceKeys {
    fn get(&self, machine_id: &str) -> Result<Option<String>, String> {
        match Self::entry(machine_id)?.get_password() {
            Ok(secret) => Ok(Some(secret)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err("The device key could not be read from the OS keyring.".into()),
        }
    }
    fn set(&self, machine_id: &str, secret: &str) -> Result<(), String> {
        Self::entry(machine_id)?
            .set_password(secret)
            .map_err(|_| "The device key could not be saved to the OS keyring.".to_string())
    }
    fn delete(&self, machine_id: &str) -> Result<(), String> {
        match Self::entry(machine_id)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err("The device key could not be deleted from the OS keyring.".into()),
        }
    }
}

/// Process-local keys, for tests and hosts without an OS keyring.
#[derive(Clone, Default)]
pub struct MemoryDeviceKeys {
    secrets: std::sync::Arc<std::sync::Mutex<std::collections::HashMap<String, String>>>,
}

impl DeviceKeys for MemoryDeviceKeys {
    fn get(&self, machine_id: &str) -> Result<Option<String>, String> {
        Ok(self
            .secrets
            .lock()
            .map_err(|_| "The device key store is unavailable.".to_string())?
            .get(machine_id)
            .cloned())
    }
    fn set(&self, machine_id: &str, secret: &str) -> Result<(), String> {
        self.secrets
            .lock()
            .map_err(|_| "The device key store is unavailable".to_string())?
            .insert(machine_id.to_string(), secret.to_string());
        Ok(())
    }
    fn delete(&self, machine_id: &str) -> Result<(), String> {
        self.secrets
            .lock()
            .map_err(|_| "The device key store is unavailable".to_string())?
            .remove(machine_id);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn now() -> i64 {
        1_700_000_000
    }

    #[test]
    fn a_generated_key_publishes_only_its_public_half() {
        let key = DeviceKey::generate();
        let public = key.public();
        assert_eq!(public.kty, "EC");
        assert_eq!(public.crv, "P-256");
        public.validate().unwrap();
        // The secret never appears in what is published.
        let published = serde_json::to_string(public).unwrap();
        let secret = key.to_secret().unwrap();
        assert!(!published.contains(&secret));
        assert!(!published.contains("private"));
        assert_eq!(format!("{key:?}"), "DeviceKey");
    }

    #[test]
    fn a_key_round_trips_through_the_keystore() {
        let key = DeviceKey::generate();
        let restored = DeviceKey::from_secret(&key.to_secret().unwrap()).unwrap();
        assert_eq!(restored.public(), key.public());
        assert_eq!(restored.thumbprint(), key.thumbprint());
        assert!(DeviceKey::from_secret("not-a-key").is_err());
        // A key that is valid base64url but not PKCS#8 is refused, not guessed.
        assert!(DeviceKey::from_secret(
            &base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(b"junk")
        )
        .is_err());
    }

    #[test]
    fn the_thumbprint_is_the_documented_rfc_7638_digest() {
        // A fixed key gives a fixed thumbprint; the host computes the same value
        // from the JWK alone, so this is the number they must agree on.
        let jwk = DevicePublicJwk {
            kty: "EC".into(),
            crv: "P-256".into(),
            x: "f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU".into(),
            y: "x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0".into(),
        };
        // The same fixed key and expected value are asserted in
        // `host/deviceProof.test.ts`; that number is the device's id on the host.
        assert_eq!(
            jwk.thumbprint(),
            "oKIywvGUpTVTyxMQ3bwIIeQUudfr_CkLMjCE19ECD-U"
        );
        assert_eq!(jwk.thumbprint().len(), 43);
    }

    #[test]
    fn the_signed_string_is_the_one_the_host_rebuilds() {
        // Golden: the host's builder is tested against this same literal, so a
        // change on either side fails here rather than as "not signed by this
        // device" at run time.
        assert_eq!(
            DeviceProof::message(
                "files.create",
                r#"{"path":"/a"}"#,
                "env-1",
                1_700_000_000,
                "j-1"
            ),
            "vibegrid-req/v1\nfiles.create\n\
             b755d9a3d6caddc4f07594cbcbe6b07990d8787d03ff3ebb01c91899f8bddd5f\n\
             env-1\n1700000000\nj-1"
        );
    }

    #[test]
    fn a_proof_holds_only_for_the_request_it_was_made_for() {
        let key = DeviceKey::generate();
        let body = r#"{"path":"/a"}"#;
        let proof = DeviceProof {
            iat: now(),
            jti: "j-1".into(),
            sig: key.sign_request("files.create", body, "env-1", now(), "j-1"),
        };
        verify_proof(key.public(), "files.create", body, "env-1", &proof, now()).unwrap();

        // Another method, another body, another host: all refused.
        for (method, other_body, environment) in [
            ("files.write", body, "env-1"),
            ("files.create", r#"{"path":"/b"}"#, "env-1"),
            ("files.create", body, "env-2"),
        ] {
            assert!(
                verify_proof(key.public(), method, other_body, environment, &proof, now()).is_err(),
                "{method} {other_body} {environment}"
            );
        }
    }

    #[test]
    fn a_proof_expires_and_a_foreign_key_is_refused() {
        let key = DeviceKey::generate();
        let proof = DeviceProof {
            iat: now(),
            jti: "j-1".into(),
            sig: key.sign_request("files.list", "{}", "env-1", now(), "j-1"),
        };
        assert!(verify_proof(
            key.public(),
            "files.list",
            "{}",
            "env-1",
            &proof,
            now() + PROOF_WINDOW_SECS + 1
        )
        .unwrap_err()
        .contains("signed too long ago"));
        assert!(verify_proof(
            DeviceKey::generate().public(),
            "files.list",
            "{}",
            "env-1",
            &proof,
            now()
        )
        .is_err());
    }

    #[test]
    fn a_key_that_is_not_a_p256_point_is_not_accepted() {
        let mut jwk = DeviceKey::generate().public().clone();
        jwk.y = URL_SAFE_NO_PAD.encode([0u8; 32]);
        assert!(jwk.validate().is_err());
        let mut wrong_curve = DeviceKey::generate().public().clone();
        wrong_curve.crv = "P-384".into();
        assert!(wrong_curve.validate().is_err());
    }
}
