import { findModel, MODELS, nativeModelId } from "../../sessions/model/models";

/**
 * Published list prices for models whose provider bills per token. Rates are
 * USD per token; the literals below are authored per million because that is
 * how every provider publishes them.
 *
 * Only models with a rate verified on an official pricing page are listed.
 * Anything else resolves to null and the page shows "Pricing unavailable".
 */
export type ModelPricing = {
  provider: string;
  nativeId: string;
  /** USD per uncached input token. */
  input: number;
  /** USD per output token. */
  output: number;
  /** USD per cache-read token, when the provider prices cache reads. */
  cacheRead?: number;
  /** USD per cache-write token, when the provider bills writes separately. */
  cacheWrite?: number;
  /** Provider reports cached tokens inside `inputTokens` rather than beside it. */
  inputIncludesCache?: boolean;
  /** Date the listed rates were verified against the official page. */
  effectiveFrom: string;
  source: string;
  /** Caveat such as a long-context tier beyond the listed base rate. */
  note?: string;
};

export const EFFECTIVE_FROM = "2026-11-03";

const ANTHROPIC_PRICING = "https://claude.com/pricing";
const OPENAI_PRICING = "https://developers.openai.com/api/docs/pricing";
const XAI_PRICING = "https://docs.x.ai/docs/models";
const GOOGLE_PRICING = "https://aistudio.google.com/pricing";

type Rates = {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
};

function entry(
  provider: string,
  nativeId: string,
  rates: Rates,
  source: string,
  extra?: Pick<ModelPricing, "inputIncludesCache" | "note">,
): ModelPricing {
  return {
    provider,
    nativeId,
    input: rates.input / 1_000_000,
    output: rates.output / 1_000_000,
    ...(rates.cacheRead != null
      ? { cacheRead: rates.cacheRead / 1_000_000 }
      : {}),
    ...(rates.cacheWrite != null
      ? { cacheWrite: rates.cacheWrite / 1_000_000 }
      : {}),
    effectiveFrom: EFFECTIVE_FROM,
    source,
    ...extra,
  };
}

const LONG_CONTEXT_272K =
  "Base tier; requests above 272K input tokens are priced higher.";
const LONG_PROMPT_200K =
  "Base tier; prompts above 200K input tokens are priced higher.";

export const MODEL_PRICING: ModelPricing[] = [
  // Anthropic. Cache write uses the 5-minute TTL column; the 1-hour column
  // matches it on every model listed here.
  entry(
    "claude",
    "claude-fable-5",
    { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 },
    ANTHROPIC_PRICING,
  ),
  entry(
    "claude",
    "claude-fable-5-1",
    { input: 10, output: 50, cacheRead: 0.25, cacheWrite: 12.5 },
    ANTHROPIC_PRICING,
  ),
  entry(
    "claude",
    "claude-opus-5-5",
    { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
    ANTHROPIC_PRICING,
  ),
  ...["claude-opus-5", "claude-opus-4-8", "claude-opus-4-7", "claude-opus-4-6", "claude-opus-4-5"].map(
    (nativeId) =>
      entry(
        "claude",
        nativeId,
        { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
        ANTHROPIC_PRICING,
      ),
  ),
  entry(
    "claude",
    "claude-sonnet-5-5",
    { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
    ANTHROPIC_PRICING,
  ),
  entry(
    "claude",
    "claude-sonnet-5",
    { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
    ANTHROPIC_PRICING,
  ),
  entry(
    "claude",
    "claude-sonnet-4-6",
    { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
    ANTHROPIC_PRICING,
  ),
  entry(
    "claude",
    "claude-haiku-4-5",
    { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
    ANTHROPIC_PRICING,
  ),

  // OpenAI. Cached tokens are a subset of `inputTokens` and writes carry no
  // separate price.
  ...(
    [
      ["gpt-5.5", 5, 1, 30, LONG_CONTEXT_272K],
      ["gpt-5.4", 2.5, 0.5, 15, LONG_CONTEXT_272K],
      ["gpt-5.4-mini", 0.75, 0.075, 4.5],
      ["gpt-5.4-nano", 0.2, 0.02, 1.25],
      ["gpt-5.2", 1.75, 0.175, 14],
      ["gpt-5.1", 1.25, 0.125, 10],
      ["gpt-5", 1.25, 0.125, 10],
      ["gpt-5-mini", 0.25, 0.025, 2],
      ["gpt-5-nano", 0.05, 0.005, 0.4],
    ] as const
  ).map(([nativeId, input, cacheRead, output, note]) =>
    entry(
      "codex",
      nativeId,
      { input, output, cacheRead },
      OPENAI_PRICING,
      { inputIncludesCache: true, ...(note ? { note } : {}) },
    ),
  ),

  // xAI publishes a base tier and a higher long-prompt tier.
  entry(
    "grok",
    "grok-4.6",
    { input: 2, output: 6, cacheRead: 0.5 },
    XAI_PRICING,
    { note: LONG_PROMPT_200K },
  ),
  entry(
    "grok",
    "grok-4.5",
    { input: 2, output: 6, cacheRead: 0.3 },
    XAI_PRICING,
    { note: LONG_PROMPT_200K },
  ),

  // Gemini through Antigravity.
  entry(
    "antigravity",
    "gemini-3.8-flash",
    { input: 0.75, output: 3.75, cacheRead: 0.075 },
    GOOGLE_PRICING,
  ),
  entry(
    "antigravity",
    "gemini-3.6-flash",
    { input: 0.75, output: 3.75, cacheRead: 0.075 },
    GOOGLE_PRICING,
  ),
  entry(
    "antigravity",
    "gemini-3.1-flash-lite",
    { input: 0.25, output: 1.5, cacheRead: 0.025 },
    GOOGLE_PRICING,
  ),
  entry(
    "antigravity",
    "gemini-3.1-pro-preview",
    { input: 2, output: 12, cacheRead: 0.2 },
    GOOGLE_PRICING,
  ),
];

export const COST_DISCLAIMER =
  "API list-price equivalent (estimate), not actual billed spend.";

const PRICING_BY_KEY = new Map(
  MODEL_PRICING.map((pricing) => [
    `${pricing.provider}\u0000${pricing.nativeId}`,
    pricing,
  ]),
);

const BUNDLED_BY_ID = new Map(MODELS.map((model) => [model.id, model]));

const REASONING_VARIANT = /-(high|medium|low|minimal)$/;

/**
 * Pricing for a turn's provider + model id. App ids resolve to native ids the
 * same way the CLI does: live catalog first, bundled catalog second, then the
 * provider's naming convention. A moving alias prices only when the live
 * catalog names its `aliasTarget`; otherwise the rate is unknown.
 */
export function resolveModelPricing(
  provider: string,
  modelId: string,
): ModelPricing | null {
  const id = provider.trim().toLowerCase();
  const trimmed = modelId.trim();
  if (!id || !trimmed) return null;
  const colon = trimmed.indexOf(":");
  const key = `${id}:${colon >= 0 ? trimmed.slice(colon + 1) : trimmed}`;
  const known = findModel(key) ?? BUNDLED_BY_ID.get(key);
  const native = known
    ? known.aliasTarget ?? nativeModelId(known)
    : nativeModelId(key);
  const exact = PRICING_BY_KEY.get(`${id}\u0000${native}`);
  if (exact) return exact;
  // A provider may append the reasoning effort to a model id (Antigravity does
  // this for every reasoning model); the published rate is the base model's.
  const base = native.replace(REASONING_VARIANT, "");
  if (base !== native) {
    return PRICING_BY_KEY.get(`${id}\u0000${base}`) ?? null;
  }
  return null;
}

const PER_MILLION = 1_000_000;

/** A one-line rate summary for a tooltip, including the cache columns. */
export function formatModelRates(pricing: ModelPricing): string {
  const perMillion = (value: number) =>
    `$${(value * PER_MILLION).toLocaleString("en-US", {
      maximumFractionDigits: 4,
    })}`;
  const parts = [
    `in ${perMillion(pricing.input)}`,
    `out ${perMillion(pricing.output)}`,
  ];
  if (pricing.cacheRead != null) {
    parts.push(`cache read ${perMillion(pricing.cacheRead)}`);
  }
  if (pricing.cacheWrite != null) {
    parts.push(`cache write ${perMillion(pricing.cacheWrite)}`);
  }
  return `${parts.join(" · ")} /M tokens`;
}

/** Read-time estimate: raw tokens × the current catalog rates. */
export function estimateCost(
  totals: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
  },
  pricing: ModelPricing,
): number | null {
  const input = Math.max(0, totals.input);
  const cacheRead = Math.max(0, totals.cacheRead);
  const cacheWrite = Math.max(0, totals.cacheWrite);
  const uncachedInput = pricing.inputIncludesCache
    ? Math.max(0, input - cacheRead)
    : input;
  let cost =
    uncachedInput * pricing.input + Math.max(0, totals.output) * pricing.output;
  if (cacheRead > 0) {
    if (pricing.cacheRead == null) return null;
    cost += cacheRead * pricing.cacheRead;
  }
  if (!pricing.inputIncludesCache && cacheWrite > 0) {
    if (pricing.cacheWrite == null) return null;
    cost += cacheWrite * pricing.cacheWrite;
  }
  return cost;
}

export function formatUsd(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "$0.00";
  const digits = value < 0.01 ? 4 : 2;
  return `$${value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}
