// Catalog-driven selection of the model a throwaway text request runs on
// (prompt enhancement, composer predictions, and a provider's default helper
// model). The selected chat provider's own fast/low-effort model wins when its
// catalog advertises one; otherwise the request falls back to the chat model at
// the lowest effort it supports. No provider/model id is hardcoded here.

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

/** Names of a provider's dedicated small/fast helper models. */
const FAST_MODEL_PATTERN =
  /(?:^|[^a-z0-9])(?:haiku|mini|flash|nano|lite|luna|fast|small|turbo|instant)(?:[^a-z0-9]|$)/i;

/**
 * Effort setting ids each provider's CLI accepts even when a built-in catalog
 * entry carries no per-model settings metadata. Providers whose effort lives
 * only in a per-model variant (OpenCode) are intentionally omitted.
 */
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

// Ordered from the least reasoning effort to the most. Providers name their
// off/minimal levels differently, so check every known low token first.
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

/** True when a catalog model is a provider's small/fast helper model. */
export function isFastHelperModel(model: AgentModel): boolean {
  return FAST_MODEL_PATTERN.test(`${nativeOf(model)} ${model.id} ${model.name}`);
}

/** The lowest effort option a model's effort select advertises. */
export function lowestEffortForSetting(
  setting: NonNullable<ReturnType<typeof modelEffortSetting>>,
): string | undefined {
  const values = setting.options.map((option) => option.value);
  if (values.length === 0) return undefined;
  return LOW_EFFORT_PRIORITY.find((value) => values.includes(value)) ?? values[0];
}

/** Family prefix used to prefer a fast sibling of the selected model. */
function familyKey(model: AgentModel): string {
  const native = nativeOf(model).toLowerCase();
  const slash = native.indexOf("/");
  const base = slash >= 0 ? native.slice(slash + 1) : native;
  const match = base.match(/^[a-z]+(?:[-.][0-9]+(?:\.[0-9]+)?)?/);
  return match?.[0] ?? base;
}

/** The catalog entry the user has selected, when the catalog knows it. */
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
  // Moving Claude aliases (`sonnet`, `opus`, `haiku`) stay aliases until the
  // CLI advertises them.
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

/** A provider's dedicated fast model, preferring a sibling of the chat model. */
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
      // An advertised effort select without options means the catalog has no
      // usable levels; do not guess a value the model may reject.
      return value ? { [setting.id]: value } : undefined;
    }
  }
  const settingId = PROVIDER_EFFORT_SETTING[harness];
  return settingId ? { [settingId]: "low" } : undefined;
}

/**
 * The model a throwaway text request should use for the selected provider and
 * chat model: the provider's fast/low-effort model when its catalog has one,
 * otherwise the chat model itself at its lowest effort.
 */
export function fastTextModelRequest(
  input: TextModelRequestInput,
): TextModelRequest {
  const catalog = modelsFor(input.harness, input.providerAccountId);
  const selected = selectedModel(input.harness, input.model, catalog);
  const fast = pickFastModel(catalog, selected);
  const chosen = fast ?? selected;
  const requestedNative = input.model?.trim()
    ? nativeModelId(input.model).trim()
    : "";
  const model = chosen
    ? nativeModelId(chosen).trim() || undefined
    : requestedNative || undefined;
  const modelSettings = lowEffortSettings(chosen, input.harness);
  return {
    ...(model ? { model } : {}),
    ...(modelSettings ? { modelSettings } : {}),
  };
}

/**
 * The native id an adapter should use when its caller requested no model:
 * the provider's fast model, else its catalog default. Undefined when the
 * catalog has neither, letting the CLI pick its own default.
 */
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
