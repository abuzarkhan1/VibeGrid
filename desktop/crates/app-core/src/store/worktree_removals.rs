use super::*;
use crate::{agent::Settings, context::Usage};

#[derive(serde::Serialize, serde::Deserialize)]
struct BeforeRemoval {
    session: Session,
    settings: Settings,
    context: Option<Usage>,
    fields: Vec<(String, serde_json::Value)>,
}

type RemovalPlan = (Vec<BeforeRemoval>, Vec<(Session, Settings)>);

impl Store {
    fn removal_db(&self) -> Result<&Connection, String> {
        self.native_db()
            .ok_or_else(|| "Worktree recovery storage is unavailable".into())
    }

    pub(super) fn reconcile_worktree_removals(&self) -> Result<(), String> {
        let db = self.removal_db()?;
        db.execute_batch("CREATE TABLE IF NOT EXISTS native_worktree_removals(path TEXT PRIMARY KEY, saved TEXT NOT NULL)")
            .map_err(|e| e.to_string())?;
        let pending = db
            .prepare("SELECT path,saved FROM native_worktree_removals")
            .map_err(|e| e.to_string())?
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(|e| e.to_string())?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|e| e.to_string())?;
        for (path, json) in pending {
            if Path::new(&path)
                .join(".git")
                .try_exists()
                .map_err(|e| e.to_string())?
            {
                let Ok(_reservation) =
                    crate::worktree_management::reserve_removal(Path::new(&path))
                else {
                    continue;
                };
                let saved =
                    serde_json::from_str::<Vec<BeforeRemoval>>(&json).map_err(|e| e.to_string())?;
                self.finish_worktree_removal(&path, &saved)?;
            } else {
                self.finish_worktree_removal(&path, &[])?;
            }
        }
        Ok(())
    }

    fn prepare_worktree_removal(&self, path: &str, main: &str) -> Result<RemovalPlan, String> {
        let tx = rusqlite::Transaction::new_unchecked(
            &self.conn,
            rusqlite::TransactionBehavior::Immediate,
        )
        .map_err(|e| e.to_string())?;
        let owners = self
            .worktree_owners()?
            .into_iter()
            .filter(|owner| crate::files::is_equal_or_inside(&owner.path, path))
            .collect::<Vec<_>>();
        if owners.is_empty() || owners.iter().any(|owner| !owner.archived) {
            return Err("This worktree still has active sessions or is no longer owned by an archived session.".into());
        }
        let mut saved = Vec::new();
        for session in self.sessions()? {
            let settings = self.agent_settings(session.id)?.unwrap_or_default();
            let execution = settings.worktree_cwd.as_deref().unwrap_or(&session.cwd);
            if settings.worktree_removed || !crate::files::is_equal_or_inside(execution, path) {
                continue;
            }
            let fields = if self.shared.is_some() {
                self.shared_worktree_fields(session.id)?
            } else {
                Vec::new()
            };
            saved.push(BeforeRemoval {
                context: self.context_usage(session.id)?,
                session,
                settings,
                fields,
            });
        }
        self.removal_db()?
            .execute(
                "INSERT INTO native_worktree_removals(path,saved) VALUES(?1,?2)",
                params![
                    path,
                    serde_json::to_string(&saved).map_err(|e| e.to_string())?
                ],
            )
            .map_err(|e| e.to_string())?;
        let prepared = (|| {
            let changed = self.detach_worktree_in_transaction(path, main)?;
            tx.commit().map_err(|e| e.to_string())?;
            Ok::<_, String>(changed)
        })();
        match prepared {
            Ok(changed) => Ok((saved, changed)),
            Err(error) => {
                self.removal_db()?
                    .execute("DELETE FROM native_worktree_removals WHERE path=?1", [path])
                    .map_err(|cleanup| {
                        format!("{error}. Recovery journal cleanup failed: {cleanup}")
                    })?;
                Err(error)
            }
        }
    }

    fn finish_worktree_removal(&self, path: &str, saved: &[BeforeRemoval]) -> Result<(), String> {
        let tx = self
            .conn
            .unchecked_transaction()
            .map_err(|e| e.to_string())?;
        let sessions = self.sessions()?;
        for before in saved {
            let id = before.session.id;
            if !sessions.iter().any(|session| session.id == id) {
                continue;
            }
            let current = self.agent_settings(id)?.unwrap_or_default();
            if !current.worktree_removed
                || current.worktree_cwd.as_deref()
                    != Some(
                        before
                            .settings
                            .worktree_cwd
                            .as_deref()
                            .unwrap_or(&before.session.cwd),
                    )
            {
                continue;
            }
            if self.shared.is_some() {
                let fields = before
                    .fields
                    .iter()
                    .map(|(k, v)| (k.as_str(), v.clone()))
                    .collect::<Vec<_>>();
                self.shared_patch(id, &fields)?;
            } else {
                tx.execute(
                    "UPDATE native_sessions SET cwd=?2,provider_id=?3 WHERE id=?1",
                    params![id, before.session.cwd, before.session.provider_id],
                )
                .map_err(|e| e.to_string())?;
                self.save_agent_settings(id, &before.settings)?;
                if let Some(context) = &before.context {
                    self.save_context_usage(id, context)?;
                }
            }
        }
        tx.commit().map_err(|e| e.to_string())?;
        self.removal_db()?
            .execute("DELETE FROM native_worktree_removals WHERE path=?1", [path])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn remove_archived_worktree(
        &self,
        path: &str,
        main: &str,
        remove: impl FnOnce() -> Result<(), String>,
    ) -> Result<Vec<(Session, Settings)>, String> {
        let _reservation = crate::worktree_management::reserve_removal(Path::new(path))?;
        let (saved, changed) = self.prepare_worktree_removal(path, main)?;
        if let Err(error) = remove() {
            self.finish_worktree_removal(path, &saved)
                .map_err(|restore| {
                    format!("{error}. Session recovery will retry on restart: {restore}")
                })?;
            return Err(error);
        }
        if let Err(error) = self.finish_worktree_removal(path, &[]) {
            eprintln!("Worktree removed; recovery journal cleanup will retry on restart: {error}");
        }
        Ok(changed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(shared: bool) -> (tempfile::TempDir, Store, i64, String) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("tree");
        std::fs::create_dir(&path).unwrap();
        std::fs::write(path.join(".git"), "fixture").unwrap();
        let store = if shared {
            Store::open_vibegrid(&dir.path().join("sessions.db"))
        } else {
            Store::open(&dir.path().join("sessions.db"))
        }
        .unwrap();
        let path = path.to_str().unwrap().to_owned();
        let session = store.create("codex", &path).unwrap();
        store.provider_id(session.id, "original-thread").unwrap();
        store
            .save_agent_settings(
                session.id,
                &crate::agent::Settings {
                    worktree_cwd: Some(path.clone()),
                    ..Default::default()
                },
            )
            .unwrap();
        store
            .save_context_usage(
                session.id,
                &crate::context::Usage {
                    used: 123,
                    window: Some(2000),
                    cache: None,
                },
            )
            .unwrap();
        store.set_archived(session.id, true).unwrap();
        (dir, store, session.id, path)
    }

    #[test]
    fn removal_rechecks_current_archive_ownership() {
        for shared in [false, true] {
            let (_dir, store, id, path) = fixture(shared);
            let _stale = store.worktree_owners().unwrap();
            store.set_archived(id, false).unwrap();
            let mut removed = false;
            let result = store.remove_archived_worktree(&path, "/main", || {
                removed = true;
                Ok(())
            });
            assert!(result.is_err());
            assert!(!removed);
            assert!(!store.agent_settings(id).unwrap().unwrap().worktree_removed);
        }
    }

    #[test]
    fn removal_cannot_overlap_worktree_use() {
        let (_dir, store, _id, path) = fixture(false);
        let active = crate::worktree_management::reserve_use(Path::new(&path)).unwrap();
        assert!(store
            .remove_archived_worktree(&path, "/main", || panic!("must not remove an active tree"))
            .is_err());
        drop(active);
        let result = store.remove_archived_worktree(&path, "/main", || {
            assert!(crate::worktree_management::reserve_use(Path::new(&path)).is_err());
            Err("keep fixture".into())
        });
        assert!(result.is_err());
        assert!(crate::worktree_management::reserve_use(Path::new(&path)).is_ok());
    }

    #[test]
    fn failed_removal_does_not_change_already_detached_sessions() {
        for shared in [false, true] {
            let (_dir, store, _id, path) = fixture(shared);
            let old = store.create("codex", "/old-main").unwrap();
            store
                .save_agent_settings(
                    old.id,
                    &Settings {
                        worktree_cwd: Some(path.clone()),
                        worktree_removed: true,
                        revision: 7,
                        ..Default::default()
                    },
                )
                .unwrap();
            let before = store.agent_settings(old.id).unwrap().unwrap();
            store.provider_id(old.id, "preserved-thread").unwrap();
            store
                .save_context_usage(
                    old.id,
                    &Usage {
                        used: 456,
                        window: Some(2000),
                        cache: None,
                    },
                )
                .unwrap();
            store
                .remove_archived_worktree(&path, "/main", || Err("Git refused".into()))
                .unwrap_err();
            let after = store.agent_settings(old.id).unwrap().unwrap();
            assert_eq!(after.revision, before.revision);
            assert_eq!(
                store
                    .sessions()
                    .unwrap()
                    .into_iter()
                    .find(|s| s.id == old.id)
                    .unwrap()
                    .provider_id
                    .as_deref(),
                Some("preserved-thread")
            );
            assert_eq!(store.context_usage(old.id).unwrap().unwrap().used, 456);
        }
    }

    #[test]
    fn metadata_failure_keeps_the_worktree_and_allows_retry() {
        for shared in [false, true] {
            let (_dir, store, id, path) = fixture(shared);
            let table = if shared {
                "sessions"
            } else {
                "native_sessions"
            };
            store.conn.execute_batch(&format!("CREATE TRIGGER reject_detach BEFORE UPDATE ON {table} BEGIN SELECT RAISE(ABORT, 'fixture metadata failure'); END")).unwrap();
            let error = store
                .remove_archived_worktree(&path, "/main", || {
                    panic!("Git must not run before metadata is safe")
                })
                .unwrap_err();
            assert!(error.contains("fixture metadata failure"));
            assert!(Path::new(&path).join(".git").exists());
            assert!(!store.agent_settings(id).unwrap().unwrap().worktree_removed);
            store
                .conn
                .execute_batch("DROP TRIGGER reject_detach")
                .unwrap();
            let retry = store
                .remove_archived_worktree(&path, "/main", || Err("Reached Git on retry".into()))
                .unwrap_err();
            assert_eq!(retry, "Reached Git on retry");
        }
    }

    #[test]
    fn failed_removal_restores_working_context() {
        for shared in [false, true] {
            let (_dir, store, id, path) = fixture(shared);
            let result =
                store.remove_archived_worktree(&path, "/main", || Err("Git refused".into()));
            assert!(result.unwrap_err().contains("Git refused"));
            let summary = store
                .sessions()
                .unwrap()
                .into_iter()
                .find(|s| s.id == id)
                .unwrap();
            assert_eq!(summary.cwd, path);
            assert_eq!(summary.provider_id.as_deref(), Some("original-thread"));
            assert!(!store.agent_settings(id).unwrap().unwrap().worktree_removed);
            assert_eq!(store.context_usage(id).unwrap().unwrap().used, 123);
        }
    }

    #[test]
    fn opening_another_store_does_not_recover_an_in_progress_removal() {
        for shared in [false, true] {
            let (dir, store, id, path) = fixture(shared);
            store
                .remove_archived_worktree(&path, "/main", || {
                    let other = if shared {
                        Store::open_vibegrid(&dir.path().join("sessions.db"))
                    } else {
                        Store::open(&dir.path().join("sessions.db"))
                    }
                    .unwrap();
                    assert!(other.agent_settings(id).unwrap().unwrap().worktree_removed);
                    Err("Keep fixture".into())
                })
                .unwrap_err();
            assert!(!store.agent_settings(id).unwrap().unwrap().worktree_removed);
        }
    }

    #[test]
    fn restart_restores_interrupted_removal_or_keeps_successful_detachment() {
        for shared in [false, true] {
            for deleted in [false, true] {
                let (dir, store, id, path) = fixture(shared);
                store.prepare_worktree_removal(&path, "/main").unwrap();
                if deleted {
                    std::fs::remove_dir_all(&path).unwrap();
                }
                drop(store);
                let reopened = if shared {
                    Store::open_vibegrid(&dir.path().join("sessions.db"))
                } else {
                    Store::open(&dir.path().join("sessions.db"))
                }
                .unwrap();
                assert_eq!(
                    reopened
                        .agent_settings(id)
                        .unwrap()
                        .unwrap()
                        .worktree_removed,
                    deleted
                );
                let summary = reopened
                    .sessions()
                    .unwrap()
                    .into_iter()
                    .find(|s| s.id == id)
                    .unwrap();
                assert_eq!(
                    summary.provider_id.as_deref(),
                    if deleted {
                        None
                    } else {
                        Some("original-thread")
                    }
                );
                assert_eq!(
                    reopened.context_usage(id).unwrap().map(|u| u.used),
                    if deleted { None } else { Some(123) }
                );
            }
        }
    }
}
