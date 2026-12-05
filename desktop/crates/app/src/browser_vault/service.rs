//! The saved-login service the commands call: settings, a lazily loaded
//! record set, and the master-password and idle-lock rules around it. Only an
//! explicit reveal hands a password back, and only to the process.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use super::audit;
use super::crypto::KEY_LEN;
use super::files;
use super::keys::{KeyProtection, KeyStatus, KeyStore};
use super::store::{self, LoginRecord, VaultData};

pub const SETTINGS_MAX_BYTES: usize = 16 * 1024;
pub const REVEAL_WINDOW: Duration = Duration::from_secs(20);
pub const IDLE_LOCK: Duration = Duration::from_secs(5 * 60);

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct VaultSettings {
    pub offer_save: bool,
    pub autosave: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RedactedLogin {
    pub id: String,
    pub origin: String,
    pub username: String,
    pub label: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub protection: KeyStatus,
    pub settings: VaultSettings,
    pub logins: Vec<RedactedLogin>,
    pub ready: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Revealed {
    pub password: String,
    /// Unix milliseconds. The host does not keep the value; the window is the
    /// renderer's deadline for dropping it.
    pub expires_at: i64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct FillSecret {
    pub username: String,
    pub password: String,
}

/// The save prompt the frontend sees: which site and username, never the
/// password. The host holds the captured password until accept or dismiss.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveOffer {
    pub origin: String,
    pub username: String,
}

pub struct BrowserVault {
    directory: PathBuf,
    inner: Mutex<Inner>,
}

struct PendingCapture {
    origin: String,
    username: String,
    password: String,
}

struct Inner {
    keys: KeyProtection,
    data: Option<VaultData>,
    settings: VaultSettings,
    last_use: Instant,
    pending: Option<PendingCapture>,
}

impl BrowserVault {
    pub fn open(directory: PathBuf, store: Option<Box<dyn KeyStore>>) -> Result<Self, String> {
        let vault_exists =
            files::read_private(&directory.join("vault.json"), store::VAULT_MAX_BYTES)?.is_some();
        let keys = KeyProtection::open(directory.clone(), store, vault_exists)?;
        let settings = read_settings(&directory)?;
        Ok(Self {
            directory,
            inner: Mutex::new(Inner {
                keys,
                data: None,
                settings,
                last_use: Instant::now(),
                pending: None,
            }),
        })
    }

    fn inner(&self) -> Result<std::sync::MutexGuard<'_, Inner>, String> {
        self.inner
            .lock()
            .map_err(|_| "The browser vault is unavailable.".to_string())
    }

    pub fn snapshot(&self) -> Result<Snapshot, String> {
        let mut inner = self.inner()?;
        if !inner.keys.status().locked {
            load_data(&self.directory, &mut inner)?;
        }
        let logins = inner
            .data
            .as_ref()
            .map(|data| data.records.iter().map(redact).collect())
            .unwrap_or_default();
        Ok(Snapshot {
            protection: inner.keys.status(),
            settings: inner.settings.clone(),
            logins,
            ready: inner.keys.protection_ready(),
        })
    }

    pub fn setup_master(&self, password: &str) -> Result<Snapshot, String> {
        {
            let mut inner = self.inner()?;
            inner.keys.setup_master(password)?;
            inner.last_use = Instant::now();
        }
        audit::record(&self.directory, "setup_master", None, None);
        self.snapshot()
    }

    pub fn change_master(&self, current: &str, new: &str) -> Result<Snapshot, String> {
        {
            let mut inner = self.inner()?;
            inner.keys.change_master(current, new, Instant::now())?;
            inner.last_use = Instant::now();
        }
        audit::record(&self.directory, "change_master", None, None);
        self.snapshot()
    }

    pub fn unlock(&self, password: &str) -> Result<Snapshot, String> {
        {
            let mut inner = self.inner()?;
            inner.keys.authenticate(password, Instant::now())?;
            inner.data = None;
            inner.last_use = Instant::now();
        }
        audit::record(&self.directory, "unlock", None, None);
        self.snapshot()
    }

    pub fn lock(&self) -> Result<Snapshot, String> {
        {
            let mut inner = self.inner()?;
            inner.keys.lock()?;
            inner.data = None;
            inner.pending = None;
        }
        audit::record(&self.directory, "lock", None, None);
        self.snapshot()
    }

    pub fn configure(&self, settings: VaultSettings) -> Result<Snapshot, String> {
        if settings.autosave && !settings.offer_save {
            return Err("Autosave needs the save offer turned on.".into());
        }
        {
            let mut inner = self.inner()?;
            let text = serde_json::to_string(&settings)
                .map_err(|_| "The browser vault settings could not be written.".to_string())?;
            files::write_private(
                &self.directory,
                &self.directory.join("settings.json"),
                text.as_bytes(),
            )?;
            inner.settings = settings;
        }
        self.snapshot()
    }

    pub fn save_login(
        &self,
        origin: &str,
        username: &str,
        password: &str,
        label: Option<String>,
    ) -> Result<Snapshot, String> {
        self.sweep_idle(Instant::now())?;
        {
            let mut inner = self.inner()?;
            if !inner.keys.protection_ready() {
                return Err("Set a master password before saving logins so they can be reopened after an OS key store reset.".into());
            }
            load_data(&self.directory, &mut inner)?;
            let key = inner.keys.key()?;
            let now = now_ms();
            let data = inner.data.as_mut().expect("loaded above");
            store::upsert(data, origin, username, password, label, now)?;
            persist(&self.directory, data, &key)?;
            inner.last_use = Instant::now();
        }
        audit::record(&self.directory, "save", None, Some(origin));
        self.snapshot()
    }

    pub fn remove_login(&self, id: &str) -> Result<Snapshot, String> {
        self.sweep_idle(Instant::now())?;
        {
            let mut inner = self.inner()?;
            load_data(&self.directory, &mut inner)?;
            let key = inner.keys.key()?;
            let data = inner.data.as_mut().expect("loaded above");
            let before = data.records.len();
            data.records.retain(|record| record.id != id);
            if data.records.len() != before {
                persist(&self.directory, data, &key)?;
            }
            inner.last_use = Instant::now();
        }
        audit::record(&self.directory, "remove", Some(id), None);
        self.snapshot()
    }

    pub fn reveal(&self, id: &str, master_password: Option<&str>) -> Result<Revealed, String> {
        self.sweep_idle(Instant::now())?;
        let mut inner = self.inner()?;
        load_data(&self.directory, &mut inner)?;
        if inner.keys.status().configured {
            let password = master_password
                .ok_or_else(|| "Enter the master password to reveal this password.".to_string())?;
            inner.keys.authenticate(password, Instant::now())?;
        }
        let record = inner
            .data
            .as_ref()
            .expect("loaded above")
            .records
            .iter()
            .find(|record| record.id == id)
            .cloned()
            .ok_or("That saved login is gone.")?;
        inner.last_use = Instant::now();
        audit::record(&self.directory, "reveal", Some(id), Some(&record.origin));
        Ok(Revealed {
            password: record.password,
            expires_at: now_ms() + REVEAL_WINDOW.as_millis() as i64,
        })
    }

    pub fn fill_secret(&self, id: &str, page_origin: &str) -> Result<FillSecret, String> {
        self.sweep_idle(Instant::now())?;
        let mut inner = self.inner()?;
        load_data(&self.directory, &mut inner)?;
        let record =
            store::login_for_fill(inner.data.as_ref().expect("loaded above"), id, page_origin)?
                .clone();
        inner.last_use = Instant::now();
        audit::record(&self.directory, "fill", Some(id), Some(page_origin));
        Ok(FillSecret {
            username: record.username,
            password: record.password,
        })
    }

    /// A sign-in was captured on a page. The host supplies the authoritative
    /// page origin. With offer_save off, or a vault that cannot persist, the
    /// capture is dropped. With autosave on it is saved at once and no prompt
    /// is shown. Otherwise the password is held here and only the origin and
    /// username go back as an offer; accept saves it, dismiss drops it.
    pub fn offer_capture(
        &self,
        origin: &str,
        username: &str,
        password: &str,
    ) -> Result<Option<SaveOffer>, String> {
        self.sweep_idle(Instant::now())?;
        let (offer_save, autosave, ready) = {
            let inner = self.inner()?;
            (
                inner.settings.offer_save,
                inner.settings.autosave,
                inner.keys.protection_ready(),
            )
        };
        if !offer_save || !ready {
            return Ok(None);
        }
        let Ok(origin) = store::normalize_origin(origin) else {
            return Ok(None);
        };
        let username = username.trim();
        if username.is_empty() || password.is_empty() {
            return Ok(None);
        }
        {
            let mut inner = self.inner()?;
            load_data(&self.directory, &mut inner)?;
            let already_saved = inner
                .data
                .as_ref()
                .expect("loaded above")
                .records
                .iter()
                .any(|record| {
                    record.origin == origin
                        && record.username == username
                        && record.password == password
                });
            if already_saved {
                return Ok(None);
            }
        }
        if autosave {
            self.save_login(&origin, username, password, None)?;
            return Ok(None);
        }
        {
            let mut inner = self.inner()?;
            inner.pending = Some(PendingCapture {
                origin: origin.clone(),
                username: username.to_string(),
                password: password.to_string(),
            });
        }
        Ok(Some(SaveOffer {
            origin,
            username: username.to_string(),
        }))
    }

    /// Save the credential the user accepted. The pending password is consumed
    /// here and never leaves the host before it is sealed into the vault.
    pub fn accept_capture(&self) -> Result<Snapshot, String> {
        let pending = {
            let mut inner = self.inner()?;
            inner
                .pending
                .take()
                .ok_or("No saved login is waiting to be accepted.")?
        };
        self.save_login(&pending.origin, &pending.username, &pending.password, None)
    }

    /// Drop a pending capture and its password without saving.
    pub fn dismiss_capture(&self) {
        if let Ok(mut inner) = self.inner.lock() {
            inner.pending = None;
        }
    }

    /// Drop the key and any loaded records when the app is exiting.
    pub fn dispose(&self) {
        if let Ok(mut inner) = self.inner.lock() {
            inner.keys.dispose();
            inner.data = None;
            inner.pending = None;
        }
    }

    /// Lock the vault once a configured master password has gone unused for
    /// the idle window. Returns whether this call locked it.
    pub fn sweep_idle(&self, now: Instant) -> Result<bool, String> {
        let mut inner = self.inner()?;
        let status = inner.keys.status();
        if status.configured
            && !status.locked
            && now.saturating_duration_since(inner.last_use) >= IDLE_LOCK
        {
            inner.keys.lock()?;
            inner.data = None;
            inner.pending = None;
            return Ok(true);
        }
        Ok(false)
    }

    /// Lock immediately, without waiting for the idle window: the host calls
    /// this when the system is about to sleep. An OS-only vault has no master
    /// to lock behind, so it is left open. Returns whether this call locked it.
    pub fn lock_now(&self) -> Result<bool, String> {
        let mut inner = self.inner()?;
        let status = inner.keys.status();
        if status.configured && !status.locked {
            inner.keys.lock()?;
            inner.data = None;
            inner.pending = None;
            drop(inner);
            audit::record(&self.directory, "lock", None, None);
            return Ok(true);
        }
        Ok(false)
    }
}

fn read_settings(directory: &Path) -> Result<VaultSettings, String> {
    let Some(bytes) = files::read_private(&directory.join("settings.json"), SETTINGS_MAX_BYTES)?
    else {
        return Ok(VaultSettings::default());
    };
    let text = std::str::from_utf8(&bytes)
        .map_err(|_| "The browser vault settings file is unreadable.".to_string())?;
    serde_json::from_str(text)
        .map_err(|_| "The browser vault settings file is unreadable.".to_string())
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as i64)
        .unwrap_or(0)
}

fn redact(record: &LoginRecord) -> RedactedLogin {
    RedactedLogin {
        id: record.id.clone(),
        origin: record.origin.clone(),
        username: record.username.clone(),
        label: record.label.clone(),
        created_at: record.created_at,
        updated_at: record.updated_at,
    }
}

fn load_data(directory: &Path, inner: &mut Inner) -> Result<(), String> {
    if inner.data.is_some() {
        return Ok(());
    }
    let key = inner
        .keys
        .key()
        .map_err(|_| "The browser vault is locked. Unlock it to continue.".to_string())?;
    let data = match files::read_private(&directory.join("vault.json"), store::VAULT_MAX_BYTES)? {
        Some(bytes) => {
            let text = std::str::from_utf8(&bytes)
                .map_err(|_| "The browser vault file is unreadable.".to_string())?;
            store::open_vault(text, &key)?
        }
        None => VaultData::default(),
    };
    inner.data = Some(data);
    Ok(())
}

fn persist(directory: &Path, data: &VaultData, key: &[u8; KEY_LEN]) -> Result<(), String> {
    let text = store::seal_vault(data, key)?;
    files::write_private(directory, &directory.join("vault.json"), text.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex as StdMutex;

    #[derive(Clone, Default)]
    struct FakeStore {
        secret: std::sync::Arc<StdMutex<Option<String>>>,
    }

    impl KeyStore for FakeStore {
        fn available(&self) -> bool {
            true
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
            "vibegrid-vault-service-{label}-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    fn open(directory: &Path, store: Option<&FakeStore>) -> BrowserVault {
        BrowserVault::open(
            directory.to_path_buf(),
            store.map(|store| Box::new(store.clone()) as Box<dyn KeyStore>),
        )
        .unwrap()
    }

    fn cleanup(root: &Path) {
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn saving_before_a_master_password_is_refused() {
        let root = scratch("no-store");
        let vault = open(&root, None);

        assert_eq!(
            vault.snapshot().unwrap().protection,
            KeyStatus {
                configured: false,
                locked: false,
                os_protected: false
            }
        );
        let error = vault
            .save_login("https://example.com", "ada", "secret", None)
            .unwrap_err();
        assert!(error.contains("master password"), "{error}");
        assert!(vault.snapshot().unwrap().logins.is_empty());
        cleanup(&root);
    }

    #[test]
    fn a_saved_login_round_trips_across_a_reopen_and_never_hits_the_disk() {
        let root = scratch("roundtrip");
        let store = FakeStore::default();
        let vault = open(&root, Some(&store));

        let username = "ada.lovelace@example.com";
        let password = "correct-horse-battery-staple";
        let snapshot = vault
            .save_login(
                "https://Example.com/login",
                username,
                password,
                Some("Work".into()),
            )
            .unwrap();
        assert_eq!(snapshot.logins.len(), 1);
        let login = &snapshot.logins[0];
        assert_eq!(login.origin, "https://example.com");
        assert_eq!(login.username, username);
        assert_eq!(login.label.as_deref(), Some("Work"));
        let json = serde_json::to_string(&snapshot).unwrap();
        assert!(!json.contains(password));

        let raw = std::fs::read_to_string(root.join("vault.json")).unwrap();
        assert!(!raw.contains(password));
        assert!(!raw.contains(username));

        let reopened = open(&root, Some(&store));
        let secret = reopened
            .fill_secret(&login.id, "https://example.com")
            .unwrap();
        assert_eq!(secret.username, username);
        assert_eq!(secret.password, password);
        for page in [
            "http://example.com",
            "https://evil.example.com",
            "https://example.com.evil",
        ] {
            assert!(reopened.fill_secret(&login.id, page).is_err(), "{page}");
        }
        cleanup(&root);
    }

    #[test]
    fn a_master_password_gates_reveal_and_lock_hides_logins() {
        let root = scratch("master");
        let store = FakeStore::default();
        let vault = open(&root, Some(&store));
        let master = "twelve-chars-long-password";
        vault.setup_master(master).unwrap();
        let snapshot = vault
            .save_login("https://example.com", "ada", "pw-one", None)
            .unwrap();
        let id = snapshot.logins[0].id.clone();

        let error = vault.reveal(&id, None).unwrap_err();
        assert!(error.contains("master password"), "{error}");
        let before = now_ms();
        let revealed = vault.reveal(&id, Some(master)).unwrap();
        let after = now_ms();
        assert_eq!(revealed.password, "pw-one");
        assert!(revealed.expires_at >= before + 20_000);
        assert!(revealed.expires_at <= after + 20_000);

        let locked = vault.lock().unwrap();
        assert!(locked.protection.locked);
        assert!(locked.logins.is_empty());
        assert!(!locked.ready);
        assert!(vault.fill_secret(&id, "https://example.com").is_err());

        let error = vault.unlock("wrong-password-123").unwrap_err();
        assert!(error.contains("failed"), "{error}");
        std::thread::sleep(Duration::from_millis(1100));
        let unlocked = vault.unlock(master).unwrap();
        assert!(!unlocked.protection.locked);
        assert_eq!(unlocked.logins.len(), 1);
        assert_eq!(unlocked.logins[0].username, "ada");
        cleanup(&root);
    }

    #[test]
    fn an_idle_vault_locks_only_when_a_master_password_exists() {
        let root_os = scratch("idle-os");
        let store_os = FakeStore::default();
        let vault_os = open(&root_os, Some(&store_os));
        vault_os
            .save_login("https://example.com", "ada", "pw", None)
            .unwrap();
        let later = Instant::now() + IDLE_LOCK + Duration::from_secs(1);
        assert!(!vault_os.sweep_idle(later).unwrap());
        let snapshot = vault_os.snapshot().unwrap();
        assert!(!snapshot.protection.locked);
        assert_eq!(snapshot.logins.len(), 1);

        let root_master = scratch("idle-master");
        let store_master = FakeStore::default();
        let vault_master = open(&root_master, Some(&store_master));
        vault_master
            .setup_master("twelve-chars-long-password")
            .unwrap();
        vault_master
            .save_login("https://example.com", "ada", "pw", None)
            .unwrap();
        // setup_master spends real time deriving the key, so the idle deadline
        // must be measured after the last use, not before it.
        let later = Instant::now() + IDLE_LOCK + Duration::from_secs(1);
        assert!(vault_master.sweep_idle(later).unwrap());
        let snapshot = vault_master.snapshot().unwrap();
        assert!(snapshot.protection.locked);
        assert!(snapshot.logins.is_empty());
        cleanup(&root_os);
        cleanup(&root_master);
    }

    #[test]
    fn a_sleep_lock_locks_a_master_vault_at_once_and_spares_an_os_only_vault() {
        let root_master = scratch("sleep-master");
        let store_master = FakeStore::default();
        let vault_master = open(&root_master, Some(&store_master));
        vault_master
            .setup_master("twelve-chars-long-password")
            .unwrap();
        vault_master
            .save_login("https://example.com", "ada", "pw", None)
            .unwrap();
        // No idle window has passed; sleep must lock immediately anyway.
        assert!(vault_master.lock_now().unwrap());
        let snapshot = vault_master.snapshot().unwrap();
        assert!(snapshot.protection.locked);
        assert!(snapshot.logins.is_empty());
        assert!(!vault_master.lock_now().unwrap());

        let root_os = scratch("sleep-os");
        let store_os = FakeStore::default();
        let vault_os = open(&root_os, Some(&store_os));
        vault_os
            .save_login("https://example.com", "ada", "pw", None)
            .unwrap();
        assert!(!vault_os.lock_now().unwrap());
        let snapshot = vault_os.snapshot().unwrap();
        assert!(!snapshot.protection.locked);
        assert_eq!(snapshot.logins.len(), 1);
        cleanup(&root_master);
        cleanup(&root_os);
    }

    #[test]
    fn disposal_locks_the_vault_and_forgets_loaded_logins() {
        let root = scratch("dispose");
        let store = FakeStore::default();
        let vault = open(&root, Some(&store));
        let snapshot = vault
            .save_login("https://example.com", "ada", "pw", None)
            .unwrap();
        let id = snapshot.logins[0].id.clone();

        vault.dispose();
        let after = vault.snapshot().unwrap();
        assert!(after.protection.locked);
        assert!(after.logins.is_empty());
        assert!(vault.fill_secret(&id, "https://example.com").is_err());
        cleanup(&root);
    }

    #[test]
    fn removing_one_login_keeps_the_other_and_persists() {
        let root = scratch("remove");
        let store = FakeStore::default();
        let vault = open(&root, Some(&store));
        vault
            .save_login("https://a.example", "ada", "pw-a", None)
            .unwrap();
        let snapshot = vault
            .save_login("https://b.example", "grace", "pw-b", None)
            .unwrap();
        assert_eq!(snapshot.logins.len(), 2);
        let grace = snapshot
            .logins
            .iter()
            .find(|login| login.username == "grace")
            .unwrap()
            .id
            .clone();

        let after = vault.remove_login(&grace).unwrap();
        assert_eq!(after.logins.len(), 1);
        assert_eq!(after.logins[0].username, "ada");

        let reopened = open(&root, Some(&store));
        let snapshot = reopened.snapshot().unwrap();
        assert_eq!(snapshot.logins.len(), 1);
        assert_eq!(snapshot.logins[0].username, "ada");
        cleanup(&root);
    }

    #[test]
    fn settings_round_trip_and_autosave_requires_offer_save() {
        let root = scratch("settings");
        let store = FakeStore::default();
        let vault = open(&root, Some(&store));
        assert_eq!(vault.snapshot().unwrap().settings, VaultSettings::default());

        let error = vault
            .configure(VaultSettings {
                offer_save: false,
                autosave: true,
            })
            .unwrap_err();
        assert!(error.contains("offer"), "{error}");

        let snapshot = vault
            .configure(VaultSettings {
                offer_save: true,
                autosave: true,
            })
            .unwrap();
        assert!(snapshot.settings.offer_save);
        assert!(snapshot.settings.autosave);

        let reopened = open(&root, Some(&store));
        assert!(reopened.snapshot().unwrap().settings.autosave);
        cleanup(&root);
    }

    #[test]
    fn changing_the_master_password_keeps_saved_logins_readable() {
        let root = scratch("change-master");
        let store = FakeStore::default();
        let vault = open(&root, Some(&store));
        vault.setup_master("twelve-chars-long-password").unwrap();
        let snapshot = vault
            .save_login("https://example.com", "ada", "pw-one", None)
            .unwrap();
        let id = snapshot.logins[0].id.clone();

        vault
            .change_master("twelve-chars-long-password", "a brand new password")
            .unwrap();
        assert!(vault
            .reveal(&id, Some("twelve-chars-long-password"))
            .is_err());
        std::thread::sleep(Duration::from_millis(1100));
        assert_eq!(
            vault
                .reveal(&id, Some("a brand new password"))
                .unwrap()
                .password,
            "pw-one"
        );

        let reopened = open(&root, Some(&store));
        reopened.lock().unwrap();
        std::thread::sleep(Duration::from_millis(1100));
        let unlocked = reopened.unlock("a brand new password").unwrap();
        assert_eq!(unlocked.logins.len(), 1);
        cleanup(&root);
    }

    #[test]
    fn reveal_and_fill_leave_an_audit_trail_without_the_password() {
        let root = scratch("audit");
        let store = FakeStore::default();
        let vault = open(&root, Some(&store));
        let snapshot = vault
            .save_login("https://example.com", "ada", "secret-pw", None)
            .unwrap();
        let id = snapshot.logins[0].id.clone();
        vault.reveal(&id, None).unwrap();
        vault.fill_secret(&id, "https://example.com").unwrap();

        let text = std::fs::read_to_string(root.join("audit.jsonl")).unwrap();
        assert!(text.contains("\"event\":\"reveal\""));
        assert!(text.contains("\"event\":\"fill\""));
        assert!(text.contains(&id));
        assert!(!text.contains("secret-pw"));
        assert!(!text.contains("ada"));
        cleanup(&root);
    }

    fn offer_settings(vault: &BrowserVault, offer_save: bool, autosave: bool) {
        vault
            .configure(VaultSettings {
                offer_save,
                autosave,
            })
            .unwrap();
    }

    #[test]
    fn offer_save_off_drops_the_capture() {
        let root = scratch("capture-off");
        let store = FakeStore::default();
        let vault = open(&root, Some(&store));
        offer_settings(&vault, false, false);

        assert!(vault
            .offer_capture("https://example.com", "ada", "pw")
            .unwrap()
            .is_none());
        assert!(vault.snapshot().unwrap().logins.is_empty());
        assert!(vault.accept_capture().is_err());
        cleanup(&root);
    }

    #[test]
    fn autosave_saves_immediately_without_an_offer() {
        let root = scratch("capture-autosave");
        let store = FakeStore::default();
        let vault = open(&root, Some(&store));
        offer_settings(&vault, true, true);

        assert!(vault
            .offer_capture("https://example.com/login", "ada", "the-secret-pw")
            .unwrap()
            .is_none());
        let snapshot = vault.snapshot().unwrap();
        assert_eq!(snapshot.logins.len(), 1);
        assert_eq!(snapshot.logins[0].origin, "https://example.com");
        assert_eq!(snapshot.logins[0].username, "ada");
        assert!(vault.accept_capture().is_err());
        cleanup(&root);
    }

    #[test]
    fn an_offer_carries_origin_and_username_but_never_the_password() {
        let root = scratch("capture-offer");
        let store = FakeStore::default();
        let vault = open(&root, Some(&store));
        offer_settings(&vault, true, false);

        let offer = vault
            .offer_capture("https://example.com/login", "ada", "the-secret-pw")
            .unwrap()
            .expect("an offer when offer_save is on");
        assert_eq!(offer.origin, "https://example.com");
        assert_eq!(offer.username, "ada");
        let json = serde_json::to_value(&offer).unwrap();
        assert!(
            json.get("password").is_none(),
            "the offer must carry no password"
        );
        assert!(!serde_json::to_string(&offer)
            .unwrap()
            .contains("the-secret-pw"));
        assert!(
            vault.snapshot().unwrap().logins.is_empty(),
            "not saved until accepted"
        );

        let snapshot = vault.accept_capture().unwrap();
        assert_eq!(snapshot.logins.len(), 1);
        let id = snapshot.logins[0].id.clone();
        assert_eq!(
            vault
                .fill_secret(&id, "https://example.com")
                .unwrap()
                .password,
            "the-secret-pw"
        );
        cleanup(&root);
    }

    #[test]
    fn dismiss_drops_the_pending_password() {
        let root = scratch("capture-dismiss");
        let store = FakeStore::default();
        let vault = open(&root, Some(&store));
        offer_settings(&vault, true, false);

        assert!(vault
            .offer_capture("https://example.com", "ada", "pw")
            .unwrap()
            .is_some());
        vault.dismiss_capture();
        assert!(vault.accept_capture().is_err());
        assert!(vault.snapshot().unwrap().logins.is_empty());
        cleanup(&root);
    }

    #[test]
    fn an_already_saved_credential_is_not_offered_again() {
        let root = scratch("capture-dedupe");
        let store = FakeStore::default();
        let vault = open(&root, Some(&store));
        offer_settings(&vault, true, false);
        vault
            .save_login("https://example.com", "ada", "pw", None)
            .unwrap();

        assert!(vault
            .offer_capture("https://example.com", "ada", "pw")
            .unwrap()
            .is_none());
        assert!(vault
            .offer_capture("https://example.com", "ada", "a-new-pw")
            .unwrap()
            .is_some());
        cleanup(&root);
    }

    #[test]
    fn a_locked_or_unready_vault_offers_nothing() {
        let root = scratch("capture-locked");
        let store = FakeStore::default();
        let vault = open(&root, Some(&store));
        vault.setup_master("twelve-chars-long-password").unwrap();
        offer_settings(&vault, true, false);
        vault.lock().unwrap();
        assert!(vault
            .offer_capture("https://example.com", "ada", "pw")
            .unwrap()
            .is_none());

        let root_unready = scratch("capture-unready");
        let unready = open(&root_unready, None);
        offer_settings(&unready, true, false);
        assert!(unready
            .offer_capture("https://example.com", "ada", "pw")
            .unwrap()
            .is_none());
        cleanup(&root);
        cleanup(&root_unready);
    }

    #[test]
    fn locking_clears_a_pending_offer() {
        let root = scratch("capture-lock-clears");
        let store = FakeStore::default();
        let vault = open(&root, Some(&store));
        vault.setup_master("twelve-chars-long-password").unwrap();
        offer_settings(&vault, true, false);
        assert!(vault
            .offer_capture("https://example.com", "ada", "pw")
            .unwrap()
            .is_some());
        vault.lock().unwrap();
        assert!(vault.accept_capture().is_err());
        cleanup(&root);
    }

    #[test]
    fn a_bad_origin_or_empty_credential_is_dropped() {
        let root = scratch("capture-bad");
        let store = FakeStore::default();
        let vault = open(&root, Some(&store));
        offer_settings(&vault, true, false);

        assert!(vault
            .offer_capture("about:blank", "ada", "pw")
            .unwrap()
            .is_none());
        assert!(vault
            .offer_capture("https://example.com", "  ", "pw")
            .unwrap()
            .is_none());
        assert!(vault
            .offer_capture("https://example.com", "ada", "")
            .unwrap()
            .is_none());
        assert!(vault.snapshot().unwrap().logins.is_empty());
        cleanup(&root);
    }

    #[test]
    fn a_new_capture_replaces_the_previous_offer() {
        let root = scratch("capture-replace");
        let store = FakeStore::default();
        let vault = open(&root, Some(&store));
        offer_settings(&vault, true, false);

        assert!(vault
            .offer_capture("https://example.com", "ada", "pw-one")
            .unwrap()
            .is_some());
        let offer = vault
            .offer_capture("https://example.com", "grace", "pw-two")
            .unwrap()
            .unwrap();
        assert_eq!(offer.username, "grace");
        let snapshot = vault.accept_capture().unwrap();
        assert_eq!(snapshot.logins.len(), 1);
        assert_eq!(snapshot.logins[0].username, "grace");
        cleanup(&root);
    }
}
