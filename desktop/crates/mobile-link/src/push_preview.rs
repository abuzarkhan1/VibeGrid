//! Per-device encryption for the preview text of a push notification.
//!
//! The key is the phone's existing pairing identity: its certificate holds a
//! P-256 public key, and the private half stays on the phone. The desktop seals
//! each preview to one phone's public key, so Expo carries ciphertext and no
//! readable title, subtitle or body. The format is fixed here, shared by the
//! desktop that seals and the phone that opens:
//!
//! `version (1) || ephemeral public SEC1 (65) || nonce (12) || AES-256-GCM`
//!
//! sealed under HKDF-SHA256 with the two public keys as salt and
//! `vibegrid-push-preview/v1` as info, all base64. A phone without a registered
//! public key keeps receiving the generic fallback instead.

use base64::{engine::general_purpose::STANDARD, Engine};
use p256::{
    ecdh::diffie_hellman, elliptic_curve::sec1::ToSec1Point, pkcs8::DecodePrivateKey, PublicKey,
    SecretKey,
};
use ring::{
    aead,
    hkdf::{KeyType, Salt, HKDF_SHA256},
    rand::{SecureRandom, SystemRandom},
};

use crate::{decode, Identity, LinkResult};

/// The envelope's first byte. A phone refuses a version it cannot open.
pub const PREVIEW_VERSION: u8 = 1;
const INFO: &[u8] = b"vibegrid-push-preview/v1";
const PUBLIC_LEN: usize = 65;
const NONCE_LEN: usize = 12;
const TAG_LEN: usize = 16;
const HEADER_LEN: usize = 1 + PUBLIC_LEN;
/// Room for a title, a subtitle and a body, never a transcript.
pub const PLAINTEXT_LIMIT: usize = 4 * 1024;
const ENVELOPE_LIMIT: usize = 8 * 1024;

struct PreviewKeyLen;
impl KeyType for PreviewKeyLen {
    fn len(&self) -> usize {
        32
    }
}

/// The SEC1 public key in a device's pairing certificate, base64. An operator
/// can store this and seal previews without any part of the private key.
pub fn device_public_key(certificate: &str) -> LinkResult<String> {
    let der = decode(certificate).map_err(|_| "Invalid device certificate".to_string())?;
    let (rest, cert) =
        x509_parser::parse_x509_certificate(&der).map_err(|_| "Invalid device certificate")?;
    if !rest.is_empty() {
        return Err("Invalid device certificate".into());
    }
    let key = PublicKey::from_sec1_bytes(&cert.public_key().subject_public_key.data)
        .map_err(|_| "Invalid device key")?;
    Ok(STANDARD.encode(key.to_sec1_point(false).as_bytes()))
}

fn derive(shared: &[u8], recipient: &[u8], ephemeral: &[u8]) -> LinkResult<[u8; 32]> {
    let mut salt = Vec::with_capacity(recipient.len() + ephemeral.len());
    salt.extend_from_slice(recipient);
    salt.extend_from_slice(ephemeral);
    let prk = Salt::new(HKDF_SHA256, &salt).extract(shared);
    let okm = prk
        .expand(&[INFO], PreviewKeyLen)
        .map_err(|_| "Could not derive a preview key".to_string())?;
    let mut key = [0u8; 32];
    okm.fill(&mut key)
        .map_err(|_| "Could not derive a preview key".to_string())?;
    Ok(key)
}

/// A single-use scalar from the OS generator; a rejected one is retried.
fn random_secret(rng: &SystemRandom) -> LinkResult<SecretKey> {
    for _ in 0..2 {
        let mut bytes = [0u8; 32];
        rng.fill(&mut bytes)
            .map_err(|_| "Could not read a random key".to_string())?;
        if let Ok(secret) = SecretKey::from_slice(&bytes) {
            return Ok(secret);
        }
    }
    Err("Could not create a preview key".into())
}

fn random_nonce(rng: &SystemRandom) -> LinkResult<[u8; NONCE_LEN]> {
    let mut nonce = [0u8; NONCE_LEN];
    rng.fill(&mut nonce)
        .map_err(|_| "Could not read a random nonce".to_string())?;
    Ok(nonce)
}

/// Seal `plaintext` to one device's registered public key.
pub fn seal(recipient_sec1: &[u8], plaintext: &[u8]) -> LinkResult<String> {
    if plaintext.is_empty() || plaintext.len() > PLAINTEXT_LIMIT {
        return Err("Preview is too large".into());
    }
    if recipient_sec1.len() != PUBLIC_LEN {
        return Err("Invalid device key".into());
    }
    // Rejects a point that is not on P-256 before it becomes a DH peer.
    PublicKey::from_sec1_bytes(recipient_sec1).map_err(|_| "Invalid device key")?;
    let rng = SystemRandom::new();
    let secret = random_secret(&rng)?;
    let ephemeral_bytes = secret.public_key().to_sec1_point(false).as_bytes().to_vec();
    let recipient_bytes = recipient_sec1.to_vec();
    let shared = diffie_hellman(
        secret.to_nonzero_scalar(),
        PublicKey::from_sec1_bytes(&recipient_bytes)
            .map_err(|_| "Invalid device key")?
            .as_affine(),
    );
    let key = derive(
        shared.raw_secret_bytes(),
        &recipient_bytes,
        &ephemeral_bytes,
    )?;
    let nonce = random_nonce(&rng)?;
    let mut header = Vec::with_capacity(HEADER_LEN);
    header.push(PREVIEW_VERSION);
    header.extend_from_slice(&ephemeral_bytes);
    let unbound = aead::UnboundKey::new(&aead::AES_256_GCM, &key)
        .map_err(|_| "Invalid preview key".to_string())?;
    let cipher = aead::LessSafeKey::new(unbound);
    let mut ciphertext = plaintext.to_vec();
    cipher
        .seal_in_place_append_tag(
            aead::Nonce::assume_unique_for_key(nonce),
            aead::Aad::from(&header),
            &mut ciphertext,
        )
        .map_err(|_| "Could not seal the preview".to_string())?;
    let mut envelope = header;
    envelope.extend_from_slice(&nonce);
    envelope.extend_from_slice(&ciphertext);
    Ok(STANDARD.encode(envelope))
}

/// Open a preview with the phone's own pairing identity.
pub fn open(identity: &Identity, envelope: &str) -> LinkResult<String> {
    let bytes = decode(envelope).map_err(|_| "Invalid preview envelope".to_string())?;
    if bytes.len() > ENVELOPE_LIMIT
        || bytes.len() < HEADER_LEN + NONCE_LEN + TAG_LEN
        || bytes[0] != PREVIEW_VERSION
    {
        return Err("Invalid preview envelope".into());
    }
    let header = &bytes[..HEADER_LEN];
    let ephemeral_bytes = &header[1..];
    let nonce = &bytes[HEADER_LEN..HEADER_LEN + NONCE_LEN];
    let ciphertext = &bytes[HEADER_LEN + NONCE_LEN..];
    let secret = SecretKey::from_pkcs8_der(&decode(&identity.private_key)?)
        .map_err(|_| "Invalid device identity")?;
    let recipient_bytes = secret.public_key().to_sec1_point(false).as_bytes().to_vec();
    let peer =
        PublicKey::from_sec1_bytes(ephemeral_bytes).map_err(|_| "Invalid preview envelope")?;
    let shared = diffie_hellman(secret.to_nonzero_scalar(), peer.as_affine());
    let key = derive(shared.raw_secret_bytes(), &recipient_bytes, ephemeral_bytes)?;
    let unbound = aead::UnboundKey::new(&aead::AES_256_GCM, &key)
        .map_err(|_| "Invalid preview key".to_string())?;
    let cipher = aead::LessSafeKey::new(unbound);
    let mut buffer = ciphertext.to_vec();
    let plaintext = cipher
        .open_in_place(
            aead::Nonce::assume_unique_for_key(
                nonce.try_into().map_err(|_| "Invalid preview envelope")?,
            ),
            aead::Aad::from(header),
            &mut buffer,
        )
        .map_err(|_| "The preview is not for this device".to_string())?;
    String::from_utf8(plaintext.to_vec()).map_err(|_| "Invalid preview text".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key_of(identity: &Identity) -> Vec<u8> {
        STANDARD
            .decode(device_public_key(&identity.certificate).unwrap())
            .unwrap()
    }

    #[test]
    fn a_preview_opens_only_with_the_paired_identity() {
        let phone = Identity::generate().unwrap();
        let sealed = seal(
            &key_of(&phone),
            br#"{"title":"Fix the build","body":"Finished"}"#,
        )
        .unwrap();
        assert_eq!(
            open(&phone, &sealed).unwrap(),
            r#"{"title":"Fix the build","body":"Finished"}"#
        );
        let other = Identity::generate().unwrap();
        assert!(open(&other, &sealed).is_err());
    }

    #[test]
    fn a_tampered_or_old_envelope_is_refused() {
        let phone = Identity::generate().unwrap();
        let sealed = seal(&key_of(&phone), b"hello").unwrap();
        let mut bytes = STANDARD.decode(&sealed).unwrap();
        let last = bytes.len() - 1;
        bytes[last] ^= 1;
        assert!(open(&phone, &STANDARD.encode(bytes)).is_err());
        let mut old = STANDARD.decode(&sealed).unwrap();
        old[0] = PREVIEW_VERSION + 1;
        assert!(open(&phone, &STANDARD.encode(old)).is_err());
        assert!(open(&phone, "not base64!").is_err());
    }

    #[test]
    fn a_preview_cannot_be_oversized_or_empty() {
        let phone = Identity::generate().unwrap();
        let key = key_of(&phone);
        assert!(seal(&key, b"").is_err());
        assert!(seal(&key, &vec![b'a'; PLAINTEXT_LIMIT + 1]).is_err());
        assert!(seal(b"not a point", b"x").is_err());
        assert!(seal(&key[..64], b"x").is_err());
    }
}
