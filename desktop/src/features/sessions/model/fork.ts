import {
  providerForkMode,
  providerSupportsFork,
  type ProviderForkMode,
} from "../../providers/model/providerParity";
import { appendReadyHandoff, buildDeterministicHandoff } from "./handoff";
import { newSession, type Block, type HarnessId, type Session } from "./session";

/**
 * How a provider forks. Native providers have a verified fork primitive:
 * Pi/Omp `fork({entryId})`, OpenCode `fork`+`revert`, and Codex
 * `thread/fork` use provider-native primitives. Claude exposes none, so its
 * fork seeds a new thread from the prefix transcript plus a handoff recap.
 */
export type ForkMode = ProviderForkMode;

export function harnessForkMode(harness: HarnessId): ForkMode | null {
  return providerForkMode(harness);
}

/** Any fork at all, native or seeded; the surfaces gate the action on this. */
export function harnessSupportsFork(harness: HarnessId): boolean {
  return providerSupportsFork(harness);
}

export function forkDisabledReason(harness: HarnessId): string | null {
  if (harnessSupportsFork(harness)) return null;
  return "Forking is not supported by this provider.";
}

/**
 * The transcript a forked thread carries: everything up to and including the
 * chosen user turn, dropping the responses that followed it in the original.
 * This matches the provider fork, whose history ends at the chosen user entry.
 */
export function forkPrefixBlocks(blocks: Block[], turnIndex: number): Block[] {
  if (turnIndex < 0 || turnIndex >= blocks.length) return [];
  return blocks.slice(0, turnIndex + 1);
}

/**
 * A turn is forkable when it is a visible, submitted user turn with text, the
 * provider supports forking, and the original conversation is idle with a saved
 * provider session. Special side-conversation turns are excluded.
 */
export function canForkFromTurn(session: Session, turnIndex: number): boolean {
  if (!harnessSupportsFork(session.harness)) return false;
  if (!session.providerSessionId) return false;
  if (session.busy || session.pendingQuestion || session.inboxAsk) return false;
  if (session.editingQueuedMessageId) return false;
  if ((session.queuedMessages?.length ?? 0) > 0) return false;
  const block = session.blocks[turnIndex];
  if (!block || block.role !== "user" || block.internal || block.draft)
    return false;
  if (!block.text.trim()) return false;
  if (session.harness === "codex" && !block.providerTurnId?.trim()) return false;
  if (block.secondOpinion || block.noteCard || block.ciContext) return false;
  return true;
}

/**
 * The new thread a fork opens: a fresh session bound to the forked provider id,
 * carrying the prefix transcript and the original's working copy and credential
 * profile. The original session is never mutated.
 */
export function buildForkedSession(
  session: Session,
  turnIndex: number,
  providerSessionId: string,
): Session {
  const forked = newSession(
    session.harness,
    session.cwd,
    session.model,
    session.runtimeMode,
    session.modelSettings,
  );
  return {
    ...forked,
    title: session.title,
    providerSessionId,
    providerAccountId: session.providerAccountId,
    blocks: forkPrefixBlocks(session.blocks, turnIndex),
    ...(session.worktreeCwd ? { worktreeCwd: session.worktreeCwd } : {}),
    ...(session.branch ? { branch: session.branch } : {}),
  };
}

/**
 * A seeded fork for providers without a fork primitive. The new thread carries
 * the prefix transcript plus a ready handoff divider recapping that prefix; the
 * existing one-shot handoff machinery wraps the first send, so the provider
 * starts with the thread's context. It has no provider binding until that send.
 */
export function buildSeededForkSession(
  session: Session,
  turnIndex: number,
): Session {
  const forked = newSession(
    session.harness,
    session.cwd,
    session.model,
    session.runtimeMode,
    session.modelSettings,
  );
  const base: Session = {
    ...forked,
    title: session.title,
    providerAccountId: session.providerAccountId,
    blocks: forkPrefixBlocks(session.blocks, turnIndex),
    ...(session.worktreeCwd ? { worktreeCwd: session.worktreeCwd } : {}),
    ...(session.branch ? { branch: session.branch } : {}),
  };
  return appendReadyHandoff(
    base,
    session.harness,
    session.harness,
    buildDeterministicHandoff(base),
  );
}