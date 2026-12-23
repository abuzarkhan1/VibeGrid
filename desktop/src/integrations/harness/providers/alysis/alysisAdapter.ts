import {
  bindAlysisSession,
  cancelAlysisTurn,
  forgetAlysisSession,
  respondAlysisApproval,
  respondAlysisQuestion,
  sendAlysisTurn,
  steerAlysisTurn,
  stopAlysisSession,
} from "./alysis";
import { refreshAlysisCatalog } from "./alysisCatalog";
import { registerHarness, type HarnessAdapter } from "../../core/registry";

export const alysisAdapter: HarnessAdapter = {
  id: "alysis",
  live: true,
  canSteer: false,
  sendTurn: sendAlysisTurn,
  steerTurn: steerAlysisTurn,
  cancelTurn: cancelAlysisTurn,
  respondApproval: respondAlysisApproval,
  respondQuestion: respondAlysisQuestion,
  stopSession: stopAlysisSession,
  forgetSession: forgetAlysisSession,
  bindSession: bindAlysisSession,
  refreshCatalog: refreshAlysisCatalog,
};

let registered = false;

export function ensureAlysisRegistered(): void {
  if (registered) return;
  registerHarness(alysisAdapter);
  registered = true;
}
