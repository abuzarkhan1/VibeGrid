//! The connector registry file: labels, URLs and status only. Tokens live in
//! the keyring (`tokens.rs`), never here. The file rides the vault's private
//! read/write path, so it is `0600` in a `0700` directory and replaced
//! atomically.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::browser_vault::files::{read_private, write_private};

use super::ConnectorStatus;

const FILE_NAME: &str = "connectors.json";
const MAX_STORE_BYTES: usize = 256 * 1024;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectorRecord {
    pub id: String,
    /// The catalog preset this came from; `None` for a custom URL.
    #[serde(default)]
    pub preset: Option<String>,
    pub label: String,
    pub url: String,
    pub status: ConnectorStatus,
    #[serde(default)]
    pub error_code: Option<String>,
    #[serde(default)]
    pub account_label: Option<String>,
    pub created_at_ms: u64,
    #[serde(default)]
    pub last_used_at_ms: Option<u64>,
}

pub struct ConnectorStore {
    directory: PathBuf,
}

impl ConnectorStore {
    pub fn new(directory: impl Into<PathBuf>) -> Self {
        Self {
            directory: directory.into(),
        }
    }

    pub fn path(&self) -> PathBuf {
        self.directory.join(FILE_NAME)
    }

    pub fn load(&self) -> Result<Vec<ConnectorRecord>, String> {
        let Some(bytes) = read_private(&self.path(), MAX_STORE_BYTES)? else {
            return Ok(Vec::new());
        };
        serde_json::from_slice(&bytes).map_err(|_| "The connector store is unreadable.".to_string())
    }

    pub fn save(&self, records: &[ConnectorRecord]) -> Result<(), String> {
        let bytes = serde_json::to_vec_pretty(records)
            .map_err(|_| "The connector store could not be encoded.".to_string())?;
        write_private(&self.directory, &self.path(), &bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(label: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "vibegrid-connectors-{label}-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    fn record(id: &str, status: ConnectorStatus) -> ConnectorRecord {
        ConnectorRecord {
            id: id.into(),
            preset: Some(id.into()),
            label: id.to_uppercase(),
            url: format!("https://mcp.{id}.example/mcp"),
            status,
            error_code: None,
            account_label: Some("acme".into()),
            created_at_ms: 1_700_000_000_000,
            last_used_at_ms: Some(1_700_000_100_000),
        }
    }

    #[test]
    fn a_missing_store_reads_as_empty() {
        let root = scratch("missing");
        let store = ConnectorStore::new(root.join("connectors"));
        assert_eq!(store.load().unwrap(), Vec::new());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn records_round_trip() {
        let root = scratch("roundtrip");
        let store = ConnectorStore::new(root.join("connectors"));
        let records = vec![
            record("supabase", ConnectorStatus::Connected),
            record("linear", ConnectorStatus::ReauthRequired),
        ];

        store.save(&records).unwrap();

        assert_eq!(store.load().unwrap(), records);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_corrupt_store_is_an_error() {
        let root = scratch("corrupt");
        let store = ConnectorStore::new(root.join("connectors"));
        std::fs::create_dir_all(store.path().parent().unwrap()).unwrap();
        std::fs::write(store.path(), b"{not json").unwrap();

        assert!(store.load().is_err());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn the_store_and_its_directory_are_owner_only() {
        use std::os::unix::fs::PermissionsExt;

        let root = scratch("modes");
        let store = ConnectorStore::new(root.join("connectors"));
        store
            .save(&[record("supabase", ConnectorStatus::Connected)])
            .unwrap();

        let file_mode = std::fs::metadata(store.path())
            .unwrap()
            .permissions()
            .mode()
            & 0o777;
        assert_eq!(file_mode, 0o600, "connectors.json must stay owner-only");
        let dir_mode = std::fs::metadata(store.path().parent().unwrap())
            .unwrap()
            .permissions()
            .mode()
            & 0o777;
        assert_eq!(
            dir_mode, 0o700,
            "the connector directory must stay owner-only"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn the_file_holds_no_token_shaped_key() {
        let root = scratch("shape");
        let store = ConnectorStore::new(root.join("connectors"));
        store
            .save(&[record("supabase", ConnectorStatus::Connected)])
            .unwrap();

        let text = std::fs::read_to_string(store.path()).unwrap();
        for needle in ["accessToken", "refreshToken", "clientSecret"] {
            assert!(!text.contains(needle), "connectors.json leaked {needle}");
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn the_store_path_sits_inside_its_directory() {
        let store = ConnectorStore::new(std::path::Path::new("/tmp/example"));
        assert_eq!(
            store.path(),
            std::path::Path::new("/tmp/example/connectors.json")
        );
    }
}
