import { HARNESS_TITLE } from "../../sessions/model/session";
import type { FleetPaneState, FleetState } from "./fleetTypes";

export type FleetStatusCounts = {
  total: number;
  ready: number;
  working: number;
  completed: number;
  failed: number;
  stopped: number;
};

export function fleetStatusCounts(
  panes: Record<string, FleetPaneState>,
): FleetStatusCounts {
  const counts: FleetStatusCounts = {
    total: 0,
    ready: 0,
    working: 0,
    completed: 0,
    failed: 0,
    stopped: 0,
  };
  for (const pane of Object.values(panes)) {
    counts.total += 1;
    counts[pane.status] += 1;
  }
  return counts;
}

/** Tab-strip summary derived from the managed sessions currently in the tab. */
export function fleetBadge(
  state: Pick<FleetState, "config" | "panes" | "phase">,
): string {
  const counts = fleetStatusCounts(state.panes);
  const harnesses = new Set(
    Object.values(state.panes).flatMap((pane) =>
      pane.harness ? [pane.harness] : [],
    ),
  );
  const provider =
    harnesses.size === 1
      ? HARNESS_TITLE[[...harnesses][0]!]
      : harnesses.size > 1
        ? "Mixed"
        : HARNESS_TITLE[state.config.harnessId];
  const base = `${counts.total}× ${provider}`;
  if (state.phase === "aborted") return `${base} · Killed`;
  if (counts.working > 0)
    return `${base} · ${counts.working}/${counts.total} working`;
  if (counts.failed > 0) return `${base} · ${counts.failed} failed`;
  if (counts.stopped > 0) return `${base} · ${counts.stopped} stopped`;
  if (counts.completed > 0) {
    return counts.completed === counts.total
      ? `${base} · Completed`
      : `${base} · ${counts.completed}/${counts.total} completed`;
  }
  return `${base} · Ready`;
}
