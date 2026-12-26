import type { TeammateListEntry } from "./unread.logic";

export type RailFilter = "all" | "waiting" | "working" | "unread";
export type RailSort = "recent" | "manual" | "name";

export type CrewSidebarSection = {
  readonly id: string;
  readonly name: string;
  readonly collapsed: boolean;
  readonly teammateIds: string[];
};

const SECTIONS_KEY = "vibegrid:crew-rail-sections";
const PREFS_KEY = "vibegrid:crew-rail-prefs";
const MANUAL_ORDER_KEY = "vibegrid:crew-rail-manual-order";

export function loadManualRailOrder(): string[] {
  try {
    const raw = localStorage.getItem(MANUAL_ORDER_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

export function saveManualRailOrder(order: readonly string[]): void {
  try {
    localStorage.setItem(MANUAL_ORDER_KEY, JSON.stringify(order));
  } catch {
  }
}

export function moveManualRailId(
  currentIds: readonly string[],
  id: string,
  direction: -1 | 1,
): string[] {
  const list = [...currentIds];
  const idx = list.indexOf(id);
  if (idx === -1) return list;
  const target = idx + direction;
  if (target < 0 || target >= list.length) return list;
  const [item] = list.splice(idx, 1);
  list.splice(target, 0, item!);
  return list;
}

export function loadSidebarSections(): CrewSidebarSection[] {
  try {
    const raw = localStorage.getItem(SECTIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CrewSidebarSection[]) : [];
  } catch {
    return [];
  }
}

export function saveSidebarSections(sections: readonly CrewSidebarSection[]): void {
  try {
    localStorage.setItem(SECTIONS_KEY, JSON.stringify(sections));
  } catch {
  }
}

export function loadRailPrefs(): { filter: RailFilter; sort: RailSort } {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { filter: "all", sort: "recent" };
    const parsed = JSON.parse(raw) as { filter?: RailFilter; sort?: RailSort };
    return {
      filter:
        parsed.filter === "waiting" || parsed.filter === "working" || parsed.filter === "unread"
          ? parsed.filter
          : "all",
      sort: parsed.sort === "name" || parsed.sort === "manual" ? parsed.sort : "recent",
    };
  } catch {
    return { filter: "all", sort: "recent" };
  }
}

export function saveRailPrefs(prefs: { filter: RailFilter; sort: RailSort }): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
  }
}

function sortEntries(
  entries: readonly TeammateListEntry[],
  sort: RailSort,
  manualOrder: readonly string[] = [],
): TeammateListEntry[] {
  const list = [...entries];
  if (sort === "name") {
    return list.sort((a, b) => a.profile.name.localeCompare(b.profile.name));
  }
  if (sort === "recent") {
    return list.sort((a, b) => (b.activityAt ?? 0) - (a.activityAt ?? 0));
  }
  if (manualOrder.length > 0) {
    const index = new Map(manualOrder.map((id, idx) => [id, idx]));
    return list.sort((a, b) => {
      const ia = index.get(a.profile.id) ?? Number.MAX_SAFE_INTEGER;
      const ib = index.get(b.profile.id) ?? Number.MAX_SAFE_INTEGER;
      if (ia !== ib) return ia - ib;
      return a.profile.name.localeCompare(b.profile.name);
    });
  }
  return list;
}

export function partitionRailEntries(
  entries: readonly TeammateListEntry[],
  opts: {
    readonly filter: RailFilter;
    readonly sort: RailSort;
    readonly sections: readonly CrewSidebarSection[];
    readonly hiddenIds: ReadonlySet<string>;
    readonly manualOrder?: readonly string[];
  },
): {
  readonly waiting: TeammateListEntry[];
  readonly sections: Array<{ readonly section: CrewSidebarSection; readonly items: TeammateListEntry[] }>;
  readonly ungrouped: TeammateListEntry[];
  readonly hidden: TeammateListEntry[];
} {
  const hidden: TeammateListEntry[] = [];
  const visible: TeammateListEntry[] = [];
  for (const e of entries) {
    if (opts.hiddenIds.has(e.profile.id) && e.profile.kind !== "main") {
      hidden.push(e);
      continue;
    }
    if (opts.filter === "waiting" && e.status !== "waiting") continue;
    if (opts.filter === "working" && e.status !== "working") continue;
    if (opts.filter === "unread" && !e.unread) continue;
    visible.push(e);
  }

  const waiting: TeammateListEntry[] = [];
  const nonWaiting: TeammateListEntry[] = [];
  for (const e of visible) {
    if (e.status === "waiting") waiting.push(e);
    else nonWaiting.push(e);
  }

  const order = opts.manualOrder ?? [];
  const assigned = new Set<string>();
  const sectionsOut = opts.sections.map((section) => {
    const memberSet = new Set(section.teammateIds);
    const items = sortEntries(
      nonWaiting.filter((e) => {
        if (!memberSet.has(e.profile.id)) return false;
        assigned.add(e.profile.id);
        return true;
      }),
      opts.sort,
      order,
    );
    return { section, items };
  });

  const ungrouped = sortEntries(
    nonWaiting.filter((e) => !assigned.has(e.profile.id)),
    opts.sort,
    order,
  );

  return {
    waiting: sortEntries(waiting, opts.sort, order),
    sections: sectionsOut,
    ungrouped,
    hidden: sortEntries(hidden, "name"),
  };
}
