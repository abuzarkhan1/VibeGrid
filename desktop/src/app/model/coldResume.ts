import type { Attachment } from "../../features/sessions/model/session";
import { runColdResumeChoice, type ColdResumeChoice } from "./coldResumeChoice";

/**
 * The cold-resume dialog's model seam. The pending prompt is captured when the
 * dialog opens; choosing an outcome clears the prompt and either sends the
 * message, compacts first, or leaves the draft alone.
 */
export type ColdResumePrompt<TOptions extends { coldCacheBypass?: boolean }> = {
  sessionId: string;
  text: string;
  attachments: Attachment[];
  options: TOptions | undefined;
  contextTokens: number;
  idleMs: number;
};

export type ColdResumeDeps<TOptions extends { coldCacheBypass?: boolean }> = {
  pending: ColdResumePrompt<TOptions> | undefined;
  clearPrompt(): void;
  submit(
    sessionId: string,
    text: string,
    attachments: Attachment[],
    options: TOptions,
  ): boolean | Promise<boolean>;
  compactThenSend(sessionId: string, send: () => void): void;
  clearDraft(sessionId: string): void;
  bumpDraftResetToken(sessionId: string): void;
};

/**
 * Apply the user's cold-resume choice. Returns whether a pending prompt was
 * consumed. The draft is cleared only after the app actually accepts the turn.
 */
export function applyColdResumeChoice<
  TOptions extends { coldCacheBypass?: boolean },
>(choice: ColdResumeChoice, deps: ColdResumeDeps<TOptions>): boolean {
  const pending = deps.pending;
  if (!pending) return false;
  deps.clearPrompt();
  if (choice === "cancel") return true;
  runColdResumeChoice({
    choice,
    send: () =>
      deps.submit(pending.sessionId, pending.text, pending.attachments, {
        ...pending.options,
        coldCacheBypass: true,
      } as TOptions),
    compactThenSend: (send) => deps.compactThenSend(pending.sessionId, send),
    onAccepted: () => {
      // The turn left from the dialog, not from the composer, so the
      // composer still shows that text and its files. Clear both or the
      // user can send the same message twice.
      deps.clearDraft(pending.sessionId);
      deps.bumpDraftResetToken(pending.sessionId);
    },
  });
  return true;
}
