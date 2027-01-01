import { describe, expect, it, vi } from "vitest";

vi.mock("../../integrations/harness/core/registry", () => ({
  canSteerHarness: () => true,
}));

import type { Block, Session } from "../sessions/model/session";
import { liveSession } from "./snapshot";

const ask: Block = { id: "u1", role: "user", text: "Fix it", startedAt: 10 };
const tool = {
  id: "t1",
  role: "tool",
  text: "npm test",
  tool: { title: "npm test", kind: "execute" },
} as Block;
const session = (blocks: Block[], busy = true) =>
  ({
    id: "s1",
    harness: "claude",
    model: "claude:sonnet-5",
    title: "Cart",
    cwd: "/work/cart",
    busy,
    blocks,
  }) as Session;

describe("the step a phone shows for a running session", () => {
  it("names the tool the agent is using now", () => {
    expect(liveSession(session([ask, tool])).lastTool).toContain("npm test");
  });

  it.each([
    ["a new turn", { id: "u2", role: "user", text: "Next", startedAt: 20 }],
    ["a reply", { id: "a1", role: "assistant", text: "Done" }],
  ])("drops an older tool after %s", (_, next) => {
    const blocks = [ask, tool, next as Block];
    expect(liveSession(session(blocks)).lastTool).toBeUndefined();
  });

  it("shows no tool when the agent is idle", () => {
    expect(liveSession(session([ask, tool], false)).lastTool).toBeUndefined();
  });
});
