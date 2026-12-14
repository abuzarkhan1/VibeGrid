/**
 * Harness-agnostic Agent Client Protocol parsing.
 *
 * Every ACP provider needs the same translation layer: opaque permission
 * option ids, `session/update` notifications, `session/new` config options and
 * model discovery. Before this module each provider carried its own copy, and
 * `commandcode` had no copy at all — it re-exported `kimi`'s, so a `kimi` bug
 * was silently a `commandcode` bug and neither was covered by a test.
 *
 * What lives here is only what the protocol itself defines. Anything a
 * provider decides — which mode id to request, where its binary should start,
 * how it prefixes model ids — stays in that provider's own module.
 */
import { promptBlocks, type PromptContentBlock } from "../../../features/sessions/model/attachments";
import type {
  AgentModel,
  ModelSetting,
  ModelSettingChoice,
} from "../../../features/sessions/model/models";
import type {
  Attachment,
  HarnessId,
  RuntimeMode,
  ToolPreview,
} from "../../../features/sessions/model/session";
import { normalizeTaskListStatus } from "../../../features/sessions/model/taskList";
import type { ApprovalDecision, HarnessEvent } from "./types";
import {
  composeToolTitle,
  extractSearchQuery,
  extractShellCommand,
  extractSkillName,
  extractToolPreview,
} from "./preview";
import { acpAgentInfo } from "./acpSubagents";

/** A permission request as the protocol sends it, before provider shaping. */
export type AcpPermissionRequest = {
  title: string;
  kind?: string;
  callId?: string;
  preview?: ToolPreview;
  optionIds: string[];
  optionKinds: Record<string, string>;
};

export type SessionConfigOption = {
  id: string;
  category?: string;
  type?: string;
  currentValue?: string | boolean;
  /** Select values the option advertises, when it lists them. */
  choices?: string[];
};

/**
 * Provider-specific fields mined from a tool call before the generic path runs.
 *
 * Every ACP provider speaks the same `session/update` shape, but a few bury
 * their tool metadata somewhere the protocol does not define (grok's
 * `_meta["x.ai/tool"]`, fx's result blob). A hook returns just those fields;
 * the shared parser still owns titles, previews, usage and permissions.
 */
export type AcpToolInfo = {
  title?: string;
  kind?: string;
  detail?: string;
  preview?: ToolPreview;
  /** Provider resolved the tool; skip generic preview/label fallbacks. */
  resolved?: boolean;
  callId?: string;
  command?: string;
  path?: string;
  query?: string;
  /** Native input, when the provider nests it outside rawInput. */
  input?: Record<string, unknown>;
};

export type AcpProtocolHooks = {
  /** Provider-specific tool fields; used by both updates and permission requests. */
  toolInfo?(
    update: Record<string, unknown>,
    tool: Record<string, unknown>,
  ): AcpToolInfo | null;
  /** Provider-specific preview merge; defaults to the hook's preview or generic extraction. */
  preview?(
    base: ToolPreview | undefined,
    info: AcpToolInfo,
    kind: string | undefined,
  ): ToolPreview | undefined;
  /** Provider-specific update kinds handled before generic parsing. Return null to fall through. */
  handleUpdate?(
    kind: string,
    update: Record<string, unknown>,
  ): HarnessEvent[] | null;
  /** Extra keys counted first as `used` in usage events. */
  usedFields?: readonly string[];
  /** Extra flat keys that identify a usage object. */
  usageFields?: readonly string[];
};

/** Attachments as ACP content blocks. Identical for every provider. */
export function acpPromptBlocks(
  text: string,
  attachments: Attachment[] = [],
): PromptContentBlock[] {
  return promptBlocks(text, attachments);
}

/**
 * Start ACP in the selected project directory.
 *
 * Providers whose binary insists on its own launch directory override this;
 * the protocol default is the project the session belongs to.
 */
export function acpSpawnCwd(_binary: string, fallback: string): string {
  return fallback;
}

/**
 * Keep the agent in its default mode and let the client enforce approvals.
 *
 * Requesting a server-side bypass would grant filesystem and command rights the
 * approval prompt is supposed to gate, so the runtime mode is deliberately
 * ignored here. Only an advertised `plan` mode is selected, and only when the
 * turn is planning.
 */
export function acpModeId(
  runtimeMode: RuntimeMode,
  planning = false,
  availableModes: readonly string[] = [],
): string {
  if (planning && availableModes.includes("plan")) return "plan";
  void runtimeMode;
  return "default";
}

/** Mode ids a session advertised in session/new, resume or load. */
export function availableModesFromSessionSetup(raw: unknown): string[] {
  const modes = asRecord(asRecord(raw)?.modes);
  const available = Array.isArray(modes?.availableModes)
    ? modes.availableModes
    : [];
  return available.flatMap((item) => {
    const id = asRecord(item)?.id;
    return typeof id === "string" && id.trim() ? [id.trim()] : [];
  });
}

export function autoPermissionOption(
  runtimeMode: RuntimeMode,
  kind: string | undefined,
  optionIds: string[],
  optionKinds: Record<string, string> = {},
): string | null {
  if (
    runtimeMode !== "full-access" &&
    !(runtimeMode === "auto-accept-edits" && kind === "edit")
  ) return null;
  return permissionOptionId("allow", optionIds, optionKinds);
}

/** ACP option IDs are opaque; prefer the advertised semantic kind. */
export function permissionOptionId(
  decision: ApprovalDecision,
  optionIds: string[],
  optionKinds: Record<string, string> = {},
): string | null {
  const kinds = decision === "allow"
    ? ["allow_once", "allow_always"]
    : ["reject_once", "reject_always"];
  for (const kind of kinds) {
    const id = optionIds.find((id) => optionKinds[id] === kind);
    if (id) return id;
  }
  return pickOption(optionIds, decision === "allow"
    ? ["allow-once", "allow_once", "allow-always", "allow_always", "allow"]
    : ["reject-once", "reject_once", "reject-always", "reject_always", "reject", "deny"]);
}

export function permissionRequestFromAcp(
  params: unknown,
  hooks: AcpProtocolHooks = {},
): AcpPermissionRequest {
  const rec = asRecord(params);
  const subject = asRecord(rec?.subject);
  const tool =
    asRecord(rec?.toolCall) ??
    asRecord(rec?.tool_call) ??
    asRecord(subject?.toolCall) ??
    asRecord(subject) ??
    rec ??
    {};
  const info = hooks.toolInfo?.(tool, tool) ?? null;
  const command = info?.command ?? stringField(subject ?? {}, "command");
  const kind =
    info?.kind ?? stringField(tool, "kind") ?? stringField(subject ?? {}, "kind");
  const basePreview = extractToolPreview(tool, tool);
  const preview = hooks.preview
    ? hooks.preview(basePreview, info ?? {}, kind)
    : (info?.preview ?? basePreview);
  const label =
    info?.title ??
    toolLabel(tool) ??
    command ??
    stringField(rec ?? {}, "title");
  const title =
    composeToolTitle({
      kind,
      title: label,
      command: command ?? extractShellCommand(tool),
      skill: extractSkillName(tool),
      path: preview?.path ?? info?.path,
      query: preview?.query ?? info?.query ?? extractSearchQuery(tool),
      previewKind: preview?.kind,
    }) || info?.title || toolLabel(tool) || "Permission";
  const options = Array.isArray(rec?.options) ? rec.options : [];
  const optionIds = options
    .map((item) => asRecord(item)?.optionId ?? asRecord(item)?.option_id)
    .filter((value): value is string => typeof value === "string");
  const optionKinds: Record<string, string> = {};
  for (const item of options) {
    const option = asRecord(item);
    const id = option?.optionId ?? option?.option_id;
    if (typeof id === "string" && typeof option?.kind === "string") {
      optionKinds[id] = option.kind;
    }
  }

  return {
    title,
    kind,
    callId:
      info?.callId ??
      stringField(tool, "toolCallId") ??
      stringField(tool, "tool_call_id") ??
      stringField(rec ?? {}, "toolCallId") ??
      stringField(subject ?? {}, "toolCallId"),
    preview,
    optionIds,
    optionKinds,
  };
}

export function eventsFromAcpUpdate(
  params: unknown,
  hooks: AcpProtocolHooks = {},
): HarnessEvent[] {
  const rec = asRecord(params);
  const update = asRecord(rec?.update) ?? rec;
  if (!update) return [];
  const kind = String(
    update.sessionUpdate ?? update.session_update ?? update.type ?? "",
  );

  const handled = hooks.handleUpdate?.(kind, update);
  if (handled) return handled;

  if (kind === "agent_message_chunk" || kind === "agent_message") {
    const text = textFromContent(
      update.content ?? update.text,
      kind === "agent_message" ? "\n" : "",
    );
    return text ? [{ type: "message.delta", text }] : [];
  }

  if (kind === "agent_thought_chunk" || kind === "agent_thought") {
    const text = textFromContent(
      update.content ?? update.text,
      kind === "agent_thought" ? "\n" : "",
    );
    return text ? [{ type: "reasoning.delta", text }] : [];
  }

  if (
    kind === "tool_call" ||
    kind === "tool_call_update" ||
    kind === "tool_call_content_chunk"
  ) {
    const tool =
      asRecord(update.toolCall) ?? asRecord(update.tool_call) ?? update;
    const info = hooks.toolInfo?.(update, tool) ?? null;
    const callId = String(
      info?.callId ??
        tool.toolCallId ??
        tool.tool_call_id ??
        update.toolCallId ??
        update.tool_call_id ??
        "",
    );
    if (!callId) return [];
    const status = stringField(update, "status") ?? stringField(tool, "status");
    const toolKind =
      info?.kind ?? stringField(update, "kind") ?? stringField(tool, "kind");
    const basePreview = extractToolPreview(update, tool);
    const preview = hooks.preview
      ? hooks.preview(basePreview, info ?? {}, toolKind)
      : (info?.preview ?? basePreview);
    const title =
      composeToolTitle({
        kind: toolKind,
        title: info?.title ?? toolLabel(update) ?? toolLabel(tool),
        command:
          info?.command ??
          extractShellCommand(
            update.rawInput,
            tool.rawInput,
            update.raw_input,
            tool.raw_input,
            update.input,
            tool.input,
            ...(info?.input != null ? [info.input] : []),
            update,
          ),
        skill: extractSkillName(
          update.rawInput,
          tool.rawInput,
          update.raw_input,
          tool.raw_input,
          update.input,
          tool.input,
        ),
        path: preview?.path ?? info?.path,
        query:
          preview?.query ??
          info?.query ??
          extractSearchQuery(
            update.rawInput ??
              tool.rawInput ??
              update.raw_input ??
              tool.raw_input ??
              update.input ??
              tool.input ??
              info?.input,
          ),
        previewKind: preview?.kind,
      }) ||
      info?.title ||
      toolLabel(update) ||
      toolLabel(tool);
    return [
      {
        type: "tool.updated",
        callId,
        title,
        kind: toolKind,
        status,
        detail: info?.detail?.trim()
          ? cap(info.detail)
          : toolDetail(update, tool),
        preview,
        ...acpAgentInfo(update, tool, toolKind, title, info?.input),
      },
    ];
  }

  if (kind === "plan" || kind === "current_plan") {
    const event = planEvent(update);
    return event ? [event] : [];
  }

  return usageFromUpdate(update, hooks);
}

/**
 * Discover models and reasoning controls from standard ACP session config.
 *
 * The harness id is a parameter because the id prefix and the `harness` field
 * are the only provider-specific part of the result; a provider that derived
 * its catalog from another provider's output inherited that provider's prefix.
 */
export function acpModelsFromSessionNew(
  raw: unknown,
  harness: HarnessId,
): AgentModel[] {
  const rec = asRecord(raw);
  const options = Array.isArray(rec?.configOptions) ? rec.configOptions : [];
  const modelId = extractModelConfigId(readConfigOptions(options));
  const modelOption = options.map(asRecord).find((item) => item?.id === modelId);
  const choices = configChoices(modelOption?.options);
  const settings: ModelSetting[] = [];
  for (const item of options) {
    const option = asRecord(item);
    if (option?.category !== "thought_level") continue;
    const values = configChoices(option.options);
    if (values.length < 2) continue;
    const current = String(option.currentValue ?? "");
    settings.push({
      id: "effort",
      label: "Effort",
      kind: "select",
      value: values.some((choice) => choice.value === current)
        ? current : values[0].value,
      options: values,
    });
  }
  const legacy = asRecord(rec?.models);
  const available = Array.isArray(legacy?.availableModels)
    ? legacy.availableModels : [];
  const models = choices.length > 0 ? choices : available.flatMap((item) => {
    const model = asRecord(item);
    const value = stringField(model ?? {}, "modelId");
    return value ? [{ value, label: String(model?.name ?? value) }] : [];
  });
  return [...new Map(models.map(({ value, label }) => [value, {
    id: `${harness}:${value}`,
    harness,
    name: label,
    nativeId: value,
    ...(settings.length > 0 ? { settings } : {}),
  }])).values()];
}

function configChoices(raw: unknown): ModelSettingChoice[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    const rec = asRecord(item);
    if (Array.isArray(rec?.options)) return configChoices(rec.options);
    const value = stringField(rec ?? {}, "value");
    return value ? [{ value, label: String(rec?.name ?? rec?.label ?? value) }] : [];
  });
}

export function readConfigOptions(raw: unknown): SessionConfigOption[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    const rec = asRecord(item);
    const id = String(rec?.id ?? rec?.configId ?? "").trim();
    if (!id) return [];
    const choices = configChoices(rec?.options).map((choice) => choice.value);
    return [
      {
        id,
        category: typeof rec?.category === "string" ? rec.category : undefined,
        type: typeof rec?.type === "string" ? rec.type : undefined,
        currentValue:
          typeof rec?.currentValue === "string" ||
          typeof rec?.currentValue === "boolean"
            ? rec.currentValue
            : undefined,
        ...(choices.length > 0 ? { choices } : {}),
      },
    ];
  });
}

export function extractModelConfigId(
  options: SessionConfigOption[],
): string {
  // A model selector is never a boolean option — a boolean typed "model" would
  // coerce any model id to false in set_config_option.
  const isSelectable = (option: SessionConfigOption) =>
    option.type !== "boolean";
  const exact = options.find(
    (option) => option.id === "model" && isSelectable(option),
  );
  if (exact) return exact.id;
  // A provider selector is not the model picker.
  const model = options.find(
    (option) =>
      option.category === "model" &&
      option.id !== "provider" &&
      isSelectable(option),
  );
  return model?.id ?? "model";
}

export function resolveSettingConfigId(
  options: SessionConfigOption[],
  settingId: string,
): string | undefined {
  const needle = settingId.trim().toLowerCase();
  const exact = options.find((option) => option.id.toLowerCase() === needle);
  if (exact) return exact.id;
  if (needle === "effort" || needle === "reasoning") {
    return options.find(
      (option) =>
        option.id === "effort" ||
        option.id === "reasoning" ||
        option.category === "thought_level",
    )?.id;
  }
  if (needle === "fast" || needle === "fastmode" || needle === "fast_mode") {
    return options.find(
      (option) =>
        option.id === "fast" ||
        option.id === "fast_mode" ||
        option.id.toLowerCase().includes("fast"),
    )?.id;
  }
  return undefined;
}

export function sessionIdFromResult(result: unknown): string | undefined {
  const rec = asRecord(result);
  const id = rec?.sessionId ?? rec?.session_id ?? rec?.id;
  return typeof id === "string" && id.trim() ? id.trim() : undefined;
}

function usageFromUpdate(
  update: Record<string, unknown>,
  hooks: AcpProtocolHooks = {},
): HarnessEvent[] {
  const usage =
    asRecord(update.usage) ??
    asRecord(update.tokenUsage) ??
    asRecord(update.token_usage) ??
    (hasUsageFields(update, hooks) ? update : null);
  if (!usage) return [];
  const preferred = (hooks.usedFields ?? [])
    .map((field) => numberField(usage, field))
    .find((value) => value != null);
  const used =
    preferred ??
    numberField(usage, "used") ??
    numberField(usage, "usedTokens") ??
    numberField(usage, "used_tokens") ??
    sumNumbers(usage, ["inputTokens", "outputTokens", "input_tokens", "output_tokens"]);
  const window =
    numberField(usage, "window") ??
    numberField(usage, "size") ??
    numberField(usage, "contextWindow") ??
    numberField(usage, "context_window") ??
    numberField(usage, "maxTokens") ??
    numberField(usage, "max_tokens");
  const events: HarnessEvent[] = [];
  if (used != null || window != null) {
    events.push({
      type: "context",
      ...(used != null ? { used } : {}),
      ...(window != null ? { window } : {}),
    });
  }
  const inputTokens =
    numberField(usage, "inputTokens") ?? numberField(usage, "input_tokens");
  const outputTokens =
    numberField(usage, "outputTokens") ?? numberField(usage, "output_tokens");
  const cacheReadTokens =
    numberField(usage, "cacheReadTokens") ??
    numberField(usage, "cache_read_input_tokens");
  const cacheWriteTokens =
    numberField(usage, "cacheWriteTokens") ??
    numberField(usage, "cache_creation_input_tokens");
  const cacheReported = cacheReadTokens != null || cacheWriteTokens != null;
  if (
    inputTokens != null ||
    outputTokens != null ||
    cacheReadTokens != null ||
    cacheWriteTokens != null
  ) {
    const cacheableInput =
      (inputTokens ?? 0) + (cacheReadTokens ?? 0) + (cacheWriteTokens ?? 0);
    events.push({
      type: "turn.metrics",
      ...(inputTokens != null ? { inputTokens } : {}),
      ...(outputTokens != null ? { outputTokens } : {}),
      ...(cacheReadTokens != null ? { cacheReadTokens } : {}),
      ...(cacheWriteTokens != null ? { cacheWriteTokens } : {}),
      ...(cacheReported && cacheableInput > 0
        ? { cacheHitPercent: ((cacheReadTokens ?? 0) / cacheableInput) * 100 }
        : {}),
    });
  }
  return events;
}

function hasUsageFields(
  rec: Record<string, unknown>,
  hooks: AcpProtocolHooks = {},
): boolean {
  return [
    "used",
    "usedTokens",
    "used_tokens",
    "inputTokens",
    "input_tokens",
    "outputTokens",
    "output_tokens",
    "cacheReadTokens",
    "cache_read_input_tokens",
    "cacheWriteTokens",
    "cache_creation_input_tokens",
    "window",
    "size",
    "contextWindow",
    "context_window",
    "maxTokens",
    "max_tokens",
    ...(hooks.usageFields ?? []),
  ].some((key) => numberField(rec, key) != null);
}

function planEvent(update: Record<string, unknown>): HarnessEvent | null {
  const entries = update.entries ?? update.plan;
  if (Array.isArray(entries)) {
    const items = entries.flatMap((item) => {
      const rec = asRecord(item);
      if (!rec) return [];
      const content = String(rec.content ?? rec.text ?? rec.title ?? "").trim();
      if (!content) return [];
      return [
        {
          text: content,
          status: normalizeTaskListStatus(rec.status),
        },
      ];
    });
    return { type: "tasks.updated", items };
  }
  if (typeof update.text === "string" && update.text.trim()) {
    return { type: "plan", text: update.text };
  }
  return null;
}

function toolLabel(rec: Record<string, unknown>): string | undefined {
  return (
    humanField(rec, "title") ??
    humanField(rec, "name") ??
    humanField(rec, "toolName") ??
    humanField(rec, "tool_name")
  );
}

function toolDetail(
  update: Record<string, unknown>,
  tool: Record<string, unknown>,
): string | undefined {
  const content =
    textFromContent(update.content, "\n") ||
    textFromContent(tool.content, "\n");
  if (content.trim()) return cap(content);
  const output = update.rawOutput ?? tool.rawOutput;
  if (typeof output === "string" && output.trim()) return cap(output);
  const outputText = textFromContent(output);
  if (outputText.trim()) return cap(outputText);
  const concise = stringField(asRecord(output) ?? {}, "content_concise");
  return concise ? cap(concise) : undefined;
}

function cap(value: string, max = 8_000): string {
  const text = value.trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n…`;
}

function pickOption(optionIds: string[], preferred: string[]): string | null {
  for (const id of preferred) {
    if (optionIds.includes(id)) return id;
  }
  return null;
}

/** Provider modules that keep their own fallback policy reuse the matcher. */
export function pickAcpOption(
  optionIds: string[],
  preferred: string[],
): string | null {
  return pickOption(optionIds, preferred);
}

/** Provider modules that shape their own labels reuse the human-field filter. */
export function acpToolLabel(
  rec: Record<string, unknown>,
): string | undefined {
  return toolLabel(rec);
}

function humanField(
  rec: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = stringField(rec, key);
  if (!value || looksLikeCallId(value)) return undefined;
  return value;
}

function looksLikeCallId(value: string): boolean {
  const text = value.trim();
  return (
    /^(call[-_]?|tool[-_])[a-z0-9_-]+$/i.test(text) ||
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      text,
    )
  );
}

function textFromContent(content: unknown, separator = ""): string {
  if (typeof content === "string") return content;
  const rec = asRecord(content);
  if (rec && typeof rec.text === "string") return rec.text;
  if (rec && rec.content != null) return textFromContent(rec.content, separator);
  if (Array.isArray(content)) {
    return content
      .map((item) => textFromContent(item, separator))
      .filter(Boolean)
      .join(separator);
  }
  return "";
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

export function stringField(
  rec: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = rec[key];
  return typeof value === "string" && value.trim() ? value : undefined;
}

function numberField(
  rec: Record<string, unknown>,
  key: string,
): number | undefined {
  const value = rec[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function sumNumbers(
  rec: Record<string, unknown>,
  keys: string[],
): number | undefined {
  let total = 0;
  let found = false;
  for (const key of keys) {
    const value = numberField(rec, key);
    if (value == null) continue;
    total += value;
    found = true;
  }
  return found ? total : undefined;
}
