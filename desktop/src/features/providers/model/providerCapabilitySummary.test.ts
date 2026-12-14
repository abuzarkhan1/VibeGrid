import { describe, expect, it } from "vitest";
import {
  capabilitySummary,
  capabilitySummaryText,
} from "./providerCapabilitySummary";
import { PROVIDER_PARITY } from "./providerParity";
import { HARNESSES } from "../../sessions/model/session";

describe("capabilitySummary", () => {
  it("lists the capabilities a full provider has", () => {
    expect(capabilitySummary("codex").labels).toEqual([
      "fork",
      "steering",
      "accounts",
      "account profiles",
      "extra folders",
    ]);
  });

  it("says seeded when a provider forks without a native primitive", () => {
    expect(capabilitySummary("claude").labels).toEqual([
      "seeded fork",
      "steering",
      "accounts",
      "account profiles",
      "extra folders",
    ]);
  });

  it("labels seeded fork for a provider with no other capability", () => {
    expect(capabilitySummary("fx")).toEqual({
      labels: ["seeded fork"],
      bare: false,
    });
  });

  it("falls back to bare for a provider the matrix does not know", () => {
    // A roster entry added before its parity row must not crash the picker.
    expect(capabilitySummary("nonesuch" as never)).toEqual({
      labels: [],
      bare: true,
    });
  });

  it("gives every provider in the roster a summary", () => {
    for (const harness of HARNESSES) {
      expect(() => capabilitySummary(harness)).not.toThrow();
      expect(Array.isArray(capabilitySummary(harness).labels)).toBe(true);
    }
  });
});

describe("capabilitySummaryText", () => {
  it("joins the labels after the provider name", () => {
    expect(capabilitySummaryText("codex", "Codex")).toBe(
      "Codex — fork, steering, accounts, account profiles, extra folders",
    );
  });

  it("says conversations only for an unknown provider", () => {
    expect(capabilitySummaryText("nonesuch" as never, "Nonesuch")).toBe(
      "Nonesuch — conversations only",
    );
    expect(capabilitySummaryText("fx", "fx")).toBe("fx — seeded fork");
  });

  it("matches the matrix it summarises", () => {
    const native = HARNESSES.filter(
      (harness) => PROVIDER_PARITY[harness].forkMode === "native",
    );
    for (const harness of native) {
      expect(capabilitySummary(harness).labels).toContain("fork");
    }
  });
});
