import type { TeammateProfile, TeammateScope } from "./types";

export type RoutableTeammate = {
  id: string;
  kind: "main" | "specialist";
  scope: TeammateScope;
};

export type TeammateOwner = {
  ownerId: string | null;
  reason: "path" | "project" | "tie" | "none";
  tied: string[];
};

export function teammateGlobSpecificity(glob: string): number {
  const trimmed = glob.trim().replace(/^\.\//, "").replace(/\/+$/, "");
  if (!trimmed) return 0;
  const segments = trimmed.split("/").filter(Boolean);
  let count = 0;
  for (const segment of segments) {
    if (/[*?]/.test(segment)) break;
    count += 1;
  }
  return count;
}

const globCache = new Map<string, RegExp>();

function compileGlob(glob: string): RegExp {
  const cached = globCache.get(glob);
  if (cached) return cached;
  const normalized = glob.trim().replace(/^\.\//, "").replace(/\/+$/, "/**");
  let pattern = "";
  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index]!;
    if (char === "*") {
      if (normalized[index + 1] === "*") {
        const slashAfter = normalized[index + 2] === "/";
        pattern += slashAfter ? "(?:.*/)?" : ".*";
        index += slashAfter ? 2 : 1;
      } else {
        pattern += "[^/]*";
      }
    } else if (char === "?") {
      pattern += "[^/]";
    } else {
      pattern += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  const compiled = new RegExp(`^${pattern}$`);
  globCache.set(glob, compiled);
  return compiled;
}

export function teammateScopePathMatches(path: string, globs: readonly string[]): boolean {
  if (globs.length === 0) return true;
  const normalized = path.replace(/\\/g, "/").replace(/^\.\//, "");
  return globs.some((glob) => {
    const trimmed = glob.trim().replace(/^\.\//, "");
    if (!trimmed) return false;
    if (!/[*?]/.test(trimmed)) {
      const folder = trimmed.replace(/\/+$/, "");
      return normalized === folder || normalized.startsWith(`${folder}/`);
    }
    return compileGlob(trimmed).test(normalized);
  });
}

export function filesOutsideTeammateScope(
  files: readonly string[],
  globs: readonly string[],
): string[] {
  if (globs.length === 0) return [];
  return files.filter((file) => !teammateScopePathMatches(file, globs));
}

function covers(glob: string, path: string): boolean {
  const normalized = path.trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
  if (!normalized) return false;
  return (
    teammateScopePathMatches(normalized, [glob]) ||
    teammateScopePathMatches(`${normalized}/_`, [glob])
  );
}

type Fit = { paths: number; projects: number };

function fit(mate: RoutableTeammate, projectId: string, paths: readonly string[]): Fit | null {
  const projects =
    mate.scope.projects === "all"
      ? 1
      : mate.scope.projects.includes(projectId)
        ? 2
        : 0;
  if (projects === 0) return null;
  const globs = mate.scope.paths.filter((g) => g.trim().length > 0);
  if (globs.length === 0) return projects === 2 ? { paths: 0, projects } : null;
  if (paths.length === 0) return null;
  let best = -1;
  for (const glob of globs) {
    if (paths.some((p) => covers(glob, p))) {
      best = Math.max(best, teammateGlobSpecificity(glob));
    }
  }
  return best < 0 ? null : { paths: 1 + best, projects };
}

export function resolveTeammateOwner(input: {
  teammates: readonly (RoutableTeammate | TeammateProfile)[];
  projectId: string;
  paths?: readonly string[];
}): TeammateOwner {
  const paths = (input.paths ?? []).filter((p) => p.trim().length > 0);
  let top: Fit | null = null;
  let found: RoutableTeammate[] = [];
  for (const mate of input.teammates) {
    if (mate.kind === "main") continue;
    const candidate = fit(mate, input.projectId, paths);
    if (!candidate) continue;
    const order =
      top === null
        ? 1
        : candidate.paths !== top.paths
          ? candidate.paths - top.paths
          : candidate.projects - top.projects;
    if (order > 0) {
      top = candidate;
      found = [mate];
    } else if (order === 0) {
      found.push(mate);
    }
  }
  if (found.length === 0 || !top) return { ownerId: null, reason: "none", tied: [] };
  if (found.length > 1) {
    return { ownerId: null, reason: "tie", tied: found.map((m) => m.id) };
  }
  return {
    ownerId: found[0]!.id,
    reason: top.paths > 0 ? "path" : "project",
    tied: [],
  };
}

export function resolveTeammateProjectCwd(
  raw: string | undefined,
  knownProjectPaths: readonly string[],
): string | undefined {
  if (!raw?.trim()) return knownProjectPaths.length === 1 ? knownProjectPaths[0] : undefined;
  const needle = raw.trim().replace(/\/+$/, "");
  const exact = knownProjectPaths.find((p) => p.replace(/\/+$/, "") === needle);
  if (exact) return exact;
  const byName = knownProjectPaths.filter((p) => {
    const name = p.split("/").filter(Boolean).pop() ?? "";
    return name.toLowerCase() === needle.toLowerCase();
  });
  return byName.length === 1 ? byName[0] : undefined;
}
