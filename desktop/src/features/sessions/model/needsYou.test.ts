// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import type { Block, HarnessId } from "./session";
import {
  dismissNeedsYouItem,
  loadNeedsYouDismissals,
  needsYouItems,
  orderedNeedsYouItems,
  resolveNeedsYouOrder,
  saveNeedsYouDismissals,
  type NeedsYouSession,
} from "./needsYou";

function session(
  overrides: Partial<NeedsYouSession> & { id: string },
): NeedsYouSession {
  return {
    title: `Thread ${overrides.id}`,
    harness: "claude" as HarnessId,
    blocks: [],
    ...overrides,
  };
}

function approvalBlock(id: string, requestId: number, tool?: string): Block {
  return {
    id,
    role: "assistant",
    text: "",
    approval: { requestId },
    tool: tool ? { title: tool } : undefined,
  };
}

function reply(id: string, text: string): Block {
  return { id, role: "assistant", text };
}

function prompt(id: string, startedAt: number): Block {
  return { id, role: "user", text: `Prompt ${id}`, startedAt };
}

function planBlock(id: string, status: "ready" | "building"): Block {
  return { id, role: "assistant", text: "Plan", plan: { status } };
}

describe("needs-you queue", () => {
  it("waits on an approval before every other signal", () => {
    const items = needsYouItems([
      session({
        id: "s1",
        blocks: [
          prompt("p1", 10),
          reply("r1", "reached your usage limit"),
          planBlock("plan1", "ready"),
          approvalBlock("a1", 7, "Run the tests"),
        ],
        pendingQuestion: {
          requestId: 9,
          title: "Which branch?",
          questions: [{ prompt: "Which branch?" }],
        },
      }),
    ]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      sessionId: "s1",
      kind: "approval",
      detail: "Approve Run the tests",
    });
    expect(items[0].key).toBe("approval:s1:a1:7");
  });

  it("falls back to a pending question, then a ready plan, then a failed turn", () => {
    const question = session({
      id: "question",
      blocks: [prompt("p1", 10)],
      pendingQuestion: {
        requestId: 4,
        questions: [{ prompt: "Which branch?" }],
      },
    });
    const plan = session({
      id: "plan",
      blocks: [prompt("p1", 10), planBlock("plan1", "ready")],
    });
    const failed = session({
      id: "failed",
      blocks: [
        prompt("p1", 10),
        reply("r1", "Please sign in to continue"),
      ],
    });
    const unread = session({ id: "unread", blocks: [reply("r9", "Done.")] });

    const items = needsYouItems([question, plan, failed, unread], {
      unseenFinishedIds: new Set(["unread"]),
    });
    expect(items.map((item) => item.kind)).toEqual([
      "input",
      "plan",
      "failed",
      "unread",
    ]);
    expect(items.map((item) => item.key)).toEqual([
      "input:question:4",
      "plan:plan:plan1",
      "failed:failed:r1",
      "unread:unread:r9",
    ]);
    expect(items[0].detail).toBe("Which branch?");
    expect(items[1].detail).toBe("Plan ready to review");
    expect(items[2].detail).toBe("Turn failed");
    expect(items[3].detail).toBe("New reply");
  });

  it("uses a question's first prompt when it has no title", () => {
    const items = needsYouItems([
      session({
        id: "s1",
        pendingQuestion: {
          requestId: 1,
          questions: [{ prompt: "Pick a folder" }],
        },
      }),
    ]);
    expect(items[0].detail).toBe("Pick a folder");
  });

  it("only reads a failure from the newest reply", () => {
    const items = needsYouItems([
      session({
        id: "s1",
        blocks: [
          reply("old", "rate limit exceeded"),
          prompt("p1", 20),
          reply("new", "All good now."),
        ],
      }),
    ]);
    expect(items).toEqual([]);
  });

  it("orders by kind, then newest activity, then id", () => {
    const items = needsYouItems(
      [
        session({
          id: "b-approval",
          blocks: [approvalBlock("a1", 1, "Deploy")],
        }),
        session({
          id: "a-approval",
          blocks: [approvalBlock("a1", 2, "Commit")],
        }),
        session({
          id: "unread-1",
          blocks: [reply("r1", "Done")],
        }),
        session({
          id: "plan-1",
          blocks: [planBlock("plan1", "ready")],
        }),
      ],
      {
        unseenFinishedIds: new Set(["unread-1"]),
        updatedAtById: new Map([
          ["b-approval", 300],
          ["a-approval", 200],
          ["unread-1", 900],
          ["plan-1", 100],
        ]),
      },
    );
    expect(items.map((item) => item.sessionId)).toEqual([
      "b-approval",
      "a-approval",
      "plan-1",
      "unread-1",
    ]);
  });

  it("falls back to the last prompt's time when no summary is loaded", () => {
    const items = needsYouItems([
      session({
        id: "older",
        blocks: [prompt("p1", 100), approvalBlock("a1", 1)],
      }),
      session({
        id: "newer",
        blocks: [prompt("p1", 200), approvalBlock("a1", 1)],
      }),
    ]);
    expect(items.map((item) => item.sessionId)).toEqual(["newer", "older"]);
  });

  it("skips threads that are not the user's to answer", () => {
    const items = needsYouItems([
      session({
        id: "hidden",
        sidebarHidden: true,
        blocks: [approvalBlock("a1", 1)],
      }),
      session({
        id: "ephemeral",
        ephemeral: true,
        blocks: [approvalBlock("a1", 1)],
      }),
      session({
        id: "inbox",
        inboxAsk: {},
        blocks: [approvalBlock("a1", 1)],
      }),
      session({
        id: "worker",
        orchestrationLeadId: "lead",
        blocks: [approvalBlock("a1", 1)],
      }),
      session({
        id: "removed",
        worktreeRemoved: true,
        blocks: [approvalBlock("a1", 1)],
      }),
      session({
        id: "kept",
        blocks: [approvalBlock("a1", 1)],
      }),
    ]);
    expect(items.map((item) => item.sessionId)).toEqual(["kept"]);
  });

  it("leaves the open thread and dismissed occurrences out", () => {
    const items = needsYouItems(
      [
        session({ id: "open", blocks: [approvalBlock("a1", 1)] }),
        session({ id: "dismissed", blocks: [approvalBlock("a2", 2)] }),
        session({ id: "kept", blocks: [approvalBlock("a3", 3)] }),
      ],
      {
        excludeSessionIds: new Set(["open"]),
        dismissedKeys: new Set(["approval:dismissed:a2:2"]),
      },
    );
    expect(items.map((item) => item.sessionId)).toEqual(["kept"]);
  });

  it("gives a re-occurrence a new key so it can alert again", () => {
    const first = needsYouItems([
      session({ id: "s1", blocks: [approvalBlock("a1", 1)] }),
    ])[0];
    const second = needsYouItems([
      session({
        id: "s1",
        blocks: [approvalBlock("a1", 1), approvalBlock("a2", 2)],
      }),
    ])[0];
    expect(first.key).toBe("approval:s1:a1:1");
    expect(second.key).toBe("approval:s1:a2:2");
  });

});

describe("stable attention ordering", () => {
  function items(ids: string[]) {
    return ids.map((id, index) => ({
      sessionId: id,
      kind: "approval" as const,
      title: id,
      detail: "",
      key: `approval:${id}:a:1`,
      updatedAt: index,
    }));
  }

  it("keeps the current order while the same rows stay", () => {
    const first = resolveNeedsYouOrder(items(["a", "b", "c"]), null);
    const moved = items(["c", "b", "a"]).map((item, index) => ({
      ...item,
      updatedAt: index * 100,
    }));
    const held = resolveNeedsYouOrder(moved, first);
    expect(held.slots).toEqual(["a", "b", "c"]);
    expect(
      orderedNeedsYouItems(moved, held).map((item) => item.sessionId),
    ).toEqual(["a", "b", "c"]);
  });

  it("lets a new row lead and keeps the rest in their slots", () => {
    const first = resolveNeedsYouOrder(items(["a", "b"]), null);
    const next = resolveNeedsYouOrder(items(["fresh", "a", "b"]), first);
    expect(next.slots).toEqual(["fresh", "a", "b"]);
  });

  it("holds a resolved row briefly, then releases it past the grace window", () => {
    const first = resolveNeedsYouOrder(items(["a", "b", "c"]), null);
    // `b` stops needing attention: within the grace window it keeps its slot
    // (a transient recompute must not reorder the list), though it no longer
    // renders because it is not a candidate.
    const during = resolveNeedsYouOrder(items(["c", "a"]), first);
    expect(during.slots).toEqual(["a", "b", "c"]);
    expect(
      orderedNeedsYouItems(items(["c", "a"]), during).map(
        (item) => item.sessionId,
      ),
    ).toEqual(["a", "c"]);
    // Past the grace window the release drops it for good.
    const released = resolveNeedsYouOrder(
      items(["c", "a"]),
      during,
      Date.now() + 10_000,
    );
    expect(released.slots).toEqual(["a", "c"]);
  });

  it("keeps the slot of a row that briefly stops being a candidate", () => {
    const first = resolveNeedsYouOrder(items(["a", "b"]), null);
    expect(first.slots).toEqual(["a", "b"]);
    // `a` flickers out for one render (transient state) and comes back.
    const during = resolveNeedsYouOrder(items(["b"]), first);
    const after = resolveNeedsYouOrder(items(["a", "b"]), during);
    expect(after.slots).toEqual(["a", "b"]);
  });

  it("still leads with a brand-new row", () => {
    const first = resolveNeedsYouOrder(items(["a", "b"]), null);
    const next = resolveNeedsYouOrder(items(["a", "b", "fresh"]), first);
    expect(next.slots).toEqual(["fresh", "a", "b"]);
  });
});

describe("needs-you dismissals", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("round-trips dismissed keys", () => {
    saveNeedsYouDismissals(["one", "two"]);
    expect(loadNeedsYouDismissals()).toEqual(new Set(["one", "two"]));
    expect([...dismissNeedsYouItem("three")]).toEqual([
      "one",
      "two",
      "three",
    ]);
    expect(loadNeedsYouDismissals()).toEqual(new Set(["one", "two", "three"]));
  });

  it("ignores broken payloads", () => {
    localStorage.setItem("vibegrid.needsYouDismissed", "{");
    expect(loadNeedsYouDismissals()).toEqual(new Set());
    localStorage.setItem("vibegrid.needsYouDismissed", JSON.stringify([2, "ok"]));
    expect(loadNeedsYouDismissals()).toEqual(new Set(["ok"]));
  });

  it("keeps only the newest keys", () => {
    const keys = Array.from({ length: 205 }, (_, index) => `key-${index}`);
    saveNeedsYouDismissals(keys);
    const stored = [...loadNeedsYouDismissals()];
    expect(stored).toHaveLength(200);
    expect(stored[0]).toBe("key-5");
    expect(stored.at(-1)).toBe("key-204");
  });
});
