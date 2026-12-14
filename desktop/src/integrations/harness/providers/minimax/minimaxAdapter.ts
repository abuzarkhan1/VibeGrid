import {
  bindMinimaxSession,
  cancelMinimaxTurn,
  forgetMinimaxSession,
  respondMinimaxApproval,
  respondMinimaxQuestion,
  sendMinimaxTurn,
  steerMinimaxTurn,
  stopMinimaxSession,
} from "./minimax";
import { refreshMinimaxCatalog } from "./minimaxCatalog";
import { registerHarness, type HarnessAdapter } from "../../core/registry";

export const minimaxAdapter: HarnessAdapter = {
  id: "minimax",
  live: true,
  canSteer: false,
  sendTurn: sendMinimaxTurn,
  steerTurn: steerMinimaxTurn,
  cancelTurn: cancelMinimaxTurn,
  respondApproval: respondMinimaxApproval,
  respondQuestion: respondMinimaxQuestion,
  stopSession: stopMinimaxSession,
  forgetSession: forgetMinimaxSession,
  bindSession: bindMinimaxSession,
  refreshCatalog: refreshMinimaxCatalog,
};

let registered = false;

export function ensureMinimaxRegistered(): void {
  if (registered) return;
  registerHarness(minimaxAdapter);
  registered = true;
}
