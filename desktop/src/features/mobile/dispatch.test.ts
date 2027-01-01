import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../integrations/harness/core/registry", () => ({
  canSteerHarness: () => true,
}));

import type { Block, Session } from "../sessions/model/session";
import {
  createDispatcher,
  questionReply,
  type MobileAction,
  type MobileOperation,
  type OwnerPort,
} from "./dispatch";
import { createDecisionGate } from "./gate";
import {
  approvalId,
  questionId,
  runIdOf,
  turnRevisionOf,
} from "./snapshot";

const CWD = "/work/cart";

function session(change: Partial<Session> = {}): Session {
  return {
    id: "s1",
    harness: "codex",
    model: "gpt",
    title: "Cart totals",
    cwd: CWD,
    blocks: [
      { id: "u1", role: "user", text: "Look at the cart", startedAt: 10 },
      { id: "a1", role: "assistant", text: "Looking" },
    ],
    ...change,
  } as Session;
}

const approval: Block = {
  id: "t1",
  role: "tool",
  text: "npm test",
  tool: { title: "npm test", kind: "execute", detail: "npm test" },
  approval: { requestId: 7 },
} as Block;

async function harness(start: Session = session()) {
  let current = start;
  let calls = 0;
  let next = 0;
  const gate = createDecisionGate();
  const answer = (id: string, key: string) => {
    if (!gate.claim(id, key)) return false;
    calls += 1;
    return true;
  };
  const port = {
    find: (id: string) => (id === current.id ? current : undefined),
    open: async () => undefined,
    desktopOnly: () => false,
    canSteer: () => true,
    submit: vi.fn(async (_id, text, _files, actionId, mode) => {
      calls += 1;
      const block = {
        id: `u-${actionId}`,
        role: "user",
        text,
        appRequestId: actionId,
      } as Block;
      current =
        current.busy && mode === "queue"
          ? {
              ...current,
              queuedMessages: [
                ...(current.queuedMessages ?? []),
                { id: actionId, text, attachments: [] },
              ] as Session["queuedMessages"],
            }
          : { ...current, busy: true, blocks: [...current.blocks, block] };
      return true;
    }),
    stop: vi.fn(() => {
      calls += 1;
    }),
    approve: (id: string, requestId: number) =>
      answer(id, `approval:${requestId}`),
    answer: (id: string, requestId: number) =>
      answer(id, `question:${requestId}`),
    moveQueued: vi.fn(),
    remove: vi.fn(async () => true),
    skills: async () => [],
    delegate: vi.fn(async () => "task-1"),
    fork: async () => undefined,
  } as unknown as OwnerPort;
  let dispatch = createDispatcher(port);
  const make = (op: MobileOperation, change: Partial<MobileAction> = {}) => ({
    actionId: `action-${(next += 1)}`,
    projectPath: CWD,
    expectedRevision: turnRevisionOf(current),
    op,
    files: [],
    context: [],
    phone: "Pixel",
    ...change,
  });
  return {
    port,
    make,
    dispatch: (action: MobileAction) => dispatch(action),
    restart: () => {
      dispatch = createDispatcher(port);
    },
    ownerCalls: () => calls,
    current: () => current,
    send: (text: string) => make({ kind: "send", sessionId: "s1", text }),
    decide: async (from: "desktop" | "phone", choice: "once" | "deny") => {
      if (from === "desktop") {
        if (!answer("s1", "approval:7")) throw new Error("already_resolved");
        return choice;
      }
      return dispatch(
        make({
          kind: "decide",
          sessionId: "s1",
          decisionId: approvalId(approval),
          runId: runIdOf(current),
          answer: choice,
        }),
      );
    },
  };
}

describe("phone actions", () => {
  beforeEach(() => vi.clearAllMocks());

  it("deduplicates a send whose acknowledgement was lost", async () => {
    const h = await harness();
    const a = h.send("Fix the failing cart test");
    await h.dispatch(a);
    expect((await h.dispatch(a)).sessionId).toBe("s1");
    expect(h.ownerCalls()).toBe(1);
  });

  it("recognises a delivered send after the window restarted", async () => {
    const h = await harness();
    const a = h.send("Fix the failing cart test");
    await h.dispatch(a);
    h.restart();
    await h.dispatch(a);
    expect(h.ownerCalls()).toBe(1);
  });

  it("accepts only one answer for the same approval", async () => {
    const h = await harness(
      session({ busy: true, blocks: [...session().blocks, approval] }),
    );
    const results = await Promise.allSettled([
      h.decide("desktop", "once"),
      h.decide("phone", "deny"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(h.ownerCalls()).toBe(1);
  });

  it("accepts only one answer from two phones", async () => {
    const h = await harness(
      session({ busy: true, blocks: [...session().blocks, approval] }),
    );
    const results = await Promise.allSettled([
      h.decide("phone", "once"),
      h.decide("phone", "deny"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(h.ownerCalls()).toBe(1);
  });

  it.each([
    ["permissions", "Allow all network access"],
    ["execute", "sudo rm -rf build"],
    ["read", "/Users/me/.ssh/id_ed25519"],
    ["mystery", "do something"],
  ])("leaves %s requests like %s to the desktop", async (kind, detail) => {
    const risky = {
      ...approval,
      text: detail,
      tool: { title: detail, kind, detail },
    } as Block;
    const h = await harness(
      session({ busy: true, blocks: [...session().blocks, risky] }),
    );
    await expect(h.decide("phone", "once")).rejects.toThrow("desktop_only");
    expect(h.ownerCalls()).toBe(0);
  });

  it("refuses a send written against an older turn", async () => {
    const h = await harness();
    const stale = { ...h.send("Second"), expectedRevision: "old:i" };
    await expect(h.dispatch(stale)).rejects.toThrow("stale_revision");
    expect(h.ownerCalls()).toBe(0);
  });

  it("queues a send during a run and steers only the run it names", async () => {
    const h = await harness(session({ busy: true }));
    await h.dispatch(h.send("After this, update docs"));
    expect(h.current().queuedMessages).toHaveLength(1);
    const steer = (runId: string) =>
      h.dispatch(h.make({ kind: "steer", sessionId: "s1", runId, text: "Skip docs" }));
    await expect(steer("other")).rejects.toThrow("stale_revision");
    await steer(runIdOf(h.current()));
    expect(h.port.submit).toHaveBeenLastCalledWith(
      "s1",
      "Skip docs",
      [],
      expect.any(String),
      "steer",
    );
  });

  it("stops only the run the phone was showing", async () => {
    const h = await harness(session({ busy: true }));
    const stop = (runId: string) =>
      h.dispatch(h.make({ kind: "stop", sessionId: "s1", runId }));
    await expect(stop("older")).rejects.toThrow("stale_revision");
    await stop("u1");
    expect(h.port.stop).toHaveBeenCalledTimes(1);
  });

  it("moves a queued message to the requested place", async () => {
    const queuedMessages = ["q1", "q2", "q3"].map((id) => ({
      id,
      text: id,
      attachments: [],
    })) as Session["queuedMessages"];
    const h = await harness(session({ busy: true, queuedMessages }));
    await h.dispatch(
      h.make({ kind: "queueMove", sessionId: "s1", messageId: "q1", toIndex: 9 }),
    );
    expect(h.port.moveQueued).toHaveBeenCalledTimes(2);
    await expect(
      h.dispatch(
        h.make({ kind: "queueCancel", sessionId: "s1", messageId: "gone" }),
      ),
    ).rejects.toThrow("already_sent");
  });

  it("never touches a session from another project", async () => {
    const h = await harness();
    const other = { ...h.send("Hi"), projectPath: "/work/other" };
    await expect(h.dispatch(other)).rejects.toThrow("not_found");
  });

  it("deletes only after the exact title is repeated", async () => {
    const h = await harness();
    const remove = (confirmTitle: string) =>
      h.dispatch(
        h.make({ kind: "deleteSession", sessionId: "s1", confirmTitle }),
      );
    await expect(remove("Cart")).rejects.toThrow("title_mismatch");
    await remove("Cart totals");
    expect(h.port.remove).toHaveBeenCalledTimes(1);
  });

  it("reports an unsupported fork instead of pretending", async () => {
    const h = await harness();
    await expect(
      h.dispatch(h.make({ kind: "fork", sessionId: "s1", blockId: "a1" })),
    ).rejects.toThrow("fork_unsupported");
  });

  it("adds quoted text and file paths to the prompt", async () => {
    const h = await harness();
    await h.dispatch(
      h.make(
        { kind: "send", sessionId: "s1", text: "Why?", replyBlockId: "a1" },
        { context: ["src/cart.ts"] },
      ),
    );
    expect(h.port.submit).toHaveBeenCalledWith(
      "s1",
      "> Looking\n\nWhy?\n\nFiles to look at:\n- @src/cart.ts",
      [],
      expect.any(String),
      "queue",
    );
  });
});

describe("question answers", () => {
  const prompt = {
    requestId: 3,
    questions: [
      {
        id: "db",
        prompt: "Which database?",
        multiSelect: false,
        allowCustom: true,
        options: [
          { id: "pg", label: "Postgres" },
          { id: "lite", label: "SQLite" },
        ],
      },
    ],
  } as NonNullable<Session["pendingQuestion"]>;

  it("maps choices and custom text", () => {
    expect(questionReply(prompt, ["db=pg"])).toEqual({
      kind: "answered",
      answers: { db: ["pg"] },
    });
    expect(questionReply(prompt, ["db~DuckDB"])).toEqual({
      kind: "answered",
      answers: {},
      custom: { db: "DuckDB" },
    });
  });

  it.each([["db=mysql"], ["other=pg"], ["db~ "]])("rejects %s", (value) => {
    expect(() => questionReply(prompt, [value])).toThrow("invalid_answer");
  });

  it("rejects two choices for a single choice question", () => {
    expect(() => questionReply(prompt, ["db=pg", "db=lite"])).toThrow(
      "invalid_answer",
    );
  });

  it("answers the live question once", async () => {
    const h = await harness(session({ busy: true, pendingQuestion: prompt }));
    const op = {
      kind: "answer",
      sessionId: "s1",
      questionId: questionId(h.current()),
      runId: "u1",
      values: ["db=pg"],
    };
    await h.dispatch(h.make(op));
    await expect(h.dispatch(h.make(op))).rejects.toThrow("already_resolved");
    expect(h.ownerCalls()).toBe(1);
  });
});
