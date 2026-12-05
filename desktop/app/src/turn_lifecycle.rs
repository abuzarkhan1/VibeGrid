//! Persisted turn lifecycle — declared once, next to its store (VibeGrid #2181).
//!
//! A session's latest turn answers one question at a time: is work in flight,
//! and if not, can it be resumed?
//!   active   -> starting | running
//!   settled  -> idle | interrupted | failed | completed
//!
//!   idle ──> starting ──> running ──> completed
//!              │            │
//!              ├────────────┼──> interrupted ──> starting (resume)
//!              └────────────┴──> failed      ──> starting (continue)
//!
//! The table below is the single declaration; the store writes and the host
//! folds are the enforcement, and the matrix tests at the bottom fail when a
//! guard stops matching it. Branch on the named predicates instead of
//! comparing state literals, so adding a state cannot leave a guard behind.
//!
//! This is the *persisted* lifecycle. `provider/lifecycle.rs` is the wire
//! protocol (elicitation, prompts) and is deliberately separate.

use serde::{Deserialize, Serialize};

/// The provider-only prompt a resume sends. The old provider process is gone,
/// so the agent must re-check the workspace instead of assuming its last
/// command finished (VibeGrid `TURN_RESUME_INPUT`, ProviderCommandReactor.ts).
pub const TURN_RESUME_INPUT: &str = "Continue the interrupted task from the existing conversation and working state. First verify which operations have already completed; avoid repeating them and resume the remaining work.";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TurnState {
    /// No turn has run yet (or the record predates the lifecycle).
    #[default]
    Idle,
    /// Dispatched; the provider has not accepted it yet.
    Starting,
    /// The provider accepted the turn and is working.
    Running,
    /// A stop, quit or crash cut the turn short. Resumable.
    Interrupted,
    /// The provider failed the turn. Resumable via the failure banner.
    Failed,
    /// The turn finished normally.
    Completed,
}

impl TurnState {
    /// The TEXT column spelling; also the serde spelling.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Idle => "idle",
            Self::Starting => "starting",
            Self::Running => "running",
            Self::Interrupted => "interrupted",
            Self::Failed => "failed",
            Self::Completed => "completed",
        }
    }
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "idle" => Some(Self::Idle),
            "starting" => Some(Self::Starting),
            "running" => Some(Self::Running),
            "interrupted" => Some(Self::Interrupted),
            "failed" => Some(Self::Failed),
            "completed" => Some(Self::Completed),
            _ => None,
        }
    }
}

/// Every state a turn may move to from the keyed state. Settled states only
/// leave via a fresh dispatch (`starting`); nothing else may overwrite them.
pub const TURN_TRANSITIONS: &[(TurnState, &[TurnState])] = &[
    (
        TurnState::Idle,
        &[TurnState::Starting, TurnState::Interrupted],
    ),
    (
        TurnState::Starting,
        &[
            TurnState::Running,
            TurnState::Interrupted,
            TurnState::Failed,
            TurnState::Completed,
        ],
    ),
    (
        TurnState::Running,
        &[
            TurnState::Interrupted,
            TurnState::Failed,
            TurnState::Completed,
        ],
    ),
    (TurnState::Interrupted, &[TurnState::Starting]),
    (TurnState::Failed, &[TurnState::Starting]),
    (TurnState::Completed, &[TurnState::Starting]),
];

/// States that hold the session's turn slot: a resume must refuse them.
pub const ACTIVE_TURN_STATES: &[TurnState] = &[TurnState::Starting, TurnState::Running];

/// States with no turn in flight. Late provider events must not resurrect them.
pub const SETTLED_TURN_STATES: &[TurnState] = &[
    TurnState::Idle,
    TurnState::Interrupted,
    TurnState::Failed,
    TurnState::Completed,
];

pub fn can_transition(from: TurnState, to: TurnState) -> bool {
    TURN_TRANSITIONS
        .iter()
        .find(|(state, _)| *state == from)
        .is_some_and(|(_, targets)| targets.contains(&to))
}

/// The turn is in flight: dispatch happened and the provider has not settled.
pub fn is_live(state: TurnState) -> bool {
    ACTIVE_TURN_STATES.contains(&state)
}

/// A fresh turn can continue the work: interrupted or failed, nothing else.
pub fn is_resumable(state: TurnState) -> bool {
    matches!(state, TurnState::Interrupted | TurnState::Failed)
}

/// The durable record persisted beside the session (web `turnState` /
/// `turnStateAt`, native `turn:{id}` setting or `turn_state` columns).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnLifecycle {
    pub state: TurnState,
    /// Epoch ms of the transition; part of the resume dedup key.
    pub at: u64,
    /// The send payload that never reached the provider, when known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pending_request: Option<String>,
}

impl TurnLifecycle {
    pub fn new(state: TurnState, at: u64) -> Self {
        Self {
            state,
            at,
            pending_request: None,
        }
    }
}

/// What Resume continues after an interrupted turn (VibeGrid `turnResume.ts`):
/// resend the never-delivered request as written, or continue the settled
/// turn with a hidden provider-only prompt. Neither adds a chat message.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ResumeTarget {
    Resend { message_id: String },
    Continue { state: TurnState },
}

/// The minimal message shape the resolver reads. `delivered` is the turn-link
/// proof (a provider turn id on the request); `steer` marks mid-turn
/// follow-ups, which ride an existing turn and never start one of their own.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ResumeMessage {
    pub id: String,
    pub role: &'static str,
    pub delivered: bool,
    pub steer: bool,
}

/// Callers still own the live guards: nothing in flight, no pending approval
/// or question, no queued follow-up. `latest` is the persisted turn state.
pub fn resolve_turn_resume_target(
    messages: &[ResumeMessage],
    latest: Option<TurnState>,
    live: bool,
) -> Option<ResumeTarget> {
    if live || latest == Some(TurnState::Running) {
        return None;
    }
    for message in messages.iter().rev() {
        // Anything answered after the newest request means it was delivered,
        // even on rows that predate turn request links.
        if message.role == "assistant" || message.role == "tool" {
            break;
        }
        if message.role != "user" || message.steer {
            continue;
        }
        if !message.delivered {
            return Some(ResumeTarget::Resend {
                message_id: message.id.clone(),
            });
        }
        break;
    }
    match latest {
        Some(state) if is_resumable(state) => Some(ResumeTarget::Continue { state }),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL: &[TurnState] = &[
        TurnState::Idle,
        TurnState::Starting,
        TurnState::Running,
        TurnState::Interrupted,
        TurnState::Failed,
        TurnState::Completed,
    ];

    /// The #2181 matrix: every transition from every state, driven against
    /// the declared table so a guard and the table cannot drift apart.
    #[test]
    fn transition_matrix_matches_the_declared_table() {
        for &from in ALL {
            for &to in ALL {
                let declared = TURN_TRANSITIONS
                    .iter()
                    .find(|(state, _)| *state == from)
                    .map(|(_, targets)| targets.contains(&to))
                    .unwrap_or(false);
                assert_eq!(
                    can_transition(from, to),
                    declared,
                    "{from:?} -> {to:?} disagrees with TURN_TRANSITIONS"
                );
                assert!(
                    !(from == to && declared),
                    "{from:?} must not declare a self-transition"
                );
            }
        }
    }

    #[test]
    fn every_state_appears_exactly_once_in_the_table() {
        for &state in ALL {
            let rows = TURN_TRANSITIONS
                .iter()
                .filter(|(from, _)| *from == state)
                .count();
            assert_eq!(rows, 1, "{state:?} must be declared exactly once");
        }
        assert_eq!(TURN_TRANSITIONS.len(), ALL.len());
    }

    #[test]
    fn active_and_settled_partition_every_state() {
        for &state in ALL {
            let active = ACTIVE_TURN_STATES.contains(&state);
            let settled = SETTLED_TURN_STATES.contains(&state);
            assert!(active ^ settled, "{state:?} must be in exactly one side");
            assert_eq!(is_live(state), active);
        }
        assert_eq!(
            ACTIVE_TURN_STATES.len() + SETTLED_TURN_STATES.len(),
            ALL.len()
        );
    }

    #[test]
    fn settled_states_only_leave_through_a_fresh_dispatch() {
        for &state in SETTLED_TURN_STATES {
            for &to in ALL {
                if can_transition(state, to) {
                    // The quit/crash seal may mark a record that never
                    // declared its dispatch (legacy busy-at-quit rows).
                    let quit_seal = state == TurnState::Idle && to == TurnState::Interrupted;
                    assert!(
                        to == TurnState::Starting || quit_seal,
                        "{state:?} -> {to:?}"
                    );
                }
            }
        }
        // A settled turn is never live again without a dispatch.
        for &state in SETTLED_TURN_STATES {
            assert!(!is_live(state));
        }
    }

    #[test]
    fn live_states_settle_but_never_return_to_idle() {
        for &state in ACTIVE_TURN_STATES {
            assert!(is_live(state));
            assert!(!can_transition(state, TurnState::Idle));
            assert!(can_transition(state, TurnState::Interrupted));
            assert!(can_transition(state, TurnState::Failed));
            assert!(can_transition(state, TurnState::Completed));
        }
        assert!(can_transition(TurnState::Starting, TurnState::Running));
        assert!(!can_transition(TurnState::Running, TurnState::Starting));
    }

    #[test]
    fn resumable_means_interrupted_or_failed_only() {
        for &state in ALL {
            assert_eq!(
                is_resumable(state),
                matches!(state, TurnState::Interrupted | TurnState::Failed),
                "{state:?}"
            );
        }
        // Both resumable states can start the continuation turn.
        assert!(can_transition(TurnState::Interrupted, TurnState::Starting));
        assert!(can_transition(TurnState::Failed, TurnState::Starting));
    }

    #[test]
    fn state_strings_round_trip() {
        for &state in ALL {
            assert_eq!(TurnState::parse(state.as_str()), Some(state));
            let json = serde_json::to_string(&state).unwrap();
            assert_eq!(json, format!("\"{}\"", state.as_str()));
            assert_eq!(serde_json::from_str::<TurnState>(&json).unwrap(), state);
        }
        assert_eq!(TurnState::parse("bogus"), None);
        assert_eq!(TurnState::default(), TurnState::Idle);
    }

    #[test]
    fn lifecycle_record_round_trips_with_and_without_a_pending_request() {
        let record = TurnLifecycle {
            state: TurnState::Interrupted,
            at: 1_700_000_000_000,
            pending_request: Some("ship the feature".into()),
        };
        let json = serde_json::to_value(&record).unwrap();
        assert_eq!(json["state"], "interrupted");
        assert_eq!(json["pendingRequest"], "ship the feature");
        assert_eq!(
            serde_json::from_value::<TurnLifecycle>(json).unwrap(),
            record
        );
        let bare = TurnLifecycle::new(TurnState::Completed, 42);
        let json = serde_json::to_value(&bare).unwrap();
        assert!(json.get("pendingRequest").is_none());
        assert_eq!(serde_json::from_value::<TurnLifecycle>(json).unwrap(), bare);
    }

    fn user(id: &str, delivered: bool, steer: bool) -> ResumeMessage {
        ResumeMessage {
            id: id.into(),
            role: "user",
            delivered,
            steer,
        }
    }
    fn assistant(id: &str) -> ResumeMessage {
        ResumeMessage {
            id: id.into(),
            role: "assistant",
            delivered: false,
            steer: false,
        }
    }

    #[test]
    fn resolver_refuses_a_live_turn() {
        let messages = vec![user("u1", false, false)];
        assert_eq!(
            resolve_turn_resume_target(&messages, Some(TurnState::Running), true),
            None
        );
        assert_eq!(
            resolve_turn_resume_target(&messages, Some(TurnState::Interrupted), true),
            None
        );
        assert_eq!(
            resolve_turn_resume_target(&messages, Some(TurnState::Running), false),
            None
        );
    }

    #[test]
    fn resolver_resends_the_never_delivered_request() {
        let messages = vec![assistant("a0"), user("u1", false, false)];
        assert_eq!(
            resolve_turn_resume_target(&messages, Some(TurnState::Starting), false),
            Some(ResumeTarget::Resend {
                message_id: "u1".into()
            })
        );
        // Even with no persisted state at all (a legacy record).
        assert_eq!(
            resolve_turn_resume_target(&messages, None, false),
            Some(ResumeTarget::Resend {
                message_id: "u1".into()
            })
        );
    }

    #[test]
    fn resolver_continues_an_interrupted_delivered_turn() {
        let messages = vec![user("u1", true, false), assistant("a1")];
        assert_eq!(
            resolve_turn_resume_target(&messages, Some(TurnState::Interrupted), false),
            Some(ResumeTarget::Continue {
                state: TurnState::Interrupted
            })
        );
        assert_eq!(
            resolve_turn_resume_target(&messages, Some(TurnState::Failed), false),
            Some(ResumeTarget::Continue {
                state: TurnState::Failed
            })
        );
    }

    #[test]
    fn assistant_activity_after_the_request_proves_delivery() {
        // Legacy rows without a turn link: an answer after the request means
        // the provider received it, so resume continues instead of resending.
        let messages = vec![user("u1", false, false), assistant("a1")];
        assert_eq!(
            resolve_turn_resume_target(&messages, Some(TurnState::Interrupted), false),
            Some(ResumeTarget::Continue {
                state: TurnState::Interrupted
            })
        );
    }

    #[test]
    fn steers_never_become_the_resend_target() {
        let messages = vec![
            user("u1", true, false),
            assistant("a1"),
            user("s1", false, true),
        ];
        assert_eq!(
            resolve_turn_resume_target(&messages, Some(TurnState::Interrupted), false),
            Some(ResumeTarget::Continue {
                state: TurnState::Interrupted
            })
        );
    }

    #[test]
    fn completed_and_never_ran_turns_have_no_target() {
        let messages = vec![user("u1", true, false), assistant("a1")];
        assert_eq!(
            resolve_turn_resume_target(&messages, Some(TurnState::Completed), false),
            None
        );
        assert_eq!(
            resolve_turn_resume_target(&messages, Some(TurnState::Idle), false),
            None
        );
        assert_eq!(resolve_turn_resume_target(&[], None, false), None);
    }
}
