import { JsonRpcError } from "../../core/jsonRpc";
import { asRecord } from "../../core/acpProtocol";
import { createAcpHarness } from "../../core/acpHarness";
import { resolveKimiBinary } from "../../core/child";

const harness = createAcpHarness({
  id: "kimi",
  label: "Kimi",
  authHelp: "Run `kimi` in Terminal, then enter `/login` to sign in.",
  resolveBinary: resolveKimiBinary,
  // Kimi answers background approvals after the prompt has already settled.
  autoApproveOutsidePrompt: true,
  pendingRequestError: ({ approvals, questions }) =>
    approvals || questions
      ? "Resolve the pending background request before sending another message."
      : null,
  busyFailure: (error) => {
    const data = error instanceof JsonRpcError ? asRecord(error.data) : undefined;
    const busy =
      data?.code === "turn.agent_busy" ||
      (error instanceof Error && error.message.includes("turn.agent_busy"));
    return busy
      ? "Kimi is finishing background work. Try again when it completes."
      : null;
  },
});

/** Live Kimi adapter. Spawns the installed `kimi acp` server. */
export const sendKimiTurn = harness.sendTurn;
export const steerKimiTurn = harness.steerTurn;
export const respondKimiApproval = harness.respondApproval;
export const respondKimiQuestion = harness.respondQuestion;
export const cancelKimiTurn = harness.cancelTurn;
export const stopKimiSession = harness.stopSession;
export const forgetKimiSession = harness.forgetSession;
export const bindKimiSession = harness.bindSession;
