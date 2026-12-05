// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  cancelProjectSearch,
  searchProject,
  type ProjectSearchMatch,
} from "./search";
import {
  cancelSessionSearch,
  searchSessions,
} from "../../sessions/data/sessionStore";
import { saveProjectFolders } from "../../projects/model/projectFolders";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

describe("project search cancellation", () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
  });

  it("passes the owner id with search and cancel commands", async () => {
    const options = {
      cwd: "/repo",
      query: "needle",
      searchId: "search-7",
    };
    vi.mocked(invoke).mockResolvedValueOnce({ matches: [], truncated: false });
    vi.mocked(invoke).mockResolvedValueOnce(undefined);

    await searchProject(options);
    await cancelProjectSearch(options.cwd, options.searchId);

    expect(invoke).toHaveBeenNthCalledWith(1, "search_project", { options });
    expect(invoke).toHaveBeenNthCalledWith(2, "cancel_project_search", {
      cwd: "/repo",
      searchId: "search-7",
    });
  });

  it("passes the owner id with session search and cancel commands", async () => {
    vi.mocked(invoke).mockResolvedValueOnce({ hits: [], truncated: false });
    vi.mocked(invoke).mockResolvedValueOnce(undefined);

    await searchSessions({ query: "needle", searchOwner: "owner-1" });
    await cancelSessionSearch("owner-1");

    expect(invoke).toHaveBeenNthCalledWith(1, "session_search", {
      options: { query: "needle", searchOwner: "owner-1" },
    });
    expect(invoke).toHaveBeenNthCalledWith(2, "cancel_session_search", {
      searchOwner: "owner-1",
    });
  });

  it("does not send remote cancellation to this computer", async () => {
    await cancelProjectSearch("remote://env/home/me/repo", "remote-search");
    expect(invoke).not.toHaveBeenCalled();
  });
});

function match(path: string, line: number): ProjectSearchMatch {
  return {
    path,
    relative: path.split("/").slice(3).join("/"),
    line,
    column: 1,
    preview: "needle",
  };
}

describe("multi-folder project search", () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
    localStorage.clear();
    window.dispatchEvent(new Event("vibegrid:project-folders-changed"));
  });

  it("searches every folder and merges matches primary-first", async () => {
    saveProjectFolders("/repos/main", ["/repos/api", "/repos/web"]);
    vi.mocked(invoke).mockImplementation(async (_command, args) => {
      const cwd = (args as { options: { cwd: string } }).options.cwd;
      return {
        matches: [match(`${cwd}/hit.ts`, 1)],
        truncated: false,
      };
    });

    const result = await searchProject({
      cwd: "/repos/main",
      query: "needle",
      searchId: "search-9",
    });

    expect(invoke).toHaveBeenCalledTimes(3);
    expect(vi.mocked(invoke).mock.calls.map((call) => call[1])).toEqual([
      { options: expect.objectContaining({ cwd: "/repos/main" }) },
      { options: expect.objectContaining({ cwd: "/repos/api" }) },
      { options: expect.objectContaining({ cwd: "/repos/web" }) },
    ]);
    expect(result.matches.map((m) => m.path)).toEqual([
      "/repos/main/hit.ts",
      "/repos/api/hit.ts",
      "/repos/web/hit.ts",
    ]);
    expect(result.truncated).toBe(false);
  });

  it("keeps search options for every folder", async () => {
    saveProjectFolders("/repos/main", ["/repos/api"]);
    vi.mocked(invoke).mockResolvedValue({ matches: [], truncated: false });

    await searchProject({
      cwd: "/repos/main",
      query: "needle",
      searchId: "search-9",
      caseSensitive: true,
      wholeWord: true,
      regex: false,
      include: "*.ts",
      exclude: "dist",
    });

    for (const call of vi.mocked(invoke).mock.calls) {
      expect(call[0]).toBe("search_project");
      expect(call[1]).toEqual({
        options: expect.objectContaining({
          query: "needle",
          searchId: "search-9",
          caseSensitive: true,
          wholeWord: true,
          regex: false,
          include: "*.ts",
          exclude: "dist",
        }),
      });
    }
  });

  it("reports truncated when any folder is truncated", async () => {
    saveProjectFolders("/repos/main", ["/repos/api"]);
    vi.mocked(invoke).mockImplementation(async (_command, args) => {
      const cwd = (args as { options: { cwd: string } }).options.cwd;
      return {
        matches: [match(`${cwd}/hit.ts`, 1)],
        truncated: cwd === "/repos/api",
      };
    });

    const result = await searchProject({
      cwd: "/repos/main",
      query: "needle",
      searchId: "search-9",
    });
    expect(result.truncated).toBe(true);
  });

  it("caps merged matches at 500 and reports the overflow", async () => {
    saveProjectFolders("/repos/main", ["/repos/api"]);
    vi.mocked(invoke).mockImplementation(async (_command, args) => {
      const cwd = (args as { options: { cwd: string } }).options.cwd;
      const count = cwd === "/repos/main" ? 400 : 200;
      return {
        matches: Array.from({ length: count }, (_, i) =>
          match(`${cwd}/file-${i}.ts`, i + 1),
        ),
        truncated: false,
      };
    });

    const result = await searchProject({
      cwd: "/repos/main",
      query: "needle",
      searchId: "search-9",
    });
    expect(result.matches.length).toBe(500);
    expect(result.matches[0]!.path).toBe("/repos/main/file-0.ts");
    expect(result.matches[499]!.path).toBe("/repos/api/file-99.ts");
    expect(result.truncated).toBe(true);
  });

  it("cancels the search in every folder", async () => {
    saveProjectFolders("/repos/main", ["/repos/api", "/repos/web"]);
    vi.mocked(invoke).mockResolvedValue(undefined);

    await cancelProjectSearch("/repos/main", "search-9");

    expect(invoke).toHaveBeenCalledTimes(3);
    expect(vi.mocked(invoke).mock.calls).toEqual([
      ["cancel_project_search", { cwd: "/repos/main", searchId: "search-9" }],
      ["cancel_project_search", { cwd: "/repos/api", searchId: "search-9" }],
      ["cancel_project_search", { cwd: "/repos/web", searchId: "search-9" }],
    ]);
  });

  it("stays single-root for projects without extra folders", async () => {
    vi.mocked(invoke).mockResolvedValue({ matches: [], truncated: false });

    await searchProject({
      cwd: "/repos/main",
      query: "needle",
      searchId: "search-9",
    });
    await cancelProjectSearch("/repos/main", "search-9");

    expect(invoke).toHaveBeenCalledTimes(2);
    expect(vi.mocked(invoke).mock.calls[0]).toEqual([
      "search_project",
      {
        options: {
          cwd: "/repos/main",
          query: "needle",
          searchId: "search-9",
        },
      },
    ]);
  });
});
