/**
 * MiniMax Code's identity over the shared ACP protocol.
 *
 * `mcode acp` is a standard ACP server, so the provider supplies only its
 * name and mode policy; parsing, permission handling, and lifecycle live in
 * `core/acpProtocol` and `core/acpHarness`.
 */
import type { AgentModel } from "../../../../features/sessions/model/models";
import type { RuntimeMode } from "../../../../features/sessions/model/session";
import {
  acpModeId,
  acpModelsFromSessionNew,
  acpPromptBlocks,
  acpSpawnCwd,
  type AcpPermissionRequest,
  type SessionConfigOption,
} from "../../core/acpProtocol";

export type { SessionConfigOption };

export {
  asRecord,
  autoPermissionOption,
  availableModesFromSessionSetup,
  eventsFromAcpUpdate,
  extractModelConfigId,
  permissionOptionId,
  permissionRequestFromAcp,
  readConfigOptions,
  resolveSettingConfigId,
  sessionIdFromResult,
  stringField,
} from "../../core/acpProtocol";

export type MinimaxModeId = "default" | "plan";

export type MinimaxPermissionRequest = AcpPermissionRequest;

export function minimaxPromptBlocks(
  ...args: Parameters<typeof acpPromptBlocks>
): ReturnType<typeof acpPromptBlocks> {
  return acpPromptBlocks(...args);
}

/** Start ACP in the selected project directory. */
export function minimaxSpawnCwd(binary: string, fallback: string): string {
  return acpSpawnCwd(binary, fallback);
}

/** Use only modes the agent advertises; approvals are also enforced by the client. */
export function minimaxModeId(
  runtimeMode: RuntimeMode,
  planning = false,
  availableModes: readonly string[] = [],
): MinimaxModeId {
  return acpModeId(runtimeMode, planning, availableModes) as MinimaxModeId;
}

export function modelsFromSessionNew(raw: unknown): AgentModel[] {
  return acpModelsFromSessionNew(raw, "minimax");
}
