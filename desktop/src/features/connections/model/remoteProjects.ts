import {
  isRemoteProjectPath,
  REMOTE_PROJECT_PREFIX,
} from "../../projects/model/recents";
import { asEnvironmentId, type EnvironmentId, type HostProject } from "./protocol";

export type RemoteProject = {
  key: string;
  environmentId: EnvironmentId;
  projectId: string;
  cwd: string;
  folders?: string[];
};

const KEY = "vibegrid.remote-projects.v2";
export const REMOTE_PROJECTS_CHANGED = "vibegrid:remote-projects-changed";

const slashed = (path: string) => path.replace(/\\/g, "/");

export function remoteProjectKey(environmentId: string, cwd: string): string {
  return remotePath(environmentId, slashed(cwd).replace(/\/+$/, ""));
}

export function remotePath(environmentId: string, hostPath: string): string {
  const path = slashed(hostPath);
  // EXTERNAL(Windows): Windows UNC paths require two leading slashes (//server/share), so
  // remotePath preserves the second slash instead of stripping all leading slashes as it does
  // for POSIX paths.
  return `${REMOTE_PROJECT_PREFIX}${environmentId}/${path.startsWith("//") ? path.slice(1) : path.replace(/^\/+/, "")}`;
}

export function parseRemotePath(
  path: string,
): { environmentId: EnvironmentId; hostPath: string } | undefined {
  if (!isRemoteProjectPath(path)) return undefined;
  const rest = slashed(path).slice(REMOTE_PROJECT_PREFIX.length);
  const slash = rest.indexOf("/");
  if (slash <= 0) return undefined;
  const hostPath = rest.slice(slash + 1);
  return {
    environmentId: asEnvironmentId(rest.slice(0, slash)),
    hostPath: /^[A-Za-z]:(\/|$)/.test(hostPath) ? hostPath : `/${hostPath}`,
  };
}

function readAll(): Record<string, RemoteProject> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return value && typeof value === "object"
      ? (value as Record<string, RemoteProject>)
      : {};
  } catch {
    return {};
  }
}

export function remoteSessionGitCwd(
  project: Pick<RemoteProject, "environmentId" | "cwd">,
  gitCwd: string | undefined,
  projectRoot: string,
  tabCwd?: string,
): string {
  if (tabCwd)
    return isRemoteProjectPath(tabCwd)
      ? tabCwd
      : remotePath(project.environmentId, tabCwd);
  if (gitCwd && isRemoteProjectPath(gitCwd)) return gitCwd;
  return remotePath(
    project.environmentId,
    gitCwd && gitCwd !== projectRoot ? gitCwd : project.cwd,
  );
}

export function remoteProjectFor(path: string): RemoteProject | undefined {
  if (!isRemoteProjectPath(path)) return undefined;
  const key = slashed(path).replace(/\/+$/, "");
  const projects = readAll();
  return projects[key] ?? Object.values(projects).find(
    (project) => remoteProjectKey(project.environmentId, project.cwd) === key,
  );
}

export function rememberRemoteProject(
  environmentId: EnvironmentId,
  project: HostProject,
): RemoteProject {
  const key = remoteProjectKey(environmentId, project.cwd);
  const existing = readAll()[key];
  const remote: RemoteProject = {
    key,
    environmentId,
    projectId: project.id,
    cwd: project.cwd,
    folders: project.folders ?? existing?.folders ?? [],
  };
  try {
    localStorage.setItem(
      KEY,
      JSON.stringify({ ...readAll(), [remote.key]: remote }),
    );
  } catch {
  }
  window.dispatchEvent(new Event(REMOTE_PROJECTS_CHANGED));
  return remote;
}

export function remoteProjectContaining(
  path: string,
): RemoteProject | undefined {
  const exact = remoteProjectFor(path);
  if (exact) return exact;
  const parsed = parseRemotePath(path);
  if (!parsed) return undefined;
  const candidates = remoteProjectsOn(parsed.environmentId);
  const hostPath = slashed(parsed.hostPath);
  const inside = candidates.filter((project) => {
    const root = slashed(project.cwd).replace(/\/+$/, "");
    return root.length > 0 && hostPath.startsWith(`${root}/`);
  });
  if (inside.length === 1) return inside[0];
  return candidates.length === 1 ? candidates[0] : undefined;
}

export function remoteProjectFolders(path: string): string[] {
  return [...(remoteProjectFor(path)?.folders ?? [])];
}

export function rememberRemoteProjectFolders(
  environmentId: string,
  cwd: string,
  folders: readonly string[],
): RemoteProject | undefined {
  const key = remoteProjectKey(environmentId, cwd);
  const projects = readAll();
  const existing = projects[key];
  if (!existing) return undefined;
  const next: RemoteProject = { ...existing, folders: [...folders] };
  projects[key] = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(projects));
  } catch {
  }
  window.dispatchEvent(new Event(REMOTE_PROJECTS_CHANGED));
  return next;
}

export function forgetRemoteProject(path: string): void {
  const key = slashed(path).replace(/\/+$/, "");
  const projects = readAll();
  if (!(key in projects)) return;
  delete projects[key];
  try {
    localStorage.setItem(KEY, JSON.stringify(projects));
  } catch {
  }
  window.dispatchEvent(new Event(REMOTE_PROJECTS_CHANGED));
}

export function remoteProjectsOn(environmentId: string): RemoteProject[] {
  return Object.values(readAll()).filter(
    (project) => project.environmentId === environmentId,
  );
}
