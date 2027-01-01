import {
  bindCodebuddySession,
  cancelCodebuddyTurn,
  forgetCodebuddySession,
  respondCodebuddyApproval,
  respondCodebuddyQuestion,
  sendCodebuddyTurn,
  steerCodebuddyTurn,
  stopCodebuddySession,
} from "./codebuddy";
import { refreshCodebuddyCatalog } from "./codebuddyCatalog";
import { registerHarness, type HarnessAdapter } from "../../core/registry";

export const codebuddyAdapter: HarnessAdapter = {
  id: "codebuddy",
  live: true,
  canSteer: true,
  sendTurn: sendCodebuddyTurn,
  steerTurn: steerCodebuddyTurn,
  cancelTurn: cancelCodebuddyTurn,
  respondApproval: respondCodebuddyApproval,
  respondQuestion: respondCodebuddyQuestion,
  stopSession: stopCodebuddySession,
  forgetSession: forgetCodebuddySession,
  bindSession: bindCodebuddySession,
  refreshCatalog: refreshCodebuddyCatalog,
};

let registered = false;

export function ensureCodebuddyRegistered(): void {
  if (registered) return;
  registerHarness(codebuddyAdapter);
  registered = true;
}
