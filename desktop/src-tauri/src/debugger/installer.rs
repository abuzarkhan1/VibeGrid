//! The vscode-js-debug adapter runtime: downloaded once per app-data state
//! directory, pinned by version and archive hash, extracted through a narrow
//! tar reader. A partial, stale, or modified install is replaced rather than
//! trusted. Adapted from a reference implementation of `editor/debugAdapterInstaller.ts`.

use flate2::read::GzDecoder;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

pub(crate) const JS_DEBUG_VERSION: &str = "1.140.0";
const JS_DEBUG_SHA256: &str = "27dab92937ec1ab35821ae955aac867544fe06a1b6307229049f2d789af10968";
const JS_DEBUG_URL: &str = "https://github.com/microsoft/vscode-js-debug/releases/download/v1.140.0/js-debug-dap-v1.140.0.tar.gz";
const MAX_ARCHIVE_BYTES: usize = 16 * 1024 * 1024;
const MAX_EXPANDED_BYTES: usize = 64 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES: usize = 2_000;

/// Where the adapter's Node entry point lives inside the state directory.
pub(crate) fn adapter_entry(state_dir: &Path) -> PathBuf {
    state_dir
        .join("editor-runtimes")
        .join(format!("js-debug-{JS_DEBUG_VERSION}"))
        .join("js-debug")
        .join("src")
        .join("dapDebugServer.js")
}

fn sha256_hex(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    format!("{:x}", hasher.finalize())
}

/// An installed runtime is trusted only when its manifest still matches the
/// pinned archive hash and the entry file's hash on disk.
fn is_installed(destination: &Path, entry: &Path) -> bool {
    let Ok(manifest) = fs::read_to_string(destination.join("integrity.json")) else {
        return false;
    };
    let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&manifest) else {
        return false;
    };
    parsed.get("archive").and_then(|value| value.as_str()) == Some(JS_DEBUG_SHA256)
        && parsed
            .get("entry")
            .and_then(|value| value.as_str())
            .is_some_and(|expected| {
                fs::read(entry)
                    .map(|bytes| sha256_hex(&bytes) == expected)
                    .unwrap_or(false)
            })
}

/// The archive must match the pinned hash before anything is extracted.
fn verify_archive(archive: &[u8]) -> Result<(), String> {
    if archive.len() > MAX_ARCHIVE_BYTES {
        return Err("JavaScript debugger download is too large.".into());
    }
    if sha256_hex(archive) != JS_DEBUG_SHA256 {
        return Err("The JavaScript debugger download failed its SHA-256 integrity check.".into());
    }
    Ok(())
}

fn parse_octal(header: &[u8]) -> Option<u64> {
    let text = String::from_utf8_lossy(header);
    let text = text.split('\0').next()?.trim();
    if text.is_empty() {
        return None;
    }
    u64::from_str_radix(text, 8).ok()
}

/// Narrow extractor for the checksum-pinned upstream tar: no links, devices,
/// or path traversal. Mirrors VibeGrid's in-memory parser entry by entry.
fn extract_tar_gz(archive: &[u8], destination: &Path) -> Result<(), String> {
    let mut tar = GzDecoder::new(archive);
    let mut expanded = Vec::new();
    tar.read_to_end(&mut expanded)
        .map_err(|_| "The debugger archive could not be decompressed.".to_string())?;
    if expanded.len() > MAX_EXPANDED_BYTES {
        return Err("The debugger archive expands beyond its size limit.".into());
    }
    let mut entries = 0usize;
    let mut offset = 0usize;
    while offset + 512 <= expanded.len() {
        let header = &expanded[offset..offset + 512];
        if header.iter().all(|byte| *byte == 0) {
            break;
        }
        entries += 1;
        if entries > MAX_ARCHIVE_ENTRIES {
            return Err("The debugger archive contains too many entries.".into());
        }
        let text = |start: usize, length: usize| -> String {
            String::from_utf8_lossy(&header[start..start + length])
                .split('\0')
                .next()
                .unwrap_or("")
                .to_string()
        };
        let name = text(0, 100);
        let prefix = text(345, 155);
        let archive_path = if prefix.is_empty() {
            name
        } else {
            format!("{prefix}/{name}")
        };
        let parts: Vec<&str> = archive_path
            .split('/')
            .filter(|part| !part.is_empty())
            .collect();
        let size = parse_octal(&header[124..136]).unwrap_or(u64::MAX) as usize;
        if parts.first() != Some(&"js-debug")
            || parts
                .iter()
                .any(|part| *part == ".." || part.contains('\\') || part.contains(':'))
            || archive_path.starts_with('/')
            || size == usize::MAX
            || offset + 512 + size > expanded.len()
        {
            return Err("Unsafe or invalid path in debugger archive.".into());
        }
        let target = destination.join(parts.iter().collect::<PathBuf>());
        let typeflag = header[156];
        match typeflag {
            b'5' => {
                fs::create_dir_all(&target)
                    .map_err(|_| "Could not create debugger directories.".to_string())?;
            }
            b'0' | 0 => {
                if let Some(parent) = target.parent() {
                    fs::create_dir_all(parent)
                        .map_err(|_| "Could not create debugger directories.".to_string())?;
                }
                let file = fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&target)
                    .map_err(|_| "Could not write debugger file.".to_string())?;
                let mode = parse_octal(&header[100..108]).unwrap_or(0);
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    let permissions = if mode & 0o100 != 0 { 0o700 } else { 0o600 };
                    fs::set_permissions(&target, fs::Permissions::from_mode(permissions))
                        .map_err(|_| "Could not set debugger file permissions.".to_string())?;
                }
                #[cfg(not(unix))]
                let _ = mode;
                drop(file);
                fs::write(&target, &expanded[offset + 512..offset + 512 + size])
                    .map_err(|_| "Could not write debugger file.".to_string())?;
            }
            _ => return Err("The debugger archive contains an unsupported entry type.".into()),
        }
        offset += 512 + size.div_ceil(512) * 512;
    }
    Ok(())
}

/// Called only after an explicit launch/attach action. Stored in the app's
/// private data directory. One install runs per state directory at a time; a
/// partial or modified install is removed and replaced rather than reported.
pub(crate) fn ensure_debug_adapter(state_dir: &Path) -> Result<PathBuf, String> {
    let destination = state_dir
        .join("editor-runtimes")
        .join(format!("js-debug-{JS_DEBUG_VERSION}"));
    let entry = adapter_entry(state_dir);
    if is_installed(&destination, &entry) {
        return Ok(entry);
    }
    fs::remove_dir_all(&destination).ok();
    fs::create_dir_all(state_dir.join("editor-runtimes"))
        .map_err(|_| "Could not prepare the debugger runtime directory.".to_string())?;
    let staging = state_dir
        .join("editor-runtimes")
        .join(format!(".js-debug-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&staging)
        .map_err(|_| "Could not prepare the debugger staging directory.".to_string())?;
    let result = (|| {
        let agent = ureq::AgentBuilder::new()
            .timeout(std::time::Duration::from_secs(60))
            .build();
        let response = agent
            .get(JS_DEBUG_URL)
            .call()
            .map_err(|error| format!("JavaScript debugger download failed ({error})."))?;
        let declared = response
            .header("Content-Length")
            .and_then(|value| value.parse::<usize>().ok())
            .unwrap_or(0);
        if declared > MAX_ARCHIVE_BYTES {
            return Err("JavaScript debugger download is too large.".into());
        }
        let mut archive = Vec::new();
        response
            .into_reader()
            .take(MAX_ARCHIVE_BYTES as u64 + 1)
            .read_to_end(&mut archive)
            .map_err(|_| "JavaScript debugger download failed.".to_string())?;
        verify_archive(&archive)?;
        extract_tar_gz(&archive, &staging)?;
        let entry_hash = sha256_hex(
            &fs::read(
                staging
                    .join("js-debug")
                    .join("src")
                    .join("dapDebugServer.js"),
            )
            .map_err(|_| "The debugger archive is missing its entry point.".to_string())?,
        );
        fs::write(
            staging.join("integrity.json"),
            serde_json::json!({ "archive": JS_DEBUG_SHA256, "entry": entry_hash }).to_string(),
        )
        .map_err(|_| "Could not record debugger integrity.".to_string())?;
        // Another launch racing the same state directory may have finished first.
        match fs::rename(&staging, &destination) {
            Ok(()) => Ok(entry),
            Err(_) if is_installed(&destination, &entry) => Ok(entry),
            Err(_) => Err("Could not install the JavaScript debugger.".into()),
        }
    })();
    if result.is_err() {
        fs::remove_dir_all(&staging).ok();
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tar_header(name: &str, prefix: &str, size: u64, typeflag: u8, mode: u32) -> Vec<u8> {
        let mut header = vec![0u8; 512];
        fn put(header: &mut [u8], start: usize, text: &str) {
            for (index, byte) in text.bytes().enumerate() {
                header[start + index] = byte;
            }
        }
        put(&mut header, 0, name);
        put(&mut header, 100, &format!("{:o}", mode));
        put(&mut header, 124, &format!("{:011o}", size));
        header[156] = typeflag;
        put(&mut header, 257, "ustar\0");
        put(&mut header, 345, prefix);
        header
    }

    fn gzip(bytes: Vec<u8>) -> Vec<u8> {
        use flate2::write::GzEncoder;
        use std::io::Write;
        let mut encoder = GzEncoder::new(Vec::new(), flate2::Compression::fast());
        encoder.write_all(&bytes).unwrap();
        encoder.finish().unwrap()
    }

    fn fixture_tar(entries: &[(Vec<u8>, &[u8])]) -> Vec<u8> {
        let mut tar = Vec::new();
        for (header, content) in entries {
            tar.extend_from_slice(header);
            tar.extend_from_slice(content);
            let padding = (512 - content.len() % 512) % 512;
            tar.extend(std::iter::repeat_n(0u8, padding));
        }
        tar.extend(std::iter::repeat_n(0u8, 1024));
        tar
    }

    #[test]
    fn extracts_files_and_directories_inside_js_debug() {
        let dir = std::env::temp_dir().join(format!("vg-installer-ok-{}", std::process::id()));
        fs::remove_dir_all(&dir).ok();
        let tar = fixture_tar(&[
            (tar_header("", "js-debug/src", 0, b'5', 0o755), b""),
            (
                tar_header("dapDebugServer.js", "js-debug/src", 14, b'0', 0o644),
                b"console.log();",
            ),
        ]);
        extract_tar_gz(&gzip(tar), &dir).unwrap();
        let written = dir.join("js-debug/src/dapDebugServer.js");
        assert_eq!(fs::read_to_string(&written).unwrap(), "console.log();");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&written).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn rejects_path_traversal_and_foreign_prefixes() {
        let dir = std::env::temp_dir().join(format!("vg-installer-bad-{}", std::process::id()));
        fs::remove_dir_all(&dir).ok();
        let traversal = fixture_tar(&[(tar_header("../escape.js", "", 4, b'0', 0o644), b"nope")]);
        assert!(extract_tar_gz(&gzip(traversal), &dir).is_err());
        let foreign = fixture_tar(&[(
            tar_header("evil.sh", "not-js-debug", 4, b'0', 0o644),
            b"nope",
        )]);
        assert!(extract_tar_gz(&gzip(foreign), &dir).is_err());
        let link = fixture_tar(&[(tar_header("hook", "js-debug", 0, b'2', 0o777), b"")]);
        assert!(extract_tar_gz(&gzip(link), &dir).is_err());
        let absolute = fixture_tar(&[(tar_header("/etc/hook", "", 4, b'0', 0o644), b"nope")]);
        assert!(extract_tar_gz(&gzip(absolute), &dir).is_err());
        assert!(!dir.join("escape.js").exists());
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn rejects_entries_that_overflow_the_archive() {
        let dir = std::env::temp_dir().join(format!("vg-installer-big-{}", std::process::id()));
        fs::remove_dir_all(&dir).ok();
        let tar = fixture_tar(&[(
            tar_header("huge.js", "js-debug", 999_999, b'0', 0o644),
            b"tiny",
        )]);
        assert!(extract_tar_gz(&gzip(tar), &dir).is_err());
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn archive_verification_pins_the_download_hash() {
        assert!(verify_archive(b"not the real archive").is_err());
        // The pinned hash itself passes size and hash checks.
        let archive = vec![0u8; 512];
        let mut hasher = Sha256::new();
        hasher.update(&archive);
        assert_ne!(format!("{:x}", hasher.finalize()), JS_DEBUG_SHA256);
        assert!(verify_archive(&archive).is_err());
    }
}
