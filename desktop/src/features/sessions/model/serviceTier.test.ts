import { describe, expect, it } from "vitest";
import {
  buildThreadStartParams,
  buildTurnStartParams,
} from "../../../integrations/harness/providers/codex/codexProtocol";
import {
  buildNextCodexSettings,
  normalizeServiceTier,
  resolveCodexServiceTier,
  resolveTurnServiceTier,
  speedTierOptions,
  switchingAwayFromUltrafast,
} from "./serviceTier";

describe("normalizeServiceTier", () => {
  const tiers = ["fast", "ultrafast"];

  it("keeps an explicit ultrafast pick on a model that advertises it", () => {
    expect(normalizeServiceTier("ultrafast", tiers, false, undefined)).toBe(
      "ultrafast",
    );
    expect(normalizeServiceTier("ultrafast", tiers, false, "default")).toBe(
      "ultrafast",
    );
  });

  it("downgrades ultrafast to Standard when the model does not advertise it", () => {
    expect(normalizeServiceTier("ultrafast", ["fast"], false, "ultrafast")).toBe(
      "default",
    );
    expect(normalizeServiceTier("ultrafast", [], false, undefined)).toBe(
      "default",
    );
    // A model switch onto an unsupported model downgrades too.
    expect(normalizeServiceTier("ultrafast", [], true, "ultrafast")).toBe(
      "default",
    );
  });

  it("resets an inherited ultrafast to Standard when the model changes", () => {
    // Ultrafast is model-scoped: a new model must not silently inherit it,
    // even when the new model also advertises the tier.
    expect(normalizeServiceTier("ultrafast", tiers, true, "ultrafast")).toBe(
      "default",
    );
    expect(normalizeServiceTier(undefined, tiers, true, "ultrafast")).toBe(
      "default",
    );
    expect(normalizeServiceTier("", tiers, true, "ultrafast")).toBe("default");
  });

  it("keeps an explicit non-ultrafast tier across a model change", () => {
    expect(normalizeServiceTier("fast", tiers, true, "ultrafast")).toBe("fast");
    expect(normalizeServiceTier("default", tiers, true, "ultrafast")).toBe(
      "default",
    );
  });

  it("preserves the current speed when the tier is omitted and no reset applies", () => {
    expect(normalizeServiceTier(undefined, tiers, false, "ultrafast")).toBeUndefined();
    expect(normalizeServiceTier(undefined, tiers, false, undefined)).toBeUndefined();
    expect(normalizeServiceTier("  ", tiers, true, "fast")).toBeUndefined();
    // A model switch without a previous ultrafast keeps the omission.
    expect(normalizeServiceTier(undefined, tiers, true, "fast")).toBeUndefined();
    expect(normalizeServiceTier(undefined, tiers, true, undefined)).toBeUndefined();
  });

  it("passes unknown tiers through untouched", () => {
    expect(normalizeServiceTier("priority", tiers, false, undefined)).toBe(
      "priority",
    );
    expect(normalizeServiceTier("custom-tier", [], false, undefined)).toBe(
      "custom-tier",
    );
    expect(normalizeServiceTier("default", tiers, false, undefined)).toBe(
      "default",
    );
  });

  it("trims whitespace around the requested tier", () => {
    expect(normalizeServiceTier(" ultrafast ", tiers, false, undefined)).toBe(
      "ultrafast",
    );
    expect(normalizeServiceTier(" ultrafast ", [], false, undefined)).toBe(
      "default",
    );
  });
});

describe("switchingAwayFromUltrafast", () => {
  it("detects a model switch while the live tier is ultrafast", () => {
    expect(
      switchingAwayFromUltrafast({
        previousTier: "ultrafast",
        previousModel: "gpt-5.6-sol",
        nextModel: "gpt-5.6-terra",
      }),
    ).toBe(true);
  });

  it("ignores same-model turns, other tiers and unknown models", () => {
    expect(
      switchingAwayFromUltrafast({
        previousTier: "ultrafast",
        previousModel: "gpt-5.6-sol",
        nextModel: "gpt-5.6-sol",
      }),
    ).toBe(false);
    expect(
      switchingAwayFromUltrafast({
        previousTier: "fast",
        previousModel: "gpt-5.6-sol",
        nextModel: "gpt-5.6-terra",
      }),
    ).toBe(false);
    expect(
      switchingAwayFromUltrafast({
        previousTier: "ultrafast",
        previousModel: "gpt-5.6-sol",
      }),
    ).toBe(false);
    expect(switchingAwayFromUltrafast({})).toBe(false);
  });
});

describe("resolveCodexServiceTier", () => {
  it("returns ultrafast when the settings request it", () => {
    expect(resolveCodexServiceTier({ serviceTier: "ultrafast" })).toBe(
      "ultrafast",
    );
    expect(
      resolveCodexServiceTier({ serviceTier: "ultrafast", fast: "true" }),
    ).toBe("ultrafast");
  });

  it("maps the legacy fast toggle to an explicit speed", () => {
    expect(resolveCodexServiceTier({ fast: "true" })).toBe("fast");
    expect(resolveCodexServiceTier({ fast: "false" })).toBe("default");
  });

  it("passes other tiers through, including explicit default", () => {
    expect(resolveCodexServiceTier({ serviceTier: "fast" })).toBe("fast");
    expect(resolveCodexServiceTier({ serviceTier: "priority" })).toBe(
      "priority",
    );
    expect(resolveCodexServiceTier({ serviceTier: "default" })).toBe("default");
  });

  it("omits the tier when nothing is selected", () => {
    expect(resolveCodexServiceTier(undefined)).toBeUndefined();
    expect(resolveCodexServiceTier({})).toBeUndefined();
    expect(resolveCodexServiceTier({ serviceTier: "  " })).toBeUndefined();
  });
});

describe("buildNextCodexSettings (mutual exclusion)", () => {
  it("strips serviceTier when a fast control patch selects a speed explicitly", () => {
    expect(
      buildNextCodexSettings(
        { serviceTier: "ultrafast", reasoningEffort: "high" },
        { fast: "true" },
      ),
    ).toEqual({ reasoningEffort: "high", serviceTier: "fast" });
    expect(
      buildNextCodexSettings({ serviceTier: "ultrafast" }, { fast: "false" }),
    ).toEqual({ serviceTier: "default" });
  });

  it("strips the legacy fast toggle when ultrafast is selected", () => {
    expect(
      buildNextCodexSettings({ fast: "true" }, { serviceTier: "ultrafast" }),
    ).toEqual({ serviceTier: "ultrafast" });
    expect(
      buildNextCodexSettings(
        { fast: "false", reasoningEffort: "low" },
        { serviceTier: "ultrafast" },
      ),
    ).toEqual({ serviceTier: "ultrafast", reasoningEffort: "low" });
  });

  it("strips the legacy fast toggle on any explicit speed pick", () => {
    expect(
      buildNextCodexSettings({ fast: "true" }, { serviceTier: "default" }),
    ).toEqual({ serviceTier: "default" });
    expect(
      buildNextCodexSettings({ fast: "true" }, { serviceTier: "fast" }),
    ).toEqual({ serviceTier: "fast" });
  });

  it("keeps other patches additive", () => {
    expect(
      buildNextCodexSettings({ serviceTier: "fast" }, { reasoningEffort: "high" }),
    ).toEqual({ serviceTier: "fast", reasoningEffort: "high" });
    expect(buildNextCodexSettings(undefined, { serviceTier: "fast" })).toEqual({
      serviceTier: "fast",
    });
  });
});

describe("protocol reset flag (explicit-default consistency)", () => {
  it("still omits Standard by default", () => {
    const thread = buildThreadStartParams({
      cwd: "/tmp/p",
      runtimeMode: "supervised",
      serviceTier: "default",
    });
    expect(thread.serviceTier).toBeUndefined();
    const turn = buildTurnStartParams({
      threadId: "t",
      runtimeMode: "supervised",
      serviceTier: "default",
    });
    expect(turn.serviceTier).toBeUndefined();
  });

  it("sends Standard explicitly when resetting a live ultrafast thread", () => {
    const thread = buildThreadStartParams({
      cwd: "/tmp/p",
      runtimeMode: "supervised",
      serviceTier: "default",
      resetServiceTier: true,
    });
    expect(thread.serviceTier).toBe("default");
    const turn = buildTurnStartParams({
      threadId: "t",
      runtimeMode: "supervised",
      serviceTier: "default",
      resetServiceTier: true,
    });
    expect(turn.serviceTier).toBe("default");
  });

  it("keeps non-default tiers regardless of the flag", () => {
    const turn = buildTurnStartParams({
      threadId: "t",
      runtimeMode: "supervised",
      serviceTier: "ultrafast",
    });
    expect(turn.serviceTier).toBe("ultrafast");
  });
});

describe("speedTierOptions (Speed trio)", () => {
  const setting = {
    id: "serviceTier",
    options: [
      { value: "default", label: "Standard" },
      { value: "fast", label: "Fast", description: "Catalog fast hint" },
      {
        value: "ultrafast",
        label: "Ultrafast",
        description: "Catalog ultrafast hint",
      },
    ],
  };

  it("builds Standard/Fast/Ultrafast with catalog descriptions", () => {
    expect(speedTierOptions(setting)).toEqual([
      { value: "default", label: "Standard", description: "Default speed" },
      { value: "fast", label: "Fast", description: "Catalog fast hint" },
      {
        value: "ultrafast",
        label: "Ultrafast",
        description: "Catalog ultrafast hint",
      },
    ]);
  });

  it("omits Fast for ultrafast-only models but keeps Standard", () => {
    const options = speedTierOptions({
      id: "serviceTier",
      options: [
        { value: "default", label: "Standard" },
        { value: "ultrafast", label: "Ultrafast" },
      ],
    });
    expect(options?.map((option) => option.value)).toEqual([
      "default",
      "ultrafast",
    ]);
    expect(options?.[1].description).toBe(
      "The fastest available responses for latency-sensitive work.",
    );
  });

  it("treats the priority tier as Fast", () => {
    const options = speedTierOptions({
      id: "serviceTier",
      options: [
        { value: "default", label: "Standard" },
        { value: "priority", label: "Fast" },
        { value: "ultrafast", label: "Ultrafast" },
      ],
    });
    expect(options?.map((option) => option.value)).toEqual([
      "default",
      "priority",
      "ultrafast",
    ]);
  });

  it("returns null without ultrafast and passes unknown tiers through", () => {
    expect(
      speedTierOptions({
        id: "serviceTier",
        options: [
          { value: "default", label: "Standard" },
          { value: "fast", label: "Fast" },
        ],
      }),
    ).toBeNull();
    expect(speedTierOptions({ id: "effort", options: [] })).toBeNull();
    const options = speedTierOptions({
      id: "serviceTier",
      options: [
        { value: "default", label: "Standard" },
        { value: "ultrafast", label: "Ultrafast" },
        { value: "custom", label: "Custom" },
      ],
    });
    expect(options?.map((option) => option.value)).toEqual([
      "default",
      "ultrafast",
      "custom",
    ]);
  });
});

describe("resolveTurnServiceTier (runtime wire decision)", () => {
  const tiers = ["fast", "ultrafast"];

  it("sends ultrafast when requested and supported", () => {
    expect(
      resolveTurnServiceTier({
        requested: "ultrafast",
        modelTiers: tiers,
        liveTier: "default",
        liveModel: "m1",
        model: "m1",
      }),
    ).toEqual({ serviceTier: "ultrafast", explicitDefault: false });
  });

  it("downgrades an unsupported ultrafast request to an explicit Standard", () => {
    expect(
      resolveTurnServiceTier({
        requested: "ultrafast",
        modelTiers: ["fast"],
        liveTier: "ultrafast",
        liveModel: "m1",
        model: "m2",
      }),
    ).toEqual({ serviceTier: "default", explicitDefault: true });
  });

  it("resets to an explicit Standard when a model switch would inherit ultrafast", () => {
    expect(
      resolveTurnServiceTier({
        requested: undefined,
        modelTiers: tiers,
        liveTier: "ultrafast",
        liveModel: "m1",
        model: "m2",
      }),
    ).toEqual({ serviceTier: "default", explicitDefault: true });
  });

  it("returns to Standard when Standard is picked on a live ultrafast thread", () => {
    expect(
      resolveTurnServiceTier({
        requested: "default",
        modelTiers: tiers,
        liveTier: "ultrafast",
        liveModel: "m1",
        model: "m1",
      }),
    ).toEqual({ serviceTier: "default", explicitDefault: true });
  });

  it("honors an explicit ultrafast re-pick after a model switch", () => {
    expect(
      resolveTurnServiceTier({
        requested: "ultrafast",
        modelTiers: tiers,
        liveTier: "ultrafast",
        liveModel: "m1",
        model: "m2",
      }),
    ).toEqual({ serviceTier: "ultrafast", explicitDefault: false });
  });

  it("passes ultrafast through when the catalog is unknown", () => {
    expect(
      resolveTurnServiceTier({
        requested: "ultrafast",
        modelTiers: undefined,
        liveTier: undefined,
        liveModel: undefined,
        model: "m1",
      }),
    ).toEqual({ serviceTier: "ultrafast", explicitDefault: false });
  });

  it("keeps the omission semantics when no ultrafast is live", () => {
    expect(
      resolveTurnServiceTier({
        requested: "default",
        modelTiers: tiers,
        liveTier: "fast",
        liveModel: "m1",
        model: "m1",
      }),
    ).toEqual({ serviceTier: "default", explicitDefault: false });
    expect(
      resolveTurnServiceTier({
        requested: undefined,
        modelTiers: tiers,
        liveTier: undefined,
        liveModel: undefined,
        model: "m1",
      }),
    ).toEqual({ serviceTier: undefined, explicitDefault: false });
    expect(
      resolveTurnServiceTier({
        requested: "fast",
        modelTiers: tiers,
        liveTier: "ultrafast",
        liveModel: "m1",
        model: "m1",
      }),
    ).toEqual({ serviceTier: "fast", explicitDefault: false });
  });
});
