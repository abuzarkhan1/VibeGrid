import {
  cancelHarnessTurn,
  respondHarnessApproval,
  respondHarnessQuestion,
  sendHarnessTurn,
} from "../../../integrations/harness/core/registry";
import { mergeStream } from "../../../integrations/harness/core/streamText";
import type { HarnessId } from "./session";
import { buildThreadRecapPrompt } from "./threadRecap";

const RECAP_TIMEOUT_MS = 45_000;

/**
 * Asks the thread's own provider for a recap through a hidden turn, like the
 * handoff recap: the reply is captured here and never joins the transcript.
 */
export async function requestThreadRecap(input: {
  harness: HarnessId;
  sessionId: string;
  cwd: string;
  model: string;
  modelSettings?: Record<string, string>;
  providerAccountId?: string;
  previousRecap?: string;
  newMaterial: string;
  currentState?: string;
}): Promise<string> {
  // Cost note: unlike VibeGrid's out-of-band server generation, this hidden
  // turn runs on the real session — its tokens are billed to the session's
  // usage and its prompt + reply join the thread's provider context. The
  // surface-visibility gate in useThreadRecap keeps it to sessions the user
  // is actually watching, and the signature guards keep it to ~one turn per
  // settled change.
  let recap = "";
  const timer = setTimeout(() => {
    void cancelHarnessTurn(input.harness, input.sessionId).catch(
      () => undefined,
    );
  }, RECAP_TIMEOUT_MS);
  try {
    await sendHarnessTurn({
      harness: input.harness,
      sessionId: input.sessionId,
      cwd: input.cwd,
      model: input.model,
      modelSettings: input.modelSettings,
      providerAccountId: input.providerAccountId,
      runtimeMode: "supervised",
      text: buildThreadRecapPrompt({
        previousRecap: input.previousRecap,
        newMaterial: input.newMaterial,
        currentState: input.currentState,
      }),
      onEvent: (event) => {
        if (event.type === "message.delta") {
          recap = mergeStream(recap, event.text);
        }
        if (event.type === "approval.requested") {
          respondHarnessApproval(
            input.harness,
            input.sessionId,
            event.requestId,
            "deny",
          );
        }
        if (event.type === "question.asked") {
          respondHarnessQuestion(
            input.harness,
            input.sessionId,
            event.requestId,
            { kind: "skipped" },
          );
        }
      },
    });
  } catch {
    // The caller records the failure and keeps the previous recap.
  } finally {
    clearTimeout(timer);
  }
  return recap.trim();
}
