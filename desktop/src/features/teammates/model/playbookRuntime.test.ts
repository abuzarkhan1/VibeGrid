// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { BUILTIN_PLAYBOOKS, createPlaybookRun } from "./playbooks";
import {
  clearPlaybookRunsForTests,
  getPlaybookRuns,
  registerPlaybookRun,
  sweepPlaybookRuns,
} from "./playbookRuntime";
import type { TeammateProfile, TeammateTask } from "./types";

function mate(id: string, name: string, kind: "main" | "specialist" = "specialist"): TeammateProfile {
  return {
    id,
    kind,
    name,
    role: name,
    mascot: { shape: "circle", color: "#1a80fa" },
    scope: { projects: "all", paths: [] },
    chatModelSelection: { harness: "codex", model: "gpt-5" },
    autonomy: "auto",
    pinnedSkills: [],
    pinned: true,
    sessionId: `s-${id}`,
    status: "idle",
    revision: 1,
    createdAt: 0,
    updatedAt: 0,
    instructions: "",
    memory: "",
    rules: [],
  };
}

function task(id: string, teammateId: string, state: TeammateTask["state"], resultSummary?: string): TeammateTask {
  return {
    taskId: id,
    teammateId,
    targetProjectCwd: "/repo",
    title: `Task ${id}`,
    state,
    ...(resultSummary ? { resultSummary } : {}),
    stoppedByUser: false,
    revision: 1,
    createdAt: 100,
    updatedAt: 200,
  };
}

afterEach(() => {
  clearPlaybookRunsForTests();
});

describe("playbookRuntime", () => {
  it("automatically spawns Stage 2 tasks with Stage 1 context when Stage 1 completes", async () => {
    const playbook = BUILTIN_PLAYBOOKS[0]!; // Feature Ship: Plan -> Frontend + Backend -> QA
    const initial = createPlaybookRun({
      playbook,
      goal: "Add billing settings",
      projectCwd: "/repo",
      now: 100,
    });
    const seeded = {
      ...initial,
      stages: initial.stages.map((s, idx) =>
        idx === 0 ? { ...s, taskIds: ["t-plan"] } : s,
      ),
    };
    registerPlaybookRun(seeded);

    const profiles = [
      mate("lead", "Lead", "main"),
      mate("fe", "Frontend"),
      mate("be", "Backend"),
      mate("qa", "QA"),
    ];
    let seq = 0;
    const createTaskFn = vi.fn(async (input) => {
      seq += 1;
      return task(`t-s2-${seq}`, input.teammateId, "starting");
    });

    const moved = await sweepPlaybookRuns({
      tasks: [task("t-plan", "lead", "completed", "Use Stripe webhook + modal")],
      profiles,
      createTaskFn,
      now: () => 500,
    });

    expect(moved).toBe(1);
    expect(createTaskFn).toHaveBeenCalledTimes(2);
    expect(createTaskFn.mock.calls[0]![0].brief).toContain("Use Stripe webhook + modal");
    const updated = getPlaybookRuns()[0]!;
    expect(updated.stageIndex).toBe(1);
    expect(updated.stages[0]!.state).toBe("completed");
    expect(updated.stages[1]!.state).toBe("running");
    expect(updated.stages[1]!.taskIds).toEqual(["t-s2-1", "t-s2-2"]);
  });

  it("halts the playbook run when a stage task fails", async () => {
    const playbook = BUILTIN_PLAYBOOKS[1]!; // Bug Triage
    const initial = createPlaybookRun({
      playbook,
      goal: "Fix crash",
      projectCwd: "/repo",
      now: 100,
    });
    registerPlaybookRun({
      ...initial,
      stages: initial.stages.map((s, idx) =>
        idx === 0 ? { ...s, taskIds: ["t-repro"] } : s,
      ),
    });

    const createTaskFn = vi.fn();
    await sweepPlaybookRuns({
      tasks: [task("t-repro", "qa", "failed", "Repro failed")],
      profiles: [mate("qa", "QA")],
      createTaskFn,
      now: () => 400,
    });

    expect(createTaskFn).not.toHaveBeenCalled();
    expect(getPlaybookRuns()[0]!.status).toBe("failed");
  });
});
