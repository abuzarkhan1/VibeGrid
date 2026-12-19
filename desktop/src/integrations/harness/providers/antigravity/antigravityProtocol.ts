import type { PromptContentBlock } from "../../../../features/sessions/model/attachments";
import type { AgentModel } from "../../../../features/sessions/model/models";
import type { Attachment, RuntimeMode } from "../../../../features/sessions/model/session";
import {
  acpModelsFromSessionNew,
  acpPromptBlocks,
  acpModeId,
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

export type AntigravityModeId =
  | "default"
  | "accept-edits"
  | "plan"
  | "auto_edit"
  | "yolo";

export type AntigravityPermissionRequest = AcpPermissionRequest;

export function antigravityPromptBlocks(
  text: string,
  attachments: Attachment[] = [],
): PromptContentBlock[] {
  return acpPromptBlocks(text, attachments);
}

// EXTERNAL(Antigravity CLI): The legacy .par server resolves sibling resources relative to its
// process working directory rather than the session workspace, unlike the installed agy CLI.
export function antigravitySpawnCwd(binary: string, fallback: string): string {
  if (!binary.toLowerCase().endsWith(".par")) return fallback;
  const separator = Math.max(binary.lastIndexOf("/"), binary.lastIndexOf("\\"));
  return separator >= 0 ? binary.slice(0, separator + 1) : fallback;
}

// EXTERNAL(Antigravity CLI): agy acp advertises default/accept-edits/plan mode IDs, whereas the
// pre-1.5 standalone server used auto_edit/yolo.
export function antigravityModeId(
  runtimeMode: RuntimeMode,
  planning = false,
  availableModes: readonly string[] = [],
): AntigravityModeId {
  const advertised = (id: string) => availableModes.includes(id);
  if (planning) return advertised("plan") ? "plan" : "default";
  // EXTERNAL(Antigravity CLI): Unlike the legacy .par server, agy acp does not advertise a yolo
  // mode, so full-access mode must fall back to default with client-side auto-approval.
  if (runtimeMode === "full-access" && advertised("yolo")) return "yolo";
  if (runtimeMode !== "auto-accept-edits") return "default";
  if (advertised("accept-edits")) return "accept-edits";
  if (advertised("auto_edit")) return "auto_edit";
  return acpModeId(runtimeMode, planning, availableModes) as AntigravityModeId;
}

export function modelsFromSessionNew(raw: unknown): AgentModel[] {
  return acpModelsFromSessionNew(raw, "antigravity");
}
