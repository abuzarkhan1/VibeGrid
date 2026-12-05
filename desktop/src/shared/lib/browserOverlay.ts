import { useSyncExternalStore } from "react";

/**
 * A native browser webview floats above the React surface and cannot be
 * z-ordered by CSS. Every React overlay that must be drawn over a pane — the
 * access popover, titlebar tab menus, app dialogs — reports itself here, and
 * the workspace hides the native view while any of them is open.
 *
 * A counter rather than a flag: two overlays can be open at once, and closing
 * one must not reveal the page underneath the other.
 */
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

/** Hold the overlay for as long as the returned release has not been called. */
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
