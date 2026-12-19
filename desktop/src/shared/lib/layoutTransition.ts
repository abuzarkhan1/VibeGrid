let active = 0;
const listeners = new Set<() => void>();

export function beginLayoutTransition(): () => void {
  active++;
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    active--;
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
