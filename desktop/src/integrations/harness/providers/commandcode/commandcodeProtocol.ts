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

export function commandcodeSpawnCwd(binary: string, fallback: string): string {
  return acpSpawnCwd(binary, fallback);
}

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
