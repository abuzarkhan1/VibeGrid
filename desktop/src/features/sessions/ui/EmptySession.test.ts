// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EmptySession } from "./EmptySession";
import { saveComposerFrost } from "../../settings/model/appearance";

describe("EmptySession Home Screen", () => {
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

  it("keeps the project heading minimal without extra copy or a native tooltip, and draws only small drifting drops without radial glow", async () => {
    const createRadialGradient = vi.fn();
    const arc = vi.fn();
    const fill = vi.fn();
    const mockCtx = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      arc,
      fill,
      createRadialGradient,
      fillStyle: "",
    };

    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () => mockCtx as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      width: 800,
      height: 600,
      top: 0,
      left: 0,
      bottom: 600,
      right: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    await act(async () => {
      root.render(
        createElement(EmptySession, {
          cwd: "/tmp/projects/VibeGrid-Desktop-OpenSource",
          recents: [{ path: "/tmp/projects/VibeGrid-Desktop-OpenSource", openedAt: 1 }],
          onSelectProject: vi.fn(),
          composer: createElement("div", { "data-testid": "stub-composer" }),
        }),
      );
    });

    const heading = container.querySelector('[data-testid="empty-landing-heading"]');
    expect(heading?.textContent).toBe("What should we work on?");
    expect(container.textContent).toContain("VibeGrid-Desktop-OpenSource");
    expect(heading?.getAttribute("title")).toBeNull();
    expect(container.querySelector('[data-testid="empty-landing-path-eyebrow"]')).toBeNull();
    expect(container.querySelector('[data-testid="empty-landing-subtitle"]')).toBeNull();
    expect(container.querySelector('[data-testid="empty-landing-starters"]')).toBeNull();

    expect(container.querySelector("[data-landing-winter-atmosphere]")).not.toBeNull();
    expect(createRadialGradient).not.toHaveBeenCalled();
    expect(arc.mock.calls.length).toBeGreaterThan(0);
    expect(fill.mock.calls.length).toBeGreaterThan(0);

    await act(async () => {
      saveComposerFrost(false);
    });

    expect(container.querySelector("[data-landing-winter-atmosphere]")).toBeNull();
  });

  it("shows a welcome prompt and Choose a project without extra pills when projectless", async () => {
    await act(async () => {
      root.render(
        createElement(EmptySession, {
          cwd: "~",
          recents: [
            { path: "/tmp/one", openedAt: 2 },
            { path: "/tmp/two", openedAt: 1 },
          ],
          onSelectProject: vi.fn(),
          composer: createElement("div", { "data-testid": "stub-composer" }),
        }),
      );
    });

    const heading = container.querySelector('[data-testid="empty-landing-heading"]');
    expect(heading?.textContent).toBe("What would you like to build?");
    expect(heading?.getAttribute("title")).toBeNull();

    const buttons = Array.from(container.querySelectorAll("button"));
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.textContent?.trim()).toBe("Choose a project");
  });
});
