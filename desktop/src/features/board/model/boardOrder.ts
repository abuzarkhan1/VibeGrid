import type { BoardColumnKey } from "./board";

export type ColumnOrder = Partial<Record<BoardColumnKey, string[]>>;
type OrderStore = Record<string, ColumnOrder>;
type OrderStorage = Pick<Storage, "getItem" | "setItem">;

const ORDER_KEY = "vibegrid.boardOrder";

export function moveWithinColumn(
  ids: string[],
  id: string,
  toIndex: number,
): string[] {
  const from = ids.indexOf(id);
  if (from === -1) return ids;
  const next = ids.slice();
  next.splice(from, 1);
  const clamped = Math.max(0, Math.min(toIndex, next.length));
  next.splice(clamped, 0, id);
  return next;
}

function byActivity(
  a: { id: string; lastActivityAt: number | null },
  b: { id: string; lastActivityAt: number | null },
): number {
  const activityA = a.lastActivityAt ?? Number.NEGATIVE_INFINITY;
  const activityB = b.lastActivityAt ?? Number.NEGATIVE_INFINITY;
  if (activityA !== activityB) return activityB - activityA;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function applyCardOrder<T extends { id: string; lastActivityAt: number | null }>(
  cards: T[],
  order: string[] | undefined,
): T[] {
  if (!order || order.length === 0) return [...cards].sort(byActivity);
  const position = new Map(order.map((id, index) => [id, index]));
  const known = cards.filter((card) => position.has(card.id));
  const rest = cards.filter((card) => !position.has(card.id));
  known.sort((a, b) => (position.get(a.id) ?? 0) - (position.get(b.id) ?? 0));
  rest.sort(byActivity);
  return [...known, ...rest];
}

function readStore(storage: OrderStorage): OrderStore {
  let raw: string | null = null;
  try {
    raw = storage.getItem(ORDER_KEY);
  } catch {
    return {};
  }
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const store: OrderStore = {};
    for (const [project, columns] of Object.entries(parsed as Record<string, unknown>)) {
      if (!columns || typeof columns !== "object" || Array.isArray(columns)) continue;
      const columnOrder: ColumnOrder = {};
      for (const [column, ids] of Object.entries(columns as Record<string, unknown>)) {
        if (!Array.isArray(ids)) continue;
        columnOrder[column as BoardColumnKey] = ids.filter(
          (value): value is string => typeof value === "string",
        );
      }
      store[project] = columnOrder;
    }
    return store;
  } catch {
    return {};
  }
}

export function loadColumnOrder(
  projectKey: string,
  column: BoardColumnKey,
  storage: OrderStorage = localStorage,
): string[] {
  return readStore(storage)[projectKey]?.[column] ?? [];
}

export function saveColumnOrder(
  projectKey: string,
  column: BoardColumnKey,
  ids: string[],
  storage: OrderStorage = localStorage,
): void {
  const store = readStore(storage);
  const project = store[projectKey] ?? {};
  project[column] = ids;
  store[projectKey] = project;
  try {
    storage.setItem(ORDER_KEY, JSON.stringify(store));
  } catch {
    /* storage unavailable */
  }
}