// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fetchPiUsage = vi.hoisted(() => vi.fn());
vi.mock("../../providers/model/piUsage", () => ({ fetchPiUsage }));

import { PI_QUOTA_KEYS, piQuotaKey, usePiQuota } from "./piQuota";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  fetchPiUsage.mockReset();
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function limits(provider: string) {
  return {
    provider,
    session: { usedPercent: 10, windowMinutes: 300, resetsAt: null },
    weekly: null,
    monthly: null,
    resetCredits: null,
    updatedAt: 1,
    error: null,
    status: "ok",
  };
}

function Probe() {
  const quota = usePiQuota();
  return createElement(
    "div",
    null,
    PI_QUOTA_KEYS.map((key) =>
      createElement(
        "span",
        { key },
        `${key}=${quota.usage[key] ? "loaded" : "empty"}`,
      ),
    ),
  );
}

it("keys every Pi and omp upstream separately", () => {
  expect(PI_QUOTA_KEYS).toEqual([
    "pi:anthropic",
    "pi:openai-codex",
    "omp:anthropic",
    "omp:openai-codex",
  ]);
  expect(piQuotaKey("omp", "openai-codex")).toBe("omp:openai-codex");
});

it("asks the host once per agent flavor and upstream", async () => {
  fetchPiUsage.mockImplementation(async (provider: string, agent: string) =>
    limits(provider),
  );
  await act(async () => root.render(createElement(Probe)));
  await vi.waitFor(() =>
    expect(container.textContent).toContain("omp:openai-codex=loaded"),
  );

  expect(fetchPiUsage.mock.calls).toEqual([
    ["anthropic", "pi"],
    ["openai-codex", "pi"],
    ["anthropic", "omp"],
    ["openai-codex", "omp"],
  ]);
  expect(container.textContent).toBe(
    "pi:anthropic=loadedpi:openai-codex=loadedomp:anthropic=loadedomp:openai-codex=loaded",
  );
});
