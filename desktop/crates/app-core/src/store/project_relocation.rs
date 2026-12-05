//! Point a project's chats at its folder's new path (#25).
use super::Store;
use rusqlite::params;

impl Store {
    /// Moves the chats whose working directory is exactly `old_root`.
    ///
    /// A chat that ran in a worktree keeps its own cwd and its binding. The
    /// folders on disk are never renamed, copied, or deleted; the caller
    /// validates that the new folder exists before calling this.
    pub fn relocate_project(&self, old_root: &str, new_root: &str) -> Result<usize, String> {
        if crate::files::path_key(old_root) == crate::files::path_key(new_root) {
            return Ok(0);
        }
        let sql = if self.shared.is_some() {
            "UPDATE sessions SET cwd=?2 WHERE cwd=?1"
        } else {
            "UPDATE native_sessions SET cwd=?2 WHERE cwd=?1"
        };
        self.conn
            .execute(sql, params![old_root, new_root])
            .map_err(|error| error.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::super::Store;

    #[test]
    fn relocation_moves_only_the_chats_that_ran_in_the_old_root() {
        let store = Store::open(std::path::Path::new(":memory:")).unwrap();
        let one = store.create("codex", "/tmp/old-root").unwrap();
        let two = store.create("claude", "/tmp/old-root").unwrap();
        let worktree = store.create("codex", "/tmp/wt/feature").unwrap();
        store
            .save_agent_settings(
                worktree.id,
                &crate::agent::Settings {
                    worktree_cwd: Some("/tmp/wt/feature".into()),
                    ..Default::default()
                },
            )
            .unwrap();

        assert_eq!(
            store
                .relocate_project("/tmp/old-root", "/tmp/new-root")
                .unwrap(),
            2
        );

        let sessions = store.sessions().unwrap();
        let cwd = |id: i64| {
            sessions
                .iter()
                .find(|session| session.id == id)
                .expect("the chat survives relocation")
                .cwd
                .as_str()
        };
        assert_eq!(cwd(one.id), "/tmp/new-root");
        assert_eq!(cwd(two.id), "/tmp/new-root");
        assert_eq!(cwd(worktree.id), "/tmp/wt/feature");
        assert_eq!(
            store
                .agent_settings(worktree.id)
                .unwrap()
                .unwrap()
                .worktree_cwd
                .as_deref(),
            Some("/tmp/wt/feature"),
            "a worktree binding is not the project root"
        );
        assert_eq!(
            store
                .relocate_project("/tmp/old-root", "/tmp/new-root")
                .unwrap(),
            0,
            "a second run finds no rows and is safe to repeat"
        );
    }

    #[test]
    fn relocating_to_the_same_folder_changes_nothing() {
        let store = Store::open(std::path::Path::new(":memory:")).unwrap();
        let session = store.create("codex", "/tmp/root").unwrap();

        assert_eq!(
            store.relocate_project("/tmp/root/", "/tmp/root").unwrap(),
            0
        );

        let sessions = store.sessions().unwrap();
        assert_eq!(
            sessions
                .iter()
                .find(|candidate| candidate.id == session.id)
                .unwrap()
                .cwd,
            "/tmp/root",
            "the stored spelling is left exactly as it was"
        );
    }

    #[test]
    fn desktop_schema_chats_move_too() {
        let store = Store::open_vibegrid(std::path::Path::new(":memory:")).unwrap();
        let session = store.create("codex", "/tmp/old-root").unwrap();

        assert_eq!(
            store
                .relocate_project("/tmp/old-root", "/tmp/new-root")
                .unwrap(),
            1
        );

        let sessions = store.sessions().unwrap();
        assert_eq!(
            sessions
                .iter()
                .find(|candidate| candidate.id == session.id)
                .unwrap()
                .cwd,
            "/tmp/new-root"
        );
    }
}
