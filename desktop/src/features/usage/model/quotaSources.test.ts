// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import {
  fetchFxCredits,
  fetchHermesUsage,
  parseFxCredits,
  parseHermesUsage,
  useExtraQuotaSources,
} from "./quotaSources";

const HERMES_OK = {
  status: "ok",
  provider: "anthropic",
  title: "Claude Max",
  plan: "Max 20x",
  windows: [
    {
      label: "5-hour limit",
      usedPercent: 42.5,
      resetsAt: 1_790_000_000_000,
      detail: "Rolling window",
    },
    { label: "Weekly limit", usedPercent: 12, resetsAt: null, detail: null },
  ],
  details: ["Extra usage is disabled."],
  error: null,
};

describe("fx credits", () => {
  it("reads the official balance and spend", () => {
    expect(
      parseFxCredits({
        status: "ok",
        balanceUsd: 95.5,
        totalUsedUsd: 4.5,
        error: null,
      }),
    ).toEqual({
      status: "ok",
      balanceUsd: 95.5,
      totalUsedUsd: 4.5,
      error: null,
    });
  });

  it("keeps host messages but never invents a balance", () => {
    expect(
      parseFxCredits({
        status: "unavailable",
        balanceUsd: null,
        totalUsedUsd: null,
        error: "The Vercel AI Gateway key is not authorized for credits.",
      }),
    ).toMatchObject({
      status: "unavailable",
      balanceUsd: null,
      error: "The Vercel AI Gateway key is not authorized for credits.",
    });
    for (const value of [
      null,
      {},
      { status: "ok", balanceUsd: -1, totalUsedUsd: 2 },
      { status: "ok", balanceUsd: 1, totalUsedUsd: Number.NaN },
      { status: "weird", balanceUsd: 1, totalUsedUsd: 2 },
    ]) {
      const parsed = parseFxCredits(value);
      expect(parsed.status).toBe("error");
      expect(parsed.balanceUsd).toBeNull();
      expect(parsed.totalUsedUsd).toBeNull();
    }
  });

  it("invokes the host command and hides transport details", async () => {
    invoke.mockResolvedValueOnce({
      status: "ok",
      balanceUsd: 10,
      totalUsedUsd: 0,
      error: null,
    });
    expect(await fetchFxCredits()).toMatchObject({ balanceUsd: 10 });
    expect(invoke).toHaveBeenLastCalledWith("fetch_fx_credits");

    invoke.mockRejectedValueOnce(new Error("secret transport detail"));
    const failed = await fetchFxCredits();
    expect(failed.status).toBe("error");
    expect(JSON.stringify(failed)).not.toContain("secret");
  });
});

describe("Hermes quota", () => {
  it("reads the official usage JSON with its windows and details", () => {
    const parsed = parseHermesUsage(HERMES_OK, 123);
    expect(parsed).toEqual({
      status: "ok",
      title: "Claude Max",
      plan: "Max 20x",
      windows: [
        {
          label: "5-hour limit",
          usedPercent: 42.5,
          resetsAt: 1_790_000_000_000,
          detail: "Rolling window",
        },
        {
          label: "Weekly limit",
          usedPercent: 12,
          resetsAt: null,
          detail: null,
        },
      ],
      details: ["Extra usage is disabled."],
      error: null,
      fetchedAt: 123,
    });
  });

  it("drops malformed windows and refuses an empty snapshot", () => {
    const parsed = parseHermesUsage(
      {
        ...HERMES_OK,
        windows: [
          { label: "", usedPercent: 5 },
          { label: "Bad percent", usedPercent: 101 },
          { label: "Bad reset", usedPercent: 5, resetsAt: "soon" },
          HERMES_OK.windows[1],
        ],
      },
      7,
    );
    expect(parsed.status).toBe("ok");
    expect(parsed.windows.map((window) => window.label)).toEqual([
      "Weekly limit",
    ]);

    const empty = parseHermesUsage({ ...HERMES_OK, windows: [] }, 7);
    expect(empty).toMatchObject({ status: "error", windows: [] });
  });

  it("passes unavailable reasons through instead of showing stale quota", () => {
    expect(
      parseHermesUsage(
        {
          status: "unavailable",
          title: null,
          plan: null,
          windows: [],
          details: [],
          error: "Not signed in to Hermes.",
        },
        9,
      ),
    ).toMatchObject({
      status: "unavailable",
      error: "Not signed in to Hermes.",
      fetchedAt: 9,
    });
  });

  it("invokes the host command and hides transport details", async () => {
    invoke.mockResolvedValueOnce(HERMES_OK);
    expect(await fetchHermesUsage()).toMatchObject({ status: "ok" });
    expect(invoke).toHaveBeenLastCalledWith("fetch_hermes_usage");

    invoke.mockRejectedValueOnce(new Error("private command detail"));
    const failed = await fetchHermesUsage();
    expect(failed.status).toBe("error");
    expect(JSON.stringify(failed)).not.toContain("private command detail");
  });
});

describe("extra quota hook", () => {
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
  });

  it("loads fx credits and Hermes quota once", async () => {
    invoke.mockImplementation(async (command: string) =>
      command === "fetch_fx_credits"
        ? {
            status: "ok",
            balanceUsd: 95.5,
            totalUsedUsd: 4.5,
            error: null,
          }
        : HERMES_OK,
    );
    function Probe() {
      const sources = useExtraQuotaSources();
      return createElement(
        "div",
        null,
        `fx=${sources.fx?.status ?? "none"}`,
        `hermes=${sources.hermes?.status ?? "none"}`,
        `windows=${sources.hermes?.windows.length ?? 0}`,
      );
    }
    await act(async () => root.render(createElement(Probe)));
    await vi.waitFor(() =>
      expect(container.textContent).toBe("fx=okhermes=okwindows=2"),
    );
    expect(
      invoke.mock.calls.filter(([name]) => name === "fetch_fx_credits"),
    ).toHaveLength(1);
    expect(
      invoke.mock.calls.filter(([name]) => name === "fetch_hermes_usage"),
    ).toHaveLength(1);
  });
});
