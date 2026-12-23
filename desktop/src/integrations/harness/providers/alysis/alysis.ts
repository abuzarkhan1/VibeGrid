import { createAcpHarness } from "../../core/acpHarness";
import { resolveAlysisBinary } from "../../core/child";
import {
  ALYSIS_CLIENT_CAPABILITIES_META,
  alysisModeId,
  isAlysisBroadWorkspaceError,
} from "./alysisProtocol";

// EXTERNAL(Alysis Code): `session/new` refuses broad workspaces such as `~` or large plain
// directories like `/tmp`, so sessions need to be opened inside a project folder.
const BROAD_WORKSPACE_HELP =
  "Alysis Code needs a project folder, not the home directory or a large plain folder. Open a project folder and start the session there.";

const harness = createAcpHarness({
  id: "alysis",
  label: "Alysis Code",
  authHelp:
    "Run `alysis login` in a terminal to sign in to Alysis Code, or run `alysis setup` to connect an API key or local model.",
  errorHelp: (detail) =>
    isAlysisBroadWorkspaceError(detail) ? BROAD_WORKSPACE_HELP : null,
  resolveBinary: resolveAlysisBinary,
  modeId: alysisModeId,
  planModeId: "read_only",
  supportsResume: false,
  initializeTimeoutMs: 20_000,
  additionalFolderArgs: "before",
  clientCapabilitiesMeta: ALYSIS_CLIENT_CAPABILITIES_META,
});

export const sendAlysisTurn = harness.sendTurn;
export const steerAlysisTurn = harness.steerTurn;
export const respondAlysisApproval = harness.respondApproval;
export const respondAlysisQuestion = harness.respondQuestion;
export const cancelAlysisTurn = harness.cancelTurn;
export const stopAlysisSession = harness.stopSession;
export const forgetAlysisSession = harness.forgetSession;
export const bindAlysisSession = harness.bindSession;
