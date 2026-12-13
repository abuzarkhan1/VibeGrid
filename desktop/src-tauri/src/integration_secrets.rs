//! OS-backed storage for integration credentials, with safe legacy migration.
use fs2::FileExt;
use std::fs;
use std::path::Path;

fn entry(path: &Path) -> Result<keyring::Entry, String> {
    let account = path.to_str().ok_or("Invalid credential storage path")?;
    keyring::Entry::new("com.vibegrid.integrations", account)
        .map_err(|e| format!("Could not access secure credential store: {e}"))
}

fn remove_legacy(path: &Path) -> Result<(), String> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Could not remove legacy credential file: {e}")),
    }
}

// A stable sibling lock coordinates migration, writes and deletion across windows
// and app processes. Never remove the lock file while another process may use it.
fn with_lock<T>(path: &Path, operation: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    let parent = path.parent().ok_or("Invalid credential storage path")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let mut lock_name = path.as_os_str().to_os_string();
    lock_name.push(".lock");
    let file = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(std::path::PathBuf::from(lock_name))
        .map_err(|e| format!("Could not open credential lock: {e}"))?;
    file.lock_exclusive()
        .map_err(|e| format!("Could not lock credentials: {e}"))?;
    let result = operation();
    let unlock = FileExt::unlock(&file).map_err(|e| format!("Could not unlock credentials: {e}"));
    match (result, unlock) {
        (Err(e), _) => Err(e),
        (Ok(_), Err(e)) => Err(e),
        (Ok(value), Ok(())) => Ok(value),
    }
}

pub fn read(path: &Path) -> Result<Option<String>, String> {
    with_lock(path, || read_locked(path))
}

fn read_locked(path: &Path) -> Result<Option<String>, String> {
    let entry = entry(path)?;
    match entry.get_password() {
        Ok(value) => {
            remove_legacy(path)?;
            Ok(Some(value))
        }
        Err(keyring::Error::NoEntry) => migrate_legacy(path, |value| {
            entry
                .set_password(value)
                .map_err(|e| format!("Could not migrate credentials to secure storage: {e}"))
        }),
        Err(e) => Err(format!("Could not read secure credentials: {e}")),
    }
}

fn migrate_legacy(
    path: &Path,
    store: impl FnOnce(&str) -> Result<(), String>,
) -> Result<Option<String>, String> {
    let value = match fs::read_to_string(path) {
        Ok(value) => value,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    store(&value)?;
    remove_legacy(path)?;
    Ok(Some(value))
}

pub fn write(path: &Path, value: &str) -> Result<(), String> {
    with_lock(path, || write_locked(path, value))
}

fn write_locked(path: &Path, value: &str) -> Result<(), String> {
    entry(path)?
        .set_password(value)
        .map_err(|e| format!("Could not save secure credentials: {e}"))?;
    remove_legacy(path)
}

pub fn delete(path: &Path) -> Result<(), String> {
    with_lock(path, || delete_locked(path))
}

fn delete_locked(path: &Path) -> Result<(), String> {
    remove_legacy(path)?;
    match entry(path)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("Could not delete secure credentials: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migration_cannot_restore_a_stale_secret_after_write_or_delete() {
        use std::sync::{mpsc, Arc, Mutex};
        use std::thread;
        for deleting in [false, true] {
            let dir =
                std::env::temp_dir().join(format!("vibegrid-secret-race-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(&dir).unwrap();
            let path = dir.join("credential");
            fs::write(&path, "old").unwrap();
            let stored = Arc::new(Mutex::new(None::<String>));
            let (entered_tx, entered_rx) = mpsc::channel();
            let (release_tx, release_rx) = mpsc::channel();
            let first_path = path.clone();
            let first_store = Arc::clone(&stored);
            let migration = thread::spawn(move || {
                with_lock(&first_path, || {
                    migrate_legacy(&first_path, |old| {
                        entered_tx.send(()).unwrap();
                        release_rx.recv().unwrap();
                        *first_store.lock().unwrap() = Some(old.to_string());
                        Ok(())
                    })
                })
                .unwrap()
            });
            entered_rx.recv().unwrap();
            let second_path = path.clone();
            let second_store = Arc::clone(&stored);
            let update = thread::spawn(move || {
                with_lock(&second_path, || {
                    *second_store.lock().unwrap() =
                        if deleting { None } else { Some("new".into()) };
                    Ok(())
                })
                .unwrap()
            });
            release_tx.send(()).unwrap();
            migration.join().unwrap();
            update.join().unwrap();
            assert_eq!(
                *stored.lock().unwrap(),
                if deleting { None } else { Some("new".into()) }
            );
            fs::remove_dir_all(dir).unwrap();
        }
    }

    #[test]
    fn migration_keeps_legacy_file_until_secure_save_succeeds() {
        let dir =
            std::env::temp_dir().join(format!("vibegrid-secret-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("credential");
        fs::write(&path, "secret").unwrap();
        assert!(migrate_legacy(&path, |_| Err("locked".into())).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "secret");
        assert_eq!(
            migrate_legacy(&path, |value| {
                assert_eq!(value, "secret");
                Ok(())
            })
            .unwrap()
            .as_deref(),
            Some("secret")
        );
        assert!(!path.exists());
        fs::remove_dir_all(dir).unwrap();
    }
}
