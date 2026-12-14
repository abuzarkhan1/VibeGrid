import { createAcpHarness } from "../../core/acpHarness";
import { resolveMinimaxBinary } from "../../core/child";

const harness = createAcpHarness({
  id: "minimax",
  label: "MiniMax Code",
  authHelp: "Run `mcode` in Terminal to sign in to MiniMax Code.",
  resolveBinary: resolveMinimaxBinary,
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
