import {
  providerForkMode,
  providerSupportsFork,
  type ProviderForkMode,
} from "../../providers/model/providerParity";
import { appendReadyHandoff, buildDeterministicHandoff } from "./handoff";
import { newSession, type Block, type HarnessId, type Session } from "./session";

export type ForkMode = ProviderForkMode;

export function harnessForkMode(harness: HarnessId): ForkMode | null {
  return providerForkMode(harness);
}

export function harnessSupportsFork(harness: HarnessId): boolean {
  return providerSupportsFork(harness);
}

export function forkDisabledReason(harness: HarnessId): string | null {
  if (harnessSupportsFork(harness)) return null;
  return "Forking is not supported by this provider.";
}

export function forkPrefixBlocks(blocks: Block[], turnIndex: number): Block[] {
  if (turnIndex < 0 || turnIndex >= blocks.length) return [];
  return blocks.slice(0, turnIndex + 1);
}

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