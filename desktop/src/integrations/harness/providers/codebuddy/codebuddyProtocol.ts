import type {
  AgentModel,
  ModelSetting,
} from "../../../../features/sessions/model/models";
import type { RuntimeMode } from "../../../../features/sessions/model/session";
import {
  questionPromptTitle,
  questionsFromUnknown,
  selectedAnswerLabels,
} from "../../../../features/sessions/model/userQuestion";
import type { AcpPermissionQuestion } from "../../core/acpHarness";
import {
  acpModelsFromSessionNew,
  asRecord,
  cap,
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

type Rec = Record<string, unknown>;

const QUESTION_TIMEOUT_MS = 15_000;

export const CODEBUDDY_CLIENT_META = {
  // EXTERNAL(WorkBuddy Code): Without this flag the CLI removes AskUserQuestion from the model's
  // tools, so the agent can never ask a structured question.
  "codebuddy.ai": { question: true },
};

// EXTERNAL(WorkBuddy Code): The CLI's plan tools write the plan to a file under
// `~/.codebuddy/plans`, and leaving plan mode is a permission request whose refusal ends the
// turn. VibeGrid has its own Plan mode, so those tools stay off in every turn.
const PLAN_TOOLS = ["EnterPlanMode", "ExitPlanMode"];

// EXTERNAL(WorkBuddy Code): The CLI's `plan` mode still asks before writing instead of refusing,
// so Plan mode removes the tools that change files, run commands or reach outside services.
// Subagents inherit the same removal.
const PLAN_EXCLUDED_TOOLS = [
  "Write",
  "Edit",
  "MultiEdit",
  "NotebookEdit",
  "Bash",
  "PowerShell",
  "WebFetch",
  "DeferExecuteTool",
];

// EXTERNAL(WorkBuddy Code): `--disallowedTools` silently ignores a single comma-joined value, so
// each tool is its own argument.
export function codebuddyLaunchArgs({
  planning,
}: {
  runtimeMode: RuntimeMode;
  planning: boolean;
}): string[] {
  return [
    "--disallowedTools",
    ...PLAN_TOOLS,
    ...(planning ? PLAN_EXCLUDED_TOOLS : []),
  ];
}

export function codebuddyModeId(): string {
  return "default";
}

// EXTERNAL(WorkBuddy Code): These commands move the conversation to another session id over ACP.
// The old id then rejects every prompt with SESSION_RESET, or two chats share one history.
export function codebuddyPromptRefusal(text: string): string | null {
  const command =
    /^\s*\/(new|clear|fork|branch|background|bg|fork-bg)(?=\s|$)/i.exec(
      text,
    )?.[1];
  return command
    ? `/${command.toLowerCase()} is not available for WorkBuddy Code in VibeGrid. Start a new chat or fork this one from VibeGrid instead.`
    : null;
}

export function modelsFromSessionNew(raw: unknown): AgentModel[] {
  const available = asRecord(asRecord(raw)?.models)?.availableModels;
  const details = new Map<string, Rec>();
  for (const item of Array.isArray(available) ? available : []) {
    const model = asRecord(item) ?? {};
    const id = stringField(model, "modelId");
    if (id) details.set(id, asRecord(model._meta) ?? {});
  }
  return acpModelsFromSessionNew(raw, "codebuddy").map((model) => {
    const meta = details.get(model.nativeId ?? "");
    if (!meta || !model.settings) return model;
    const { settings, ...plain } = model;
    if (meta.supportsReasoning === false) return plain;
    return { ...plain, settings: settings.map((row) => offered(row, meta)) };
  });
}

function offered(setting: ModelSetting, meta: Rec): ModelSetting {
  if (setting.id !== "effort" || !Array.isArray(meta.effortOptions)) {
    return setting;
  }
  const levels = new Set([
    "enabled",
    "disabled",
    ...meta.effortOptions.map((item) => String(asRecord(item)?.value ?? "")),
  ]);
  const options = (setting.options ?? []).filter(({ value }) =>
    levels.has(value),
  );
  return options.length > 1 && options.some(({ value }) => value === setting.value)
    ? { ...setting, options }
    : setting;
}

const meta = (rec: Rec, key: string): unknown =>
  asRecord(rec._meta)?.[`codebuddy.ai/${key}`];

const EDIT_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const SHELL_TOOLS = new Set(["Bash", "PowerShell"]);
const TASK_TOOLS = new Set(["TaskCreate", "TaskUpdate", "TaskList", "TaskGet"]);

type ToolCall = { name: string; input: Rec; deferred: boolean };

// EXTERNAL(WorkBuddy Code): MCP tools are not called by name. They arrive wrapped in one
// `DeferExecuteTool` call whose input is `{ toolName, params }`.
function toolCallOf(tool: Rec): ToolCall {
  const name = String(meta(tool, "toolName") ?? "");
  const input = asRecord(tool.rawInput) ?? {};
  if (name !== "DeferExecuteTool") return { name, input, deferred: false };
  return {
    name: stringField(input, "toolName") ?? name,
    input: asRecord(input.params) ?? {},
    deferred: true,
  };
}

function toolTitle({ name, input }: ToolCall): string | undefined {
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  if (mcp) return `${mcp[1]}: ${mcp[2]}`;
  if (name === "AskUserQuestion") return "Question";
  if (name === "WebSearch") {
    return `Search the web for ${stringField(input, "query") ?? "an answer"}`;
  }
  if (name === "NotebookEdit") return "Edit notebook";
  if (name === "ToolSearch") return "Look up tools";
  return undefined;
}

function readableToolCall(update: Rec): Rec {
  const { _meta, ...rest } = update;
  void _meta;
  const call = toolCallOf(update);
  const title = toolTitle(call) ?? (call.deferred ? call.name : undefined);
  const kind = EDIT_TOOLS.has(call.name)
    ? "edit"
    : SHELL_TOOLS.has(call.name)
      ? "execute"
      : rest.kind;
  // EXTERNAL(WorkBuddy Code): Before a call runs, its text content repeats the call's description, so
  // only diffs are kept; otherwise a silent command would show that text as its output.
  const content = Array.isArray(rest.content) ? rest.content : [];
  return {
    ...rest,
    kind,
    name: call.name,
    content: content.filter((part) => asRecord(part)?.type === "diff"),
    rawInput:
      call.name === "NotebookEdit"
        ? { ...call.input, path: call.input.notebook_path }
        : call.input,
    ...(title ? { title } : {}),
  };
}

function resultText(update: Rec): string {
  const text = asRecord(update.rawOutput)?.text;
  if (typeof text === "string") return text;
  const parts = Array.isArray(update.content) ? update.content : [];
  return parts
    .map((part) => asRecord(asRecord(part)?.content)?.text)
    .filter((part): part is string => typeof part === "string")
    .join("\n");
}

function tidyResult(name: string, text: string): string {
  const plain = text
    .replace(/\n?<system-reminder\b[^>]*>[\s\S]*?<\/system-reminder>/g, "")
    .replace(/\n*\[Agent ID: [^\]\n]+\]\s*$/, "");
  if (!SHELL_TOOLS.has(name)) return plain;
  const shell =
    /^Stdout: ([\s\S]*)\nStderr: ([\s\S]*)\nExit Code: (\S+)\nSignal: (.*)/.exec(
      plain,
    );
  if (!shell) return plain;
  const [, stdout, stderr, code, signal] = shell;
  return [
    stdout,
    stderr,
    /^-?[1-9]\d*$/.test(code) ? `Exit code ${code}` : "",
    signal && signal !== "(none)" ? `Stopped by ${signal}` : "",
  ]
    .map((part) => part.trimEnd())
    .filter((part) => part && part !== "(empty)")
    .join("\n");
}

function toolResult(update: Rec, status: string): HarnessEvent[] {
  const { name } = toolCallOf(update);
  const response = asRecord(meta(update, "rawResponse"));
  if (TASK_TOOLS.has(name)) {
    return Array.isArray(response?.todos)
      ? sharedEventsFromAcpUpdate({
          update: { sessionUpdate: "plan", entries: response.todos },
        })
      : [];
  }
  const callId = stringField(update, "toolCallId");
  if (!callId) return [];
  // EXTERNAL(WorkBuddy Code): A command that exits non-zero is still reported as `completed`; only
  // the raw response carries the exit code.
  const exitCode = response?.exitCode;
  const failed =
    status === "completed" && typeof exitCode === "number" && exitCode !== 0;
  const detail = cap(tidyResult(name, resultText(update)));
  return [
    {
      type: "tool.updated",
      callId,
      status: failed ? "failed" : status,
      ...(detail ? { detail } : {}),
    },
  ];
}

export function eventsFromAcpUpdate(params: unknown): HarnessEvent[] {
  const update = asRecord(asRecord(params)?.update);
  if (!update) return [];
  if (update.sessionUpdate === "tool_call") {
    // EXTERNAL(WorkBuddy Code): Every call is announced twice, first with an empty input while the
    // model is still writing the arguments and again once they are complete.
    if (meta(update, "toolArgumentsComplete") !== true) return [];
    if (TASK_TOOLS.has(toolCallOf(update).name)) return [];
    return sharedEventsFromAcpUpdate({ update: readableToolCall(update) });
  }
  if (update.sessionUpdate === "tool_call_update") {
    // EXTERNAL(WorkBuddy Code): Updates without a status stream fragments of the argument JSON as
    // if they were tool output.
    const status = stringField(update, "status");
    return status ? toolResult(update, status) : [];
  }
  if (update.sessionUpdate === "usage_update") {
    return [...contextUsage(update), ...creditsSpent(update)];
  }
  const { _meta, ...rest } = update;
  void _meta;
  return sharedEventsFromAcpUpdate({ update: rest });
}

// EXTERNAL(WorkBuddy Code): `used` and `size` are 0 whenever they are unknown, including in the
// update after every model request, where the measured tokens are in `_meta.usage` instead.
function contextUsage(update: Rec): HarnessEvent[] {
  const measured = asRecord(asRecord(update._meta)?.usage)?.total_tokens;
  const known = (value: unknown) =>
    typeof value === "number" && value > 0 ? value : undefined;
  const used = known(measured) ?? known(update.used);
  const window = known(update.size);
  if (used === undefined && window === undefined) return [];
  return [
    {
      type: "context",
      ...(used !== undefined ? { used } : {}),
      ...(window !== undefined ? { window } : {}),
    },
  ];
}

// EXTERNAL(WorkBuddy Code): `cost.amount` is the credits of one model request, sent once each and
// with an empty currency. Subagents and media tools report theirs the same way.
function creditsSpent(update: Rec): HarnessEvent[] {
  const amount = asRecord(update.cost)?.amount;
  return typeof amount === "number" && Number.isFinite(amount) && amount > 0
    ? [{ type: "turn.credits", amount }]
    : [];
}

// EXTERNAL(WorkBuddy Code): Permission requests carry only the call id and raw input; the title,
// kind and diff come from the completed `tool_call` sent just before.
export function codebuddyPermissionRequest(
  request: AcpPermissionRequest,
  toolCall: Rec | undefined,
): AcpPermissionRequest {
  if (!toolCall) return request;
  const readable = readableToolCall(toolCall);
  const [event] = sharedEventsFromAcpUpdate({ update: readable });
  if (event?.type !== "tool.updated") return request;
  return {
    ...request,
    title: event.title || request.title,
    kind: event.kind,
    preview: event.preview,
    input: readable.rawInput,
  };
}

// EXTERNAL(WorkBuddy Code): AskUserQuestion arrives as a permission request. The answers go in a
// separate `_codebuddy.ai/resolveInterruption` request keyed by question position; choosing
// "allow" alone leaves the turn waiting for ever, and "reject" ends it.
export function codebuddyQuestion(
  params: unknown,
): AcpPermissionQuestion | undefined {
  const rec = asRecord(params);
  const tool = asRecord(rec?.toolCall);
  if (!tool) return undefined;
  const { name, input } = toolCallOf(tool);
  if (name !== "AskUserQuestion") return undefined;
  const raw = Array.isArray(input.questions) ? input.questions : [];
  const questions = raw.flatMap((item, index) =>
    questionsFromUnknown([item]).map((question) => ({
      ...question,
      id: `q_${index}`,
    })),
  );
  const toolCallId = stringField(tool, "toolCallId");
  return {
    title: questionPromptTitle(questions),
    questions,
    ...(toolCallId ? { callId: toolCallId } : {}),
    answer: async (reply, acp) => {
      const answers: Record<string, string | string[]> = {};
      if (reply.kind === "answered") {
        for (const question of questions) {
          const labels = selectedAnswerLabels(question, reply);
          if (labels.length === 0) continue;
          answers[question.id] = question.multiSelect ? labels : labels[0];
        }
      }
      const answered = Object.keys(answers).length > 0;
      await acp.request(
        "_codebuddy.ai/resolveInterruption",
        {
          sessionId: rec?.sessionId,
          toolCallId,
          decision: answered ? "allow" : "deny",
          ...(answered ? { answers } : {}),
        },
        QUESTION_TIMEOUT_MS,
      );
      return { outcome: { outcome: "cancelled" } };
    },
  };
}
