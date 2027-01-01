use std::path::Path;

use super::auth::sha256_hex;
use super::protocol::{Failure, SAVE_TEXT};
use super::resources::{handle, parts, read_bytes};

pub fn save(root: &Path, relative: &str, revision: &str, text: &str) -> Result<String, Failure> {
    if text.len() > SAVE_TEXT {
        return Err(Failure::TOO_LARGE);
    }
    let parts = parts(relative)?;
    let current = read_bytes(root, relative, SAVE_TEXT as u64 + 1)?;
    if current.len() > SAVE_TEXT {
        return Err(Failure::new(409, "truncated_file"));
    }
    if current.contains(&0) || std::str::from_utf8(&current).is_err() {
        return Err(Failure::new(409, "not_text"));
    }
    if sha256_hex(&current) != revision {
        return Err(Failure::STALE);
    }
    handle::replace(root, &parts, text.as_bytes(), |bytes| {
        sha256_hex(bytes) == revision
    })?;
    Ok(sha256_hex(text.as_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(bytes: &[u8]) -> (tempfile::TempDir, std::path::PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        std::fs::write(root.join("a.txt"), bytes).unwrap();
        (dir, root)
    }

    #[test]
    fn a_matching_revision_is_replaced_without_leftovers() {
        let (_dir, root) = fixture(b"one\r\n");
        let next = save(&root, "a.txt", &sha256_hex(b"one\r\n"), "two\r\n").unwrap();
        assert_eq!(std::fs::read(root.join("a.txt")).unwrap(), b"two\r\n");
        assert_eq!(next, sha256_hex(b"two\r\n"));
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 1);
    }

    #[test]
    fn every_refusal_leaves_the_original_bytes() {
        for (bytes, revision, code) in [
            (b"one".to_vec(), sha256_hex(b"old"), "stale_revision"),
            (vec![0, 1], sha256_hex(&[0, 1]), "not_text"),
            (vec![0xff, 0xfe], sha256_hex(&[0xff, 0xfe]), "not_text"),
            (vec![b'x'; SAVE_TEXT + 1], String::new(), "truncated_file"),
        ] {
            let (_dir, root) = fixture(&bytes);
            assert_eq!(
                save(&root, "a.txt", &revision, "new").unwrap_err().code,
                code
            );
            assert_eq!(std::fs::read(root.join("a.txt")).unwrap(), bytes);
            assert_eq!(std::fs::read_dir(&root).unwrap().count(), 1);
        }
    }

    #[test]
    fn a_deleted_file_is_not_recreated() {
        let (_dir, root) = fixture(b"one");
        std::fs::remove_file(root.join("a.txt")).unwrap();
        assert_eq!(
            save(&root, "a.txt", &sha256_hex(b"one"), "two").unwrap_err(),
            Failure::MISSING
        );
        assert!(!root.join("a.txt").exists());
    }

    #[cfg(unix)]
    #[test]
    fn a_file_swapped_for_a_symlink_is_not_written_through() {
        let outside = tempfile::tempdir().unwrap();
        let target = outside.path().join("victim");
        std::fs::write(&target, "one").unwrap();
        let (_dir, root) = fixture(b"one");
        std::fs::remove_file(root.join("a.txt")).unwrap();
        std::os::unix::fs::symlink(&target, root.join("a.txt")).unwrap();
        assert!(save(&root, "a.txt", &sha256_hex(b"one"), "two").is_err());
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "one");
    }

    #[cfg(unix)]
    #[test]
    fn a_change_made_while_saving_wins() {
        let (_dir, root) = fixture(b"one");
        let path = root.join("a.txt");
        let result = handle::replace(&root, &["a.txt".into()], b"two", |bytes| {
            assert_eq!(bytes, b"one");
            false
        });
        assert_eq!(result.unwrap_err(), Failure::STALE);
        assert_eq!(std::fs::read_to_string(path).unwrap(), "one");
    }
}
