// FILE: threadRecapStore.ts
// Purpose: One recap per session shared by the generator and the environment
//          panel, persisted across restarts.
// Layer: Sessions model (external store)

import {
  persistThreadRecapCache,
  readThreadRecapCache,
  upsertThreadRecapCache,
  type PersistedThreadRecap,
  type ThreadRecapCache,
} from "./threadRecap";

export type ThreadRecapStatus = "idle" | "pending" | "error";

export type ThreadRecapView = {
  text: string | null;
  coveredBlockId: string | null;
  sourceSignature: string | null;
  status: ThreadRecapStatus;
  updatedAt: number | null;
};

// ── Recap surface visibility ─────────────────────────────────────────
// A recap turn is a real hidden provider turn on the session (tokens billed,
// context grows), so generation only runs while a recap surface is actually
// rendered — the environment panel's recap section registers itself here.

const recapSurfaces = new Set<string>();

export function registerRecapSurface(sessionId: string): void {
  recapSurfaces.add(sessionId);
}

export function unregisterRecapSurface(sessionId: string): void {
  recapSurfaces.delete(sessionId);
}

export function isRecapSurfaceVisible(sessionId: string): boolean {
  return recapSurfaces.has(sessionId);
}

const EMPTY: ThreadRecapView = {
  text: null,
  coveredBlockId: null,
  sourceSignature: null,
  status: "idle",
  updatedAt: null,
};

let cache: ThreadRecapCache | null = null;
const statusById = new Map<string, ThreadRecapStatus>();
const inFlightById = new Map<string, string>();
const failedById = new Map<string, string>();
const viewById = new Map<string, ThreadRecapView>();
const listeners = new Set<() => void>();

function hydrated(): ThreadRecapCache {
  cache ??= readThreadRecapCache();
  return cache;
}

function notify() {
  for (const listener of listeners) listener();
}

function refresh(sessionId: string) {
  const entry = hydrated()[sessionId];
  const status = statusById.get(sessionId) ?? "idle";
  const previous = viewById.get(sessionId);
  if (
    previous &&
    previous.text === (entry?.text ?? null) &&
    previous.coveredBlockId === (entry?.coveredBlockId ?? null) &&
    previous.sourceSignature === (entry?.sourceSignature ?? null) &&
    previous.updatedAt === (entry?.updatedAt ?? null) &&
    previous.status === status
  ) {
    return;
  }
  viewById.set(
    sessionId,
    entry
      ? {
          text: entry.text,
          coveredBlockId: entry.coveredBlockId,
          sourceSignature: entry.sourceSignature,
          status,
          updatedAt: entry.updatedAt,
        }
      : { ...EMPTY, status },
  );
  notify();
}

export function subscribeThreadRecaps(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getThreadRecap(sessionId: string): ThreadRecapView {
  let view = viewById.get(sessionId);
  if (!view) {
    // First read, often during render: cache the snapshot without notifying.
    const entry = hydrated()[sessionId];
    const status = statusById.get(sessionId) ?? "idle";
    view = entry
      ? {
          text: entry.text,
          coveredBlockId: entry.coveredBlockId,
          sourceSignature: entry.sourceSignature,
          status,
          updatedAt: entry.updatedAt,
        }
      : { ...EMPTY, status };
    viewById.set(sessionId, view);
  }
  return view;
}

export function inFlightRecapSignature(sessionId: string): string | null {
  return inFlightById.get(sessionId) ?? null;
}

/** A recap turn is running on the provider: billed work a quit would cut off. */
export function isThreadRecapInFlight(sessionId: string): boolean {
  return inFlightById.has(sessionId);
}

export function failedRecapSignature(sessionId: string): string | null {
  return failedById.get(sessionId) ?? null;
}

/** Claims the session for one generation; a second claim while busy is refused. */
export function beginThreadRecap(sessionId: string, signature: string): boolean {
  if (inFlightById.has(sessionId)) return false;
  inFlightById.set(sessionId, signature);
  statusById.set(sessionId, "pending");
  refresh(sessionId);
  return true;
}

export function completeThreadRecap(
  sessionId: string,
  recap: PersistedThreadRecap,
): void {
  const next = upsertThreadRecapCache(hydrated(), sessionId, recap);
  cache = next;
  persistThreadRecapCache(next);
  inFlightById.delete(sessionId);
  failedById.delete(sessionId);
  statusById.set(sessionId, "idle");
  refresh(sessionId);
}

export function failThreadRecap(sessionId: string, signature: string): void {
  inFlightById.delete(sessionId);
  failedById.set(sessionId, signature);
  statusById.set(sessionId, "error");
  refresh(sessionId);
}
