import type { HarnessId } from "../../sessions/model/session";

/**
 * Fleet launch vocabulary. One launch = one `launchGroupId` stamped on every
 * pane it spawned, so badges, Kill Fleet and Relaunch Last Fleet stay derived
 * from pane metadata instead of a persisted fleet object.
 */

/**
 * Hard cap for one launch. Each pane can run one provider process, so the
 * cap bounds the resource spike.
 */
export const MAX_FLEET_PANES = 16;

/**
 * From this size up the launcher warns about the memory spike before
 * starting: 8 coding agents can mean several GB of resident processes.
 */
export const FLEET_MEMORY_NOTICE_PANES = 8;

export type FleetPanePlan = {
  paneId: string;
  cwd: string;
  title?: string;
};

export type FleetConfig = {
  /** Groups every pane spawned by one launch: badges, Kill Fleet, Relaunch. */
  launchGroupId: string;
  harnessId: HarnessId;
  autonomous: boolean;
  terminal?: true;
  /**
   * v1 launches every pane into one cwd. The per-pane array keeps worktree
   * isolation (v2) a data change instead of a controller rewrite.
   */
  panes: FleetPanePlan[];
};

export type FleetPaneStatus =
  "ready" | "working" | "completed" | "failed" | "stopped";

export type FleetPaneState = {
  paneId: string;
  status: FleetPaneStatus;
  harness?: HarnessId;
};

export type FleetPhase = "active" | "aborted";

export type FleetState = {
  config: FleetConfig;
  phase: FleetPhase;
  panes: Record<string, FleetPaneState>;
};

/**
 * Same validation style as orchestration settings: throw with a message the
 * launcher can show as-is.
 */
export function validateFleetPaneCount(count: number): number {
  if (!Number.isInteger(count) || count < 1 || count > MAX_FLEET_PANES) {
    throw new Error(`Choose 1 to ${MAX_FLEET_PANES} fleet panes`);
  }
  return count;
}
