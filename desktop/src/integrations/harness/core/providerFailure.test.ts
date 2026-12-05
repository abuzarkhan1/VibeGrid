import { describe, expect, it } from "vitest";
import { classifyProviderFailure, cloudflareRayId } from "./providerFailure";

describe("provider edge failures", () => {
  it("names a Cloudflare 403 and keeps its Ray ID", () => {
    const message = classifyProviderFailure(
      "Claude",
      "API Error: 403 Forbidden (cf-ray: 8a1b2c3d4e5f6a7b-SEA)",
    );
    expect(message).toContain("network edge");
    expect(message).toContain("HTTP 403");
    expect(message).toContain("8a1b2c3d4e5f6a7b-SEA");
    expect(message).toContain("Retry in a moment");
  });

  it("uses the 'Ray ID' spelling too", () => {
    expect(
      cloudflareRayId("Attention Required! Cloudflare Ray ID: 8f00d1e2a3b4c5d6"),
    ).toBe("8f00d1e2a3b4c5d6");
  });

  it("passes ordinary provider errors through unchanged", () => {
    const message = "API Error: 500 upstream overloaded";
    expect(classifyProviderFailure("Claude", message)).toBe(message);
    const overloaded = "Overloaded";
    expect(classifyProviderFailure("Codex", overloaded)).toBe(overloaded);
  });

  it("does not relabel a Cloudflare mention without a refusal", () => {
    const message = "The host is behind Cloudflare: request timed out";
    expect(classifyProviderFailure("Claude", message)).toBe(message);
  });
});
