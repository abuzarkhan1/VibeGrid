// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearProjectFolders,
  loadProjectFolders,
  projectFoldersSnapshot,
  rebaseProjectFolders,
  saveProjectFolders,
  subscribeProjectFolders,
} from "./projectFolders";

const CWD = "/Users/me/vibegrid";
const STORAGE_KEY = "vibegrid.projectFolders.v1";

describe("project folders persistence", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.dispatchEvent(new Event("vibegrid:project-folders-changed"));
  });

  it("starts empty for a project with no additional folders", () => {
    expect(loadProjectFolders(CWD)).toEqual([]);
  });

  it("saves additional folders and loads them back in order", () => {
    const saved = saveProjectFolders(CWD, ["/Users/me/api", "/Users/me/web"]);
    expect(saved).toEqual(["/Users/me/api", "/Users/me/web"]);
    expect(loadProjectFolders(CWD)).toEqual(["/Users/me/api", "/Users/me/web"]);
  });

  it("keys folders by normalized project path", () => {
    saveProjectFolders("/Users/me/vibegrid/", ["/Users/me/api"]);
    saveProjectFolders("/Users/me/other", ["/Users/me/lib"]);
    expect(loadProjectFolders(CWD)).toEqual(["/Users/me/api"]);
    expect(loadProjectFolders("/Users/me/other")).toEqual(["/Users/me/lib"]);
    expect(loadProjectFolders("/Users/me/third")).toEqual([]);
  });

  it("normalizes trailing slashes on the saved folders", () => {
    saveProjectFolders(CWD, ["/Users/me/api/"]);
    expect(loadProjectFolders(CWD)).toEqual(["/Users/me/api"]);
  });

  it("clears the entry when an empty list is saved", () => {
    saveProjectFolders(CWD, ["/Users/me/api"]);
    saveProjectFolders(CWD, []);
    expect(loadProjectFolders(CWD)).toEqual([]);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("rejects a relative additional folder", () => {
    expect(() => saveProjectFolders(CWD, ["api"])).toThrow(
      "Use an absolute path: api",
    );
    expect(loadProjectFolders(CWD)).toEqual([]);
  });

  it("rejects an additional folder nested inside the primary", () => {
    expect(() => saveProjectFolders(CWD, ["/Users/me/vibegrid/src"])).toThrow(
      "src is inside vibegrid. Add only one of them.",
    );
  });

  it("rejects a duplicate additional folder", () => {
    expect(() =>
      saveProjectFolders(CWD, ["/Users/me/api", "/Users/me/api"]),
    ).toThrow("api is already in this project.");
  });

  it("notifies subscribers on save until they unsubscribe", () => {
    const onChange = vi.fn();
    const off = subscribeProjectFolders(onChange);
    saveProjectFolders(CWD, ["/Users/me/api"]);
    expect(onChange).toHaveBeenCalledTimes(1);
    off();
    saveProjectFolders(CWD, ["/Users/me/web"]);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("clears the folders for one project without touching another", () => {
    saveProjectFolders(CWD, ["/Users/me/api"]);
    saveProjectFolders("/Users/me/other", ["/Users/me/lib"]);
    clearProjectFolders(CWD);
    expect(loadProjectFolders(CWD)).toEqual([]);
    expect(loadProjectFolders("/Users/me/other")).toEqual(["/Users/me/lib"]);
  });

  it("rebases folders onto a renamed project path", () => {
    saveProjectFolders(CWD, ["/Users/me/api"]);
    rebaseProjectFolders(CWD, "/Users/me/renamed");
    expect(loadProjectFolders(CWD)).toEqual([]);
    expect(loadProjectFolders("/Users/me/renamed")).toEqual(["/Users/me/api"]);
  });

  it("exposes a stable snapshot reference until folders change", () => {
    const first = projectFoldersSnapshot(CWD);
    expect(first).toEqual([]);
    expect(projectFoldersSnapshot(CWD)).toBe(first);

    saveProjectFolders(CWD, ["/Users/me/api"]);
    const second = projectFoldersSnapshot(CWD);
    expect(second).toEqual(["/Users/me/api"]);
    expect(second).not.toBe(first);
    expect(projectFoldersSnapshot(CWD)).toBe(second);

    clearProjectFolders(CWD);
    expect(projectFoldersSnapshot(CWD)).toEqual([]);
  });

  it("refreshes snapshots on cross-tab storage events", () => {
    saveProjectFolders(CWD, ["/Users/me/api"]);
    const before = projectFoldersSnapshot(CWD);
    const raw = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? "{}",
    ) as Record<string, string[]>;
    const key = Object.keys(raw)[0]!;
    raw[key] = ["/Users/me/web"];
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(raw));
    window.dispatchEvent(new Event("storage"));

    const after = projectFoldersSnapshot(CWD);
    expect(after).toEqual(["/Users/me/web"]);
    expect(after).not.toBe(before);
  });
});