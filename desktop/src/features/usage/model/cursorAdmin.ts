import { invoke } from "@tauri-apps/api/core";
import { asRecord } from "../../../integrations/harness/providers/codex/codexProtocol";

export type CursorTeamSpend = {
  status: "ok" | "unavailable" | "error";
  totalSpendUsd: number | null;
  memberCount: number | null;
  cycleStart: number | null;
  fetchedAt: number;
  error: string | null;
};

const UNEXPECTED = "The Cursor team spend response was unexpected.";
const TRANSPORT = "Could not load Cursor team spend. Try again.";

export async function cursorAdminStatus(): Promise<boolean> {
  return (await invoke<unknown>("cursor_admin_status")) === true;
}

export async function connectCursorAdmin(apiKey: string): Promise<void> {
  await invoke("cursor_admin_connect", { apiKey: apiKey.trim() });
}

export async function disconnectCursorAdmin(): Promise<void> {
  await invoke("cursor_admin_disconnect");
}

export async function loadCursorTeamSpend(): Promise<CursorTeamSpend> {
  try {
    return parseCursorTeamSpend(await invoke<unknown>("fetch_cursor_team_spend"));
  } catch (error) {
    return spendError(message(error) ?? TRANSPORT);
  }
}

export function parseCursorTeamSpend(value: unknown): CursorTeamSpend {
  const rec = asRecord(value);
  if (!rec) return spendError(UNEXPECTED);
  const status =
    rec.status === "ok"
      ? "ok"
      : rec.status === "unavailable"
        ? "unavailable"
        : rec.status === "error"
          ? "error"
          : null;
  if (!status) return spendError(UNEXPECTED);
  if (status !== "ok") {
    return {
      ...spendError(message(rec.error) ?? UNEXPECTED),
      status,
      fetchedAt: timestamp(rec.fetchedAt) ?? Date.now(),
    };
  }
  const cents = rec.totalSpendCents;
  if (typeof cents !== "number" || !Number.isFinite(cents) || cents < 0) {
    return spendError(UNEXPECTED);
  }
  return {
    status: "ok",
    totalSpendUsd: Math.round(cents) / 100,
    memberCount: count(rec.memberCount),
    cycleStart: timestamp(rec.cycleStart),
    fetchedAt: timestamp(rec.fetchedAt) ?? Date.now(),
    error: null,
  };
}

function spendError(error: string): CursorTeamSpend {
  return {
    status: "error",
    totalSpendUsd: null,
    memberCount: null,
    cycleStart: null,
    fetchedAt: Date.now(),
    error,
  };
}

function timestamp(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : null;
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : null;
}

function message(value: unknown): string | null {
  if (value instanceof Error) return value.message;
  if (typeof value === "string" && value.trim() !== "") return value.trim();
  return null;
}
