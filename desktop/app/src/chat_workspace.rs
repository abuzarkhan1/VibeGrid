//! A projectless chat gets a folder of its own under the app's data directory
//! instead of running in the user's home. The agent then has somewhere private to
//! write, checkpoints stay out of any real repository, and nothing lands in `$HOME`.

use std::path::{Path, PathBuf};

/// The folder a chat runs in when it belongs to no project: `<data>/chats/<id>`.
/// The id is a session id, so anything that could climb out of the folder is
/// refused rather than sanitized into a surprise path.
fn workspace_dir(data_dir: &Path, session_id: &str) -> Result<PathBuf, String> {
    if session_id.is_empty()
        || session_id.len() > 128
        || !session_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        || session_id.starts_with('.')
    {
        return Err("A chat workspace needs a plain session id".into());
    }
    Ok(data_dir.join("chats").join(session_id))
}

/// Create the folder if it is not there yet.
pub fn chat_workspace(data_dir: &Path, session_id: &str) -> Result<PathBuf, String> {
    let dir = workspace_dir(data_dir, session_id)?;
    std::fs::create_dir_all(&dir).map_err(|error| format!("{}: {error}", dir.display()))?;
    Ok(dir)
}

/// Remove a deleted chat's own folder, so the data directory does not collect a
/// folder for every chat ever deleted. Only a path this module would create is
/// touched, and a folder that is already gone is not an error.
pub fn remove_chat_workspace(data_dir: &Path, session_id: &str) -> Result<bool, String> {
    let dir = workspace_dir(data_dir, session_id)?;
    if !dir.is_dir() {
        return Ok(false);
    }
    std::fs::remove_dir_all(&dir)
        .map(|()| true)
        .map_err(|error| format!("{}: {error}", dir.display()))
}

/// Whether this cwd means "no project", so the chat needs a workspace of its own.
pub fn needs_chat_workspace(cwd: &str) -> bool {
    let cwd = cwd.trim();
    cwd.is_empty() || cwd == "~"
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch() -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "vibegrid-chat-workspace-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|elapsed| elapsed.as_nanos())
                .unwrap_or_default()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_chat_workspace_is_created_under_the_data_directory() {
        let data = scratch();
        let dir = chat_workspace(&data, "session-1").unwrap();
        assert_eq!(dir, data.join("chats").join("session-1"));
        assert!(dir.is_dir());
        std::fs::remove_dir_all(&data).unwrap();
    }

    #[test]
    fn a_session_id_cannot_escape_the_chats_folder() {
        let data = scratch();
        for id in [
            "",
            "..",
            "../etc",
            "a/b",
            ".hidden",
            "with space",
            &"x".repeat(200),
        ] {
            assert!(chat_workspace(&data, id).is_err(), "{id:?} was accepted");
        }
        std::fs::remove_dir_all(&data).unwrap();
    }

    #[test]
    fn deleting_a_chat_takes_its_folder_with_it() {
        let data = scratch();
        let dir = chat_workspace(&data, "session-2").unwrap();
        std::fs::write(dir.join("notes.txt"), "work").unwrap();
        assert!(remove_chat_workspace(&data, "session-2").unwrap());
        assert!(!dir.exists());
        // A second delete has nothing to do and is not an error.
        assert!(!remove_chat_workspace(&data, "session-2").unwrap());
        // Nothing outside the chats folder is ever removed.
        assert!(remove_chat_workspace(&data, "../outside").is_err());
        std::fs::remove_dir_all(&data).unwrap();
    }

    #[test]
    fn only_a_missing_project_asks_for_a_workspace() {
        assert!(needs_chat_workspace(""));
        assert!(needs_chat_workspace("  "));
        assert!(needs_chat_workspace("~"));
        assert!(!needs_chat_workspace("/Users/me/app"));
        assert!(!needs_chat_workspace("~/.vibegrid/chats/session-1"));
    }
}
