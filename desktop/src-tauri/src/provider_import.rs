//! Bring existing Claude Code and Codex conversations into VibeGrid as resumable
//! desktop sessions. Discovery and transcript parsing live once in
//! `vibegrid-app-core`; these commands resolve the account home, call core, and apply
//! the result into the desktop session store. Dedupe is provider + conversation.

use std::collections::HashSet;

use serde::Serialize;
use tauri::{AppHandle, State};
use vibegrid_app_core::provider_import::{self, ImportSession};

use crate::session_store::SessionStore;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogEntry {
    #[serde(flatten)]
    pub session: ImportSession,
    pub already_imported: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyResult {
    pub session_id: String,
    pub already_imported: bool,
    pub attachments_imported: usize,
    pub attachments_skipped: usize,
}

fn catalog_entries(sessions: Vec<ImportSession>, imported: &HashSet<String>) -> Vec<CatalogEntry> {
    sessions
        .into_iter()
        .map(|session| {
            let already_imported = imported.contains(&session.provider_id);
            CatalogEntry {
                session,
                already_imported,
            }
        })
        .collect()
}

/// List the account's importable conversations, flagging ones already brought in.
#[tauri::command(async)]
pub fn provider_import_catalog(
    app: AppHandle,
    store: State<'_, SessionStore>,
    provider: String,
    account_id: Option<String>,
) -> Result<Vec<CatalogEntry>, String> {
    let home =
        crate::provider_session_transfer::provider_home(&app, &provider, account_id.as_deref())?;
    let sessions = provider_import::discover(&provider, &home)?;
    let conn = store.lock_conn()?;
    let imported =
        crate::session_store::imported_provider_ids(&conn, &provider).map_err(|e| e.to_string())?;
    Ok(catalog_entries(sessions, &imported))
}

/// Import one conversation as a resumable desktop session. Re-importing returns
/// the existing session instead of creating a duplicate.
#[tauri::command(async)]
pub fn provider_import_apply(
    app: AppHandle,
    store: State<'_, SessionStore>,
    provider: String,
    provider_id: String,
    account_id: Option<String>,
) -> Result<ApplyResult, String> {
    let home =
        crate::provider_session_transfer::provider_home(&app, &provider, account_id.as_deref())?;
    {
        let conn = store.lock_conn()?;
        if let Some(id) = crate::session_store::imported_session_id(&conn, &provider, &provider_id)
            .map_err(|e| e.to_string())?
        {
            return Ok(ApplyResult {
                session_id: id,
                already_imported: true,
                attachments_imported: 0,
                attachments_skipped: 0,
            });
        }
    }
    let path = provider_import::transcript_path(&provider, &home, &provider_id)?;
    let parsed = provider_import::parse_transcript_with_attachments(&provider, &path)?;
    let blocks = vibegrid_app_core::store::transcript_blocks(&parsed.transcript.rows)?;
    let session = provider_import::discover(&provider, &home)?
        .into_iter()
        .find(|entry| entry.provider_id == provider_id)
        .ok_or("Could not find the provider conversation to import")?;
    let conn = store.lock_conn()?;
    let (session_id, already_imported) = crate::session_store::import_provider_session(
        &conn,
        &session,
        serde_json::Value::Array(blocks),
    )
    .map_err(|e| e.to_string())?;
    Ok(ApplyResult {
        session_id,
        already_imported,
        attachments_imported: parsed.images,
        attachments_skipped: parsed.skipped_attachments,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn session(id: &str) -> ImportSession {
        ImportSession {
            provider: "claude".into(),
            provider_id: id.into(),
            title: "Conversation".into(),
            cwd: "/tmp/project".into(),
            created_at: 1,
            updated_at: 2,
            archived: false,
        }
    }

    #[test]
    fn catalog_flags_only_conversations_already_imported() {
        let imported: HashSet<String> = ["existing".to_string()].into_iter().collect();
        let entries = catalog_entries(vec![session("existing"), session("fresh")], &imported);
        assert_eq!(entries.len(), 2);
        assert!(entries[0].already_imported);
        assert_eq!(entries[0].session.provider_id, "existing");
        assert!(!entries[1].already_imported);
    }

    #[test]
    fn catalog_serializes_the_import_session_fields_flat() {
        let entries = catalog_entries(vec![session("abc")], &HashSet::new());
        let value = serde_json::to_value(&entries[0]).unwrap();
        assert_eq!(value["providerId"], "abc");
        assert_eq!(value["provider"], "claude");
        assert_eq!(value["alreadyImported"], false);
        assert_eq!(value["cwd"], "/tmp/project");
    }

    /// The web dialog reads these keys to report skipped attachments honestly.
    #[test]
    fn apply_serializes_attachment_counts_in_camel_case() {
        let result = ApplyResult {
            session_id: "s1".into(),
            already_imported: false,
            attachments_imported: 2,
            attachments_skipped: 1,
        };
        let value = serde_json::to_value(&result).unwrap();
        assert_eq!(value["sessionId"], "s1");
        assert_eq!(value["alreadyImported"], false);
        assert_eq!(value["attachmentsImported"], 2);
        assert_eq!(value["attachmentsSkipped"], 1);
    }
}
