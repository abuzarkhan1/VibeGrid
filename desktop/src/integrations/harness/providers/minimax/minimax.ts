import { createAcpHarness } from "../../core/acpHarness";
import { resolveMinimaxBinary } from "../../core/child";
import { TurnNotReadyError } from "../../core/types";

const STEER_TIMEOUT_MS = 15_000;

const harness = createAcpHarness({
  id: "minimax",
  label: "MiniMax Code",
  authHelp: "Run `mcode login` in Terminal to sign in to MiniMax Code.",
  resolveBinary: resolveMinimaxBinary,
  steer: async (input, session) => {
    const text = input.text.trim();
    if ((input.attachments?.length ?? 0) > 0) {
      throw new Error(
        "MiniMax Code cannot attach files to a mid-turn steer. Wait for the turn to finish, then send them as a new message.",
      );
    }
    if (!text) return;
    try {
      await session.acp.request(
        "mcode/session/steer",
        {
          sessionId: session.acpSessionId,
          text,
          clientRequestId: crypto.randomUUID(),
        },
        STEER_TIMEOUT_MS,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // MiniMax rejects steering when the prompt turn ended, changed, is still
      // settling, or is waiting for a permission/question decision. Retrying
      // now cannot succeed; defer the queued follow-up until the turn settles.
      if (
        /Steering requires an admitted, active ACP prompt Turn/i.test(message) ||
        /active ACP prompt Turn changed/i.test(message) ||
        /Session already has an active Turn/i.test(message)
      ) {
        throw new TurnNotReadyError(message);
      }
      throw error;
    }
  },
});

/** Live MiniMax Code adapter. Spawns the installed `mcode acp` server. */
export const sendMinimaxTurn = harness.sendTurn;
export const steerMinimaxTurn = harness.steerTurn;
export const respondMinimaxApproval = harness.respondApproval;
export const respondMinimaxQuestion = harness.respondQuestion;
export const cancelMinimaxTurn = harness.cancelTurn;
export const stopMinimaxSession = harness.stopSession;
export const forgetMinimaxSession = harness.forgetSession;
export const bindMinimaxSession = harness.bindSession;
