export function nextUnseenFinishedSessions({
  previousBusyIds,
  busyIds,
  previousUnseenIds,
  focusedSessionId,
  untrackedIds,
}: {
  previousBusyIds: ReadonlySet<string>;
  busyIds: ReadonlySet<string>;
  previousUnseenIds: ReadonlySet<string>;
  focusedSessionId?: string;
  untrackedIds?: ReadonlySet<string>;
}): Set<string> {
  const next = new Set(previousUnseenIds);
  for (const id of previousBusyIds) {
    if (!busyIds.has(id) && id !== focusedSessionId) next.add(id);
  }
  for (const id of busyIds) next.delete(id);
  if (focusedSessionId) next.delete(focusedSessionId);
  if (untrackedIds) for (const id of untrackedIds) next.delete(id);
  return next;
}

export function nextUnseenReplyCounts({
  previousBusyIds,
  busyIds,
  previousCounts,
  focusedSessionId,
  trackedIds,
}: {
  previousBusyIds: ReadonlySet<string>;
  busyIds: ReadonlySet<string>;
  previousCounts: ReadonlyMap<string, number>;
  focusedSessionId?: string;
  trackedIds: ReadonlySet<string>;
}): Map<string, number> {
  const next = new Map(previousCounts);
  for (const id of previousBusyIds) {
    if (!busyIds.has(id) && id !== focusedSessionId && trackedIds.has(id))
      next.set(id, (next.get(id) ?? 0) + 1);
  }
  if (focusedSessionId) next.delete(focusedSessionId);
  for (const id of next.keys()) if (!trackedIds.has(id)) next.delete(id);
  return next;
}
