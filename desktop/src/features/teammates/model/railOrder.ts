import type { TeammateProfile } from "./types";

const PIN_ORDER_KEY = "vibegrid:crew-pin-order";

export function loadPinnedOrder(): string[] {
  try {
    const raw = localStorage.getItem(PIN_ORDER_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

export function savePinnedOrder(ids: readonly string[]): void {
  try {
    localStorage.setItem(PIN_ORDER_KEY, JSON.stringify([...ids]));
  } catch {
  }
}

export function sortByPinnedOrder<T extends { readonly profile: TeammateProfile }>(
  entries: readonly T[],
  order: readonly string[],
): T[] {
  if (order.length === 0) return [...entries];
  const rank = new Map(order.map((id, idx) => [id, idx]));
  return [...entries].sort((a, b) => {
    // Always keep main Lead first unless explicitly placed.
    const ra = rank.get(a.profile.id);
    const rb = rank.get(b.profile.id);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    if (a.profile.kind === "main" && b.profile.kind !== "main") return -1;
    if (b.profile.kind === "main" && a.profile.kind !== "main") return 1;
    return 0;
  });
}

export function reorderPinnedIds(
  ids: readonly string[],
  fromId: string,
  toId: string,
): string[] {
  if (fromId === toId) return [...ids];
  const next = [...ids];
  const fromIdx = next.indexOf(fromId);
  const toIdx = next.indexOf(toId);
  if (fromIdx < 0 || toIdx < 0) return next;
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved!);
  return next;
}

export function filterRailByQuery<
  T extends { readonly profile: TeammateProfile; readonly preview?: string | undefined },
>(entries: readonly T[], query: string): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...entries];
  return entries.filter((entry) => {
    const haystack = `${entry.profile.name} ${entry.profile.role} ${entry.preview ?? ""}`.toLowerCase();
    return haystack.includes(needle);
  });
}
