import type {
  Attachment,
  RuntimeMode,
  TaskListItem,
  ToolPreview,
  TurnIntent,
  TurnMetrics,
} from "../../../../features/sessions/model/session";
import {
  attachmentPath,
  attachmentPathText,
  isVisionImage,
  normalizeImageMime,
  promptText,
} from "../../../../features/sessions/model/attachments";
import { displayPath } from "../../../../shared/lib/paths";
import { normalizeTaskListStatus } from "../../../../features/sessions/model/taskList";
import {
  composeToolTitle,
  extractToolPreview,
  formatAgentType,
} from "../../core/preview";
import { formatShellIntent, inferShellIntent } from "../../core/shellIntent";
import { streamTextDelta } from "../../core/streamText";
import { isCodexUserMcpOAuthNotice } from "../../core/authSupport";
import type { HarnessEvent } from "../../core/types";

export type CodexThreadConfig = {
  approvalPolicy: "untrusted" | "on-request" | "never";
  sandbox: "read-only" | "workspace-write" | "danger-full-access";
  approvalsReviewer: "user" | "auto_review";
  sandboxPolicy:
    | { type: "readOnly"; networkAccess?: boolean }
    | {
        type: "workspaceWrite";
        networkAccess?: boolean;
        writableRoots?: readonly string[];
      }
    | { type: "dangerFullAccess" };
};

// EXTERNAL(Codex CLI): Codex readOnly and workspaceWrite sandbox policies default networkAccess
// to false, which blocks loopback sockets unless explicitly enabled.
function withNetwork(
  config: CodexThreadConfig,
  controlsAgents?: boolean,
): CodexThreadConfig {
  if (!controlsAgents || config.sandboxPolicy.type === "dangerFullAccess")
    return config;
  return {
    ...config,
    sandboxPolicy: { ...config.sandboxPolicy, networkAccess: true },
  };
}

function withWritableRoots(
  config: CodexThreadConfig,
  folders: readonly string[] | undefined,
): CodexThreadConfig {
  if (config.sandboxPolicy.type !== "workspaceWrite" || !folders?.length) {
    return config;
  }
  return {
    ...config,
    sandboxPolicy: { ...config.sandboxPolicy, writableRoots: [...folders] },
  };
}

export function runtimeModeToCodexConfig(
  mode: RuntimeMode,
  controlsAgents?: boolean,
): CodexThreadConfig {
  return withNetwork(baseCodexConfig(mode), controlsAgents);
}

function baseCodexConfig(mode: RuntimeMode): CodexThreadConfig {
  switch (mode) {
    case "supervised":
      return {
        approvalPolicy: "untrusted",
        sandbox: "read-only",
        approvalsReviewer: "user",
        sandboxPolicy: { type: "readOnly" },
      };
    case "auto-accept-edits":
      return {
        approvalPolicy: "on-request",
        sandbox: "workspace-write",
        approvalsReviewer: "user",
        sandboxPolicy: { type: "workspaceWrite" },
      };
    case "auto":
      return {
        approvalPolicy: "on-request",
        sandbox: "workspace-write",
        approvalsReviewer: "auto_review",
        sandboxPolicy: { type: "workspaceWrite" },
      };
    case "full-access":
      return {
        // EXTERNAL(Codex CLI): Codex approvalPolicy "never" rejects explicit escalations on the
        // server before the client's approval handler receives them, requiring "on-request".
        approvalPolicy: "on-request",
        sandbox: "danger-full-access",
        approvalsReviewer: "user",
        sandboxPolicy: { type: "dangerFullAccess" },
      };
  }
}

export function buildThreadStartParams(input: {
  cwd: string;
  runtimeMode: RuntimeMode;
  controlsAgents?: boolean;
  model?: string;
  serviceTier?: string;
  // EXTERNAL(Codex CLI): Codex retains a thread's previous serviceTier across turns and resumes
  // unless serviceTier: "default" is sent explicitly to reset it.
  resetServiceTier?: boolean;
  additionalFolders?: readonly string[];
}): Record<string, unknown> {
  const config = withWritableRoots(
    runtimeModeToCodexConfig(input.runtimeMode, input.controlsAgents),
    input.additionalFolders,
  );
  return {
    cwd: input.cwd,
    approvalPolicy: config.approvalPolicy,
    sandbox: config.sandbox,
    sandboxPolicy: config.sandboxPolicy,
    approvalsReviewer: config.approvalsReviewer,
    ...(input.model ? { model: input.model } : {}),
    ...(input.serviceTier &&
    (input.serviceTier !== "default" || input.resetServiceTier)
      ? { serviceTier: input.serviceTier }
      : {}),
  };
}

export function buildTurnSteerParams(input: {
  threadId: string;
  expectedTurnId: string;
  prompt?: string;
  attachments?: Attachment[];
}): Record<string, unknown> {
  return {
    threadId: input.threadId,
    expectedTurnId: input.expectedTurnId,
    input: codexInput(input.prompt, input.attachments),
  };
}

export function buildTurnStartParams(input: {
  threadId: string;
  runtimeMode: RuntimeMode;
  controlsAgents?: boolean;
  prompt?: string;
  attachments?: Attachment[];
  model?: string;
  effort?: string;
  serviceTier?: string;
  resetServiceTier?: boolean;
  intent?: TurnIntent;
  additionalFolders?: readonly string[];
}): Record<string, unknown> {
  const runtimeConfig = runtimeModeToCodexConfig(
    input.runtimeMode,
    input.controlsAgents,
  );
  const config: CodexThreadConfig = withWritableRoots(
    input.intent === "plan"
      ? withNetwork(
          {
            approvalPolicy: "never",
            sandbox: "read-only",
            approvalsReviewer: runtimeConfig.approvalsReviewer,
            sandboxPolicy: { type: "readOnly" },
          },
          input.controlsAgents,
        )
      : runtimeConfig,
    input.additionalFolders,
  );
  // EXTERNAL(Codex CLI): In Codex collaborationMode, settings.model is a required non-null
  // string (null and omitted both fail validation), so the override must be skipped when
  // unknown.
  const model = input.model?.trim() ?? "";
  const collaborationMode = model
    ? {
        mode: input.intent === "plan" ? "plan" : "default",
        settings: {
          model,
          reasoning_effort: input.effort ?? null,
          developer_instructions: null,
        },
      }
    : undefined;
  return {
    threadId: input.threadId,
    input: codexInput(input.prompt, input.attachments),
    approvalPolicy: config.approvalPolicy,
    approvalsReviewer: config.approvalsReviewer,
    sandboxPolicy: config.sandboxPolicy,
    ...(collaborationMode ? { collaborationMode } : {}),
    ...(model ? { model } : {}),
    ...(input.effort ? { effort: input.effort } : {}),
    ...(input.serviceTier &&
    (input.serviceTier !== "default" || input.resetServiceTier)
      ? { serviceTier: input.serviceTier }
      : {}),
  };
}

// EXTERNAL(Codex CLI): Codex app-server provides structured image inputs, whereas document
// attachments must be passed as paths in text.
function codexInput(
  prompt: string | undefined,
  attachments: Attachment[] = [],
): Array<Record<string, unknown>> {
  const input: Array<Record<string, unknown>> = [];
  const body = promptText(prompt ?? "", attachments);
  if (body) input.push({ type: "text", text: body });
  for (const file of attachments) {
    if (isVisionImage(file.mimeType)) {
      input.push(
        file.data
          ? {
              type: "image",
              url: `data:${normalizeImageMime(file.mimeType)};base64,${file.data}`,
            }
          : { type: "localImage", path: attachmentPath(file) },
      );
    } else {
      input.push({ type: "text", text: attachmentPathText(file) });
    }
  }
  return input;
}

export function isRecoverableThreadResumeError(error: unknown): boolean {
  const message = (
    error instanceof Error ? error.message : String(error)
  ).toLowerCase();
  if (!message.includes("thread")) return false;
  return [
    "not found",
    "unknown thread",
    "no such thread",
    "does not exist",
    "missing thread",
    "thread id",
  ].some((snippet) => message.includes(snippet));
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

export function stringField(
  rec: Record<string, unknown> | null | undefined,
  key: string,
): string | undefined {
  if (!rec) return undefined;
  const value = rec[key];
  return typeof value === "string" && value.trim() ? value : undefined;
}

// EXTERNAL(Codex CLI): Live Codex app-server items record parsed commands under commandActions,
// while items replayed from older rollout files on disk use parsed_cmd or parsedCmd.
const PARSED_COMMAND_KEYS = ["commandActions", "parsed_cmd", "parsedCmd"] as const;

// EXTERNAL(Codex CLI): Codex parsed command action text uses the field name command in the live
// protocol and cmd in older rollout files.
const PARSED_COMMAND_FIELDS = ["command", "cmd"] as const;

// EXTERNAL(Codex CLI): Codex commandExecution items normally send command as a plain string,
// but shell launchers can arrive as an argv array.
export function codexCommandText(
  item: Record<string, unknown> | null | undefined,
): string | undefined {
  if (!item) return undefined;
  const command = item.command;
  if (typeof command === "string" && command.trim()) return command.trim();
  if (Array.isArray(command)) {
    const parts = command.filter(
      (part): part is string => typeof part === "string" && !!part.trim(),
    );
    const launcher = parts[0]
      ?.replace(/^(['"])(.*)\1$/, "$2")
      .replace(/\\/g, "/")
      .split("/")
      .pop()
      ?.toLowerCase();
    const posixShell = ["sh", "bash", "zsh", "dash", "ksh"].includes(
      launcher ?? "",
    );
    const powerShell = ["pwsh", "pwsh.exe", "powershell", "powershell.exe"].includes(
      launcher ?? "",
    );
    const cmd = launcher === "cmd" || launcher === "cmd.exe";
    let flag = -1;
    for (let index = 1; index < parts.length - 1; index += 1) {
      const part = parts[index];
      if (powerShell && /^-(?:file|f)$/i.test(part)) break;
      if (
        (posixShell &&
          (part.toLowerCase() === "--command" ||
            /^-[A-Za-z]*c[A-Za-z]*$/.test(part))) ||
        (powerShell && /^-(?:command|c)$/i.test(part)) ||
        (cmd && /^\/c$/i.test(part))
      ) {
        flag = index;
        break;
      }
    }
    if (flag > 0 && parts.length > flag + 1) return parts[flag + 1].trim();
    if (parts.length) return parts.join(" ").trim();
  }
  for (const key of PARSED_COMMAND_KEYS) {
    const actions = item[key];
    if (!Array.isArray(actions)) continue;
    for (const raw of actions) {
      const action = asRecord(raw);
      for (const field of PARSED_COMMAND_FIELDS) {
        const found = stringField(action, field);
        if (found) return found;
      }
    }
  }
  return undefined;
}

function numberField(
  rec: Record<string, unknown> | null | undefined,
  key: string,
): number {
  const value = rec?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export type CodexApprovalKind = "command" | "file-change" | "permissions";

export type CodexApprovalDecisionWire =
  "accept" | "acceptForSession" | "decline" | "cancel";

export function toCodexApprovalDecision(
  decision: "allow" | "deny",
  kind: CodexApprovalKind,
): CodexApprovalDecisionWire {
  if (decision === "deny") return "decline";
  void kind;
  return "accept";
}

export type MappedCodexNotification = {
  events: HarnessEvent[];
  diagnostic?: string;
  turnCompleted?: {
    status: "completed" | "failed" | "interrupted" | "cancelled";
    error?: string;
  };
  activeTurnId?: string | null;
  usageLimited?: boolean;
  rateLimits?: Record<string, unknown>;
};

export function mapCodexNotification(
  method: string,
  params: unknown,
): MappedCodexNotification {
  const rec = asRecord(params);
  if (!rec) return { events: [] };

  if (method === "item/agentMessage/delta") {
    const delta = streamTextDelta(rec.delta);
    if (!delta) return { events: [] };
    return { events: [{ type: "message.delta", text: delta }] };
  }

  if (method === "item/reasoning/summaryTextDelta") {
    const delta = streamTextDelta(rec.delta);
    if (!delta) return { events: [] };
    return { events: [{ type: "reasoning.delta", text: delta }] };
  }

  if (method === "item/reasoning/textDelta") {
    const delta = streamTextDelta(rec.delta);
    if (!delta) return { events: [] };
    return { events: [{ type: "reasoning.delta", text: delta }] };
  }

  if (method === "item/plan/delta") {
    const delta = streamTextDelta(rec.delta);
    if (!delta) return { events: [] };
    return {
      events: [
        {
          type: "plan",
          text: delta,
          key: stringField(rec, "itemId"),
          append: true,
          streaming: true,
        },
      ],
    };
  }

  if (method === "turn/plan/updated") {
    const plan = rec.plan;
    if (!Array.isArray(plan)) return { events: [] };
    const items = plan.flatMap((step): TaskListItem[] => {
      const row = asRecord(step);
      const body = stringField(row, "step") ?? "";
      if (!body) return [];
      return [
        {
          text: body,
          status: normalizeTaskListStatus(stringField(row, "status")),
        },
      ];
    });
    const key = stringField(rec, "turnId");
    const explanation = stringField(rec, "explanation");
    return {
      events: [
        {
          type: "tasks.updated",
          items,
          ...(key ? { key } : {}),
          ...(explanation ? { explanation } : {}),
        },
      ],
    };
  }

  if (method === "item/started" || method === "item/completed") {
    return mapItemLifecycle(method, rec);
  }

  if (method === "item/commandExecution/outputDelta") {
    const itemId = stringField(rec, "itemId") ?? "";
    const delta = streamTextDelta(rec.delta);
    if (!itemId || !delta) return { events: [] };
    return {
      events: [
        {
          type: "tool.updated",
          callId: itemId,
          kind: "execute",
          detail: delta,
          status: "in_progress",
        },
      ],
    };
  }

  if (method === "item/fileChange/patchUpdated") {
    return mapFileChangePatch(rec);
  }

  if (method === "thread/tokenUsage/updated") {
    return mapTokenUsage(rec);
  }

  if (method === "turn/started") {
    const turn = asRecord(rec.turn);
    const turnId = stringField(turn, "id");
    return {
      events: [],
      ...(turnId ? { activeTurnId: turnId } : {}),
    };
  }

  if (method === "turn/completed" || method === "turn/aborted") {
    return mapTurnTerminal(method, rec);
  }

  if (method === "error") {
    const errorObj = asRecord(rec.error);
    const message =
      stringField(errorObj, "message") ??
      stringField(rec, "message") ??
      "Codex error";
    const willRetry = rec.willRetry === true;
    if (willRetry) {
      return { events: [], diagnostic: message };
    }
    return {
      events: [{ type: "session.error", message }],
      ...(isUsageLimitError(errorObj) ? { usageLimited: true } : {}),
    };
  }

  if (method === "account/rateLimits/updated") {
    const rateLimits = asRecord(rec.rateLimits);
    return { events: [], ...(rateLimits ? { rateLimits } : {}) };
  }

  if (method === "configWarning" || method === "warning") {
    const message =
      stringField(rec, "summary") ??
      stringField(rec, "message") ??
      stringField(rec, "details");
    if (!message) return { events: [] };
    // EXTERNAL(Codex CLI): Codex runtime warnings carry no structured code, so known benign
    // transport-fallback and OAuth startup notices must be matched by text.
    if (method === "warning" && isCodexUserMcpOAuthNotice(message)) {
      return { events: [], diagnostic: message };
    }
    if (
      method === "warning" &&
      /^Falling back from WebSockets to HTTPS transport(?:[.:]|$)/.test(
        message.trimStart(),
      )
    ) {
      return { events: [], diagnostic: message };
    }
    return { events: [{ type: "status", text: message }] };
  }

  return { events: [] };
}

const SILENT_ITEM_TYPES = new Set([
  "userMessage",
  "contextCompaction",
  "enteredReviewMode",
]);

// EXTERNAL(Codex CLI): In Codex thread/tokenUsage/updated, last represents the most recent
// request's context window while total is cumulative spend across compactions.
function mapTokenUsage(rec: Record<string, unknown>): MappedCodexNotification {
  const usage = asRecord(rec.tokenUsage);
  const last = asRecord(usage?.last);
  if (!last) return { events: [] };
  const used = numberField(last, "totalTokens");
  const window = numberField(usage, "modelContextWindow");
  if (!used && !window) return { events: [] };
  return {
    events: [
      {
        type: "context",
        ...(used > 0 ? { used } : {}),
        ...(window > 0 ? { window } : {}),
      },
    ],
  };
}

export type CodexTurnUsage = {
  threadTotal?: number;
  turn: Record<string, number>;
};

const CODEX_USAGE_KEYS = [
  "inputTokens",
  "cachedInputTokens",
  "cacheWriteInputTokens",
  "outputTokens",
] as const;

// EXTERNAL(Codex CLI): Codex re-sends unchanged thread/tokenUsage/updated readings after
// compaction or usage limits without a new request, so last must only be summed when total
// increases.
export function addCodexTurnUsage(
  spent: CodexTurnUsage,
  params: unknown,
): TurnMetrics | null {
  const usage = asRecord(asRecord(params)?.tokenUsage);
  const last = asRecord(usage?.last);
  if (!last) return null;
  const threadTotal = numberField(asRecord(usage?.total), "totalTokens");
  if (threadTotal > 0 && threadTotal === spent.threadTotal) return null;
  spent.threadTotal = threadTotal;
  for (const key of CODEX_USAGE_KEYS) {
    if (key in last) {
      spent.turn[key] = (spent.turn[key] ?? 0) + numberField(last, key);
    }
  }
  const inputTokens = numberField(spent.turn, "inputTokens");
  const cacheReadTokens = numberField(spent.turn, "cachedInputTokens");
  const cacheWriteTokens = numberField(spent.turn, "cacheWriteInputTokens");
  const outputTokens = numberField(spent.turn, "outputTokens");
  const cacheReported =
    "cachedInputTokens" in spent.turn || "cacheWriteInputTokens" in spent.turn;
  const metrics: TurnMetrics = {
    ...(inputTokens ? { inputTokens } : {}),
    ...(outputTokens ? { outputTokens } : {}),
    ...(cacheReadTokens ? { cacheReadTokens } : {}),
    ...(cacheWriteTokens ? { cacheWriteTokens } : {}),
    ...(cacheReported && inputTokens > 0
      ? {
          cacheHitPercent:
            (cacheReadTokens / (inputTokens + cacheWriteTokens)) * 100,
        }
      : {}),
  };
  return Object.keys(metrics).length > 0 ? metrics : null;
}

function mapTurnTerminal(
  method: string,
  rec: Record<string, unknown>,
): MappedCodexNotification {
  const turn = asRecord(rec.turn);
  const statusRaw =
    stringField(turn, "status") ??
    (method === "turn/aborted" ? "interrupted" : "completed");
  const errorObj = asRecord(turn?.error);
  const error = stringField(errorObj, "message");
  const status =
    statusRaw === "failed"
      ? "failed"
      : statusRaw === "interrupted" || statusRaw === "cancelled"
        ? statusRaw === "cancelled"
          ? "cancelled"
          : "interrupted"
        : "completed";
  const events: HarnessEvent[] = [
    { type: "message.completed" },
    { type: "reasoning.completed" },
  ];
  if (status === "failed" && error) {
    events.push({ type: "session.error", message: error });
  } else if (status === "failed") {
    events.push({ type: "session.error", message: "Codex turn failed." });
  }
  return {
    events,
    turnCompleted: { status, ...(error ? { error } : {}) },
    activeTurnId: null,
    ...(status === "failed" && isUsageLimitError(errorObj)
      ? { usageLimited: true }
      : {}),
  };
}

function isUsageLimitError(error: Record<string, unknown> | null): boolean {
  return error?.codexErrorInfo === "usageLimitExceeded";
}

function mapItemLifecycle(
  method: string,
  rec: Record<string, unknown>,
): MappedCodexNotification {
  const item = asRecord(rec.item);
  if (!item) return { events: [] };
  const callId = stringField(item, "id") ?? "";
  if (!callId) return { events: [] };
  const itemType = stringField(item, "type") ?? "";
  const completed = method === "item/completed";

  if (SILENT_ITEM_TYPES.has(itemType)) {
    return { events: [] };
  }

  if (itemType === "exitedReviewMode" && completed) {
    const review = stringField(item, "review");
    if (review) {
      return {
        events: [
          { type: "message.delta", text: review },
          { type: "message.completed" },
        ],
      };
    }
    return { events: [] };
  }

  if (itemType === "agentMessage") {
    // EXTERNAL(Codex CLI): Completed Codex agentMessage items may carry full non-streaming text
    // and do not indicate turn completion.
    if (completed) {
      const text = streamTextDelta(item.text);
      const events: HarnessEvent[] = [];
      if (text) {
        events.push(
          { type: "message.delta", text },
          { type: "message.completed" },
        );
      }
      return { events };
    }
    return { events: [] };
  }

  if (itemType === "imageGeneration") {
    if (!completed) return { events: [] };
    const result = stringField(item, "result")?.trim();
    if (!result) return { events: [] };
    const prompt = stringField(item, "revisedPrompt")?.trim();
    return {
      events: [
        {
          type: "image.generated",
          itemId: callId,
          data: result,
          name: "generated-image",
          ...(prompt ? { alt: prompt } : {}),
        },
      ],
    };
  }

  if (itemType === "reasoning") {
    if (completed) {
      const summary = item.summary;
      if (Array.isArray(summary)) {
        const text = summary
          .map((part) => {
            if (typeof part === "string") return part;
            const row = asRecord(part);
            return stringField(row, "text") ?? "";
          })
          .filter(Boolean)
          .join("\n");
        if (text) {
          return {
            events: [
              { type: "reasoning.delta", text },
              { type: "reasoning.completed" },
            ],
          };
        }
      }
      return { events: [{ type: "reasoning.completed" }] };
    }
    return { events: [] };
  }

  if (itemType === "plan") {
    const text = stringField(item, "text");
    if (text) {
      return {
        events: [
          {
            type: "plan",
            text,
            key: stringField(item, "id"),
            streaming: false,
          },
        ],
      };
    }
    return { events: [] };
  }

  const mapped = mapToolItem(item, itemType, completed);
  return mapped ? { events: [mapped] } : { events: [] };
}

function mapToolItem(
  item: Record<string, unknown>,
  itemType: string,
  completed: boolean,
): HarnessEvent | null {
  const callId = stringField(item, "id") ?? "";
  if (!callId) return null;

  if (itemType === "commandExecution") {
    const command = codexCommandText(item) ?? "Shell";
    const status = mapItemStatus(stringField(item, "status"), completed);
    const output =
      stringField(item, "aggregatedOutput") ?? stringField(item, "output");
    const presentation = codexCommandPresentation(item, command);
    const eventType = completed ? "tool.updated" : "tool.started";
    if (eventType === "tool.started") {
      return {
        type: "tool.started",
        callId,
        title: presentation.title,
        kind: "execute",
        status,
        preview: presentation.preview,
      };
    }
    return {
      type: "tool.updated",
      callId,
      title: presentation.title,
      kind: "execute",
      status,
      ...(output ? { detail: output } : {}),
      preview: presentation.preview,
    };
  }

  if (itemType === "fileChange") {
    return mapFileChangeItem(item, callId, completed);
  }

  if (itemType === "webSearch") {
    const query = stringField(item, "query") ?? "Search";
    const status = mapItemStatus(stringField(item, "status"), completed);
    if (!completed) {
      return {
        type: "tool.started",
        callId,
        title: composeToolTitle({
          kind: "search",
          title: query,
          query,
          previewKind: "search",
        }),
        kind: "search",
        status,
        preview: { kind: "search", query },
      };
    }
    return {
      type: "tool.updated",
      callId,
      title: composeToolTitle({
        kind: "search",
        title: query,
        query,
        previewKind: "search",
      }),
      kind: "search",
      status,
      preview: { kind: "search", query },
    };
  }

  if (itemType === "mcpToolCall") {
    const server = stringField(item, "server") ?? "mcp";
    const tool = stringField(item, "tool") ?? "tool";
    const title = `${server}:${tool}`;
    const status = mapItemStatus(stringField(item, "status"), completed);
    const args = item.arguments;
    const preview =
      extractToolPreview(
        { kind: "other", title, rawInput: args },
        { kind: "other", title, rawInput: args },
      ) ?? undefined;
    if (!completed) {
      return {
        type: "tool.started",
        callId,
        title,
        kind: "other",
        status,
        preview,
      };
    }
    return {
      type: "tool.updated",
      callId,
      title,
      kind: "other",
      status,
      preview,
    };
  }

  if (itemType === "subAgentActivity") {
    return mapSubAgentActivity(item, callId, completed);
  }

  if (itemType === "collabAgentToolCall") {
    return mapCollabAgentToolCall(item, callId, completed);
  }

  void item;
  void completed;
  return null;
}

export function codexCommandPresentation(
  item: Record<string, unknown>,
  command: string,
): { title: string; preview?: ToolPreview } {
  const cwd = stringField(item, "cwd");
  const actions = Array.isArray(item.commandActions)
    ? item.commandActions.flatMap((value) => {
        const action = asRecord(value);
        return action ? [action] : [];
      })
    : [];

  for (let index = actions.length - 1; index >= 0; index -= 1) {
    const action = actions[index];
    const type = stringField(action, "type");
    const path = stringField(action, "path");
    const shownPath = path ? displayPath(path, cwd) : undefined;
    if (type === "search") {
      const query = stringField(action, "query");
      if (!query) continue;
      return {
        title: `Find ${query}`,
        preview: shellCommandPreview(command, path, query),
      };
    }
    if (type === "read" && path) {
      return {
        title: `Read ${shownPath}`,
        preview: shellCommandPreview(command, path),
      };
    }
    if (type === "listFiles") {
      if (!shownPath) continue;
      return {
        title: `List ${shownPath}`,
        preview: shellCommandPreview(command, path),
      };
    }
  }

  const inferred = inferShellIntent(command);
  if (inferred) {
    const path = inferred.path;
    const shownPath = path ? displayPath(path, cwd) : undefined;
    const title = formatShellIntent(inferred, shownPath, inferred.query);
    if (title) {
      return {
        title,
        preview: shellCommandPreview(
          command,
          path,
          inferred.query,
          inferred.startLine,
        ),
      };
    }
  }
  return {
    title: command,
    preview: shellCommandPreview(command),
  };
}

function shellCommandPreview(
  command: string,
  path?: string,
  query?: string,
  startLine?: number,
): ToolPreview {
  return {
    kind: "shell",
    title: command,
    ...(path
      ? {
          path,
          fileName: path
            .replace(/[/\\]+$/, "")
            .split(/[/\\]/)
            .pop(),
        }
      : {}),
    ...(query ? { query } : {}),
    ...(startLine ? { startLine } : {}),
  };
}

function mapSubAgentActivity(
  item: Record<string, unknown>,
  callId: string,
  completed: boolean,
): HarnessEvent {
  const kind = (stringField(item, "kind") ?? "").toLowerCase();
  const path = stringField(item, "agentPath") ?? stringField(item, "agent_path");
  const leaf = path?.split(/[/\\]/).filter(Boolean).pop();
  const title = leaf ? `${formatAgentType(leaf)} subagent` : "Subagent";
  if (kind === "interrupted") {
    return {
      type: "tool.updated",
      callId,
      title,
      kind: "agent",
      status: "failed",
      detail: "Subagent interrupted.",
    };
  }
  if (kind === "interacted") {
    return {
      type: completed ? "tool.updated" : "tool.started",
      callId,
      title,
      kind: "agent",
      status: "in_progress",
    };
  }
  // EXTERNAL(Codex CLI): In Codex app-server v2, collabAgentToolCall started items finish as
  // soon as the spawn call returns while the child agent continues running.
  return {
    type: "tool.started",
    callId,
    title,
    kind: "agent",
    status: "in_progress",
  };
}

function mapCollabAgentToolCall(
  item: Record<string, unknown>,
  callId: string,
  completed: boolean,
): HarnessEvent {
  const tool = stringField(item, "tool") ?? "";
  const rawReceivers = item.receiverThreadIds ?? item.receiver_thread_ids;
  const receivers = Array.isArray(rawReceivers)
    ? rawReceivers.filter(
        (value): value is string => typeof value === "string" && !!value,
      )
    : [];
  const fallbackTitle =
    tool === "spawnAgent"
      ? "Spawn subagent"
      : tool === "sendInput"
        ? "Message subagent"
        : tool === "resumeAgent"
          ? "Resume subagent"
          : tool === "wait"
            ? receivers.length > 1
              ? `Wait for ${receivers.length} subagents`
              : "Wait for subagent"
            : tool === "closeAgent"
              ? "Close subagent"
              : "Subagent";
  const brief = agentBrief(item);
  const title = tool === "spawnAgent" && brief ? brief : fallbackTitle;
  const detail = collabAgentFailureDetail(item);
  const failed = stringField(item, "status") === "failed" || !!detail;
  const spawns = tool === "spawnAgent" || tool === "resumeAgent";
  const settled = completed && (!spawns || failed);
  return {
    type: completed ? "tool.updated" : "tool.started",
    callId,
    title,
    kind: spawns ? "agent" : "other",
    ...(spawns && stringField(item, "model")
      ? { agentModel: stringField(item, "model") }
      : {}),
    status: settled ? (failed ? "failed" : "completed") : "in_progress",
    ...(detail ? { detail } : {}),
  };
}

const TERMINAL_AGENT_STATES = new Set([
  "completed",
  "complete",
  "done",
  "finished",
  "errored",
  "error",
  "failed",
  "notfound",
  "not_found",
  "closed",
  "interrupted",
  "stopped",
  "cancelled",
  "canceled",
]);

const FAILED_AGENT_STATES = new Set([
  "errored",
  "error",
  "failed",
  "notfound",
  "not_found",
  "interrupted",
]);

export function codexSubagentStates(
  item: Record<string, unknown>,
): Array<{ threadId: string; status: string; message?: string }> {
  const states = asRecord(item.agentsStates) ?? asRecord(item.agents_states);
  return Object.entries(states ?? {}).flatMap(([threadId, value]) => {
    const state = asRecord(value);
    const status = (stringField(state, "status") ?? "").toLowerCase();
    if (!threadId || !TERMINAL_AGENT_STATES.has(status)) return [];
    const message = stringField(state, "message")?.trim();
    return [
      {
        threadId,
        status: FAILED_AGENT_STATES.has(status) ? "failed" : "completed",
        ...(message ? { message } : {}),
      },
    ];
  });
}

export function codexSubagentThreadIds(
  item: Record<string, unknown>,
): string[] {
  const ids = new Set<string>();
  for (const key of ["agentThreadId", "agent_thread_id"]) {
    const value = stringField(item, key);
    if (value) ids.add(value);
  }
  const receivers = item.receiverThreadIds ?? item.receiver_thread_ids;
  if (Array.isArray(receivers)) {
    for (const value of receivers) {
      if (typeof value === "string" && value) ids.add(value);
    }
  }
  const states = asRecord(item.agentsStates) ?? asRecord(item.agents_states);
  for (const key of Object.keys(states ?? {})) {
    if (key) ids.add(key);
  }
  return [...ids];
}

// EXTERNAL(Codex CLI): Streaming deltas inside Codex child subagent threads carry no item
// identity, so only settled items can be mirrored onto steps.
export function mapCodexSubagentSteps(
  callId: string,
  method: string,
  params: unknown,
): HarnessEvent[] {
  if (method === "thread/started") {
    const model = stringField(asRecord(asRecord(params)?.thread), "model");
    return model
      ? [{ type: "tool.updated", callId, kind: "agent", agentModel: model }]
      : [];
  }
  if (method !== "item/started" && method !== "item/completed") return [];
  const rec = asRecord(params);
  const item = asRecord(rec?.item);
  const itemId = stringField(item, "id");
  if (!rec || !itemId) return [];
  return mapCodexNotification(method, params).events.flatMap(
    (event): HarnessEvent[] => {
      if (event.type === "tool.started" || event.type === "tool.updated") {
        const detail =
          event.type === "tool.updated" && event.status === "failed"
            ? event.detail
            : undefined;
        return [
          {
            type: "agent.step",
            callId,
            stepId: event.callId,
            kind: "tool",
            text: event.title ?? "",
            ...(event.kind ? { toolKind: event.kind } : {}),
            ...(event.status ? { status: event.status } : {}),
            ...(detail ? { detail } : {}),
            ...(event.preview ? { preview: event.preview } : {}),
          },
        ];
      }
      if (event.type === "message.delta") {
        return [
          {
            type: "agent.step",
            callId,
            stepId: `${itemId}:text`,
            kind: "message",
            text: event.text,
          },
        ];
      }
      if (event.type === "reasoning.delta") {
        return [
          {
            type: "agent.step",
            callId,
            stepId: `${itemId}:reasoning`,
            kind: "reasoning",
            text: event.text,
          },
        ];
      }
      return [];
    },
  );
}

function agentBrief(item: Record<string, unknown>): string | undefined {
  const path =
    stringField(item, "agentPath") ?? stringField(item, "agent_path");
  const leaf = path?.split(/[/\\]/).filter(Boolean).pop();
  if (leaf) return `${formatAgentType(leaf)} subagent`;
  const prompt = stringField(item, "prompt");
  const line = prompt
    ?.split("\n")
    .map((part) => part.trim())
    .find(Boolean);
  if (!line) return undefined;
  return line.length <= 160 ? line : `${line.slice(0, 159)}\u2026`;
}

function collabAgentFailureDetail(
  item: Record<string, unknown>,
): string | undefined {
  const states = asRecord(item.agentsStates) ?? asRecord(item.agents_states);
  const errors = Object.values(states ?? {}).flatMap((value) => {
    const state = asRecord(value);
    const status = (stringField(state, "status") ?? "").toLowerCase();
    if (
      status !== "errored" &&
      status !== "notfound" &&
      status !== "not_found"
    ) {
      return [];
    }
    return [stringField(state, "message") ?? "Subagent failed."];
  });
  if (errors.length > 0) return [...new Set(errors)].join("\n");
  return stringField(item, "status") === "failed"
    ? "Subagent operation failed."
    : undefined;
}

function mapFileChangeItem(
  item: Record<string, unknown>,
  callId: string,
  completed: boolean,
): HarnessEvent {
  const changes = Array.isArray(item.changes) ? item.changes : [];
  const paths = changes
    .map((change) => stringField(asRecord(change), "path"))
    .filter((path): path is string => Boolean(path));
  const first = asRecord(changes[0]);
  const path = stringField(first, "path");
  const diff = stringField(first, "diff");
  const status = mapItemStatus(stringField(item, "status"), completed);
  const preview = buildDiffPreview(path, diff);
  const title =
    composeToolTitle({
      kind: "edit",
      title: path ? `Edit ${path}` : "Edit",
      path,
      previewKind: "write",
    }) || "Edit";
  if (!completed) {
    return {
      type: "tool.started",
      callId,
      title,
      kind: "edit",
      status,
      preview,
      ...(paths.length ? { paths } : {}),
    };
  }
  return {
    type: "tool.updated",
    callId,
    title,
    kind: "edit",
    status,
    preview,
    ...(paths.length ? { paths } : {}),
  };
}

function mapFileChangePatch(
  rec: Record<string, unknown>,
): MappedCodexNotification {
  const itemId = stringField(rec, "itemId") ?? "";
  if (!itemId) return { events: [] };
  const changes = Array.isArray(rec.changes) ? rec.changes : [];
  const paths = changes
    .map((change) => stringField(asRecord(change), "path"))
    .filter((path): path is string => Boolean(path));
  const first = asRecord(changes[0]);
  const path = stringField(first, "path");
  const diff = stringField(first, "diff") ?? stringField(rec, "diff");
  const preview = buildDiffPreview(path, diff);
  const title =
    composeToolTitle({
      kind: "edit",
      title: path ? `Edit ${path}` : "Edit",
      path,
      previewKind: "write",
    }) || "Edit";
  return {
    events: [
      {
        type: "tool.updated",
        callId: itemId,
        title,
        kind: "edit",
        status: "in_progress",
        preview,
        ...(paths.length ? { paths } : {}),
      },
    ],
  };
}

function buildDiffPreview(
  path: string | undefined,
  diff: string | undefined,
): ToolPreview | undefined {
  if (!path && !diff) return undefined;
  const fake = {
    kind: "edit",
    title: path ? `Edit ${path}` : "Edit",
    content: diff
      ? [{ type: "diff", path, patch: diff }]
      : path
        ? [{ type: "diff", path }]
        : undefined,
    locations: path ? [{ path }] : undefined,
  };
  return (
    extractToolPreview(fake, fake) ??
    (path
      ? { kind: "write", path, fileName: path.split(/[/\\]/).pop() }
      : undefined)
  );
}

function mapItemStatus(status: string | undefined, completed: boolean): string {
  if (status === "completed" || status === "failed" || status === "declined") {
    return status === "declined" ? "failed" : status;
  }
  if (status === "inProgress") return "in_progress";
  return completed ? "completed" : "in_progress";
}

export function mapApprovalRequest(
  method: string,
  params: unknown,
  requestId: number,
): {
  kind: CodexApprovalKind;
  event: Extract<HarnessEvent, { type: "approval.requested" }>;
} | null {
  const rec = asRecord(params);
  if (!rec) return null;

  if (method === "item/commandExecution/requestApproval") {
    const command = codexCommandText(rec) ?? "Shell";
    const callId = stringField(rec, "itemId");
    const reason = stringField(rec, "reason");
    const presentation = codexCommandPresentation(rec, command);
    const readable = presentation.title !== command;
    return {
      kind: "command",
      event: {
        type: "approval.requested",
        requestId,
        title: readable
          ? presentation.title
          : reason
            ? `${command} — ${reason}`
            : command,
        kind: "execute",
        callId,
        preview: presentation.preview,
        command: command.trim(),
      },
    };
  }

  if (method === "item/fileChange/requestApproval") {
    const callId = stringField(rec, "itemId");
    const reason = stringField(rec, "reason");
    const title = reason ?? "Approve file changes";
    return {
      kind: "file-change",
      event: {
        type: "approval.requested",
        requestId,
        title,
        kind: "edit",
        callId,
      },
    };
  }

  if (method === "item/permissions/requestApproval") {
    const callId = stringField(rec, "itemId");
    const reason = stringField(rec, "reason") ?? "Approve permissions";
    return {
      kind: "permissions",
      event: {
        type: "approval.requested",
        requestId,
        title: reason,
        kind: "other",
        callId,
      },
    };
  }

  return null;
}
