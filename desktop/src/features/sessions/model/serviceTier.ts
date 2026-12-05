/**
 * Pure Codex service-tier rules, adapted from a reference implementation:
 * - `resolveCodexServiceTier` (apps/server/src/codexServiceTier.ts)
 * - the codex branch of `buildNextProviderOptions` (apps/web/src/providerModelOptions.ts)
 * - the model-switch reset `switchingAwayFromUltrafast`
 *   (apps/server/src/codexAppServerManager.ts)
 * - the unsupported-ultrafast downgrade (apps/web/src/components/chat/composerProviderRegistry.tsx)
 *
 * Ultrafast is a Codex `serviceTier` literal, not a separate model. It is
 * model-scoped and account-gated: a model that does not advertise the tier
 * must never receive it, and a model switch must not silently inherit it.
 *
 * VibeGrid keeps its explicit-default convention: Standard is the value
 * `"default"` in settings, and the protocol builders omit it unless a reset
 * must actually reach Codex (see `resolveTurnServiceTier`).
 */

export const ULTRAFAST_TIER = "ultrafast";
export const DEFAULT_TIER = "default";
export const FAST_TIER = "fast";

/**
 * Normalize a requested tier against the target model's advertised tiers.
 *
 * - unsupported `ultrafast` downgrades to Standard (`"default"`);
 * - a model switch away from ultrafast resets an inherited ultrafast to
 *   Standard, even when the new model also advertises the tier (the user
 *   must pick it again explicitly);
 * - an omitted tier preserves Codex's current speed (`undefined`), except
 *   when the model-switch reset applies;
 * - every other tier passes through untouched.
 *
 * `modelChanged` must only be true when the requested value is inherited
 * from a previous model, not when the user explicitly re-picked the tier
 * for the new model.
 */
export function normalizeServiceTier(
  requested: string | undefined,
  modelTiers: readonly string[],
  modelChanged: boolean,
  previousTier: string | undefined,
): string | undefined {
  const tier = requested?.trim();
  if (tier) {
    if (tier === ULTRAFAST_TIER && !modelTiers.includes(ULTRAFAST_TIER)) {
      return DEFAULT_TIER;
    }
    if (
      tier === ULTRAFAST_TIER &&
      modelChanged &&
      previousTier === ULTRAFAST_TIER
    ) {
      return DEFAULT_TIER;
    }
    return tier;
  }
  if (modelChanged && previousTier === ULTRAFAST_TIER) {
    return DEFAULT_TIER;
  }
  return undefined;
}

/**
 * VibeGrid's `switchingAwayFromUltrafast`: the live context runs ultrafast and
 * the turn targets a different model. Ultrafast is model-scoped, so the turn
 * must not inherit it silently.
 */
export function switchingAwayFromUltrafast(input: {
  previousTier?: string;
  previousModel?: string;
  nextModel?: string;
}): boolean {
  return (
    input.previousTier === ULTRAFAST_TIER &&
    input.nextModel !== undefined &&
    input.nextModel !== input.previousModel
  );
}

/**
 * The tier a Codex turn should carry, from a settings record. An omitted
 * tier preserves the current speed; the legacy `fast` toggle maps to an
 * explicit Standard/Fast; `ultrafast` wins over any legacy toggle.
 */
export function resolveCodexServiceTier(
  modelSettings?: Record<string, string>,
): string | undefined {
  const tier = modelSettings?.serviceTier?.trim();
  if (tier === ULTRAFAST_TIER) return ULTRAFAST_TIER;
  const fast = modelSettings?.fast?.trim();
  if (fast === "true") return FAST_TIER;
  if (fast === "false") return DEFAULT_TIER;
  return tier || undefined;
}

/**
 * The codex branch of VibeGrid's `buildNextProviderOptions`: a Fast control
 * patch selects a speed explicitly (Standard or Fast) and strips any
 * service tier; an ultrafast result strips the legacy Fast toggle. VibeGrid
 * expresses Codex speed through `serviceTier` alone, so the Fast toggle is
 * folded into it.
 */
export function buildNextCodexSettings(
  current: Record<string, string> | undefined,
  patch: Record<string, string>,
): Record<string, string> {
  const next = { ...current, ...patch };
  if ("fast" in patch) {
    const fast = patch.fast === "true";
    delete next.fast;
    next.serviceTier = fast ? FAST_TIER : DEFAULT_TIER;
    return next;
  }
  // Every serviceTier pick is an explicit speed (Standard/Fast/Ultrafast),
  // so the legacy fast toggle must not shadow it.
  if ("serviceTier" in patch) {
    delete next.fast;
  }
  return next;
}

/**
 * The wire decision for one turn on a live Codex thread. Combines the
 * unsupported downgrade with the model-switch reset and returns whether the
 * Standard value must be sent explicitly (`"default"` is normally omitted,
 * but a reset that stays omitted would let Codex keep Ultrafast on resume).
 */
export function resolveTurnServiceTier(input: {
  requested?: string;
  /** Advertised tier ids; `undefined` when the catalog is unknown (pass through). */
  modelTiers?: readonly string[];
  liveTier?: string;
  liveModel?: string;
  model?: string;
}): { serviceTier?: string; explicitDefault: boolean } {
  const requested = input.requested?.trim() || undefined;
  if (requested === ULTRAFAST_TIER) {
    if (input.modelTiers && !input.modelTiers.includes(ULTRAFAST_TIER)) {
      return { serviceTier: DEFAULT_TIER, explicitDefault: true };
    }
    return { serviceTier: ULTRAFAST_TIER, explicitDefault: false };
  }
  if (requested && requested !== DEFAULT_TIER) {
    return { serviceTier: requested, explicitDefault: false };
  }
  // Omitted or explicit Standard: a live ultrafast thread must actually
  // return to Standard, whether the model changed or the user picked it.
  if (input.liveTier === ULTRAFAST_TIER) {
    return { serviceTier: DEFAULT_TIER, explicitDefault: true };
  }
  return { serviceTier: requested, explicitDefault: false };
}

/** Catalog tier ids a model advertises (Standard excluded), from its settings. */
export function advertisedTiers(
  settings: readonly { id: string; options: readonly { value: string }[] }[]
    | undefined,
): string[] {
  const tier = settings?.find((setting) => setting.id === "serviceTier");
  return (tier?.options ?? [])
    .map((option) => option.value)
    .filter((value) => value !== DEFAULT_TIER);
}

export type SpeedTierOption = {
  value: string;
  label: string;
  description: string;
};

/** VibeGrid's locale fallbacks for the Speed menu (chat:speed*Description). */
const SPEED_DESCRIPTIONS = {
  standard: "Default speed",
  fast: "Faster responses, more usage",
  ultrafast: "The fastest available responses for latency-sensitive work.",
};

/**
 * The Standard/Fast/Ultrafast Speed trio for a Codex serviceTier setting that
 * advertises ultrafast (VibeGrid ComposerUltrafastMenu). Fast is omitted when
 * the model does not support it — Ultrafast-only models keep Standard.
 * Returns null for settings without ultrafast, which keep the generic select.
 * Unknown extra tiers pass through after the trio.
 */
export function speedTierOptions(setting: {
  id: string;
  options: readonly { value: string; label: string; description?: string }[];
}): SpeedTierOption[] | null {
  if (setting.id !== "serviceTier") return null;
  const ultrafast = setting.options.find(
    (option) => option.value === ULTRAFAST_TIER,
  );
  if (!ultrafast) return null;
  const standard = setting.options.find(
    (option) => option.value === DEFAULT_TIER,
  );
  const fast = setting.options.find(
    (option) => option.value === FAST_TIER || option.value === "priority",
  );
  const trio: SpeedTierOption[] = [
    {
      value: DEFAULT_TIER,
      label: standard?.label ?? "Standard",
      description: standard?.description ?? SPEED_DESCRIPTIONS.standard,
    },
  ];
  if (fast) {
    trio.push({
      value: fast.value,
      label: fast.label,
      description: fast.description ?? SPEED_DESCRIPTIONS.fast,
    });
  }
  trio.push({
    value: ULTRAFAST_TIER,
    label: ultrafast.label,
    description: ultrafast.description ?? SPEED_DESCRIPTIONS.ultrafast,
  });
  for (const option of setting.options) {
    if (
      option.value !== DEFAULT_TIER &&
      option.value !== ULTRAFAST_TIER &&
      option.value !== fast?.value
    ) {
      trio.push({
        value: option.value,
        label: option.label,
        description: option.description ?? "",
      });
    }
  }
  return trio;
}
