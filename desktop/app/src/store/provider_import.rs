//! Apply a discovered provider conversation into the store as a resumable session.
//! The same path serves the native store and the shared desktop store, so both the
//! GPUI app and any native fixture import identically. Dedupe is `provider + id`.
use super::Store;
use crate::provider_import::ImportSession;
use crate::store::Session;
use crate::transcript::Transcript;
use rusqlite::params;
use serde_json::json;

/// Whether an import created a new conversation or found an earlier copy.
#[derive(Clone, Debug)]
pub enum ImportOutcome {
    Imported(Session),
    AlreadyImported(Session),
}

impl ImportOutcome {
    pub fn session(&self) -> &Session {
        match self {
            ImportOutcome::Imported(session) | ImportOutcome::AlreadyImported(session) => session,
        }
    }
}

impl Store {
    /// Import a provider conversation once. The provider id is preserved so the
    /// session resumes the provider's own transcript; original row timestamps and
    /// the source recency are kept rather than replaced with the import time.
    pub fn import_provider_session(
        &mut self,
        session: &ImportSession,
        transcript: &Transcript,
    ) -> Result<ImportOutcome, String> {
        let key = format!(
            "provider-import:{}:{}",
            session.provider, session.provider_id
        );
        if let Some(existing) = self.setting(&key)? {
            if let Ok(id) = existing.parse::<i64>() {
                if let Some(found) = self.sessions()?.into_iter().find(|s| s.id == id) {
                    return Ok(ImportOutcome::AlreadyImported(found));
                }
            }
        }
        let id = self.create(&session.provider, &session.cwd)?.id;
        self.title(id, &session.title)?;
        self.provider_id(id, &session.provider_id)?;
        self.write_rows(id, 0, &transcript.rows)?;
        self.set_archived(id, session.archived)?;
        // write_rows stamps the import time; restore the source recency when known
        // so imported conversations sort by their actual history, not today.
        if session.updated_at > 0 {
            self.set_import_updated_at(id, session.updated_at)?;
        }
        self.save_setting(&key, &id.to_string())?;
        let saved = self
            .sessions()?
            .into_iter()
            .find(|s| s.id == id)
            .ok_or("Imported session could not be read back")?;
        Ok(ImportOutcome::Imported(saved))
    }

    fn set_import_updated_at(&self, id: i64, ms: u64) -> Result<(), String> {
        let ms = ms.min(i64::MAX as u64) as i64;
        if self.shared.is_some() {
            return self.shared_patch(id, &[("updated_at", json!(ms))]);
        }
        self.conn
            .execute(
                "UPDATE native_sessions SET updated_at=?2 WHERE id=?1",
                params![id, ms],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    fn sample(provider: &str, id: &str) -> ImportSession {
        ImportSession {
            provider: provider.into(),
            provider_id: id.into(),
            title: "Saved conversation".into(),
            cwd: "/Users/me/app".into(),
            created_at: 100,
            updated_at: 200,
            archived: false,
        }
    }

    fn history() -> Transcript {
        let mut transcript = Transcript::default();
        transcript.begin("user");
        transcript.append("Build the app");
        transcript.rows[0].sent_at = Some(100);
        transcript.begin("assistant");
        transcript.append("Done");
        transcript.rows[1].sent_at = Some(150);
        transcript
    }

    #[test]
    fn import_creates_a_resumable_native_session() {
        let mut store = Store::open(Path::new(":memory:")).unwrap();
        let outcome = store
            .import_provider_session(&sample("claude", "thread-1"), &history())
            .unwrap();
        let ImportOutcome::Imported(session) = outcome else {
            panic!("expected a fresh import");
        };
        assert_eq!(session.provider, "claude");
        assert_eq!(session.provider_id.as_deref(), Some("thread-1"));
        assert_eq!(session.title, "Saved conversation");
        assert_eq!(session.cwd, "/Users/me/app");
        assert!(session.has_messages);
        assert!(!session.archived);
        assert_eq!(session.updated_at, 200);
        let loaded = store.load(session.id).unwrap();
        assert_eq!(loaded.rows.len(), 2);
        assert_eq!(loaded.rows[0].text, "Build the app");
        assert_eq!(loaded.rows[0].sent_at, Some(100));
        assert_eq!(loaded.rows[1].sent_at, Some(150));
    }

    #[test]
    fn second_import_returns_already_imported_without_duplicating() {
        let mut store = Store::open(Path::new(":memory:")).unwrap();
        let first = store
            .import_provider_session(&sample("codex", "thread-1"), &history())
            .unwrap();
        let id = first.session().id;
        let again = store
            .import_provider_session(&sample("codex", "thread-1"), &history())
            .unwrap();
        let ImportOutcome::AlreadyImported(session) = again else {
            panic!("expected the earlier copy");
        };
        assert_eq!(session.id, id);
        assert_eq!(store.sessions().unwrap().len(), 1);
    }

    #[test]
    fn import_preserves_archived_flag() {
        let mut store = Store::open(Path::new(":memory:")).unwrap();
        let mut source = sample("claude", "archived");
        source.archived = true;
        let outcome = store.import_provider_session(&source, &history()).unwrap();
        assert!(outcome.session().archived);
    }

    #[test]
    fn import_dedupes_per_provider_and_id() {
        let mut store = Store::open(Path::new(":memory:")).unwrap();
        store
            .import_provider_session(&sample("claude", "same"), &history())
            .unwrap();
        store
            .import_provider_session(&sample("codex", "same"), &history())
            .unwrap();
        store
            .import_provider_session(&sample("claude", "other"), &history())
            .unwrap();
        assert_eq!(store.sessions().unwrap().len(), 3);
    }

    #[test]
    fn import_works_on_the_shared_desktop_store() {
        let mut store = Store::open_vibegrid(Path::new(":memory:")).unwrap();
        let outcome = store
            .import_provider_session(&sample("claude", "thread-1"), &history())
            .unwrap();
        let ImportOutcome::Imported(session) = outcome else {
            panic!("expected a fresh import");
        };
        assert_eq!(session.provider_id.as_deref(), Some("thread-1"));
        assert_eq!(session.title, "Saved conversation");
        assert!(session.has_messages);
        assert_eq!(session.updated_at, 200);
        let loaded = store.load(session.id).unwrap();
        assert_eq!(loaded.rows[0].text, "Build the app");
        assert_eq!(loaded.rows[0].sent_at, Some(100));
        let again = store
            .import_provider_session(&sample("claude", "thread-1"), &history())
            .unwrap();
        assert!(matches!(again, ImportOutcome::AlreadyImported(_)));
        assert_eq!(again.session().id, session.id);
    }
}
