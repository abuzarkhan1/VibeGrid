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
  } finally {
    clearTimeout(timer);
  }
  return recap.trim();
}
