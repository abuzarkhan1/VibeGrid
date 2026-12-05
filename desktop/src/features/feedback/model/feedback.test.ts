// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { FEEDBACK_CATEGORIES, submitFeedback, threadContextFor, uploadFeedbackAttachment } from "./feedback";
import type { Block, Session } from "../../sessions/model/session";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

function session(blocks: Block[] = [], overrides: Partial<Session> = {}): Session {
  return {
    id: "session-1",
    harness: "claude",
    model: "claude-opus-4",
    modelSettings: {},
    runtimeMode: "supervised",
    title: "Refactor picker",
    cwd: "/work/app",
    blocks,
    ...overrides,
  };
}

function block(role: Block["role"], extra: Partial<Block> = {}): Block {
  return { id: crypto.randomUUID(), role, text: role, ...extra };
}

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockResolvedValue(undefined);
});

describe("feedback categories", () => {
  it("offers the same six report types as VibeGrid", () => {
    expect(FEEDBACK_CATEGORIES.map((option) => option.value)).toEqual([
      "bug",
      "session",
      "ui",
      "performance",
      "idea",
      "other",
    ]);
    expect(FEEDBACK_CATEGORIES.map((option) => option.label)).toEqual([
      "Bug",
      "Session",
      "UI",
      "Performance",
      "Idea",
      "Other",
    ]);
  });
});

describe("feedback delivery", () => {
  it("returns the acknowledged report id and attaches diagnostics to it", async () => {
    const id = "0af7c2d3-93b1-4f2a-9c11-2b8f0d7e5a66";
    vi.mocked(invoke).mockResolvedValue(id);
    await expect(
      submitFeedback({ category: null, details: "Hi", context: { messageCount: 1 } }),
    ).resolves.toBe(id);
    vi.mocked(invoke).mockResolvedValue("not-a-uuid");
    await expect(
      submitFeedback({ category: null, details: "Hi", context: {} }),
    ).resolves.toBeNull();
    await uploadFeedbackAttachment({
      installation: { installationId: "installation", installationKey: "key" },
      feedbackId: id,
      filename: "run.log",
      content: "line",
    });
    expect(invoke).toHaveBeenLastCalledWith("feedback_attachment_upload", {
      installation: { installationId: "installation", installationKey: "key" },
      feedbackId: id,
      filename: "run.log",
      content: "line",
    });
  });
});

describe("threadContextFor", () => {
  it("describes the live thread without copying any transcript text", () => {
    const context = threadContextFor(
      session(
        [
          block("user", { intent: "plan" }),
          block("assistant", { text: "secret transcript" }),
          block("tool", { tool: { title: "Run tests", status: "error" } }),
          block("tool", { tool: { title: "Edit file", status: "completed" } }),
        ],
        { worktreeCwd: "/work/app/.worktrees/feature" },
      ),
    );
    expect(context).toEqual({
      provider: "claude",
      model: "claude-opus-4",
      environmentMode: "worktree",
      runtimeMode: "supervised",
      interactionMode: "plan",
      sessionStatus: "idle",
      latestTurnState: "settled",
      messageCount: 2,
      activityCount: 2,
      hasPendingApproval: false,
      hasPendingUserInput: false,
      hasThreadError: false,
    });
    expect(JSON.stringify(context)).not.toContain("secret transcript");
  });

  it("reports waiting, running, paused and failed states from the session chrome", () => {
    const approval = block("tool", {
      tool: { title: "Run command", status: "pending" },
      approval: { requestId: 7 },
    });
    expect(threadContextFor(session([approval]))).toMatchObject({
      sessionStatus: "waiting",
      hasPendingApproval: true,
      hasPendingUserInput: false,
    });
    expect(
      threadContextFor(session([block("assistant")], { busy: true })),
    ).toMatchObject({ sessionStatus: "running", latestTurnState: "running" });
    expect(
      threadContextFor(
        session([block("assistant")], { queueStatus: "paused" }),
      ),
    ).toMatchObject({ sessionStatus: "paused" });
    expect(
      threadContextFor(
        session([
          block("user"),
          block("system", { text: "Provider stopped.", notice: "error" }),
        ]),
      ),
    ).toMatchObject({ latestTurnState: "failed", hasThreadError: true });
  });

  it("keeps only what is known when no chat is open", () => {
    expect(threadContextFor(null)).toEqual({
      hasPendingApproval: false,
      hasPendingUserInput: false,
      hasThreadError: false,
    });
  });
});

describe("submitFeedback", () => {
  it("posts the category, details and context through the host", async () => {
    const context = threadContextFor(session([block("user")]));
    await submitFeedback({
      category: "bug",
      details: "The picker is stale.",
      context,
    });
    expect(invoke).toHaveBeenCalledWith("feedback_submit", {
      category: "bug",
      details: "The picker is stale.",
      context,
      client: expect.objectContaining({
        userAgent: expect.any(String),
        platform: expect.any(String),
        language: expect.any(String),
        viewport: expect.stringMatching(/^\d+x\d+$/),
      }),
    });
  });

  it("omits an unpicked category", async () => {
    await submitFeedback({ category: null, details: "Just an idea", context: {} });
    expect(vi.mocked(invoke).mock.calls[0][1]).toMatchObject({
      category: null,
      details: "Just an idea",
    });
  });
});
