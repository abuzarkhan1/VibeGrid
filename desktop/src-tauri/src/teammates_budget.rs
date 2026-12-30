use std::process::Command;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Manager};

use crate::session_store::SessionStore;
use crate::teammates::{emit_teammate_event, now_ms};

pub(crate) fn ensure_budget_tables(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        r#"
CREATE TABLE IF NOT EXISTS teammate_usage_ledger (
  entry_id TEXT PRIMARY KEY,
  teammate_id TEXT NOT NULL,
  task_id TEXT,
  session_id TEXT NOT NULL,
  harness TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0.0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  outcome TEXT NOT NULL DEFAULT 'completed',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_teammate_usage_teammate ON teammate_usage_ledger(teammate_id, created_at);

CREATE TABLE IF NOT EXISTS teammate_budgets (
  teammate_id TEXT PRIMARY KEY,
  daily_limit_usd REAL,
  auto_pause INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS teammate_capabilities (
  teammate_id TEXT PRIMARY KEY,
  capabilities_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
"#,
    )
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordUsageInput {
    pub entry_id: Option<String>,
    pub teammate_id: String,
    pub task_id: Option<String>,
    pub session_id: String,
    pub harness: String,
    pub model: String,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cache_read_tokens: Option<i64>,
    pub cost_usd: f64,
    pub duration_ms: Option<i64>,
    pub outcome: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeammateBudget {
    pub teammate_id: String,
    pub daily_limit_usd: Option<f64>,
    pub auto_pause: bool,
    pub updated_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeammateUsageSummary {
    pub teammate_id: String,
    pub spent_today_usd: f64,
    pub spent_total_usd: f64,
    pub input_tokens_today: i64,
    pub output_tokens_today: i64,
    pub runs_total: i64,
    pub runs_succeeded: i64,
    pub avg_duration_ms: i64,
    pub daily_limit_usd: Option<f64>,
    pub auto_pause: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeammateCapabilities {
    pub can_write_files: bool,
    pub can_run_shell: bool,
    pub can_use_browser: bool,
    pub can_git_push: bool,
    pub enforce_path_scope: bool,
}

impl Default for TeammateCapabilities {
    fn default() -> Self {
        Self {
            can_write_files: true,
            can_run_shell: true,
            can_use_browser: true,
            can_git_push: false,
            enforce_path_scope: false,
        }
    }
}

pub fn start_of_utc_day_ms(now: i64) -> i64 {
    let day_ms = 86_400_000i64;
    now - now.rem_euclid(day_ms)
}

pub(crate) fn record_usage_db(
    conn: &Connection,
    input: &RecordUsageInput,
    at: i64,
) -> Result<(), String> {
    ensure_budget_tables(conn).map_err(|e| e.to_string())?;
    let entry_id = input
        .entry_id
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("use-{}", uuid::Uuid::new_v4()));
    let cost = if input.cost_usd.is_finite() && input.cost_usd >= 0.0 {
        input.cost_usd
    } else {
        0.0
    };
    conn.execute(
        "INSERT OR REPLACE INTO teammate_usage_ledger (
           entry_id, teammate_id, task_id, session_id, harness, model,
           input_tokens, output_tokens, cache_read_tokens, cost_usd, duration_ms, outcome, created_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
        params![
            entry_id,
            input.teammate_id,
            input.task_id,
            input.session_id,
            input.harness,
            input.model,
            input.input_tokens.max(0),
            input.output_tokens.max(0),
            input.cache_read_tokens.unwrap_or(0).max(0),
            cost,
            input.duration_ms.unwrap_or(0).max(0),
            input.outcome.as_deref().unwrap_or("completed"),
            at,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub(crate) fn load_usage_summary_db(
    conn: &Connection,
    teammate_id: &str,
    now: i64,
) -> Result<TeammateUsageSummary, String> {
    ensure_budget_tables(conn).map_err(|e| e.to_string())?;
    let day_start = start_of_utc_day_ms(now);
    let (spent_today, in_today, out_today): (f64, i64, i64) = conn
        .query_row(
            "SELECT COALESCE(SUM(cost_usd), 0.0), COALESCE(SUM(input_tokens), 0), COALESCE(SUM(output_tokens), 0)
             FROM teammate_usage_ledger
             WHERE teammate_id = ?1 AND created_at >= ?2",
            params![teammate_id, day_start],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(|e| e.to_string())?;

    let (spent_total, runs_total, runs_succeeded, avg_duration): (f64, i64, i64, f64) = conn
        .query_row(
            "SELECT COALESCE(SUM(cost_usd), 0.0),
                    COUNT(*),
                    COALESCE(SUM(CASE WHEN outcome = 'completed' THEN 1 ELSE 0 END), 0),
                    COALESCE(AVG(NULLIF(duration_ms, 0)), 0.0)
             FROM teammate_usage_ledger
             WHERE teammate_id = ?1",
            params![teammate_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .map_err(|e| e.to_string())?;

    let budget: Option<(Option<f64>, i64)> = conn
        .query_row(
            "SELECT daily_limit_usd, auto_pause FROM teammate_budgets WHERE teammate_id = ?1",
            params![teammate_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;

    Ok(TeammateUsageSummary {
        teammate_id: teammate_id.to_string(),
        spent_today_usd: spent_today,
        spent_total_usd: spent_total,
        input_tokens_today: in_today,
        output_tokens_today: out_today,
        runs_total,
        runs_succeeded,
        avg_duration_ms: avg_duration.round() as i64,
        daily_limit_usd: budget.as_ref().and_then(|b| b.0),
        auto_pause: budget.map(|b| b.1 != 0).unwrap_or(true),
    })
}

pub(crate) fn set_budget_db(
    conn: &Connection,
    teammate_id: &str,
    daily_limit_usd: Option<f64>,
    auto_pause: bool,
    at: i64,
) -> Result<TeammateBudget, String> {
    ensure_budget_tables(conn).map_err(|e| e.to_string())?;
    let clean_limit = daily_limit_usd.filter(|v| v.is_finite() && *v > 0.0);
    conn.execute(
        "INSERT INTO teammate_budgets (teammate_id, daily_limit_usd, auto_pause, updated_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(teammate_id) DO UPDATE SET
           daily_limit_usd = excluded.daily_limit_usd,
           auto_pause = excluded.auto_pause,
           updated_at = excluded.updated_at",
        params![teammate_id, clean_limit, if auto_pause { 1 } else { 0 }, at],
    )
    .map_err(|e| e.to_string())?;
    Ok(TeammateBudget {
        teammate_id: teammate_id.to_string(),
        daily_limit_usd: clean_limit,
        auto_pause,
        updated_at: at,
    })
}

pub(crate) fn get_capabilities_db(
    conn: &Connection,
    teammate_id: &str,
) -> Result<TeammateCapabilities, String> {
    ensure_budget_tables(conn).map_err(|e| e.to_string())?;
    let raw: Option<String> = conn
        .query_row(
            "SELECT capabilities_json FROM teammate_capabilities WHERE teammate_id = ?1",
            params![teammate_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    Ok(raw
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default())
}

pub(crate) fn set_capabilities_db(
    conn: &Connection,
    teammate_id: &str,
    capabilities: &TeammateCapabilities,
    at: i64,
) -> Result<TeammateCapabilities, String> {
    ensure_budget_tables(conn).map_err(|e| e.to_string())?;
    let json_text = serde_json::to_string(capabilities).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO teammate_capabilities (teammate_id, capabilities_json, updated_at)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(teammate_id) DO UPDATE SET
           capabilities_json = excluded.capabilities_json,
           updated_at = excluded.updated_at",
        params![teammate_id, json_text, at],
    )
    .map_err(|e| e.to_string())?;
    Ok(capabilities.clone())
}

fn push_blocked_for_session_db(conn: &Connection, session_id: &str) -> bool {
    crate::teammates_mcp_acl::resolve_teammate_id_for_session(conn, session_id)
        .and_then(|id| get_capabilities_db(conn, &id).ok())
        .is_some_and(|caps| !caps.can_git_push)
}

fn block_git_push(cmd: &mut Command, configured: usize) {
    cmd.env("GIT_CONFIG_COUNT", (configured + 1).to_string())
        .env(
            format!("GIT_CONFIG_KEY_{configured}"),
            "url.crew-push-disabled-use-the-ship-pr-card::.pushInsteadOf",
        )
        .env(format!("GIT_CONFIG_VALUE_{configured}"), "");
}

pub(crate) fn apply_push_guard(app: &AppHandle, session_id: &str, cmd: &mut Command) {
    let Some(store) = app.try_state::<SessionStore>() else {
        return;
    };
    let blocked = store
        .lock_conn()
        .is_ok_and(|conn| push_blocked_for_session_db(&conn, session_id));
    if blocked {
        let configured = std::env::var("GIT_CONFIG_COUNT")
            .ok()
            .and_then(|n| n.parse().ok())
            .unwrap_or(0);
        block_git_push(cmd, configured);
    }
}

#[tauri::command]
pub fn teammates_record_usage(app: AppHandle, input: RecordUsageInput) -> Result<(), String> {
    let at = now_ms();
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    record_usage_db(&conn, &input, at)?;
    emit_teammate_event(
        &app,
        json!({ "kind": "usage-recorded", "teammateId": input.teammate_id, "at": at }),
    );
    Ok(())
}

#[tauri::command]
pub fn teammates_usage_summary(
    app: AppHandle,
    teammate_id: Option<String>,
) -> Result<Vec<TeammateUsageSummary>, String> {
    let now = now_ms();
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    ensure_budget_tables(&conn).map_err(|e| e.to_string())?;
    if let Some(id) = teammate_id {
        return Ok(vec![load_usage_summary_db(&conn, &id, now)?]);
    }
    let mut stmt = conn
        .prepare("SELECT id FROM teammate_profiles ORDER BY created_at ASC")
        .map_err(|e| e.to_string())?;
    let ids: Vec<String> = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .collect();
    let mut out = Vec::with_capacity(ids.len());
    for id in ids {
        out.push(load_usage_summary_db(&conn, &id, now)?);
    }
    Ok(out)
}

#[tauri::command]
pub fn teammates_set_budget(
    app: AppHandle,
    teammate_id: String,
    daily_limit_usd: Option<f64>,
    auto_pause: Option<bool>,
) -> Result<TeammateBudget, String> {
    let at = now_ms();
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    let saved = set_budget_db(
        &conn,
        &teammate_id,
        daily_limit_usd,
        auto_pause.unwrap_or(true),
        at,
    )?;
    emit_teammate_event(
        &app,
        json!({ "kind": "budget-updated", "teammateId": teammate_id, "at": at }),
    );
    Ok(saved)
}

#[tauri::command]
pub fn teammates_get_capabilities(
    app: AppHandle,
    teammate_id: String,
) -> Result<TeammateCapabilities, String> {
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    get_capabilities_db(&conn, &teammate_id)
}

#[tauri::command]
pub fn teammates_set_capabilities(
    app: AppHandle,
    teammate_id: String,
    capabilities: TeammateCapabilities,
) -> Result<TeammateCapabilities, String> {
    let at = now_ms();
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn()?;
    let saved = set_capabilities_db(&conn, &teammate_id, &capabilities, at)?;
    emit_teammate_event(
        &app,
        json!({ "kind": "capabilities-updated", "teammateId": teammate_id, "at": at }),
    );
    Ok(saved)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn push_guard_refuses_push_but_leaves_fetch_and_commit_alone() {
        let root = std::env::temp_dir().join(format!("vg-push-guard-{}", uuid::Uuid::new_v4()));
        let remote = root.join("remote.git");
        let work = root.join("work");
        std::fs::create_dir_all(&work).unwrap();
        let git = |guarded: bool, args: &[&str]| {
            let mut cmd = Command::new("git");
            cmd.current_dir(&work).args(args);
            if guarded {
                block_git_push(&mut cmd, 0);
            }
            cmd.output().unwrap()
        };
        let remote_path = remote.to_string_lossy().to_string();
        assert!(git(false, &["init", "--bare", &remote_path])
            .status
            .success());
        assert!(git(false, &["init", "-b", "main"]).status.success());
        assert!(git(false, &["remote", "add", "origin", &remote_path])
            .status
            .success());
        let commit = [
            "-c",
            "user.email=t@example.com",
            "-c",
            "user.name=T",
            "commit",
            "--allow-empty",
            "-m",
            "one",
        ];
        assert!(git(true, &commit).status.success());
        let refused = git(true, &["push", "origin", "main"]);
        assert!(!refused.status.success());
        assert!(String::from_utf8_lossy(&refused.stderr).contains("crew-push-disabled"));
        assert!(git(true, &["fetch", "origin"]).status.success());
        assert!(git(false, &["push", "origin", "main"]).status.success());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn push_guard_follows_the_owning_teammate() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE teammate_profiles (id TEXT, session_id TEXT);
             CREATE TABLE teammate_tasks (teammate_id TEXT, worker_session_id TEXT);
             CREATE TABLE teammate_side_threads (teammate_id TEXT, session_id TEXT);
             INSERT INTO teammate_profiles VALUES ('mate', 'chat');
             INSERT INTO teammate_tasks VALUES ('mate', 'worker');",
        )
        .unwrap();
        assert!(push_blocked_for_session_db(&conn, "chat"));
        assert!(push_blocked_for_session_db(&conn, "worker"));
        assert!(!push_blocked_for_session_db(&conn, "someone-else"));
        let caps = TeammateCapabilities {
            can_git_push: true,
            ..Default::default()
        };
        set_capabilities_db(&conn, "mate", &caps, 1).unwrap();
        assert!(!push_blocked_for_session_db(&conn, "worker"));
    }

    #[test]
    fn records_usage_computes_daily_rollup_and_persists_budget_and_capabilities() {
        let conn = Connection::open_in_memory().unwrap();
        ensure_budget_tables(&conn).unwrap();
        let day = 1_766_016_000_000i64;
        record_usage_db(
            &conn,
            &RecordUsageInput {
                entry_id: Some("e1".into()),
                teammate_id: "mate-1".into(),
                task_id: Some("t1".into()),
                session_id: "s1".into(),
                harness: "codex".into(),
                model: "gpt-5".into(),
                input_tokens: 10_000,
                output_tokens: 2_000,
                cache_read_tokens: Some(4_000),
                cost_usd: 0.15,
                duration_ms: Some(30_000),
                outcome: Some("completed".into()),
            },
            day + 10_000,
        )
        .unwrap();
        record_usage_db(
            &conn,
            &RecordUsageInput {
                entry_id: Some("e2".into()),
                teammate_id: "mate-1".into(),
                task_id: None,
                session_id: "s1".into(),
                harness: "codex".into(),
                model: "gpt-5".into(),
                input_tokens: 5_000,
                output_tokens: 1_000,
                cache_read_tokens: None,
                cost_usd: 0.25,
                duration_ms: Some(50_000),
                outcome: Some("failed".into()),
            },
            day - 100_000,
        )
        .unwrap();
        set_budget_db(&conn, "mate-1", Some(5.0), true, day).unwrap();

        let summary = load_usage_summary_db(&conn, "mate-1", day + 20_000).unwrap();
        assert!((summary.spent_today_usd - 0.15).abs() < 1e-6);
        assert!((summary.spent_total_usd - 0.40).abs() < 1e-6);
        assert_eq!(summary.runs_total, 2);
        assert_eq!(summary.runs_succeeded, 1);
        assert_eq!(summary.avg_duration_ms, 40_000);
        assert_eq!(summary.daily_limit_usd, Some(5.0));

        let caps = TeammateCapabilities {
            can_write_files: true,
            can_run_shell: false,
            can_use_browser: false,
            can_git_push: false,
            enforce_path_scope: true,
        };
        set_capabilities_db(&conn, "mate-1", &caps, day).unwrap();
        assert_eq!(get_capabilities_db(&conn, "mate-1").unwrap(), caps);
    }
}
