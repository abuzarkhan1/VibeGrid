// FILE: remoteCapabilities.ts
// Purpose: The one place a desktop asks "can the computer on the other end do
//          this?". The host advertises its capabilities in the handshake; this
//          module names them, says which the desktop cannot work without, and
//          turns a missing one into the sentence a person reads. A feature that
//          reaches a host without its capability is refused here, before a
//          request fails halfway and leaves the user guessing.
// Layer: Connections model (pure)

/** Environment variables and names a host may advertise. */
export const HOST_CAPABILITY = {
  sessions: "sessions",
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
  /** The host verifies a per-request proof from a device key. */
  deviceProof: "auth.deviceProof",
  /** The host can list the devices allowed to reach it, and revoke one. */
  devicesManage: "devices.manage",
  /** The host issues a short-lived session credential in exchange for the
   * device's own. */
  sessionCredential: "auth.sessionCredential",
} as const;

export type HostCapability =
  (typeof HOST_CAPABILITY)[keyof typeof HOST_CAPABILITY];

/**
 * Without these a connected computer is not usable at all, so the desktop says
 * "update the host" instead of showing a shell that cannot load. Everything
 * else is optional: a feature is hidden or refused, and the rest keeps working.
 */
export const REQUIRED_HOST_CAPABILITIES: readonly HostCapability[] = [
  HOST_CAPABILITY.sessions,
];

/** What a connected computer is missing, in the order a person reads it. */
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
};

type CapabilityHolder = { capabilities?: readonly string[] } | undefined;

/** Whether that computer advertised the capability. Unknown counts as no. */
export function hostSupports(
  host: CapabilityHolder,
  capability: HostCapability,
): boolean {
  return host?.capabilities?.includes(capability) ?? false;
}

/**
 * Why a feature is unavailable on that computer, or null when it is available.
 * `action` tells the surface which recovery to offer: the user cannot fix a
 * missing capability on this computer, only by updating or reconnecting.
 */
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

/**
 * The single sentence a connections row shows for an out-of-date host, or null
 * when it advertises everything the row needs. Replaces per-row lists of
 * capabilities with one decision.
 */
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

/** Whether the host is too old to be usable at all (not merely out of date). */
export function hostMissingRequired(
  host: CapabilityHolder,
): HostCapability[] {
  if (!host) return [...REQUIRED_HOST_CAPABILITIES];
  return REQUIRED_HOST_CAPABILITIES.filter(
    (capability) => !hostSupports(host, capability),
  );
}
