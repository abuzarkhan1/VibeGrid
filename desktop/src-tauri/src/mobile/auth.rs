use std::collections::{HashMap, VecDeque};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use ring::rand::{SecureRandom, SystemRandom};
use ring::{aead, digest, hmac, signature};
use serde::Serialize;
use serde_json::{json, Value};

use super::protocol::{Failure, PairPoll, PairStart, PublicJwk, MAJOR};

pub const INVITE_TTL_MS: i64 = 5 * 60 * 1000;
pub const CHALLENGE_TTL_MS: i64 = 60 * 1000;
pub const TOKEN_TTL_MS: i64 = 10 * 60 * 1000;
const WINDOW_MS: i64 = 60 * 1000;
const SOURCE_ATTEMPTS: usize = 5;
const HOST_ATTEMPTS: usize = 20;
const WRONG_CODES: u32 = 5;
const MAX_CHALLENGES: usize = 64;
const MAX_TOKENS: usize = 256;
const WORDS: [&str; 64] = [
    "amber", "anchor", "apple", "arrow", "badge", "beach", "bridge", "cabin", "candle", "canyon",
    "cedar", "circle", "cloud", "copper", "coral", "cotton", "delta", "desert", "eagle", "ember",
    "falcon", "feather", "forest", "garden", "ginger", "glacier", "harbor", "hazel", "island",
    "ivory", "jacket", "jungle", "kettle", "ladder", "lantern", "lemon", "marble", "meadow",
    "mirror", "needle", "ocean", "olive", "orbit", "paper", "pebble", "pepper", "planet",
    "prairie", "quartz", "ribbon", "river", "rocket", "saddle", "silver", "summit", "thunder",
    "timber", "tulip", "valley", "velvet", "walnut", "willow", "window", "winter",
];

pub fn random_bytes(length: usize) -> Vec<u8> {
    let mut bytes = vec![0; length];
    SystemRandom::new()
        .fill(&mut bytes)
        .expect("the operating system random source is available");
    bytes
}

pub fn random_id(length: usize) -> String {
    URL_SAFE_NO_PAD.encode(random_bytes(length))
}

pub fn hash(value: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(digest::digest(&digest::SHA256, value))
}

pub fn hex(value: &[u8]) -> String {
    value.iter().map(|byte| format!("{byte:02x}")).collect()
}

pub fn sha256_hex(value: &[u8]) -> String {
    hex(digest::digest(&digest::SHA256, value).as_ref())
}

fn same(left: &str, right: &str) -> bool {
    let key = hmac::Key::new(hmac::HMAC_SHA256, b"vibegrid-compare");
    let tag = hmac::sign(&key, left.as_bytes());
    hmac::verify(&key, right.as_bytes(), tag.as_ref()).is_ok()
}

fn random_code() -> String {
    const ALPHABET: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    random_bytes(10)
        .into_iter()
        .map(|byte| ALPHABET[(byte & 31) as usize] as char)
        .collect()
}

pub struct Sealer {
    key: aead::LessSafeKey,
    mac: hmac::Key,
}

impl Sealer {
    pub fn new(secret: &[u8]) -> Self {
        let root = hmac::Key::new(hmac::HMAC_SHA256, secret);
        let seal = hmac::sign(&root, b"vibegrid-mobile-seal");
        let mac = hmac::sign(&root, b"vibegrid-mobile-mac");
        let key = aead::UnboundKey::new(&aead::AES_256_GCM, seal.as_ref())
            .expect("an HMAC-SHA256 tag is a valid AES-256 key");
        Self {
            key: aead::LessSafeKey::new(key),
            mac: hmac::Key::new(hmac::HMAC_SHA256, mac.as_ref()),
        }
    }

    fn tag(&self, purpose: &str, parts: &[&[u8]]) -> hmac::Tag {
        let mut context = hmac::Context::with_key(&self.mac);
        for part in std::iter::once(&purpose.as_bytes()).chain(parts) {
            context.update(&(part.len() as u64).to_be_bytes());
            context.update(part);
        }
        context.sign()
    }

    pub fn id(&self, purpose: &str, value: &str) -> String {
        URL_SAFE_NO_PAD.encode(&self.tag(purpose, &[value.as_bytes()]).as_ref()[..18])
    }

    pub fn seal(&self, scope: &str, value: &str) -> String {
        let tag = self.tag("nonce", &[scope.as_bytes(), value.as_bytes()]);
        let mut nonce = [0u8; 12];
        nonce.copy_from_slice(&tag.as_ref()[..12]);
        let mut data = value.as_bytes().to_vec();
        self.key
            .seal_in_place_append_tag(
                aead::Nonce::assume_unique_for_key(nonce),
                aead::Aad::from(scope.as_bytes()),
                &mut data,
            )
            .expect("a short identifier can be sealed");
        let mut out = nonce.to_vec();
        out.extend(data);
        URL_SAFE_NO_PAD.encode(out)
    }

    pub fn open(&self, scope: &str, sealed: &str) -> Option<String> {
        let bytes = URL_SAFE_NO_PAD.decode(sealed).ok()?;
        if bytes.len() < 12 {
            return None;
        }
        let nonce = aead::Nonce::try_assume_unique_for_key(&bytes[..12]).ok()?;
        let mut data = bytes[12..].to_vec();
        let plain = self
            .key
            .open_in_place(nonce, aead::Aad::from(scope.as_bytes()), &mut data)
            .ok()?;
        String::from_utf8(plain.to_vec()).ok()
    }
}

pub struct Ids<'a> {
    pub sealer: &'a Sealer,
    project: &'a str,
    session: Option<&'a str>,
}

impl<'a> Ids<'a> {
    pub fn new(sealer: &'a Sealer, project: &'a str, session: Option<&'a str>) -> Self {
        Self {
            sealer,
            project,
            session,
        }
    }

    pub fn seal(&self, relative: &str) -> String {
        match self.session {
            Some(session) => self
                .sealer
                .seal(self.project, &format!("session:{session}:{relative}")),
            None => self.sealer.seal(self.project, relative),
        }
    }

    pub fn open(sealer: &Sealer, project: &str, id: &str) -> Option<(Option<String>, String)> {
        let value = sealer.open(project, id)?;
        match value.strip_prefix("session:") {
            Some(rest) => {
                let (session, relative) = rest.split_once(':')?;
                Some((Some(session.into()), relative.into()))
            }
            None => Some((None, value)),
        }
    }
}

pub fn thumbprint(jwk: &PublicJwk) -> String {
    hash(
        format!(
            "{{\"crv\":\"{}\",\"kty\":\"{}\",\"x\":\"{}\",\"y\":\"{}\"}}",
            jwk.crv, jwk.kty, jwk.x, jwk.y
        )
        .as_bytes(),
    )
}

pub fn comparison_words(nonce: &str, jwk: &PublicJwk, host: &str) -> Vec<&'static str> {
    let seed = digest::digest(
        &digest::SHA256,
        format!("vibegrid-words/v1\n{nonce}\n{}\n{host}", thumbprint(jwk)).as_bytes(),
    );
    seed.as_ref()[..4]
        .iter()
        .map(|byte| WORDS[(byte & 63) as usize])
        .collect()
}

fn point(jwk: &PublicJwk) -> Result<Vec<u8>, Failure> {
    let mut point = vec![4];
    for part in [&jwk.x, &jwk.y] {
        let bytes = URL_SAFE_NO_PAD.decode(part).map_err(|_| Failure::INVALID)?;
        if bytes.len() != 32 {
            return Err(Failure::INVALID);
        }
        point.extend(bytes);
    }
    p256_point(&point)?;
    Ok(point)
}

fn p256_point(point: &[u8]) -> Result<(), Failure> {
    let private = ring::agreement::EphemeralPrivateKey::generate(
        &ring::agreement::ECDH_P256,
        &SystemRandom::new(),
    )
    .map_err(|_| Failure::INTERNAL)?;
    let peer = ring::agreement::UnparsedPublicKey::new(&ring::agreement::ECDH_P256, point);
    ring::agreement::agree_ephemeral(private, &peer, |_| ()).map_err(|_| Failure::INVALID)
}

pub fn proof_message(host: &str, device: &str, audience: &str, nonce: &str) -> String {
    format!("vibegrid-mobile/v1\n{host}\n{device}\n{audience}\n{nonce}")
}

pub fn verify_proof(jwk: &str, message: &str, signed: &str) -> bool {
    let Ok(jwk) = serde_json::from_str::<PublicJwk>(jwk) else {
        return false;
    };
    let (Ok(point), Ok(signed)) = (point(&jwk), URL_SAFE_NO_PAD.decode(signed)) else {
        return false;
    };
    signature::UnparsedPublicKey::new(&signature::ECDSA_P256_SHA256_ASN1, point)
        .verify(message.as_bytes(), &signed)
        .is_ok()
}

struct Invite {
    id: String,
    secret: String,
    code: String,
    expires: i64,
    wrong: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PendingState {
    Pending,
    Denied,
    Cancelled,
    Approved,
    Expired,
}

pub struct Pending {
    pub id: String,
    poll: String,
    pub words: Vec<&'static str>,
    pub jwk: PublicJwk,
    pub label: String,
    pub expires: i64,
    pub state: PendingState,
    pub device: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InviteView {
    pub invite_id: String,
    pub code: String,
    pub payload: String,
    pub origin: String,
    pub expires_at: i64,
}

#[derive(Default)]
pub struct Pairing {
    invite: Option<Invite>,
    pub pending: Option<Pending>,
    attempts: VecDeque<(i64, String)>,
    challenges: HashMap<String, (String, i64)>,
    tokens: HashMap<String, (String, i64)>,
}

impl Pairing {
    pub fn invite(&mut self, host: &str, origin: &str, now: i64) -> InviteView {
        let id = random_id(12);
        let secret = random_id(32);
        let code = random_code();
        self.invite = Some(Invite {
            id: id.clone(),
            secret: hash(secret.as_bytes()),
            code: hash(code.as_bytes()),
            expires: now + INVITE_TTL_MS,
            wrong: 0,
        });
        InviteView {
            payload: json!({"v": MAJOR, "h": host, "o": origin, "i": id, "s": secret}).to_string(),
            invite_id: id,
            code,
            origin: origin.to_string(),
            expires_at: now + INVITE_TTL_MS,
        }
    }

    pub fn cancel_invite(&mut self) {
        self.invite = None;
    }

    pub fn invite_open(&self, now: i64) -> bool {
        self.invite
            .as_ref()
            .is_some_and(|invite| invite.expires > now)
    }

    fn throttle(&mut self, source: &str, now: i64) -> Result<(), Failure> {
        while self
            .attempts
            .front()
            .is_some_and(|(at, _)| now - at >= WINDOW_MS)
        {
            self.attempts.pop_front();
        }
        let mine: Vec<i64> = self
            .attempts
            .iter()
            .filter(|(_, from)| from == source)
            .map(|(at, _)| *at)
            .collect();
        let oldest = if mine.len() >= SOURCE_ATTEMPTS {
            mine.first().copied()
        } else if self.attempts.len() >= HOST_ATTEMPTS {
            self.attempts.front().map(|(at, _)| *at)
        } else {
            None
        };
        if let Some(oldest) = oldest {
            return Err(
                Failure::new(429, "throttled").retry((WINDOW_MS - (now - oldest)).max(1000) as u64)
            );
        }
        self.attempts.push_back((now, source.to_string()));
        Ok(())
    }

    pub fn start(
        &mut self,
        host: &str,
        host_name: &str,
        source: &str,
        request: PairStart,
        now: i64,
    ) -> Result<Value, Failure> {
        self.throttle(source, now)?;
        request.validate()?;
        point(&request.public_jwk)?;
        self.expire(now);
        if self
            .pending
            .as_ref()
            .is_some_and(|pending| pending.state == PendingState::Pending)
        {
            return Err(Failure::new(409, "pairing_busy"));
        }
        let Some(invite) = self.invite.as_mut() else {
            return Err(Failure::new(410, "invite_expired"));
        };
        let valid = match (&request.code, &request.invite_id, &request.secret) {
            (Some(code), _, _) => same(&hash(code.as_bytes()), &invite.code),
            (None, Some(id), Some(secret)) => {
                same(id, &invite.id) && same(&hash(secret.as_bytes()), &invite.secret)
            }
            _ => false,
        };
        if !valid {
            invite.wrong += 1;
            if invite.wrong >= WRONG_CODES {
                self.invite = None;
                return Err(Failure::new(410, "invite_locked"));
            }
            return Err(Failure::new(403, "invite_invalid"));
        }
        let expires = invite.expires;
        self.invite = None;
        let nonce = random_id(24);
        let poll = random_id(32);
        let id = random_id(12);
        let words = comparison_words(&nonce, &request.public_jwk, host);
        let answer = json!({
            "pendingId": id,
            "pollSecret": poll,
            "nonce": nonce,
            "words": words,
            "expiresAt": expires,
            "hostId": host,
            "hostName": host_name,
        });
        self.pending = Some(Pending {
            id,
            poll: hash(poll.as_bytes()),
            words,
            jwk: request.public_jwk,
            label: clean_label(&request.label),
            expires,
            state: PendingState::Pending,
            device: None,
        });
        Ok(answer)
    }

    pub fn expire(&mut self, now: i64) {
        if self
            .invite
            .as_ref()
            .is_some_and(|invite| invite.expires <= now)
        {
            self.invite = None;
        }
        if let Some(pending) = self.pending.as_mut() {
            if pending.state == PendingState::Pending && pending.expires <= now {
                pending.state = PendingState::Expired;
            }
            if pending.expires + WINDOW_MS <= now {
                self.pending = None;
            }
        }
        self.challenges.retain(|_, (_, expires)| *expires > now);
        self.tokens.retain(|_, (_, expires)| *expires > now);
    }

    fn polled(&mut self, poll: &PairPoll, now: i64) -> Result<&mut Pending, Failure> {
        self.expire(now);
        self.pending
            .as_mut()
            .filter(|pending| {
                pending.id == poll.pending_id
                    && same(&pending.poll, &hash(poll.poll_secret.as_bytes()))
            })
            .ok_or(Failure::MISSING)
    }

    pub fn status(&mut self, poll: &PairPoll, now: i64) -> Result<Value, Failure> {
        let pending = self.polled(poll, now)?;
        let mut answer = json!({"state": pending.state});
        if let Some(device) = &pending.device {
            answer["deviceId"] = json!(device);
        }
        Ok(answer)
    }

    pub fn cancel(&mut self, poll: &PairPoll, now: i64) -> Result<Value, Failure> {
        let pending = self.polled(poll, now)?;
        if pending.state == PendingState::Pending {
            pending.state = PendingState::Cancelled;
        }
        Ok(json!({"state": pending.state}))
    }

    pub fn challenge(&mut self, device: &str, now: i64) -> Result<String, Failure> {
        self.expire(now);
        if self.challenges.len() >= MAX_CHALLENGES {
            return Err(Failure::new(429, "throttled").retry(CHALLENGE_TTL_MS as u64));
        }
        let nonce = random_id(32);
        self.challenges
            .insert(nonce.clone(), (device.to_string(), now + CHALLENGE_TTL_MS));
        Ok(nonce)
    }

    pub fn consume_challenge(&mut self, nonce: &str, device: &str, now: i64) -> bool {
        self.challenges
            .remove(nonce)
            .is_some_and(|(owner, expires)| owner == device && expires > now)
    }

    pub fn issue(&mut self, device: &str, now: i64) -> String {
        self.expire(now);
        if self.tokens.len() >= MAX_TOKENS {
            if let Some(oldest) = self
                .tokens
                .iter()
                .min_by_key(|(_, (_, expires))| *expires)
                .map(|(token, _)| token.clone())
            {
                self.tokens.remove(&oldest);
            }
        }
        let token = random_id(32);
        self.tokens.insert(
            hash(token.as_bytes()),
            (device.to_string(), now + TOKEN_TTL_MS),
        );
        token
    }

    pub fn bearer(&self, token: &str, now: i64) -> Option<String> {
        self.tokens
            .get(&hash(token.as_bytes()))
            .filter(|(_, expires)| *expires > now)
            .map(|(device, _)| device.clone())
    }

    pub fn drop_device(&mut self, device: &str) {
        self.tokens.retain(|_, (owner, _)| owner != device);
        self.challenges.retain(|_, (owner, _)| owner != device);
    }

    pub fn clear(&mut self) {
        *self = Self {
            attempts: std::mem::take(&mut self.attempts),
            ..Self::default()
        };
    }
}

pub fn clean_label(label: &str) -> String {
    let cleaned: String = label
        .chars()
        .filter(|c| c.is_alphanumeric() || " -_.()'".contains(*c))
        .take(60)
        .collect();
    let cleaned = cleaned.trim().to_string();
    if cleaned.is_empty() {
        "Android phone".into()
    } else {
        cleaned
    }
}

#[cfg(test)]
pub mod testing {
    use super::*;
    use ring::signature::{EcdsaKeyPair, KeyPair, ECDSA_P256_SHA256_ASN1_SIGNING};

    pub struct Phone(EcdsaKeyPair);

    impl Phone {
        pub fn new() -> Self {
            let random = SystemRandom::new();
            let document =
                EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, &random).unwrap();
            Self(
                EcdsaKeyPair::from_pkcs8(
                    &ECDSA_P256_SHA256_ASN1_SIGNING,
                    document.as_ref(),
                    &random,
                )
                .unwrap(),
            )
        }

        pub fn jwk(&self) -> PublicJwk {
            let point = self.0.public_key().as_ref();
            PublicJwk {
                kty: "EC".into(),
                crv: "P-256".into(),
                x: URL_SAFE_NO_PAD.encode(&point[1..33]),
                y: URL_SAFE_NO_PAD.encode(&point[33..]),
            }
        }

        pub fn sign(&self, message: &str) -> String {
            URL_SAFE_NO_PAD.encode(
                self.0
                    .sign(&SystemRandom::new(), message.as_bytes())
                    .unwrap(),
            )
        }

        pub fn start(&self, code: &str) -> PairStart {
            PairStart {
                invite_id: None,
                secret: None,
                code: Some(code.into()),
                public_jwk: self.jwk(),
                label: "Pixel".into(),
                protocol: 1,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::testing::Phone;
    use super::*;

    #[test]
    fn an_invite_works_once() {
        let mut pairing = Pairing::default();
        let invite = pairing.invite("h", "https://a.b.ts.net:8443", 0);
        let phone = Phone::new();
        let started = pairing
            .start("h", "Mac", "1", phone.start(&invite.code), 1)
            .unwrap();
        assert_eq!(
            started["words"],
            json!(comparison_words(
                started["nonce"].as_str().unwrap(),
                &phone.jwk(),
                "h"
            ))
        );
        let second = pairing.start("h", "Mac", "2", Phone::new().start(&invite.code), 2);
        assert_eq!(second.unwrap_err().code, "pairing_busy");
        pairing.pending = None;
        let replay = pairing.start("h", "Mac", "2", phone.start(&invite.code), 3);
        assert_eq!(replay.unwrap_err().code, "invite_expired");
    }

    #[test]
    fn the_qr_secret_is_checked_as_a_pair() {
        let mut pairing = Pairing::default();
        let invite = pairing.invite("h", "o", 0);
        let payload: Value = serde_json::from_str(&invite.payload).unwrap();
        let mut request = Phone::new().start("AAAAAAAAAA");
        request.code = None;
        request.invite_id = Some("other".into());
        request.secret = payload["s"].as_str().map(str::to_string);
        assert_eq!(
            pairing
                .start("h", "Mac", "1", request.clone(), 1)
                .unwrap_err()
                .code,
            "invite_invalid"
        );
        request.invite_id = payload["i"].as_str().map(str::to_string);
        assert!(pairing.start("h", "Mac", "1", request, 2).is_ok());
    }

    #[test]
    fn an_expired_invite_and_repeated_guesses_are_refused() {
        let mut pairing = Pairing::default();
        let invite = pairing.invite("h", "o", 0);
        let expired = pairing.start(
            "h",
            "Mac",
            "1",
            Phone::new().start(&invite.code),
            INVITE_TTL_MS,
        );
        assert_eq!(expired.unwrap_err().code, "invite_expired");
        let invite = pairing.invite("h", "o", INVITE_TTL_MS);
        for attempt in 0..5 {
            let error = pairing
                .start(
                    "h",
                    "Mac",
                    &attempt.to_string(),
                    Phone::new().start("AAAAAAAAAA"),
                    INVITE_TTL_MS + 1,
                )
                .unwrap_err();
            assert_eq!(
                error.code,
                if attempt < 4 {
                    "invite_invalid"
                } else {
                    "invite_locked"
                }
            );
        }
        let locked = pairing.start(
            "h",
            "Mac",
            "9",
            Phone::new().start(&invite.code),
            INVITE_TTL_MS + 2,
        );
        assert_eq!(locked.unwrap_err().code, "invite_expired");
    }

    #[test]
    fn attempts_are_throttled_per_source_and_per_host() {
        let mut pairing = Pairing::default();
        for _ in 0..5 {
            let _ = pairing.start("h", "Mac", "1", Phone::new().start("AAAAAAAAAA"), 0);
        }
        let error = pairing
            .start("h", "Mac", "1", Phone::new().start("AAAAAAAAAA"), 10)
            .unwrap_err();
        assert_eq!((error.status, error.code), (429, "throttled"));
        assert_eq!(error.retry_after_ms, Some(59_990));
        for source in 2..17 {
            let _ = pairing.start(
                "h",
                "Mac",
                &source.to_string(),
                Phone::new().start("AAAAAAAAAA"),
                10,
            );
        }
        let flooded = pairing.start("h", "Mac", "99", Phone::new().start("AAAAAAAAAA"), 11);
        assert_eq!(flooded.unwrap_err().code, "throttled");
    }

    #[test]
    fn a_point_off_the_curve_is_refused() {
        let mut pairing = Pairing::default();
        let invite = pairing.invite("h", "o", 0);
        let mut request = Phone::new().start(&invite.code);
        request.public_jwk.x = "A".repeat(43);
        request.public_jwk.y = "A".repeat(43);
        assert!(pairing.start("h", "Mac", "1", request, 1).is_err());
    }

    #[test]
    fn a_proof_is_bound_to_host_device_audience_and_nonce() {
        let phone = Phone::new();
        let jwk = serde_json::to_string(&phone.jwk()).unwrap();
        let message = proof_message("h", "d", "a", "n");
        let signed = phone.sign(&message);
        assert!(verify_proof(&jwk, &message, &signed));
        for other in [
            proof_message("x", "d", "a", "n"),
            proof_message("h", "x", "a", "n"),
            proof_message("h", "d", "x", "n"),
            proof_message("h", "d", "a", "x"),
        ] {
            assert!(!verify_proof(&jwk, &other, &signed));
        }
        let stranger = serde_json::to_string(&Phone::new().jwk()).unwrap();
        assert!(!verify_proof(&stranger, &message, &signed));
    }

    #[test]
    fn a_challenge_is_consumed_and_a_token_expires() {
        let mut pairing = Pairing::default();
        let nonce = pairing.challenge("d", 0).unwrap();
        assert!(!pairing.consume_challenge(&nonce, "other", 1));
        assert!(!pairing.consume_challenge(&nonce, "d", 1));
        let nonce = pairing.challenge("d", 0).unwrap();
        assert!(!pairing.consume_challenge(&nonce, "d", CHALLENGE_TTL_MS));
        let token = pairing.issue("d", 0);
        assert_eq!(pairing.bearer(&token, 1).as_deref(), Some("d"));
        assert!(pairing.bearer(&token, TOKEN_TTL_MS).is_none());
        let token = pairing.issue("d", 0);
        pairing.drop_device("d");
        assert!(pairing.bearer(&token, 1).is_none());
    }

    #[test]
    fn sealed_ids_are_stable_and_scoped() {
        let sealer = Sealer::new(b"secret");
        let id = sealer.seal("p1", "src/cart.ts");
        assert_eq!(id, sealer.seal("p1", "src/cart.ts"));
        assert_eq!(sealer.open("p1", &id).as_deref(), Some("src/cart.ts"));
        assert!(sealer.open("p2", &id).is_none());
        assert!(Sealer::new(b"other").open("p1", &id).is_none());
        assert!(!id.contains("cart"));
    }
}
