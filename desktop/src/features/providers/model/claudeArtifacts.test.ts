// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLAUDE_ARTIFACTS_DEFAULT,
  claudeArtifactsHint,
  loadClaudeArtifacts,
  saveClaudeArtifacts,
} from "./claudeArtifacts";

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("claude artifacts opt-in", () => {
  it("stays off until the user turns it on", () => {
    expect(CLAUDE_ARTIFACTS_DEFAULT).toBe(false);
    expect(loadClaudeArtifacts()).toBe(false);

    saveClaudeArtifacts(true);
    expect(localStorage.getItem("vibegrid.claudeArtifacts")).toBe("1");
    expect(loadClaudeArtifacts()).toBe(true);

    saveClaudeArtifacts(false);
    expect(loadClaudeArtifacts()).toBe(false);
  });
});

describe("claude artifacts hint", () => {
  it("names the command that needs the opt-in", () => {
    expect(claudeArtifactsHint("/design a landing page", false)).toContain(
      "/design",
    );
    expect(claudeArtifactsHint("/slides a pitch deck", false)).toContain(
      "/slides",
    );
    expect(claudeArtifactsHint("  /design", false)).toContain(
      "Claude Artifacts",
    );
  });

  it("stays quiet once artifacts are on", () => {
    expect(claudeArtifactsHint("/design a landing page", true)).toBeNull();
    expect(claudeArtifactsHint("/slides", true)).toBeNull();
  });

  it("ignores other slashes and mid-sentence mentions", () => {
    expect(claudeArtifactsHint("/plan the migration", false)).toBeNull();
    expect(claudeArtifactsHint("compare /design output", false)).toBeNull();
    expect(claudeArtifactsHint("/designer notes", false)).toBeNull();
    expect(claudeArtifactsHint("plain prompt", false)).toBeNull();
  });
});
