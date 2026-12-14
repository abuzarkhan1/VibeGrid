import type {
  Attachment,
  Block,
  EditedResendRejection,
  HarnessId,
  Session,
} from "./session";
import { providerForkMode } from "../../providers/model/providerParity";
import {
  appendReadyHandoff,
  buildDeterministicHandoff,
} from "./handoff";
import { isOperatorUserTurn, operatorUserPrompt } from "./operatorCommand";

/**
 * Every provider can edit its last turn: native adapters rewind provider state
 * directly, and providers without a rewind RPC use VibeGrid's seeded rewind
 * (a fresh provider thread seeded from the remaining transcript).
 */
export function harnessSupportsEditLastTurn(harness: HarnessId): boolean {
  return providerForkMode(harness) !== null;
}

/** Providers whose rewind is owned by VibeGrid rather than the adapter. */
export function harnessUsesSeededRewind(harness: HarnessId): boolean {
  return providerForkMode(harness) === "seeded";
}

/** Index of the user block that starts the latest turn. */
export function lastUserTurnStartIndex(blocks: Block[]): number {
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index];
    if (block.role === "user" && !block.internal && !block.draft) return index;
  }
  return -1;
}

export function lastUserTurnBlock(blocks: Block[]): Block | undefined {
  const index = lastUserTurnStartIndex(blocks);
  return index >= 0 ? blocks[index] : undefined;
}

export function truncateBeforeLastUserTurn(blocks: Block[]): Block[] {
  const start = lastUserTurnStartIndex(blocks);
  return start < 0 ? blocks : blocks.slice(0, start);
}

export function lastEditableTurnStartIndex(session: Session): number {
  const latest = lastUserTurnStartIndex(session.blocks);
  if (latest < 0) return -1;
  const providerTurnId = session.blocks[latest].providerTurnId;
  if (session.harness !== "codex" || !providerTurnId) return latest;

  let start = latest;
  for (let index = latest - 1; index >= 0; index -= 1) {
    const block = session.blocks[index];
    if (block.role === "user" && block.providerTurnId !== providerTurnId) {
      break;
    }
    if (block.role === "user" && !block.internal && !block.draft) {
      start = index;
    }
  }
  return start;
}

export function truncateBeforeLastEditableTurn(session: Session): Block[] {
  const start = lastEditableTurnStartIndex(session);
  return start < 0 ? session.blocks : session.blocks.slice(0, start);
}

export type EditedResendPreparation = {
  blocks: Block[];
  providerTurnId?: string;
};

export function prepareEditedResend(
  session: Session,
): EditedResendPreparation | null {
  if (!canEditLastTurn(session)) return null;
  const block = lastUserTurnBlock(session.blocks);
  if (!block) return null;
  return {
    blocks: replaceEditedResend(session).blocks,
    ...(block.providerTurnId ? { providerTurnId: block.providerTurnId } : {}),
  };
}

/**
 * Drop the last editable turn. Native-rewind providers keep their provider
 * binding; seeded-rewind providers get a fresh provider thread: the old
 * binding is cleared and a ready handoff recapping the remaining transcript is
 * appended, so the next send starts with that context.
 */
export function replaceEditedResend(session: Session): Session {
  const truncated: Session = {
    ...session,
    blocks: truncateBeforeLastEditableTurn(session),
  };
  if (!harnessUsesSeededRewind(session.harness)) return truncated;
  const seeded: Session = {
    ...truncated,
    providerSessionId: undefined,
    context: undefined,
  };
  const brief = buildDeterministicHandoff(seeded);
  if (!brief.trim()) return seeded;
  return appendReadyHandoff(seeded, session.harness, session.harness, brief);
}

export type EditedResendAttempt = EditedResendPreparation & {
  markProviderRewound(): void;
  markAccepted(): void;
  isAccepted(): boolean;
  replace(session: Session): Session;
  recoverAfterFailure(session: Session): Session;
  reject(): void;
};

/** State for one edit-and-resend attempt, including its failure recovery. */
export function createEditedResendAttempt(
  session: Session,
  onRejected?: (recovery: EditedResendRejection) => void,
): EditedResendAttempt | null {
  const preparation = prepareEditedResend(session);
  if (!preparation) return null;

  let providerRewound = false;
  let accepted = false;
  let rejected = false;
  return {
    ...preparation,
    markProviderRewound() {
      providerRewound = true;
    },
    markAccepted() {
      accepted = true;
    },
    isAccepted() {
      return accepted;
    },
    replace: replaceEditedResend,
    recoverAfterFailure(current) {
      return providerRewound && !accepted
        ? replaceEditedResend(current)
        : current;
    },
    reject() {
      if (accepted || rejected) return;
      rejected = true;
      onRejected?.({ providerRewound });
    },
  };
}

export type EditedResendCoordinator = {
  isActive(sessionId: string): boolean;
  start(sessionId: string): boolean;
  finish(sessionId: string): void;
};

/** Keeps concurrent submissions out while a provider rewind is in progress. */
export function createEditedResendCoordinator(): EditedResendCoordinator {
  const active = new Set<string>();
  return {
    isActive: (sessionId) => active.has(sessionId),
    start(sessionId) {
      if (active.has(sessionId)) return false;
      active.add(sessionId);
      return true;
    },
    finish(sessionId) {
      active.delete(sessionId);
    },
  };
}

export type LastTurnRecall = {
  text: string;
  attachments: Attachment[];
};

export function lastTurnRecall(session: Session): LastTurnRecall | null {
  const block = lastUserTurnBlock(session.blocks);
  if (!block?.text.trim() && !block?.attachments?.length) return null;
  return {
    text: isOperatorUserTurn(block)
      ? `/operator ${operatorUserPrompt(block)}`
      : block.text,
    attachments: block.attachments ?? [],
  };
}

export function canEditLastTurn(session: Session): boolean {
  if (session.inboxAsk || session.busy || session.pendingQuestion) return false;
  if (session.editingQueuedMessageId) return false;
  if ((session.queuedMessages?.length ?? 0) > 0) return false;
  if (!harnessSupportsEditLastTurn(session.harness)) return false;
  const block = lastUserTurnBlock(session.blocks);
  if (!block || block.draft) return false;
  if (session.harness === "codex" && !block.providerTurnId) return false;
  if (block.secondOpinion || block.noteCard || block.ciContext) return false;
  if (session.blocks.some((entry) => entry.role === "handoff")) return false;
  return true;
}
