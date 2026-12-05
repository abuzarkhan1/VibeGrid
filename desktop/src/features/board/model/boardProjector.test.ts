import { describe, expect, it } from "vitest";
import type { Block, Session } from "../../sessions/model/session";
import type { UserQuestionPrompt } from "../../sessions/model/userQuestion";
import { sessionToBoardInput } from "./board";

function block(overrides: Partial<Block> = {}): Block {
  return { id: "b1", role: "assistant", text: "", ...overrides };
}

function session(overrides: Partial<Session> = {}): Session {
  return {
    id: "s1",
    harness: "claude",
    model: "m",
    modelSettings: {},
    runtimeMode: "supervised",
    title: "Chat",
    cwd: "/p",
    blocks: [],
    ...overrides,
  };
}

describe("sessionToBoardInput", () => {
  it("passes through identity fields", () => {
    const input = sessionToBoardInput(
      session({ id: "abc", title: "My chat", harness: "codex" }),
    );
    expect(input.id).toBe("abc");
    expect(input.title).toBe("My chat");
    expect(input.harness).toBe("codex");
  });

  it("reports a user turn from the latest non-draft user block", () => {
    const input = sessionToBoardInput(
      session({
        blocks: [
          block({ id: "u1", role: "user" }),
          block({ id: "a1" }),
          block({ id: "u2", role: "user", draft: true }),
        ],
      }),
    );
    expect(input.hasUserTurn).toBe(true);
  });

  it("has no user turn for an empty chat", () => {
    expect(sessionToBoardInput(session()).hasUserTurn).toBe(false);
  });

  it("has no user turn when the only user block is a draft", () => {
    const input = sessionToBoardInput(
      session({ blocks: [block({ role: "user", draft: true })] }),
    );
    expect(input.hasUserTurn).toBe(false);
  });

  it("reads busy, pending input, plan and failure from the thread state", () => {
    const busy = sessionToBoardInput(session({ busy: true }));
    expect(busy.busy).toBe(true);
    expect(busy.failed).toBe(false);

    const question = sessionToBoardInput(
      session({ pendingQuestion: {} as UserQuestionPrompt }),
    );
    expect(question.pendingInput).toBe(true);

    const plan = sessionToBoardInput(
      session({ blocks: [block({ plan: { status: "ready" } })] }),
    );
    expect(plan.planReady).toBe(true);

    const failed = sessionToBoardInput(
      session({ blocks: [block({ notice: "error" })] }),
    );
    expect(failed.failed).toBe(true);
  });

  it("reads a pending approval from the blocks", () => {
    const input = sessionToBoardInput(
      session({ blocks: [block({ approval: { requestId: 1 } })] }),
    );
    expect(input.pendingApproval).toBe(true);
  });

  it("uses the last block activity as the heartbeat", () => {
    const input = sessionToBoardInput(
      session({ blocks: [block({ startedAt: 5, sentAt: 4 }), block({ sentAt: 9 })] }),
    );
    expect(input.lastActivityAt).toBe(9);
  });

  it("has a null heartbeat for an empty chat", () => {
    expect(sessionToBoardInput(session()).lastActivityAt).toBeNull();
  });

  it("passes through a removed worktree", () => {
    expect(sessionToBoardInput(session({ worktreeRemoved: true })).worktreeRemoved).toBe(
      true,
    );
    expect(sessionToBoardInput(session()).worktreeRemoved).toBeUndefined();
  });

  it("carries the newest assistant reply as a plain-text preview", () => {
    const input = sessionToBoardInput(
      session({
        blocks: [
          block({ id: "u1", role: "user", text: "Fix it" }),
          block({ id: "a1", text: "Older reply" }),
          block({ id: "a2", text: "## Done\n\n- tests pass" }),
        ],
      }),
    );
    expect(input.latestReplyPreview).toBe("Done · tests pass");
  });

  it("has no reply preview before the agent answers", () => {
    const input = sessionToBoardInput(
      session({ blocks: [block({ id: "u1", role: "user", text: "Fix it" })] }),
    );
    expect(input.latestReplyPreview).toBeUndefined();
  });
});
