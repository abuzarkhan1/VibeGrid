// Per-work Design Canvas cache + library list state, backed by
// `useSyncExternalStore`. Work writes go through `runCanvasWrite`, which
// defers remote change events while own writes are in flight and adopts the
// newest snapshot when they settle.

import { useSyncExternalStore } from "react";
import * as canvasApi from "./canvasApi";
import {
  applyCanvasChangedEvent,
  mergeCanvasWork,
  shouldAdoptWorkResult,
} from "./canvasWorkCache";
import {
  canvasErrorMessage,
  type CanvasChangedEvent,
  type CanvasListFilter,
  type CanvasListResult,
  type CanvasWork,
} from "./types";

export interface CanvasWorkEntry {
  work?: CanvasWork;
  readOnly: boolean;
  /** Work-row revision returned by `canvas_get` / mutations. */
  revision: number;
  status: "loading" | "ready" | "error";
  error?: string;
  inFlightWrites: number;
  pendingEvents: CanvasChangedEvent[];
  refetching: boolean;
}

export interface CanvasLibraryState {
  result?: CanvasListResult;
  filter: CanvasListFilter;
  loading: boolean;
  error?: string;
}

const workEntries = new Map<string, CanvasWorkEntry>();
const workListeners = new Set<() => void>();

let libraryState: CanvasLibraryState = {
  filter: {},
  loading: false,
};
const libraryListeners = new Set<() => void>();

let libraryRequestSeq = 0;
let libraryRefreshTimer: ReturnType<typeof setTimeout> | undefined;
const LIBRARY_REFRESH_DELAY_MS = 150;

function notifyWork(): void {
  for (const listener of [...workListeners]) listener();
}

function notifyLibrary(): void {
  for (const listener of [...libraryListeners]) listener();
}

function subscribeWork(listener: () => void): () => void {
  workListeners.add(listener);
  return () => {
    workListeners.delete(listener);
  };
}

export function subscribeCanvasWork(listener: () => void): () => void {
  return subscribeWork(listener);
}

export function subscribeCanvasLibrary(listener: () => void): () => void {
  libraryListeners.add(listener);
  return () => {
    libraryListeners.delete(listener);
  };
}

function setWorkEntry(workId: string, entry: CanvasWorkEntry): void {
  workEntries.set(workId, entry);
  notifyWork();
}

function patchWorkEntry(
  workId: string,
  patch: Partial<CanvasWorkEntry>,
): void {
  const current = workEntries.get(workId);
  if (!current) return;
  setWorkEntry(workId, { ...current, ...patch });
}

export function getCanvasWorkEntry(
  workId: string,
): CanvasWorkEntry | undefined {
  return workEntries.get(workId);
}

export function getCanvasLibrarySnapshot(): CanvasLibraryState {
  return libraryState;
}

export function useCanvasWork(
  workId: string | null | undefined,
): CanvasWorkEntry | undefined {
  return useSyncExternalStore(
    subscribeCanvasWork,
    () => (workId ? workEntries.get(workId) : undefined),
    () => undefined,
  );
}

export function useCanvasLibrary(): CanvasLibraryState {
  return useSyncExternalStore(
    subscribeCanvasLibrary,
    getCanvasLibrarySnapshot,
    getCanvasLibrarySnapshot,
  );
}

// ---------------------------------------------------------------------------
// Work cache
// ---------------------------------------------------------------------------

export function applyCanvasWorkSnapshot(
  workId: string,
  work: CanvasWork,
  meta?: { readOnly?: boolean; revision?: number },
): void {
  const current = workEntries.get(workId);
  if (current?.work && !shouldAdoptWorkResult(current.work, work)) {
    patchWorkEntry(workId, {
      readOnly: meta?.readOnly ?? current.readOnly,
      revision: Math.max(current.revision, meta?.revision ?? current.revision),
      status: "ready",
      error: undefined,
      refetching: false,
    });
    return;
  }
  setWorkEntry(workId, {
    work,
    readOnly: meta?.readOnly ?? current?.readOnly ?? false,
    revision: Math.max(current?.revision ?? 0, meta?.revision ?? 0),
    status: "ready",
    inFlightWrites: current?.inFlightWrites ?? 0,
    pendingEvents: current?.pendingEvents ?? [],
    refetching: false,
  });
}

async function fetchWork(
  workId: string,
  force: boolean,
): Promise<CanvasWorkEntry | undefined> {
  const existing = workEntries.get(workId);
  if (!force && existing?.work && existing.status === "ready") return existing;
  if (existing?.refetching) return existing;

  if (!existing?.work) {
    setWorkEntry(workId, {
      work: undefined,
      readOnly: existing?.readOnly ?? false,
      revision: existing?.revision ?? 0,
      status: "loading",
      inFlightWrites: existing?.inFlightWrites ?? 0,
      pendingEvents: existing?.pendingEvents ?? [],
      refetching: true,
    });
  } else {
    patchWorkEntry(workId, { refetching: true });
  }

  try {
    const payload = await canvasApi.canvasGet(workId);
    if (!payload.work) {
      throw new Error("This item is not a canvas work");
    }
    const current = workEntries.get(workId);
    const work = current?.work
      ? mergeCanvasWork(current.work, payload.work)
      : payload.work;
    const pending = (current?.pendingEvents ?? []).filter(
      (event) => (event.updatedAt ?? 0) > work.updatedAt,
    );
    setWorkEntry(workId, {
      work,
      readOnly: payload.readOnly,
      revision: Math.max(current?.revision ?? 0, payload.revision),
      status: "ready",
      inFlightWrites: current?.inFlightWrites ?? 0,
      pendingEvents: pending,
      refetching: false,
    });
    return workEntries.get(workId);
  } catch (error) {
    const current = workEntries.get(workId);
    setWorkEntry(workId, {
      work: current?.work,
      readOnly: current?.readOnly ?? false,
      revision: current?.revision ?? 0,
      status: current?.work ? "ready" : "error",
      error: canvasErrorMessage(error),
      inFlightWrites: current?.inFlightWrites ?? 0,
      pendingEvents: current?.pendingEvents ?? [],
      refetching: false,
    });
    return workEntries.get(workId);
  }
}

export function ensureCanvasWork(
  workId: string,
  force = false,
): Promise<CanvasWorkEntry | undefined> {
  return fetchWork(workId, force);
}

export function refetchCanvasWork(
  workId: string,
): Promise<CanvasWorkEntry | undefined> {
  return fetchWork(workId, true);
}

export interface CanvasWriteOptions {
  /**
   * Applies the edit to the cached work before the request settles so the UI
   * reflects it immediately. Returning null skips the optimistic update.
   */
  optimistic?: (work: CanvasWork) => CanvasWork | null;
}

/**
 * Runs a canvas mutation, tracks it as in flight, adopts the returned work and
 * flushes remote events that arrived while it was pending. With `optimistic`,
 * the cache updates before the request and is refetched if the write fails.
 */
export async function runCanvasWrite<T extends { work: CanvasWork }>(
  workId: string,
  write: () => Promise<T>,
  meta?: (result: T) => { readOnly?: boolean; revision?: number },
  options?: CanvasWriteOptions,
): Promise<T> {
  const current = workEntries.get(workId);
  if (current) {
    patchWorkEntry(workId, { inFlightWrites: current.inFlightWrites + 1 });
  } else {
    setWorkEntry(workId, {
      work: undefined,
      readOnly: false,
      revision: 0,
      status: "loading",
      inFlightWrites: 1,
      pendingEvents: [],
      refetching: false,
    });
  }
  let optimisticApplied = false;
  const base = workEntries.get(workId);
  if (options?.optimistic && base?.work) {
    const optimisticWork = options.optimistic(base.work);
    if (optimisticWork && optimisticWork !== base.work) {
      setWorkEntry(workId, {
        ...base,
        work: optimisticWork,
        inFlightWrites: base.inFlightWrites,
      });
      optimisticApplied = true;
    }
  }
  try {
    const result = await write();
    applyCanvasWorkSnapshot(workId, result.work, meta?.(result));
    return result;
  } catch (error) {
    if (optimisticApplied) {
      await refetchCanvasWork(workId);
    }
    throw error;
  } finally {
    const entry = workEntries.get(workId);
    if (entry) {
      const remaining = Math.max(0, entry.inFlightWrites - 1);
      if (remaining === 0 && entry.pendingEvents.length > 0) {
        const pending = [...entry.pendingEvents].sort(
          (a, b) => (a.updatedAt ?? 0) - (b.updatedAt ?? 0),
        );
        patchWorkEntry(workId, { inFlightWrites: 0, pendingEvents: [] });
        flushPendingEvents(workId, pending);
      } else {
        patchWorkEntry(workId, { inFlightWrites: remaining });
      }
    }
  }
}

function applyRemoteEvent(workId: string, event: CanvasChangedEvent): boolean {
  const entry = workEntries.get(workId);
  if (!entry?.work) return false;
  const outcome = applyCanvasChangedEvent(entry.work, event);
  if (outcome.status === "ignore") return false;
  if (outcome.status === "delta") {
    setWorkEntry(workId, { ...entry, work: outcome.work, status: "ready" });
    return false;
  }
  return true;
}

function flushPendingEvents(
  workId: string,
  events: CanvasChangedEvent[],
): void {
  for (const event of events) {
    if (applyRemoteEvent(workId, event)) {
      void fetchWork(workId, true);
      return;
    }
  }
}

export function handleCanvasChangedEvent(event: CanvasChangedEvent): void {
  if (event.scope === "library") {
    scheduleCanvasLibraryRefresh();
    return;
  }
  if (event.scope !== "work" || !event.workId) return;
  const workId = event.workId;
  const entry = workEntries.get(workId);
  if (!entry || !entry.work) {
    if (libraryState.result) scheduleCanvasLibraryRefresh();
    return;
  }
  if (entry.inFlightWrites > 0) {
    patchWorkEntry(workId, {
      pendingEvents: [...entry.pendingEvents, event],
    });
    return;
  }
  if (applyRemoteEvent(workId, event)) {
    void fetchWork(workId, true);
  }
  if (libraryState.result) scheduleCanvasLibraryRefresh();
}

// ---------------------------------------------------------------------------
// Library
// ---------------------------------------------------------------------------

export async function refreshCanvasLibrary(
  filter?: CanvasListFilter,
): Promise<CanvasListResult | undefined> {
  const nextFilter = filter ?? libraryState.filter;
  const seq = ++libraryRequestSeq;
  libraryState = {
    ...libraryState,
    filter: nextFilter,
    loading: true,
    error: undefined,
  };
  notifyLibrary();
  try {
    const result = await canvasApi.canvasList(nextFilter);
    if (seq !== libraryRequestSeq) return undefined;
    libraryState = {
      result,
      filter: nextFilter,
      loading: false,
    };
    notifyLibrary();
    return result;
  } catch (error) {
    if (seq !== libraryRequestSeq) return undefined;
    libraryState = {
      ...libraryState,
      loading: false,
      error: canvasErrorMessage(error),
    };
    notifyLibrary();
    return undefined;
  }
}

export function scheduleCanvasLibraryRefresh(): void {
  if (libraryRefreshTimer !== undefined) return;
  libraryRefreshTimer = setTimeout(() => {
    libraryRefreshTimer = undefined;
    if (libraryListeners.size > 0 || libraryState.result) {
      void refreshCanvasLibrary();
    }
  }, LIBRARY_REFRESH_DELAY_MS);
}

/** Applies a mutation result to the library list without a full refetch. */
export function patchCanvasLibraryWork(
  workId: string,
  update: Partial<CanvasWork> & { archived?: boolean },
): void {
  if (!libraryState.result) return;
  const works = libraryState.result.works.map((summary) =>
    summary.id === workId ? { ...summary, ...update } : summary,
  );
  libraryState = {
    ...libraryState,
    result: { ...libraryState.result, works },
  };
  notifyLibrary();
}

/** Test helper: clears caches, listeners and pending timers. */
export function resetCanvasStoreForTests(): void {
  workEntries.clear();
  workListeners.clear();
  libraryListeners.clear();
  libraryState = { filter: {}, loading: false };
  libraryRequestSeq = 0;
  if (libraryRefreshTimer !== undefined) {
    clearTimeout(libraryRefreshTimer);
    libraryRefreshTimer = undefined;
  }
}
