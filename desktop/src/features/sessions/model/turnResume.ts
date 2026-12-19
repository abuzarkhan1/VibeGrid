import type { Block, Session, TurnState } from "./session";
import { hasPendingApproval } from "./session";
import { lastTurnEndedAt, shouldOfferColdResume } from "./coldCache";
import { loadColdResumeEnabled } from "../../settings/model/settings";
import { isRemoteProjectPath } from "../../projects/model/recents";
import { INTERRUPT_MESSAGE } from "./inFlight";
import type { HarnessEvent } from "../../../integrations/harness/core/types";

export const TURN_RESUME_INPUT =
  "Continue the interrupted task from the existing conversation and working state. First verify which operations have already completed; avoid repeating them and resume the remaining work.";

export type TurnResumeTarget =
  | { readonly kind: "resend"; readonly messageId: string }
  | { readonly kind: "continue"; readonly state: "interrupted" | "error" };

type ResumeSession = Pick<
  Session,
  "blocks" | "busy" | "turnState" | "queuedMessages" | "pendingRequest"
>;

function isProviderActivity(block: Block): boolean {
  return (
    block.role === "assistant" ||
    block.role === "tool" ||
    block.role === "reasoning" ||
    block.role === "plan" ||
    block.role === "image"
  );
}

function isTurnRequest(block: Block, queuedBlockIds: ReadonlySet<string>): boolean {
  return (
    block.role === "user" &&
    !block.draft &&
    block.sentAt == null &&
    !block.internal &&
    !queuedBlockIds.has(block.id)
  );
}

function lastBlockIsInterrupt(session: ResumeSession): boolean {
  const last = session.blocks[session.blocks.length - 1];
  return last?.role === "system" && last.text === INTERRUPT_MESSAGE;
}

export function resolveTurnResumeTarget(
  session: ResumeSession,
): TurnResumeTarget | null {
  if (session.busy || session.turnState === "running" || session.turnState === "completed") return null;
  const queuedBlockIds = new Set(
    (session.queuedMessages ?? [])
      .map((message) => message.blockId)
      .filter((id): id is string => typeof id === "string"),
  );
  let request: Block | undefined;
  for (let index = session.blocks.length - 1; index >= 0; index -= 1) {
    const block = session.blocks[index];
    if (!block) continue;
    if (isProviderActivity(block)) break;
    if (!isTurnRequest(block, queuedBlockIds)) continue;
    request = block;
    break;
  }
  if (request && request.providerTurnId == null) {
    return { kind: "resend", messageId: request.id };
  }
  if (session.turnState === "interrupted") {
    return { kind: "continue", state: "interrupted" };
  }
  if (session.turnState === "failed") {
    return { kind: "continue", state: "error" };
  }
  if (session.turnState == null) {
    const last = session.blocks[session.blocks.length - 1];
    if (lastBlockIsInterrupt(session)) {
      return { kind: "continue", state: "interrupted" };
    }
    if (last?.role === "system" && last.notice === "error") {
      return { kind: "continue", state: "error" };
    }
  }
  return null;
}

function resumeBlocked(session: Session): boolean {
  return (
    !!session.busy ||
    session.pendingQuestion != null ||
    hasPendingApproval(session.blocks) ||
    !!session.queuedMessages?.length ||
    session.queueStatus === "paused" ||
    !!session.usageLimit?.resumeAtReset ||
    !!session.worktreeRemoved ||
    !!session.backgroundTasks?.length ||
    !!session.inboxAsk ||
    !!session.ephemeral ||
    !!session.parentSessionId ||
    !!session.orchestrationLeadId ||
    isRemoteProjectPath(session.cwd) ||
    !session.blocks.some((block) => block.role === "user" && !block.draft)
  );
}

export function shouldOfferComposerResume(
  session: Session,
  now: number = Date.now(),
): boolean {
  if (resumeBlocked(session)) return false;
  if (
    shouldOfferColdResume({
      provider: session.harness,
      enabled: loadColdResumeEnabled(),
      now,
      busy: false,
      automatic: false,
      text: "",
      contextUsed: session.context?.used,
      lastTurnEndedAt: lastTurnEndedAt(session.blocks),
    })
  ) {
    return false;
  }
  const target = resolveTurnResumeTarget(session);
  return (
    target !== null &&
    (target.kind === "resend" || target.state === "interrupted")
  );
}

export function shouldOfferFailedTurnContinue(
  session: Session,
  now: number = Date.now(),
): boolean {
  void now;
  if (resumeBlocked(session)) return false;
  const target = resolveTurnResumeTarget(session);
  return target?.kind === "continue" && target.state === "error";
}

export function foldTurnLifecycle(
  session: Session,
  events: readonly HarnessEvent[],
  now: number = Date.now(),
): Session {
  if (!session.busy) return session;
  let state: TurnState | undefined = session.turnState;
  let changed = false;
  for (const event of events) {
    if (event.type === "session.error") {
      if (state !== "failed") {
        state = "failed";
        changed = true;
      }
      continue;
    }
    if (state === "failed") continue;
    if (
      event.type === "turn.ready" ||
      event.type === "turn.started" ||
      event.type === "message.delta" ||
      event.type === "reasoning.delta" ||
      event.type === "tool.started"
    ) {
      if (state !== "running") {
        state = "running";
        changed = true;
      }
    }
  }
  if (!changed) return session;
  return {
    ...session,
    turnState: state,
    turnStateAt: now,
    pendingRequest: undefined,
  };
}

export function resumeDedupKey(
  sessionId: string,
  turnStateAt: number | undefined,
): string {
  return `${sessionId}:${turnStateAt ?? 0}`;
}
