export type EnvironmentSectionId =
  | "actions"
  | "servers"
  | "sidechats"
  | "subagents"
  | "backgroundTasks"
  | "usage"
  | "repository"
  | "pr"
  | "outputs"
  | "editor"
  | "recap"
  | "pinned"
  | "instructions"
  | "notes";

export type EnvironmentSection = {
  id: EnvironmentSectionId;
  label: string;
};

export const environmentSections: readonly EnvironmentSection[] = [
  { id: "actions", label: "Actions" },
  { id: "servers", label: "Local Servers" },
  { id: "sidechats", label: "Side chats" },
  { id: "subagents", label: "Subagents" },
  { id: "backgroundTasks", label: "Background tasks" },
  { id: "usage", label: "Usage" },
  { id: "repository", label: "Repository" },
  { id: "pr", label: "Pull request" },
  { id: "outputs", label: "Outputs" },
  { id: "editor", label: "Editor" },
  { id: "recap", label: "Recap" },
  { id: "pinned", label: "Pinned" },
  { id: "instructions", label: "Project instructions" },
  { id: "notes", label: "Notepad" },
];

export type EnvironmentSectionVisibility = Record<EnvironmentSectionId, boolean>;

const VISIBILITY_KEY = "vibegrid.environmentSectionVisibility";

const OFF_BY_DEFAULT: ReadonlySet<EnvironmentSectionId> = new Set([
  "instructions",
  "notes",
]);

export function defaultEnvironmentSectionVisibility(): EnvironmentSectionVisibility {
  return Object.fromEntries(
    environmentSections.map((section) => [
      section.id,
      !OFF_BY_DEFAULT.has(section.id),
    ]),
  ) as EnvironmentSectionVisibility;
}

function isSectionId(value: string): value is EnvironmentSectionId {
  return environmentSections.some((section) => section.id === value);
}

export function loadEnvironmentSectionVisibility(): EnvironmentSectionVisibility {
  const visibility = defaultEnvironmentSectionVisibility();
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(VISIBILITY_KEY);
  } catch {
    return visibility;
  }
  if (!raw) return visibility;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return visibility;
    }
    for (const [id, value] of Object.entries(parsed)) {
      if (!isSectionId(id) || typeof value !== "boolean") continue;
      visibility[id] = value;
    }
  } catch {
    return visibility;
  }
  return visibility;
}

export function saveEnvironmentSectionVisibility(
  value: EnvironmentSectionVisibility,
): void {
  try {
    localStorage.setItem(VISIBILITY_KEY, JSON.stringify(value));
  } catch {
  }
}

export function setEnvironmentSectionVisible(
  id: EnvironmentSectionId,
  visible: boolean,
): EnvironmentSectionVisibility {
  const next = { ...loadEnvironmentSectionVisibility(), [id]: visible };
  saveEnvironmentSectionVisibility(next);
  return next;
}

export function visibleEnvironmentSections(
  visibility: EnvironmentSectionVisibility = loadEnvironmentSectionVisibility(),
): EnvironmentSection[] {
  return environmentSections.filter((section) => visibility[section.id]);
}

export const OPEN_DOCK_TAB_EVENT = "vibegrid:opendocktab";

export function requestOpenDockTab(tab: string, toggle = false): void {
  window.dispatchEvent(new CustomEvent(OPEN_DOCK_TAB_EVENT, { detail: toggle ? { tab, toggle } : { tab } }));
}
