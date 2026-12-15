// @vitest-environment happy-dom
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The native child webview is not part of the React tree, so the only thing
 * that controls its lifetime is this chrome's effect graph. The commands it
 * sends are therefore the contract: opening must happen once per pane, a tab
 * switch may only toggle visibility, and only unmounting may destroy the view
 * (destroying it throws away the page's history and form state).
 */
const calls = vi.hoisted(
  () => [] as { cmd: string; args: Record<string, unknown> }[],
);

/** Every pane-state listener the chrome installs, so a test can emit one. */
const paneListeners = vi.hoisted(
  () => [] as ((event: { payload: Record<string, unknown> }) => void)[],
);

/** The agent-activity channel is a second listener with its own payload. */
const toolListeners = vi.hoisted(
  () => [] as ((event: { payload: Record<string, unknown> }) => void)[],
);

const TOOL_ACTIVITY_EVENT = "vibegrid://browser-tool-activity";

/** The save-offer channel carries pane, origin and username — never a password. */
const offerListeners = vi.hoisted(
  () => [] as ((event: { payload: Record<string, unknown> }) => void)[],
);

const OFFER_EVENT = "vibegrid://browser-vault-offer";

/** List or consent changes the host reports for one pane's page tools. */
const webmcpListeners = vi.hoisted(
  () => [] as ((event: { payload: Record<string, unknown> }) => void)[],
);

const WEBMCP_EVENT = "vibegrid://browser-webmcp";

/** Download requests and provenance are scoped to the pane that owns them. */
const downloadListeners = vi.hoisted(
  () => [] as ((event: { payload: Record<string, unknown> }) => void)[],
);

const DOWNLOAD_EVENT = "vibegrid://browser-download";

/** What the vault commands answer; each test sets only what it reads. */
const vault = vi.hoisted(() => ({
  status: undefined as unknown,
  fillReport: undefined as unknown,
}));

/** What the page-tools commands answer; a toggle reads `next`. */
const pageTools = vi.hoisted(() => ({
  state: undefined as unknown,
  next: undefined as unknown,
}));

const browserSnapshots = vi.hoisted(
  () => ({}) as Record<string, string | Promise<string>>,
);
const pendingBounds = vi.hoisted(
  () =>
    ({ paneId: null, promise: null }) as {
      paneId: string | null;
      promise: Promise<unknown> | null;
    },
);

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn((cmd: string, args?: Record<string, unknown>) => {
    calls.push({ cmd, args: args ?? {} });
    if (cmd === "browser_navigate") return Promise.resolve("https://example.com/");
    if (cmd === "browser_session_state") {
      return Promise.resolve({ access: true, takenOver: false });
    }
    if (cmd === "browser_vault_status") return Promise.resolve(vault.status);
    if (cmd === "browser_vault_fill") return Promise.resolve(vault.fillReport);
    if (cmd === "browser_vault_accept_capture") {
      return Promise.resolve(vault.status);
    }
    if (cmd === "browser_page_tools") return Promise.resolve(pageTools.state);
    if (cmd === "browser_set_page_tools") {
      return Promise.resolve(pageTools.next);
    }
    if (cmd === "browser_snapshot_url") {
      const paneId = String(args?.paneId);
      const snapshot = browserSnapshots[paneId];
      return snapshot instanceof Promise
        ? snapshot
        : Promise.resolve(snapshot ?? `https://${paneId}.example/current`);
    }
    if (cmd === "browser_set_bounds" && args?.paneId === pendingBounds.paneId)
      return pendingBounds.promise ?? Promise.resolve(undefined);
    return Promise.resolve(undefined);
  }),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(
    (
      name: string,
      handler: (event: { payload: Record<string, unknown> }) => void,
    ) => {
      (name === TOOL_ACTIVITY_EVENT
        ? toolListeners
        : name === OFFER_EVENT
          ? offerListeners
          : name === WEBMCP_EVENT
            ? webmcpListeners
            : name === DOWNLOAD_EVENT
              ? downloadListeners
              : paneListeners
      ).push(handler);
      return Promise.resolve(() => {});
    },
  ),
}));

import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { beginLayoutTransition } from "../../../shared/lib/layoutTransition";
import { updateBrowserTab, type BrowserPane } from "../model/layout";
import { BrowserPaneView } from "./BrowserPaneView";

const pane: BrowserPane = {
  id: "pane-1",
  ownerSessionId: "session-1",
  tabs: [{ id: "tab-1", url: "about:blank", title: "" }],
  activeTabId: "tab-1",
};

const twoTabs: BrowserPane = {
  id: "pane-1",
  ownerSessionId: "session-1",
  tabs: [
    { id: "tab-1", url: "https://one.example/", title: "" },
    { id: "tab-2", url: "https://two.example/", title: "" },
  ],
  activeTabId: "tab-2",
};

const fourTabs: BrowserPane = {
  id: "pane-1",
  ownerSessionId: "session-1",
  tabs: [
    { id: "tab-1", url: "https://one.example/", title: "" },
    { id: "tab-2", url: "https://two.example/", title: "" },
    { id: "tab-3", url: "https://three.example/", title: "" },
    { id: "tab-4", url: "https://four.example/", title: "" },
  ],
  activeTabId: "tab-4",
};

const actions = {
  onFocus: vi.fn(),
  onClose: vi.fn(),
  onTabChange: vi.fn(),
  onAddTab: vi.fn(),
  onCloseTab: vi.fn(),
  onActivateTab: vi.fn(),
};

let root: Root | null = null;
let host: HTMLElement;

function view(nextPane: BrowserPane, visible: boolean) {
  return createElement(BrowserPaneView, {
    pane: nextPane,
    visible,
    focused: true,
    ...actions,
  });
}

/** The open effect awaits the command, so settle the microtask queue. */
async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function mount(nextPane: BrowserPane, visible: boolean) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(view(nextPane, visible));
  });
  await settle();
}

async function rerender(nextPane: BrowserPane, visible: boolean) {
  await act(async () => {
    root!.render(view(nextPane, visible));
  });
  await settle();
}

async function unmount() {
  await act(async () => {
    root!.unmount();
  });
  root = null;
}

function cmds(name: string) {
  return calls.filter((call) => call.cmd === name);
}

function lastVisible(): unknown {
  const sent = cmds("browser_set_visible");
  return sent.length ? sent[sent.length - 1].args.visible : undefined;
}

/** The last visibility sent for one native view, keyed by its tab id. */
function visibleFor(paneId: string): unknown {
  const sent = cmds("browser_set_visible").filter(
    (call) => call.args.paneId === paneId,
  );
  return sent.length ? sent[sent.length - 1].args.visible : undefined;
}

function click(target: Element | null | undefined) {
  expect(target).toBeTruthy();
  return act(async () => {
    (target as HTMLElement).click();
  });
}

async function emitPaneState(payload: Record<string, unknown>) {
  await act(async () => {
    for (const listener of paneListeners) listener({ payload });
  });
}

async function emitToolActivity(payload: Record<string, unknown>) {
  await act(async () => {
    for (const listener of toolListeners) listener({ payload });
  });
}

async function emitOffer(payload: Record<string, unknown>) {
  await act(async () => {
    for (const listener of offerListeners) listener({ payload });
  });
}

async function emitWebMcp(payload: Record<string, unknown>) {
  await act(async () => {
    for (const listener of webmcpListeners) listener({ payload });
  });
}

async function emitDownload(payload: Record<string, unknown>) {
  await act(async () => {
    for (const listener of downloadListeners) listener({ payload });
  });
}

function downloadEvent(overrides: Record<string, unknown> = {}) {
  return {
    requestId: "download-1",
    pane: "tab-1",
    url: "https://example.com/export.csv",
    sourceUrl: "https://example.com/reports",
    filename: "export.csv",
    phase: "requested",
    ...overrides,
  };
}

/** The host's list payload for one tab, with both kinds of page tool. */
function toolsState(overrides: Record<string, unknown> = {}) {
  return {
    pane: "tab-1",
    origin: "https://shop.example",
    enabled: false,
    tools: [
      {
        name: "lookup",
        title: "Look up an order",
        description: "Find an order by number.",
        readOnlyHint: true,
        consequentialHint: false,
      },
      {
        name: "refund",
        title: "Refund an order",
        description: "Refund a payment.",
        readOnlyHint: false,
        consequentialHint: true,
      },
    ],
    dropped: 0,
    truncated: false,
    untrusted: true,
    lastError: null,
    ...overrides,
  };
}

type Frame = { left: number; top: number; width: number; height: number };

let frame: Frame = { left: 0, top: 0, width: 0, height: 0 };

/**
 * happy-dom has no layout, so the frame is given: a pane that is sliding in
 * reports a different rect on every animation frame while the content box it
 * was born with stays the same size.
 */
function stubFrame(next: Frame) {
  frame = next;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () =>
      ({
        x: frame.left,
        y: frame.top,
        left: frame.left,
        top: frame.top,
        right: frame.left + frame.width,
        bottom: frame.top + frame.height,
        width: frame.width,
        height: frame.height,
        toJSON: () => ({}),
      }) as DOMRect,
  );
}

beforeEach(() => {
  calls.length = 0;
  paneListeners.length = 0;
  toolListeners.length = 0;
  offerListeners.length = 0;
  webmcpListeners.length = 0;
  downloadListeners.length = 0;
  vault.status = undefined;
  vault.fillReport = undefined;
  pageTools.state = undefined;
  pageTools.next = undefined;
  pendingBounds.paneId = null;
  pendingBounds.promise = null;
  for (const key of Object.keys(browserSnapshots)) delete browserSnapshots[key];
  for (const spy of Object.values(actions)) spy.mockClear();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  // happy-dom has no layout and no observer loop; the component only needs the
  // callback shape to install them.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  host?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("browser pane chrome", () => {
  it("opens the native view once per tab, with its owner and url", async () => {
    await mount(pane, true);

    const opened = cmds("browser_open_pane");
    expect(opened).toHaveLength(1);
    expect(opened[0].args).toMatchObject({
      paneId: "tab-1",
      sessionId: "session-1",
      url: "about:blank",
    });
  });

  it("keeps the native view open across a pane visibility change and only toggles visibility", async () => {
    await mount(pane, true);
    calls.length = 0;

    await rerender(pane, false);
    expect(cmds("browser_close_pane")).toHaveLength(0);
    expect(cmds("browser_open_pane")).toHaveLength(0);
    expect(lastVisible()).toBe(false);

    await rerender(pane, true);
    expect(cmds("browser_close_pane")).toHaveLength(0);
    expect(lastVisible()).toBe(true);
  });

  it("does not close or reopen when the tab's url prop changes", async () => {
    await mount(pane, true);
    calls.length = 0;

    await rerender(
      { ...pane, tabs: [{ ...pane.tabs[0], url: "https://example.com/" }] },
      true,
    );

    expect(cmds("browser_close_pane")).toHaveLength(0);
    expect(cmds("browser_open_pane")).toHaveLength(0);
  });

  it("reports bounds only after the native view exists, so none are dropped", async () => {
    await mount(pane, true);

    const opened = calls.findIndex((call) => call.cmd === "browser_open_pane");
    const bounded = calls.findIndex((call) => call.cmd === "browser_set_bounds");
    expect(opened).toBeGreaterThanOrEqual(0);
    expect(bounded).toBeGreaterThan(opened);
    expect(cmds("browser_set_bounds")[0].args).toMatchObject({ paneId: "tab-1" });
    expect(cmds("browser_set_bounds")[0].args.rect).toMatchObject({
      width: expect.any(Number),
      height: expect.any(Number),
    });
  });

  it("ignores a bounds rejection that arrives after its tab closes", async () => {
    let rejectBounds!: (reason: Error) => void;
    pendingBounds.paneId = "tab-2";
    pendingBounds.promise = new Promise((_, reject) => {
      rejectBounds = reject;
    });
    await mount(twoTabs, true);

    await rerender(
      { ...twoTabs, tabs: [twoTabs.tabs[0]], activeTabId: "tab-1" },
      true,
    );
    await act(async () => {
      rejectBounds(new Error("That browser pane is not open"));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(host.querySelector('[role="alert"]')?.textContent ?? "").not.toContain(
      "That browser pane is not open",
    );
  });

  it("places the page in the settled frame after the entry slide ends", async () => {
    // A pane enters with a slide. Its content is pinned to the final size for
    // the duration, so only its position changes: a resize observer never
    // fires, and a report taken while it moves is the one that sticks. The
    // view must be revealed once, at the frame the pane ends on.
    const end = beginLayoutTransition();
    stubFrame({ left: 1302, top: 114, width: 849, height: 900 });
    await mount(pane, true);
    await settle();

    frame = { left: 1070, top: 114, width: 849, height: 900 };
    await act(async () => {
      end();
    });
    await settle();

    expect(cmds("browser_set_bounds").at(-1)?.args.rect).toEqual({
      x: 1070,
      y: 114,
      width: 849,
      height: 900,
    });
    const visibilities = cmds("browser_set_visible").map(
      (call) => call.args.visible,
    );
    expect(visibilities.at(-1)).toBe(true);
    // The mid-slide frame is never shown, so only the settle may reveal it.
    expect(visibilities.filter((visible) => visible === true)).toHaveLength(1);
  });

  it("reports bounds in window points, so page zoom does not shrink the view", async () => {
    // UI scale is the main webview's page zoom, so one CSS pixel is `scale`
    // window points. getBoundingClientRect answers in CSS pixels; the host
    // places child views in points. Reported raw, every rect lands at
    // 1/scale of its pane and spills outside it.
    localStorage.setItem("vibegrid.uiScale", "1.1");
    try {
      stubFrame({ left: 1000, top: 120, width: 500, height: 800 });
      await mount(pane, true);

      const expected = { x: 1100, y: 132, width: 550, height: 880 };
      expect(cmds("browser_open_pane")[0].args.rect).toEqual(expected);
      expect(cmds("browser_set_bounds").at(-1)?.args.rect).toEqual(expected);
    } finally {
      localStorage.removeItem("vibegrid.uiScale");
    }
  });

  it("closes the native view only when the chrome unmounts", async () => {
    await mount(pane, true);
    calls.length = 0;

    await unmount();

    const closed = cmds("browser_close_pane");
    expect(closed).toHaveLength(1);
    expect(closed[0].args).toMatchObject({ paneId: "tab-1" });
  });

  it("closes without touching annotation scripting when annotate mode is off", async () => {
    await mount(pane, true);
    calls.length = 0;

    await unmount();

    // The stop command evaluates script inside the pane, and the pane close
    // must never queue a round trip to the page it is tearing down.
    expect(cmds("browser_annotate_stop")).toHaveLength(0);
  });

  it("drops the in-page overlay when the chrome unmounts mid-annotate", async () => {
    await mount(pane, true);
    await click(host.querySelector('[aria-label="Annotate elements"]'));
    await settle();
    calls.length = 0;

    await unmount();

    const stopped = cmds("browser_annotate_stop");
    expect(stopped).toHaveLength(1);
    expect(stopped[0].args).toMatchObject({ sessionId: "session-1" });
  });

  it("hides the native view while the access popover covers it, then restores it", async () => {
    await mount(pane, true);
    calls.length = 0;

    await click(host.querySelector('[aria-label="Browser access"]'));
    await settle();
    expect(lastVisible()).toBe(false);
    expect(cmds("browser_close_pane")).toHaveLength(0);
    expect(cmds("browser_open_pane")).toHaveLength(0);

    const handBack = Array.from(host.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Take over"),
    );
    await click(handBack);
    await settle();

    expect(lastVisible()).toBe(true);
    expect(cmds("browser_close_pane")).toHaveLength(0);
    expect(cmds("browser_open_pane")).toHaveLength(0);
  });

  it("spins the reload control while the page is loading", async () => {
    await mount(
      { ...pane, tabs: [{ ...pane.tabs[0], url: "https://example.com/" }] },
      true,
    );
    const reload = host.querySelector('[aria-label="Reload"]');
    expect(reload?.getAttribute("aria-busy")).not.toBe("true");

    await emitPaneState({ pane: "tab-1", loading: true });
    expect(reload?.getAttribute("aria-busy")).toBe("true");

    await emitPaneState({ pane: "tab-1", loading: false });
    expect(reload?.getAttribute("aria-busy")).not.toBe("true");
  });

  it("shows a lock only for a secure page", async () => {
    const secure = {
      ...pane,
      tabs: [{ ...pane.tabs[0], url: "https://example.com/" }],
    };
    await mount(secure, true);
    expect(
      host.querySelector("[data-connection]")?.getAttribute("data-connection"),
    ).toBe("secure");

    await rerender(
      { ...pane, tabs: [{ ...pane.tabs[0], url: "http://localhost:3000/" }] },
      true,
    );
    expect(
      host.querySelector("[data-connection]")?.getAttribute("data-connection"),
    ).toBe("insecure");

    await rerender(pane, true);
    expect(
      host.querySelector("[data-connection]")?.getAttribute("data-connection"),
    ).toBe("none");
  });

  it("closes the access popover on Escape and restores the view", async () => {
    await mount(pane, true);
    await click(host.querySelector('[aria-label="Browser access"]'));
    await settle();
    expect(host.textContent).toContain("Take over control");
    calls.length = 0;

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    await settle();

    expect(host.textContent).not.toContain("Take over control");
    expect(lastVisible()).toBe(true);
  });

  it("closes the access popover when the pointer goes down outside it", async () => {
    await mount(pane, true);
    const trigger = host.querySelector('[aria-label="Browser access"]');
    await click(trigger);
    await settle();
    expect(trigger?.getAttribute("aria-expanded")).toBe("true");

    await act(async () => {
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    await settle();

    expect(host.textContent).not.toContain("Take over control");
    expect(trigger?.getAttribute("aria-expanded")).toBe("false");
  });

  it("shows the browser tool the agent is running on this tab", async () => {
    await mount(pane, true);

    await emitToolActivity({
      pane: "tab-1",
      tool: "browser_click",
      active: true,
    });
    const chip = host.querySelector('[data-agent-activity="click"]');
    expect(chip).toBeTruthy();
    expect(chip?.textContent).toContain("Agent");
    expect(chip?.textContent).toContain("click");

    await emitToolActivity({
      pane: "tab-1",
      tool: "browser_click",
      active: false,
    });
    expect(host.querySelector("[data-agent-activity]")).toBeNull();
  });

  it("ignores tool activity reported for another tab", async () => {
    await mount(pane, true);

    await emitToolActivity({
      pane: "tab-2",
      tool: "browser_snapshot",
      active: true,
    });

    expect(host.querySelector("[data-agent-activity]")).toBeNull();
  });

  it("lists the page's registered tools when the access popover opens", async () => {
    pageTools.state = toolsState();
    await mount(pane, true);
    expect(cmds("browser_page_tools")).toHaveLength(0);

    await click(host.querySelector('[aria-label="Browser access"]'));
    await settle();

    const requested = cmds("browser_page_tools");
    expect(requested).toHaveLength(1);
    expect(requested[0].args).toEqual({ paneId: "tab-1" });
    const section = host.querySelector('[data-browser-page-tools="tab-1"]');
    expect(section?.textContent).toContain("Page tools");
    expect(section?.textContent).toContain("https://shop.example");
    expect(section?.textContent).toContain("lookup");
    expect(section?.textContent).toContain("refund");
    // A tool that may change state carries its badge, so consent is informed.
    expect(section?.textContent).toContain("Changes");
    expect(section?.textContent).toContain("2");
  });

  it("turns page tools on for the tab the popover belongs to", async () => {
    pageTools.state = toolsState();
    pageTools.next = toolsState({ enabled: true });
    await mount(pane, true);
    await click(host.querySelector('[aria-label="Browser access"]'));
    await settle();

    const toggle = Array.from(host.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Turn page tools on"),
    );
    await click(toggle);
    await settle();

    const sent = cmds("browser_set_page_tools");
    expect(sent).toHaveLength(1);
    expect(sent[0].args).toEqual({ paneId: "tab-1", enabled: true });
    expect(host.textContent).toContain("Turn page tools off");
  });

  it("refreshes the page tools only for the tab the host names", async () => {
    pageTools.state = toolsState({ tools: [] });
    await mount(pane, true);
    await click(host.querySelector('[aria-label="Browser access"]'));
    await settle();
    expect(host.textContent).not.toContain("lookup");

    const section = () =>
      host.querySelector('[data-browser-page-tools="tab-1"]')?.textContent;
    await emitWebMcp({ ...toolsState(), pane: "tab-2" });
    expect(section()).not.toContain("lookup");

    await emitWebMcp(toolsState({ dropped: 2 }));
    expect(section()).toContain("lookup");
    expect(section()).toContain("2 malformed tool reports were refused");
  });
});

describe("browser tab lifecycle", () => {
  function evictions(tabId: string) {
    return actions.onTabChange.mock.calls.filter(
      ([, changedTabId, patch]) =>
        changedTabId === tabId && patch.evicted === true,
    );
  }

  it("snapshots and evicts only the excess background residents", async () => {
    await mount(fourTabs, true);

    expect(cmds("browser_snapshot_url").map((call) => call.args.paneId)).toEqual([
      "tab-1",
    ]);
    expect(evictions("tab-1")).toEqual([
      ["pane-1", "tab-1", { url: "https://tab-1.example/current", evicted: true }],
    ]);
    expect(evictions("tab-2")).toEqual([]);
    expect(evictions("tab-3")).toEqual([]);
    expect(evictions("tab-4")).toEqual([]);

    await rerender(
      updateBrowserTab(fourTabs, "tab-1", {
        url: "https://tab-1.example/current",
        evicted: true,
      }),
      true,
    );
    expect(host.querySelector('[data-browser-surface="tab-1"]')).toBeNull();
    expect(host.querySelector('[data-browser-surface="tab-2"]')).toBeTruthy();
    expect(cmds("browser_close_pane").map((call) => call.args.paneId)).toEqual([
      "tab-1",
    ]);
  });

  it("restores an active evicted tab from its stored safe url", async () => {
    const evicted = updateBrowserTab(pane, "tab-1", {
      url: "https://example.com/restored",
      evicted: true,
    });
    await mount(evicted, true);

    expect(cmds("browser_open_pane")).toEqual([]);
    expect(actions.onTabChange).toHaveBeenCalledWith("pane-1", "tab-1", {
      evicted: false,
    });

    await rerender(updateBrowserTab(evicted, "tab-1", { evicted: false }), true);
    expect(cmds("browser_open_pane")[0].args).toMatchObject({
      paneId: "tab-1",
      url: "https://example.com/restored",
    });
  });

  it("rechecks activity after an asynchronous snapshot before evicting", async () => {
    let resolveSnapshot!: (url: string) => void;
    browserSnapshots["tab-1"] = new Promise<string>((resolve) => {
      resolveSnapshot = resolve;
    });
    await mount(fourTabs, true);
    expect(cmds("browser_snapshot_url").map((call) => call.args.paneId)).toEqual([
      "tab-1",
    ]);

    await rerender({ ...fourTabs, activeTabId: "tab-1" }, true);
    await act(async () => {
      resolveSnapshot("https://one.example/new-current");
    });
    await settle();

    expect(evictions("tab-1")).toEqual([]);
    expect(cmds("browser_close_pane").map((call) => call.args.paneId)).not.toContain(
      "tab-1",
    );
  });

  it("pins only the named tab from the strip", async () => {
    await mount(twoTabs, true);

    await click(host.querySelector('[aria-label="Pin tab: one.example"]'));

    expect(actions.onTabChange).toHaveBeenCalledTimes(1);
    expect(actions.onTabChange).toHaveBeenCalledWith("pane-1", "tab-1", {
      pinned: true,
    });
  });

  it("protects a pinned background tab until it is unpinned", async () => {
    const pinned = updateBrowserTab(fourTabs, "tab-1", { pinned: true });
    await mount(pinned, true);
    expect(cmds("browser_snapshot_url")).toEqual([]);

    await click(host.querySelector('[aria-label="Unpin tab: one.example"]'));
    expect(actions.onTabChange).toHaveBeenCalledWith("pane-1", "tab-1", {
      pinned: false,
    });

    await rerender(fourTabs, true);
    expect(cmds("browser_snapshot_url").map((call) => call.args.paneId)).toEqual([
      "tab-1",
    ]);
    expect(evictions("tab-1")).toHaveLength(1);
  });

  it("protects background tabs with downloads or agent actions", async () => {
    let resolveSnapshot!: (url: string) => void;
    browserSnapshots["tab-1"] = new Promise<string>((resolve) => {
      resolveSnapshot = resolve;
    });
    await mount(fourTabs, true);
    await emitToolActivity({
      pane: "tab-1",
      tool: "browser_click",
      active: true,
    });
    await emitDownload(downloadEvent({ pane: "tab-2" }));
    await act(async () => {
      resolveSnapshot("https://one.example/current");
    });
    await settle();

    expect(cmds("browser_snapshot_url").map((call) => call.args.paneId)).toEqual([
      "tab-1",
    ]);
    expect(evictions("tab-1")).toEqual([]);
    expect(evictions("tab-2")).toEqual([]);
    expect(evictions("tab-3")).toEqual([]);
    expect(evictions("tab-4")).toEqual([]);
  });

  it("uses newest-first recency when choosing a background tab to evict", async () => {
    await mount(twoTabs, true);
    await rerender({ ...twoTabs, activeTabId: "tab-1" }, true);
    await rerender(
      {
        ...fourTabs,
        tabs: [
          fourTabs.tabs[0],
          fourTabs.tabs[1],
          { id: "tab-3", url: "https://three.example/", title: "" },
          { id: "tab-4", url: "https://four.example/", title: "" },
        ],
        activeTabId: "tab-1",
      },
      true,
    );

    expect(cmds("browser_snapshot_url").map((call) => call.args.paneId)).toEqual([
      "tab-2",
    ]);
    expect(evictions("tab-2")).toHaveLength(1);
  });
});

describe("browser download consent", () => {
  function requests() {
    return host.querySelectorAll('[data-browser-download-request="download-1"]');
  }

  it("hides the native view until an explicit save starts", async () => {
    await mount(pane, true);
    calls.length = 0;

    await emitDownload(downloadEvent());

    expect(requests()).toHaveLength(1);
    expect(requests()[0].textContent).toContain("export.csv");
    expect(requests()[0].textContent).toContain("https://example.com");
    expect(visibleFor("tab-1")).toBe(false);
    expect(cmds("browser_close_pane")).toHaveLength(0);

    await click(host.querySelector('[aria-label="Save download"]'));
    expect(cmds("browser_approve_download").at(-1)?.args).toEqual({
      requestId: "download-1",
      paneId: "tab-1",
    });

    await emitDownload(
      downloadEvent({
        phase: "started",
        destination: "/Users/ada/Downloads/export.csv",
      }),
    );
    expect(requests()).toHaveLength(0);
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      "Download started",
    );
    expect(visibleFor("tab-1")).toBe(true);
  });

  it("cancels one request and restores the view only after the host confirms", async () => {
    await mount(pane, true);
    await emitDownload(downloadEvent());
    calls.length = 0;

    await click(host.querySelector('[aria-label="Cancel download"]'));
    expect(cmds("browser_cancel_download").at(-1)?.args).toEqual({
      requestId: "download-1",
      paneId: "tab-1",
    });
    expect(requests()).toHaveLength(1);

    await emitDownload(downloadEvent({ phase: "dismissed" }));
    expect(requests()).toHaveLength(0);
    expect(visibleFor("tab-1")).toBe(true);
  });

  it("keeps a background tab's request out of the active chrome", async () => {
    await mount(twoTabs, true);

    await emitDownload(downloadEvent({ pane: "tab-1" }));
    expect(requests()).toHaveLength(0);
    expect(visibleFor("tab-2")).toBe(true);

    await rerender({ ...twoTabs, activeTabId: "tab-1" }, true);
    expect(requests()).toHaveLength(1);
    expect(visibleFor("tab-1")).toBe(false);
    expect(visibleFor("tab-2")).toBe(false);
  });

  it("shows completion provenance and refuses a failed download visibly", async () => {
    await mount(pane, true);
    await emitDownload(downloadEvent());
    await emitDownload(
      downloadEvent({
        phase: "completed",
        destination: "/Users/ada/Downloads/export.csv",
      }),
    );

    expect(requests()).toHaveLength(0);
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      "Download complete",
    );
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      "export.csv",
    );

    await emitDownload(
      downloadEvent({
        requestId: "download-2",
        phase: "failed",
        error: "The file could not be saved.",
      }),
    );
    const alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Download failed");
    expect(alert?.textContent).toContain("The file could not be saved.");
    expect(visibleFor("tab-1")).toBe(true);
  });
});

describe("browser tab strip", () => {
  it("opens each tab's native view under its own id", async () => {
    await mount(twoTabs, true);

    const opened = cmds("browser_open_pane");
    expect(opened.map((call) => call.args.paneId)).toEqual(["tab-1", "tab-2"]);
    expect(opened.map((call) => call.args.url)).toEqual([
      "https://one.example/",
      "https://two.example/",
    ]);
    expect(visibleFor("tab-1")).toBe(false);
    expect(visibleFor("tab-2")).toBe(true);
  });

  it("renders a tab per page and marks the active one", async () => {
    await mount(twoTabs, true);

    const tabs = host.querySelectorAll<HTMLElement>('[role="tab"]');
    expect(tabs).toHaveLength(2);
    expect(tabs[0].getAttribute("aria-selected")).toBe("false");
    expect(tabs[1].getAttribute("aria-selected")).toBe("true");
    expect(tabs[0].textContent).toContain("one.example");
    expect(tabs[1].textContent).toContain("two.example");
  });

  it("labels a tab with its page title once one is known", async () => {
    const titled = {
      ...twoTabs,
      tabs: [{ ...twoTabs.tabs[0], title: "One" }, twoTabs.tabs[1]],
    };
    await mount(titled, true);

    expect(host.querySelectorAll('[role="tab"]')[0].textContent).toContain("One");
  });

  it("shows the active tab's address and follows a switch", async () => {
    await mount(twoTabs, true);
    const input = host.querySelector<HTMLInputElement>(
      'input[aria-label="Address"]',
    );
    expect(input?.value).toBe("https://two.example/");

    await rerender({ ...twoTabs, activeTabId: "tab-1" }, true);
    expect(input?.value).toBe("https://one.example/");
  });

  it("switches visibility without tearing either native view down", async () => {
    await mount(twoTabs, true);
    calls.length = 0;

    await rerender({ ...twoTabs, activeTabId: "tab-1" }, true);

    expect(cmds("browser_close_pane")).toHaveLength(0);
    expect(cmds("browser_open_pane")).toHaveLength(0);
    expect(visibleFor("tab-1")).toBe(true);
    expect(visibleFor("tab-2")).toBe(false);
  });

  it("commands the active tab's page, not the first tab's", async () => {
    await mount(twoTabs, true);
    calls.length = 0;

    await click(host.querySelector('[aria-label="Reload"]'));
    await click(host.querySelector('[aria-label="Back"]'));

    expect(cmds("browser_reload")[0].args).toMatchObject({ paneId: "tab-2" });
    expect(cmds("browser_back")[0].args).toMatchObject({ paneId: "tab-2" });
  });

  it("navigates the active tab from the address bar", async () => {
    await mount(twoTabs, true);
    const input = host.querySelector<HTMLInputElement>(
      'input[aria-label="Address"]',
    )!;
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;
      setValue?.call(input, "https://three.example/");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    await settle();

    expect(cmds("browser_navigate").at(-1)?.args).toMatchObject({
      paneId: "tab-2",
      url: "https://three.example/",
    });
    // The command resolves the final address; the tab model records it.
    expect(actions.onTabChange).toHaveBeenCalledWith("pane-1", "tab-2", {
      url: "https://example.com/",
    });
  });

  it("reports page url and title changes for the tab that changed", async () => {
    await mount(twoTabs, true);

    await emitPaneState({
      pane: "tab-1",
      url: "https://one.example/a",
      title: "A",
    });

    expect(actions.onTabChange).toHaveBeenCalledWith("pane-1", "tab-1", {
      url: "https://one.example/a",
    });
    expect(actions.onTabChange).toHaveBeenCalledWith("pane-1", "tab-1", {
      title: "A",
    });
    expect(cmds("browser_open_pane")).toHaveLength(2);
  });

  it("adds a tab from the strip", async () => {
    await mount(pane, true);

    await click(host.querySelector('[aria-label="New browser tab"]'));

    expect(actions.onAddTab).toHaveBeenCalledWith("pane-1");
  });

  it("activates a tab when its strip button is clicked", async () => {
    await mount(twoTabs, true);

    await click(host.querySelectorAll('[role="tab"]')[0]);

    expect(actions.onActivateTab).toHaveBeenCalledWith("pane-1", "tab-1");
  });

  it("closes a tab from the strip without closing the pane", async () => {
    await mount(twoTabs, true);

    await click(host.querySelector('[aria-label="Close tab: two.example"]'));

    expect(actions.onCloseTab).toHaveBeenCalledWith("pane-1", "tab-2");
    expect(actions.onClose).not.toHaveBeenCalled();
  });

  it("closes one native view per tab on unmount", async () => {
    await mount(twoTabs, true);
    calls.length = 0;

    await unmount();

    expect(
      cmds("browser_close_pane").map((call) => call.args.paneId),
    ).toEqual(["tab-1", "tab-2"]);
  });
});

describe("browser vault fill", () => {
  const loginTwo = {
    id: "login-two",
    origin: "https://two.example",
    username: "ada@two.example",
    label: null,
    createdAt: 1,
    updatedAt: 1,
  };
  const loginOne = {
    id: "login-one",
    origin: "https://one.example",
    username: "ada@one.example",
    label: "Work",
    createdAt: 2,
    updatedAt: 2,
  };
  const loginLookalike = {
    id: "login-lookalike",
    origin: "https://two.example.evil.test",
    username: "ada@evil.test",
    label: null,
    createdAt: 3,
    updatedAt: 3,
  };

  function status(logins: unknown[]) {
    return {
      protection: { configured: true, locked: false, osProtected: true },
      settings: { offerSave: true, autosave: false },
      logins,
      ready: true,
    };
  }

  async function openLogins() {
    await click(host.querySelector('[aria-label="Saved logins"]'));
    await settle();
  }

  function loginRow(username: string) {
    return [...host.querySelectorAll("button")].find((button) =>
      button.textContent?.includes(username),
    );
  }

  it("offers only the active page's exact-origin logins and fills one", async () => {
    vault.status = status([loginTwo, loginOne, loginLookalike]);
    vault.fillReport = { filledUsername: true, filledPassword: true };
    await mount(twoTabs, true);

    await openLogins();

    const text = host.textContent ?? "";
    expect(text).toContain("ada@two.example");
    expect(text).not.toContain("ada@one.example");
    expect(text).not.toContain("ada@evil.test");

    await click(loginRow("ada@two.example"));

    expect(cmds("browser_vault_fill").map((call) => call.args)).toEqual([
      { paneId: "tab-2", id: "login-two" },
    ]);
    expect(loginRow("ada@two.example")).toBeUndefined();
  });

  it("says so when the page has no password field", async () => {
    vault.status = status([loginTwo]);
    vault.fillReport = { filledUsername: false, filledPassword: false };
    await mount(twoTabs, true);
    await openLogins();

    await click(loginRow("ada@two.example"));
    await settle();

    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      "This page has no password field to fill.",
    );
  });

  it("points to Settings when the vault is locked instead of claiming no logins", async () => {
    vault.status = {
      protection: { configured: true, locked: true, osProtected: true },
      settings: { offerSave: true, autosave: false },
      logins: [],
      ready: false,
    };
    await mount(twoTabs, true);
    await openLogins();

    const text = host.textContent ?? "";
    expect(text).toContain("Vault is locked. Unlock it in Settings.");
    expect(text).not.toContain("No saved logins for this site.");
  });
});

describe("browser vault save offer", () => {
  function snapshot(logins: unknown[]) {
    return {
      protection: { configured: true, locked: false, osProtected: true },
      settings: { offerSave: true, autosave: false },
      logins,
      ready: true,
    };
  }

  function offerBanner() {
    return host.querySelector('[aria-label="Save offered login"]');
  }

  it("shows the captured sign-in for the active tab", async () => {
    await mount(twoTabs, true);

    await emitOffer({
      pane: "tab-2",
      origin: "https://two.example",
      username: "ada@two.example",
    });

    expect(offerBanner()).toBeTruthy();
    const text = offerBanner()?.textContent ?? "";
    expect(text).toContain("ada@two.example");
    expect(text).toContain("https://two.example");
  });

  it("never lights the chrome for a background tab's capture", async () => {
    await mount(twoTabs, true);

    await emitOffer({
      pane: "tab-1",
      origin: "https://one.example",
      username: "ada@one.example",
    });

    expect(offerBanner()).toBeNull();
  });

  it("Save accepts the capture, clears the banner and re-reads the vault", async () => {
    vault.status = snapshot([]);
    await mount(twoTabs, true);
    await emitOffer({
      pane: "tab-2",
      origin: "https://two.example",
      username: "ada@two.example",
    });

    await click(host.querySelector('[aria-label="Save login"]'));
    await settle();

    expect(cmds("browser_vault_accept_capture").map((call) => call.args)).toEqual([
      {},
    ]);
    expect(offerBanner()).toBeNull();
    const acceptIndex = calls.findIndex(
      (call) => call.cmd === "browser_vault_accept_capture",
    );
    const refreshed = calls
      .slice(acceptIndex + 1)
      .some((call) => call.cmd === "browser_vault_status");
    expect(refreshed).toBe(true);
  });

  it("Not now dismisses the capture without saving", async () => {
    await mount(twoTabs, true);
    await emitOffer({
      pane: "tab-2",
      origin: "https://two.example",
      username: "ada@two.example",
    });

    await click(host.querySelector('[aria-label="Dismiss save offer"]'));
    await settle();

    expect(cmds("browser_vault_dismiss_capture").map((call) => call.args)).toEqual([
      {},
    ]);
    expect(cmds("browser_vault_accept_capture")).toEqual([]);
    expect(offerBanner()).toBeNull();
  });

  it("renders only username and origin, never a password", async () => {
    await mount(twoTabs, true);

    await emitOffer({
      pane: "tab-2",
      origin: "https://two.example",
      username: "ada@two.example",
      password: "hunter2-secret",
    });

    expect(offerBanner()).toBeTruthy();
    expect(host.textContent ?? "").not.toContain("hunter2-secret");
  });
});
