//! Programmatic worker-health ladder for orchestration workers. Pure rules,
//! independent of the lead model: a stuck worker is nudged, then interrupted and
//! re-dispatched, then flagged "needs you" once automatic recovery is exhausted.
//! Mirrors `workerHealth.ts`; the clock is a parameter so tests never sleep.

pub const HEALTH_INTERVAL_MS: u64 = 60_000;
pub const STUCK_RUNNING_QUIET_MS: u64 = 10 * 60_000;
pub const STUCK_WAITING_MS: u64 = 5 * 60_000;
/// A tool call still in flight counts as activity; past this cap the ladder only
/// nudges and never interrupts the running tool.
pub const TOOL_OVERTIME_MS: u64 = 45 * 60_000;
pub const NEVER_STARTED_MS: u64 = 3 * 60_000;
pub const DISCONNECT_GRACE_MS: u64 = 90_000;
pub const RECOVERY_REDELIVER_DELAY_MS: u64 = 5 * 60_000;
pub const RECOVERY_MAX_ATTEMPTS: u32 = 2;
pub const RECOVERY_COMMAND_PREFIX: &str = "agent-recovery:";
pub const RECOVERY_NUDGE_TEXT: &str = "Automatic check from the lead: you have produced no output for 10 minutes. Post a one-line status, then continue or report a blocker.";

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum WorkerStatus {
    Running,
    Queued,
    Settled,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum StuckKind {
    NeverStarted,
    WaitingOverdue,
    ToolOvertime,
    RunningQuiet,
    Disconnected,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum RecoveryAction {
    None,
    Nudge,
    InterruptRedispatch,
    NeedsYou,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Tone {
    Info,
    Approval,
    Error,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MonitorNotice {
    pub tone: Tone,
    pub marker: &'static str,
    pub phrase: &'static str,
}

/// Normalized worker state the ladder reads; each surface builds it from its own
/// worker model. All times are epoch milliseconds.
#[derive(Clone, Debug)]
pub struct WorkerObservation {
    pub status: WorkerStatus,
    pub session_present: bool,
    pub created_at: u64,
    pub dispatched_at: Option<u64>,
    pub last_activity: u64,
    pub tool_in_flight: bool,
    pub waiting_on_input: bool,
    pub waiting_since: Option<u64>,
    pub recovery_attempts: u32,
    pub nudged_at: Option<u64>,
    pub now: u64,
}

/// Why a running worker is stuck, or `None` when it is healthy or settled.
pub fn stuck_verdict(obs: &WorkerObservation) -> Option<StuckKind> {
    if obs.status != WorkerStatus::Running {
        return None;
    }
    // A worker whose live session vanished is dead past the grace; a fresh
    // dispatch can lag the provider listing by a few seconds.
    if !obs.session_present {
        return match obs.dispatched_at {
            Some(start) if obs.now.saturating_sub(start) > DISCONNECT_GRACE_MS => {
                Some(StuckKind::Disconnected)
            }
            Some(_) => None,
            None if obs.now.saturating_sub(obs.created_at) > NEVER_STARTED_MS => {
                Some(StuckKind::NeverStarted)
            }
            None => None,
        };
    }
    if obs.dispatched_at.is_none() {
        return if obs.now.saturating_sub(obs.created_at) > NEVER_STARTED_MS {
            Some(StuckKind::NeverStarted)
        } else {
            None
        };
    }
    if obs.waiting_on_input {
        return match obs.waiting_since {
            Some(since) if obs.now.saturating_sub(since) > STUCK_WAITING_MS => {
                Some(StuckKind::WaitingOverdue)
            }
            _ => None,
        };
    }
    let quiet = obs.now.saturating_sub(obs.last_activity);
    if obs.tool_in_flight {
        return if quiet > TOOL_OVERTIME_MS {
            Some(StuckKind::ToolOvertime)
        } else {
            None
        };
    }
    if quiet > STUCK_RUNNING_QUIET_MS {
        Some(StuckKind::RunningQuiet)
    } else {
        None
    }
}

/// The ladder step for the current observation. Only running-quiet drives the
/// nudge → interrupt+re-dispatch → needs-you progression; tool overtime only
/// nudges.
pub fn recovery_action(obs: &WorkerObservation) -> RecoveryAction {
    match stuck_verdict(obs) {
        Some(StuckKind::RunningQuiet) => {
            if obs.recovery_attempts >= RECOVERY_MAX_ATTEMPTS {
                return RecoveryAction::NeedsYou;
            }
            match obs.nudged_at {
                None => RecoveryAction::Nudge,
                Some(at) if obs.now.saturating_sub(at) >= RECOVERY_REDELIVER_DELAY_MS => {
                    RecoveryAction::InterruptRedispatch
                }
                _ => RecoveryAction::None,
            }
        }
        // A running tool is never interrupted; nudge once per episode.
        Some(StuckKind::ToolOvertime) if obs.nudged_at.is_none() => RecoveryAction::Nudge,
        _ => RecoveryAction::None,
    }
}

/// The compact row for a stuck episode.
pub fn stuck_notice(kind: StuckKind) -> MonitorNotice {
    match kind {
        StuckKind::NeverStarted => MonitorNotice {
            tone: Tone::Approval,
            marker: "\u{26a0}",
            phrase: "never started — no turn within 3 minutes",
        },
        StuckKind::WaitingOverdue => MonitorNotice {
            tone: Tone::Approval,
            marker: "\u{26a0}",
            phrase: "has been waiting for over 5 minutes",
        },
        StuckKind::ToolOvertime => MonitorNotice {
            tone: Tone::Approval,
            marker: "\u{26a0}",
            phrase: "has a tool call running for over 45 minutes",
        },
        StuckKind::RunningQuiet => MonitorNotice {
            tone: Tone::Approval,
            marker: "\u{26a0}",
            phrase: "has not reported for over 10 minutes",
        },
        StuckKind::Disconnected => MonitorNotice {
            tone: Tone::Error,
            marker: "\u{2717}",
            phrase: "lost its session",
        },
    }
}

/// The compact row for a settled worker status, or `None` while it is still live.
pub fn settle_notice(status: &str) -> Option<MonitorNotice> {
    match status {
        "completed" => Some(MonitorNotice {
            tone: Tone::Info,
            marker: "\u{2713}",
            phrase: "finished",
        }),
        "cancelled" => Some(MonitorNotice {
            tone: Tone::Info,
            marker: "\u{2713}",
            phrase: "stopped",
        }),
        "failed" => Some(MonitorNotice {
            tone: Tone::Error,
            marker: "\u{2717}",
            phrase: "failed",
        }),
        "interrupted" => Some(MonitorNotice {
            tone: Tone::Error,
            marker: "\u{26a0}",
            phrase: "was interrupted",
        }),
        "blocked" => Some(MonitorNotice {
            tone: Tone::Approval,
            marker: "\u{26a0}",
            phrase: "needs review",
        }),
        _ => None,
    }
}

/// A settled status stops monitoring; queued/running/cancelling do not.
pub fn is_terminal_status(status: &str) -> bool {
    matches!(
        status,
        "completed" | "cancelled" | "failed" | "interrupted" | "blocked"
    )
}

pub fn format_row(title: &str, notice: &MonitorNotice) -> String {
    format!("{} {} {}", notice.marker, title, notice.phrase)
}

#[cfg(test)]
mod tests {
    use super::*;

    const MIN: u64 = 60_000;

    fn running(now: u64) -> WorkerObservation {
        WorkerObservation {
            status: WorkerStatus::Running,
            session_present: true,
            created_at: 0,
            dispatched_at: Some(0),
            last_activity: now,
            tool_in_flight: false,
            waiting_on_input: false,
            waiting_since: None,
            recovery_attempts: 0,
            nudged_at: None,
            now,
        }
    }

    #[test]
    fn a_recently_active_worker_is_healthy() {
        let obs = running(20 * MIN);
        assert_eq!(stuck_verdict(&obs), None);
        assert_eq!(recovery_action(&obs), RecoveryAction::None);
    }

    #[test]
    fn settled_and_queued_workers_are_never_stuck() {
        let mut obs = running(20 * MIN);
        obs.last_activity = 0;
        obs.status = WorkerStatus::Settled;
        assert_eq!(stuck_verdict(&obs), None);
        obs.status = WorkerStatus::Queued;
        assert_eq!(stuck_verdict(&obs), None);
    }

    #[test]
    fn quiet_past_ten_minutes_is_running_quiet() {
        let mut obs = running(10 * MIN + 1);
        obs.last_activity = 0;
        assert_eq!(stuck_verdict(&obs), Some(StuckKind::RunningQuiet));
        // Exactly at the threshold is not yet stuck.
        obs.now = 10 * MIN;
        assert_eq!(stuck_verdict(&obs), None);
    }

    #[test]
    fn a_running_tool_counts_as_activity_until_the_overtime_cap() {
        let mut obs = running(20 * MIN);
        obs.last_activity = 0;
        obs.tool_in_flight = true;
        assert_eq!(stuck_verdict(&obs), None, "20m into a tool run is healthy");
        obs.now = 45 * MIN + 1;
        assert_eq!(stuck_verdict(&obs), Some(StuckKind::ToolOvertime));
    }

    #[test]
    fn waiting_past_five_minutes_is_overdue() {
        let mut obs = running(20 * MIN);
        obs.waiting_on_input = true;
        obs.waiting_since = Some(0);
        obs.now = 5 * MIN + 1;
        assert_eq!(stuck_verdict(&obs), Some(StuckKind::WaitingOverdue));
        obs.now = 5 * MIN;
        assert_eq!(stuck_verdict(&obs), None);
    }

    #[test]
    fn a_worker_that_never_dispatched_is_never_started_past_three_minutes() {
        let mut obs = running(3 * MIN + 1);
        obs.dispatched_at = None;
        obs.created_at = 0;
        assert_eq!(stuck_verdict(&obs), Some(StuckKind::NeverStarted));
        obs.now = 3 * MIN;
        assert_eq!(stuck_verdict(&obs), None);
    }

    #[test]
    fn a_vanished_session_is_disconnected_only_past_the_grace() {
        let mut obs = running(20 * MIN);
        obs.session_present = false;
        obs.dispatched_at = Some(0);
        obs.now = DISCONNECT_GRACE_MS + 1;
        assert_eq!(stuck_verdict(&obs), Some(StuckKind::Disconnected));
        obs.now = DISCONNECT_GRACE_MS;
        assert_eq!(stuck_verdict(&obs), None, "fresh dispatches get the grace");
    }

    #[test]
    fn the_ladder_nudges_first_then_redispatches_then_gives_up() {
        let mut obs = running(10 * MIN + 1);
        obs.last_activity = 0;
        // Step 1: no nudge yet.
        assert_eq!(recovery_action(&obs), RecoveryAction::Nudge);
        // Nudged, but the re-deliver delay has not elapsed.
        obs.nudged_at = Some(10 * MIN + 1);
        obs.now = 10 * MIN + 1 + RECOVERY_REDELIVER_DELAY_MS - 1;
        assert_eq!(recovery_action(&obs), RecoveryAction::None);
        // Step 2: delay elapsed, attempts remain.
        obs.now = 10 * MIN + 1 + RECOVERY_REDELIVER_DELAY_MS;
        assert_eq!(recovery_action(&obs), RecoveryAction::InterruptRedispatch);
        // Cap exhausted: needs you.
        obs.recovery_attempts = RECOVERY_MAX_ATTEMPTS;
        assert_eq!(recovery_action(&obs), RecoveryAction::NeedsYou);
    }

    #[test]
    fn tool_overtime_only_nudges_and_never_interrupts() {
        let mut obs = running(45 * MIN + 1);
        obs.last_activity = 0;
        obs.tool_in_flight = true;
        assert_eq!(recovery_action(&obs), RecoveryAction::Nudge);
        obs.nudged_at = Some(0);
        obs.recovery_attempts = RECOVERY_MAX_ATTEMPTS;
        assert_eq!(
            recovery_action(&obs),
            RecoveryAction::None,
            "a running tool is never interrupted or given up on"
        );
    }

    #[test]
    fn a_healthy_worker_has_no_recovery_action() {
        let obs = running(20 * MIN);
        assert_eq!(recovery_action(&obs), RecoveryAction::None);
    }

    #[test]
    fn stuck_notices_carry_the_reference_markers_and_phrases() {
        assert_eq!(
            stuck_notice(StuckKind::RunningQuiet),
            MonitorNotice {
                tone: Tone::Approval,
                marker: "\u{26a0}",
                phrase: "has not reported for over 10 minutes",
            }
        );
        assert_eq!(
            stuck_notice(StuckKind::Disconnected),
            MonitorNotice {
                tone: Tone::Error,
                marker: "\u{2717}",
                phrase: "lost its session",
            }
        );
        assert_eq!(stuck_notice(StuckKind::NeverStarted).marker, "\u{26a0}");
        assert_eq!(stuck_notice(StuckKind::WaitingOverdue).marker, "\u{26a0}");
        assert_eq!(stuck_notice(StuckKind::ToolOvertime).marker, "\u{26a0}");
    }

    #[test]
    fn settle_notices_map_terminal_statuses() {
        assert_eq!(
            settle_notice("completed"),
            Some(MonitorNotice {
                tone: Tone::Info,
                marker: "\u{2713}",
                phrase: "finished",
            })
        );
        assert_eq!(settle_notice("failed").unwrap().marker, "\u{2717}");
        assert_eq!(settle_notice("cancelled").unwrap().phrase, "stopped");
        assert_eq!(
            settle_notice("interrupted").unwrap().phrase,
            "was interrupted"
        );
        assert_eq!(settle_notice("blocked").unwrap().phrase, "needs review");
        assert_eq!(settle_notice("running"), None);
        assert_eq!(settle_notice("queued"), None);
    }

    #[test]
    fn terminal_statuses_stop_monitoring() {
        for status in ["completed", "cancelled", "failed", "interrupted", "blocked"] {
            assert!(is_terminal_status(status), "{status} should be terminal");
        }
        for status in ["queued", "running", "cancelling"] {
            assert!(!is_terminal_status(status), "{status} should stay live");
        }
    }

    #[test]
    fn format_row_joins_marker_title_and_phrase() {
        let notice = stuck_notice(StuckKind::RunningQuiet);
        assert_eq!(
            format_row("Fix the parser", &notice),
            "\u{26a0} Fix the parser has not reported for over 10 minutes"
        );
    }
}
