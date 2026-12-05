import { notifyProjectPathsChanged } from "./recents";

const SPACES_UI_KEY = "vibegrid.spacesUi";

/** Sentinel standing in for the unfiled default space wherever an optional
 * space id has to survive as a plain string (storage records, map keys). */
export const VOID_SPACE_KEY = "__void__";

export type SpacesUiState = {
  activeSpaceId: string | null;
  lastThreadIdBySpace: Record<string, string>;
  lastProjectIdBySpace: Record<string, string>;
};

export function emptySpacesUi(): SpacesUiState {
  return {
    activeSpaceId: null,
    lastThreadIdBySpace: {},
    lastProjectIdBySpace: {},
  };
}

/** The string key that stands in for a space id; the unfiled default maps to Void. */
export function spaceKey(spaceId: string | null | undefined): string {
  return spaceId ?? VOID_SPACE_KEY;
}

/** Resolve a stale persisted selection to Void before space-scoped lists use it. */
export function resolveActiveSpaceId(
  active: string | null,
  known: readonly string[],
): string | null {
  return active !== null && known.includes(active) ? active : null;
}

/** Space ids in presentation order: the active space first, then Void, then the
 * remaining spaces in their user-defined order. */
export function orderedSpaceIds(
  known: readonly string[],
  active: string | null,
): (string | null)[] {
  const rest: (string | null)[] = [null, ...known].filter(
    (id) => id !== active,
  );
  return [active, ...rest];
}

/** Remembering a thread clears the space's project memory: the two are mutually
 * exclusive, so a space restores the last context the user worked in. */
export function rememberThread(
  ui: SpacesUiState,
  spaceId: string | null,
  threadId: string,
): SpacesUiState {
  const key = spaceKey(spaceId);
  const lastProjectIdBySpace = { ...ui.lastProjectIdBySpace };
  delete lastProjectIdBySpace[key];
  return {
    ...ui,
    lastThreadIdBySpace: { ...ui.lastThreadIdBySpace, [key]: threadId },
    lastProjectIdBySpace,
  };
}

export function rememberProject(
  ui: SpacesUiState,
  spaceId: string | null,
  projectPath: string,
): SpacesUiState {
  const key = spaceKey(spaceId);
  const lastThreadIdBySpace = { ...ui.lastThreadIdBySpace };
  delete lastThreadIdBySpace[key];
  return {
    ...ui,
    lastProjectIdBySpace: { ...ui.lastProjectIdBySpace, [key]: projectPath },
    lastThreadIdBySpace,
  };
}

export function lastThread(
  ui: SpacesUiState,
  spaceId: string | null,
): string | null {
  return ui.lastThreadIdBySpace[spaceKey(spaceId)] ?? null;
}

export function lastProject(
  ui: SpacesUiState,
  spaceId: string | null,
): string | null {
  return ui.lastProjectIdBySpace[spaceKey(spaceId)] ?? null;
}

/** Drop a deleted active space and prune memory whose project moved to a
 * different space. A project absent from the assignments belongs to Void. */
export function reconcileSpaces(
  ui: SpacesUiState,
  known: readonly string[],
  projectSpace: Record<string, string>,
  threadProject: Record<string, string>,
): SpacesUiState {
  const activeSpaceId = resolveActiveSpaceId(ui.activeSpaceId, known);
  const lastThreadIdBySpace: Record<string, string> = {};
  for (const [key, thread] of Object.entries(ui.lastThreadIdBySpace)) {
    const project = threadProject[thread];
    if (project === undefined) continue;
    if (spaceKey(projectSpace[project] ?? null) === key) {
      lastThreadIdBySpace[key] = thread;
    }
  }
  const lastProjectIdBySpace: Record<string, string> = {};
  for (const [key, project] of Object.entries(ui.lastProjectIdBySpace)) {
    if (spaceKey(projectSpace[project] ?? null) === key) {
      lastProjectIdBySpace[key] = project;
    }
  }
  return { activeSpaceId, lastThreadIdBySpace, lastProjectIdBySpace };
}

function normalizeRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key && typeof entry === "string") out[key] = entry;
  }
  return out;
}

export function loadSpacesUi(): SpacesUiState {
  try {
    const parsed: unknown = JSON.parse(
      localStorage.getItem(SPACES_UI_KEY) ?? "null",
    );
    if (!parsed || typeof parsed !== "object") return emptySpacesUi();
    const candidate = parsed as Partial<SpacesUiState>;
    return {
      activeSpaceId:
        typeof candidate.activeSpaceId === "string"
          ? candidate.activeSpaceId
          : null,
      lastThreadIdBySpace: normalizeRecord(candidate.lastThreadIdBySpace),
      lastProjectIdBySpace: normalizeRecord(candidate.lastProjectIdBySpace),
    };
  } catch {
    return emptySpacesUi();
  }
}

export function saveSpacesUi(ui: SpacesUiState): void {
  try {
    localStorage.setItem(SPACES_UI_KEY, JSON.stringify(ui));
    notifyProjectPathsChanged();
  } catch {
    // A blocked storage API must not make space switching unusable.
  }
}