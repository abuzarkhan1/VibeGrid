/**
 * CommandCode's identity over the shared ACP protocol.
 *
 * This used to be a re-export shim over `kimiProtocol`, which coupled the two
 * providers: a Kimi parsing bug was a CommandCode parsing bug, and neither had
 * a test. Both now sit on `core/acpProtocol` independently, so the coupling is
 * gone and a shared fix lands once.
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

export type CommandcodeModeId =
  | "default"
  | "auto-accept"
  | "plan"
  | "auto_edit"
  | "yolo";

export type CommandcodePermissionRequest = AcpPermissionRequest;

export function commandcodePromptBlocks(
  ...args: Parameters<typeof acpPromptBlocks>
): ReturnType<typeof acpPromptBlocks> {
  return acpPromptBlocks(...args);
}

/** Start ACP in the selected project directory. */
export function commandcodeSpawnCwd(binary: string, fallback: string): string {
  return acpSpawnCwd(binary, fallback);
}

/** Use only modes the agent advertises; approvals are also enforced by the client. */
export function commandcodeModeId(
  runtimeMode: RuntimeMode,
  planning = false,
  availableModes: readonly string[] = [],
): CommandcodeModeId {
  return acpModeId(runtimeMode, planning, availableModes) as CommandcodeModeId;
}

export function modelsFromSessionNew(raw: unknown): AgentModel[] {
  return acpModelsFromSessionNew(raw, "commandcode");
}
