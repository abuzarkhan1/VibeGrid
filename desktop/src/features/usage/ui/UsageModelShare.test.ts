// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { emptyTotals, modelShortName } from "../model/usageAnalytics";
import { UsageModelShare } from "./UsageModelShare";

it("uses all reported tokens as the denominator, even when only six models are shown", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    const rows = Array.from({ length: 7 }, (_, index) => ({
      provider: "claude", modelId: `model-${index}`, avgTokensPerSecond: 0, lastUsed: 0,
      totals: { ...emptyTotals(), turns: 1, total: index === 0 ? 400 : 100 },
    }));
    await act(async () => root.render(createElement(UsageModelShare, { rows })));
    expect(container.textContent).toContain("40%");
    expect(container.querySelectorAll('[role="meter"]')).toHaveLength(6);
    expect(container.textContent).toContain("1 more model");
    await act(async () => root.render(createElement(UsageModelShare, {
      rows: [{ ...rows[0], totals: { ...emptyTotals(), turns: 2, usageNotReported: 2 } }],
    })));
    expect(container.textContent).toContain("Token counts were not reported");
    expect(container.querySelectorAll('[role="meter"]')).toHaveLength(0);
    expect(container.textContent).not.toContain("0%");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("shows the model's own name without routing prefixes", () => {
  expect(modelShortName("opencode:opencode/deepseek-v4.1-flash-free", "opencode")).toBe("deepseek-v4.1-flash-free");
  expect(modelShortName("codex:gpt-6-luna", "codex")).toBe("gpt-6-luna");
  expect(modelShortName("openrouter/meta/llama-4:free", "pi")).toBe("llama-4:free");
  expect(modelShortName("claude-sonnet-4-5", "claude")).toBe("claude-sonnet-4-5");
  expect(modelShortName("llama:8b", "pi")).toBe("llama:8b");
});
