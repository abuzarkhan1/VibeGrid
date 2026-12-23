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

import { Composer } from "./Composer";
import {
  COMPOSER_FROST_DEFAULT,
  loadComposerFrost,
  saveComposerFrost,
} from "../../settings/model/appearance";

function createMock2dContext() {
  const gradient = { addColorStop: vi.fn() };
  return {
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    arcTo: vi.fn(),
    clip: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    createLinearGradient: vi.fn(() => gradient),
    createRadialGradient: vi.fn(() => gradient),
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "butt",
    shadowColor: "",
    shadowBlur: 0,
    shadowOffsetY: 0,
  };
}

describe("ComposerFrostEffect", () => {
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
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  function renderComposer(compact = false) {
    return act(async () => {
      root.render(
        createElement(Composer, {
          compact,
          enabled: true,
          focused: false,
          harness: "claude",
          model: "claude-sonnet-4-5",
          modelSettings: {},
          runtimeMode: "auto",
          cwd: "/tmp/project",
          executionCwd: "/tmp/project",
          sessionId: "frost-test",
          onSubmit: vi.fn(),
          onModelChange: vi.fn(),
          onRuntimeModeChange: vi.fn(),
        }),
      );
    });
  }

  it("defaults winter composer frost to enabled and reacts live to setting changes", async () => {
    expect(COMPOSER_FROST_DEFAULT).toBe(true);
    expect(loadComposerFrost()).toBe(true);

    await renderComposer(false);
    expect(container.querySelector("[data-composer-shell]")).not.toBeNull();
    expect(container.querySelector("textarea")?.getAttribute("placeholder")).toBe(
      "Ask anything, @ to mention, / for actions",
    );
    expect(container.querySelector(".composer-send")?.className).toContain(
      "rounded-full",
    );
    expect(container.querySelector("[data-composer-box]")?.hasAttribute("data-winter-frost")).toBe(true);
    expect(container.querySelector("[data-composer-winter-crown]")).not.toBeNull();
    expect(container.querySelector("[data-composer-frost-backdrop]")).not.toBeNull();

    await act(async () => {
      saveComposerFrost(false);
    });
    expect(loadComposerFrost()).toBe(false);
    expect(container.querySelector("[data-composer-box]")?.hasAttribute("data-winter-frost")).toBe(false);
    expect(container.querySelector("[data-composer-winter-crown]")).toBeNull();
    expect(container.querySelector("[data-composer-frost-backdrop]")).toBeNull();

    await act(async () => {
      saveComposerFrost(true);
    });
    expect(container.querySelector("[data-composer-winter-crown]")).not.toBeNull();
    expect(container.querySelector("[data-composer-frost-backdrop]")).not.toBeNull();
  });

  it.each([
    ["vibegrid.composerFrost", "0"],
    ["vibegrid.companionPet", "0"],
    ["vibegrid.composerDesign.v1", '{"frost":"Off"}'],
  ])("honors an earlier opt-out in %s until the combined visual is enabled", async (key, value) => {
    localStorage.setItem(key, value);
    await renderComposer();
    expect(container.querySelector("[data-companion-pet]")).toBeNull();
    expect(container.querySelector("[data-winter-frost]")).toBeNull();
    expect(container.querySelector(".composer-accent-loop")).not.toBeNull();
    await act(async () => saveComposerFrost(true));
    expect(container.querySelector("[data-companion-pet]")).not.toBeNull();
    expect(container.querySelector("[data-winter-frost]")).not.toBeNull();
    expect(container.querySelector(".composer-accent-loop")).toBeNull();
  });

  it("omits the winter frost layers on compact composers", async () => {
    await renderComposer(true);
    expect(container.querySelector("[data-composer-winter-crown]")).toBeNull();
    expect(container.querySelector("[data-composer-frost-backdrop]")).toBeNull();
  });

  it("paints snow ridge, falling flakes, and corner frost crystals onto 2d canvases", async () => {
    const ctx = createMock2dContext();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      (kind: string) => (kind === "2d" ? (ctx as unknown as CanvasRenderingContext2D) : null),
    );
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      () =>
        ({
          width: 760,
          height: 96,
          top: 0,
          left: 0,
          right: 760,
          bottom: 96,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect,
    );

    await renderComposer(false);

    expect(ctx.createLinearGradient).toHaveBeenCalled();
    expect(ctx.createRadialGradient).toHaveBeenCalled();
    expect(ctx.arc).toHaveBeenCalled();
    expect(ctx.fillRect).toHaveBeenCalled();
    expect(ctx.stroke).toHaveBeenCalled();
  });
});
