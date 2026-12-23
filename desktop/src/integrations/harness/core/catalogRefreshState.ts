import type { HarnessId } from "../../../features/sessions/model/session";

const activeCounts = new Map<HarnessId, number>();
let version = 0;
const listeners = new Set<() => void>();

function emit(): void {
  version += 1;
  for (const listener of listeners) listener();
}

export function subscribeHarnessCatalogRefresh(
  onStoreChange: () => void,
): () => void {
  listeners.add(onStoreChange);
  return () => {
    listeners.delete(onStoreChange);
  };
}

export function getHarnessCatalogRefreshSnapshot(): number {
  return version;
}

export function isHarnessCatalogRefreshing(id: HarnessId): boolean {
  return (activeCounts.get(id) ?? 0) > 0;
}

export function beginHarnessCatalogRefresh(id: HarnessId): () => void {
  const previous = activeCounts.get(id) ?? 0;
  activeCounts.set(id, previous + 1);
  if (previous === 0) emit();
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    const next = (activeCounts.get(id) ?? 1) - 1;
    if (next <= 0) {
      activeCounts.delete(id);
      emit();
    } else {
      activeCounts.set(id, next);
    }
  };
}

export function resetHarnessCatalogRefreshState(): void {
  if (activeCounts.size === 0) return;
  activeCounts.clear();
  emit();
}
