// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  FLEET_COVER_FADE_MS,
  FLEET_COVER_GRACE_MS,
  FleetLaunchCover,
} from "./FleetLaunchCover";
import type { FleetPaneStatus, FleetState } from "../model/fleetTypes";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function fleetWith(statuses: FleetPaneStatus[]): FleetState {
  return {
    config: {
      launchGroupId: "fleet-test",
      harnessId: "claude",
      autonomous: true,
      panes: statuses.map((_, index) => ({
        paneId: `pane-${index}`,
        cwd: "/repo",
      })),
    },
    phase: "active",
    panes: Object.fromEntries(
      statuses.map((status, index) => [
        `pane-${index}`,
        { paneId: `pane-${index}`, status },
      ]),
    ),
  };
}

it("covers the panes with launch progress until every pane is ready", async () => {
  await act(async () => {
    root.render(
      createElement(FleetLaunchCover, {
        fleet: fleetWith(["working", "working", "ready", "ready"]),
      }),
    );
  });
  const cover = container.querySelector("[data-fleet-launch-cover]");
  expect(cover).not.toBeNull();
  expect(cover?.getAttribute("role")).toBe("status");
  expect(cover?.getAttribute("aria-busy")).toBe("true");
  expect(cover?.textContent).toContain("Launching 4× Claude Code");
  expect(cover?.textContent).toContain("2/4 ready");
});

it("holds after the last pane is ready, then fades and retires", async () => {
  vi.useFakeTimers();
  await act(async () => {
    root.render(
      createElement(FleetLaunchCover, {
        fleet: fleetWith(["working", "ready"]),
      }),
    );
  });
  await act(async () => {
    root.render(
      createElement(FleetLaunchCover, {
        fleet: fleetWith(["working", "working"]),
      }),
    );
  });
  const cover = () => container.querySelector("[data-fleet-launch-cover]");
  expect(cover()?.getAttribute("data-fleet-cover-stage")).toBe("covered");
  expect(cover()?.getAttribute("aria-busy")).toBe("false");

  await act(async () => {
    await vi.advanceTimersByTimeAsync(FLEET_COVER_GRACE_MS - 1);
  });
  expect(cover()?.getAttribute("data-fleet-cover-stage")).toBe("covered");

  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(cover()?.getAttribute("data-fleet-cover-stage")).toBe("revealing");

  await act(async () => {
    await vi.advanceTimersByTimeAsync(FLEET_COVER_FADE_MS);
  });
  expect(cover()).toBeNull();
});

it("does not cover a tab whose fleet is already running", async () => {
  await act(async () => {
    root.render(
      createElement(FleetLaunchCover, {
        fleet: fleetWith(["working", "working"]),
      }),
    );
  });
  expect(container.querySelector("[data-fleet-launch-cover]")).toBeNull();
});
