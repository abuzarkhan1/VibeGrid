/**
 * fx's identity over the shared ACP protocol.
 *
 * fx speaks ACP with two quirks the protocol does not define: it always runs
 * in its own `code` mode with an auto-approval backstop, and it ships no
 * structured tool fields — path, query and command are mined from its result
 * blob by `fxTool`. Everything generic lives in `core/acpProtocol`; the hooks
 * below only supply those fx-specific fields.
 */
import type { PromptContentBlock } from "../../../../features/sessions/model/attachments";
import type { AgentModel, ModelSetting, ModelSettingChoice } from "../../../../features/sessions/model/models";
import type { RuntimeMode } from "../../../../features/sessions/model/session";
import type { ApprovalDecision, HarnessEvent } from "../../core/types";
import {
  acpToolLabel,
  asRecord,
  eventsFromAcpUpdate as eventsFromAcpUpdateWithHooks,
  extractModelConfigId,
  permissionOptionId as acpPermissionOptionId,
  permissionRequestFromAcp as permissionRequestFromAcpWithHooks,
  pickAcpOption,
  readConfigOptions,
  resolveSettingConfigId,
  sessionIdFromResult,
  stringField,
  type AcpPermissionRequest,
  type AcpProtocolHooks,
  type AcpToolInfo,
  type SessionConfigOption,
} from "../../core/acpProtocol";
import { fxToolInfo, fxToolVerb, type FxToolInfo } from "./fxTool";

export {
  asRecord,
  extractModelConfigId,
  readConfigOptions,
  resolveSettingConfigId,
  sessionIdFromResult,
  stringField,
};
export type { SessionConfigOption };

export type FxModeId = "ask" | "code";

export type FxPermissionRequest = AcpPermissionRequest;

const EFFORT_LABELS: Record<string, string> = {
  auto: "Auto",
  none: "None",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max",
};

/** ACP prompt blocks for fx: text only. Image and audio are not accepted. */
export function fxPromptBlocks(text: string): PromptContentBlock[] {
  const trimmed = text.trim();
  return trimmed ? [{ type: "text", text: trimmed }] : [];
}

/**
 * fx always runs in its own `code` (auto) mode.
 *
 * fx defaults to `ask`, which makes it stop and request permission for every
 * read, list and command. We do not surface those prompts, so a turn that
 * touched a single file would park forever with nothing on screen. fx has a
 * working auto mode; use it and let fx police itself.
 */
export function fxModeId(_runtimeMode: RuntimeMode): FxModeId {
  return "code";
}

/**
 * Approve anything fx still asks about. `set_mode` can fail, and fx keeps a few
 * prompts even in code mode, so this is the backstop that guarantees a turn is
 * never blocked on an approval nobody can see.
 */
export function autoPermissionOption(
  _runtimeMode: RuntimeMode,
  optionIds: string[],
): string | null {
  if (optionIds.length === 0) return null;
  return pickAcpOption(optionIds, [
    "allow-always",
    "allow_always",
    "allow-once",
    "allow_once",
    "allow",
  ]);
}

export function permissionOptionId(
  decision: ApprovalDecision,
  optionIds: string[],
): string {
  return (
    acpPermissionOptionId(decision, optionIds) ??
    (decision === "allow" ? "allow-once" : "reject-once")
  );
}

/** fx fields the shared ACP parser cannot derive from the update alone. */
function fxToolInfoForPermission(
  tool: Record<string, unknown>,
): AcpToolInfo {
  const info: FxToolInfo = fxToolInfo(tool, tool);
  const label = acpToolLabel(tool);
  return {
    ...info,
    title: info.title ?? fxToolVerb(label) ?? label,
  };
}

const FX_HOOKS: AcpProtocolHooks = {
  toolInfo(update, tool) {
    return fxToolInfo(update, tool) as AcpToolInfo;
  },
  preview(base, info) {
    const fx = info as FxToolInfo;
    // Once fx understood the call, the generic extractor must not run: on a
    // shell call it mistakes `command_result.cwd` for a read target.
    return fx.resolved ? fx.preview : (fx.preview ?? base);
  },
};

export function permissionRequestFromAcp(
  params: unknown,
): FxPermissionRequest {
  const rec = asRecord(params);
  const subject = asRecord(rec?.subject);
  const tool =
    asRecord(rec?.toolCall) ??
    asRecord(rec?.tool_call) ??
    asRecord(subject?.toolCall) ??
    asRecord(subject) ??
    rec ??
    {};
  return permissionRequestFromAcpWithHooks(params, {
    ...FX_HOOKS,
    toolInfo: () => fxToolInfoForPermission(tool),
  });
}

export function eventsFromAcpUpdate(params: unknown): HarnessEvent[] {
  return eventsFromAcpUpdateWithHooks(params, FX_HOOKS);
}

export function modelsFromFxOutput(stdout: string): AgentModel[] {
  const trimmed = stdout.trim();
  if (!trimmed) return [];
  try {
    return uniqueFxModels(modelsFromFxJson(JSON.parse(trimmed)));
  } catch {
    const start = trimmed.indexOf("{");
    const arrayStart = trimmed.indexOf("[");
    const jsonAt =
      start >= 0 && (arrayStart < 0 || start < arrayStart)
        ? start
        : arrayStart;
    if (jsonAt >= 0) {
      try {
        return uniqueFxModels(modelsFromFxJson(JSON.parse(trimmed.slice(jsonAt))));
      } catch {
        // Fall through to line parsing.
      }
    }
    return uniqueFxModels(modelsFromFxText(trimmed));
  }
}

/** fx can omit its active/TUI-selected model from `models --json`. */
export function modelFromFxStatusOutput(stdout: string): AgentModel | null {
  const trimmed = stdout.trim();
  if (!trimmed) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    if (start < 0) return null;
    try {
      raw = JSON.parse(trimmed.slice(start));
    } catch {
      return null;
    }
  }
  const model = stringField(asRecord(raw) ?? {}, "model");
  return model ? modelFromJson(model) : null;
}

export function mergeFxCatalogModels(
  models: AgentModel[],
  active: AgentModel | null,
): AgentModel[] {
  return uniqueFxModels(active ? [...models, active] : models);
}

export function modelsFromFxJson(raw: unknown): AgentModel[] {
  const rec = asRecord(raw);
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray(rec?.models)
      ? rec.models
      : Array.isArray(rec?.ids)
        ? rec.ids
        : Array.isArray(rec?.data)
          ? rec.data
          : [];
  const models: AgentModel[] = [];
  for (const item of list) {
    const model = modelFromJson(item);
    if (model) models.push(model);
  }
  return models;
}

function modelFromJson(item: unknown): AgentModel | null {
  const rec = asRecord(item);
  if (!rec) {
    if (typeof item === "string" && item.trim()) {
      const nativeId = item.trim();
      return {
        id: `fx:${nativeId}`,
        harness: "fx",
        name: nativeId,
        nativeId,
      };
    }
    return null;
  }
  const nativeId = String(
    rec.id ?? rec.modelId ?? rec.model_id ?? rec.model ?? rec.value ?? "",
  ).trim();
  if (!nativeId) return null;
  const name = String(rec.name ?? rec.displayName ?? rec.title ?? "").trim();
  const settings = settingsFromJson(rec);
  const window = numberField(rec, "contextWindow") ??
    numberField(rec, "context_window") ??
    numberField(rec, "window");
  return {
    id: `fx:${nativeId}`,
    harness: "fx",
    name: name || displayName(nativeId),
    nativeId,
    ...(settings.length > 0 ? { settings } : {}),
    ...(window ? { contextWindow: window } : {}),
  };
}

function settingsFromJson(rec: Record<string, unknown>): ModelSetting[] {
  const settings: ModelSetting[] = [];
  const effortOptions = effortChoices(rec);
  if (effortOptions.length > 1) {
    settings.push({
      id: "effort",
      label: "Effort",
      kind: "select",
      value: stringField(rec, "effort") ?? effortOptions[0]?.value ?? "auto",
      options: effortOptions,
    });
  }
  if (rec.fast === true || rec.fast_mode === true || rec.supportsFast === true) {
    settings.push({
      id: "fast",
      label: "Fast",
      kind: "toggle",
      value: rec.fast_mode === true || rec.fast === true ? "true" : "false",
      options: [
        { value: "true", label: "On" },
        { value: "false", label: "Off" },
      ],
    });
  }
  return settings;
}

function effortChoices(rec: Record<string, unknown>): ModelSettingChoice[] {
  const raw =
    rec.effortOptions ??
    rec.effort_options ??
    rec.efforts ??
    rec.supportedEffort;
  const values = Array.isArray(raw)
    ? raw.flatMap((item) => {
        if (typeof item === "string" && item.trim()) return [item.trim()];
        const nested = asRecord(item);
        const value = nested && stringField(nested, "value");
        return value ? [value] : [];
      })
    : [];
  return values.map((value) => ({
    value,
    label: EFFORT_LABELS[value] ?? value,
  }));
}

function modelsFromFxText(stdout: string): AgentModel[] {
  const models: AgentModel[] = [];
  for (const raw of stdout.split(/\r?\n/)) {
    const line = raw.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").trim();
    const match = /^(\S+)\s+[—-]\s+(.+)$/.exec(line);
    if (!match) continue;
    const nativeId = match[1];
    const name = match[2].replace(/\s*\(default\)\s*$/i, "").trim();
    if (!nativeId || !name) continue;
    models.push({
      id: `fx:${nativeId}`,
      harness: "fx",
      name,
      nativeId,
    });
  }
  return models;
}

function uniqueFxModels(models: AgentModel[]): AgentModel[] {
  const seen = new Set<string>();
  const out: AgentModel[] = [];
  for (const model of models) {
    if (seen.has(model.id)) continue;
    seen.add(model.id);
    out.push(model);
  }
  return out;
}

function displayName(nativeId: string): string {
  const slug = nativeId.includes("/")
    ? nativeId.slice(nativeId.indexOf("/") + 1)
    : nativeId;
  return slug
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function numberField(
  rec: Record<string, unknown>,
  key: string,
): number | undefined {
  const value = rec[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}
