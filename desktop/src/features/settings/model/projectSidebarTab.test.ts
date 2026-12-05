import { beforeEach, describe, expect, it } from "vitest";
import type { SidebarTabId } from "./appearance";
import {
  clearProjectSidebarTab,
  loadProjectSidebarTab,
  rebaseProjectSidebarTab,
  saveProjectSidebarTab,
} from "./projectSidebarTab";

const KEY = "vibegrid.projectSidebarTabs.v1";

beforeEach(() => {
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
    },
  });
});

describe("project Workspace tab", () => {
  it("remembers each project's tab across path spelling changes", () => {
    saveProjectSidebarTab("/work/one/", "files");
    saveProjectSidebarTab("/work/two", "changes");

    expect(loadProjectSidebarTab("/work/one")).toBe("files");
    expect(loadProjectSidebarTab("/work/two/")).toBe("changes");
    expect(loadProjectSidebarTab("/work/three")).toBe("files");
  });

  it("ignores invalid saved tabs and unknown tab ids", () => {
    localStorage.setItem(KEY, JSON.stringify({ "/work/one": "unknown" }));
    expect(loadProjectSidebarTab("/work/one")).toBe("files");

    saveProjectSidebarTab("/work/one", "inbox" as SidebarTabId);
    expect(loadProjectSidebarTab("/work/one")).toBe("files");
  });

  it("maps a stored Environment tab onto Explorer", () => {
    localStorage.setItem(KEY, JSON.stringify({ "/work/one": "environment" }));
    expect(loadProjectSidebarTab("/work/one")).toBe("files");
    saveProjectSidebarTab("/work/one", "environment" as SidebarTabId);
    expect(loadProjectSidebarTab("/work/one")).toBe("files");
  });

  it("defaults a new project to Explorer", () => {
    expect(loadProjectSidebarTab("/work/new")).toBe("files");
  });

  it("maps a stored Sessions tab onto Explorer", () => {
    localStorage.setItem(KEY, JSON.stringify({ "/work/one": "sessions" }));
    expect(loadProjectSidebarTab("/work/one")).toBe("files");
  });

  it("follows a project rename and clears a deleted project's choice", () => {
    saveProjectSidebarTab("/work/one", "files");
    rebaseProjectSidebarTab("/work/one", "/work/renamed");

    expect(loadProjectSidebarTab("/work/renamed")).toBe("files");
    expect(loadProjectSidebarTab("/work/one")).toBe("files");

    clearProjectSidebarTab("/work/renamed");
    expect(loadProjectSidebarTab("/work/renamed")).toBe("files");
  });
});
