import { useSyncExternalStore } from "react";

// EXTERNAL(Tauri): Native child webviews sit in their own OS layer above the DOM and cannot be
// z-ordered with CSS, so they must be hidden while React overlays are open.
const listeners = new Set<() => void>();
let holders = 0;

function emit() {
  for (const listener of listeners) listener();
}

export function subscribeBrowserOverlay(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function browserOverlayOpen(): boolean {
  return holders > 0;
}

export function holdBrowserOverlay(): () => void {
  holders += 1;
  emit();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holders = Math.max(0, holders - 1);
    emit();
  };
}

export function useBrowserOverlayOpen(): boolean {
  return useSyncExternalStore(
    subscribeBrowserOverlay,
    browserOverlayOpen,
    browserOverlayOpen,
  );
}
