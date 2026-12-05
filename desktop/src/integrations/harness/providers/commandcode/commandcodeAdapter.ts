import {
  bindCommandcodeSession,
  cancelCommandcodeTurn,
  forgetCommandcodeSession,
  respondCommandcodeApproval,
  respondCommandcodeQuestion,
  sendCommandcodeTurn,
  steerCommandcodeTurn,
  stopCommandcodeSession,
} from "./commandcode";
import { refreshCommandcodeCatalog } from "./commandcodeCatalog";
import { registerHarness, type HarnessAdapter } from "../../core/registry";

export const commandcodeAdapter: HarnessAdapter = {
  id: "commandcode",
  live: true,
  canSteer: false,
  sendTurn: sendCommandcodeTurn,
  steerTurn: steerCommandcodeTurn,
  cancelTurn: cancelCommandcodeTurn,
  respondApproval: respondCommandcodeApproval,
  respondQuestion: respondCommandcodeQuestion,
  stopSession: stopCommandcodeSession,
  forgetSession: forgetCommandcodeSession,
  bindSession: bindCommandcodeSession,
  refreshCatalog: refreshCommandcodeCatalog,
};

let registered = false;

export function ensureCommandcodeRegistered(): void {
  if (registered) return;
  registerHarness(commandcodeAdapter);
  registered = true;
}
