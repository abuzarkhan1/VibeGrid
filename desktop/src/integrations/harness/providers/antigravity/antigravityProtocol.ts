/**
 * Antigravity's identity over the shared ACP protocol.
 *
 * Everything the protocol itself defines lives in `core/acpProtocol`; this
 * module only keeps what Antigravity decides: its launch directory for the
 * legacy `.par` server, the advertised mode ids it understands, and its
 * harness prefix for model ids.
 */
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

/**
 * The legacy `.par` server locates sibling resources relative to its own
 * process directory; the installed `agy` CLI runs in the session workspace.
 */
export function antigravitySpawnCwd(binary: string, fallback: string): string {
  if (!binary.toLowerCase().endsWith(".par")) return fallback;
  const separator = Math.max(binary.lastIndexOf("/"), binary.lastIndexOf("\\"));
  return separator >= 0 ? binary.slice(0, separator + 1) : fallback;
}

/**
 * `agy acp` advertises default/accept-edits/plan; the pre-1.5 standalone
 * server used auto_edit/yolo. Prefer the advertised ids and fall back to
 * default, which the client polices through permission replies.
 */
export function antigravityModeId(
  runtimeMode: RuntimeMode,
  planning = false,
  availableModes: readonly string[] = [],
): AntigravityModeId {
  const advertised = (id: string) => availableModes.includes(id);
  if (planning) return advertised("plan") ? "plan" : "default";
  // The legacy .par server advertises `yolo`; the current `agy acp` server
  // does not, so full access falls back to client-side auto-approval.
  if (runtimeMode === "full-access" && advertised("yolo")) return "yolo";
  if (runtimeMode !== "auto-accept-edits") return "default";
  if (advertised("accept-edits")) return "accept-edits";
  if (advertised("auto_edit")) return "auto_edit";
  return acpModeId(runtimeMode, planning, availableModes) as AntigravityModeId;
}

export function modelsFromSessionNew(raw: unknown): AgentModel[] {
  return acpModelsFromSessionNew(raw, "antigravity");
}
