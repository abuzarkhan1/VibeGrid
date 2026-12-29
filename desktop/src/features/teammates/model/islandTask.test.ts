import { expect, it } from "vitest";
import { islandResult, isActiveTask } from "./islandTask";

const task = { taskId: "build", state: "completed", updatedAt: 10 } as const;

it("does not celebrate restored results or cancellations", () => {
  expect(islandResult(new Set(), [task])).toBeUndefined();
  expect(islandResult(new Set(["build"]), [{ ...task, state: "cancelled" }])).toBeUndefined();
  expect(isActiveTask({ ...task, state: "waiting" })).toBe(true);
  expect(isActiveTask(task)).toBe(false);
});

it("uses the most recent observed outcome across parallel tasks", () => {
  const failed = { taskId: "test", state: "failed", updatedAt: 20 } as const;
  expect(islandResult(new Set(["build", "test"]), [failed, task])).toEqual(failed);
  expect(islandResult(new Set(["build"]), [failed, task])).toEqual(task);
});
