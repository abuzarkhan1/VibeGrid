//! The vault data key: created once, held by the OS key store and/or wrapped
//! by a master password. Locking drops it; nothing here ever writes plaintext.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, Zeroizing};

use super::crypto::{self, IV_LEN, KEY_AAD, KEY_LEN, SALT_LEN, TAG_LEN};
use super::files::{read_private, write_private};

pub const KEY_FILE_MAX_BYTES: usize = 16 * 1024;
pub const MIN_PASSWORD_CHARS: usize = 12;
pub const FAILURE_THROTTLE: Duration = Duration::from_secs(1);
const FAILURE_THROTTLE_MAX: Duration = Duration::from_secs(30);
/// A quiet stretch this long forgives earlier failures, so a user who
/// mistyped days ago starts over at one second instead of the cap.
const FAILURE_MEMORY: Duration = Duration::from_secs(5 * 60);

fn failure_delay(failures: u32) -> Duration {
    FAILURE_THROTTLE
        .saturating_mul(1u32 << failures.min(5))
        .min(FAILURE_THROTTLE_MAX)
}
const OS_BACKEND_KEYRING: &str = "keyring";

pub trait KeyStore: Send + Sync {
    fn available(&self) -> bool;
    fn load(&self) -> Result<Option<String>, String>;
    fn store(&self, value: &str) -> Result<(), String>;
    fn clear(&self) -> Result<(), String>;
}

pub struct KeyringStore {
    service: String,
    account: String,
}

impl KeyringStore {
    pub fn new(service: &str, account: &str) -> Self {
        Self {
            service: service.to_string(),
            account: account.to_string(),
        }
    }

    fn entry(&self) -> Result<keyring::Entry, String> {
        keyring::Entry::new(&self.service, &self.account)
            .map_err(|_| "The OS key store is unavailable.".to_string())
    }
}

impl KeyStore for KeyringStore {
    fn available(&self) -> bool {
        self.entry().is_ok()
    }

    fn load(&self) -> Result<Option<String>, String> {
        match self.entry()?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err("The OS key store could not be read.".into()),
        }
    }

    fn store(&self, value: &str) -> Result<(), String> {
        self.entry()?
            .set_password(value)
            .map_err(|_| "The OS key store could not be written.".to_string())
    }

    fn clear(&self) -> Result<(), String> {
        match self.entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err("The OS key store could not be cleared.".into()),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct MasterEnvelope {
    pub salt: String,
    pub iv: String,
    pub tag: String,
    pub data: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct KeyEnvelope {
    pub version: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub os: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub master: Option<MasterEnvelope>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyStatus {
    pub configured: bool,
    pub locked: bool,
    pub os_protected: bool,
}

pub struct KeyProtection {
    directory: PathBuf,
    store: Option<Box<dyn KeyStore>>,
    envelope: Option<KeyEnvelope>,
    key: Option<Zeroizing<[u8; KEY_LEN]>>,
    retry_at: Option<Instant>,
    failures: u32,
    last_failure: Option<Instant>,
    authenticating: bool,
    disposed: bool,
}

impl std::fmt::Debug for KeyProtection {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("KeyProtection")
            .field(
                "configured",
                &self
                    .envelope
                    .as_ref()
                    .is_some_and(|envelope| envelope.master.is_some()),
            )
            .field("locked", &self.key.is_none())
            .finish_non_exhaustive()
    }
}

impl KeyProtection {
    pub fn open(
        directory: PathBuf,
        store: Option<Box<dyn KeyStore>>,
        vault_exists: bool,
    ) -> Result<Self, String> {
        let mut protection = Self {
            directory,
            store,
            envelope: None,
            key: None,
            retry_at: None,
            failures: 0,
            last_failure: None,
            authenticating: false,
            disposed: false,
        };
        let stored = read_private(&Self::path(&protection.directory), KEY_FILE_MAX_BYTES)?;
        if let Some(bytes) = stored {
            let text =
                std::str::from_utf8(&bytes).map_err(|_| "Invalid vault key file.".to_string())?;
            let envelope: KeyEnvelope =
                serde_json::from_str(text).map_err(|_| "Invalid vault key file.".to_string())?;
            if envelope.version != 1 || (envelope.os.is_none() && envelope.master.is_none()) {
                return Err("Vault key protection is missing.".into());
            }
            protection.envelope = Some(envelope);
            protection.load_os_key()?;
            return Ok(protection);
        }
        if vault_exists {
            return Err("The browser vault key is missing. Saved logins cannot be opened.".into());
        }
        protection.key = Some(Zeroizing::new(crypto::random_bytes::<KEY_LEN>()));
        if protection
            .store
            .as_ref()
            .is_some_and(|store| store.available())
        {
            protection.protect_with_os()?;
        }
        Ok(protection)
    }

    fn path(directory: &Path) -> PathBuf {
        directory.join("key-protection.json")
    }

    fn load_os_key(&mut self) -> Result<(), String> {
        let Some(envelope) = self.envelope.as_ref() else {
            return Ok(());
        };
        if envelope.os.is_none() {
            return Ok(());
        }
        let has_master = envelope.master.is_some();
        let available = self.store.as_ref().is_some_and(|store| store.available());
        let loaded = if available {
            self.store
                .as_ref()
                .map_or(Ok(None), |store| store.load())
                .ok()
                .flatten()
        } else {
            None
        };
        if let Some(value) = loaded {
            if let Ok(bytes) = crypto::decode_b64(&value, KEY_LEN) {
                if let Ok(array) = <[u8; KEY_LEN]>::try_from(bytes) {
                    self.key = Some(Zeroizing::new(array));
                    return Ok(());
                }
            }
        }
        if has_master {
            return Ok(());
        }
        Err(
            "The browser vault key is unavailable. Restore OS key store access and try again."
                .into(),
        )
    }

    fn protect_with_os(&mut self) -> Result<(), String> {
        {
            let store = self
                .store
                .as_ref()
                .ok_or("The OS key store is unavailable.")?;
            let key = self.key.as_ref().ok_or("Unlock the browser vault first.")?;
            let encoded = crypto::encode_b64(&**key);
            store.store(&encoded)?;
            let verified = store
                .load()?
                .ok_or("The OS key store could not be verified.")?;
            let decoded = crypto::decode_b64(&verified, KEY_LEN)
                .map_err(|_| "The OS key store returned an invalid key.".to_string())?;
            if !ct_eq(&decoded, &**key) {
                let _ = store.clear();
                return Err("The OS key store returned a different key.".into());
            }
        }
        self.persist(KeyEnvelope {
            version: 1,
            os: Some(OS_BACKEND_KEYRING.to_string()),
            master: None,
        })
    }

    fn persist(&mut self, envelope: KeyEnvelope) -> Result<(), String> {
        let mut text = serde_json::to_string(&envelope)
            .map_err(|_| "Vault key file could not be written.".to_string())?;
        text.push('\n');
        write_private(
            &self.directory,
            &Self::path(&self.directory),
            text.as_bytes(),
        )?;
        self.envelope = Some(envelope);
        Ok(())
    }

    pub fn status(&self) -> KeyStatus {
        KeyStatus {
            configured: self
                .envelope
                .as_ref()
                .is_some_and(|envelope| envelope.master.is_some()),
            locked: self.key.is_none(),
            os_protected: self
                .envelope
                .as_ref()
                .is_some_and(|envelope| envelope.os.is_some()),
        }
    }

    pub fn key(&self) -> Result<Zeroizing<[u8; KEY_LEN]>, String> {
        if self.disposed {
            return Err("Vault closed.".into());
        }
        self.key
            .as_ref()
            .map(|key| Zeroizing::new(**key))
            .ok_or_else(|| "Unlock the browser vault first.".to_string())
    }

    /// True only when the key survives a restart, so a save cannot strand it.
    pub fn protection_ready(&self) -> bool {
        self.envelope.is_some() && self.key.is_some()
    }

    pub fn setup_master(&mut self, password: &str) -> Result<(), String> {
        if self.disposed || self.authenticating {
            return Err("Master password setup is unavailable.".into());
        }
        if self
            .envelope
            .as_ref()
            .is_some_and(|envelope| envelope.master.is_some())
        {
            return Err("A master password is already set.".into());
        }
        if self.key.is_none() {
            return Err("Unlock the browser vault first.".into());
        }
        if password.chars().count() < MIN_PASSWORD_CHARS || password.len() > 1024 {
            return Err("Use at least 12 characters for the master password.".into());
        }
        let key = Zeroizing::new(**self.key.as_ref().unwrap());
        let prior_os = self
            .envelope
            .as_ref()
            .and_then(|envelope| envelope.os.clone());

        self.authenticating = true;
        let result = (|| -> Result<(), String> {
            let salt = crypto::random_bytes::<SALT_LEN>();
            let derived = crypto::derive_password_key(password, &salt)?;
            let sealed = crypto::seal(&derived, KEY_AAD, &*key)?;
            self.persist(KeyEnvelope {
                version: 1,
                os: prior_os,
                master: Some(MasterEnvelope {
                    salt: crypto::encode_b64(&salt),
                    iv: crypto::encode_b64(&sealed.iv),
                    tag: crypto::encode_b64(&sealed.tag),
                    data: crypto::encode_b64(&sealed.data),
                }),
            })
        })();
        self.authenticating = false;
        result
    }

    /// Re-wrap the same data key under a new master password. The current
    /// password must verify first; the data key itself never changes, so saved
    /// logins stay readable across the rotation.
    pub fn change_master(&mut self, current: &str, new: &str, now: Instant) -> Result<(), String> {
        if self.disposed || self.authenticating {
            return Err("Master password setup is unavailable.".into());
        }
        if self
            .envelope
            .as_ref()
            .and_then(|envelope| envelope.master.as_ref())
            .is_none()
        {
            return Err("Set a master password before changing it.".into());
        }
        self.authenticate(current, now)?;
        if new.chars().count() < MIN_PASSWORD_CHARS || new.len() > 1024 {
            return Err("Use at least 12 characters for the master password.".into());
        }
        let key = Zeroizing::new(**self.key.as_ref().unwrap());
        let prior_os = self
            .envelope
            .as_ref()
            .and_then(|envelope| envelope.os.clone());

        self.authenticating = true;
        let result = (|| -> Result<(), String> {
            let salt = crypto::random_bytes::<SALT_LEN>();
            let derived = crypto::derive_password_key(new, &salt)?;
            let sealed = crypto::seal(&derived, KEY_AAD, &*key)?;
            self.persist(KeyEnvelope {
                version: 1,
                os: prior_os,
                master: Some(MasterEnvelope {
                    salt: crypto::encode_b64(&salt),
                    iv: crypto::encode_b64(&sealed.iv),
                    tag: crypto::encode_b64(&sealed.tag),
                    data: crypto::encode_b64(&sealed.data),
                }),
            })
        })();
        self.authenticating = false;
        result
    }

    pub fn authenticate(&mut self, password: &str, now: Instant) -> Result<(), String> {
        if self.disposed
            || self.authenticating
            || self.retry_at.is_some_and(|retry_at| now < retry_at)
        {
            return Err("Master password verification is unavailable.".into());
        }
        let Some(master) = self
            .envelope
            .as_ref()
            .and_then(|envelope| envelope.master.clone())
        else {
            return Err("Master password verification is unavailable.".into());
        };

        self.authenticating = true;
        let result = (|| -> Result<(), String> {
            let salt: [u8; SALT_LEN] = crypto::decode_b64(&master.salt, SALT_LEN)?
                .try_into()
                .map_err(|_| "Master password verification failed.".to_string())?;
            let iv: [u8; IV_LEN] = crypto::decode_b64(&master.iv, IV_LEN)?
                .try_into()
                .map_err(|_| "Master password verification failed.".to_string())?;
            let tag: [u8; TAG_LEN] = crypto::decode_b64(&master.tag, TAG_LEN)?
                .try_into()
                .map_err(|_| "Master password verification failed.".to_string())?;
            let data = crypto::decode_b64_bytes(&master.data)
                .map_err(|_| "Master password verification failed.".to_string())?;
            let derived = crypto::derive_password_key(password, &salt)?;
            let opened = Zeroizing::new(crypto::open(
                &derived,
                KEY_AAD,
                &crypto::Sealed { iv, tag, data },
            )?);
            let mut bytes: [u8; KEY_LEN] = opened
                .as_slice()
                .try_into()
                .map_err(|_| "Master password verification failed.".to_string())?;
            if self.disposed {
                bytes.zeroize();
                return Err("Vault closed.".into());
            }
            if let Some(existing) = self.key.as_ref() {
                if !ct_eq(existing.as_ref(), &bytes) {
                    bytes.zeroize();
                    return Err("Master password verification failed.".into());
                }
            }
            if self.key.is_none() {
                self.key = Some(Zeroizing::new(bytes));
            } else {
                bytes.zeroize();
            }
            Ok(())
        })();
        self.authenticating = false;

        match result {
            Ok(()) => {
                self.retry_at = None;
                self.failures = 0;
                self.last_failure = None;
                Ok(())
            }
            Err(error) => {
                if self
                    .last_failure
                    .is_some_and(|at| now.saturating_duration_since(at) > FAILURE_MEMORY)
                {
                    self.failures = 0;
                }
                self.retry_at = Some(now + failure_delay(self.failures));
                self.failures = self.failures.saturating_add(1);
                self.last_failure = Some(now);
                if error.contains("unavailable") {
                    Err(error)
                } else {
                    Err("Master password verification failed. Try again shortly.".into())
                }
            }
        }
    }

    pub fn lock(&mut self) -> Result<(), String> {
        if self.authenticating {
            return Err("Wait for master password verification to finish.".into());
        }
        if self
            .envelope
            .as_ref()
            .and_then(|envelope| envelope.master.as_ref())
            .is_none()
        {
            return Err("Set a master password before locking.".into());
        }
        if let Some(mut key) = self.key.take() {
            key.zeroize();
        }
        Ok(())
    }

    pub fn dispose(&mut self) {
        self.disposed = true;
        if let Some(mut key) = self.key.take() {
            key.zeroize();
        }
    }
}

fn ct_eq(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() {
        return false;
    }
    left.iter()
        .zip(right)
        .fold(0u8, |diff, (left, right)| diff | (left ^ right))
        == 0
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    #[derive(Clone, Default)]
    struct FakeStore {
        secret: Arc<Mutex<Option<String>>>,
        usable: Arc<Mutex<bool>>,
    }

    impl FakeStore {
        fn usable() -> Self {
            Self {
                secret: Arc::default(),
                usable: Arc::new(Mutex::new(true)),
            }
        }
    }

    impl KeyStore for FakeStore {
        fn available(&self) -> bool {
            *self.usable.lock().unwrap()
        }

        fn load(&self) -> Result<Option<String>, String> {
            Ok(self.secret.lock().unwrap().clone())
        }

        fn store(&self, value: &str) -> Result<(), String> {
            *self.secret.lock().unwrap() = Some(value.to_string());
            Ok(())
        }

        fn clear(&self) -> Result<(), String> {
            *self.secret.lock().unwrap() = None;
            Ok(())
        }
    }

    fn scratch(label: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "vibegrid-vault-keys-{label}-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    fn open_with(
        directory: &Path,
        store: Option<&FakeStore>,
        vault_exists: bool,
    ) -> Result<KeyProtection, String> {
        KeyProtection::open(
            directory.to_path_buf(),
            store.map(|store| Box::new(store.clone()) as Box<dyn KeyStore>),
            vault_exists,
        )
    }

    #[test]
    fn first_open_protects_a_fresh_key_with_the_os_store() {
        let root = scratch("fresh");
        let store = FakeStore::usable();
        let keys = open_with(&root, Some(&store), false).unwrap();

        assert_eq!(
            keys.status(),
            KeyStatus {
                configured: false,
                locked: false,
                os_protected: true
            }
        );
        assert!(keys.protection_ready());
        assert!(root.join("key-protection.json").exists());
        let first = *keys.key().unwrap();

        let reopened = open_with(&root, Some(&store), true).unwrap();
        assert_eq!(*reopened.key().unwrap(), first);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn without_a_store_the_key_lives_only_in_memory_and_saves_are_not_ready() {
        let root = scratch("memory");
        let keys = open_with(&root, None, false).unwrap();
        assert!(!keys.status().locked);
        assert!(!keys.status().os_protected);
        assert!(!keys.protection_ready());
        assert!(!root.join("key-protection.json").exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn vault_data_without_its_key_is_refused_instead_of_replaced() {
        let root = scratch("orphan");
        std::fs::write(root.join("vault.json"), b"sealed").unwrap();
        let error = open_with(&root, None, true).unwrap_err();
        assert!(error.contains("key is missing"), "{error}");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_missing_os_secret_with_no_master_password_fails_closed() {
        let root = scratch("lost-os-key");
        let store = FakeStore::usable();
        open_with(&root, Some(&store), false).unwrap();
        store.clear().unwrap();

        assert!(open_with(&root, Some(&store), true).is_err());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_master_password_requires_twelve_characters() {
        let root = scratch("short");
        let store = FakeStore::usable();
        let mut keys = open_with(&root, Some(&store), false).unwrap();
        assert!(keys.setup_master("too-short").is_err());
        assert!(!keys.status().configured);
        assert!(keys.setup_master("long enough password").is_ok());
        assert!(keys.status().configured);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_master_password_unlocks_after_the_os_store_is_gone() {
        let root = scratch("master");
        let store = FakeStore::usable();
        let mut keys = open_with(&root, Some(&store), false).unwrap();
        let original = *keys.key().unwrap();
        keys.setup_master("long enough password").unwrap();

        let mut locked = open_with(&root, None, true).unwrap();
        assert!(locked.status().locked);
        assert!(locked.status().configured);
        assert!(locked.key().is_err());

        locked
            .authenticate("long enough password", Instant::now())
            .unwrap();
        assert_eq!(*locked.key().unwrap(), original);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_wrong_password_escalates_the_next_attempt_delay() {
        let root = scratch("throttle-escalates");
        let store = FakeStore::usable();
        let mut keys = open_with(&root, Some(&store), false).unwrap();
        keys.setup_master("long enough password").unwrap();

        let mut locked = open_with(&root, None, true).unwrap();
        let start = Instant::now();
        assert!(locked.authenticate("wrong password!!", start).is_err());
        assert!(locked
            .authenticate("wrong password!!", start + Duration::from_secs(1))
            .is_err());
        let throttled = locked
            .authenticate("long enough password", start + Duration::from_millis(2_500))
            .unwrap_err();
        assert!(throttled.contains("unavailable"), "{throttled}");
        locked
            .authenticate("long enough password", start + Duration::from_secs(3))
            .unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_wrong_password_throttles_the_next_attempt() {
        let root = scratch("throttle");
        let store = FakeStore::usable();
        let mut keys = open_with(&root, Some(&store), false).unwrap();
        keys.setup_master("long enough password").unwrap();

        let mut locked = open_with(&root, None, true).unwrap();
        let start = Instant::now();
        assert!(locked.authenticate("wrong password!!", start).is_err());
        let throttled = locked
            .authenticate("long enough password", start + Duration::from_millis(500))
            .unwrap_err();
        assert!(throttled.contains("unavailable"), "{throttled}");
        locked
            .authenticate("long enough password", start + Duration::from_secs(2))
            .unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_long_quiet_stretch_resets_the_throttle() {
        let root = scratch("throttle-memory");
        let store = FakeStore::usable();
        let mut keys = open_with(&root, Some(&store), false).unwrap();
        keys.setup_master("long enough password").unwrap();

        let mut locked = open_with(&root, None, true).unwrap();
        let start = Instant::now();
        assert!(locked.authenticate("wrong password!!", start).is_err());
        assert!(locked
            .authenticate("wrong password!!", start + Duration::from_secs(1))
            .is_err());
        assert!(locked
            .authenticate("wrong password!!", start + Duration::from_secs(3))
            .is_err());

        // Far past the failures: the ladder starts over at one second, not eight.
        let later = start + Duration::from_secs(3 + 4 + 5 * 60);
        assert!(locked.authenticate("wrong password!!", later).is_err());
        let throttled = locked
            .authenticate("long enough password", later + Duration::from_millis(500))
            .unwrap_err();
        assert!(throttled.contains("unavailable"), "{throttled}");
        locked
            .authenticate("long enough password", later + Duration::from_secs(1))
            .unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_tampered_master_envelope_never_unlocks() {
        let root = scratch("tamper");
        let store = FakeStore::usable();
        let mut keys = open_with(&root, Some(&store), false).unwrap();
        keys.setup_master("long enough password").unwrap();
        drop(keys);

        let path = root.join("key-protection.json");
        let text = std::fs::read_to_string(&path).unwrap();
        let mut envelope: serde_json::Value = serde_json::from_str(&text).unwrap();
        let data = envelope["master"]["data"].as_str().unwrap();
        let mut bytes = crypto::decode_b64_bytes(data).unwrap();
        bytes[0] ^= 1;
        envelope["master"]["data"] = serde_json::json!(crypto::encode_b64(&bytes));
        std::fs::write(&path, envelope.to_string()).unwrap();

        let mut locked = open_with(&root, None, true).unwrap();
        assert!(locked
            .authenticate("long enough password", Instant::now())
            .is_err());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn an_os_key_that_disagrees_with_the_master_envelope_is_refused() {
        let root = scratch("mismatch");
        let store = FakeStore::usable();
        let mut keys = open_with(&root, Some(&store), false).unwrap();
        keys.setup_master("long enough password").unwrap();
        drop(keys);

        let impostor = crypto::encode_b64(&crypto::random_bytes::<KEY_LEN>());
        store.store(&impostor).unwrap();

        let mut reopened = open_with(&root, Some(&store), true).unwrap();
        assert!(reopened.status().configured);
        // The keyring key is what this launch runs on; the master password
        // still has to match it before it can replace anything.
        assert!(reopened
            .authenticate("long enough password", Instant::now())
            .is_err());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn locking_requires_a_master_password_and_drops_the_key() {
        let root = scratch("lock");
        let store = FakeStore::usable();
        let mut keys = open_with(&root, Some(&store), false).unwrap();
        assert!(keys.lock().is_err());

        keys.setup_master("long enough password").unwrap();
        keys.lock().unwrap();
        assert!(keys.status().locked);
        assert!(keys.key().is_err());

        keys.authenticate("long enough password", Instant::now())
            .unwrap();
        assert!(!keys.status().locked);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn changing_the_master_password_keeps_the_data_key_and_rotates_the_envelope() {
        let root = scratch("rotate");
        let store = FakeStore::usable();
        let mut keys = open_with(&root, Some(&store), false).unwrap();
        let original = *keys.key().unwrap();
        keys.setup_master("long enough password").unwrap();

        keys.change_master(
            "long enough password",
            "a brand new password",
            Instant::now(),
        )
        .unwrap();
        assert_eq!(*keys.key().unwrap(), original);

        let mut locked = open_with(&root, None, true).unwrap();
        assert!(locked.status().locked);
        assert!(locked
            .authenticate("long enough password", Instant::now())
            .is_err());
        std::thread::sleep(Duration::from_millis(1100));
        locked
            .authenticate("a brand new password", Instant::now())
            .unwrap();
        assert_eq!(*locked.key().unwrap(), original);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn changing_the_master_password_needs_the_current_one_and_a_long_new_one() {
        let root = scratch("rotate-guard");
        let store = FakeStore::usable();
        let mut keys = open_with(&root, Some(&store), false).unwrap();
        assert!(keys
            .change_master("whatever", "a brand new password", Instant::now())
            .is_err());
        keys.setup_master("long enough password").unwrap();

        let start = Instant::now();
        assert!(keys
            .change_master("wrong current!!", "a brand new password", start)
            .is_err());
        assert!(keys
            .change_master(
                "long enough password",
                "short",
                start + Duration::from_secs(2)
            )
            .is_err());
        assert!(keys
            .authenticate("long enough password", start + Duration::from_secs(2))
            .is_ok());
        std::fs::remove_dir_all(root).unwrap();
    }
}
