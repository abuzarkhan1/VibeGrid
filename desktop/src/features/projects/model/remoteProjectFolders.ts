// FILE: remoteProjectFolders.ts
// Purpose: Change the extra source folders of a project that lives on another
//          computer. The host owns that list — it is what the provider is
//          granted on each turn — so saving an edit is a request, and the answer
//          is what this desktop remembers.
// Layer: Projects model (parse + host request)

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

/** The host path behind one of a remote project's folder keys. */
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

/**
 * Save the extra folders of a remote project on its own computer. The list is
 * validated here first so the user sees a nested or relative folder immediately,
 * then the host validates again against its own filesystem — it is the only one
 * that can tell whether a folder exists there.
 */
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
  // The host may have dropped a folder it did not accept; the caller renders
  // what actually landed rather than what was asked for, in rail keys.
  const keys = saved.map((folder) => remotePath(project.environmentId, folder));
  return projectFolderPaths(path, keys).slice(1);
}

/** Read every project this computer has registered, so a folder list edited
 * from another desktop (or by the host itself) reaches this one. Cheap: one
 * request per machine per app run. */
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

/** Whether this project's extra folders can be edited on that computer. */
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
    // The host may be offline; the save itself reports the real failure.
    return null;
  }
}
