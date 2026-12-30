import type { AgentModel } from "../../../../features/sessions/model/models";
import type { RuntimeMode } from "../../../../features/sessions/model/session";
import {
  acpModelsFromSessionNew,
  asRecord,
  eventsFromAcpUpdate as sharedEventsFromAcpUpdate,
  stringField,
  type AcpPermissionRequest,
} from "../../core/acpProtocol";
import type { HarnessEvent } from "../../core/types";

export {
  autoPermissionOption,
  permissionOptionId,
  permissionRequestFromAcp,
  sessionIdFromResult,
} from "../../core/acpProtocol";

export const STEPCODE_ACP_ARGS = ["--mode", "acp"] as const;

// EXTERNAL(Step Code): `--plan` only applies to an interactive startup and is ignored by
// `--mode acp`, so Plan mode removes every tool that can change files or run commands.
const PLAN_EXCLUDED_TOOLS = [
  "write_file",
  "edit_file",
  "apply_patch",
  "run_command",
  "write",
  "edit",
  "bash",
  "powershell",
  "subagent",
  "agent_send",
  "workflow",
  "cron_create",
  "cron_delete",
  "bash_kill",
  "create_goal",
  "update_goal",
];

// EXTERNAL(Step Code): `step --mode acp` has no `session/set_mode`; the approval policy is
// fixed at launch by `--approval-mode`, whose default (`auto`) runs routine tools unprompted.
export function stepcodeLaunchArgs({
  runtimeMode,
  planning,
}: {
  runtimeMode: RuntimeMode;
  planning: boolean;
}): string[] {
  const auto =
    !planning && (runtimeMode === "auto" || runtimeMode === "full-access");
  return [
    "--approval-mode",
    auto ? "auto" : "confirm",
    ...(planning ? ["--exclude-tools", PLAN_EXCLUDED_TOOLS.join(",")] : []),
  ];
}

// EXTERNAL(Step Code): Model options carry the opaque value `["provider","model"]`, and the
// same model id can be offered by more than one provider.
function modelIdFromConfigValue(value: string): string {
  try {
    const parsed: unknown = JSON.parse(value);
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      parsed.every((part) => typeof part === "string" && part)
    ) {
      return parsed.join("/");
    }
  } catch {
  }
  return value;
}

export function stepcodeModelConfigValue(
  model: string,
  choices: readonly string[],
): string | null {
  return (
    choices.find((choice) => modelIdFromConfigValue(choice) === model) ?? null
  );
}

export function modelsFromSessionNew(raw: unknown): AgentModel[] {
  return acpModelsFromSessionNew(raw, "stepcode").map((model) => {
    const nativeId = modelIdFromConfigValue(model.nativeId ?? "");
    return { ...model, id: `stepcode:${nativeId}`, nativeId };
  });
}

function toolName(tool: Record<string, unknown>): string {
  return stringField(tool, "name") ?? stringField(tool, "title") ?? "";
}

function patchedPath(patch: unknown): string | undefined {
  if (typeof patch !== "string") return undefined;
  return /^\*\*\* (?:Add|Update|Delete) File: (.+)$/m.exec(patch)?.[1]?.trim();
}

function readableToolCall(
  update: Record<string, unknown>,
): Record<string, unknown> {
  const input = asRecord(update.rawInput) ?? {};
  switch (toolName(update)) {
    case "write_file":
      return { ...update, name: "Write", title: "Write" };
    case "edit_file":
      return {
        ...update,
        name: "Edit",
        title: "Edit",
        rawInput: {
          path: input.path,
          old_string: input.search,
          new_string: input.replace,
        },
      };
    case "apply_patch":
      return {
        ...update,
        name: "Edit",
        title: "Edit",
        rawInput: { path: patchedPath(input.input) },
      };
    default:
      return update;
  }
}

export function eventsFromAcpUpdate(params: unknown): HarnessEvent[] {
  const rec = asRecord(params);
  const update = asRecord(rec?.update);
  if (update?.sessionUpdate !== "tool_call") {
    return sharedEventsFromAcpUpdate(params);
  }
  return sharedEventsFromAcpUpdate({
    ...rec,
    update: readableToolCall(update),
  });
}

// EXTERNAL(Step Code): Permission requests carry only a tool-call id and a title such as
// `Approve run_command [1a2b3c4d]`; the kind and input come from the preceding `tool_call`.
// `write_file` and `edit_file` also accept `then_run`, a shell command run after the edit.
export function stepcodePermissionRequest(
  request: AcpPermissionRequest,
  toolCall: Record<string, unknown> | undefined,
): AcpPermissionRequest {
  if (!toolCall) return request;
  const [event] = eventsFromAcpUpdate({
    update: { ...toolCall, sessionUpdate: "tool_call" },
  });
  if (event?.type !== "tool.updated") return request;
  const dangerous = request.title.startsWith("Dangerous ");
  const action = event.title || toolName(toolCall) || request.title;
  const path = event.preview?.kind === "write" ? event.preview.path : undefined;
  const label = path && !action.includes(path) ? `${action} ${path}` : action;
  const input = asRecord(toolCall.rawInput) ?? {};
  const thenRun =
    typeof input.then_run === "string" ? input.then_run.trim() : "";
  const title = thenRun ? `${label}, then run: ${thenRun}` : label;
  return {
    ...request,
    title: dangerous ? `Dangerous: ${title}` : title,
    kind: thenRun ? "execute" : event.kind,
    preview: event.preview,
    input: thenRun ? { command: thenRun } : input,
  };
}
