// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  focusSessionSidebarToggle,
  TitleBar,
  type Tab,
} from "./TitleBar";

vi.mock("./WindowControls", () => ({ WindowControls: () => null }));

let container: HTMLDivElement;
let root: Root;

function tab(id: string, overrides: Partial<Tab> = {}): Tab {
  return {
    id,
    project: "project",
    title: id,
    more: [],
    sessionCount: 1,
    harnesses: ["codex"],
    busyHarnesses: [],
    doneHarnesses: [],
    files: [],
    ...overrides,
  };
}

function render(tabs: Tab[]) {
  act(() =>
    root.render(
      createElement(TitleBar, {
        tabs,
        activeId: "active",
        cwd: "/project",
        onToggleSidebar: vi.fn(),
        onSelect: vi.fn(),
        onClose: vi.fn(),
        onCloseMany: vi.fn(),
        onReorder: vi.fn(),
      }),
    ),
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("title tab response status", () => {
  it("shows a completion check until the response is seen", () => {
    render([tab("done", { doneHarnesses: ["codex"] }), tab("active")]);

    const doneTab = container.querySelector('[data-title-tab-id="done"]')!;
    expect(
      doneTab.querySelector('[data-harness-status="done"]'),
    ).not.toBeNull();
    expect(
      doneTab.querySelector("svg")?.classList.contains("text-state-done"),
    ).toBe(true);
    expect(
      doneTab.querySelector("button")?.getAttribute("aria-label"),
    ).toContain("Response complete");

    render([tab("done"), tab("active")]);
    expect(
      container.querySelector(
        '[data-title-tab-id="done"] [data-harness-status="idle"]',
      ),
    ).not.toBeNull();
  });

  it("keeps the loading indicator ahead of completion for the same provider", () => {
    render([
      tab("working", {
        busyHarnesses: ["codex"],
        doneHarnesses: ["codex"],
      }),
      tab("active"),
    ]);

    expect(
      container.querySelector(
        '[data-title-tab-id="working"] [data-harness-status="busy"]',
      ),
    ).not.toBeNull();
  });
});

it("reopens a closed session sidebar from the title bar's trailing edge", () => {
  const onToggleSessionSidebar = vi.fn();
  act(() =>
    root.render(
      createElement(TitleBar, {
        tabs: [tab("active")],
        activeId: "active",
        cwd: "/project",
        sessionSidebarOpen: false,
        onToggleSidebar: vi.fn(),
        onToggleSessionSidebar,
        onSelect: vi.fn(),
        onClose: vi.fn(),
        onCloseMany: vi.fn(),
        onReorder: vi.fn(),
      }),
    ),
  );

  const trailing = container.querySelector("[data-titlebar-trailing]");
  expect(trailing).not.toBeNull();
  const toggle = trailing!.querySelector<HTMLButtonElement>(
    'button[aria-label^="Toggle Session Sidebar"]',
  );
  expect(toggle).not.toBeNull();
  expect(toggle!.getAttribute("aria-expanded")).toBe("false");
  expect(toggle!.getAttribute("aria-controls")).toBe("workspace-panel");
  expect(toggle!.closest("[data-session-sidebar-toggle]")).not.toBeNull();
  act(() => toggle!.click());
  expect(onToggleSessionSidebar).toHaveBeenCalledOnce();
});

it("focuses the toggle that replaced the one just clicked", async () => {
  const holder = document.createElement("div");
  holder.setAttribute("data-session-sidebar-toggle", "");
  const button = document.createElement("button");
  button.id = "swapped-toggle";
  holder.append(button);
  document.body.append(holder);
  try {
    focusSessionSidebarToggle();
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
    expect(document.activeElement?.id).toBe("swapped-toggle");
  } finally {
    holder.remove();
  }
});

it("keeps the dock toggle above the panel, reporting it open", () => {
  act(() =>
    root.render(
      createElement(TitleBar, {
        tabs: [tab("active")],
        activeId: "active",
        cwd: "/project",
        sessionSidebarOpen: true,
        onToggleSidebar: vi.fn(),
        onToggleSessionSidebar: vi.fn(),
        onSelect: vi.fn(),
        onClose: vi.fn(),
        onCloseMany: vi.fn(),
        onReorder: vi.fn(),
      }),
    ),
  );

  const toggle = container.querySelector<HTMLButtonElement>(
    'button[aria-label^="Toggle Session Sidebar"]',
  );
  expect(toggle).not.toBeNull();
  expect(toggle!.getAttribute("aria-expanded")).toBe("true");
});

it("pairs the environment toggle with the dock toggle above the dock", () => {
  const onToggleEnvironment = vi.fn();
  const onToggleSessionSidebar = vi.fn();
  act(() =>
    root.render(
      createElement(TitleBar, {
        tabs: [tab("active")],
        activeId: "active",
        cwd: "/project",
        sessionSidebarOpen: true,
        environmentOpen: true,
        onToggleSidebar: vi.fn(),
        onToggleSessionSidebar,
        onToggleEnvironment,
        onSelect: vi.fn(),
        onClose: vi.fn(),
        onCloseMany: vi.fn(),
        onReorder: vi.fn(),
      }),
    ),
  );

  const environment = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Toggle Environment Panel"]',
  );
  const dock = container.querySelector<HTMLButtonElement>(
    'button[aria-label^="Toggle Session Sidebar"]',
  );
  expect(environment).not.toBeNull();
  expect(dock).not.toBeNull();
  expect(environment!.closest("[data-environment-toggle]")).not.toBeNull();
  expect(
    environment!.compareDocumentPosition(dock!) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(environment!.getAttribute("aria-expanded")).toBe("true");
  expect(dock!.getAttribute("aria-expanded")).toBe("true");

  act(() => environment!.click());
  expect(onToggleEnvironment).toHaveBeenCalledOnce();
  expect(onToggleSessionSidebar).not.toHaveBeenCalled();
  act(() => dock!.click());
  expect(onToggleSessionSidebar).toHaveBeenCalledOnce();
});

it.each([true, false])(
  "offers a separate session sidebar toggle when the project rail is %s",
  (projectRailOpen) => {
    const onToggleSidebar = vi.fn();
    const onToggleSessionSidebar = vi.fn();
    act(() =>
      root.render(
        createElement(TitleBar, {
          tabs: [tab("active")],
          activeId: "active",
          cwd: "/project",
          projectRailOpen,
          sessionSidebarOpen: false,
          onToggleSidebar,
          onToggleSessionSidebar,
          onSelect: vi.fn(),
          onClose: vi.fn(),
          onCloseMany: vi.fn(),
          onReorder: vi.fn(),
        }),
      ),
    );

    const toggle = container.querySelector<HTMLButtonElement>(
      'button[aria-label^="Toggle Session Sidebar"]',
    );
    expect(toggle).not.toBeNull();
    act(() => toggle?.click());
    expect(onToggleSessionSidebar).toHaveBeenCalledOnce();
    expect(onToggleSidebar).not.toHaveBeenCalled();
  },
);

it("keeps workspace and environment toggles visible in projectless general sessions", () => {
  const onToggleEnvironment = vi.fn();
  const onToggleSessionSidebar = vi.fn();
  act(() =>
    root.render(
      createElement(TitleBar, {
        tabs: [tab("active")],
        activeId: "active",
        cwd: "/Users/me/Library/Application Support/com.vibegrid.desktop/chats/s1",
        projectRailOpen: true,
        sessionSidebarOpen: false,
        environmentOpen: false,
        onToggleSidebar: vi.fn(),
        onToggleSessionSidebar,
        onToggleEnvironment,
        onSelect: vi.fn(),
        onClose: vi.fn(),
        onCloseMany: vi.fn(),
        onReorder: vi.fn(),
      }),
    ),
  );

  const environment = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Toggle Environment Panel"]',
  );
  const dock = container.querySelector<HTMLButtonElement>(
    'button[aria-label^="Toggle Session Sidebar"]',
  );
  expect(environment).not.toBeNull();
  expect(dock).not.toBeNull();

  act(() => environment!.click());
  expect(onToggleEnvironment).toHaveBeenCalledOnce();
  act(() => dock!.click());
  expect(onToggleSessionSidebar).toHaveBeenCalledOnce();
});
