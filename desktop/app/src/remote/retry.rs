use serde_json::Value;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Retry {
    Idempotent,
    Dedupe,
    Never,
}

impl Retry {
    pub fn resendable(self) -> bool {
        !matches!(self, Self::Never)
    }
    pub fn needs_request_id(self) -> bool {
        matches!(self, Self::Dedupe)
    }
}

const IDEMPOTENT: &[&str] = &[
    "devices.list",
    "session.open",
    "environment.describe",
    "projects.list",
    "projects.browse",
    "models.list",
    "sessions.list",
    "sessions.sync",
    "sessions.syncChunk",
    "sessions.get",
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
    "teammates.snapshot",
];

const DEDUPED: &[&str] = &[
    "commands.dispatch",
    "devices.revoke",
    "projects.open",
    "projects.remove",
    "projects.setFolders",
    "settings.set",
    "sessions.delete",
    "attachments.upload",
    "devices.revokeSelf",
    "devices.registerKey",
    "git.switch",
    "git.createBranch",
    "git.worktreeCreate",
    "git.action",
    "files.create",
    "files.write",
    "tasks.stop",
    "teammates.ensure_main",
    "teammates.create",
    "teammates.create_many",
    "teammates.update",
    "teammates.update_settings",
    "teammates.set_status",
    "teammates.remove",
    "teammates.mark_read",
    "teammates.stop_all",
    "teammates.card_action",
    "teammates.watch_save",
    "teammates.watch_delete",
    "teammates.rule_add",
    "teammates.rule_remove",
    "teammates.session_ensure",
    "teammates.react",
];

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
    "write_text_file",
    "git_stage_contents",
    "git_stage_file",
    "git_unstage_file",
    "git_stage_all",
    "git_unstage_all",
    "git_push",
    "git_pull",
    "git_sync",
];

pub fn policy_for(method: &str, params: &Value) -> Retry {
    if IDEMPOTENT.contains(&method) {
        return Retry::Idempotent;
    }
    if method == "workspace.run" {
        let command = params.get("command").and_then(Value::as_str).unwrap_or("");
        return if WORKSPACE_IDEMPOTENT.contains(&command) {
            Retry::Idempotent
        } else {
            Retry::Dedupe
        };
    }
    if DEDUPED.contains(&method) {
        return Retry::Dedupe;
    }
    Retry::Never
}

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
        for command in [
            "read_text_file",
            "git_stage_file",
            "git_push",
            "write_text_file",
        ] {
            assert_eq!(run(command), Retry::Idempotent, "{command}");
        }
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
        assert_eq!(run("not_a_command"), Retry::Dedupe);
    }

    #[test]
    fn an_unclassified_method_is_never_resent() {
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
