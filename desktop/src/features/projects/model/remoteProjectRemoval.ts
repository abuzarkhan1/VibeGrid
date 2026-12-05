// FILE: remoteProjectRemoval.ts
// Purpose: Remove a project that lives on another machine, from that machine's
//          own project list — but only when it holds no conversations there.
//          The rail's Delete already purges this desktop's copy; a remote
//          project also has a home on the host, and leaving it registered means
//          it reappears on the next project list.
// Layer: Projects model (pure parse + one host request)
// Exports: remoteProjectTarget, remoteRemovalRefusal, removeRemoteProject,
//          forgetRemovedRemoteProject
// Depends on: remote path format, the connections request bridge.

import { REMOTE_PATH_PREFIX } from "../../../shared/lib/remotePaths";
import { asEnvironmentId, type EnvironmentId } from "../../connections/model/protocol";
import { isRemoteProjectPath } from "./recents";
import {
  cachedRemoteProjectThreadCount,
  machineIdForEnvironment,
  remoteRequest,
} from "../../connections/model/connections";
import {
  HOST_CAPABILITY,
  hostCapabilityIssue,
  hostSupports,
} from "../../connections/model/remoteCapabilities";
import {
  forgetRemoteProject,
  remoteProjectFor,
} from "../../connections/model/remoteProjects";

/** `remote://<machine>/<host path>` split for a host request. The machine part
 * is the environment id a project key carries, not the connection record id a
 * request is addressed to; `machineIdForEnvironment` bridges the two. */
export type RemoteProjectTarget = {
  readonly environmentId: EnvironmentId;
  readonly hostPath: string;
};

/**
 * The machine and host path behind a remote project, or null for a local
 * folder (or a malformed key, which the rail never produces).
 */
export function remoteProjectTarget(path: string): RemoteProjectTarget | null {
  if (!isRemoteProjectPath(path)) return null;
  const rest = path.slice(REMOTE_PATH_PREFIX.length);
  const slash = rest.indexOf("/");
  if (slash <= 0) return null;
  const environmentId = rest.slice(0, slash);
  const hostPath = rest.slice(slash);
  if (!environmentId || !hostPath || hostPath === "/") return null;
  return { environmentId: asEnvironmentId(environmentId), hostPath };
}

/**
 * Ask the host to forget the project. The host refuses while it still holds
 * conversations, so the caller shows its message rather than pretending the
 * project is gone. Returns the host's answer so a caller can report it.
 */
export async function removeRemoteProject(
  path: string,
): Promise<{ removed: boolean; reason?: string }> {
  const target = remoteProjectTarget(path);
  if (!target) return { removed: false };
  try {
    const machineId = await machineIdForEnvironment(target.environmentId);
    // Ask what that computer can do first: without the capability the request
    // fails as "Unsupported host method", which tells the user nothing.
    const refusal = await hostRemovalRefusal(machineId);
    if (refusal) return { removed: false, reason: refusal };
    await remoteRequest(machineId, "projects.remove", {
      cwd: target.hostPath,
    });
    return { removed: true };
  } catch (reason) {
    return {
      removed: false,
      reason: reason instanceof Error ? reason.message : String(reason),
    };
  }
}

/** The sentence to show when that computer cannot remove projects, else null.
 * An unanswered handshake is not a refusal: the removal itself can still try. */
async function hostRemovalRefusal(machineId: string): Promise<string | null> {
  try {
    const descriptor = await remoteRequest<{ capabilities?: string[] }>(
      machineId,
      "environment.describe",
      {},
    );
    if (hostSupports(descriptor, HOST_CAPABILITY.removeEmptyProject)) {
      return null;
    }
    return hostCapabilityIssue(
      descriptor,
      HOST_CAPABILITY.removeEmptyProject,
      "That computer",
    )?.message ?? null;
  } catch {
    return null;
  }
}

/**
 * Why this project cannot be taken off another computer, or null when it can.
 *
 * Removing the rail entry is not the same as deleting a folder: the folder and
 * everything in it stay on that machine. A project that still holds
 * conversations is not empty though, and the desktop cannot show what those
 * conversations were, so the refusal is local as well as on the host — the host
 * cannot see a chat this desktop has not sent yet.
 */
export function remoteRemovalRefusal(
  path: string,
  threadCount: number,
): string | null {
  // A key the app cannot address has no host row to ask about, so it is not a
  // project this action can take off a computer.
  if (!remoteProjectTarget(path)) {
    return "Only a project on another computer can be removed this way.";
  }
  if (threadCount > 0) {
    return threadCount === 1
      ? "This project holds a conversation. Archive it instead."
      : `This project holds ${threadCount} conversations. Archive it instead.`;
  }
  return null;
}

/** How many conversations the host has in this project, as this desktop last
 * read it. Undefined means "not read yet", which is not the same as zero. */
export function remoteProjectThreadCount(path: string): number | undefined {
  return cachedRemoteProjectThreadCount(path);
}

/**
 * Whether the rail should offer "Remove from this desktop" for this project.
 * Unknown counts count as "not empty": a surface that cannot count a project's
 * conversations must not offer to drop it, because the host's conversations are
 * invisible from here and the menu would be guessing.
 */
export function canRemoveRemoteProject(
  path: string,
  threadCount: number | undefined,
): boolean {
  return threadCount === 0 && remoteRemovalRefusal(path, threadCount) === null;
}

/**
 * The host answered, so drop the rail entry and the machine key this desktop
 * remembers. Called only after a successful `projects.remove`: a project that
 * is still registered on the host would come back on the next list.
 */
export function forgetRemovedRemoteProject(path: string): void {
  forgetRemoteProject(path);
}

/** The folder's own name, for a confirmation body that has to read well. */
export function remoteProjectLabel(path: string): string {
  const remote = remoteProjectFor(path);
  const hostPath = remote?.cwd ?? remoteProjectTarget(path)?.hostPath;
  if (!hostPath) return path;
  const name = hostPath.replace(/[\\/]+$/, "").split(/[\\/]/).pop();
  return name || hostPath;
}
