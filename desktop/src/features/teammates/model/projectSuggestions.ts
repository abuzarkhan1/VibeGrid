import { isTauri } from "@tauri-apps/api/core";
import { pathKey } from "../../../shared/lib/paths";
import type {
  TeammateCard,
  TeammateProfile,
} from "./types";
import type { TeammatesStoreState } from "./teammatesStore";
import {
  getTeammatesState,
  refreshTeammates,
} from "./teammatesStore";
import {
  scanTeammateProject,
  upsertTeammateCard,
  type ScannedTeammateProject,
} from "./teammatesActions";

export const PROJECT_SUGGESTIONS_STORAGE_KEY = "vibegrid.teammateProjectSuggestions.v1";

export type ProjectSuggestionDeps = {
  getState?: () => TeammatesStoreState;
  refresh?: () => Promise<unknown>;
  scanProject?: (path: string) => Promise<ScannedTeammateProject>;
  upsertCard?: (card: TeammateCard) => Promise<TeammateCard>;
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
  runtimeCheck?: () => boolean;
  now?: () => number;
};

function shortHash(value: string): string {
  let h = 5381;
  for (let i = 0; i < value.length; i += 1) {
    h = ((h << 5) + h) ^ value.charCodeAt(i);
  }
  return (h >>> 0).toString(36);
}

function readMarkers(storage: Pick<Storage, "getItem"> | null): Record<string, number> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(PROJECT_SUGGESTIONS_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

function writeMarker(
  storage: Pick<Storage, "getItem" | "setItem"> | null,
  key: string,
  at: number,
): void {
  if (!storage) return;
  try {
    const markers = readMarkers(storage);
    markers[key] = at;
    storage.setItem(PROJECT_SUGGESTIONS_STORAGE_KEY, JSON.stringify(markers));
  } catch {
  }
}

function localStorageOrNull(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function mateSuggestionsCardId(projectId: string): string {
  return `mate-suggestions-${shortHash(projectId)}`;
}

export async function buildProjectSuggestionsForPath(
  projectPath: string,
  profiles: readonly TeammateProfile[],
  cards: readonly TeammateCard[],
  scanProject: (path: string) => Promise<ScannedTeammateProject>,
  now: number,
): Promise<TeammateCard | null> {
  const main = profiles.find((p) => p.kind === "main");
  if (!main || !main.sessionId || !projectPath.trim()) return null;
  const scanned = await scanProject(projectPath);
  const existing = cards.find(
    (c) =>
      c.kind === "mate-suggestions" &&
      !c.resolvedAt &&
      (c.payload.projectId === scanned.projectId || c.cardId === mateSuggestionsCardId(scanned.projectId)),
  );
  if (existing) return null;
  const baseId = mateSuggestionsCardId(scanned.projectId);
  const previousSameId = cards.some((c) => c.cardId === baseId);
  const cardId = previousSameId ? `${baseId}-${now}` : baseId;
  return {
    cardId,
    sessionId: main.sessionId,
    teammateId: main.id,
    kind: "mate-suggestions",
    payload: {
      drafts: scanned.scan.drafts.map((d) => ({ ...d })),
      found: scanned.scan.found,
      message: scanned.scan.message,
      projectId: scanned.projectId,
      projectName: scanned.projectName,
    },
    createdAt: now,
    updatedAt: now,
  };
}

export async function onProjectCreated(
  projectPath: string,
  deps?: ProjectSuggestionDeps,
): Promise<TeammateCard | null> {
  if (!projectPath || !projectPath.trim()) return null;
  const runtimeCheck = deps?.runtimeCheck ?? isTauri;
  if (!runtimeCheck()) return null;
  try {
    const getState = deps?.getState ?? getTeammatesState;
    let state = getState();
    if (!state.loaded) {
      await (deps?.refresh ?? refreshTeammates)();
      state = getState();
    }
    if (!state.profiles.some((p) => p.kind === "main")) return null;

    const storage = deps?.storage !== undefined ? deps.storage : localStorageOrNull();
    const key = pathKey(projectPath);
    const markers = readMarkers(storage);
    if (markers[key]) return null;

    const now = (deps?.now ?? Date.now)();
    const card = await buildProjectSuggestionsForPath(
      projectPath,
      state.profiles,
      state.cards,
      deps?.scanProject ?? scanTeammateProject,
      now,
    );
    writeMarker(storage, key, now);
    if (!card) return null;
    return await (deps?.upsertCard ?? upsertTeammateCard)(card);
  } catch {
    return null;
  }
}
