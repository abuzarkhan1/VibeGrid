import { describe, expect, it } from "vitest";
import {
  DEFAULT_TEAMMATE_CAPABILITIES,
  evaluateTeammateCapability,
  pathInTeammateScope,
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

  it("resolves absolute paths, parent segments and absolute patterns before matching", () => {
    const roots = ["/trees/one", "/repo"];
    const inScope = (path: string, patterns = ["docs/**", "*.md"]) =>
      pathInTeammateScope(path, patterns, roots);
    expect(inScope("/trees/one/docs/a.ts")).toBe(true);
    expect(inScope("./docs/a.ts")).toBe(true);
    expect(inScope("/trees/one/src/a.ts")).toBe(false);
    expect(inScope("docs/../src/a.ts")).toBe(false);
    expect(inScope("../elsewhere/README.md")).toBe(false);
    expect(inScope("/etc/README.md")).toBe(false);
    expect(inScope("/trees/one/docs/a.ts", ["/repo/docs"])).toBe(true);
    expect(inScope("/shared/notes/a.txt", ["/shared/notes/**"])).toBe(true);
  });
});
