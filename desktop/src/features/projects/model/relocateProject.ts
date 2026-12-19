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
  moved: boolean;
  sessionsRebased: number;
};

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
