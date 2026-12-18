import { invoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import { usageQueryModels, usageQueryModelSeries } from "../usage/model/usageApi";

const KEY = "vibegrid.analytics.v1";
const CHANGE = "vibegrid:analytics-change";
type Feature =
  | "debugger"
  | "skills"
  | "automations"
  | "usage"
  | "notes"
  | "search"
  | "inbox"
  | "library"
  | "board"
  | "canvas"
  | "plugins"
  | "settings"
  | "terminal"
  | "browser"
  | "hubs"
  | "tasks"
  | "agents"
  | "updates"
  | "quick_composer"
  | "appsnap"
  | "mobile"
  | "remote";
type ProviderAuthAction = "provider_sign_in_opened" | "provider_sign_in_confirmed" | "provider_sign_in_timed_out" | "provider_login_requested" | "provider_login_returned" | "provider_login_verified" | "provider_login_failed" | "provider_login_verification_failed";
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
    | "app_unclean_exit";
  occurredAt: string;
  platform: string;
  appVersion: string;
  feature?: Feature;
  provider?: string;
  model?: string;
  errorCode?: string;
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
  outcome?: "completed" | "failed" | "cancelled";
  action?: ProviderAuthAction | "debug_start_requested" | "debug_adapter_started" | "debug_start_failed" | "debug_start_cancelled" | "skill_preview_requested" | "skill_preference_saved" | "skill_preference_failed" | "skill_create_requested" | "skill_created" | "skill_create_failed" | "workspace_session_created" | "terminal_open_requested" | "project_action_requested" | "browser_tab_requested" | "diff_open_requested" | "task_created" | "note_created" | "canvas_created" | "canvas_imported" | "automation_saved" | "automation_run_requested" | "automation_run_failed" | "automation_attempt_started" | "automation_attempt_succeeded" | "automation_attempt_failed" | "automation_attempt_cancelled" | "update_check_started" | "update_available" | "update_current" | "update_check_unsupported" | "update_check_failed" | "update_install_started" | "update_install_completed" | "update_install_failed" | "update_relaunch_failed" | "quick_session_launched" | "appsnap_captured" | "connector_connect_requested" | "connector_connected" | "connector_attention_required" | "connector_connect_failed" | "connector_disconnected" | "mobile_pairing_invite_created" | "mobile_phone_paired" | "mobile_phone_removed" | "remote_ssh_setup_started" | "remote_ssh_setup_completed" | "remote_ssh_setup_failed" | "remote_ssh_status_failed";
};
type Store = {
  enabled: boolean;
  id: string;
  key: string;
  queue: Event[];
  snapshots: Record<
    string,
    { id: string; revision: number; acknowledged: number; fingerprint: string }
  >;
  since: number;
  costSince?: number;
  costSnapshots?: Record<string, { id: string; revision: number; fingerprint: string; acknowledged: number }>;
  costEpoch?: string;
};
let version = "unknown";
let flushing = false;
let syncing = false;
let started = false;
const platform = /Mac/i.test(navigator.platform)
  ? "macos"
  : /Win/i.test(navigator.platform)
    ? "windows"
    : /Linux/i.test(navigator.platform)
      ? "linux"
      : "other";
function load(): Store | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return v &&
      typeof v.id === "string" &&
      typeof v.key === "string" &&
      Array.isArray(v.queue)
      ? (v as Store)
      : null;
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
export function analyticsEnabled(): boolean {
  return load()?.enabled === true;
}
export function consentedAnalyticsIdentity(): { installationId: string; installationKey: string } | null {
  const data = load();
  return data?.enabled ? { installationId: data.id, installationKey: data.key } : null;
}
export function analyticsAvailable(): Promise<boolean> {
  return invoke("telemetry_available");
}
export async function setAnalyticsEnabled(enabled: boolean): Promise<void> {
  if (!enabled) {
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
    window.dispatchEvent(new Event(CHANGE));
    return;
  }
  if (!(await analyticsAvailable()))
    throw new Error("Analytics is unavailable in this build.");
  const previous = load();
  save({
    enabled: true,
    id: previous?.id ?? crypto.randomUUID(),
    key: previous?.key ?? secret(),
    queue: [],
    snapshots: {},
    since: Date.now(),
  });
  window.dispatchEvent(new Event(CHANGE));
  await beginAnalytics();
}
function makeEvent(
  eventName: Event["eventName"],
  props: Partial<Event> = {},
): Event {
  return {
    eventId: crypto.randomUUID(),
    eventName,
    occurredAt: new Date().toISOString(),
    platform,
    appVersion: version,
    ...props,
  };
}
function enqueue(event: Event) {
  try {
    const data = load();
    if (!data?.enabled) return;
    data.queue.push(event);
    data.queue = data.queue.slice(-500);
    save(data);
    void flushAnalytics();
  } catch {
    /* Analytics must never interrupt the app. */
  }
}
function safeTrack(name: Event["eventName"], props: Partial<Event> = {}) {
  try { enqueue(makeEvent(name, props)); } catch { /* Analytics must never interrupt product actions. */ }
}
export function hasAnalyticsIdentity(): boolean {
  return load() !== null;
}
export function costSharingEnabled(): boolean {
  const data = load();
  return data?.enabled === true && typeof data.costSince === "number";
}
export function setCostSharingEnabled(enabled: boolean): void {
  const data = load();
  if (!data?.enabled) throw new Error("Enable anonymous analytics first.");
  if ((typeof data.costSince === "number" && !!data.costEpoch) === enabled) return;
  data.queue = data.queue.filter(event => event.eventName !== "cost_usage");
  data.costSnapshots = {};
  if (enabled) { data.costSince = Date.now(); data.costEpoch = crypto.randomUUID(); }
  else { delete data.costSince; delete data.costEpoch; }
  save(data);
  window.dispatchEvent(new Event(CHANGE));
  if (enabled) void syncCostUsage();
}
export async function deleteSharedAnalytics(): Promise<void> {
  const data = load();
  if (!data) return;
  await invoke("telemetry_delete", {
    payload: JSON.stringify({
      installationId: data.id,
      installationKey: data.key,
    }),
  });
  // Do not erase a new identity created while the deletion was in flight.
  if (load()?.id === data.id) localStorage.removeItem(KEY);
  window.dispatchEvent(new Event(CHANGE));
}
/** What the host hands back for one captured native crash. */
export type PendingCrashReport = {
  version: number;
  signal: string;
  arch: string;
  osVersion: string;
  stack: string[];
};

/**
 * Crash sharing is its own opt-in: it is stored by the host and works with
 * analytics off, and turning analytics off leaves it as it is.
 */
export async function crashReportingEnabled(): Promise<boolean> {
  try {
    return await invoke<boolean>("crash_report_enabled");
  } catch {
    return false;
  }
}

export async function setCrashReportingEnabled(enabled: boolean): Promise<void> {
  await invoke("crash_consent_set_enabled", { enabled });
}

/**
 * Sends the crash captured before the last exit, if sharing is on. The host
 * normalizes, fingerprints and delivers it, and only then drops it.
 */
export async function flushCrashReports(): Promise<boolean> {
  try {
    return (await invoke<PendingCrashReport | null>("crash_report_take")) !== null;
  } catch {
    return false;
  }
}

export function trackSessionStarted(provider: string) {
  if (safeLabel(provider))
    safeTrack("agent_session_started", { provider });
}
export function trackTurnOutcome(provider: string, outcome: "completed" | "failed" | "cancelled", durationMs: number) {
  if (safeLabel(provider) && Number.isFinite(durationMs) && durationMs >= 0 && durationMs <= 86_400_000)
    safeTrack("agent_turn_finished", { provider, outcome, durationMs: Math.round(durationMs) });
}
export function trackStartup(durationMs: number) {
  if (Number.isFinite(durationMs) && durationMs >= 0 && durationMs <= 3_600_000)
    safeTrack("app_ready", { durationMs: Math.round(durationMs) });
}
export function trackFeature(feature: Feature) {
  safeTrack("feature_opened", { feature });
}
export function trackFeatureAction(feature: Feature, action: Exclude<NonNullable<Event["action"]>, ProviderAuthAction>) {
  safeTrack("feature_action", { feature, action });
}
export function trackProviderAuth(provider: string, action: ProviderAuthAction) {
  if (["claude", "codex", "cursor", "grok", "opencode", "pi", "omp", "fx", "hermes", "antigravity", "devin", "kimi", "commandcode", "minimax"].includes(provider))
    safeTrack("feature_action", { feature: "settings", action, provider });
}
export function trackAppError(
  code:
    "frontend_error" | "unhandled_rejection" | "native_panic" | "react_render",
) {
  safeTrack("app_error", { errorCode: code });
}
/** Only the root boundary calls this after replacing the workspace with its recovery screen. */
export function trackRendererFailure() {
  safeTrack("app_crash", { errorCode: "react_render" });
}
export async function flushAnalytics() {
  if (flushing) return;
  const state = load();
  if (!state?.enabled || !state.queue.length) return;
  const cutoff = Date.now() - 29 * 86400_000;
  state.queue = state.queue.filter((e) => Date.parse(e.occurredAt) >= cutoff);
  if (!state.queue.length) {
    try {
      save(state);
    } catch {}
    return;
  }
  flushing = true;
  const batch = state.queue.slice(0, 50);
  try {
    await invoke("telemetry_send", {
      payload: JSON.stringify({
        installationId: state.id,
        installationKey: state.key,
        events: batch,
      }),
    });
    const current = load();
    if (current?.enabled && current.id === state.id) {
      const sent = new Set(batch.map((e) => `${e.eventId}:${e.revision ?? 0}`));
      current.queue = current.queue.filter(
        (e) => !sent.has(`${e.eventId}:${e.revision ?? 0}`),
      );
      for (const event of batch) {
        if (event.revision === undefined) continue;
        for (const snapshot of Object.values(current.snapshots ?? {})) {
          if (snapshot.id === event.eventId)
            snapshot.acknowledged = Math.max(
              snapshot.acknowledged ?? 0,
              event.revision,
            );
        }
        for (const snapshot of Object.values(current.costSnapshots ?? {})) {
          if (snapshot.id === event.eventId) snapshot.acknowledged = Math.max(snapshot.acknowledged ?? 0, event.revision);
        }
      }
      save(current);
    }
  } catch {
    /* Retain queued events for the next retry. */
  } finally {
    flushing = false;
  }
}
const safeLabel = (v: string) => /^[a-zA-Z0-9_.-]{1,64}$/.test(v);
const safeModel = (v: string) =>
  v.length <= 128 && /^[a-zA-Z0-9_.:-]+(?:\/[a-zA-Z0-9_.:-]+)?$/.test(v);
let syncingCost = false;
export async function syncCostUsage() {
  if (syncingCost) return;
  const initial = load();
  if (!initial?.enabled || typeof initial.costSince !== "number" || !initial.costEpoch) return;
  syncingCost = true;
  try {
    const rows = await usageQueryModels({from: initial.costSince});
    const data = load();
    if (!data?.enabled || data.id !== initial.id || data.costEpoch !== initial.costEpoch) return;
    data.costSnapshots ??= {};
    const amounts = new Map<string, {provider: string; model: string; micros: number}>();
    for (const row of rows) {
      if (!safeLabel(row.provider) || !safeModel(row.modelId)) continue;
      const amount = row.totals.reportedCost;
      if (!Number.isFinite(amount) || amount < 0 || amount > 1_000_000) return;
      const micros = Math.round(amount * 1_000_000);
      if (micros > 0) amounts.set(`${row.provider}/${row.modelId}`, {provider:row.provider,model:row.modelId,micros});
    }
    for (const key of Object.keys(data.costSnapshots)) {
      if (amounts.has(key)) continue;
      const slash = key.indexOf("/");
      if (slash > 0) amounts.set(key, {provider:key.slice(0,slash),model:key.slice(slash+1),micros:0});
    }
    for (const [key, value] of amounts) {
      const fingerprint = String(value.micros);
      const previous = data.costSnapshots[key] ?? {id:crypto.randomUUID(),revision:0,fingerprint:"",acknowledged:0};
      const changed = previous.fingerprint !== fingerprint;
      if (!changed && (previous.acknowledged >= previous.revision || data.queue.some(event => event.eventId === previous.id && event.revision === previous.revision))) continue;
      const revision = changed ? previous.revision + 1 : previous.revision;
      data.costSnapshots[key] = {...previous,revision,fingerprint};
      data.queue = data.queue.filter(event => event.eventId !== previous.id);
      data.queue.push(makeEvent("cost_usage", {eventId:previous.id,revision,provider:value.provider,model:value.model,reportedCostMicros:value.micros}));
    }
    data.queue = data.queue.slice(-500);
    save(data);
    void flushAnalytics();
  } catch { /* Reporting is optional and must never interrupt usage. */ }
  finally { syncingCost = false; }
}
export async function syncUsage() {
  if (syncing || !analyticsEnabled()) return;
  syncing = true;
  try {
    const initial = load();
    if (!initial?.enabled) return;
    const models = await usageQueryModels({ from: initial.since });
    // Daily records use UTC and never include usage before consent. The bounded
    // lookback prevents a long offline period from generating an unbounded queue.
    const lookbackDay = new Date(Date.now() - 28 * 86400_000).toISOString().slice(0, 10);
    const earliest = Math.max(initial.since, Date.parse(`${lookbackDay}T00:00:00Z`));
    let daily;
    try { daily = await usageQueryModelSeries({ from: earliest }, 0, "day"); }
    catch { daily = null; }
    const data = load();
    if (
      !data?.enabled ||
      data.id !== initial.id ||
      data.since !== initial.since
    )
      return;
    data.snapshots ??= {};
    const modelRows = models.slice();
    const seenModels = new Set(models.map(row => `${row.provider}/${row.modelId}`));
    // A successful full-ledger query can remove a previously reported model.
    // Send a higher revision so the collector does not retain stale totals.
    for (const key of Object.keys(data.snapshots)) {
      if (key.startsWith("daily:")) continue;
      const match = /^([^/]+)\/(.+)$/.exec(key);
      if (match && !seenModels.has(key)) modelRows.push({ provider: match[1], modelId: match[2], avgTokensPerSecond: 0, lastUsed: 0, totals: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, turns: 0, usageNotReported: 0, total: 0, reportedCost: 0 } });
    }
    const dailyRows = daily?.slice().sort((a, b) => b.bucket.localeCompare(a.bucket)).slice(0, 300) ?? [];
    // If local history is cleared, retract previously reported daily totals.
    // Never infer removal from a failed or truncated source query.
    if (daily && daily.length <= 300) {
      const seen = new Set(daily.map(row => `daily:${row.bucket}:${row.provider}/${row.modelId}`));
      for (const key of Object.keys(data.snapshots)) {
        const match = /^daily:(\d{4}-\d{2}-\d{2}):([^/]+)\/(.+)$/.exec(key);
        if (!match) continue;
        if (match[1] < lookbackDay) { delete data.snapshots[key]; continue; }
        if (!seen.has(key)) dailyRows.push({ bucket: match[1], provider: match[2], modelId: match[3], totals: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, turns: 0, usageNotReported: 0, total: 0, reportedCost: 0 } });
      }
    }
    const rows = [
      ...dailyRows.map((row) => ({ ...row, usageDay: row.bucket })),
      ...modelRows.map((row) => ({ ...row, usageDay: undefined })),
    ];
    for (const row of rows) {
      if (!safeLabel(row.provider) || !safeModel(row.modelId)) continue;
      if (row.usageDay && (!/^\d{4}-\d{2}-\d{2}$/.test(row.usageDay) || !Number.isFinite(Date.parse(`${row.usageDay}T00:00:00Z`)) || row.usageDay > new Date().toISOString().slice(0, 10))) continue;
      const key = row.usageDay ? `daily:${row.usageDay}:${row.provider}/${row.modelId}` : `${row.provider}/${row.modelId}`;
      const t = row.totals;
      const values = [
        t.input,
        t.output,
        t.cacheRead,
        t.cacheWrite,
        t.turns,
        t.usageNotReported,
      ];
      if (
        !values.every(
          (v) => Number.isSafeInteger(v) && v >= 0 && v <= 1_000_000_000_000,
        ) || t.usageNotReported > t.turns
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
        (previous.acknowledged >= previous.revision ||
          data.queue.some(
            (event) =>
              event.eventId === previous.id &&
              event.revision === previous.revision,
          ))
      )
        continue;
      const revision = changed ? previous.revision + 1 : previous.revision;
      data.snapshots[key] = {
        id: previous.id,
        revision,
        acknowledged: previous.acknowledged ?? 0,
        fingerprint,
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
    data.queue = data.queue.slice(-500);
    save(data);
    void flushAnalytics();
  } catch {
    /* Usage reporting is best effort and never blocks the app. */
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
  safeTrack("app_started");
  await syncUsage();
  await syncCostUsage();
}
export function startAnalytics() {
  if (started) return;
  started = true;
  // Crash sharing is its own consent, so a pending crash is sent whether or
  // not analytics is on.
  void flushCrashReports();
  const boot = load();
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
  void beginAnalytics();
  window.setInterval(() => {
    void syncUsage();
    void syncCostUsage();
    void flushAnalytics();
  }, 60_000);
  window.setInterval(() => {
    if (document.visibilityState === "visible" && document.hasFocus())
      safeTrack("app_active");
  }, 5 * 60_000);
  window.addEventListener("online", () => void flushAnalytics());
}
