import {
  isLocalProject,
  loadPinnedProjects,
  loadRecents,
} from "../projects/model/recents";

export function localProjects(): string[] {
  return [
    ...new Set([
      ...loadRecents().map((project) => project.path),
      ...loadPinnedProjects(),
    ]),
  ].filter(isLocalProject);
}
