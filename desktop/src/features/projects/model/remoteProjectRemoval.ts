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

export type RemoteProjectTarget = {
  readonly environmentId: EnvironmentId;
  readonly hostPath: string;
};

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

export async function removeRemoteProject(
  path: string,
): Promise<{ removed: boolean; reason?: string }> {
  const target = remoteProjectTarget(path);
  if (!target) return { removed: false };
  try {
    const machineId = await machineIdForEnvironment(target.environmentId);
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

export function remoteRemovalRefusal(
  path: string,
  threadCount: number,
): string | null {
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

export function remoteProjectThreadCount(path: string): number | undefined {
  return cachedRemoteProjectThreadCount(path);
}

export function canRemoveRemoteProject(
  path: string,
  threadCount: number | undefined,
): boolean {
  return threadCount === 0 && remoteRemovalRefusal(path, threadCount) === null;
}

export function forgetRemovedRemoteProject(path: string): void {
  forgetRemoteProject(path);
}

export function remoteProjectLabel(path: string): string {
  const remote = remoteProjectFor(path);
  const hostPath = remote?.cwd ?? remoteProjectTarget(path)?.hostPath;
  if (!hostPath) return path;
  const name = hostPath.replace(/[\\/]+$/, "").split(/[\\/]/).pop();
  return name || hostPath;
}
