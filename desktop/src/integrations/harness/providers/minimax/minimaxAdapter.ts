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
import { generateMinimaxSessionTitle } from "./minimaxTitle";
import {
  runMinimaxTextPrompt,
  stopMinimaxTextPrompt,
} from "./minimaxText";
import { registerHarness, type HarnessAdapter } from "../../core/registry";

export const minimaxAdapter: HarnessAdapter = {
  id: "minimax",
  live: true,
  canSteer: true,
  sendTurn: sendMinimaxTurn,
  steerTurn: steerMinimaxTurn,
  cancelTurn: cancelMinimaxTurn,
  respondApproval: respondMinimaxApproval,
  respondQuestion: respondMinimaxQuestion,
  stopSession: stopMinimaxSession,
  forgetSession: forgetMinimaxSession,
  bindSession: bindMinimaxSession,
  refreshCatalog: refreshMinimaxCatalog,
  generateTitle: generateMinimaxSessionTitle,
  runTextPrompt: runMinimaxTextPrompt,
  stopTextPrompt: stopMinimaxTextPrompt,
};

let registered = false;

export function ensureMinimaxRegistered(): void {
  if (registered) return;
  registerHarness(minimaxAdapter);
  registered = true;
}
