import { describe, expect, it, vi } from "vitest";
import {
  collectGitStatuses,
  mergeGitStatusMaps,
  type GitStatusMap,
} from "./useGitFileStatuses";
import type { GitDiffIndex } from "../../../platform/tauri/fs";

function index(files: { path: string; status: string }[]): GitDiffIndex {
  return {
    branch: "main",
    head: null,
    files: files.map((file) => ({
      path: file.path,
      relative: file.path,
      status: file.status,
      additions: 0,
      deletions: 0,
      staged: false,
      unstaged: true,
    })),
    additions: 0,
    deletions: 0,
    remote: null,
    upstream: null,
    defaultBranch: null,
    ahead: 0,
    behind: 0,
    aheadOfDefault: 0,
    headPushed: false,
  };
}

function statusMap(
  files: [string, string][],
  dirs: [string, string][] = [],
): GitStatusMap {
  return { files: new Map(files), dirs: new Map(dirs) };
}

describe("mergeGitStatusMaps", () => {
  it("returns empty maps for no sources", () => {
    const merged = mergeGitStatusMaps([]);
    expect(merged.files.size).toBe(0);
    expect(merged.dirs.size).toBe(0);
  });

  it("merges disjoint file and dir entries", () => {
    const merged = mergeGitStatusMaps([
      statusMap([["/a/main/x.ts", "modified"]], [["/a/main", "modified"]]),
      statusMap([["/b/api/y.ts", "added"]], [["/b/api", "added"]]),
    ]);
    expect(merged.files.get("/a/main/x.ts")).toBe("modified");
    expect(merged.files.get("/b/api/y.ts")).toBe("added");
    expect(merged.dirs.get("/a/main")).toBe("modified");
    expect(merged.dirs.get("/b/api")).toBe("added");
  });

  it("keeps the higher-priority status on file conflicts", () => {
    const modified = statusMap([["/a/x.ts", "modified"]]);
    const added = statusMap([["/a/x.ts", "added"]]);
    expect(mergeGitStatusMaps([added, modified]).files.get("/a/x.ts")).toBe(
      "modified",
    );
    expect(mergeGitStatusMaps([modified, added]).files.get("/a/x.ts")).toBe(
      "modified",
    );
  });

  it("keeps the higher-priority status on dir conflicts", () => {
    const deleted = statusMap([], [["/a", "deleted"]]);
    const untracked = statusMap([], [["/a", "untracked"]]);
    expect(mergeGitStatusMaps([untracked, deleted]).dirs.get("/a")).toBe(
      "deleted",
    );
    expect(mergeGitStatusMaps([deleted, untracked]).dirs.get("/a")).toBe(
      "deleted",
    );
  });
});

describe("collectGitStatuses", () => {
  it("reads every root and merges the results", async () => {
    const fetchIndex = vi.fn(async (cwd: string) =>
      cwd === "/a/main"
        ? index([{ path: "/a/main/x.ts", status: "modified" }])
        : index([{ path: "/b/api/y.ts", status: "added" }]),
    );
    const merged = await collectGitStatuses(["/a/main", "/b/api"], fetchIndex);
    expect(fetchIndex).toHaveBeenCalledTimes(2);
    expect(merged.files.get("/a/main/x.ts")).toBe("modified");
    expect(merged.files.get("/b/api/y.ts")).toBe("added");
  });

  it("stops dir decoration at each root", async () => {
    const fetchIndex = vi.fn(async (cwd: string) =>
      cwd === "/a/main"
        ? index([{ path: "/a/main/src/x.ts", status: "modified" }])
        : index([{ path: "/b/api/y.ts", status: "added" }]),
    );
    const merged = await collectGitStatuses(["/a/main", "/b/api"], fetchIndex);
    expect(merged.dirs.get("/a/main/src")).toBe("modified");
    expect(merged.dirs.has("/a/main")).toBe(false);
    expect(merged.dirs.has("/a")).toBe(false);
    expect(merged.dirs.has("/b/api")).toBe(false);
    expect(merged.dirs.has("/b")).toBe(false);
  });

  it("keeps other roots when one is not a repository", async () => {
    const fetchIndex = vi.fn(async (cwd: string) => {
      if (cwd === "/b/api") throw new Error("not a git repository");
      return index([{ path: "/a/main/x.ts", status: "modified" }]);
    });
    const merged = await collectGitStatuses(["/a/main", "/b/api"], fetchIndex);
    expect(merged.files.get("/a/main/x.ts")).toBe("modified");
    expect(merged.files.size).toBe(1);
  });

  it("returns empty maps when every root fails", async () => {
    const fetchIndex = vi.fn(async () => {
      throw new Error("not a git repository");
    });
    const merged = await collectGitStatuses(["/a/main", "/b/api"], fetchIndex);
    expect(merged.files.size).toBe(0);
    expect(merged.dirs.size).toBe(0);
  });

  it("does not read anything for an empty root list", async () => {
    const fetchIndex = vi.fn(async () => index([]));
    const merged = await collectGitStatuses([], fetchIndex);
    expect(fetchIndex).not.toHaveBeenCalled();
    expect(merged.files.size).toBe(0);
    expect(merged.dirs.size).toBe(0);
  });
});