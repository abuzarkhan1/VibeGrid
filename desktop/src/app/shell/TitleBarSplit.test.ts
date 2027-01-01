// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveKeybindingOverride } from "../../features/settings/model/settings";
import { MOD, SHIFT } from "../../platform/tauri/platform";
import { TitleBar, type Tab } from "./TitleBar";

vi.mock("./WindowControls", () => ({ WindowControls: () => null }));

const SPLIT_RIGHT = `Split Pane Right (${MOD}D)`;
const SPLIT_DOWN = `Split Pane Down (${MOD}${SHIFT}D)`;

let container: HTMLDivElement;
let root: Root;

function tab(id: string, sessionCount = 1): Tab {
  return {
    id,
    project: "project",
    title: id,
    more: [],
    sessionCount,
    harnesses: [],
    busyHarnesses: [],
    files: sessionCount ? [] : ["file.ts"],
  };
}

function render(
  onSplit?: (dir: "right" | "down") => void,
  splitDisabled = false,
) {
  act(() =>
    root.render(
      createElement(TitleBar, {
        tabs: [
          { ...tab("active"), splitDisabled },
          tab("other", 2),
        ],
        activeId: "active",
        cwd: "/project",
        onToggleSidebar: vi.fn(),
        onSelect: vi.fn(),
        onClose: vi.fn(),
        onCloseMany: vi.fn(),
        onReorder: vi.fn(),
        onSplit,
      }),
    ),
  );
}

function toolbarButton(label: string) {
  return container.querySelector<HTMLButtonElement>(
    `button[aria-label="${label}"]`,
  );
}

function openMenu(tabId: string): HTMLElement {
  act(() => {
    container
      .querySelector(`[data-title-tab-id="${tabId}"] button`)!
      .dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
      );
  });
  return document.querySelector<HTMLElement>('[role="menu"]')!;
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
  vi.unstubAllGlobals();
});

describe("pane split controls", () => {
  it("removes disabled shortcut hints without disabling the split action", () => {
    const split = vi.fn();
    render(split);
    try {
      act(() => { saveKeybindingOverride("Pane: Split Right", { disabled: true }); });
      expect(toolbarButton(SPLIT_RIGHT)).toBeNull();
      act(() => toolbarButton("Split Pane Right")!.click());
      expect(split).toHaveBeenCalledWith("right");
    } finally {
      act(() => { saveKeybindingOverride("Pane: Split Right", {}); });
    }
    expect(toolbarButton(SPLIT_RIGHT)).not.toBeNull();
  });

  it("splits the active pane from the title bar", () => {
    const onSplit = vi.fn();
    render(onSplit);

    act(() => toolbarButton(SPLIT_RIGHT)!.click());
    expect(onSplit).toHaveBeenLastCalledWith("right");

    expect(container.querySelectorAll("[data-titlebar-pane-actions] button")).toHaveLength(1);
    expect(toolbarButton(SPLIT_DOWN)).toBeNull();
  });

  it("hides the split controls when the surface cannot split", () => {
    render();
    expect(toolbarButton(SPLIT_RIGHT)).toBeNull();
    expect(toolbarButton(SPLIT_DOWN)).toBeNull();
  });

  it("explains why a remote tab cannot split", () => {
    const onSplit = vi.fn();
    render(onSplit, true);
    const explanation =
      "Remote chats can’t be split yet. Open a local project to split panes.";

    const button = toolbarButton(SPLIT_RIGHT)!;
    expect(button).not.toBeNull();
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.title).toBe(explanation);
    act(() => button.click());
    expect(onSplit).not.toHaveBeenCalled();

    const menu = openMenu("active");
    const split = Array.from(menu.querySelectorAll("button")).find((button) =>
      button.textContent?.startsWith("Split Pane Right"),
    )!;
    expect(split.disabled || split.getAttribute("aria-disabled") === "true").toBe(
      true,
    );
  });

  it("disables split controls when the active tab is not mounted", () => {
    const onSplit = vi.fn();
    act(() =>
      root.render(
        createElement(TitleBar, {
          tabs: [tab("other")],
          activeId: "missing",
          cwd: "/project",
          onToggleSidebar: vi.fn(),
          onSelect: vi.fn(),
          onClose: vi.fn(),
          onCloseMany: vi.fn(),
          onReorder: vi.fn(),
          onSplit,
        }),
      ),
    );

    const button = toolbarButton(SPLIT_RIGHT)!;
    expect(button.getAttribute("aria-disabled")).toBe("true");
    act(() => button.click());
    expect(onSplit).not.toHaveBeenCalled();
  });

  it.each(["right", "down"] as const)(
    "keeps split %s in the active tab's context menu",
    (direction) => {
      const onSplit = vi.fn();
      render(onSplit);

      const label = direction === "right" ? "Split Pane Right" : "Split Pane Down";
      const menu = openMenu("active");
      const action = Array.from(menu.querySelectorAll("button")).find((button) =>
        button.textContent?.startsWith(label),
      );
      expect(action).toBeDefined();
      act(() => action!.click());
      expect(onSplit).toHaveBeenCalledWith(direction);
    },
  );

  it("keeps split actions off other tabs' menus", () => {
    render(vi.fn());
    const labels = Array.from(openMenu("other").querySelectorAll("button")).map(
      (button) => button.textContent ?? "",
    );
    expect(labels.some((label) => label.startsWith("Split Pane"))).toBe(false);
  });
});
