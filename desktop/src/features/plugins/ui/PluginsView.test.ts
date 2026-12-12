// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PluginsView } from "./PluginsView";

vi.mock("./ConnectorsPage", () => ({
  ConnectorsPage: () => createElement("div", { "data-connectors-page": true }),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    isMaximized: async () => false,
    onResized: async () => () => {},
  }),
}));

describe("PluginsView", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it("presents the Connectors title and region instead of Plugins", () => {
    act(() => {
      root.render(
        createElement(PluginsView, {
          besideRail: false,
          compactRail: false,
          onClose: vi.fn(),
          onToggleSidebar: vi.fn(),
        }),
      );
    });

    const region = container.querySelector('[role="region"][data-app-plugins]');
    expect(region?.getAttribute("aria-label")).toBe("Connectors");
    expect(container.textContent).toContain("Connectors");
    expect(container.textContent).not.toContain("Plugins");
  });
});
