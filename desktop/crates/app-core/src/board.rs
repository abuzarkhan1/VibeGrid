//! Kanban board + attention derivation, mirroring the React board model
//! (`src/features/board/model/board.ts`). One card per project session; the
//! column and attention flags are derived from thread state, never stored.
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Column {
    Draft,
    InProgress,
    AwaitingYou,
    Done,
}

pub const COLUMN_ORDER: [Column; 4] = [
    Column::Draft,
    Column::InProgress,
    Column::AwaitingYou,
    Column::Done,
];

impl Column {
    pub fn label(self) -> &'static str {
        match self {
            Column::Draft => "Draft",
            Column::InProgress => "In progress",
            Column::AwaitingYou => "Awaiting you",
            Column::Done => "Done",
        }
    }

    /// Stable key used by per-column card ordering, matching the web board.
    pub fn id(self) -> &'static str {
        match self {
            Column::Draft => "draft",
            Column::InProgress => "inProgress",
            Column::AwaitingYou => "awaitingYou",
            Column::Done => "done",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum AttentionFlag {
    Failed,
    Stuck,
    AwaitingApproval,
    AwaitingInput,
    NeedsReview,
}

impl AttentionFlag {
    pub fn label(self) -> &'static str {
        match self {
            AttentionFlag::Failed => "Failed",
            AttentionFlag::Stuck => "Stuck",
            AttentionFlag::AwaitingApproval => "Awaiting approval",
            AttentionFlag::AwaitingInput => "Awaiting input",
            AttentionFlag::NeedsReview => "Needs review",
        }
    }

    fn rank(self) -> u8 {
        match self {
            AttentionFlag::Failed => 0,
            AttentionFlag::AwaitingApproval => 1,
            AttentionFlag::AwaitingInput => 2,
            AttentionFlag::NeedsReview => 3,
            AttentionFlag::Stuck => 4,
        }
    }
}

pub const STUCK_WARN_MS: u64 = 20 * 60_000;
pub const STUCK_HARD_MS: u64 = 40 * 60_000;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BoardInput {
    pub id: String,
    pub title: String,
    pub provider: String,
    pub busy: bool,
    pub pending_approval: bool,
    pub pending_input: bool,
    pub plan_ready: bool,
    pub failed: bool,
    pub has_user_turn: bool,
    pub last_activity_at: Option<u64>,
    pub worktree_removed: bool,
    pub latest_reply_preview: Option<String>,
    /// Distinct pull requests the thread mentions, for the card's chip.
    pub pull_requests: usize,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BoardCard {
    pub id: String,
    pub title: String,
    pub provider: String,
    pub column: Column,
    pub flags: Vec<AttentionFlag>,
    pub last_activity_at: Option<u64>,
    pub latest_reply_preview: Option<String>,
    pub pull_requests: usize,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BoardColumn {
    pub key: Column,
    pub label: &'static str,
    pub cards: Vec<BoardCard>,
}

fn attention_reason(input: &BoardInput, age: Option<u64>) -> Option<AttentionFlag> {
    if input.worktree_removed {
        return None;
    }
    if input.failed {
        return Some(AttentionFlag::Failed);
    }
    if input.pending_approval {
        return Some(AttentionFlag::AwaitingApproval);
    }
    if input.pending_input {
        return Some(AttentionFlag::AwaitingInput);
    }
    if input.plan_ready {
        return Some(AttentionFlag::NeedsReview);
    }
    if input.busy {
        if let Some(age) = age {
            if age >= STUCK_HARD_MS {
                return Some(AttentionFlag::Stuck);
            }
        }
    }
    None
}

pub fn derive_card(input: &BoardInput, now: u64) -> BoardCard {
    let age = input.last_activity_at.map(|at| now.saturating_sub(at));
    let reason = attention_reason(input, age);
    let mut flags = Vec::new();
    let column = if let Some(reason) = reason {
        flags.push(reason);
        Column::AwaitingYou
    } else if input.busy {
        if let Some(age) = age {
            if age >= STUCK_WARN_MS {
                flags.push(AttentionFlag::Stuck);
            }
        }
        Column::InProgress
    } else if !input.has_user_turn {
        Column::Draft
    } else {
        Column::Done
    };
    BoardCard {
        id: input.id.clone(),
        title: input.title.clone(),
        provider: input.provider.clone(),
        column,
        flags,
        last_activity_at: input.last_activity_at,
        latest_reply_preview: input.latest_reply_preview.clone(),
        pull_requests: input.pull_requests,
    }
}

pub fn derive_cards(inputs: &[BoardInput], now: u64) -> Vec<BoardCard> {
    inputs.iter().map(|input| derive_card(input, now)).collect()
}

pub fn columns(cards: &[BoardCard]) -> Vec<BoardColumn> {
    COLUMN_ORDER
        .iter()
        .map(|&key| BoardColumn {
            key,
            label: key.label(),
            cards: cards
                .iter()
                .filter(|card| card.column == key)
                .cloned()
                .collect(),
        })
        .collect()
}

pub fn attention_cards(cards: &[BoardCard]) -> Vec<BoardCard> {
    let mut out: Vec<BoardCard> = cards
        .iter()
        .filter(|card| card.column == Column::AwaitingYou)
        .cloned()
        .collect();
    out.sort_by(|a, b| {
        let rank_a = a.flags.first().map_or(5, |flag| flag.rank());
        let rank_b = b.flags.first().map_or(5, |flag| flag.rank());
        rank_a
            .cmp(&rank_b)
            .then_with(|| b.last_activity_at.cmp(&a.last_activity_at))
            .then_with(|| a.id.cmp(&b.id))
    });
    out
}

/// Moves `id` to `to_index` inside `ids`, clamping the target. Unknown ids are
/// returned unchanged; mirrors the web board's moveWithinColumn.
pub fn move_within(ids: &[String], id: &str, to_index: usize) -> Vec<String> {
    let Some(from) = ids.iter().position(|value| value == id) else {
        return ids.to_vec();
    };
    let mut next = ids.to_vec();
    let value = next.remove(from);
    next.insert(to_index.min(next.len()), value);
    next
}

fn activity_order(a: &BoardCard, b: &BoardCard) -> std::cmp::Ordering {
    b.last_activity_at
        .cmp(&a.last_activity_at)
        .then_with(|| a.id.cmp(&b.id))
}

/// Applies a stored per-column order. Cards the order mentions come first in
/// that order; everything else follows by recent activity, so a session the
/// order has never seen still lands next to its peers.
pub fn apply_order(cards: &[BoardCard], order: &[String]) -> Vec<BoardCard> {
    if order.is_empty() {
        let mut sorted = cards.to_vec();
        sorted.sort_by(activity_order);
        return sorted;
    }
    let position: std::collections::HashMap<&str, usize> = order
        .iter()
        .enumerate()
        .map(|(index, id)| (id.as_str(), index))
        .collect();
    let (mut known, mut rest): (Vec<_>, Vec<_>) = cards
        .iter()
        .cloned()
        .partition(|card| position.contains_key(card.id.as_str()));
    known.sort_by_key(|card| position[card.id.as_str()]);
    rest.sort_by(activity_order);
    known.extend(rest);
    known
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: u64 = 1_000_000_000_000;

    fn input(id: &str) -> BoardInput {
        BoardInput {
            id: id.into(),
            title: id.into(),
            provider: "claude".into(),
            busy: false,
            pending_approval: false,
            pending_input: false,
            plan_ready: false,
            failed: false,
            has_user_turn: true,
            last_activity_at: Some(NOW),
            worktree_removed: false,
            latest_reply_preview: None,
            pull_requests: 0,
        }
    }

    #[test]
    fn card_carries_the_latest_reply_preview() {
        let mut raw = input("a");
        raw.latest_reply_preview = Some("Done · tests pass".into());
        let card = derive_card(&raw, NOW);
        assert_eq!(
            card.latest_reply_preview.as_deref(),
            Some("Done · tests pass")
        );
    }

    #[test]
    fn card_carries_its_thread_pull_request_count() {
        let mut raw = input("a");
        raw.pull_requests = 3;
        assert_eq!(derive_card(&raw, NOW).pull_requests, 3);
    }

    #[test]
    fn card_without_a_reply_has_no_preview() {
        assert_eq!(derive_card(&input("a"), NOW).latest_reply_preview, None);
    }

    #[test]
    fn settled_session_with_a_user_turn_is_done() {
        let card = derive_card(&input("a"), NOW);
        assert_eq!(card.column, Column::Done);
        assert!(card.flags.is_empty());
    }

    #[test]
    fn session_without_a_user_turn_is_draft() {
        let mut raw = input("a");
        raw.has_user_turn = false;
        assert_eq!(derive_card(&raw, NOW).column, Column::Draft);
    }

    #[test]
    fn busy_session_is_in_progress() {
        let mut raw = input("a");
        raw.busy = true;
        let card = derive_card(&raw, NOW);
        assert_eq!(card.column, Column::InProgress);
        assert!(card.flags.is_empty());
    }

    #[test]
    fn failed_hoists_to_awaiting_you_with_failed_flag() {
        let mut raw = input("a");
        raw.failed = true;
        raw.busy = true;
        let card = derive_card(&raw, NOW);
        assert_eq!(card.column, Column::AwaitingYou);
        assert_eq!(card.flags, vec![AttentionFlag::Failed]);
    }

    #[test]
    fn pending_approval_hoists_to_awaiting_you() {
        let mut raw = input("a");
        raw.pending_approval = true;
        let card = derive_card(&raw, NOW);
        assert_eq!(card.column, Column::AwaitingYou);
        assert_eq!(card.flags, vec![AttentionFlag::AwaitingApproval]);
    }

    #[test]
    fn pending_input_hoists_to_awaiting_you() {
        let mut raw = input("a");
        raw.pending_input = true;
        let card = derive_card(&raw, NOW);
        assert_eq!(card.column, Column::AwaitingYou);
        assert_eq!(card.flags, vec![AttentionFlag::AwaitingInput]);
    }

    #[test]
    fn plan_ready_hoists_to_awaiting_you_as_needs_review() {
        let mut raw = input("a");
        raw.plan_ready = true;
        let card = derive_card(&raw, NOW);
        assert_eq!(card.column, Column::AwaitingYou);
        assert_eq!(card.flags, vec![AttentionFlag::NeedsReview]);
    }

    #[test]
    fn attention_precedence_failed_over_approval_over_input_over_plan() {
        let mut raw = input("a");
        raw.failed = true;
        raw.pending_approval = true;
        raw.pending_input = true;
        raw.plan_ready = true;
        assert_eq!(derive_card(&raw, NOW).flags, vec![AttentionFlag::Failed]);
        raw.failed = false;
        assert_eq!(
            derive_card(&raw, NOW).flags,
            vec![AttentionFlag::AwaitingApproval]
        );
        raw.pending_approval = false;
        assert_eq!(
            derive_card(&raw, NOW).flags,
            vec![AttentionFlag::AwaitingInput]
        );
        raw.pending_input = false;
        assert_eq!(
            derive_card(&raw, NOW).flags,
            vec![AttentionFlag::NeedsReview]
        );
    }

    #[test]
    fn warn_stuck_adds_a_pill_while_in_progress() {
        let mut raw = input("a");
        raw.busy = true;
        raw.last_activity_at = Some(NOW - STUCK_WARN_MS);
        let card = derive_card(&raw, NOW);
        assert_eq!(card.column, Column::InProgress);
        assert_eq!(card.flags, vec![AttentionFlag::Stuck]);
    }

    #[test]
    fn hard_stuck_hoists_to_awaiting_you() {
        let mut raw = input("a");
        raw.busy = true;
        raw.last_activity_at = Some(NOW - STUCK_HARD_MS);
        let card = derive_card(&raw, NOW);
        assert_eq!(card.column, Column::AwaitingYou);
        assert_eq!(card.flags, vec![AttentionFlag::Stuck]);
    }

    #[test]
    fn just_under_warn_threshold_has_no_pill() {
        let mut raw = input("a");
        raw.busy = true;
        raw.last_activity_at = Some(NOW - STUCK_WARN_MS + 1);
        let card = derive_card(&raw, NOW);
        assert_eq!(card.column, Column::InProgress);
        assert!(card.flags.is_empty());
    }

    #[test]
    fn null_heartbeat_never_flags_stuck() {
        let mut raw = input("a");
        raw.busy = true;
        raw.last_activity_at = None;
        let card = derive_card(&raw, NOW);
        assert_eq!(card.column, Column::InProgress);
        assert!(card.flags.is_empty());
    }

    #[test]
    fn idle_session_is_never_stuck() {
        let mut raw = input("a");
        raw.busy = false;
        raw.last_activity_at = Some(NOW - STUCK_HARD_MS * 2);
        let card = derive_card(&raw, NOW);
        assert_eq!(card.column, Column::Done);
        assert!(card.flags.is_empty());
    }

    #[test]
    fn worktree_removed_suppresses_attention() {
        let mut raw = input("a");
        raw.worktree_removed = true;
        raw.pending_approval = true;
        raw.failed = true;
        let card = derive_card(&raw, NOW);
        assert_eq!(card.column, Column::Done);
        assert!(card.flags.is_empty());
    }

    #[test]
    fn worktree_removed_busy_session_stays_in_progress_with_warn_pill() {
        let mut raw = input("a");
        raw.worktree_removed = true;
        raw.busy = true;
        raw.last_activity_at = Some(NOW - STUCK_HARD_MS);
        let card = derive_card(&raw, NOW);
        assert_eq!(card.column, Column::InProgress);
        assert_eq!(card.flags, vec![AttentionFlag::Stuck]);
    }

    #[test]
    fn columns_group_in_fixed_order() {
        let mut draft = input("d");
        draft.has_user_turn = false;
        let mut busy = input("p");
        busy.busy = true;
        let mut awaiting = input("w");
        awaiting.pending_approval = true;
        let done = input("x");
        let cards = derive_cards(&[done, busy, draft, awaiting], NOW);
        let grouped = columns(&cards);
        let keys: Vec<Column> = grouped.iter().map(|c| c.key).collect();
        assert_eq!(keys, COLUMN_ORDER.to_vec());
        assert_eq!(grouped[0].cards[0].id, "d");
        assert_eq!(grouped[1].cards[0].id, "p");
        assert_eq!(grouped[2].cards[0].id, "w");
        assert_eq!(grouped[3].cards[0].id, "x");
    }

    #[test]
    fn attention_sorts_by_severity_then_recent_activity() {
        let mut failed = input("failed");
        failed.failed = true;
        failed.last_activity_at = Some(NOW - 5_000);
        let mut approval_old = input("approval-old");
        approval_old.pending_approval = true;
        approval_old.last_activity_at = Some(NOW - 9_000);
        let mut approval_new = input("approval-new");
        approval_new.pending_approval = true;
        approval_new.last_activity_at = Some(NOW - 1_000);
        let mut stuck = input("stuck");
        stuck.busy = true;
        stuck.last_activity_at = Some(NOW - STUCK_HARD_MS);
        let cards = derive_cards(&[stuck, approval_old, failed, approval_new], NOW);
        let queue = attention_cards(&cards);
        let ids: Vec<&str> = queue.iter().map(|c| c.id.as_str()).collect();
        assert_eq!(ids, vec!["failed", "approval-new", "approval-old", "stuck"]);
    }

    #[test]
    fn attention_excludes_non_awaiting_cards() {
        let mut busy = input("p");
        busy.busy = true;
        let done = input("x");
        let mut awaiting = input("w");
        awaiting.pending_input = true;
        let cards = derive_cards(&[busy, done, awaiting], NOW);
        let queue = attention_cards(&cards);
        assert_eq!(queue.len(), 1);
        assert_eq!(queue[0].id, "w");
    }

    #[test]
    fn attention_ties_break_by_id_and_null_activity_sorts_last() {
        let mut a = input("a");
        a.pending_approval = true;
        a.last_activity_at = None;
        let mut b = input("b");
        b.pending_approval = true;
        b.last_activity_at = None;
        let mut c = input("c");
        c.pending_approval = true;
        c.last_activity_at = Some(NOW);
        let cards = derive_cards(&[a, b, c], NOW);
        let queue = attention_cards(&cards);
        let ids: Vec<&str> = queue.iter().map(|c| c.id.as_str()).collect();
        assert_eq!(ids, vec!["c", "a", "b"]);
    }

    #[test]
    fn card_carries_identity_and_heartbeat() {
        let mut raw = input("a");
        raw.title = "Build the thing".into();
        raw.provider = "codex".into();
        raw.last_activity_at = Some(NOW - 42);
        let card = derive_card(&raw, NOW);
        assert_eq!(card.id, "a");
        assert_eq!(card.title, "Build the thing");
        assert_eq!(card.provider, "codex");
        assert_eq!(card.last_activity_at, Some(NOW - 42));
    }

    fn done_card(id: &str, at: u64) -> BoardCard {
        let mut raw = input(id);
        raw.last_activity_at = Some(at);
        derive_card(&raw, at)
    }

    fn ids(cards: &[BoardCard]) -> Vec<&str> {
        cards.iter().map(|card| card.id.as_str()).collect()
    }

    fn strings(values: &[&str]) -> Vec<String> {
        values.iter().map(|value| value.to_string()).collect()
    }

    #[test]
    fn move_within_reorders_and_clamps() {
        let ids = strings(&["a", "b", "c"]);
        assert_eq!(move_within(&ids, "c", 0), strings(&["c", "a", "b"]));
        assert_eq!(move_within(&ids, "a", 99), strings(&["b", "c", "a"]));
        assert_eq!(move_within(&ids, "missing", 1), ids);
    }

    #[test]
    fn apply_order_puts_known_ids_first_and_appends_new_ones() {
        let cards = vec![done_card("a", 10), done_card("b", 20), done_card("c", 30)];
        let order = strings(&["c", "a"]);
        assert_eq!(ids(&apply_order(&cards, &order)), vec!["c", "a", "b"]);
    }

    #[test]
    fn empty_order_falls_back_to_recent_activity_then_id() {
        let cards = vec![done_card("b", 10), done_card("a", 10), done_card("c", 30)];
        assert_eq!(ids(&apply_order(&cards, &[])), vec!["c", "a", "b"]);
    }

    #[test]
    fn order_ids_absent_from_the_board_are_ignored() {
        let cards = vec![done_card("a", 10), done_card("b", 20), done_card("c", 30)];
        let order = strings(&["ghost", "b"]);
        assert_eq!(ids(&apply_order(&cards, &order)), vec!["b", "c", "a"]);
    }
}
