import { afterEach, describe, expect, it, vi } from "vitest";
import {
  activateBrowserTab,
  activeBrowserTab,
  addBrowserTab,
  browserPaneLabel,
  browserTabLabel,
  browserTabLifecycle,
  browserTabsToEvict,
  closeBrowserPane,
  closeBrowserPanesForSession,
  closeBrowserTab,
  findBrowserPane,
  leafIds,
  newBrowserPane,
  newTab,
  openBrowserPane,
  updateBrowserTab,
  type BrowserPane,
} from "./layout";

function browser(owner?: string, url = "http://localhost:3000"): BrowserPane {
  return newBrowserPane(owner, url);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function editActive(
  pane: BrowserPane,
  patch: { url?: string; title?: string },
): BrowserPane {
  return updateBrowserTab(pane, pane.activeTabId, patch);
}

describe("browser panes in the split tree", () => {
  it("starts a tab with no browser panes", () => {
    const tab = newTab("session-1");
    expect(tab.browserPanes).toEqual([]);
    expect(findBrowserPane(tab, "nope")).toBeUndefined();
  });

  it("opens at Google when no address is given", () => {
    expect(activeBrowserTab(newBrowserPane()).url).toBe(
      "https://www.google.com/",
    );
  });

  it("splits a browser pane beside the focused leaf and focuses it", () => {
    const tab = newTab("session-1");
    const pane = browser("session-1");
    const opened = openBrowserPane(tab, pane);

    expect(leafIds(opened.layout)).toEqual(["session-1", pane.id]);
    expect(opened.focusedId).toBe(pane.id);
    expect(opened.browserPanes).toEqual([pane]);
    // A browser leaf is not a file tab and must not leak into either surface.
    expect(opened.editorPanes).toEqual([]);
    expect(opened.terminalPanes).toEqual([]);
    expect(findBrowserPane(opened, pane.id)).toEqual(pane);
  });

  it("occupies a leaf that holds no pane of its own", () => {
    const tab = newTab("session-1");
    const pane = browser();
    const opened = openBrowserPane(tab, pane, "session-1");

    expect(leafIds(opened.layout)).toEqual([pane.id]);
    expect(opened.focusedId).toBe(pane.id);
    expect(opened.browserPanes).toEqual([pane]);
  });

  it("opens a second browser pane without touching the file surfaces", () => {
    const first = browser("session-1");
    const second = browser("session-1", "https://example.com");
    const opened = openBrowserPane(openBrowserPane(newTab("session-1"), first), second);

    expect(leafIds(opened.layout)).toEqual(["session-1", first.id, second.id]);
    expect(opened.browserPanes.map((pane) => pane.id)).toEqual([first.id, second.id]);
    expect(opened.focusedId).toBe(second.id);
  });

  it("does not open a local browser for a mapped remote owner", () => {
    vi.stubGlobal("localStorage", {
      getItem: (key: string) =>
        key === "vibegrid.remote-tabs.v2"
          ? JSON.stringify({ "remote-shell": "host-1" })
          : null,
    });
    const tab = newTab("local-shell");
    expect(openBrowserPane(tab, browser("remote-shell"))).toBe(tab);
  });

  it("does not split a browser into a mapped remote tab", () => {
    vi.stubGlobal("localStorage", {
      getItem: (key: string) =>
        key === "vibegrid.remote-tabs.v2"
          ? JSON.stringify({ "remote-shell": "host-1" })
          : null,
    });
    const tab = newTab("remote-shell");
    expect(openBrowserPane(tab, browser())).toBe(tab);
  });

  it("closes a browser pane and gives focus back to a surviving leaf", () => {
    const pane = browser("session-1");
    const opened = openBrowserPane(newTab("session-1"), pane);
    const closed = closeBrowserPane(opened, pane.id);

    expect(closed).not.toBeNull();
    expect(leafIds(closed?.layout ?? { type: "leaf", id: "" })).toEqual(["session-1"]);
    expect(closed?.focusedId).toBe("session-1");
    expect(closed?.browserPanes).toEqual([]);
  });

  it("keeps the focused pane when a different browser pane closes", () => {
    const first = browser("session-1");
    const second = browser("session-1", "https://example.com");
    const opened = openBrowserPane(openBrowserPane(newTab("session-1"), first), second);
    const closed = closeBrowserPane(opened, first.id);

    expect(closed?.focusedId).toBe(second.id);
    expect(closed?.browserPanes.map((pane) => pane.id)).toEqual([second.id]);
    expect(leafIds(closed?.layout ?? { type: "leaf", id: "" })).toEqual([
      "session-1",
      second.id,
    ]);
  });

  it("reports null when the browser pane was the last leaf", () => {
    const pane = browser();
    const only = openBrowserPane(newTab("session-1"), pane, "session-1");
    expect(closeBrowserPane(only, pane.id)).toBeNull();
  });
});

describe("browser tabs", () => {
  it("starts a pane with a single active tab", () => {
    const pane = browser("session-1", "https://example.com");

    expect(pane.tabs).toHaveLength(1);
    expect(pane.tabs[0].id).toBe(pane.activeTabId);
    expect(activeBrowserTab(pane).url).toBe("https://example.com");
    expect(activeBrowserTab(pane).id).toBe(pane.tabs[0].id);
  });

  it("adds a tab at the given address and makes it active", () => {
    const first = browser();
    const next = addBrowserTab(first, "https://example.com");

    expect(next.tabs.map((tab) => tab.id)).toEqual([
      first.tabs[0].id,
      next.tabs[1].id,
    ]);
    expect(next.activeTabId).toBe(next.tabs[1].id);
    expect(activeBrowserTab(next).url).toBe("https://example.com");
    // The pane it came from is untouched.
    expect(activeBrowserTab(first).url).toBe("http://localhost:3000");
  });

  it("opens at Google when a new tab has no address", () => {
    expect(activeBrowserTab(addBrowserTab(browser())).url).toBe(
      "https://www.google.com/",
    );
  });

  it("activates an existing tab and ignores an unknown id", () => {
    const pane = addBrowserTab(browser(), "https://example.com");
    const firstId = pane.tabs[0].id;

    const switched = activateBrowserTab(pane, firstId);
    expect(switched.activeTabId).toBe(firstId);
    expect(activeBrowserTab(switched).id).toBe(firstId);

    const untouched = activateBrowserTab(switched, "nope");
    expect(untouched.activeTabId).toBe(firstId);
  });

  it("activates the next tab when the active one closes", () => {
    const pane = addBrowserTab(
      addBrowserTab(
        browser("session-1", "https://one.example"),
        "https://two.example",
      ),
      "https://three.example",
    );
    const [first, second, third] = pane.tabs;
    const closed = closeBrowserTab(activateBrowserTab(pane, second.id), second.id);

    expect(closed).not.toBeNull();
    expect(closed?.tabs.map((tab) => tab.id)).toEqual([first.id, third.id]);
    expect(closed?.activeTabId).toBe(third.id);
  });

  it("falls back to the previous tab when the last tab closes", () => {
    const pane = addBrowserTab(
      browser("session-1", "https://one.example"),
      "https://two.example",
    );
    const [first, second] = pane.tabs;
    const closed = closeBrowserTab(pane, second.id);

    expect(closed?.tabs.map((tab) => tab.id)).toEqual([first.id]);
    expect(closed?.activeTabId).toBe(first.id);
  });

  it("keeps the active tab when an inactive tab closes", () => {
    const pane = addBrowserTab(
      browser("session-1", "https://one.example"),
      "https://two.example",
    );
    const [first, second] = pane.tabs;
    const closed = closeBrowserTab(pane, first.id);

    expect(closed?.activeTabId).toBe(second.id);
    expect(closed?.tabs.map((tab) => tab.id)).toEqual([second.id]);
  });

  it("reports null when the last tab closes, so the pane goes with it", () => {
    const pane = browser();
    expect(closeBrowserTab(pane, pane.activeTabId)).toBeNull();
  });

  it("leaves the pane alone when the closed tab is unknown", () => {
    const pane = browser();
    const next = closeBrowserTab(pane, "nope");

    expect(next?.tabs).toEqual(pane.tabs);
    expect(next?.activeTabId).toBe(pane.activeTabId);
  });

  it("updates only the named tab", () => {
    const pane = addBrowserTab(
      browser("session-1", "https://one.example"),
      "https://two.example",
    );
    const [first, second] = pane.tabs;
    const next = updateBrowserTab(pane, second.id, {
      url: "https://two.example/page",
      title: "Two",
    });

    expect(next.tabs[0]).toEqual(first);
    expect(next.tabs[1]).toEqual({
      ...second,
      url: "https://two.example/page",
      title: "Two",
    });
  });

  it("ignores an update for a tab it does not own", () => {
    const pane = browser();
    const next = updateBrowserTab(pane, "nope", {
      url: "https://elsewhere.example",
    });

    expect(next.tabs).toEqual(pane.tabs);
    expect(next.activeTabId).toBe(pane.activeTabId);
  });
});

describe("browser tab lifecycle", () => {
  const fourTabs: BrowserPane = {
    id: "pane-1",
    tabs: [
      { id: "tab-1", url: "https://one.example/", title: "" },
      { id: "tab-2", url: "https://two.example/", title: "" },
      { id: "tab-3", url: "https://three.example/", title: "" },
      { id: "tab-4", url: "https://four.example/", title: "" },
    ],
    activeTabId: "tab-4",
  };

  it("distinguishes the active, hidden resident and evicted states", () => {
    const pane = updateBrowserTab(fourTabs, "tab-1", { evicted: true });

    expect(browserTabLifecycle(pane.tabs[0], pane)).toBe("evicted");
    expect(browserTabLifecycle(pane.tabs[1], pane)).toBe("suspended");
    expect(browserTabLifecycle(pane.tabs[3], pane)).toBe("active");
  });

  it("evicts the least recent background tabs while keeping active and pinned tabs", () => {
    const pane = updateBrowserTab(fourTabs, "tab-3", { pinned: true });

    expect(
      browserTabsToEvict(
        pane,
        ["tab-4", "tab-3", "tab-2", "tab-1"],
        1,
      ).map((tab) => tab.id),
    ).toEqual(["tab-1"]);
  });

  it("protects a tab with an in-flight host action", () => {
    expect(
      browserTabsToEvict(
        fourTabs,
        ["tab-4", "tab-3", "tab-2", "tab-1"],
        1,
        new Set(["tab-2"]),
      ).map((tab) => tab.id),
    ).toEqual(["tab-1"]);
  });

  it("does not select a tab that is already evicted", () => {
    const pane = updateBrowserTab(fourTabs, "tab-1", { evicted: true });

    expect(
      browserTabsToEvict(
        pane,
        ["tab-4", "tab-3", "tab-2", "tab-1"],
        0,
        new Set(["tab-2", "tab-3"]),
      ),
    ).toEqual([]);
  });
});

describe("session teardown", () => {
  it("closes only the panes the session owned", () => {
    const owned = browser("session-1");
    const other = browser("session-2", "https://example.com");
    const tab = openBrowserPane(
      openBrowserPane(newTab("session-1"), owned),
      other,
    );

    const next = closeBrowserPanesForSession(tab, "session-1");

    expect(next?.browserPanes.map((pane) => pane.id)).toEqual([other.id]);
    expect(leafIds(next?.layout ?? { type: "leaf", id: "" })).toEqual([
      "session-1",
      other.id,
    ]);
  });

  it("leaves a user-owned pane alone", () => {
    const mine = browser();
    const tab = openBrowserPane(newTab("session-1"), mine);
    expect(closeBrowserPanesForSession(tab, "session-1")?.browserPanes).toEqual([
      mine,
    ]);
  });

  it("reports null when the session's pane was the tab's last leaf", () => {
    const pane = browser("session-1");
    const tab = openBrowserPane(newTab("session-1"), pane, "session-1");
    expect(closeBrowserPanesForSession(tab, "session-1")).toBeNull();
  });
});

describe("browser pane labels", () => {
  it("prefers the active page's title", () => {
    expect(
      browserPaneLabel(editActive(browser(), { title: "Example Domain" })),
    ).toBe("Example Domain");
  });

  it("falls back to the host while the active page has no title", () => {
    expect(browserPaneLabel(browser(undefined, "http://localhost:3000/app"))).toBe(
      "localhost",
    );
  });

  it("falls back to a plain label for a blank pane", () => {
    expect(browserPaneLabel(browser(undefined, "about:blank"))).toBe("Browser");
  });

  it("labels a tab by its own title and address", () => {
    expect(
      browserTabLabel({ id: "t", url: "https://example.com/x", title: "Docs" }),
    ).toBe("Docs");
    expect(
      browserTabLabel({ id: "t", url: "https://example.com/x", title: "" }),
    ).toBe("example.com");
    expect(browserTabLabel({ id: "t", url: "about:blank", title: "" })).toBe(
      "Browser",
    );
  });

  it("follows the active tab", () => {
    const pane = editActive(browser(undefined, "https://one.example/"), {
      title: "One",
    });
    const two = addBrowserTab(pane, "https://two.example/");

    expect(browserPaneLabel(two)).toBe("two.example");
  });
});
