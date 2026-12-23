// @vitest-environment happy-dom
import { act } from "react";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./BrowserPaneView", () => ({
  BrowserPaneView: (props: {
    pane: { id: string; ownerSessionId?: string; tabs: unknown[]; activeTabId: string };
    visible: boolean;
    onAddTab: (paneId: string) => void;
    onCloseTab: (paneId: string, tabId: string) => void;
  }) =>
    createElement(
      "div",
      {
        "data-dock-browser": props.pane.id,
        "data-visible": String(props.visible),
        "data-owner": props.pane.ownerSessionId ?? "",
        "data-tabs": String(props.pane.tabs.length),
        "data-first-url": String(
          (props.pane.tabs[0] as { url?: string } | undefined)?.url ?? "",
        ),
      },
      createElement("button", {
        "data-close-tab": "1",
        onClick: () =>
          props.onCloseTab(props.pane.id, props.pane.activeTabId),
      }),
    ),
}));

import { DockBrowserPane } from "./DockBrowserPane";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

let container: HTMLDivElement;
let root: Root;

async function mount(props: {
  visible?: boolean;
  pageRequest?: { url: string };
  ownerSessionId?: string;
  onClosePane?: () => void;
} = {}) {
  await act(async () => {
    root.render(
      createElement(DockBrowserPane, {
        visible: props.visible ?? true,
        pageRequest: props.pageRequest,
        ownerSessionId: props.ownerSessionId,
        onClosePane: props.onClosePane ?? (() => {}),
      }),
    );
  });
}

beforeEach(() => {
  document.body.innerHTML = "";
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

describe("DockBrowserPane", () => {
  it("hosts one browser pane owned by the focused session", async () => {
    await mount({ ownerSessionId: "session-1" });
    const view = container.querySelector<HTMLElement>("[data-dock-browser]")!;
    expect(view).not.toBeNull();
    expect(view.dataset.visible).toBe("true");
    expect(view.dataset.owner).toBe("session-1");
    expect(view.dataset.tabs).toBe("1");
  });

  it("marks the pane hidden while another dock tab shows", async () => {
    await mount({ visible: false });
    expect(
      container
        .querySelector<HTMLElement>("[data-dock-browser]")!
        .dataset.visible,
    ).toBe("false");
  });

  it("opens a requested page in the initial browser tab", async () => {
    await mount({ pageRequest: { url: "https://example.com/docs" } });
    const view = container.querySelector<HTMLElement>("[data-dock-browser]")!;
    expect(view.dataset.firstUrl).toBe("https://example.com/docs");
  });

  it("closes the dock tab when the pane loses its last browser tab", async () => {
    const onClosePane = vi.fn();
    await mount({ onClosePane });
    await act(async () => {
      container.querySelector<HTMLButtonElement>("[data-close-tab]")!.click();
    });
    expect(onClosePane).toHaveBeenCalledTimes(1);
  });
});
