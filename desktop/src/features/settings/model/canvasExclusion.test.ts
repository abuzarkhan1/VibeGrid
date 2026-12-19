import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function mockLocalStorage() {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() {
      return data.size;
    },
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: storage,
    configurable: true,
  });
}

describe("builds without Design Canvas", () => {
  beforeEach(() => {
    vi.resetModules();
    mockLocalStorage();
    vi.doMock("../../canvas/model/canvasFeature", () => ({
      CANVAS_INCLUDED: false,
    }));
  });

  afterEach(() => {
    vi.doUnmock("../../canvas/model/canvasFeature");
    vi.resetModules();
  });

  it("ignores saved Canvas preferences and keeps the flag off", async () => {
    localStorage.setItem("vibegrid.canvasEnabled", "true");
    localStorage.setItem("vibegrid.canvasQaStrict", "true");
    const settings = await import("./settings");
    expect(settings.loadCanvasEnabled()).toBe(false);
    expect(settings.loadCanvasQaStrict()).toBe(false);
    settings.saveCanvasEnabled(false);
    settings.saveCanvasQaStrict(false);
    expect(localStorage.getItem("vibegrid.canvasEnabled")).toBe("true");
    expect(localStorage.getItem("vibegrid.canvasQaStrict")).toBe("true");
  });

  it("omits Canvas rows from settings search, keybindings and app shortcuts", async () => {
    const settings = await import("./settings");
    const ids = settings.SETTINGS_INDEX.map((entry) => entry.id);
    expect(ids).not.toContain("canvas-enabled");
    expect(ids).not.toContain("canvas-qa-strict");
    expect(settings.searchSettings("canvas")).toEqual([]);
    expect(
      settings.KEYBINDINGS.some((row) => row.command === "App: Canvas"),
    ).toBe(false);

    const { resolveAppShortcut } = await import("./appShortcuts");
    expect(
      resolveAppShortcut({
        code: "KeyE",
        key: "e",
        metaKey: true,
        ctrlKey: true,
        altKey: false,
        shiftKey: true,
        isComposing: false,
      }),
    ).toBeNull();
  });

  it("drops canvas panes from restored workspace tabs", async () => {
    const { newCanvasPane, newTab, openCanvasPane } =
      await import("../../workspace/model/layout");
    const { parseWorkspaceSnapshot } =
      await import("../../workspace/model/workspaceSnapshot");
    const opened = openCanvasPane(newTab("session-1"), newCanvasPane("work-1"));
    expect(opened.canvasPanes).toHaveLength(1);
    const parsed = parseWorkspaceSnapshot({
      tabs: [JSON.parse(JSON.stringify(opened))],
      sessions: [],
      activeTabId: opened.id,
      projectCwd: "/tmp/project",
    });
    expect(parsed?.tabs).toHaveLength(1);
    expect(parsed?.tabs[0].canvasPanes).toBeUndefined();
  });

  it("does not treat vibegrid_canvas as a managed Codex MCP server", async () => {
    const { isCodexUserMcpOAuthNotice } =
      await import("../../../integrations/harness/core/authSupport");
    const notice = (server: string) =>
      `The ${server} MCP server requires OAuth reauthentication. Run \`codex mcp login ${server}\`.`;
    expect(isCodexUserMcpOAuthNotice(notice("vibegrid_visual"))).toBe(false);
    expect(isCodexUserMcpOAuthNotice(notice("vibegrid_canvas"))).toBe(true);
  });
});
