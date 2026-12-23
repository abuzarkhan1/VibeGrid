import type { HarnessId } from "./session";
import {
  defaultModelId,
  modelsFor,
  modelEffortSetting,
  nativeModelId,
  type AgentModel,
} from "./models";

export interface TextModelRequestInput {
  readonly harness: HarnessId;
  readonly model?: string;
  readonly modelSettings?: Record<string, string>;
  readonly providerAccountId?: string;
}

export interface TextModelRequest {
  readonly model?: string;
  readonly modelSettings?: Record<string, string>;
}

const FAST_MODEL_PATTERN =
  /(?:^|[^a-z0-9])(?:haiku|mini|flash|nano|lite|luna|fast|small|turbo|instant)(?:[^a-z0-9]|$)/i;

// EXTERNAL(OpenCode): OpenCode configures effort via per-model variants rather than a
// standalone CLI effort setting ID, so it must be omitted from the top-level CLI effort-setting
// map.
const PROVIDER_EFFORT_SETTING: Partial<Record<HarnessId, string>> = {
  claude: "effort",
  codex: "reasoningEffort",
  cursor: "effort",
  grok: "effort",
  pi: "thinking",
  omp: "thinking",
  devin: "effort",
  minimax: "effort",
};

const LOW_EFFORT_PRIORITY = [
  "off",
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
];

function nativeOf(model: AgentModel): string {
  if (model.nativeId !== undefined) return model.nativeId;
  const colon = model.id.indexOf(":");
  return colon >= 0 ? model.id.slice(colon + 1) : model.id;
}

export function isFastHelperModel(model: AgentModel): boolean {
  return FAST_MODEL_PATTERN.test(`${nativeOf(model)} ${model.id} ${model.name}`);
}

export function lowestEffortForSetting(
  setting: NonNullable<ReturnType<typeof modelEffortSetting>>,
): string | undefined {
  const values = setting.options.map((option) => option.value);
  if (values.length === 0) return undefined;
  return LOW_EFFORT_PRIORITY.find((value) => values.includes(value)) ?? values[0];
}

function familyKey(model: AgentModel): string {
  const native = nativeOf(model).toLowerCase();
  const slash = native.indexOf("/");
  const base = slash >= 0 ? native.slice(slash + 1) : native;
  const match = base.match(/^[a-z]+(?:[-.][0-9]+(?:\.[0-9]+)?)?/);
  return match?.[0] ?? base;
}

function selectedModel(
  harness: HarnessId,
  requested: string | undefined,
  catalog: ReadonlyArray<AgentModel>,
): AgentModel | undefined {
  const trimmed = requested?.trim();
  if (!trimmed) return undefined;
  const exact = catalog.find(
    (model) => model.id === trimmed || nativeOf(model) === trimmed,
  );
  if (exact) return exact;
  if (harness === "claude") {
    const slug = trimmed.startsWith("claude:")
      ? trimmed.slice("claude:".length)
      : trimmed;
    if (/^(opus|sonnet|haiku)$/.test(slug)) {
      return {
        id: `claude:${slug}`,
        harness,
        name: `Claude ${slug.charAt(0).toUpperCase()}${slug.slice(1)}`,
        nativeId: slug,
      };
    }
  }
  return undefined;
}

export function pickFastModel(
  catalog: ReadonlyArray<AgentModel>,
  selected?: AgentModel,
): AgentModel | undefined {
  const fast = catalog.filter(isFastHelperModel);
  if (fast.length === 0) return undefined;
  if (!selected) return fast[0];
  const sameProvider = (model: AgentModel) =>
    Boolean(selected.provider?.id && model.provider?.id === selected.provider.id);
  const family = familyKey(selected);
  const providerFamily = fast.find(
    (model) => sameProvider(model) && familyKey(model) === family,
  );
  if (providerFamily) return providerFamily;
  const sameFamily = fast.find((model) => familyKey(model) === family);
  if (sameFamily) return sameFamily;
  const provider = fast.find(sameProvider);
  if (provider) return provider;
  return fast[0];
}

function lowEffortSettings(
  model: AgentModel | undefined,
  harness: HarnessId,
): Record<string, string> | undefined {
  if (model) {
    const setting = modelEffortSetting(model);
    if (setting) {
      const value = lowestEffortForSetting(setting);
      return value ? { [setting.id]: value } : undefined;
    }
  }
  const settingId = PROVIDER_EFFORT_SETTING[harness];
  return settingId ? { [settingId]: "low" } : undefined;
}

export function fastTextModelRequest(input: TextModelRequestInput): TextModelRequest {
  return resolveTextModel(input, true);
}

export function selectedTextModelRequest(input: TextModelRequestInput): TextModelRequest {
  return resolveTextModel(input, !input.model?.trim());
}

function resolveTextModel(
  input: TextModelRequestInput,
  preferFast: boolean,
): TextModelRequest {
  const catalog = modelsFor(input.harness, input.providerAccountId);
  const selected = selectedModel(input.harness, input.model, catalog);
  const fast = preferFast ? pickFastModel(catalog, selected) : undefined;
  const chosen = fast ?? selected;
  const requested = input.model?.trim() ?? "";
  // A native ID can contain a colon (e.g. OpenRouter's :free suffix).
  const requestedNative =
    !preferFast && !requested.startsWith(input.harness + ":")
      ? requested
      : nativeModelId(requested).trim();
  const model = chosen
    ? nativeModelId(chosen).trim() || undefined
    : requestedNative || undefined;
  const modelSettings = lowEffortSettings(chosen, input.harness);
  return {
    ...(model ? { model } : {}),
    ...(modelSettings ? { modelSettings } : {}),
  };
}

export function defaultTextModelId(
  harness: HarnessId,
  accountId?: string,
): string | undefined {
  const catalog = modelsFor(harness, accountId);
  const fast = pickFastModel(catalog);
  if (fast) return nativeModelId(fast).trim() || undefined;
  const defaultId = defaultModelId(harness, accountId);
  const fallback =
    catalog.find((model) => model.id === defaultId) ?? catalog[0];
  return fallback ? nativeModelId(fallback).trim() || undefined : undefined;
}
