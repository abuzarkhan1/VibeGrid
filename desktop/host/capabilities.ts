// FILE: capabilities.ts
// Purpose: What this host can do, advertised once in the handshake. A desktop
//          reads the list instead of guessing from a protocol version, so a
//          feature that lands on one side only is gated rather than silently
//          missing. Older hosts send a shorter list, which is why the client
//          treats everything but `sessions` as optional.
// Layer: host (handshake data)
//
// There is no capabilities version on the wire: nothing reads one. A name means
// what it says, and a capability whose meaning changes gets a new name, which is
// the one thing a version could not tell an older desktop anyway.

/**
 * Every capability this host implements. A desktop shows a feature only when
 * its capability is here; a name added here must have a method behind it in
 * `server.ts`, and a method a desktop may call without checking must be here so
 * the desktop can refuse early instead of failing mid-operation.
 */
export const HOST_CAPABILITIES = [
  "sessions",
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
  // A device can prove each request with a key it holds, instead of relying on
  // its credential alone. A host without this name keeps the old behaviour, and
  // a desktop that sees it binds a key at the next pairing.
  "auth.deviceProof",
  // The device list and per-device revocation, for a person deciding which
  // computers may reach this host.
  "devices.manage",
  // A device can trade its long-lived credential for one that expires, so a copy
  // of the long-lived one stops buying anything after the first session opens.
  "auth.sessionCredential",
] as const;

export type HostCapability = (typeof HOST_CAPABILITIES)[number];

/** A copy for the handshake: the constant list is not sent by reference. */
export function advertisedCapabilities(): string[] {
  return [...HOST_CAPABILITIES];
}
