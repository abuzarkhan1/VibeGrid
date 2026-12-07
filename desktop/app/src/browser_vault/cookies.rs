//! One-time cookie import from Chrome, Edge or Safari into VibeGrid's browser
//! profile. Values are decrypted in this process and handed straight to the
//! WebKit cookie store by the host; nothing here logs or persists a cookie.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

use cbc::cipher::{block_padding::Pkcs7, BlockDecryptMut, KeyIvInit};
use serde::Serialize;

/// A profile holds thousands of cookies; the cap keeps one import from
/// stalling the main thread that installs them.
pub const MAX_COOKIES: usize = 5_000;
pub const MAX_VALUE_LEN: usize = 4_096;
const MAX_NAME_LEN: usize = 256;
const MAX_PATH_LEN: usize = 1_024;
const SNAPSHOT_ATTEMPTS: usize = 5;
const CHROMIUM_EPOCH_DELTA: i64 = 11_644_473_600;
const MAC_EPOCH_DELTA: f64 = 978_307_200.0;
#[cfg(any(target_os = "macos", test))]
const PBKDF2_SALT: &[u8] = b"saltysalt";
#[cfg(any(target_os = "macos", test))]
const PBKDF2_ITERATIONS: u32 = 1_003;
const COOKIE_KEY_LEN: usize = 16;
const VALUE_PREFIX: &str = "v10";
const HMAC_PREFIX_LEN: usize = 32;
/// Soft time-box for one import: a profile that takes longer is truncated and
/// reported as such rather than stalling the host indefinitely.
pub const IMPORT_TIME_BOX: Duration = Duration::from_secs(30);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CookieSource {
    Chrome,
    Edge,
    Safari,
}

impl CookieSource {
    pub const ALL: [CookieSource; 3] = [Self::Chrome, Self::Edge, Self::Safari];

    pub fn id(self) -> &'static str {
        match self {
            Self::Chrome => "chrome",
            Self::Edge => "edge",
            Self::Safari => "safari",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Chrome => "Chrome",
            Self::Edge => "Edge",
            Self::Safari => "Safari",
        }
    }

    pub fn from_id(value: &str) -> Result<Self, String> {
        match value {
            "chrome" => Ok(Self::Chrome),
            "edge" => Ok(Self::Edge),
            "safari" => Ok(Self::Safari),
            _ => Err("Choose Chrome, Edge or Safari.".into()),
        }
    }

    fn root(self, home: &Path) -> Option<PathBuf> {
        match self {
            Self::Chrome => Some(home.join("Library/Application Support/Google/Chrome")),
            Self::Edge => Some(home.join("Library/Application Support/Microsoft Edge")),
            Self::Safari => None,
        }
    }

    fn keychain(self) -> Option<(&'static str, &'static str)> {
        match self {
            Self::Chrome => Some(("Chrome Safe Storage", "Chrome")),
            Self::Edge => Some(("Microsoft Edge Safe Storage", "Microsoft Edge")),
            Self::Safari => None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CookieProfile {
    pub id: String,
    pub name: String,
    pub path: PathBuf,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SourceCookies {
    pub source: CookieSource,
    pub profiles: Vec<CookieProfile>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ImportScope {
    /// Only cookies whose host is exactly this site.
    Site(String),
    /// Every cookie in the profile; the host must confirm this explicitly.
    Profile,
}

/// Build a site scope from whatever the user typed: a bare host, a full URL or
/// a host with a path all reduce to the same normalized host, so a pasted link
/// does not silently import nothing.
pub fn site_scope(raw: &str) -> Result<ImportScope, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Name the site whose cookies should move over.".into());
    }
    let after_scheme = trimmed
        .split_once("://")
        .map(|(_, rest)| rest)
        .unwrap_or(trimmed);
    let host_part = after_scheme
        .split(['/', '?', '#'])
        .next()
        .unwrap_or(after_scheme);
    let host = host_part
        .rsplit_once('@')
        .map(|(_, host)| host)
        .unwrap_or(host_part)
        .split(':')
        .next()
        .unwrap_or(host_part)
        .trim_start_matches('.')
        .to_ascii_lowercase();
    let (_, normalized) =
        cookie_domain(&host).ok_or("Name the site whose cookies should move over.")?;
    Ok(ImportScope::Site(normalized))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SameSite {
    Unspecified,
    None,
    Lax,
    Strict,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Cookie {
    pub name: String,
    pub value: String,
    /// Keeps a leading dot, which WebKit reads as a domain cookie.
    pub domain: String,
    pub path: String,
    pub secure: bool,
    pub http_only: bool,
    pub same_site: SameSite,
    /// `None` is a session cookie.
    pub expires_unix: Option<i64>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum PropertyValue {
    Text(String),
    Date(f64),
}

/// The NSHTTPCookie properties for one cookie, shared by every WebKit host.
/// WebKit reads an omitted policy back as "none", so an unspecified SameSite
/// is pinned to Lax instead.
pub fn properties(cookie: &Cookie) -> Vec<(&'static str, PropertyValue)> {
    let mut properties = vec![
        ("Name", PropertyValue::Text(cookie.name.clone())),
        ("Value", PropertyValue::Text(cookie.value.clone())),
        ("Domain", PropertyValue::Text(cookie.domain.clone())),
        ("Path", PropertyValue::Text(cookie.path.clone())),
        ("Secure", PropertyValue::Text(flag(cookie.secure))),
        ("HttpOnly", PropertyValue::Text(flag(cookie.http_only))),
        ("SameSite", PropertyValue::Text(same_site(cookie).into())),
    ];
    if let Some(expiry) = cookie.expires_unix {
        properties.push(("Expires", PropertyValue::Date(expiry as f64)));
    }
    properties
}

fn same_site(cookie: &Cookie) -> &'static str {
    match cookie.same_site {
        SameSite::None if cookie.secure => "None",
        SameSite::Strict => "Strict",
        _ => "Lax",
    }
}

fn flag(value: bool) -> String {
    if value { "TRUE" } else { "FALSE" }.into()
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub imported: usize,
    pub skipped_expired: usize,
    pub skipped_unreadable: usize,
    /// Cookies encrypted with a layout this build does not recognise (e.g. a
    /// newer Chromium prefix). Reported loudly so the user knows to update.
    pub skipped_unsupported: usize,
    pub truncated: bool,
}

#[derive(Debug)]
pub struct ImportOutcome {
    pub cookies: Vec<Cookie>,
    pub report: ImportReport,
}

/// Every source with at least one cookie database on disk.
pub fn sources(home: &Path) -> Vec<SourceCookies> {
    let mut found = Vec::new();
    if cfg!(target_os = "macos") {
        for source in [CookieSource::Chrome, CookieSource::Edge] {
            let Some(root) = source.root(home) else {
                continue;
            };
            let mut profiles = Vec::new();
            let Ok(entries) = std::fs::read_dir(&root) else {
                continue;
            };
            let mut directories: Vec<PathBuf> = entries
                .filter_map(Result::ok)
                .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
                .map(|entry| entry.path())
                .filter(|path| path.join("Cookies").is_file())
                .collect();
            directories.sort();
            for directory in directories {
                let Some(id) = directory
                    .file_name()
                    .and_then(|name| name.to_str())
                    .map(str::to_string)
                else {
                    continue;
                };
                profiles.push(CookieProfile {
                    name: profile_display_name(&root, &id),
                    id,
                    path: directory.join("Cookies"),
                });
            }
            if !profiles.is_empty() {
                found.push(SourceCookies { source, profiles });
            }
        }
        for candidate in safari_paths(home) {
            if candidate.is_file() {
                found.push(SourceCookies {
                    source: CookieSource::Safari,
                    profiles: vec![CookieProfile {
                        id: "Safari".into(),
                        name: "Safari".into(),
                        path: candidate,
                    }],
                });
                break;
            }
        }
    }
    found
}

fn safari_paths(home: &Path) -> [PathBuf; 2] {
    [
        home.join("Library/Cookies/Cookies.binarycookies"),
        home.join("Library/Containers/com.apple.Safari/Data/Library/Cookies/Cookies.binarycookies"),
    ]
}

/// The human-readable profile name from Chromium's `Local State`, falling back
/// to the directory id when it is missing or unreadable.
fn profile_display_name(root: &Path, id: &str) -> String {
    let Ok(bytes) = std::fs::read(root.join("Local State")) else {
        return id.to_string();
    };
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(&bytes) else {
        return id.to_string();
    };
    value["profile"]["info_cache"][id]["name"]
        .as_str()
        .filter(|name| !name.trim().is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| id.to_string())
}

/// Read one profile and return the cookies WebKit should receive. The caller
/// owns the values from here on and must not log them.
pub fn import(
    source: CookieSource,
    profile: &CookieProfile,
    scope: &ImportScope,
    now_unix: i64,
    temp_root: &Path,
) -> Result<ImportOutcome, String> {
    match source {
        CookieSource::Safari => import_safari(&profile.path, scope, now_unix),
        CookieSource::Chrome | CookieSource::Edge => {
            let key = chromium_key(source)?;
            import_chromium(source, &profile.path, &key, scope, now_unix, temp_root)
        }
    }
}

fn import_safari(path: &Path, scope: &ImportScope, now_unix: i64) -> Result<ImportOutcome, String> {
    let data = std::fs::read(path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::PermissionDenied {
            "macOS denied access to Safari cookies. Grant Full Disk Access to VibeGrid in \
             System Settings → Privacy & Security → Full Disk Access."
                .to_string()
        } else {
            "Could not read Safari cookies.".to_string()
        }
    })?;
    let started = Instant::now();
    let (decoded, unreadable, malformed) = decode_safari(&data);
    if malformed {
        return Err("The Safari cookie file is unreadable.".into());
    }
    if decoded.is_empty() && unreadable == 0 {
        return Err("No cookies found in Safari.".into());
    }
    let time_boxed = started.elapsed() >= IMPORT_TIME_BOX;
    Ok(select(decoded, unreadable, 0, scope, now_unix, time_boxed))
}

fn import_chromium(
    source: CookieSource,
    database: &Path,
    key: &[u8; COOKIE_KEY_LEN],
    scope: &ImportScope,
    now_unix: i64,
    temp_root: &Path,
) -> Result<ImportOutcome, String> {
    let label = source.label();
    if !database.is_file() {
        return Err(format!("The {label} cookie database could not be read."));
    }
    let snapshot = snapshot_database(database, label, temp_root)?;
    let connection = rusqlite::Connection::open_with_flags(
        snapshot.path().join("Cookies"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .map_err(|_| format!("The {label} cookie database could not be read."))?;
    let outcome = read_chromium_rows(&connection, key, scope, now_unix)
        .map_err(|_| format!("The {label} cookie database could not be read."))?;
    drop(connection);
    Ok(outcome)
}

fn chromium_key(source: CookieSource) -> Result<[u8; COOKIE_KEY_LEN], String> {
    let (service, account) = source
        .keychain()
        .ok_or("That browser does not encrypt its cookies.")?;
    #[cfg(target_os = "macos")]
    {
        let secret = keyring::Entry::new(service, account)
            .map_err(|_| format!("The {} cookie key is unavailable.", source.label()))?
            .get_password()
            .map_err(|_| {
                format!(
                    "The {} cookie key is unavailable. Allow the keychain prompt and try again.",
                    source.label()
                )
            })?;
        Ok(derive_cookie_key(secret.as_bytes()))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (service, account);
        Err(format!(
            "Cookie import from {} is available on macOS only.",
            source.label()
        ))
    }
}

#[cfg(any(target_os = "macos", test))]
fn derive_cookie_key(password: &[u8]) -> [u8; COOKIE_KEY_LEN] {
    let mut key = [0u8; COOKIE_KEY_LEN];
    pbkdf2::pbkdf2_hmac::<sha1::Sha1>(password, PBKDF2_SALT, PBKDF2_ITERATIONS, &mut key);
    key
}

fn snapshot_database(
    database: &Path,
    label: &str,
    temp_root: &Path,
) -> Result<tempfile::TempDir, String> {
    let directory = tempfile::Builder::new()
        .prefix("vibegrid-cookie-import-")
        .tempdir_in(temp_root)
        .map_err(|_| "A private import folder could not be created.".to_string())?;
    let target = directory.path().join("Cookies");
    for _ in 0..SNAPSHOT_ATTEMPTS {
        if copy_stable(database, &target) {
            return Ok(directory);
        }
    }
    Err(format!(
        "The {label} cookie database kept changing. Quit {label} and try again."
    ))
}

fn copy_stable(database: &Path, target: &Path) -> bool {
    let wal = wal_path(database);
    let shm = shm_path(database);
    let Some(before) = file_state(database) else {
        return false;
    };
    let wal_before = file_state(&wal);
    let shm_before = file_state(&shm);
    let _ = std::fs::remove_file(target);
    let target_wal = wal_path(target);
    let target_shm = shm_path(target);
    let _ = std::fs::remove_file(&target_wal);
    let _ = std::fs::remove_file(&target_shm);
    if std::fs::copy(database, target).is_err() {
        return false;
    }
    if wal_before.is_some() && std::fs::copy(&wal, &target_wal).is_err() {
        return false;
    }
    if shm_before.is_some() && std::fs::copy(&shm, &target_shm).is_err() {
        return false;
    }
    before == file_state(database).unwrap_or_default()
        && wal_before == file_state(&wal)
        && shm_before == file_state(&shm)
        && file_state(target).is_some_and(|state| state.0 == before.0)
}

fn wal_path(database: &Path) -> PathBuf {
    let mut name = database.as_os_str().to_os_string();
    name.push("-wal");
    PathBuf::from(name)
}

fn shm_path(database: &Path) -> PathBuf {
    let mut name = database.as_os_str().to_os_string();
    name.push("-shm");
    PathBuf::from(name)
}

fn file_state(path: &Path) -> Option<(u64, Option<SystemTime>)> {
    let metadata = std::fs::metadata(path).ok()?;
    if !metadata.is_file() {
        return None;
    }
    Some((metadata.len(), metadata.modified().ok()))
}

struct ChromiumRow {
    host: String,
    name: String,
    value: Option<String>,
    encrypted: Option<Vec<u8>>,
    path: String,
    expires_utc: i64,
    secure: bool,
    http_only: bool,
    same_site: i64,
}

fn read_chromium_rows(
    connection: &rusqlite::Connection,
    key: &[u8; COOKIE_KEY_LEN],
    scope: &ImportScope,
    now_unix: i64,
) -> rusqlite::Result<ImportOutcome> {
    read_chromium_rows_boxed(
        connection,
        key,
        scope,
        now_unix,
        Instant::now(),
        IMPORT_TIME_BOX,
    )
}

fn read_chromium_rows_boxed(
    connection: &rusqlite::Connection,
    key: &[u8; COOKIE_KEY_LEN],
    scope: &ImportScope,
    now_unix: i64,
    started: Instant,
    time_box: Duration,
) -> rusqlite::Result<ImportOutcome> {
    let has_same_site = table_has_column(connection, "samesite")?;
    let same_site = if has_same_site { "samesite" } else { "-1" };
    let sql = format!(
        "SELECT host_key, name, value, encrypted_value, path, expires_utc, is_secure, \
         is_httponly, {same_site} FROM cookies"
    );
    let mut statement = connection.prepare(&sql)?;
    let rows = statement.query_map([], |row| {
        Ok(ChromiumRow {
            host: row.get::<_, Option<String>>(0)?.unwrap_or_default(),
            name: row.get::<_, Option<String>>(1)?.unwrap_or_default(),
            value: row.get(2)?,
            encrypted: row.get(3)?,
            path: row.get::<_, Option<String>>(4)?.unwrap_or_default(),
            expires_utc: row.get::<_, Option<i64>>(5)?.unwrap_or(0),
            secure: row.get::<_, Option<i64>>(6)?.unwrap_or(0) != 0,
            http_only: row.get::<_, Option<i64>>(7)?.unwrap_or(0) != 0,
            same_site: row.get::<_, Option<i64>>(8)?.unwrap_or(-1),
        })
    })?;

    let mut decoded = Vec::new();
    let mut unreadable = 0;
    let mut unsupported = 0;
    let mut time_boxed = false;
    for row in rows {
        if started.elapsed() >= time_box {
            time_boxed = true;
            break;
        }
        let row = row?;
        if let Some(encrypted) = row.encrypted.as_deref() {
            if !encrypted.is_empty() && !encrypted.starts_with(VALUE_PREFIX.as_bytes()) {
                unsupported += 1;
                continue;
            }
        }
        let Some(cookie) = chromium_cookie(&row, key) else {
            unreadable += 1;
            continue;
        };
        decoded.push(cookie);
    }
    Ok(select(
        decoded,
        unreadable,
        unsupported,
        scope,
        now_unix,
        time_boxed,
    ))
}

fn table_has_column(connection: &rusqlite::Connection, name: &str) -> rusqlite::Result<bool> {
    let mut statement = connection.prepare("PRAGMA table_info(cookies)")?;
    let columns = statement.query_map([], |row| row.get::<_, String>(1))?;
    for column in columns {
        if column? == name {
            return Ok(true);
        }
    }
    Ok(false)
}

fn chromium_cookie(row: &ChromiumRow, key: &[u8; COOKIE_KEY_LEN]) -> Option<Cookie> {
    let (domain, _) = cookie_domain(&row.host)?;
    let value = match row.encrypted.as_deref() {
        Some(encrypted) if !encrypted.is_empty() => {
            let bytes = decrypt_value(encrypted, key, &row.host)?;
            String::from_utf8(bytes).ok()?
        }
        _ => row.value.clone()?,
    };
    if row.name.is_empty()
        || row.name.len() > MAX_NAME_LEN
        || value.len() > MAX_VALUE_LEN
        || row.path.len() > MAX_PATH_LEN
    {
        return None;
    }
    Some(Cookie {
        name: row.name.clone(),
        value,
        domain,
        path: if row.path.is_empty() {
            "/".into()
        } else {
            row.path.clone()
        },
        secure: row.secure,
        http_only: row.http_only,
        same_site: match row.same_site {
            0 => SameSite::None,
            1 => SameSite::Lax,
            2 => SameSite::Strict,
            _ => SameSite::Unspecified,
        },
        expires_unix: chromium_expiry(row.expires_utc),
    })
}

/// Chromium counts microseconds since 1601; zero is a session cookie.
fn chromium_expiry(expires_utc: i64) -> Option<i64> {
    if expires_utc <= 0 {
        return None;
    }
    Some((expires_utc / 1_000_000 - CHROMIUM_EPOCH_DELTA).max(0))
}

/// `v10` values are AES-128-CBC with a 16-space IV. Chromium 127+ prepends a
/// 32-byte domain hash or HMAC that is not part of the cookie.
fn decrypt_value(encrypted: &[u8], key: &[u8; COOKIE_KEY_LEN], host: &str) -> Option<Vec<u8>> {
    let (prefix, ciphertext) = encrypted.split_at_checked(3)?;
    if prefix != VALUE_PREFIX.as_bytes() || ciphertext.is_empty() {
        return None;
    }
    let decryptor = cbc::Decryptor::<aes::Aes128>::new(key.into(), [b' '; 16].as_ref().into());
    let mut buffer = ciphertext.to_vec();
    let plain = decryptor.decrypt_padded_mut::<Pkcs7>(&mut buffer).ok()?;
    let plain = plain.to_vec();
    Some(strip_value_prefix(plain, host))
}

/// Only the verified domain hash is stripped. A binary-looking prefix that is
/// not the host hash is left intact: guessing would silently corrupt a legacy
/// value, so an unrecognised layout is kept whole rather than mangled.
fn strip_value_prefix(plain: Vec<u8>, host: &str) -> Vec<u8> {
    if plain.len() <= HMAC_PREFIX_LEN {
        return plain;
    }
    let hash = {
        use sha2::Digest;
        sha2::Sha256::digest(host.as_bytes())
    };
    if plain[..HMAC_PREFIX_LEN] == hash[..] {
        plain[HMAC_PREFIX_LEN..].to_vec()
    } else {
        plain
    }
}

/// The domain keeps a leading dot so WebKit still treats it as a domain
/// cookie; matching uses the host without the dot.
fn cookie_domain(raw: &str) -> Option<(String, String)> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.contains(|character: char| {
            character.is_whitespace() || matches!(character, '/' | '\\' | '@' | '?' | '#' | '%')
        })
    {
        return None;
    }
    let bracketed_ipv6 = trimmed.starts_with('[') && trimmed.ends_with(']');
    if !bracketed_ipv6 && trimmed.contains(':') {
        return None;
    }
    let host = trimmed.trim_start_matches('.').to_ascii_lowercase();
    if host.is_empty() || host.contains("..") || host.ends_with('.') {
        return None;
    }
    let domain = if trimmed.starts_with('.') {
        format!(".{host}")
    } else {
        host.clone()
    };
    Some((domain, host))
}

fn scope_allows(scope: &ImportScope, host: &str) -> bool {
    match scope {
        ImportScope::Profile => true,
        ImportScope::Site(site) => site
            .trim()
            .trim_start_matches('.')
            .eq_ignore_ascii_case(host),
    }
}

/// Common tail: apply the scope, expiry and cap to decoded cookies. The
/// unreadable count belongs to the source parser, which is the only place that
/// knows a record existed and could not be read; rows outside the scope are
/// dropped silently because they were never part of the request.
fn select(
    decoded: Vec<Cookie>,
    unreadable: usize,
    unsupported: usize,
    scope: &ImportScope,
    now_unix: i64,
    time_boxed: bool,
) -> ImportOutcome {
    let mut report = ImportReport {
        skipped_unreadable: unreadable,
        skipped_unsupported: unsupported,
        truncated: time_boxed,
        ..ImportReport::default()
    };
    let mut cookies = Vec::new();
    for cookie in decoded {
        if !scope_allows(scope, cookie.domain.trim_start_matches('.')) {
            continue;
        }
        if cookie.expires_unix.is_some_and(|expiry| expiry <= now_unix) {
            report.skipped_expired += 1;
            continue;
        }
        if cookies.len() == MAX_COOKIES {
            report.truncated = true;
            break;
        }
        cookies.push(cookie);
    }
    report.imported = cookies.len();
    ImportOutcome { cookies, report }
}

/// Safari's `Cookies.binarycookies`: big-endian page table, little-endian
/// records, Mac-epoch expiry. A malformed record is skipped, never fatal; a
/// malformed header or page table is reported so the caller can fail loudly.
fn decode_safari(data: &[u8]) -> (Vec<Cookie>, usize, bool) {
    let mut cookies = Vec::new();
    let mut skipped = 0;
    if data.len() < 8 || &data[..4] != b"cook" {
        return (cookies, skipped, true);
    }
    let page_count = u32::from_be_bytes([data[4], data[5], data[6], data[7]]) as usize;
    let mut cursor = 8;
    if page_count > 0 && cursor + page_count * 4 > data.len() {
        return (cookies, skipped, true);
    }
    let mut sizes = Vec::with_capacity(page_count);
    for _ in 0..page_count {
        let bytes = &data[cursor..cursor + 4];
        sizes.push(u32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) as usize);
        cursor += 4;
    }
    for size in sizes {
        let end = cursor.saturating_add(size).min(data.len());
        let page = &data[cursor..end];
        cursor = end;
        decode_safari_page(page, &mut cookies, &mut skipped);
    }
    (cookies, skipped, false)
}

fn decode_safari_page(page: &[u8], cookies: &mut Vec<Cookie>, skipped: &mut usize) {
    if page.len() < 16 || page[..4] != [0, 0, 0x01, 0x00] {
        return;
    }
    let count = u32::from_le_bytes([page[4], page[5], page[6], page[7]]) as usize;
    if count > 0 && 8 + count * 4 > page.len() {
        return;
    }
    for index in 0..count {
        let offset_at = 8 + index * 4;
        let offset = u32::from_le_bytes([
            page[offset_at],
            page[offset_at + 1],
            page[offset_at + 2],
            page[offset_at + 3],
        ]) as usize;
        if offset >= page.len() {
            *skipped += 1;
            continue;
        }
        match decode_safari_cookie(&page[offset..]) {
            Some(cookie) => cookies.push(cookie),
            None => *skipped += 1,
        }
    }
}

fn decode_safari_cookie(record: &[u8]) -> Option<Cookie> {
    if record.len() < 48 {
        return None;
    }
    let size = u32::from_le_bytes([record[0], record[1], record[2], record[3]]) as usize;
    if size < 48 || size > record.len() {
        return None;
    }
    let record = &record[..size];
    let flags = u32::from_le_bytes([record[8], record[9], record[10], record[11]]);
    let offset = |at: usize| -> Option<usize> {
        let bytes = record.get(at..at + 4)?;
        Some(u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) as usize)
    };
    let name = read_c_string(record, offset(20)?)?;
    let value = read_c_string(record, offset(28)?).unwrap_or_default();
    let path = read_c_string(record, offset(24)?).unwrap_or_else(|| "/".into());
    let url = read_c_string(record, offset(16)?)?;
    let (domain, _) = cookie_domain(&url)?;
    let expiry = f64::from_le_bytes(record[40..48].try_into().ok()?);
    Some(Cookie {
        name,
        value,
        domain,
        path: if path.is_empty() { "/".into() } else { path },
        secure: flags & 1 != 0,
        http_only: flags & 4 != 0,
        same_site: SameSite::Unspecified,
        expires_unix: (expiry > 0.0).then(|| (expiry + MAC_EPOCH_DELTA).round() as i64),
    })
}

fn read_c_string(record: &[u8], offset: usize) -> Option<String> {
    if offset >= record.len() {
        return None;
    }
    let rest = &record[offset..];
    let end = rest.iter().position(|byte| *byte == 0)?;
    String::from_utf8(rest[..end].to_vec()).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use cbc::cipher::block_padding::Pkcs7;
    use cbc::cipher::{BlockEncryptMut, KeyIvInit};

    const TEST_KEY: [u8; COOKIE_KEY_LEN] = [
        0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff,
        0x00,
    ];
    const NOW: i64 = 1_799_970_844;
    const EXPIRES_UTC: i64 = 13_444_444_444_000_000;

    fn encrypt_v10(plain: &[u8], key: &[u8; COOKIE_KEY_LEN]) -> Vec<u8> {
        let encryptor = cbc::Encryptor::<aes::Aes128>::new_from_slices(key, &[b' '; 16]).unwrap();
        let mut buffer = plain.to_vec();
        buffer.resize((plain.len() / 16 + 1) * 16, 0);
        let encrypted = encryptor
            .encrypt_padded_mut::<Pkcs7>(&mut buffer, plain.len())
            .unwrap();
        let mut out = b"v10".to_vec();
        out.extend_from_slice(encrypted);
        out
    }

    struct Row<'a> {
        host: &'a str,
        name: &'a str,
        value: &'a str,
        encrypted: Vec<u8>,
        path: &'a str,
        expires_utc: i64,
        secure: i64,
        http_only: i64,
        same_site: i64,
    }

    fn row(host: &'static str, name: &'static str) -> Row<'static> {
        Row {
            host,
            name,
            value: "",
            encrypted: Vec::new(),
            path: "/",
            expires_utc: 0,
            secure: 0,
            http_only: 0,
            same_site: -1,
        }
    }

    fn fixture(rows: &[Row<'_>]) -> (tempfile::TempDir, PathBuf) {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("Cookies");
        let connection = rusqlite::Connection::open(&path).unwrap();
        connection
            .execute_batch(
                "CREATE TABLE cookies (
                    host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB,
                    path TEXT, expires_utc INTEGER, is_secure INTEGER,
                    is_httponly INTEGER, samesite INTEGER);",
            )
            .unwrap();
        for entry in rows {
            connection
                .execute(
                    "INSERT INTO cookies VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                    rusqlite::params![
                        entry.host,
                        entry.name,
                        entry.value,
                        entry.encrypted,
                        entry.path,
                        entry.expires_utc,
                        entry.secure,
                        entry.http_only,
                        entry.same_site,
                    ],
                )
                .unwrap();
        }
        drop(connection);
        (directory, path)
    }

    fn read(path: &Path, scope: &ImportScope, now: i64) -> ImportOutcome {
        let connection = rusqlite::Connection::open(path).unwrap();
        read_chromium_rows(&connection, &TEST_KEY, scope, now).unwrap()
    }

    fn unix_to_mac(unix: i64) -> f64 {
        unix as f64 - MAC_EPOCH_DELTA
    }

    fn safari_record(
        url: &str,
        name: &str,
        path: &str,
        value: &str,
        flags: u32,
        expiry_mac: f64,
    ) -> Vec<u8> {
        let mut body = Vec::new();
        let mut url_offset = 0;
        let mut name_offset = 0;
        let mut path_offset = 0;
        let mut value_offset = 0;
        for (field, target) in [
            (url, &mut url_offset),
            (name, &mut name_offset),
            (path, &mut path_offset),
            (value, &mut value_offset),
        ] {
            *target = 48 + body.len();
            body.extend_from_slice(field.as_bytes());
            body.push(0);
        }
        let mut record = Vec::with_capacity(48 + body.len());
        record.extend_from_slice(&((48 + body.len()) as u32).to_le_bytes());
        record.extend_from_slice(&0u32.to_le_bytes());
        record.extend_from_slice(&flags.to_le_bytes());
        record.extend_from_slice(&0u32.to_le_bytes());
        record.extend_from_slice(&(url_offset as u32).to_le_bytes());
        record.extend_from_slice(&(name_offset as u32).to_le_bytes());
        record.extend_from_slice(&(path_offset as u32).to_le_bytes());
        record.extend_from_slice(&(value_offset as u32).to_le_bytes());
        record.extend_from_slice(&0u64.to_le_bytes());
        record.extend_from_slice(&expiry_mac.to_le_bytes());
        assert_eq!(record.len(), 48);
        record.extend_from_slice(&body);
        record
    }

    fn safari_page(records: &[Vec<u8>]) -> Vec<u8> {
        let header = 8 + 4 * records.len();
        let mut page = vec![0, 0, 1, 0];
        page.extend_from_slice(&(records.len() as u32).to_le_bytes());
        let mut offset = header;
        for record in records {
            page.extend_from_slice(&(offset as u32).to_le_bytes());
            offset += record.len();
        }
        for record in records {
            page.extend_from_slice(record);
        }
        page
    }

    fn safari_file(pages: &[Vec<u8>]) -> Vec<u8> {
        let mut file = b"cook".to_vec();
        file.extend_from_slice(&(pages.len() as u32).to_be_bytes());
        for page in pages {
            file.extend_from_slice(&(page.len() as u32).to_be_bytes());
        }
        for page in pages {
            file.extend_from_slice(page);
        }
        file
    }

    #[test]
    fn derive_cookie_key_matches_pinned_vector() {
        let key = derive_cookie_key(b"peanuts");
        assert_eq!(
            key,
            [
                0xd9, 0xa0, 0x9d, 0x49, 0x9b, 0x4e, 0x1b, 0x74, 0x61, 0xf2, 0x8e, 0x67, 0x97, 0x2c,
                0x6d, 0xbd
            ]
        );
    }

    #[test]
    fn decrypt_value_round_trips_v10() {
        let encrypted = encrypt_v10(b"session-token", &TEST_KEY);
        let plain = decrypt_value(&encrypted, &TEST_KEY, ".example.com").unwrap();
        assert_eq!(plain, b"session-token");
    }

    #[test]
    fn decrypt_value_strips_host_hash_prefix() {
        use sha2::Digest;
        let mut plain = sha2::Sha256::digest(b".example.com").to_vec();
        plain.extend_from_slice(b"secret");
        let encrypted = encrypt_v10(&plain, &TEST_KEY);
        let value = decrypt_value(&encrypted, &TEST_KEY, ".example.com").unwrap();
        assert_eq!(value, b"secret");
    }

    #[test]
    fn decrypt_value_rejects_unknown_prefixes_and_truncation() {
        assert!(decrypt_value(b"v20abcdef", &TEST_KEY, "a.com").is_none());
        assert!(decrypt_value(b"v11abcdef", &TEST_KEY, "a.com").is_none());
        assert!(decrypt_value(b"v10", &TEST_KEY, "a.com").is_none());
        assert!(decrypt_value(b"", &TEST_KEY, "a.com").is_none());
    }

    #[test]
    fn chromium_expiry_conversion() {
        assert_eq!(chromium_expiry(0), None);
        assert_eq!(chromium_expiry(-5), None);
        assert_eq!(chromium_expiry(EXPIRES_UTC), Some(NOW));
        assert_eq!(chromium_expiry(1), Some(0));
    }

    #[test]
    fn chromium_import_maps_rows_and_same_site() {
        let (_directory, path) = fixture(&[
            Row {
                host: ".example.com",
                name: "plain",
                value: "abc",
                same_site: 0,
                secure: 1,
                http_only: 1,
                ..row(".example.com", "plain")
            },
            Row {
                host: ".example.com",
                name: "encrypted",
                encrypted: encrypt_v10(b"xyz", &TEST_KEY),
                same_site: 1,
                expires_utc: EXPIRES_UTC,
                ..row(".example.com", "encrypted")
            },
            Row {
                host: "example.com",
                name: "strict",
                value: "s",
                same_site: 2,
                ..row("example.com", "strict")
            },
            Row {
                host: "example.com",
                name: "unset",
                value: "u",
                ..row("example.com", "unset")
            },
        ]);
        let outcome = read(&path, &ImportScope::Profile, NOW - 1);
        assert_eq!(outcome.report.imported, 4);
        assert_eq!(outcome.report.skipped_expired, 0);
        assert_eq!(outcome.report.skipped_unreadable, 0);

        let plain = outcome.cookies.iter().find(|c| c.name == "plain").unwrap();
        assert_eq!(plain.value, "abc");
        assert_eq!(plain.domain, ".example.com");
        assert!(plain.secure && plain.http_only);
        assert_eq!(plain.same_site, SameSite::None);
        assert_eq!(plain.expires_unix, None);

        let encrypted = outcome
            .cookies
            .iter()
            .find(|c| c.name == "encrypted")
            .unwrap();
        assert_eq!(encrypted.value, "xyz");
        assert_eq!(encrypted.same_site, SameSite::Lax);
        assert_eq!(encrypted.expires_unix, Some(NOW));

        let strict = outcome.cookies.iter().find(|c| c.name == "strict").unwrap();
        assert_eq!(strict.domain, "example.com");
        assert_eq!(strict.same_site, SameSite::Strict);

        let unset = outcome.cookies.iter().find(|c| c.name == "unset").unwrap();
        assert_eq!(unset.same_site, SameSite::Unspecified);
    }

    #[test]
    fn site_scope_keeps_only_the_exact_host() {
        let (_directory, path) = fixture(&[
            Row {
                host: ".example.com",
                value: "1",
                ..row(".example.com", "dotted")
            },
            Row {
                host: "example.com",
                value: "2",
                ..row("example.com", "bare")
            },
            Row {
                host: "app.example.com",
                value: "3",
                ..row("app.example.com", "sub")
            },
            Row {
                host: "evilexample.com",
                value: "4",
                ..row("evilexample.com", "lookalike")
            },
            Row {
                host: ".example.com.evil.com",
                value: "5",
                ..row(".example.com.evil.com", "suffix")
            },
        ]);
        let outcome = read(&path, &ImportScope::Site("Example.com".into()), NOW);
        let names: Vec<&str> = outcome.cookies.iter().map(|c| c.name.as_str()).collect();
        assert_eq!(names, ["dotted", "bare"]);
        assert_eq!(outcome.report.skipped_expired, 0);
        assert_eq!(outcome.report.skipped_unreadable, 0);
    }

    #[test]
    fn expired_and_unreadable_rows_are_counted() {
        let (_directory, path) = fixture(&[
            Row {
                host: ".example.com",
                name: "expired",
                value: "g",
                expires_utc: EXPIRES_UTC,
                ..row(".example.com", "expired")
            },
            Row {
                host: ".example.com",
                name: "bad-blob",
                encrypted: b"v20junkjunk".to_vec(),
                ..row(".example.com", "bad-blob")
            },
            Row {
                host: ".example.com",
                name: "bad-padding",
                encrypted: [b"v10".to_vec(), vec![0u8; 16]].concat(),
                ..row(".example.com", "bad-padding")
            },
        ]);
        let outcome = read(&path, &ImportScope::Profile, NOW + 1);
        assert_eq!(outcome.report.imported, 0);
        assert_eq!(outcome.report.skipped_expired, 1);
        assert_eq!(outcome.report.skipped_unreadable, 1);
        assert_eq!(outcome.report.skipped_unsupported, 1);
    }

    #[test]
    fn missing_same_site_column_reads_as_unspecified() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("Cookies");
        let connection = rusqlite::Connection::open(&path).unwrap();
        connection
            .execute_batch(
                "CREATE TABLE cookies (
                    host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB,
                    path TEXT, expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER);
                 INSERT INTO cookies VALUES ('.example.com', 'old', 'v', NULL, '/', 0, 0, 0);",
            )
            .unwrap();
        let outcome =
            read_chromium_rows(&connection, &TEST_KEY, &ImportScope::Profile, NOW).unwrap();
        assert_eq!(outcome.report.imported, 1);
        assert_eq!(outcome.cookies[0].same_site, SameSite::Unspecified);
    }

    #[test]
    fn value_caps_drop_oversized_rows() {
        let long_name = "n".repeat(MAX_NAME_LEN + 1);
        let long_value = "v".repeat(MAX_VALUE_LEN + 1);
        let (_directory, path) = fixture(&[
            Row {
                host: ".example.com",
                name: &long_name,
                value: "x",
                ..row(".example.com", "unused")
            },
            Row {
                host: ".example.com",
                name: "long-value",
                value: &long_value,
                ..row(".example.com", "long-value")
            },
        ]);
        let outcome = read(&path, &ImportScope::Profile, NOW);
        assert_eq!(outcome.report.imported, 0);
        assert_eq!(outcome.report.skipped_unreadable, 2);
    }

    #[test]
    fn select_truncates_at_the_cap() {
        let cookie = |index: usize| Cookie {
            name: format!("c{index}"),
            value: "v".into(),
            domain: ".example.com".into(),
            path: "/".into(),
            secure: false,
            http_only: false,
            same_site: SameSite::Unspecified,
            expires_unix: None,
        };
        let decoded: Vec<Cookie> = (0..MAX_COOKIES + 5).map(cookie).collect();
        let outcome = select(decoded, 0, 0, &ImportScope::Profile, NOW, false);
        assert_eq!(outcome.report.imported, MAX_COOKIES);
        assert!(outcome.report.truncated);
        assert_eq!(outcome.cookies.len(), MAX_COOKIES);
    }

    #[test]
    fn safari_two_pages_are_decoded() {
        let page_one = safari_page(&[safari_record(
            ".example.com",
            "sid",
            "/",
            "token",
            0b101,
            unix_to_mac(NOW + 60),
        )]);
        let page_two = safari_page(&[safari_record(
            "example.com",
            "theme",
            "/app",
            "dark",
            0,
            0.0,
        )]);
        let (cookies, skipped, malformed) = decode_safari(&safari_file(&[page_one, page_two]));
        assert!(!malformed);
        assert_eq!(skipped, 0);
        assert_eq!(cookies.len(), 2);
        let sid = &cookies[0];
        assert_eq!(sid.domain, ".example.com");
        assert_eq!(sid.value, "token");
        assert!(sid.secure && sid.http_only);
        assert_eq!(sid.expires_unix, Some(NOW + 60));
        assert_eq!(sid.same_site, SameSite::Unspecified);
        let theme = &cookies[1];
        assert_eq!(theme.domain, "example.com");
        assert_eq!(theme.path, "/app");
        assert_eq!(theme.expires_unix, None);
    }

    #[test]
    fn malformed_safari_never_panics() {
        assert_eq!(decode_safari(b"").0.len(), 0);
        assert_eq!(decode_safari(b"junkjunk").0.len(), 0);
        let file = safari_file(&[]);
        assert_eq!(decode_safari(&file).0.len(), 0);

        let mut page = safari_page(&[safari_record("a.com", "n", "/", "v", 0, 0.0)]);
        let offset_at = 8;
        page[offset_at] = 0xf0;
        page[offset_at + 1] = 0xf0;
        let (cookies, skipped, _) = decode_safari(&safari_file(&[page]));
        assert!(cookies.is_empty());
        assert_eq!(skipped, 1);

        let truncated = safari_page(&[safari_record("a.com", "n", "/", "v", 0, 0.0)]);
        let (cookies, skipped, _) = decode_safari(&safari_file(&[truncated])[..12]);
        assert!(cookies.is_empty() || skipped <= 1);
    }

    #[test]
    fn import_safari_rejects_a_malformed_file_loudly() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("Cookies.binarycookies");
        std::fs::write(&path, b"junk").unwrap();
        assert_eq!(
            import_safari(&path, &ImportScope::Profile, NOW).unwrap_err(),
            "The Safari cookie file is unreadable."
        );
    }

    #[cfg(unix)]
    #[test]
    fn import_safari_reports_full_disk_access() {
        use std::os::unix::fs::PermissionsExt;
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("Cookies.binarycookies");
        std::fs::write(&path, safari_file(&[])).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o000)).unwrap();
        let error = import_safari(&path, &ImportScope::Profile, NOW).unwrap_err();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
        assert!(error.starts_with("macOS denied access to Safari cookies."));
    }

    #[test]
    fn cookie_domain_rules() {
        assert_eq!(
            cookie_domain(".Example.COM"),
            Some((".example.com".into(), "example.com".into()))
        );
        assert_eq!(
            cookie_domain("example.com"),
            Some(("example.com".into(), "example.com".into()))
        );
        assert!(cookie_domain("").is_none());
        assert!(cookie_domain("a b.com").is_none());
        assert!(cookie_domain("a/b.com").is_none());
        assert!(cookie_domain("a:80").is_none());
        assert!(cookie_domain("a..b.com").is_none());
        assert!(cookie_domain("example.com.").is_none());
        assert!(cookie_domain("[::1]").is_some());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn sources_lists_chrome_profiles_and_safari() {
        let home = tempfile::tempdir().unwrap();
        let chrome = home
            .path()
            .join("Library/Application Support/Google/Chrome");
        std::fs::create_dir_all(chrome.join("Default")).unwrap();
        std::fs::write(chrome.join("Default/Cookies"), b"").unwrap();
        std::fs::create_dir_all(chrome.join("Profile 1")).unwrap();
        std::fs::write(chrome.join("Profile 1/Cookies"), b"").unwrap();
        std::fs::create_dir_all(chrome.join("Skipped")).unwrap();
        let safari = home
            .path()
            .join("Library/Containers/com.apple.Safari/Data/Library/Cookies");
        std::fs::create_dir_all(&safari).unwrap();
        std::fs::write(safari.join("Cookies.binarycookies"), b"").unwrap();

        let found = sources(home.path());
        assert_eq!(found.len(), 2);
        assert_eq!(found[0].source, CookieSource::Chrome);
        let ids: Vec<&str> = found[0].profiles.iter().map(|p| p.id.as_str()).collect();
        assert_eq!(ids, ["Default", "Profile 1"]);
        assert!(found[0].profiles[0].path.ends_with("Default/Cookies"));
        assert_eq!(found[1].source, CookieSource::Safari);
        assert!(found[1].profiles[0]
            .path
            .ends_with("com.apple.Safari/Data/Library/Cookies/Cookies.binarycookies"));
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn cookie_import_sources_are_unavailable_on_other_platforms() {
        let home = tempfile::tempdir().unwrap();
        assert!(sources(home.path()).is_empty());
    }

    #[test]
    fn chromium_import_leaves_no_snapshots_behind() {
        let (_directory, path) = fixture(&[Row {
            host: ".example.com",
            value: "1",
            ..row(".example.com", "a")
        }]);
        let temp_root = tempfile::tempdir().unwrap();
        let outcome = import_chromium(
            CookieSource::Chrome,
            &path,
            &TEST_KEY,
            &ImportScope::Profile,
            NOW,
            temp_root.path(),
        )
        .unwrap();
        assert_eq!(outcome.report.imported, 1);
        let leftovers: Vec<_> = std::fs::read_dir(temp_root.path()).unwrap().collect();
        assert!(leftovers.is_empty());
    }

    #[test]
    fn chromium_import_rejects_missing_database() {
        let temp_root = tempfile::tempdir().unwrap();
        let error = import_chromium(
            CookieSource::Chrome,
            &temp_root.path().join("nope"),
            &TEST_KEY,
            &ImportScope::Profile,
            NOW,
            temp_root.path(),
        )
        .unwrap_err();
        assert_eq!(error, "The Chrome cookie database could not be read.");
    }

    fn web_cookie(same_site: SameSite, secure: bool) -> Cookie {
        Cookie {
            name: "sid".into(),
            value: "token".into(),
            domain: ".example.com".into(),
            path: "/".into(),
            secure,
            http_only: true,
            same_site,
            expires_unix: None,
        }
    }

    fn text<'a>(properties: &'a [(&'static str, PropertyValue)], key: &str) -> &'a str {
        match properties
            .iter()
            .find(|(name, _)| *name == key)
            .map(|(_, value)| value)
            .unwrap()
        {
            PropertyValue::Text(value) => value,
            other => panic!("{key} should be text, got {other:?}"),
        }
    }

    #[test]
    fn unspecified_same_site_is_pinned_to_lax() {
        let properties = properties(&web_cookie(SameSite::Unspecified, false));
        assert_eq!(text(&properties, "SameSite"), "Lax");
        assert_eq!(text(&properties, "HttpOnly"), "TRUE");
        assert_eq!(text(&properties, "Secure"), "FALSE");
        assert_eq!(text(&properties, "Domain"), ".example.com");
    }

    #[test]
    fn none_same_site_needs_secure_and_strict_stays() {
        assert_eq!(
            text(&properties(&web_cookie(SameSite::None, true)), "SameSite"),
            "None"
        );
        assert_eq!(
            text(&properties(&web_cookie(SameSite::None, false)), "SameSite"),
            "Lax"
        );
        assert_eq!(
            text(&properties(&web_cookie(SameSite::Strict, true)), "SameSite"),
            "Strict"
        );
        assert_eq!(
            text(&properties(&web_cookie(SameSite::Lax, true)), "SameSite"),
            "Lax"
        );
    }

    #[test]
    fn session_cookies_carry_no_expiry() {
        let properties = properties(&web_cookie(SameSite::Lax, true));
        assert!(!properties.iter().any(|(name, _)| *name == "Expires"));
    }

    #[test]
    fn persistent_cookies_carry_an_expiry_date() {
        let mut cookie = web_cookie(SameSite::Lax, true);
        cookie.expires_unix = Some(1_799_970_844);
        let properties = properties(&cookie);
        let expiry = properties
            .iter()
            .find(|(name, _)| *name == "Expires")
            .map(|(_, value)| value)
            .unwrap();
        assert_eq!(expiry, &PropertyValue::Date(1_799_970_844.0));
    }

    #[test]
    fn a_binary_prefix_that_is_not_the_host_hash_is_left_intact() {
        let mut plain = vec![0x01u8; HMAC_PREFIX_LEN];
        plain.extend_from_slice(b"legacy-value");
        let kept = strip_value_prefix(plain.clone(), "example.com");
        assert_eq!(
            kept, plain,
            "guessing a prefix would corrupt a legacy value"
        );
    }

    #[test]
    fn site_scope_normalizes_urls_hosts_and_credentials() {
        assert_eq!(
            site_scope("https://GitHub.com/login?x=1").unwrap(),
            ImportScope::Site("github.com".into())
        );
        assert_eq!(
            site_scope("  github.com ").unwrap(),
            ImportScope::Site("github.com".into())
        );
        assert_eq!(
            site_scope("http://user@github.com:8080/a").unwrap(),
            ImportScope::Site("github.com".into())
        );
        assert_eq!(
            site_scope(".github.com").unwrap(),
            ImportScope::Site("github.com".into())
        );
        assert!(site_scope("   ").is_err());
        assert!(site_scope("not a host").is_err());
    }

    #[test]
    fn an_import_past_its_time_box_is_truncated() {
        let (_directory, path) = fixture(&[Row {
            host: ".example.com",
            value: "1",
            ..row(".example.com", "a")
        }]);
        let connection = rusqlite::Connection::open(&path).unwrap();
        let outcome = read_chromium_rows_boxed(
            &connection,
            &TEST_KEY,
            &ImportScope::Profile,
            NOW,
            Instant::now(),
            Duration::ZERO,
        )
        .unwrap();
        assert!(outcome.report.truncated);
        assert_eq!(outcome.report.imported, 0);
    }

    #[test]
    fn a_running_browser_wal_row_is_captured_by_the_snapshot() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("Cookies");
        let connection = rusqlite::Connection::open(&path).unwrap();
        connection
            .execute_batch("PRAGMA journal_mode=WAL;")
            .unwrap();
        connection
            .execute_batch(
                "CREATE TABLE cookies (
                    host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB,
                    path TEXT, expires_utc INTEGER, is_secure INTEGER,
                    is_httponly INTEGER, samesite INTEGER);
                 INSERT INTO cookies VALUES ('.example.com', 'wal-row', '1', NULL, '/', 0, 0, 0, -1);",
            )
            .unwrap();
        // The connection stays open, so the row lives in the -wal sidecar.
        let temp_root = tempfile::tempdir().unwrap();
        let outcome = import_chromium(
            CookieSource::Chrome,
            &path,
            &TEST_KEY,
            &ImportScope::Profile,
            NOW,
            temp_root.path(),
        )
        .unwrap();
        assert_eq!(outcome.report.imported, 1);
        assert_eq!(outcome.cookies[0].name, "wal-row");
    }

    #[test]
    fn profile_names_come_from_local_state_with_a_directory_fallback() {
        let root = tempfile::tempdir().unwrap();
        std::fs::write(
            root.path().join("Local State"),
            r#"{"profile":{"info_cache":{"Default":{"name":"Ada"}}}}"#,
        )
        .unwrap();
        assert_eq!(profile_display_name(root.path(), "Default"), "Ada");
        assert_eq!(profile_display_name(root.path(), "Profile 1"), "Profile 1");
    }
}
