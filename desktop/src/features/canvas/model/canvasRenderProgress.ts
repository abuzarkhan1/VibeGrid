import { useSyncExternalStore } from "react";
import type { CanvasRenderRequest } from "./types";

export type RenderPhase =
  | `Loading images · ${number}/${number}`
  | "Sending measurements"
  | "Loading screen"
  | "Measuring layout"
  | "Rendering preview"
  | "Checking layout"
  | "Sending preview"
  | "Preview failed"
  | "Measurement failed";
type Task = Pick<
  CanvasRenderRequest,
  "requestId" | "workId" | "pageId" | "frameId"
> & { phase: RenderPhase };
let tasks: Task[] = [];
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const snapshot = () => tasks;
export function useRenderTasks() {
  return useSyncExternalStore(subscribe, snapshot);
}

// A worker can handle the same request in another window. Track only local
// work and remove each request independently when it settles.
export function startRenderTask(
  { requestId, workId, pageId, frameId }: Omit<Task, "phase">,
  initial: RenderPhase = "Loading screen",
) {
  const task = { requestId, workId, pageId, frameId };
  function update(phase?: RenderPhase) {
    tasks = tasks.filter((t) => t.requestId !== requestId);
    if (phase) tasks.push({ ...task, phase });
    listeners.forEach((listener) => listener());
  }
  update(initial);
  return update;
}

// Image fetches can outlive both the DOM commit and the cursor animation.
export function trackFrameImages(host: HTMLElement, task: Omit<Task, "phase">) {
  const images = Array.from(
    host.shadowRoot?.querySelectorAll("img[src]") ?? [],
  ) as HTMLImageElement[];
  const pending = images.filter((image) => !image.complete);
  if (!pending.length) return;
  let remaining = pending.length;
  const label = (): RenderPhase =>
    `Loading images · ${images.length - remaining}/${images.length}`;
  const report = startRenderTask(task, label());
  const controller = new AbortController();
  for (const image of pending) {
    const settled = () => {
      image.removeEventListener("load", settled);
      image.removeEventListener("error", settled);
      remaining--;
      report(remaining ? label() : undefined);
    };
    image.addEventListener("load", settled, { signal: controller.signal });
    image.addEventListener("error", settled, { signal: controller.signal });
  }
  return () => {
    controller.abort();
    if (remaining) report();
  };
}
