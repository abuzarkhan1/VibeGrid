// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { parseStatuslineCommand } from "../../sessions/model/statuslineCommand";
import {
  formatCustomStatusline,
  loadCustomStatusline,
  saveCustomStatusline,
} from "./statusline";

describe("custom statusline", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("saves, loads, and clears the statusline template", () => {
    expect(loadCustomStatusline()).toBe("");
    saveCustomStatusline("{provider} · {model}");
    expect(loadCustomStatusline()).toBe("{provider} · {model}");
    saveCustomStatusline("");
    expect(loadCustomStatusline()).toBe("");
  });

  it("substitutes active session tokens and collapses empty separators", () => {
    const template = "{provider} · {model} · {branch} · {context} · {turns}t · {cost}";
    expect(
      formatCustomStatusline(template, {
        harness: "claude",
        model: "claude-sonnet-4-5",
        branch: "",
        context: { used: 50_000, window: 200_000 },
        blocks: [
          {
            id: "u1",
            role: "user",
            text: "hi",
            turnMetrics: { inputTokens: 1000, outputTokens: 200, reportedCostUsd: 0.02 },
          },
        ],
      }),
    ).toBe("Claude Code · claude-sonnet-4-5 · 25% · 1t · $0.0200");
  });

  it("preserves hyphens and slashes inside branch names and model IDs", () => {
    expect(
      formatCustomStatusline("{model} · {branch} · {cost}", {
        model: "claude-sonnet-4-5",
        branch: "feat/fix--one",
      }),
    ).toBe("claude-sonnet-4-5 · feat/fix--one");
  });

  it("parses /statusline subcommands", () => {
    expect(parseStatuslineCommand("/statusline")).toEqual({ matched: true, action: "open" });
    expect(parseStatuslineCommand("/statusline off")).toEqual({ matched: true, action: "clear" });
    expect(parseStatuslineCommand("/statusline reset")).toEqual({ matched: true, action: "reset" });
    expect(parseStatuslineCommand("/statusline {model} | {branch}")).toEqual({
      matched: true,
      action: "set",
      template: "{model} | {branch}",
    });
    expect(parseStatuslineCommand("check statusline")).toEqual({ matched: false });
  });
});
