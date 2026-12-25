export const HOST_CAPABILITY = {
  sessions: "sessions",
  teammates: "teammates",
  projectsBrowse: "projects.browse",
  removeEmptyProject: "sidebar.removeEmptyProject",
  hostSettings: "settings.hostOwned",
  hostDefaults: "settings.hostDefaults",
  models: "models.list",
  approvals: "approvals",
  questions: "questions",
  diff: "diff",
  branches: "git.branches",
  switchBranch: "git.switch",
  createBranch: "git.createBranch",
  worktrees: "git.worktrees",
  createWorktree: "git.worktreeCreate",
  readFile: "files.read",
  listFiles: "files.list",
  fileIndex: "files.index",
  runWorkspace: "workspace.run",
  searchFiles: "files.search",
  searchContent: "files.searchContent",
  createFile: "files.create",
  writeFile: "files.write",
  stageFiles: "git.index",
  fileDiff: "git.fileDiff",
  gitAction: "git.action",
  uploadAttachment: "attachments.upload",
  readAttachment: "attachments.read",
  drafts: "sessions.draft",
  plan: "sessions.plan",
  projectFolders: "projects.additionalFolders",
  tunnelV2: "tunnel.v2",
  deviceProof: "auth.deviceProof",
  devicesManage: "devices.manage",
  sessionCredential: "auth.sessionCredential",
} as const;

export type HostCapability =
  (typeof HOST_CAPABILITY)[keyof typeof HOST_CAPABILITY];

export const REQUIRED_HOST_CAPABILITIES: readonly HostCapability[] = [
  HOST_CAPABILITY.sessions,
];

export const HOST_CAPABILITY_LABEL: Partial<Record<HostCapability, string>> = {
  [HOST_CAPABILITY.removeEmptyProject]: "removing a project from the sidebar",
  [HOST_CAPABILITY.hostSettings]: "editing that computer's settings",
  [HOST_CAPABILITY.hostDefaults]: "that computer's own defaults",
  [HOST_CAPABILITY.projectFolders]: "additional project folders",
  [HOST_CAPABILITY.runWorkspace]: "Explorer and Changes",
  [HOST_CAPABILITY.createWorktree]: "creating worktrees",
  [HOST_CAPABILITY.drafts]: "saved drafts",
  [HOST_CAPABILITY.plan]: "turn plans",
  [HOST_CAPABILITY.uploadAttachment]: "attachments",
  [HOST_CAPABILITY.teammates]: "Crew on that computer",
};

type CapabilityHolder = { capabilities?: readonly string[] } | undefined;

export function hostSupports(
  host: CapabilityHolder,
  capability: HostCapability,
): boolean {
  return host?.capabilities?.includes(capability) ?? false;
}

export function hostCapabilityIssue(
  host: CapabilityHolder,
  capability: HostCapability,
  name = "This computer",
): { message: string; action: "update-host" | "reconnect" } | null {
  if (!host) {
    return {
      message: `${name} is not connected. Reconnect it and try again.`,
      action: "reconnect",
    };
  }
  if (hostSupports(host, capability)) return null;
  const feature = HOST_CAPABILITY_LABEL[capability] ?? "this feature";
  return {
    message: `${name} does not support ${feature} yet. Update VibeGrid on that computer, then reconnect.`,
    action: "update-host",
  };
}

export function hostUpdateHint(
  host: CapabilityHolder,
  needed: readonly HostCapability[] = [
    HOST_CAPABILITY.runWorkspace,
    HOST_CAPABILITY.createWorktree,
  ],
): string | null {
  const missing = needed.filter((capability) => !hostSupports(host, capability));
  if (missing.length === 0) return null;
  const labels = missing.map(
    (capability) => HOST_CAPABILITY_LABEL[capability] ?? capability,
  );
  return labels.length === 1
    ? `Connected · host update needed for ${labels[0]}`
    : `Connected · host update needed for ${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}

export function hostMissingRequired(
  host: CapabilityHolder,
): HostCapability[] {
  if (!host) return [...REQUIRED_HOST_CAPABILITIES];
  return REQUIRED_HOST_CAPABILITIES.filter(
    (capability) => !hostSupports(host, capability),
  );
}
