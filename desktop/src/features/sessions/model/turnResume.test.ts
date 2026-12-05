// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { newSession, type Block, type Session } from "./session";
import {
  TURN_RESUME_INPUT,
  foldTurnLifecycle,
  resolveTurnResumeTarget,
  resumeDedupKey,
  shouldOfferComposerResume,
  shouldOfferFailedTurnContinue,
} from "./turnResume";
import { INTERRUPT_MESSAGE } from "./inFlight";
import { saveColdResumeEnabled } from "../../settings/model/settings";
import type { HarnessEvent } from "../../../integrations/harness/core/types";

const NOW = 1_700_000_000_000;

function chat(patch: Partial<Session> = {}): Session {
  const session = newSession("claude", "/tmp/a");
  const blocks: Block[] = [
    { id: "u1", role: "user", text: "ship the feature", startedAt: NOW - 60_000 },
    { id: "a1", role: "assistant", text: "Done." },
  ];
  return {
    ...session,
    providerSessionId: "provider-thread",
    ...patch,
    blocks: patch.blocks ?? blocks,
  };
}

function interrupted(patch: Partial<Session> = {}): Session {
  return chat({
    turnState: "interrupted",
    turnStateAt: NOW - 30_000,
    ...patch,
  });
}

function note(text: string, notice: "interrupt" | "error"): Block {
  return { id: `note-${notice}`, role: "system", text, notice };
}

afterEach(() => {
  saveColdResumeEnabled(false);
});

describe("resolveTurnResumeTarget", () => {
  it("returns null while a turn is live", () => {
    expect(resolveTurnResumeTarget(chat({ busy: true }))).toBeNull();
    expect(
      resolveTurnResumeTarget(chat({ turnState: "running" })),
    ).toBeNull();
    expect(
      resolveTurnResumeTarget(
        chat({ busy: true, turnState: "interrupted" }),
      ),
    ).toBeNull();
  });

  it("resends the newest request that never reached the provider", () => {
    const blocks: Block[] = [
      { id: "u0", role: "user", text: "older", startedAt: 1 },
      { id: "a0", role: "assistant", text: "older reply" },
      { id: "u1", role: "user", text: "never delivered", startedAt: NOW },
      note(INTERRUPT_MESSAGE, "interrupt"),
    ];
    expect(
      resolveTurnResumeTarget(chat({ blocks, turnState: "starting" })),
    ).toEqual({ kind: "resend", messageId: "u1" });
    // Legacy record without a lifecycle field: same shape, same answer.
    expect(resolveTurnResumeTarget(chat({ blocks }))).toEqual({
      kind: "resend",
      messageId: "u1",
    });
  });

  it("treats a provider turn link as delivery proof", () => {
    const blocks: Block[] = [
      {
        id: "u1",
        role: "user",
        text: "delivered",
        startedAt: NOW,
        providerTurnId: "turn-1",
      },
      note(INTERRUPT_MESSAGE, "interrupt"),
    ];
    expect(
      resolveTurnResumeTarget(chat({ blocks, turnState: "interrupted" })),
    ).toEqual({ kind: "continue", state: "interrupted" });
  });

  it("treats assistant activity after the request as delivery proof", () => {
    const blocks: Block[] = [
      { id: "u1", role: "user", text: "work", startedAt: NOW },
      { id: "a1", role: "assistant", text: "partial", streaming: false },
      note(INTERRUPT_MESSAGE, "interrupt"),
    ];
    expect(
      resolveTurnResumeTarget(chat({ blocks, turnState: "interrupted" })),
    ).toEqual({ kind: "continue", state: "interrupted" });
  });

  it("continues an interrupted or failed settled turn", () => {
    expect(resolveTurnResumeTarget(interrupted())).toEqual({
      kind: "continue",
      state: "interrupted",
    });
    expect(
      resolveTurnResumeTarget(chat({ turnState: "failed", turnStateAt: NOW })),
    ).toEqual({ kind: "continue", state: "error" });
  });

  it("falls back to the transcript notes for legacy records", () => {
    expect(
      resolveTurnResumeTarget(
        chat({ blocks: [...chat().blocks, note(INTERRUPT_MESSAGE, "interrupt")] }),
      ),
    ).toEqual({ kind: "continue", state: "interrupted" });
    expect(
      resolveTurnResumeTarget(
        chat({ blocks: [...chat().blocks, note("provider exploded", "error")] }),
      ),
    ).toEqual({ kind: "continue", state: "error" });
  });

  it("returns null for completed turns and blank transcripts", () => {
    expect(
      resolveTurnResumeTarget(chat({ turnState: "completed", turnStateAt: NOW })),
    ).toBeNull();
    expect(resolveTurnResumeTarget(chat({ blocks: [] }))).toBeNull();
    expect(resolveTurnResumeTarget(chat())).toBeNull();
  });

  it("skips steers, drafts, internal turns and queued bubbles", () => {
    const blocks: Block[] = [
      { id: "u1", role: "user", text: "work", startedAt: NOW, providerTurnId: "t1" },
      { id: "a1", role: "assistant", text: "working" },
      { id: "s1", role: "user", text: "steer", sentAt: NOW },
      { id: "d1", role: "user", text: "draft", draft: true },
      { id: "i1", role: "user", text: "orchestrator", internal: true },
      { id: "q1", role: "user", text: "queued bubble" },
    ];
    const session = chat({
      blocks,
      turnState: "interrupted",
      queuedMessages: [
        { id: "qm1", blockId: "q1", text: "queued bubble", attachments: [] },
      ],
    });
    expect(resolveTurnResumeTarget(session)).toEqual({
      kind: "continue",
      state: "interrupted",
    });
    // A steer after an undelivered request is not the resend target either.
    const undelivered: Block[] = [
      { id: "u1", role: "user", text: "never sent", startedAt: NOW },
      { id: "s1", role: "user", text: "steer", sentAt: NOW },
    ];
    expect(
      resolveTurnResumeTarget(chat({ blocks: undelivered })),
    ).toEqual({ kind: "resend", messageId: "u1" });
  });
});

describe("shouldOfferComposerResume", () => {
  it("offers Resume for an interrupted turn with an empty draft", () => {
    expect(shouldOfferComposerResume(interrupted(), NOW)).toBe(true);
  });

  it("offers Resume for a never-delivered request (crash while starting)", () => {
    const blocks: Block[] = [
      { id: "u1", role: "user", text: "never delivered", startedAt: NOW },
    ];
    expect(
      shouldOfferComposerResume(chat({ blocks, turnState: "starting" }), NOW),
    ).toBe(true);
  });

  it("offers Resume for legacy quit-note records without a lifecycle field", () => {
    const legacy = chat({
      blocks: [...chat().blocks, note(INTERRUPT_MESSAGE, "interrupt")],
    });
    expect(shouldOfferComposerResume(legacy, NOW)).toBe(true);
  });

  it("refuses while a turn is busy", () => {
    expect(shouldOfferComposerResume(interrupted({ busy: true }), NOW)).toBe(
      false,
    );
  });

  it("refuses while a question is parked", () => {
    expect(
      shouldOfferComposerResume(
        interrupted({
          pendingQuestion: {
            requestId: 1,
            questions: [
              {
                id: "q",
                prompt: "Which file?",
                multiSelect: false,
                allowCustom: true,
                options: [],
              },
            ],
          },
        }),
        NOW,
      ),
    ).toBe(false);
  });

  it("refuses while an approval is undecided", () => {
    expect(
      shouldOfferComposerResume(
        interrupted({
          blocks: [
            ...interrupted().blocks,
            {
              id: "p1",
              role: "approval",
              text: "run rm",
              approval: { requestId: 7 },
            },
          ],
        }),
        NOW,
      ),
    ).toBe(false);
  });

  it("refuses while user work is queued", () => {
    expect(
      shouldOfferComposerResume(
        interrupted({
          queuedMessages: [
            { id: "qm1", text: "follow-up", attachments: [] },
          ],
        }),
        NOW,
      ),
    ).toBe(false);
  });

  it("refuses while the queue is paused after a stop", () => {
    expect(
      shouldOfferComposerResume(interrupted({ queueStatus: "paused" }), NOW),
    ).toBe(false);
  });

  it("refuses while a usage-limit auto-resume is armed", () => {
    expect(
      shouldOfferComposerResume(
        interrupted({ usageLimit: { resetsAt: NOW + 60_000, resumeAtReset: true } }),
        NOW,
      ),
    ).toBe(false);
    // An unarmed limit notice does not own the resume.
    expect(
      shouldOfferComposerResume(
        interrupted({ usageLimit: { resetsAt: NOW + 60_000 } }),
        NOW,
      ),
    ).toBe(true);
  });

  it("refuses while the cold-cache hold would gate the resume", () => {
    saveColdResumeEnabled(true);
    const cold = interrupted({
      context: { used: 150_000 },
      blocks: [
        {
          id: "u1",
          role: "user",
          text: "work",
          startedAt: NOW - 80 * 60_000,
          durationMs: 1_000,
        },
        { id: "a1", role: "assistant", text: "Done." },
        note(INTERRUPT_MESSAGE, "interrupt"),
      ],
    });
    expect(shouldOfferComposerResume(cold, NOW)).toBe(false);
    // Under the token floor the hold does not apply.
    expect(
      shouldOfferComposerResume(
        { ...cold, context: { used: 5_000 } },
        NOW,
      ),
    ).toBe(true);
  });

  it("refuses when the worktree was removed", () => {
    expect(
      shouldOfferComposerResume(interrupted({ worktreeRemoved: true }), NOW),
    ).toBe(false);
  });

  it("refuses without a user turn", () => {
    expect(
      shouldOfferComposerResume(
        interrupted({ blocks: [note(INTERRUPT_MESSAGE, "interrupt")] }),
        NOW,
      ),
    ).toBe(false);
    expect(shouldOfferComposerResume(interrupted({ blocks: [] }), NOW)).toBe(
      false,
    );
  });

  it("refuses while background tasks hold the yielded turn", () => {
    expect(
      shouldOfferComposerResume(
        interrupted({ backgroundTasks: ["dev server"] }),
        NOW,
      ),
    ).toBe(false);
  });

  it("refuses for completed turns", () => {
    expect(
      shouldOfferComposerResume(
        chat({ turnState: "completed", turnStateAt: NOW }),
        NOW,
      ),
    ).toBe(false);
  });

  it("excludes failed turns — those keep the banner's Continue", () => {
    const failed = chat({ turnState: "failed", turnStateAt: NOW });
    expect(shouldOfferComposerResume(failed, NOW)).toBe(false);
    expect(shouldOfferFailedTurnContinue(failed, NOW)).toBe(true);
  });

  it("refuses for remote, inbox, ephemeral and subagent sessions", () => {
    expect(
      shouldOfferComposerResume(
        interrupted({ cwd: "remote://host/project" }),
        NOW,
      ),
    ).toBe(false);
    expect(
      shouldOfferComposerResume(
        interrupted({
          inboxAsk: { source: "github", prompt: "ask" } as unknown as Session["inboxAsk"],
        }),
        NOW,
      ),
    ).toBe(false);
    expect(
      shouldOfferComposerResume(interrupted({ ephemeral: true }), NOW),
    ).toBe(false);
    expect(
      shouldOfferComposerResume(interrupted({ parentSessionId: "lead" }), NOW),
    ).toBe(false);
  });
});

describe("shouldOfferFailedTurnContinue", () => {
  it("offers Continue on a failed turn and refuses a healthy one", () => {
    expect(
      shouldOfferFailedTurnContinue(
        chat({ turnState: "failed", turnStateAt: NOW }),
        NOW,
      ),
    ).toBe(true);
    expect(shouldOfferFailedTurnContinue(chat(), NOW)).toBe(false);
    expect(
      shouldOfferFailedTurnContinue(
        chat({ blocks: [...chat().blocks, note("boom", "error")] }),
        NOW,
      ),
    ).toBe(true);
  });

  it("shares the live guards with the composer offer", () => {
    const failed = chat({ turnState: "failed", turnStateAt: NOW });
    expect(shouldOfferFailedTurnContinue({ ...failed, busy: true }, NOW)).toBe(
      false,
    );
    expect(
      shouldOfferFailedTurnContinue(
        {
          ...failed,
          queuedMessages: [{ id: "qm", text: "next", attachments: [] }],
        },
        NOW,
      ),
    ).toBe(false);
    expect(
      shouldOfferFailedTurnContinue({ ...failed, worktreeRemoved: true }, NOW),
    ).toBe(false);
    expect(
      shouldOfferFailedTurnContinue(
        { ...failed, backgroundTasks: ["dev server"] },
        NOW,
      ),
    ).toBe(false);
  });
});

describe("foldTurnLifecycle", () => {
  const starting = chat({
    busy: true,
    turnState: "starting",
    turnStateAt: NOW,
    pendingRequest: "ship the feature",
  });

  it("marks the turn running when the provider accepts it", () => {
    const next = foldTurnLifecycle(starting, [{ type: "turn.ready" }], NOW);
    expect(next.turnState).toBe("running");
    expect(next.turnStateAt).toBe(NOW);
    expect(next.pendingRequest).toBeUndefined();
  });

  it("marks the turn running on first provider output", () => {
    const next = foldTurnLifecycle(
      starting,
      [{ type: "message.delta", text: "hi" }],
      NOW,
    );
    expect(next.turnState).toBe("running");
  });

  it("marks a busy turn failed on a provider error", () => {
    const next = foldTurnLifecycle(
      starting,
      [{ type: "session.error", message: "boom" }],
      NOW,
    );
    expect(next.turnState).toBe("failed");
  });

  it("lets a later error win over acceptance in the same batch", () => {
    const next = foldTurnLifecycle(
      starting,
      [{ type: "turn.ready" }, { type: "session.error", message: "boom" }],
      NOW,
    );
    expect(next.turnState).toBe("failed");
  });

  it("never touches an idle session's state", () => {
    const idle = chat();
    expect(
      foldTurnLifecycle(idle, [{ type: "session.error", message: "preflight" }], NOW),
    ).toBe(idle);
    expect(foldTurnLifecycle(idle, [{ type: "turn.ready" }], NOW)).toBe(idle);
  });

  it("is a no-op when nothing changes", () => {
    const running = { ...starting, turnState: "running" as const };
    expect(
      foldTurnLifecycle(running, [{ type: "message.delta", text: "more" }], NOW),
    ).toBe(running);
  });
});

describe("resume helpers", () => {
  it("exposes the verify-before-repeating resume prompt", () => {
    expect(TURN_RESUME_INPUT).toContain("verify which operations have already completed");
    expect(TURN_RESUME_INPUT).toContain("avoid repeating them");
  });

  it("keys dedup on the session and its last transition stamp", () => {
    expect(resumeDedupKey("s1", 42)).toBe("s1:42");
    expect(resumeDedupKey("s1", 42)).toBe(resumeDedupKey("s1", 42));
    expect(resumeDedupKey("s1", 43)).not.toBe(resumeDedupKey("s1", 42));
    expect(resumeDedupKey("s1", undefined)).toBe("s1:0");
  });
});

// Keep the event shapes honest: the fold reads real harness events.
const _eventShapes: HarnessEvent[] = [
  { type: "turn.ready" },
  { type: "message.delta", text: "x" },
  { type: "session.error", message: "x" },
];
void _eventShapes;
