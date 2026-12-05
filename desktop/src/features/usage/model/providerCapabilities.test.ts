import { describe, expect, it } from "vitest";
import { HARNESSES } from "../../sessions/model/session";
import {
  providerCapability,
  providerLabel,
  quotaCapableProviders,
  USAGE_PROVIDERS,
  type ProviderCapability,
} from "./providerCapabilities";

describe("provider capability registry", () => {
  it("covers every provider exactly once", () => {
    expect([...USAGE_PROVIDERS].sort()).toEqual([...HARNESSES].sort());
    expect(new Set(USAGE_PROVIDERS).size).toBe(USAGE_PROVIDERS.length);
  });

  it("marks the providers with a live quota source", () => {
    expect(quotaCapableProviders().map((entry) => entry.id)).toEqual([
      "claude",
      "codex",
      "opencode",
      "pi",
      "omp",
      "hermes",
      "devin",
    ]);
    for (const id of [
      "claude",
      "codex",
      "opencode",
      "pi",
      "omp",
      "hermes",
      "devin",
    ] as const) {
      expect(providerCapability(id).quota.source).toBe("provider-api");
    }
  });

  it("gives every unavailable feature a readable reason", () => {
    for (const id of USAGE_PROVIDERS) {
      const capability = providerCapability(id);
      for (const key of ["quota", "credits", "cost"] as const) {
        if (capability[key].source === "none") {
          expect(capability[key].note?.trim()).toBeTruthy();
        }
      }
    }
  });

  it("states the documented reasons for providers without quota", () => {
    expect(providerCapability("cursor").quota.source).toBe("none");
    expect(providerCapability("cursor").quota.note).toBe(
      "Usage is not reported by the Cursor CLI.",
    );
    expect(providerCapability("grok").quota.note).toBe(
      "No official subscription usage source.",
    );
    expect(providerCapability("opencode").quota.note).toBe(
      "Only OpenCode Go reports subscription windows.",
    );
    expect(providerCapability("pi").quota.note).toBe(
      "Only Pi's Anthropic and OpenAI Codex upstreams report windows.",
    );
    expect(providerCapability("antigravity").quota.source).toBe("none");
    expect(providerCapability("antigravity").quota.note).toBe(
      "Antigravity shows quota only in its interactive /usage view; no non-interactive source is available.",
    );
    expect(providerCapability("fx").quota.source).toBe("none");
    expect(providerCapability("fx").quota.note).toBe(
      "The Vercel AI Gateway reports credit balances, not usage windows.",
    );
  });

  it("reads omp through its own agent store and Hermes through its CLI", () => {
    expect(providerCapability("omp").quota).toEqual({
      source: "provider-api",
      note: "omp's Anthropic and OpenAI Codex upstreams report windows; other upstreams do not.",
      scope: "account",
    });
    expect(providerCapability("hermes").quota).toEqual({
      source: "provider-api",
      note: "Read from the official hermes usage command.",
      scope: "account",
    });
  });

  it("reports fx gateway credits as provider data, not an estimate", () => {
    expect(providerCapability("fx").credits.source).toBe("provider-api");
    expect(providerCapability("fx").credits.note).toBeNull();
  });

  it("keeps quota account-scoped and never invents per-model quota", () => {
    for (const entry of allCapabilities()) {
      expect(entry.quota.scope).not.toBe("per-model");
    }
  });

  it("routes tokens through the local turn log for every provider", () => {
    for (const entry of allCapabilities()) {
      expect(entry.tokens.source).toBe("local-turn-log");
    }
  });

  it("separates list-price estimates from provider-reported cost", () => {
    for (const id of ["claude", "codex", "grok", "antigravity"] as const) {
      expect(providerCapability(id).cost.source).toBe("estimate");
    }
    expect(providerCapability("opencode").cost.source).toBe("provider-api");
    expect(providerCapability("cursor").cost.source).toBe("none");
    expect(providerCapability("devin").cost.source).toBe("none");
  });

  it("labels known providers and falls back to the raw id", () => {
    expect(providerLabel("claude")).toBe("Claude Code");
    expect(providerLabel("hermes")).toBe("Hermes Agent");
    expect(providerLabel("unknown-provider")).toBe("unknown-provider");
  });
});

function allCapabilities(): ProviderCapability[] {
  return USAGE_PROVIDERS.map(providerCapability);
}
