/**
 * Kimi's identity over the shared ACP protocol.
 *
 * Everything the protocol itself defines lives in `core/acpProtocol`; this
 * module only names it for Kimi, so a fix to ACP parsing lands once for every
 * ACP provider instead of once per provider folder.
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

export type KimiModeId =
  | "default"
  | "auto-accept"
  | "plan"
  | "auto_edit"
  | "yolo";

export type KimiPermissionRequest = AcpPermissionRequest;

export function kimiPromptBlocks(
  ...args: Parameters<typeof acpPromptBlocks>
): ReturnType<typeof acpPromptBlocks> {
  return acpPromptBlocks(...args);
}

/** Start ACP in the selected project directory. */
export function kimiSpawnCwd(binary: string, fallback: string): string {
  return acpSpawnCwd(binary, fallback);
}

/** Use only modes the agent advertises; approvals are also enforced by the client. */
export function kimiModeId(
  runtimeMode: RuntimeMode,
  planning = false,
  availableModes: readonly string[] = [],
): KimiModeId {
  return acpModeId(runtimeMode, planning, availableModes) as KimiModeId;
}

export function modelsFromSessionNew(raw: unknown): AgentModel[] {
  return acpModelsFromSessionNew(raw, "kimi");
}
