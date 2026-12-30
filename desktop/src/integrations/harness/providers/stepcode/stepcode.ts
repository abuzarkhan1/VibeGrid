import { createAcpHarness } from "../../core/acpHarness";
import { resolveStepcodeBinary } from "../../core/child";
import {
  eventsFromAcpUpdate,
  stepcodeLaunchArgs,
  stepcodeModelConfigValue,
  stepcodePermissionRequest,
} from "./stepcodeProtocol";

const harness = createAcpHarness({
  id: "stepcode",
  label: "Step Code",
  authHelp:
    "Run `step login` in Terminal to sign in, or set STEP_API_KEY, then retry.",
  errorHelp: (detail) =>
    /no active step plan/i.test(detail)
      ? "This Step account has no active Step Plan. Start a plan, or run `step login` in Terminal to sign in another way, then retry."
      : /initialize timed out|Step Code exited/i.test(detail)
      ? "ACP needs Step Code 0.3.0 or newer. Run `step update` in Terminal, then retry."
      : null,
  resolveBinary: resolveStepcodeBinary,
  initializeTimeoutMs: 30_000,
  launchArgs: stepcodeLaunchArgs,
  supportsLoad: false,
  supportsSessionModes: false,
  // EXTERNAL(Step Code): `session/new` and `session/resume` reject any non-empty `mcpServers`;
  // Step Code only loads MCP servers from its own configuration.
  supportsSessionMcpServers: false,
  modelConfigValue: stepcodeModelConfigValue,
  // EXTERNAL(Step Code): Thinking levels differ per model and an unlisted level is an error.
  skipUnlistedChoices: true,
  eventsFromAcpUpdate,
  permissionRequestFromToolCall: stepcodePermissionRequest,
  // EXTERNAL(Step Code): Replies arrive as whole messages rather than token by token, so long
  // answers are normally silent for several minutes.
  stallNotifyMs: 10 * 60_000,
});

export const sendStepcodeTurn = harness.sendTurn;
export const steerStepcodeTurn = harness.steerTurn;
export const respondStepcodeApproval = harness.respondApproval;
export const respondStepcodeQuestion = harness.respondQuestion;
export const cancelStepcodeTurn = harness.cancelTurn;
export const stopStepcodeSession = harness.stopSession;
export const forgetStepcodeSession = harness.forgetSession;
export const bindStepcodeSession = harness.bindSession;
