import { isUserTurnStart, type Session } from "../../sessions/model/session";
import {
  validateFleetPaneCount,
  type FleetConfig,
  type FleetPaneState,
  type FleetPaneStatus,
  type FleetState,
} from "./fleetTypes";
import { fleetBadge } from "./fleetLifecycle";

export type ScheduledFleetFlush = { kind: "raf" | "timeout"; id: number };

export type FleetScheduler = {
  schedule(run: () => void, foreground: boolean): ScheduledFleetFlush;
  cancel(handle: ScheduledFleetFlush): void;
};

export const FLEET_BACKGROUND_FLUSH_MS = 250;

export const defaultFleetScheduler: FleetScheduler = {
  schedule(run, foreground) {
    if (!foreground || (typeof document !== "undefined" && document.hidden)) {
      return {
        kind: "timeout",
        id: window.setTimeout(run, FLEET_BACKGROUND_FLUSH_MS),
      };
    }
    return { kind: "raf", id: requestAnimationFrame(run) };
  },
  cancel(handle) {
    if (handle.kind === "raf") cancelAnimationFrame(handle.id);
    else clearTimeout(handle.id);
  },
};

const fleets = new Map<string, FleetState>();
const fleetEpochs = new Map<string, number>();
const paneIndex = new Map<string, string>();
const listeners = new Set<() => void>();
let version = 0;
let dirty = false;
let flush: ScheduledFleetFlush | null = null;
let scheduler: FleetScheduler = defaultFleetScheduler;

export function setFleetSchedulerForTests(next: FleetScheduler | null): void {
  scheduler = next ?? defaultFleetScheduler;
}

export function resetFleetForTests(): void {
  if (flush) {
    scheduler.cancel(flush);
    flush = null;
  }
  dirty = false;
  fleets.clear();
  fleetEpochs.clear();
  paneIndex.clear();
}

function requestNotify(): void {
  dirty = true;
  if (flush) return;
  flush = scheduler.schedule(() => {
    flush = null;
    if (!dirty) return;
    dirty = false;
    version += 1;
    for (const listener of listeners) listener();
  }, true);
}

export function subscribeFleet(onStoreChange: () => void): () => void {
  listeners.add(onStoreChange);
  return () => {
    listeners.delete(onStoreChange);
  };
}

export function fleetVersion(): number {
  return version;
}

export function getFleet(groupId: string): FleetState | undefined {
  return fleets.get(groupId);
}

export function fleetEpoch(groupId: string): number {
  return fleetEpochs.get(groupId) ?? 0;
}

export function fleetGroupsForPanes(paneIds: readonly string[]): string[] {
  const groups = new Set<string>();
  for (const paneId of paneIds) {
    const groupId = paneIndex.get(paneId);
    if (groupId) groups.add(groupId);
  }
  return [...groups];
}

export function fleetGroupForPanes(
  paneIds: readonly string[],
): string | undefined {
  return fleetGroupsForPanes(paneIds)[0];
}

export function fleetBadgeForPanes(
  paneIds: readonly string[],
): string | undefined {
  const groupId = fleetGroupForPanes(paneIds);
  const state = groupId ? fleets.get(groupId) : undefined;
  if (!state) return undefined;
  const visible = new Set(paneIds);
  const panes = Object.fromEntries(
    Object.entries(state.panes).filter(([paneId]) => visible.has(paneId)),
  );
  return fleetBadge({ ...state, panes });
}

export function beginFleetLaunch(config: FleetConfig): FleetState {
  validateFleetPaneCount(config.panes.length);
  if (fleets.has(config.launchGroupId)) {
    throw new Error("A fleet with this id is already registered");
  }
  const seen = new Set<string>();
  for (const pane of config.panes) {
    if (!pane.paneId || seen.has(pane.paneId)) {
      throw new Error("Fleet pane ids must be unique and non-empty");
    }
    if (!pane.cwd) throw new Error("Fleet panes need a cwd");
    seen.add(pane.paneId);
  }
  const state: FleetState = {
    config,
    phase: "active",
    panes: Object.fromEntries(
      config.panes.map((pane) => [
        pane.paneId,
        {
          paneId: pane.paneId,
          status: "ready",
          harness: config.harnessId,
        } satisfies FleetPaneState,
      ]),
    ),
  };
  fleets.set(config.launchGroupId, state);
  fleetEpochs.set(config.launchGroupId, 0);
  for (const pane of config.panes) {
    paneIndex.set(pane.paneId, config.launchGroupId);
  }
  requestNotify();
  return state;
}

function paneStatus(session: Session, aborted: boolean): FleetPaneStatus {
  if (aborted) return "stopped";
  if (
    session.busy ||
    session.turnState === "starting" ||
    session.turnState === "running"
  )
    return "working";
  if (session.turnState === "failed") return "failed";
  if (session.turnState === "interrupted") return "stopped";
  if (
    session.turnState === "completed" ||
    session.blocks.some((block) =>
      isUserTurnStart(block, session.queuedMessages),
    )
  )
    return "completed";
  return "ready";
}

/** Rebuild restored fleets and mirror every managed session's turn lifecycle. */
export function syncFleetSessions(
  sessions: readonly Session[],
  terminalIds?: ReadonlySet<string>,
): void {
  const grouped = new Map<string, Session[]>();
  for (const session of sessions) {
    const fleet = session.fleet;
    if (!fleet) continue;
    const members = grouped.get(fleet.launchGroupId) ?? [];
    members.push(session);
    grouped.set(fleet.launchGroupId, members);
  }

  const nextFleets = new Map<string, FleetState>();
  const nextPaneIndex = new Map<string, string>();
  for (const [groupId, state] of fleets) {
    if (!state.config.terminal) continue;
    const plans = state.config.panes.filter(
      (pane) => !terminalIds || terminalIds.has(pane.paneId),
    );
    if (plans.length === 0) continue;
    const panes = Object.fromEntries(
      plans.map(({ paneId }) => [paneId, state.panes[paneId]]),
    );
    nextFleets.set(
      groupId,
      Object.keys(panes).length === state.config.panes.length
        ? state
        : { ...state, config: { ...state.config, panes: plans }, panes },
    );
    for (const { paneId } of plans) nextPaneIndex.set(paneId, groupId);
  }
  for (const [groupId, members] of grouped) {
    members.sort(
      (left, right) =>
        (left.fleet?.paneIndex ?? 0) - (right.fleet?.paneIndex ?? 0),
    );
    const first = members[0]!;
    const previous = fleets.get(groupId);
    const phase = previous?.phase ?? "active";
    const config: FleetConfig = {
      launchGroupId: groupId,
      harnessId: first.harness,
      autonomous: first.fleet?.autonomous ?? false,
      panes: members.map((session) => ({
        paneId: session.id,
        cwd: session.cwd,
      })),
    };
    const panes = Object.fromEntries(
      members.map((session) => [
        session.id,
        {
          paneId: session.id,
          status: paneStatus(session, phase === "aborted"),
          harness: session.harness,
        },
      ]),
    );
    nextFleets.set(groupId, { config, phase, panes });
    for (const session of members) nextPaneIndex.set(session.id, groupId);
  }

  for (const groupId of fleetEpochs.keys()) {
    if (!nextFleets.has(groupId)) fleetEpochs.delete(groupId);
  }

  if (
    nextFleets.size === fleets.size &&
    [...nextFleets].every(
      ([id, state]) => JSON.stringify(fleets.get(id)) === JSON.stringify(state),
    ) &&
    nextPaneIndex.size === paneIndex.size &&
    [...nextPaneIndex].every(([id, groupId]) => paneIndex.get(id) === groupId)
  )
    return;

  fleets.clear();
  paneIndex.clear();
  for (const [id, state] of nextFleets) fleets.set(id, state);
  for (const [id, groupId] of nextPaneIndex) paneIndex.set(id, groupId);
  requestNotify();
}

export function setFleetTerminalStatus(
  fileId: string,
  status: FleetPaneStatus,
): void {
  const groupId = paneIndex.get(fileId);
  if (!groupId) return;
  const state = fleets.get(groupId);
  if (!state?.config.terminal || state.phase === "aborted") return;
  const pane = state.panes[fileId];
  if (!pane || pane.status === status) return;
  fleets.set(groupId, {
    ...state,
    panes: { ...state.panes, [fileId]: { ...pane, status } },
  });
  requestNotify();
}

export function resumeFleet(groupId: string): void {
  const state = fleets.get(groupId);
  if (!state || state.phase === "active") return;
  fleetEpochs.set(groupId, fleetEpoch(groupId) + 1);
  fleets.set(groupId, { ...state, phase: "active" });
  requestNotify();
}

export function abortFleet(groupId: string): void {
  const state = fleets.get(groupId);
  if (!state || state.phase === "aborted") return;
  const panes = Object.fromEntries(
    Object.entries(state.panes).map(([paneId, pane]) => [
      paneId,
      { ...pane, status: "stopped" as const },
    ]),
  );
  fleets.set(groupId, { ...state, phase: "aborted", panes });
  requestNotify();
}

export function clearFleet(groupId: string): void {
  const state = fleets.get(groupId);
  if (!state) return;
  for (const pane of state.config.panes) {
    if (paneIndex.get(pane.paneId) === groupId) paneIndex.delete(pane.paneId);
  }
  fleets.delete(groupId);
  fleetEpochs.delete(groupId);
  requestNotify();
}
