import { describe, expect, it, vi } from "vitest";

vi.mock("../../integrations/harness/core/registry", () => ({
  canSteerHarness: () => true,
}));

import type { Block, Session } from "../sessions/model/session";
import type { SessionSummary } from "../sessions/data/sessionStore";
import {
  buildSnapshot,
  currentRun,
  sessionExport,
  sessionPage,
  wireId,
} from "./snapshot";

const session = (change: Partial<Session> = {}): Session =>
  ({
    id: "s1",
    harness: "claude",
    model: "opus",
    title: "Cart",
    cwd: "/work/cart",
    blocks: [
      { id: "u1", role: "user", text: "First", startedAt: 1 },
      { id: "a1", role: "assistant", text: "Done" },
      { id: "u2", role: "user", text: "Second", startedAt: 5 },
      { id: "a2", role: "assistant", text: "Working", streaming: true },
    ],
    busy: true,
    ...change,
  }) as Session;

const snapshot = (sessions: Session[], stored: SessionSummary[] = []) =>
  buildSnapshot({
    sessions,
    stored,
    projects: ["/work/cart"],
    pinned: [],
    hidden: () => false,
  });

describe("runtime ownership", () => {
  it("keeps the session and active run identity after a phone read", () => {
    const live = session();
    const before = structuredClone(live);
    const first = snapshot([live]);
    sessionPage(live);
    sessionExport(live);
    const second = snapshot([live]);
    expect(live).toEqual(before);
    expect(first.sessions[0]).toEqual(second.sessions[0]);
    expect(first.sessions[0]).toMatchObject({
      id: live.id,
      runId: currentRun(live)?.id,
      status: "running",
    });
  });

  it("changes the turn revision when a turn starts or ends", () => {
    const revisions = [
      session({ busy: false }),
      session(),
      session({
        blocks: [
          ...session().blocks,
          { id: "u3", role: "user", text: "Third" } as Block,
        ],
      }),
    ].map((entry) => snapshot([entry]).sessions[0].turnRevision);
    expect(new Set(revisions).size).toBe(3);
  });

  it("keeps the turn revision while text streams", () => {
    const more = session({
      blocks: session().blocks.map((block) =>
        block.id === "a2" ? { ...block, text: "Working on it" } : block,
      ),
    });
    const [a] = snapshot([session()]).sessions;
    const [b] = snapshot([more]).sessions;
    expect(a.turnRevision).toBe(b.turnRevision);
    expect(a.revision).not.toBe(b.revision);
  });

  it("prefers the live session over its stored copy", () => {
    const stored = {
      id: "s1",
      cwd: "/work/cart",
      harness: "claude",
      model: "opus",
      title: "Cart",
      createdAt: 1,
      updatedAt: 2,
      pinned: true,
    } as SessionSummary;
    const { sessions } = snapshot([session()], [stored]);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ live: true, pinned: true });
  });

  it("leaves out projects the desktop does not list", () => {
    expect(snapshot([session({ cwd: "/work/other" })]).sessions).toEqual([]);
  });
});

describe("session pages", () => {
  const long = session({
    blocks: Array.from(
      { length: 10_000 },
      (_, index) =>
        ({
          id: `b${index}`,
          role: index % 2 ? "assistant" : "user",
          text: `Line ${index}`,
        }) as Block,
    ),
  });

  it("walks ten thousand blocks without gaps or repeats", () => {
    const seen: string[] = [];
    let before: string | undefined;
    do {
      const page = sessionPage(long, before);
      seen.unshift(...page.blocks.map((block) => block.id));
      before = page.before;
    } while (before);
    expect(seen).toHaveLength(10_000);
    expect(new Set(seen).size).toBe(10_000);
    expect(seen[0]).toBe("b0");
  });

  it("rejects a cursor for a block that is gone", () => {
    expect(() => sessionPage(long, "missing")).toThrow("not_found");
  });

  it("never sends drafts or internal blocks", () => {
    const { blocks } = sessionPage(
      session({
        blocks: [
          { id: "u1", role: "user", text: "Shown" },
          { id: "u2", role: "user", text: "Draft", draft: true },
          { id: "u3", role: "system", text: "Secret", internal: true },
        ] as Block[],
      }),
    );
    expect(blocks.map((block) => block.id)).toEqual(["u1"]);
  });

  it("encodes ids the wire format cannot carry", () => {
    expect(wireId("plain-1")).toBe("plain-1");
    expect(wireId("call/1 é")).toMatch(/^x~[A-Za-z0-9_-]+$/);
    const deep = `/work/${"模块/".repeat(120)}`;
    expect(wireId(`${deep}one`)).not.toBe(wireId(`${deep}two`));
    expect(wireId(`${deep}one`).length).toBeLessThanOrEqual(400);
  });
});
