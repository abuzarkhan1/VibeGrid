// Minimal toast store for Design Canvas editor errors and notices. A new
// toast replaces the last, so quick repeats (two opacity digits, hide/show
// comments) show one toast; a toast can carry one inline action (Undo).

import { useSyncExternalStore } from "react";

export interface CanvasToastAction {
  label: string;
  onClick(): void;
}

export interface CanvasToast {
  id: number;
  message: string;
  tone: "info" | "error";
  action?: CanvasToastAction;
}

const TOAST_DURATION_MS = 2000;

let toasts: CanvasToast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();

function notify(): void {
  for (const listener of [...listeners]) listener();
}

export interface CanvasToastOptions {
  action?: CanvasToastAction;
  durationMs?: number;
}

export function pushCanvasToast(
  message: string,
  tone: CanvasToast["tone"] = "info",
  options: CanvasToastOptions = {},
): number {
  // A new toast replaces the last one.
  for (const existing of [...toasts]) dismissCanvasToast(existing.id);
  const id = nextId++;
  const toast: CanvasToast = { id, message, tone };
  if (options.action) toast.action = options.action;
  toasts = [toast];
  notify();
  timers.set(
    id,
    setTimeout(() => {
      dismissCanvasToast(id);
    }, options.durationMs ?? TOAST_DURATION_MS),
  );
  return id;
}

export function dismissCanvasToast(id: number): void {
  const timer = timers.get(id);
  if (timer !== undefined) {
    clearTimeout(timer);
    timers.delete(id);
  }
  if (!toasts.some((toast) => toast.id === id)) return;
  toasts = toasts.filter((toast) => toast.id !== id);
  notify();
}

export function getCanvasToasts(): CanvasToast[] {
  return toasts;
}

export function subscribeCanvasToasts(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useCanvasToasts(): CanvasToast[] {
  return useSyncExternalStore(subscribeCanvasToasts, getCanvasToasts, getCanvasToasts);
}

export function resetCanvasToastsForTests(): void {
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
  toasts = [];
  listeners.clear();
  nextId = 1;
}
