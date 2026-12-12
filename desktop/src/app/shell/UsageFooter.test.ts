// @vitest-environment happy-dom
import { act, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UsageFooter } from "./UsageFooter";

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
});

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  container.remove();
  vi.unstubAllGlobals();
});

describe("UsageFooter terminal control", () => {
  async function openTerminalMenu() {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    const onToggle = vi.fn();
    root = createRoot(container);
    await act(async () => {
      root!.render(
        createElement(UsageFooter, {
          providers: [],
          terminals: [
            { id: "terminal-1", process: "npm", cwd: "/repo", label: "repo" },
            { id: "terminal-2", process: "vite", cwd: "/repo", label: "repo" },
          ],
          onToggleTerminal: onToggle,
          onNewTerminal: vi.fn(),
          projectTerminalActive: true,
          projectTerminalOpen: false,
        }),
      );
    });
    const trigger = container.querySelector<HTMLButtonElement>(
      '[aria-haspopup="menu"]',
    )!;
    await act(async () => trigger.click());
    const menu = document.querySelector<HTMLElement>(
      '[role="menu"][aria-label="Running terminals"]',
    )!;
    return { trigger, menu, onToggle };
  }

  it("replaces the generic terminal button with the live process control", () => {
    const markup = renderToStaticMarkup(
      createElement(UsageFooter, {
        providers: [],
        terminals: [
          {
            id: "terminal-1",
            process: "npm",
            cwd: "/repo",
            label: "repo",
          },
        ],
        terminalOpen: true,
        onToggleTerminal: vi.fn(),
        onNewTerminal: vi.fn(),
        onToggleProjectTerminal: vi.fn(),
        projectTerminalActive: true,
      }),
    );

    expect(markup).toContain(">npm</span>");
    expect(markup).not.toContain(">Terminal</span>");
    expect(markup.match(/<button/g)).toHaveLength(1);
  });

  it("keeps the generic terminal button when no process is running", () => {
    const markup = renderToStaticMarkup(
      createElement(UsageFooter, {
        providers: [],
        onNewTerminal: vi.fn(),
      }),
    );

    expect(markup).toContain(">Terminal</span>");
    expect(markup.match(/<button/g)).toHaveLength(1);
  });

  it("marks the terminal button pressed only while the dock is open", () => {
    const open = renderToStaticMarkup(
      createElement(UsageFooter, {
        providers: [],
        onNewTerminal: vi.fn(),
        onToggleProjectTerminal: vi.fn(),
        projectTerminalActive: true,
        projectTerminalOpen: true,
      }),
    );
    const collapsed = renderToStaticMarkup(
      createElement(UsageFooter, {
        providers: [],
        onNewTerminal: vi.fn(),
        onToggleProjectTerminal: vi.fn(),
        projectTerminalActive: true,
        projectTerminalOpen: false,
      }),
    );

    // Label still reflects "has terminals" in both states.
    expect(open).toContain('aria-label="Terminal"');
    expect(collapsed).toContain('aria-label="Terminal"');
    expect(open).toContain('aria-pressed="true"');
    expect(collapsed).toContain('aria-pressed="false"');
  });

  it("toggles the dock instead of only showing it", () => {
    const onToggleProjectTerminal = vi.fn();
    const onNewTerminal = vi.fn();
    root = createRoot(container);
    act(() =>
      root!.render(
        createElement(UsageFooter, {
          providers: [],
          onNewTerminal,
          onToggleProjectTerminal,
          projectTerminalActive: true,
          projectTerminalOpen: true,
        }),
      ),
    );

    const button = container.querySelector('button[aria-label="Terminal"]');
    expect(button).not.toBeNull();
    act(() => (button as HTMLButtonElement).click());
    expect(onToggleProjectTerminal).toHaveBeenCalledTimes(1);
    expect(onNewTerminal).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "handles a toggle-only caller when projectTerminalActive is %s",
    (projectTerminalActive) => {
      const onToggleProjectTerminal = vi.fn();
      root = createRoot(container);
      act(() =>
        root!.render(
          createElement(UsageFooter, {
            providers: [],
            onToggleProjectTerminal,
            projectTerminalActive,
          }),
        ),
      );

      const button = container.querySelector("button");
      expect(button).not.toBeNull();
      act(() => button!.click());
      expect(onToggleProjectTerminal).toHaveBeenCalledTimes(1);
    },
  );

  it("navigates the running-terminal menu with Arrow keys and Enter", async () => {
    const { trigger, menu, onToggle } = await openTerminalMenu();
    const items = Array.from(
      menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    );
    const firstId = items[0].id;
    const secondId = items[1].id;
    expect(document.activeElement).toBe(menu);
    expect(trigger.getAttribute("aria-controls")).toBe(menu.id);
    expect(menu.getAttribute("aria-activedescendant")).toBe(firstId);
    expect(items.map((item) => item.tabIndex)).toEqual([-1, -1]);

    await act(async () => {
      menu.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowDown",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(menu.getAttribute("aria-activedescendant")).toBe(secondId);

    await act(async () => {
      menu.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(onToggle).toHaveBeenCalledWith("terminal-2");
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("wraps arrow navigation and supports boundary keys and Space", async () => {
    const { trigger, menu, onToggle } = await openTerminalMenu();
    const items = Array.from(
      menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    );
    const firstId = items[0].id;
    const secondId = items[1].id;

    for (const [key, expectedId] of [
      ["End", secondId],
      ["ArrowDown", firstId],
      ["ArrowUp", secondId],
      ["Home", firstId],
    ] as const) {
      await act(async () => {
        menu.dispatchEvent(
          new KeyboardEvent("keydown", {
            key,
            bubbles: true,
            cancelable: true,
          }),
        );
      });
      expect(menu.getAttribute("aria-activedescendant")).toBe(expectedId);
    }

    await act(async () => {
      menu.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: " ",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(onToggle).toHaveBeenCalledWith("terminal-1");
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("dismisses the running-terminal menu without trapping Tab", async () => {
    const { trigger, menu } = await openTerminalMenu();
    const tab = new KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    });
    await act(async () => menu.dispatchEvent(tab));
    expect(tab.defaultPrevented).toBe(true);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("prefers creating a terminal when no project terminal is active", () => {
    const onNewTerminal = vi.fn();
    const onToggleProjectTerminal = vi.fn();
    root = createRoot(container);
    act(() =>
      root!.render(
        createElement(UsageFooter, {
          providers: [],
          onNewTerminal,
          onToggleProjectTerminal,
          projectTerminalActive: false,
        }),
      ),
    );

    const button = container.querySelector("button");
    expect(button).not.toBeNull();
    act(() => button!.click());
    expect(onNewTerminal).toHaveBeenCalledTimes(1);
    expect(onToggleProjectTerminal).not.toHaveBeenCalled();
  });
});

describe("UsageFooter custom statusline", () => {
  it("renders evaluated statusline content when configured and reacts to updates", async () => {
    const { saveCustomStatusline } = await import(
      "../../features/settings/model/statusline"
    );
    saveCustomStatusline("{provider} · {model} · {branch}");
    root = createRoot(container);
    await act(async () => {
      root!.render(
        createElement(UsageFooter, {
          providers: [],
          session: {
            id: "s1",
            harness: "claude",
            model: "claude-sonnet-4-5",
            branch: "feat/tier-1",
          },
          onOpenStatuslineSettings: vi.fn(),
        }),
      );
    });
    const el = container.querySelector("[data-custom-statusline]");
    expect(el?.textContent).toBe("Claude Code · claude-sonnet-4-5 · feat/tier-1");

    await act(async () => {
      saveCustomStatusline("");
    });
    expect(container.querySelector("[data-custom-statusline]")).toBeNull();
  });
});
