// FILE: backgroundTaskStop.ts
// Purpose: Stop one background task wherever it actually runs. A local session
//          stops it through its live adapter; a session on a connected machine
//          asks that machine's host, because the process belongs to the host,
//          not to this desktop. Failures come back as a reason the dock shows,
//          never as a silently swallowed promise.
// Layer: Sessions model (no UI)
// Exports: StopBackgroundTaskResult, stopSessionBackgroundTask, sessionRunsRemotely
// Depends on: the harness stop call, the connections request bridge, remote paths,
//             the shell-tab -> host-session binding.

import { REMOTE_PATH_PREFIX } from "../../../shared/lib/remotePaths";
import {
  machineIdForEnvironment,
  remoteRequest,
  remoteSessionFor,
} from "../../connections/model/connections";
import type { Session } from "./session";
import { asEnvironmentId } from "../../connections/model/protocol";

export type StopBackgroundTaskResult = {
  readonly stopped: boolean;
  /** Why the stop did not land, in words the dock can show. */
  readonly reason?: string;
};

/** True when the session's working copy lives on a connected machine. */
export function sessionRunsRemotely(
  session: Pick<Session, "cwd" | "worktreeCwd">,
): boolean {
  return sessionPath(session)?.startsWith(REMOTE_PATH_PREFIX) === true;
}

/** The working copy a session's processes run in, when it has one yet. */
function sessionPath(
  session: Pick<Session, "cwd" | "worktreeCwd">,
): string | undefined {
  const cwd = session.worktreeCwd ?? session.cwd;
  return typeof cwd === "string" && cwd ? cwd : undefined;
}

/** `remote://<machine>/<host path>` split, or null for a local folder. */
function remoteTarget(
  path: string | undefined,
): { machineId: string; hostPath: string } | null {
  if (!path || !path.startsWith(REMOTE_PATH_PREFIX)) return null;
  const rest = path.slice(REMOTE_PATH_PREFIX.length);
  const slash = rest.indexOf("/");
  if (slash <= 0) return null;
  const machineId = rest.slice(0, slash);
  const hostPath = rest.slice(slash);
  if (!machineId || !hostPath) return null;
  return { machineId, hostPath };
}

/**
 * Stop the task, whichever side owns it. A provider that does not run tasks
 * one at a time, or a desktop whose live process is already gone, reports that
 * instead of pretending the task stopped.
 */
export async function stopSessionBackgroundTask(
  session: Pick<Session, "id" | "cwd" | "worktreeCwd">,
  taskId: string,
  stopLocally: (sessionId: string, taskId: string) => Promise<void | boolean>,
): Promise<StopBackgroundTaskResult> {
  const failure = (error: unknown): StopBackgroundTaskResult => ({
    stopped: false,
    reason: error instanceof Error ? error.message : String(error),
  });
  if (sessionRunsRemotely(session)) {
    const target = remoteTarget(sessionPath(session));
    if (!target) {
      return { stopped: false, reason: "That remote folder has no machine." };
    }
    // The host knows this conversation by the id it minted, not by this
    // window's tab id, so the shell tab must name its host session.
    const hostSessionId = remoteSessionFor(session.id) ?? session.id;
    try {
      const machineId = await machineIdForEnvironment(asEnvironmentId(target.machineId));
      await remoteRequest(machineId, "tasks.stop", {
        sessionId: hostSessionId,
        taskId,
      });
      return { stopped: true };
    } catch (error) {
      return failure(error);
    }
  }
  try {
    // An adapter that cannot find the task answers `false`: the stop did not
    // land, and the dock must say so rather than clear its error.
    const stopped = await stopLocally(session.id, taskId);
    if (stopped === false) {
      return { stopped: false, reason: "That task is no longer running." };
    }
    return { stopped: true };
  } catch (error) {
    return failure(error);
  }
}
