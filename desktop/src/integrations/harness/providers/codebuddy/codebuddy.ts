import { createAcpHarness } from "../../core/acpHarness";
import { asRecord } from "../../core/acpProtocol";
import { resolveCodebuddyBinary } from "../../core/child";
import { TurnNotReadyError } from "../../core/types";
import {
  CODEBUDDY_CLIENT_META,
  codebuddyLaunchArgs,
  codebuddyModeId,
  codebuddyPermissionRequest,
  codebuddyPromptRefusal,
  codebuddyQuestion,
  eventsFromAcpUpdate,
} from "./codebuddyProtocol";

const STEER_TIMEOUT_MS = 30_000;

const harness = createAcpHarness({
  id: "codebuddy",
  label: "WorkBuddy Code",
  authHelp:
    "Run `codebuddy` in Terminal and enter /login to sign in, then retry. The WorkBuddy desktop app has a separate sign-in.",
  errorHelp: (detail) =>
    /initialize timed out|WorkBuddy Code exited/i.test(detail)
      ? "Run `codebuddy update` in Terminal to get a version with ACP support, then retry."
      : null,
  resolveBinary: resolveCodebuddyBinary,
  initializeTimeoutMs: 30_000,
  clientCapabilitiesMeta: CODEBUDDY_CLIENT_META,
  launchArgs: codebuddyLaunchArgs,
  modeId: codebuddyModeId,
  planModeId: "default",
  // EXTERNAL(WorkBuddy Code): `session/resume` reports success for an unknown id and opens an empty
  // conversation. `session/load` replays the saved messages, so an empty replay means it is gone.
  supportsResume: false,
  loadMustReplay: true,
  // EXTERNAL(WorkBuddy Code): Effort levels differ per model.
  skipUnlistedChoices: true,
  promptRefusal: codebuddyPromptRefusal,
  eventsFromAcpUpdate,
  permissionRequestFromToolCall: codebuddyPermissionRequest,
  permissionQuestion: codebuddyQuestion,
  // EXTERNAL(WorkBuddy Code): Rejecting any permission request ends the whole turn.
  deniedTurnNotice:
    "WorkBuddy Code stopped because the request was denied. Send a message to continue.",
  steer: async (input, { acp, acpSessionId }) => {
    if (input.attachments?.length) {
      throw new TurnNotReadyError(
        "WorkBuddy Code takes attachments only at the start of a turn",
      );
    }
    const text = input.text.trim();
    if (!text) return;
    const result = asRecord(
      await acp.request(
        "session/steer",
        { sessionId: acpSessionId, contentBlocks: [{ type: "text", text }] },
        STEER_TIMEOUT_MS,
      ),
    );
    if (result?.steered !== true) {
      throw new TurnNotReadyError(
        "The turn ended before the follow-up arrived",
      );
    }
  },
});

export const sendCodebuddyTurn = harness.sendTurn;
export const steerCodebuddyTurn = harness.steerTurn;
export const respondCodebuddyApproval = harness.respondApproval;
export const respondCodebuddyQuestion = harness.respondQuestion;
export const cancelCodebuddyTurn = harness.cancelTurn;
export const stopCodebuddySession = harness.stopSession;
export const forgetCodebuddySession = harness.forgetSession;
export const bindCodebuddySession = harness.bindSession;
