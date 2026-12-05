const DELETED_SESSIONS_KEY = "vibegrid.deleted-session-ids.v1";
const MAX_DELETED_SESSIONS = 500;

let deletedSessionIds = new Set<string>();
const nativeDeletedSessionIds = new Set<string>();
let loaded = false;

function validId(id: unknown): id is string {
  return (
    typeof id === "string" &&
    id.length > 0 &&
    id.length <= 200 &&
    /^[A-Za-z0-9_-]+$/.test(id)
  );
}

function readLocal(): void {
  if (typeof localStorage === "undefined") return;
  try {
    const raw: unknown = JSON.parse(
      localStorage.getItem(DELETED_SESSIONS_KEY) ?? "[]",
    );
    deletedSessionIds = Array.isArray(raw)
      ? new Set(raw.filter(validId))
      : new Set();
  } catch {
    deletedSessionIds = new Set();
  }
}

function load(): void {
  if (loaded) return;
  loaded = true;
  readLocal();
  if (typeof window !== "undefined") {
    window.addEventListener("storage", (event) => {
      if (event.key === DELETED_SESSIONS_KEY || event.key === null) readLocal();
    });
  }
}

export function replaceNativeDeletedSessions(ids: Iterable<string>): void {
  nativeDeletedSessionIds.clear();
  for (const id of ids) if (validId(id)) nativeDeletedSessionIds.add(id);
}

export function rememberNativeDeletedSession(sessionId: string): void {
  if (validId(sessionId)) nativeDeletedSessionIds.add(sessionId);
}

function trim(): void {
  while (deletedSessionIds.size > MAX_DELETED_SESSIONS) {
    const oldest = deletedSessionIds.values().next().value as
      string | undefined;
    if (!oldest) break;
    deletedSessionIds.delete(oldest);
  }
}

function save(): void {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(
    DELETED_SESSIONS_KEY,
    JSON.stringify([...deletedSessionIds]),
  );
}

export function isSessionDeleted(sessionId: string): boolean {
  load();
  return deletedSessionIds.has(sessionId) || nativeDeletedSessionIds.has(sessionId);
}

/** Returns a rollback that removes only the tombstone this call added. */
export function markSessionDeleted(sessionId: string): () => void {
  load();
  if (deletedSessionIds.has(sessionId) || nativeDeletedSessionIds.has(sessionId))
    return () => {};
  const previous = new Set(deletedSessionIds);
  deletedSessionIds.add(sessionId);
  trim();
  try {
    save();
  } catch (error) {
    deletedSessionIds = previous;
    throw error;
  }
  return () => {
    deletedSessionIds.delete(sessionId);
    for (const id of previous) deletedSessionIds.add(id);
    trim();
    try {
      save();
    } catch {
      // The native delete already failed; keep the in-memory rollback.
    }
  };
}
