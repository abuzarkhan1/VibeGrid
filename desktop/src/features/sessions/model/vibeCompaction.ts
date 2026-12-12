import type { HarnessId, Session } from "./session";
import {
  applyVibeGridCompaction,
  buildCompactionPrompt,
  serializeCompactionTranscript,
} from "./contextCompaction";

/**
 * The VibeGrid-owned compaction sequence, with the model call and provider
 * teardown injected so it can be tested without a running app.
 *
 * The order matters: summarise while the old thread still holds the full
 * transcript, then forget that thread, then publish the compacted session. If
 * summarisation fails, the provider thread is left untouched and the caller
 * can keep working with the original context.
 */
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
  // A failed forget must not strand a session pointing at a thread that was
  // already discarded; the next send will open a fresh one either way.
  await deps.forgetSession(session.harness, session.id).catch(() => undefined);
  return applyVibeGridCompaction(session, summary);
}
