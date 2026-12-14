import { describe, expect, it, vi } from "vitest";
import { applyHarnessEvents } from "../../integrations/harness/core/apply";
import type { HarnessEvent } from "../../integrations/harness/core/types";
import { newSession, type Session } from "../../features/sessions/model/session";
import { foldTurnLifecycle } from "../../features/sessions/model/turnResume";
import {
  createTurnEventRouter,
  dispatchHarnessEventBatches,
  type TurnEventRouterInput,
} from "./harnessDispatch";

function session(overrides: Partial<Session> = {}): Session {
  return {
    ...newSession("claude", "/repo"),
    id: "s1",
    busy: true,
    ...overrides,
  };
}

describe("dispatchHarnessEventBatches", () => {
  function fixture(initial: Session[] = [session()]) {
    let sessions = initial;
    const syncDockBadge = vi.fn();
    const noteStreamApplied = vi.fn();
    const deps = {
      readSessions: () => sessions,
      updateSessions: (
        update: (current: Session[]) => Session[],
        _textOnly: boolean,
      ) => {
        sessions = update(sessions);
        return sessions;
      },
      isForeground: () => true,
      applyHarnessEvents,
      foldTurnLifecycle,
      noteStreamApplied,
      syncDockBadge,
    };
    return { deps, syncDockBadge, noteStreamApplied, sessions: () => sessions };
  }

  it("applies streamed deltas without waking the shell", () => {
    const rig = fixture();
    dispatchHarnessEventBatches(
      new Map<string, HarnessEvent[]>([
        ["s1", [{ type: "message.delta", text: "hello" }]],
      ]),
      rig.deps,
    );
    expect(rig.syncDockBadge).not.toHaveBeenCalled();
    expect(rig.noteStreamApplied).toHaveBeenCalledOnce();
    expect(rig.sessions()[0].blocks.at(-1)?.text).toBe("hello");
  });

  it("publishes shell updates for non-text events", () => {
    const rig = fixture();
    dispatchHarnessEventBatches(
      new Map<string, HarnessEvent[]>([
        ["s1", [{ type: "status", text: "working", key: "k" }]],
      ]),
      rig.deps,
    );
    expect(rig.syncDockBadge).toHaveBeenCalledOnce();
    expect(rig.syncDockBadge).toHaveBeenCalledWith(rig.sessions());
  });

  it("does not publish when no session in the batch changed", () => {
    const rig = fixture();
    dispatchHarnessEventBatches(
      new Map<string, HarnessEvent[]>([
        ["other", [{ type: "status", text: "nope" }]],
      ]),
      rig.deps,
    );
    expect(rig.syncDockBadge).not.toHaveBeenCalled();
  });
});

describe("createTurnEventRouter", () => {
  function fixture(overrides: Partial<TurnEventRouterInput> = {}) {
    let generation: number | undefined = 4;
    const enqueued: HarnessEvent[] = [];
    const revealed: string[] = [];
    const nudged: HarnessEvent[] = [];
    const tracked: HarnessEvent[] = [];
    const observed: HarnessEvent[] = [];
    const recover = vi.fn((current: Session) => ({
      ...current,
      providerSessionId: undefined,
    }));
    const editedResend = {
      isAccepted: vi.fn(() => false),
      markAccepted: vi.fn(),
      recoverAfterFailure: recover,
    };
    const input: TurnEventRouterInput = {
      sessionId: "s1",
      generation: 4,
      getGeneration: () => generation,
      intent: "default",
      proposalDraft: false,
      planKey: "plan-key",
      onSettled: false,
      workCwd: "/repo",
      orchestration: {
        observe: (_id, event) => observed.push(event),
        forSession: () => undefined,
      },
      nudgeOpenEditors: (_event, _cwd) => {},
      trackSessionEdits: (_id, _cwd, event) => tracked.push(event),
      revealHandoff: (text) => revealed.push(text),
      enqueue: (_id, event) => enqueued.push(event),
      flushCommit: vi.fn(),
      applyRecoveredSession: vi.fn(),
      readSession: () => session(),
      ...overrides,
    };
    return {
      input,
      router: createTurnEventRouter(input),
      enqueued,
      revealed,
      nudged,
      tracked,
      observed,
      editedResend,
      recover,
      setGeneration: (next: number | undefined) => {
        generation = next;
      },
    };
  }

  it("tags native plan events with the plan turn key", () => {
    const rig = fixture({ intent: "plan" });
    rig.router.route({
      type: "plan",
      text: "# Plan",
      append: false,
    } as HarnessEvent);
    expect(rig.router.nativePlanSeen).toBe(true);
    expect(rig.enqueued[0]).toMatchObject({ type: "plan", key: "plan-key" });
  });

  it("collects proposal text and suppresses it from the transcript", () => {
    const rig = fixture({ proposalDraft: true });
    rig.router.route({ type: "message.delta", text: "proposal" });
    rig.router.route({ type: "message.completed" });
    rig.router.route({
      type: "plan",
      text: "native plan",
      append: false,
    } as HarnessEvent);
    expect(rig.router.proposalText).toBe("proposal\n");
    expect(rig.router.nativeProposalText).toBe("native plan");
    expect(rig.enqueued).toEqual([]);
  });

  it("records provider failures and settled control text", () => {
    const rig = fixture({ onSettled: true });
    rig.router.route({ type: "message.delta", text: "answer" });
    rig.router.route({ type: "message.completed" });
    rig.router.route({ type: "session.error", message: "boom" });
    expect(rig.router.controlText).toBe("answer\n");
    expect(rig.router.providerFailureSeen).toBe(true);
    expect(rig.router.controlOutcomeError).toBe("boom");
  });

  it("drops events from a stale turn generation", () => {
    const rig = fixture();
    rig.setGeneration(5);
    rig.router.route({ type: "status", text: "late" });
    expect(rig.enqueued).toEqual([]);
    expect(rig.observed).toEqual([]);
  });

  it("reveals the handoff on session.started and tracks edits only without orchestration", () => {
    const rig = fixture({ wrapText: "recap" });
    rig.router.route({ type: "session.started" });
    expect(rig.revealed).toEqual(["recap"]);
    expect(rig.tracked).toHaveLength(1);
    const orchestrated = fixture({
      orchestration: {
        observe: () => {},
        forSession: () => ({ status: "active" }),
      },
    });
    orchestrated.router.route({ type: "session.started" });
    expect(orchestrated.tracked).toEqual([]);
  });

  it("buffers edited-resend events until accepted, then replays them in order", () => {
    const accepted = {
      isAccepted: vi.fn(() => false),
      markAccepted: vi.fn(),
      recoverAfterFailure: (current: Session) => current,
    };
    const rig = fixture({ editedResend: accepted });
    rig.router.route({ type: "message.delta", text: "one" });
    rig.router.route({ type: "message.completed" });
    expect(rig.enqueued).toEqual([]);
    rig.router.acceptEditedResend();
    expect(accepted.markAccepted).toHaveBeenCalledOnce();
    expect(rig.input.flushCommit).toHaveBeenCalledOnce();
    expect(rig.enqueued.map((event) => event.type)).toEqual([
      "message.delta",
      "message.completed",
    ]);
  });

  it("recovers a failed edited resend through the injected session writer", () => {
    const edited = {
      isAccepted: () => false,
      markAccepted: () => {},
      recoverAfterFailure: vi.fn((current: Session) => ({
        ...current,
        providerSessionId: undefined,
      })),
    };
    const rig = fixture({ editedResend: edited });
    rig.router.recoverEditedResend();
    expect(edited.recoverAfterFailure).toHaveBeenCalledOnce();
    expect(rig.input.applyRecoveredSession).toHaveBeenCalledWith(
      expect.objectContaining({ providerSessionId: undefined }),
    );
  });
});
