export const ULTRAFAST_TIER = "ultrafast";
export const DEFAULT_TIER = "default";
export const FAST_TIER = "fast";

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
  if ("serviceTier" in patch) {
    delete next.fast;
  }
  return next;
}

// EXTERNAL(Codex): Omitting serviceTier on a live Codex thread that was running ultrafast lets
// Codex keep ultrafast on resume, so resetting to Standard requires sending "default"
// explicitly on the wire.
export function resolveTurnServiceTier(input: {
  requested?: string;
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
  if (input.liveTier === ULTRAFAST_TIER) {
    return { serviceTier: DEFAULT_TIER, explicitDefault: true };
  }
  return { serviceTier: requested, explicitDefault: false };
}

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

const SPEED_DESCRIPTIONS = {
  standard: "Default speed",
  fast: "Faster responses, more usage",
  ultrafast: "The fastest available responses for latency-sensitive work.",
};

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
