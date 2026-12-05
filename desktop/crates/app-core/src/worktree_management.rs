//! Settings worktree guards; removal keeps the branch and commits.
use std::path::{Path, PathBuf};
use std::sync::Mutex;

static RESERVATIONS: Mutex<Vec<(PathBuf, bool)>> = Mutex::new(Vec::new());

pub struct Reservation {
    path: PathBuf,
    removing: bool,
}

fn reserve(path: &Path, removing: bool) -> Result<Reservation, String> {
    let path = path
        .canonicalize()
        .map_err(|e| format!("Cannot open working directory: {e}"))?;
    let mut held = RESERVATIONS.lock().unwrap_or_else(|e| e.into_inner());
    if held.iter().any(|(other, exclusive)| {
        (removing || *exclusive) && (path.starts_with(other) || other.starts_with(&path))
    }) {
        return Err("This worktree is in use or being removed. Close its terminals and provider processes first.".into());
    }
    held.push((path.clone(), removing));
    Ok(Reservation { path, removing })
}

pub fn reserve_use(path: &Path) -> Result<Reservation, String> {
    reserve(path, false)
}
pub(crate) fn reserve_removal(path: &Path) -> Result<Reservation, String> {
    reserve(path, true)
}

impl Drop for Reservation {
    fn drop(&mut self) {
        let mut held = RESERVATIONS.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(index) = held
            .iter()
            .position(|entry| entry == &(self.path.clone(), self.removing))
        {
            held.swap_remove(index);
        }
    }
}
pub fn default_root(main: &Path) -> PathBuf {
    main.with_file_name(format!(
        "{}-worktrees",
        main.file_name().unwrap_or_default().to_string_lossy()
    ))
}
/// Keep the 15 most recently archived managed worktrees per repository.
pub const ARCHIVED_WORKTREE_RETENTION_COUNT: usize = 15;

struct ManagedTree {
    path: String,
    branch: Option<String>,
    missing: bool,
    locked: bool,
    dirty: Option<bool>,
}

fn strictly_inside(root: &Path, path: &str) -> bool {
    let root = root.to_string_lossy();
    crate::files::is_equal_or_inside(path, &root)
        && crate::files::path_key(path) != crate::files::path_key(&root)
}

fn archived_retention_candidates(
    trees: &[ManagedTree],
    managed_root: &Path,
    owners: &[crate::store::WorktreeOwner],
) -> Vec<String> {
    let mut keepers = Vec::new();
    for tree in trees {
        if !strictly_inside(managed_root, &tree.path)
            || tree.missing
            || tree.locked
            || tree.branch.is_none()
            || tree.dirty != Some(false)
        {
            continue;
        }
        let owners_here = owners
            .iter()
            .filter(|owner| crate::files::is_equal_or_inside(&owner.path, &tree.path))
            .collect::<Vec<_>>();
        // Unowned working copies are valid user data, an active session still
        // works here, and an unknown archive time cannot be ordered safely.
        if owners_here.is_empty()
            || owners_here.iter().any(|owner| !owner.archived)
            || owners_here.iter().any(|owner| owner.archived_at == 0)
        {
            continue;
        }
        let archived_at = owners_here
            .iter()
            .map(|owner| owner.archived_at)
            .max()
            .unwrap_or(0);
        keepers.push((tree, archived_at));
    }
    keepers.sort_by(|(a, at), (b, bt)| bt.cmp(at).then_with(|| a.path.cmp(&b.path)));
    let mut overflow = keepers
        .into_iter()
        .skip(ARCHIVED_WORKTREE_RETENTION_COUNT)
        .collect::<Vec<_>>();
    overflow.sort_by(|(a, at), (b, bt)| at.cmp(bt).then_with(|| a.path.cmp(&b.path)));
    overflow
        .into_iter()
        .map(|(tree, _)| tree.path.clone())
        .collect()
}

/// Removes managed worktrees whose sessions have all been archived past the
/// retention count. Removal keeps the branch and its commits, and skips
/// active, dirty, locked, branchless, unowned or unfamiliar working copies.
/// `remove` revalidates ownership and handles metadata recovery and Git removal.
pub fn prune_archived(
    cwd: &Path,
    owners: &[crate::store::WorktreeOwner],
    mut remove: impl FnMut(&str, &str) -> Result<(), String>,
) -> Vec<String> {
    let Ok(snapshot) = crate::git::snapshot(cwd) else {
        return Vec::new();
    };
    let Some(main) = snapshot.worktrees.iter().find(|tree| tree.main) else {
        return Vec::new();
    };
    let managed_root = default_root(Path::new(&main.path));
    let mut trees = Vec::new();
    for tree in snapshot.worktrees.iter().filter(|tree| !tree.main) {
        if !strictly_inside(&managed_root, &tree.path) {
            continue;
        }
        let (locked, dirty, _) = status(Path::new(&main.path), tree);
        trees.push(ManagedTree {
            path: tree.path.clone(),
            branch: tree.branch.clone(),
            missing: tree.missing,
            locked,
            dirty,
        });
    }
    let mut removed = Vec::new();
    for path in archived_retention_candidates(&trees, &managed_root, owners) {
        if remove(&path, &main.path).is_ok() {
            removed.push(path);
        }
    }
    removed
}
pub fn status(cwd: &Path, tree: &crate::git::Worktree) -> (bool, Option<bool>, usize) {
    let locked = crate::git::git(cwd, &["worktree", "list", "--porcelain", "-z"])
        .ok()
        .is_some_and(|s| {
            s.split("\0\0").any(|block| {
                block.starts_with(&format!("worktree {}\0", tree.path))
                    && block
                        .split('\0')
                        .any(|v| v == "locked" || v.starts_with("locked "))
            })
        });
    let dirty = crate::git::git(
        Path::new(&tree.path),
        &[
            "status",
            "--porcelain",
            "--untracked-files=normal",
            "--ignored",
        ],
    )
    .ok()
    .map(|s| !s.is_empty());
    let unpushed = crate::git::git(
        Path::new(&tree.path),
        &["rev-list", "--count", "HEAD", "--not", "--remotes"],
    )
    .ok()
    .and_then(|s| s.trim().parse().ok())
    .unwrap_or(0);
    (locked, dirty, unpushed)
}
pub fn check(cwd: &Path, path: &Path) -> Result<crate::git::Worktree, String> {
    let canonical = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let key = crate::files::path_key(&canonical.to_string_lossy());
    let tree = crate::git::snapshot(cwd)?
        .worktrees
        .into_iter()
        .find(|t| {
            let canonical = Path::new(&t.path)
                .canonicalize()
                .unwrap_or_else(|_| PathBuf::from(&t.path));
            crate::files::path_key(&canonical.to_string_lossy()) == key
        })
        .ok_or("This path is not a registered worktree of this repository")?;
    if tree.main {
        return Err("The main working copy cannot be deleted".into());
    }
    if tree.branch.is_none() {
        return Err("Create a branch for this detached worktree before deleting it.".into());
    }
    if status(cwd, &tree).0 {
        return Err("This worktree is locked. Unlock it in Git before deleting it.".into());
    }
    Ok(tree)
}
pub fn remove(cwd: &Path, path: &Path) -> Result<(), String> {
    let tree = check(cwd, path)?;
    crate::provider::discard_worktree(Path::new(&tree.path));
    crate::git::git(cwd, &["worktree", "remove", "--force", "--", &tree.path]).map(|_| ())
}
/// Removes a worktree only when Git reports no local changes, so archiving a
/// session can never discard them. The branch and its commits are kept.
pub fn remove_clean(cwd: &Path, path: &Path) -> Result<(), String> {
    let tree = check(cwd, path)?;
    if status(cwd, &tree).1 != Some(false) {
        return Err("This worktree has uncommitted changes, so it was kept.".into());
    }
    crate::git::git(cwd, &["worktree", "remove", "--", &tree.path]).map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn repo() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let git = |args: &[&str]| crate::git::git(dir.path(), args).unwrap();
        git(&["init", "-b", "main"]);
        git(&["config", "user.email", "fixture@example.invalid"]);
        git(&["config", "user.name", "Fixture"]);
        std::fs::write(dir.path().join("file"), "before").unwrap();
        git(&["add", "file"]);
        git(&["commit", "-m", "Initial"]);
        dir
    }
    #[test]
    fn removal_guards_and_branch_retention() {
        let dir = repo();
        assert!(check(dir.path(), dir.path()).unwrap_err().contains("main"));
        let tree = crate::git::create_named_worktree(dir.path(), "settings-parity").unwrap();
        let path = Path::new(&tree.path);
        std::fs::write(path.join("untracked"), "discard in disposable test").unwrap();
        assert_eq!(status(dir.path(), &tree).1, Some(true));
        crate::git::git(dir.path(), &["worktree", "lock", "--", &tree.path]).unwrap();
        assert!(check(dir.path(), path).unwrap_err().contains("locked"));
        crate::git::git(dir.path(), &["worktree", "unlock", "--", &tree.path]).unwrap();
        remove(dir.path(), path).unwrap();
        assert!(!path.exists());
        assert!(crate::git::git(
            dir.path(),
            &["show-ref", "--verify", "refs/heads/settings-parity"]
        )
        .is_ok());
        let _ = std::fs::remove_dir(default_root(dir.path()));
    }
    #[test]
    fn clean_removal_never_discards_local_changes() {
        let dir = repo();
        let tree = crate::git::create_named_worktree(dir.path(), "archive-cleanup").unwrap();
        let path = Path::new(&tree.path);
        std::fs::write(path.join("untracked"), "keep me").unwrap();
        assert!(remove_clean(dir.path(), path).is_err());
        assert!(path.join("untracked").exists());
        std::fs::remove_file(path.join("untracked")).unwrap();
        remove_clean(dir.path(), path).unwrap();
        assert!(!path.exists());
        assert!(crate::git::git(
            dir.path(),
            &["show-ref", "--verify", "refs/heads/archive-cleanup"]
        )
        .is_ok());
        let _ = std::fs::remove_dir(default_root(dir.path()));
    }
    #[test]
    fn clean_removal_keeps_ignored_local_files() {
        let dir = repo();
        let tree = crate::git::create_named_worktree(dir.path(), "ignored-local").unwrap();
        let path = Path::new(&tree.path);
        std::fs::write(dir.path().join(".git/info/exclude"), ".env.local\n").unwrap();
        std::fs::write(path.join(".env.local"), "local fixture data").unwrap();
        assert!(remove_clean(dir.path(), path).is_err());
        assert_eq!(
            std::fs::read_to_string(path.join(".env.local")).unwrap(),
            "local fixture data"
        );
        assert_eq!(status(dir.path(), &tree).1, Some(true));
        remove(dir.path(), path).unwrap();
        let _ = std::fs::remove_dir(default_root(dir.path()));
    }

    #[test]
    fn detached_commits_cannot_be_orphaned() {
        let dir = repo();
        let path = dir.path().join("detached");
        crate::git::git(
            dir.path(),
            &[
                "worktree",
                "add",
                "--detach",
                path.to_str().unwrap(),
                "HEAD",
            ],
        )
        .unwrap();
        assert!(remove(dir.path(), &path).unwrap_err().contains("detached"));
        crate::git::git(
            dir.path(),
            &["worktree", "remove", "--force", path.to_str().unwrap()],
        )
        .unwrap();
    }

    use crate::store::WorktreeOwner;

    fn managed(path: &str) -> ManagedTree {
        ManagedTree {
            path: path.into(),
            branch: Some("feature".into()),
            missing: false,
            locked: false,
            dirty: Some(false),
        }
    }
    fn archived(path: &str, at: u64) -> WorktreeOwner {
        WorktreeOwner {
            path: path.into(),
            archived: true,
            archived_at: at,
        }
    }

    #[test]
    fn retention_removes_only_archived_worktrees_beyond_the_newest_fifteen() {
        let root = Path::new("/repos/app-worktrees");
        let trees = (1..=17u64)
            .map(|i| managed(&format!("/repos/app-worktrees/t{i}")))
            .collect::<Vec<_>>();
        let owners = (1..=17u64)
            .map(|i| archived(&format!("/repos/app-worktrees/t{i}"), i))
            .collect::<Vec<_>>();
        assert_eq!(
            archived_retention_candidates(&trees, root, &owners),
            ["/repos/app-worktrees/t1", "/repos/app-worktrees/t2"]
        );
    }

    #[test]
    fn retention_keeps_active_unowned_and_unsafe_worktrees() {
        let root = Path::new("/repos/app-worktrees");
        let guard = |name: &str| format!("/repos/app-worktrees/{name}");
        let mut trees = vec![
            managed(&guard("active")),
            {
                let mut tree = managed(&guard("dirty"));
                tree.dirty = Some(true);
                tree
            },
            {
                let mut tree = managed(&guard("locked"));
                tree.locked = true;
                tree
            },
            {
                let mut tree = managed(&guard("branchless"));
                tree.branch = None;
                tree
            },
            {
                let mut tree = managed(&guard("missing"));
                tree.missing = true;
                tree
            },
            managed(&guard("unowned")),
            managed(&guard("unknown-time")),
            managed("/elsewhere/nested"),
        ];
        let mut owners = vec![
            WorktreeOwner {
                path: guard("active"),
                archived: false,
                archived_at: 1,
            },
            archived(&guard("dirty"), 1),
            archived(&guard("locked"), 1),
            archived(&guard("branchless"), 1),
            archived(&guard("missing"), 1),
            archived(&guard("unknown-time"), 0),
            archived("/elsewhere/nested", 1),
        ];
        for i in 1..=18u64 {
            let path = guard(&format!("e{i}"));
            trees.push(managed(&path));
            owners.push(archived(&path, i));
        }
        assert_eq!(
            archived_retention_candidates(&trees, root, &owners),
            [guard("e1"), guard("e2"), guard("e3")]
        );
    }

    #[test]
    fn retention_counts_a_shared_worktree_once_and_keeps_it_while_an_owner_is_active() {
        let root = Path::new("/repos/app-worktrees");
        let shared = "/repos/app-worktrees/shared".to_string();
        let mut trees = vec![managed(&shared)];
        let mut owners = vec![archived(&shared, 5), archived(&shared, 500)];
        for i in 1..=15u64 {
            let path = format!("/repos/app-worktrees/e{i}");
            trees.push(managed(&path));
            owners.push(archived(&path, i));
        }
        assert_eq!(
            archived_retention_candidates(&trees, root, &owners),
            ["/repos/app-worktrees/e1"]
        );
        owners[0].archived = false;
        assert!(archived_retention_candidates(&trees, root, &owners).is_empty());
    }

    #[test]
    fn retention_prunes_the_oldest_archived_worktree_and_keeps_its_branch() {
        let dir = repo();
        let mut owners = Vec::new();
        let mut created = Vec::new();
        for index in 1..=16u64 {
            let tree = crate::git::create_named_worktree(dir.path(), &format!("retention/{index}"))
                .unwrap();
            owners.push(WorktreeOwner {
                path: tree.path.clone(),
                archived: true,
                archived_at: index,
            });
            created.push(tree);
        }
        let mut detached = Vec::new();
        let removed = prune_archived(dir.path(), &owners, |path, main| {
            remove_clean(Path::new(main), Path::new(path))?;
            detached.push((path.to_owned(), main.to_owned()));
            Ok(())
        });
        assert_eq!(removed, [created[0].path.clone()]);
        assert_eq!(detached.len(), 1);
        assert_eq!(
            crate::files::path_key(&detached[0].0),
            crate::files::path_key(&created[0].path)
        );
        assert_eq!(
            std::fs::canonicalize(&detached[0].1).unwrap(),
            std::fs::canonicalize(dir.path()).unwrap()
        );
        assert!(!Path::new(&created[0].path).exists());
        assert!(created[1..]
            .iter()
            .all(|tree| Path::new(&tree.path).exists()));
        assert!(crate::git::git(
            dir.path(),
            &["show-ref", "--verify", "refs/heads/retention/1"]
        )
        .is_ok());
        let _ = std::fs::remove_dir(default_root(dir.path()));
    }
}
