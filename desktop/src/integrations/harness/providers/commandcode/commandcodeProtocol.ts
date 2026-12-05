/** Shared ACP parsing and permission rules; only the catalog identity differs. */
export * from "../kimi/kimiProtocol";
export {
  kimiModeId as commandcodeModeId,
  kimiPromptBlocks as commandcodePromptBlocks,
  kimiSpawnCwd as commandcodeSpawnCwd,
} from "../kimi/kimiProtocol";
export type {
  KimiModeId as CommandcodeModeId,
  KimiPermissionRequest as CommandcodePermissionRequest,
} from "../kimi/kimiProtocol";
import { modelsFromSessionNew as sharedModelsFromSessionNew } from "../kimi/kimiProtocol";

export function modelsFromSessionNew(raw: unknown) {
  return sharedModelsFromSessionNew(raw).map((model) => ({
    ...model,
    id: `commandcode:${model.nativeId}`,
    harness: "commandcode" as const,
  }));
}
