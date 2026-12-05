//! Pure helpers over enriched background tasks (A3), independent of any
//! provider transport. The web mirror lives in
//! `src/features/sessions/model/backgroundTasks.ts`; both layers publish the
//! same camelCase shape and gate session finish the same way.
use crate::provider::{BackgroundTask, BackgroundTaskStatus};
use crate::turn_lifecycle::TurnState;

/// Settled history kept per live protocol/session, newest first.
pub const SETTLED_RING_CAP: usize = 20;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct BackgroundTaskCounts {
    pub running: usize,
    /// Everything no longer running (finished + failed + stopped).
    pub settled: usize,
    pub failed: usize,
}

pub fn count_background_tasks(tasks: &[BackgroundTask]) -> BackgroundTaskCounts {
    let mut counts = BackgroundTaskCounts::default();
    for task in tasks {
        match task.status {
            BackgroundTaskStatus::Running => counts.running += 1,
            BackgroundTaskStatus::Failed => {
                counts.settled += 1;
                counts.failed += 1;
            }
            BackgroundTaskStatus::Finished | BackgroundTaskStatus::Stopped => {
                counts.settled += 1;
            }
        }
    }
    counts
}

/// Lifecycle-rank ordering: running work first (newest start first), settled
/// history after it (newest completion first). The rank is the status itself,
/// so an end always sorts after a patch that shares its sequence/timestamp —
/// a task that just settled never outranks one still running. Ties keep
/// insertion order (stable sort).
pub fn order_background_tasks(tasks: &[BackgroundTask]) -> Vec<BackgroundTask> {
    let mut running: Vec<BackgroundTask> = tasks
        .iter()
        .filter(|task| task.status == BackgroundTaskStatus::Running)
        .cloned()
        .collect();
    let mut settled: Vec<BackgroundTask> = tasks
        .iter()
        .filter(|task| task.status != BackgroundTaskStatus::Running)
        .cloned()
        .collect();
    running.sort_by_key(|task| std::cmp::Reverse(task.started_at));
    settled.sort_by_key(|task| std::cmp::Reverse(task.completed_at.unwrap_or(0)));
    running.extend(settled);
    running
}

/// Structural mirror of the web `canSessionFinishBackgroundTasks`: a session
/// may only finish its background work when a turn actually ran to a yield
/// (not interrupted, failed or absent) and something is still running.
pub fn can_session_finish_background_tasks(
    turn_state: Option<TurnState>,
    tasks: &[BackgroundTask],
) -> bool {
    match turn_state {
        None | Some(TurnState::Interrupted) | Some(TurnState::Failed) => false,
        Some(_) => count_background_tasks(tasks).running > 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn task(id: &str, status: BackgroundTaskStatus) -> BackgroundTask {
        BackgroundTask {
            id: id.into(),
            description: format!("Task {id}"),
            agent: false,
            command: None,
            started_at: 1_000,
            status,
            completed_at: None,
            exit_code: None,
            output_tail: None,
        }
    }

    #[test]
    fn a_settled_tasks_last_line_rides_the_camelcase_schema() {
        let settled = BackgroundTask {
            id: "t1".into(),
            description: "Build".into(),
            agent: false,
            command: Some("npm run build".into()),
            started_at: 1_000,
            status: BackgroundTaskStatus::Failed,
            completed_at: Some(2_000),
            exit_code: Some(1),
            output_tail: Some("error: 2 of 12 tests failed".into()),
        };
        let json = serde_json::to_value(&settled).unwrap();
        assert_eq!(json["outputTail"], "error: 2 of 12 tests failed");
        // A task the provider said nothing about carries no tail at all.
        let quiet = BackgroundTask {
            output_tail: None,
            ..settled
        };
        assert!(serde_json::to_value(&quiet)
            .unwrap()
            .get("outputTail")
            .is_none());
    }

    #[test]
    fn counts_running_settled_and_failed_separately() {
        let tasks = [
            task("a", BackgroundTaskStatus::Running),
            task("b", BackgroundTaskStatus::Finished),
            task("c", BackgroundTaskStatus::Failed),
            task("d", BackgroundTaskStatus::Stopped),
        ];
        assert_eq!(
            count_background_tasks(&tasks),
            BackgroundTaskCounts {
                running: 1,
                settled: 3,
                failed: 1
            }
        );
        assert_eq!(count_background_tasks(&[]), BackgroundTaskCounts::default());
    }

    #[test]
    fn ordering_ranks_running_before_settled_and_newest_first_within_each() {
        let mut older = task("older", BackgroundTaskStatus::Running);
        older.started_at = 1_000;
        let mut newer = task("newer", BackgroundTaskStatus::Running);
        newer.started_at = 2_000;
        let mut first_done = task("first-done", BackgroundTaskStatus::Finished);
        first_done.completed_at = Some(3_000);
        let mut last_done = task("last-done", BackgroundTaskStatus::Failed);
        last_done.completed_at = Some(4_000);
        let ordered = order_background_tasks(&[
            first_done.clone(),
            older.clone(),
            last_done.clone(),
            newer.clone(),
        ]);
        assert_eq!(
            ordered.iter().map(|t| t.id.as_str()).collect::<Vec<_>>(),
            ["newer", "older", "last-done", "first-done"]
        );
    }

    #[test]
    fn an_end_sorts_after_a_patch_sharing_its_timestamp() {
        let mut running = task("running", BackgroundTaskStatus::Running);
        running.started_at = 5_000;
        let mut settled = task("settled", BackgroundTaskStatus::Finished);
        settled.started_at = 5_000;
        settled.completed_at = Some(5_000);
        let ordered = order_background_tasks(&[settled, running]);
        assert_eq!(
            ordered.iter().map(|t| t.id.as_str()).collect::<Vec<_>>(),
            ["running", "settled"]
        );
    }

    #[test]
    fn gating_mirrors_the_web_lifecycle_gate() {
        let running = [task("a", BackgroundTaskStatus::Running)];
        let settled = [task("b", BackgroundTaskStatus::Finished)];
        assert!(!can_session_finish_background_tasks(None, &running));
        assert!(!can_session_finish_background_tasks(
            Some(TurnState::Interrupted),
            &running
        ));
        assert!(!can_session_finish_background_tasks(
            Some(TurnState::Failed),
            &running
        ));
        assert!(!can_session_finish_background_tasks(
            Some(TurnState::Completed),
            &settled
        ));
        assert!(!can_session_finish_background_tasks(
            Some(TurnState::Completed),
            &[]
        ));
        for state in [
            TurnState::Idle,
            TurnState::Starting,
            TurnState::Running,
            TurnState::Completed,
        ] {
            assert!(can_session_finish_background_tasks(Some(state), &running));
        }
    }

    #[test]
    fn serde_shape_matches_the_web_camelcase_schema() {
        let mut settled = task("t1", BackgroundTaskStatus::Failed);
        settled.agent = true;
        settled.command = Some("npm test".into());
        settled.started_at = 1_700_000_000_000;
        settled.completed_at = Some(1_700_000_020_000);
        settled.exit_code = Some(1);
        let value = serde_json::to_value(&settled).unwrap();
        assert_eq!(
            value,
            json!({
                "id": "t1",
                "description": "Task t1",
                "agent": true,
                "command": "npm test",
                "startedAt": 1_700_000_000_000u64,
                "status": "failed",
                "completedAt": 1_700_000_020_000u64,
                "exitCode": 1
            })
        );
        let round_trip: BackgroundTask = serde_json::from_value(value).unwrap();
        assert_eq!(round_trip, settled);
    }

    #[test]
    fn old_records_without_lifecycle_fields_parse_as_running() {
        let legacy = json!({
            "id": "t1",
            "description": "Start dev server",
            "agent": false,
            "command": null,
            "startedAt": 1_000
        });
        let parsed: BackgroundTask = serde_json::from_value(legacy).unwrap();
        assert_eq!(parsed.status, BackgroundTaskStatus::Running);
        assert_eq!(parsed.completed_at, None);
        assert_eq!(parsed.exit_code, None);
    }

    #[test]
    fn status_serde_is_lowercase_like_turn_state() {
        for (status, spelling) in [
            (BackgroundTaskStatus::Running, "running"),
            (BackgroundTaskStatus::Finished, "finished"),
            (BackgroundTaskStatus::Failed, "failed"),
            (BackgroundTaskStatus::Stopped, "stopped"),
        ] {
            assert_eq!(serde_json::to_value(status).unwrap(), json!(spelling));
            let parsed: BackgroundTaskStatus = serde_json::from_value(json!(spelling)).unwrap();
            assert_eq!(parsed, status);
        }
        assert_eq!(
            BackgroundTaskStatus::default(),
            BackgroundTaskStatus::Running
        );
    }
}
