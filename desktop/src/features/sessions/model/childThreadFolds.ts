// FILE: childThreadFolds.ts
// Purpose: Remember which agent-created thread subtrees the rail has folded
//          away, so a restart (or a reopen of the same project) shows the list
//          the reader left it in instead of unfolding every run again.
// Layer: Sessions model (storage only, no UI)
// Exports: loadCollapsedChildParentIds, saveCollapsedChildParentIds,
//          toggleChildThreadFold, pruneChildThreadFolds.
// Depends on: localStorage.

const FOLDS_KEY = "vibegrid.collapsedChildThreads.v1";
/**
 * A fold list is bookkeeping, not history: keep the newest ids and drop the
 * rest, so a long-lived install does not grow a set it can never use again.
 */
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
    // A private or full storage area must not break the rail.
  }
}

/** The parent ids folded away on this machine, oldest first. */
export function loadCollapsedChildParentIds(): ReadonlySet<string> {
  return new Set(read());
}

/** Persist the whole fold set, capping how many ids are remembered. */
export function saveCollapsedChildParentIds(
  ids: ReadonlySet<string>,
): readonly string[] {
  const next = [...ids].slice(-CHILD_THREAD_FOLDS_CAP);
  write(next);
  return next;
}

/** Fold an unfolded parent, or unfold a folded one; returns the new set. */
export function toggleChildThreadFold(
  current: ReadonlySet<string>,
  sessionId: string,
): ReadonlySet<string> {
  const next = new Set(current);
  if (next.has(sessionId)) next.delete(sessionId);
  else next.add(sessionId);
  return next;
}

/**
 * Forget folds whose parent no longer exists, so reopening a project does not
 * hide a subtree the reader cannot see the toggle for.
 */
export function pruneChildThreadFolds(
  current: ReadonlySet<string>,
  knownSessionIds: Iterable<string>,
): ReadonlySet<string> {
  const known = new Set(knownSessionIds);
  const kept = [...current].filter((id) => known.has(id));
  return kept.length === current.size ? current : new Set(kept);
}
