// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { RATE_LIMIT_POLL_MS, type ProviderRateLimits } from "../../providers/model/rateLimits";
import type { AccountUsage } from "../../providers/model/accountUsage";
import type { PiQuota } from "./piQuota";
import type { HermesQuota } from "./quotaSources";
import {
  downsampleQuotaSeries,
  quotaSeriesOptions,
  quotaSnapshotInputs,
  useQuotaPoller,
  useQuotaRecorder,
  useQuotaSeries,
} from "./quotaHistory";

const NOW = Date.UTC(2026, 10, 3, 12);

function limits(
  provider: ProviderRateLimits["provider"],
  patch: Partial<ProviderRateLimits> = {},
): ProviderRateLimits {
  return {
    provider,
    session: null,
    weekly: null,
    monthly: null,
    resetCredits: null,
    updatedAt: NOW - 60_000,
    error: null,
    status: "ok",
    ...patch,
  };
}

const SESSION = {
  usedPercent: 42,
  windowMinutes: 300,
  resetsAt: NOW + 3_600_000,
};

const accountUsage: AccountUsage["usage"] = {
  "claude:default": limits("claude", {
    session: SESSION,
    weekly: {
      usedPercent: 10,
      windowMinutes: 10_080,
      resetsAt: NOW - 1,
    },
  }),
  "codex:default": limits("codex", { status: "error", session: SESSION }),
};

const pi = {
  "pi:anthropic": limits("claude", { session: SESSION }),
  "pi:openai-codex": null,
  "omp:anthropic": null,
  "omp:openai-codex": limits("codex", {
    session: { ...SESSION, usedPercent: 0 },
  }),
} satisfies PiQuota;

const hermes: HermesQuota = {
  status: "ok",
  title: "Claude Max",
  plan: "Max 20x",
  windows: [
    {
      label: "Weekly limit",
      usedPercent: 12,
      resetsAt: null,
      detail: null,
    },
    {
      label: "Expired window",
      usedPercent: 90,
      resetsAt: NOW - 1,
      detail: null,
    },
  ],
  details: [],
  error: null,
  fetchedAt: NOW - 120_000,
};

describe("quota snapshot inputs", () => {
  it("keeps both Pi upstreams separate in the same window", () => {
    const inputs = quotaSnapshotInputs({
      accountUsage: {},
      pi: { ...pi, "pi:openai-codex": limits("codex", { session: { ...SESSION, usedPercent: 17 } }) },
      now: NOW,
    }).filter((input) => input.provider === "pi");
    expect(inputs.map((input) => input.accountId)).toEqual(["anthropic", "openai-codex"]);
    expect(quotaSeriesOptions(inputs).map((option) => option.label)).toEqual([
      "Pi · Anthropic · 5h", "Pi · OpenAI Codex · 5h",
    ]);
  });

  it("maps live account, opencode, Pi and Hermes readings without stale windows", () => {
    const inputs = quotaSnapshotInputs({
      accountUsage,
      opencode: limits("opencode", { session: SESSION }),
      pi,
      hermes,
      now: NOW,
    });
    expect(inputs).toEqual([
      {
        provider: "claude",
        accountId: "default",
        source: "provider-api",
        capturedAt: NOW - 60_000,
        windows: [
          {
            key: "session",
            minutes: 300,
            usedPercent: 42,
            resetsAt: NOW + 3_600_000,
          },
        ],
      },
      {
        provider: "opencode",
        accountId: "default",
        source: "provider-api",
        capturedAt: NOW - 60_000,
        windows: [
          {
            key: "session",
            minutes: 300,
            usedPercent: 42,
            resetsAt: NOW + 3_600_000,
          },
        ],
      },
      {
        provider: "pi",
        accountId: "anthropic",
        source: "provider-api",
        capturedAt: NOW - 60_000,
        windows: [
          {
            key: "session",
            minutes: 300,
            usedPercent: 42,
            resetsAt: NOW + 3_600_000,
          },
        ],
      },
      {
        provider: "omp",
        accountId: "openai-codex",
        source: "provider-api",
        capturedAt: NOW - 60_000,
        windows: [
          {
            key: "session",
            minutes: 300,
            usedPercent: 0,
            resetsAt: NOW + 3_600_000,
          },
        ],
      },
      {
        provider: "hermes",
        accountId: "default",
        source: "provider-api",
        capturedAt: NOW - 120_000,
        windows: [
          {
            key: "Weekly limit",
            minutes: null,
            usedPercent: 12,
            resetsAt: null,
          },
        ],
      },
    ]);
  });

  it("builds one labelled selector option per provider, account and window", () => {
    const options = quotaSeriesOptions(
      quotaSnapshotInputs({
        accountUsage,
        opencode: null,
        pi,
        hermes,
        now: NOW,
      }),
    );
    expect(options).toEqual([
      {
        provider: "claude",
        accountId: "default",
        windowKey: "session",
        label: "Claude Code · Default account · 5h",
      },
      {
        provider: "pi",
        accountId: "anthropic",
        windowKey: "session",
        label: "Pi · Anthropic · 5h",
      },
      {
        provider: "omp",
        accountId: "openai-codex",
        windowKey: "session",
        label: "omp · OpenAI Codex · 5h",
      },
      {
        provider: "hermes",
        accountId: "default",
        windowKey: "Weekly limit",
        label: "Hermes Agent · Weekly limit",
      },
    ]);
  });
});

describe("quota downsampling", () => {
  it("keeps the peak of every bucket and never reorders samples", () => {
    const points = Array.from({ length: 240 }, (_, index) => ({
      capturedAt: NOW + index * 60_000,
      usedPercent: index === 123 ? 100 : (index * 7) % 90,
      resetsAt: null,
    }));
    const down = downsampleQuotaSeries(points, 60);
    expect(down.length).toBeLessThanOrEqual(60);
    expect(down).toContainEqual(points[123]);
    for (let index = 1; index < down.length; index += 1) {
      expect(down[index].capturedAt).toBeGreaterThan(
        down[index - 1].capturedAt,
      );
    }
  });

  it("returns short and empty series untouched", () => {
    const points = [{ capturedAt: NOW, usedPercent: 40, resetsAt: null }];
    expect(downsampleQuotaSeries(points, 60)).toEqual(points);
    expect(downsampleQuotaSeries([], 60)).toEqual([]);
  });
});

describe("quota recorder", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    invoke.mockReset();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("records each distinct sample once and bumps the version on inserts", async () => {
    invoke.mockResolvedValue(2);
    const inputs = quotaSnapshotInputs({
      accountUsage,
      opencode: null,
      pi,
      hermes: null,
      now: NOW,
    });
    function Probe() {
      const version = useQuotaRecorder(inputs);
      return createElement("span", null, `v${version}`);
    }
    await act(async () => root.render(createElement(Probe)));
    await vi.waitFor(() => expect(container.textContent).toBe("v1"));
    expect(invoke).toHaveBeenCalledExactlyOnceWith("quota_record_snapshots", {
      snapshots: inputs,
    });

    await act(async () => root.render(createElement(Probe)));
    expect(
      invoke.mock.calls.filter(([name]) => name === "quota_record_snapshots"),
    ).toHaveLength(1);
  });

  it("polls only while the document is visible", async () => {
    vi.useFakeTimers();
    const refresh = vi.fn();
    function Probe() {
      useQuotaPoller(refresh);
      return null;
    }
    await act(async () => root.render(createElement(Probe)));
    await act(async () => vi.advanceTimersByTime(RATE_LIMIT_POLL_MS));
    expect(refresh).toHaveBeenCalledTimes(1);

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    await act(async () => vi.advanceTimersByTime(RATE_LIMIT_POLL_MS));
    expect(refresh).toHaveBeenCalledTimes(1);

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("queries the selected series and resets on an option change", async () => {
    invoke.mockResolvedValue([
      { capturedAt: NOW - 60_000, usedPercent: 42, resetsAt: null },
    ]);
    function Probe({ windowKey }: { windowKey: string }) {
      const series = useQuotaSeries({
        provider: "claude",
        accountId: "default",
        windowKey,
        from: null,
        to: null,
      });
      return createElement(
        "span",
        null,
        `${series.points.length}:${series.points[0]?.usedPercent ?? 0}`,
      );
    }
    await act(async () => root.render(createElement(Probe, { windowKey: "session" })));
    await vi.waitFor(() => expect(container.textContent).toBe("1:42"));
    expect(invoke).toHaveBeenLastCalledWith("quota_query_series", {
      filter: {
        provider: "claude",
        accountId: "default",
        windowKey: "session",
        from: null,
        to: null,
      },
    });

    invoke.mockResolvedValue([]);
    await act(async () => root.render(createElement(Probe, { windowKey: "weekly" })));
    await vi.waitFor(() => expect(container.textContent).toBe("0:0"));
  });
});
