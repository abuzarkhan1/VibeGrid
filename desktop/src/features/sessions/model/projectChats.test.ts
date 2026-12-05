// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import type { SessionSummary } from "../data/sessionStore";
import { DEFAULT_SESSION_SIDEBAR_FILTERS } from "./sessionFilters";
import { projectChatEntries } from "./projectChats";

const NOW = 1_700_000_000_000;

function row(
  id: string,
  cwd: string,
  patch: Partial<SessionSummary> = {},
): SessionSummary {
  return {
    id,
    cwd,
    harness: "claude",
    model: "opus",
    runtimeMode: "supervised",
    title: id,
    createdAt: NOW - 60_000,
    updatedAt: NOW - 60_000,
    ...patch,
  };
}

const BASE = {
  folders: [],
  filters: DEFAULT_SESSION_SIDEBAR_FILTERS,
  busyIds: new Set<string>(),
  approvalIds: new Set<string>(),
  doneIds: new Set<string>(),
  now: NOW,
  pinnedCollapsed: false,
  limit: 32,
};
const A = "/projects/a";
const B = "/projects/b";

beforeEach(() => localStorage.clear());

describe("projectChatEntries", () => {
  it("keeps only the project's rows", () => {
    const result = projectChatEntries({
      ...BASE,
      path: A,
      sessions: [row("a1", A), row("b1", B)],
    });
    expect(
      result.entries.map((e) => (e.kind === "session" ? e.session.id : e.kind)),
    ).toEqual(["a1"]);
    expect(result.total).toBe(1);
  });

  it("orders pinned first, then folders, then loose rows newest first", () => {
    const result = projectChatEntries({
      ...BASE,
      path: A,
      sessions: [
        row("old", A, { updatedAt: NOW - 3_000 }),
        row("new", A, { updatedAt: NOW - 1_000 }),
        row("pin", A, { pinned: true, updatedAt: NOW - 9_000 }),
      ],
    });
    expect(
      result.entries.map((e) => (e.kind === "session" ? e.session.id : e.kind)),
    ).toEqual(["pinned", "new", "old"]);
  });

  it("pages loose rows and reports more", () => {
    const sessions = Array.from({ length: 40 }, (_, i) =>
      row(`s${i}`, A, { updatedAt: NOW - i * 1_000 }),
    );
    const first = projectChatEntries({ ...BASE, path: A, sessions, limit: 32 });
    expect(first.shown).toBe(32);
    expect(first.hasMore).toBe(true);
    const all = projectChatEntries({ ...BASE, path: A, sessions, limit: 64 });
    expect(all.shown).toBe(40);
    expect(all.hasMore).toBe(false);
  });

  it("keeps folder members regardless of the loose page", () => {
    const sessions = [row("f1", A), row("f2", A), row("loose", A)];
    const result = projectChatEntries({
      ...BASE,
      path: A,
      sessions,
      folders: [
        { id: "f", name: "Folder", sessionIds: ["f1", "f2"], collapsed: false },
      ],
      limit: 32,
    });
    const folder = result.entries.find((e) => e.kind === "folder");
    expect(
      folder && folder.kind === "folder"
        ? folder.sessions.map((s) => s.id)
        : [],
    ).toEqual(["f1", "f2"]);
  });

  it("switches to archived rows while the archived filter is on", () => {
    const sessions = [row("live", A), row("gone", A, { archived: true })];
    const live = projectChatEntries({ ...BASE, path: A, sessions });
    expect(
      live.entries.map((e) => (e.kind === "session" ? e.session.id : e.kind)),
    ).toEqual(["live"]);
    const archived = projectChatEntries({
      ...BASE,
      path: A,
      sessions,
      filters: { ...DEFAULT_SESSION_SIDEBAR_FILTERS, showArchived: true },
    });
    expect(
      archived.entries.map((e) =>
        e.kind === "session" ? e.session.id : e.kind,
      ),
    ).toEqual(["gone"]);
  });

  it("drops Mono sessions, ephemeral sessions and orchestration leads", () => {
    const result = projectChatEntries({
      ...BASE,
      path: A,
      sessions: [
        row("plain", A),
        row("eph", A, { ephemeral: true } as SessionSummary),
        row("lead", A, { orchestrationLeadId: "lead" }),
      ],
    });
    expect(
      result.entries.map((e) => (e.kind === "session" ? e.session.id : e.kind)),
    ).toEqual(["plain"]);
  });

  it("nests app-started children under their caller", () => {
    const result = projectChatEntries({
      ...BASE,
      path: A,
      sessions: [row("caller", A), row("app-caller-1", A)],
    });
    expect([...result.started.childIds]).toEqual(["app-caller-1"]);
    expect(result.started.byParent.get("caller")?.map((s) => s.id)).toEqual([
      "app-caller-1",
    ]);
    expect(
      result.entries.map((e) => (e.kind === "session" ? e.session.id : e.kind)),
    ).toEqual(["caller"]);
  });

  it("shows a hidden session only when a listed session started it", () => {
    const result = projectChatEntries({
      ...BASE,
      path: A,
      sessions: [
        row("caller", A),
        row("app-caller-1", A, { sidebarHidden: true }),
      ],
    });
    expect(result.total).toBe(2);
  });

  it("reports whether the project has any rows before filters", () => {
    const empty = projectChatEntries({ ...BASE, path: A, sessions: [] });
    expect(empty.hasSessions).toBe(false);
    const filtered = projectChatEntries({
      ...BASE,
      path: A,
      sessions: [row("a1", A)],
      filters: { ...DEFAULT_SESSION_SIDEBAR_FILTERS, time: "today" },
      now: NOW + 8 * 24 * 60 * 60 * 1000,
    });
    expect(filtered.hasSessions).toBe(true);
    expect(filtered.total).toBe(0);
  });

  it("keeps the flatten-to-root rail while nesting is off", () => {
    const result = projectChatEntries({
      ...BASE,
      path: A,
      sessions: [row("p", A), row("app-p-1", A), row("app-app-p-1-2", A)],
    });
    expect(result.started.nesting).toBeUndefined();
    // Legacy: the grandchild joins the topmost caller, single level.
    expect(
      result.started.byParent.get("p")?.map((s) => s.id).sort(),
    ).toEqual(["app-app-p-1-2", "app-p-1"]);
  });

  it("nests multi-level in DFS order when the setting is on", () => {
    const result = projectChatEntries({
      ...BASE,
      path: A,
      nestChildThreads: true,
      sessions: [
        row("app-p-1", A, { updatedAt: NOW - 3_000 }),
        row("p", A, { updatedAt: NOW - 9_000 }),
        row("app-app-p-1-2", A, { updatedAt: NOW - 2_000 }),
        row("solo", A, { updatedAt: NOW - 1_000 }),
      ],
    });
    expect(
      result.entries.map((e) => (e.kind === "session" ? e.session.id : e.kind)),
    ).toEqual(["solo", "p"]);
    const nesting = result.started.nesting!;
    expect([...result.started.childIds].sort()).toEqual([
      "app-app-p-1-2",
      "app-p-1",
    ]);
    expect(
      nesting.descendantsByRoot.get("p")?.map((e) => [e.session.id, e.depth]),
    ).toEqual([
      ["app-p-1", 1],
      ["app-app-p-1-2", 2],
    ]);
    expect(nesting.byId.get("p")?.childCount).toBe(1);
    expect(nesting.byId.get("app-p-1")?.childCount).toBe(1);
    expect(nesting.byId.get("app-app-p-1-2")?.isLastChild).toBe(true);
  });

  it("hides a folded parent's whole subtree without re-listing it", () => {
    const result = projectChatEntries({
      ...BASE,
      path: A,
      nestChildThreads: true,
      collapsedChildParentIds: new Set(["p"]),
      sessions: [row("p", A), row("app-p-1", A), row("app-app-p-1-2", A)],
    });
    expect(
      result.entries.map((e) => (e.kind === "session" ? e.session.id : e.kind)),
    ).toEqual(["p"]);
    const nesting = result.started.nesting!;
    expect(nesting.byId.get("p")?.childrenCollapsed).toBe(true);
    expect(nesting.descendantsByRoot.has("p")).toBe(false);
    expect([...result.started.childIds].sort()).toEqual([
      "app-app-p-1-2",
      "app-p-1",
    ]);
  });

  it("detaches a pinned child with its own children when nesting", () => {
    const result = projectChatEntries({
      ...BASE,
      path: A,
      nestChildThreads: true,
      sessions: [
        row("p", A),
        row("c", A, { pinned: true, sourceSessionId: "p", creationSource: "agent" }),
        row("g", A, { sourceSessionId: "c", creationSource: "agent" }),
      ],
    });
    const kinds = result.entries.map((e) =>
      e.kind === "session" ? e.session.id : e.kind,
    );
    expect(kinds).toEqual(["pinned", "p"]);
    const nesting = result.started.nesting!;
    expect(result.started.childIds.has("c")).toBe(false);
    expect(result.started.childIds.has("g")).toBe(true);
    expect(nesting.descendantsByRoot.get("c")?.map((e) => e.session.id)).toEqual([
      "g",
    ]);
  });

  it("keeps the active nested row's creator visible past the page cap", () => {
    const roots = Array.from({ length: 40 }, (_, i) =>
      row(`s${i}`, A, { updatedAt: NOW - i * 1_000 }),
    );
    const result = projectChatEntries({
      ...BASE,
      path: A,
      nestChildThreads: true,
      limit: 32,
      activeSessionId: "app-s39-1",
      sessions: [...roots, row("app-s39-1", A)],
    });
    // s39 is the 40th loose row; the window grows to keep the creator shown.
    expect(result.shown).toBe(40);
    expect(result.hasMore).toBe(false);
  });

  it("re-listes a hidden child with an explicit creator", () => {
    const result = projectChatEntries({
      ...BASE,
      path: A,
      nestChildThreads: true,
      sessions: [
        row("caller", A),
        row("hidden-child", A, {
          sidebarHidden: true,
          sourceSessionId: "caller",
          creationSource: "agent",
        }),
      ],
    });
    expect(result.total).toBe(2);
    expect(result.started.childIds.has("hidden-child")).toBe(true);
  });
});
