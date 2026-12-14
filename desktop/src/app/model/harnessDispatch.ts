import type { HarnessEvent } from "../../integrations/harness/core/types";
import type { Block, Session } from "../../features/sessions/model/session";
import { HarnessEventQueue } from "./harnessFlush";

/**
 * Harness event dispatch and turn-event routing, extracted from the workspace
 * component with every dependency injected. The workspace only wires stores,
 * refs and provider calls into these seams.
 */

export type HarnessBatchDispatchDeps = {
  readSessions(): Session[];
  updateSessions(
    update: (sessions: Session[]) => Session[],
    textOnly: boolean,
  ): Session[];
  isForeground(sessionId: string): boolean;
  applyHarnessEvents(
    session: Session,
    events: readonly HarnessEvent[],
  ): Session;
  foldTurnLifecycle(
    session: Session,
    events: readonly HarnessEvent[],
  ): Session;
  noteStreamApplied(
    before: Block[],
    after: Block[],
    events: readonly HarnessEvent[],
    foreground: boolean,
  ): void;
  syncDockBadge(sessions: Session[]): void;
  /**
   * Central observation seam for every provider's events (workspace hooks).
   * Runs once per flushed batch before the session is updated; must not
   * mutate the session or throw.
   */
  observeHarnessEvents?(
    session: Session,
    events: readonly HarnessEvent[],
  ): void;
};

/** Apply one flushed batch per session and publish shell updates when needed. */
export function dispatchHarnessEventBatches(
  batches: ReadonlyMap<string, HarnessEvent[]>,
  deps: HarnessBatchDispatchDeps,
): void {
  const previous = deps.readSessions();
  const textOnly = [...batches.values()].every((events) =>
    events.every(
      (event) =>
        event.type === "message.delta" || event.type === "reasoning.delta",
    ),
  );
  const next = deps.updateSessions((current) => {
    const updated = current.map((session) => {
      const events = batches.get(session.id);
      if (!events) return session;
      deps.observeHarnessEvents?.(session, events);
      const applied = deps.foldTurnLifecycle(
        deps.applyHarnessEvents(session, events),
        events,
      );
      deps.noteStreamApplied(
        session.blocks,
        applied.blocks,
        events,
        deps.isForeground(session.id),
      );
      return applied;
    });
    return updated.some((session, index) => session !== current[index])
      ? updated
      : current;
  }, textOnly);
  if (!textOnly && next !== previous) deps.syncDockBadge(next);
}

export type HarnessQueueDeps = HarnessBatchDispatchDeps;

/** Build the workspace's event queue around the injected dispatch seam. */
export function createWorkspaceHarnessEventQueue(
  deps: HarnessQueueDeps,
): HarnessEventQueue {
  return new HarnessEventQueue(deps.isForeground, (batches) =>
    dispatchHarnessEventBatches(batches, deps),
  );
}

export type EditedResendLike = {
  isAccepted(): boolean;
  markAccepted(): void;
  recoverAfterFailure(session: Session): Session | undefined;
};

export type TurnEventRouterInput = {
  sessionId: string;
  generation: number;
  getGeneration(sessionId: string): number | undefined;
  intent: string;
  proposalDraft: boolean;
  planKey?: string;
  wrapText?: string;
  editedResend?: EditedResendLike;
  onSettled: boolean;
  workCwd: string;
  orchestration: {
    observe(sessionId: string, event: HarnessEvent): void;
    forSession(sessionId: string): unknown;
  };
  nudgeOpenEditors(event: HarnessEvent, cwd: string): void;
  trackSessionEdits(sessionId: string, cwd: string, event: HarnessEvent): void;
  revealHandoff(text: string): void;
  enqueue(sessionId: string, event: HarnessEvent): void;
  flushCommit(): void;
  applyRecoveredSession(recovered: Session | undefined): void;
  readSession(sessionId: string): Session | undefined;
};

export type TurnEventRouter = {
  /** Route one provider event: generation check, edited-resend buffer, apply. */
  route(event: HarnessEvent): void;
  /** Apply one provider event to the turn's sinks and plan/proposal state. */
  apply(event: HarnessEvent): void;
  acceptEditedResend(): void;
  recoverEditedResend(): void;
  controlText: string;
  controlOutcomeError: string | undefined;
  proposalText: string;
  nativeProposalText: string;
  nativePlanSeen: boolean;
  providerFailureSeen: boolean;
};

/** The per-turn event state machine extracted from submitSession. */
export function createTurnEventRouter(
  input: TurnEventRouterInput,
): TurnEventRouter {
  const pendingEditedEvents: HarnessEvent[] = [];
  let controlText = "";
  let controlOutcomeError: string | undefined;
  let proposalText = "";
  let nativeProposalText = "";
  let nativePlanSeen = false;
  let providerFailureSeen = false;

  const routePlanEvent = (event: HarnessEvent): HarnessEvent | null => {
    if (event.type === "session.error") providerFailureSeen = true;
    if (input.proposalDraft) {
      if (event.type === "message.delta") {
        proposalText = (proposalText + event.text).slice(-200_000);
        return null;
      }
      if (event.type === "message.completed") {
        proposalText += "\n";
        return null;
      }
      if (event.type === "plan") {
        nativeProposalText = event.append
          ? nativeProposalText + event.text
          : event.text;
        return null;
      }
    }
    if (input.intent !== "plan") return event;
    if (event.type === "plan") {
      nativePlanSeen = true;
      return {
        ...event,
        key: input.planKey,
      };
    }
    return event;
  };

  const apply = (event: HarnessEvent) => {
    input.orchestration.observe(input.sessionId, event);
    if (input.onSettled && event.type === "message.delta")
      controlText = (controlText + event.text).slice(-20_000);
    if (input.onSettled && event.type === "message.completed")
      controlText += "\n";
    if (event.type === "session.error") controlOutcomeError = event.message;
    if (
      input.wrapText &&
      (event.type === "session.started" ||
        event.type === "session.providerBound")
    ) {
      input.revealHandoff(input.wrapText);
    }
    input.nudgeOpenEditors(event, input.workCwd);
    if (!input.orchestration.forSession(input.sessionId))
      input.trackSessionEdits(input.sessionId, input.workCwd, event);
    const routed = routePlanEvent(event);
    if (routed) input.enqueue(input.sessionId, routed);
  };

  const route = (event: HarnessEvent) => {
    if (input.getGeneration(input.sessionId) !== input.generation) return;
    if (input.editedResend && !input.editedResend.isAccepted()) {
      pendingEditedEvents.push(event);
      return;
    }
    apply(event);
  };

  const acceptEditedResend = () => {
    if (!input.editedResend || input.editedResend.isAccepted()) return;
    input.flushCommit();
    input.editedResend.markAccepted();
    for (const event of pendingEditedEvents) apply(event);
    pendingEditedEvents.length = 0;
  };

  const recoverEditedResend = () => {
    if (!input.editedResend || input.editedResend.isAccepted()) return;
    pendingEditedEvents.length = 0;
    const previous = input.readSession(input.sessionId);
    const recovered = previous
      ? input.editedResend.recoverAfterFailure(previous)
      : undefined;
    input.applyRecoveredSession(recovered);
  };

  return {
    route,
    apply,
    acceptEditedResend,
    recoverEditedResend,
    get controlText() {
      return controlText;
    },
    get controlOutcomeError() {
      return controlOutcomeError;
    },
    set controlOutcomeError(value: string | undefined) {
      controlOutcomeError = value;
    },
    get proposalText() {
      return proposalText;
    },
    set proposalText(value: string) {
      proposalText = value;
    },
    get nativeProposalText() {
      return nativeProposalText;
    },
    set nativeProposalText(value: string) {
      nativeProposalText = value;
    },
    get nativePlanSeen() {
      return nativePlanSeen;
    },
    get providerFailureSeen() {
      return providerFailureSeen;
    },
    set providerFailureSeen(value: boolean) {
      providerFailureSeen = value;
    },
  };
}
