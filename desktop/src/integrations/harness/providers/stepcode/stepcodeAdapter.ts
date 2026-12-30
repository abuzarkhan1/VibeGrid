import {
  bindStepcodeSession,
  cancelStepcodeTurn,
  forgetStepcodeSession,
  respondStepcodeApproval,
  respondStepcodeQuestion,
  sendStepcodeTurn,
  steerStepcodeTurn,
  stopStepcodeSession,
} from "./stepcode";
import { refreshStepcodeCatalog } from "./stepcodeCatalog";
import { registerHarness, type HarnessAdapter } from "../../core/registry";

export const stepcodeAdapter: HarnessAdapter = {
  id: "stepcode",
  live: true,
  canSteer: false,
  sendTurn: sendStepcodeTurn,
  steerTurn: steerStepcodeTurn,
  cancelTurn: cancelStepcodeTurn,
  respondApproval: respondStepcodeApproval,
  respondQuestion: respondStepcodeQuestion,
  stopSession: stopStepcodeSession,
  forgetSession: forgetStepcodeSession,
  bindSession: bindStepcodeSession,
  refreshCatalog: refreshStepcodeCatalog,
};

let registered = false;

export function ensureStepcodeRegistered(): void {
  if (registered) return;
  registerHarness(stepcodeAdapter);
  registered = true;
}
