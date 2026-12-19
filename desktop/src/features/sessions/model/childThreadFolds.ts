const FOLDS_KEY = "vibegrid.collapsedChildThreads.v1";
export const CHILD_THREAD_FOLDS_CAP = 200;

function read(): string[] {
  try {
    const raw = localStorage.getItem(FOLDS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === "string" && !!id);
  } catch {
    return [];
  }
}

function write(ids: readonly string[]): void {
  try {
    localStorage.setItem(
      FOLDS_KEY,
      JSON.stringify(ids.slice(-CHILD_THREAD_FOLDS_CAP)),
    );
  } catch {
  }
}

export function loadCollapsedChildParentIds(): ReadonlySet<string> {
  return new Set(read());
}

export function saveCollapsedChildParentIds(
  ids: ReadonlySet<string>,
): readonly string[] {
  const next = [...ids].slice(-CHILD_THREAD_FOLDS_CAP);
  write(next);
  return next;
}

export function toggleChildThreadFold(
  current: ReadonlySet<string>,
  sessionId: string,
): ReadonlySet<string> {
  const next = new Set(current);
  if (next.has(sessionId)) next.delete(sessionId);
  else next.add(sessionId);
  return next;
}

export function pruneChildThreadFolds(
  current: ReadonlySet<string>,
  knownSessionIds: Iterable<string>,
): ReadonlySet<string> {
  const known = new Set(knownSessionIds);
  const kept = [...current].filter((id) => known.has(id));
  return kept.length === current.size ? current : new Set(kept);
}
