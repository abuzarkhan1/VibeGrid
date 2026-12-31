import { expect, it } from "vitest";
import { applyHarnessEvent } from "../../../integrations/harness/core/apply";
import { summarizeSessionContextUsage } from "./contextCommand";
import { addCredits, creditBalanceUrl, formatCredits } from "./credits";
import { newSession, type Block, type Session } from "./session";

const user = (id: string): Block => ({ id, role: "user", text: id });
const spend = (session: Session, amount: number) =>
  applyHarnessEvent(session, { type: "turn.credits", amount });

it("adds each model request to its own turn and to the chat", () => {
  let session: Session = {
    ...newSession("codebuddy", "/tmp/project"),
    blocks: [user("first")],
  };
  session = spend(spend(session, 0.64), 0.64);
  session = { ...session, blocks: [...session.blocks, user("second")] };
  session = spend(session, 0.1);
  session = spend(session, 0.2);
  expect(session.blocks.map((block) => block.turnMetrics?.credits)).toEqual([
    1.28, 0.3,
  ]);
  expect(
    summarizeSessionContextUsage({ blocks: session.blocks }).recordedCredits,
  ).toBe(1.58);
});

it("charges the running turn, not a message still waiting in the queue", () => {
  const session: Session = {
    ...newSession("codebuddy", "/tmp/project"),
    blocks: [user("running"), user("queued")],
    queuedMessages: [{ blockId: "queued" }] as Session["queuedMessages"],
  };
  const [running, queued] = spend(session, 0.5).blocks;
  expect(running.turnMetrics).toEqual({ credits: 0.5 });
  expect(queued.turnMetrics).toBeUndefined();
});

it("keeps token counts that arrive around the credits", () => {
  let session: Session = {
    ...newSession("codebuddy", "/tmp/project"),
    blocks: [user("turn")],
  };
  session = spend(session, 0.5);
  session = applyHarnessEvent(session, { type: "turn.metrics", inputTokens: 9 });
  expect(session.blocks[0].turnMetrics).toEqual({ credits: 0.5, inputTokens: 9 });
  expect(spend(session, 0)).toBe(session);
  expect(spend(session, Number.NaN)).toBe(session);
});

it("formats amounts and links only providers with a balance page", () => {
  expect(formatCredits(0)).toBe("0 credits");
  expect(formatCredits(0.004)).toBe("under 0.01 credits");
  expect(formatCredits(1)).toBe("1 credit");
  expect(formatCredits(1.284)).toBe("1.28 credits");
  expect(addCredits(0.1, 0.2)).toBe(0.3);
  expect(creditBalanceUrl("codebuddy")).toMatch(/^https:\/\/www\.codebuddy\.ai\//);
  expect(creditBalanceUrl("codex")).toBeUndefined();
});
