// FILE: retry.ts
// Purpose: Whether a host request may be sent twice. A desktop reaches this
//          host through a tunnel, so a request can arrive and its answer be
//          lost; resending is only safe when the second send makes no
//          difference, which is a property of the method, not of the failure.
// Layer: host (request policy; mirrors crates/app-core/src/remote/retry.rs)
//
// `dedupe` methods carry a `requestId` the desktop mints once per call. The
// host records the answer for that id and replays it, so a lost answer costs a
// request and never a second effect. `never` is the default: a method nobody
// classified is not sent twice.

export type Retry = "idempotent" | "dedupe" | "never";

/** Methods whose answer changes nothing. */
export const IDEMPOTENT_METHODS = [
  "environment.describe",
  // Who may reach this host, and a credential that costs nothing to re-issue:
  // both are the same answer twice, so neither needs a request id.
  "devices.list",
  "session.open",
  "projects.list",
  "projects.browse",
  "models.list",
  "sessions.list",
  "sessions.sync",
  "sessions.syncChunk",
  "sessions.get",
  // Writing the same snapshot twice leaves the same state, and its answer is a
  // snapshot: too large to keep for a replay, so it is not made replayable.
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
] as const;

/** Methods that change something, deduped by request id. */
export const DEDUPED_METHODS = [
  "commands.dispatch",
  "projects.open",
  "projects.remove",
  "projects.setFolders",
  "settings.set",
  "sessions.delete",
  "attachments.upload",
  "devices.revokeSelf",
  // Binding a key twice with the same key is the same device state, and the
  // replay saves a second generation bump.
  "devices.registerKey",
  "devices.revoke",
  "git.switch",
  "git.createBranch",
  "git.worktreeCreate",
  "git.action",
  "files.create",
  "files.write",
  "tasks.stop",
] as const;

/** `workspace.run` commands whose repeat is free. Everything else changes
 * something: create, rename, delete, copy, move, commit, stash, checkout,
 * branch, pull request. `workspace.run` is the method the desktop's file and
 * git APIs actually call, so this list is where most of the risk sits. */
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
  // A plain push, so a second one is the same state. A forced push with a lease
  // would not be (the lease goes stale), and would have to move out of this list.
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
