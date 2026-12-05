//! AES-256-GCM sealing and the scrypt master-password derivation. AAD is
//! constant per file kind so a key envelope can never decrypt vault data.

use aes_gcm::aead::{rand_core::RngCore, Aead, OsRng, Payload};
use aes_gcm::{Aes256Gcm, KeyInit, Nonce};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use zeroize::Zeroizing;

pub const KEY_AAD: &[u8] = b"vibegrid-browser-vault-key-v1";
pub const DATA_AAD: &[u8] = b"vibegrid-browser-vault-data-v1";
pub const KEY_LEN: usize = 32;
pub const SALT_LEN: usize = 16;
pub const IV_LEN: usize = 12;
pub const TAG_LEN: usize = 16;

const MAX_PASSWORD_BYTES: usize = 1024;
const SCRYPT_LOG_N: u8 = 17;
const SCRYPT_R: u32 = 8;
const SCRYPT_P: u32 = 1;

#[derive(Clone)]
pub struct Sealed {
    pub iv: [u8; IV_LEN],
    pub tag: [u8; TAG_LEN],
    pub data: Vec<u8>,
}

pub fn random_bytes<const N: usize>() -> [u8; N] {
    let mut bytes = [0u8; N];
    OsRng.fill_bytes(&mut bytes);
    bytes
}

pub fn seal(key: &[u8; KEY_LEN], aad: &[u8], plaintext: &[u8]) -> Result<Sealed, String> {
    let iv = random_bytes::<IV_LEN>();
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| "Vault key is invalid.")?;
    let encrypted = cipher
        .encrypt(
            Nonce::from_slice(&iv),
            Payload {
                msg: plaintext,
                aad,
            },
        )
        .map_err(|_| "Vault encryption failed.")?;
    if encrypted.len() < TAG_LEN {
        return Err("Vault encryption failed.".into());
    }
    let (data, tag) = encrypted.split_at(encrypted.len() - TAG_LEN);
    let mut tag_bytes = [0u8; TAG_LEN];
    tag_bytes.copy_from_slice(tag);
    Ok(Sealed {
        iv,
        tag: tag_bytes,
        data: data.to_vec(),
    })
}

pub fn open(key: &[u8; KEY_LEN], aad: &[u8], sealed: &Sealed) -> Result<Vec<u8>, String> {
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| "Vault key is invalid.")?;
    let mut payload = sealed.data.clone();
    payload.extend_from_slice(&sealed.tag);
    cipher
        .decrypt(
            Nonce::from_slice(&sealed.iv),
            Payload { msg: &payload, aad },
        )
        .map_err(|_| "Vault data could not be decrypted.".into())
}

pub fn derive_password_key(
    password: &str,
    salt: &[u8; SALT_LEN],
) -> Result<Zeroizing<[u8; KEY_LEN]>, String> {
    if password.is_empty() || password.len() > MAX_PASSWORD_BYTES {
        return Err("Invalid master password.".into());
    }
    let params = scrypt::Params::new(SCRYPT_LOG_N, SCRYPT_R, SCRYPT_P, KEY_LEN)
        .map_err(|_| "Master password verification failed.")?;
    let mut key = Zeroizing::new([0u8; KEY_LEN]);
    scrypt::scrypt(password.as_bytes(), salt, &params, key.as_mut())
        .map_err(|_| "Master password verification failed.")?;
    Ok(key)
}

pub fn encode_b64(value: &[u8]) -> String {
    STANDARD.encode(value)
}

/// Rejects anything but the one canonical encoding of a value of `length`
/// bytes, so a malformed envelope cannot smuggle a shorter or re-encoded key.
pub fn decode_b64(value: &str, length: usize) -> Result<Vec<u8>, String> {
    let bytes = decode_b64_bytes(value)?;
    if bytes.len() != length {
        return Err("Invalid vault key envelope.".into());
    }
    Ok(bytes)
}

pub fn decode_b64_bytes(value: &str) -> Result<Vec<u8>, String> {
    let bytes = STANDARD
        .decode(value)
        .map_err(|_| "Invalid vault key envelope.")?;
    if STANDARD.encode(&bytes) != value {
        return Err("Invalid vault key envelope.".into());
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sealed_payloads_round_trip() {
        let key = random_bytes::<KEY_LEN>();
        let sealed = seal(&key, DATA_AAD, b"{\"records\":[]}").unwrap();
        assert_eq!(open(&key, DATA_AAD, &sealed).unwrap(), b"{\"records\":[]}");
        assert!(!sealed.iv.iter().all(|byte| *byte == 0));
    }

    #[test]
    fn a_different_key_cannot_open() {
        let sealed = seal(&random_bytes::<KEY_LEN>(), DATA_AAD, b"secret").unwrap();
        assert!(open(&random_bytes::<KEY_LEN>(), DATA_AAD, &sealed).is_err());
    }

    #[test]
    fn a_tampered_tag_fails() {
        let key = random_bytes::<KEY_LEN>();
        let mut sealed = seal(&key, DATA_AAD, b"secret").unwrap();
        sealed.tag[0] ^= 1;
        assert!(open(&key, DATA_AAD, &sealed).is_err());
    }

    #[test]
    fn a_tampered_iv_fails() {
        let key = random_bytes::<KEY_LEN>();
        let mut sealed = seal(&key, DATA_AAD, b"secret").unwrap();
        sealed.iv[0] ^= 1;
        assert!(open(&key, DATA_AAD, &sealed).is_err());
    }

    #[test]
    fn aad_domains_do_not_interchange() {
        let key = random_bytes::<KEY_LEN>();
        let sealed = seal(&key, KEY_AAD, b"wrapped key").unwrap();
        assert!(open(&key, DATA_AAD, &sealed).is_err());
    }

    #[test]
    fn base64_decoding_requires_canonical_padding_and_bits() {
        assert!(decode_b64("AA", 1).is_err());
        assert!(decode_b64("AA==", 2).is_err());
        assert!(decode_b64("AB==", 1).is_err());
        assert!(decode_b64("", 1).is_err());
        assert_eq!(decode_b64("AA==", 1).unwrap(), vec![0]);
        assert_eq!(decode_b64("AQ==", 1).unwrap(), vec![1]);
        assert!(decode_b64_bytes("AB==").is_err());
        assert_eq!(decode_b64_bytes("AQID").unwrap(), vec![1, 2, 3]);
    }

    #[test]
    fn password_derivation_is_deterministic_and_salted() {
        let salt = random_bytes::<SALT_LEN>();
        let first = derive_password_key("correct horse battery", &salt).unwrap();
        let second = derive_password_key("correct horse battery", &salt).unwrap();
        assert_eq!(*first, *second);
        let other = random_bytes::<SALT_LEN>();
        assert_ne!(
            *first,
            *derive_password_key("correct horse battery", &other).unwrap()
        );
        assert_ne!(
            *first,
            *derive_password_key("wrong horse battery", &salt).unwrap()
        );
    }

    #[test]
    fn password_rules_reject_empty_and_oversized() {
        let salt = random_bytes::<SALT_LEN>();
        assert!(derive_password_key("", &salt).is_err());
        assert!(derive_password_key(&"x".repeat(1025), &salt).is_err());
    }

    #[test]
    fn random_keys_do_not_repeat() {
        assert_ne!(random_bytes::<KEY_LEN>(), random_bytes::<KEY_LEN>());
    }

    /// NIST / McGrew-Viega AES-256-GCM known-answer: all-zero key and nonce,
    /// empty plaintext and AAD. Pins the cipher to the published tag rather
    /// than to our own round-trip.
    #[test]
    fn aes_gcm_matches_the_published_zero_vector() {
        let key = [0u8; KEY_LEN];
        let iv = [0u8; IV_LEN];
        let expected_tag = [
            0x53, 0x0f, 0x8a, 0xfb, 0xc7, 0x45, 0x36, 0xb9, 0xa9, 0x63, 0xb4, 0xf1, 0xc4, 0xcb,
            0x73, 0x8b,
        ];
        let cipher = Aes256Gcm::new_from_slice(&key).unwrap();
        let sealed = cipher
            .encrypt(Nonce::from_slice(&iv), Payload { msg: b"", aad: b"" })
            .unwrap();
        assert_eq!(sealed, expected_tag);

        let known = Sealed {
            iv,
            tag: expected_tag,
            data: Vec::new(),
        };
        assert_eq!(open(&key, b"", &known).unwrap(), b"");
        let mut bad = known.clone();
        bad.tag[0] ^= 1;
        assert!(open(&key, b"", &bad).is_err());
    }

    /// RFC 7914 §12 scrypt known-answer (P="", S="", N=16, r=1, p=1, dkLen=64).
    #[test]
    fn scrypt_matches_rfc_7914_vector() {
        let params = scrypt::Params::new(4, 1, 1, 64).unwrap();
        let mut output = [0u8; 64];
        scrypt::scrypt(b"", b"", &params, &mut output).unwrap();
        let expected = [
            0x77, 0xd6, 0x57, 0x62, 0x38, 0x65, 0x7b, 0x20, 0x3b, 0x19, 0xca, 0x42, 0xc1, 0x8a,
            0x04, 0x97, 0xf1, 0x6b, 0x48, 0x44, 0xe3, 0x07, 0x4a, 0xe8, 0xdf, 0xdf, 0xfa, 0x3f,
            0xed, 0xe2, 0x14, 0x42, 0xfc, 0xd0, 0x06, 0x9d, 0xed, 0x09, 0x48, 0xf8, 0x32, 0x6a,
            0x75, 0x3a, 0x0f, 0xc8, 0x1f, 0x17, 0xe8, 0xd3, 0xe0, 0xfb, 0x2e, 0x0d, 0x36, 0x28,
            0xcf, 0x35, 0xe2, 0x0c, 0x38, 0xd1, 0x89, 0x06,
        ];
        assert_eq!(output, expected);
    }
}
