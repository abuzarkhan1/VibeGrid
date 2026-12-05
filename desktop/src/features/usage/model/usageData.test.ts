// @vitest-environment happy-dom
import { act, createElement, useMemo } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { emptyTotals } from "./usageAnalytics";
import { useUsageData } from "./usageData";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
let latest: ReturnType<typeof useUsageData>;
let root: Root;
let container: HTMLDivElement;
function Probe({ provider }: { provider: string }) {
  const filters = useMemo(() => ({ providers: [provider] }), [provider]);
  latest = useUsageData({ filters, granularity: "day", tzOffsetMinutes: 0 });
  return createElement("div", null, latest.modelRows.map((row) => row.modelId).join(","));
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    const provider = (args?.filters as { providers?: string[] })?.providers?.[0];
    if (command === "usage_backfill_status") return { state: "complete" };
    if (command === "usage_query_models") {
      if (provider === "codex") throw new Error("model read failed");
      return [{ provider: "claude", modelId: "claude-only", totals: emptyTotals(), avgTokensPerSecond: 0, lastUsed: 0 }];
    }
    return [];
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
it("never shows the previous provider's rows after a partial query failure", async () => {
  await act(async () => root.render(createElement(Probe, { provider: "claude" })));
  expect(container.textContent).toBe("claude-only");
  await act(async () => root.render(createElement(Probe, { provider: "codex" })));
  expect(latest.error).toBe("model read failed");
  expect(container.textContent).toBe("");
  expect(latest.modelRows).toEqual([]);
});
