import { createAcpHarness } from "../../core/acpHarness";
import { resolveCommandcodeBinary } from "../../core/child";

const harness = createAcpHarness({
  id: "commandcode",
  label: "Commandcode",
  authHelp: "Run `commandcode login` in Terminal to sign in.",
  resolveBinary: resolveCommandcodeBinary,
});

/** Live Commandcode adapter. Spawns the installed `commandcode acp` server. */
export const sendCommandcodeTurn = harness.sendTurn;
export const steerCommandcodeTurn = harness.steerTurn;
export const respondCommandcodeApproval = harness.respondApproval;
export const respondCommandcodeQuestion = harness.respondQuestion;
export const cancelCommandcodeTurn = harness.cancelTurn;
export const stopCommandcodeSession = harness.stopSession;
export const forgetCommandcodeSession = harness.forgetSession;
export const bindCommandcodeSession = harness.bindSession;
