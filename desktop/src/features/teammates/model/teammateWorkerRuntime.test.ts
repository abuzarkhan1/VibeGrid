import { describe, expect, it } from "vitest";
import {
  buildWorkerTaskPrompt,
  deriveWorkerTaskPatch,
  workerBranchForTask,
} from "./teammateWorkerRuntime";
import type { TeammateProfile, TeammateTask } from "./types";
import type { Block, Session } from "../../sessions/model/session";

function task(overrides: Partial<TeammateTask> = {}): TeammateTask {
  return {
    taskId: "task-abc123",
    teammateId: "tm-1",
    targetProjectCwd: "/repo",
    title: "Add dark mode",
    state: "working",
    stoppedByUser: false,
    revision: 1,
    createdAt: 100,
    updatedAt: 100,
    ...overrides,
  };
}

function session(overrides: Partial<Session> = {}): Session {
  return {
    id: "w-1",
    cwd: "/repo/.worktrees/t1",
    harness: "codex",
    model: "gpt-5",
    runtimeMode: "auto",
    title: "worker",
    busy: true,
    turnState: "running",
    blocks: [],
    createdAt: 100,
    updatedAt: 100,
    ...overrides,
  } as unknown as Session;
}

const profile = {
  id: "tm-1",
  name: "Builder",
} as TeammateProfile;

describe("teammateWorkerRuntime", () => {
  it("builds deterministic branch names and scoped worker prompts", () => {
    expect(workerBranchForTask(task())).toBe("mc/crew-taskabc123");
    expect(workerBranchForTask(task({ branch: "custom/branch" }))).toBe("custom/branch");
    const prompt = buildWorkerTaskPrompt(task({ branch: "custom/branch" }), profile);
    expect(prompt).toContain("Crew task for Builder: Add dark mode");
    expect(prompt).toContain("Working branch: custom/branch");
    expect(prompt).toContain("isolated git worktree");
  });

  it("returns null for missing session, stoppedByUser or cancelled tasks", () => {
    expect(deriveWorkerTaskPatch(task(), undefined, 500)).toBeNull();
    expect(deriveWorkerTaskPatch(task({ stoppedByUser: true }), session({ busy: false }), 500)).toBeNull();
    expect(deriveWorkerTaskPatch(task({ state: "cancelled" }), session({ busy: false }), 500)).toBeNull();
  });

  it("transitions busy session to working, tracks tool steps and avoids redundant patches", () => {
    const blocks: Block[] = [
      { id: "u1", role: "user", text: "start", startedAt: 100 } as Block,
      {
        id: "t1",
        role: "tool",
        text: "",
        startedAt: 120,
        tool: { kind: "execute", title: "Bash", detail: "npm test", status: "running" },
      } as unknown as Block,
    ];
    const first = deriveWorkerTaskPatch(task({ state: "starting" }), session({ blocks }), 200);
    expect(first).not.toBeNull();
    expect(first!.stateChanged).toBe(true);
    expect(first!.task.state).toBe("working");
    expect(first!.task.progress?.startedAt).toBe(200);
    expect(first!.task.progress?.steps?.length).toBeGreaterThan(0);
    expect(first!.task.progress?.currentStep).toBeTruthy();

    expect(deriveWorkerTaskPatch(first!.task, session({ blocks }), 300)).toBeNull();
  });

  it("moves to waiting when approval or question is pending", () => {
    const approvalBlock: Block = {
      id: "a1",
      role: "tool",
      text: "",
      startedAt: 150,
      approval: { requestId: 7 },
    } as Block;
    const patch = deriveWorkerTaskPatch(
      task(),
      session({ busy: true, blocks: [approvalBlock] }),
      300,
    );
    expect(patch?.task.state).toBe("waiting");
    expect(patch?.stateChanged).toBe(true);

    const qPatch = deriveWorkerTaskPatch(
      task(),
      session({ busy: false, pendingQuestion: { questions: [] } as never }),
      310,
    );
    expect(qPatch?.task.state).toBe("waiting");
  });

  it("settles idle started turns to completed with summary and PR link, or failed on turnState failed", () => {
    const blocks: Block[] = [
      { id: "u1", role: "user", text: "start", startedAt: 100 } as Block,
      {
        id: "reply",
        role: "assistant",
        text: "Implemented dark mode. PR: https://github.com/acme/web/pull/42",
        startedAt: 180,
      } as Block,
    ];
    const patch = deriveWorkerTaskPatch(
      task({ progress: { startedAt: 120 } }),
      session({ busy: false, turnState: "completed", blocks }),
      400,
    );
    expect(patch).not.toBeNull();
    expect(patch!.task.state).toBe("completed");
    expect(patch!.task.resultSummary).toContain("Implemented dark mode");
    expect(patch!.task.progress?.pr).toMatchObject({ number: 42, state: "open" });
    expect(patch!.task.progress?.endedAt).toBe(400);

    const failed = deriveWorkerTaskPatch(
      task({ progress: { startedAt: 120 } }),
      session({ busy: false, turnState: "failed", blocks }),
      410,
    );
    expect(failed?.task.state).toBe("failed");
  });

  it("includes brief and worktree branch without autonomous push and never races early completion", () => {
    const prompt = buildWorkerTaskPrompt(
      task({ branch: undefined, progress: { brief: "Build dark mode with tests" } }),
      profile,
    );
    expect(prompt).toContain("Working branch: mc/crew-taskabc123");
    expect(prompt).toContain("Brief:\nBuild dark mode with tests");
    expect(prompt).toContain("Do not push to a remote or open pull requests autonomously");
    expect(prompt).not.toContain("push only this task branch and share the PR URL");

    const preExisting: Block[] = [
      { id: "old-a", role: "assistant", text: "Earlier unrelated reply", startedAt: 50 } as Block,
    ];
    const race = deriveWorkerTaskPatch(
      task({ state: "working", progress: { startedAt: 1_000 } }),
      session({ busy: false, turnState: "completed", blocks: preExisting }),
      1_100,
    );
    expect(race?.task.state ?? "working").toBe("working");

    const silent = deriveWorkerTaskPatch(
      task({ state: "working", progress: { startedAt: 1_000 } }),
      session({
        busy: false,
        turnState: "completed",
        blocks: [{ id: "s1", role: "assistant", text: "SILENT", startedAt: 1_050 } as Block],
      }),
      1_200,
    );
    expect(silent?.task.state ?? "working").toBe("working");
  });
});
