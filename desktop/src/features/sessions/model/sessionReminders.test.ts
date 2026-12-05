import { describe, expect, it } from "vitest";
import {
  dueReminderIds,
  reminderTime,
  upcomingReminderSessionIds,
  type SessionReminder,
} from "./sessionReminders";

describe("reminder presets", () => {
  it("schedules elapsed minutes and hours across midnight", () => {
    const now = new Date(2026, 8, 11, 23, 45);
    expect(reminderTime("reminder:30m", now)).toBe(now.getTime() + 1_800_000);
    expect(reminderTime("reminder:1h", now)).toBe(
      new Date(2026, 8, 12, 0, 45).getTime(),
    );
    expect(reminderTime("reminder:2h", now)).toBe(now.getTime() + 7_200_000);
  });

  it("uses local 9am tomorrow across a year boundary", () => {
    expect(reminderTime("reminder:tomorrow", new Date(2026, 11, 31, 21))).toBe(
      new Date(2027, 0, 1, 9).getTime(),
    );
  });

  it("leaves custom, cancel, old and unknown presets to their handlers", () => {
    expect(reminderTime("reminder:custom")).toBeNull();
    expect(reminderTime("reminder:cancel")).toBeNull();
    expect(reminderTime("reminder:3h")).toBeNull();
    expect(reminderTime("reminder:evening")).toBeNull();
    expect(reminderTime("reminder:next-week")).toBeNull();
    expect(reminderTime("unknown")).toBeNull();
  });
});

describe("reminder list placement", () => {
  const reminder = (sessionId: string, dueAt: number): SessionReminder => ({
    sessionId,
    dueAt,
    firedAt: null,
    title: sessionId,
    harness: "codex",
    cwd: "/project",
  });

  it("keeps only upcoming reminders in the grouped section, soonest first", () => {
    const now = 1_000;
    expect(
      upcomingReminderSessionIds(
        [
          reminder("missed", 900),
          reminder("later", 5_000),
          reminder("soon", 2_000),
        ],
        now,
      ),
    ).toEqual(["soon", "later"]);
  });

  it("marks a due reminder's session until it is opened", () => {
    const due = dueReminderIds(
      [reminder("missed", 900), reminder("future", 5_000)],
      1_000,
    );
    expect([...due]).toEqual(["missed"]);
  });
});
