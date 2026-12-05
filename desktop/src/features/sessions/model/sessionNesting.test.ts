// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { SessionSummary } from "../data/sessionStore";
import {
  collectSessionDescendants,
  groupSessionChildren,
  groupSessionFamilies,
  nestSessionEntries,
  resolveChildThreadsTone,
  sessionAncestorIds,
  sessionCreatorId,
  startedSessionCaller,
} from "./sessionNesting";

const NOW = 1_700_000_000_000;
const A = "/projects/a";
const B = "/projects/b";

function mk(
  id: string,
  sourceId?: string,
  patch: Partial<SessionSummary> = {},
): SessionSummary {
  return {
    id,
    cwd: A,
    harness: "claude",
    model: "opus",
    runtimeMode: "supervised",
    title: id,
    createdAt: NOW - 60_000,
    updatedAt: NOW - 60_000,
    ...(sourceId ? { sourceSessionId: sourceId, creationSource: "agent" } : {}),
    ...patch,
  };
}

const ids = (entries: { session: { id: string } }[]) =>
  entries.map((entry) => entry.session.id);

describe("nestSessionEntries", () => {
  it("nests children under their creator, multi-level, in DFS order", () => {
    const entries = nestSessionEntries(
      [mk("c1", "p"), mk("p"), mk("g", "c1"), mk("c2", "p"), mk("other")],
      new Set(),
    );
    expect(ids(entries)).toEqual(["p", "c1", "g", "c2", "other"]);
    expect(entries.map((entry) => entry.depth)).toEqual([0, 1, 2, 1, 0]);
    expect(entries[0]?.childCount).toBe(2);
    expect(entries.map((entry) => entry.isLastChild)).toEqual([
      undefined,
      false,
      true,
      true,
      undefined,
    ]);
    // g sits under c1, which has a later sibling (c2), so p's stem runs past g.
    expect(entries[2]?.guideContinues).toEqual([true]);
    // c2 is a direct child of the root: no ancestor stems above its parent's.
    expect(entries[3]?.guideContinues).toEqual([]);
  });

  it("nests legacy app-CLI children by the id convention, multi-level", () => {
    const entries = nestSessionEntries(
      [mk("app-p-1"), mk("p"), mk("app-app-p-1-2"), mk("solo")],
      new Set(),
    );
    expect(ids(entries)).toEqual(["p", "app-p-1", "app-app-p-1-2", "solo"]);
    expect(entries.map((entry) => entry.depth)).toEqual([0, 1, 2, 0]);
    expect(entries[1]?.childCount).toBe(1);
  });

  it("prefers explicit provenance over the id convention", () => {
    // The id names `other` as caller, but the recorded creator is `p`.
    const entries = nestSessionEntries(
      [mk("p"), mk("other"), mk("app-other-1", "p")],
      new Set(),
    );
    expect(ids(entries)).toEqual(["p", "app-other-1", "other"]);
    expect(entries[1]?.depth).toBe(1);
  });

  it("does not gate nesting on creationSource", () => {
    const entries = nestSessionEntries(
      [mk("p"), mk("c", "p", { creationSource: undefined })],
      new Set(),
    );
    expect(ids(entries)).toEqual(["p", "c"]);
    expect(entries[1]?.depth).toBe(1);
  });

  it("keeps a thread top-level when its creator is absent", () => {
    const entries = nestSessionEntries([mk("c", "gone")], new Set());
    expect(entries.map((entry) => entry.depth)).toEqual([0]);
  });

  it("keeps a child top-level when its creator is in another project", () => {
    const entries = nestSessionEntries(
      [mk("p"), mk("c", "p", { cwd: B })],
      new Set(),
    );
    expect(ids(entries)).toEqual(["p", "c"]);
    expect(entries.map((entry) => entry.depth)).toEqual([0, 0]);
  });

  it("keeps a self-linked session top-level without children", () => {
    const entries = nestSessionEntries([mk("a", "a")], new Set());
    expect(ids(entries)).toEqual(["a"]);
    expect(entries[0]?.childCount).toBeUndefined();
  });

  it("hides every child of a collapsed parent", () => {
    const hidden = nestSessionEntries(
      [mk("p"), mk("c1", "p"), mk("g", "c1"), mk("c2", "p")],
      new Set(["p"]),
    );
    expect(ids(hidden)).toEqual(["p"]);
    expect(hidden[0]?.childrenCollapsed).toBe(true);
    expect(hidden[0]?.childCount).toBe(2);
  });

  it("keeps collapsed subtrees hidden while unrelated cycles surface", () => {
    const entries = nestSessionEntries(
      [mk("p"), mk("c", "p"), mk("a", "b"), mk("b", "a")],
      new Set(["p"]),
    );
    expect(ids(entries)).toEqual(["p", "a", "b"]);
  });

  it("detaches a thread from its creator while keeping its own children", () => {
    const entries = nestSessionEntries(
      [mk("p"), mk("c", "p"), mk("g", "c")],
      new Set(),
      new Set(["c"]),
    );
    expect(groupSessionFamilies(entries).map(ids)).toEqual([["p"], ["c", "g"]]);
    expect(entries[1]?.depth).toBe(0);
    expect(entries[2]?.depth).toBe(1);
  });

  it("survives cycles by surfacing them top-level", () => {
    const entries = nestSessionEntries([mk("a", "b"), mk("b", "a")], new Set());
    expect(ids(entries).sort()).toEqual(["a", "b"]);
    // The cycle has no root; the fallback surfaces it rather than losing it.
    expect(entries[0]?.depth).toBe(0);
  });

  it("groups each top-level row with its visible descendants", () => {
    const entries = nestSessionEntries(
      [mk("p"), mk("c1", "p"), mk("g", "c1"), mk("solo")],
      new Set(),
    );
    expect(groupSessionFamilies(entries).map(ids)).toEqual([
      ["p", "c1", "g"],
      ["solo"],
    ]);
  });
});

describe("sessionCreatorId / startedSessionCaller", () => {
  it("resolves the longest listed hyphen prefix", () => {
    const listed = new Set(["ab3c-98dc", "ab3c"]);
    expect(startedSessionCaller("app-ab3c-98dc-3a64", listed)).toBe(
      "ab3c-98dc",
    );
    expect(startedSessionCaller("app-mono-1-task", new Set())).toBeUndefined();
    expect(startedSessionCaller("plain", listed)).toBeUndefined();
  });

  it("never resolves a self-link", () => {
    expect(
      sessionCreatorId(mk("a", "a"), new Set(["a"])),
    ).toBeUndefined();
    expect(
      sessionCreatorId({ id: "app-a-1" }, new Set(["app-a-1"])),
    ).toBeUndefined();
  });
});

describe("groupSessionChildren", () => {
  it("counts direct created children per creator", () => {
    const counts = groupSessionChildren([
      mk("p"),
      mk("c1", "p"),
      mk("c2", "p"),
      mk("g", "c1"),
    ]);
    expect(counts.get("p")?.map((session) => session.id)).toEqual(["c1", "c2"]);
    expect(counts.get("c1")).toHaveLength(1);
    expect(counts.get("g")).toBeUndefined();
  });

  it("excludes cross-project creators", () => {
    const counts = groupSessionChildren([mk("p"), mk("c", "p", { cwd: B })]);
    expect(counts.size).toBe(0);
  });
});

describe("collectSessionDescendants", () => {
  it("collects every level, nearest first, and stops at cycles", () => {
    const children = new Map<string, SessionSummary[]>([
      ["p", [mk("c1"), mk("c2")]],
      ["c1", [mk("g")]],
      ["g", [mk("p")]],
    ]);
    expect(
      collectSessionDescendants("p", children).map((session) => session.id),
    ).toEqual(["c1", "c2", "g"]);
    expect(collectSessionDescendants("p", null)).toEqual([]);
  });
});

describe("sessionAncestorIds", () => {
  it("lists creator ancestors nearest first and stops at cycles", () => {
    const sessions = [
      mk("p"),
      mk("c", "p"),
      mk("g", "c"),
      mk("x", "y"),
      mk("y", "x"),
    ];
    expect(sessionAncestorIds("g", sessions)).toEqual(["c", "p"]);
    expect(sessionAncestorIds("x", sessions)).toEqual(["y"]);
    expect(sessionAncestorIds("p", sessions)).toEqual([]);
  });

  it("walks legacy id-convention chains too", () => {
    const sessions = [mk("p"), mk("app-p-1"), mk("app-app-p-1-2")];
    expect(sessionAncestorIds("app-app-p-1-2", sessions)).toEqual([
      "app-p-1",
      "p",
    ]);
  });
});

describe("resolveChildThreadsTone", () => {
  const state = {
    busyIds: new Set(["busy"]),
    approvalIds: new Set(["wait"]),
    doneIds: new Set(["done"]),
  };
  it("waits outrank news, news outranks quiet", () => {
    expect(resolveChildThreadsTone(["busy", "wait"], state)).toBe("waiting");
    expect(resolveChildThreadsTone(["busy", "done"], state)).toBe("active");
    expect(resolveChildThreadsTone(["done"], state)).toBe("active");
    expect(resolveChildThreadsTone(["quiet"], state)).toBe("quiet");
    expect(resolveChildThreadsTone([], state)).toBe("quiet");
  });
});
