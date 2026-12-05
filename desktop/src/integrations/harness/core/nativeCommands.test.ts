import { describe, expect, it } from "vitest";
import { nativeCommandInvocation, nativeCommandPrompt } from "./nativeCommands";

describe("native command prompts", () => {
  it("reserves visualize for the active provider", () => {
    expect(nativeCommandInvocation("claude", "visualize")).toBe("claude:visualize");
    expect(nativeCommandPrompt("claude", "/claude:visualize latency")).toBe(
      "/visualize latency",
    );
  });

  it("forwards an artifacts command to Claude verbatim", () => {
    expect(nativeCommandPrompt("claude", "/design a landing page")).toBe(
      "/design a landing page",
    );
    expect(nativeCommandPrompt("claude", "  /slides")).toBe("  /slides");
  });
});
