use std::fs::File;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

use serde_json::{json, Value};

use super::auth::{sha256_hex, Ids};
use super::protocol::{Failure, SAVE_TEXT};

const ENTRIES: usize = 500;
const HASH_LIMIT: u64 = 8 * 1024 * 1024;

const SECRET_NAMES: [&str; 22] = [
    ".env",
    ".envrc",
    ".netrc",
    "_netrc",
    ".npmrc",
    ".yarnrc",
    ".pypirc",
    ".pgpass",
    ".htpasswd",
    ".git-credentials",
    ".dockercfg",
    "credentials",
    "credentials.json",
    "secrets.json",
    "secrets.yml",
    "secrets.yaml",
    "secrets.toml",
    "id_rsa",
    "id_dsa",
    "id_ecdsa",
    "id_ed25519",
    "local.properties",
];
const SECRET_FOLDERS: [&str; 6] = [".git", ".ssh", ".aws", ".gnupg", ".azure", ".kube"];
const SECRET_SUFFIXES: [&str; 9] = [
    ".pem",
    ".key",
    ".p12",
    ".pfx",
    ".jks",
    ".keystore",
    ".kdbx",
    ".tfstate",
    ".tfvars",
];
const DEVICES: [&str; 6] = ["con", "prn", "aux", "nul", "conin$", "conout$"];

fn device_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or(name).trim_end();
    DEVICES.contains(&stem)
        || (stem.len() == 4
            && (stem.starts_with("com") || stem.starts_with("lpt"))
            && stem.as_bytes()[3].is_ascii_digit())
}

pub fn hidden_name(name: &str) -> bool {
    let name = name.to_lowercase();
    SECRET_FOLDERS.contains(&name.as_str())
        || SECRET_NAMES.contains(&name.as_str())
        || (name.starts_with(".env.")
            && !matches!(
                name.as_str(),
                ".env.example" | ".env.sample" | ".env.template"
            ))
        || SECRET_SUFFIXES.iter().any(|suffix| name.ends_with(suffix))
        || device_name(&name)
}

pub fn parts(relative: &str) -> Result<Vec<String>, Failure> {
    if relative.is_empty() {
        return Ok(Vec::new());
    }
    if relative.contains(['\0', '\\', ':']) || relative.len() > 4096 {
        return Err(Failure::FORBIDDEN);
    }
    let mut out = Vec::new();
    for component in Path::new(relative).components() {
        let Component::Normal(name) = component else {
            return Err(Failure::FORBIDDEN);
        };
        let name = name.to_str().ok_or(Failure::FORBIDDEN)?;
        if hidden_name(name) || name.ends_with(['.', ' ']) {
            return Err(Failure::FORBIDDEN);
        }
        out.push(name.to_string());
    }
    Ok(out)
}

pub fn permitted(relative: &str) -> bool {
    parts(relative).is_ok_and(|parts| !parts.is_empty())
}

pub fn root(path: &str) -> Result<PathBuf, Failure> {
    crate::fs::expand_home(path)
        .canonicalize()
        .ok()
        .filter(|path| path.is_dir())
        .ok_or(Failure::new(404, "project_missing"))
}

#[cfg(unix)]
pub(super) mod handle {
    use super::*;
    use std::ffi::{CStr, CString};
    use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};

    fn failure() -> Failure {
        match std::io::Error::last_os_error().raw_os_error() {
            Some(libc::ENOENT) => Failure::MISSING,
            _ => Failure::FORBIDDEN,
        }
    }

    pub fn open_at(
        dir: &OwnedFd,
        name: &str,
        flags: libc::c_int,
        mode: libc::c_uint,
    ) -> Result<OwnedFd, Failure> {
        let name = CString::new(name).map_err(|_| Failure::FORBIDDEN)?;
        // SAFETY: `dir` is an open descriptor and `name` is a valid C string for this call.
        let fd = unsafe {
            libc::openat(
                dir.as_raw_fd(),
                name.as_ptr(),
                flags | libc::O_NOFOLLOW | libc::O_CLOEXEC,
                mode,
            )
        };
        if fd < 0 {
            return Err(failure());
        }
        // SAFETY: `openat` returned a new descriptor that nothing else owns.
        Ok(unsafe { OwnedFd::from_raw_fd(fd) })
    }

    pub fn folder(root: &Path, parts: &[String]) -> Result<OwnedFd, Failure> {
        let file = File::open(root).map_err(|_| Failure::MISSING)?;
        let mut current: OwnedFd = file.into();
        for part in parts {
            current = open_at(&current, part, libc::O_RDONLY | libc::O_DIRECTORY, 0)?;
        }
        Ok(current)
    }

    pub fn file(root: &Path, parts: &[String]) -> Result<File, Failure> {
        let (name, folders) = parts.split_last().ok_or(Failure::MISSING)?;
        let folder = folder(root, folders)?;
        let file: File = open_at(&folder, name, libc::O_RDONLY | libc::O_NONBLOCK, 0)?.into();
        if !file.metadata().map_err(|_| Failure::MISSING)?.is_file() {
            return Err(Failure::FORBIDDEN);
        }
        Ok(file)
    }

    pub fn list(
        root: &Path,
        parts: &[String],
    ) -> Result<Vec<(String, &'static str, u64)>, Failure> {
        let folder = folder(root, parts)?;
        let copy = folder.try_clone().map_err(|_| Failure::INTERNAL)?;
        use std::os::fd::IntoRawFd;
        // SAFETY: `fdopendir` takes ownership of the cloned descriptor.
        let stream = unsafe { libc::fdopendir(copy.into_raw_fd()) };
        if stream.is_null() {
            return Err(Failure::FORBIDDEN);
        }
        let mut out = Vec::new();
        loop {
            // SAFETY: `stream` stays open until the `closedir` below.
            let entry = unsafe { libc::readdir(stream) };
            if entry.is_null() {
                break;
            }
            // SAFETY: `readdir` returned an entry with a terminated name.
            let raw = unsafe { CStr::from_ptr((*entry).d_name.as_ptr()) };
            let Ok(name) = raw.to_str() else { continue };
            if name == "." || name == ".." || hidden_name(name) {
                continue;
            }
            // SAFETY: a zeroed `stat` is a valid output buffer.
            let mut stat: libc::stat = unsafe { std::mem::zeroed() };
            // SAFETY: the descriptor, name and buffer are valid for this call.
            let result = unsafe {
                libc::fstatat(
                    folder.as_raw_fd(),
                    raw.as_ptr(),
                    &mut stat,
                    libc::AT_SYMLINK_NOFOLLOW,
                )
            };
            if result != 0 {
                continue;
            }
            let kind = match stat.st_mode & libc::S_IFMT {
                libc::S_IFDIR => "folder",
                libc::S_IFREG => "file",
                libc::S_IFLNK => "link",
                _ => continue,
            };
            out.push((name.to_string(), kind, stat.st_size.max(0) as u64));
        }
        // SAFETY: `stream` came from `fdopendir` and is closed once.
        unsafe { libc::closedir(stream) };
        Ok(out)
    }

    pub fn replace(
        root: &Path,
        parts: &[String],
        bytes: &[u8],
        still_current: impl Fn(&[u8]) -> bool,
    ) -> Result<(), Failure> {
        use std::io::Write;
        use std::os::unix::fs::PermissionsExt;
        let (name, folders) = parts.split_last().ok_or(Failure::MISSING)?;
        let folder = folder(root, folders)?;
        let mode = {
            let file: File = open_at(&folder, name, libc::O_RDONLY | libc::O_NONBLOCK, 0)?.into();
            let meta = file.metadata().map_err(|_| Failure::MISSING)?;
            if !meta.is_file() {
                return Err(Failure::FORBIDDEN);
            }
            meta.permissions().mode() & 0o7777
        };
        let temporary = format!(".vibegrid-{}.tmp", uuid::Uuid::new_v4().simple());
        let remove = || {
            if let Ok(name) = CString::new(temporary.as_str()) {
                // SAFETY: the descriptor and name are valid for this call.
                unsafe { libc::unlinkat(folder.as_raw_fd(), name.as_ptr(), 0) };
            }
        };
        let mut out: File = open_at(
            &folder,
            &temporary,
            libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL,
            0o600,
        )?
        .into();
        let written = out
            .write_all(bytes)
            .and_then(|_| out.set_permissions(std::fs::Permissions::from_mode(mode)))
            .and_then(|_| out.sync_all());
        if written.is_err() {
            remove();
            return Err(Failure::new(507, "write_failed"));
        }
        let current = open_at(&folder, name, libc::O_RDONLY | libc::O_NONBLOCK, 0)
            .and_then(|fd| read_all(File::from(fd)));
        match current {
            Ok(current) if still_current(&current) => {}
            Ok(_) => {
                remove();
                return Err(Failure::STALE);
            }
            Err(error) => {
                remove();
                return Err(error);
            }
        }
        let (Ok(from), Ok(to)) = (
            CString::new(temporary.as_str()),
            CString::new(name.as_str()),
        ) else {
            remove();
            return Err(Failure::FORBIDDEN);
        };
        // SAFETY: both names are relative to an open folder descriptor.
        let renamed = unsafe {
            libc::renameat(
                folder.as_raw_fd(),
                from.as_ptr(),
                folder.as_raw_fd(),
                to.as_ptr(),
            )
        };
        if renamed != 0 {
            remove();
            return Err(Failure::new(507, "write_failed"));
        }
        Ok(())
    }
}

#[cfg(not(unix))]
pub(super) mod handle {
    use super::*;

    fn walk(root: &Path, parts: &[String]) -> Result<PathBuf, Failure> {
        let mut path = root.to_path_buf();
        for part in parts {
            path.push(part);
            let meta = std::fs::symlink_metadata(&path).map_err(|_| Failure::MISSING)?;
            if reparse(&meta) {
                return Err(Failure::FORBIDDEN);
            }
        }
        let real = path.canonicalize().map_err(|_| Failure::MISSING)?;
        if real.starts_with(root) {
            Ok(path)
        } else {
            Err(Failure::FORBIDDEN)
        }
    }

    #[cfg(windows)]
    fn reparse(meta: &std::fs::Metadata) -> bool {
        use std::os::windows::fs::MetadataExt;
        meta.file_attributes() & 0x400 != 0
    }

    #[cfg(not(windows))]
    fn reparse(meta: &std::fs::Metadata) -> bool {
        meta.file_type().is_symlink()
    }

    pub fn file(root: &Path, parts: &[String]) -> Result<File, Failure> {
        if parts.is_empty() {
            return Err(Failure::MISSING);
        }
        let path = walk(root, parts)?;
        if !path.is_file() {
            return Err(Failure::FORBIDDEN);
        }
        let file = File::open(&path).map_err(|_| Failure::MISSING)?;
        walk(root, parts)?;
        Ok(file)
    }

    pub fn list(
        root: &Path,
        parts: &[String],
    ) -> Result<Vec<(String, &'static str, u64)>, Failure> {
        let path = walk(root, parts)?;
        let mut out = Vec::new();
        for entry in std::fs::read_dir(path)
            .map_err(|_| Failure::MISSING)?
            .flatten()
        {
            let (Ok(name), Ok(meta)) = (entry.file_name().into_string(), entry.metadata()) else {
                continue;
            };
            if hidden_name(&name) {
                continue;
            }
            let kind = if reparse(&meta) {
                "link"
            } else if meta.is_dir() {
                "folder"
            } else {
                "file"
            };
            out.push((name, kind, meta.len()));
        }
        Ok(out)
    }

    pub fn replace(
        root: &Path,
        parts: &[String],
        bytes: &[u8],
        still_current: impl Fn(&[u8]) -> bool,
    ) -> Result<(), Failure> {
        let path = walk(root, parts)?;
        let folder = path.parent().ok_or(Failure::FORBIDDEN)?;
        let temporary = folder.join(format!(".vibegrid-{}.tmp", uuid::Uuid::new_v4().simple()));
        let result = std::fs::write(&temporary, bytes)
            .map_err(|_| Failure::new(507, "write_failed"))
            .and_then(|_| read_all(file(root, parts)?))
            .and_then(|current| {
                if still_current(&current) {
                    std::fs::rename(&temporary, &path)
                        .map_err(|_| Failure::new(507, "write_failed"))
                } else {
                    Err(Failure::STALE)
                }
            });
        if result.is_err() {
            let _ = std::fs::remove_file(&temporary);
        }
        result
    }
}

fn read_all(file: File) -> Result<Vec<u8>, Failure> {
    let mut bytes = Vec::new();
    file.take(HASH_LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| Failure::MISSING)?;
    if bytes.len() as u64 > HASH_LIMIT {
        return Err(Failure::TOO_LARGE);
    }
    Ok(bytes)
}

pub fn read_bytes(root: &Path, relative: &str, limit: u64) -> Result<Vec<u8>, Failure> {
    let file = handle::file(root, &parts(relative)?)?;
    let mut bytes = Vec::new();
    file.take(limit)
        .read_to_end(&mut bytes)
        .map_err(|_| Failure::MISSING)?;
    Ok(bytes)
}

fn join(folder: &str, name: &str) -> String {
    if folder.is_empty() {
        name.into()
    } else {
        format!("{folder}/{name}")
    }
}

pub fn list(ids: &Ids, root: &Path, relative: &str) -> Result<Value, Failure> {
    let mut entries = handle::list(root, &parts(relative)?)?;
    entries.sort_by(|a, b| {
        (a.1 != "folder")
            .cmp(&(b.1 != "folder"))
            .then_with(|| a.0.to_lowercase().cmp(&b.0.to_lowercase()))
            .then_with(|| a.0.cmp(&b.0))
    });
    let truncated = entries.len() > ENTRIES;
    let entries: Vec<Value> = entries
        .into_iter()
        .take(ENTRIES)
        .map(|(name, kind, size)| {
            let path = join(relative, &name);
            json!({
                "id": ids.seal(&path), "name": name, "path": path,
                "kind": kind, "size": size,
            })
        })
        .collect();
    Ok(json!({
        "folderId": ids.seal(relative), "path": relative,
        "entries": entries, "truncated": truncated,
    }))
}

pub fn read(ids: &Ids, root: &Path, relative: &str) -> Result<Value, Failure> {
    let file = handle::file(root, &parts(relative)?)?;
    let size = file.metadata().map_err(|_| Failure::MISSING)?.len();
    let mut bytes = Vec::new();
    file.take(HASH_LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| Failure::MISSING)?;
    let whole = bytes.len() as u64 <= HASH_LIMIT;
    let binary = bytes.contains(&0);
    let valid = std::str::from_utf8(&bytes).is_ok();
    let text = if binary {
        String::new()
    } else {
        let head = &bytes[..bytes.len().min(SAVE_TEXT)];
        String::from_utf8_lossy(head).into_owned()
    };
    let truncated = !binary && bytes.len() > SAVE_TEXT;
    let crlf = text.contains("\r\n");
    Ok(json!({
        "fileId": ids.seal(relative),
        "path": relative,
        "size": size,
        "binary": binary,
        "truncated": truncated,
        "editable": whole && !binary && !truncated && valid,
        "revision": sha256_hex(&bytes),
        "text": text,
        "eol": if crlf { "crlf" } else { "lf" },
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mobile::auth::Sealer;

    fn ids(sealer: &Sealer) -> Ids<'_> {
        Ids::new(sealer, "p", None)
    }

    fn project() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("src")).unwrap();
        std::fs::write(dir.path().join("src/cart.ts"), "a\r\nb\r\n").unwrap();
        std::fs::write(dir.path().join(".env"), "KEY=1").unwrap();
        std::fs::write(dir.path().join("bin"), [0u8, 1, 2]).unwrap();
        std::fs::write(dir.path().join("latin"), [0xe9u8, 0x20]).unwrap();
        std::fs::write(dir.path().join("ünï.md"), "x").unwrap();
        dir
    }

    #[test]
    fn traversal_devices_and_secrets_are_refused() {
        for path in [
            "../etc/passwd",
            "/etc/passwd",
            "src/../../x",
            "C:\\x",
            "src\\x",
            "a\0b",
            ".git/config",
            "src/.GIT/config",
            ".env",
            ".env.local",
            "deploy/key.PEM",
            "nul",
            "COM1.txt",
            ".env.",
            "file:stream",
        ] {
            assert!(parts(path).is_err(), "{path}");
        }
        for path in [
            "src/cart.ts",
            ".github/workflows/ci.yml",
            ".env.example",
            "ünï.md",
        ] {
            assert!(parts(path).is_ok(), "{path}");
        }
    }

    #[test]
    fn listing_hides_secrets_and_puts_folders_first() {
        let dir = project();
        let sealer = Sealer::new(b"k");
        let root = root(dir.path().to_str().unwrap()).unwrap();
        let listed = list(&ids(&sealer), &root, "").unwrap();
        let names: Vec<&str> = listed["entries"]
            .as_array()
            .unwrap()
            .iter()
            .map(|entry| entry["name"].as_str().unwrap())
            .collect();
        assert_eq!(names, ["src", "bin", "latin", "ünï.md"]);
    }

    #[test]
    fn reading_reports_binary_encoding_and_line_endings() {
        let dir = project();
        let sealer = Sealer::new(b"k");
        let root = root(dir.path().to_str().unwrap()).unwrap();
        let text = read(&ids(&sealer), &root, "src/cart.ts").unwrap();
        assert_eq!(
            (&text["eol"], &text["editable"]),
            (&json!("crlf"), &json!(true))
        );
        let binary = read(&ids(&sealer), &root, "bin").unwrap();
        assert_eq!(
            (&binary["binary"], &binary["text"]),
            (&json!(true), &json!(""))
        );
        assert_eq!(
            read(&ids(&sealer), &root, "latin").unwrap()["editable"],
            false
        );
        assert_eq!(
            read(&ids(&sealer), &root, "gone").unwrap_err(),
            Failure::MISSING
        );
        std::fs::write(dir.path().join("big"), vec![b'x'; SAVE_TEXT + 1]).unwrap();
        let big = read(&ids(&sealer), &root, "big").unwrap();
        assert_eq!(
            (&big["truncated"], &big["editable"]),
            (&json!(true), &json!(false))
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_symlink_out_of_the_project_is_never_followed() {
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(outside.path().join("secret"), "s").unwrap();
        let dir = project();
        std::os::unix::fs::symlink(outside.path(), dir.path().join("link")).unwrap();
        std::os::unix::fs::symlink(outside.path().join("secret"), dir.path().join("file")).unwrap();
        let sealer = Sealer::new(b"k");
        let root = root(dir.path().to_str().unwrap()).unwrap();
        for path in ["link/secret", "file"] {
            assert!(read(&ids(&sealer), &root, path).is_err(), "{path}");
        }
        assert!(list(&ids(&sealer), &root, "link").is_err());
    }
}
