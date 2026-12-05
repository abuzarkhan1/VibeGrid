//! A per-project, git-versioned file Library. Every mutation is a commit; files
//! carry history and can be restored at any commit. Shared by the Tauri host and
//! the GPUI app, mirroring the desktop `git.rs` discipline (literal pathspecs, no
//! terminal prompts, a fixed Library author identity).
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::Mutex;
use std::time::Duration;

use crate::files::{walk_bounded, WalkAction, WalkLimits, WalkOutcome, MAX_WALK_DIRS};

pub const ARTIFACTS_DIR: &str = "Artifacts";
pub const MAX_LIBRARY_SEARCH_RESULTS: usize = 500;
const MARKER_NAME: &str = ".vibegrid-library";
const MARKER_HEADING: &str = "vibegrid-library";
const GITIGNORE: &str = ".DS_Store\nThumbs.db\n";
const GITATTRIBUTES: &str = "*.png binary\n*.jpg binary\n*.jpeg binary\n*.gif binary\n\
*.webp binary\n*.bmp binary\n*.ico binary\n*.pdf binary\n*.zip binary\n*.tar binary\n\
*.gz binary\n*.7z binary\n*.mp4 binary\n*.mp3 binary\n*.wav binary\n";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ErrorCode {
    NotFound,
    Forbidden,
    Invalid,
    Conflict,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LibraryError {
    pub message: String,
    pub code: ErrorCode,
}

impl LibraryError {
    fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            code,
        }
    }
    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::NotFound, message)
    }
    pub fn forbidden(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::Forbidden, message)
    }
    pub fn invalid(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::Invalid, message)
    }
    pub fn conflict(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::Conflict, message)
    }
}

impl std::fmt::Display for LibraryError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}
impl std::error::Error for LibraryError {}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LibraryKind {
    File,
    Directory,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryEntry {
    pub name: String,
    pub relative_path: String,
    pub kind: LibraryKind,
    pub size_bytes: u64,
    pub modified_at: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibrarySearchResult {
    pub entries: Vec<LibraryEntry>,
    pub truncated: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryCommit {
    pub sha: String,
    pub message: String,
    pub at: String,
    pub author: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryStatus {
    pub root: String,
    pub remote_configured: bool,
    /// The origin URL with any credentials replaced by `***`.
    pub remote_url: Option<String>,
    pub last_push_at: Option<String>,
    pub last_push_error: Option<String>,
    /// Earliest time a push may be retried after repeated failures.
    pub retry_at: Option<String>,
}

/// Repo plumbing and seed files are reserved everywhere, not just hidden in
/// listings: a write onto `.gitignore` would rewrite repo policy, and on
/// case-insensitive filesystems `.GITIGNORE` resolves onto the same file.
const RESERVED_NAMES: [&str; 6] = [
    ".DS_Store",
    "Thumbs.db",
    ".gitkeep",
    ".gitignore",
    ".gitattributes",
    MARKER_NAME,
];

pub fn is_git_dir_name(name: &str) -> bool {
    name.eq_ignore_ascii_case(".git")
}

fn is_reserved_name(name: &str) -> bool {
    RESERVED_NAMES
        .iter()
        .any(|reserved| reserved.eq_ignore_ascii_case(name))
}

/// A stable, filesystem-safe directory key for a project's library. The leaf
/// prefix keeps it readable; the FNV-1a hash of the normalized path keeps it
/// unique and deterministic across builds (no dependency, no random seed).
pub fn project_key(cwd: &str) -> String {
    let key = crate::files::path_key(cwd);
    if key.trim().is_empty() || key == "~" || key == "/" {
        return "global".into();
    }
    let leaf = crate::files::leaf_name(&key);
    let slug: String = leaf
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
                ch
            } else {
                '-'
            }
        })
        .collect::<String>()
        .trim_matches('-')
        .chars()
        .take(40)
        .collect();
    let slug = if slug.is_empty() {
        "project".to_string()
    } else {
        slug
    };
    format!("{slug}-{:016x}", fnv1a64(key.as_bytes()))
}

fn fnv1a64(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in bytes {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

/// The library root for a project under the app's data directory.
pub fn library_root(data_dir: &Path, cwd: &str) -> PathBuf {
    data_dir.join("library").join(project_key(cwd))
}

/// Caller-supplied relative path -> normalized forward-slash form, or a typed
/// failure for empty/absolute/traversal/NUL/backslash inputs and reserved or
/// repo-metadata segments.
pub fn normalize_relative_path(raw: &str) -> Result<String, LibraryError> {
    if raw.is_empty() || raw.contains('\0') || raw.contains('\\') {
        return Err(LibraryError::invalid(format!(
            "Library path \"{raw}\" is not a valid relative path."
        )));
    }
    if raw.starts_with('/') || raw.starts_with('~') {
        return Err(LibraryError::invalid(format!(
            "Library path \"{raw}\" must be relative."
        )));
    }
    let mut parts: Vec<&str> = Vec::new();
    for segment in raw.split('/') {
        match segment {
            "" | "." => continue,
            ".." => {
                return Err(LibraryError::forbidden(format!(
                    "Library path \"{raw}\" escapes the library root."
                )));
            }
            name if is_git_dir_name(name) => {
                return Err(LibraryError::forbidden(
                    "Library paths cannot address repository metadata.",
                ));
            }
            name if is_reserved_name(name) => {
                return Err(LibraryError::forbidden(format!(
                    "Library path \"{raw}\" is reserved for VibeGrid."
                )));
            }
            name => parts.push(name),
        }
    }
    if parts.is_empty() {
        return Err(LibraryError::invalid(format!(
            "Library path \"{raw}\" is not a valid relative path."
        )));
    }
    Ok(parts.join("/"))
}

fn io_err(error: std::io::Error) -> LibraryError {
    LibraryError::invalid(error.to_string())
}

/// Git runner with the fixed Library author identity, literal pathspecs and no
/// terminal prompts. Mirrors `git.rs` but never touches the user's repo config.
fn git(root: &Path, args: &[&str]) -> Result<String, LibraryError> {
    let mut command = std::process::Command::new("git");
    command
        .current_dir(root)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_LITERAL_PATHSPECS", "1")
        .env("GIT_AUTHOR_NAME", "VibeGrid Library")
        .env("GIT_AUTHOR_EMAIL", "library@vibegrid.local")
        .env("GIT_COMMITTER_NAME", "VibeGrid Library")
        .env("GIT_COMMITTER_EMAIL", "library@vibegrid.local");
    crate::process::configure_child(&mut command);
    let out = command
        .output()
        .map_err(|e| LibraryError::invalid(format!("Could not run Git: {e}")))?;
    if !out.status.success() {
        return Err(LibraryError::invalid(
            String::from_utf8_lossy(&out.stderr).trim().to_owned(),
        ));
    }
    String::from_utf8(out.stdout).map_err(|e| LibraryError::invalid(e.to_string()))
}

fn head_sha(root: &Path) -> Result<String, LibraryError> {
    Ok(git(root, &["rev-parse", "HEAD"])?.trim().to_string())
}

/// Stage everything and commit, unless nothing changed (then keep HEAD).
fn commit_change(root: &Path, message: &str) -> Result<String, LibraryError> {
    git(root, &["add", "-A"])?;
    let staged = git(root, &["diff", "--cached", "--name-only"])?;
    if staged.trim().is_empty() {
        return head_sha(root);
    }
    git(
        root,
        &["-c", "commit.gpgsign=false", "commit", "-m", message],
    )?;
    head_sha(root)
}

/// Normalize a caller path and confirm it stays inside the library root, even
/// when an existing ancestor is a symlink. The returned path is the plain join;
/// containment is proven by canonicalizing the deepest existing ancestor.
fn resolve(root: &Path, relative: &str) -> Result<PathBuf, LibraryError> {
    let rel = normalize_relative_path(relative)?;
    let joined = root.join(&rel);
    let canon_root = root
        .canonicalize()
        .map_err(|_| LibraryError::not_found("The library root does not exist."))?;
    let escape = || LibraryError::forbidden("Library path escapes the library root.");
    let mut probe = joined.clone();
    while std::fs::symlink_metadata(&probe).is_err() {
        probe = probe.parent().map(Path::to_path_buf).ok_or_else(escape)?;
    }
    let canon = probe.canonicalize().map_err(|_| escape())?;
    if !canon.starts_with(&canon_root) {
        return Err(escape());
    }
    Ok(joined)
}

/// How long a losing initializer waits for the winner's marker file: the
/// native app can reach the same root from another process.
const INIT_WAIT_STEPS: u32 = 20;
const INIT_WAIT_STEP: Duration = Duration::from_millis(50);

/// Create the root and, on first use, seed and initialize the repo. Idempotent;
/// refuses a foreign git repo (no marker) or one owned by another project key.
/// Host commands arrive in parallel on the first open, so init is serialized
/// and a concurrent process's winning init is adopted instead of surfacing its
/// transient lock-file errors.
pub fn ensure_repo(root: &Path, key: &str) -> Result<(), LibraryError> {
    static INIT_LOCK: Mutex<()> = Mutex::new(());
    let _guard = INIT_LOCK
        .lock()
        .unwrap_or_else(|poison| poison.into_inner());
    std::fs::create_dir_all(root).map_err(io_err)?;
    if !root.join(".git").exists() {
        match init_repo(root, key) {
            Ok(()) => return Ok(()),
            Err(cause) => {
                // Another process may have won the same init mid-flight.
                return match wait_for_marker(root, key) {
                    Ok(()) => Ok(()),
                    Err(_) => Err(cause),
                };
            }
        }
    }
    wait_for_marker(root, key)
}

fn init_repo(root: &Path, key: &str) -> Result<(), LibraryError> {
    git(root, &["init"])?;
    git(root, &["symbolic-ref", "HEAD", "refs/heads/main"])?;
    std::fs::write(root.join(".gitignore"), GITIGNORE).map_err(io_err)?;
    std::fs::write(root.join(".gitattributes"), GITATTRIBUTES).map_err(io_err)?;
    let artifacts = root.join(ARTIFACTS_DIR);
    std::fs::create_dir_all(&artifacts).map_err(io_err)?;
    std::fs::write(artifacts.join(".gitkeep"), "").map_err(io_err)?;
    std::fs::write(root.join(MARKER_NAME), format!("{MARKER_HEADING}\n{key}\n")).map_err(io_err)?;
    commit_change(root, "Initialize library")?;
    Ok(())
}

/// Wait for the marker to name `key`. A missing or half-written marker means an
/// initializer is still between `git init` and the marker write; a marker for a
/// different key is a settled answer and fails immediately.
fn wait_for_marker(root: &Path, key: &str) -> Result<(), LibraryError> {
    for attempt in 0..=INIT_WAIT_STEPS {
        if attempt > 0 {
            std::thread::sleep(INIT_WAIT_STEP);
        }
        let Ok(marker) = std::fs::read_to_string(root.join(MARKER_NAME)) else {
            continue;
        };
        let mut lines = marker.lines();
        let heading = lines.next();
        let owner = lines.next();
        if heading != Some(MARKER_HEADING) || owner.is_none() {
            continue;
        }
        return if owner == Some(key) {
            Ok(())
        } else {
            Err(LibraryError::forbidden(
                "This library belongs to another project.",
            ))
        };
    }
    Err(LibraryError::forbidden(
        "This folder is a Git repository that VibeGrid does not own.",
    ))
}

fn modified_iso(meta: &std::fs::Metadata) -> String {
    meta.modified()
        .ok()
        .map(|t| chrono::DateTime::<chrono::Utc>::from(t).to_rfc3339())
        .unwrap_or_default()
}

fn sort_entries(entries: &mut [LibraryEntry]) {
    entries.sort_by(|a, b| match (a.kind, b.kind) {
        (LibraryKind::Directory, LibraryKind::File) => std::cmp::Ordering::Less,
        (LibraryKind::File, LibraryKind::Directory) => std::cmp::Ordering::Greater,
        _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
    });
}

/// List a directory's entries, directories first then by name. Skips repo
/// metadata, seed noise and symlinks.
pub fn list(root: &Path, relative: Option<&str>) -> Result<Vec<LibraryEntry>, LibraryError> {
    let prefix = relative.map(normalize_relative_path).transpose()?;
    let dir = match &prefix {
        Some(rel) => resolve(root, rel)?,
        None => root.to_path_buf(),
    };
    if !dir.is_dir() {
        return Err(LibraryError::not_found(
            "That library folder does not exist.",
        ));
    }
    let mut entries = Vec::new();
    for entry in std::fs::read_dir(&dir).map_err(io_err)? {
        let entry = entry.map_err(io_err)?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if is_git_dir_name(&name) || is_reserved_name(&name) {
            continue;
        }
        let meta = std::fs::symlink_metadata(entry.path()).map_err(io_err)?;
        if meta.file_type().is_symlink() {
            continue;
        }
        let kind = if meta.is_dir() {
            LibraryKind::Directory
        } else {
            LibraryKind::File
        };
        let relative_path = match &prefix {
            Some(rel) => format!("{rel}/{name}"),
            None => name.clone(),
        };
        entries.push(LibraryEntry {
            name,
            relative_path,
            kind,
            size_bytes: meta.len(),
            modified_at: modified_iso(&meta),
        });
    }
    sort_entries(&mut entries);
    Ok(entries)
}

/// Recursively search beyond the loaded directory cache. An empty query lists
/// the bounded tree. The walk is on-demand and keeps the same reserved-name,
/// repo-metadata and symlink exclusions as `list`; it never builds an index.
pub fn search(
    root: &Path,
    query: &str,
    cancel: Option<&AtomicBool>,
) -> Result<LibrarySearchResult, LibraryError> {
    if !root.is_dir() {
        return Err(LibraryError::not_found("The library root does not exist."));
    }
    let needle = query.trim().to_lowercase();
    let mut entries = Vec::new();
    let outcome: WalkOutcome = walk_bounded(
        root,
        WalkLimits {
            max_results: MAX_LIBRARY_SEARCH_RESULTS,
            max_dirs: MAX_WALK_DIRS,
        },
        cancel,
        |path, raw_name, relative, is_dir| {
            let name = raw_name.to_string_lossy();
            if is_git_dir_name(&name) || is_reserved_name(&name) {
                return WalkAction::Skip;
            }
            let Ok(meta) = std::fs::symlink_metadata(path) else {
                return WalkAction::Skip;
            };
            if meta.file_type().is_symlink() {
                return WalkAction::Skip;
            }
            let relative_path = path_to_relative(relative);
            let matches = needle.is_empty() || relative_path.to_lowercase().contains(&needle);
            if !matches && !is_dir {
                return WalkAction::Skip;
            }
            if matches {
                entries.push(LibraryEntry {
                    name: name.into_owned(),
                    relative_path,
                    kind: if meta.is_dir() {
                        LibraryKind::Directory
                    } else {
                        LibraryKind::File
                    },
                    size_bytes: meta.len(),
                    modified_at: modified_iso(&meta),
                });
            }
            if is_dir {
                if matches {
                    WalkAction::VisitAndDescend
                } else {
                    WalkAction::Descend
                }
            } else {
                WalkAction::Visit
            }
        },
    );
    if outcome.cancelled {
        entries.clear();
        return Ok(LibrarySearchResult {
            entries,
            truncated: false,
        });
    }
    sort_entries(&mut entries);
    Ok(LibrarySearchResult {
        entries,
        truncated: outcome.truncated,
    })
}

fn path_to_relative(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

/// Create a directory (and missing parents), keeping it tracked with `.gitkeep`,
/// then commit. Returns the new HEAD sha.
pub fn mkdir(root: &Path, relative: &str) -> Result<String, LibraryError> {
    let rel = normalize_relative_path(relative)?;
    let path = resolve(root, &rel)?;
    if std::fs::symlink_metadata(&path).is_ok() {
        return Err(LibraryError::conflict(
            "A file or folder already exists at that path.",
        ));
    }
    std::fs::create_dir_all(&path).map_err(io_err)?;
    std::fs::write(path.join(".gitkeep"), "").map_err(io_err)?;
    commit_change(root, &format!("Create folder {rel}"))
}

/// Rename an entry, refusing to clobber an existing destination, then commit.
pub fn rename(root: &Path, from: &str, to: &str) -> Result<String, LibraryError> {
    let from_rel = normalize_relative_path(from)?;
    let to_rel = normalize_relative_path(to)?;
    let src = resolve(root, &from_rel)?;
    let dst = resolve(root, &to_rel)?;
    if std::fs::symlink_metadata(&src).is_err() {
        return Err(LibraryError::not_found(
            "That library entry does not exist.",
        ));
    }
    if std::fs::symlink_metadata(&dst).is_ok() {
        return Err(LibraryError::conflict(
            "A file or folder already exists at the destination.",
        ));
    }
    if let Some(parent) = dst.parent() {
        std::fs::create_dir_all(parent).map_err(io_err)?;
    }
    std::fs::rename(&src, &dst).map_err(io_err)?;
    commit_change(root, &format!("Rename {from_rel} to {to_rel}"))
}

/// Delete an entry (a symlink is unlinked, never followed), then commit.
pub fn delete(root: &Path, relative: &str) -> Result<String, LibraryError> {
    let rel = normalize_relative_path(relative)?;
    let path = resolve(root, &rel)?;
    let meta = std::fs::symlink_metadata(&path)
        .map_err(|_| LibraryError::not_found("That library entry does not exist."))?;
    if meta.is_dir() && !meta.file_type().is_symlink() {
        std::fs::remove_dir_all(&path).map_err(io_err)?;
    } else {
        std::fs::remove_file(&path).map_err(io_err)?;
    }
    commit_change(root, &format!("Delete {rel}"))
}

/// Write a file's bytes (creating missing parents), then commit.
pub fn write(root: &Path, relative: &str, bytes: &[u8]) -> Result<String, LibraryError> {
    let rel = normalize_relative_path(relative)?;
    let path = resolve(root, &rel)?;
    if let Ok(meta) = std::fs::symlink_metadata(&path) {
        if meta.file_type().is_symlink() {
            return Err(LibraryError::forbidden(
                "Library cannot write through a symlink.",
            ));
        }
        if meta.is_dir() {
            return Err(LibraryError::conflict(
                "A folder already exists at that path.",
            ));
        }
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(io_err)?;
    }
    std::fs::write(&path, bytes).map_err(io_err)?;
    commit_change(root, &format!("Update {rel}"))
}

/// Read a file's bytes from the working tree.
pub fn read(root: &Path, relative: &str) -> Result<Vec<u8>, LibraryError> {
    let rel = normalize_relative_path(relative)?;
    let path = resolve(root, &rel)?;
    let meta = std::fs::symlink_metadata(&path)
        .map_err(|_| LibraryError::not_found("That library file does not exist."))?;
    if meta.file_type().is_symlink() {
        return Err(LibraryError::forbidden(
            "Library cannot read through a symlink.",
        ));
    }
    if !meta.is_file() {
        return Err(LibraryError::invalid("That library path is not a file."));
    }
    std::fs::read(&path).map_err(io_err)
}

/// Commit history, newest first. When `relative` is given, follows that path
/// across renames.
pub fn history(root: &Path, relative: Option<&str>) -> Result<Vec<LibraryCommit>, LibraryError> {
    let follow = relative.map(normalize_relative_path).transpose()?;
    let mut args: Vec<&str> = vec!["log", "--format=%H%x1f%an%x1f%aI%x1f%s"];
    if let Some(path) = &follow {
        args.push("--follow");
        args.push("--");
        args.push(path);
    }
    let out = git(root, &args)?;
    let mut commits = Vec::new();
    for line in out.lines() {
        let parts: Vec<&str> = line.split('\x1f').collect();
        if parts.len() < 4 {
            continue;
        }
        commits.push(LibraryCommit {
            sha: parts[0].to_string(),
            author: parts[1].to_string(),
            at: parts[2].to_string(),
            message: parts[3..].join("\x1f"),
        });
    }
    Ok(commits)
}

/// The name `rel` had at `sha`, following renames backward from HEAD.
fn historical_path(root: &Path, rel: &str, sha: &str) -> Result<String, LibraryError> {
    if git(root, &["cat-file", "-e", &format!("{sha}:{rel}")]).is_ok() {
        return Ok(rel.to_string());
    }
    let out = git(
        root,
        &[
            "log",
            "--follow",
            "--name-status",
            "--format=commit %H",
            "--",
            rel,
        ],
    )?;
    let mut current = rel.to_string();
    for line in out.lines() {
        if let Some(commit) = line.strip_prefix("commit ") {
            if commit.trim() == sha {
                if git(root, &["cat-file", "-e", &format!("{sha}:{current}")]).is_ok() {
                    return Ok(current);
                }
                break;
            }
            continue;
        }
        let fields: Vec<&str> = line.split('\t').collect();
        if fields.len() >= 3 && fields[0].starts_with('R') && fields[2] == current {
            current = fields[1].to_string();
        }
    }
    Err(LibraryError::not_found(
        "That entry did not exist at the selected commit.",
    ))
}

/// Restore an entry to its content at `sha` (a full 40-hex commit), resolving a
/// historical name across renames, then commit the restoration.
pub fn restore(root: &Path, relative: &str, sha: &str) -> Result<String, LibraryError> {
    let rel = normalize_relative_path(relative)?;
    resolve(root, &rel)?;
    let valid_sha = sha.len() == 40
        && sha
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
    if !valid_sha {
        return Err(LibraryError::invalid(
            "Restore needs a full 40-character commit sha.",
        ));
    }
    git(
        root,
        &["rev-parse", "--verify", &format!("{sha}^{{commit}}")],
    )?;
    let hist = historical_path(root, &rel, sha)?;
    git(root, &["checkout", sha, "--", &hist])?;
    if hist != rel {
        let src = root.join(&hist);
        let dst = resolve(root, &rel)?;
        if let Some(parent) = dst.parent() {
            std::fs::create_dir_all(parent).map_err(io_err)?;
        }
        std::fs::rename(&src, &dst).map_err(io_err)?;
    }
    commit_change(root, &format!("Restore {rel} from {}", &sha[..7]))
}

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct PushStatus {
    at: Option<String>,
    error: Option<String>,
    retry_at: Option<String>,
    failures: u32,
}

fn push_status_path(root: &Path) -> PathBuf {
    root.join(".git").join("vibegrid-push.json")
}

fn read_push_status(root: &Path) -> PushStatus {
    std::fs::read_to_string(push_status_path(root))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn write_push_status(root: &Path, push: &PushStatus) -> Result<(), LibraryError> {
    let text =
        serde_json::to_string(push).map_err(|error| LibraryError::invalid(error.to_string()))?;
    std::fs::write(push_status_path(root), text).map_err(io_err)
}

/// Remote URLs cross a trust boundary: the `ext::`/`fd::` git transports run
/// arbitrary commands, plain `http://` sends credentials in the clear, and a
/// leading dash would be parsed as a git flag. Only ordinary HTTPS, SSH, scp
/// style and local destinations are accepted.
pub fn validate_remote_url(raw: &str) -> Result<String, LibraryError> {
    let url = raw.trim();
    let reject = || {
        LibraryError::invalid(if url.is_empty() {
            "Enter a remote URL.".to_owned()
        } else {
            format!(
                "Remote \"{}\" is not supported. Use an HTTPS or SSH URL, or a local path.",
                redact_remote_url(url)
            )
        })
    };
    if url.is_empty() || url.starts_with('-') || url.contains("::") {
        return Err(reject());
    }
    if url.chars().any(|ch| ch.is_control() || ch == ' ') {
        return Err(reject());
    }
    let lower = url.to_ascii_lowercase();
    let supported = ["https://", "ssh://", "file://"];
    if supported.iter().any(|scheme| lower.starts_with(scheme)) {
        let host = url.split_once("://").map(|(_, rest)| rest).unwrap_or("");
        if host.is_empty() {
            return Err(reject());
        }
        return Ok(url.to_owned());
    }
    let scp_like = url.split_once(':').is_some_and(|(user_host, path)| {
        user_host.split_once('@').is_some_and(|(user, host)| {
            !user.is_empty() && !host.is_empty() && !user_host.contains('/')
        }) && !path.is_empty()
    });
    if scp_like {
        return Ok(url.to_owned());
    }
    #[cfg(unix)]
    if url.starts_with('/') {
        return Ok(url.to_owned());
    }
    Err(reject())
}

/// Strip credentials before a remote URL is shown or logged. An ssh username
/// is not a secret; a password, token or any credential on a web scheme is.
pub fn redact_remote_url(url: &str) -> String {
    let Some((scheme, rest)) = url.split_once("://") else {
        return url.to_owned();
    };
    let Some((userinfo, host_path)) = rest.split_once('@') else {
        return url.to_owned();
    };
    let scheme_lower = scheme.to_ascii_lowercase();
    let secret = userinfo.contains(':') || scheme_lower == "http" || scheme_lower == "https";
    if !secret {
        return url.to_owned();
    }
    match userinfo.split_once(':') {
        Some((user, _)) if !user.is_empty() => format!("{scheme}://{user}:***@{host_path}"),
        _ => format!("{scheme}://***@{host_path}"),
    }
}

/// Point the library's `origin` at `url` (adding or replacing it) and start a
/// fresh sync record. Returns the redacted URL.
pub fn set_remote(root: &Path, url: &str) -> Result<String, LibraryError> {
    let url = validate_remote_url(url)?;
    let remotes = git(root, &["remote"])?;
    if remotes.lines().any(|name| name.trim() == "origin") {
        git(root, &["remote", "set-url", "origin", &url])?;
    } else {
        git(root, &["remote", "add", "origin", &url])?;
    }
    // The previous failure belonged to a different destination.
    write_push_status(root, &PushStatus::default())?;
    Ok(redact_remote_url(&url))
}

/// 30s, 60s, 120s ... capped at 10 minutes.
fn backoff_for(failures: u32) -> chrono::Duration {
    let exponent = failures.clamp(1, 10) - 1;
    let seconds = 30u64.saturating_mul(1u64 << exponent).min(600);
    chrono::Duration::seconds(seconds as i64)
}

const PUSH_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(20);

fn run_with_timeout(
    mut command: std::process::Command,
    timeout: std::time::Duration,
) -> Result<std::process::Output, LibraryError> {
    use std::process::Stdio;
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // Own process group so a timeout kills any transport helper too.
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let child = command
        .spawn()
        .map_err(|error| LibraryError::invalid(format!("Could not run Git: {error}")))?;
    let pid = child.id();
    let (sender, receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = sender.send(child.wait_with_output());
    });
    match receiver.recv_timeout(timeout) {
        Ok(result) => result.map_err(io_err),
        Err(_) => {
            #[cfg(unix)]
            unsafe {
                libc::kill(-(pid as i32), libc::SIGKILL);
            }
            #[cfg(windows)]
            {
                let mut kill = std::process::Command::new("taskkill");
                kill.args(["/PID", &pid.to_string(), "/T", "/F"]);
                crate::process::configure_child(&mut kill);
                let _ = kill.status();
            }
            Err(LibraryError::invalid("The push timed out."))
        }
    }
}

fn push_to_origin(root: &Path) -> Result<(), LibraryError> {
    let mut command = std::process::Command::new("git");
    command
        .current_dir(root)
        .args(["push", "origin", "HEAD:refs/heads/main"])
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_LITERAL_PATHSPECS", "1");
    // SSH must fail fast instead of waiting on a key or host-key prompt.
    if std::env::var_os("GIT_SSH_COMMAND").is_none() {
        command.env(
            "GIT_SSH_COMMAND",
            "ssh -o BatchMode=yes -o ConnectTimeout=15",
        );
    }
    crate::process::configure_child(&mut command);
    let out = run_with_timeout(command, PUSH_TIMEOUT)?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_owned();
        return Err(LibraryError::invalid(if stderr.is_empty() {
            "The remote rejected the push.".to_owned()
        } else {
            stderr
        }));
    }
    Ok(())
}

/// Push `HEAD` to the origin's `main`, recording the result. A failure stores
/// the redacted error and schedules the next retry; calls inside that window
/// are refused so a broken remote cannot spin. Returns the pushed sha.
pub fn push(root: &Path) -> Result<String, LibraryError> {
    let remotes = git(root, &["remote"])?;
    if !remotes.lines().any(|name| name.trim() == "origin") {
        return Err(LibraryError::invalid("Add a remote before pushing."));
    }
    let now = chrono::Utc::now();
    let mut record = read_push_status(root);
    if let Some(retry_at) = record.retry_at.as_deref() {
        if chrono::DateTime::parse_from_rfc3339(retry_at).is_ok_and(|at| at > now) {
            return Err(LibraryError::conflict(format!(
                "Push is paused until {retry_at} after repeated failures."
            )));
        }
    }
    let raw_url = git(root, &["remote", "get-url", "origin"])
        .unwrap_or_default()
        .trim()
        .to_owned();
    match push_to_origin(root) {
        Ok(()) => {
            record.at = Some(now.to_rfc3339());
            record.error = None;
            record.retry_at = None;
            record.failures = 0;
            write_push_status(root, &record)?;
            head_sha(root)
        }
        Err(mut cause) => {
            record.failures = record.failures.saturating_add(1);
            record.retry_at = Some((now + backoff_for(record.failures)).to_rfc3339());
            if !raw_url.is_empty() {
                cause.message = cause
                    .message
                    .replace(&raw_url, &redact_remote_url(&raw_url));
            }
            record.error = Some(cause.message.clone());
            write_push_status(root, &record)?;
            Err(cause)
        }
    }
}

/// Remote/push status for the library root.
pub fn status(root: &Path) -> Result<LibraryStatus, LibraryError> {
    let remotes = git(root, &["remote"])?;
    let remote_configured = !remotes.trim().is_empty();
    let remote_url = if remote_configured {
        git(root, &["remote", "get-url", "origin"])
            .ok()
            .map(|url| redact_remote_url(url.trim()))
    } else {
        None
    };
    let push = read_push_status(root);
    Ok(LibraryStatus {
        root: root.to_string_lossy().into_owned(),
        remote_configured,
        remote_url,
        last_push_at: push.at,
        last_push_error: push.error,
        retry_at: push.retry_at,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicBool;

    #[test]
    fn normalize_accepts_plain_and_nested_paths_and_collapses_dots() {
        assert_eq!(normalize_relative_path("notes.md").unwrap(), "notes.md");
        assert_eq!(
            normalize_relative_path("Artifacts/brief.pdf").unwrap(),
            "Artifacts/brief.pdf"
        );
        assert_eq!(normalize_relative_path("./a/./b/").unwrap(), "a/b");
        assert_eq!(normalize_relative_path("a//b").unwrap(), "a/b");
    }

    #[test]
    fn normalize_rejects_empty_absolute_traversal_and_escapes() {
        for raw in [
            "", "/abs", "~/x", "../x", "a/../b", "a\\b", "a\0b", ".", "./",
        ] {
            assert!(normalize_relative_path(raw).is_err(), "accepted {raw:?}");
        }
        assert_eq!(
            normalize_relative_path("../x").unwrap_err().code,
            ErrorCode::Forbidden
        );
    }

    #[test]
    fn normalize_rejects_git_metadata_and_reserved_names_anywhere() {
        for raw in [
            ".git",
            "a/.git/config",
            ".GIT/config",
            ".gitignore",
            "a/.DS_Store",
            ".vibegrid-library",
            "sub/.gitkeep",
        ] {
            let err = normalize_relative_path(raw).unwrap_err();
            assert_eq!(err.code, ErrorCode::Forbidden, "accepted {raw:?}");
        }
    }

    #[test]
    fn project_key_is_stable_readable_and_unique() {
        let a = project_key("/Users/me/work/vibegrid");
        assert_eq!(a, project_key("/Users/me/work/vibegrid"));
        assert!(a.starts_with("vibegrid-"), "got {a}");
        assert_ne!(a, project_key("/Users/me/work/other"));
        assert_eq!(project_key("~"), "global");
        assert_eq!(project_key(""), "global");
    }

    #[test]
    fn library_root_lives_under_the_data_dir() {
        let root = library_root(Path::new("/data"), "/work/app");
        assert!(root.starts_with("/data/library"));
        assert_eq!(
            root.file_name().unwrap().to_string_lossy(),
            project_key("/work/app")
        );
    }

    fn seeded() -> (tempfile::TempDir, PathBuf) {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("library");
        ensure_repo(&root, "test-key").unwrap();
        (temp, root)
    }

    fn names(entries: &[LibraryEntry]) -> Vec<String> {
        entries.iter().map(|e| e.relative_path.clone()).collect()
    }

    #[test]
    fn ensure_repo_seeds_artifacts_marker_and_initial_commit() {
        let (_temp, root) = seeded();
        assert!(root.join(ARTIFACTS_DIR).is_dir());
        assert!(root.join(".gitignore").is_file());
        assert!(root.join(".gitattributes").is_file());
        let marker = std::fs::read_to_string(root.join(MARKER_NAME)).unwrap();
        assert_eq!(marker, format!("{MARKER_HEADING}\ntest-key\n"));
        let commits = history(&root, None).unwrap();
        assert_eq!(commits.len(), 1);
        assert_eq!(commits[0].message, "Initialize library");
        assert_eq!(commits[0].author, "VibeGrid Library");
        assert_eq!(commits[0].sha.len(), 40);
    }

    #[test]
    fn ensure_repo_is_idempotent() {
        let (_temp, root) = seeded();
        ensure_repo(&root, "test-key").unwrap();
        assert_eq!(history(&root, None).unwrap().len(), 1);
    }

    #[test]
    fn ensure_repo_refuses_a_foreign_repo() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("foreign");
        std::fs::create_dir(&root).unwrap();
        crate::git::git(&root, &["init"]).unwrap();
        let err = ensure_repo(&root, "test-key").unwrap_err();
        assert_eq!(err.code, ErrorCode::Forbidden);
    }

    #[test]
    fn ensure_repo_refuses_another_projects_library() {
        let (_temp, root) = seeded();
        let err = ensure_repo(&root, "other-key").unwrap_err();
        assert_eq!(err.code, ErrorCode::Forbidden);
    }

    #[test]
    fn concurrent_ensure_repo_calls_all_succeed_on_first_open() {
        // The web host fires library_list and library_status in parallel on the
        // first open, and both call ensure_repo; neither may lose the `git init`
        // race with a lock-file error.
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("library");
        let threads = 8;
        let barrier = std::sync::Arc::new(std::sync::Barrier::new(threads));
        let handles: Vec<_> = (0..threads)
            .map(|_| {
                let root = root.clone();
                let barrier = barrier.clone();
                std::thread::spawn(move || {
                    barrier.wait();
                    ensure_repo(&root, "test-key")
                })
            })
            .collect();
        for handle in handles {
            let result = handle.join().unwrap();
            assert!(
                result.is_ok(),
                "a concurrent ensure_repo failed: {:?}",
                result.err().map(|error| error.message)
            );
        }
        assert_eq!(
            history(&root, None).unwrap().len(),
            1,
            "the seed commit happened exactly once"
        );
    }

    #[test]
    fn list_returns_dirs_first_and_skips_noise() {
        let (_temp, root) = seeded();
        write(&root, "notes.md", b"hello").unwrap();
        mkdir(&root, "Docs").unwrap();
        let entries = list(&root, None).unwrap();
        assert_eq!(names(&entries), vec!["Artifacts", "Docs", "notes.md"]);
        assert_eq!(entries[0].kind, LibraryKind::Directory);
        assert_eq!(entries[2].kind, LibraryKind::File);
        assert_eq!(entries[2].size_bytes, 5);
        assert!(!entries[2].modified_at.is_empty());
    }

    #[test]
    fn list_skips_symlinks() {
        let (_temp, root) = seeded();
        write(&root, "real.md", b"x").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(root.join("real.md"), root.join("link.md")).unwrap();
        let entries = list(&root, None).unwrap();
        assert!(names(&entries).contains(&"real.md".to_string()));
        assert!(!names(&entries).contains(&"link.md".to_string()));
    }

    #[test]
    fn recursive_search_finds_unloaded_entries_and_preserves_library_filtering() {
        let (_temp, root) = seeded();
        std::fs::create_dir_all(root.join("Docs/Nested")).unwrap();
        std::fs::create_dir(root.join("Empty")).unwrap();
        std::fs::write(root.join("Docs/Nested/needle.md"), "needle").unwrap();
        std::fs::write(root.join("notes.md"), "notes").unwrap();
        std::fs::write(root.join("Empty/.gitkeep"), "").unwrap();
        for name in [
            ".gitkeep",
            ".DS_Store",
            "Thumbs.db",
            ".gitignore",
            ".gitattributes",
            ".vibegrid-library",
        ] {
            std::fs::write(root.join("Docs/Nested").join(name), "").unwrap();
        }
        // `.GIT` aliases `.git` on case-insensitive filesystems; only create a
        // separate metadata directory where the two names can coexist.
        if !root.join(".GIT").exists() {
            std::fs::create_dir(root.join(".GIT")).unwrap();
            std::fs::write(root.join(".GIT/needle.md"), "hidden").unwrap();
        }
        #[cfg(unix)]
        let outside = tempfile::tempdir().unwrap();
        #[cfg(unix)]
        {
            std::fs::write(outside.path().join("needle-outside.md"), "outside").unwrap();
            std::os::unix::fs::symlink(outside.path(), root.join("linked-dir")).unwrap();
            std::os::unix::fs::symlink(
                root.join("Docs/Nested/needle.md"),
                root.join("needle-link.md"),
            )
            .unwrap();
        }

        let all = search(&root, "", None).unwrap();
        assert_eq!(
            names(&all.entries),
            vec![
                "Artifacts",
                "Docs",
                "Empty",
                "Docs/Nested",
                "Docs/Nested/needle.md",
                "notes.md",
            ]
        );
        assert!(!all.truncated);
        let needle = all
            .entries
            .iter()
            .find(|entry| entry.relative_path == "Docs/Nested/needle.md")
            .unwrap();
        assert_eq!(needle.kind, LibraryKind::File);
        assert_eq!(needle.size_bytes, 6);
        assert!(!needle.modified_at.is_empty());

        let matched = search(&root, "NEEDLE", None).unwrap();
        assert_eq!(names(&matched.entries), vec!["Docs/Nested/needle.md"]);
        let nested = search(&root, "nested", None).unwrap();
        assert_eq!(
            names(&nested.entries),
            vec!["Docs/Nested", "Docs/Nested/needle.md"]
        );
    }

    #[test]
    fn recursive_search_is_bounded_and_cancellable() {
        let (_temp, root) = seeded();
        for index in 0..501 {
            std::fs::write(root.join(format!("match-{index:03}.md")), "x").unwrap();
        }

        let limited = search(&root, "match", None).unwrap();
        assert_eq!(limited.entries.len(), 500);
        assert!(limited.truncated);

        let cancel = AtomicBool::new(true);
        let cancelled = search(&root, "match", Some(&cancel)).unwrap();
        assert!(cancelled.entries.is_empty());
        assert!(!cancelled.truncated);
    }

    #[test]
    fn write_commits_and_history_records_it() {
        let (_temp, root) = seeded();
        let sha = write(&root, "notes.md", b"hello").unwrap();
        assert_eq!(sha.len(), 40);
        assert_eq!(read(&root, "notes.md").unwrap(), b"hello");
        let commits = history(&root, None).unwrap();
        assert_eq!(commits.len(), 2);
        assert!(
            commits[0].message.contains("notes.md"),
            "got {}",
            commits[0].message
        );
        assert_eq!(commits[0].sha, sha);
    }

    #[test]
    fn write_with_no_change_keeps_head() {
        let (_temp, root) = seeded();
        let first = write(&root, "notes.md", b"hello").unwrap();
        let second = write(&root, "notes.md", b"hello").unwrap();
        assert_eq!(first, second);
        assert_eq!(history(&root, None).unwrap().len(), 2);
    }

    #[test]
    fn mkdir_creates_a_tracked_folder() {
        let (_temp, root) = seeded();
        mkdir(&root, "Docs/sub").unwrap();
        assert!(root.join("Docs/sub/.gitkeep").is_file());
        assert!(names(&list(&root, None).unwrap()).contains(&"Docs".to_string()));
        assert!(names(&list(&root, Some("Docs")).unwrap()).contains(&"Docs/sub".to_string()));
    }

    #[test]
    fn rename_moves_and_commits() {
        let (_temp, root) = seeded();
        write(&root, "a.md", b"v1").unwrap();
        rename(&root, "a.md", "b.md").unwrap();
        assert!(!root.join("a.md").exists());
        assert_eq!(read(&root, "b.md").unwrap(), b"v1");
    }

    #[test]
    fn rename_refuses_to_clobber() {
        let (_temp, root) = seeded();
        write(&root, "a.md", b"v1").unwrap();
        write(&root, "b.md", b"v2").unwrap();
        let err = rename(&root, "a.md", "b.md").unwrap_err();
        assert_eq!(err.code, ErrorCode::Conflict);
        assert_eq!(read(&root, "b.md").unwrap(), b"v2");
    }

    #[test]
    fn delete_removes_and_commits() {
        let (_temp, root) = seeded();
        write(&root, "a.md", b"v1").unwrap();
        delete(&root, "a.md").unwrap();
        assert!(!root.join("a.md").exists());
        assert!(history(&root, None).unwrap()[0].message.contains("a.md"));
    }

    #[test]
    fn history_scoped_to_a_path_follows_renames() {
        let (_temp, root) = seeded();
        write(&root, "a.md", b"v1").unwrap();
        rename(&root, "a.md", "b.md").unwrap();
        write(&root, "b.md", b"v2").unwrap();
        let scoped = history(&root, Some("b.md")).unwrap();
        assert!(scoped.len() >= 2, "got {}", scoped.len());
        assert!(history(&root, None).unwrap().len() > scoped.len());
    }

    #[test]
    fn restore_brings_back_a_deleted_file() {
        let (_temp, root) = seeded();
        write(&root, "a.md", b"v1").unwrap();
        let sha = history(&root, None).unwrap()[0].sha.clone();
        delete(&root, "a.md").unwrap();
        assert!(!root.join("a.md").exists());
        restore(&root, "a.md", &sha).unwrap();
        assert_eq!(read(&root, "a.md").unwrap(), b"v1");
        let top = &history(&root, None).unwrap()[0];
        assert!(
            top.message.contains("Restore a.md from"),
            "got {}",
            top.message
        );
    }

    #[test]
    fn restore_resolves_a_pre_rename_name() {
        let (_temp, root) = seeded();
        write(&root, "a.md", b"v1").unwrap();
        let sha = history(&root, None).unwrap()[0].sha.clone();
        rename(&root, "a.md", "b.md").unwrap();
        write(&root, "b.md", b"v2").unwrap();
        restore(&root, "b.md", &sha).unwrap();
        assert_eq!(read(&root, "b.md").unwrap(), b"v1");
        assert!(!root.join("a.md").exists());
    }

    #[test]
    fn restore_rejects_invalid_or_unknown_sha() {
        let (_temp, root) = seeded();
        write(&root, "a.md", b"v1").unwrap();
        assert_eq!(
            restore(&root, "a.md", "not-a-sha").unwrap_err().code,
            ErrorCode::Invalid
        );
        let zeros = "0".repeat(40);
        assert!(restore(&root, "a.md", &zeros).is_err());
    }

    #[test]
    fn status_reports_local_when_no_remote() {
        let (_temp, root) = seeded();
        let st = status(&root).unwrap();
        assert!(!st.remote_configured);
        assert!(st.remote_url.is_none());
        assert!(st.last_push_at.is_none());
        assert!(st.last_push_error.is_none());
        assert!(st.retry_at.is_none());
        assert_eq!(st.root, root.to_string_lossy());
    }

    fn bare_remote_at(path: &Path) {
        let out = std::process::Command::new("git")
            .args(["init", "--bare"])
            .arg(path)
            .env("GIT_TERMINAL_PROMPT", "0")
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "git init --bare failed: {}",
            String::from_utf8_lossy(&out.stderr)
        );
    }

    fn bare_remote(temp: &tempfile::TempDir) -> PathBuf {
        let path = temp.path().join("remote.git");
        bare_remote_at(&path);
        path
    }

    fn remote_sha(remote: &Path) -> String {
        let out = std::process::Command::new("git")
            .arg("--git-dir")
            .arg(remote)
            .args(["rev-parse", "refs/heads/main"])
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "the remote has no main branch: {}",
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8(out.stdout).unwrap().trim().to_owned()
    }

    fn expire_backoff(root: &Path) {
        let path = root.join(".git").join("vibegrid-push.json");
        let mut push: PushStatus =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        push.retry_at = Some("2000-01-01T00:00:00Z".to_owned());
        std::fs::write(path, serde_json::to_string(&push).unwrap()).unwrap();
    }

    #[test]
    fn remote_urls_accept_https_ssh_scp_and_local_paths() {
        for url in [
            "https://github.com/me/library.git",
            "ssh://git@github.com/me/library.git",
            "git@github.com:me/library.git",
            "file:///tmp/library.git",
        ] {
            assert_eq!(validate_remote_url(url).unwrap(), url, "rejected {url}");
        }
        let local = tempfile::tempdir().unwrap();
        let path = local.path().to_string_lossy().into_owned();
        assert_eq!(
            validate_remote_url(&format!("  {path}  ")).unwrap(),
            path,
            "trims and accepts an absolute local path"
        );
    }

    #[test]
    fn remote_urls_reject_unsupported_transports_and_command_helpers() {
        for url in [
            "",
            "   ",
            "http://github.com/me/library.git",
            "git://github.com/me/library.git",
            "ext::sh -c touch% /tmp/pwn",
            "fd::3",
            "-oProxyCommand=evil",
            "https://github.com/me li brary.git",
            "https://github.com/me/library.git\nrm -rf /",
        ] {
            let err = validate_remote_url(url).unwrap_err();
            assert_eq!(err.code, ErrorCode::Invalid, "accepted {url:?}");
        }
    }

    #[test]
    fn remote_url_redaction_hides_credentials_only() {
        assert_eq!(
            redact_remote_url("https://user:tok@github.com/me/library.git"),
            "https://user:***@github.com/me/library.git"
        );
        assert_eq!(
            redact_remote_url("https://ghp_secret@github.com/me/library.git"),
            "https://***@github.com/me/library.git"
        );
        assert_eq!(
            redact_remote_url("ssh://git@github.com/me/library.git"),
            "ssh://git@github.com/me/library.git",
            "the ssh username is not a secret"
        );
        assert_eq!(
            redact_remote_url("git@github.com:me/library.git"),
            "git@github.com:me/library.git"
        );
        assert_eq!(redact_remote_url("/tmp/library.git"), "/tmp/library.git");
    }

    #[test]
    fn set_remote_configures_origin_and_status_redacts_it() {
        let (temp, root) = seeded();
        let bare = bare_remote(&temp);
        let url = format!("file://{}", bare.display());
        assert_eq!(set_remote(&root, &url).unwrap(), url);
        let st = status(&root).unwrap();
        assert!(st.remote_configured);
        assert_eq!(st.remote_url.as_deref(), Some(url.as_str()));

        let second = "https://user:tok@example.com/me/library.git";
        set_remote(&root, second).unwrap();
        let st = status(&root).unwrap();
        assert_eq!(
            st.remote_url.as_deref(),
            Some("https://user:***@example.com/me/library.git"),
            "status never exposes the token"
        );
        assert_eq!(
            git(&root, &["remote", "get-url", "origin"]).unwrap().trim(),
            second,
            "set-url replaces the single origin"
        );
        assert_eq!(git(&root, &["remote"]).unwrap().trim().lines().count(), 1);
    }

    #[test]
    fn set_remote_rejects_an_unsupported_url_without_touching_the_remote() {
        let (temp, root) = seeded();
        let bare = bare_remote(&temp);
        let url = format!("file://{}", bare.display());
        set_remote(&root, &url).unwrap();
        assert!(set_remote(&root, "ext::sh -c evil").is_err());
        assert!(set_remote(&root, "http://example.com/repo.git").is_err());
        assert_eq!(
            git(&root, &["remote", "get-url", "origin"]).unwrap().trim(),
            url
        );
    }

    #[test]
    fn push_refuses_without_a_remote() {
        let (_temp, root) = seeded();
        let err = push(&root).unwrap_err();
        assert_eq!(err.code, ErrorCode::Invalid);
        assert!(err.message.contains("remote"), "got {}", err.message);
    }

    #[test]
    fn push_sends_commits_to_the_remote_and_records_the_time() {
        let (temp, root) = seeded();
        let bare = bare_remote(&temp);
        set_remote(&root, &format!("file://{}", bare.display())).unwrap();
        write(&root, "notes.md", b"hello").unwrap();
        let pushed = push(&root).unwrap();
        assert_eq!(pushed, head_sha(&root).unwrap());
        assert_eq!(remote_sha(&bare), pushed, "the remote branch matches HEAD");
        let st = status(&root).unwrap();
        assert!(st.last_push_at.is_some());
        assert!(st.last_push_error.is_none());
        assert!(st.retry_at.is_none());
    }

    #[test]
    fn a_failed_push_records_the_error_and_blocks_immediate_retries() {
        let (temp, root) = seeded();
        let missing = temp.path().join("missing").join("remote.git");
        set_remote(&root, &format!("file://{}", missing.display())).unwrap();
        write(&root, "notes.md", b"hello").unwrap();
        let err = push(&root).unwrap_err();
        assert!(!err.message.is_empty());
        let st = status(&root).unwrap();
        assert!(st.last_push_error.is_some());
        assert!(st.last_push_at.is_none());
        let retry = st.retry_at.expect("a failure schedules a retry");
        let delay = chrono::DateTime::parse_from_rfc3339(&retry)
            .unwrap()
            .signed_duration_since(chrono::Utc::now());
        assert!(
            delay.num_seconds() > 20 && delay.num_seconds() <= 31,
            "got {}s",
            delay.num_seconds()
        );
        let again = push(&root).unwrap_err();
        assert!(again.message.contains("paused"), "got {}", again.message);
    }

    #[test]
    fn retry_backoff_starts_at_thirty_seconds_and_caps_at_ten_minutes() {
        let seconds: Vec<i64> = (1..=8).map(|n| backoff_for(n).num_seconds()).collect();
        assert_eq!(seconds, [30, 60, 120, 240, 480, 600, 600, 600]);
    }

    #[test]
    fn a_successful_push_clears_the_previous_failure() {
        let (temp, root) = seeded();
        let bare = temp.path().join("remote.git");
        set_remote(&root, &format!("file://{}", bare.display())).unwrap();
        write(&root, "notes.md", b"hello").unwrap();
        assert!(push(&root).is_err(), "the remote does not exist yet");
        expire_backoff(&root);
        bare_remote_at(&bare);
        assert!(
            push(&root).is_ok(),
            "the retry succeeds once the remote exists"
        );
        let st = status(&root).unwrap();
        assert!(st.last_push_error.is_none());
        assert!(st.retry_at.is_none());
        assert!(st.last_push_at.is_some());
    }

    #[cfg(unix)]
    #[test]
    fn a_hung_push_command_is_killed_at_the_timeout() {
        let mut command = std::process::Command::new("sh");
        command.args(["-c", "sleep 5"]);
        let started = std::time::Instant::now();
        let err = run_with_timeout(command, std::time::Duration::from_millis(150)).unwrap_err();
        assert!(
            started.elapsed() < std::time::Duration::from_secs(3),
            "the timeout returned late: {:?}",
            started.elapsed()
        );
        assert!(err.message.contains("timed out"), "got {}", err.message);
    }

    #[test]
    fn mutations_reject_reserved_and_traversal_paths() {
        let (_temp, root) = seeded();
        assert!(write(&root, "../escape", b"x").is_err());
        assert!(mkdir(&root, ".git").is_err());
        assert!(write(&root, ".gitignore", b"x").is_err());
        assert!(read(&root, "../escape").is_err());
        assert!(list(&root, Some("../")).is_err());
    }
}
