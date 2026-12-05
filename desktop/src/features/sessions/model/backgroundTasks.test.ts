import { describe, expect, it } from "vitest";
import {
  BACKGROUND_TASK_RING_CAP,
  backgroundTaskTitle,
  backgroundTasksKey,
  canSessionFinishBackgroundTasks,
  countBackgroundTasks,
  describeBackgroundTaskStatus,
  formatClockDuration,
  normalizeBackgroundTasks,
  type BackgroundTaskInfo,
} from "./backgroundTasks";

const NOW = 1_700_000_000_000;

function task(patch: Partial<BackgroundTaskInfo> = {}): BackgroundTaskInfo {
  return {
    id: "t1",
    description: "Start dev server",
    startedAt: NOW - 20_000,
    status: "running",
    ...patch,
  };
}

describe("normalizeBackgroundTasks", () => {
  it("returns [] for unknown or malformed input", () => {
    expect(normalizeBackgroundTasks(undefined)).toEqual([]);
    expect(normalizeBackgroundTasks(null)).toEqual([]);
    expect(normalizeBackgroundTasks("npm test")).toEqual([]);
    expect(normalizeBackgroundTasks(42)).toEqual([]);
    expect(normalizeBackgroundTasks({ id: "t1" })).toEqual([]);
    expect(normalizeBackgroundTasks([null, 7, false, {}])).toEqual([]);
  });

  it("lifts legacy string[] records into running entries with synthetic ids", () => {
    expect(normalizeBackgroundTasks(["npm test", "npm run dev"])).toEqual([
      { id: "legacy-0", description: "npm test", startedAt: 0, status: "running" },
      {
        id: "legacy-1",
        description: "npm run dev",
        startedAt: 0,
        status: "running",
      },
    ]);
  });

  it("drops blank legacy strings but keeps their indices stable", () => {
    expect(normalizeBackgroundTasks(["", "  ", "keep"])).toEqual([
      { id: "legacy-2", description: "keep", startedAt: 0, status: "running" },
    ]);
  });

  it("passes enriched entries through, preserving lifecycle fields", () => {
    const enriched: BackgroundTaskInfo[] = [
      task({
        agent: false,
        command: "npm run dev",
        status: "failed",
        completedAt: NOW,
        exitCode: 1,
      }),
    ];
    expect(normalizeBackgroundTasks(enriched)).toEqual(enriched);
  });

  it("defaults missing lifecycle fields on partial objects", () => {
    expect(
      normalizeBackgroundTasks([{ id: "t9", description: "Review" }]),
    ).toEqual([
      { id: "t9", description: "Review", startedAt: 0, status: "running" },
    ]);
  });

  it("repairs invalid field types instead of throwing", () => {
    expect(
      normalizeBackgroundTasks([
        {
          id: "t1",
          description: "  ",
          command: "npm test",
          startedAt: "yesterday",
          status: "exploded",
          completedAt: "later",
          exitCode: NaN,
          agent: "yes",
        },
      ]),
    ).toEqual([
      {
        id: "t1",
        description: "npm test",
        command: "npm test",
        startedAt: 0,
        status: "running",
      },
    ]);
  });

  it("falls back to the neutral label when nothing names the task", () => {
    expect(normalizeBackgroundTasks([{ id: "t1" }])).toEqual([
      {
        id: "t1",
        description: "Background task",
        startedAt: 0,
        status: "running",
      },
    ]);
  });

  it("mixes legacy strings and enriched objects in one record", () => {
    const normalized = normalizeBackgroundTasks([
      "old description",
      { id: "t2", description: "New", status: "stopped", completedAt: NOW },
    ]);
    expect(normalized.map((t) => t.status)).toEqual(["running", "stopped"]);
    expect(normalized[0].id).toBe("legacy-0");
    expect(normalized[1].completedAt).toBe(NOW);
  });
});

describe("outputTail", () => {
  it("keeps the last thing a settled task said, and drops an empty one", () => {
    expect(
      normalizeBackgroundTasks([
        { id: "t1", description: "Build", outputTail: "error: 2 tests failed" },
      ])[0]?.outputTail,
    ).toBe("error: 2 tests failed");
    // A provider that said nothing leaves no tail rather than an empty string.
    expect(
      normalizeBackgroundTasks([{ id: "t1", outputTail: "  " }])[0]?.outputTail,
    ).toBeUndefined();
    expect(
      normalizeBackgroundTasks([{ id: "t1", outputTail: 7 }])[0]?.outputTail,
    ).toBeUndefined();
  });
});

describe("countBackgroundTasks", () => {
  it("counts running, settled and failed separately", () => {
    expect(
      countBackgroundTasks([
        task(),
        task({ id: "t2", status: "finished", completedAt: NOW }),
        task({ id: "t3", status: "failed", completedAt: NOW, exitCode: 1 }),
        task({ id: "t4", status: "stopped", completedAt: NOW }),
      ]),
    ).toEqual({ running: 1, settled: 3, failed: 1 });
  });

  it("reads zero on an empty list", () => {
    expect(countBackgroundTasks([])).toEqual({
      running: 0,
      settled: 0,
      failed: 0,
    });
  });
});

describe("describeBackgroundTaskStatus", () => {
  it("reads running and stopped plainly", () => {
    expect(describeBackgroundTaskStatus(task(), NOW)).toBe("running");
    expect(
      describeBackgroundTaskStatus(task({ status: "stopped" }), NOW),
    ).toBe("stopped");
  });

  it("reads a finished task with its elapsed clock", () => {
    expect(
      describeBackgroundTaskStatus(
        task({ status: "finished", completedAt: NOW }),
        NOW,
      ),
    ).toBe("finished · 20s");
  });

  it("reads a failed task with its exit code when known", () => {
    expect(
      describeBackgroundTaskStatus(
        task({ status: "failed", completedAt: NOW, exitCode: 1 }),
        NOW,
      ),
    ).toBe("failed · exit 1");
    expect(
      describeBackgroundTaskStatus(
        task({ status: "failed", completedAt: NOW }),
        NOW,
      ),
    ).toBe("failed");
  });

  it("stands in with now when a settled task lacks completedAt", () => {
    expect(
      describeBackgroundTaskStatus(task({ status: "finished" }), NOW),
    ).toBe("finished · 20s");
  });

  it("does not invent a negative clock", () => {
    expect(
      describeBackgroundTaskStatus(
        task({ status: "finished", startedAt: NOW + 5_000, completedAt: NOW }),
        NOW,
      ),
    ).toBe("finished");
  });
});

describe("formatClockDuration", () => {
  it("matches the native shelf spelling", () => {
    expect(formatClockDuration(4_200)).toBe("4s");
    expect(formatClockDuration(20_000)).toBe("20s");
    expect(formatClockDuration(72_000)).toBe("1m 12s");
    expect(formatClockDuration(3_660_000)).toBe("1h 01m");
    expect(formatClockDuration(-5)).toBe("0s");
    expect(formatClockDuration(NaN)).toBe("0s");
  });
});

describe("backgroundTaskTitle", () => {
  it("prefers description, then command, then the neutral label", () => {
    expect(backgroundTaskTitle(task())).toBe("Start dev server");
    expect(
      backgroundTaskTitle(task({ description: "  ", command: "npm run dev" })),
    ).toBe("npm run dev");
    expect(backgroundTaskTitle(task({ description: "", command: "" }))).toBe(
      "Background task",
    );
  });
});

describe("canSessionFinishBackgroundTasks", () => {
  const running = [task()];
  it("refuses without a turn state", () => {
    expect(canSessionFinishBackgroundTasks(null, running)).toBe(false);
    expect(canSessionFinishBackgroundTasks(undefined, running)).toBe(false);
  });
  it("refuses interrupted or failed turns", () => {
    expect(canSessionFinishBackgroundTasks("interrupted", running)).toBe(false);
    expect(canSessionFinishBackgroundTasks("failed", running)).toBe(false);
  });
  it("refuses when nothing is running", () => {
    expect(canSessionFinishBackgroundTasks("completed", [])).toBe(false);
    expect(
      canSessionFinishBackgroundTasks("completed", [
        task({ status: "finished", completedAt: NOW }),
      ]),
    ).toBe(false);
  });
  it("allows a live turn state with running work", () => {
    for (const state of ["idle", "starting", "running", "completed"]) {
      expect(canSessionFinishBackgroundTasks(state, running)).toBe(true);
    }
  });
});

describe("backgroundTasksKey", () => {
  it("changes when status, completedAt or exitCode change", () => {
    const running = backgroundTasksKey([task()]);
    const settled = backgroundTasksKey([
      task({ status: "finished", completedAt: NOW }),
    ]);
    const failed = backgroundTasksKey([
      task({ status: "failed", completedAt: NOW, exitCode: 1 }),
    ]);
    expect(new Set([running, settled, failed]).size).toBe(3);
  });

  it("stays stable for an unchanged list", () => {
    const list = [task(), task({ id: "t2", status: "stopped", completedAt: NOW })];
    expect(backgroundTasksKey(list)).toBe(backgroundTasksKey([...list]));
  });

  it("exposes the shared ring cap", () => {
    expect(BACKGROUND_TASK_RING_CAP).toBe(20);
  });
});