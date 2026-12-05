// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
const query = vi.hoisted(() => vi.fn());
const querySeries = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/app", () => ({
  getVersion: () => Promise.resolve("0.16.0"),
}));
vi.mock("../usage/model/usageApi", () => ({ usageQueryModels: query, usageQueryModelSeries: querySeries }));
import {
  analyticsEnabled,
  deleteSharedAnalytics,
  flushAnalytics,
  hasAnalyticsIdentity,
  setAnalyticsEnabled,
  syncUsage,
  startAnalytics,
  trackFeature,
  trackFeatureAction,
  trackTurnOutcome,
  trackProviderAuth,
  trackRendererFailure,
  setCostSharingEnabled,
  costSharingEnabled,
  syncCostUsage,
  crashReportingEnabled,
  flushCrashReports,
  setCrashReportingEnabled,
} from "./telemetry";

beforeEach(() => {
  localStorage.clear();
  invoke.mockReset();
  query.mockReset();
  querySeries.mockReset();
  invoke.mockImplementation((name: string) =>
    name === "telemetry_available"
      ? Promise.resolve(true)
      : Promise.reject(new Error("offline")),
  );
  query.mockResolvedValue([]);
  querySeries.mockResolvedValue([]);
});
describe("anonymous analytics", () => {
  it("queues only bounded automation outcomes with consent", async () => {
    trackFeatureAction("automations", "automation_attempt_started");
    expect(localStorage.length).toBe(0);
    await setAnalyticsEnabled(true);
    for (const action of ["automation_attempt_started", "automation_attempt_succeeded", "automation_attempt_failed", "automation_attempt_cancelled"] as const) trackFeatureAction("automations", action);
    const events = JSON.parse(localStorage.getItem("vibegrid.analytics.v1")!).queue.filter((e: { feature?: string }) => e.feature === "automations");
    expect(events.map((e: { action: string }) => e.action)).toEqual(["automation_attempt_started", "automation_attempt_succeeded", "automation_attempt_failed", "automation_attempt_cancelled"]);
    for (const event of events) for (const key of ["name", "prompt", "error", "path", "sessionId"]) expect(event).not.toHaveProperty(key);
  });
  it("reports a root renderer failure only with analytics consent and without error contents", async () => {
    trackRendererFailure();
    expect(localStorage.length).toBe(0);
    await setAnalyticsEnabled(true);
    trackRendererFailure();
    const event = JSON.parse(localStorage.getItem("vibegrid.analytics.v1")!).queue.find((e:{eventName:string}) => e.eventName === "app_crash");
    expect(event).toMatchObject({eventName:"app_crash",errorCode:"react_render"});
    for (const key of ["message", "stack", "path", "prompt"]) expect(event).not.toHaveProperty(key);
  });
  it("shares reported costs only after separate consent, using a post-consent window", async () => {
    await setAnalyticsEnabled(true);
    query.mockClear();
    query.mockResolvedValue([{provider:"codex",modelId:"model-test",totals:{reportedCost:1.25}}]);
    const before = Date.now();
    setCostSharingEnabled(true);
    await vi.waitFor(() => expect(JSON.parse(localStorage.getItem("vibegrid.analytics.v1")!).queue.some((e:{eventName:string}) => e.eventName === "cost_usage")).toBe(true));
    expect(query).toHaveBeenCalledWith({from:expect.any(Number)});
    expect(query.mock.calls[0][0].from).toBeGreaterThanOrEqual(before);
    const data = JSON.parse(localStorage.getItem("vibegrid.analytics.v1")!);
    expect(data.queue.find((e:{eventName:string}) => e.eventName === "cost_usage")).toMatchObject({provider:"codex",model:"model-test",reportedCostMicros:1250000});
    setCostSharingEnabled(true);
    expect(JSON.parse(localStorage.getItem("vibegrid.analytics.v1")!).costEpoch).toBe(data.costEpoch);
    setCostSharingEnabled(false);
    expect(costSharingEnabled()).toBe(false);
    expect(JSON.parse(localStorage.getItem("vibegrid.analytics.v1")!).queue.some((e:{eventName:string}) => e.eventName === "cost_usage")).toBe(false);
  });
  it("does not queue cost if consent is withdrawn during the ledger query", async () => {
    await setAnalyticsEnabled(true);
    let finish: (rows: unknown[]) => void = () => {};
    query.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    setCostSharingEnabled(true);
    setCostSharingEnabled(false);
    finish([{provider:"codex",modelId:"model-test",totals:{reportedCost:12}}]);
    await new Promise(resolve => setTimeout(resolve, 0));
    const data = JSON.parse(localStorage.getItem("vibegrid.analytics.v1")!);
    expect(data.queue.some((e:{eventName:string}) => e.eventName === "cost_usage")).toBe(false);
  });
  it("retracts a previously reported amount when local usage is cleared", async () => {
    await setAnalyticsEnabled(true);
    query.mockResolvedValue([{provider:"codex",modelId:"model-test",totals:{reportedCost:1.25}}]);
    setCostSharingEnabled(true);
    await vi.waitFor(() => expect(JSON.parse(localStorage.getItem("vibegrid.analytics.v1")!).costSnapshots["codex/model-test"]).toBeTruthy());
    query.mockResolvedValue([]);
    await syncCostUsage();
    const events = JSON.parse(localStorage.getItem("vibegrid.analytics.v1")!).queue.filter((e:{eventName:string}) => e.eventName === "cost_usage");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({revision:2,reportedCostMicros:0});
  });
  it("records known provider authentication signals only after consent", async () => {
    trackProviderAuth("claude", "provider_sign_in_opened");
    expect(localStorage.length).toBe(0);
    await setAnalyticsEnabled(true);
    trackProviderAuth("private-account", "provider_sign_in_opened");
    trackProviderAuth("claude", "provider_sign_in_confirmed");
    const events = JSON.parse(localStorage.getItem("vibegrid.analytics.v1")!).queue.filter((e: {eventName:string}) => e.eventName === "feature_action");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({feature:"settings",provider:"claude",action:"provider_sign_in_confirmed"});
    for (const field of ["accountId", "command", "email", "error", "token"]) expect(events[0]).not.toHaveProperty(field);
  });
  it("records connector and phone actions only after consent without sensitive fields", async () => {
    trackFeatureAction("mobile", "mobile_phone_paired");
    expect(localStorage.length).toBe(0);
    await setAnalyticsEnabled(true);
    trackFeatureAction("plugins", "connector_connect_requested");
    trackFeatureAction("mobile", "mobile_phone_paired");
    const events = JSON.parse(localStorage.getItem("vibegrid.analytics.v1")!).queue.filter((event: {eventName:string}) => event.eventName === "feature_action");
    expect(events.map((event: {action:string}) => event.action)).toEqual(["connector_connect_requested", "mobile_phone_paired"]);
    for (const event of events) for (const field of ["url", "clientId", "deviceId", "name", "fingerprint", "code"]) expect(event).not.toHaveProperty(field);
  });
  it("never interrupts a feature action if event creation fails", async () => {
    await setAnalyticsEnabled(true);
    const random = vi.spyOn(crypto, "randomUUID").mockImplementation(() => { throw new Error("unavailable"); });
    try { expect(() => trackFeatureAction("terminal", "terminal_open_requested")).not.toThrow(); }
    finally { random.mockRestore(); }
  });
  it("records selected action names without contextual content", async () => {
    await setAnalyticsEnabled(true);
    trackFeatureAction("terminal", "project_action_requested");
    const events = JSON.parse(localStorage.getItem("vibegrid.analytics.v1")!).queue;
    const action = events.find((event: {eventName: string}) => event.eventName === "feature_action");
    expect(action).toMatchObject({feature:"terminal", action:"project_action_requested"});
    expect(action).not.toHaveProperty("command");
    expect(action).not.toHaveProperty("path");
  });
  it("records capture and quick-launch actions only with consent and without content", async () => {
    trackFeatureAction("appsnap", "appsnap_captured");
    expect(localStorage.length).toBe(0);
    await setAnalyticsEnabled(true);
    trackFeatureAction("appsnap", "appsnap_captured");
    trackFeatureAction("quick_composer", "quick_session_launched");
    const events = JSON.parse(localStorage.getItem("vibegrid.analytics.v1")!).queue.filter((event: {eventName: string}) => event.eventName === "feature_action");
    expect(events.map((event: {action: string}) => event.action)).toEqual(["appsnap_captured", "quick_session_launched"]);
    for (const event of events) for (const field of ["path", "title", "prompt", "screenshot", "appName", "attachments"]) expect(event).not.toHaveProperty(field);
  });
  it("records only bounded turn outcome metadata after consent", async () => {
    trackTurnOutcome("codex", "completed", 420);
    expect(localStorage.length).toBe(0);
    await setAnalyticsEnabled(true);
    trackTurnOutcome("codex", "failed", 1200);
    trackTurnOutcome("codex", "completed", 86_400_001);
    const events = JSON.parse(localStorage.getItem("vibegrid.analytics.v1")!).queue.filter((event: {eventName: string}) => event.eventName === "agent_turn_finished");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({provider:"codex",outcome:"failed",durationMs:1200});
    expect(events[0]).not.toHaveProperty("prompt");
  });
  it("does not collect before consent and erases the queue on disable", async () => {
    trackFeature("usage");
    expect(localStorage.length).toBe(0);
    await setAnalyticsEnabled(true);
    trackFeature("usage");
    const stored = JSON.parse(localStorage.getItem("vibegrid.analytics.v1")!);
    expect(
      stored.queue.map((e: { eventName: string }) => e.eventName),
    ).toContain("feature_opened");
    expect(JSON.stringify(stored)).not.toContain("prompt");
    await setAnalyticsEnabled(false);
    expect(analyticsEnabled()).toBe(false);
    const disabled = JSON.parse(localStorage.getItem("vibegrid.analytics.v1")!);
    expect(disabled.enabled).toBe(false);
    expect(disabled.queue).toEqual([]);
  });
  it("stops collecting when disabled and deletes the remote identity on request", async () => {
    await setAnalyticsEnabled(true);
    await setAnalyticsEnabled(false);
    trackFeature("usage");
    expect(
      JSON.parse(localStorage.getItem("vibegrid.analytics.v1")!).queue,
    ).toEqual([]);
    invoke.mockImplementation((name: string) =>
      name === "telemetry_delete"
        ? Promise.resolve()
        : Promise.reject(new Error("offline")),
    );
    expect(hasAnalyticsIdentity()).toBe(true);
    await deleteSharedAnalytics();
    expect(invoke).toHaveBeenCalledWith(
      "telemetry_delete",
      expect.objectContaining({ payload: expect.any(String) }),
    );
    expect(hasAnalyticsIdentity()).toBe(false);
  });
  it("preserves a newer snapshot when an older upload finishes", async () => {
    let finish: (() => void) | undefined;
    invoke.mockImplementation((name: string, args?: { payload?: string }) => {
      if (name === "telemetry_available") return Promise.resolve(true);
      if (
        name === "telemetry_send" &&
        args?.payload &&
        JSON.parse(args.payload).events.some(
          (event: { eventName: string }) => event.eventName === "turn_usage",
        )
      )
        return new Promise<void>((resolve) => {
          finish = resolve;
        });
      return Promise.resolve();
    });
    const row = (input: number) => [
      {
        provider: "codex",
        modelId: "model-a",
        totals: {
          input,
          output: 1,
          cacheRead: 0,
          cacheWrite: 0,
          turns: 1,
          usageNotReported: 0,
        },
      },
    ];
    query.mockResolvedValueOnce(row(10));
    await setAnalyticsEnabled(true);
    await vi.waitFor(() =>
      expect(
        JSON.parse(localStorage.getItem("vibegrid.analytics.v1")!).queue.some(
          (e: { eventName: string }) => e.eventName === "app_started",
        ),
      ).toBe(false),
    );
    void flushAnalytics();
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    query.mockResolvedValueOnce(row(20));
    await syncUsage();
    finish!();
    await vi.waitFor(() => {
      const stored = JSON.parse(localStorage.getItem("vibegrid.analytics.v1")!);
      expect(
        stored.queue.find(
          (e: { eventName: string }) => e.eventName === "turn_usage",
        ),
      ).toMatchObject({ revision: 2, inputTokens: 20 });
    });
  });
  it("reports versioned usage snapshots from the opt-in time", async () => {
    query.mockResolvedValueOnce([
      {
        provider: "codex",
        modelId: "model-a",
        totals: {
          input: 100,
          output: 20,
          cacheRead: 0,
          cacheWrite: 0,
          turns: 1,
          usageNotReported: 0,
        },
      },
    ]);
    await setAnalyticsEnabled(true);
    query.mockResolvedValueOnce([
      {
        provider: "codex",
        modelId: "model-a",
        totals: {
          input: 120,
          output: 25,
          cacheRead: 0,
          cacheWrite: 0,
          turns: 1,
          usageNotReported: 0,
        },
      },
    ]);
    await syncUsage();
    const stored = JSON.parse(localStorage.getItem("vibegrid.analytics.v1")!);
    const usage = stored.queue.find(
      (e: { eventName: string }) => e.eventName === "turn_usage",
    );
    expect(query).toHaveBeenCalledWith({ from: expect.any(Number) });
    expect(usage).toMatchObject({
      inputTokens: 120,
      outputTokens: 25,
      provider: "codex",
      model: "model-a",
      revision: 2,
    });
  });
  it("versions daily usage separately and retracts cleared history", async () => {
    const bucket = new Date().toISOString().slice(0, 10);
    const row = (input: number) => ({ bucket, provider: "codex", modelId: "model-a", totals: { input, output: 2, cacheRead: 0, cacheWrite: 0, turns: 1, usageNotReported: 0, total: input + 2, reportedCost: 0 } });
    querySeries.mockResolvedValueOnce([row(10)]);
    await setAnalyticsEnabled(true);
    querySeries.mockResolvedValueOnce([row(20)]);
    await syncUsage();
    let stored = JSON.parse(localStorage.getItem("vibegrid.analytics.v1")!);
    expect(stored.queue.find((event: {eventName: string}) => event.eventName === "daily_usage")).toMatchObject({usageDay: bucket, inputTokens: 20, revision: 2});
    querySeries.mockResolvedValueOnce([]);
    await syncUsage();
    stored = JSON.parse(localStorage.getItem("vibegrid.analytics.v1")!);
    expect(stored.queue.find((event: {eventName: string}) => event.eventName === "daily_usage")).toMatchObject({inputTokens: 0, usageReported: false, revision: 3});
  });
  it("retracts a cumulative model when local history is cleared", async () => {
    query.mockResolvedValueOnce([{provider: "codex", modelId: "model-a", totals: {input: 10, output: 2, cacheRead: 0, cacheWrite: 0, turns: 1, usageNotReported: 0}}]);
    await setAnalyticsEnabled(true);
    query.mockResolvedValueOnce([]);
    await syncUsage();
    const stored = JSON.parse(localStorage.getItem("vibegrid.analytics.v1")!);
    expect(stored.queue.find((event: {eventName: string}) => event.eventName === "turn_usage")).toMatchObject({inputTokens: 0, outputTokens: 0, usageReported: false, revision: 2});
  });
  it("does not report an unexpected exit after consent is withdrawn", async () => {
    await setAnalyticsEnabled(true);
    let finish: ((value: boolean) => void) | undefined;
    invoke.mockImplementation((name: string) => name === "telemetry_take_unclean_exit" ? new Promise(resolve => { finish = resolve; }) : Promise.reject(new Error("offline")));
    vi.useFakeTimers();
    try {
      startAnalytics();
      await setAnalyticsEnabled(false);
      finish?.(true);
      await Promise.resolve();
      const stored = JSON.parse(localStorage.getItem("vibegrid.analytics.v1")!);
      expect(stored.queue).toEqual([]);
      // Crash sharing is its own consent, so a pending crash is offered to
      // the host at startup whether or not analytics is on.
      expect(invoke.mock.calls.some(([name]) => name === "crash_report_take")).toBe(true);
    } finally { vi.useRealTimers(); }
  });
});
describe("crash reports", () => {
  it("shares a crash through its own consent, not analytics", async () => {
    invoke.mockImplementation((name: string) => {
      if (name === "crash_report_enabled") return Promise.resolve(true);
      if (name === "crash_consent_set_enabled") return Promise.resolve();
      if (name === "crash_report_take")
        return Promise.resolve({ version: 1, signal: "native_panic", arch: "aarch64", osVersion: "macos", stack: ["0x1 app::run"] });
      return Promise.reject(new Error("offline"));
    });
    expect(analyticsEnabled()).toBe(false);
    expect(await crashReportingEnabled()).toBe(true);
    await setCrashReportingEnabled(false);
    expect(invoke).toHaveBeenCalledWith("crash_consent_set_enabled", { enabled: false });
    expect(await flushCrashReports()).toBe(true);
    invoke.mockImplementation(() => Promise.reject(new Error("offline")));
    expect(await crashReportingEnabled()).toBe(false);
    expect(await flushCrashReports()).toBe(false);
    expect(localStorage.length).toBe(0);
  });
});
