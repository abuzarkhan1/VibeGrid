import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useCallback, useState, useSyncExternalStore } from "react";
import { emptyStudio, type StudioData } from "./canvasStudio";
import type { DesignFrame } from "./types";
import type { CanvasHistory } from "./canvasHistory";
import { pushCanvasToast } from "../ui/editor/canvasToasts";

type Step = {
  threadId?: string;
  workId: string;
  pageId?: string;
  frameId?: string;
  title: string;
  phase: "Preparing" | "Building" | "Complete" | "Failed" | "Declined";
  id: string;
};
let timeline: Step[] = [];
const listeners = new Set<() => void>();
export function recordStep(step: Step) {
  timeline = [step, ...timeline.filter((s) => s.id !== step.id)].slice(0, 80);
  listeners.forEach((f) => f());
}
function listen(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export function useSteps(workId: string, pageId: string) {
  return useSyncExternalStore(listen, () => timeline).filter(
    (s) => s.workId === workId && (!s.pageId || s.pageId === pageId),
  );
}
export function useStudio(key: string) {
  const read = useCallback(() => {
    try {
      return {
        ...emptyStudio,
        ...JSON.parse(localStorage.getItem("canvas-tools:" + key) ?? "{}"),
      } as StudioData;
    } catch {
      return emptyStudio;
    }
  }, [key]);
  const [state, set] = useState(() => ({ key, data: read() }));
  const data = state.key === key ? state.data : read();
  if (state.key !== key) set({ key, data });
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    const initial = data;
    void stored<StudioData>("studio:" + key)
      .then((saved) => {
        if (alive && saved)
          set((current) =>
            current.key === key && current.data === initial
              ? { key, data: { ...emptyStudio, ...saved } }
              : current,
          );
      })
      .catch(() =>
        pushCanvasToast("Using locally cached canvas preferences", "error"),
      );
    return () => {
      alive = false;
    };
  }, [key]);
  const patch = (changes: Partial<StudioData>) => {
    const next = { ...data, ...changes };
    try {
      localStorage.setItem("canvas-tools:" + key, JSON.stringify(next));
    } catch {
      pushCanvasToast("Could not save canvas preferences", "error");
    }
    if (isTauri())
      void stored<StudioData>("studio:" + key, () => next).catch(() =>
        pushCanvasToast(
          "Could not save canvas preferences to project",
          "error",
        ),
      );
    set({ key, data: next });
  };
  return { data, patch };
}

export type Version = { name: string; frame: DesignFrame; time: number };
let db: Promise<IDBDatabase> | undefined;
function open() {
  return (db ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("vibegrid-canvas-history", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("pages");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}
const pending = new Map<string, Promise<unknown>>();
function stored<T>(
  key: string,
  change?: (current: T | undefined) => T,
): Promise<T | undefined> {
  if (!isTauri()) return browserRecord(key, change);
  const previous = pending.get(key) ?? Promise.resolve();
  const task = previous
    .catch(() => {})
    .then(async () => {
      const raw = await invoke<string | null>("canvas_studio_record", { key });
      const current: T | undefined = raw
        ? JSON.parse(raw)
        : key.startsWith("studio:")
          ? undefined
          : await browserRecord<T>(key).catch(() => undefined);
      const next = change ? change(current) : current;
      if (next !== undefined && (change || !raw))
        await invoke("canvas_studio_record", {
          key,
          value: JSON.stringify(next),
        });
      return next;
    });
  pending.set(key, task);
  const done = () => {
    if (pending.get(key) === task) pending.delete(key);
  };
  void task.then(done, done);
  return task;
}
async function browserRecord<T>(
  key: string,
  change?: (current: T | undefined) => T,
) {
  const database = await open();
  return new Promise<T | undefined>((resolve, reject) => {
    const tx = database.transaction("pages", change ? "readwrite" : "readonly");
    const table = tx.objectStore("pages");
    const req = table.get(key);
    let result: T | undefined;
    req.onsuccess = () => {
      result = req.result;
      if (change) {
        result = change(result);
        table.put(result, key);
      }
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error);
  });
}
export const versions = (key: string) => stored<Version[]>("versions:" + key);
export function checkpoint(key: string, frame: DesignFrame, name: string) {
  return stored<Version[]>("versions:" + key, (current) =>
    [{ frame, name, time: Date.now() }, ...(current ?? [])].slice(0, 16),
  );
}
type Saved = { stamp: string; history: CanvasHistory };
export const loadHistory = (key: string) => stored<Saved>("history:" + key);
export const fingerprint = (frames: DesignFrame[]) =>
  JSON.stringify(
    frames.map((f) => [
      f.id,
      f.revision,
      f.x,
      f.y,
      f.width,
      f.height,
      f.title,
      f.locked,
      f.hidden,
    ]),
  );
export function saveHistory(
  key: string,
  stamp: string,
  history: CanvasHistory,
) {
  const bounded = {
    past: history.past.slice(-30),
    future: history.future.slice(0, 30),
  };
  let size = 0;
  function limit<T>(entries: T[]) {
    const out: T[] = [];
    for (const entry of entries) {
      size += JSON.stringify(entry).length;
      if (size > 4000000) break;
      out.push(entry);
    }
    return out;
  }
  return stored<Saved>("history:" + key, () => ({
    stamp,
    history: {
      past: limit(bounded.past.reverse()).reverse(),
      future: limit(bounded.future),
    },
  }));
}

export function designMemory(workId: string, value?: string) {
  return stored<string>(
    "studio:" + workId + "/@design-memory",
    value === undefined ? undefined : () => value,
  );
}

export async function pageLinks(key: string) {
  if (!isTauri())
    return (
      (
        JSON.parse(
          localStorage.getItem("canvas-tools:" + key) ?? "{}",
        ) as StudioData
      ).links ?? []
    );
  return (await stored<StudioData>("studio:" + key))?.links ?? [];
}

export function lastDraft(key: string, frame?: DesignFrame | null) {
  return stored<DesignFrame | null>(
    "studio:" + key + "/@last-draft",
    frame === undefined ? undefined : () => frame,
  );
}
