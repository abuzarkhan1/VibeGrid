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
  readonly reason?: string;
};

export function sessionRunsRemotely(
  session: Pick<Session, "cwd" | "worktreeCwd">,
): boolean {
  return sessionPath(session)?.startsWith(REMOTE_PATH_PREFIX) === true;
}

function sessionPath(
  session: Pick<Session, "cwd" | "worktreeCwd">,
): string | undefined {
  const cwd = session.worktreeCwd ?? session.cwd;
  return typeof cwd === "string" && cwd ? cwd : undefined;
}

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
    const stopped = await stopLocally(session.id, taskId);
    if (stopped === false) {
      return { stopped: false, reason: "That task is no longer running." };
    }
    return { stopped: true };
  } catch (error) {
    return failure(error);
  }
}
