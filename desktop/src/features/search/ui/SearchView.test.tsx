// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { SearchView } from "./SearchView";
import type { ProjectSearchOptions, ProjectSearchResult } from "../model/search";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

let container: HTMLDivElement;
let root: Root;
let onClose: ReturnType<typeof vi.fn>;
let onOpenFile: ReturnType<typeof vi.fn>;

type Fixture = (
  options: ProjectSearchOptions,
) => ProjectSearchResult | Promise<ProjectSearchResult>;

function result(
  overrides: Partial<ProjectSearchResult> = {},
): ProjectSearchResult {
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

function contentResult(
  matches: ProjectSearchResult["matches"],
  overrides: Partial<ProjectSearchResult> = {},
): ProjectSearchResult {
  return result({
    matches,
    total: matches.length,
    fileCount: new Set(matches.map((m) => m.path)).size,
    ...overrides,
  });
}

function mockBackend(fixture: Fixture) {
  const searchCalls: ProjectSearchOptions[] = [];
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "list_project_files") return [];
    if (command === "session_search") return { hits: [], truncated: false };
    if (command === "cancel_session_search") return undefined;
    if (command === "cancel_project_search") return undefined;
    if (command === "search_project") {
      const options = (args as { options: ProjectSearchOptions }).options;
      searchCalls.push(options);
      return fixture(options);
    }
    if (command.startsWith("plugin:event|")) return 0;
    return undefined;
  });
  return { searchCalls };
}

async function flush(ms = 240) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
  await act(async () => {
    await Promise.resolve();
  });
}

async function typeQuery(value: string) {
  const input = document.querySelector<HTMLInputElement>(
    'input[aria-label="Search"]',
  )!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function buttonByName(name: string): HTMLButtonElement {
  return [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (button) => button.textContent?.trim() === name,
  )!;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  vi.mocked(invoke).mockReset();
  onClose = vi.fn();
  onOpenFile = vi.fn();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function render() {
  await act(async () => {
    root.render(
      createElement(SearchView, {
        cwd: "/repo",
        recents: [],
        history: [],
        sessions: [],
        onClose,
        onNewSession: vi.fn(),
        onPickProject: vi.fn(),
        onOpenFile,
        onOpenSession: vi.fn(),
        onOpenProject: vi.fn(),
      }),
    );
  });
  await act(async () => {
    await Promise.resolve();
  });
}

describe("SearchView file search modes", () => {
  it("exposes an accessible mode selector and passes the mode through", async () => {
    const { searchCalls } = mockBackend((options) => {
      if (options.mode === "files_with_matches") {
        return result({
          files: [{ path: "/repo/src/a.ts", relative: "src/a.ts" }],
          total: 1,
          fileCount: 1,
        });
      }
      return contentResult([
        {
          path: "/repo/src/a.ts",
          relative: "src/a.ts",
          line: 3,
          column: 1,
          preview: "needle",
        },
      ]);
    });
    await render();
    await typeQuery("needle");
    await flush();

    const group = document.querySelector(
      '[role="group"][aria-label="File result mode"]',
    );
    expect(group).toBeTruthy();
    const content = buttonByName("Content");
    const files = buttonByName("Matching files");
    const counts = buttonByName("Match counts");
    expect(content.getAttribute("aria-pressed")).toBe("true");
    expect(files.getAttribute("aria-pressed")).toBe("false");
    expect(counts.getAttribute("aria-pressed")).toBe("false");
    expect(searchCalls[searchCalls.length - 1]?.mode).toBe("content");

    await act(async () => files.click());
    await flush();
    expect(files.getAttribute("aria-pressed")).toBe("true");
    expect(searchCalls[searchCalls.length - 1]?.mode).toBe("files_with_matches");
    expect(document.body.textContent).toContain("1 file");
  });

  it("shows totals and the limited indicator when truncated without more pages", async () => {
    mockBackend(() =>
      contentResult(
        [
          {
            path: "/repo/src/a.ts",
            relative: "src/a.ts",
            line: 1,
            column: 1,
            preview: "needle",
          },
          {
            path: "/repo/src/a.ts",
            relative: "src/a.ts",
            line: 4,
            column: 1,
            preview: "needle",
          },
          {
            path: "/repo/src/b.ts",
            relative: "src/b.ts",
            line: 2,
            column: 1,
            preview: "needle",
          },
        ],
        { total: 3, fileCount: 2, truncated: true },
      ),
    );
    await render();
    await typeQuery("needle");
    await flush();

    const summary = document.querySelector("[data-search-summary]");
    expect(summary?.textContent).toBe("3 results in 2 files (limited)");
  });

  it("loads the next page with offset=nextOffset and appends without duplicates", async () => {
    const { searchCalls } = mockBackend((options) => {
      if (options.offset === 2) {
        return contentResult(
          [
            {
              path: "/repo/src/a.ts",
              relative: "src/a.ts",
              line: 2,
              column: 1,
              preview: "needle",
            },
            {
              path: "/repo/src/b.ts",
              relative: "src/b.ts",
              line: 1,
              column: 1,
              preview: "needle",
            },
          ],
          { total: 3, fileCount: 2, hasMore: false, nextOffset: null },
        );
      }
      return contentResult(
        [
          {
            path: "/repo/src/a.ts",
            relative: "src/a.ts",
            line: 1,
            column: 1,
            preview: "needle one",
          },
          {
            path: "/repo/src/a.ts",
            relative: "src/a.ts",
            line: 2,
            column: 1,
            preview: "needle two",
          },
        ],
        { total: 3, fileCount: 2, hasMore: true, nextOffset: 2, truncated: true },
      );
    });
    await render();
    await typeQuery("needle");
    await flush();

    const firstId = searchCalls[0]!.searchId;
    const loadMore = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Load more file results"]',
    )!;
    expect(loadMore).toBeTruthy();
    await act(async () => loadMore.click());
    await flush(20);

    expect(searchCalls).toHaveLength(2);
    expect(searchCalls[1]).toMatchObject({ offset: 2, mode: "content" });
    expect(searchCalls[1]!.searchId).not.toBe(firstId);
    const options = [...document.querySelectorAll('[role="option"]')].map(
      (node) => node.textContent,
    );
    expect(options.filter((text) => text?.includes("needle two"))).toHaveLength(
      1,
    );
    expect(options.some((text) => text?.includes("needle one"))).toBe(true);
    expect(
      document.querySelector('button[aria-label="Load more file results"]'),
    ).toBeNull();
  });

  it("opens content hits with line and column on click and Enter", async () => {
    mockBackend(() =>
      contentResult([
        {
          path: "/repo/src/a.ts",
          relative: "src/a.ts",
          line: 7,
          column: 4,
          preview: "const needle = 1",
        },
      ]),
    );
    await render();
    await typeQuery("needle");
    await flush();

    const input = document.querySelector<HTMLInputElement>(
      'input[aria-label="Search"]',
    )!;
    input.focus();
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    expect(onOpenFile).toHaveBeenCalledWith(
      "/repo/src/a.ts",
      { line: 7, column: 4 },
      { exact: true },
    );
    expect(onClose).toHaveBeenCalledWith(false);

    onOpenFile.mockClear();
    const option = document.querySelector<HTMLButtonElement>(
      '[role="option"]',
    )!;
    await act(async () => option.click());
    expect(onOpenFile).toHaveBeenCalledWith(
      "/repo/src/a.ts",
      { line: 7, column: 4 },
      { exact: true },
    );
  });

  it("opens file and count rows without line navigation", async () => {
    mockBackend((options) => {
      if (options.mode === "count") {
        return result({
          counts: [
            { path: "/repo/src/a.ts", relative: "src/a.ts", count: 5 },
          ],
          total: 5,
          fileCount: 1,
        });
      }
      return result({
        files: [{ path: "/repo/src/a.ts", relative: "src/a.ts" }],
        total: 1,
        fileCount: 1,
      });
    });
    await render();
    await typeQuery("needle");
    await flush();

    await act(async () => buttonByName("Matching files").click());
    await flush();
    const fileRow = document.querySelector<HTMLButtonElement>(
      '[role="option"]',
    )!;
    await act(async () => fileRow.click());
    expect(onOpenFile).toHaveBeenCalledWith(
      "/repo/src/a.ts",
      undefined,
      { exact: true },
    );

    onOpenFile.mockClear();
    await act(async () => buttonByName("Match counts").click());
    await flush();
    expect(document.body.textContent).toContain("5 matches in 1 file");
    const countRow = document.querySelector<HTMLButtonElement>(
      '[role="option"]',
    )!;
    await act(async () => countRow.click());
    expect(onOpenFile).toHaveBeenCalledWith(
      "/repo/src/a.ts",
      undefined,
      { exact: true },
    );
  });

  it("closes on Escape", async () => {
    mockBackend(() => contentResult([]));
    await render();
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(onClose).toHaveBeenCalled();
  });

  it("does not repeat the session search when only the file mode changes", async () => {
    const sessionCalls: unknown[] = [];
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command === "list_project_files") return [];
      if (command === "session_search") {
        sessionCalls.push(args);
        return { hits: [], truncated: false };
      }
      if (command === "cancel_session_search") return undefined;
      if (command === "cancel_project_search") return undefined;
      if (command === "search_project") {
        const options = (args as { options: ProjectSearchOptions }).options;
        return options.mode === "files_with_matches"
          ? result({
              files: [{ path: "/repo/src/a.ts", relative: "src/a.ts" }],
              total: 1,
              fileCount: 1,
            })
          : contentResult([
              {
                path: "/repo/src/a.ts",
                relative: "src/a.ts",
                line: 1,
                column: 1,
                preview: "needle",
              },
            ]);
      }
      if (command.startsWith("plugin:event|")) return 0;
      return undefined;
    });
    await render();
    await typeQuery("needle");
    await flush();
    expect(sessionCalls).toHaveLength(1);

    await act(async () => buttonByName("Matching files").click());
    await flush();
    expect(sessionCalls).toHaveLength(1);
    expect(document.body.textContent).toContain("1 file");
  });

  it("shows a file-search error even when other results are present", async () => {
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command === "list_project_files") return [];
      if (command === "session_search") {
        return {
          hits: [
            {
              kind: "conversation",
              sessionId: "s1",
              cwd: "/repo",
              harness: "claude",
              title: "needle chat",
              updatedAt: Date.now(),
              preview: "",
            },
          ],
          truncated: false,
        };
      }
      if (command === "cancel_session_search") return undefined;
      if (command === "cancel_project_search") return undefined;
      if (command === "search_project") {
        void args;
        throw new Error("Invalid regular expression: (");
      }
      if (command.startsWith("plugin:event|")) return 0;
      return undefined;
    });
    await render();
    await typeQuery("needle");
    await flush();

    expect(document.querySelectorAll('[role="option"]').length).toBeGreaterThan(
      0,
    );
    const alert = document.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Invalid regular expression");
  });

  it("highlights unicode previews without shifting slices", async () => {
    mockBackend(() =>
      contentResult([
        {
          path: "/repo/src/u.ts",
          relative: "src/u.ts",
          line: 1,
          column: 3,
          preview: "\u0130\u0130 needle",
        },
      ]),
    );
    await render();
    await typeQuery("needle");
    await flush();

    const option = document.querySelector('[role="option"]')!;
    expect(option.textContent).toContain("\u0130\u0130 needle");
    const mark = option.querySelector(".text-accent");
    expect(mark?.textContent).toBe("needle");
  });
})
