use crate::teammates_trace::redact_secret_tokens;
use flate2::read::{DeflateDecoder, GzDecoder};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::cmp::Ordering;
use std::collections::BTreeMap;
use std::fs;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use vibegrid_app::provider::Kind;

const EMBEDDED_MANIFEST_JSON: &str = include_str!("provider-runtime-manifest.json");
const PROGRESS_EVENT: &str = "provider-runtime-progress";
const MAX_DOWNLOAD_BYTES: usize = 512 * 1024 * 1024;
const MAX_EXPANDED_BYTES: usize = 512 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES: usize = 4_096;
const DOWNLOAD_CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const DOWNLOAD_READ_TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderRuntimeManifest {
    pub version: String,
    pub providers: BTreeMap<String, BTreeMap<String, ManifestPlatformEntry>>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "install", rename_all = "camelCase")]
pub enum ManifestPlatformEntry {
    #[serde(rename_all = "camelCase")]
    Binary {
        url: String,
        sha256: String,
        version: String,
        release_date: String,
        source_url: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        archive_binary: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    Unavailable {
        reason: String,
        source_url: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        install_command: Option<String>,
    },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderRuntimeStatus {
    pub provider_id: String,
    pub label: String,
    pub binary: String,
    pub installed: bool,
    pub version: Option<String>,
    pub managed_path: Option<String>,
    pub status: String,
    pub install_mode: String,
    pub install_reason: Option<String>,
    pub source_url: Option<String>,
    pub install_command: Option<String>,
    pub latest_version: Option<String>,
    pub update_available: bool,
    pub error: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderRuntimeProgressEvent {
    pub provider_id: String,
    pub phase: String,
    pub progress_pct: u8,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalModelServer {
    pub id: String,
    pub label: String,
    pub base_url: String,
    pub reachable: bool,
    pub models: Vec<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ArchiveEntryKind {
    File,
    Directory,
    Symlink,
    Hardlink,
}

pub struct InstallArtifact<'a> {
    pub provider_id: &'a str,
    pub binary_name: &'a str,
    pub url: &'a str,
    pub bytes: &'a [u8],
    pub expected_sha256: &'a str,
    pub archive_binary: Option<&'a str>,
}

struct TempDirGuard {
    path: PathBuf,
}

impl TempDirGuard {
    fn create_in(parent: &Path, prefix: &str) -> Result<Self, String> {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to prepare managed runtime directory: {e}"))?;
        let dir = parent.join(format!(".{prefix}-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir)
            .map_err(|e| format!("Failed to create staging temp directory: {e}"))?;
        Ok(Self { path: dir })
    }

    fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

pub fn current_platform_key() -> &'static str {
    if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        "macos-arm64"
    } else if cfg!(all(target_os = "macos", target_arch = "x86_64")) {
        "macos-x86_64"
    } else if cfg!(all(target_os = "linux", target_arch = "x86_64")) {
        "linux-x86_64"
    } else if cfg!(all(target_os = "windows", target_arch = "x86_64")) {
        "windows-x86_64"
    } else if cfg!(target_os = "linux") {
        "linux-arm64"
    } else if cfg!(target_os = "windows") {
        "windows-arm64"
    } else {
        "unsupported"
    }
}

pub fn sanitize_runtime_error(raw: &str) -> String {
    redact_secret_tokens(raw)
}

pub fn validate_https_url(raw: &str) -> Result<url::Url, String> {
    let parsed = url::Url::parse(raw.trim()).map_err(|e| format!("Invalid manifest URL: {e}"))?;
    if parsed.scheme() != "https" {
        return Err(format!(
            "Manifest URL must use https:// (got {}://)",
            parsed.scheme()
        ));
    }
    if parsed.host_str().is_none_or(str::is_empty) {
        return Err("Manifest URL is missing a host".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Manifest URL must not embed credentials".to_string());
    }
    Ok(parsed)
}

pub fn validate_sha256_hex_format(hex: &str) -> Result<(), String> {
    let trimmed = hex.trim();
    if trimmed.len() != 64 || !trimmed.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Expected SHA-256 must be a 64-character hexadecimal digest".to_string());
    }
    Ok(())
}

pub fn parse_manifest(raw: &str) -> Result<ProviderRuntimeManifest, String> {
    let manifest: ProviderRuntimeManifest =
        serde_json::from_str(raw).map_err(|e| format!("Failed to parse runtime manifest: {e}"))?;
    if manifest.version.trim().is_empty() {
        return Err("Runtime manifest version must not be empty".to_string());
    }
    for (provider_id, platforms) in &manifest.providers {
        for (platform, entry) in platforms {
            match entry {
                ManifestPlatformEntry::Binary {
                    url,
                    sha256,
                    version,
                    release_date,
                    source_url,
                    ..
                } => {
                    validate_https_url(url)
                        .map_err(|e| format!("{provider_id}/{platform}: {e}"))?;
                    validate_https_url(source_url)
                        .map_err(|e| format!("{provider_id}/{platform} sourceUrl: {e}"))?;
                    validate_sha256_hex_format(sha256)
                        .map_err(|e| format!("{provider_id}/{platform}: {e}"))?;
                    if version.trim().is_empty() {
                        return Err(format!("{provider_id}/{platform}: missing version"));
                    }
                    if release_date.trim().is_empty() {
                        return Err(format!("{provider_id}/{platform}: missing releaseDate"));
                    }
                }
                ManifestPlatformEntry::Unavailable {
                    reason, source_url, ..
                } => {
                    if reason.trim().is_empty() {
                        return Err(format!("{provider_id}/{platform}: missing reason"));
                    }
                    validate_https_url(source_url)
                        .map_err(|e| format!("{provider_id}/{platform} sourceUrl: {e}"))?;
                }
            }
        }
    }
    Ok(manifest)
}

pub fn load_embedded_manifest() -> Result<ProviderRuntimeManifest, String> {
    parse_manifest(EMBEDDED_MANIFEST_JSON)
}

pub fn parse_cli_version(stdout: &str) -> Option<String> {
    let trimmed = stdout.trim();
    if trimmed.is_empty() {
        return None;
    }
    for token in trimmed.split_whitespace() {
        let clean = token
            .trim_start_matches('v')
            .trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '.' && c != '-');
        if clean.chars().next().is_some_and(|c| c.is_ascii_digit()) && clean.contains('.') {
            return Some(clean.to_string());
        }
    }
    Some(
        trimmed
            .lines()
            .next()
            .unwrap_or(trimmed)
            .chars()
            .take(48)
            .collect(),
    )
}

pub fn compare_versions(a: &str, b: &str) -> Ordering {
    fn split_ver(raw: &str) -> (Vec<u64>, Option<&str>) {
        let cleaned = raw.trim().trim_start_matches(['v', 'V']);
        let (core, pre) = match cleaned.split_once('-') {
            Some((c, p)) => (c, Some(p)),
            None => (cleaned, None),
        };
        let nums = core
            .split('.')
            .filter_map(|part| part.parse::<u64>().ok())
            .collect();
        (nums, pre)
    }
    let (a_nums, a_pre) = split_ver(a);
    let (b_nums, b_pre) = split_ver(b);
    let max_len = a_nums.len().max(b_nums.len());
    for i in 0..max_len {
        let av = *a_nums.get(i).unwrap_or(&0);
        let bv = *b_nums.get(i).unwrap_or(&0);
        match av.cmp(&bv) {
            Ordering::Equal => {}
            other => return other,
        }
    }
    match (a_pre, b_pre) {
        (None, None) => Ordering::Equal,
        (None, Some(_)) => Ordering::Greater,
        (Some(_), None) => Ordering::Less,
        (Some(ap), Some(bp)) => ap.cmp(bp),
    }
}

pub fn is_update_available(installed: Option<&str>, latest: Option<&str>) -> bool {
    match (installed, latest) {
        (Some(inst), Some(lat)) => {
            let inst_t = inst.trim();
            let lat_t = lat.trim();
            if inst_t.is_empty() || lat_t.is_empty() {
                return false;
            }
            compare_versions(inst_t, lat_t) == Ordering::Less
        }
        _ => false,
    }
}

pub fn verify_sha256_hex(bytes: &[u8], expected_hex: &str) -> Result<(), String> {
    let trimmed = expected_hex.trim();
    validate_sha256_hex_format(trimmed)?;
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let actual = format!("{:x}", hasher.finalize());
    if actual.eq_ignore_ascii_case(trimmed) {
        Ok(())
    } else {
        Err(format!(
            "SHA-256 checksum mismatch: expected {trimmed}, got {actual}"
        ))
    }
}

pub fn platform_binary_filename(binary: &str) -> String {
    if cfg!(windows) && !binary.to_ascii_lowercase().ends_with(".exe") {
        format!("{binary}.exe")
    } else {
        binary.to_string()
    }
}

pub fn managed_binary_path(runtime_dir: &Path, binary: &str) -> PathBuf {
    runtime_dir.join(platform_binary_filename(binary))
}

fn managed_runtime_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("failed to resolve app data dir: {e}"))?;
    Ok(base.join("runtimes"))
}

pub fn validate_safe_archive_rel_path(entry_path: &str) -> Result<Option<PathBuf>, String> {
    if entry_path.contains('\0') {
        return Err("Archive entry path contains NUL byte".to_string());
    }
    if entry_path.starts_with('/') || entry_path.starts_with('\\') {
        return Err(format!("Archive entry uses an absolute path: {entry_path}"));
    }
    let mut rel = PathBuf::new();
    for segment in entry_path.split(['/', '\\']) {
        if segment.is_empty() || segment == "." {
            continue;
        }
        if segment == ".." {
            return Err(format!(
                "Archive entry escapes extraction root via '..': {entry_path}"
            ));
        }
        if segment.contains(':') {
            return Err(format!(
                "Archive entry contains a disallowed drive or colon prefix: {entry_path}"
            ));
        }
        rel.push(segment);
    }
    for comp in rel.components() {
        if !matches!(comp, Component::Normal(_)) {
            return Err(format!(
                "Archive entry has unsafe path component: {entry_path}"
            ));
        }
    }
    if rel.as_os_str().is_empty() {
        Ok(None)
    } else {
        Ok(Some(rel))
    }
}

pub fn validate_symlink_within_root(
    entry_rel: &Path,
    link_target: &str,
) -> Result<PathBuf, String> {
    if link_target.is_empty() || link_target.contains('\0') {
        return Err("Archive symlink target is empty or contains NUL".to_string());
    }
    if link_target.starts_with('/') || link_target.starts_with('\\') {
        return Err(format!(
            "Archive symlink uses absolute target escaping root: {link_target}"
        ));
    }
    let mut stack: Vec<String> = entry_rel
        .parent()
        .map(|parent| {
            parent
                .components()
                .filter_map(|c| match c {
                    Component::Normal(os) => Some(os.to_string_lossy().into_owned()),
                    _ => None,
                })
                .collect()
        })
        .unwrap_or_default();
    for segment in link_target.split(['/', '\\']) {
        if segment.is_empty() || segment == "." {
            continue;
        }
        if segment.contains(':') {
            return Err(format!(
                "Archive symlink contains drive prefix escaping root: {link_target}"
            ));
        }
        if segment == ".." {
            if stack.pop().is_none() {
                return Err(format!(
                    "Archive symlink escapes extraction root: {link_target}"
                ));
            }
        } else {
            stack.push(segment.to_string());
        }
    }
    let mut resolved = PathBuf::new();
    for part in stack {
        resolved.push(part);
    }
    Ok(resolved)
}

fn ensure_no_symlink_ancestors(root: &Path, rel: &Path) -> Result<(), String> {
    let mut cursor = root.to_path_buf();
    for comp in rel.components() {
        cursor.push(comp);
        if let Ok(meta) = fs::symlink_metadata(&cursor) {
            if meta.file_type().is_symlink() {
                return Err(format!(
                    "Refusing to traverse symlink inside extraction root: {}",
                    rel.display()
                ));
            }
        }
    }
    Ok(())
}

pub fn extract_safe_archive_entry(
    root: &Path,
    entry_path: &str,
    kind: ArchiveEntryKind,
    bytes: &[u8],
    link_target: Option<&str>,
) -> Result<Option<PathBuf>, String> {
    let Some(rel) = validate_safe_archive_rel_path(entry_path)? else {
        return match kind {
            ArchiveEntryKind::Directory => Ok(None),
            _ => Err("Archive entry has an empty path".to_string()),
        };
    };
    let target = root.join(&rel);
    match kind {
        ArchiveEntryKind::Symlink | ArchiveEntryKind::Hardlink => {
            let link = link_target
                .ok_or_else(|| format!("Archive link entry missing target: {entry_path}"))?;
            let base_rel = if kind == ArchiveEntryKind::Symlink {
                rel.as_path()
            } else {
                Path::new("")
            };
            validate_symlink_within_root(base_rel, link)?;
            Ok(None)
        }
        ArchiveEntryKind::Directory => {
            ensure_no_symlink_ancestors(root, &rel)?;
            fs::create_dir_all(&target)
                .map_err(|e| format!("Failed to create archive directory: {e}"))?;
            Ok(Some(target))
        }
        ArchiveEntryKind::File => {
            if let Some(parent_rel) = rel.parent() {
                ensure_no_symlink_ancestors(root, parent_rel)?;
                fs::create_dir_all(root.join(parent_rel))
                    .map_err(|e| format!("Failed to create archive parent directory: {e}"))?;
            }
            if let Ok(meta) = fs::symlink_metadata(&target) {
                if meta.file_type().is_symlink() {
                    return Err(format!(
                        "Refusing to overwrite symlink in archive extraction: {entry_path}"
                    ));
                }
            }
            let mut file = fs::OpenOptions::new()
                .write(true)
                .create(true)
                .truncate(true)
                .open(&target)
                .map_err(|e| format!("Failed to open archive destination file: {e}"))?;
            file.write_all(bytes)
                .map_err(|e| format!("Failed to write archive destination file: {e}"))?;
            Ok(Some(target))
        }
    }
}

fn parse_octal(header: &[u8]) -> Option<u64> {
    let text = String::from_utf8_lossy(header);
    let text = text.split('\0').next()?.trim();
    if text.is_empty() {
        return None;
    }
    u64::from_str_radix(text, 8).ok()
}

fn parse_pax_records(data: &[u8]) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    let mut idx = 0usize;
    while idx < data.len() {
        let Some(space_rel) = data[idx..].iter().position(|b| *b == b' ') else {
            break;
        };
        let len_str = String::from_utf8_lossy(&data[idx..idx + space_rel]);
        let Ok(rec_len) = len_str.trim().parse::<usize>() else {
            break;
        };
        if rec_len == 0 || idx + rec_len > data.len() {
            break;
        }
        let record = &data[idx + space_rel + 1..idx + rec_len];
        let trimmed = record.strip_suffix(b"\n").unwrap_or(record);
        if let Some(eq_pos) = trimmed.iter().position(|b| *b == b'=') {
            let key = String::from_utf8_lossy(&trimmed[..eq_pos]).into_owned();
            let val = String::from_utf8_lossy(&trimmed[eq_pos + 1..]).into_owned();
            map.insert(key, val);
        }
        idx += rec_len;
    }
    map
}

pub fn extract_tar_gz(archive: &[u8], destination: &Path) -> Result<Vec<PathBuf>, String> {
    let mut decoder = GzDecoder::new(archive).take(MAX_EXPANDED_BYTES as u64 + 1);
    let mut expanded = Vec::new();
    decoder
        .read_to_end(&mut expanded)
        .map_err(|e| format!("Failed to decompress .tar.gz archive: {e}"))?;
    if expanded.len() > MAX_EXPANDED_BYTES {
        return Err("Archive expands beyond maximum allowed size".to_string());
    }
    fs::create_dir_all(destination)
        .map_err(|e| format!("Failed to create extraction directory: {e}"))?;

    let mut extracted_files = Vec::new();
    let mut entries = 0usize;
    let mut offset = 0usize;
    let mut pending_long_name: Option<String> = None;
    let mut pending_long_link: Option<String> = None;
    let mut pending_pax: BTreeMap<String, String> = BTreeMap::new();

    while offset + 512 <= expanded.len() {
        let header = &expanded[offset..offset + 512];
        if header.iter().all(|byte| *byte == 0) {
            break;
        }
        entries += 1;
        if entries > MAX_ARCHIVE_ENTRIES {
            return Err("Archive contains too many entries".to_string());
        }
        let read_str = |start: usize, len: usize| -> String {
            String::from_utf8_lossy(&header[start..start + len])
                .split('\0')
                .next()
                .unwrap_or("")
                .to_string()
        };
        let raw_name = read_str(0, 100);
        let prefix = read_str(345, 155);
        let raw_link = read_str(157, 100);
        let size = parse_octal(&header[124..136])
            .and_then(|v| usize::try_from(v).ok())
            .ok_or_else(|| "Invalid tar entry size".to_string())?;
        let data_start = offset + 512;
        let data_end = data_start
            .checked_add(size)
            .ok_or_else(|| "Tar entry size overflow".to_string())?;
        if data_end > expanded.len() {
            return Err("Tar entry extends past end of archive".to_string());
        }
        let payload = &expanded[data_start..data_end];
        let typeflag = header[156];

        match typeflag {
            b'L' => {
                pending_long_name = Some(
                    String::from_utf8_lossy(payload)
                        .trim_end_matches('\0')
                        .to_string(),
                );
            }
            b'K' => {
                pending_long_link = Some(
                    String::from_utf8_lossy(payload)
                        .trim_end_matches('\0')
                        .to_string(),
                );
            }
            b'x' | b'g' => {
                pending_pax.extend(parse_pax_records(payload));
            }
            b'5' | b'0' | 0 | b'2' | b'1' => {
                let archive_path = pending_pax
                    .remove("path")
                    .or_else(|| pending_long_name.take())
                    .unwrap_or_else(|| {
                        if prefix.is_empty() {
                            raw_name
                        } else {
                            format!("{prefix}/{raw_name}")
                        }
                    });
                let link_target = pending_pax
                    .remove("linkpath")
                    .or_else(|| pending_long_link.take())
                    .or_else(|| (!raw_link.is_empty()).then_some(raw_link));
                pending_pax.clear();
                let kind = match typeflag {
                    b'5' => ArchiveEntryKind::Directory,
                    b'2' => ArchiveEntryKind::Symlink,
                    b'1' => ArchiveEntryKind::Hardlink,
                    _ => ArchiveEntryKind::File,
                };
                if let Some(path) = extract_safe_archive_entry(
                    destination,
                    &archive_path,
                    kind,
                    payload,
                    link_target.as_deref(),
                )? {
                    if kind == ArchiveEntryKind::File {
                        extracted_files.push(path);
                    }
                }
            }
            _ => {
                return Err(format!("Unsupported tar entry type: {typeflag}"));
            }
        }
        let padded = size.div_ceil(512).saturating_mul(512);
        offset = data_start
            .checked_add(padded)
            .ok_or_else(|| "Tar offset overflow".to_string())?;
    }

    Ok(extracted_files)
}

fn read_le_u16(buf: &[u8], offset: usize) -> Result<u16, String> {
    let slice = buf
        .get(offset..offset + 2)
        .ok_or_else(|| "Truncated zip header".to_string())?;
    Ok(u16::from_le_bytes([slice[0], slice[1]]))
}

fn read_le_u32(buf: &[u8], offset: usize) -> Result<u32, String> {
    let slice = buf
        .get(offset..offset + 4)
        .ok_or_else(|| "Truncated zip header".to_string())?;
    Ok(u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]]))
}

pub fn extract_zip(archive: &[u8], destination: &Path) -> Result<Vec<PathBuf>, String> {
    if archive.len() < 22 {
        return Err("Archive is too small to be a valid zip file".to_string());
    }
    let min_pos = archive.len().saturating_sub(22 + 65_535);
    let mut eocd_pos = None;
    for pos in (min_pos..=archive.len() - 22).rev() {
        if read_le_u32(archive, pos)? == 0x0605_4b50 {
            eocd_pos = Some(pos);
            break;
        }
    }
    let eocd =
        eocd_pos.ok_or_else(|| "Zip end-of-central-directory record not found".to_string())?;
    let entry_count = usize::from(read_le_u16(archive, eocd + 10)?);
    if entry_count > MAX_ARCHIVE_ENTRIES {
        return Err("Zip archive contains too many entries".to_string());
    }
    let cd_size = read_le_u32(archive, eocd + 12)? as usize;
    let cd_offset = read_le_u32(archive, eocd + 16)? as usize;
    let cd_end = cd_offset
        .checked_add(cd_size)
        .ok_or_else(|| "Zip central directory overflow".to_string())?;
    if cd_end > archive.len() {
        return Err("Zip central directory extends past end of archive".to_string());
    }

    fs::create_dir_all(destination)
        .map_err(|e| format!("Failed to create extraction directory: {e}"))?;

    let mut extracted_files = Vec::new();
    let mut total_expanded = 0usize;
    let mut cursor = cd_offset;

    for _ in 0..entry_count {
        if cursor + 46 > cd_end || read_le_u32(archive, cursor)? != 0x0201_4b50 {
            return Err("Malformed zip central directory entry".to_string());
        }
        let method = read_le_u16(archive, cursor + 10)?;
        let comp_size = read_le_u32(archive, cursor + 20)? as usize;
        let name_len = usize::from(read_le_u16(archive, cursor + 28)?);
        let extra_len = usize::from(read_le_u16(archive, cursor + 30)?);
        let comment_len = usize::from(read_le_u16(archive, cursor + 32)?);
        let external_attrs = read_le_u32(archive, cursor + 38)?;
        let local_offset = read_le_u32(archive, cursor + 42)? as usize;

        let name_start = cursor + 46;
        let name_end = name_start + name_len;
        if name_end > cd_end {
            return Err("Zip entry name exceeds central directory bounds".to_string());
        }
        let name = String::from_utf8_lossy(&archive[name_start..name_end]).into_owned();
        cursor = name_end + extra_len + comment_len;

        if local_offset + 30 > archive.len() || read_le_u32(archive, local_offset)? != 0x0403_4b50 {
            return Err(format!("Malformed zip local header for {name}"));
        }
        let local_name_len = usize::from(read_le_u16(archive, local_offset + 26)?);
        let local_extra_len = usize::from(read_le_u16(archive, local_offset + 28)?);
        let data_start = local_offset + 30 + local_name_len + local_extra_len;
        let data_end = data_start
            .checked_add(comp_size)
            .ok_or_else(|| "Zip entry data size overflow".to_string())?;
        if data_end > archive.len() {
            return Err(format!("Zip entry data truncated for {name}"));
        }
        let raw_data = &archive[data_start..data_end];
        let remaining_budget = MAX_EXPANDED_BYTES.saturating_sub(total_expanded);
        let data = match method {
            0 => {
                if raw_data.len() > remaining_budget {
                    return Err("Zip archive expands beyond maximum allowed size".to_string());
                }
                raw_data.to_vec()
            }
            8 => {
                let mut dec = DeflateDecoder::new(raw_data).take(remaining_budget as u64 + 1);
                let mut out = Vec::new();
                dec.read_to_end(&mut out)
                    .map_err(|e| format!("Failed to inflate zip entry {name}: {e}"))?;
                if out.len() > remaining_budget {
                    return Err("Zip archive expands beyond maximum allowed size".to_string());
                }
                out
            }
            _ => {
                return Err(format!(
                    "Unsupported zip compression method {method} for {name}"
                ));
            }
        };
        total_expanded = total_expanded.saturating_add(data.len());

        let unix_mode = (external_attrs >> 16) & 0o170_000;
        let is_symlink = unix_mode == 0o120_000;
        if is_symlink {
            let link_target = String::from_utf8_lossy(&data).into_owned();
            extract_safe_archive_entry(
                destination,
                &name,
                ArchiveEntryKind::Symlink,
                &[],
                Some(&link_target),
            )?;
        } else if name.ends_with('/') {
            extract_safe_archive_entry(destination, &name, ArchiveEntryKind::Directory, &[], None)?;
        } else if let Some(path) =
            extract_safe_archive_entry(destination, &name, ArchiveEntryKind::File, &data, None)?
        {
            extracted_files.push(path);
        }
    }

    Ok(extracted_files)
}

fn select_extracted_binary(
    files: &[PathBuf],
    binary_name: &str,
    archive_binary: Option<&str>,
) -> Result<PathBuf, String> {
    if let Some(expected) = archive_binary {
        if let Some(found) = files.iter().find(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n == expected)
        }) {
            return Ok(found.clone());
        }
    }
    let target_name = platform_binary_filename(binary_name);
    if let Some(found) = files.iter().find(|p| {
        p.file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n == target_name || n == binary_name)
    }) {
        return Ok(found.clone());
    }
    if files.len() == 1 {
        return Ok(files[0].clone());
    }
    Err(format!(
        "Archive did not contain expected executable '{target_name}'"
    ))
}

fn replace_binary_atomically(staged: &Path, destination: &Path) -> Result<(), String> {
    #[cfg(windows)]
    {
        if destination.exists() {
            let _ = fs::remove_file(destination);
        }
    }
    fs::rename(staged, destination)
        .map_err(|e| format!("Failed to place managed runtime binary: {e}"))
}

pub fn install_verified_artifact_bytes<F>(
    runtimes_dir: &Path,
    artifact: &InstallArtifact<'_>,
    mut on_progress: F,
) -> Result<PathBuf, String>
where
    F: FnMut(&str, u8),
{
    validate_https_url(artifact.url)?;
    let staging = TempDirGuard::create_in(runtimes_dir, &format!("tmp-{}", artifact.provider_id))?;

    on_progress("verifying", 75);
    verify_sha256_hex(artifact.bytes, artifact.expected_sha256)?;

    on_progress("extracting", 85);
    let extract_dir = staging.path().join("extract");
    let lower_url = artifact.url.to_ascii_lowercase();
    let extracted_bin = if lower_url.ends_with(".tar.gz") || lower_url.ends_with(".tgz") {
        let files = extract_tar_gz(artifact.bytes, &extract_dir)?;
        select_extracted_binary(&files, artifact.binary_name, artifact.archive_binary)?
    } else if lower_url.ends_with(".zip") {
        let files = extract_zip(artifact.bytes, &extract_dir)?;
        select_extracted_binary(&files, artifact.binary_name, artifact.archive_binary)?
    } else {
        let filename = platform_binary_filename(artifact.binary_name);
        extract_safe_archive_entry(
            &extract_dir,
            &filename,
            ArchiveEntryKind::File,
            artifact.bytes,
            None,
        )?
        .ok_or_else(|| "Failed to stage raw runtime binary".to_string())?
    };

    let staged_final = staging.path().join(format!(
        "final-{}",
        platform_binary_filename(artifact.binary_name)
    ));
    fs::rename(&extracted_bin, &staged_final)
        .map_err(|e| format!("Failed to stage extracted binary: {e}"))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&staged_final, fs::Permissions::from_mode(0o755))
            .map_err(|e| format!("Failed to set executable permissions on runtime binary: {e}"))?;
    }

    on_progress("installing", 95);
    let final_path = managed_binary_path(runtimes_dir, artifact.binary_name);
    replace_binary_atomically(&staged_final, &final_path)?;

    on_progress("ready", 100);
    Ok(final_path)
}

fn emit_progress(app: &AppHandle, provider_id: &str, phase: &str, progress_pct: u8) {
    if let Some(target) = crate::window::primary_workspace_window(app) {
        let payload = ProviderRuntimeProgressEvent {
            provider_id: provider_id.to_string(),
            phase: phase.to_string(),
            progress_pct,
        };
        let _ = app.emit_to(target.label(), PROGRESS_EVENT, &payload);
    }
}

fn download_https_bytes<F>(url: &str, mut on_progress: F) -> Result<Vec<u8>, String>
where
    F: FnMut(u8),
{
    validate_https_url(url)?;
    on_progress(0);
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(DOWNLOAD_CONNECT_TIMEOUT)
        .timeout_read(DOWNLOAD_READ_TIMEOUT)
        .build();
    let response = agent
        .get(url)
        .set("User-Agent", "VibeGrid")
        .call()
        .map_err(|e| format!("Download request failed: {e}"))?;
    validate_https_url(response.get_url())?;
    let declared_len = response
        .header("Content-Length")
        .and_then(|v| v.parse::<usize>().ok());
    if declared_len.is_some_and(|n| n > MAX_DOWNLOAD_BYTES) {
        return Err("Download artifact exceeds maximum allowed size".to_string());
    }
    let mut reader = response.into_reader();
    let mut buf = Vec::with_capacity(declared_len.unwrap_or(0).min(1024 * 1024));
    let mut chunk = [0u8; 65_536];
    let mut last_pct = 0u8;
    loop {
        let read_n = reader
            .read(&mut chunk)
            .map_err(|e| format!("Failed while reading download stream: {e}"))?;
        if read_n == 0 {
            break;
        }
        if buf.len().saturating_add(read_n) > MAX_DOWNLOAD_BYTES {
            return Err("Download artifact exceeded maximum allowed size".to_string());
        }
        buf.extend_from_slice(&chunk[..read_n]);
        if let Some(total) = declared_len.filter(|&t| t > 0) {
            let pct = ((buf.len() as u128 * 70) / total as u128).min(70) as u8;
            if pct >= last_pct.saturating_add(5) || pct == 70 {
                last_pct = pct;
                on_progress(pct);
            }
        }
    }
    on_progress(70);
    Ok(buf)
}

fn probe_cli(binary: &str) -> (bool, Option<String>) {
    match Command::new(binary).arg("--version").output() {
        Ok(out) if out.status.success() => {
            let text = String::from_utf8_lossy(&out.stdout);
            let fallback = String::from_utf8_lossy(&out.stderr);
            let version = parse_cli_version(&text).or_else(|| parse_cli_version(&fallback));
            (true, version)
        }
        _ => (false, None),
    }
}

fn build_provider_status<F>(
    kind: Kind,
    runtime_dir: Option<&Path>,
    manifest: &ProviderRuntimeManifest,
    platform: &str,
    probe_fn: &mut F,
) -> ProviderRuntimeStatus
where
    F: FnMut(&str) -> (bool, Option<String>),
{
    let bin = kind.binary_name();
    let managed_candidate = runtime_dir
        .map(|d| managed_binary_path(d, bin))
        .filter(|p| p.is_file());
    let (installed, version) = if let Some(ref p) = managed_candidate {
        probe_fn(&p.to_string_lossy())
    } else {
        probe_fn(bin)
    };

    let entry = manifest
        .providers
        .get(kind.id())
        .and_then(|platforms| platforms.get(platform));

    let (install_mode, install_reason, source_url, install_command, latest_version) = match entry {
        Some(ManifestPlatformEntry::Binary {
            version: latest,
            source_url,
            ..
        }) => (
            "binary".to_string(),
            None,
            Some(source_url.clone()),
            None,
            Some(latest.clone()),
        ),
        Some(ManifestPlatformEntry::Unavailable {
            reason,
            source_url,
            install_command,
        }) => (
            "unavailable".to_string(),
            Some(reason.clone()),
            Some(source_url.clone()),
            install_command.clone(),
            None,
        ),
        None => (
            "unavailable".to_string(),
            Some(format!(
                "No verified binary release is available for platform {platform}."
            )),
            None,
            None,
            None,
        ),
    };

    let update_available =
        installed && is_update_available(version.as_deref(), latest_version.as_deref());
    let status = if installed && update_available {
        "update-available".to_string()
    } else if installed {
        "ready".to_string()
    } else if install_mode == "unavailable" {
        "unavailable".to_string()
    } else {
        "not-installed".to_string()
    };

    ProviderRuntimeStatus {
        provider_id: kind.id().to_string(),
        label: kind.label().to_string(),
        binary: bin.to_string(),
        installed,
        version,
        managed_path: managed_candidate.map(|p| p.to_string_lossy().into_owned()),
        status,
        install_mode,
        install_reason,
        source_url,
        install_command,
        latest_version,
        update_available,
        error: None,
    }
}

pub fn probe_all_providers_with<F>(
    runtime_dir: Option<&Path>,
    manifest: &ProviderRuntimeManifest,
    platform: &str,
    mut probe_fn: F,
) -> Vec<ProviderRuntimeStatus>
where
    F: FnMut(&str) -> (bool, Option<String>),
{
    Kind::ALL
        .into_iter()
        .map(|kind| build_provider_status(kind, runtime_dir, manifest, platform, &mut probe_fn))
        .collect()
}

fn probe_localhost_json(port: u16, path: &str) -> Option<String> {
    let addr: SocketAddr = format!("127.0.0.1:{port}").parse().ok()?;
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(800)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(800)));
    let req = format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
    stream.write_all(req.as_bytes()).ok()?;
    let mut buf = Vec::new();
    let _ = stream.read_to_end(&mut buf);
    let raw = String::from_utf8_lossy(&buf);
    raw.split_once("\r\n\r\n").map(|(_, body)| body.to_string())
}

pub fn parse_ollama_tags(body: &str) -> Vec<String> {
    serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|v| v.get("models")?.as_array().cloned())
        .map(|arr| {
            arr.into_iter()
                .filter_map(|m| m.get("name")?.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default()
}

pub fn parse_openai_models(body: &str) -> Vec<String> {
    serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|v| v.get("data")?.as_array().cloned())
        .map(|arr| {
            arr.into_iter()
                .filter_map(|m| m.get("id")?.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default()
}

#[tauri::command]
pub async fn provider_runtime_probe(app: AppHandle) -> Result<Vec<ProviderRuntimeStatus>, String> {
    let runtime_dir = managed_runtime_dir(&app).ok();
    let manifest = load_embedded_manifest().map_err(|e| sanitize_runtime_error(&e))?;
    let platform = current_platform_key();
    tauri::async_runtime::spawn_blocking(move || {
        probe_all_providers_with(runtime_dir.as_deref(), &manifest, platform, probe_cli)
    })
    .await
    .map_err(|e| sanitize_runtime_error(&format!("Runtime probe failed: {e}")))
}

#[tauri::command]
pub async fn provider_runtime_check_updates(
    app: AppHandle,
) -> Result<Vec<ProviderRuntimeStatus>, String> {
    let runtime_dir = managed_runtime_dir(&app).ok();
    let manifest = load_embedded_manifest().map_err(|e| sanitize_runtime_error(&e))?;
    let platform = current_platform_key();
    tauri::async_runtime::spawn_blocking(move || {
        probe_all_providers_with(runtime_dir.as_deref(), &manifest, platform, probe_cli)
    })
    .await
    .map_err(|e| sanitize_runtime_error(&format!("Runtime update check failed: {e}")))
}

#[tauri::command]
pub async fn provider_runtime_install(
    app: AppHandle,
    provider_id: String,
) -> Result<ProviderRuntimeStatus, String> {
    let kind = Kind::parse(provider_id.trim()).ok_or_else(|| {
        sanitize_runtime_error(&format!("Unknown provider runtime: {provider_id}"))
    })?;
    let manifest = load_embedded_manifest().map_err(|e| sanitize_runtime_error(&e))?;
    let platform = current_platform_key();
    let entry = manifest
        .providers
        .get(kind.id())
        .and_then(|platforms| platforms.get(platform))
        .cloned()
        .ok_or_else(|| {
            format!(
                "Managed install is unavailable for {} on platform {platform}.",
                kind.label()
            )
        })?;

    let (url, sha256, archive_binary) = match entry {
        ManifestPlatformEntry::Binary {
            url,
            sha256,
            archive_binary,
            ..
        } => (url, sha256, archive_binary),
        ManifestPlatformEntry::Unavailable { reason, .. } => {
            return Err(sanitize_runtime_error(&reason));
        }
    };

    let runtimes_dir = managed_runtime_dir(&app).map_err(|e| sanitize_runtime_error(&e))?;
    let app_handle = app.clone();
    let id = kind.id().to_string();
    let binary_name = kind.binary_name().to_string();

    tauri::async_runtime::spawn_blocking(move || {
        let downloaded = download_https_bytes(&url, |pct| {
            emit_progress(&app_handle, &id, "downloading", pct);
        })
        .map_err(|e| {
            emit_progress(&app_handle, &id, "error", 0);
            sanitize_runtime_error(&e)
        })?;

        let artifact = InstallArtifact {
            provider_id: &id,
            binary_name: &binary_name,
            url: &url,
            bytes: &downloaded,
            expected_sha256: &sha256,
            archive_binary: archive_binary.as_deref(),
        };

        install_verified_artifact_bytes(&runtimes_dir, &artifact, |phase, pct| {
            emit_progress(&app_handle, &id, phase, pct);
        })
        .map_err(|e| {
            emit_progress(&app_handle, &id, "error", 0);
            sanitize_runtime_error(&e)
        })?;

        let mut probe_fn = probe_cli;
        Ok(build_provider_status(
            kind,
            Some(&runtimes_dir),
            &manifest,
            platform,
            &mut probe_fn,
        ))
    })
    .await
    .map_err(|e| sanitize_runtime_error(&format!("Runtime install task failed: {e}")))?
}

#[tauri::command]
pub async fn provider_runtime_detect_local_servers() -> Result<Vec<LocalModelServer>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let ollama_body = probe_localhost_json(11434, "/api/tags");
        let lm_studio_body = probe_localhost_json(1234, "/v1/models");
        vec![
            LocalModelServer {
                id: "ollama".to_string(),
                label: "Ollama (localhost:11434)".to_string(),
                base_url: "http://127.0.0.1:11434/v1".to_string(),
                reachable: ollama_body.is_some(),
                models: ollama_body
                    .as_deref()
                    .map(parse_ollama_tags)
                    .unwrap_or_default(),
            },
            LocalModelServer {
                id: "lm-studio".to_string(),
                label: "LM Studio (localhost:1234)".to_string(),
                base_url: "http://127.0.0.1:1234/v1".to_string(),
                reachable: lm_studio_body.is_some(),
                models: lm_studio_body
                    .as_deref()
                    .map(parse_openai_models)
                    .unwrap_or_default(),
            },
        ]
    })
    .await
    .map_err(|e| sanitize_runtime_error(&format!("Local server detection failed: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::{DeflateEncoder, GzEncoder};
    use flate2::Compression;

    fn sha256_hex(bytes: &[u8]) -> String {
        let mut hasher = Sha256::new();
        hasher.update(bytes);
        format!("{:x}", hasher.finalize())
    }

    fn tar_header(name: &str, size: u64, typeflag: u8, linkname: &str, mode: u32) -> Vec<u8> {
        let mut header = vec![0u8; 512];
        fn put(buf: &mut [u8], start: usize, text: &str) {
            for (idx, b) in text.bytes().enumerate() {
                buf[start + idx] = b;
            }
        }
        put(&mut header, 0, name);
        put(&mut header, 100, &format!("{mode:07o}\0"));
        put(&mut header, 124, &format!("{size:011o}\0"));
        header[156] = typeflag;
        put(&mut header, 157, linkname);
        put(&mut header, 257, "ustar\0");
        put(&mut header, 263, "00");
        header
    }

    fn build_tar_gz(entries: &[(Vec<u8>, &[u8])]) -> Vec<u8> {
        let mut tar = Vec::new();
        for (hdr, content) in entries {
            tar.extend_from_slice(hdr);
            tar.extend_from_slice(content);
            let pad = (512 - content.len() % 512) % 512;
            tar.extend(std::iter::repeat_n(0u8, pad));
        }
        tar.extend(std::iter::repeat_n(0u8, 1024));
        let mut enc = GzEncoder::new(Vec::new(), Compression::fast());
        enc.write_all(&tar).unwrap();
        enc.finish().unwrap()
    }

    fn build_zip(entries: &[(&str, &[u8], u32, bool)]) -> Vec<u8> {
        let mut out = Vec::new();
        let mut cd = Vec::new();
        for (name, data, unix_mode, deflate) in entries {
            let local_offset = out.len() as u32;
            let (method, payload): (u16, Vec<u8>) = if *deflate {
                let mut enc = DeflateEncoder::new(Vec::new(), Compression::fast());
                enc.write_all(data).unwrap();
                (8, enc.finish().unwrap())
            } else {
                (0, data.to_vec())
            };
            let name_bytes = name.as_bytes();
            out.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
            out.extend_from_slice(&20u16.to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(&method.to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(&0u32.to_le_bytes());
            out.extend_from_slice(&(payload.len() as u32).to_le_bytes());
            out.extend_from_slice(&(data.len() as u32).to_le_bytes());
            out.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(name_bytes);
            out.extend_from_slice(&payload);

            cd.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
            cd.extend_from_slice(&((3u16 << 8) | 20u16).to_le_bytes());
            cd.extend_from_slice(&20u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&method.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u32.to_le_bytes());
            cd.extend_from_slice(&(payload.len() as u32).to_le_bytes());
            cd.extend_from_slice(&(data.len() as u32).to_le_bytes());
            cd.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&(unix_mode << 16).to_le_bytes());
            cd.extend_from_slice(&local_offset.to_le_bytes());
            cd.extend_from_slice(name_bytes);
        }
        let cd_offset = out.len() as u32;
        let cd_size = cd.len() as u32;
        out.extend_from_slice(&cd);
        out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        out.extend_from_slice(&cd_size.to_le_bytes());
        out.extend_from_slice(&cd_offset.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out
    }

    #[test]
    fn parses_cli_versions_and_validates_sha256() {
        assert_eq!(
            parse_cli_version("claude 1.2.4 (build 8)"),
            Some("1.2.4".into())
        );
        assert_eq!(
            parse_cli_version("v0.42.0-beta.1\n"),
            Some("0.42.0-beta.1".into())
        );

        let data = b"vibegrid-runtime-binary";
        let good = sha256_hex(data);
        assert!(verify_sha256_hex(data, &good).is_ok());
        assert!(verify_sha256_hex(data, "deadbeef").is_err());

        let models = parse_ollama_tags(
            r#"{"models":[{"name":"qwen2.5-coder:7b"},{"name":"llama3.2:latest"}]}"#,
        );
        assert_eq!(models, vec!["qwen2.5-coder:7b", "llama3.2:latest"]);
    }

    #[test]
    fn parses_embedded_manifest_covering_all_15_kinds_and_4_platforms() {
        let manifest = load_embedded_manifest().expect("embedded manifest must parse");
        assert!(!manifest.version.trim().is_empty());
        let required_platforms = [
            "macos-arm64",
            "macos-x86_64",
            "linux-x86_64",
            "windows-x86_64",
        ];
        for kind in Kind::ALL {
            let platforms = manifest
                .providers
                .get(kind.id())
                .unwrap_or_else(|| panic!("manifest missing provider {}", kind.id()));
            for plat in required_platforms {
                let entry = platforms
                    .get(plat)
                    .unwrap_or_else(|| panic!("manifest missing {} for {}", kind.id(), plat));
                match entry {
                    ManifestPlatformEntry::Binary {
                        url,
                        sha256,
                        version,
                        release_date,
                        source_url,
                        ..
                    } => {
                        assert!(validate_https_url(url).is_ok(), "bad url for {}", kind.id());
                        assert!(validate_https_url(source_url).is_ok());
                        assert!(validate_sha256_hex_format(sha256).is_ok());
                        assert!(!version.trim().is_empty());
                        assert!(!release_date.trim().is_empty());
                    }
                    ManifestPlatformEntry::Unavailable {
                        reason, source_url, ..
                    } => {
                        assert!(!reason.trim().is_empty());
                        assert!(validate_https_url(source_url).is_ok());
                    }
                }
            }
        }
    }

    #[test]
    fn validates_https_only_urls_and_rejects_bad_manifest_entries() {
        assert!(validate_https_url(
            "https://github.com/openai/codex/releases/download/v1/codex.tar.gz"
        )
        .is_ok());
        assert!(validate_https_url(
            "http://github.com/openai/codex/releases/download/v1/codex.tar.gz"
        )
        .is_err());
        assert!(validate_https_url("file:///tmp/codex").is_err());
        assert!(validate_https_url("https://user:secret@example.com/bin").is_err());
        assert!(validate_https_url("not-a-url").is_err());

        let bad_http_manifest = r#"{
            "version": "1",
            "providers": {
                "codex": {
                    "macos-arm64": {
                        "install": "binary",
                        "url": "http://insecure.example.com/codex.tar.gz",
                        "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
                        "version": "0.180.0",
                        "releaseDate": "2026-12-23",
                        "sourceUrl": "https://github.com/openai/codex"
                    }
                }
            }
        }"#;
        assert!(parse_manifest(bad_http_manifest).is_err());
    }

    #[test]
    fn rejects_checksum_mismatch_without_placing_binary_and_cleans_temp_dir() {
        let base = std::env::temp_dir().join(format!("vg-rt-badsha-{}", uuid::Uuid::new_v4()));
        let runtimes_dir = base.join("runtimes");
        let payload = b"#!/bin/sh\necho 1.0.0\n";
        let wrong_sha = "f".repeat(64);
        let artifact = InstallArtifact {
            provider_id: "claude",
            binary_name: "claude",
            url: "https://example.com/claude",
            bytes: payload,
            expected_sha256: &wrong_sha,
            archive_binary: None,
        };
        let result = install_verified_artifact_bytes(&runtimes_dir, &artifact, |_, _| {});
        assert!(result.is_err());
        assert!(!managed_binary_path(&runtimes_dir, "claude").exists());
        let leftover: Vec<_> = fs::read_dir(&runtimes_dir)
            .map(|rd| rd.filter_map(Result::ok).collect())
            .unwrap_or_default();
        assert!(leftover.is_empty(), "temp dirs must be cleaned up on error");
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn rejects_unsafe_archive_entries_traversal_absolute_and_escaping_symlink() {
        let root = std::env::temp_dir().join(format!("vg-rt-unsafe-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();

        assert!(extract_safe_archive_entry(
            &root,
            "../escape",
            ArchiveEntryKind::File,
            b"evil",
            None,
        )
        .is_err());
        assert!(extract_safe_archive_entry(
            &root,
            "/abs/path",
            ArchiveEntryKind::File,
            b"evil",
            None,
        )
        .is_err());
        assert!(extract_safe_archive_entry(
            &root,
            "sub/link",
            ArchiveEntryKind::Symlink,
            b"",
            Some("../../etc/passwd"),
        )
        .is_err());
        assert!(extract_safe_archive_entry(
            &root,
            "link",
            ArchiveEntryKind::Symlink,
            b"",
            Some("/etc/passwd"),
        )
        .is_err());

        let bad_tar_traversal =
            build_tar_gz(&[(tar_header("../escape", 4, b'0', "", 0o755), b"nope")]);
        assert!(extract_tar_gz(&bad_tar_traversal, &root).is_err());

        let bad_tar_abs = build_tar_gz(&[(tar_header("/abs/path", 4, b'0', "", 0o755), b"nope")]);
        assert!(extract_tar_gz(&bad_tar_abs, &root).is_err());

        let bad_tar_symlink = build_tar_gz(&[(
            tar_header("bin/link", 0, b'2', "../../../etc/passwd", 0o777),
            b"",
        )]);
        assert!(extract_tar_gz(&bad_tar_symlink, &root).is_err());

        let bad_zip_symlink = build_zip(&[("bin/link", b"../../etc/passwd", 0o120_777, false)]);
        assert!(extract_zip(&bad_zip_symlink, &root).is_err());

        let bad_zip_traversal = build_zip(&[("../escape", b"evil", 0o100_755, false)]);
        assert!(extract_zip(&bad_zip_traversal, &root).is_err());

        assert!(!root.parent().unwrap().join("escape").exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn installs_verified_raw_tar_gz_and_zip_into_runtimes_dir_and_cleans_temp_dir() {
        let base = std::env::temp_dir().join(format!("vg-rt-ok-{}", uuid::Uuid::new_v4()));
        let runtimes_dir = base.join("runtimes");

        let raw_bytes = b"#!/bin/sh\necho claude 2.1.352\n";
        let raw_sha = sha256_hex(raw_bytes);
        let mut phases = Vec::new();
        let raw_artifact = InstallArtifact {
            provider_id: "claude",
            binary_name: "claude",
            url: "https://example.com/claude",
            bytes: raw_bytes,
            expected_sha256: &raw_sha,
            archive_binary: None,
        };
        let installed_raw =
            install_verified_artifact_bytes(&runtimes_dir, &raw_artifact, |phase, pct| {
                phases.push((phase.to_string(), pct));
            })
            .unwrap();
        assert_eq!(installed_raw, managed_binary_path(&runtimes_dir, "claude"));
        assert_eq!(fs::read(&installed_raw).unwrap(), raw_bytes);
        assert!(phases.iter().any(|(p, _)| p == "verifying"));
        assert!(phases.iter().any(|(p, _)| p == "ready"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&installed_raw).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o755);
        }

        let codex_bin = b"#!/bin/sh\necho codex 0.180.0\n";
        let tar_gz = build_tar_gz(&[(
            tar_header(
                "codex-aarch64-apple-darwin",
                codex_bin.len() as u64,
                b'0',
                "",
                0o755,
            ),
            codex_bin,
        )]);
        let tar_sha = sha256_hex(&tar_gz);
        let codex_artifact = InstallArtifact {
            provider_id: "codex",
            binary_name: "codex",
            url: "https://example.com/codex-aarch64-apple-darwin.tar.gz",
            bytes: &tar_gz,
            expected_sha256: &tar_sha,
            archive_binary: Some("codex-aarch64-apple-darwin"),
        };
        let installed_codex =
            install_verified_artifact_bytes(&runtimes_dir, &codex_artifact, |_, _| {}).unwrap();
        assert_eq!(installed_codex, managed_binary_path(&runtimes_dir, "codex"));
        assert_eq!(fs::read(&installed_codex).unwrap(), codex_bin);

        let opencode_bin = b"#!/bin/sh\necho opencode 2.6.7\n";
        let zip = build_zip(&[("opencode", opencode_bin, 0o100_755, true)]);
        let zip_sha = sha256_hex(&zip);
        let opencode_artifact = InstallArtifact {
            provider_id: "opencode",
            binary_name: "opencode",
            url: "https://example.com/opencode-darwin-arm64.zip",
            bytes: &zip,
            expected_sha256: &zip_sha,
            archive_binary: Some("opencode"),
        };
        let installed_oc =
            install_verified_artifact_bytes(&runtimes_dir, &opencode_artifact, |_, _| {}).unwrap();
        assert_eq!(installed_oc, managed_binary_path(&runtimes_dir, "opencode"));
        assert_eq!(fs::read(&installed_oc).unwrap(), opencode_bin);

        let entries: Vec<String> = fs::read_dir(&runtimes_dir)
            .unwrap()
            .filter_map(Result::ok)
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert!(
            !entries.iter().any(|n| n.starts_with('.')),
            "no leftover temp staging dirs in {entries:?}"
        );
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn probes_all_15_kind_all_and_computes_update_available() {
        let manifest = load_embedded_manifest().unwrap();
        let statuses = probe_all_providers_with(None, &manifest, "macos-arm64", |bin| match bin {
            "claude" => (true, Some("2.0.0".to_string())),
            "codex" => (true, Some("0.180.0".to_string())),
            "pi" => (true, Some("0.5.0".to_string())),
            _ => (false, None),
        });
        assert_eq!(statuses.len(), Kind::ALL.len());
        assert_eq!(statuses.len(), 15);
        for kind in Kind::ALL {
            let found = statuses
                .iter()
                .find(|s| s.provider_id == kind.id())
                .expect("every Kind::ALL must be probed");
            assert_eq!(found.label, kind.label());
            assert_eq!(found.binary, kind.binary_name());
        }

        let claude = statuses.iter().find(|s| s.provider_id == "claude").unwrap();
        assert!(claude.installed);
        assert_eq!(claude.install_mode, "binary");
        assert!(claude.update_available);
        assert_eq!(claude.status, "update-available");
        assert_eq!(claude.latest_version.as_deref(), Some("2.1.352"));

        let codex = statuses.iter().find(|s| s.provider_id == "codex").unwrap();
        assert!(codex.installed);
        assert_eq!(codex.install_mode, "binary");
        assert!(!codex.update_available);
        assert_eq!(codex.status, "ready");

        let cursor = statuses.iter().find(|s| s.provider_id == "cursor").unwrap();
        assert!(!cursor.installed);
        assert_eq!(cursor.install_mode, "unavailable");
        assert_eq!(cursor.status, "unavailable");
        assert!(cursor.install_reason.is_some());
        assert!(cursor.source_url.is_some());
        assert!(!cursor.update_available);
    }

    #[test]
    fn sanitizes_runtime_errors_via_redact_secret_tokens() {
        let raw = "download failed with Authorization Bearer sk-ant-secret1234567890abcdef and ghp_abcdefghijklmnopqrstuvwxyz123456";
        let safe = sanitize_runtime_error(raw);
        assert!(!safe.contains("sk-ant-secret1234567890abcdef"));
        assert!(!safe.contains("ghp_abcdefghijklmnopqrstuvwxyz123456"));
        assert!(safe.contains("[REDACTED]"));
    }
}
