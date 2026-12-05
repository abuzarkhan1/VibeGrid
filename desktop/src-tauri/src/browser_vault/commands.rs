//! Tauri glue for saved logins. The vault opens lazily and retries after a
//! failed open, so a locked OS key store never stops VibeGrid from starting.

use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, State};

use super::fill;
use super::keys::{KeyStore, KeyringStore};
use super::service::{BrowserVault, Revealed, Snapshot, VaultSettings};
use crate::browser::BrowserWebviews;

const KEYRING_SERVICE: &str = "com.vibegrid.browser-vault";
const KEYRING_ACCOUNT: &str = "data-key";
const FILL_TIMEOUT: Duration = Duration::from_secs(5);

pub struct VaultHost {
    directory: PathBuf,
    inner: Mutex<Result<BrowserVault, String>>,
}

impl VaultHost {
    fn new(directory: PathBuf) -> Self {
        Self {
            directory,
            inner: Mutex::new(Err("The browser vault has not been opened yet.".to_string())),
        }
    }

    pub fn dispose(&self) {
        if let Ok(guard) = self.inner.lock() {
            if let Ok(vault) = guard.as_ref() {
                vault.dispose();
            }
        }
    }

    /// Periodic idle sweep driven by the host timer, so the vault locks even
    /// when no command runs. Returns whether it locked.
    fn sweep(&self) -> bool {
        self.with_open(|vault| vault.sweep_idle(Instant::now()))
            .and_then(Result::ok)
            .unwrap_or(false)
    }

    /// Lock at once for system sleep. Returns whether it locked.
    #[cfg(any(target_os = "macos", test))]
    fn lock_for_sleep(&self) -> bool {
        self.with_open(|vault| vault.lock_now())
            .and_then(Result::ok)
            .unwrap_or(false)
    }

    /// Housekeeping must never open a closed vault: opening it reads the OS
    /// key store, and at launch that read raises a Keychain prompt before the
    /// user has asked for any saved login.
    fn with_open<T>(
        &self,
        f: impl FnOnce(&BrowserVault) -> Result<T, String>,
    ) -> Option<Result<T, String>> {
        let guard = self.inner.lock().ok()?;
        match guard.as_ref() {
            Ok(vault) => Some(f(vault)),
            Err(_) => None,
        }
    }

    /// Offer a captured sign-in for saving. The password stays in the host;
    /// the returned offer carries only origin and username.
    #[cfg(target_os = "macos")]
    pub fn offer_capture(
        &self,
        origin: &str,
        username: &str,
        password: &str,
    ) -> Result<Option<super::service::SaveOffer>, String> {
        self.with(|vault| vault.offer_capture(origin, username, password))
    }

    fn with<T>(&self, f: impl FnOnce(&BrowserVault) -> Result<T, String>) -> Result<T, String> {
        let mut guard = self
            .inner
            .lock()
            .map_err(|_| "The browser vault is unavailable.".to_string())?;
        if guard.is_err() {
            let store: Option<Box<dyn KeyStore>> = Some(Box::new(KeyringStore::new(
                KEYRING_SERVICE,
                KEYRING_ACCOUNT,
            )));
            *guard = BrowserVault::open(self.directory.clone(), store);
        }
        match guard.as_ref() {
            Ok(vault) => f(vault),
            Err(error) => Err(error.clone()),
        }
    }
}

pub fn init(app: &AppHandle) -> Result<(), String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|_| "The app data folder is unavailable.".to_string())?
        .join("browser-vault");
    app.manage(VaultHost::new(directory));
    Ok(())
}

/// Sweep the idle lock on a timer so a walked-away session locks without any
/// command running, and lock immediately when macOS is about to sleep.
pub fn start_idle_guard(app: &AppHandle) {
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_secs(30));
        loop {
            ticker.tick().await;
            handle.state::<VaultHost>().sweep();
        }
    });
    #[cfg(target_os = "macos")]
    observe_sleep(app);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn housekeeping_leaves_a_closed_vault_closed() {
        let host = VaultHost::new(std::env::temp_dir().join("vibegrid-vault-sweep-test"));
        assert!(!host.sweep());
        assert!(!host.lock_for_sleep());
        assert!(host.inner.lock().unwrap().is_err());
    }
}

#[cfg(target_os = "macos")]
fn observe_sleep(app: &AppHandle) {
    use std::ptr::NonNull;

    use block2::RcBlock;
    use objc2_app_kit::{NSWorkspace, NSWorkspaceWillSleepNotification};
    use objc2_foundation::NSNotification;

    let handle = app.clone();
    let block = RcBlock::new(move |_note: NonNull<NSNotification>| {
        handle.state::<VaultHost>().lock_for_sleep();
    });
    let observer = unsafe {
        let center = NSWorkspace::sharedWorkspace().notificationCenter();
        center.addObserverForName_object_queue_usingBlock(
            Some(NSWorkspaceWillSleepNotification),
            None,
            None,
            &block,
        )
    };
    // The observer lives for the whole process; forgetting the retain keeps it
    // registered without needing a Send/Sync home for a main-thread-only object.
    std::mem::forget(observer);
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FillReport {
    pub filled_username: bool,
    pub filled_password: bool,
}

#[tauri::command]
pub fn browser_vault_status(host: State<'_, VaultHost>) -> Result<Snapshot, String> {
    host.with(|vault| {
        let _ = vault.sweep_idle(Instant::now());
        vault.snapshot()
    })
}

#[tauri::command]
pub fn browser_vault_setup_master(
    host: State<'_, VaultHost>,
    password: String,
) -> Result<Snapshot, String> {
    host.with(|vault| vault.setup_master(&password))
}

#[tauri::command]
pub fn browser_vault_change_master(
    host: State<'_, VaultHost>,
    current: String,
    new: String,
) -> Result<Snapshot, String> {
    host.with(|vault| vault.change_master(&current, &new))
}

#[tauri::command]
pub fn browser_vault_unlock(
    host: State<'_, VaultHost>,
    password: String,
) -> Result<Snapshot, String> {
    host.with(|vault| vault.unlock(&password))
}

#[tauri::command]
pub fn browser_vault_lock(host: State<'_, VaultHost>) -> Result<Snapshot, String> {
    host.with(|vault| vault.lock())
}

#[tauri::command]
pub fn browser_vault_configure(
    host: State<'_, VaultHost>,
    settings: VaultSettings,
) -> Result<Snapshot, String> {
    host.with(|vault| vault.configure(settings))
}

#[tauri::command]
pub fn browser_vault_save_login(
    host: State<'_, VaultHost>,
    origin: String,
    username: String,
    password: String,
    label: Option<String>,
) -> Result<Snapshot, String> {
    host.with(|vault| vault.save_login(&origin, &username, &password, label))
}

#[tauri::command]
pub fn browser_vault_remove_login(
    host: State<'_, VaultHost>,
    id: String,
) -> Result<Snapshot, String> {
    host.with(|vault| vault.remove_login(&id))
}

#[tauri::command]
pub fn browser_vault_reveal(
    host: State<'_, VaultHost>,
    id: String,
    master_password: Option<String>,
) -> Result<Revealed, String> {
    host.with(|vault| vault.reveal(&id, master_password.as_deref()))
}

#[tauri::command]
pub fn browser_vault_fill(
    app: AppHandle,
    host: State<'_, VaultHost>,
    webviews: State<'_, BrowserWebviews>,
    pane_id: String,
    id: String,
) -> Result<FillReport, String> {
    let page_origin = vibegrid_app_core::browser_vault::store::normalize_origin(
        &crate::browser::current_url(&app, &pane_id)?,
    )?;
    let secret = host.with(|vault| {
        let _ = vault.sweep_idle(Instant::now());
        vault.fill_secret(&id, &page_origin)
    })?;
    let script = fill::script(&page_origin, &secret.username, &secret.password);
    let answer = webviews.eval_json(&pane_id, &script, FILL_TIMEOUT)?;
    if let Some(error) = answer.get("error").and_then(Value::as_str) {
        return Err(error.to_string());
    }
    Ok(FillReport {
        filled_username: answer
            .get("filledUsername")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        filled_password: answer
            .get("filledPassword")
            .and_then(Value::as_bool)
            .unwrap_or(false),
    })
}

#[tauri::command]
pub fn browser_vault_accept_capture(host: State<'_, VaultHost>) -> Result<Snapshot, String> {
    host.with(|vault| vault.accept_capture())
}

#[tauri::command]
pub fn browser_vault_dismiss_capture(host: State<'_, VaultHost>) -> Result<(), String> {
    host.with(|vault| {
        vault.dismiss_capture();
        Ok(())
    })
}
