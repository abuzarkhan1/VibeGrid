use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

use super::{
    TEAMMATE_MAX_SPAWN_PER_CALL, TEAMMATE_PARALLEL_TASKS_DEFAULT, TEAMMATE_PARALLEL_TASKS_MAX,
    TEAMMATE_PARALLEL_TASKS_MIN,
};

pub const QUEUE_REASON_WAITING_SLOT: &str = "waiting-slot";
pub const QUEUE_REASON_RESUME_TEAMMATE: &str = "resume-teammate";
pub const QUEUE_REASON_LINK_PROJECT: &str = "link-project";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SchedulerTask {
    pub task_id: String,
    pub teammate_id: String,
    pub state: String,
    pub queue_reason: Option<String>,
    pub created_at: i64,
    pub link_project_ready: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TaskScheduleDecision {
    pub task_id: String,
    pub state: String,
    pub queue_reason: Option<String>,
}

pub fn clamp_max_parallel(raw: i64) -> usize {
    raw.clamp(TEAMMATE_PARALLEL_TASKS_MIN, TEAMMATE_PARALLEL_TASKS_MAX) as usize
}

pub fn max_parallel_from_settings(settings: &Value) -> usize {
    let raw = settings
        .get("maxParallelTasks")
        .and_then(Value::as_i64)
        .unwrap_or(TEAMMATE_PARALLEL_TASKS_DEFAULT);
    clamp_max_parallel(raw)
}

pub fn plan_fifo_schedule(
    tasks: &[SchedulerTask],
    max_parallel: i64,
    paused_teammate_ids: &BTreeSet<String>,
) -> Vec<TaskScheduleDecision> {
    let max_parallel = clamp_max_parallel(max_parallel);
    let mut running_slots = 0usize;
    for t in tasks {
        if matches!(t.state.as_str(), "starting" | "working" | "waiting") {
            running_slots += 1;
        }
    }
    let mut free_slots = max_parallel.saturating_sub(running_slots);
    let mut spawn_budget = TEAMMATE_MAX_SPAWN_PER_CALL.min(max_parallel);

    let mut queued: Vec<&SchedulerTask> = tasks.iter().filter(|t| t.state == "queued").collect();
    queued.sort_by(|a, b| (a.created_at, &a.task_id).cmp(&(b.created_at, &b.task_id)));

    let mut out = Vec::new();
    for t in queued {
        let paused = paused_teammate_ids.contains(&t.teammate_id);
        let (next_state, next_reason) = if paused {
            ("queued", Some(QUEUE_REASON_RESUME_TEAMMATE.to_string()))
        } else if !t.link_project_ready {
            ("queued", Some(QUEUE_REASON_LINK_PROJECT.to_string()))
        } else if free_slots > 0 && spawn_budget > 0 {
            free_slots -= 1;
            spawn_budget -= 1;
            ("starting", None)
        } else {
            ("queued", Some(QUEUE_REASON_WAITING_SLOT.to_string()))
        };

        let next_reason_opt = next_reason;
        if t.state != next_state || t.queue_reason != next_reason_opt {
            out.push(TaskScheduleDecision {
                task_id: t.task_id.clone(),
                state: next_state.to_string(),
                queue_reason: next_reason_opt,
            });
        }
    }
    out
}

pub fn paused_set_from_pairs<I>(pairs: I) -> BTreeSet<String>
where
    I: IntoIterator<Item = (String, bool)>,
{
    pairs
        .into_iter()
        .filter_map(|(id, paused)| if paused { Some(id) } else { None })
        .collect()
}

pub fn tasks_by_id(tasks: &[TaskScheduleDecision]) -> BTreeMap<String, &TaskScheduleDecision> {
    tasks.iter().map(|d| (d.task_id.clone(), d)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn task(id: &str, mate: &str, state: &str, created: i64) -> SchedulerTask {
        SchedulerTask {
            task_id: id.into(),
            teammate_id: mate.into(),
            state: state.into(),
            queue_reason: None,
            created_at: created,
            link_project_ready: true,
        }
    }

    #[test]
    fn ten_tasks_cap_eight_claims_fifo_and_queue_reason() {
        let tasks: Vec<_> = (0..10)
            .map(|i| task(&format!("t{i}"), "mate", "queued", 1_000 + i))
            .collect();
        let decisions = plan_fifo_schedule(&tasks, 8, &BTreeSet::new());
        assert_eq!(decisions.len(), 10);
        let started: Vec<_> = decisions.iter().filter(|d| d.state == "starting").collect();
        let queued: Vec<_> = decisions.iter().filter(|d| d.state == "queued").collect();
        assert_eq!(started.len(), 8);
        assert_eq!(queued.len(), 2);
        assert_eq!(started[0].task_id, "t0");
        assert_eq!(started[7].task_id, "t7");
        assert_eq!(queued[0].task_id, "t8");
        assert_eq!(
            queued[0].queue_reason.as_deref(),
            Some(QUEUE_REASON_WAITING_SLOT)
        );

        let mut after: Vec<SchedulerTask> = tasks
            .into_iter()
            .take(8)
            .map(|mut t| {
                t.state = "working".into();
                t
            })
            .collect();
        after[0].state = "completed".into();
        after.extend(tasks_remaining());
        let next = plan_fifo_schedule(&after, 8, &BTreeSet::new());
        assert_eq!(next.len(), 2);
        assert_eq!(next[0].task_id, "t8");
        assert_eq!(next[0].state, "starting");
        assert_eq!(next[1].task_id, "t9");
        assert_eq!(next[1].state, "queued");
        assert_eq!(
            next[1].queue_reason.as_deref(),
            Some(QUEUE_REASON_WAITING_SLOT)
        );
    }

    fn tasks_remaining() -> Vec<SchedulerTask> {
        (8..10)
            .map(|i| task(&format!("t{i}"), "mate", "queued", 1_000 + i))
            .collect()
    }

    #[test]
    fn paused_and_link_project_reasons_and_clamped_settings() {
        let mut items = vec![
            task("a", "paused-mate", "queued", 10),
            task("b", "m2", "queued", 20),
            task("c", "m3", "queued", 30),
        ];
        items[2].link_project_ready = false;
        let paused = paused_set_from_pairs([("paused-mate".into(), true)]);
        let d = plan_fifo_schedule(&items, 12, &paused);
        let by_id = tasks_by_id(&d);
        assert_eq!(
            by_id.get("a").unwrap().queue_reason.as_deref(),
            Some(QUEUE_REASON_RESUME_TEAMMATE)
        );
        assert_eq!(by_id.get("b").unwrap().state, "starting");
        assert_eq!(
            by_id.get("c").unwrap().queue_reason.as_deref(),
            Some(QUEUE_REASON_LINK_PROJECT)
        );
        assert_eq!(max_parallel_from_settings(&serde_json::json!({})), 8);
        assert_eq!(
            max_parallel_from_settings(&serde_json::json!({ "maxParallelTasks": 0 })),
            1
        );
        assert_eq!(
            max_parallel_from_settings(&serde_json::json!({ "maxParallelTasks": 99 })),
            12
        );
    }
}
