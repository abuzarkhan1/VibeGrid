import { it, expect } from "vitest";
import type { Session } from "../../sessions/model/session";
import type { TeammateProfile, TeammateTask } from "./types";
import {
  availableOwner,
  overlappingWork,
  dailyBrief,
} from "./crewCoordination";

const tasks = ["a", "b"].map(
  (id) =>
    ({
      taskId: id,
      teammateId: id,
      state: "working",
      targetProjectCwd: "/p",
      worktreeCwd: "/w/" + id,
      workerSessionId: id,
    }) as TeammateTask,
);
it("compares changed paths across worktrees within one repository", () => {
  const sessions = tasks.map((task) => ({
    id: task.taskId,
    blocks: [
      {
        role: "tool",
        tool: {
          kind: "edit",
          title: "Edit",
          status: "completed",
          paths: [task.worktreeCwd + "/index.ts"],
        },
      },
    ],
  })) as unknown as Session[];
  expect(overlappingWork(tasks, sessions)[0]?.path).toBe("index.ts");
  expect(
    overlappingWork(
      [tasks[0]!, { ...tasks[1]!, targetProjectCwd: "/q" }],
      sessions,
    ),
  ).toEqual([]);
});
it("does not suggest busy, paused or out-of-scope teammates", () => {
  const roster = ["a", "b", "c", "d", "e"].map(
    (id) =>
      ({
        id,
        status: id === "c" ? "paused" : "idle",
        scope: { projects: id === "d" ? ["/q"] : "all" },
      }) as TeammateProfile,
  );
  expect(availableOwner(roster, tasks, "/p", "b")?.id).toBe("e");
});
it("counts completion time independently of the review queue", () => {
  const now = Date.now();
  const brief = dailyBrief(
    [
      {
        ...tasks[0]!,
        state: "completed",
        updatedAt: now,
        branch: "old",
        progress: { endedAt: 1 },
      },
    ],
    now,
  );
  expect(brief.completed).toHaveLength(0);
  expect(brief.ready).toHaveLength(1);
});
