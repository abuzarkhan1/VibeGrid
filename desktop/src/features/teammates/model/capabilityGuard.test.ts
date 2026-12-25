import { describe, expect, it } from "vitest";
import {
  DEFAULT_TEAMMATE_CAPABILITIES,
  evaluateTeammateCapability,
  pathMatchesScopePatterns,
} from "./capabilityGuard";

describe("capabilityGuard", () => {
  it("enforces path scope globs and directory prefixes", () => {
    expect(pathMatchesScopePatterns("docs/api/auth.md", ["docs/**", "*.md"])).toBe(true);
    expect(pathMatchesScopePatterns("README.md", ["*.md"])).toBe(true);
    expect(pathMatchesScopePatterns("src/app.ts", ["docs/**", "*.md"])).toBe(false);
  });

  it("blocks shell and out-of-scope file writes when restricted", () => {
    const docsCaps = {
      ...DEFAULT_TEAMMATE_CAPABILITIES,
      canRunShell: false,
      enforcePathScope: true,
    };
    expect(
      evaluateTeammateCapability({ capabilities: docsCaps, action: "shell" }).allowed,
    ).toBe(false);
    expect(
      evaluateTeammateCapability({
        capabilities: docsCaps,
        action: "write-file",
        targetPath: "src/index.ts",
        scopePaths: ["docs/**", "*.md"],
      }).allowed,
    ).toBe(false);
    expect(
      evaluateTeammateCapability({
        capabilities: docsCaps,
        action: "write-file",
        targetPath: "docs/guide.md",
        scopePaths: ["docs/**", "*.md"],
      }).allowed,
    ).toBe(true);
  });
});
