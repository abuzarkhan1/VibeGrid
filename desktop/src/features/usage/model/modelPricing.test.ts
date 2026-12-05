import { afterEach, describe, expect, it } from "vitest";
import {
  resetHarnessModelOverlays,
  setHarnessModels,
} from "../../sessions/model/models";
import {
  estimateCost,
  formatModelRates,
  formatUsd,
  resolveModelPricing,
  type ModelPricing,
} from "./modelPricing";

afterEach(() => resetHarnessModelOverlays());

const tokens = (
  input: number,
  output: number,
  cacheRead: number,
  cacheWrite: number,
) => ({ input, output, cacheRead, cacheWrite });

describe("resolveModelPricing", () => {
  it("resolves a bundled app model to its native id and per-token rates", () => {
    const pricing = resolveModelPricing("claude", "claude:opus-5-5");
    expect(pricing).toMatchObject({
      provider: "claude",
      nativeId: "claude-opus-5-5",
      effectiveFrom: "2026-11-03",
      source: "https://claude.com/pricing",
    });
    expect(pricing!.input * 1_000_000).toBeCloseTo(4);
    expect(pricing!.output * 1_000_000).toBeCloseTo(20);
    expect(pricing!.cacheRead! * 1_000_000).toBeCloseTo(0.2);
    expect(pricing!.cacheWrite! * 1_000_000).toBeCloseTo(5);
  });

  it("resolves a dotted Claude version that no bundled catalog lists", () => {
    expect(resolveModelPricing("claude", "claude:opus-4.8")).toMatchObject({
      nativeId: "claude-opus-4-8",
    });
    expect(
      resolveModelPricing("claude", "claude:opus-4.8")!.input * 1_000_000,
    ).toBeCloseTo(5);
  });

  it("follows a moving alias through the live catalog's aliasTarget", () => {
    setHarnessModels("claude", [
      {
        id: "claude:opus",
        harness: "claude",
        name: "Opus",
        nativeId: "opus",
        aliasTarget: "claude-opus-5-5",
      },
    ]);
    expect(resolveModelPricing("claude", "claude:opus")?.nativeId).toBe(
      "claude-opus-5-5",
    );
  });

  it("leaves a moving alias unknown when no catalog names its target", () => {
    expect(resolveModelPricing("claude", "claude:opus")).toBeNull();
  });

  it("returns null for a model with no verified rates", () => {
    expect(resolveModelPricing("claude", "claude:nova-9")).toBeNull();
    expect(resolveModelPricing("pi", "pi:default")).toBeNull();
    expect(resolveModelPricing("codex", "codex:gpt-9")).toBeNull();
  });

  it("prices an Antigravity reasoning variant at its base model rate", () => {
    const pricing = resolveModelPricing(
      "antigravity",
      "antigravity:gemini-3.8-flash-high",
    );
    expect(pricing).toMatchObject({
      provider: "antigravity",
      nativeId: "gemini-3.8-flash",
    });
    expect(pricing!.input * 1_000_000).toBeCloseTo(0.75);
    expect(pricing!.cacheRead! * 1_000_000).toBeCloseTo(0.075);
  });

  it("marks the Codex token semantics and long-context caveat", () => {
    const pricing = resolveModelPricing("codex", "codex:gpt-5.4");
    expect(pricing).toMatchObject({
      provider: "codex",
      nativeId: "gpt-5.4",
      inputIncludesCache: true,
    });
    expect(pricing!.note).toMatch(/272K/);
  });
});

describe("estimateCost", () => {
  const opus55 = resolveModelPricing("claude", "claude:opus-5-5")!;

  it("prices every reported token category at its own rate", () => {
    expect(
      estimateCost(
        tokens(1_000_000, 1_000_000, 1_000_000, 1_000_000),
        opus55,
      ),
    ).toBeCloseTo(4 + 20 + 0.2 + 5, 6);
  });

  it("does not bill Codex cache reads twice", () => {
    const codex = resolveModelPricing("codex", "codex:gpt-5.4")!;
    // 1M input includes 400K cached; 100K output.
    expect(
      estimateCost(tokens(1_000_000, 100_000, 400_000, 0), codex),
    ).toBeCloseTo(0.6 * 2.5 + 0.4 * 0.5 + 0.1 * 15, 6);
  });

  it("returns null when a used token category has no verified rate", () => {
    const noCacheWrite: ModelPricing = {
      provider: "claude",
      nativeId: "custom",
      input: 1e-6,
      output: 2e-6,
      cacheRead: 1e-7,
      effectiveFrom: "2026-11-03",
      source: "test",
    };
    expect(estimateCost(tokens(10, 10, 10, 0), noCacheWrite)).toBeCloseTo(
      10e-6 + 20e-6 + 1e-6,
      9,
    );
    expect(estimateCost(tokens(10, 10, 10, 5), noCacheWrite)).toBeNull();
  });

  it("returns zero for a turn that reported no tokens", () => {
    expect(estimateCost(tokens(0, 0, 0, 0), opus55)).toBe(0);
  });
});

describe("formatUsd", () => {
  it("keeps cents, shows small amounts to four places, and groups thousands", () => {
    expect(formatUsd(29.2)).toBe("$29.20");
    expect(formatUsd(0.0042)).toBe("$0.0042");
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatUsd(1234.5)).toBe("$1,234.50");
  });
});

describe("rate coverage", () => {
  it("prices a reasoning-suffixed id at its base model's rate", () => {
    const base = resolveModelPricing("antigravity", "gemini-3.1-pro-preview");
    expect(base).not.toBeNull();
    for (const suffix of ["high", "medium", "low", "minimal"]) {
      expect(
        resolveModelPricing(
          "antigravity",
          `gemini-3.1-pro-preview-${suffix}`,
        )?.input,
      ).toBe(base?.input);
    }
  });

  it("summarizes input, output and cache rates per million", () => {
    const pricing = resolveModelPricing("claude", "claude-sonnet-4-6")!;
    expect(formatModelRates(pricing)).toContain("in $3");
    expect(formatModelRates(pricing)).toContain("out $15");
    expect(formatModelRates(pricing)).toContain("cache read $0.3");
    expect(formatModelRates(pricing)).toContain("cache write $3.75");
    expect(formatModelRates(pricing)).toContain("/M tokens");
  });

  it("omits a cache column the provider does not publish", () => {
    const pricing = resolveModelPricing("grok", "grok-4.6")!;
    expect(formatModelRates(pricing)).not.toContain("cache write");
  });
});
