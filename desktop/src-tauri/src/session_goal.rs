use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::session_store::{now_millis, validate_id, SessionStore};

const GOAL_MAX: usize = 4_000;
const GOAL_BLOCKED_LIMIT: i64 = 3;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SessionGoalOutcome {
    Active,
    Achieved,
    Blocked,
}

impl SessionGoalOutcome {
    fn as_str(self) -> &'static str {
        match self {
            Self::Active => "active",
            Self::Achieved => "achieved",
            Self::Blocked => "blocked",
        }
    }
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SessionGoalSignal {
    Achieved,
    Blocked,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionGoal {
    pub session_id: String,
    pub goal: String,
    pub started_at: i64,
    pub paused_at: Option<i64>,
    pub updated_at: i64,
    pub outcome: SessionGoalOutcome,
    pub blocked_turns: i64,
    pub outcome_at: Option<i64>,
}

pub fn ensure_table(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS session_goals (
           session_id TEXT PRIMARY KEY,
           goal TEXT NOT NULL,
           started_at INTEGER NOT NULL,
           paused_at INTEGER,
           updated_at INTEGER NOT NULL,
           outcome TEXT NOT NULL DEFAULT 'active',
           blocked_turns INTEGER NOT NULL DEFAULT 0,
           outcome_at INTEGER
         );",
    )?;
    for (column, declaration) in [
        ("outcome", "TEXT NOT NULL DEFAULT 'active'"),
        ("blocked_turns", "INTEGER NOT NULL DEFAULT 0"),
        ("outcome_at", "INTEGER"),
    ] {
        let present: i64 = conn.query_row(
            "SELECT COUNT(*) FROM pragma_table_info('session_goals') WHERE name = ?1",
            params![column],
            |row| row.get(0),
        )?;
        if present == 0 {
            conn.execute(
                &format!("ALTER TABLE session_goals ADD COLUMN {column} {declaration}"),
                [],
            )?;
        }
    }
    Ok(())
}

fn get(conn: &Connection, session_id: &str) -> Result<Option<SessionGoal>, String> {
    validate_id(session_id, "session")?;
    conn.query_row(
        "SELECT session_id, goal, started_at, paused_at, updated_at,
                outcome, blocked_turns, outcome_at
           FROM session_goals WHERE session_id = ?1",
        params![session_id],
        |row| {
            let outcome = match row.get::<_, String>(5)?.as_str() {
                "active" => SessionGoalOutcome::Active,
                "achieved" => SessionGoalOutcome::Achieved,
                "blocked" => SessionGoalOutcome::Blocked,
                _ => return Err(rusqlite::Error::InvalidQuery),
            };
            Ok(SessionGoal {
                session_id: row.get(0)?,
                goal: row.get(1)?,
                started_at: row.get(2)?,
                paused_at: row.get(3)?,
                updated_at: row.get(4)?,
                outcome,
                blocked_turns: row.get(6)?,
                outcome_at: row.get(7)?,
            })
        },
    )
    .optional()
    .map_err(|error| error.to_string())
}

fn set(conn: &Connection, session_id: &str, goal: &str, now: i64) -> Result<SessionGoal, String> {
    validate_id(session_id, "session")?;
    let goal = goal.trim();
    if goal.is_empty() {
        return Err("Enter a goal first".into());
    }
    if goal.chars().count() > GOAL_MAX {
        return Err("Goal is too large".into());
    }
    conn.execute(
        "INSERT INTO session_goals
           (session_id, goal, started_at, paused_at, updated_at,
            outcome, blocked_turns, outcome_at)
         VALUES (?1, ?2, ?3, NULL, ?3, 'active', 0, NULL)
         ON CONFLICT(session_id) DO UPDATE
           SET goal = excluded.goal,
               started_at = excluded.started_at,
               paused_at = NULL,
               updated_at = excluded.updated_at,
               outcome = 'active',
               blocked_turns = 0,
               outcome_at = NULL",
        params![session_id, goal, now],
    )
    .map_err(|error| error.to_string())?;
    Ok(SessionGoal {
        session_id: session_id.to_string(),
        goal: goal.to_string(),
        started_at: now,
        paused_at: None,
        updated_at: now,
        outcome: SessionGoalOutcome::Active,
        blocked_turns: 0,
        outcome_at: None,
    })
}

/// Pausing stamps the first pause and freezes it; resuming rebases the start
/// so time spent paused is not counted against the goal.
fn set_paused(
    conn: &Connection,
    session_id: &str,
    paused: bool,
    now: i64,
) -> Result<Option<SessionGoal>, String> {
    validate_id(session_id, "session")?;
    let Some(current) = get(conn, session_id)? else {
        return Ok(None);
    };
    let next = if paused {
        if current.paused_at.is_some() {
            return Ok(Some(current));
        }
        SessionGoal {
            paused_at: Some(now),
            updated_at: now,
            ..current
        }
    } else if current.outcome == SessionGoalOutcome::Blocked {
        let started_at = current
            .paused_at
            .map(|paused_at| current.started_at + (now - paused_at).max(0))
            .unwrap_or(current.started_at);
        SessionGoal {
            started_at,
            paused_at: None,
            updated_at: now,
            outcome: SessionGoalOutcome::Active,
            blocked_turns: 0,
            outcome_at: None,
            ..current
        }
    } else if current.outcome == SessionGoalOutcome::Achieved {
        return Ok(Some(current));
    } else {
        let Some(paused_at) = current.paused_at else {
            return Ok(Some(current));
        };
        SessionGoal {
            started_at: current.started_at + (now - paused_at).max(0),
            paused_at: None,
            updated_at: now,
            ..current
        }
    };
    conn.execute(
        "UPDATE session_goals
            SET started_at = ?2, paused_at = ?3, updated_at = ?4,
                outcome = ?5, blocked_turns = ?6, outcome_at = ?7
          WHERE session_id = ?1",
        params![
            session_id,
            next.started_at,
            next.paused_at,
            next.updated_at,
            next.outcome.as_str(),
            next.blocked_turns,
            next.outcome_at
        ],
    )
    .map_err(|error| error.to_string())?;
    Ok(Some(next))
}

fn signal(
    conn: &Connection,
    session_id: &str,
    outcome: SessionGoalSignal,
    now: i64,
) -> Result<Option<SessionGoal>, String> {
    validate_id(session_id, "session")?;
    let Some(current) = get(conn, session_id)? else {
        return Ok(None);
    };
    if current.outcome == SessionGoalOutcome::Achieved
        || (current.outcome == SessionGoalOutcome::Blocked
            && matches!(outcome, SessionGoalSignal::Blocked))
    {
        return Ok(Some(current));
    }
    let next = match outcome {
        SessionGoalSignal::Achieved => SessionGoal {
            outcome: SessionGoalOutcome::Achieved,
            outcome_at: Some(now),
            updated_at: now,
            ..current
        },
        SessionGoalSignal::Blocked => {
            let blocked_turns = current.blocked_turns.saturating_add(1);
            SessionGoal {
                outcome: if blocked_turns >= GOAL_BLOCKED_LIMIT {
                    SessionGoalOutcome::Blocked
                } else {
                    SessionGoalOutcome::Active
                },
                blocked_turns,
                outcome_at: Some(now),
                updated_at: now,
                ..current
            }
        }
    };
    conn.execute(
        "UPDATE session_goals
            SET outcome = ?2, blocked_turns = ?3, outcome_at = ?4, updated_at = ?5
          WHERE session_id = ?1",
        params![
            session_id,
            next.outcome.as_str(),
            next.blocked_turns,
            next.outcome_at,
            next.updated_at
        ],
    )
    .map_err(|error| error.to_string())?;
    Ok(Some(next))
}

fn clear(conn: &Connection, session_id: &str) -> Result<(), String> {
    validate_id(session_id, "session")?;
    conn.execute(
        "DELETE FROM session_goals WHERE session_id = ?1",
        params![session_id],
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command(async)]
pub fn session_goal_get(
    store: State<'_, SessionStore>,
    session_id: String,
) -> Result<Option<SessionGoal>, String> {
    let conn = store.lock_conn()?;
    get(&conn, &session_id)
}

#[tauri::command(async)]
pub fn session_goal_set(
    store: State<'_, SessionStore>,
    session_id: String,
    goal: String,
) -> Result<SessionGoal, String> {
    let conn = store.lock_conn()?;
    set(&conn, &session_id, &goal, now_millis())
}

#[tauri::command(async)]
pub fn session_goal_set_paused(
    store: State<'_, SessionStore>,
    session_id: String,
    paused: bool,
) -> Result<Option<SessionGoal>, String> {
    let conn = store.lock_conn()?;
    set_paused(&conn, &session_id, paused, now_millis())
}

#[tauri::command(async)]
pub fn session_goal_signal(
    store: State<'_, SessionStore>,
    session_id: String,
    outcome: SessionGoalSignal,
) -> Result<Option<SessionGoal>, String> {
    let conn = store.lock_conn()?;
    signal(&conn, &session_id, outcome, now_millis())
}

#[tauri::command(async)]
pub fn session_goal_clear(
    store: State<'_, SessionStore>,
    session_id: String,
) -> Result<(), String> {
    let conn = store.lock_conn()?;
    clear(&conn, &session_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::session_store::SessionStore;

    fn store() -> SessionStore {
        SessionStore::open_in_memory().unwrap()
    }

    #[test]
    fn migrate_creates_session_goals_table() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let table: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master
                 WHERE type = 'table' AND name = 'session_goals'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(table, 1);
    }

    #[test]
    fn migration_adds_outcome_fields_without_losing_legacy_goals() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        conn.execute_batch(
            "DROP TABLE session_goals;
             CREATE TABLE session_goals (
               session_id TEXT PRIMARY KEY,
               goal TEXT NOT NULL,
               started_at INTEGER NOT NULL,
               paused_at INTEGER,
               updated_at INTEGER NOT NULL
             );
             INSERT INTO session_goals (session_id, goal, started_at, paused_at, updated_at)
             VALUES ('session-1', 'Legacy goal', 100, 150, 200);",
        )
        .unwrap();

        ensure_table(&conn).unwrap();
        ensure_table(&conn).unwrap();

        let migrated = get(&conn, "session-1").unwrap().unwrap();
        assert_eq!(migrated.session_id, "session-1");
        assert_eq!(migrated.goal, "Legacy goal");
        assert_eq!(migrated.started_at, 100);
        assert_eq!(migrated.paused_at, Some(150));
        assert_eq!(migrated.updated_at, 200);
        assert_eq!(migrated.outcome, SessionGoalOutcome::Active);
        assert_eq!(migrated.blocked_turns, 0);
        assert_eq!(migrated.outcome_at, None);
        assert_eq!(
            serde_json::to_value(migrated).unwrap(),
            serde_json::json!({
                "sessionId": "session-1",
                "goal": "Legacy goal",
                "startedAt": 100,
                "pausedAt": 150,
                "updatedAt": 200,
                "outcome": "active",
                "blockedTurns": 0,
                "outcomeAt": null
            })
        );
    }

    #[test]
    fn get_returns_none_until_a_goal_is_set() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        assert_eq!(get(&conn, "session-1").unwrap(), None);
    }

    #[test]
    fn set_then_get_round_trips_the_objective() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let written = set(&conn, "session-1", "Ship the goal bar", 1_700_000_000_000).unwrap();
        assert_eq!(written.session_id, "session-1");
        assert_eq!(written.goal, "Ship the goal bar");
        assert_eq!(written.started_at, 1_700_000_000_000);
        assert_eq!(written.paused_at, None);
        assert_eq!(written.updated_at, 1_700_000_000_000);
        assert_eq!(written.outcome, SessionGoalOutcome::Active);
        assert_eq!(written.blocked_turns, 0);
        assert_eq!(written.outcome_at, None);
        assert_eq!(get(&conn, "session-1").unwrap(), Some(written.clone()));
        let serialized = serde_json::to_value(written).unwrap();
        assert_eq!(serialized["outcome"], "active");
        assert_eq!(serialized["blockedTurns"], 0);
        assert_eq!(serialized["outcomeAt"], serde_json::Value::Null);
    }

    #[test]
    fn set_rejects_blank_goals() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        assert!(set(&conn, "session-1", "", 1).is_err());
        assert!(set(&conn, "session-1", "   \n\t", 1).is_err());
        assert_eq!(get(&conn, "session-1").unwrap(), None);
    }

    #[test]
    fn set_trims_surrounding_whitespace() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        let written = set(&conn, "session-1", "  finish the port  ", 1).unwrap();
        assert_eq!(written.goal, "finish the port");
    }

    #[test]
    fn set_accepts_goals_at_the_limit_and_counts_characters() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        assert!(set(&conn, "session-1", &"a".repeat(GOAL_MAX), 1).is_ok());
        assert!(set(&conn, "session-2", &"a".repeat(GOAL_MAX + 1), 1).is_err());
        // Two bytes per character: a byte cap would reject text the caller
        // measured as within the limit.
        assert!(set(&conn, "session-3", &"é".repeat(GOAL_MAX), 1).is_ok());
    }

    #[test]
    fn replacing_the_goal_restarts_the_clock_and_clears_the_pause() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        set(&conn, "session-1", "first", 1).unwrap();
        set_paused(&conn, "session-1", true, 5).unwrap();
        let replaced = set(&conn, "session-1", "second", 9).unwrap();
        assert_eq!(replaced.goal, "second");
        assert_eq!(replaced.started_at, 9);
        assert_eq!(replaced.paused_at, None);
        assert_eq!(replaced.updated_at, 9);
    }

    #[test]
    fn pause_stamps_the_first_pause_and_keeps_it() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        set(&conn, "session-1", "goal", 1).unwrap();
        let paused = set_paused(&conn, "session-1", true, 5).unwrap().unwrap();
        assert_eq!(paused.paused_at, Some(5));
        let again = set_paused(&conn, "session-1", true, 8).unwrap().unwrap();
        assert_eq!(again.paused_at, Some(5));
        assert_eq!(again.updated_at, 5);
    }

    #[test]
    fn resume_rebases_the_start_so_paused_time_is_not_counted() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        set(&conn, "session-1", "goal", 1_000).unwrap();
        set_paused(&conn, "session-1", true, 5_000).unwrap();
        let resumed = set_paused(&conn, "session-1", false, 9_000)
            .unwrap()
            .unwrap();
        assert_eq!(resumed.started_at, 5_000);
        assert_eq!(resumed.paused_at, None);
        assert_eq!(resumed.updated_at, 9_000);
    }

    #[test]
    fn resuming_a_running_goal_changes_nothing() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        set(&conn, "session-1", "goal", 1_000).unwrap();
        let resumed = set_paused(&conn, "session-1", false, 9_000)
            .unwrap()
            .unwrap();
        assert_eq!(resumed.started_at, 1_000);
        assert_eq!(resumed.paused_at, None);
        assert_eq!(resumed.updated_at, 1_000);
    }

    #[test]
    fn pausing_or_resuming_a_missing_goal_returns_none() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        assert_eq!(set_paused(&conn, "session-1", true, 5).unwrap(), None);
        assert_eq!(set_paused(&conn, "session-1", false, 5).unwrap(), None);
    }

    #[test]
    fn goals_are_scoped_per_session() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        set(&conn, "session-1", "one", 1).unwrap();
        set(&conn, "session-2", "two", 2).unwrap();
        assert_eq!(get(&conn, "session-1").unwrap().unwrap().goal, "one");
        assert_eq!(get(&conn, "session-2").unwrap().unwrap().goal, "two");
        set_paused(&conn, "session-2", true, 3).unwrap();
        assert_eq!(get(&conn, "session-1").unwrap().unwrap().paused_at, None);
    }

    #[test]
    fn signaling_a_missing_goal_returns_none() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        assert_eq!(
            signal(&conn, "session-1", SessionGoalSignal::Achieved, 5).unwrap(),
            None
        );
        assert_eq!(
            signal(&conn, "session-1", SessionGoalSignal::Blocked, 5).unwrap(),
            None
        );
    }

    #[test]
    fn achieved_is_idempotent_and_preserves_the_blocked_count() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        set(&conn, "session-1", "goal", 1).unwrap();
        signal(&conn, "session-1", SessionGoalSignal::Blocked, 5).unwrap();

        let achieved = signal(&conn, "session-1", SessionGoalSignal::Achieved, 10)
            .unwrap()
            .unwrap();
        assert_eq!(achieved.outcome, SessionGoalOutcome::Achieved);
        assert_eq!(achieved.blocked_turns, 1);
        assert_eq!(achieved.outcome_at, Some(10));
        assert_eq!(achieved.updated_at, 10);
        assert_eq!(get(&conn, "session-1").unwrap(), Some(achieved.clone()));

        let repeated = signal(&conn, "session-1", SessionGoalSignal::Achieved, 20)
            .unwrap()
            .unwrap();
        assert_eq!(repeated, achieved);
        let blocked_after_achievement = signal(&conn, "session-1", SessionGoalSignal::Blocked, 30)
            .unwrap()
            .unwrap();
        assert_eq!(blocked_after_achievement, achieved);
    }

    #[test]
    fn blocked_signals_allow_two_retries_before_becoming_terminal() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        set(&conn, "session-1", "goal", 1).unwrap();

        let first = signal(&conn, "session-1", SessionGoalSignal::Blocked, 10)
            .unwrap()
            .unwrap();
        assert_eq!(first.outcome, SessionGoalOutcome::Active);
        assert_eq!(first.blocked_turns, 1);
        assert_eq!(first.outcome_at, Some(10));
        assert_eq!(first.updated_at, 10);

        let second = signal(&conn, "session-1", SessionGoalSignal::Blocked, 20)
            .unwrap()
            .unwrap();
        assert_eq!(second.outcome, SessionGoalOutcome::Active);
        assert_eq!(second.blocked_turns, 2);
        assert_eq!(second.outcome_at, Some(20));
        assert_eq!(second.updated_at, 20);

        let third = signal(&conn, "session-1", SessionGoalSignal::Blocked, 30)
            .unwrap()
            .unwrap();
        assert_eq!(third.outcome, SessionGoalOutcome::Blocked);
        assert_eq!(third.blocked_turns, 3);
        assert_eq!(third.outcome_at, Some(30));
        assert_eq!(third.updated_at, 30);
        assert_eq!(get(&conn, "session-1").unwrap(), Some(third.clone()));

        let repeated = signal(&conn, "session-1", SessionGoalSignal::Blocked, 40)
            .unwrap()
            .unwrap();
        assert_eq!(repeated, third);
    }

    #[test]
    fn replacing_a_terminal_goal_resets_its_outcome() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        set(&conn, "session-1", "first", 1).unwrap();
        signal(&conn, "session-1", SessionGoalSignal::Blocked, 2).unwrap();
        signal(&conn, "session-1", SessionGoalSignal::Blocked, 3).unwrap();
        signal(&conn, "session-1", SessionGoalSignal::Blocked, 4).unwrap();

        let replacement = set(&conn, "session-1", "second", 9).unwrap();
        assert_eq!(replacement.outcome, SessionGoalOutcome::Active);
        assert_eq!(replacement.blocked_turns, 0);
        assert_eq!(replacement.outcome_at, None);
        assert_eq!(get(&conn, "session-1").unwrap(), Some(replacement));
    }

    #[test]
    fn resuming_a_paused_blocked_goal_reactivates_and_resets_it() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        set(&conn, "session-1", "goal", 1).unwrap();
        signal(&conn, "session-1", SessionGoalSignal::Blocked, 2).unwrap();
        signal(&conn, "session-1", SessionGoalSignal::Blocked, 3).unwrap();
        signal(&conn, "session-1", SessionGoalSignal::Blocked, 4).unwrap();

        let paused = set_paused(&conn, "session-1", true, 5).unwrap().unwrap();
        assert_eq!(paused.outcome, SessionGoalOutcome::Blocked);
        assert_eq!(paused.blocked_turns, 3);
        assert_eq!(paused.outcome_at, Some(4));
        assert_eq!(paused.paused_at, Some(5));

        let resumed = set_paused(&conn, "session-1", false, 9).unwrap().unwrap();
        assert_eq!(resumed.outcome, SessionGoalOutcome::Active);
        assert_eq!(resumed.blocked_turns, 0);
        assert_eq!(resumed.outcome_at, None);
        assert_eq!(resumed.paused_at, None);
        assert_eq!(resumed.started_at, 5);
        assert_eq!(resumed.updated_at, 9);
    }

    #[test]
    fn explicit_resume_reactivates_an_unpaused_blocked_goal() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        set(&conn, "session-1", "goal", 1).unwrap();
        signal(&conn, "session-1", SessionGoalSignal::Blocked, 2).unwrap();
        signal(&conn, "session-1", SessionGoalSignal::Blocked, 3).unwrap();
        signal(&conn, "session-1", SessionGoalSignal::Blocked, 4).unwrap();

        let resumed = set_paused(&conn, "session-1", false, 9).unwrap().unwrap();
        assert_eq!(resumed.outcome, SessionGoalOutcome::Active);
        assert_eq!(resumed.blocked_turns, 0);
        assert_eq!(resumed.outcome_at, None);
        assert_eq!(resumed.started_at, 1);
        assert_eq!(resumed.updated_at, 9);
    }

    #[test]
    fn an_achieved_goal_cannot_be_reactivated_by_resume() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        set(&conn, "session-1", "goal", 1).unwrap();
        signal(&conn, "session-1", SessionGoalSignal::Achieved, 5).unwrap();

        let paused = set_paused(&conn, "session-1", true, 10).unwrap().unwrap();
        assert_eq!(paused.outcome, SessionGoalOutcome::Achieved);
        assert_eq!(paused.outcome_at, Some(5));
        let resumed = set_paused(&conn, "session-1", false, 20).unwrap().unwrap();
        assert_eq!(resumed.outcome, SessionGoalOutcome::Achieved);
        assert_eq!(resumed.blocked_turns, 0);
        assert_eq!(resumed.outcome_at, Some(5));
    }

    #[test]
    fn pausing_and_resuming_an_active_goal_preserves_blocked_progress() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        set(&conn, "session-1", "goal", 1).unwrap();
        signal(&conn, "session-1", SessionGoalSignal::Blocked, 5).unwrap();

        let paused = set_paused(&conn, "session-1", true, 10).unwrap().unwrap();
        assert_eq!(paused.outcome, SessionGoalOutcome::Active);
        assert_eq!(paused.blocked_turns, 1);
        assert_eq!(paused.outcome_at, Some(5));
        let resumed = set_paused(&conn, "session-1", false, 20).unwrap().unwrap();
        assert_eq!(resumed.outcome, SessionGoalOutcome::Active);
        assert_eq!(resumed.blocked_turns, 1);
        assert_eq!(resumed.outcome_at, Some(5));
    }

    #[test]
    fn clear_removes_the_goal() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        set(&conn, "session-1", "goal", 1).unwrap();
        clear(&conn, "session-1").unwrap();
        assert_eq!(get(&conn, "session-1").unwrap(), None);
        // Clearing again is not an error; the caller may race a stale view.
        clear(&conn, "session-1").unwrap();
    }

    #[test]
    fn rejects_invalid_session_ids() {
        let store = store();
        let conn = store.lock_conn().unwrap();
        assert!(set(&conn, "../escape", "goal", 1).is_err());
        assert!(get(&conn, "").is_err());
        assert!(set_paused(&conn, "../escape", true, 1).is_err());
        assert!(clear(&conn, "").is_err());
    }
}
