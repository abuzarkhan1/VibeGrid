// FILE: projectActions.ts
// Purpose: Saved runnable scripts per project — name, shell command, and an
//          icon. Stored locally per project path; the environment panel lists,
//          edits, and runs them in a dock terminal.
// Layer: Environment panel (pure model)

export const PROJECT_ACTION_ICONS = [
  "play",
  "test",
  "lint",
  "configure",
  "build",
  "debug",
] as const;

export type ProjectActionIcon = (typeof PROJECT_ACTION_ICONS)[number];

export type ProjectAction = {
  id: string;
  name: string;
  command: string;
  icon: ProjectActionIcon;
};

export const PROJECT_ACTION_MAX_COUNT = 20;
export const PROJECT_ACTION_NAME_MAX_LENGTH = 100;
export const PROJECT_ACTION_COMMAND_MAX_LENGTH = 2_000;

const STORAGE_KEY = "vibegrid.projectActions.v1";
const CHANGE_EVENT = "vibegrid:project-actions-changed";

function isProjectActionIcon(value: unknown): value is ProjectActionIcon {
  return (
    typeof value === "string" &&
    (PROJECT_ACTION_ICONS as readonly string[]).includes(value)
  );
}

function isProjectAction(value: unknown): value is ProjectAction {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const action = value as Record<string, unknown>;
  return (
    typeof action.id === "string" &&
    action.id.length > 0 &&
    typeof action.name === "string" &&
    action.name.length > 0 &&
    typeof action.command === "string" &&
    action.command.length > 0 &&
    isProjectActionIcon(action.icon)
  );
}

function readStore(): Record<string, ProjectAction[]> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const store: Record<string, ProjectAction[]> = {};
    for (const [cwd, actions] of Object.entries(
      parsed as Record<string, unknown>,
    )) {
      if (!Array.isArray(actions)) continue;
      const valid = actions.filter(isProjectAction).slice(0, PROJECT_ACTION_MAX_COUNT);
      if (valid.length > 0) store[cwd] = valid;
    }
    return store;
  } catch {
    return {};
  }
}

function writeStore(store: Record<string, ProjectAction[]>): void {
  try {
    if (Object.keys(store).length === 0) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    /* storage unavailable */
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

let cachedSnapshot: Record<string, ProjectAction[]> | null = null;
const EMPTY_ACTIONS: readonly ProjectAction[] = [];

// Writes from another window (or a test seeding localStorage) invalidate the
// snapshot through the shared change event.
if (typeof window !== "undefined") {
  window.addEventListener(CHANGE_EVENT, () => {
    cachedSnapshot = null;
  });
}

function getSnapshot(): Record<string, ProjectAction[]> {
  if (!cachedSnapshot) cachedSnapshot = readStore();
  return cachedSnapshot;
}

/** Local-project guard: scripts run in a local dock terminal only. */
export function canRunProjectActions(cwd: string | undefined | null): boolean {
  if (!cwd) return false;
  // POSIX absolute, Windows drive-letter (C:\repo), or Windows backslash
  // roots — but never a UNC network path (\\server/share).
  return /^[A-Za-z]:[/\\]/.test(cwd) || (/^[/\\]/.test(cwd) && !cwd.startsWith("\\\\"));
}

/** Actions saved for one project, in saved order. Stable snapshot per store. */
export function loadProjectActions(cwd: string): readonly ProjectAction[] {
  return getSnapshot()[cwd] ?? EMPTY_ACTIONS;
}

/** Cache hook for `useSyncExternalStore`. */
export function subscribeProjectActions(onChange: () => void): () => void {
  return subscribe(() => {
    cachedSnapshot = null;
    onChange();
  });
}

export function projectActionsServerSnapshot(): Record<string, ProjectAction[]> {
  return {};
}

export function saveProjectActions(
  cwd: string,
  actions: readonly ProjectAction[],
): void {
  const store = { ...getSnapshot() };
  if (actions.length === 0) delete store[cwd];
  else store[cwd] = actions.slice(0, PROJECT_ACTION_MAX_COUNT);
  cachedSnapshot = store;
  writeStore(store);
}

function normalizeCommand(command: string): string {
  return command.trim().replace(/\s+/g, " ");
}

export function normalizeProjectActionName(name: string): string {
  return name.trim().replace(/\s+/g, " ").slice(0, PROJECT_ACTION_NAME_MAX_LENGTH);
}

/**
 * Validate one action for save. Returns an error reason, or null when valid.
 * The command is trimmed/collapsed but otherwise verbatim — it runs in a
 * terminal exactly as typed.
 */
export function validateProjectAction(
  action: Pick<ProjectAction, "name" | "command" | "icon">,
): "name" | "command" | "icon" | "count" | null {
  if (!isProjectActionIcon(action.icon)) return "icon";
  if (!normalizeProjectActionName(action.name)) return "name";
  if (!normalizeCommand(action.command)) return "command";
  return null;
}

/** Whether one more action still fits under the per-project cap. */
export function projectActionCapReached(cwd: string): boolean {
  return loadProjectActions(cwd).length >= PROJECT_ACTION_MAX_COUNT;
}

/** Create-or-update by id; enforces the count cap. Throws nothing. */
export function upsertProjectAction(
  cwd: string,
  action: ProjectAction,
): ProjectAction[] {
  const actions = loadProjectActions(cwd);
  const index = actions.findIndex((row) => row.id === action.id);
  const next =
    index === -1
      ? [...actions, action].slice(0, PROJECT_ACTION_MAX_COUNT)
      : actions.map((row) => (row.id === action.id ? action : row));
  saveProjectActions(cwd, next);
  return next;
}

export function deleteProjectAction(cwd: string, id: string): ProjectAction[] {
  const next = loadProjectActions(cwd).filter((row) => row.id !== id);
  saveProjectActions(cwd, next);
  return next;
}

/** Terminal input for a run: the command followed by a carriage return. */
export function projectActionTerminalInput(command: string): string {
  return `${command}\r`;
}
