let active = 0;
const listeners = new Set<() => void>();

function syncRootClass() {
  if (typeof document === "undefined") return;
  document.documentElement.classList.toggle("is-panel-animating", active > 0);
}

export function beginLayoutTransition(): () => void {
  active++;
  syncRootClass();
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    active = Math.max(0, active - 1);
    syncRootClass();
    if (active > 0) return;
    for (const listener of [...listeners]) listener();
  };
}

export function layoutTransitionActive(): boolean {
  return active > 0;
}

export function onLayoutTransitionEnd(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
