import { describe, expect, it } from "vitest";
import type { Block, Session } from "../../sessions/model/session";
import type { UserQuestionPrompt } from "../../sessions/model/userQuestion";
import { todoThreadState } from "./todoThreadState";

function block(overrides: Partial<Block> = {}): Block {
  return { id: "block-1", role: "assistant", text: "", ...overrides };
}

type ThreadSource = Pick<Session, "blocks" | "busy" | "pendingQuestion">;

function session(overrides: Partial<ThreadSource> = {}): ThreadSource {
  return { blocks: [], busy: false, pendingQuestion: undefined, ...overrides };
}

describe("todo thread state", () => {
  it("has no state for a chat that is not loaded", () => {
    expect(todoThreadState(null)).toBeNull();
    expect(todoThreadState(undefined)).toBeNull();
  });

  it("reports an empty chat", () => {
    expect(todoThreadState(session())).toEqual({
      exists: true,
      busy: false,
      pendingApproval: false,
      pendingInput: false,
      planReady: false,
      failed: false,
      latestTurnId: null,
      lastActivityAt: null,
    });
  });

  it("uses the last user turn, skipping drafts", () => {
    const state = todoThreadState(
      session({
        blocks: [
          block({ id: "user-1", role: "user" }),
          block({ id: "reply-1" }),
          block({ id: "user-2", role: "user" }),
          block({ id: "draft-1", role: "user", draft: true }),
        ],
      }),
    );
    expect(state?.latestTurnId).toBe("user-2");
  });

  it("reads approvals and questions", () => {
    const approval = todoThreadState(
      session({
        blocks: [block({ approval: { requestId: 1 } })],
      }),
    );
    expect(approval?.pendingApproval).toBe(true);
    const decided = todoThreadState(
      session({
        blocks: [block({ approval: { requestId: 1, decided: "allow" } })],
      }),
    );
    expect(decided?.pendingApproval).toBe(false);
    const question = todoThreadState(
      session({ pendingQuestion: {} as UserQuestionPrompt }),
    );
    expect(question?.pendingInput).toBe(true);
  });

  it("reads a ready plan", () => {
    const state = todoThreadState(
      session({
        blocks: [
          block({ plan: { status: "ready" } }),
        ],
      }),
    );
    expect(state?.planReady).toBe(true);
  });

  it("counts a failure only when the last turn ended with an error", () => {
    const failed = todoThreadState(
      session({
        blocks: [block({ id: "user-1", role: "user" }), block({ notice: "error" })],
      }),
    );
    expect(failed?.failed).toBe(true);
    const busy = todoThreadState(
      session({ blocks: [block({ notice: "error" })], busy: true }),
    );
    expect(busy?.failed).toBe(false);
    const recovered = todoThreadState(
      session({
        blocks: [block({ notice: "error" }), block({ text: "All good" })],
      }),
    );
    expect(recovered?.failed).toBe(false);
  });

  it("uses the last block for activity time", () => {
    const state = todoThreadState(
      session({
        blocks: [
          block({ startedAt: 5, sentAt: 4 }),
          block({ sentAt: 9 }),
        ],
      }),
    );
    expect(state?.lastActivityAt).toBe(9);
  });
});
