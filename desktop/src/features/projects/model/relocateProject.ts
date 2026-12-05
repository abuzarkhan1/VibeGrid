import { resolveProjectLocation } from "../../../platform/tauri/fs";
import { rebaseProjectSessions } from "../../sessions/data/sessionStore";
import { replaceProjectLocation } from "./projectLocation";
import {
  isLocalProject,
  knownProjectPaths,
  normalizeProjectPath,
  replaceProjectPath,
  sameProjectPath,
} from "./recents";

export type ProjectRelocation = {
  from: string;
  to: string;
  /** False when the chosen folder already is the project's folder. */
  moved: boolean;
  sessionsRebased: number;
};

/** The project was relocated or removed while the dialog was open. */
export class ProjectRelocationConflictError extends Error {
  constructor(path: string) {
    super(
      `The project folder for ${path} changed elsewhere. Reopen the project and try again.`,
    );
    this.name = "ProjectRelocationConflictError";
  }
}

export class ProjectRelocationTargetError extends Error {
  constructor(path: string) {
    super(`The folder ${path} could not be found.`);
    this.name = "ProjectRelocationTargetError";
  }
}

/**
 * Point a project at its folder's new home.
 *
 * Only chats that ran directly in the old root move; worktrees and their
 * chats keep their own folders. The folder is never renamed, copied, or
 * deleted. Stored paths are rewritten after the host rebase, so a storage
 * failure leaves the old project row in place and the relocation can simply
 * be run again.
 */
export async function relocateProject(
  from: string,
  to: string,
): Promise<ProjectRelocation> {
  const previous = normalizeProjectPath(from);
  const chosen = normalizeProjectPath(to);
  if (sameProjectPath(previous, chosen)) {
    return {
      from: previous,
      to: previous,
      moved: false,
      sessionsRebased: 0,
    };
  }
  if (!isLocalProject(previous)) {
    throw new ProjectRelocationTargetError(previous);
  }
  if (!knownProjectPaths().some((path) => sameProjectPath(path, previous))) {
    throw new ProjectRelocationConflictError(previous);
  }
  if (!isLocalProject(chosen)) {
    throw new ProjectRelocationTargetError(chosen);
  }
  const location = await resolveProjectLocation(chosen);
  if (!location) throw new ProjectRelocationTargetError(chosen);
  const next = normalizeProjectPath(location.path);
  if (sameProjectPath(previous, next)) {
    return {
      from: previous,
      to: next,
      moved: false,
      sessionsRebased: 0,
    };
  }
  const sessionsRebased = await rebaseProjectSessions(previous, next);
  replaceProjectPath(previous, next);
  replaceProjectLocation(previous, next, location.identity);
  return { from: previous, to: next, moved: true, sessionsRebased };
}
