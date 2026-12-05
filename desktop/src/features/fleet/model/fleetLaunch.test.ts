// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "../../sessions/model/session";
import { createManagedFleet } from "./fleetGrid";
import type { FleetConfig } from "./fleetTypes";
import {
  abortFleet,
  beginFleetLaunch,
  clearFleet,
  fleetBadgeForPanes,
  fleetEpoch,
  fleetGroupForPanes,
  fleetGroupsForPanes,
  fleetVersion,
  getFleet,
  resetFleetForTests,
  resumeFleet,
  setFleetSchedulerForTests,
  setFleetTerminalStatus,
  subscribeFleet,
  syncFleetSessions,
  type FleetScheduler,
} from "./fleetLaunch";

beforeEach(() => {
  resetFleetForTests();
  window.localStorage.clear();
});

function manualScheduler(): FleetScheduler & { drain(): void } {
  const pending: Array<() => void> = [];
  return {
    schedule(run) {
      pending.push(run);
      return { kind: "raf", id: pending.length };
    },
    cancel() {},
    drain() {
      while (pending.length) pending.shift()?.();
    },
  };
}

let seq = 0;
function managed(paneCount: number, autonomous = true) {
  seq += 1;
  return createManagedFleet({
    harnessId: "claude",
    cwd: "/tmp/project",
    paneCount,
    autonomous,
    makeId: () => `${seq}-${crypto.randomUUID()}`,
  });
}

function config(
  paneCount: number,
  overrides?: Partial<FleetConfig>,
): FleetConfig {
  const plan = managed(paneCount);
  return { ...plan.config, ...overrides };
}

describe("beginFleetLaunch", () => {
  it("registers blank managed panes as ready", () => {
    const state = beginFleetLaunch(config(4));
    expect(state.phase).toBe("active");
    expect(Object.values(state.panes).map((pane) => pane.status)).toEqual([
      "ready",
      "ready",
      "ready",
      "ready",
    ]);
    expect(getFleet(state.config.launchGroupId)).toBeDefined();
  });

  it("indexes panes back to their fleet", () => {
    const state = beginFleetLaunch(config(2));
    expect(fleetGroupsForPanes([state.config.panes[0].paneId])).toEqual([
      state.config.launchGroupId,
    ]);
  });

  it("rejects duplicate pane ids, missing cwd and oversized fleets", () => {
    const bad = config(2, {
      panes: [
        { paneId: "same", cwd: "/tmp" },
        { paneId: "same", cwd: "/tmp" },
      ],
    });
    expect(() => beginFleetLaunch(bad)).toThrow("unique");
    expect(() =>
      beginFleetLaunch(config(1, { panes: [{ paneId: "x", cwd: "" }] })),
    ).toThrow("cwd");
    expect(() => beginFleetLaunch(config(17))).toThrow("Choose 1 to 16");
  });
});

describe("syncFleetSessions", () => {
  it("keeps terminal fleet status while refreshing managed sessions and prunes closed PTYs", () => {
    const terminal = config(2, { terminal: true });
    beginFleetLaunch(terminal);
    const [first, second] = terminal.panes;
    const managedFleet = managed(1);
    setFleetTerminalStatus(first.paneId, "working");

    syncFleetSessions(
      managedFleet.sessions,
      new Set([first.paneId, second.paneId]),
    );
    expect(fleetBadgeForPanes([first.paneId, second.paneId])).toBe(
      "2× Claude Code · 1/2 working",
    );
    expect(getFleet(managedFleet.config.launchGroupId)).toBeDefined();

    syncFleetSessions(managedFleet.sessions, new Set([first.paneId]));
    expect(fleetGroupForPanes([second.paneId])).toBeUndefined();
    expect(fleetBadgeForPanes([first.paneId])).toBe(
      "1× Claude Code · 1/1 working",
    );

    syncFleetSessions(managedFleet.sessions, new Set());
    expect(getFleet(terminal.launchGroupId)).toBeUndefined();
  });

  it("derives pane status from managed turn state", () => {
    const plan = managed(4);
    beginFleetLaunch(plan.config);
    const sessions: Session[] = [
      { ...plan.sessions[0], busy: true },
      { ...plan.sessions[1], turnState: "completed" },
      { ...plan.sessions[2], turnState: "failed" },
      { ...plan.sessions[3], turnState: "interrupted" },
    ];
    syncFleetSessions(sessions);
    const state = getFleet(plan.config.launchGroupId)!;
    expect(Object.values(state.panes).map((pane) => pane.status)).toEqual([
      "working",
      "completed",
      "failed",
      "stopped",
    ]);
  });

  it("keeps draft-only panes ready instead of reporting a completed turn", () => {
    const plan = managed(1);
    syncFleetSessions([
      {
        ...plan.sessions[0],
        blocks: [{ id: "draft", role: "user", text: "unsent", draft: true }],
      },
    ]);
    expect(
      getFleet(plan.config.launchGroupId)?.panes[plan.sessions[0].id]?.status,
    ).toBe("ready");
  });

  it("restores a fleet from durable session metadata without a launch call", () => {
    const plan = managed(2, false);
    syncFleetSessions(plan.sessions);
    expect(getFleet(plan.config.launchGroupId)).toMatchObject({
      phase: "active",
      config: { harnessId: "claude", autonomous: false },
    });
    expect(fleetGroupForPanes(plan.sessions.map((session) => session.id))).toBe(
      plan.config.launchGroupId,
    );
  });

  it("prunes epochs when a restored group disappears", () => {
    const plan = managed(1);
    syncFleetSessions(plan.sessions);
    abortFleet(plan.config.launchGroupId);
    resumeFleet(plan.config.launchGroupId);
    expect(fleetEpoch(plan.config.launchGroupId)).toBe(1);
    syncFleetSessions([]);
    expect(fleetEpoch(plan.config.launchGroupId)).toBe(0);
  });

  it("drops removed sessions from the restored group", () => {
    const plan = managed(2);
    syncFleetSessions(plan.sessions);
    syncFleetSessions([plan.sessions[0]]);
    expect(Object.keys(getFleet(plan.config.launchGroupId)!.panes)).toEqual([
      plan.sessions[0].id,
    ]);
    expect(fleetGroupsForPanes([plan.sessions[1].id])).toEqual([]);
  });
});

describe("abort and clear", () => {
  it("keeps an aborted fleet stopped when sessions still update", () => {
    const plan = managed(1);
    beginFleetLaunch(plan.config);
    abortFleet(plan.config.launchGroupId);
    syncFleetSessions([{ ...plan.sessions[0], busy: true }]);
    const fleet = getFleet(plan.config.launchGroupId);
    expect(fleet?.phase).toBe("aborted");
    expect(fleet?.panes[plan.sessions[0].id]?.status).toBe("stopped");
  });

  it("reactivates an aborted fleet only for an explicit new submission", () => {
    const plan = managed(1);
    beginFleetLaunch(plan.config);
    abortFleet(plan.config.launchGroupId);
    syncFleetSessions([{ ...plan.sessions[0], busy: true }]);
    expect(getFleet(plan.config.launchGroupId)?.phase).toBe("aborted");
    resumeFleet(plan.config.launchGroupId);
    syncFleetSessions([{ ...plan.sessions[0], busy: true }]);
    expect(getFleet(plan.config.launchGroupId)?.phase).toBe("active");
    expect(
      getFleet(plan.config.launchGroupId)?.panes[plan.sessions[0].id]?.status,
    ).toBe("working");
  });

  it("drops the fleet and its pane index on clear", () => {
    const state = beginFleetLaunch(config(1));
    clearFleet(state.config.launchGroupId);
    expect(getFleet(state.config.launchGroupId)).toBeUndefined();
    expect(fleetGroupsForPanes([state.config.panes[0].paneId])).toEqual([]);
  });
});

describe("pane lookups", () => {
  it("returns every distinct fleet group represented by a tab", () => {
    const first = managed(1);
    const second = managed(1);
    syncFleetSessions([...first.sessions, ...second.sessions]);
    expect(
      fleetGroupsForPanes([
        first.sessions[0].id,
        second.sessions[0].id,
        first.sessions[0].id,
      ]),
    ).toEqual([first.config.launchGroupId, second.config.launchGroupId]);
  });

  it("labels mixed-provider groups from their actual members", () => {
    const plan = managed(2);
    syncFleetSessions([
      plan.sessions[0],
      { ...plan.sessions[1], harness: "codex", model: "codex:gpt-5.4" },
    ]);
    expect(fleetBadgeForPanes(plan.sessions.map((session) => session.id))).toBe(
      "2× Mixed · Ready",
    );
  });

  it("badges only the fleet members visible in a tab", () => {
    const plan = managed(2);
    syncFleetSessions([{ ...plan.sessions[0], busy: true }, plan.sessions[1]]);
    expect(fleetBadgeForPanes([plan.sessions[1].id])).toBe(
      "1× Claude Code · Ready",
    );
    expect(fleetBadgeForPanes(plan.sessions.map((session) => session.id))).toBe(
      "2× Claude Code · 1/2 working",
    );
    expect(fleetBadgeForPanes(["unknown"])).toBeUndefined();
  });
});

describe("notifications", () => {
  it("coalesces session bursts into one version bump per flush", () => {
    const clock = manualScheduler();
    setFleetSchedulerForTests(clock);
    try {
      const listener = vi.fn();
      const unsubscribe = subscribeFleet(listener);
      const before = fleetVersion();
      const plan = managed(4);
      syncFleetSessions(plan.sessions);
      syncFleetSessions(
        plan.sessions.map((session) => ({ ...session, busy: true })),
      );
      expect(listener).not.toHaveBeenCalled();
      expect(fleetVersion()).toBe(before);
      clock.drain();
      expect(listener).toHaveBeenCalledTimes(1);
      expect(fleetVersion()).toBe(before + 1);
      unsubscribe();
    } finally {
      setFleetSchedulerForTests(null);
    }
  });
});
