import { useSyncExternalStore } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Vibe } from "../../vibes/model/vibe";
import { TEAMMATE_PRODUCT_NAME } from "./types";
import type {
  TeammateDelegation,
  TeammateProfile,
  TeammateSettings,
  TeammatesSnapshot,
  TeammateEventPayload,
  TeammateStatus,
} from "./types";

export type TeammatesStoreState = {
  loaded: boolean;
  loading: boolean;
  error: string | null;
  profiles: TeammateProfile[];
  settings: TeammateSettings;
  delegations: TeammateDelegation[];
  tasks: TeammatesSnapshot["tasks"];
  cards: TeammatesSnapshot["cards"];
  reactions: TeammatesSnapshot["reactions"];
  watches: TeammatesSnapshot["watches"];
  watchesPaused: boolean;
  legacyImported: boolean;
  fetchedAt: number;
  lastEventAt: number;
};

export const DEFAULT_TEAMMATE_SETTINGS: TeammateSettings = {
  recapMode: "request",
  controlWithoutAsking: true,
  mergeProofEnabled: false,
  maxParallelTasks: 8,
  floatingTrayEnabled: true,
};

export function createInitialTeammatesState(): TeammatesStoreState {
  return {
    loaded: false,
    loading: false,
    error: null,
    profiles: [],
    settings: { ...DEFAULT_TEAMMATE_SETTINGS },
    delegations: [],
    tasks: [],
    cards: [],
    reactions: [],
    watches: [],
    watchesPaused: false,
    legacyImported: false,
    fetchedAt: 0,
    lastEventAt: 0,
  };
}

export function applySnapshotToState(
  _state: TeammatesStoreState,
  snapshot: TeammatesSnapshot,
): TeammatesStoreState {
  return {
    ..._state,
    loaded: true,
    loading: false,
    error: null,
    profiles: snapshot.profiles,
    settings: snapshot.settings,
    delegations: snapshot.delegations,
    tasks: snapshot.tasks,
    cards: snapshot.cards,
    reactions: snapshot.reactions,
    watches: snapshot.watches,
    legacyImported: snapshot.legacyImported,
    fetchedAt: snapshot.fetchedAt,
  };
}

function upsertById<T>(list: readonly T[], item: T, key: (entry: T) => string): T[] {
  const id = key(item);
  const index = list.findIndex((entry) => key(entry) === id);
  if (index < 0) return [...list, item];
  const next = list.slice();
  next[index] = item;
  return next;
}

export function applyTeammateEvent(
  state: TeammatesStoreState,
  event: TeammateEventPayload,
): TeammatesStoreState {
  const at = event.at ?? Date.now();
  const base = { ...state, lastEventAt: Math.max(state.lastEventAt, at) };
  switch (event.kind) {
    case "profile-upserted":
      if (!event.profile) return base;
      return { ...base, profiles: upsertById(base.profiles, event.profile, (p) => p.id) };
    case "profile-removed":
      if (!event.id) return base;
      return {
        ...base,
        profiles: base.profiles.filter((p) => p.id !== event.id),
        watches: base.watches.filter((w) => w.teammateId !== event.id),
      };
    case "status-changed": {
      if (!event.id || !event.status) return base;
      return {
        ...base,
        profiles: base.profiles.map((p) =>
          p.id === event.id ? { ...p, status: event.status! } : p,
        ),
      };
    }
    case "settings-updated":
      return event.settings ? { ...base, settings: event.settings } : base;
    case "delegation-upserted":
      return event.delegation
        ? {
            ...base,
            delegations: upsertById(base.delegations, event.delegation, (d) => d.delegationId),
          }
        : base;
    case "task-upserted":
      return event.task
        ? { ...base, tasks: upsertById(base.tasks, event.task, (t) => t.taskId) }
        : base;
    case "card-upserted":
      return event.card
        ? { ...base, cards: upsertById(base.cards, event.card, (c) => c.cardId) }
        : base;
    case "reactions-changed": {
      if (!event.sessionId || !event.messageId) return base;
      const rest = base.reactions.filter(
        (r) => !(r.sessionId === event.sessionId && r.messageId === event.messageId),
      );
      return { ...base, reactions: [...rest, ...(event.reactions ?? [])] };
    }
    case "read-mark-changed": {
      if (!event.teammateId) return base;
      return {
        ...base,
        profiles: base.profiles.map((p) =>
          p.id === event.teammateId
            ? { ...p, readAt: event.readAt, markedUnread: event.markedUnread ?? false }
            : p,
        ),
      };
    }
    case "rules-changed": {
      if (!event.teammateId) return base;
      return {
        ...base,
        profiles: base.profiles.map((p) =>
          p.id === event.teammateId ? { ...p, rules: event.rules ?? [] } : p,
        ),
      };
    }
    case "watch-upserted":
      return event.watch
        ? { ...base, watches: upsertById(base.watches, event.watch, (w) => w.watchId) }
        : base;
    case "watch-deleted":
      return event.watchId
        ? { ...base, watches: base.watches.filter((w) => w.watchId !== event.watchId) }
        : base;
    default:
      return base;
  }
}

let previousTeammateIds = new Set<string>();

const ROSTER_KEY = "vibegrid:vibe-roster";
const PROJECTED_IDS_KEY = "vibegrid:teammate-projected-ids";
const MONOS_CHANGED = "vibegrid:monos-changed";

function readPersistedProjectedIds(): Set<string> {
  try {
    const raw = localStorage.getItem(PROJECTED_IDS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function syncLegacyRosterProjection(profiles: readonly TeammateProfile[]): void {
  if (typeof window === "undefined") return;
  try {
    const raw = localStorage.getItem(ROSTER_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    const existing: Vibe[] = Array.isArray(parsed) ? (parsed as Vibe[]) : [];
    const byId = new Map(existing.map((v) => [v.id, v]));
    const next: Vibe[] = [];
    const usedIds = new Set<string>();
    for (const profile of profiles) {
      usedIds.add(profile.id);
      const prev =
        byId.get(profile.id) ??
        existing.find((v) => v.sessionId && v.sessionId === profile.sessionId);
      const scopeProjects =
        Array.isArray(profile.scope.projects) && profile.scope.projects.length > 0
          ? profile.scope.projects
          : prev?.projects ?? [];
      const entry: Vibe = {
        id: profile.id,
        sessionId: profile.sessionId,
        name: profile.name,
        color: prev?.color ?? profile.mascot.color,
        projects: profile.kind === "main" ? (prev?.projects ?? []) : scopeProjects,
      };
      if (profile.instructions?.trim()) entry.instructions = profile.instructions.trim();
      if (prev?.legacyProject) entry.legacyProject = prev.legacyProject;
      if (prev?.showStartedSessionsInSidebar !== undefined) {
        entry.showStartedSessionsInSidebar = prev.showStartedSessionsInSidebar;
      }
      if (prev?.useSidebarFolders !== undefined) {
        entry.useSidebarFolders = prev.useSidebarFolders;
      }
      next.push(entry);
    }

    const staleProjected = new Set<string>([
      ...previousTeammateIds,
      ...readPersistedProjectedIds(),
    ]);
    for (const v of existing) {
      if (!usedIds.has(v.id) && !staleProjected.has(v.id)) next.push(v);
    }
    previousTeammateIds = usedIds;
    localStorage.setItem(PROJECTED_IDS_KEY, JSON.stringify([...usedIds]));
    const serialized = JSON.stringify(next);
    if (serialized !== raw) {
      localStorage.setItem(ROSTER_KEY, serialized);
      window.dispatchEvent(new CustomEvent(MONOS_CHANGED));
    }
  } catch {
  }
}

let state: TeammatesStoreState = createInitialTeammatesState();
const listeners = new Set<() => void>();

function setState(next: TeammatesStoreState) {
  const profilesChanged = next.profiles !== state.profiles;
  state = next;
  for (const listener of listeners) listener();
  if (profilesChanged) syncLegacyRosterProjection(next.profiles);
}

export function updateTeammatesState(
  updater: (current: TeammatesStoreState) => TeammatesStoreState,
): void {
  setState(updater(state));
}

export function getTeammatesState(): TeammatesStoreState {
  return state;
}

export function subscribeTeammates(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTeammatesState(): TeammatesStoreState {
  return useSyncExternalStore(subscribeTeammates, getTeammatesState, getTeammatesState);
}

export function resetTeammatesStoreForTests(): void {
  state = createInitialTeammatesState();
  refreshTimer = null;
  initPromise = null;
  initialized = false;
}

let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let initPromise: Promise<void> | null = null;
let initialized = false;
function scheduleRefresh(delay = 80): void {
  if (refreshTimer !== null || typeof window === "undefined") return;
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    void refreshTeammates().catch(() => {});
  }, delay);
}

export async function refreshTeammates(): Promise<TeammatesStoreState> {
  if (!isTauri()) {
    setState({ ...state, loading: false, error: "Teammates require the desktop runtime." });
    return state;
  }
  try {
    const snapshot = await invoke<TeammatesSnapshot>("teammates_snapshot");
    const next = applySnapshotToState(state, snapshot);
    setState(next);
    syncLegacyRosterProjection(next.profiles);
    if (state.lastEventAt >= snapshot.fetchedAt) scheduleRefresh();
    return state;
  } catch (error) {
    setState({ ...state, loading: false, error: String(error) });
    throw error;
  }
}

function readLegacyLocalStorageVibes(): Vibe[] {
  try {
    const raw = localStorage.getItem(ROSTER_KEY) ?? localStorage.getItem("vibegrid:mono-roster");
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is Vibe =>
        !!item && typeof item === "object" && typeof (item as Vibe).id === "string",
    );
  } catch {
    return [];
  }
}

export function initTeammates(): Promise<void> {
  if (initialized) return Promise.resolve();
  if (initPromise) return initPromise;
  if (!isTauri()) {
    return Promise.resolve();
  }
  initPromise = (async () => {
    await listen<TeammateEventPayload>("teammates:event", ({ payload }) => {
      if (!payload || typeof payload.kind !== "string") return;
      setState(applyTeammateEvent(state, payload));
      if (
        payload.kind === "imported" ||
        payload.kind === "stopped-all" ||
        payload.kind === "memory-changed" ||
        payload.kind === "profile-removed"
      ) {
        scheduleRefresh(60);
      }
    });
    await listen("teammates:stop-all", () => {
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("vibegrid:teammates-stop-all"));
      }
    });
    try {
      await invoke("teammates_ensure_main");
      const roster = readLegacyLocalStorageVibes();
      await invoke<TeammatesSnapshot>("teammates_import_legacy", {
        roster: roster.map((v) => {
          const extra = v as unknown as Record<string, unknown>;
          const chatHarness =
            typeof extra.chatHarness === "string"
              ? extra.chatHarness
              : typeof extra.harness === "string"
                ? extra.harness
                : null;
          const chatModel =
            typeof extra.chatModel === "string"
              ? extra.chatModel
              : typeof extra.model === "string"
                ? extra.model
                : null;
          const chatModelSettings =
            extra.chatModelSettings && typeof extra.chatModelSettings === "object"
              ? extra.chatModelSettings
              : extra.modelSettings && typeof extra.modelSettings === "object"
                ? extra.modelSettings
                : null;
          return {
            id: v.id,
            sessionId: v.sessionId ?? null,
            name: v.name ?? null,
            color: v.color ?? null,
            projects: v.projects ?? [],
            instructions: v.instructions ?? null,
            legacyProject: v.legacyProject ?? null,
            chatHarness,
            chatModel,
            chatModelSettings,
            pinned: typeof extra.pinned === "boolean" ? extra.pinned : null,
          };
        }),
      });
      await refreshTeammates();
      initialized = true;
    } catch (error) {
      setState({ ...state, loading: false, error: String(error) });
      throw error;
    } finally {
      initPromise = null;
    }
  })();
  return initPromise;
}

export function selectMainTeammate(profiles: readonly TeammateProfile[]): TeammateProfile | undefined {
  return profiles.find((p) => p.kind === "main");
}

export type StatusSignals = {
  sessionBusy?: boolean;
  pendingApproval?: boolean;
  pendingQuestion?: boolean;
  activeTaskCount?: number;
  waitingTaskCount?: number;
  awaitingStartCount?: number;
  paused?: boolean;
};

export function deriveTeammateStatus(
  profile: TeammateProfile,
  signals: StatusSignals = {},
): TeammateStatus {
  if (signals.paused || profile.status === "paused") return "paused";
  if (
    signals.pendingApproval ||
    signals.pendingQuestion ||
    (signals.waitingTaskCount ?? 0) > 0 ||
    (signals.awaitingStartCount ?? 0) > 0
  ) {
    return "waiting";
  }
  if (signals.sessionBusy || (signals.activeTaskCount ?? 0) > 0) return "working";
  return "idle";
}

export type TeammateAttentionSummary = {
  teammate: TeammateProfile;
  status: TeammateStatus;
  pendingTasks: number;
  awaitingHandoffs: number;
  unread: boolean;
  waitingReason?: string;
};

export function teammateUnread(
  profile: TeammateProfile,
  latestActivityAt?: number,
): boolean {
  if (profile.markedUnread) return true;
  if (latestActivityAt === undefined) return false;
  return latestActivityAt > (profile.readAt ?? profile.createdAt);
}

export const TEAMMATES_NAMESPACE_LABEL = TEAMMATE_PRODUCT_NAME;
