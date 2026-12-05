// @vitest-environment happy-dom
import { act } from "react";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./TerminalView", () => ({
  TerminalView: (props: { id: string; cwd: string; active: boolean }) =>
    createElement("div", {
      "data-dock-terminal": props.id,
      "data-cwd": props.cwd,
      "data-active": String(props.active),
    }),
}));

import { loadDockTerminals } from "../model/dockTerminal";
import { DockTerminalPane } from "./DockTerminalPane";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

let container: HTMLDivElement;
let root: Root;

function terminals(scope: ParentNode = container): HTMLElement[] {
  return Array.from(scope.querySelectorAll<HTMLElement>("[data-dock-terminal]"));
}

function tabButtons(scope: ParentNode = container): HTMLButtonElement[] {
  return Array.from(scope.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
}

async function mount(props: {
  projectPath?: string;
  visible?: boolean;
  onClosePane?: () => void;
} = {}) {
  await act(async () => {
    root.render(
      createElement(DockTerminalPane, {
        projectPath: props.projectPath ?? "/work/app",
        visible: props.visible ?? true,
        onClosePane: props.onClosePane ?? (() => {}),
      }),
    );
  });
  await act(async () => {});
}

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = "";
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

describe("DockTerminalPane", () => {
  it("opens one terminal for the project and marks it active", async () => {
    await mount();
    const views = terminals();
    expect(views).toHaveLength(1);
    expect(views[0].dataset.cwd).toBe("/work/app");
    expect(views[0].dataset.active).toBe("true");
    const tabs = tabButtons();
    expect(tabs).toHaveLength(1);
    expect(tabs[0].textContent).toContain("app");
  });

  it("adds another terminal without unmounting the first", async () => {
    await mount();
    const firstId = terminals()[0].dataset.dockTerminal;
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('[aria-label="New terminal"]')!
        .click();
    });
    const views = terminals();
    expect(views).toHaveLength(2);
    expect(views[0].dataset.dockTerminal).toBe(firstId);
    expect(views[0].dataset.active).toBe("false");
    expect(views[1].dataset.active).toBe("true");
    expect(tabButtons().map((tab) => tab.textContent)).toEqual([
      expect.stringContaining("app"),
      expect.stringContaining("app 2"),
    ]);
    expect(loadDockTerminals("/work/app").tabs).toHaveLength(2);
  });

  it("switches the active terminal on tab click, keeping both mounted", async () => {
    await mount();
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('[aria-label="New terminal"]')!
        .click();
    });
    await act(async () => {
      tabButtons()[0].click();
    });
    const views = terminals();
    expect(views).toHaveLength(2);
    expect(views[0].dataset.active).toBe("true");
    expect(views[1].dataset.active).toBe("false");
  });

  it("marks every terminal inactive while the pane is hidden", async () => {
    await mount({ visible: false });
    const views = terminals();
    expect(views).toHaveLength(1);
    expect(views[0].dataset.active).toBe("false");
  });

  it("closes a terminal tab and closes the pane when the last one goes", async () => {
    const onClosePane = vi.fn();
    await mount({ onClosePane });
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('[aria-label="New terminal"]')!
        .click();
    });
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('[aria-label="Close app 2"]')!
        .click();
    });
    expect(onClosePane).not.toHaveBeenCalled();
    expect(terminals()).toHaveLength(1);
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('[aria-label="Close app"]')!
        .click();
    });
    expect(onClosePane).toHaveBeenCalledTimes(1);
  });
});
