// Ephemeral Design Canvas agent activity, fed by the
// `vibegrid:canvas-activity` event stream: which frames show the "agent
// working" outline, and what an agent last read, wrote, edited or deleted per
// layer. Entries expire on their own, and an `ended` event drops that thread's
// activity everywhere.

import { useSyncExternalStore } from "react";
import type { CanvasActivityEvent } from "./types";

export type CanvasAgentActivityKind = "read" | "write" | "edit" | "delete";

export type CanvasFrameActivity = {
  threadId: string;
  expiresAt: number;
};

export type CanvasLayerActivity = {
  threadId: string;
  kind: CanvasAgentActivityKind;
  /** When this client received it (ms), so a reveal can start from the arrival. */
  at: number;
  expiresAt: number;
};

/** The `layers` key for activity on a frame as a whole (layer IDs are never empty). */
export const FRAME_ACTIVITY_KEY = "";

export interface CanvasActivityState {
  /** Frames an agent wrote, edited or deleted in: the outline and label badge. */
  frames: Readonly<Record<string, Readonly<Record<string, CanvasFrameActivity>>>>;
  /** Per page and frame, the latest activity of every kind (reads included) per layer. */
  layers: Readonly<
    Record<
      string,
      Readonly<Record<string, Readonly<Record<string, CanvasLayerActivity>>>>
    >
  >;
}

let state: CanvasActivityState = { frames: {}, layers: {} };
const listeners = new Set<() => void>();
let expiryTimer: ReturnType<typeof setTimeout> | undefined;

export const canvasActivityKey = (workId: string, pageId: string) =>
  `${workId}/${pageId}`;

export function getCanvasActivitySnapshot(): CanvasActivityState {
  return state;
}

export function subscribeCanvasActivityStore(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notify(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch (error) {
      console.error("canvas activity listener failed", error);
    }
  }
}

function scheduleExpiry(): void {
  if (expiryTimer !== undefined) clearTimeout(expiryTimer);
  expiryTimer = undefined;
  const now = Date.now();
  let next = Number.POSITIVE_INFINITY;
  for (const frames of Object.values(state.frames)) {
    for (const entry of Object.values(frames)) {
      if (entry.expiresAt > now && entry.expiresAt < next) next = entry.expiresAt;
    }
  }
  for (const frames of Object.values(state.layers)) {
    for (const entries of Object.values(frames)) {
      for (const entry of Object.values(entries)) {
        if (entry.expiresAt > now && entry.expiresAt < next) next = entry.expiresAt;
      }
    }
  }
  if (!Number.isFinite(next)) return;
  expiryTimer = setTimeout(
    () => {
      expiryTimer = undefined;
      pruneExpired();
    },
    Math.max(0, next - now) + 40,
  );
}

function pruneExpired(): void {
  const now = Date.now();
  let changed = false;
  const frames: Record<string, Record<string, CanvasFrameActivity>> = {};
  for (const [key, entries] of Object.entries(state.frames)) {
    const kept = Object.fromEntries(
      Object.entries(entries).filter(([, entry]) => entry.expiresAt > now),
    );
    if (Object.keys(kept).length !== Object.keys(entries).length) changed = true;
    if (Object.keys(kept).length > 0) frames[key] = kept;
  }
  const layers: Record<
    string,
    Record<string, Record<string, CanvasLayerActivity>>
  > = {};
  for (const [key, frameEntries] of Object.entries(state.layers)) {
    const nextFrames: Record<string, Record<string, CanvasLayerActivity>> = {};
    for (const [frameId, entries] of Object.entries(frameEntries)) {
      const kept = Object.fromEntries(
        Object.entries(entries).filter(([, entry]) => entry.expiresAt > now),
      );
      if (Object.keys(kept).length !== Object.keys(entries).length) changed = true;
      if (Object.keys(kept).length > 0) nextFrames[frameId] = kept;
    }
    if (Object.keys(nextFrames).length > 0) layers[key] = nextFrames;
  }
  if (changed) {
    state = { frames, layers };
    notify();
  }
  scheduleExpiry();
}

function live<A extends { expiresAt: number; threadId: string }>(
  entries: Readonly<Record<string, A>> | undefined,
  now: number,
  endedThread: string | null,
): Record<string, A> {
  return Object.fromEntries(
    Object.entries(entries ?? {}).filter(
      ([, entry]) => entry.expiresAt > now && entry.threadId !== endedThread,
    ),
  );
}

function expiryOf(event: CanvasActivityEvent, now: number): number {
  const raw = event.expiresAt as unknown;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string") {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return now + 30_000;
}

function layerIdsByFrame(event: CanvasActivityEvent): Record<string, string[]> {
  const raw = event.layerIds as unknown;
  if (Array.isArray(raw)) {
    const ids = raw.filter((value): value is string => typeof value === "string");
    const map: Record<string, string[]> = {};
    for (const frameId of event.frameIds ?? []) map[frameId] = ids;
    return map;
  }
  if (raw && typeof raw === "object") {
    const map: Record<string, string[]> = {};
    for (const [frameId, ids] of Object.entries(
      raw as Record<string, unknown>,
    )) {
      if (Array.isArray(ids))
        map[frameId] = ids.filter(
          (value): value is string => typeof value === "string",
        );
    }
    return map;
  }
  return {};
}

/** Records one activity event from the canvas bridge. */
export function recordCanvasActivity(event: CanvasActivityEvent): void {
  const now = Date.now();
  const ended = event.ended ? event.threadId : null;
  const previous = state;
  const frames: Record<string, Record<string, CanvasFrameActivity>> = {};
  const layers: Record<
    string,
    Record<string, Record<string, CanvasLayerActivity>>
  > = {};
  for (const [key, entries] of Object.entries(previous.frames)) {
    const kept = live(entries, now, ended);
    if (Object.keys(kept).length > 0) frames[key] = kept;
  }
  for (const [key, frameEntries] of Object.entries(previous.layers)) {
    const nextFrames: Record<string, Record<string, CanvasLayerActivity>> = {};
    for (const [frameId, entries] of Object.entries(frameEntries)) {
      const kept = live(entries, now, ended);
      if (Object.keys(kept).length > 0) nextFrames[frameId] = kept;
    }
    if (Object.keys(nextFrames).length > 0) layers[key] = nextFrames;
  }
  if (!ended && event.workId && event.pageId) {
    const key = canvasActivityKey(event.workId, event.pageId);
    const frameIds = event.frameIds ?? [];
    const expiresAt = expiryOf(event, now);
    const kind: CanvasAgentActivityKind =
      event.kind === "read" ||
      event.kind === "edit" ||
      event.kind === "delete"
        ? event.kind
        : "write";
    const pageFrames = { ...(frames[key] ?? {}) };
    // Reads never light the outline; it stays what it always showed: writes.
    if (kind !== "read") {
      for (const frameId of frameIds)
        pageFrames[frameId] = { threadId: event.threadId, expiresAt };
    }
    if (Object.keys(pageFrames).length > 0) frames[key] = pageFrames;
    const byFrame = layerIdsByFrame(event);
    const pageLayers = { ...(layers[key] ?? {}) };
    for (const frameId of frameIds) {
      const ids = byFrame[frameId]?.length
        ? byFrame[frameId]!
        : [FRAME_ACTIVITY_KEY];
      const entry: CanvasLayerActivity = {
        threadId: event.threadId,
        kind,
        at: now,
        expiresAt,
      };
      const frame = { ...(pageLayers[frameId] ?? {}) };
      for (const id of ids) frame[id] = entry;
      pageLayers[frameId] = frame;
    }
    if (Object.keys(pageLayers).length > 0) layers[key] = pageLayers;
  }
  // A read that changes no outline keeps the frames object, so the canvas
  // does not re-render when only layer reveals changed.
  const outlineUnchanged =
    previous.frames === frames ||
    (ended === null &&
      event.kind === "read" &&
      Object.keys(frames).length === Object.keys(previous.frames).length);
  state = {
    frames: outlineUnchanged ? previous.frames : frames,
    layers,
  };
  scheduleExpiry();
  notify();
}

/** Clears all ephemeral activity (used by tests and when the bridge stops). */
export function clearCanvasActivity(): void {
  if (expiryTimer !== undefined) clearTimeout(expiryTimer);
  expiryTimer = undefined;
  state = { frames: {}, layers: {} };
  notify();
}

/** Subscribe a selector hook with a stable per-key cache. */
const selectorCache = new WeakMap<
  object,
  Map<string, unknown>
>();

function cachedSelect<T>(
  snapshot: CanvasActivityState,
  key: string,
  compute: (state: CanvasActivityState) => T,
): T {
  let byKey = selectorCache.get(snapshot);
  if (!byKey) {
    byKey = new Map();
    selectorCache.set(snapshot, byKey);
  }
  if (byKey.has(key)) return byKey.get(key) as T;
  const value = compute(snapshot);
  byKey.set(key, value);
  return value;
}

function useSelected<T>(
  key: string,
  compute: (state: CanvasActivityState) => T,
): T {
  return useSyncExternalStore(
    subscribeCanvasActivityStore,
    () => cachedSelect(getCanvasActivitySnapshot(), key, compute),
    () => cachedSelect(getCanvasActivitySnapshot(), key, compute),
  );
}

const EMPTY_FRAMES: ReadonlySet<string> = new Set();
const EMPTY_LAYERS: Readonly<Record<string, CanvasLayerActivity>> = {};

/** Frames an agent is working on, on one page. */
export function useActiveAgentFrames(
  workId: string,
  pageId: string,
): ReadonlySet<string> {
  return useSelected(`frames:${workId}/${pageId}`, (snapshot) => {
    const frames = snapshot.frames[canvasActivityKey(workId, pageId)];
    return frames ? new Set(Object.keys(frames)) : EMPTY_FRAMES;
  });
}

/** Pages of a work where an agent is working (across all pages). */
export function useActiveAgentPages(workId: string): ReadonlySet<string> {
  return useSelected(`pages:${workId}`, (snapshot) => {
    const prefix = `${workId}/`;
    const pages = new Set<string>();
    for (const [key, frames] of Object.entries(snapshot.frames)) {
      if (key.startsWith(prefix) && Object.keys(frames).length > 0)
        pages.add(key.slice(prefix.length));
    }
    return pages.size > 0 ? pages : EMPTY_FRAMES;
  });
}

/** Whether any page of a work has an agent working. */
export function useWorkAgentActive(workId: string): boolean {
  return useSelected(`work:${workId}`, (snapshot) => {
    const prefix = `${workId}/`;
    return Object.entries(snapshot.frames).some(
      ([key, frames]) => key.startsWith(prefix) && Object.keys(frames).length > 0,
    );
  });
}

/** Per-layer activity for the open page and frame (reveals read this). */
export function useFrameLayerActivity(
  workId: string,
  pageId: string,
  frameId: string,
): Readonly<Record<string, CanvasLayerActivity>> {
  return useSelected(`layers:${workId}/${pageId}/${frameId}`, (snapshot) => {
    const page = snapshot.layers[canvasActivityKey(workId, pageId)];
    return page?.[frameId] ?? EMPTY_LAYERS;
  });
}

/** Whether one frame shows the agent outline. */
export function useFrameAgentActive(
  workId: string,
  pageId: string,
  frameId: string,
): boolean {
  return useSelected(`frame:${workId}/${pageId}/${frameId}`, (snapshot) => {
    const frames = snapshot.frames[canvasActivityKey(workId, pageId)];
    return frames?.[frameId] !== undefined;
  });
}
