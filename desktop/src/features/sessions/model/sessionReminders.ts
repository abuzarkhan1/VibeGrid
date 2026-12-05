import { invoke } from "@tauri-apps/api/core";
import type { HarnessId } from "./session";

export const REMINDERS_CHANGED = "vibegrid:reminders-changed";
export const REMINDER_OPEN = "vibegrid:reminder-open";

export type SessionReminder = {
  sessionId: string;
  dueAt: number;
  firedAt: number | null;
  title: string;
  harness: HarnessId;
  cwd: string;
};

export type ReminderTarget = Pick<SessionReminder, "sessionId" | "dueAt">;

export function reminderTime(preset: string, now = new Date()): number | null {
  if (preset === "reminder:30m") return now.getTime() + 30 * 60 * 1000;
  if (preset === "reminder:1h") return now.getTime() + 60 * 60 * 1000;
  if (preset === "reminder:2h") return now.getTime() + 2 * 60 * 60 * 1000;
  if (preset !== "reminder:tomorrow") return null;
  const date = new Date(now);
  date.setDate(date.getDate() + 1);
  date.setHours(9, 0, 0, 0);
  return date.getTime();
}

export function formatReminderTime(dueAt: number): string {
  return new Date(dueAt).toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * Upcoming reminders stay in the grouped section. A due one returns to the
 * folder or slot it belongs to, so the sidebar shows it where the work lives.
 */
export function upcomingReminderSessionIds(
  reminders: readonly SessionReminder[],
  now = Date.now(),
): string[] {
  return [...reminders]
    .filter((reminder) => reminder.dueAt > now)
    .sort((a, b) => a.dueAt - b.dueAt)
    .map((reminder) => reminder.sessionId);
}

export function dueReminderIds(
  reminders: readonly SessionReminder[],
  now = Date.now(),
): Set<string> {
  return new Set(
    reminders
      .filter((reminder) => reminder.dueAt <= now)
      .map((reminder) => reminder.sessionId),
  );
}

export function listReminders(): Promise<SessionReminder[]> {
  return invoke("reminder_list");
}

export function setReminders(
  sessionIds: readonly string[],
  dueAt: number,
): Promise<void> {
  return invoke("reminder_set", { sessionIds, dueAt });
}

export function clearReminders(
  sessionIds: readonly string[],
  expectedDueAt?: number,
): Promise<void> {
  return invoke("reminder_clear", {
    sessionIds,
    expectedDueAt: expectedDueAt ?? null,
  });
}
