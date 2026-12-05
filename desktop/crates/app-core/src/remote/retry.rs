//! Whether a host request may be sent twice.
//!
//! A host is reached through a tunnel or a forwarded port, so a request can be
//! delivered and answered while the answer is lost. The transport cannot tell
//! that apart from "never arrived", and sending it again is only safe when it
//! makes no difference the second time — which is a property of the *method*,
//! not of the failure.
//!
//! Every request is therefore classified once, here:
//!
//! * `Idempotent` — sending it twice is the same as sending it once. Retried.
//! * `Dedupe` — it changes something, and the host replays the first answer for
//!   a repeated request id. Retried with the *same* id, so a lost answer costs a
//!   request and never a second effect.
//! * `Never` — nothing is known about it, so it is not sent twice. This is the
//!   default, so a method added without a decision is treated as unsafe rather
//!   than as harmless.
//!
//! A method the host does not recognise answers with an error, so treating an
//! unknown method as `Never` costs nothing: the caller sees the host's refusal.

use serde_json::Value;

/// What a repeated send of one request means.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Retry {
    /// Same request twice, same result, no second effect. Safe to resend.
    Idempotent,
    /// Changes something, but the host replays the first answer for the same
    /// request id. Safe to resend while the id is unchanged.
    Dedupe,
    /// Not resent. A lost answer is reported as an unknown outcome.
    Never,
}

impl Retry {
    /// Whether the transport may send this request again after a failure that
    /// says nothing about whether it was delivered.
    pub fn resendable(self) -> bool {
        !matches!(self, Self::Never)
    }
    /// Whether the request must carry an id for the host to dedupe on.
    pub fn needs_request_id(self) -> bool {
        matches!(self, Self::Dedupe)
    }
}

/// Methods whose answer changes nothing, so a repeat is free.
const IDEMPOTENT: &[&str] = &[
    // Who may reach this host: a read, and the same answer twice.
    "devices.list",
    // A second session costs only a row that expires on its own.
    "session.open",
    "environment.describe",
    "projects.list",
    "projects.browse",
    "models.list",
    "sessions.list",
    "sessions.sync",
    "sessions.syncChunk",
    "sessions.get",
    // The same snapshot twice leaves the same state; the answer is a snapshot
    // too, which is too large to keep for a replay.
    "sessions.update",
    "events.read",
    "attachments.read",
    "settings.get",
    "git.diff",
    "git.fileDiff",
    "git.branches",
    "git.worktrees",
    "git.index",
    "files.read",
    "files.list",
    "files.index",
    "files.search",
    "files.searchContent",
];

/// Methods that change something, and that the host dedupes by request id.
const DEDUPED: &[&str] = &[
    "commands.dispatch",
    // Revoking twice reaches the same end state; the id makes the second send
    // replay instead of answering for a device that is already gone.
    "devices.revoke",
    "projects.open",
    "projects.remove",
    "projects.setFolders",
    "settings.set",
    "sessions.delete",
    "attachments.upload",
    "devices.revokeSelf",
    // Binding a key twice with the same key is the same device state; the replay
    // saves a second generation bump.
    "devices.registerKey",
    "git.switch",
    "git.createBranch",
    "git.worktreeCreate",
    "git.action",
    "files.create",
    "files.write",
    "tasks.stop",
];

/// `workspace.run` is one method whose effect depends on the command it runs,
/// so the command decides. Anything not named here changes something.
const WORKSPACE_IDEMPOTENT: &[&str] = &[
    "list_dir",
    "list_project_files",
    "read_text_file",
    "read_binary_file",
    "read_file_preview",
    "stat_files",
    "git_diff_index",
    "git_diff_files",
    "git_diff_stats",
    "git_file_diff",
    "git_locate_files",
    "git_head_message",
    "git_history",
    "git_commit_files",
    "git_commit_file_diff",
    "git_staged_context",
    "git_range_context",
    "git_branches",
    "git_worktrees",
    "git_pr_status",
    "search_project",
    // The same bytes written twice leave the same file; the same staged set
    // staged twice is the same index.
    "write_text_file",
    "git_stage_contents",
    "git_stage_file",
    "git_unstage_file",
    "git_stage_all",
    "git_unstage_all",
    // A plain push, so a second one is the same state. A forced push with a
    // lease would not be (the lease goes stale), and would have to move out of
    // this list rather than be resent.
    "git_push",
    "git_pull",
    "git_sync",
];

/// How a call to `method` with `params` may be repeated.
pub fn policy_for(method: &str, params: &Value) -> Retry {
    if IDEMPOTENT.contains(&method) {
        return Retry::Idempotent;
    }
    if method == "workspace.run" {
        let command = params.get("command").and_then(Value::as_str).unwrap_or("");
        return if WORKSPACE_IDEMPOTENT.contains(&command) {
            Retry::Idempotent
        } else {
            // A workspace command that changes something: create, rename,
            // delete, copy, move, commit, stash, checkout, branch, or a pull
            // request. The host dedupes it by request id.
            Retry::Dedupe
        };
    }
    if DEDUPED.contains(&method) {
        return Retry::Dedupe;
    }
    Retry::Never
}

/// A request id the host dedupes on. Random, because two desktops can send the
/// same request at the same moment and must not be mistaken for each other.
pub fn request_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_are_free_to_repeat() {
        for method in ["sessions.list", "files.read", "git.diff", "settings.get"] {
            assert_eq!(
                policy_for(method, &json!({})),
                Retry::Idempotent,
                "{method}"
            );
        }
    }

    #[test]
    fn everything_that_changes_something_carries_a_request_id() {
        for method in [
            "commands.dispatch",
            "projects.remove",
            "git.worktreeCreate",
            "git.action",
            "files.create",
            "tasks.stop",
        ] {
            let policy = policy_for(method, &json!({}));
            assert_eq!(policy, Retry::Dedupe, "{method}");
            assert!(policy.needs_request_id(), "{method}");
            assert!(policy.resendable(), "{method}");
        }
    }

    #[test]
    fn a_workspace_command_decides_for_itself() {
        let run = |command: &str| policy_for("workspace.run", &json!({ "command": command }));
        // Reads and set-shaped writes are free.
        for command in [
            "read_text_file",
            "git_stage_file",
            "git_push",
            "write_text_file",
        ] {
            assert_eq!(run(command), Retry::Idempotent, "{command}");
        }
        // These are where a blind resend would commit, stash or delete twice.
        for command in [
            "delete_path",
            "move_path",
            "create_path",
            "git_commit",
            "git_stash",
            "git_checkout",
            "git_create_branch",
            "git_pr_create",
            "git_discard_all",
        ] {
            assert_eq!(run(command), Retry::Dedupe, "{command}");
        }
        // A command the host rejects anyway: deduped rather than dropped, so the
        // user still sees the host's own refusal.
        assert_eq!(run("not_a_command"), Retry::Dedupe);
    }

    #[test]
    fn an_unclassified_method_is_never_resent() {
        // The default is the safe one: a method nobody classified is not sent
        // twice, because nothing here says a second send is harmless.
        for method in ["something.new", "", "workspace.run.extra"] {
            assert_eq!(policy_for(method, &json!({})), Retry::Never, "{method}");
            assert!(!Retry::Never.resendable());
        }
    }

    #[test]
    fn request_ids_are_distinct() {
        let ids: std::collections::HashSet<String> = (0..64).map(|_| request_id()).collect();
        assert_eq!(ids.len(), 64);
        assert!(ids.iter().all(|id| id.len() == 36));
    }
}
