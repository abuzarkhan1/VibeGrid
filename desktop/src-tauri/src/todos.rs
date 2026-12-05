use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Deserializer, Serialize};
use tauri::State;

use crate::session_store::{now_millis, validate_id, SessionStore};

const TITLE_MAX: usize = 500;
const NOTES_MAX: usize = 10_000;
const PROJECT_MAX: usize = 4096;
const UPDATE_MAX_ATTEMPTS: usize = 3;
const CHAT_OWNED_ELSEWHERE: &str = "That chat is already working on another task.";

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Todo {
    pub id: String,
    pub title: String,
    pub notes: String,
    pub priority: String,
    pub project_id: Option<String>,
    pub due_date: Option<String>,
    pub thread_id: Option<String>,
    pub delegation_base_turn_id: Option<String>,
    pub linked_at: Option<i64>,
    pub completed_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodoDraft {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default = "default_priority")]
    pub priority: String,
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub due_date: Option<String>,
}

fn default_priority() -> String {
    "none".into()
}

/// Distinguishes an absent field (None) from an explicit JSON null (Some(None)).
fn deserialize_nullable<'de, D>(deserializer: D) -> Result<Option<Option<String>>, D::Error>
where
    D: Deserializer<'de>,
{
    Option::<String>::deserialize(deserializer).map(Some)
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TodoPatch {
    pub id: String,
    pub title: Option<String>,
    pub notes: Option<String>,
    pub priority: Option<String>,
    #[serde(default, deserialize_with = "deserialize_nullable")]
    pub project_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_nullable")]
    pub due_date: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_nullable")]
    pub thread_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_nullable")]
    pub delegation_base_turn_id: Option<Option<String>>,
    pub completed: Option<bool>,
    #[serde(default, deserialize_with = "deserialize_nullable")]
    pub expected_thread_id: Option<Option<String>>,
}

pub fn ensure_table(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS todos (
           id TEXT PRIMARY KEY,
           title TEXT NOT NULL,
           notes TEXT NOT NULL DEFAULT '',
           priority TEXT NOT NULL DEFAULT 'none'
             CHECK (priority IN ('none', 'low', 'medium', 'high', 'urgent')),
           project_id TEXT,
           due_date TEXT,
           thread_id TEXT,
           delegation_base_turn_id TEXT,
           linked_at INTEGER,
           completed_at INTEGER,
           created_at INTEGER NOT NULL,
           updated_at INTEGER NOT NULL
         );
         CREATE INDEX IF NOT EXISTS idx_todos_created_at ON todos(created_at);
         CREATE UNIQUE INDEX IF NOT EXISTS idx_todos_open_thread
           ON todos(thread_id) WHERE thread_id IS NOT NULL AND completed_at IS NULL;",
    )
}

fn from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Todo> {
    Ok(Todo {
        id: row.get(0)?,
        title: row.get(1)?,
        notes: row.get(2)?,
        priority: row.get(3)?,
        project_id: row.get(4)?,
        due_date: row.get(5)?,
        thread_id: row.get(6)?,
        delegation_base_turn_id: row.get(7)?,
        linked_at: row.get(8)?,
        completed_at: row.get(9)?,
        created_at: row.get(10)?,
        updated_at: row.get(11)?,
    })
}

fn priority_is_valid(priority: &str) -> bool {
    matches!(priority, "none" | "low" | "medium" | "high" | "urgent")
}

fn is_calendar_day(value: &str) -> bool {
    let parts: Vec<&str> = value.split('-').collect();
    if parts.len() != 3 || parts[0].len() != 4 || parts[1].len() != 2 || parts[2].len() != 2 {
        return false;
    }
    let (Ok(year), Ok(month), Ok(day)) = (
        parts[0].parse::<i32>(),
        parts[1].parse::<u32>(),
        parts[2].parse::<u32>(),
    ) else {
        return false;
    };
    if !(1..=12).contains(&month) || day == 0 {
        return false;
    }
    let leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
    let days = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if leap => 29,
        2 => 28,
        _ => return false,
    };
    day <= days
}

fn clean_title(title: &str) -> Result<String, String> {
    let title = title.trim();
    if title.is_empty() {
        return Err("Task title is required".into());
    }
    if title.chars().count() > TITLE_MAX {
        return Err("Task title is too long".into());
    }
    Ok(title.to_string())
}

fn clean_notes(notes: &str) -> Result<String, String> {
    if notes.chars().count() > NOTES_MAX {
        return Err("Task notes are too long".into());
    }
    Ok(notes.to_string())
}

fn clean_priority(priority: &str) -> Result<String, String> {
    if !priority_is_valid(priority) {
        return Err("Unknown task priority".into());
    }
    Ok(priority.to_string())
}

fn clean_due_date(due_date: &str) -> Result<String, String> {
    if !is_calendar_day(due_date) {
        return Err("Due date must be a calendar day".into());
    }
    Ok(due_date.to_string())
}

fn clean_project(project_id: &str) -> Result<String, String> {
    let project_id = project_id.trim();
    if project_id.is_empty() || project_id.chars().count() > PROJECT_MAX {
        return Err("Invalid project".into());
    }
    Ok(project_id.to_string())
}

fn clean_thread_id(thread_id: &str) -> Result<String, String> {
    let thread_id = thread_id.trim();
    if thread_id.is_empty() || thread_id.chars().count() > PROJECT_MAX {
        return Err("Invalid chat".into());
    }
    Ok(thread_id.to_string())
}

fn clean_turn_id(turn_id: &str) -> Result<String, String> {
    let turn_id = turn_id.trim();
    if turn_id.is_empty() || turn_id.chars().count() > PROJECT_MAX {
        return Err("Invalid turn".into());
    }
    Ok(turn_id.to_string())
}

/// Keeps updated_at strictly increasing so a stale retry can never overwrite a newer edit.
fn next_updated_at(previous: i64, now: i64) -> i64 {
    if now <= previous {
        previous + 1
    } else {
        now
    }
}

fn list(conn: &Connection) -> Result<Vec<Todo>, String> {
    let mut statement = conn
        .prepare(
            "SELECT id, title, notes, priority, project_id, due_date, thread_id,
                    delegation_base_turn_id, linked_at, completed_at, created_at, updated_at
             FROM todos ORDER BY created_at, id",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map([], from_row)
        .map_err(|error| error.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|error| error.to_string())
}

fn read(conn: &Connection, id: &str) -> Result<Option<Todo>, String> {
    validate_id(id, "task")?;
    conn.query_row(
        "SELECT id, title, notes, priority, project_id, due_date, thread_id,
                delegation_base_turn_id, linked_at, completed_at, created_at, updated_at
         FROM todos WHERE id = ?1",
        params![id],
        from_row,
    )
    .optional()
    .map_err(|error| error.to_string())
}

fn create(conn: &Connection, draft: &TodoDraft, now: i64) -> Result<Todo, String> {
    validate_id(&draft.id, "task")?;
    let title = clean_title(&draft.title)?;
    let notes = clean_notes(&draft.notes)?;
    let priority = clean_priority(&draft.priority)?;
    let project_id = draft.project_id.as_deref().map(clean_project).transpose()?;
    let due_date = draft.due_date.as_deref().map(clean_due_date).transpose()?;
    conn.execute(
        "INSERT INTO todos (
           id, title, notes, priority, project_id, due_date, thread_id,
           delegation_base_turn_id, linked_at, completed_at, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, NULL, NULL, NULL, ?7, ?7)
         ON CONFLICT(id) DO NOTHING",
        params![draft.id, title, notes, priority, project_id, due_date, now],
    )
    .map_err(|error| error.to_string())?;
    read(conn, &draft.id)?.ok_or_else(|| "The task was not saved.".into())
}

fn is_chat_ownership_conflict(error: &str) -> bool {
    error.contains("idx_todos_open_thread") || error.contains("todos.thread_id")
}

fn update(conn: &Connection, patch: &TodoPatch, now: i64) -> Result<Todo, String> {
    validate_id(&patch.id, "task")?;
    let title = patch.title.as_deref().map(clean_title).transpose()?;
    let notes = patch.notes.as_deref().map(clean_notes).transpose()?;
    let priority = patch.priority.as_deref().map(clean_priority).transpose()?;
    let project_id = match &patch.project_id {
        Some(Some(value)) => Some(Some(clean_project(value)?)),
        Some(None) => Some(None),
        None => None,
    };
    let due_date = match &patch.due_date {
        Some(Some(value)) => Some(Some(clean_due_date(value)?)),
        Some(None) => Some(None),
        None => None,
    };
    let thread_id = match &patch.thread_id {
        Some(Some(value)) => Some(Some(clean_thread_id(value)?)),
        Some(None) => Some(None),
        None => None,
    };
    let delegation_base_turn_id = match &patch.delegation_base_turn_id {
        Some(Some(value)) => Some(Some(clean_turn_id(value)?)),
        Some(None) => Some(None),
        None => None,
    };

    for _ in 0..UPDATE_MAX_ATTEMPTS {
        let Some(current) = read(conn, &patch.id)? else {
            return Err("This task no longer exists.".into());
        };
        if let Some(expected) = &patch.expected_thread_id {
            if &current.thread_id != expected {
                return Err("This task was delegated somewhere else in the meantime.".into());
            }
        }
        let updated_at = next_updated_at(current.updated_at, now);
        let completed_at = match patch.completed {
            None => current.completed_at,
            Some(true) => current.completed_at.or(Some(updated_at)),
            Some(false) => None,
        };
        let next_thread_id = thread_id
            .clone()
            .unwrap_or_else(|| current.thread_id.clone());
        let thread_changed = next_thread_id != current.thread_id;
        let linked_at = if thread_changed {
            next_thread_id.as_ref().map(|_| updated_at)
        } else {
            current.linked_at
        };
        let next_base_turn = match &delegation_base_turn_id {
            Some(value) => value.clone(),
            None if thread_changed => None,
            None => current.delegation_base_turn_id.clone(),
        };
        let mut next = Todo {
            id: current.id.clone(),
            title: title.clone().unwrap_or_else(|| current.title.clone()),
            notes: notes.clone().unwrap_or_else(|| current.notes.clone()),
            priority: priority.clone().unwrap_or_else(|| current.priority.clone()),
            project_id: project_id
                .clone()
                .unwrap_or_else(|| current.project_id.clone()),
            due_date: due_date.clone().unwrap_or_else(|| current.due_date.clone()),
            thread_id: next_thread_id,
            delegation_base_turn_id: next_base_turn,
            linked_at,
            completed_at,
            created_at: current.created_at,
            updated_at,
        };
        let links_newly = next.thread_id != current.thread_id;
        let reopens = current.completed_at.is_some() && next.completed_at.is_none();
        // One chat works on one open task: both would read the same turns as theirs.
        if next.thread_id.is_some() && next.completed_at.is_none() && (links_newly || reopens) {
            let owned_elsewhere = list(conn)?.into_iter().any(|todo| {
                todo.id != next.id
                    && todo.thread_id == next.thread_id
                    && todo.completed_at.is_none()
            });
            if owned_elsewhere && links_newly {
                return Err(CHAT_OWNED_ELSEWHERE.into());
            }
            // Reopening keeps the task but gives up a chat another task now works in.
            if owned_elsewhere {
                next.thread_id = None;
                next.delegation_base_turn_id = None;
                next.linked_at = None;
            }
        }
        let changed = conn.execute(
            "UPDATE todos SET
               title = ?2, notes = ?3, priority = ?4, project_id = ?5, due_date = ?6,
               thread_id = ?7, delegation_base_turn_id = ?8, linked_at = ?9,
               completed_at = ?10, updated_at = ?11
             WHERE id = ?1 AND updated_at = ?12",
            params![
                next.id,
                next.title,
                next.notes,
                next.priority,
                next.project_id,
                next.due_date,
                next.thread_id,
                next.delegation_base_turn_id,
                next.linked_at,
                next.completed_at,
                next.updated_at,
                current.updated_at
            ],
        );
        match changed {
            Ok(0) => continue,
            Ok(_) => return read(conn, &next.id)?.ok_or_else(|| "The task was not saved.".into()),
            Err(error) => {
                let message = error.to_string();
                if is_chat_ownership_conflict(&message) {
                    // A concurrent claim of the same chat landed after the read.
                    if links_newly {
                        return Err(CHAT_OWNED_ELSEWHERE.into());
                    }
                    continue;
                }
                return Err(message);
            }
        }
    }
    Err("The task changed while it was being saved. Try again.".into())
}

fn delete(conn: &Connection, id: &str) -> Result<(), String> {
    validate_id(id, "task")?;
    conn.execute("DELETE FROM todos WHERE id = ?1", params![id])
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command(async)]
pub fn todos_list(store: State<'_, SessionStore>) -> Result<Vec<Todo>, String> {
    let conn = store.lock_conn()?;
    list(&conn)
}

#[tauri::command(async)]
pub fn todos_create(store: State<'_, SessionStore>, todo: TodoDraft) -> Result<Todo, String> {
    let conn = store.lock_conn()?;
    create(&conn, &todo, now_millis())
}

#[tauri::command(async)]
pub fn todos_update(store: State<'_, SessionStore>, patch: TodoPatch) -> Result<Todo, String> {
    let conn = store.lock_conn()?;
    update(&conn, &patch, now_millis())
}

#[tauri::command(async)]
pub fn todos_delete(store: State<'_, SessionStore>, id: String) -> Result<(), String> {
    let conn = store.lock_conn()?;
    delete(&conn, &id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> SessionStore {
        SessionStore::open_in_memory().unwrap()
    }

    fn draft(id: &str, title: &str) -> TodoDraft {
        TodoDraft {
            id: id.into(),
            title: title.into(),
            notes: String::new(),
            priority: "none".into(),
            project_id: None,
            due_date: None,
        }
    }

    fn patch(id: &str) -> TodoPatch {
        TodoPatch {
            id: id.into(),
            ..TodoPatch::default()
        }
    }

    #[test]
    fn migrate_creates_the_todos_table_and_open_thread_index() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let table: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'todos'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(table, 1);
        let index: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master
                 WHERE type = 'index' AND name = 'idx_todos_open_thread'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(index, 1);
    }

    #[test]
    fn creates_and_lists_a_todo_with_defaults() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let created = create(&conn, &draft("todo-1", "  Ship the palette  "), 10).unwrap();
        assert_eq!(created.id, "todo-1");
        assert_eq!(created.title, "Ship the palette");
        assert_eq!(created.notes, "");
        assert_eq!(created.priority, "none");
        assert_eq!(created.completed_at, None);
        assert_eq!(created.created_at, 10);
        assert_eq!(created.updated_at, 10);
        assert_eq!(list(&conn).unwrap(), vec![created]);
    }

    #[test]
    fn create_is_idempotent_by_id() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        create(&conn, &draft("todo-1", "First"), 10).unwrap();
        let again = create(&conn, &draft("todo-1", "Changed"), 20).unwrap();
        assert_eq!(again.title, "First");
        assert_eq!(again.updated_at, 10);
    }

    #[test]
    fn rejects_invalid_fields() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        assert!(create(&conn, &draft("todo-1", "   "), 1).is_err());
        assert!(create(&conn, &draft("../escape", "Title"), 1).is_err());
        assert!(create(&conn, &draft("todo-2", &"a".repeat(TITLE_MAX + 1)), 1).is_err());
        let mut long_notes = draft("todo-3", "Title");
        long_notes.notes = "a".repeat(NOTES_MAX + 1);
        assert!(create(&conn, &long_notes, 1).is_err());
        let mut bad_priority = draft("todo-4", "Title");
        bad_priority.priority = "someday".into();
        assert!(create(&conn, &bad_priority, 1).is_err());
        let mut bad_day = draft("todo-5", "Title");
        bad_day.due_date = Some("2026-02-31".into());
        assert!(create(&conn, &bad_day, 1).is_err());
        let mut good_day = draft("todo-6", "Title");
        good_day.due_date = Some("2024-02-29".into());
        assert!(create(&conn, &good_day, 1).is_ok());
        let mut bad_project = draft("todo-7", "Title");
        bad_project.project_id = Some("   ".into());
        assert!(create(&conn, &bad_project, 1).is_err());
    }

    #[test]
    fn patches_fields_and_strictly_increases_updated_at() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        create(&conn, &draft("todo-1", "Draft"), 10).unwrap();
        let mut edit = patch("todo-1");
        edit.title = Some("  Ship it  ".into());
        edit.notes = Some("Keyboard hints left".into());
        edit.priority = Some("high".into());
        edit.project_id = Some(Some("/Users/me/vibegrid".into()));
        edit.due_date = Some(Some("2026-11-08".into()));
        let updated = update(&conn, &edit, 10).unwrap();
        assert_eq!(updated.title, "Ship it");
        assert_eq!(updated.notes, "Keyboard hints left");
        assert_eq!(updated.priority, "high");
        assert_eq!(updated.project_id.as_deref(), Some("/Users/me/vibegrid"));
        assert_eq!(updated.due_date.as_deref(), Some("2026-11-08"));
        assert_eq!(updated.updated_at, 11);
        let cleared = patch("todo-1");
        let cleared = TodoPatch {
            due_date: Some(None),
            ..cleared
        };
        let updated = update(&conn, &cleared, 20).unwrap();
        assert_eq!(updated.due_date, None);
        assert_eq!(updated.updated_at, 20);
    }

    #[test]
    fn completing_stamps_once_and_reopening_clears_it() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        create(&conn, &draft("todo-1", "Finish"), 10).unwrap();
        let done = TodoPatch {
            completed: Some(true),
            ..patch("todo-1")
        };
        let first = update(&conn, &done, 20).unwrap();
        assert_eq!(first.completed_at, Some(20));
        let again = update(&conn, &done, 30).unwrap();
        assert_eq!(again.completed_at, Some(20));
        let reopen = TodoPatch {
            completed: Some(false),
            ..patch("todo-1")
        };
        let reopened = update(&conn, &reopen, 40).unwrap();
        assert_eq!(reopened.completed_at, None);
    }

    #[test]
    fn one_open_todo_per_chat() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        create(&conn, &draft("todo-1", "First"), 10).unwrap();
        create(&conn, &draft("todo-2", "Second"), 11).unwrap();
        let link = |id: &str, thread: &str| TodoPatch {
            thread_id: Some(Some(thread.into())),
            ..patch(id)
        };
        update(&conn, &link("todo-1", "session-1"), 20).unwrap();
        let refused = update(&conn, &link("todo-2", "session-1"), 21);
        assert_eq!(refused.unwrap_err(), CHAT_OWNED_ELSEWHERE);
        // A finished todo no longer owns the chat.
        update(
            &conn,
            &TodoPatch {
                completed: Some(true),
                ..patch("todo-1")
            },
            22,
        )
        .unwrap();
        update(&conn, &link("todo-2", "session-1"), 23).unwrap();
    }

    #[test]
    fn reopening_into_an_owned_chat_drops_the_link_instead_of_failing() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        create(&conn, &draft("todo-1", "First"), 10).unwrap();
        create(&conn, &draft("todo-2", "Second"), 11).unwrap();
        update(
            &conn,
            &TodoPatch {
                completed: Some(true),
                ..patch("todo-1")
            },
            20,
        )
        .unwrap();
        update(
            &conn,
            &TodoPatch {
                thread_id: Some(Some("session-1".into())),
                ..patch("todo-2")
            },
            21,
        )
        .unwrap();
        let reopened = update(
            &conn,
            &TodoPatch {
                completed: Some(false),
                ..patch("todo-1")
            },
            22,
        )
        .unwrap();
        assert_eq!(reopened.completed_at, None);
        assert_eq!(reopened.thread_id, None);
        assert_eq!(reopened.linked_at, None);
    }

    #[test]
    fn expected_thread_id_rejects_a_stale_write() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        create(&conn, &draft("todo-1", "First"), 10).unwrap();
        update(
            &conn,
            &TodoPatch {
                thread_id: Some(Some("session-1".into())),
                ..patch("todo-1")
            },
            20,
        )
        .unwrap();
        let stale = TodoPatch {
            thread_id: Some(None),
            expected_thread_id: Some(None),
            ..patch("todo-1")
        };
        assert!(update(&conn, &stale, 30).is_err());
        let current = TodoPatch {
            thread_id: Some(None),
            expected_thread_id: Some(Some("session-1".into())),
            ..patch("todo-1")
        };
        let unlinked = update(&conn, &current, 31).unwrap();
        assert_eq!(unlinked.thread_id, None);
        assert_eq!(unlinked.updated_at, 31);
    }

    #[test]
    fn linking_sets_linked_at_and_the_base_turn() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        create(&conn, &draft("todo-1", "First"), 10).unwrap();
        let linked = update(
            &conn,
            &TodoPatch {
                thread_id: Some(Some("session-1".into())),
                delegation_base_turn_id: Some(Some("turn-9".into())),
                ..patch("todo-1")
            },
            20,
        )
        .unwrap();
        assert_eq!(linked.thread_id.as_deref(), Some("session-1"));
        assert_eq!(linked.delegation_base_turn_id.as_deref(), Some("turn-9"));
        assert_eq!(linked.linked_at, Some(20));
        let relinked = update(
            &conn,
            &TodoPatch {
                thread_id: Some(Some("session-2".into())),
                ..patch("todo-1")
            },
            21,
        )
        .unwrap();
        assert_eq!(relinked.delegation_base_turn_id, None);
        assert_eq!(relinked.linked_at, Some(21));
    }

    #[test]
    fn deletes_a_todo_and_refuses_unknown_or_invalid_ids() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        create(&conn, &draft("todo-1", "First"), 10).unwrap();
        delete(&conn, "todo-1").unwrap();
        assert!(list(&conn).unwrap().is_empty());
        assert!(delete(&conn, "todo-1").is_ok());
        assert!(delete(&conn, "../escape").is_err());
        let missing = TodoPatch {
            title: Some("Nope".into()),
            ..patch("todo-404")
        };
        assert!(update(&conn, &missing, 1).is_err());
    }
}
