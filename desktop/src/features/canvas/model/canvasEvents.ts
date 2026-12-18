// Root Design Canvas event bridge: subscribes once to the Rust events
// (`vibegrid:canvas-changed`, `vibegrid:canvas-activity`,
// `vibegrid:canvas-render`, `vibegrid:canvas-pane-request`) and fans them out
// to store listeners.

import { useEffect } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import {
  loadCanvasQaStrict,
  subscribeCanvasQaStrict,
} from "../../settings/model/settings";
import { recordCanvasActivity } from "./canvasActivity";
import { canvasSetQaStrict } from "./canvasApi";
import { handleCanvasChangedEvent } from "./canvasStore";
import type {
  CanvasActivityEvent,
  CanvasChangedEvent,
  CanvasPaneRequestEvent,
  CanvasRenderRequest,
} from "./types";

export const CANVAS_CHANGED_EVENT = "vibegrid:canvas-changed";
export const CANVAS_ACTIVITY_EVENT = "vibegrid:canvas-activity";
export const CANVAS_RENDER_EVENT = "vibegrid:canvas-render";
export const CANVAS_PANE_REQUEST_EVENT = "vibegrid:canvas-pane-request";

type Listener<T> = (payload: T) => void;

const changedListeners = new Set<Listener<CanvasChangedEvent>>();
const activityListeners = new Set<Listener<CanvasActivityEvent>>();
const renderListeners = new Set<Listener<CanvasRenderRequest>>();
const paneRequestListeners = new Set<Listener<CanvasPaneRequestEvent>>();

function subscribe<T>(
  listeners: Set<Listener<T>>,
  listener: Listener<T>,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emit<T>(listeners: Set<Listener<T>>, payload: T): void {
  for (const listener of [...listeners]) {
    try {
      listener(payload);
    } catch (error) {
      console.error("canvas event listener failed", error);
    }
  }
}

export function subscribeCanvasChanged(
  listener: Listener<CanvasChangedEvent>,
): () => void {
  return subscribe(changedListeners, listener);
}

export function subscribeCanvasActivity(
  listener: Listener<CanvasActivityEvent>,
): () => void {
  return subscribe(activityListeners, listener);
}

export function subscribeCanvasRender(
  listener: Listener<CanvasRenderRequest>,
): () => void {
  return subscribe(renderListeners, listener);
}

export function subscribeCanvasPaneRequest(
  listener: Listener<CanvasPaneRequestEvent>,
): () => void {
  return subscribe(paneRequestListeners, listener);
}

export function dispatchCanvasChanged(payload: CanvasChangedEvent): void {
  handleCanvasChangedEvent(payload);
  emit(changedListeners, payload);
}

export function dispatchCanvasActivity(payload: CanvasActivityEvent): void {
  recordCanvasActivity(payload);
  emit(activityListeners, payload);
}

export function dispatchCanvasRender(payload: CanvasRenderRequest): void {
  emit(renderListeners, payload);
}

export function dispatchCanvasPaneRequest(
  payload: CanvasPaneRequestEvent,
): void {
  emit(paneRequestListeners, payload);
}

/**
 * Subscribes to all canvas events. Returns a cleanup that removes every
 * listener; safe to call when not running inside Tauri (resolves to a no-op).
 */
export async function startCanvasEventBridge(): Promise<() => void> {
  const unlisteners: UnlistenFn[] = [];
  let disposed = false;
  const bind = async <T>(
    name: string,
    handler: (payload: T) => void,
  ): Promise<void> => {
    const off = await listen<T>(name, (event) => handler(event.payload));
    if (disposed) {
      off();
    } else {
      unlisteners.push(off);
    }
  };
  try {
    await Promise.all([
      bind<CanvasChangedEvent>(CANVAS_CHANGED_EVENT, dispatchCanvasChanged),
      bind<CanvasActivityEvent>(CANVAS_ACTIVITY_EVENT, dispatchCanvasActivity),
      bind<CanvasRenderRequest>(CANVAS_RENDER_EVENT, dispatchCanvasRender),
      bind<CanvasPaneRequestEvent>(
        CANVAS_PANE_REQUEST_EVENT,
        dispatchCanvasPaneRequest,
      ),
    ]);
  } catch {
    // Outside the Tauri runtime there is no event bus; listeners simply never fire.
  }
  return () => {
    disposed = true;
    for (const off of unlisteners.splice(0)) off();
  };
}

/**
 * Subscribes the current window to render requests only. The hidden render
 * worker uses this instead of the full bridge so it never reacts to changed,
 * activity or pane-request events.
 */
export async function startCanvasRenderListener(): Promise<() => void> {
  try {
    const off = await listen<CanvasRenderRequest>(
      CANVAS_RENDER_EVENT,
      (event) => dispatchCanvasRender(event.payload),
    );
    return () => {
      off();
    };
  } catch {
    return () => undefined;
  }
}

/** Mounted once at the app root from `App.tsx`. */
export function CanvasEventBridge(): null {
  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined;
    void startCanvasEventBridge()
      .then((stop) => {
        if (disposed) stop();
        else cleanup = stop;
      })
      .catch(() => undefined);
    // Mirror the strict-QA setting into the canvas tool backend on launch and
    // whenever it flips; outside Tauri the invoke simply rejects.
    const syncQaStrict = () => {
      void canvasSetQaStrict(loadCanvasQaStrict()).catch(() => undefined);
    };
    syncQaStrict();
    const offQaStrict = subscribeCanvasQaStrict(syncQaStrict);
    return () => {
      disposed = true;
      cleanup?.();
      offQaStrict();
    };
  }, []);
  return null;
}
