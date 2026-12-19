import type { HarnessId, Session } from "./session";
import {
  applyVibeGridCompaction,
  buildCompactionPrompt,
  serializeCompactionTranscript,
} from "./contextCompaction";

export type VibeCompactionDeps = {
  runPrompt(input: {
    harness: HarnessId;
    cwd: string;
    prompt: string;
  }): Promise<string>;
  forgetSession(harness: HarnessId, sessionId: string): Promise<void>;
};

export async function runVibeCompaction(
  session: Session,
  cwd: string,
  runner: HarnessId,
  deps: VibeCompactionDeps,
): Promise<Session> {
  const transcript = serializeCompactionTranscript(session.blocks, cwd);
  const summary = await deps.runPrompt({
    harness: runner,
    cwd,
    prompt: buildCompactionPrompt(transcript),
  });
  await deps.forgetSession(session.harness, session.id).catch(() => undefined);
  return applyVibeGridCompaction(session, summary);
}
