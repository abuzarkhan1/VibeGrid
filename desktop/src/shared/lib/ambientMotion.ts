import { useSyncExternalStore } from "react";

export const AMBIENT_IDLE_MS = 30_000;

const listeners = new Set<() => void>();
let active = false;
let focused = true;
let lastInput = 0;
let idleTimer = 0;

function present() {
  return !document.hidden && focused;
}

function publish(next: boolean) {
  document.documentElement.toggleAttribute("data-ambient-paused", !next);
  if (active === next) return;
  active = next;
  for (const listener of [...listeners]) listener();
}

function armIdleTimer(delay = AMBIENT_IDLE_MS) {
  window.clearTimeout(idleTimer);
  idleTimer = window.setTimeout(() => {
    const remaining = AMBIENT_IDLE_MS - (performance.now() - lastInput);
    if (remaining > 0) armIdleTimer(remaining);
    else {
      idleTimer = 0;
      publish(false);
    }
  }, delay);
}

function wake() {
  lastInput = performance.now();
  if (active || !present()) return;
  armIdleTimer();
  publish(true);
}

function onPresence() {
  if (present()) wake();
  else {
    window.clearTimeout(idleTimer);
    idleTimer = 0;
    publish(false);
  }
}

function onFocus() {
  focused = true;
  onPresence();
}

function onBlur() {
  focused = false;
  onPresence();
}

const inputs = ["pointermove", "pointerdown", "keydown", "wheel"] as const;
const passive = { passive: true, capture: true } as const;

function start() {
  focused = document.hasFocus();
  active = false;
  for (const name of inputs) window.addEventListener(name, wake, passive);
  window.addEventListener("focus", onFocus);
  window.addEventListener("blur", onBlur);
  document.addEventListener("visibilitychange", onPresence);
  onPresence();
}

function stop() {
  for (const name of inputs) window.removeEventListener(name, wake, passive);
  window.removeEventListener("focus", onFocus);
  window.removeEventListener("blur", onBlur);
  document.removeEventListener("visibilitychange", onPresence);
  window.clearTimeout(idleTimer);
  idleTimer = 0;
  document.documentElement.removeAttribute("data-ambient-paused");
}

export function subscribeAmbientMotion(listener: () => void): () => void {
  if (listeners.size === 0) start();
  listeners.add(listener);
  return () => {
    if (!listeners.delete(listener)) return;
    if (listeners.size === 0) stop();
  };
}

export function ambientMotionActive(): boolean {
  return listeners.size > 0 ? active : !document.hidden && document.hasFocus();
}

export function useAmbientMotion(): boolean {
  return useSyncExternalStore(
    subscribeAmbientMotion,
    ambientMotionActive,
    () => false,
  );
}
