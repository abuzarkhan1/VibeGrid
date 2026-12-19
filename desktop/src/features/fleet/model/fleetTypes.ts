import type { HarnessId } from "../../sessions/model/session";

export const MAX_FLEET_PANES = 16;

export const FLEET_MEMORY_NOTICE_PANES = 8;

export type FleetPanePlan = {
  paneId: string;
  cwd: string;
  title?: string;
};

export type FleetConfig = {
  launchGroupId: string;
  harnessId: HarnessId;
  autonomous: boolean;
  terminal?: true;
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

export function validateFleetPaneCount(count: number): number {
  if (!Number.isInteger(count) || count < 1 || count > MAX_FLEET_PANES) {
    throw new Error(`Choose 1 to ${MAX_FLEET_PANES} fleet panes`);
  }
  return count;
}
