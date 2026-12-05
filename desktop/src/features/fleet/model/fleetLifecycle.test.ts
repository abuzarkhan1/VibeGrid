import { describe, expect, it } from "vitest";
import type { FleetPaneState } from "./fleetTypes";
import { fleetBadge, fleetStatusCounts } from "./fleetLifecycle";

function panes(
  entries: Array<[string, FleetPaneState["status"]]>,
): Record<string, FleetPaneState> {
  return Object.fromEntries(
    entries.map(([paneId, status]) => [paneId, { paneId, status }]),
  );
}

describe("fleetStatusCounts", () => {
  it("counts every managed status", () => {
    expect(
      fleetStatusCounts(
        panes([
          ["a", "working"],
          ["b", "completed"],
          ["c", "ready"],
          ["d", "failed"],
          ["e", "stopped"],
        ]),
      ),
    ).toEqual({
      total: 5,
      ready: 1,
      working: 1,
      completed: 1,
      failed: 1,
      stopped: 1,
    });
  });

  it("handles an empty fleet", () => {
    expect(fleetStatusCounts({})).toEqual({
      total: 0,
      ready: 0,
      working: 0,
      completed: 0,
      failed: 0,
      stopped: 0,
    });
  });
});

describe("fleetBadge", () => {
  function config(harnessId: "claude" | "codex" = "claude") {
    return {
      launchGroupId: "fleet-1",
      harnessId,
      autonomous: true,
      panes: [],
    };
  }

  it("shows blank managed sessions as ready", () => {
    expect(
      fleetBadge({
        config: config(),
        phase: "active",
        panes: panes([
          ["a", "ready"],
          ["b", "ready"],
        ]),
      }),
    ).toBe("2× Claude Code · Ready");
  });

  it("counts working sessions", () => {
    expect(
      fleetBadge({
        config: config(),
        phase: "active",
        panes: panes([
          ["a", "working"],
          ["b", "ready"],
          ["c", "completed"],
        ]),
      }),
    ).toBe("3× Claude Code · 1/3 working");
  });

  it("summarizes completed, failed, and stopped sessions", () => {
    expect(
      fleetBadge({
        config: config("codex"),
        phase: "active",
        panes: panes([
          ["a", "completed"],
          ["b", "completed"],
        ]),
      }),
    ).toBe("2× Codex · Completed");
    expect(
      fleetBadge({
        config: config(),
        phase: "active",
        panes: panes([["a", "failed"]]),
      }),
    ).toBe("1× Claude Code · 1 failed");
    expect(
      fleetBadge({
        config: config(),
        phase: "active",
        panes: panes([["a", "stopped"]]),
      }),
    ).toBe("1× Claude Code · 1 stopped");
  });

  it("marks an aborted fleet as killed", () => {
    expect(
      fleetBadge({
        config: config(),
        phase: "aborted",
        panes: panes([
          ["a", "working"],
          ["b", "stopped"],
        ]),
      }),
    ).toBe("2× Claude Code · Killed");
  });
});
