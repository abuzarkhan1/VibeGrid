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

  it("searches every folder and merges matches in sorted order", async () => {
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
      "/repos/api/hit.ts",
      "/repos/main/hit.ts",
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

  it("pages merged matches beyond 500 across folders", async () => {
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
    expect(result.matches[0]!.path).toBe("/repos/api/file-0.ts");
    expect(new Set(result.matches.map((m) => `${m.path}:${m.line}`)).size).toBe(
      500,
    );
    expect(result.total).toBe(600);
    expect(result.hasMore).toBe(true);
    expect(result.truncated).toBe(false);
  });

  it("de-duplicates overlapping folders and sorts merged results globally", async () => {
    saveProjectFolders("/repos/main", ["/repos/api"]);
    vi.mocked(invoke).mockImplementation(async (_command, args) => {
      const cwd = (args as { options: { cwd: string } }).options.cwd;
      if (cwd === "/repos/main") {
        return fullResult({
          matches: [
            match("/repos/main/z.ts", 2),
            match("/repos/main/z.ts", 1),
            match("/repos/shared/x.ts", 1),
          ],
          total: 3,
          fileCount: 2,
        });
      }
      return fullResult({
        matches: [
          match("/repos/shared/x.ts", 1),
          match("/repos/api/a.ts", 1),
        ],
        total: 2,
        fileCount: 2,
      });
    });

    const result = await searchProject({
      cwd: "/repos/main",
      query: "needle",
      searchId: "search-dup",
      limit: 10,
    });

    expect(result.matches.map((m) => `${m.relative}:${m.line}`)).toEqual([
      "a.ts:1",
      "x.ts:1",
      "z.ts:1",
      "z.ts:2",
    ]);
    expect(result.total).toBe(5);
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

function fullResult(
  overrides: Partial<import("./search").ProjectSearchResult> = {},
): import("./search").ProjectSearchResult {
  return {
    matches: [],
    files: [],
    counts: [],
    total: 0,
    fileCount: 0,
    hasMore: false,
    nextOffset: null,
    truncated: false,
    ...overrides,
  };
}

describe("search result contract", () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
    localStorage.clear();
    window.dispatchEvent(new Event("vibegrid:project-folders-changed"));
  });

  it("passes single-root mode, offset, and limit through unchanged", async () => {
    const options = {
      cwd: "/repos/main",
      query: "needle",
      searchId: "search-11",
      mode: "count" as const,
      offset: 10,
      limit: 25,
    };
    const payload = fullResult({
      counts: [{ path: "/repos/main/a.ts", relative: "a.ts", count: 4 }],
      total: 4,
      fileCount: 1,
      hasMore: true,
      nextOffset: 11,
      truncated: true,
    });
    vi.mocked(invoke).mockResolvedValueOnce(payload);

    const result = await searchProject(options);

    expect(invoke).toHaveBeenCalledWith("search_project", { options });
    expect(result).toEqual(payload);
  });

  it("normalizes legacy matches-only responses into the full shape", async () => {
    vi.mocked(invoke).mockResolvedValueOnce({
      matches: [
        match("/repos/main/a.ts", 1),
        match("/repos/main/a.ts", 4),
        match("/repos/main/b.ts", 2),
      ],
      truncated: true,
    });

    const result = await searchProject({
      cwd: "/repos/main",
      query: "needle",
      searchId: "search-12",
    });

    expect(result.matches).toHaveLength(3);
    expect(result.files).toEqual([]);
    expect(result.counts).toEqual([]);
    expect(result.total).toBe(3);
    expect(result.fileCount).toBe(2);
    expect(result.hasMore).toBe(false);
    expect(result.nextOffset).toBeNull();
    expect(result.truncated).toBe(true);
  });

  it("normalizes partial mode responses without totals", async () => {
    vi.mocked(invoke).mockResolvedValueOnce({
      counts: [
        { path: "/repos/main/a.ts", relative: "a.ts", count: 2 },
        { path: "/repos/main/b.ts", relative: "b.ts", count: 5 },
      ],
      truncated: false,
    });

    const result = await searchProject({
      cwd: "/repos/main",
      query: "needle",
      searchId: "search-13",
      mode: "count",
    });

    expect(result.total).toBe(7);
    expect(result.fileCount).toBe(2);
    expect(result.hasMore).toBe(false);
    expect(result.nextOffset).toBeNull();
  });

  it("pages merged multi-root content with per-root prefix requests", async () => {
    saveProjectFolders("/repos/main", ["/repos/api"]);
    const calls: Array<Record<string, unknown>> = [];
    vi.mocked(invoke).mockImplementation(async (_command, args) => {
      const options = (args as { options: Record<string, unknown> }).options;
      calls.push(options);
      if (options.cwd === "/repos/main") {
        return fullResult({
          matches: [
            match("/repos/main/a.ts", 1),
            match("/repos/main/a.ts", 2),
            match("/repos/main/a.ts", 3),
          ],
          total: 4,
          fileCount: 4,
          hasMore: true,
          nextOffset: 3,
          truncated: true,
        });
      }
      return fullResult({
        matches: [
          match("/repos/api/b.ts", 1),
          match("/repos/api/b.ts", 2),
        ],
        total: 2,
        fileCount: 2,
      });
    });

    const result = await searchProject({
      cwd: "/repos/main",
      query: "needle",
      searchId: "search-14",
      offset: 1,
      limit: 2,
    });

    expect(calls.map((call) => call.cwd)).toEqual(["/repos/main", "/repos/api"]);
    for (const call of calls) {
      expect(call.offset).toBe(0);
      expect(call.limit).toBe(3);
    }
    expect(result.matches.map((m) => `${m.path}:${m.line}`)).toEqual([
      "/repos/main/a.ts:2",
      "/repos/main/a.ts:3",
    ]);
    expect(result.total).toBe(6);
    expect(result.fileCount).toBe(6);
    expect(result.hasMore).toBe(true);
    expect(result.nextOffset).toBe(3);
    expect(result.truncated).toBe(true);
  });

  it("merges multi-root files_with_matches pages primary-first", async () => {
    saveProjectFolders("/repos/main", ["/repos/api"]);
    const calls: Array<Record<string, unknown>> = [];
    vi.mocked(invoke).mockImplementation(async (_command, args) => {
      const options = (args as { options: Record<string, unknown> }).options;
      calls.push(options);
      if (options.cwd === "/repos/main") {
        return fullResult({
          files: [
            { path: "/repos/main/a.ts", relative: "a.ts" },
            { path: "/repos/main/b.ts", relative: "b.ts" },
          ],
          total: 2,
          fileCount: 2,
          truncated: true,
        });
      }
      return fullResult({
        files: [{ path: "/repos/api/c.ts", relative: "c.ts" }],
        total: 1,
        fileCount: 1,
      });
    });

    const result = await searchProject({
      cwd: "/repos/main",
      query: "needle",
      searchId: "search-15",
      mode: "files_with_matches",
      offset: 1,
      limit: 2,
    });

    for (const call of calls) {
      expect(call.mode).toBe("files_with_matches");
      expect(call.offset).toBe(0);
      expect(call.limit).toBe(3);
    }
    expect(result.matches).toEqual([]);
    expect(result.counts).toEqual([]);
    expect(result.files.map((file) => file.path)).toEqual([
      "/repos/main/b.ts",
      "/repos/api/c.ts",
    ]);
    expect(result.total).toBe(3);
    expect(result.fileCount).toBe(3);
    expect(result.hasMore).toBe(false);
    expect(result.nextOffset).toBeNull();
    expect(result.truncated).toBe(true);
  });

  it("merges multi-root count results and pages over file entries", async () => {
    saveProjectFolders("/repos/main", ["/repos/api"]);
    const calls: Array<Record<string, unknown>> = [];
    vi.mocked(invoke).mockImplementation(async (_command, args) => {
      const options = (args as { options: Record<string, unknown> }).options;
      calls.push(options);
      if (options.cwd === "/repos/main") {
        return fullResult({
          counts: [
            { path: "/repos/main/a.ts", relative: "a.ts", count: 3 },
            { path: "/repos/main/b.ts", relative: "b.ts", count: 2 },
          ],
          total: 5,
          fileCount: 2,
        });
      }
      return fullResult({
        counts: [{ path: "/repos/api/c.ts", relative: "c.ts", count: 4 }],
        total: 4,
        fileCount: 1,
      });
    });

    const first = await searchProject({
      cwd: "/repos/main",
      query: "needle",
      searchId: "search-16",
      mode: "count",
      offset: 1,
      limit: 1,
    });

    for (const call of calls) {
      expect(call.mode).toBe("count");
      expect(call.offset).toBe(0);
      expect(call.limit).toBe(2);
    }
    expect(first.matches).toEqual([]);
    expect(first.files).toEqual([]);
    expect(first.counts).toEqual([
      { path: "/repos/main/b.ts", relative: "b.ts", count: 2 },
    ]);
    expect(first.total).toBe(9);
    expect(first.fileCount).toBe(3);
    expect(first.hasMore).toBe(true);
    expect(first.nextOffset).toBe(2);
    expect(first.truncated).toBe(false);

    const last = await searchProject({
      cwd: "/repos/main",
      query: "needle",
      searchId: "search-17",
      mode: "count",
      offset: 2,
      limit: 1,
    });
    expect(last.counts).toEqual([
      { path: "/repos/api/c.ts", relative: "c.ts", count: 4 },
    ]);
    expect(last.hasMore).toBe(false);
    expect(last.nextOffset).toBeNull();
    expect(last.truncated).toBe(false);
  });

  it("supports pages beyond 500 results without the old merged cap", async () => {
    saveProjectFolders("/repos/main", ["/repos/api"]);
    const calls: Array<Record<string, unknown>> = [];
    vi.mocked(invoke).mockImplementation(async (_command, args) => {
      const options = (args as { options: Record<string, unknown> }).options;
      calls.push(options);
      const cwd = String(options.cwd);
      const count = 300;
      return fullResult({
        matches: Array.from({ length: count }, (_, i) =>
          match(`${cwd}/file-${i}.ts`, i + 1),
        ),
        total: count,
        fileCount: count,
      });
    });

    const result = await searchProject({
      cwd: "/repos/main",
      query: "needle",
      searchId: "search-18",
      limit: 600,
    });

    for (const call of calls) {
      expect(call.limit).toBe(600);
    }
    expect(result.matches).toHaveLength(600);
    expect(result.matches[0]!.path).toBe("/repos/api/file-0.ts");
    expect(result.matches[599]!.path).toBe("/repos/main/file-99.ts");
    expect(result.total).toBe(600);
    expect(result.hasMore).toBe(false);
    expect(result.nextOffset).toBeNull();
    expect(result.truncated).toBe(false);
  });

  it("propagates scan truncation from any root even without more pages", async () => {
    saveProjectFolders("/repos/main", ["/repos/api"]);
    vi.mocked(invoke).mockImplementation(async (_command, args) => {
      const options = (args as { options: Record<string, unknown> }).options;
      const cwd = String(options.cwd);
      return fullResult({
        matches: [match(`${cwd}/hit.ts`, 1)],
        total: 1,
        fileCount: 1,
        truncated: cwd === "/repos/api",
      });
    });

    const result = await searchProject({
      cwd: "/repos/main",
      query: "needle",
      searchId: "search-19",
    });

    expect(result.hasMore).toBe(false);
    expect(result.truncated).toBe(true);
  });

  it("summarizes each mode and appends pages without duplicates", async () => {
    const { appendProjectSearchPage, projectSearchSummary } = await import(
      "./search"
    );
    expect(
      projectSearchSummary(
        { total: 2, fileCount: 2, truncated: false, hasMore: false },
        "content",
      ),
    ).toBe("2 results in 2 files");
    expect(
      projectSearchSummary(
        { total: 1, fileCount: 1, truncated: true, hasMore: false },
        "files_with_matches",
      ),
    ).toBe("1 file (limited)");
    expect(
      projectSearchSummary(
        { total: 3, fileCount: 2, truncated: true, hasMore: true },
        "count",
      ),
    ).toBe("3 matches in 2 files (limited)");
    expect(
      projectSearchSummary(
        { total: 0, fileCount: 0, truncated: false, hasMore: false },
        "content",
      ),
    ).toBe("No results");

    const current = fullResult({
      matches: [match("/repo/a.ts", 1), match("/repo/a.ts", 2)],
      total: 4,
      fileCount: 2,
      hasMore: true,
      nextOffset: 2,
      truncated: true,
    });
    const next = fullResult({
      matches: [match("/repo/a.ts", 2), match("/repo/b.ts", 1)],
      total: 4,
      fileCount: 2,
      hasMore: false,
      nextOffset: null,
      truncated: false,
    });
    const merged = appendProjectSearchPage(current, next, "content");
    expect(merged.matches.map((m) => `${m.path}:${m.line}`)).toEqual([
      "/repo/a.ts:1",
      "/repo/a.ts:2",
      "/repo/b.ts:1",
    ]);
    expect(merged.hasMore).toBe(false);
    expect(merged.truncated).toBe(false);
  });
});
