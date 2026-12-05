import { projectKey, projectName } from "../../../shared/lib/paths";
import {
  loadTabGroupColors,
  loadTabGroupCustomColors,
  loadTabGroupLabels,
  resolveTabGroupColor,
  resolveTabGroupLabel,
  TAB_GROUP_COLORS,
} from "../../workspace/model/tabGroups";
import {
  hasPendingApproval,
  type Block,
  type Session,
} from "../../sessions/model/session";
import { removeVibeBackground } from "./vibeBackground";

/** The project palette's colors, plus indigo for a Vibe's ninth preset. */
export const VIBE_COLORS = [
  ...TAB_GROUP_COLORS.slice(1),
  "hsl(245 75% 65%)",
] as const;

/** The colors' names, which seed a Mono's default name. */
const MONO_COLOR_NAMES = [
  "Blue",
  "Coral",
  "Yellow",
  "Green",
  "Pink",
  "Purple",
  "Teal",
  "Orange",
  "Indigo",
] as const;

/**
 * A Mono is a long-lived agent of its own: a name and a color, one
 * conversation, and the projects it works on. It is not tied to any one of
 * them; it lives on the rail beside the projects and can be given more.
 */
export type Vibe = {
  id: string;
  /** Its conversation; absent until it is first opened. */
  sessionId?: string;
  /** Replaces the default name the color seeds. */
  name?: string;
  color: string;
  /** Project folders it works on, in the order they were added. */
  projects: string[];
  /** New sessions stay out of the project sidebar unless turned on. */
  showStartedSessionsInSidebar?: boolean;
  /** Files the sessions it starts into a sidebar folder named after it. */
  useSidebarFolders?: boolean;
  /** Superseded by SOUL.md; only read once, to seed it. */
  instructions?: string;
  /**
   * From when each project had its own Mono: the project whose agent folder
   * it inherits. The folder moves under its id the first time it is read.
   */
  legacyProject?: string;
};

const ROSTER_KEY = "vibegrid:vibe-roster";
const LEGACY_ROSTER_KEY = "vibegrid:mono-roster";
const MONOS_CHANGED = "vibegrid:monos-changed";
export const HANDED_KEY = "vibegrid:mono-handed";

/** Storage from when each project had one Mono, keyed by project. */
const LEGACY_AGENTS_KEY = "vibegrid:monos";
const LEGACY_PROFILES_KEY = "vibegrid:mono-profiles";
/** And from before Monos had their name. */
const LEGACY_KEYS: [string, string][] = [
  ["vibegrid:project-agents", LEGACY_AGENTS_KEY],
  ["vibegrid:project-agent-profiles", LEGACY_PROFILES_KEY],
  ["vibegrid:project-agent-handed", HANDED_KEY],
];

function readJson(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : undefined;
  } catch {
    return undefined;
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

let migrated = false;

/**
 * Turns each project's Mono into one of its own that works on that project,
 * keeping its conversation, name and look. One never claimed is dropped.
 */
export function migrateLegacyVibeStorage(): void {
  if (migrated) return;
  migrated = true;
  try {
    for (const [legacy, key] of LEGACY_KEYS) {
      const value = localStorage.getItem(legacy);
      if (value == null) continue;
      if (localStorage.getItem(key) == null) localStorage.setItem(key, value);
      localStorage.removeItem?.(legacy);
    }
    if (localStorage.getItem(ROSTER_KEY) != null) return;
    const previousRoster = localStorage.getItem(LEGACY_ROSTER_KEY);
    if (previousRoster != null) {
      localStorage.setItem(ROSTER_KEY, previousRoster);
      return;
    }
    const agents = record(readJson(LEGACY_AGENTS_KEY));
    const profiles = record(readJson(LEGACY_PROFILES_KEY));
    const colors = loadTabGroupColors();
    const customColors = loadTabGroupCustomColors();
    const roster: Vibe[] = [];
    for (const project of new Set([
      ...Object.keys(agents),
      ...Object.keys(profiles),
    ])) {
      const sessionId = agents[project];
      const profile = record(profiles[project]);
      if (typeof sessionId !== "string" && profile.claim !== "claimed")
        continue;
      const seed = projectName(project);
      roster.push({
        id: newMonoId(),
        ...(typeof sessionId === "string" ? { sessionId } : {}),
        ...(typeof profile.name === "string" && profile.name.trim()
          ? { name: profile.name }
          : {}),
        color: resolveTabGroupColor(project, colors, customColors, seed),
        projects: [project],
        ...(typeof profile.instructions === "string" &&
        profile.instructions.trim()
          ? { instructions: profile.instructions }
          : {}),
        legacyProject: project,
      });
    }
    localStorage.setItem(ROSTER_KEY, JSON.stringify(roster));
    localStorage.removeItem?.(LEGACY_AGENTS_KEY);
    localStorage.removeItem?.(LEGACY_PROFILES_KEY);
  } catch {
    // Retry on the next access if storage becomes available again.
    migrated = false;
  }
}

function newMonoId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function parseMono(value: unknown): Vibe | undefined {
  const entry = record(value);
  if (typeof entry.id !== "string" || !/^[A-Za-z0-9-]+$/.test(entry.id))
    return undefined;
  const text = (key: string) =>
    typeof entry[key] === "string" ? (entry[key] as string) : undefined;
  const sessionId = text("sessionId");
  const name = text("name");
  const instructions = text("instructions");
  const legacyProject = text("legacyProject");
  return {
    id: entry.id,
    ...(sessionId ? { sessionId } : {}),
    ...(name ? { name } : {}),
    color: text("color") ?? TAB_GROUP_COLORS[1],
    projects: Array.isArray(entry.projects)
      ? entry.projects.filter(
          (path): path is string => typeof path === "string" && !!path,
        )
      : [],
    ...(typeof entry.showStartedSessionsInSidebar === "boolean"
      ? { showStartedSessionsInSidebar: entry.showStartedSessionsInSidebar }
      : {}),
    ...(entry.useSidebarFolders === true ? { useSidebarFolders: true } : {}),
    ...(instructions ? { instructions } : {}),
    ...(legacyProject ? { legacyProject } : {}),
  };
}

/** Every Mono, in the order the rail shows them. */
export function listVibes(): Vibe[] {
  migrateLegacyVibeStorage();
  const parsed = readJson(ROSTER_KEY) ?? readJson(LEGACY_ROSTER_KEY);
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((entry) => parseMono(entry) ?? []);
}

function saveRoster(roster: readonly Vibe[]): void {
  try {
    localStorage.setItem(ROSTER_KEY, JSON.stringify(roster));
  } catch {
    return;
  }
  window.dispatchEvent(new CustomEvent(MONOS_CHANGED));
}

export function findVibe(id: string): Vibe | undefined {
  return listVibes().find((mono) => mono.id === id);
}

/** The Mono whose conversation this is. */
export function vibeForSession(sessionId: string): Vibe | undefined {
  return listVibes().find((mono) => mono.sessionId === sessionId);
}

export function isVibeSession(sessionId: string): boolean {
  return !!vibeForSession(sessionId);
}

/** The color the next Mono gets: one the others are not using yet, if any. */
export function nextVibeLook(
  roster: readonly Pick<Vibe, "color">[] = listVibes(),
): { color: string } {
  const colors = new Set(roster.map((mono) => mono.color));
  const palette = VIBE_COLORS;
  return {
    color:
      palette.find((color) => !colors.has(color)) ??
      palette[roster.length % palette.length],
  };
}

/** A new Mono with the next look, starting with the projects given, if any. */
export function createVibe(projects: readonly string[] = []): Vibe {
  const roster = listVibes();
  const mono: Vibe = {
    id: newMonoId(),
    ...nextVibeLook(roster),
    projects: uniqueProjects(projects),
  };
  saveRoster([...roster, mono]);
  return mono;
}

const OPEN_MONO_KEY = "vibegrid:open-mono";

/** The Mono whose conversation was open, so the next launch reopens it. */
export function loadOpenVibe(): string | undefined {
  try {
    return localStorage.getItem(OPEN_MONO_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

export function saveOpenVibe(monoId: string | undefined): void {
  try {
    if (monoId) localStorage.setItem(OPEN_MONO_KEY, monoId);
    else localStorage.removeItem(OPEN_MONO_KEY);
  } catch {
    // The next launch opens the workspace instead; harmless.
  }
}

function uniqueProjects(paths: readonly string[]): string[] {
  const seen = new Set<string>();
  return paths.filter((path) => {
    const key = projectKey(path);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function updateVibe(
  id: string,
  change: (mono: Vibe) => Vibe,
): Vibe | undefined {
  const roster = listVibes();
  const index = roster.findIndex((mono) => mono.id === id);
  if (index < 0) return undefined;
  const next = change(roster[index]);
  if (!next.name?.trim()) delete next.name;
  if (!next.instructions?.trim()) delete next.instructions;
  next.projects = uniqueProjects(next.projects);
  roster[index] = next;
  saveRoster(roster);
  return next;
}

/** Forgets the Mono and its background. Its folder of files stays on disk. */
export function removeVibe(id: string): void {
  removeVibeBackground(id);
  saveRoster(listVibes().filter((mono) => mono.id !== id));
}

/**
 * Puts the given Monos in this order. Given only some, as a project's list
 * is, they swap among their own places and the rest stay where they are.
 */
export function reorderVibes(ids: readonly string[]): void {
  const roster = listVibes();
  const byId = new Map(roster.map((mono) => [mono.id, mono]));
  const ordered = ids.flatMap((id) => byId.get(id) ?? []);
  const moved = new Set(ordered.map((mono) => mono.id));
  let next = 0;
  saveRoster(
    roster.map((mono) => (moved.has(mono.id) ? ordered[next++]! : mono)),
  );
}

export function saveVibeSessionId(monoId: string, sessionId: string): void {
  updateVibe(monoId, (mono) => ({ ...mono, sessionId }));
}

export function saveVibeName(monoId: string, name: string): void {
  updateVibe(monoId, (mono) => ({ ...mono, name }));
}

export function addVibeProject(monoId: string, path: string): void {
  updateVibe(monoId, (mono) => ({
    ...mono,
    projects: [...mono.projects, path],
  }));
}

export function removeVibeProject(monoId: string, path: string): void {
  const key = projectKey(path);
  updateVibe(monoId, (mono) => ({
    ...mono,
    projects: mono.projects.filter((project) => projectKey(project) !== key),
  }));
}

/** Whether the Mono has been given this project. */
export function vibeWorksOn(mono: Pick<Vibe, "projects">, path: string) {
  const key = projectKey(path);
  return mono.projects.some((project) => projectKey(project) === key);
}

export function subscribeVibes(onChange: () => void): () => void {
  window.addEventListener(MONOS_CHANGED, onChange);
  return () => window.removeEventListener(MONOS_CHANGED, onChange);
}

/**
 * Snapshot for `useSyncExternalStore`; stable while storage is unchanged.
 * Project labels are part of it, since a Mono's look names its projects.
 */
export function vibesSnapshot(): string {
  migrateLegacyVibeStorage();
  try {
    return `${localStorage.getItem(ROSTER_KEY) ?? ""}|${JSON.stringify(
      loadTabGroupLabels(),
    )}`;
  } catch {
    return "";
  }
}

/** The name a Mono goes by until the user names it: "VibeBlue", "VibeCoral". */
export function defaultVibeName(color: string): string {
  const index = VIBE_COLORS.indexOf(color as (typeof VIBE_COLORS)[number]);
  return `Vibe${MONO_COLOR_NAMES[index] ?? "Vibe"}`;
}

/** One project a Mono works on, as the rail labels it. */
export type VibeProject = { path: string; name: string };

export type VibeLook = {
  /** The user's name for it, or its default: "VibeBlue", "VibeCoral". */
  name: string;
  color: string;
  projects: VibeProject[];
};

/** How a Mono looks, and the projects it works on by their rail labels. */
export function vibeLook(mono: Vibe): VibeLook {
  const labels = loadTabGroupLabels();
  return {
    name: mono.name?.trim() || defaultVibeName(mono.color),
    color: mono.color,
    projects: mono.projects.map((path) => ({
      path,
      name: resolveTabGroupLabel(projectKey(path), labels, projectName(path)),
    })),
  };
}

/** Its projects as a phrase: "app", "app and site", "app, site and api". */
export function vibeProjectsPhrase(projects: readonly VibeProject[]): string {
  const names = projects.map((project) => project.name);
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Plain one-line take on a step's title, for the Mono's status. */
function plainLine(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:#{1,6}|>)\s*/gm, "")
    .replace(/[`*_]/g, "")
    .replace(/^\s*[-\d.]+\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** What the agent is doing right now, as the Monos roster shows it. */
export type VibeStatus = "working" | "needs-you" | "idle";

export type VibeState = {
  status: VibeStatus;
  /** Short present-tense note while working or waiting. */
  activity?: string;
};

export const VIBE_STATUS_LABEL: Record<VibeStatus, string> = {
  working: "Working",
  "needs-you": "Needs you",
  idle: "Idle",
};

/** The agent's state, with the step it is on or the call it is waiting for. */
export function vibeState(
  session: Pick<
    Session,
    "blocks" | "busy" | "pendingQuestion" | "worktreeRemoved" | "usageLimit"
  >,
): VibeState {
  const { blocks, pendingQuestion: question } = session;
  if (!session.worktreeRemoved && question) {
    return {
      status: "needs-you",
      activity: question.title?.trim() || question.questions[0]?.prompt.trim(),
    };
  }
  if (!session.worktreeRemoved && hasPendingApproval(blocks)) {
    const approval = latest(
      blocks,
      (block) => !!block.approval && !block.approval.decided,
    );
    return {
      status: "needs-you",
      activity: approval?.tool?.title
        ? `Approve ${plainLine(approval.tool.title)}`
        : "Waiting for approval",
    };
  }
  if (!session.worktreeRemoved && session.usageLimit) {
    return { status: "needs-you", activity: "Usage limit reached" };
  }
  if (!session.busy) return { status: "idle" };
  const last = blocks[blocks.length - 1];
  if (last?.role === "assistant" && !last.tool && last.streaming) {
    return { status: "working", activity: "Writing a reply" };
  }
  // Only a step from the current turn says what it is doing now.
  for (let i = blocks.length - 1; i >= 0; i--) {
    const block = blocks[i];
    if (block.role === "user") break;
    if (block.tool?.title) {
      return { status: "working", activity: plainLine(block.tool.title) };
    }
  }
  return { status: "working", activity: "Thinking" };
}

function latest(
  blocks: readonly Block[],
  match: (block: Block) => boolean,
): Block | undefined {
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (match(blocks[i])) return blocks[i];
  }
  return undefined;
}
