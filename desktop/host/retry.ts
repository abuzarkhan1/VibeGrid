export type Retry = "idempotent" | "dedupe" | "never";

export const IDEMPOTENT_METHODS = [
  "environment.describe",
  "devices.list",
  "session.open",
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
] as const;

export const DEDUPED_METHODS = [
  "commands.dispatch",
  "projects.open",
  "projects.remove",
  "projects.setFolders",
  "settings.set",
  "sessions.delete",
  "attachments.upload",
  "devices.revokeSelf",
  "devices.registerKey",
  "devices.revoke",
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
] as const;

export const WORKSPACE_IDEMPOTENT = [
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
] as const;

export function policyFor(method: string, params: unknown): Retry {
  if ((IDEMPOTENT_METHODS as readonly string[]).includes(method)) {
    return "idempotent";
  }
  if (method === "workspace.run") {
    const command =
      params && typeof params === "object"
        ? (params as { command?: unknown }).command
        : undefined;
    return typeof command === "string" &&
      (WORKSPACE_IDEMPOTENT as readonly string[]).includes(command)
      ? "idempotent"
      : "dedupe";
  }
  if ((DEDUPED_METHODS as readonly string[]).includes(method)) return "dedupe";
  return "never";
}
