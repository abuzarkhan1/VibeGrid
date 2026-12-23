use rusqlite::{params, Connection, OptionalExtension};
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Default)]
pub struct ThemeLibrary {
    connection: Mutex<Option<Connection>>,
}

fn database(root: &Path) -> Result<Connection, String> {
    let dir = root.join("themes");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let db = Connection::open(dir.join("library.sqlite3")).map_err(|e| e.to_string())?;
    db.busy_timeout(Duration::from_secs(5))
        .map_err(|e| e.to_string())?;
    db.execute_batch(
        "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; CREATE TABLE IF NOT EXISTS themes (id TEXT PRIMARY KEY, revision INTEGER NOT NULL, body TEXT NOT NULL, seq INTEGER NOT NULL DEFAULT 0)",
    )
    .map_err(|e| e.to_string())?;
    let mut columns = db
        .prepare("PRAGMA table_info(themes)")
        .map_err(|e| e.to_string())?;
    let has_seq = columns
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .any(|name| name == "seq");
    drop(columns);
    if !has_seq {
        db.execute_batch("ALTER TABLE themes ADD COLUMN seq INTEGER NOT NULL DEFAULT 0")
            .map_err(|e| e.to_string())?;
    }
    Ok(db)
}

fn list(db: &Connection) -> rusqlite::Result<Vec<String>> {
    let mut statement = db.prepare("SELECT body FROM themes ORDER BY seq DESC, rowid DESC")?;
    let rows = statement.query_map([], |row| row.get(0))?;
    rows.collect()
}

fn change(
    db: &mut Connection,
    id: &str,
    expected: i64,
    body: Option<String>,
) -> Result<(), String> {
    let parsed = uuid::Uuid::parse_str(id).map_err(|_| "Invalid theme identity".to_string())?;
    if parsed.to_string() != id || expected < 0 || expected > i32::MAX as i64 {
        return Err("Invalid theme identity".into());
    }
    let tx = db
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    let revision: Option<i64> = tx
        .query_row("SELECT revision FROM themes WHERE id=?1", [id], |r| {
            r.get(0)
        })
        .optional()
        .map_err(|e| e.to_string())?;
    if let Some(body) = body {
        if expected >= i32::MAX as i64 {
            return Err("Invalid theme revision".into());
        }
        if revision.unwrap_or(0) != expected {
            return Err("Theme changed in another window. Reopen it and retry.".into());
        }
        if body.len() > 65536 {
            return Err("Theme exceeds 64 KiB".into());
        }
        let data: serde_json::Value = serde_json::from_str(&body).map_err(|e| e.to_string())?;
        if data["id"] != id || data["revision"] != expected + 1 || data["schemaVersion"] != 1 {
            return Err("Invalid theme revision".into());
        }
        let seq: i64 = tx
            .query_row("SELECT COALESCE(MAX(seq), 0) + 1 FROM themes", [], |r| {
                r.get(0)
            })
            .map_err(|e| e.to_string())?;
        tx.execute(
            "INSERT INTO themes(id, revision, body, seq) VALUES (?1,?2,?3,?4) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision, body=excluded.body, seq=excluded.seq",
            params![id, expected + 1, body, seq],
        )
        .map_err(|e| e.to_string())?;
    } else {
        if revision != Some(expected) {
            return Err("Theme changed in another window. Reopen it and retry.".into());
        }
        tx.execute("DELETE FROM themes WHERE id=?1", [id])
            .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())
}

fn with_db<T>(
    app: &AppHandle,
    state: &State<'_, ThemeLibrary>,
    work: impl FnOnce(&mut Connection) -> Result<T, String>,
) -> Result<T, String> {
    let mut guard = state
        .connection
        .lock()
        .map_err(|_| "Theme library is unavailable.".to_string())?;
    if guard.is_none() {
        let root = app.path().app_data_dir().map_err(|e| e.to_string())?;
        *guard = Some(database(&root)?);
    }
    let Some(db) = guard.as_mut() else {
        return Err("Theme library is unavailable.".into());
    };
    work(db)
}

#[tauri::command]
pub async fn list_themes(app: AppHandle) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<ThemeLibrary>();
        with_db(&app, &state, |db| list(db).map_err(|e| e.to_string()))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn change_theme(
    app: AppHandle,
    id: String,
    expected: i64,
    body: Option<String>,
) -> Result<(), String> {
    let emitter = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<ThemeLibrary>();
        with_db(&app, &state, |db| change(db, &id, expected, body))
    })
    .await
    .map_err(|e| e.to_string())??;
    let _ = emitter.emit("theme-library-changed", ());
    Ok(())
}

#[tauri::command]
pub fn theme_scratch_dir(app: AppHandle) -> Result<String, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("themes")
        .join("scratch");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root() -> std::path::PathBuf {
        std::env::temp_dir().join(format!("vibegrid-theme-{}", uuid::Uuid::new_v4()))
    }

    fn body(id: &str, revision: i64) -> String {
        serde_json::json!({"id": id, "schemaVersion": 1, "revision": revision}).to_string()
    }

    #[test]
    fn persists_across_connections_and_rejects_stale_edits() {
        let id = uuid::Uuid::new_v4().to_string();
        let dir = temp_root();
        let mut first = database(&dir).unwrap();
        let body = body(&id, 1);
        change(&mut first, &id, 0, Some(body.clone())).unwrap();
        drop(first);
        let mut second = database(&dir).unwrap();
        assert_eq!(list(&second).unwrap(), vec![body]);
        assert!(change(&mut second, &id, 0, None).is_err());
        assert!(change(&mut second, &id, 1, Some("x".repeat(65537))).is_err());
        assert!(change(&mut second, "../test", 0, None).is_err());
        change(&mut second, &id, 1, None).unwrap();
        assert!(list(&second).unwrap().is_empty());
        assert!(change(&mut second, &id, 1, None).is_err());
        drop(second);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn editing_moves_a_theme_to_the_front() {
        let dir = temp_root();
        let mut db = database(&dir).unwrap();
        let first = uuid::Uuid::new_v4().to_string();
        let second = uuid::Uuid::new_v4().to_string();
        change(&mut db, &first, 0, Some(body(&first, 1))).unwrap();
        change(&mut db, &second, 0, Some(body(&second, 1))).unwrap();
        assert_eq!(list(&db).unwrap(), vec![body(&second, 1), body(&first, 1)]);
        change(&mut db, &first, 1, Some(body(&first, 2))).unwrap();
        assert_eq!(list(&db).unwrap(), vec![body(&first, 2), body(&second, 1)]);
        drop(db);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn rejects_non_canonical_ids_and_allows_deleting_max_revision() {
        let dir = temp_root();
        let mut db = database(&dir).unwrap();
        let id = uuid::Uuid::new_v4().to_string();
        assert!(change(&mut db, &id.replace('-', ""), 0, Some(body(&id, 1))).is_err());
        assert!(change(&mut db, &id.to_uppercase(), 0, Some(body(&id, 1))).is_err());
        db.execute(
            "INSERT INTO themes(id, revision, body, seq) VALUES (?1, ?2, ?3, 1)",
            params![id, i32::MAX as i64, body(&id, i32::MAX as i64)],
        )
        .unwrap();
        change(&mut db, &id, i32::MAX as i64, None).unwrap();
        assert!(list(&db).unwrap().is_empty());
        drop(db);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn concurrent_connections_do_not_fail_with_busy() {
        let dir = temp_root();
        drop(database(&dir).unwrap());
        let ids: Vec<String> = (0..4).map(|_| uuid::Uuid::new_v4().to_string()).collect();
        let handles: Vec<_> = ids
            .iter()
            .cloned()
            .map(|id| {
                let dir = dir.clone();
                std::thread::spawn(move || {
                    let mut db = database(&dir).unwrap();
                    for rev in 0..6 {
                        change(&mut db, &id, rev, Some(body(&id, rev + 1))).unwrap();
                        assert!(!list(&db).unwrap().is_empty());
                    }
                })
            })
            .collect();
        for handle in handles {
            handle.join().unwrap();
        }
        let db = database(&dir).unwrap();
        assert_eq!(list(&db).unwrap().len(), ids.len());
        drop(db);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
