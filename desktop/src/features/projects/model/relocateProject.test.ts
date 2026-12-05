import { beforeEach, describe, expect, it, vi } from "vitest";
import { resolveProjectLocation } from "../../../platform/tauri/fs";
import { rebaseProjectSessions } from "../../sessions/data/sessionStore";
import { pathKey } from "../../../shared/lib/paths";
import {
  ProjectRelocationConflictError,
  ProjectRelocationTargetError,
  relocateProject,
} from "./relocateProject";
import {
  loadArchivedProjects,
  loadPinnedProjects,
  loadProjectRailOrder,
  loadRecents,
  rememberProject,
  savePinnedProjects,
  saveProjectRailOrder,
} from "./recents";

vi.mock("../../../platform/tauri/fs", () => ({
  resolveProjectLocation: vi.fn(),
}));
vi.mock("../../sessions/data/sessionStore", () => ({
  rebaseProjectSessions: vi.fn(),
}));

function mockLocalStorage() {
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
      clear: () => data.clear(),
      key: (index: number) => [...data.keys()][index] ?? null,
      get length() {
        return data.size;
      },
    },
  });
}

function locations(): Record<string, { path: string; identity: string }> {
  return JSON.parse(localStorage.getItem("vibegrid.projectLocations") ?? "{}");
}

beforeEach(() => {
  mockLocalStorage();
  vi.mocked(resolveProjectLocation).mockReset();
  vi.mocked(rebaseProjectSessions).mockReset().mockResolvedValue(0);
});

describe("project relocation", () => {
  it("does nothing when the chosen folder is already the project's folder", async () => {
    rememberProject("/work/app");

    await expect(relocateProject("/work/app/", "/work/app")).resolves.toEqual({
      from: "/work/app",
      to: "/work/app",
      moved: false,
      sessionsRebased: 0,
    });
    expect(resolveProjectLocation).not.toHaveBeenCalled();
    expect(rebaseProjectSessions).not.toHaveBeenCalled();
  });

  it("refuses when the project root changed since the dialog was opened", async () => {
    rememberProject("/work/other");

    await expect(
      relocateProject("/work/app", "/work/new"),
    ).rejects.toBeInstanceOf(ProjectRelocationConflictError);
    expect(rebaseProjectSessions).not.toHaveBeenCalled();
  });

  it("refuses a folder that is not on disk", async () => {
    rememberProject("/work/app");
    vi.mocked(resolveProjectLocation).mockResolvedValueOnce(null);

    await expect(
      relocateProject("/work/app", "/work/gone"),
    ).rejects.toBeInstanceOf(ProjectRelocationTargetError);
    expect(rebaseProjectSessions).not.toHaveBeenCalled();
    expect(loadRecents().map((item) => item.path)).toEqual(["/work/app"]);
  });

  it("rewrites stored paths and rebases the chats that ran in the old root", async () => {
    rememberProject("/work/app");
    savePinnedProjects(["/work/app"]);
    saveProjectRailOrder(["/work/app", "/work/z"]);
    localStorage.setItem(
      "vibegrid.archivedProjects",
      JSON.stringify([{ path: "/work/app", archivedAt: 2 }]),
    );
    localStorage.setItem(
      "vibegrid.projectLocations",
      JSON.stringify({
        [pathKey("/work/app")]: { path: "/work/app", identity: "unix:1:1" },
      }),
    );
    vi.mocked(resolveProjectLocation).mockResolvedValueOnce({
      path: "/work/renamed",
      identity: "unix:1:1",
    });
    vi.mocked(rebaseProjectSessions).mockResolvedValueOnce(3);

    await expect(
      relocateProject("/work/app", "/work/renamed/"),
    ).resolves.toEqual({
      from: "/work/app",
      to: "/work/renamed",
      moved: true,
      sessionsRebased: 3,
    });
    expect(rebaseProjectSessions).toHaveBeenCalledWith(
      "/work/app",
      "/work/renamed",
    );
    expect(loadRecents()).toEqual([
      { path: "/work/renamed", openedAt: expect.any(Number) },
    ]);
    expect(loadPinnedProjects()).toEqual(["/work/renamed"]);
    expect(loadProjectRailOrder()).toEqual(["/work/renamed", "/work/z"]);
    expect(loadArchivedProjects().map((item) => item.path)).toEqual([
      "/work/renamed",
    ]);
    expect(locations()).toEqual({
      [pathKey("/work/renamed")]: {
        path: "/work/renamed",
        identity: "unix:1:1",
      },
    });
  });

  it("treats a path that resolves back to the old root as a no-op", async () => {
    rememberProject("/work/app");
    vi.mocked(resolveProjectLocation).mockResolvedValueOnce({
      path: "/work/app",
      identity: "unix:1:1",
    });

    await expect(
      relocateProject("/work/app", "/work/app-alias"),
    ).resolves.toMatchObject({ moved: false, sessionsRebased: 0 });
    expect(rebaseProjectSessions).not.toHaveBeenCalled();
  });
});
