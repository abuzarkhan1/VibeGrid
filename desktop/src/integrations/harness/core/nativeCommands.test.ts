import { describe, expect, it } from "vitest";
import { nativeCommandInvocation, nativeCommandPrompt } from "./nativeCommands";

describe("native command prompts", () => {
  it("reserves VibeGrid-owned commands including visualize, context, export, and statusline", () => {
    expect(nativeCommandInvocation("claude", "visualize")).toBe("claude:visualize");
    expect(nativeCommandPrompt("claude", "/claude:visualize latency")).toBe(
      "/visualize latency",
    );
    expect(nativeCommandInvocation("codex", "context")).toBe("codex:context");
    expect(nativeCommandInvocation("codex", "export")).toBe("codex:export");
    expect(nativeCommandInvocation("claude", "statusline")).toBe("claude:statusline");
    expect(nativeCommandPrompt("claude", "/claude:context")).toBe("/context");
  });

  it("forwards an artifacts command to Claude verbatim", () => {
    expect(nativeCommandPrompt("claude", "/design a landing page")).toBe(
      "/design a landing page",
    );
    expect(nativeCommandPrompt("claude", "  /slides")).toBe("  /slides");
  });
});
