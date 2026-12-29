// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }),
}));

vi.mock("../../source-control/hooks/useProjectBranches", () => ({
  useProjectBranchesState: () => ({
    branches: {
      current: "main",
      detached: false,
      branches: [{ name: "main", remote: null, current: true }],
    },
    settled: true,
  }),
}));

import { EmptySession } from "./EmptySession";
import { Composer } from "./Composer";
import {
  PEEK_DURATION_MS,
  PEEK_INITIAL_DELAY_MS,
  PEEK_INTERVAL_MS,
} from "./CompanionPet";
import {
  CLIMB_SEQUENCE_MS,
  evaluateClimbPose,
} from "./ComposerClimbMascot";
import {
  COMPOSER_FROST_DEFAULT,
  loadComposerFrost,
  saveComposerFrost,
} from "../../settings/model/appearance";

describe("CompanionPet", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    vi.useRealTimers();
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  function renderComposer(opts: { shell?: boolean; compact?: boolean } = {}) {
    return act(async () => {
      root.render(
        createElement(Composer, {
          compact: opts.compact ?? false,
          shell: opts.shell ?? false,
          busy: false,
          enabled: true,
          focused: false,
          harness: "claude",
          model: "claude-sonnet-4-5",
          modelSettings: {},
          runtimeMode: "auto",
          cwd: "/tmp/project",
          executionCwd: "/tmp/project",
          sessionId: "pet-test",
          onSubmit: vi.fn(),
          onModelChange: vi.fn(),
          onRuntimeModeChange: vi.fn(),
        }),
      );
    });
  }

  it("keeps EmptySession heading clean without a separate hero mascot", async () => {
    expect(COMPOSER_FROST_DEFAULT).toBe(true);
    expect(loadComposerFrost()).toBe(true);

    await act(async () => {
      root.render(
        createElement(EmptySession, {
          cwd: "/tmp/project",
          composer: createElement("div", { "data-testid": "slot" }),
        }),
      );
    });

    expect(container.querySelector('[data-companion-pet="hero"]')).toBeNull();
  });

  it("keeps the home composer free of animated mascots", async () => {
    await renderComposer({ shell: true });
    expect(container.querySelector("[data-companion-pet]")).toBeNull();
  });

  it("peeks and climbs onto the chat composer initially and every 10s", async () => {
    vi.useFakeTimers();
    await renderComposer({ shell: false });

    const pet = () => container.querySelector('[data-companion-pet="composer"]');
    expect(pet()?.getAttribute("data-companion-state")).toBe("hidden");

    await act(async () => {
      vi.advanceTimersByTime(PEEK_INITIAL_DELAY_MS);
    });
    expect(pet()?.getAttribute("data-companion-state")).toBe("peeking");
    expect(pet()?.querySelector("canvas")).not.toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(PEEK_DURATION_MS);
    });
    expect(pet()?.getAttribute("data-companion-state")).toBe("hidden");

    await act(async () => {
      vi.advanceTimersByTime(PEEK_INTERVAL_MS - 1_000);
    });
    expect(pet()?.getAttribute("data-companion-state")).toBe("hidden");

    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
    expect(pet()?.getAttribute("data-companion-state")).toBe("peeking");

    await act(async () => {
      saveComposerFrost(false);
    });
    expect(pet()).toBeNull();
  });

  it("omits ComposerPeekPet on compact composers", async () => {
    await renderComposer({ compact: true });
    expect(container.querySelector('[data-companion-pet="composer"]')).toBeNull();
  });

  it("choreographs all 5 climb stages with steady body and arm-only wave during greeting", () => {
    const lookUp = evaluateClimbPose(800);
    expect(lookUp.eyeLookY).toBeLessThan(-0.5);
    expect(lookUp.scaleX).toBeGreaterThan(1.02);

    const grab = evaluateClimbPose(1_300);
    expect(grab.pawsOverLedge).toBe(true);

    const struggle = evaluateClimbPose(3_400);
    expect(struggle.cheekPuff).toBeGreaterThan(0.3);
    expect(struggle.eyeSquint).toBeGreaterThan(0.7);

    const swingLeg = evaluateClimbPose(4_200);
    expect(swingLeg.rightLegLift).toBeGreaterThan(0.3);
    expect(swingLeg.onTopOfLedge).toBe(true);

    const g1 = evaluateClimbPose(5_600);
    const g2 = evaluateClimbPose(6_100);
    expect(g1.onTopOfLedge).toBe(true);
    expect(g1.y).toBe(0);
    expect(g1.bodyTilt).toBe(0);
    expect(g1.scaleX).toBe(1);
    expect(g1.scaleY).toBe(1);
    expect(g1.mouthMode).toBe("smile");
    expect(g1.smileAmount).toBeGreaterThan(0.8);
    expect(g1.leftArmAngle).not.toBeCloseTo(g2.leftArmAngle, 2);
    expect(g1.rightArmAngle).toBe(g2.rightArmAngle);

    const exit = evaluateClimbPose(CLIMB_SEQUENCE_MS);
    expect(exit.y).toBeGreaterThan(60);
  });
});
