import type { TeammateListEntry } from "./unread.logic";

export type CrewShortcutAction =
  | "crew.openHq"
  | "crew.openWarRoom"
  | "crew.nextTeammate"
  | "crew.prevTeammate"
  | "crew.nextAttention"
  | "crew.toggleInfo"
  | "crew.openPlaybooks";

export type CrewShortcutSpec = {
  readonly action: CrewShortcutAction;
  readonly label: string;
  readonly defaultBinding: string;
};

export const CREW_SHORTCUT_SPECS: readonly CrewShortcutSpec[] = [
  { action: "crew.openHq", label: "Open Crew Mission Control (HQ)", defaultBinding: "Mod+Shift+H" },
  { action: "crew.openWarRoom", label: "Open #crew War Room", defaultBinding: "Mod+Shift+W" },
  { action: "crew.nextTeammate", label: "Next teammate", defaultBinding: "Alt+ArrowDown" },
  { action: "crew.prevTeammate", label: "Previous teammate", defaultBinding: "Alt+ArrowUp" },
  { action: "crew.nextAttention", label: "Jump to next waiting / unread teammate", defaultBinding: "Alt+U" },
  { action: "crew.toggleInfo", label: "Toggle teammate details drawer", defaultBinding: "Mod+I" },
  { action: "crew.openPlaybooks", label: "Open Crew Playbooks", defaultBinding: "Mod+Alt+P" },
];

const STORAGE_KEY = "vibegrid:crew-shortcuts";
let cachedShortcuts: Record<CrewShortcutAction, string> | null = null;

export function loadCrewShortcuts(): Record<CrewShortcutAction, string> {
  if (cachedShortcuts) return { ...cachedShortcuts };
  const defaults = Object.fromEntries(
    CREW_SHORTCUT_SPECS.map((s) => [s.action, s.defaultBinding]),
  ) as Record<CrewShortcutAction, string>;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      cachedShortcuts = defaults;
      return { ...defaults };
    }
    const parsed = JSON.parse(raw) as Partial<Record<CrewShortcutAction, string>>;
    cachedShortcuts = { ...defaults, ...parsed };
    return { ...cachedShortcuts };
  } catch {
    return defaults;
  }
}

export function saveCrewShortcut(action: CrewShortcutAction, binding: string | null): void {
  const current = loadCrewShortcuts();
  const spec = CREW_SHORTCUT_SPECS.find((s) => s.action === action);
  if (!spec) return;
  current[action] = binding?.trim() ? binding.trim() : spec.defaultBinding;
  cachedShortcuts = { ...current };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
    window.dispatchEvent(new CustomEvent("vibegrid:crew-shortcuts-changed"));
  } catch {
  }
}

export function formatKeyEventToBinding(event: KeyboardEvent): string {
  const parts: string[] = [];
  if (event.metaKey || event.ctrlKey) parts.push("Mod");
  if (event.shiftKey) parts.push("Shift");
  if (event.altKey) parts.push("Alt");
  const key = event.key.length === 1 ? event.key.toUpperCase() : event.key;
  if (key !== "Meta" && key !== "Control" && key !== "Shift" && key !== "Alt") {
    parts.push(key);
  }
  return parts.join("+");
}

export function matchCrewShortcut(
  event: KeyboardEvent,
  bindings: Record<CrewShortcutAction, string> = loadCrewShortcuts(),
): CrewShortcutAction | null {
  const target = event.target instanceof HTMLElement ? event.target : null;
  const inTextField = Boolean(
    target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable),
  );
  const combo = formatKeyEventToBinding(event);
  for (const spec of CREW_SHORTCUT_SPECS) {
    if (bindings[spec.action] === combo) {
      if (inTextField && !combo.startsWith("Mod+Shift+")) {
        return null;
      }
      return spec.action;
    }
  }
  return null;
}

export function findNextAttentionTeammate(
  entries: readonly TeammateListEntry[],
  currentId?: string | null,
): TeammateListEntry | null {
  const waiting = entries.filter((e) => e.status === "waiting" && e.profile.id !== currentId);
  if (waiting.length > 0) return waiting[0]!;
  const unread = entries.filter((e) => e.unread && e.profile.id !== currentId);
  if (unread.length > 0) return unread[0]!;
  return null;
}
