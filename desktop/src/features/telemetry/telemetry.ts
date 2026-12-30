import { invoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import { listen } from "@tauri-apps/api/event";
import { usageQueryModels, usageQueryModelSeries } from "../usage/model/usageApi";
import {
  CONTRACT_ERROR_CODES,
  CONTRACT_FEATURES,
  CONTRACT_KIND_LABELS,
  CONTRACT_OUTCOMES,
  CONTRACT_PROVIDERS,
  CONTRACT_SCHEDULE_TYPES,
  FEATURE_ACTIONS,
} from "./contract-enums.gen";

const KEY = "vibegrid.analytics.v1";
const CHANGE = "vibegrid:analytics-change";
const MAX_QUEUE = 500;
const MAX_BATCH = 50;
const MIN_BACKOFF_MS = 60_000;
const MAX_BACKOFF_MS = 15 * 60_000;
const FLUSH_DEBOUNCE_MS = 5_000;
const FLUSH_QUEUE_THRESHOLD = 40;
const BASE_RETRY_KEY = `${KEY}:retry`;

export type Feature = (typeof CONTRACT_FEATURES)[number];
export type ErrorCode = (typeof CONTRACT_ERROR_CODES)[number];
type Outcome = (typeof CONTRACT_OUTCOMES)[number];
type ScheduleType = (typeof CONTRACT_SCHEDULE_TYPES)[number];
type KindLabel = (typeof CONTRACT_KIND_LABELS)[number];
export type FeatureAction = keyof typeof FEATURE_ACTIONS;
type ProviderAuthAction =
  | "provider_sign_in_opened"
  | "provider_sign_in_confirmed"
  | "provider_sign_in_timed_out"
  | "provider_login_requested"
  | "provider_login_returned"
  | "provider_login_verified"
  | "provider_login_failed"
  | "provider_login_verification_failed";
type ActionExtras = {
  outcome?: Outcome;
  durationMs?: number;
  runId?: string;
  scheduleType?: ScheduleType;
  kindLabel?: KindLabel;
  provider?: string;
};
type Arch = "aarch64" | "x86_64" | "x86" | "arm" | "other";
type Event = {
  eventId: string;
  eventName:
    | "app_started"
    | "app_ready"
    | "app_active"
    | "feature_opened"
    | "feature_action"
    | "agent_session_started"
    | "agent_turn_finished"
    | "turn_usage"
    | "daily_usage"
    | "cost_usage"
    | "app_error"
    | "app_crash"
    | "app_unclean_exit"
    | "crash_report"
    | "heartbeat"
    | "notice_event";
  occurredAt: string;
  platform: string;
  appVersion: string;
  feature?: Feature;
  provider?: string;
  model?: string;
  errorCode?: ErrorCode;
  usageReported?: boolean;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  turns?: number;
  unreportedTurns?: number;
  revision?: number;
  durationMs?: number;
  usageDay?: string;
  reportedCostMicros?: number;
  outcome?: Outcome;
  action?: FeatureAction;
  runId?: string;
  scheduleType?: ScheduleType;
  kindLabel?: KindLabel;
  signal?: string;
  arch?: Arch;
  osVersion?: string;
  locale?: string;
  activeTurns?: number;
  queuedTurns?: number;
  fingerprint?: string;
  stack?: string[];
};
type Snapshot = {
  id: string;
  revision: number;
  acknowledged: number;
  fingerprint: string;
  discardedRevision?: number;
};
type Store = {
  enabled: boolean;
  id: string;
  key: string;
  queue: Event[];
  crashQueue: Event[];
  snapshots: Record<string, Snapshot>;
  since: number;
  consentWording?: number;
  costSince?: number;
  costSnapshots?: Record<string, Snapshot>;
  costEpoch?: string;
  droppedLocalCount?: number;
  diagnostics?: string[];
};
type BackoffState = { backoffMs: number; nextRetryAt: number };
type NativeActionPayload = {
  eventId?: unknown;
  feature?: unknown;
  action?: unknown;
  outcome?: unknown;
  durationMs?: unknown;
  runId?: unknown;
  scheduleType?: unknown;
  kindLabel?: unknown;
  provider?: unknown;
};
type NativeTelemetryStatus = {
  enabled?: unknown;
  cost?: unknown;
  installationId?: unknown;
};
export type PendingCrashReport = {
  signal: string;
  arch: string;
  osVersion?: string;
  fingerprint?: string;
  stack: string[];
};

let version = "unknown";
let syncing = false;
let syncingCost = false;
let started = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let flushChain: Promise<void> = Promise.resolve();
let intervalIds: number[] = [];
let onlineHandler: (() => void) | null = null;
let unlistenAction: (() => void) | null = null;

const platform = /Mac/i.test(navigator.platform)
  ? "macos"
  : /Win/i.test(navigator.platform)
    ? "windows"
    : /Linux/i.test(navigator.platform)
      ? "linux"
      : "other";

function isUuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

function isKey(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

function loadBackoff(): BackoffState {
  try {
    const raw = JSON.parse(localStorage.getItem(BASE_RETRY_KEY) ?? "null");
    if (
      raw &&
      typeof raw.backoffMs === "number" &&
      typeof raw.nextRetryAt === "number"
    ) {
      return raw as BackoffState;
    }
  } catch {}
  return { backoffMs: 0, nextRetryAt: 0 };
}

function saveBackoff(value: BackoffState) {
  try {
    if (!value.nextRetryAt && !value.backoffMs) {
      localStorage.removeItem(BASE_RETRY_KEY);
    } else {
      localStorage.setItem(BASE_RETRY_KEY, JSON.stringify(value));
    }
  } catch {}
}

function load(): Store | null {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (
      !raw ||
      typeof raw.id !== "string" ||
      typeof raw.key !== "string" ||
      !Array.isArray(raw.queue) ||
      typeof raw.enabled !== "boolean"
    ) {
      return null;
    }
    const v = raw as Store;
    if (!Array.isArray(v.crashQueue)) v.crashQueue = [];
    if (!v.snapshots || typeof v.snapshots !== "object") v.snapshots = {};
    return v;
  } catch {
    return null;
  }
}

function save(value: Store) {
  localStorage.setItem(KEY, JSON.stringify(value));
}

function secret() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}

function freshIdentity(): { installationId: string; installationKey: string } {
  return { installationId: crypto.randomUUID(), installationKey: secret() };
}

function isValidIdentity(value: unknown): value is { installationId: string; installationKey: string } {
  return (
    !!value &&
    typeof value === "object" &&
    isUuid((value as { installationId?: unknown }).installationId) &&
    isKey((value as { installationKey?: unknown }).installationKey)
  );
}

function acknowledgedFloor(snapshot: Snapshot): number {
  return Math.max(snapshot.acknowledged ?? 0, snapshot.discardedRevision ?? 0);
}

function noteDiagnostic(data: Store, code: string, count = 1) {
  data.droppedLocalCount = (data.droppedLocalCount ?? 0) + count;
  data.diagnostics = [...(data.diagnostics ?? []), code].slice(-20);
}

export function telemetryDiagnostics(): {
  droppedLocalCount: number;
  diagnostics: string[];
  nextRetryAt: number;
  backoffMs: number;
} {
  const data = load();
  const backoff = loadBackoff();
  return {
    droppedLocalCount: data?.droppedLocalCount ?? 0,
    diagnostics: data?.diagnostics ?? [],
    nextRetryAt: backoff.nextRetryAt,
    backoffMs: backoff.backoffMs,
  };
}

export function analyticsEnabled(): boolean {
  return load()?.enabled === true;
}

export function consentedAnalyticsIdentity(): { installationId: string; installationKey: string } | null {
  const data = load();
  return data?.enabled ? { installationId: data.id, installationKey: data.key } : null;
}

export function storedAnalyticsIdentity(): { installationId: string; installationKey: string } | null {
  const data = load();
  return data && isUuid(data.id) && isKey(data.key)
    ? { installationId: data.id, installationKey: data.key }
    : null;
}

export function analyticsAvailable(): Promise<boolean> {
  return invoke("telemetry_available");
}

async function syncIdentityWithNative(
  adopt: { installationId: string; installationKey: string },
): Promise<{ installationId: string; installationKey: string }> {
  try {
    const remote = await invoke<unknown>("telemetry_sync_identity", { legacy: adopt });
    if (isValidIdentity(remote)) return remote;
  } catch {}
  return adopt;
}

export async function setAnalyticsEnabled(enabled: boolean): Promise<void> {
  if (!enabled) {
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    const previous = load();
    if (previous) {
      previous.enabled = false;
      previous.queue = [];
      previous.snapshots = {};
      delete previous.costSince;
      delete previous.costEpoch;
      previous.costSnapshots = {};
      save(previous);
    }
    saveBackoff({ backoffMs: 0, nextRetryAt: 0 });
    window.dispatchEvent(new Event(CHANGE));
    await invoke("analytics_set_enabled", { enabled: false }).catch(() => undefined);
    return;
  }
  if (!(await analyticsAvailable()))
    throw new Error("Analytics is unavailable in this build.");
  const previous = load();
  const candidate =
    previous && isUuid(previous.id) && isKey(previous.key)
      ? { installationId: previous.id, installationKey: previous.key }
      : freshIdentity();
  const synced = await syncIdentityWithNative(candidate);
  const store: Store = {
    enabled: true,
    id: synced.installationId,
    key: synced.installationKey,
    queue: [],
    crashQueue: previous?.crashQueue ?? [],
    snapshots: {},
    since: Date.now(),
    consentWording: CONSENT_WORDING,
  };
  save(store);
  saveBackoff({ backoffMs: 0, nextRetryAt: 0 });
  await invoke("analytics_set_enabled", { enabled: true }).catch(() => undefined);
  window.dispatchEvent(new Event(CHANGE));
  await beginAnalytics();
}

const DEVICE_FACTS_WORDING = 2;
const USAGE_HISTORY_WORDING = 3;
const CONSENT_WORDING = USAGE_HISTORY_WORDING;
const USAGE_HISTORY_DAYS = 28;

async function deviceFactsIfAgreed(): Promise<Partial<Event>> {
  if ((load()?.consentWording ?? 1) < DEVICE_FACTS_WORDING) return {};
  const facts: Partial<Event> = {};
  const locale = /^([a-z]{2,3})(?:-[A-Za-z]{4})?(?:-([A-Z]{2}))?$/.exec(navigator.language ?? "");
  if (locale) facts.locale = locale[2] ? `${locale[1]}-${locale[2]}` : locale[1];
  try {
    const device = await invoke<{ arch?: unknown; osVersion?: unknown }>("telemetry_device");
    if (["aarch64", "x86_64", "x86", "arm", "other"].includes(String(device?.arch)))
      facts.arch = device.arch as Arch;
    if (typeof device?.osVersion === "string" && /^[a-zA-Z0-9 ._()[\]-]{1,64}$/.test(device.osVersion))
      facts.osVersion = device.osVersion;
  } catch {}
  if (!facts.osVersion && platform === "windows") {
    // EXTERNAL(Windows): both Windows 10 and 11 report version 10.0; only the WebView2 client hint tells them apart.
    try {
      const hints = (navigator as { userAgentData?: { getHighEntropyValues(keys: string[]): Promise<{ platformVersion?: string }> } }).userAgentData;
      const major = Number((await hints?.getHighEntropyValues(["platformVersion"]))?.platformVersion?.split(".")[0]);
      if (major > 0) facts.osVersion = major >= 13 ? "11" : "10";
    } catch {}
  }
  return facts;
}

let liveTurns = { active: 0, queued: 0 };
export function setLiveTurns(active: number, queued: number) {
  liveTurns = { active, queued };
}

function makeEvent(eventName: Event["eventName"], props: Partial<Event> = {}): Event {
  return {
    eventId: crypto.randomUUID(),
    eventName,
    occurredAt: new Date().toISOString(),
    platform,
    appVersion: version,
    ...props,
  };
}

function scheduleFlush() {
  const data = load();
  if (!data) return;
  const pendingAnalytics = data.enabled ? data.queue.length : 0;
  if (pendingAnalytics + data.crashQueue.length >= FLUSH_QUEUE_THRESHOLD) {
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    void flushAnalytics();
    return;
  }
  if (flushTimer !== null) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushAnalytics();
  }, FLUSH_DEBOUNCE_MS);
}

function enqueue(event: Event, target: "analytics" | "crash" = "analytics") {
  try {
    const data = load();
    if (target === "analytics") {
      if (!data?.enabled) return;
      data.queue.push(event);
      if (data.queue.length > MAX_QUEUE) {
        const overflow = data.queue.length - MAX_QUEUE;
        noteDiagnostic(data, "queue_overflow", overflow);
      }
      data.queue = data.queue.slice(-MAX_QUEUE);
      save(data);
      scheduleFlush();
      return;
    }
    const store: Store =
      data ?? {
        enabled: false,
        id: crypto.randomUUID(),
        key: secret(),
        queue: [],
        crashQueue: [],
        snapshots: {},
        since: 0,
      };
    store.crashQueue.push(event);
    if (store.crashQueue.length > MAX_QUEUE) {
      const overflow = store.crashQueue.length - MAX_QUEUE;
      noteDiagnostic(store, "crash_queue_overflow", overflow);
    }
    store.crashQueue = store.crashQueue.slice(-MAX_QUEUE);
    save(store);
    scheduleFlush();
  } catch {}
}

function safeTrack(name: Event["eventName"], props: Partial<Event> = {}) {
  try {
    if (!analyticsEnabled()) return;
    enqueue(makeEvent(name, props), "analytics");
  } catch {}
}

export function hasAnalyticsIdentity(): boolean {
  return load() !== null;
}

export function costSharingEnabled(): boolean {
  const data = load();
  return data?.enabled === true && typeof data.costSince === "number";
}

function recordCostConsent(enabled: boolean) {
  const data = load();
  if (!data || !isUuid(data.id) || !isKey(data.key)) return;
  void invoke("cost_consent_set_enabled", { enabled }).catch(() => undefined);
}

export function setCostSharingEnabled(enabled: boolean): void {
  const data = load();
  if (!data?.enabled) throw new Error("Enable anonymous analytics first.");
  if ((typeof data.costSince === "number" && !!data.costEpoch) === enabled) return;
  data.queue = data.queue.filter((event) => event.eventName !== "cost_usage");
  data.costSnapshots = {};
  if (enabled) {
    data.costSince = Date.now();
    data.costEpoch = crypto.randomUUID();
  } else {
    delete data.costSince;
    delete data.costEpoch;
  }
  save(data);
  window.dispatchEvent(new Event(CHANGE));
  recordCostConsent(enabled);
  if (enabled) void syncCostUsage();
}

export async function deleteSharedAnalytics(): Promise<void> {
  const data = load();
  if (!data) return;
  try {
    await invoke("telemetry_delete", {
      payload: JSON.stringify({
        installationId: data.id,
        installationKey: data.key,
      }),
    });
  } catch (error) {
    if (!/HTTP 401\b/.test(errorMessage(error))) throw error;
  }
  await invoke("analytics_set_enabled", { enabled: false }).catch(() => undefined);
  const current = load();
  if (current?.id === data.id) {
    localStorage.removeItem(KEY);
    saveBackoff({ backoffMs: 0, nextRetryAt: 0 });
  }
  window.dispatchEvent(new Event(CHANGE));
}

export async function crashReportingEnabled(): Promise<boolean> {
  try {
    return await invoke<boolean>("crash_report_enabled");
  } catch {
    return false;
  }
}

export async function setCrashReportingEnabled(enabled: boolean): Promise<void> {
  await invoke("crash_consent_set_enabled", { enabled });
  if (!enabled) {
    const data = load();
    if (data && data.crashQueue.length) {
      data.crashQueue = [];
      save(data);
    }
    return;
  }
  void flushCrashReports();
}

function sanitizeCrashEvent(report: PendingCrashReport): Event | null {
  if (!report || typeof report !== "object") return null;
  const stack = Array.isArray(report.stack)
    ? report.stack
        .filter((frame): frame is string => typeof frame === "string" && frame.length > 0)
        .map((frame) => frame.slice(0, 200))
        .slice(0, 16)
    : [];
  const fingerprint =
    typeof report.fingerprint === "string" && /^[a-f0-9]{16,64}$/.test(report.fingerprint)
      ? report.fingerprint
      : undefined;
  if (!fingerprint && !stack.length) return null;
  const arch: Arch = ["aarch64", "x86_64", "x86", "arm"].includes(report.arch)
    ? (report.arch as Arch)
    : "other";
  const signal =
    typeof report.signal === "string" && /^[a-zA-Z0-9_.-]{1,64}$/.test(report.signal)
      ? report.signal
      : "native_panic";
  const osVersion =
    typeof report.osVersion === "string" &&
    /^[a-zA-Z0-9 ._()\[\]-]{1,64}$/.test(report.osVersion)
      ? report.osVersion
      : undefined;
  return makeEvent("crash_report", {
    errorCode: signal === "native_crash" ? "native_crash" : "native_panic",
    signal,
    arch,
    ...(osVersion ? { osVersion } : {}),
    ...(fingerprint ? { fingerprint } : {}),
    stack,
  });
}

export async function flushCrashReports(): Promise<boolean> {
  let report: PendingCrashReport | null = null;
  try {
    report = await invoke<PendingCrashReport | null>("crash_report_take");
  } catch {
    return false;
  }
  if (!report) return false;
  if (!(await crashReportingEnabled())) return false;
  const event = sanitizeCrashEvent(report);
  if (!event) return false;
  try {
    const existing = load();
    const localId = existing && isUuid(existing.id) && isKey(existing.key)
      ? { installationId: existing.id, installationKey: existing.key }
      : freshIdentity();
    const synced = await syncIdentityWithNative(localId);
    const current = load();
    if (current) {
      if (current.id !== synced.installationId || current.key !== synced.installationKey) {
        current.id = synced.installationId;
        current.key = synced.installationKey;
      }
      save(current);
    } else {
      save({
        enabled: false,
        id: synced.installationId,
        key: synced.installationKey,
        queue: [],
        crashQueue: [],
        snapshots: {},
        since: 0,
      });
    }
  } catch {}
  enqueue(event, "crash");
  void flushAnalytics();
  return true;
}

export function trackSessionStarted(provider: string) {
  if (safeLabel(provider)) safeTrack("agent_session_started", { provider });
}

export function trackTurnOutcome(
  provider: string,
  outcome: "completed" | "failed" | "cancelled",
  durationMs: number,
) {
  if (safeLabel(provider) && Number.isFinite(durationMs) && durationMs >= 0 && durationMs <= 86_400_000)
    safeTrack("agent_turn_finished", {
      provider,
      outcome,
      durationMs: Math.round(durationMs),
    });
}

export function trackStartup(durationMs: number) {
  if (Number.isFinite(durationMs) && durationMs >= 0 && durationMs <= 3_600_000)
    safeTrack("app_ready", { durationMs: Math.round(durationMs) });
}

function isFeature(value: unknown): value is Feature {
  return typeof value === "string" && (CONTRACT_FEATURES as readonly string[]).includes(value);
}

export function trackFeature(feature: Feature) {
  if (isFeature(feature)) safeTrack("feature_opened", { feature });
}

function isProvider(value: unknown): value is string {
  return typeof value === "string" && (CONTRACT_PROVIDERS as readonly string[]).includes(value);
}

function actionExtras(feature: Feature, action: string, extra?: ActionExtras): Partial<Event> | null {
  const props: Partial<Event> = {};
  if (action.startsWith("provider_")) {
    if (!isProvider(extra?.provider)) return null;
    props.provider = extra.provider;
  } else if (extra?.provider !== undefined && safeLabel(extra.provider)) {
    props.provider = extra.provider;
  }
  if (
    extra?.outcome !== undefined &&
    (CONTRACT_OUTCOMES as readonly string[]).includes(extra.outcome) &&
    !action.endsWith("_started")
  ) {
    props.outcome = extra.outcome;
  }
  if (
    extra?.durationMs !== undefined &&
    Number.isFinite(extra.durationMs) &&
    extra.durationMs >= 0 &&
    extra.durationMs <= 86_400_000
  ) {
    props.durationMs = Math.round(extra.durationMs);
  }
  if (extra?.runId !== undefined && isUuid(extra.runId)) props.runId = extra.runId;
  if (
    feature === "automations" &&
    extra?.scheduleType !== undefined &&
    (CONTRACT_SCHEDULE_TYPES as readonly string[]).includes(extra.scheduleType)
  ) {
    props.scheduleType = extra.scheduleType;
  }
  if (
    extra?.kindLabel !== undefined &&
    (CONTRACT_KIND_LABELS as readonly string[]).includes(extra.kindLabel)
  ) {
    props.kindLabel = extra.kindLabel;
  }
  return props;
}

export function trackFeatureAction(
  feature: Feature,
  action: FeatureAction,
  extra?: ActionExtras,
) {
  try {
    const validPair =
      isFeature(feature) &&
      typeof action === "string" &&
      (FEATURE_ACTIONS as Record<string, string>)[action] === feature;
    if (!validPair) {
      const data = load();
      if (data?.enabled) {
        noteDiagnostic(data, "invalid_action");
        save(data);
      }
      return;
    }
    const props = actionExtras(feature, action, extra);
    if (!props) {
      const data = load();
      if (data?.enabled) {
        noteDiagnostic(data, "invalid_action");
        save(data);
      }
      return;
    }
    safeTrack("feature_action", { feature, action: action as FeatureAction, ...props });
  } catch {}
}

function handleNativeAction(payload: NativeActionPayload) {
  try {
    if (!analyticsEnabled() || !payload || typeof payload !== "object") return;
    const feature = payload.feature;
    const action = payload.action;
    if (
      !isFeature(feature) ||
      typeof action !== "string" ||
      (FEATURE_ACTIONS as Record<string, string>)[action] !== feature
    ) {
      const data = load();
      if (data?.enabled) {
        noteDiagnostic(data, "invalid_native_action");
        save(data);
      }
      return;
    }
    const extras: ActionExtras = {
      ...(typeof payload.outcome === "string" ? { outcome: payload.outcome as Outcome } : {}),
      ...(typeof payload.durationMs === "number" ? { durationMs: payload.durationMs } : {}),
      ...(typeof payload.runId === "string" ? { runId: payload.runId } : {}),
      ...(typeof payload.scheduleType === "string"
        ? { scheduleType: payload.scheduleType as ScheduleType }
        : {}),
      ...(typeof payload.kindLabel === "string" ? { kindLabel: payload.kindLabel as KindLabel } : {}),
      ...(typeof payload.provider === "string" ? { provider: payload.provider } : {}),
    };
    const props = actionExtras(feature, action, extras);
    if (!props) return;
    const event = makeEvent("feature_action", {
      feature,
      action: action as FeatureAction,
      ...props,
      ...(isUuid(payload.eventId) ? { eventId: payload.eventId } : {}),
    });
    const data = load();
    if (data?.enabled && data.queue.some((item) => item.eventId === event.eventId)) return;
    enqueue(event, "analytics");
  } catch {}
}

export function trackProviderAuth(provider: string, action: ProviderAuthAction) {
  if (isProvider(provider)) safeTrack("feature_action", { feature: "settings", action, provider });
}

export function trackAppError(code: ErrorCode) {
  if ((CONTRACT_ERROR_CODES as readonly string[]).includes(code)) {
    safeTrack("app_error", { errorCode: code });
  }
}

export function trackRendererFailure() {
  safeTrack("app_crash", { errorCode: "react_render" });
}

function errorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return String(error);
}

function parseHttpStatus(message: string): number | null {
  const match = /HTTP (\d{3})\b/.exec(message);
  return match ? Number(match[1]) : null;
}

async function crashConsentForFlush(): Promise<boolean | null> {
  try {
    return (await invoke<boolean>("crash_report_enabled")) === true;
  } catch {
    return null;
  }
}

export function flushAnalytics(force = false): Promise<void> {
  const next = flushChain.then(() => runFlush(force));
  flushChain = next.catch(() => undefined);
  return next;
}

async function runFlush(force: boolean): Promise<void> {
  const backoff = loadBackoff();
  if (!force && backoff.nextRetryAt > Date.now()) return;
  let sentBatch: Event[] | null = null;
  let installationId = "";
  try {
    let state = load();
    if (!state) return;
    installationId = state.id;
    if (!isUuid(state.id) || !isKey(state.key)) {
      const fallback = freshIdentity();
      state.id = fallback.installationId;
      state.key = fallback.installationKey;
      installationId = state.id;
    }
    let changed = false;
    const cutoff = Date.now() - 29 * 86400_000;
    const beforeCount = state.queue.length;
    state.queue = state.queue.filter((e) => Date.parse(e.occurredAt) >= cutoff);
    if (state.queue.length !== beforeCount) {
      noteDiagnostic(state, "queue_expired", beforeCount - state.queue.length);
      changed = true;
    }

    let crashConsent: boolean | null = null;
    if (state.crashQueue.length) {
      crashConsent = await crashConsentForFlush();
      state = load() ?? state;
      installationId = state.id;
      if (crashConsent === false) {
        state.crashQueue = [];
        changed = true;
      }
    }

    const analyticsBatch = state.enabled ? state.queue.slice(0, MAX_BATCH) : [];
    const crashBatch =
      crashConsent === true ? state.crashQueue.slice(0, MAX_BATCH) : [];
    const seenIds = new Set<string>();
    const batch = [...crashBatch, ...analyticsBatch]
      .filter((event) => {
        if (seenIds.has(event.eventId)) return false;
        seenIds.add(event.eventId);
        return true;
      })
      .slice(0, MAX_BATCH);
    if (changed) save(state);
    if (!batch.length) return;
    sentBatch = batch;
    const raw = await invoke<unknown>("telemetry_send", {
      payload: JSON.stringify({
        installationId: state.id,
        installationKey: state.key,
        schemaVersion: 1,
        events: batch,
      }),
    });
    const rejectedIds = rejectedEventIds(raw, batch);
    const rejectedSet = new Set(rejectedIds);
    const current = load();
    if (current && current.id === state.id) {
      const sent = new Set(batch.map((e) => `${e.eventId}:${e.revision ?? 0}`));
      current.queue = current.queue.filter((e) => !sent.has(`${e.eventId}:${e.revision ?? 0}`));
      current.crashQueue = current.crashQueue.filter(
        (e) => !sent.has(`${e.eventId}:${e.revision ?? 0}`),
      );
      applySnapshotResults(current, batch, rejectedSet);
      save(current);
    }
    saveBackoff({ backoffMs: 0, nextRetryAt: 0 });
    const remaining = load();
    if (remaining && ((remaining.enabled && remaining.queue.length) || remaining.crashQueue.length)) {
      scheduleFlush();
    }
  } catch (error) {
    if (!sentBatch) return;
    const current = load();
    if (!current || current.id !== installationId) return;
    const status = parseHttpStatus(errorMessage(error));
    if (status !== null && status >= 400 && status < 500 && status !== 429 && status !== 408) {
      const sent = new Set(sentBatch.map((e) => `${e.eventId}:${e.revision ?? 0}`));
      const keep = (e: Event) => !sent.has(`${e.eventId}:${e.revision ?? 0}`);
      const queueBefore = current.queue.length + current.crashQueue.length;
      current.queue = current.queue.filter(keep);
      current.crashQueue = current.crashQueue.filter(keep);
      const dropped = queueBefore - (current.queue.length + current.crashQueue.length);
      applySnapshotResults(current, sentBatch, new Set(sentBatch.map((e) => e.eventId)));
      noteDiagnostic(current, `http_${status}`, dropped);
      save(current);
      saveBackoff({ backoffMs: 0, nextRetryAt: 0 });
      if ((current.enabled && current.queue.length) || current.crashQueue.length) {
        scheduleFlush();
      }
      return;
    }
    const previous = loadBackoff();
    const base = previous.backoffMs >= MIN_BACKOFF_MS
      ? Math.min(previous.backoffMs * 2, MAX_BACKOFF_MS)
      : MIN_BACKOFF_MS;
    const jittered = Math.round(base * (0.8 + Math.random() * 0.4));
    saveBackoff({ backoffMs: base, nextRetryAt: Date.now() + jittered });
  }
}

function applySnapshotResults(current: Store, batch: Event[], rejectedSet: Set<string>) {
  for (const event of batch) {
    if (event.revision === undefined) continue;
    const rejected = rejectedSet.has(event.eventId);
    for (const snapshot of Object.values(current.snapshots ?? {})) {
      if (snapshot.id !== event.eventId) continue;
      if (rejected) snapshot.discardedRevision = Math.max(snapshot.discardedRevision ?? 0, event.revision);
      else snapshot.acknowledged = Math.max(snapshot.acknowledged ?? 0, event.revision);
    }
    for (const snapshot of Object.values(current.costSnapshots ?? {})) {
      if (snapshot.id !== event.eventId) continue;
      if (rejected) snapshot.discardedRevision = Math.max(snapshot.discardedRevision ?? 0, event.revision);
      else snapshot.acknowledged = Math.max(snapshot.acknowledged ?? 0, event.revision);
    }
  }
}

function rejectedEventIds(raw: unknown, batch: Event[]): string[] {
  let body: Record<string, unknown> | null = null;
  if (typeof raw === "string") {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object") body = parsed as Record<string, unknown>;
    } catch {}
  } else if (raw && typeof raw === "object") {
    body = raw as Record<string, unknown>;
  }
  const ids: string[] = [];
  if (Array.isArray(body?.rejectedEventIds)) {
    for (const value of body!.rejectedEventIds) {
      if (typeof value === "string") ids.push(value);
    }
  }
  if (Array.isArray(body?.rejectedIndexes)) {
    for (const index of body!.rejectedIndexes) {
      if (typeof index === "number" && Number.isInteger(index) && index >= 0 && index < batch.length) {
        ids.push(batch[index].eventId);
      }
    }
  }
  return [...new Set(ids)];
}

const safeLabel = (v: string) => /^[a-zA-Z0-9_.-]{1,64}$/.test(v);
const safeModel = (v: string) =>
  v.length <= 128 && /^[a-zA-Z0-9_.:-]+(?:\/[a-zA-Z0-9_.:-]+)?$/.test(v);

export async function syncCostUsage() {
  if (syncingCost) return;
  const initial = load();
  if (!initial?.enabled || typeof initial.costSince !== "number" || !initial.costEpoch) return;
  syncingCost = true;
  try {
    const rows = await usageQueryModels({ from: initial.costSince });
    const data = load();
    if (!data?.enabled || data.id !== initial.id || data.costEpoch !== initial.costEpoch) return;
    data.costSnapshots ??= {};
    const amounts = new Map<string, { provider: string; model: string; micros: number }>();
    for (const row of rows) {
      if (!safeLabel(row.provider) || !safeModel(row.modelId)) continue;
      const amount = row.totals.reportedCost;
      if (!Number.isFinite(amount) || amount < 0 || amount > 1_000_000) return;
      const micros = Math.round(amount * 1_000_000);
      if (micros > 0) amounts.set(`${row.provider}/${row.modelId}`, { provider: row.provider, model: row.modelId, micros });
    }
    for (const key of Object.keys(data.costSnapshots)) {
      if (amounts.has(key)) continue;
      const slash = key.indexOf("/");
      if (slash > 0) amounts.set(key, { provider: key.slice(0, slash), model: key.slice(slash + 1), micros: 0 });
    }
    for (const [key, value] of amounts) {
      const fingerprint = String(value.micros);
      const previous = data.costSnapshots[key] ?? { id: crypto.randomUUID(), revision: 0, fingerprint: "", acknowledged: 0 };
      const changed = previous.fingerprint !== fingerprint;
      if (
        !changed &&
        (acknowledgedFloor(previous) >= previous.revision ||
          data.queue.some((event) => event.eventId === previous.id && event.revision === previous.revision))
      )
        continue;
      const revision = changed ? previous.revision + 1 : previous.revision;
      data.costSnapshots[key] = { ...previous, revision, fingerprint };
      data.queue = data.queue.filter((event) => event.eventId !== previous.id);
      data.queue.push(
        makeEvent("cost_usage", {
          eventId: previous.id,
          revision,
          provider: value.provider,
          model: value.model,
          reportedCostMicros: value.micros,
        }),
      );
    }
    data.queue = data.queue.slice(-MAX_QUEUE);
    save(data);
    scheduleFlush();
  } catch {
  } finally {
    syncingCost = false;
  }
}

export async function syncUsage() {
  if (syncing || !analyticsEnabled()) return;
  syncing = true;
  try {
    const initial = load();
    if (!initial?.enabled) return;
    const models = await usageQueryModels({ from: initial.since });
    const lookbackDay = new Date(Date.now() - (USAGE_HISTORY_DAYS - 1) * 86400_000).toISOString().slice(0, 10);
    const lookback = Date.parse(`${lookbackDay}T00:00:00Z`);
    const earliest = (initial.consentWording ?? 1) >= USAGE_HISTORY_WORDING ? lookback : Math.max(initial.since, lookback);
    let daily;
    try {
      daily = await usageQueryModelSeries({ from: earliest }, 0, "day");
    } catch {
      daily = null;
    }
    const data = load();
    if (!data?.enabled || data.id !== initial.id || data.since !== initial.since) return;
    data.snapshots ??= {};
    const modelRows = models.slice();
    const seenModels = new Set(models.map((row) => `${row.provider}/${row.modelId}`));
    for (const key of Object.keys(data.snapshots)) {
      if (key.startsWith("daily:")) continue;
      const match = /^([^/]+)\/(.+)$/.exec(key);
      if (match && !seenModels.has(key))
        modelRows.push({
          provider: match[1],
          modelId: match[2],
          avgTokensPerSecond: 0,
          lastUsed: 0,
          totals: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, turns: 0, usageNotReported: 0, total: 0, reportedCost: 0 },
        });
    }
    const dailyRows = daily?.slice().sort((a, b) => b.bucket.localeCompare(a.bucket)).slice(0, 300) ?? [];
    if (daily && daily.length <= 300) {
      const seen = new Set(daily.map((row) => `daily:${row.bucket}:${row.provider}/${row.modelId}`));
      for (const key of Object.keys(data.snapshots)) {
        const match = /^daily:(\d{4}-\d{2}-\d{2}):([^/]+)\/(.+)$/.exec(key);
        if (!match) continue;
        if (match[1] < lookbackDay) {
          delete data.snapshots[key];
          continue;
        }
        if (!seen.has(key))
          dailyRows.push({
            bucket: match[1],
            provider: match[2],
            modelId: match[3],
            totals: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, turns: 0, usageNotReported: 0, total: 0, reportedCost: 0 },
          });
      }
    }
    const rows = [
      ...dailyRows.map((row) => ({ ...row, usageDay: row.bucket })),
      ...modelRows.map((row) => ({ ...row, usageDay: undefined })),
    ];
    for (const row of rows) {
      if (!safeLabel(row.provider) || !safeModel(row.modelId)) continue;
      if (
        row.usageDay &&
        (!/^\d{4}-\d{2}-\d{2}$/.test(row.usageDay) ||
          !Number.isFinite(Date.parse(`${row.usageDay}T00:00:00Z`)) ||
          row.usageDay > new Date().toISOString().slice(0, 10))
      )
        continue;
      const key = row.usageDay ? `daily:${row.usageDay}:${row.provider}/${row.modelId}` : `${row.provider}/${row.modelId}`;
      const t = row.totals;
      const values = [t.input, t.output, t.cacheRead, t.cacheWrite, t.turns, t.usageNotReported];
      if (
        !values.every((v) => Number.isSafeInteger(v) && v >= 0 && v <= 1_000_000_000_000) ||
        t.usageNotReported > t.turns
      )
        continue;
      const fingerprint = JSON.stringify(values);
      const previous = data.snapshots[key] ?? {
        id: crypto.randomUUID(),
        revision: 0,
        acknowledged: 0,
        fingerprint: "",
      };
      const changed = previous.fingerprint !== fingerprint;
      if (
        !changed &&
        (acknowledgedFloor(previous) >= previous.revision ||
          data.queue.some((event) => event.eventId === previous.id && event.revision === previous.revision))
      )
        continue;
      const revision = changed ? previous.revision + 1 : previous.revision;
      data.snapshots[key] = {
        id: previous.id,
        revision,
        acknowledged: previous.acknowledged ?? 0,
        fingerprint,
        ...(previous.discardedRevision !== undefined ? { discardedRevision: previous.discardedRevision } : {}),
      };
      data.queue = data.queue.filter((event) => event.eventId !== previous.id);
      data.queue.push(
        makeEvent(row.usageDay ? "daily_usage" : "turn_usage", {
          eventId: previous.id,
          revision,
          provider: row.provider,
          model: row.modelId,
          usageReported: t.turns > t.usageNotReported,
          inputTokens: t.input,
          outputTokens: t.output,
          cacheReadTokens: t.cacheRead,
          cacheWriteTokens: t.cacheWrite,
          turns: t.turns,
          unreportedTurns: t.usageNotReported,
          ...(row.usageDay ? { usageDay: row.usageDay } : {}),
        }),
      );
    }
    data.queue = data.queue.slice(-MAX_QUEUE);
    save(data);
    scheduleFlush();
  } catch {
  } finally {
    syncing = false;
  }
}

export async function beginAnalytics() {
  if (!analyticsEnabled()) return;
  try {
    const value = await getVersion();
    version = safeLabel(value) ? value : "unknown";
  } catch {
    version = "unknown";
  }
  safeTrack("app_started", await deviceFactsIfAgreed());
  await syncUsage();
  await syncCostUsage();
  scheduleFlush();
}

function applyNativeStatus(status: NativeTelemetryStatus, identity: { installationId: string; installationKey: string }): boolean {
  if (!status || typeof status !== "object" || typeof status.enabled !== "boolean") return false;
  const current = load() ?? {
    enabled: false,
    id: identity.installationId,
    key: identity.installationKey,
    queue: [],
    crashQueue: [],
    snapshots: {},
    since: Date.now(),
  };
  if (current.id !== identity.installationId || current.key !== identity.installationKey) {
    current.id = identity.installationId;
    current.key = identity.installationKey;
    current.queue = [];
    current.crashQueue = [];
    current.snapshots = {};
    delete current.costSince;
    delete current.costEpoch;
    current.costSnapshots = {};
  }
  current.enabled = status.enabled;
  if (!current.enabled) {
    current.queue = [];
    current.snapshots = {};
    delete current.costSince;
    delete current.costEpoch;
    current.costSnapshots = {};
  } else if (status.cost === true && typeof current.costSince !== "number") {
    current.costSince = Date.now();
    current.costEpoch = crypto.randomUUID();
  } else if (status.cost !== true) {
    delete current.costSince;
    delete current.costEpoch;
    current.costSnapshots = {};
    current.queue = current.queue.filter((event) => event.eventName !== "cost_usage");
  }
  save(current);
  saveBackoff({ backoffMs: 0, nextRetryAt: 0 });
  window.dispatchEvent(new Event(CHANGE));
  return true;
}

export function startAnalytics() {
  if (started) return;
  started = true;
  const boot = load();
  void (async () => {
    const candidate = boot && isUuid(boot.id) && isKey(boot.key)
      ? { installationId: boot.id, installationKey: boot.key }
      : freshIdentity();
    const identity = await syncIdentityWithNative(candidate);
    let applied = false;
    try {
      const status = await invoke<NativeTelemetryStatus>("telemetry_status");
      applied = applyNativeStatus(status, identity);
    } catch {}
    if (!applied) {
      await invoke("analytics_set_enabled", { enabled: analyticsEnabled() }).catch(() => undefined);
    }
    await beginAnalytics();
  })();
  void flushCrashReports();
  void listen<NativeActionPayload>("telemetry:action", (event) => handleNativeAction(event.payload))
    .then((unlisten) => {
      if (started) unlistenAction = unlisten;
      else unlisten();
    })
    .catch(() => undefined);
  const sameConsent = () => {
    const current = load();
    return boot?.enabled === true && current?.enabled === true && boot.id === current.id && boot.since === current.since;
  };
  void invoke<boolean>("telemetry_take_unclean_exit")
    .then((found) => {
      if (found && sameConsent()) safeTrack("app_unclean_exit");
    })
    .catch(() => undefined);
  void invoke<boolean>("telemetry_take_native_panic")
    .then((found) => {
      if (found && sameConsent()) trackAppError("native_panic");
    })
    .catch(() => undefined);
  intervalIds.push(
    window.setInterval(() => {
      void syncUsage();
      void syncCostUsage();
      void flushAnalytics();
    }, 60_000),
    window.setInterval(() => {
      const focused = document.visibilityState === "visible" && document.hasFocus();
      if (focused) safeTrack("app_active");
      if (focused || liveTurns.active > 0)
        safeTrack("heartbeat", { activeTurns: liveTurns.active, queuedTurns: liveTurns.queued });
    }, 5 * 60_000),
  );
  onlineHandler = () => void flushAnalytics(true);
  window.addEventListener("online", onlineHandler);
}

export function stopAnalytics() {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  for (const id of intervalIds) window.clearInterval(id);
  intervalIds = [];
  if (onlineHandler) {
    window.removeEventListener("online", onlineHandler);
    onlineHandler = null;
  }
  if (unlistenAction) {
    unlistenAction();
    unlistenAction = null;
  }
  started = false;
}
