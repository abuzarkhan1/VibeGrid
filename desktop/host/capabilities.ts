export const HOST_CAPABILITIES = [
  "sessions",
  "teammates",
  "projects.browse",
  "projects.additionalFolders",
  "sidebar.removeEmptyProject",
  "settings.hostOwned",
  "settings.hostDefaults",
  "models.list",
  "approvals",
  "questions",
  "diff",
  "git.branches",
  "git.switch",
  "git.createBranch",
  "git.worktrees",
  "git.worktreeCreate",
  "files.read",
  "files.list",
  "files.index",
  "workspace.run",
  "files.search",
  "files.searchContent",
  "files.create",
  "files.write",
  "git.index",
  "git.fileDiff",
  "git.action",
  "attachments.upload",
  "attachments.read",
  "sessions.draft",
  "sessions.plan",
  "tunnel.v2",
  "auth.deviceProof",
  "devices.manage",
  "auth.sessionCredential",
] as const;

export type HostCapability = (typeof HOST_CAPABILITIES)[number];

export function advertisedCapabilities(): string[] {
  return [...HOST_CAPABILITIES];
}
