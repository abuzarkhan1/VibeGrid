const TOOLS_KEY = "vibegrid.railTools";
const VIEW_KEY = "vibegrid.railView";

export const RAIL_TOOL_IDS = [
  "hubs",
  "inbox",
  "tasks",
  "board",
  "automations",
  "canvas",
  "agents",
  "plugins",
  "usage",
] as const;

export type RailToolId = (typeof RAIL_TOOL_IDS)[number];
export type RailView = "projects" | "recent";

export const DEFAULT_RAIL_TOOLS: readonly RailToolId[] = [
  "hubs",
  "inbox",
  "tasks",
  "automations",
  "canvas",
];

export function loadRailTools(): RailToolId[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(TOOLS_KEY) ?? "null");
    if (Array.isArray(parsed)) {
      return RAIL_TOOL_IDS.filter((id) => parsed.includes(id));
    }
  } catch {
  }
  return [...DEFAULT_RAIL_TOOLS];
}

export function toggleRailTool(
  tools: readonly RailToolId[],
  id: RailToolId,
): RailToolId[] {
  const next = RAIL_TOOL_IDS.filter((tool) =>
    tool === id ? !tools.includes(tool) : tools.includes(tool),
  );
  try {
    localStorage.setItem(TOOLS_KEY, JSON.stringify(next));
  } catch {
  }
  return next;
}

export function loadRailView(): RailView {
  try {
    return localStorage.getItem(VIEW_KEY) === "recent" ? "recent" : "projects";
  } catch {
    return "projects";
  }
}

export function saveRailView(view: RailView): void {
  try {
    localStorage.setItem(VIEW_KEY, view);
  } catch {
  }
}
