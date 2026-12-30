// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
const listen = vi.hoisted(() => vi.fn());
const listeners = vi.hoisted(() => new Map<string, (event: { payload: unknown }) => void>());
const query = vi.hoisted(() => vi.fn());
const querySeries = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/app", () => ({
  getVersion: () => Promise.resolve("0.16.0"),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen }));
vi.mock("../usage/model/usageApi", () => ({ usageQueryModels: query, usageQueryModelSeries: querySeries }));
import {
  analyticsEnabled,
  deleteSharedAnalytics,
  flushAnalytics,
  hasAnalyticsIdentity,
  setAnalyticsEnabled,
  syncUsage,
  startAnalytics,
  stopAnalytics,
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
  telemetryDiagnostics,
} from "./telemetry";

const RETRY_KEY = "vibegrid.analytics.v1:retry";

beforeEach(() => {
  localStorage.clear();
  invoke.mockReset();
  listen.mockReset();
  listeners.clear();
  query.mockReset();
  querySeries.mockReset();
  listen.mockImplementation((name: string, handler: (event: { payload: unknown }) => void) => {
    listeners.set(name, handler);
    return Promise.resolve(() => undefined);
  });
  invoke.mockImplementation((name: string) =>
    name === "telemetry_available"
      ? Promise.resolve(true)
      : Promise.reject(new Error("offline")),
  );
  query.mockResolvedValue([]);
  querySeries.mockResolvedValue([]);
});

afterEach(() => {
  stopAnalytics();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function stored() {
  return JSON.parse(localStorage.getItem("vibegrid.analytics.v1")!);
}

describe("anonymous analytics", () => {
  it("queues only bounded automation outcomes with consent", async () => {
    trackFeatureAction("automations", "automation_attempt_started");
    expect(localStorage.length).toBe(0);
    await setAnalyticsEnabled(true);
    for (const action of ["automation_attempt_started", "automation_attempt_succeeded", "automation_attempt_failed", "automation_attempt_cancelled"] as const) trackFeatureAction("automations", action);
    const events = stored().queue.filter((e: { feature?: string }) => e.feature === "automations");
    expect(events.map((e: { action: string }) => e.action)).toEqual(["automation_attempt_started", "automation_attempt_succeeded", "automation_attempt_failed", "automation_attempt_cancelled"]);
    for (const event of events) for (const key of ["name", "prompt", "error", "path", "sessionId"]) expect(event).not.toHaveProperty(key);
  });
  it("reports a root renderer failure only with analytics consent and without error contents", async () => {
    trackRendererFailure();
    expect(localStorage.length).toBe(0);
    await setAnalyticsEnabled(true);
    trackRendererFailure();
    const event = stored().queue.find((e: { eventName: string }) => e.eventName === "app_crash");
    expect(event).toMatchObject({ eventName: "app_crash", errorCode: "react_render" });
    for (const key of ["message", "stack", "path", "prompt"]) expect(event).not.toHaveProperty(key);
  });
  it("shares reported costs only after separate consent, using a post-consent window", async () => {
    await setAnalyticsEnabled(true);
    query.mockClear();
    query.mockResolvedValue([{ provider: "codex", modelId: "model-test", totals: { reportedCost: 1.25 } }]);
    const before = Date.now();
    setCostSharingEnabled(true);
    await vi.waitFor(() => expect(stored().queue.some((e: { eventName: string }) => e.eventName === "cost_usage")).toBe(true));
    expect(query).toHaveBeenCalledWith({ from: expect.any(Number) });
    expect(query.mock.calls[0][0].from).toBeGreaterThanOrEqual(before);
    expect(stored().queue.find((e: { eventName: string }) => e.eventName === "cost_usage")).toMatchObject({ provider: "codex", model: "model-test", reportedCostMicros: 1250000 });
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("cost_consent_set_enabled", { enabled: true }),
    );
    setCostSharingEnabled(true);
    expect(stored().costEpoch).toBe(stored().costEpoch);
    setCostSharingEnabled(false);
    expect(costSharingEnabled()).toBe(false);
    expect(stored().queue.some((e: { eventName: string }) => e.eventName === "cost_usage")).toBe(false);
    expect(invoke).toHaveBeenCalledWith("cost_consent_set_enabled", { enabled: false });
  });
  it("does not queue cost if consent is withdrawn during the ledger query", async () => {
    await setAnalyticsEnabled(true);
    let finish: (rows: unknown[]) => void = () => {};
    query.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    setCostSharingEnabled(true);
    setCostSharingEnabled(false);
    finish([{ provider: "codex", modelId: "model-test", totals: { reportedCost: 12 } }]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(stored().queue.some((e: { eventName: string }) => e.eventName === "cost_usage")).toBe(false);
  });
  it("retracts a previously reported amount when local usage is cleared", async () => {
    await setAnalyticsEnabled(true);
    query.mockResolvedValue([{ provider: "codex", modelId: "model-test", totals: { reportedCost: 1.25 } }]);
    setCostSharingEnabled(true);
    await vi.waitFor(() => expect(stored().costSnapshots["codex/model-test"]).toBeTruthy());
    query.mockResolvedValue([]);
    await syncCostUsage();
    const events = stored().queue.filter((e: { eventName: string }) => e.eventName === "cost_usage");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ revision: 2, reportedCostMicros: 0 });
  });
  it("records known provider authentication signals only after consent", async () => {
    trackProviderAuth("claude", "provider_sign_in_opened");
    expect(localStorage.length).toBe(0);
    await setAnalyticsEnabled(true);
    trackProviderAuth("private-account", "provider_sign_in_opened");
    trackProviderAuth("minimax", "provider_sign_in_opened");
    trackProviderAuth("claude", "provider_sign_in_confirmed");
    const events = stored().queue.filter((e: { eventName: string }) => e.eventName === "feature_action");
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ feature: "settings", provider: "minimax", action: "provider_sign_in_opened" });
    expect(events[1]).toMatchObject({ feature: "settings", provider: "claude", action: "provider_sign_in_confirmed" });
    for (const event of events) for (const field of ["accountId", "command", "email", "error", "token"]) expect(event).not.toHaveProperty(field);
  });
  it("records connector and phone actions only after consent without sensitive fields", async () => {
    trackFeatureAction("mobile", "mobile_phone_paired");
    expect(localStorage.length).toBe(0);
    await setAnalyticsEnabled(true);
    trackFeatureAction("plugins", "connector_connect_requested");
    trackFeatureAction("mobile", "mobile_phone_paired");
    const events = stored().queue.filter((event: { eventName: string }) => event.eventName === "feature_action");
    expect(events.map((event: { action: string }) => event.action)).toEqual(["connector_connect_requested", "mobile_phone_paired"]);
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
    const events = stored().queue;
    const action = events.find((event: { eventName: string }) => event.eventName === "feature_action");
    expect(action).toMatchObject({ feature: "terminal", action: "project_action_requested" });
    expect(action).not.toHaveProperty("command");
    expect(action).not.toHaveProperty("path");
  });
  it("records capture and quick-launch actions only with consent and without content", async () => {
    trackFeatureAction("appsnap", "appsnap_captured");
    expect(localStorage.length).toBe(0);
    await setAnalyticsEnabled(true);
    trackFeatureAction("appsnap", "appsnap_captured");
    trackFeatureAction("quick_composer", "quick_session_launched");
    const events = stored().queue.filter((event: { eventName: string }) => event.eventName === "feature_action");
    expect(events.map((event: { action: string }) => event.action)).toEqual(["appsnap_captured", "quick_session_launched"]);
    for (const event of events) for (const field of ["path", "title", "prompt", "screenshot", "appName", "attachments"]) expect(event).not.toHaveProperty(field);
  });
  it("records only bounded turn outcome metadata after consent", async () => {
    trackTurnOutcome("codex", "completed", 420);
    expect(localStorage.length).toBe(0);
    await setAnalyticsEnabled(true);
    trackTurnOutcome("codex", "failed", 1200);
    trackTurnOutcome("codex", "completed", 86_400_001);
    const events = stored().queue.filter((event: { eventName: string }) => event.eventName === "agent_turn_finished");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ provider: "codex", outcome: "failed", durationMs: 1200 });
    expect(events[0]).not.toHaveProperty("prompt");
  });
  it("does not collect before consent and erases the queue on disable", async () => {
    trackFeature("usage");
    expect(localStorage.length).toBe(0);
    await setAnalyticsEnabled(true);
    trackFeature("usage");
    expect(stored().queue.map((e: { eventName: string }) => e.eventName)).toContain("feature_opened");
    expect(JSON.stringify(stored())).not.toContain("prompt");
    expect(invoke).toHaveBeenCalledWith("analytics_set_enabled", { enabled: true });
    await setAnalyticsEnabled(false);
    expect(analyticsEnabled()).toBe(false);
    expect(invoke).toHaveBeenCalledWith("analytics_set_enabled", { enabled: false });
    const disabled = stored();
    expect(disabled.enabled).toBe(false);
    expect(disabled.queue).toEqual([]);
  });
  it("stops collecting when disabled and deletes the remote identity on request", async () => {
    await setAnalyticsEnabled(true);
    await setAnalyticsEnabled(false);
    trackFeature("usage");
    expect(stored().queue).toEqual([]);
    invoke.mockImplementation((name: string) =>
      name === "telemetry_delete"
        ? Promise.resolve('{"deleted":true}')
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
          (event: { eventName: string; revision?: number }) => event.eventName === "turn_usage" && event.revision === 1,
        )
      )
        return new Promise<string>((resolve) => {
          finish = () => resolve('{"accepted":2,"rejectedEventIds":[]}');
        });
      return Promise.resolve('{"accepted":1,"rejectedEventIds":[]}');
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
    void flushAnalytics(true);
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    query.mockResolvedValueOnce(row(20));
    await syncUsage();
    finish!();
    await vi.waitFor(() => {
      expect(
        stored().queue.find(
          (e: { eventName: string }) => e.eventName === "turn_usage",
        ),
      ).toMatchObject({ revision: 2, inputTokens: 20 });
    });
    expect(stored().snapshots["codex/model-a"]).toMatchObject({ revision: 2, acknowledged: 1 });
  });
  it("reports versioned usage snapshots from the opt-in time", async () => {
    query.mockResolvedValueOnce([
      {
        provider: "codex",
        modelId: "model-a",
        totals: { input: 100, output: 20, cacheRead: 0, cacheWrite: 0, turns: 1, usageNotReported: 0 },
      },
    ]);
    await setAnalyticsEnabled(true);
    query.mockResolvedValueOnce([
      {
        provider: "codex",
        modelId: "model-a",
        totals: { input: 120, output: 25, cacheRead: 0, cacheWrite: 0, turns: 1, usageNotReported: 0 },
      },
    ]);
    await syncUsage();
    const storedData = stored();
    const usage = storedData.queue.find((e: { eventName: string }) => e.eventName === "turn_usage");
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
    expect(stored().queue.find((event: { eventName: string }) => event.eventName === "daily_usage")).toMatchObject({ usageDay: bucket, inputTokens: 20, revision: 2 });
    querySeries.mockResolvedValueOnce([]);
    await syncUsage();
    expect(stored().queue.find((event: { eventName: string }) => event.eventName === "daily_usage")).toMatchObject({ inputTokens: 0, usageReported: false, revision: 3 });
  });
  it("shares 28 days of daily totals only when the consent wording said so", async () => {
    const day = 86400_000;
    const oldest = Date.parse(new Date(Date.now() - 27 * day).toISOString().slice(0, 10));
    const bucket = new Date(Date.now() - 10 * day).toISOString().slice(0, 10);
    querySeries.mockResolvedValue([{ bucket, provider: "codex", modelId: "model-a", totals: { input: 10, output: 2, cacheRead: 90, cacheWrite: 0, turns: 1, usageNotReported: 0, total: 102, reportedCost: 3 } }]);
    const before = Date.now();
    await setAnalyticsEnabled(true);
    expect(querySeries).toHaveBeenLastCalledWith({ from: oldest }, 0, "day");
    const shared = stored().queue.find((event: { eventName: string }) => event.eventName === "daily_usage");
    expect(shared).toMatchObject({ usageDay: bucket, inputTokens: 10, outputTokens: 2, cacheReadTokens: 90 });
    for (const key of ["reportedCostMicros", "sessionId", "project"]) expect(shared).not.toHaveProperty(key);
    expect(query.mock.calls[0][0].from).toBeGreaterThanOrEqual(before);

    localStorage.setItem("vibegrid.analytics.v1", JSON.stringify({ ...stored(), consentWording: 2 }));
    await syncUsage();
    expect(querySeries).toHaveBeenLastCalledWith({ from: stored().since }, 0, "day");
  });
  it("retracts a cumulative model when local history is cleared", async () => {
    query.mockResolvedValueOnce([{ provider: "codex", modelId: "model-a", totals: { input: 10, output: 2, cacheRead: 0, cacheWrite: 0, turns: 1, usageNotReported: 0 } }]);
    await setAnalyticsEnabled(true);
    query.mockResolvedValueOnce([]);
    await syncUsage();
    expect(stored().queue.find((event: { eventName: string }) => event.eventName === "turn_usage")).toMatchObject({ inputTokens: 0, outputTokens: 0, usageReported: false, revision: 2 });
  });
  it("records one launch per start and describes the device only under the new wording", async () => {
    const device = { arch: "aarch64", osVersion: "15.2" };
    invoke.mockImplementation((name: string) =>
      name === "telemetry_available" ? Promise.resolve(true)
        : name === "telemetry_device" ? Promise.resolve(device)
          : Promise.reject(new Error("offline")));
    await setAnalyticsEnabled(true);
    const launches = () => stored().queue.filter((event: { eventName: string }) => event.eventName === "app_started");
    expect(launches()).toEqual([expect.objectContaining(device)]);
    const older = stored();
    delete older.consentWording;
    older.queue = [];
    localStorage.setItem("vibegrid.analytics.v1", JSON.stringify(older));
    startAnalytics();
    await vi.waitFor(() => expect(launches()).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(launches()).toHaveLength(1);
    expect(launches()[0]).not.toHaveProperty("arch");
  });
  it("does not report an unexpected exit after consent is withdrawn", async () => {
    await setAnalyticsEnabled(true);
    let finish: ((value: boolean) => void) | undefined;
    invoke.mockImplementation((name: string) => name === "telemetry_take_unclean_exit" ? new Promise<boolean>((resolve) => { finish = resolve; }) : Promise.reject(new Error("offline")));
    vi.useFakeTimers();
    try {
      startAnalytics();
      await setAnalyticsEnabled(false);
      finish?.(true);
      await Promise.resolve();
      expect(stored().queue).toEqual([]);
      expect(invoke.mock.calls.some(([name]) => name === "crash_report_take")).toBe(true);
    } finally {
      stopAnalytics();
      vi.useRealTimers();
    }
  });
});

describe("crash reports", () => {
  it("shares a crash through its own consent and identity envelope, not analytics", async () => {
    const identity = {
      installationId: "11111111-1111-4111-8111-111111111111",
      installationKey: "a".repeat(64),
    };
    let crashConsent = true;
    const sentPayloads: string[] = [];
    invoke.mockImplementation((name: string, args?: { payload?: string }) => {
      if (name === "crash_report_enabled") return Promise.resolve(crashConsent);
      if (name === "crash_consent_set_enabled" || name === "analytics_set_enabled") return Promise.resolve(undefined);
      if (name === "telemetry_sync_identity") return Promise.resolve(identity);
      if (name === "crash_report_take")
        return Promise.resolve({
          signal: "native_panic",
          arch: "aarch64",
          osVersion: "macos aarch64",
          fingerprint: "0123456789abcdef0123456789abcdef",
          stack: ["0x1 app::run"],
        });
      if (name === "telemetry_send" && args?.payload) {
        sentPayloads.push(args.payload);
        return Promise.resolve('{"accepted":1,"duplicate":0,"stale":0,"rejected":0,"rejectedEventIds":[]}');
      }
      return Promise.reject(new Error("offline"));
    });
    expect(analyticsEnabled()).toBe(false);
    expect(await crashReportingEnabled()).toBe(true);
    expect(await flushCrashReports()).toBe(true);
    await vi.waitFor(() => expect(sentPayloads.length).toBe(1));
    const envelope = JSON.parse(sentPayloads[0]);
    expect(envelope).toMatchObject({ ...identity, schemaVersion: 1 });
    expect(envelope.events).toHaveLength(1);
    expect(envelope.events[0]).toMatchObject({
      eventName: "crash_report",
      errorCode: "native_panic",
      signal: "native_panic",
      arch: "aarch64",
      osVersion: "macos aarch64",
      fingerprint: "0123456789abcdef0123456789abcdef",
      stack: ["0x1 app::run"],
    });
    await vi.waitFor(() => expect(stored().crashQueue).toEqual([]));
    expect(stored().enabled).toBe(false);
    expect(stored().queue).toEqual([]);
  });

  it("drops a taken crash locally when crash consent is off and clears crashQueue on revoke", async () => {
    let crashConsent = true;
    const sent: string[] = [];
    invoke.mockImplementation((name: string, args?: { payload?: string; enabled?: boolean }) => {
      if (name === "crash_report_enabled") return Promise.resolve(crashConsent);
      if (name === "crash_consent_set_enabled") {
        crashConsent = args?.enabled === true;
        return Promise.resolve(undefined);
      }
      if (name === "crash_report_take")
        return Promise.resolve({
          signal: "native_panic",
          arch: "arm",
          osVersion: "linux aarch64",
          stack: ["frame A"],
        });
      if (name === "telemetry_send" && args?.payload) {
        sent.push(args.payload);
        return Promise.reject("NETWORK: offline");
      }
      return Promise.reject(new Error("offline"));
    });
    expect(await flushCrashReports()).toBe(true);
    await vi.waitFor(() => expect(stored().crashQueue.length).toBe(1));
    await vi.waitFor(() => expect(sent.length).toBeGreaterThanOrEqual(1));
    expect(JSON.parse(sent[0]).events[0].eventName).toBe("crash_report");

    crashConsent = false;
    await flushAnalytics(true);
    expect(stored().crashQueue).toEqual([]);

    await setCrashReportingEnabled(false);
    expect(invoke).toHaveBeenCalledWith("crash_consent_set_enabled", { enabled: false });
    expect(stored().crashQueue).toEqual([]);
  });
});

describe("queue retry, poison handling and contract guards", () => {
  it("drops server-rejected eventIds without marking rejected snapshots acknowledged or looping", async () => {
    let failUsage = false;
    invoke.mockImplementation((name: string, args?: { payload?: string }) => {
      if (name === "telemetry_available") return Promise.resolve(true);
      if (name === "telemetry_send" && args?.payload) {
        const events = JSON.parse(args.payload).events as { eventId: string; eventName: string }[];
        const rejected = failUsage ? events.filter((e) => e.eventName === "turn_usage").map((e) => e.eventId) : [];
        return Promise.resolve(JSON.stringify({ accepted: events.length - rejected.length, duplicate: 0, stale: 0, rejected: rejected.length, rejectedEventIds: rejected }));
      }
      return Promise.resolve(undefined);
    });
    const rowB = { provider: "codex", modelId: "model-b", totals: { input: 99, output: 2, cacheRead: 0, cacheWrite: 0, turns: 1, usageNotReported: 0 } };
    query.mockResolvedValue([rowB]);
    await setAnalyticsEnabled(true);
    failUsage = true;
    await syncUsage();
    await syncUsage();
    trackFeatureAction("terminal", "project_action_requested");
    await flushAnalytics(true);

    const data = stored();
    expect(data.queue.some((e: { eventName: string }) => e.eventName === "turn_usage")).toBe(false);
    const rejectedSnapshot = data.snapshots["codex/model-b"];
    expect(rejectedSnapshot.acknowledged).toBe(0);
    expect(rejectedSnapshot.discardedRevision).toBe(rejectedSnapshot.revision);
    await syncUsage();
    expect(stored().queue.some((e: { eventName: string; model?: string }) => e.eventName === "turn_usage" && e.model === "model-b")).toBe(false);
  });

  it("drops a 4xx batch without wiping identity on 400 or 401", async () => {
    let mode: "400" | "401" | "ok" = "ok";
    const beforeIds: string[] = [];
    invoke.mockImplementation((name: string) => {
      if (name === "telemetry_available") return Promise.resolve(true);
      if (name === "telemetry_send") {
        if (mode === "400") return Promise.reject("HTTP 400");
        if (mode === "401") return Promise.reject("HTTP 401");
        return Promise.resolve('{"accepted":1,"rejectedEventIds":[]}');
      }
      return Promise.resolve(undefined);
    });
    await setAnalyticsEnabled(true);
    await flushAnalytics(true);
    beforeIds.push(stored().id, stored().key);

    mode = "400";
    trackFeatureAction("terminal", "project_action_requested");
    await flushAnalytics(true);
    expect(stored().queue).toEqual([]);
    expect(stored().id).toBe(beforeIds[0]);
    expect(stored().key).toBe(beforeIds[1]);
    expect(telemetryDiagnostics().droppedLocalCount).toBeGreaterThan(0);

    mode = "401";
    trackFeatureAction("terminal", "project_action_requested");
    await flushAnalytics(true);
    expect(stored().id).toBe(beforeIds[0]);
    expect(stored().key).toBe(beforeIds[1]);
    expect(hasAnalyticsIdentity()).toBe(true);
  });

  it("backs off exponentially with jitter on 5xx and respects nextRetryAt", async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    let fail = true;
    let sendCalls = 0;
    invoke.mockImplementation((name: string) => {
      if (name === "telemetry_available") return Promise.resolve(true);
      if (name === "telemetry_send") {
        sendCalls += 1;
        return fail
          ? Promise.reject("HTTP 500")
          : Promise.resolve('{"accepted":10,"rejectedEventIds":[]}');
      }
      return Promise.resolve(undefined);
    });
    try {
      await setAnalyticsEnabled(true);
      await flushAnalytics(true);
      expect(sendCalls).toBe(1);
      expect(telemetryDiagnostics().backoffMs).toBe(60_000);
      expect(telemetryDiagnostics().nextRetryAt).toBe(Date.now() + 60_000);

      trackFeatureAction("terminal", "project_action_requested");
      await flushAnalytics();
      expect(sendCalls).toBe(1);

      vi.advanceTimersByTime(60_000);
      await flushAnalytics();
      expect(sendCalls).toBe(2);
      expect(telemetryDiagnostics().backoffMs).toBe(120_000);

      fail = false;
      vi.advanceTimersByTime(119_999);
      await flushAnalytics();
      expect(sendCalls).toBe(2);

      vi.advanceTimersByTime(1);
      await flushAnalytics();
      expect(sendCalls).toBe(3);
      expect(stored().queue).toEqual([]);
      expect(telemetryDiagnostics().backoffMs).toBe(0);
      expect(localStorage.getItem(RETRY_KEY)).toBeNull();
    } finally {
      stopAnalytics();
      vi.useRealTimers();
    }
  });

  it("accounts for oldest events dropped at the 500 queue cap", async () => {
    await setAnalyticsEnabled(true);
    for (let i = 0; i < 520; i += 1) trackFeatureAction("terminal", "project_action_requested");
    const data = stored();
    expect(data.queue.length).toBe(500);
    expect(data.droppedLocalCount).toBeGreaterThanOrEqual(20);
  });

  it("drops invalid action/feature pairs and invalid optional fields before enqueue", async () => {
    await setAnalyticsEnabled(true);
    const baseline = stored().queue.length;
    trackFeatureAction("terminal", "canvas_created" as never);
    trackFeatureAction("settings", "provider_login_requested");
    const afterInvalid = stored().queue.filter((e: { eventName: string }) => e.eventName === "feature_action");
    expect(afterInvalid.length).toBe(0);
    expect(stored().droppedLocalCount).toBeGreaterThanOrEqual(2);
    expect(stored().queue.length).toBe(baseline);

    trackFeatureAction("automations", "automation_attempt_succeeded", {
      outcome: "completed",
      durationMs: 42.4,
      runId: "not-a-uuid",
      scheduleType: "cron",
    });
    trackFeatureAction("settings", "provider_login_requested", { provider: "alysis" });
    const actions = stored().queue.filter((e: { eventName: string }) => e.eventName === "feature_action");
    expect(actions).toHaveLength(2);
    expect(actions[0]).toMatchObject({ action: "automation_attempt_succeeded", outcome: "completed", durationMs: 42, scheduleType: "cron" });
    expect(actions[0]).not.toHaveProperty("runId");
    expect(actions[1]).toMatchObject({ feature: "settings", action: "provider_login_requested", provider: "alysis" });
  });

  it("routes native Rust telemetry:action events through the TS queue with dedupe", async () => {
    await setAnalyticsEnabled(true);
    await flushAnalytics(true);
    startAnalytics();
    const handler = listeners.get("telemetry:action");
    expect(handler).toBeTypeOf("function");
    const nativeEvent = {
      eventId: "33333333-3333-4333-8333-333333333333",
      eventName: "feature_action",
      feature: "computer_use",
      action: "computer_action_completed",
      outcome: "completed",
      kindLabel: "click",
    };
    handler!({ payload: nativeEvent });
    handler!({ payload: nativeEvent });
    handler!({ payload: { ...nativeEvent, eventId: "44444444-4444-4444-8444-444444444444", feature: "terminal", action: "canvas_created" } });
    const native = stored().queue.filter((e: { feature?: string }) => e.feature === "computer_use");
    expect(native).toHaveLength(1);
    expect(native[0]).toMatchObject({ eventId: nativeEvent.eventId, feature: "computer_use", action: "computer_action_completed", outcome: "completed", kindLabel: "click" });
    expect(JSON.stringify(native[0])).not.toContain("null");
  });

  it("adopts canonical Rust identity and syncs Rust consent state", async () => {
    const rustIdentity = {
      installationId: "22222222-2222-4222-8222-222222222222",
      installationKey: "b".repeat(64),
    };
    const order: string[] = [];
    invoke.mockImplementation((name: string) => {
      order.push(name);
      if (name === "telemetry_available") return Promise.resolve(true);
      if (name === "telemetry_sync_identity") return Promise.resolve(rustIdentity);
      return Promise.resolve(undefined);
    });
    await setAnalyticsEnabled(true);
    expect(stored().id).toBe(rustIdentity.installationId);
    expect(stored().key).toBe(rustIdentity.installationKey);
    expect(order.indexOf("telemetry_sync_identity")).toBeLessThan(order.lastIndexOf("analytics_set_enabled"));
    expect(invoke).toHaveBeenCalledWith("telemetry_sync_identity", {
      legacy: expect.objectContaining({ installationKey: expect.any(String) }),
    });
  });
});
