import { describe, expect, it } from "vitest";
import {
  applyTriggers,
  automationScheduleLabel,
  automationTriggers,
  createAutomationTrigger,
  decideAutomationRetry,
  draftFromAutomation,
  draftFromTemplate,
  formatAutomationRunAt,
  formatAutomationRunDuration,
  gmtOffsetLabel,
  isAutomationRetryDue,
  newAutomationDraft,
  nextAutomationRetryAt,
  nextAutomationRunAt,
  nextRunPreview,
  nextTriggersRunAt,
  normalizeAutomationRetryPolicy,
  overdueTriggerOccurrences,
  type Automation,
  type AutomationRetryPolicy,
  type AutomationRun,
} from "./automations";

const at = (value: string) => new Date(value).getTime();

describe("automation schedules", () => {
  it("moves hourly schedules to the next occurrence", () => {
    expect(
      nextAutomationRunAt(
        { scheduleKind: "hourly", minute: 15, time: "09:00", dayOfWeek: 1 },
        at("2026-09-19T10:20:00"),
      ),
    ).toBe(at("2026-09-19T11:15:00"));
  });

  it("skips weekends for weekday schedules", () => {
    expect(
      nextAutomationRunAt(
        { scheduleKind: "weekdays", minute: 0, time: "09:00", dayOfWeek: 1 },
        at("2026-09-18T10:00:00"),
      ),
    ).toBe(at("2026-09-21T09:00:00"));
  });

  it("keeps a later occurrence on the same day", () => {
    expect(
      nextAutomationRunAt(
        { scheduleKind: "daily", minute: 0, time: "18:00", dayOfWeek: 1 },
        at("2026-09-19T10:00:00"),
      ),
    ).toBe(at("2026-09-19T18:00:00"));
  });

  it("describes weekly schedules", () => {
    expect(
      automationScheduleLabel({
        scheduleKind: "weekly",
        minute: 0,
        time: "09:00",
        dayOfWeek: 1,
      } as Automation),
    ).toMatch(/^Monday at /);
  });

  it("starts without triggers and hydrates a legacy provider trigger", () => {
    const initial = newAutomationDraft("/repo", "codex", "model");
    expect(initial.triggers).toEqual([]);
    expect(initial.triggerKind).toBe("time");
    expect(initial.modelSettings).toEqual({});
    expect(initial.sessionFolderId).toBe("");

    const restored = draftFromAutomation({
      ...initial,
      id: "automation-id",
      triggerKind: "gitlab",
      triggerEvent: "merge_request_opened",
      triggers: undefined,
      nextRunAt: at("2026-09-21T09:00:00"),
      createdAt: at("2026-09-19T09:00:00"),
      updatedAt: at("2026-09-19T10:00:00"),
    });
    expect(restored.triggerKind).toBe("gitlab");
    expect(restored.triggerEvent).toBe("merge_request_opened");
    expect(restored.triggers).toHaveLength(1);
    expect(restored.triggers[0]?.kind).toBe("gitlab");
    expect(restored.triggers[0]?.event).toBe("merge_request_opened");
  });

  it("defaults missing model settings to an empty map", () => {
    const initial = newAutomationDraft("/repo", "codex", "model");
    const restored = draftFromAutomation({
      ...initial,
      id: "automation-id",
      modelSettings: undefined,
      nextRunAt: at("2026-09-21T09:00:00"),
      createdAt: at("2026-09-19T09:00:00"),
      updatedAt: at("2026-09-19T10:00:00"),
    });
    expect(restored.modelSettings).toEqual({});
  });

  it("keeps an explicit empty trigger list empty", () => {
    const initial = newAutomationDraft("/repo", "codex", "model");
    const restored = draftFromAutomation({
      ...initial,
      id: "automation-id",
      triggers: [],
      nextRunAt: at("2026-09-21T09:00:00"),
      createdAt: at("2026-09-19T09:00:00"),
      updatedAt: at("2026-09-19T10:00:00"),
    });
    expect(restored.triggers).toEqual([]);
  });

  it("syncs legacy fields from the earliest time trigger", () => {
    const draft = newAutomationDraft("/repo", "codex", "model");
    const github = createAutomationTrigger("github", "draft_opened");
    const weekly = createAutomationTrigger("time", "weekly", {
      time: "09:00",
      dayOfWeek: 1,
    });
    const next = applyTriggers(draft, [github, weekly]);
    expect(next.triggerKind).toBe("time");
    expect(next.triggerEvent).toBe("weekly");
    expect(next.scheduleKind).toBe("weekly");
    expect(next.triggers).toHaveLength(2);
  });

  it("picks the earliest next run across time triggers", () => {
    const daily = createAutomationTrigger("time", "daily", { time: "18:00" });
    const weekly = createAutomationTrigger("time", "weekly", {
      time: "09:00",
      dayOfWeek: 1,
    });
    expect(nextTriggersRunAt([weekly, daily], at("2026-09-19T10:00:00"))).toBe(
      at("2026-09-19T18:00:00"),
    );
  });

  it("preserves each overdue occurrence after a delayed poll", () => {
    const morning = createAutomationTrigger("time", "daily", { time: "09:00" });
    const later = createAutomationTrigger("time", "daily", { time: "10:00" });
    const firstRunAt = at("2026-09-19T09:00:00");

    expect(
      overdueTriggerOccurrences(
        [morning, later],
        firstRunAt,
        at("2026-09-19T10:30:00"),
      ).map((occurrence) => occurrence.scheduledFor),
    ).toEqual([firstRunAt, at("2026-09-19T10:00:00")]);
  });

  it("labels the timezone offset and next run", () => {
    expect(gmtOffsetLabel(new Date("2026-09-19T12:00:00"))).toMatch(
      /^GMT[+-]\d/,
    );
    expect(nextRunPreview(at("2026-09-21T09:00:00"))).toMatch(/^Next run /);
  });

  it("hydrates missing trigger arrays from legacy fields", () => {
    expect(
      automationTriggers({
        id: "automation-id",
        triggerKind: "github",
        triggerEvent: "push_to_branch",
        scheduleKind: "weekdays",
        minute: 0,
        time: "09:00",
        dayOfWeek: 1,
      }).map((trigger) => `${trigger.kind}:${trigger.event}`),
    ).toEqual(["github:push_to_branch"]);
  });

  it("prefills a draft from a template trigger", () => {
    const draft = draftFromTemplate("/repo", "codex", "model", {
      name: "Find critical bugs",
      prompt: "Review recent commits.",
      trigger: {
        kind: "time",
        event: "weekdays",
        scheduleKind: "weekdays",
        time: "09:00",
      },
    });
    expect(draft.name).toBe("Find critical bugs");
    expect(draft.prompt).toBe("Review recent commits.");
    expect(draft.triggers).toHaveLength(1);
    expect(draft.triggerKind).toBe("time");
    expect(draft.triggerEvent).toBe("weekdays");
    expect(draft.scheduleKind).toBe("weekdays");
    expect(draft.time).toBe("09:00");
  });
});

describe("automation retry policies", () => {
  const policy: AutomationRetryPolicy = {
    maxAttempts: 6,
    initialBackoffMs: 1_000,
    maxBackoffMs: 4_000,
    cooldownMs: 0,
  };

  it("defaults missing or malformed persisted policies to no retries", () => {
    expect(normalizeAutomationRetryPolicy(undefined)).toBeNull();
    expect(normalizeAutomationRetryPolicy(null)).toBeNull();
    expect(normalizeAutomationRetryPolicy(policy)).toEqual(policy);
    for (const malformed of [
      {},
      { ...policy, maxAttempts: 0 },
      { ...policy, maxAttempts: 7 },
      { ...policy, maxAttempts: 2.5 },
      { ...policy, initialBackoffMs: -1 },
      { ...policy, initialBackoffMs: 60_001 },
      { ...policy, maxBackoffMs: 600_001 },
      { ...policy, maxBackoffMs: 999 },
      { ...policy, cooldownMs: 600_001 },
      { ...policy, cooldownMs: Number.NaN },
      "retry",
    ]) {
      expect(normalizeAutomationRetryPolicy(malformed)).toBeNull();
    }
  });

  it("preserves a valid policy when hydrating an automation draft", () => {
    const draft = {
      ...newAutomationDraft("/repo", "codex", "model"),
      retryPolicy: policy,
    };
    const restored = draftFromAutomation({
      ...draft,
      id: "automation-id",
      nextRunAt: at("2026-09-21T09:00:00"),
      createdAt: at("2026-09-19T09:00:00"),
      updatedAt: at("2026-09-19T10:00:00"),
    });

    expect(restored.retryPolicy).toEqual(policy);
  });

  it("keeps zero-retry and missing policies terminal", () => {
    expect(decideAutomationRetry(undefined, 1, 10_000)).toEqual({
      retry: false,
    });
    expect(
      decideAutomationRetry({ ...policy, maxAttempts: 1 }, 1, 10_000),
    ).toEqual({ retry: false });
    expect(nextAutomationRetryAt(policy, 1, Number.NaN)).toBeNull();
  });

  it("stops retrying at the configured total-attempt cap", () => {
    expect(decideAutomationRetry(policy, 5, 10_000)).toEqual({
      retry: true,
      nextAttempt: 6,
      nextRetryAt: 14_000,
    });
    expect(decideAutomationRetry(policy, 6, 10_000)).toEqual({ retry: false });
    expect(decideAutomationRetry(policy, 7, 10_000)).toEqual({ retry: false });
    expect(nextAutomationRetryAt(policy, 6, 10_000)).toBeNull();
  });

  it("grows exponential backoff and caps it", () => {
    expect(nextAutomationRetryAt(policy, 1, 10_000)).toBe(11_000);
    expect(nextAutomationRetryAt(policy, 2, 10_000)).toBe(12_000);
    expect(nextAutomationRetryAt(policy, 3, 10_000)).toBe(14_000);
    expect(nextAutomationRetryAt(policy, 4, 10_000)).toBe(14_000);
    expect(nextAutomationRetryAt(policy, 5, 10_000)).toBe(14_000);
    expect(nextAutomationRetryAt(policy, 1, 0)).toBe(1_000);
  });

  it("never schedules a retry before the cooldown elapses", () => {
    const coolingDown = { ...policy, cooldownMs: 5_000 };
    expect(decideAutomationRetry(coolingDown, 1, 10_000)).toEqual({
      retry: true,
      nextAttempt: 2,
      nextRetryAt: 15_000,
    });
    expect(nextAutomationRetryAt(coolingDown, 2, 16_000)).toBe(21_000);
  });

  it("claims a failed retry at the exact due-time boundary", () => {
    const run: AutomationRun = {
      id: "run-id",
      automationId: "automation-id",
      trigger: "event",
      scheduledFor: 1,
      createdAt: 1,
      status: "failed",
      attempt: 1,
      nextRetryAt: 1_000,
      eventKey: "github:pr:acme/web:12",
    };

    expect(isAutomationRetryDue(run, 999)).toBe(false);
    expect(isAutomationRetryDue(run, 1_000)).toBe(true);
    expect(isAutomationRetryDue(run, 1_001)).toBe(true);
    expect(isAutomationRetryDue({ ...run, status: "pending" }, 1_001)).toBe(
      false,
    );
    expect(
      isAutomationRetryDue({ ...run, nextRetryAt: undefined }, 1_001),
    ).toBe(false);
  });
});

describe("automation run display", () => {
  it("formats the triggered timestamp as day month, 24h time", () => {
    const stamp = new Date(2026, 8, 19, 13, 36).getTime();
    const month = new Date(stamp).toLocaleDateString(undefined, {
      month: "short",
    });
    expect(formatAutomationRunAt(stamp)).toBe(`19 ${month}, 13:36`);
  });

  it("summarizes run duration the way the history list does", () => {
    const createdAt = at("2026-09-19T13:00:00");
    expect(
      formatAutomationRunDuration({
        status: "pending",
        createdAt,
      }),
    ).toBe("—");
    expect(
      formatAutomationRunDuration({
        status: "failed",
        createdAt,
        startedAt: createdAt,
        completedAt: createdAt + 20_000,
      }),
    ).toBe("< 1m");
    expect(
      formatAutomationRunDuration({
        status: "succeeded",
        createdAt,
        startedAt: createdAt,
        completedAt: createdAt + 5 * 60_000,
      }),
    ).toBe("5m");
    expect(
      formatAutomationRunDuration(
        {
          status: "running",
          createdAt,
          startedAt: createdAt,
        },
        createdAt + 90_000,
      ),
    ).toBe("1m");
  });
});
