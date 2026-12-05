// FILE: ciAutoFixWatch.ts
// Purpose: The opt-in list of PRs whose failed checks auto-dispatch a repair
//          turn. Watch state, attempts, and pause reasons persist locally.
// Layer: Inbox (external store)

const STORAGE_KEY = "vibegrid.ciAutoFix.v1";
const CHANGE_EVENT = "vibegrid:ci-auto-fix-changed";
const MAX_WATCHES = 20;

export type CiAutoFixStatus = "watching" | "paused" | "disabled";

export type CiAutoFixWatch = {
  /** `${repo}#${number}` — one owner per PR. */
  id: string;
  repo: string;
  number: number;
  cwd: string;
  sessionId: string | null;
  attempts: number;
  lastHandledHeadOid: string | null;
  lastFixFinishedAtMs: number | null;
  status: CiAutoFixStatus;
  pauseReason?: string;
  updatedAt: number;
};

export function ciAutoFixWatchId(repo: string, number: number): string {
  return `${repo}#${number}`;
}

function isWatch(value: unknown): value is CiAutoFixWatch {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.id === "string" &&
    typeof item.repo === "string" &&
    item.repo.length > 0 &&
    typeof item.number === "number" &&
    Number.isSafeInteger(item.number) &&
    item.number > 0 &&
    typeof item.cwd === "string" &&
    (item.sessionId === null || typeof item.sessionId === "string") &&
    typeof item.attempts === "number" &&
    (item.lastHandledHeadOid === null ||
      typeof item.lastHandledHeadOid === "string") &&
    (item.lastFixFinishedAtMs === null ||
      typeof item.lastFixFinishedAtMs === "number") &&
    (item.status === "watching" ||
      item.status === "paused" ||
      item.status === "disabled") &&
    typeof item.updatedAt === "number"
  );
}

function load(): CiAutoFixWatch[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isWatch).slice(0, MAX_WATCHES);
  } catch {
    return [];
  }
}

function save(watches: readonly CiAutoFixWatch[]): void {
  try {
    if (watches.length === 0) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(watches));
  } catch {
    /* storage unavailable */
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

let cached: CiAutoFixWatch[] | null = null;

export function getCiAutoFixWatches(): readonly CiAutoFixWatch[] {
  if (!cached) cached = load();
  return cached;
}

export function subscribeCiAutoFixWatches(listener: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}

/** One owner per PR: re-adding flips a disabled watch back on. */
export function watchCiAutoFix(
  repo: string,
  number: number,
  cwd: string,
  sessionId: string | null,
): readonly CiAutoFixWatch[] {
  const id = ciAutoFixWatchId(repo, number);
  const existing = getCiAutoFixWatches().find((watch) => watch.id === id);
  const next = (
    existing
      ? getCiAutoFixWatches().map((watch) =>
          watch.id === id
            ? {
                ...watch,
                cwd,
                sessionId,
                status: "watching" as const,
                pauseReason: undefined,
                updatedAt: Date.now(),
              }
            : watch,
        )
      : [
          ...getCiAutoFixWatches(),
          {
            id,
            repo,
            number,
            cwd,
            sessionId,
            attempts: 0,
            lastHandledHeadOid: null,
            lastFixFinishedAtMs: null,
            status: "watching" as const,
            updatedAt: Date.now(),
          },
        ].slice(-MAX_WATCHES)
  ).sort((left, right) => right.updatedAt - left.updatedAt);
  cached = next;
  save(next);
  return next;
}

export function unwatchCiAutoFix(repo: string, number: number): readonly CiAutoFixWatch[] {
  const id = ciAutoFixWatchId(repo, number);
  const next = getCiAutoFixWatches().filter((watch) => watch.id !== id);
  cached = next;
  save(next);
  return next;
}

export function updateCiAutoFixWatch(
  id: string,
  patch: Partial<Omit<CiAutoFixWatch, "id" | "repo" | "number">>,
): readonly CiAutoFixWatch[] {
  const next = getCiAutoFixWatches().map((watch) =>
    watch.id === id ? { ...watch, ...patch, updatedAt: Date.now() } : watch,
  );
  cached = next;
  save(next);
  return next;
}

export function findCiAutoFixWatch(
  repo: string,
  number: number,
): CiAutoFixWatch | null {
  return (
    getCiAutoFixWatches().find(
      (watch) => watch.id === ciAutoFixWatchId(repo, number),
    ) ?? null
  );
}

/** Test/refresh hook: drop the snapshot cache. */
export function resetCiAutoFixWatches(): void {
  cached = null;
}
