use super::Ignore;
use crate::scm::{expand_home, git_cmd, path_to_js, shell::dirs_home};
use serde::{Deserialize, Serialize};
use std::{
    ffi::OsStr,
    io::Read,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
    time::Duration,
};
const MAX_PROJECT_FILES: usize = 20_000;
pub(crate) const MAX_WALK_DIRS: usize = 4_000;

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFile {
    pub name: String,
    pub path: String,
    pub relative: String,
}

pub fn list_project_files(cwd: &str) -> Result<Vec<ProjectFile>, String> {
    list_project_files_sync_cancellable(cwd, None)
}

pub fn list_project_files_sync_cancellable(
    cwd: &str,
    cancel: Option<&AtomicBool>,
) -> Result<Vec<ProjectFile>, String> {
    if cancel.is_some_and(|token| token.load(Ordering::Acquire)) {
        return Ok(Vec::new());
    }
    if super::remote::is_remote(Path::new(cwd)) {
        let files = super::remote::command("list_project_files", serde_json::json!({"cwd":cwd}))?;
        return Ok(
            if cancel.is_some_and(|token| token.load(Ordering::Acquire)) {
                Vec::new()
            } else {
                files
            },
        );
    }
    let root = expand_home(Path::new(cwd));
    if !root.is_dir() {
        return Err(format!("{}: Not a directory", root.display()));
    }
    if !is_indexable_root(&root) {
        return Ok(Vec::new());
    }
    if cancel.is_some_and(|token| token.load(Ordering::Acquire)) {
        return Ok(Vec::new());
    }
    match git_ls_files(&root, cancel) {
        GitLsFilesOutcome::Listed(files) => Ok(files),
        GitLsFilesOutcome::Cancelled => Ok(Vec::new()),
        GitLsFilesOutcome::FallbackToWalk => Ok(walk_project_files(&root, cancel)),
    }
}

enum GitLsFilesOutcome {
    Listed(Vec<ProjectFile>),
    FallbackToWalk,
    Cancelled,
}

const MAX_LS_FILES_BYTES: usize = 8 * 1024 * 1024;

fn git_ls_files(root: &Path, cancel: Option<&AtomicBool>) -> GitLsFilesOutcome {
    let Some((raw, truncated)) = git_output_capped(
        root,
        &["ls-files", "-co", "--exclude-standard", "-z"],
        MAX_LS_FILES_BYTES,
        cancel,
    ) else {
        return if cancel.is_some_and(|token| token.load(Ordering::Acquire)) {
            GitLsFilesOutcome::Cancelled
        } else {
            GitLsFilesOutcome::FallbackToWalk
        };
    };
    if truncated {
        return GitLsFilesOutcome::FallbackToWalk;
    }

    let mut files = Vec::new();
    for rel in raw.split(|b| *b == 0) {
        if cancel.is_some_and(|token| token.load(Ordering::Acquire)) {
            return GitLsFilesOutcome::Cancelled;
        }
        if rel.is_empty() {
            continue;
        }
        let relative = path_to_js(Path::new(String::from_utf8_lossy(rel).as_ref()));
        if relative.ends_with('/') || path_has_skipped_dir(&relative) {
            continue;
        }
        let path = root.join(&relative);
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name == ".DS_Store" {
            continue;
        }
        files.push(ProjectFile {
            name: name.to_string(),
            path: path_to_js(&path),
            relative,
        });
        if files.len() >= MAX_PROJECT_FILES {
            break;
        }
    }
    GitLsFilesOutcome::Listed(files)
}

pub(crate) fn git_output_capped(
    root: &Path,
    args: &[&str],
    max_bytes: usize,
    cancel: Option<&AtomicBool>,
) -> Option<(Vec<u8>, bool)> {
    let mut child = git_cmd()
        .arg("--no-pager")
        .arg("-C")
        .arg(root)
        .args(args)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let Some(mut stdout) = child.stdout.take() else {
        let _ = child.kill();
        let _ = child.wait();
        return None;
    };
    let (sender, receiver) = mpsc::sync_channel(8);
    let reader = thread::Builder::new()
        .name("git-output-reader".to_string())
        .spawn(move || {
            let mut chunk = vec![0u8; 8192];
            loop {
                match stdout.read(&mut chunk) {
                    Ok(0) => {
                        let _ = sender.send(Ok(Vec::new()));
                        break;
                    }
                    Ok(read) => {
                        if sender.send(Ok(chunk[..read].to_vec())).is_err() {
                            break;
                        }
                    }
                    Err(error) => {
                        let _ = sender.send(Err(error));
                        break;
                    }
                }
            }
        });
    let mut reader = match reader {
        Ok(reader) => Some(reader),
        Err(_) => {
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
    };
    let stop = |child: &mut std::process::Child, reader: &mut Option<thread::JoinHandle<()>>| {
        let _ = child.kill();
        let _ = child.wait();
        // EXTERNAL(POSIX): A killed git process can leave a shell descendant holding the stdout
        // pipe open, so joining the reader thread after cancellation can block indefinitely.
        reader.take();
    };

    let mut buf = Vec::new();
    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    loop {
        if std::time::Instant::now() >= deadline {
            stop(&mut child, &mut reader);
            return None;
        }
        if cancel.is_some_and(|token| token.load(Ordering::Acquire)) {
            stop(&mut child, &mut reader);
            return None;
        }
        match receiver.recv_timeout(Duration::from_millis(100)) {
            Ok(Ok(chunk)) if chunk.is_empty() => break,
            Ok(Ok(chunk)) => {
                let remaining = max_bytes.saturating_sub(buf.len());
                if chunk.len() > remaining {
                    buf.extend_from_slice(&chunk[..remaining]);
                    stop(&mut child, &mut reader);
                    return Some((buf, true));
                }
                buf.extend_from_slice(&chunk);
            }
            Ok(Err(_)) => {
                stop(&mut child, &mut reader);
                return None;
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                if cancel.is_some_and(|token| token.load(Ordering::Acquire)) {
                    stop(&mut child, &mut reader);
                    return None;
                }
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                stop(&mut child, &mut reader);
                return None;
            }
        }
    }
    let _ = reader.take().map(thread::JoinHandle::join);
    let status = child.wait().ok()?;
    if git_status_ok(&status, args) {
        Some((buf, false))
    } else {
        None
    }
}

fn git_status_ok(status: &std::process::ExitStatus, args: &[&str]) -> bool {
    status.success()
        || (status.code() == Some(1) && matches!(args.first().copied(), Some("diff" | "grep")))
}

pub(crate) struct WalkLimits {
    pub max_results: usize,
    pub max_dirs: usize,
}

pub(crate) enum WalkAction {
    Skip,
    Descend,
    Visit,
    VisitAndDescend,
}

pub(crate) struct WalkOutcome {
    pub truncated: bool,
    pub cancelled: bool,
}

pub(crate) fn walk_bounded<F>(
    root: &Path,
    limits: WalkLimits,
    cancel: Option<&AtomicBool>,
    mut visit: F,
) -> WalkOutcome
where
    F: FnMut(&Path, &OsStr, &Path, bool) -> WalkAction,
{
    let stopped = || cancel.is_some_and(|token| token.load(Ordering::Acquire));
    if stopped() {
        return WalkOutcome {
            truncated: false,
            cancelled: true,
        };
    }
    if limits.max_results == 0 || limits.max_dirs == 0 {
        return WalkOutcome {
            truncated: true,
            cancelled: false,
        };
    }

    let mut dirs = vec![root.to_path_buf()];
    let mut visited_dirs = 0usize;
    let mut results = 0usize;
    while let Some(dir) = dirs.pop() {
        if stopped() {
            return WalkOutcome {
                truncated: false,
                cancelled: true,
            };
        }
        if visited_dirs >= limits.max_dirs {
            return WalkOutcome {
                truncated: true,
                cancelled: false,
            };
        }
        visited_dirs += 1;
        let Ok(reader) = std::fs::read_dir(&dir) else {
            continue;
        };
        for ent in reader {
            if stopped() {
                return WalkOutcome {
                    truncated: false,
                    cancelled: true,
                };
            }
            let Ok(ent) = ent else { continue };
            let path = ent.path();
            let is_dir = match ent.file_type() {
                Ok(kind) if kind.is_symlink() => continue,
                Ok(kind) => kind.is_dir(),
                Err(_) => match std::fs::symlink_metadata(&path) {
                    Ok(meta) if meta.file_type().is_symlink() => continue,
                    Ok(meta) => meta.is_dir(),
                    Err(_) => continue,
                },
            };
            let Ok(relative) = path.strip_prefix(root) else {
                continue;
            };
            match visit(&path, &ent.file_name(), relative, is_dir) {
                WalkAction::Skip => {}
                WalkAction::Descend => {
                    if is_dir {
                        dirs.push(path);
                    }
                }
                WalkAction::Visit => {
                    results += 1;
                    if results >= limits.max_results {
                        return WalkOutcome {
                            truncated: true,
                            cancelled: false,
                        };
                    }
                }
                WalkAction::VisitAndDescend => {
                    results += 1;
                    if is_dir {
                        dirs.push(path);
                    }
                    if results >= limits.max_results {
                        return WalkOutcome {
                            truncated: true,
                            cancelled: false,
                        };
                    }
                }
            }
        }
    }
    if stopped() {
        WalkOutcome {
            truncated: false,
            cancelled: true,
        }
    } else {
        WalkOutcome {
            truncated: false,
            cancelled: false,
        }
    }
}

fn walk_project_files(root: &Path, cancel: Option<&AtomicBool>) -> Vec<ProjectFile> {
    let ignore = Ignore::load(root);
    let mut files = Vec::new();
    let outcome = walk_bounded(
        root,
        WalkLimits {
            max_results: MAX_PROJECT_FILES,
            max_dirs: MAX_WALK_DIRS,
        },
        cancel,
        |path, name, relative, is_dir| {
            let Some(name) = name.to_str() else {
                return WalkAction::Skip;
            };
            if name == ".DS_Store" {
                return WalkAction::Skip;
            }
            if is_dir {
                if skip_walk_dir_name(name) || ignore.matches(name) || is_private_dir(path) {
                    return WalkAction::Skip;
                }
                return WalkAction::Descend;
            }
            if ignore.matches(name) {
                return WalkAction::Skip;
            }
            files.push(ProjectFile {
                name: name.to_string(),
                path: path_to_js(path),
                relative: path_to_js(relative),
            });
            WalkAction::Visit
        },
    );
    if outcome.cancelled {
        files.clear();
    }
    files
}

fn skip_walk_dir_name(name: &str) -> bool {
    matches!(
        name,
        ".git"
            | "node_modules"
            | "target"
            | "dist"
            | "build"
            | "out"
            | ".next"
            | ".nuxt"
            | ".output"
            | ".cache"
            | ".turbo"
            | ".parcel-cache"
            | ".vercel"
            | ".svelte-kit"
            | "coverage"
            | "__pycache__"
            | ".venv"
            | "venv"
            | ".tox"
            | ".mypy_cache"
            | ".pytest_cache"
            | ".gradle"
            | ".idea"
            | "Pods"
            | "vendor"
            | "bower_components"
            | ".yarn"
            | ".pnpm-store"
    )
}

fn path_has_skipped_dir(relative: &str) -> bool {
    relative
        .split(std::path::is_separator)
        .any(skip_walk_dir_name)
}

// EXTERNAL(macOS): macOS triggers a per-folder TCC consent dialog on launch when reading
// another app's container, so app bundles and container directories must be excluded from
// walks.
fn is_private_dir(path: &Path) -> bool {
    if path.extension().is_some_and(|ext| ext == "app") {
        return true;
    }
    if !cfg!(target_os = "macos") {
        return false;
    }
    let guarded = [
        dirs_home().map(|home| PathBuf::from(home).join("Library")),
        dirs_home().map(|home| PathBuf::from(home).join(".Trash")),
        Some(PathBuf::from("/Library")),
        Some(PathBuf::from("/System")),
    ];
    guarded
        .iter()
        .flatten()
        .any(|guarded| path == guarded.as_path())
}

pub(crate) fn is_indexable_root(root: &Path) -> bool {
    if is_private_dir(root) {
        return false;
    }
    if root.parent().is_none() {
        return false;
    }
    let too_broad = [
        dirs_home().map(PathBuf::from),
        Some(PathBuf::from("/Users")),
        Some(PathBuf::from("/Applications")),
        Some(PathBuf::from("/Volumes")),
        Some(PathBuf::from("/home")),
    ];
    !too_broad
        .iter()
        .flatten()
        .any(|broad| root == broad.as_path())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounded_walk_reports_result_and_directory_caps() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        std::fs::create_dir(root.join("a")).unwrap();
        std::fs::create_dir(root.join("b")).unwrap();
        std::fs::write(root.join("a/one.txt"), "1").unwrap();
        std::fs::write(root.join("b/two.txt"), "2").unwrap();

        let mut results = 0;
        let result = walk_bounded(
            root,
            WalkLimits {
                max_results: 2,
                max_dirs: 10,
            },
            None,
            |_path, _name, _relative, is_dir| {
                if is_dir {
                    WalkAction::Descend
                } else {
                    results += 1;
                    WalkAction::Visit
                }
            },
        );
        assert_eq!(results, 2);
        assert!(result.truncated);
        assert!(!result.cancelled);

        let result = walk_bounded(
            root,
            WalkLimits {
                max_results: 10,
                max_dirs: 1,
            },
            None,
            |_path, _name, _relative, is_dir| {
                if is_dir {
                    WalkAction::Descend
                } else {
                    WalkAction::Visit
                }
            },
        );
        assert!(result.truncated);
        assert!(!result.cancelled);
    }

    #[test]
    fn bounded_walk_checks_cancellation_between_entries() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        std::fs::write(root.join("one.txt"), "1").unwrap();
        std::fs::write(root.join("two.txt"), "2").unwrap();
        let cancel = AtomicBool::new(false);
        let mut visited = 0;

        let result = walk_bounded(
            root,
            WalkLimits {
                max_results: 10,
                max_dirs: 10,
            },
            Some(&cancel),
            |_path, _name, _relative, _is_dir| {
                visited += 1;
                cancel.store(true, Ordering::Release);
                WalkAction::Visit
            },
        );

        assert_eq!(visited, 1);
        assert!(result.cancelled);
        assert!(!result.truncated);
    }

    #[test]
    fn indexes_untracked_files_respects_ignores_and_cancels() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        assert!(git_cmd()
            .arg("init")
            .arg("-q")
            .arg(root)
            .status()
            .unwrap()
            .success());
        std::fs::write(root.join(".gitignore"), "ignored.txt\n").unwrap();
        std::fs::write(root.join("visible.txt"), "context").unwrap();
        std::fs::write(root.join("ignored.txt"), "ignore").unwrap();
        let files = list_project_files(root.to_str().unwrap()).unwrap();
        assert!(files.iter().any(|file| file.relative == "visible.txt"));
        assert!(!files.iter().any(|file| file.relative == "ignored.txt"));
        let cancel = AtomicBool::new(true);
        assert!(
            list_project_files_sync_cancellable(root.to_str().unwrap(), Some(&cancel))
                .unwrap()
                .is_empty()
        );
    }
}
