import type { Session } from "../../sessions/model/session";
import type { HostSession } from "./protocol";
import { remotePath, type RemoteProject } from "./remoteProjects";

export function remoteSessionState(
  shell: Session,
  snapshot: HostSession,
  project: RemoteProject,
): Session {
  const host = snapshot.session;
  return {
    ...shell,
    ...host,
    id: shell.id,
    cwd: shell.cwd,
    worktreeCwd: host.cwd === project.cwd
      ? undefined
      : remotePath(project.environmentId, host.cwd),
  };
}
