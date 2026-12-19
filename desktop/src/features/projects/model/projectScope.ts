import { looksLikeProject, sameProjectPath } from "./recents";

export function inProjectScope(
  path: string | null | undefined,
  scope: string | undefined,
): boolean {
  if (!scope) return true;
  if (!path || !looksLikeProject(path)) return true;
  return sameProjectPath(path, scope);
}
