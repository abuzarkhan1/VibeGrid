//! Private-file reads and writes for the vault directory: symlinks refused,
//! modes forced, bytes flushed before an atomic rename.

use std::io::{Read, Write};
use std::path::Path;
use zeroize::Zeroizing;

pub fn read_private(path: &Path, max: usize) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
    #[cfg(unix)]
    let file = {
        use std::os::unix::fs::OpenOptionsExt;
        match std::fs::OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW)
            .open(path)
        {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err("Vault file could not be read.".into()),
        }
    };
    #[cfg(not(unix))]
    let file = match std::fs::File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("Vault file could not be read.".into()),
    };

    let metadata = file
        .metadata()
        .map_err(|_| "Vault file could not be read.".to_string())?;
    if !metadata.is_file() || metadata.len() > max as u64 {
        return Err("Invalid vault file.".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if metadata.mode() & 0o077 != 0 || metadata.uid() != unsafe { libc::geteuid() } {
            return Err("Invalid vault file.".into());
        }
    }
    let mut bytes = Zeroizing::new(Vec::with_capacity(metadata.len() as usize));
    file.take(max as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Vault file could not be read.".to_string())?;
    if bytes.len() > max {
        return Err("Invalid vault file.".into());
    }
    Ok(Some(bytes))
}

pub fn write_private(dir: &Path, path: &Path, bytes: &[u8]) -> Result<(), String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        std::fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(dir)
            .map_err(|_| "Vault directory could not be created.".to_string())?;
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))
            .map_err(|_| "Vault directory could not be created.".to_string())?;
    }
    #[cfg(not(unix))]
    std::fs::create_dir_all(dir)
        .map_err(|_| "Vault directory could not be created.".to_string())?;

    let suffix = crate::browser_vault::crypto::random_bytes::<8>()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| "vault".to_string());
    let temporary = dir.join(format!(".{name}.{suffix}.tmp"));

    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options
        .open(&temporary)
        .map_err(|_| "Vault file could not be written.".to_string())?;

    let result = (|| -> std::io::Result<()> {
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        #[cfg(windows)]
        let _ = std::fs::remove_file(path);
        std::fs::rename(&temporary, path)?;
        #[cfg(unix)]
        {
            let directory = std::fs::File::open(dir)?;
            directory.sync_all()?;
        }
        Ok(())
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&temporary);
    }
    result.map_err(|_| "Vault file could not be written.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(label: &str) -> std::path::PathBuf {
        let root =
            std::env::temp_dir().join(format!("vibegrid-vault-{label}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    #[test]
    fn writes_round_trip_and_missing_files_read_as_none() {
        let root = scratch("roundtrip");
        let path = root.join("vault.json");
        assert!(read_private(&path, 1024).unwrap().is_none());

        write_private(&root, &path, b"sealed").unwrap();
        assert_eq!(
            read_private(&path, 1024).unwrap().unwrap().as_slice(),
            b"sealed"
        );

        write_private(&root, &path, b"replaced").unwrap();
        assert_eq!(
            read_private(&path, 1024).unwrap().unwrap().as_slice(),
            b"replaced"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn files_are_private_and_the_directory_is_owner_only() {
        use std::os::unix::fs::PermissionsExt;

        let root = scratch("modes");
        let directory = root.join("nested");
        let path = directory.join("vault.json");
        write_private(&directory, &path, b"sealed").unwrap();

        let file_mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(file_mode, 0o600, "the vault file must stay owner-only");
        let dir_mode = std::fs::metadata(&directory).unwrap().permissions().mode() & 0o777;
        assert_eq!(dir_mode, 0o700, "the vault directory must stay owner-only");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_symlink_is_refused_instead_of_followed() {
        let root = scratch("symlink");
        let outside = root.join("outside.json");
        std::fs::write(&outside, b"user data").unwrap();
        let link = root.join("vault.json");
        std::os::unix::fs::symlink(&outside, &link).unwrap();

        assert!(read_private(&link, 1024).is_err());
        assert_eq!(std::fs::read(&outside).unwrap(), b"user data");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn oversized_and_non_file_sources_are_refused() {
        let root = scratch("oversized");
        let path = root.join("vault.json");
        std::fs::write(&path, b"123456").unwrap();
        assert!(read_private(&path, 5).is_err());
        assert!(read_private(&root, 1024).is_err());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_write_leaves_no_temporary_files_behind() {
        let root = scratch("atomic");
        let path = root.join("vault.json");
        write_private(&root, &path, b"one").unwrap();
        write_private(&root, &path, b"two").unwrap();

        let names = std::fs::read_dir(&root)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect::<Vec<_>>();
        assert_eq!(names, vec!["vault.json".to_string()]);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_group_or_world_readable_file_is_refused() {
        use std::os::unix::fs::PermissionsExt;

        let root = scratch("loose-mode");
        let path = root.join("vault.json");
        std::fs::write(&path, b"sealed").unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
        assert!(read_private(&path, 1024).is_err());

        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).unwrap();
        assert!(read_private(&path, 1024).unwrap().is_some());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_pre_existing_loose_directory_is_tightened_on_write() {
        use std::os::unix::fs::PermissionsExt;

        let root = scratch("loose-dir");
        let directory = root.join("nested");
        std::fs::create_dir(&directory).unwrap();
        std::fs::set_permissions(&directory, std::fs::Permissions::from_mode(0o755)).unwrap();
        let path = directory.join("vault.json");
        write_private(&directory, &path, b"sealed").unwrap();

        let dir_mode = std::fs::metadata(&directory).unwrap().permissions().mode() & 0o777;
        assert_eq!(dir_mode, 0o700);
        std::fs::remove_dir_all(root).unwrap();
    }
}
