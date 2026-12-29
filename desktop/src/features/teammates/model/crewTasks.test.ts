import { it, expect, vi } from "vitest";
import { isRunning, needsReview } from "./crewTasks";
import { loadTeammateUsageSummaries } from "./teammateSpend";
import type { TeammateTask } from "./types";
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => null }));
it("does not count queued and blocked work as running", () => {
  expect(
    ["starting", "working", "queued", "waiting", "idle"].filter((state) =>
      isRunning({ state } as TeammateTask),
    ),
  ).toEqual(["starting", "working"]);
});
it("counts all reviewable tasks before pagination", () => {
  const ready = { state: "completed", branch: "test" } as TeammateTask;
  expect(
    [
      ...Array(13).fill(ready),
      { ...ready, progress: { appliedLocalAt: 1 } },
    ].filter(needsReview),
  ).toHaveLength(13);
});
it("guards against missing usage responses", async () => {
  expect(await loadTeammateUsageSummaries()).toEqual([]);
});
import { planBrief, taskEvents, type CrewPlan } from "./crewTasks";
const plan = {
  title: "Review",
  cwd: "/p",
  dependsOn: ["a"],
  priority: "High",
  criteria: "No failures",
} as CrewPlan;
const prerequisite = {
  taskId: "a",
  state: "completed",
  targetProjectCwd: "/p",
  title: "Build",
  resultSummary: "Compiled",
} as TeammateTask;
it("requires completed same-project prerequisites and carries their results", () => {
  for (const changes of [
    { state: "failed" },
    { state: "working" },
    { targetProjectCwd: "/else" },
  ] as const)
    expect(() => planBrief(plan, [{ ...prerequisite, ...changes }])).toThrow();
  expect(() => planBrief(plan, [])).toThrow();
  expect(planBrief(plan, [prerequisite])).toContain("Compiled");
  expect(planBrief(plan, [prerequisite])).toContain("No failures");
});
it("uses actual timestamps for history", () => {
  expect(
    taskEvents({
      ...prerequisite,
      createdAt: 1,
      updatedAt: 5,
      progress: { startedAt: 2, endedAt: 3, appliedLocalAt: 4 },
    }).map((e) => e.at),
  ).toEqual([1, 2, 3, 4]);
});
import { planTaskControl } from "./crewTasks";
it("pauses without losing worker context and requeues only paused tasks", () => {
  const working = {
    ...prerequisite,
    state: "working" as const,
    workerSessionId: "w",
    progress: { startedAt: 123, brief: "Build" },
  };
  const paused = planTaskControl(working, "pause");
  expect(paused.stoppedByUser).toBe(true);
  const resumed = planTaskControl(paused, "resume");
  expect(resumed).toMatchObject({
    workerSessionId: "w",
    state: "queued",
    stoppedByUser: false,
    progress: { brief: "Build" },
  });
  expect(resumed.progress?.startedAt).toBeUndefined();
  expect(() =>
    planTaskControl(planTaskControl(working, "stop"), "resume"),
  ).toThrow();
});
