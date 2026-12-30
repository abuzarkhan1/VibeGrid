use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex, OnceLock};
use std::thread;
use std::time::Duration;

use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use vibegrid_app::teammates::memory_capture::{
    pending_capture_messages, plan_memory_capture, CaptureMessage, MemoryCapturePlan,
    MEMORY_CAPTURE_RETRY_MS,
};
use vibegrid_app::teammates::schedule::{initial_next_run_at, next_run_after};
use vibegrid_app::teammates::watch_gate::{
    branch_head_gate_value, daily_digest_gate_value, decide_watch_gate, describe_watch_gate,
    file_pattern_gate_value, local_day_key, pr_checks_gate_value, pr_comments_gate_value,
    probe_https_url, sha256_hex, url_gate_value, watch_gate_wake_note,
};
use vibegrid_app::teammates::{TeammateProfile, TeammateStatus, TeammateWatch};
use vibegrid_app::vibe::{habits, heartbeat};

use crate::session_store::SessionStore;
use crate::teammates::{
    emit_outbox_hint, emit_teammate_event, enqueue_outbox_db, ensure_main_db, load_cards_db,
    load_memory_cursor_db, load_profiles_db, load_tasks_db, load_watches_db, now_ms,
    save_card_and_emit, TeammateOutboxItem,
};
use crate::teammates_git::{
    fetch_pr_detail, inspect_ship_git_state, maybe_insert_merge_card_db, run_git, run_git_raw,
    ship_pr_window_refusal, task_cwd, task_pr_number, ShippedPr, SHIP_WINDOW_MS,
};
use crate::vibe::monos_root;

const SWEEP_TICK_MS: i64 = 10_000;
const WATCH_TICK_MS: i64 = 12_000;
const MEMORY_TICK_MS: i64 = 30_000;
const SHIP_TICK_MS: i64 = 20_000;
const PROACTIVE_TICK_MS: i64 = 30_000;
const HOUSEKEEPING_TICK_MS: i64 = 300_000;
const ONCE_BUSY_WAIT_TOLERANCE_MS: i64 = 60 * 60 * 1000;
const ONCE_BUSY_RETRY_MS: i64 = 30_000;
const PAUSED_DEFER_MS: i64 = 60_000;

pub(crate) struct SupervisorWakeSignal {
    seq: Mutex<u64>,
    cv: Condvar,
}

impl SupervisorWakeSignal {
    pub(crate) fn new() -> Self {
        Self {
            seq: Mutex::new(0),
            cv: Condvar::new(),
        }
    }

    pub(crate) fn notify(&self) {
        if let Ok(mut guard) = self.seq.lock() {
            *guard = guard.wrapping_add(1);
            self.cv.notify_all();
        }
    }

    pub(crate) fn wait_timeout(&self, seen: &mut u64, timeout: Duration) -> bool {
        let Ok(guard) = self.seq.lock() else {
            thread::sleep(timeout);
            return false;
        };
        if *guard != *seen {
            *seen = *guard;
            return true;
        }
        let Ok((after, _)) = self
            .cv
            .wait_timeout_while(guard, timeout, |seq| *seq == *seen)
        else {
            return false;
        };
        if *after != *seen {
            *seen = *after;
            true
        } else {
            false
        }
    }
}

fn global_wake_signal() -> &'static SupervisorWakeSignal {
    static WAKE: OnceLock<SupervisorWakeSignal> = OnceLock::new();
    WAKE.get_or_init(SupervisorWakeSignal::new)
}

pub(crate) fn notify_supervisor_wakeup() {
    global_wake_signal().notify();
}

#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct SessionActivity {
    pub busy: bool,
    pub last_activity_ms: i64,
}

fn activity_map() -> &'static Mutex<HashMap<String, SessionActivity>> {
    static MAP: OnceLock<Mutex<HashMap<String, SessionActivity>>> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

pub(crate) fn report_session_activity(session_id: &str, busy: bool, last_activity_ms: i64) {
    if session_id.trim().is_empty() {
        return;
    }
    if let Ok(mut map) = activity_map().lock() {
        let entry = map.entry(session_id.to_string()).or_default();
        entry.busy = busy;
        if last_activity_ms > entry.last_activity_ms {
            entry.last_activity_ms = last_activity_ms;
        }
    }
}

fn session_activity(session_id: &str) -> Option<SessionActivity> {
    activity_map()
        .lock()
        .ok()
        .and_then(|map| map.get(session_id).copied())
}

#[tauri::command]
pub fn teammates_report_session_activity(
    session_id: String,
    busy: bool,
    last_activity_ms: Option<i64>,
) -> Result<(), String> {
    report_session_activity(&session_id, busy, last_activity_ms.unwrap_or_else(now_ms));
    Ok(())
}

pub(crate) fn update_watch_runtime_db(
    conn: &rusqlite::Connection,
    watch_id: &str,
    gate_state: Option<&Value>,
    last_run_at: i64,
    next_run_at: Option<i64>,
    enabled: bool,
    last_outcome: &str,
) -> Result<Option<TeammateWatch>, String> {
    conn.execute(
        "UPDATE teammate_watches SET
           watch_gate_state_json = ?1,
           last_run_at = ?2,
           next_run_at = ?3,
           enabled = ?4,
           last_outcome = ?5,
           updated_at = ?6
         WHERE watch_id = ?7",
        params![
            gate_state.map(|v| v.to_string()),
            last_run_at,
            next_run_at,
            if enabled { 1 } else { 0 },
            last_outcome,
            now_ms(),
            watch_id,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(load_watches_db(conn, None)
        .into_iter()
        .find(|w| w.watch_id == watch_id))
}

fn with_conn<T>(app: &AppHandle, f: impl FnOnce(&rusqlite::Connection) -> T) -> Option<T> {
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn().ok()?;
    Some(f(&conn))
}

fn session_cwd_db(conn: &rusqlite::Connection, session_id: &str) -> Option<PathBuf> {
    conn.query_row(
        "SELECT cwd FROM sessions WHERE id = ?1",
        params![session_id],
        |r| r.get::<_, String>(0),
    )
    .optional()
    .ok()
    .flatten()
    .filter(|s| !s.trim().is_empty())
    .map(PathBuf::from)
}

fn gate_cwd(conn: &rusqlite::Connection, watch: &TeammateWatch, gate: &Value) -> Option<PathBuf> {
    for key in ["cwd", "projectPath", "workspaceRoot", "projectId"] {
        if let Some(raw) = gate
            .get(key)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| s.starts_with('/'))
        {
            let path = PathBuf::from(raw);
            if path.is_dir() {
                return Some(path);
            }
        }
    }
    if let Some(cwd) = session_cwd_db(conn, &watch.session_id) {
        if cwd.is_dir() {
            return Some(cwd);
        }
    }
    None
}

fn resolve_branch_gate_sha(cwd: &Path, gate: &Value) -> Result<String, String> {
    let branch = gate
        .get("branch")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let remote = gate
        .get("remote")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("origin")
        .to_string();
    if remote.starts_with('-')
        || remote.chars().any(char::is_whitespace)
        || !remote
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err("Invalid remote name in watch gate".to_string());
    }
    let branch_name = match branch {
        Some(b) => b,
        None => run_git(cwd, &["rev-parse", "--abbrev-ref", "HEAD"])?
            .trim()
            .to_string(),
    };
    if !crate::teammates_git::is_valid_branch_name(&branch_name) {
        return Err(format!("Invalid branch name: {branch_name}"));
    }
    if let Ok(out) = run_git_raw(
        cwd,
        &["ls-remote", &remote, &format!("refs/heads/{branch_name}")],
    ) {
        if let Some(sha) = out
            .lines()
            .next()
            .and_then(|line| line.split_whitespace().next())
            .filter(|s| s.len() >= 7 && s.chars().all(|c| c.is_ascii_hexdigit()))
        {
            return Ok(sha.to_string());
        }
    }
    let local_ref = format!("refs/remotes/{remote}/{branch_name}");
    run_git(cwd, &["rev-parse", &local_ref]).or_else(|_| run_git(cwd, &["rev-parse", &branch_name]))
}

pub(crate) fn observe_watch_gate_value(
    gate: &Value,
    cwd: Option<PathBuf>,
) -> Result<Value, String> {
    match gate.get("type").and_then(Value::as_str).unwrap_or("") {
        "url" => {
            let url = gate
                .get("url")
                .and_then(Value::as_str)
                .ok_or_else(|| "Watch gate is missing a URL".to_string())?;
            let (status, hash) = probe_https_url(url)?;
            Ok(url_gate_value(status, &hash))
        }
        "branch-head" => {
            let cwd = cwd.ok_or_else(|| {
                "Could not resolve a checkout folder for branch-head watch".to_string()
            })?;
            let sha = resolve_branch_gate_sha(&cwd, gate)?;
            Ok(branch_head_gate_value(&sha))
        }
        "pr-checks" | "ci-failure" => {
            let number = gate
                .get("number")
                .or_else(|| gate.get("prNumber"))
                .and_then(Value::as_i64)
                .filter(|n| *n > 0)
                .ok_or_else(|| "PR watch gate needs a positive PR number".to_string())?;
            let cwd =
                cwd.ok_or_else(|| "Could not resolve a checkout folder for PR watch".to_string())?;
            let detail = fetch_pr_detail(&cwd, number)?;
            Ok(pr_checks_gate_value(
                &detail.state,
                detail.is_draft,
                detail.merge_state_status.as_deref(),
                detail.mergeable.as_deref(),
                &detail.checks,
            ))
        }
        "pr-comments" => {
            let number = gate
                .get("number")
                .or_else(|| gate.get("prNumber"))
                .and_then(Value::as_i64)
                .filter(|n| *n > 0)
                .ok_or_else(|| "pr-comments watch gate needs a positive PR number".to_string())?;
            let cwd = cwd.ok_or_else(|| {
                "Could not resolve a checkout folder for pr-comments watch".to_string()
            })?;
            let raw = crate::teammates_git::gh_run_raw(
                &cwd,
                &[
                    "pr",
                    "view",
                    &number.to_string(),
                    "--json",
                    "comments,reviews",
                ],
            )?;
            let parsed: Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
            let comments = parsed
                .get("comments")
                .and_then(Value::as_array)
                .map(|a| a.len())
                .unwrap_or(0);
            let reviews = parsed
                .get("reviews")
                .and_then(Value::as_array)
                .map(|a| a.len())
                .unwrap_or(0);
            let hash = sha256_hex(raw.as_bytes());
            Ok(pr_comments_gate_value(comments + reviews, &hash))
        }
        "file-pattern" => {
            let pattern = gate
                .get("pattern")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| "file-pattern watch gate needs a pattern".to_string())?;
            let cwd = cwd.ok_or_else(|| {
                "Could not resolve a checkout folder for file-pattern watch".to_string()
            })?;
            let status_out =
                run_git_raw(&cwd, &["status", "--porcelain", "--", pattern]).unwrap_or_default();
            let count = status_out.lines().filter(|l| !l.trim().is_empty()).count();
            let hash = sha256_hex(status_out.as_bytes());
            Ok(file_pattern_gate_value(count, &hash))
        }
        "daily-digest" => {
            let day = local_day_key(now_ms());
            let items = cwd
                .as_deref()
                .and_then(|dir| {
                    run_git_raw(dir, &["log", "--since=24 hours ago", "--oneline"]).ok()
                })
                .map(|s| s.lines().filter(|l| !l.trim().is_empty()).count())
                .unwrap_or(0);
            Ok(daily_digest_gate_value(&day, items))
        }
        "check-script" => {
            let script = gate
                .get("script")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| "check-script watch gate needs a script filename".to_string())?;
            let dir = cwd.ok_or_else(|| {
                "Could not resolve a workspace folder for check-script watch".to_string()
            })?;
            let outcome = crate::teammates_watch_ext::run_watch_script_bounded(
                &dir.to_string_lossy(),
                script,
                gate.get("watchId").and_then(Value::as_str).unwrap_or(""),
                gate.get("teammateId").and_then(Value::as_str).unwrap_or(""),
                std::time::Duration::from_secs(15),
            )?;
            if outcome.wake_agent {
                Ok(Value::String(format!("check-script:wake:{}", now_ms())))
            } else {
                Ok(Value::String("check-script:quiet".to_string()))
            }
        }
        other => Err(format!("Unknown watch gate type: {other}")),
    }
}

#[tauri::command]
pub async fn teammates_test_watch(
    gate: Option<Value>,
    cwd: Option<String>,
) -> Result<Value, String> {
    let Some(gate_val) = gate else {
        return Ok(json!({
            "ok": true,
            "summary": "Schedule-only watch (no gate probe needed — wakes on schedule)."
        }));
    };
    let cwd_buf = cwd
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .filter(|p| p.is_dir());
    tauri::async_runtime::spawn_blocking(move || {
        let value = observe_watch_gate_value(&gate_val, cwd_buf)?;
        Ok(json!({
            "ok": true,
            "summary": format!("Probe succeeded: {}", value),
            "value": value,
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn is_session_busy(profile: Option<&TeammateProfile>, session_id: &str) -> bool {
    if session_activity(session_id)
        .map(|a| a.busy)
        .unwrap_or(false)
    {
        return true;
    }
    profile
        .map(|p| p.status == TeammateStatus::Working || p.status == TeammateStatus::Waiting)
        .unwrap_or(false)
}

fn persist_watch_and_emit(
    app: &AppHandle,
    conn: &rusqlite::Connection,
    watch_id: &str,
    gate_state: Option<&Value>,
    last_run_at: i64,
    next_run_at: Option<i64>,
    outcome: &str,
) -> Option<TeammateWatch> {
    let enabled = next_run_at.is_some();
    let saved = update_watch_runtime_db(
        conn,
        watch_id,
        gate_state,
        last_run_at,
        next_run_at,
        enabled,
        outcome,
    )
    .ok()
    .flatten()?;
    emit_teammate_event(
        app,
        json!({ "kind": "watch-upserted", "watch": saved, "at": now_ms() }),
    );
    Some(saved)
}

pub(crate) struct WatchProbePlan {
    watch: TeammateWatch,
    cwd: Option<PathBuf>,
    is_once: bool,
    fire_without_gate: bool,
}

fn once_original_scheduled_ms(schedule: &Value) -> Option<i64> {
    vibegrid_app::teammates::schedule::once_scheduled_ms(schedule)
}

pub(crate) fn select_due_watches_db(
    conn: &rusqlite::Connection,
    now: i64,
    global_watches_paused: bool,
) -> (Vec<WatchProbePlan>, Vec<TeammateWatch>) {
    if global_watches_paused {
        return (Vec::new(), Vec::new());
    }
    let mut plans = Vec::new();
    let mut updated = Vec::new();
    let watches = load_watches_db(conn, None);
    for watch in watches.into_iter().filter(|w| w.enabled).take(200) {
        if watch.next_run_at.is_none() {
            let next = initial_next_run_at(&watch.schedule, now);
            if let Ok(Some(saved)) = update_watch_runtime_db(
                conn,
                &watch.watch_id,
                watch.watch_gate_state.as_ref(),
                watch.last_run_at.unwrap_or(now),
                next,
                next.is_some(),
                "Scheduled",
            ) {
                updated.push(saved);
            }
            continue;
        }
        if watch.next_run_at.unwrap_or(i64::MAX) > now {
            continue;
        }
        let is_once = watch
            .schedule
            .get("type")
            .and_then(Value::as_str)
            .unwrap_or("interval")
            == "once";
        let profile = crate::teammates::load_profile_by_id_db(conn, None, &watch.teammate_id)
            .ok()
            .flatten();
        let paused = profile
            .as_ref()
            .map(|p| p.status == TeammateStatus::Paused)
            .unwrap_or(false);
        let busy = is_session_busy(profile.as_ref(), &watch.session_id);
        let scheduled_for = if is_once {
            once_original_scheduled_ms(&watch.schedule)
                .or(watch.next_run_at)
                .unwrap_or(now)
        } else {
            watch.next_run_at.unwrap_or(now)
        };

        if paused {
            let label = if is_once {
                "Deferred (paused)"
            } else {
                "Paused"
            };
            if let Ok(Some(saved)) = update_watch_runtime_db(
                conn,
                &watch.watch_id,
                watch.watch_gate_state.as_ref(),
                watch.last_run_at.unwrap_or(0),
                Some(now + PAUSED_DEFER_MS),
                true,
                label,
            ) {
                updated.push(saved);
            }
            continue;
        }
        if is_once && busy {
            if now - scheduled_for < ONCE_BUSY_WAIT_TOLERANCE_MS {
                if let Ok(Some(saved)) = update_watch_runtime_db(
                    conn,
                    &watch.watch_id,
                    watch.watch_gate_state.as_ref(),
                    watch.last_run_at.unwrap_or(0),
                    Some(now + ONCE_BUSY_RETRY_MS),
                    true,
                    "Deferred (busy)",
                ) {
                    updated.push(saved);
                }
            } else if let Ok(Some(saved)) = update_watch_runtime_db(
                conn,
                &watch.watch_id,
                watch.watch_gate_state.as_ref(),
                now,
                None,
                false,
                "Skipped (busy over 1h)",
            ) {
                updated.push(saved);
            }
            continue;
        }
        if !is_once && busy && watch.watch_gate.is_none() {
            if let Ok(Some(saved)) = update_watch_runtime_db(
                conn,
                &watch.watch_id,
                watch.watch_gate_state.as_ref(),
                watch.last_run_at.unwrap_or(0),
                Some(now + ONCE_BUSY_RETRY_MS),
                true,
                "Deferred (busy)",
            ) {
                updated.push(saved);
            }
            continue;
        }
        let cwd = watch
            .watch_gate
            .as_ref()
            .and_then(|gate| gate_cwd(conn, &watch, gate));
        let fire_without_gate = watch.watch_gate.is_none();
        plans.push(WatchProbePlan {
            watch,
            cwd,
            is_once,
            fire_without_gate,
        });
        if plans.len() >= 8 {
            break;
        }
    }
    (plans, updated)
}

fn prepare_due_watches(app: &AppHandle, now: i64) -> Vec<WatchProbePlan> {
    if crate::crew_reliability::watches_paused(app) {
        return Vec::new();
    }
    let (plans, updated) = {
        let store = app.state::<SessionStore>();
        let Ok(conn) = store.lock_conn() else {
            return Vec::new();
        };
        select_due_watches_db(&conn, now, false)
    };
    for saved in updated {
        emit_teammate_event(
            app,
            json!({ "kind": "watch-upserted", "watch": saved, "at": now_ms() }),
        );
    }
    plans
}

fn run_watches_fiber(app: &AppHandle) {
    let now = now_ms();
    let plans = prepare_due_watches(app, now);
    for plan in plans {
        run_one_watch(app, &plan, now);
    }
}

fn run_one_watch(app: &AppHandle, plan: &WatchProbePlan, now: i64) {
    let watch = &plan.watch;
    let mut next_gate_state = watch.watch_gate_state.clone();
    let mut woke = plan.fire_without_gate;
    let mut outcome_text = if plan.is_once {
        "One-time check-back fired".to_string()
    } else {
        "Checked".to_string()
    };

    if let Some(gate) = watch.watch_gate.as_ref() {
        if gate.get("type").and_then(Value::as_str) == Some("check-script") {
            let script = gate
                .get("script")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());
            match (script, plan.cwd.as_ref()) {
                (Some(script_name), Some(dir)) => {
                    match crate::teammates_watch_ext::run_watch_script_bounded(
                        &dir.to_string_lossy(),
                        script_name,
                        &watch.watch_id,
                        &watch.teammate_id,
                        std::time::Duration::from_secs(15),
                    ) {
                        Ok(outcome) if outcome.exit_code != Some(0) => {
                            woke = false;
                            let failures = watch
                                .watch_gate_state
                                .as_ref()
                                .and_then(|s| s.get("consecutiveErrors"))
                                .and_then(Value::as_u64)
                                .unwrap_or_default()
                                .saturating_add(1);
                            outcome_text = format!(
                                "Check failed ({failures}), exit code {:?}",
                                outcome.exit_code
                            );
                            next_gate_state = Some(
                                json!({"checkedAt":now,"wakeAgent":false,"consecutiveErrors":failures,"exitCode":outcome.exit_code}),
                            );
                        }
                        Ok(outcome) => {
                            woke = outcome.wake_agent;
                            outcome_text = outcome.reason.clone();
                            next_gate_state = Some(json!({
                                "checkedAt": now,
                                "wakeAgent": outcome.wake_agent,
                                "reason": outcome.reason,
                                "exitCode": outcome.exit_code,
                            }));
                        }
                        Err(err) => {
                            woke = false;
                            let failures = watch
                                .watch_gate_state
                                .as_ref()
                                .and_then(|s| s.get("consecutiveErrors"))
                                .and_then(Value::as_u64)
                                .unwrap_or_default()
                                .saturating_add(1);
                            outcome_text = format!("Check failed ({failures}): {err}");
                            next_gate_state = Some(json!({
                                "checkedAt": now,
                                "wakeAgent": false,
                                "consecutiveErrors": failures,
                                "error": err,
                            }));
                        }
                    }
                }
                _ => {
                    woke = false;
                    outcome_text = "Check script missing filename or folder".to_string();
                }
            }
        } else {
            let had_baseline = watch
                .watch_gate_state
                .as_ref()
                .and_then(|s| s.get("value"))
                .map(|v| !v.is_null())
                .unwrap_or(false);
            let observation = observe_watch_gate_value(gate, plan.cwd.clone());
            let (gate_woke, next_state) =
                decide_watch_gate(watch.watch_gate_state.as_ref(), observation, now, None);
            outcome_text = if gate_woke {
                "Changed · wake sent".to_string()
            } else if !had_baseline
                && next_state
                    .get("value")
                    .map(|v| !v.is_null())
                    .unwrap_or(false)
            {
                "Baseline recorded".to_string()
            } else if next_state
                .get("consecutiveErrors")
                .and_then(Value::as_i64)
                .unwrap_or(0)
                > 0
            {
                "Probe failed (silent)".to_string()
            } else {
                "No change".to_string()
            };
            next_gate_state = Some(next_state);
            woke = gate_woke || plan.is_once;
            if plan.is_once && gate_woke {
                outcome_text = "One-time check · changed".to_string();
            } else if plan.is_once {
                outcome_text = "One-time check-back fired".to_string();
            }
        }
    }

    if let (Some(count), Some(gate)) = (
        watch
            .watch_gate_state
            .as_ref()
            .and_then(|v| v.get("runErrors")),
        next_gate_state.as_mut().and_then(|v| v.as_object_mut()),
    ) {
        gate.insert("runErrors".into(), count.clone());
    }
    let next_run_at = if plan.is_once {
        None
    } else {
        next_run_after(&watch.schedule, now).or(Some(now + 60_000))
    };

    let wake_prompt = if woke {
        let note = watch_gate_wake_note(
            watch.watch_gate.as_ref(),
            next_gate_state.as_ref(),
            "scheduled",
            watch.last_run_at,
        );
        let mut parts = vec![
            format!("teammates:checkin:{}", watch.watch_id),
            format!("Watch: {}", watch.title),
        ];
        if let Some(note) = note {
            parts.push(note);
        }
        if let Some(gate) = watch.watch_gate.as_ref() {
            if let Some(state) = next_gate_state.as_ref() {
                if let Some(value) = state.get("value").filter(|v| !v.is_null()) {
                    parts.push(format!(
                        "Current watch gate value ({}): {}",
                        describe_watch_gate(gate),
                        value
                    ));
                }
            }
        }
        parts.push(format!("What to do:\n{}", watch.prompt));
        parts.push(
            "This is an automated watch check, not a user message. It does not authorize merging PRs, pushing without consent, or changing scope. If nothing is worth telling the user, reply exactly SILENT."
                .to_string(),
        );
        Some(parts.join("\n\n"))
    } else {
        None
    };

    let mut enqueued_key: Option<String> = None;
    let store = app.state::<SessionStore>();
    if let Ok(conn) = store.lock_conn() {
        if persist_watch_and_emit(
            app,
            &conn,
            &watch.watch_id,
            next_gate_state.as_ref(),
            now,
            next_run_at,
            &outcome_text,
        )
        .is_some()
        {
            if let Some(prompt) = wake_prompt {
                let key = format!("watch-{}-{now}", watch.watch_id);
                let item = TeammateOutboxItem {
                    request_key: key.clone(),
                    teammate_id: watch.teammate_id.clone(),
                    session_id: watch.session_id.clone(),
                    kind: "watch".to_string(),
                    prompt,
                    payload: json!({
                        "watchId": watch.watch_id,
                        "modelOverride": watch.schedule.get("modelOverride"),
                        "quiet": watch.schedule.get("quiet"),
                        "title": watch.title,
                        "humanRooted": false,
                    }),
                    created_at: now,
                };
                if enqueue_outbox_db(&conn, &item).unwrap_or(false) {
                    enqueued_key = Some(key);
                }
            }
        }
    }
    if let Some(key) = enqueued_key {
        emit_outbox_hint(app, &key);
    }
}

fn read_capture_messages_db(conn: &rusqlite::Connection, session_id: &str) -> Vec<CaptureMessage> {
    let mut raw_blocks: Vec<Value> = Vec::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT block_json FROM mono_blocks WHERE session_id = ?1 AND is_draft = 0 ORDER BY seq DESC LIMIT 400",
    ) {
        if let Ok(rows) = stmt.query_map(params![session_id], |r| r.get::<_, String>(0)) {
            let mut texts: Vec<String> = rows.flatten().collect();
            texts.reverse();
            for raw in texts {
                if let Ok(v) = serde_json::from_str::<Value>(&raw) {
                    raw_blocks.push(v);
                }
            }
        }
    }
    if raw_blocks.is_empty() {
        if let Ok(json_text) = conn.query_row(
            "SELECT blocks_json FROM sessions WHERE id = ?1",
            params![session_id],
            |r| r.get::<_, String>(0),
        ) {
            if let Ok(arr) = serde_json::from_str::<Vec<Value>>(&json_text) {
                raw_blocks = arr;
            }
        }
    }
    let mut out: Vec<CaptureMessage> = Vec::new();
    let mut current_user_index: Option<usize> = None;
    for block in raw_blocks {
        let role = block.get("role").and_then(Value::as_str).unwrap_or("");
        if role == "user" {
            if block
                .get("internal")
                .and_then(Value::as_bool)
                .unwrap_or(false)
            {
                current_user_index = None;
                continue;
            }
            let text = block
                .get("text")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .to_string();
            let skip = text.starts_with("teammates:checkin:")
                || text.starts_with("teammates:report:")
                || text.starts_with("Crew delegation ")
                || text.starts_with("Automation:")
                || text.starts_with("[Heartbeat]");
            if skip {
                current_user_index = None;
                continue;
            }
            let id = block
                .get("id")
                .and_then(Value::as_str)
                .map(str::to_string)
                .unwrap_or_else(|| format!("{session_id}-{}", out.len()));
            let created_at_ms = block
                .get("createdAt")
                .and_then(Value::as_i64)
                .or_else(|| block.get("created_at").and_then(Value::as_i64))
                .or_else(|| block.get("sentAt").and_then(Value::as_i64))
                .unwrap_or_else(now_ms);
            out.push(CaptureMessage {
                id,
                text,
                created_at_ms,
                declined_approval: false,
            });
            current_user_index = Some(out.len() - 1);
            continue;
        }
        if let Some(idx) = current_user_index {
            let decided = block
                .get("approval")
                .and_then(|a| a.get("decided"))
                .and_then(Value::as_str);
            if matches!(decided, Some("deny") | Some("cancelled")) {
                out[idx].declined_approval = true;
            }
        }
    }
    out
}

pub(crate) fn record_memory_attempt(teammate_id: &str) {
    if let Ok(mut map) = memory_attempt_map().lock() {
        map.insert(teammate_id.to_string(), now_ms());
    }
}

fn memory_attempt_map() -> &'static Mutex<HashMap<String, i64>> {
    static MAP: OnceLock<Mutex<HashMap<String, i64>>> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

fn session_memory_fingerprint_db(conn: &rusqlite::Connection, session_id: &str) -> (i64, i64) {
    let mono_seq: i64 = conn
        .query_row(
            "SELECT COALESCE(MAX(seq), 0) FROM mono_blocks WHERE session_id = ?1 AND is_draft = 0",
            params![session_id],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let updated_at: i64 = conn
        .query_row(
            "SELECT COALESCE(updated_at, 0) FROM sessions WHERE id = ?1",
            params![session_id],
            |r| r.get(0),
        )
        .unwrap_or(0);
    (mono_seq, updated_at)
}

fn memory_fingerprint_map() -> &'static Mutex<HashMap<String, (i64, i64)>> {
    static MAP: OnceLock<Mutex<HashMap<String, (i64, i64)>>> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

fn run_memory_fiber(app: &AppHandle, root: &Path) {
    let now = now_ms();
    let profiles: Vec<TeammateProfile> = {
        let store = app.state::<SessionStore>();
        let Ok(conn) = store.lock_conn() else {
            return;
        };
        load_profiles_db(&conn, Some(root)).unwrap_or_default()
    };
    for profile in profiles {
        if profile.status == TeammateStatus::Paused {
            continue;
        }
        if let Ok(attempts) = memory_attempt_map().lock() {
            if let Some(last) = attempts.get(&profile.id) {
                if now - *last < MEMORY_CAPTURE_RETRY_MS {
                    continue;
                }
            }
        }
        let plan_opt = {
            let store = app.state::<SessionStore>();
            let Ok(conn) = store.lock_conn() else {
                return;
            };
            let fp = session_memory_fingerprint_db(&conn, &profile.session_id);
            if let Ok(seen) = memory_fingerprint_map().lock() {
                if seen.get(&profile.id) == Some(&fp) {
                    continue;
                }
            }
            let cursor = match load_memory_cursor_db(&conn, &profile.id) {
                Ok(c) => c,
                Err(_) => continue,
            };
            let messages = read_capture_messages_db(&conn, &profile.session_id);
            let pending = pending_capture_messages(&messages, cursor.as_ref(), now);
            if pending.is_empty() {
                if let Ok(mut seen) = memory_fingerprint_map().lock() {
                    seen.insert(profile.id.clone(), fp);
                }
                None
            } else {
                let last_activity = pending.last().map(|m| m.created_at_ms).unwrap_or(0).max(
                    session_activity(&profile.session_id)
                        .map(|a| a.last_activity_ms)
                        .unwrap_or(0),
                );
                let busy = session_activity(&profile.session_id)
                    .map(|a| a.busy)
                    .unwrap_or(false)
                    || profile.status == TeammateStatus::Working;
                Some(plan_memory_capture(&pending, last_activity, busy, now))
            }
        };
        if let Some(MemoryCapturePlan::Review { batch, cursor }) = plan_opt {
            let memory_index =
                vibegrid_app::vibe::files::read(root, &profile.id, None, "MEMORY.md")
                    .ok()
                    .and_then(|f| f.text)
                    .unwrap_or_default();
            let prompt = vibegrid_app::teammates::memory_capture::build_memory_extraction_prompt(
                &batch,
                &memory_index,
            );
            let key = format!("memory-capture-{}-{}", profile.id, cursor.message_id);
            let cwd = session_cwd_for_profile(app, &profile);
            let item = TeammateOutboxItem {
                request_key: key.clone(),
                teammate_id: profile.id.clone(),
                session_id: profile.session_id.clone(),
                kind: "memory-capture".to_string(),
                prompt,
                payload: json!({
                    "batch": batch,
                    "cursor": cursor,
                    "harness": profile.chat_model_selection.harness,
                    "model": profile.chat_model_selection.model,
                    "cwd": cwd.map(|p| p.to_string_lossy().to_string()),
                    "humanRooted": false,
                }),
                created_at: now,
            };
            let inserted = with_conn(app, |conn| enqueue_outbox_db(conn, &item).unwrap_or(false))
                .unwrap_or(false);
            if inserted {
                record_memory_attempt(&profile.id);
                emit_outbox_hint(app, &key);
            }
        }
    }
}

fn session_cwd_for_profile(app: &AppHandle, profile: &TeammateProfile) -> Option<PathBuf> {
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn().ok()?;
    session_cwd_db(&conn, &profile.session_id).filter(|p| p.is_dir())
}

fn update_task_progress_value(
    app: &AppHandle,
    task_id: &str,
    merge: Value,
) -> Option<vibegrid_app::teammates::TeammateTask> {
    let store = app.state::<SessionStore>();
    let conn = store.lock_conn().ok()?;
    let mut task = crate::teammates::load_task_by_id_db(&conn, task_id).ok()??;
    let mut progress = task.progress.clone().unwrap_or_else(|| json!({}));
    if let (Some(base), Some(patch)) = (progress.as_object_mut(), merge.as_object()) {
        for (k, v) in patch {
            base.insert(k.clone(), v.clone());
        }
    }
    task.progress = Some(progress);
    let (saved, _) = crate::teammates::upsert_task_db(&conn, &task).ok()?;
    emit_teammate_event(
        app,
        json!({ "kind": "task-upserted", "task": saved, "at": now_ms() }),
    );
    Some(saved)
}

const SHIP_CHECKS_PER_SWEEP: usize = 16;
const PR_FETCHES_PER_SWEEP: usize = 12;
const PR_REFETCH_MS: i64 = 60_000;

type SweepTask = vibegrid_app::teammates::TeammateTask;

fn task_completed_at(task: &SweepTask) -> i64 {
    task.progress
        .as_ref()
        .and_then(|p| {
            p.get("endedAt")
                .or_else(|| p.get("completedAt"))
                .and_then(Value::as_i64)
        })
        .unwrap_or(task.updated_at)
}

fn select_ship_candidates(
    tasks: &[SweepTask],
    cards: &[vibegrid_app::teammates::TeammateCard],
    now: i64,
) -> Vec<(SweepTask, PathBuf, i64)> {
    let mut picked: Vec<(&SweepTask, i64)> = tasks
        .iter()
        .filter(|t| t.state == "completed" && !t.stopped_by_user)
        .map(|t| (t, task_completed_at(t)))
        .filter(|(_, completed_at)| (0..=SHIP_WINDOW_MS).contains(&(now - completed_at)))
        .filter(|(t, _)| {
            t.progress
                .as_ref()
                .and_then(|p| p.get("pr"))
                .and_then(|pr| pr.get("number"))
                .and_then(Value::as_i64)
                .is_none()
        })
        .filter(|(t, _)| {
            !cards.iter().any(|c| {
                c.kind == "ship-pr"
                    && c.payload.get("taskId").and_then(Value::as_str) == Some(t.task_id.as_str())
            })
        })
        .collect();
    picked.sort_by_key(|(_, completed_at)| std::cmp::Reverse(*completed_at));
    picked
        .into_iter()
        .take(SHIP_CHECKS_PER_SWEEP)
        .map(|(t, completed_at)| (t.clone(), task_cwd(t), completed_at))
        .collect()
}

fn pr_fetch_key(number: i64, cwd: &Path) -> String {
    format!("{number}:{}", cwd.to_string_lossy())
}

fn task_pr_settled(task: &SweepTask) -> bool {
    task.progress
        .as_ref()
        .and_then(|p| p.get("pr"))
        .and_then(|pr| pr.get("state"))
        .and_then(Value::as_str)
        .is_some_and(|s| s.eq_ignore_ascii_case("merged") || s.eq_ignore_ascii_case("closed"))
}

fn select_pr_watch_targets(
    tasks: &[SweepTask],
    fetched: &HashMap<String, i64>,
    now: i64,
) -> Vec<(SweepTask, PathBuf, i64)> {
    let mut due: Vec<(&SweepTask, PathBuf, i64, i64)> = tasks
        .iter()
        .filter(|t| !t.stopped_by_user && t.state != "cancelled" && !task_pr_settled(t))
        .filter_map(|t| {
            let number = task_pr_number(t)?;
            let cwd = task_cwd(t);
            let last = fetched
                .get(&pr_fetch_key(number, &cwd))
                .copied()
                .unwrap_or(0);
            (now - last >= PR_REFETCH_MS).then_some((t, cwd, number, last))
        })
        .collect();
    due.sort_by_key(|(t, _, _, last)| (*last, std::cmp::Reverse(t.updated_at)));
    due.into_iter()
        .take(PR_FETCHES_PER_SWEEP)
        .map(|(t, cwd, number, _)| (t.clone(), cwd, number))
        .collect()
}

fn run_ship_and_merge_sweep(app: &AppHandle, state: &mut SupervisorState) {
    let now = now_ms();
    let (tasks, profiles, cards) = {
        let store = app.state::<SessionStore>();
        let Ok(conn) = store.lock_conn() else {
            return;
        };
        let has_tasks: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM teammate_tasks LIMIT 1)",
                [],
                |r| r.get(0),
            )
            .unwrap_or(false);
        if !has_tasks {
            return;
        }
        (
            load_tasks_db(&conn, 1_000),
            load_profiles_db(&conn, None).unwrap_or_default(),
            load_cards_db(&conn),
        )
    };
    let profile_map: HashMap<&str, &TeammateProfile> =
        profiles.iter().map(|p| (p.id.as_str(), p)).collect();

    let ship_checks = select_ship_candidates(&tasks, &cards, now);

    for (task, cwd, completed_at) in ship_checks {
        if cwd.as_os_str().is_empty() || !cwd.is_dir() {
            continue;
        }
        let Ok(git_state) = inspect_ship_git_state(&cwd) else {
            continue;
        };
        if ship_pr_window_refusal(&git_state, completed_at, now).is_some() {
            continue;
        }
        let Some(profile) = profile_map.get(task.teammate_id.as_str()) else {
            continue;
        };
        let Some(branch) = git_state.branch.clone() else {
            continue;
        };
        let card_id = format!("ship-pr-{}", task.task_id);
        {
            let store = app.state::<SessionStore>();
            let Ok(conn) = store.lock_conn() else {
                continue;
            };
            if load_cards_db(&conn)
                .into_iter()
                .any(|c| c.card_id == card_id)
            {
                continue;
            }
            let card = vibegrid_app::teammates::TeammateCard {
                card_id: card_id.clone(),
                session_id: profile.session_id.clone(),
                teammate_id: Some(profile.id.clone()),
                kind: "ship-pr".to_string(),
                payload: json!({
                    "taskId": task.task_id,
                    "branch": branch,
                    "worktreeCwd": cwd.to_string_lossy(),
                    "targetProjectCwd": task.target_project_cwd,
                }),
                option_id: None,
                label: None,
                outcome: None,
                resolved_at: None,
                message_id: None,
                created_at: now,
                updated_at: now,
            };
            if save_card_and_emit(app, &conn, &card).is_ok() {
                drop(conn);
                update_task_progress_value(app, &task.task_id, json!({ "shipCardId": card_id }));
            }
        }
    }

    let pr_watch_targets = select_pr_watch_targets(&tasks, &state.pr_fetched, now);

    for (task, cwd, number) in pr_watch_targets {
        state.pr_fetched.insert(pr_fetch_key(number, &cwd), now);
        let Ok(detail) = fetch_pr_detail(&cwd, number) else {
            continue;
        };
        let shipped = ShippedPr {
            number: detail.number,
            url: detail.url.clone(),
            state: detail.state.clone(),
            is_draft: detail.is_draft,
            head_sha: detail.head_sha.clone().unwrap_or_default(),
            base_branch: detail.base_branch.clone(),
        };
        with_conn(app, |conn| {
            if let Ok(Some(card)) = maybe_insert_merge_card_db(conn, &task.task_id, &shipped) {
                emit_teammate_event(
                    app,
                    json!({ "kind": "card-upserted", "card": card, "at": now_ms() }),
                );
            }
        });
        let current_pr_state = task
            .progress
            .as_ref()
            .and_then(|p| p.get("pr"))
            .cloned()
            .unwrap_or_else(|| json!({}));
        let next_pr = json!({
            "number": detail.number,
            "url": detail.url,
            "state": detail.state,
            "isDraft": detail.is_draft,
            "headSha": detail.head_sha,
            "baseBranch": detail.base_branch,
            "mergeStateStatus": detail.merge_state_status,
            "mergeable": detail.mergeable,
        });
        if current_pr_state.get("state").and_then(Value::as_str)
            != next_pr.get("state").and_then(Value::as_str)
            || current_pr_state.get("headSha").and_then(Value::as_str)
                != next_pr.get("headSha").and_then(Value::as_str)
        {
            let mut merged_pr = current_pr_state.as_object().cloned().unwrap_or_default();
            if let Some(obj) = next_pr.as_object() {
                for (k, v) in obj {
                    merged_pr.insert(k.clone(), v.clone());
                }
            }
            update_task_progress_value(
                app,
                &task.task_id,
                json!({ "pr": Value::Object(merged_pr) }),
            );
        }
    }
}

fn heartbeat_session_leads(
    conn: &rusqlite::Connection,
    profile: &TeammateProfile,
    now: u64,
) -> Vec<heartbeat::SessionLead> {
    use vibegrid_app::teammates::ScopeProjects;
    let floor = now.saturating_sub(3 * 24 * 60 * 60 * 1000) as i64;
    let mut stmt = match conn.prepare(
        "SELECT rowid, id, title, cwd, updated_at, blocks_json FROM sessions \
         WHERE updated_at > ?1 AND COALESCE(archived, 0) = 0 AND COALESCE(is_draft, 0) = 0 \
         ORDER BY updated_at DESC LIMIT 80",
    ) {
        Ok(stmt) => stmt,
        Err(_) => return Vec::new(),
    };
    let rows = stmt.query_map(rusqlite::params![floor], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, String>(3)?,
            r.get::<_, i64>(4)?,
            r.get::<_, String>(5).unwrap_or_default(),
        ))
    });
    let Ok(rows) = rows else {
        return Vec::new();
    };
    let mut leads = Vec::new();
    for row in rows.flatten() {
        if row.1 == profile.session_id || row.4 <= 0 {
            continue;
        }
        let updated = row.4 as u64;
        let idle_from = updated.saturating_add(heartbeat::IDLE_MS);
        if idle_from > now {
            continue;
        }
        let in_scope = match &profile.scope.projects {
            ScopeProjects::All => true,
            ScopeProjects::List(ids) => {
                ids.is_empty()
                    || ids.iter().any(|p| {
                        let p = p.trim_end_matches('/');
                        row.3 == p || row.3.starts_with(&format!("{p}/"))
                    })
                    || profile
                        .scope
                        .paths
                        .iter()
                        .any(|p| row.3.starts_with(p.trim_end_matches('/')))
            }
        };
        if !in_scope {
            continue;
        }
        let (user, agent) = last_exchange_texts(&row.5);
        leads.push(heartbeat::SessionLead {
            id: row.0,
            title: row.2,
            idle_ms: now.saturating_sub(updated),
            user,
            agent,
        });
        if leads.len() >= 5 {
            break;
        }
    }
    leads
}

fn last_exchange_texts(blocks_json: &str) -> (String, String) {
    let Ok(arr) = serde_json::from_str::<Vec<Value>>(blocks_json) else {
        return (String::new(), String::new());
    };
    let mut user = String::new();
    let mut agent = String::new();
    for b in &arr {
        let text = b.get("text").and_then(Value::as_str).unwrap_or("").trim();
        if text.is_empty() || b.get("internal").and_then(Value::as_bool) == Some(true) {
            continue;
        }
        match b.get("role").and_then(Value::as_str) {
            Some("user") => {
                if !text.starts_with("teammates:checkin:") {
                    user = text.chars().take(200).collect();
                    agent.clear();
                }
            }
            Some("assistant") if b.get("tool").is_none() => {
                agent = text.chars().take(300).collect();
            }
            _ => {}
        }
    }
    (user, agent)
}

fn build_heartbeat_brief(
    tasks: &[vibegrid_app::teammates::TeammateTask],
    teammate_id: &str,
) -> String {
    let mut lines: Vec<String> = tasks
        .iter()
        .filter(|t| {
            t.teammate_id == teammate_id
                && matches!(
                    t.state.as_str(),
                    "queued" | "starting" | "working" | "waiting"
                )
        })
        .take(6)
        .map(|t| format!("- Open task: {} ({})", t.title, t.state))
        .collect();
    let done = tasks
        .iter()
        .filter(|t| t.teammate_id == teammate_id && t.state == "completed")
        .rev()
        .take(3)
        .map(|t| {
            let summary = t.result_summary.clone().unwrap_or_default();
            format!("- Recently completed: {} {}", t.title, summary)
        });
    lines.extend(done);
    lines.join("\n")
}

fn run_proactive_fiber(app: &AppHandle, root: &Path) {
    let now = now_ms();
    let now_u64 = now.max(0) as u64;
    let profiles = {
        let store = app.state::<SessionStore>();
        let Ok(conn) = store.lock_conn() else {
            return;
        };
        load_profiles_db(&conn, Some(root)).unwrap_or_default()
    };
    let active_teammate_ids: HashSet<String> = {
        let store = app.state::<SessionStore>();
        let Ok(conn) = store.lock_conn() else {
            return;
        };
        let mut set = HashSet::new();
        if let Ok(mut stmt) = conn.prepare(
            "SELECT DISTINCT teammate_id FROM teammate_outbox WHERE kind IN ('heartbeat', 'habit', 'watch')",
        ) {
            if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(0)) {
                for id in rows.flatten() {
                    set.insert(id);
                }
            }
        }
        set
    };

    for profile in profiles {
        if profile.status == TeammateStatus::Paused {
            continue;
        }
        let last_activity_ms = session_activity(&profile.session_id)
            .map(|a| a.last_activity_ms)
            .unwrap_or(0);
        let busy = is_session_busy(Some(&profile), &profile.session_id)
            || active_teammate_ids.contains(&profile.id);

        if !busy {
            run_heartbeat_for_profile(app, root, &profile, now_u64, last_activity_ms);
            run_habits_for_profile(app, root, &profile, now_u64);
        }
    }
}

fn heartbeat_note_leads(
    conn: &rusqlite::Connection,
    profile: &TeammateProfile,
    since: u64,
    now: u64,
) -> Vec<heartbeat::NoteLead> {
    use vibegrid_app::teammates::ScopeProjects;
    let floor = since.max(now.saturating_sub(3 * 24 * 60 * 60 * 1000)) as i64;
    let mut stmt = match conn.prepare(
        "SELECT id, title, body, source_cwd, updated_at FROM notes \
         WHERE updated_at > ?1 ORDER BY updated_at DESC LIMIT 30",
    ) {
        Ok(stmt) => stmt,
        Err(_) => return Vec::new(),
    };
    let rows = stmt.query_map(rusqlite::params![floor], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1).unwrap_or_default(),
            r.get::<_, String>(2).unwrap_or_default(),
            r.get::<_, Option<String>>(3).unwrap_or(None),
            r.get::<_, i64>(4).unwrap_or(0),
        ))
    });
    let Ok(rows) = rows else {
        return Vec::new();
    };
    let mut leads = Vec::new();
    for (id, title, body, source_cwd, updated_at) in rows.flatten() {
        let in_scope = match &profile.scope.projects {
            ScopeProjects::All => true,
            ScopeProjects::List(ids) => {
                ids.is_empty()
                    || source_cwd.as_deref().is_some_and(|cwd| {
                        ids.iter().any(|p| {
                            let p = p.trim_end_matches('/');
                            cwd == p || cwd.starts_with(&format!("{p}/"))
                        })
                    })
            }
        };
        if !in_scope {
            continue;
        }
        let preview: String = body
            .lines()
            .find(|l| !l.trim().is_empty())
            .unwrap_or("")
            .trim()
            .chars()
            .take(160)
            .collect();
        leads.push(heartbeat::NoteLead {
            id,
            title: if title.trim().is_empty() {
                "Untitled".to_string()
            } else {
                title.chars().take(120).collect()
            },
            updated_at: updated_at.max(0) as u64,
            preview,
        });
        if leads.len() >= 5 {
            break;
        }
    }
    leads
}

fn run_heartbeat_for_profile(
    app: &AppHandle,
    root: &Path,
    profile: &TeammateProfile,
    now: u64,
    last_activity_ms: i64,
) {
    let Ok(initial) = heartbeat::load(root, &profile.id) else {
        return;
    };
    if initial.last_run_at == 0 {
        let seeded = heartbeat::update(root, &profile.id, |state| {
            state.last_run_at = now;
            true
        });
        if seeded.is_err() {
            return;
        }
        return;
    }
    let last_activity = (last_activity_ms.max(0) as u64).max(initial.last_run_at);
    if !heartbeat::due(heartbeat::DEFAULT_MINUTES, &initial, last_activity, now) {
        return;
    }
    let claimed = heartbeat::update(root, &profile.id, |state| {
        if state.last_run_at >= now {
            return None;
        }
        let prev = state.last_run_at;
        state.last_run_at = now;
        Some((state.recent.clone(), prev))
    });
    let Ok(Some((recent, prev_run))) = claimed else {
        return;
    };
    let since = prev_run.max(now.saturating_sub(heartbeat::IDLE_MS));
    let (brief, idle_leads, note_leads) = with_conn(app, |conn| {
        let tasks = load_tasks_db(conn, 2_000);
        let brief = build_heartbeat_brief(&tasks, &profile.id);
        let leads = heartbeat_session_leads(conn, profile, now);
        let notes = heartbeat_note_leads(conn, profile, since, now);
        (brief, leads, notes)
    })
    .unwrap_or_default();
    let digest = heartbeat::digest(idle_leads, note_leads, Vec::new());
    let soul_standing = vibegrid_app::vibe::files::read(root, &profile.id, None, "SOUL.md")
        .ok()
        .and_then(|f| f.text)
        .and_then(|text| heartbeat::standing_instructions(&text));
    let standing_text = soul_standing.or_else(|| {
        if profile.instructions.trim().is_empty() {
            None
        } else {
            Some(profile.instructions.trim().to_string())
        }
    });
    let core = heartbeat::message(
        standing_text.as_deref(),
        &digest,
        &recent,
        &brief,
        since,
        now,
    );
    let prompt = format!("teammates:checkin:heartbeat-{}\n\n{}", profile.id, core);
    let key = format!("heartbeat-{}-{now}", profile.id);
    let item = TeammateOutboxItem {
        request_key: key.clone(),
        teammate_id: profile.id.clone(),
        session_id: profile.session_id.clone(),
        kind: "heartbeat".to_string(),
        prompt,
        payload: json!({
            "humanRooted": false,
            "quietMarker": "NOTHING_TO_REPORT",
        }),
        created_at: now_ms(),
    };
    let inserted =
        with_conn(app, |conn| enqueue_outbox_db(conn, &item).unwrap_or(false)).unwrap_or(false);
    if inserted {
        emit_outbox_hint(app, &key);
    } else {
        let _ = heartbeat::update(root, &profile.id, |state| {
            if state.last_run_at == now {
                state.last_run_at = prev_run;
            }
        });
    }
}

fn run_habits_for_profile(app: &AppHandle, root: &Path, profile: &TeammateProfile, now: u64) {
    let Ok(habits_list) = habits::load(root, &profile.id) else {
        return;
    };
    if !habits_list
        .iter()
        .any(|h| h.due(now) || stale_running(h, now))
    {
        return;
    }
    let claimed: Vec<(String, String, String)> = habits::update(root, &profile.id, |items| {
        for item in items.iter_mut() {
            if let Some(started) = item.running_since {
                if now.saturating_sub(started) > habits::TIMEOUT_MS {
                    item.running_since = None;
                    item.next_run_at = item.schedule.next(now)?;
                }
            }
        }
        let mut picked: Vec<(String, String, String)> = Vec::new();
        for item in items.iter_mut() {
            if !picked.is_empty() {
                break;
            }
            if !item.due(now) {
                continue;
            }
            item.running_since = Some(now);
            picked.push((
                item.id.clone(),
                item.name.clone(),
                item.instructions.clone(),
            ));
        }
        Ok(picked)
    })
    .unwrap_or_default();
    for (habit_id, name, instructions) in claimed {
        let key = format!("habit-{}-{habit_id}-{now}", profile.id);
        let prompt = format!(
            "teammates:checkin:habit-{habit_id}\n\n<habit_run>\nYou are running your habit \"{name}\" on your own; the user did not just message you.\n\nHabit: {name}\n{instructions}\n\nDo the work now with your tools. Then reply with exactly the message you would send the user in your chat: short, in your own voice, only what they would want to know, with no preamble about running a habit. If there is nothing worth telling them, reply with exactly NOTHING_TO_REPORT and nothing else. This habit run does not authorize merging PRs or expanding scope.\n</habit_run>"
        );
        let item = TeammateOutboxItem {
            request_key: key.clone(),
            teammate_id: profile.id.clone(),
            session_id: profile.session_id.clone(),
            kind: "habit".to_string(),
            prompt,
            payload: json!({
                "habitId": habit_id,
                "name": name,
                "startedAt": now,
                "humanRooted": false,
            }),
            created_at: now_ms(),
        };
        let inserted =
            with_conn(app, |conn| enqueue_outbox_db(conn, &item).unwrap_or(false)).unwrap_or(false);
        if !inserted {
            let _ = habits::update(root, &profile.id, |list| {
                if let Some(h) = list.iter_mut().find(|h| h.id == habit_id) {
                    h.running_since = None;
                }
                Ok(())
            });
        } else {
            emit_outbox_hint(app, &key);
        }
    }
}

fn stale_running(h: &habits::Habit, now: u64) -> bool {
    h.running_since
        .map(|started| now.saturating_sub(started) > habits::TIMEOUT_MS)
        .unwrap_or(false)
}

fn run_housekeeping_fiber(app: &AppHandle, state: &mut SupervisorState) {
    let now = now_ms();
    state.pr_fetched.retain(|_, at| now - *at < 60 * 60 * 1000);
    if let Ok(mut attempts) = memory_attempt_map().lock() {
        attempts.retain(|_, at| now - *at < 24 * 60 * 60 * 1000);
    }
    if let Ok(mut activity) = activity_map().lock() {
        activity
            .retain(|_, entry| entry.busy || now - entry.last_activity_ms < 24 * 60 * 60 * 1000);
    }
    if let Ok(mut seen) = memory_fingerprint_map().lock() {
        if seen.len() > 256 {
            seen.clear();
        }
    }
    with_conn(app, |conn| {
        let _ = conn.execute(
            "DELETE FROM teammate_pending_commands WHERE created_at < ?1",
            params![now - 2 * 60 * 60 * 1000],
        );
        let _ = conn.execute(
            "DELETE FROM teammate_outbox WHERE created_at < ?1 AND claimed_at IS NULL",
            params![now - 7 * 24 * 60 * 60 * 1000],
        );
    });
}

fn has_active_tasks(conn: &rusqlite::Connection) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM teammate_tasks WHERE state IN ('queued','starting','working','waiting') LIMIT 1)",
        [],
        |r| r.get(0),
    )
}

fn run_task_sweep_fiber(app: &AppHandle) {
    if matches!(
        app.state::<SessionStore>().with_read_conn(has_active_tasks),
        Ok(false)
    ) {
        return;
    }
    let (changed, has_active) = with_conn(app, |conn| {
        let changed = crate::teammates::run_task_schedule_db(conn, now_ms()).unwrap_or_default();
        (changed, has_active_tasks(conn).unwrap_or(false))
    })
    .unwrap_or_default();
    let had_changes = !changed.is_empty();
    for task in changed {
        emit_teammate_event(
            app,
            json!({ "kind": "task-upserted", "task": task, "at": now_ms() }),
        );
    }
    if had_changes || has_active {
        let _ = app.emit("teammates:sweep", json!({ "at": now_ms() }));
    }
}

struct SupervisorState {
    last_sweep_run: i64,
    last_watch_run: i64,
    last_memory_run: i64,
    last_ship_run: i64,
    last_proactive_run: i64,
    last_housekeeping_run: i64,
    pr_fetched: HashMap<String, i64>,
}

pub(crate) fn init(app: &AppHandle) {
    let handle = app.clone();
    if let Ok(root) = monos_root(&handle) {
        if let Some(main) = with_conn(&handle, |conn| {
            let before = crate::teammates::load_profile_by_id_db(conn, None, "lead")
                .ok()
                .flatten();
            ensure_main_db(conn, &root, None)
                .ok()
                .map(|m| (m, before.is_some()))
        })
        .flatten()
        {
            if !main.1 {
                emit_teammate_event(
                    &handle,
                    json!({ "kind": "profile-upserted", "profile": main.0, "at": now_ms() }),
                );
            }
        }
    }
    let _ = thread::Builder::new()
        .name("teammates-supervisor".to_string())
        .spawn(move || {
            let mut state = SupervisorState {
                last_sweep_run: 0,
                last_watch_run: 0,
                last_memory_run: 0,
                last_ship_run: 0,
                last_proactive_run: now_ms(),
                last_housekeeping_run: 0,
                pr_fetched: HashMap::new(),
            };
            let root = match monos_root(&handle) {
                Ok(r) => r,
                Err(_) => return,
            };
            let mut wake_seen = 0u64;
            loop {
                let now = now_ms();
                if now - state.last_sweep_run >= SWEEP_TICK_MS {
                    state.last_sweep_run = now;
                    let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                        run_task_sweep_fiber(&handle);
                    }));
                }
                if now - state.last_watch_run >= WATCH_TICK_MS {
                    state.last_watch_run = now;
                    let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                        run_watches_fiber(&handle);
                    }));
                }
                if now - state.last_memory_run >= MEMORY_TICK_MS {
                    state.last_memory_run = now;
                    let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                        run_memory_fiber(&handle, &root);
                    }));
                }
                if now - state.last_ship_run >= SHIP_TICK_MS {
                    state.last_ship_run = now;
                    let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                        run_ship_and_merge_sweep(&handle, &mut state);
                    }));
                }
                if now - state.last_proactive_run >= PROACTIVE_TICK_MS {
                    state.last_proactive_run = now;
                    let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                        run_proactive_fiber(&handle, &root);
                    }));
                }
                if now - state.last_housekeeping_run >= HOUSEKEEPING_TICK_MS {
                    state.last_housekeeping_run = now;
                    let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                        run_housekeeping_fiber(&handle, &mut state);
                    }));
                }
                if global_wake_signal().wait_timeout(&mut wake_seen, Duration::from_secs(10)) {
                    state.last_sweep_run = 0;
                    state.last_watch_run = 0;
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    use vibegrid_app::teammates::merge_proof::PrCheckItem;

    fn sweep_task(id: &str, state: &str, updated_at: i64, progress: Value) -> SweepTask {
        serde_json::from_value(json!({
            "taskId": id,
            "teammateId": "tm-1",
            "targetProjectCwd": format!("/repo/{id}"),
            "title": id,
            "state": state,
            "stoppedByUser": false,
            "revision": 0,
            "progress": progress,
            "createdAt": updated_at,
            "updatedAt": updated_at,
        }))
        .unwrap()
    }

    #[test]
    fn ship_candidates_reach_fresh_work_behind_a_long_history() {
        let now = 1_766_000_000_000i64;
        let mut tasks: Vec<SweepTask> = (0..40)
            .map(|i| {
                sweep_task(
                    &format!("old-{i}"),
                    "completed",
                    now - SHIP_WINDOW_MS - 1_000 - i,
                    json!({}),
                )
            })
            .collect();
        tasks.push(sweep_task("fresh-a", "completed", now - 5_000, json!({})));
        tasks.push(sweep_task(
            "fresh-b",
            "completed",
            now,
            json!({ "endedAt": now - 1_000 }),
        ));
        tasks.push(sweep_task(
            "has-pr",
            "completed",
            now,
            json!({ "pr": { "number": 4 } }),
        ));
        tasks.push(sweep_task("running", "working", now, json!({})));
        let ids: Vec<String> = select_ship_candidates(&tasks, &[], now)
            .into_iter()
            .map(|(t, _, _)| t.task_id)
            .collect();
        assert_eq!(ids, ["fresh-b", "fresh-a"]);
    }

    #[test]
    fn pr_polling_skips_settled_prs_and_rotates_through_every_open_one() {
        let now = 1_766_000_000_000i64;
        let mut tasks: Vec<SweepTask> = (0..20)
            .map(|i| {
                let state = if i % 2 == 0 { "MERGED" } else { "closed" };
                sweep_task(
                    &format!("done-{i}"),
                    "completed",
                    now - 10_000,
                    json!({ "pr": { "number": i + 1, "state": state } }),
                )
            })
            .collect();
        for i in 0..20 {
            tasks.push(sweep_task(
                &format!("open-{i}"),
                "completed",
                now - i,
                json!({ "pr": { "number": 100 + i, "state": "OPEN" } }),
            ));
        }
        let mut fetched = HashMap::new();
        let first = select_pr_watch_targets(&tasks, &fetched, now);
        assert_eq!(first.len(), PR_FETCHES_PER_SWEEP);
        assert_eq!(first[0].2, 100);
        let mut seen: std::collections::BTreeSet<i64> = first.iter().map(|t| t.2).collect();
        for (_, cwd, number) in &first {
            fetched.insert(pr_fetch_key(*number, cwd), now);
        }
        let second = select_pr_watch_targets(&tasks, &fetched, now + 5_000);
        assert_eq!(second.len(), 8, "recently fetched PRs stay throttled");
        seen.extend(second.iter().map(|t| t.2));
        assert_eq!(seen, (100..120).collect());
        for (_, cwd, number) in &second {
            fetched.insert(pr_fetch_key(*number, cwd), now + 5_000);
        }
        let third = select_pr_watch_targets(&tasks, &fetched, now + PR_REFETCH_MS + 5_000);
        assert!(second.iter().all(|t| !third.iter().any(|n| n.2 == t.2)));
    }

    #[test]
    fn branch_head_actual_probe_baseline_single_wake_and_silent_errors() {
        let dir = std::env::temp_dir().join(format!("vg-watch-git-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        run_git(&dir, &["init", "-b", "main"]).unwrap();
        run_git(&dir, &["config", "user.email", "test@example.com"]).unwrap();
        run_git(&dir, &["config", "user.name", "Test"]).unwrap();
        run_git(&dir, &["commit", "--allow-empty", "-m", "init"]).unwrap();

        let gate = json!({ "type": "branch-head", "branch": "main" });
        let v1 = observe_watch_gate_value(&gate, Some(dir.clone())).unwrap();
        let t0 = 1_766_000_000_000i64;
        let (wake_base, s1) = decide_watch_gate(None, Ok(v1.clone()), t0, None);
        assert!(!wake_base, "first probe must only record baseline");

        let (wake_err, s_err) = decide_watch_gate(
            Some(&s1),
            observe_watch_gate_value(
                &json!({ "type": "branch-head", "branch": "bad branch; rm" }),
                Some(dir.clone()),
            ),
            t0 + 5_000,
            None,
        );
        assert!(!wake_err);
        assert_eq!(s_err["value"], s1["value"]);

        let v_same = observe_watch_gate_value(&gate, Some(dir.clone())).unwrap();
        let (wake_same, s_same) = decide_watch_gate(Some(&s_err), Ok(v_same), t0 + 10_000, None);
        assert!(!wake_same);

        run_git(&dir, &["commit", "--allow-empty", "-m", "second"]).unwrap();
        let v2 = observe_watch_gate_value(&gate, Some(dir.clone())).unwrap();
        assert_ne!(v2, v1);
        let (wake_change, s2) = decide_watch_gate(Some(&s_same), Ok(v2.clone()), t0 + 20_000, None);
        assert!(wake_change);
        let (wake_repeat, _s3) = decide_watch_gate(Some(&s2), Ok(v2), t0 + 30_000, None);
        assert!(!wake_repeat, "same head must not wake a second time");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn pr_checks_gate_probe_value_baseline_change_and_url_live_fetch_and_redirect_guard() {
        use vibegrid_app::teammates::watch_gate::resolve_watch_redirect;
        let pending = vec![PrCheckItem {
            name: "ci".into(),
            status: "in_progress".into(),
            url: None,
            workflow: None,
        }];
        let failing = vec![PrCheckItem {
            name: "ci".into(),
            status: "failure".into(),
            url: None,
            workflow: None,
        }];
        let v_pending = pr_checks_gate_value("open", false, Some("CLEAN"), None, &pending);
        let v_failing = pr_checks_gate_value("open", false, Some("UNSTABLE"), None, &failing);
        assert_eq!(v_pending["checks"], json!("pending"));
        assert!(v_failing["checks"].as_str().unwrap().contains("ci"));

        let t0 = 1_766_000_000_000i64;
        let (w0, s1) = decide_watch_gate(None, Ok(v_pending), t0, None);
        assert!(!w0);
        let (w1, s2) = decide_watch_gate(Some(&s1), Ok(v_failing.clone()), t0 + 60_000, None);
        assert!(w1);
        let (w2, _) = decide_watch_gate(Some(&s2), Ok(v_failing), t0 + 120_000, None);
        assert!(!w2, "same pr-checks value must not re-wake");

        assert!(resolve_watch_redirect("https://example.com/a", "http://example.com/b").is_err());
        assert!(
            resolve_watch_redirect("https://example.com/a", "https://user:pass@example.com/b")
                .is_err()
        );
        assert_eq!(
            resolve_watch_redirect("https://example.com/a", "/health").unwrap(),
            "https://example.com/health"
        );
        assert!(probe_https_url("http://127.0.0.1:1/health").is_err());

        if let Ok((status, hash)) = probe_https_url("https://example.com/") {
            assert!((200..400).contains(&status) || status == 403 || status == 503);
            assert_eq!(hash.len(), 64);
            assert!(hash.chars().all(|c| c.is_ascii_hexdigit()));
        }
    }

    #[test]
    fn wake_signal_interrupts_wait_immediately() {
        use std::sync::Arc;
        use std::time::Instant;

        let signal = Arc::new(SupervisorWakeSignal::new());
        let trigger = Arc::clone(&signal);
        let handle = thread::spawn(move || {
            thread::sleep(Duration::from_millis(25));
            trigger.notify();
        });
        let mut seen = 0u64;
        let started = Instant::now();
        let woken = signal.wait_timeout(&mut seen, Duration::from_secs(5));
        handle.join().unwrap();
        assert!(woken, "wait_timeout should return true on notify");
        assert!(
            started.elapsed() < Duration::from_millis(500),
            "wakeup took too long: {:?}",
            started.elapsed()
        );
    }

    #[test]
    fn once_original_scheduled_ms_preserves_original_time_across_busy_retries() {
        let scheduled = 1_766_000_000_000i64;
        assert_eq!(
            once_original_scheduled_ms(&json!({ "type": "once", "runAt": scheduled })),
            Some(scheduled)
        );
        assert_eq!(
            once_original_scheduled_ms(&json!({ "type": "once", "at": "2026-01-01T00:00:00Z" })),
            Some(1_767_225_600_000)
        );
        assert_eq!(
            once_original_scheduled_ms(&json!({ "type": "interval", "minutes": 5 })),
            None
        );
    }

    #[test]
    fn scheduler_skips_due_watches_quietly_when_globally_paused_and_resumes_when_unpaused() {
        let (store, root) = crate::teammates::test_store_with_root();
        let conn = store.lock_conn().unwrap();
        let lead = crate::teammates::ensure_main_db(&conn, &root, None).unwrap();
        let now = 1_766_000_000_000i64;

        conn.execute(
            "INSERT INTO teammate_watches (watch_id, teammate_id, session_id, title, prompt, schedule_json, enabled, last_run_at, next_run_at, created_at, updated_at)
             VALUES ('w-due', ?1, ?2, 'CI watch', 'Check CI', '{\"type\":\"interval\",\"minutes\":10}', 1, NULL, ?3, ?4, ?4)",
            params![lead.id, lead.session_id, now - 5_000, now - 60_000],
        )
        .unwrap();

        let paused_cfg = crate::crew_reliability::CrewReliabilityState {
            watches_paused: true,
            ..crate::crew_reliability::CrewReliabilityState::default()
        };
        crate::crew_reliability::save_prefs_db(&conn, &paused_cfg).unwrap();
        assert!(crate::crew_reliability::watches_paused_db(&conn));

        let (plans_paused, updated_paused) = select_due_watches_db(
            &conn,
            now,
            crate::crew_reliability::watches_paused_db(&conn),
        );
        assert!(plans_paused.is_empty());
        assert!(updated_paused.is_empty());

        let watch_after_pause = load_watches_db(&conn, None)
            .into_iter()
            .find(|w| w.watch_id == "w-due")
            .unwrap();
        assert_eq!(watch_after_pause.last_run_at, None);
        assert_eq!(watch_after_pause.next_run_at, Some(now - 5_000));
        let outbox_count: i64 = conn
            .query_row("SELECT COUNT(1) FROM teammate_outbox", [], |r| r.get(0))
            .unwrap();
        assert_eq!(outbox_count, 0);

        let resumed_cfg = crate::crew_reliability::CrewReliabilityState {
            watches_paused: false,
            ..paused_cfg
        };
        crate::crew_reliability::save_prefs_db(&conn, &resumed_cfg).unwrap();
        let (plans_resumed, _) = select_due_watches_db(
            &conn,
            now,
            crate::crew_reliability::watches_paused_db(&conn),
        );
        assert_eq!(plans_resumed.len(), 1);
        assert_eq!(plans_resumed[0].watch.watch_id, "w-due");

        let _ = std::fs::remove_dir_all(&root);
    }
}
