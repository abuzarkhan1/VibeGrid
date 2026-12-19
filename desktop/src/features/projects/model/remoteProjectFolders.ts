import {
  machineIdForEnvironment,
  remoteRequest,
} from "../../connections/model/connections";
import {
  HOST_CAPABILITY,
  hostCapabilityIssue,
  hostSupports,
} from "../../connections/model/remoteCapabilities";
import {
  rememberRemoteProjectFolders,
  remotePath,
  remoteProjectFor,
} from "../../connections/model/remoteProjects";
import type {
  EnvironmentId,
  HostProject,
} from "../../connections/model/protocol";
import { REMOTE_PATH_PREFIX } from "../../../shared/lib/remotePaths";
import { isRemoteProjectPath } from "./recents";
import { findProjectFolderProblem, projectFolderPaths } from "./projectFolders";

export function hostPathOfRemoteFolder(key: string): string | null {
  return hostPathOf(key);
}

function hostPathOf(key: string): string | null {
  if (!isRemoteProjectPath(key)) return null;
  const rest = key.slice(REMOTE_PATH_PREFIX.length);
  const slash = rest.indexOf("/");
  if (slash <= 0) return null;
  const path = rest.slice(slash + 1);
  if (!path) return null;
  return /^[A-Za-z]:(\/|$)/.test(path) ? path : `/${path}`;
}

export async function saveRemoteProjectFolders(
  path: string,
  folders: readonly string[],
): Promise<string[]> {
  const project = remoteProjectFor(path);
  if (!project) throw new Error("That project is not on this computer");
  const primary = project.cwd;
  const hostPaths: string[] = [];
  for (const folder of folders) {
    const hostPath = hostPathOf(folder);
    if (!hostPath) {
      throw new Error(`"${folder}" is not a folder on that computer`);
    }
    hostPaths.push(hostPath);
  }
  const problem = findProjectFolderProblem([primary, ...hostPaths]);
  if (problem) throw new Error(problem);

  const machineId = await machineIdForEnvironment(project.environmentId);
  const descriptor = await remoteRequest<{ capabilities?: string[] }>(
    machineId,
    "environment.describe",
    {},
  );
  if (!hostSupports(descriptor, HOST_CAPABILITY.projectFolders)) {
    throw new Error(
      hostCapabilityIssue(
        descriptor,
        HOST_CAPABILITY.projectFolders,
        "That computer",
      )?.message ?? "That computer does not support additional folders yet.",
    );
  }
  const reply = await remoteRequest<{ project: HostProject }>(
    machineId,
    "projects.setFolders",
    { cwd: primary, folders: hostPaths },
  );
  const saved = reply.project?.folders ?? [];
  rememberRemoteProjectFolders(project.environmentId, primary, saved);
  const keys = saved.map((folder) => remotePath(project.environmentId, folder));
  return projectFolderPaths(path, keys).slice(1);
}

export async function refreshRemoteProjectFolders(
  environmentId: EnvironmentId,
): Promise<void> {
  const machineId = await machineIdForEnvironment(environmentId);
  const projects = await remoteRequest<HostProject[]>(
    machineId,
    "projects.list",
    {},
  );
  for (const project of Array.isArray(projects) ? projects : []) {
    if (!project?.cwd) continue;
    rememberRemoteProjectFolders(
      environmentId,
      project.cwd,
      project.folders ?? [],
    );
  }
}

export async function remoteFolderEditingIssue(
  path: string,
): Promise<string | null> {
  const project = remoteProjectFor(path);
  if (!project) return "That project is not on this computer";
  try {
    const machineId = await machineIdForEnvironment(project.environmentId);
    const descriptor = await remoteRequest<{ capabilities?: string[] }>(
      machineId,
      "environment.describe",
      {},
    );
    return hostCapabilityIssue(
      descriptor,
      HOST_CAPABILITY.projectFolders,
      "That computer",
    )?.message ?? null;
  } catch {
    return null;
  }
}
