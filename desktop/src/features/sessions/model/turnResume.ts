// FILE: turnResume.ts
// Purpose: Pure resume decisions for the composer — what Resume continues,
//          and when the composer may offer it (VibeGrid turnResume.ts +
//          ChatView.logic.ts shouldOfferComposerResume, ported to the flat
//          client-store session).
// Layer: Sessions model (pure; React and the Rust host only render/enforce).
// Exports: resolveTurnResumeTarget, shouldOfferComposerResume,
//          shouldOfferFailedTurnContinue, foldTurnLifecycle, dedup key.
// Depends on: session schema, cold-cache gate, settings flags.
//
// The durable `turnState` field is the lifecycle authority; the transcript
// interrupt note stays as the display artifact and the fallback for records
// written before the field existed. Callers still own the live re-checks
// (turn generation, remote channel, harness liveness) at dispatch time.

import type { Block, Session, TurnState } from "./session";
import { hasPendingApproval } from "./session";
import { lastTurnEndedAt, shouldOfferColdResume } from "./coldCache";
import { loadColdResumeEnabled } from "../../settings/model/settings";
import { isRemoteProjectPath } from "../../projects/model/recents";
import { INTERRUPT_MESSAGE } from "./inFlight";
import type { HarnessEvent } from "../../../integrations/harness/core/types";

/**
 * The provider-only continuation prompt. The old provider process is gone,
 * so the agent re-checks the workspace instead of assuming its last command
 * finished (VibeGrid ProviderCommandReactor TURN_RESUME_INPUT).
 */
export const TURN_RESUME_INPUT =
  "Continue the interrupted task from the existing conversation and working state. First verify which operations have already completed; avoid repeating them and resume the remaining work.";

/**
 * What Resume continues after an interrupted turn:
 * - `resend`: the newest request never reached the provider (its send failed,
 *   or the app stopped while the session was still starting). It is delivered
 *   again as written, and the chat gains no duplicate message.
 * - `continue`: the latest turn reached the provider and ended interrupted or
 *   failed. A fresh hidden turn continues from the conversation.
 */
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

/** A user block that starts a turn of its own (not a steer, draft or app turn). */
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

/**
 * Resolve what Resume continues, or null when there is nothing to resume.
 * Running turns never resolve; any provider activity after the newest user
 * request proves delivery (the legacy-row rule — VibeGrid blocks carry a
 * `providerTurnId` link once the provider starts the turn); steers, drafts,
 * internal turns and queued bubbles are skipped.
 */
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
    // Anything answered after the newest request means it was delivered.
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
  // Legacy records: the transcript note is the only lifecycle evidence.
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

/** Guards shared by both resume affordances: live work and parked input win. */
function resumeBlocked(session: Session): boolean {
  return (
    !!session.busy ||
    session.pendingQuestion != null ||
    hasPendingApproval(session.blocks) ||
    !!session.queuedMessages?.length ||
    session.queueStatus === "paused" ||
    // An armed usage-limit wait owns the resume; it fires on its own.
    !!session.usageLimit?.resumeAtReset ||
    !!session.worktreeRemoved ||
    // A turn yielded with live background work is not interrupted.
    !!session.backgroundTasks?.length ||
    !!session.inboxAsk ||
    !!session.ephemeral ||
    // Provider-native subagents and orchestration workers are owned by their
    // lead's lifecycle, not by a manual resume.
    !!session.parentSessionId ||
    !!session.orchestrationLeadId ||
    // Remote chats resume through their host's action channel, which this
    // window does not own.
    isRemoteProjectPath(session.cwd) ||
    !session.blocks.some((block) => block.role === "user" && !block.draft)
  );
}

/**
 * The empty composer's Send becomes Resume only when this passes. Failed
 * turns are deliberately excluded — they keep the banner's Continue task.
 */
export function shouldOfferComposerResume(
  session: Session,
  now: number = Date.now(),
): boolean {
  if (resumeBlocked(session)) return false;
  // A manual resume of a cold, large context would re-cache the whole
  // history; the hold suppresses the affordance until the user sends text
  // (which routes through the cold-resume dialog) or the cache warms.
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

/** The failed-turn banner's Continue: same guards, error state only. */
export function shouldOfferFailedTurnContinue(
  session: Session,
  now: number = Date.now(),
): boolean {
  void now;
  if (resumeBlocked(session)) return false;
  const target = resolveTurnResumeTarget(session);
  return target?.kind === "continue" && target.state === "error";
}

/**
 * Fold lifecycle evidence from a delivery batch into the session. Runs beside
 * `applyHarnessEvents` in the app's flush; only a busy turn folds, so idle
 * preflight errors never mark a settled session failed.
 */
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

/**
 * Single-flight key for a resume: a double click (or a second window reading
 * the same record) collides on the transition stamp it planned against.
 */
export function resumeDedupKey(
  sessionId: string,
  turnStateAt: number | undefined,
): string {
  return `${sessionId}:${turnStateAt ?? 0}`;
}
