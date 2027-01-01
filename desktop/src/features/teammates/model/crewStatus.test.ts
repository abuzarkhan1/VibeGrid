import { describe, expect, it } from "vitest";
import { byAttention, crewStatus, projectName } from "./crewStatus";
import type { TeammateTask } from "./types";

const task = (patch: Partial<TeammateTask>): TeammateTask => ({
  taskId: "t",
  teammateId: "m",
  targetProjectCwd: "/repo",
  title: "Task",
  state: "working",
  stoppedByUser: false,
  revision: 1,
  createdAt: 1,
  updatedAt: 1,
  ...patch,
});

describe("crewStatus", () => {
  it("separates finished work that needs review from finished work", () => {
    expect(crewStatus(task({ state: "completed", branch: "crew/a" }))).toBe("review");
    expect(crewStatus(task({ state: "completed" }))).toBe("done");
    expect(
      crewStatus(
        task({ state: "completed", branch: "crew/a", progress: { appliedLocalAt: 2 } }),
      ),
    ).toBe("done");
  });

  it("reports paused work as paused and never hides a cancellation", () => {
    expect(crewStatus(task({ state: "idle", progress: { pausedAt: 2 } }))).toBe("paused");
    expect(crewStatus(task({ state: "cancelled", progress: { pausedAt: 2 } }))).toBe("cancelled");
    expect(crewStatus(task({ state: "working", progress: { pausedAt: 2 } }))).toBe("working");
    expect(crewStatus(task({ state: "failed", progress: { pausedAt: 2 } }))).toBe("failed");
  });

  it("sorts work that is blocked on the user first, then by recency", () => {
    const rows = [
      task({ taskId: "old", updatedAt: 1 }),
      task({ taskId: "queued", state: "queued", updatedAt: 9 }),
      task({ taskId: "new", updatedAt: 5 }),
      task({ taskId: "blocked", state: "waiting", updatedAt: 1 }),
    ].sort(byAttention);
    expect(rows.map((row) => row.taskId)).toEqual(["blocked", "new", "old", "queued"]);
  });
});

it("names projects by folder on both path styles", () => {
  expect(projectName("/Users/dev/atlas-web/")).toBe("atlas-web");
  expect(projectName("C:\\code\\atlas")).toBe("atlas");
});
