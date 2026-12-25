import { remoteRequest } from "../../connections/model/connections";
import { rememberRemoteProject } from "../../connections/model/remoteProjects";
import { asEnvironmentId } from "../../connections/model/protocol";
import type { TeammateProfile } from "./types";
import {
  openRemoteTeammateSessionUi,
  type TeammateRemoteSessionDetail,
} from "./teammateUiBus";

export type RemoteTeammateSessionTarget = {
  sessionId: string;
  environmentId: string;
  cwd: string;
  projectId: string;
  projectCwd: string;
  projectName: string;
};

export type RemoteTeammateOpenDeps = {
  request?: <T>(machineId: string, method: string, params: unknown) => Promise<T>;
  rememberProject?: typeof rememberRemoteProject;
  emitOpen?: (detail: TeammateRemoteSessionDetail) => void;
};

export function remoteTeammateErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const clean = raw
    .replace(/^Error:\s*/i, "")
    .replace(/^Host rejected request:\s*/i, "")
    .replace(/\s*\(HTTP \d+\)\s*$/, "")
    .trim();
  if (/unsupported host method|unsupported remote operation/i.test(clean)) {
    return "This computer's host doesn't support Crew yet. Update VibeGrid on that computer, then reconnect.";
  }
  return (
    clean ||
    "The remote computer didn't answer. Check that it is online and try again."
  );
}

export function openRemoteTeammateTarget(
  target: RemoteTeammateSessionTarget,
  deps: RemoteTeammateOpenDeps = {},
): void {
  const project = {
    id: target.projectId,
    cwd: target.projectCwd,
    name: target.projectName,
  };
  const remember = deps.rememberProject ?? rememberRemoteProject;
  remember(asEnvironmentId(target.environmentId), project);
  const emit = deps.emitOpen ?? openRemoteTeammateSessionUi;
  emit({
    environmentId: target.environmentId,
    remoteSessionId: target.sessionId,
    project,
  });
}

export async function openRemoteTeammateChat(
  machineId: string,
  profile: Pick<TeammateProfile, "id"> | string,
  deps: RemoteTeammateOpenDeps = {},
): Promise<RemoteTeammateSessionTarget> {
  const id = typeof profile === "string" ? profile : profile.id;
  const send =
    deps.request ??
    (<T,>(m: string, method: string, params: unknown) =>
      remoteRequest<T>(m, method, params));
  const target = await send<RemoteTeammateSessionTarget>(
    machineId,
    "teammates.session_ensure",
    { id },
  );
  openRemoteTeammateTarget(target, deps);
  return target;
}
