import { isCompactCommand } from "./compact";
import type { Block, HarnessId } from "./session";

/** Resume reads as cold once the provider's prompt cache has expired. */
export const COLD_RESUME_IDLE_MS = 70 * 60 * 1000;

/** Below this level resending the transcript is cheap enough to stay silent. */
export const COLD_RESUME_MIN_CONTEXT_TOKENS = 100_000;

export type ColdResumeCheck = {
  provider: HarnessId;
  enabled: boolean;
  now: number;
  busy: boolean;
  /** The app issued this turn on its own behalf, not the user. */
  automatic: boolean;
  text: string;
  contextUsed: number | undefined;
  lastTurnEndedAt: number | undefined;
};

/**
 * Whether a send should pause for a resume-versus-compact choice.
 *
 * Only the user's own turns ask; goal continuations, queued dispatches and
 * other app-issued sends must never stop on a dialog.
 */
export function shouldOfferColdResume(input: ColdResumeCheck): boolean {
  if (!input.enabled || input.automatic || input.busy) return false;
  if (input.provider !== "claude") return false;
  if (isCompactCommand(input.text)) return false;
  if ((input.contextUsed ?? 0) < COLD_RESUME_MIN_CONTEXT_TOKENS) return false;
  if (input.lastTurnEndedAt === undefined) return false;
  return input.now - input.lastTurnEndedAt >= COLD_RESUME_IDLE_MS;
}

type SendOrigin = Partial<
  Record<
    | "managed"
    | "goalContinuation"
    | "queuedMessageId"
    | "appRequestId"
    | "monoSessionCompletion"
    | "ciRepair"
    | "planBlockId",
    unknown
  >
>;

/** Sends the app starts by itself; these skip every user-facing prompt. */
export function isAutomaticSend(options: SendOrigin | undefined): boolean {
  if (!options) return false;
  return Boolean(
    options.managed ||
      options.goalContinuation ||
      options.queuedMessageId ||
      options.appRequestId ||
      options.monoSessionCompletion ||
      options.ciRepair ||
      options.planBlockId,
  );
}

/**
 * End of the newest submitted user turn.
 *
 * Mid-turn interjections ride the turn that was already running and drafts were
 * never sent, so both are skipped; the starter carries the turn duration.
 */
export function lastTurnEndedAt(blocks: readonly Block[]): number | undefined {
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index];
    if (block.role !== "user" || block.draft || block.sentAt != null) continue;
    if (block.startedAt == null) return undefined;
    return block.startedAt + (block.durationMs ?? 0);
  }
  return undefined;
}
