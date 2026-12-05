// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LibraryEntry } from "./library";
import { useLibrary } from "./useLibrary";

const host = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: host.invoke,
  isTauri: () => true,
}));

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

type SearchReply = { entries: LibraryEntry[]; truncated: boolean };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function entry(relativePath: string): LibraryEntry {
  return {
    name: relativePath.split("/").at(-1) ?? relativePath,
    relativePath,
    kind: "file",
    sizeBytes: 10,
    modifiedAt: "2026-11-14T00:00:00Z",
  };
}

const status = {
  root: "/data/library/repo",
  remoteConfigured: false,
  remoteUrl: null,
  lastPushAt: null,
  lastPushError: null,
  retryAt: null,
};

const flushPromises = async () => {
  for (let index = 0; index < 12; index += 1) await Promise.resolve();
};
const flush = () => act(flushPromises);

describe("useLibrary recursive search", () => {
  let root: ReturnType<typeof createRoot>;
  let latest: ReturnType<typeof useLibrary>;
  const searches = new Map<string, ReturnType<typeof deferred<SearchReply>>>();

  function Probe({ cwd, query }: { cwd: string; query: string }) {
    latest = useLibrary(cwd, true, query);
    return null;
  }

  const render = (cwd: string, query: string) =>
    act(() => root.render(createElement(Probe, { cwd, query })));

  beforeEach(() => {
    searches.clear();
    host.invoke.mockReset();
    host.invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
      if (command === "library_list") return [];
      if (command === "library_status") return status;
      if (command === "library_mkdir") return "new-sha";
      if (command === "library_cancel_search") return undefined;
      if (command === "library_search") {
        const query = String(args?.query ?? "");
        return searches.get(query)?.promise ?? { entries: [], truncated: false };
      }
      throw new Error(`Unexpected command: ${command}`);
    });
    root = createRoot(document.createElement("div"));
  });

  afterEach(() => {
    act(() => root.unmount());
  });

  it("searches with an owner id and exposes bounded host results", async () => {
    const pending = deferred<SearchReply>();
    searches.set("deep", pending);
    render("/repo", "deep");
    await flush();

    expect(host.invoke).toHaveBeenCalledWith("library_search", {
      cwd: "/repo",
      query: "deep",
      searchId: expect.any(String),
    });
    expect(latest.searchBusy).toBe(true);

    await act(async () => {
      pending.resolve({ entries: [entry("Docs/sub/deep.md")], truncated: true });
      await flushPromises();
    });

    expect(latest.searchEntries.map((found) => found.relativePath)).toEqual([
      "Docs/sub/deep.md",
    ]);
    expect(latest.searchTruncated).toBe(true);
    expect(latest.searchBusy).toBe(false);
  });

  it("cancels a superseded query and ignores its late response", async () => {
    const oldSearch = deferred<SearchReply>();
    const newSearch = deferred<SearchReply>();
    searches.set("old", oldSearch);
    searches.set("new", newSearch);
    render("/repo", "old");
    await flush();
    const firstCall = host.invoke.mock.calls.find(([command]) => command === "library_search");
    const firstId = firstCall?.[1]?.searchId as string;

    render("/repo", "new");
    await flush();
    const secondCall = host.invoke.mock.calls.filter(([command]) => command === "library_search")[1];
    const secondId = secondCall?.[1]?.searchId as string;
    expect(secondId).not.toBe(firstId);
    expect(host.invoke).toHaveBeenCalledWith("library_cancel_search", {
      cwd: "/repo",
      searchId: firstId,
    });

    await act(async () => {
      oldSearch.resolve({ entries: [entry("old.md")], truncated: false });
      await flushPromises();
    });
    expect(latest.searchEntries).toEqual([]);

    await act(async () => {
      newSearch.resolve({ entries: [entry("new.md")], truncated: false });
      await flushPromises();
    });
    expect(latest.searchEntries.map((found) => found.relativePath)).toEqual(["new.md"]);
  });

  it("cancels and clears search state when the query is cleared", async () => {
    const pending = deferred<SearchReply>();
    searches.set("deep", pending);
    render("/repo", "deep");
    await flush();
    const searchId = host.invoke.mock.calls.find(([command]) => command === "library_search")?.[1]
      ?.searchId as string;
    await act(async () => {
      pending.resolve({ entries: [entry("deep.md")], truncated: false });
      await flushPromises();
    });

    render("/repo", "");
    await flush();
    expect(host.invoke).toHaveBeenCalledWith("library_cancel_search", {
      cwd: "/repo",
      searchId,
    });
    expect(latest.searchEntries).toEqual([]);
    expect(latest.searchTruncated).toBe(false);
    expect(latest.searchBusy).toBe(false);
  });

  it("refreshes an active search after a successful mutation", async () => {
    const firstSearch = deferred<SearchReply>();
    searches.set("deep", firstSearch);
    render("/repo", "deep");
    await flush();
    await act(async () => {
      firstSearch.resolve({ entries: [entry("before.md")], truncated: false });
      await flushPromises();
    });

    const refreshedSearch = deferred<SearchReply>();
    searches.set("deep", refreshedSearch);
    await act(async () => {
      await latest.mkdir("Docs");
      await flushPromises();
    });
    expect(
      host.invoke.mock.calls.filter(([command]) => command === "library_search"),
    ).toHaveLength(2);

    await act(async () => {
      refreshedSearch.resolve({ entries: [entry("after.md")], truncated: false });
      await flushPromises();
    });
    expect(latest.searchEntries.map((found) => found.relativePath)).toEqual(["after.md"]);
  });

  it("cancels the previous project search and suppresses its response", async () => {
    const oldSearch = deferred<SearchReply>();
    const newSearch = deferred<SearchReply>();
    searches.set("deep", oldSearch);
    render("/one", "deep");
    await flush();
    const firstId = host.invoke.mock.calls.find(([command]) => command === "library_search")?.[1]
      ?.searchId as string;

    searches.set("deep", newSearch);
    render("/two", "deep");
    await flush();
    expect(host.invoke).toHaveBeenCalledWith("library_cancel_search", {
      cwd: "/one",
      searchId: firstId,
    });

    await act(async () => {
      oldSearch.resolve({ entries: [entry("one.md")], truncated: false });
      await flushPromises();
    });
    expect(latest.searchEntries).toEqual([]);

    await act(async () => {
      newSearch.resolve({ entries: [entry("two.md")], truncated: false });
      await flushPromises();
    });
    expect(latest.searchEntries.map((found) => found.relativePath)).toEqual(["two.md"]);
  });
});
