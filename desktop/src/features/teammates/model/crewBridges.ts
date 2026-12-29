import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { TeammateTask } from "./types";

export type BridgePlatform = "slack" | "discord" | "telegram" | "whatsapp";
export type BridgeEventKind = "task_completed" | "needs_approval" | "task_failed";

export type CrewBridgeConfig = {
  readonly bridgeId: string;
  readonly platform: BridgePlatform;
  readonly label: string;
  readonly enabled: boolean;
  readonly targetTeammateId?: string | null;
  readonly webhookRef?: string | null;
  readonly events?: BridgeEventKind[];
  readonly telegramChatId?: string | null;
  readonly inboundAllowlist?: string[];
  readonly lastSentAt?: number | null;
  readonly lastError?: string | null;
};

export type BridgeDeliveryOutcome = {
  readonly bridgeId: string;
  readonly ok: boolean;
  readonly sentAt?: number | null;
  readonly error?: string | null;
};

export const BRIDGE_PLATFORMS: readonly BridgePlatform[] = [
  "slack",
  "discord",
  "telegram",
  "whatsapp",
];

export const BRIDGE_EVENT_KINDS: readonly BridgeEventKind[] = [
  "task_completed",
  "needs_approval",
  "task_failed",
];

export const DEFAULT_BRIDGE_EVENTS: readonly BridgeEventKind[] = [
  "needs_approval",
  "task_failed",
];

export const CREW_BRIDGES_CHANGED_EVENT = "vibegrid:crew-bridges-changed";

export function defaultBridgeConfigs(
  defaultTeammateId: string | null = null,
): CrewBridgeConfig[] {
  return BRIDGE_PLATFORMS.map((p) => ({
    bridgeId: `bridge-${p}`,
    platform: p,
    label: `${p[0]!.toUpperCase()}${p.slice(1)} Bridge`,
    enabled: false,
    targetTeammateId: defaultTeammateId,
    webhookRef: "",
    events: [...DEFAULT_BRIDGE_EVENTS],
    telegramChatId: "",
    inboundAllowlist: [],
    lastSentAt: null,
    lastError: null,
  }));
}

export function normalizeBridgeConfig(row: CrewBridgeConfig): CrewBridgeConfig {
  return {
    ...row,
    events: Array.isArray(row.events) ? row.events : [...DEFAULT_BRIDGE_EVENTS],
    telegramChatId: row.telegramChatId ?? "",
    inboundAllowlist: Array.isArray(row.inboundAllowlist) ? row.inboundAllowlist : [],
    lastSentAt: typeof row.lastSentAt === "number" ? row.lastSentAt : null,
    lastError: typeof row.lastError === "string" && row.lastError.trim() ? row.lastError : null,
  };
}

export function mergeBridgeConfigs(
  rows: readonly CrewBridgeConfig[],
  defaultTeammateId: string | null = null,
): CrewBridgeConfig[] {
  const defaults = defaultBridgeConfigs(defaultTeammateId);
  const byId = new Map<string, CrewBridgeConfig>();
  for (const row of rows) {
    byId.set(row.bridgeId, normalizeBridgeConfig(row));
  }
  const merged = defaults.map((def) => byId.get(def.bridgeId) ?? def);
  for (const row of rows) {
    if (!defaults.some((d) => d.bridgeId === row.bridgeId)) {
      merged.push(normalizeBridgeConfig(row));
    }
  }
  return merged;
}

export function parseAllowlistText(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\s,]+/)) {
    const clean = part.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

export function formatErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message.trim()) return err.message.trim();
  const text = String(err ?? "").trim();
  return text.replace(/^Error:\s*/i, "") || "Bridge request failed";
}

export function formatTaskBridgeSummary(task: TeammateTask): string {
  const parts = [
    `State: ${task.state}`,
    task.branch ? `Branch: ${task.branch}` : "",
    task.progress?.pr ? `PR #${task.progress.pr.number}: ${task.progress.pr.url}` : "",
    task.resultSummary?.trim() ?? "",
  ].filter(Boolean);
  return parts.join("\n") || task.title;
}

export function emitCrewBridgesChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(CREW_BRIDGES_CHANGED_EVENT));
}

export async function listCrewBridges(): Promise<CrewBridgeConfig[]> {
  if (!isTauri()) return [];
  const raw = await invoke<CrewBridgeConfig[]>("crew_bridges_list").catch(() => []);
  return Array.isArray(raw) ? raw.map(normalizeBridgeConfig) : [];
}

export async function saveCrewBridge(config: CrewBridgeConfig): Promise<void> {
  if (!isTauri()) return;
  await invoke("crew_bridges_save", { config });
  emitCrewBridgesChanged();
}

export async function sendCrewBridgeTest(bridgeId: string): Promise<BridgeDeliveryOutcome> {
  return invoke<BridgeDeliveryOutcome>("crew_bridges_send_test", { bridgeId });
}

export async function sendTaskToCrewBridge(
  bridgeId: string,
  taskId: string,
  summary: string,
): Promise<BridgeDeliveryOutcome> {
  return invoke<BridgeDeliveryOutcome>("crew_bridges_send_task", {
    bridgeId,
    taskId,
    summary,
  });
}

export async function notifyCrewBridgeEvent(payload: {
  readonly eventKind: BridgeEventKind;
  readonly teammateId?: string | null;
  readonly title: string;
  readonly body: string;
}): Promise<void> {
  if (!isTauri()) return;
  await invoke("crew_bridges_notify_event", {
    eventKind: payload.eventKind,
    teammateId: payload.teammateId ?? null,
    title: payload.title,
    body: payload.body,
  }).catch(() => undefined);
}

export function useEnabledCrewBridges(): CrewBridgeConfig[] {
  const [bridges, setBridges] = useState<CrewBridgeConfig[]>([]);

  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    const refresh = () => {
      void listCrewBridges().then((rows) => {
        if (cancelled) return;
        setBridges(rows.filter((row) => row.enabled && Boolean(row.webhookRef?.trim())));
      });
    };
    refresh();
    window.addEventListener(CREW_BRIDGES_CHANGED_EVENT, refresh);
    return () => {
      cancelled = true;
      window.removeEventListener(CREW_BRIDGES_CHANGED_EVENT, refresh);
    };
  }, []);

  return bridges;
}
