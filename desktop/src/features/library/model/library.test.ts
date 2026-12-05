import { describe, expect, it } from "vitest";
import {
  DEFAULT_EXPANDED_DIRECTORIES,
  DEFAULT_LIBRARY_SORT,
  compareLibraryEntries,
  entryMatchesLibraryFilters,
  flattenLibraryRows,
  libraryEntryTypeBucket,
  librarySyncState,
  nextLibrarySort,
  pushRetryPending,
  sortLibraryEntries,
  toggleLibraryDirectory,
  type LibraryEntriesByDirectory,
  type LibraryEntry,
  type LibraryStatus,
} from "./library";

function entry(
  name: string,
  kind: LibraryEntry["kind"] = "file",
  overrides: Partial<LibraryEntry> = {},
): LibraryEntry {
  return {
    name,
    relativePath: name,
    kind,
    sizeBytes: 0,
    modifiedAt: "2026-11-14T00:00:00Z",
    ...overrides,
  };
}

describe("libraryEntryTypeBucket", () => {
  it("buckets by extension into images, documents, code and other", () => {
    expect(libraryEntryTypeBucket(entry("photo.PNG"))).toBe("images");
    expect(libraryEntryTypeBucket(entry("brief.pdf"))).toBe("documents");
    expect(libraryEntryTypeBucket(entry("notes.md"))).toBe("documents");
    expect(libraryEntryTypeBucket(entry("main.ts"))).toBe("code");
    expect(libraryEntryTypeBucket(entry("app.d.ts"))).toBe("code");
    expect(libraryEntryTypeBucket(entry("archive.zip"))).toBe("other");
    expect(libraryEntryTypeBucket(entry("README"))).toBe("other");
  });
});

describe("sortLibraryEntries", () => {
  it("keeps directories above files regardless of sort direction", () => {
    const entries = [entry("z.md"), entry("Docs", "directory"), entry("a.md")];
    const asc = sortLibraryEntries(entries, DEFAULT_LIBRARY_SORT);
    expect(asc.map((e) => e.name)).toEqual(["Docs", "a.md", "z.md"]);
    const desc = sortLibraryEntries(entries, { key: "name", direction: "desc" });
    expect(desc.map((e) => e.name)).toEqual(["Docs", "z.md", "a.md"]);
  });

  it("sorts by modifiedAt and breaks ties by name", () => {
    const older = entry("b.md", "file", { modifiedAt: "2026-11-01T00:00:00Z" });
    const newer = entry("a.md", "file", { modifiedAt: "2026-11-10T00:00:00Z" });
    const sorted = sortLibraryEntries([older, newer], { key: "modifiedAt", direction: "desc" });
    expect(sorted.map((e) => e.name)).toEqual(["a.md", "b.md"]);
    const tieA = entry("a.md", "file", { modifiedAt: "2026-11-10T00:00:00Z" });
    const tieB = entry("b.md", "file", { modifiedAt: "2026-11-10T00:00:00Z" });
    const tied = sortLibraryEntries([tieB, tieA], { key: "modifiedAt", direction: "desc" });
    expect(tied.map((e) => e.name)).toEqual(["a.md", "b.md"]);
  });

  it("does not mutate the input array", () => {
    const entries = [entry("z.md"), entry("a.md")];
    sortLibraryEntries(entries, DEFAULT_LIBRARY_SORT);
    expect(entries.map((e) => e.name)).toEqual(["z.md", "a.md"]);
  });
});

describe("compareLibraryEntries", () => {
  it("falls back to name when the primary key ties", () => {
    const a = entry("a.md", "file", { modifiedAt: "2026-11-10T00:00:00Z" });
    const b = entry("b.md", "file", { modifiedAt: "2026-11-10T00:00:00Z" });
    expect(compareLibraryEntries(a, b, { key: "modifiedAt", direction: "asc" })).toBeLessThan(0);
  });
});

describe("nextLibrarySort", () => {
  it("flips direction on the same key and starts asc on a new key", () => {
    expect(nextLibrarySort(DEFAULT_LIBRARY_SORT, "name")).toEqual({ key: "name", direction: "desc" });
    expect(nextLibrarySort({ key: "name", direction: "desc" }, "name")).toEqual({
      key: "name",
      direction: "asc",
    });
    expect(nextLibrarySort({ key: "name", direction: "desc" }, "modifiedAt")).toEqual({
      key: "modifiedAt",
      direction: "asc",
    });
  });
});

describe("toggleLibraryDirectory", () => {
  it("adds and removes immutably", () => {
    const start = new Set(["Artifacts"]);
    const added = toggleLibraryDirectory(start, "Docs");
    expect([...added].sort()).toEqual(["Artifacts", "Docs"]);
    expect([...start]).toEqual(["Artifacts"]);
    const removed = toggleLibraryDirectory(added, "Artifacts");
    expect([...removed]).toEqual(["Docs"]);
  });
});

describe("entryMatchesLibraryFilters", () => {
  it("matches the query against the relative path, case-insensitively", () => {
    const e = entry("brief.pdf", "file", { relativePath: "Docs/brief.pdf" });
    expect(entryMatchesLibraryFilters(e, { typeFilter: "all", query: "docs/" })).toBe(true);
    expect(entryMatchesLibraryFilters(e, { typeFilter: "all", query: "BRIEF" })).toBe(true);
    expect(entryMatchesLibraryFilters(e, { typeFilter: "all", query: "missing" })).toBe(false);
  });

  it("applies the type filter to files but never hides directories", () => {
    const image = entry("photo.png");
    const doc = entry("brief.pdf");
    const dir = entry("Docs", "directory");
    expect(entryMatchesLibraryFilters(image, { typeFilter: "images", query: "" })).toBe(true);
    expect(entryMatchesLibraryFilters(doc, { typeFilter: "images", query: "" })).toBe(false);
    expect(entryMatchesLibraryFilters(dir, { typeFilter: "images", query: "" })).toBe(true);
  });
});

describe("flattenLibraryRows", () => {
  const tree: LibraryEntriesByDirectory = new Map([
    [
      "",
      [
        entry("Artifacts", "directory"),
        entry("Docs", "directory"),
        entry("notes.md"),
      ],
    ],
    ["Artifacts", [entry("Artifacts/logo.png", "file", { relativePath: "Artifacts/logo.png" })]],
    [
      "Docs",
      [
        entry("Docs/sub", "directory", { relativePath: "Docs/sub" }),
        entry("Docs/brief.pdf", "file", { relativePath: "Docs/brief.pdf" }),
      ],
    ],
    ["Docs/sub", [entry("Docs/sub/deep.md", "file", { relativePath: "Docs/sub/deep.md" })]],
  ]);

  it("only descends into expanded directories and tracks depth", () => {
    const rows = flattenLibraryRows({
      entriesByDir: tree,
      expandedDirectories: new Set(["Docs"]),
      sort: DEFAULT_LIBRARY_SORT,
      typeFilter: "all",
      query: "",
    });
    expect(rows.map((r) => [r.entry.relativePath, r.depth])).toEqual([
      ["Artifacts", 0],
      ["Docs", 0],
      ["Docs/sub", 1],
      ["Docs/brief.pdf", 1],
      ["notes.md", 0],
    ]);
  });

  it("searches every loaded directory regardless of expansion", () => {
    const rows = flattenLibraryRows({
      entriesByDir: tree,
      expandedDirectories: new Set(),
      sort: DEFAULT_LIBRARY_SORT,
      typeFilter: "all",
      query: "deep",
    });
    expect(rows.map((r) => r.entry.relativePath)).toEqual(["Docs", "Docs/sub", "Docs/sub/deep.md"]);
  });

  it("under a type filter shows a directory only when it yields visible children", () => {
    const rows = flattenLibraryRows({
      entriesByDir: tree,
      expandedDirectories: new Set(),
      sort: DEFAULT_LIBRARY_SORT,
      typeFilter: "images",
      query: "",
    });
    expect(rows.map((r) => r.entry.relativePath)).toEqual(["Artifacts", "Artifacts/logo.png"]);
  });

  it("uses host search results beyond loaded folders and synthesizes ancestors", () => {
    const rows = flattenLibraryRows({
      entriesByDir: new Map([["", [entry("notes.md")]]]),
      expandedDirectories: new Set(),
      sort: DEFAULT_LIBRARY_SORT,
      typeFilter: "all",
      query: "deep",
      searchEntries: [
        entry("deep.md", "file", { relativePath: "Unloaded/sub/deep.md" }),
      ],
    });
    expect(rows.map((row) => [row.entry.relativePath, row.depth])).toEqual([
      ["Unloaded", 0],
      ["Unloaded/sub", 1],
      ["Unloaded/sub/deep.md", 2],
    ]);
  });

  it("applies type filtering to host search results while retaining ancestor containers", () => {
    const rows = flattenLibraryRows({
      entriesByDir: new Map(),
      expandedDirectories: new Set(),
      sort: DEFAULT_LIBRARY_SORT,
      typeFilter: "images",
      query: "sub",
      searchEntries: [
        entry("deep.md", "file", { relativePath: "Docs/sub/deep.md" }),
        entry("photo.png", "file", { relativePath: "Docs/sub/photo.png" }),
      ],
    });
    expect(rows.map((row) => row.entry.relativePath)).toEqual([
      "Docs",
      "Docs/sub",
      "Docs/sub/photo.png",
    ]);
  });

  it("ignores host search results when the query is empty", () => {
    const rows = flattenLibraryRows({
      entriesByDir: new Map([["", [entry("notes.md")]]]),
      expandedDirectories: new Set(),
      sort: DEFAULT_LIBRARY_SORT,
      typeFilter: "all",
      query: "",
      searchEntries: [entry("deep.md", "file", { relativePath: "Docs/deep.md" })],
    });
    expect(rows.map((row) => row.entry.relativePath)).toEqual(["notes.md"]);
  });
});

describe("defaults", () => {
  it("expands the seeded Artifacts folder by default", () => {
    expect(DEFAULT_EXPANDED_DIRECTORIES.has("Artifacts")).toBe(true);
    expect(DEFAULT_LIBRARY_SORT).toEqual({ key: "name", direction: "asc" });
  });
});

describe("library sync state", () => {
  const base: LibraryStatus = {
    root: "/data/library/project",
    remoteConfigured: false,
    remoteUrl: null,
    lastPushAt: null,
    lastPushError: null,
    retryAt: null,
  };

  it("reports local, synced and failed for the footer", () => {
    expect(librarySyncState(null)).toBe("local");
    expect(librarySyncState(base)).toBe("local");
    expect(
      librarySyncState({
        ...base,
        remoteConfigured: true,
        remoteUrl: "git@github.com:me/library.git",
      }),
    ).toBe("synced");
    expect(
      librarySyncState({ ...base, remoteConfigured: true, lastPushError: "remote rejected" }),
    ).toBe("failed");
  });

  it("blocks manual retries only inside the backoff window", () => {
    const status: LibraryStatus = {
      ...base,
      remoteConfigured: true,
      retryAt: "2026-11-15T10:00:30Z",
    };
    const now = Date.parse("2026-11-15T10:00:00Z");
    expect(pushRetryPending(status, now)).toBe(true);
    expect(pushRetryPending(status, Date.parse("2026-11-15T10:00:31Z"))).toBe(false);
    expect(pushRetryPending(base, now)).toBe(false);
    expect(pushRetryPending({ ...status, retryAt: "not a date" }, now)).toBe(false);
  });
});