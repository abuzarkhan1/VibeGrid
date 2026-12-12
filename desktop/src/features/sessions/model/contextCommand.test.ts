import { describe, expect, it } from "vitest";
import {
  isContextCommand,
  summarizeSessionContextUsage,
} from "./contextCommand";
import { isExportCommand } from "./exportCommand";
import type { Block } from "./session";

describe("contextCommand", () => {
  it("matches only standalone /context", () => {
    expect(isContextCommand("/context")).toBe(true);
    expect(isContextCommand("  /CONTEXT \n")).toBe(true);
    expect(isContextCommand("/context extra")).toBe(false);
    expect(isContextCommand("explain /context")).toBe(false);
  });

  it("summarizes context window occupancy and turn metrics across blocks", () => {
    const blocks: Block[] = [
      {
        id: "u1",
        role: "user",
        text: "first",
        turnMetrics: {
          inputTokens: 1000,
          outputTokens: 250,
          cacheReadTokens: 400,
          reportedCostUsd: 0.0125,
        },
      },
      { id: "t1", role: "tool", text: "read_file" },
      { id: "a1", role: "assistant", text: "done" },
      { id: "d1", role: "user", text: "unsent draft", draft: true },
    ];

    const summary = summarizeSessionContextUsage({
      context: { used: 80_000, window: 100_000 },
      blocks,
    });

    expect(summary.percentUsed).toBe(80);
    expect(summary.warningLevel).toBe("warn");
    expect(summary.windowLabel).toBe("80K / 100K tokens");
    expect(summary.userTurns).toBe(1);
    expect(summary.assistantBlocks).toBe(1);
    expect(summary.toolCalls).toBe(1);
    expect(summary.recordedInputTokens).toBe(1000);
    expect(summary.recordedOutputTokens).toBe(250);
    expect(summary.recordedCacheReadTokens).toBe(400);
    expect(summary.recordedCostUsd).toBeCloseTo(0.0125);
  });

  it("handles sessions without a reported model window", () => {
    const summary = summarizeSessionContextUsage({
      context: { used: 12_500 },
      blocks: [],
    });
    expect(summary.percentUsed).toBeNull();
    expect(summary.windowLabel).toBe("13K tokens (model window not reported)");
  });
});

describe("exportCommand", () => {
  it("matches only standalone /export", () => {
    expect(isExportCommand("/export")).toBe(true);
    expect(isExportCommand("  /Export\t")).toBe(true);
    expect(isExportCommand("/export json")).toBe(false);
    expect(isExportCommand("run /export later")).toBe(false);
  });
});
