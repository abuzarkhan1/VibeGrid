import type { Attachment } from "../../features/sessions/model/session";
import { runColdResumeChoice, type ColdResumeChoice } from "./coldResumeChoice";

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
      deps.clearDraft(pending.sessionId);
      deps.bumpDraftResetToken(pending.sessionId);
    },
  });
  return true;
}
