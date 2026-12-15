//! Move user-deleted paths to the OS trash without extra crates.
//!
//! Only explicit user deletions call this module; internal cleanup code keeps
//! using permanent removal. A failed trash move is returned as an error and
//! never falls back to permanent deletion.
use std::fs::Metadata;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

/// Move `path` into the platform trash. Returns the trashed location when the
/// platform reports it (macOS and Linux); Windows' Shell API does not expose
/// the destination, so the original path is returned there.
pub fn trash_path(path: &Path) -> Result<PathBuf, String> {
    #[cfg(target_os = "macos")]
    {
        let root = platform_trash_root()?;
        trash_path_into(path, &root)
    }
    #[cfg(target_os = "linux")]
    {
        let root = platform_trash_root()?;
        freedesktop_trash_path_into(path, &root)
    }
    #[cfg(windows)]
    {
        trash_path_windows(path)
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
    {
        let root = platform_trash_root()?;
        trash_path_into(path, &root)
    }
}

/// Root folder of the user's trash on this platform.
pub fn platform_trash_root() -> Result<PathBuf, String> {
    #[cfg(target_os = "linux")]
    {
        if let Some(data) = std::env::var_os("XDG_DATA_HOME").filter(|value| !value.is_empty()) {
            return Ok(PathBuf::from(data).join("Trash"));
        }
        Ok(home_dir()?.join(".local/share/Trash"))
    }
    #[cfg(not(target_os = "linux"))]
    {
        Ok(home_dir()?.join(".Trash"))
    }
}

fn home_dir() -> Result<PathBuf, String> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .filter(|path| !path.as_os_str().is_empty())
        .ok_or_else(|| "Cannot locate the home folder for Trash".to_string())
}

/// Missing paths keep the long-standing "No such file or directory" suffix.
fn entry_metadata(path: &Path) -> Result<Metadata, String> {
    std::fs::symlink_metadata(path).map_err(|error| {
        if error.kind() == ErrorKind::NotFound {
            format!("{}: No such file or directory", path.display())
        } else {
            format!("{}: {error}", path.display())
        }
    })
}

fn split_stem_ext(name: &str) -> (&str, &str) {
    if let Some(rest) = name.strip_prefix('.') {
        if !rest.contains('.') {
            return (name, "");
        }
    }
    match name.rsplit_once('.') {
        Some((stem, _ext)) if !stem.is_empty() => (stem, &name[stem.len()..]),
        _ => (name, ""),
    }
}

fn unique_trash_name(
    path: &Path,
    files_dir: &Path,
    info_dir: Option<&Path>,
) -> Result<String, String> {
    let base = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .filter(|name| !name.is_empty())
        .ok_or_else(|| format!("{}: Cannot move this path to Trash", path.display()))?;
    let (stem, ext) = split_stem_ext(&base);
    for index in 1..=10_000 {
        let candidate = if index == 1 {
            base.clone()
        } else {
            format!("{stem} {index}{ext}")
        };
        let file_taken = std::fs::symlink_metadata(files_dir.join(&candidate)).is_ok();
        let info_taken = info_dir
            .map(|dir| {
                std::fs::symlink_metadata(dir.join(format!("{candidate}.trashinfo"))).is_ok()
            })
            .unwrap_or(false);
        if !file_taken && !info_taken {
            return Ok(candidate);
        }
    }
    Err(format!(
        "{}: Could not find a free name in Trash",
        path.display()
    ))
}

/// Move `path` directly into `trash_root` using collision-safe names. This is
/// the injectable helper tests use with a temporary trash root so they never
/// touch the real OS Trash.
pub fn trash_path_into(path: &Path, trash_root: &Path) -> Result<PathBuf, String> {
    let meta = entry_metadata(path)?;
    std::fs::create_dir_all(trash_root)
        .map_err(|error| format!("{}: {error}", trash_root.display()))?;
    let name = unique_trash_name(path, trash_root, None)?;
    let dest = trash_root.join(name);
    move_into_trash(path, &dest, &meta)?;
    Ok(dest)
}

/// Freedesktop Trash specification implementation used on Linux: items go to
/// `<trash_root>/files/<name>` with `<trash_root>/info/<name>.trashinfo`
/// recording the percent-encoded original path and an ISO deletion date.
pub fn freedesktop_trash_path_into(path: &Path, trash_root: &Path) -> Result<PathBuf, String> {
    let meta = entry_metadata(path)?;
    let files_dir = trash_root.join("files");
    let info_dir = trash_root.join("info");
    std::fs::create_dir_all(&files_dir)
        .map_err(|error| format!("{}: {error}", files_dir.display()))?;
    std::fs::create_dir_all(&info_dir)
        .map_err(|error| format!("{}: {error}", info_dir.display()))?;
    let name = unique_trash_name(path, &files_dir, Some(&info_dir))?;
    let dest = files_dir.join(name.as_str());
    let info_path = info_dir.join(format!("{name}.trashinfo"));
    let original = absolute_original_path(path);
    let info = format!(
        "[Trash Info]\nPath={}\nDeletionDate={}\n",
        percent_encode_path(&original),
        chrono::Local::now().format("%Y-%m-%dT%H:%M:%S")
    );
    std::fs::write(&info_path, info)
        .map_err(|error| format!("{}: {error}", info_path.display()))?;
    if let Err(error) = move_into_trash(path, &dest, &meta) {
        let _ = std::fs::remove_file(&info_path);
        return Err(error);
    }
    Ok(dest)
}

fn absolute_original_path(path: &Path) -> PathBuf {
    if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir()
            .map(|cwd| cwd.join(path))
            .unwrap_or_else(|_| path.to_path_buf())
    }
}

/// Percent-encode a path for a `.trashinfo` file (RFC 2396 style): keep
/// unreserved characters and `/`, encode everything else as `%XX`.
pub fn percent_encode_path(path: &Path) -> String {
    #[cfg(unix)]
    let bytes: Vec<u8> = {
        use std::os::unix::ffi::OsStrExt;
        path.as_os_str().as_bytes().to_vec()
    };
    #[cfg(not(unix))]
    let bytes: Vec<u8> = path.to_string_lossy().as_bytes().to_vec();
    let mut encoded = String::with_capacity(bytes.len());
    for byte in bytes {
        let keep = byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~' | b'/');
        if keep {
            encoded.push(byte as char);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}

fn is_cross_device(error: &std::io::Error) -> bool {
    #[cfg(unix)]
    {
        // EXDEV is 18 on Linux and macOS.
        if error.raw_os_error() == Some(18) {
            return true;
        }
    }
    #[cfg(windows)]
    {
        // ERROR_NOT_SAME_DEVICE
        if error.raw_os_error() == Some(17) {
            return true;
        }
    }
    error.kind() == ErrorKind::CrossesDevices
}

fn move_into_trash(path: &Path, dest: &Path, meta: &Metadata) -> Result<(), String> {
    match std::fs::rename(path, dest) {
        Ok(()) => Ok(()),
        Err(error) if is_cross_device(&error) => {
            if let Err(copy_error) = copy_entry(path, dest, meta) {
                remove_entry(dest, meta);
                return Err(format!("{}: {copy_error}", path.display()));
            }
            if let Err(remove_error) = remove_original(path, meta) {
                remove_entry(dest, meta);
                return Err(format!("{}: {remove_error}", path.display()));
            }
            Ok(())
        }
        Err(error) => Err(format!("{}: {error}", path.display())),
    }
}

fn copy_entry(source: &Path, dest: &Path, meta: &Metadata) -> Result<(), String> {
    let file_type = meta.file_type();
    if file_type.is_symlink() {
        let target =
            std::fs::read_link(source).map_err(|error| format!("{}: {error}", source.display()))?;
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&target, dest)
                .map_err(|error| format!("{}: {error}", dest.display()))
        }
        #[cfg(windows)]
        {
            let target_is_dir = std::fs::metadata(source)
                .map(|metadata| metadata.is_dir())
                .unwrap_or(false);
            let result = if target_is_dir {
                std::os::windows::fs::symlink_dir(&target, dest)
            } else {
                std::os::windows::fs::symlink_file(&target, dest)
            };
            result.map_err(|error| format!("{}: {error}", dest.display()))
        }
        #[cfg(not(any(unix, windows)))]
        {
            let _ = target;
            Err(format!(
                "{}: Symlinks are not supported here",
                source.display()
            ))
        }
    } else if file_type.is_dir() {
        std::fs::create_dir(dest).map_err(|error| format!("{}: {error}", dest.display()))?;
        let entries =
            std::fs::read_dir(source).map_err(|error| format!("{}: {error}", source.display()))?;
        for entry in entries {
            let entry = entry.map_err(|error| format!("{}: {error}", source.display()))?;
            let child = entry.path();
            let child_meta = std::fs::symlink_metadata(&child)
                .map_err(|error| format!("{}: {error}", child.display()))?;
            copy_entry(&child, &dest.join(entry.file_name()), &child_meta)?;
        }
        Ok(())
    } else if file_type.is_file() {
        std::fs::copy(source, dest)
            .map(|_| ())
            .map_err(|error| format!("{}: {error}", source.display()))
    } else {
        Err(format!("{}: Unsupported file type", source.display()))
    }
}

fn remove_original(path: &Path, meta: &Metadata) -> Result<(), String> {
    let file_type = meta.file_type();
    if file_type.is_symlink() {
        #[cfg(windows)]
        {
            if std::fs::metadata(path)
                .map(|metadata| metadata.is_dir())
                .unwrap_or(false)
            {
                return std::fs::remove_dir(path)
                    .map_err(|error| format!("{}: {error}", path.display()));
            }
        }
        return std::fs::remove_file(path).map_err(|error| format!("{}: {error}", path.display()));
    }
    if file_type.is_dir() {
        std::fs::remove_dir_all(path).map_err(|error| format!("{}: {error}", path.display()))
    } else {
        std::fs::remove_file(path).map_err(|error| format!("{}: {error}", path.display()))
    }
}

fn remove_entry(path: &Path, meta: &Metadata) {
    let file_type = meta.file_type();
    if file_type.is_dir() && !file_type.is_symlink() {
        let _ = std::fs::remove_dir_all(path);
    } else {
        let _ = std::fs::remove_file(path);
    }
}

#[cfg(windows)]
fn trash_path_windows(path: &Path) -> Result<PathBuf, String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::{
        SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FO_DELETE,
        SHFILEOPSTRUCTW,
    };
    entry_metadata(path)?;
    let mut wide: Vec<u16> = path.as_os_str().encode_wide().collect();
    wide.push(0);
    wide.push(0);
    let mut operation: SHFILEOPSTRUCTW = unsafe { std::mem::zeroed() };
    operation.wFunc = FO_DELETE;
    operation.pFrom = wide.as_ptr();
    operation.fFlags = (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI) as u16;
    let result = unsafe { SHFileOperationW(&mut operation) };
    if result != 0 || operation.fAnyOperationsAborted != 0 {
        return Err(format!(
            "{}: Could not move to the Recycle Bin (Windows error {result})",
            path.display()
        ));
    }
    Ok(path.to_path_buf())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp() -> tempfile::TempDir {
        tempfile::tempdir().unwrap()
    }

    #[test]
    fn moves_a_file_into_the_given_trash_root_preserving_content() {
        let dir = tmp();
        let trash = tmp();
        let file = dir.path().join("notes.txt");
        std::fs::write(&file, "keep me\n").unwrap();
        let trashed = trash_path_into(&file, trash.path()).unwrap();
        assert!(!file.exists());
        assert_eq!(trashed, trash.path().join("notes.txt"));
        assert_eq!(std::fs::read_to_string(&trashed).unwrap(), "keep me\n");
    }

    #[test]
    fn moves_a_folder_with_its_contents() {
        let dir = tmp();
        let trash = tmp();
        let folder = dir.path().join("src");
        std::fs::create_dir_all(folder.join("nested")).unwrap();
        std::fs::write(folder.join("a.rs"), "fn a() {}\n").unwrap();
        std::fs::write(folder.join("nested/b.rs"), "fn b() {}\n").unwrap();
        let trashed = trash_path_into(&folder, trash.path()).unwrap();
        assert!(!folder.exists());
        assert_eq!(trashed, trash.path().join("src"));
        assert_eq!(
            std::fs::read_to_string(trashed.join("nested/b.rs")).unwrap(),
            "fn b() {}\n"
        );
    }

    #[cfg(unix)]
    #[test]
    fn moves_a_symlink_without_touching_its_target() {
        let dir = tmp();
        let trash = tmp();
        let target = dir.path().join("target.txt");
        std::fs::write(&target, "safe\n").unwrap();
        let link = dir.path().join("link.txt");
        std::os::unix::fs::symlink(&target, &link).unwrap();
        let trashed = trash_path_into(&link, trash.path()).unwrap();
        assert!(!link.exists());
        assert!(target.exists());
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "safe\n");
        let moved_link = trash.path().join("link.txt");
        assert_eq!(trashed, moved_link);
        assert!(std::fs::symlink_metadata(&moved_link)
            .unwrap()
            .file_type()
            .is_symlink());
        assert_eq!(std::fs::read_link(&moved_link).unwrap(), target);
    }

    #[test]
    fn collision_names_are_unique_and_keep_extension() {
        let dir = tmp();
        let trash = tmp();
        std::fs::write(trash.path().join("report.txt"), "old").unwrap();
        let file = dir.path().join("report.txt");
        std::fs::write(&file, "new").unwrap();
        let trashed = trash_path_into(&file, trash.path()).unwrap();
        assert_eq!(trashed, trash.path().join("report 2.txt"));
        assert_eq!(
            std::fs::read_to_string(trash.path().join("report.txt")).unwrap(),
            "old"
        );
        assert_eq!(std::fs::read_to_string(&trashed).unwrap(), "new");

        std::fs::write(&file, "newest").unwrap();
        let third = trash_path_into(&file, trash.path()).unwrap();
        assert_eq!(third, trash.path().join("report 3.txt"));
    }

    #[test]
    fn missing_path_keeps_the_original_error_text() {
        let dir = tmp();
        let trash = tmp();
        let missing = dir.path().join("gone.txt");
        let error = trash_path_into(&missing, trash.path()).unwrap_err();
        assert!(
            error.ends_with("No such file or directory"),
            "unexpected error: {error}"
        );
    }

    #[cfg(unix)]
    #[test]
    fn broken_symlink_is_still_trashed_as_a_link() {
        let dir = tmp();
        let trash = tmp();
        let link = dir.path().join("dangling");
        std::os::unix::fs::symlink(dir.path().join("missing-target"), &link).unwrap();
        let trashed = trash_path_into(&link, trash.path()).unwrap();
        assert!(std::fs::symlink_metadata(&link).is_err());
        assert!(std::fs::symlink_metadata(&trashed)
            .unwrap()
            .file_type()
            .is_symlink());
    }

    #[test]
    fn freedesktop_trash_writes_trashinfo_and_percent_encodes_path() {
        let dir = tmp();
        let trash = tmp();
        let file = dir.path().join("my file #1.txt");
        std::fs::write(&file, "payload").unwrap();
        let trashed = freedesktop_trash_path_into(&file, trash.path()).unwrap();
        assert_eq!(trashed, trash.path().join("files").join("my file #1.txt"));
        assert!(!file.exists());
        assert_eq!(std::fs::read_to_string(&trashed).unwrap(), "payload");
        let info =
            std::fs::read_to_string(trash.path().join("info").join("my file #1.txt.trashinfo"))
                .unwrap();
        let expected_path = percent_encode_path(&file);
        assert!(
            expected_path.contains("my%20file%20%231.txt"),
            "{expected_path}"
        );
        assert!(info.starts_with("[Trash Info]\n"));
        assert!(info.contains(&format!("Path={expected_path}\n")));
        let date = info
            .lines()
            .find_map(|line| line.strip_prefix("DeletionDate="))
            .unwrap();
        assert_eq!(date.len(), 19, "expected YYYY-MM-DDThh:mm:ss, got {date}");
        assert_eq!(&date[4..5], "-");
        assert_eq!(&date[10..11], "T");
    }

    #[test]
    fn freedesktop_collision_avoids_clashing_with_existing_info_files() {
        let dir = tmp();
        let trash = tmp();
        std::fs::create_dir_all(trash.path().join("files")).unwrap();
        std::fs::create_dir_all(trash.path().join("info")).unwrap();
        std::fs::write(
            trash.path().join("info").join("dup.txt.trashinfo"),
            "[Trash Info]\n",
        )
        .unwrap();
        let file = dir.path().join("dup.txt");
        std::fs::write(&file, "data").unwrap();
        let trashed = freedesktop_trash_path_into(&file, trash.path()).unwrap();
        assert_eq!(trashed, trash.path().join("files").join("dup 2.txt"));
        assert!(trash
            .path()
            .join("info")
            .join("dup 2.txt.trashinfo")
            .is_file());
    }

    #[cfg(unix)]
    #[test]
    fn cross_device_fallback_copies_then_removes() {
        let dir = tmp();
        let dest_dir = tmp();
        let file = dir.path().join("moved.txt");
        std::fs::write(&file, "copied").unwrap();
        let meta = std::fs::symlink_metadata(&file).unwrap();
        let dest = dest_dir.path().join("moved.txt");
        // Exercise the copy-then-remove branch directly (rename would work
        // inside one filesystem).
        copy_entry(&file, &dest, &meta).unwrap();
        remove_original(&file, &meta).unwrap();
        assert!(!file.exists());
        assert_eq!(std::fs::read_to_string(&dest).unwrap(), "copied");
    }

    #[cfg(unix)]
    #[test]
    fn cross_device_symlink_copy_recreates_the_link() {
        let dir = tmp();
        let dest_dir = tmp();
        let target = dir.path().join("target.txt");
        std::fs::write(&target, "target").unwrap();
        let link = dir.path().join("link");
        std::os::unix::fs::symlink(&target, &link).unwrap();
        let meta = std::fs::symlink_metadata(&link).unwrap();
        let dest = dest_dir.path().join("link");
        copy_entry(&link, &dest, &meta).unwrap();
        remove_original(&link, &meta).unwrap();
        assert!(target.exists());
        assert!(std::fs::symlink_metadata(&link).is_err());
        assert_eq!(std::fs::read_link(&dest).unwrap(), target);
    }

    #[cfg(unix)]
    #[test]
    fn cross_device_directory_copy_preserves_symlinks_inside() {
        let dir = tmp();
        let dest_dir = tmp();
        let folder = dir.path().join("tree");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(folder.join("real.txt"), "real").unwrap();
        std::os::unix::fs::symlink("real.txt", folder.join("alias.txt")).unwrap();
        let meta = std::fs::symlink_metadata(&folder).unwrap();
        let dest = dest_dir.path().join("tree");
        copy_entry(&folder, &dest, &meta).unwrap();
        remove_original(&folder, &meta).unwrap();
        assert!(!folder.exists());
        assert_eq!(
            std::fs::read_to_string(dest.join("real.txt")).unwrap(),
            "real"
        );
        assert!(std::fs::symlink_metadata(dest.join("alias.txt"))
            .unwrap()
            .file_type()
            .is_symlink());
    }
}
