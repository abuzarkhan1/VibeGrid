// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { newSession, type Session } from "../../sessions/model/session";
import {
  createOwnTaskRecapRuntime,
  evaluateRecapGroup,
  groupRecapTasks,
  isTaskRecapCovered,
} from "./ownTaskRecap";
import { DEFAULT_TEAMMATE_SETTINGS } from "./teammatesStore";
import type { TeammateProfile, TeammateTask } from "./types";

const T0 = 2_000_000;

function profile(): TeammateProfile {
  return {
    id: "tm-1",
    kind: "specialist",
    name: "Backend",
    role: "API",
    mascot: { shape: "square", color: "#1a80fa" },
    scope: { projects: ["/repo"], paths: [] },
    chatModelSelection: { harness: "claude", model: "" },
    autonomy: "auto",
    pinnedSkills: [],
    pinned: true,
    sessionId: "s-mate",
    status: "idle",
    revision: 1,
    createdAt: T0,
    updatedAt: T0,
    instructions: "",
    memory: "",
    rules: [],
  };
}

function task(id: string, overrides: Partial<TeammateTask> = {}): TeammateTask {
  return {
    taskId: id,
    teammateId: "tm-1",
    targetProjectCwd: "/repo",
    title: `Task ${id}`,
    state: "completed",
    stoppedByUser: false,
    sourceMessageId: "u-req",
    workerSessionId: `w-${id}`,
    resultSummary: `Summary for ${id}`,
    progress: { endedAt: T0, startedAt: T0 - 5_000 },
    revision: 1,
    createdAt: T0 - 5_000,
    updatedAt: T0,
    ...overrides,
  };
}

function mateSession(blocks: Session["blocks"] = []): Session {
  return {
    ...newSession("claude", "/repo"),
    id: "s-mate",
    busy: false,
    blocks,
  };
}

describe("ownTaskRecap", () => {
  it("groups by request vs task and checks PR and thread link coverage", () => {
    const tasks = [
      task("t1"),
      task("t2"),
      task("t3", { sourceMessageId: "u-other" }),
    ];
    expect(groupRecapTasks(tasks, "request")).toHaveLength(2);
    expect(groupRecapTasks(tasks, "task")).toHaveLength(3);

    const prTask = task("t-pr", {
      progress: { endedAt: T0, pr: { number: 7, url: "https://github.com/o/r/pull/7", state: "open" } },
    });
    const covering = mateSession([
      {
        id: "a1",
        role: "assistant",
        text: "Opened https://github.com/o/r/pull/7 for review.",
        sentAt: T0 + 2_000,
      },
    ]);
    expect(isTaskRecapCovered(prTask, covering, T0)).toBe(true);

    const link = "thread://w-t1";
    const threadTask = task("t1");
    expect(
      isTaskRecapCovered(
        threadTask,
        mateSession([{ id: "a2", role: "assistant", text: `Details in ${link}`, sentAt: T0 + 2_000 }]),
        T0,
      ),
    ).toBe(true);
    expect(
      isTaskRecapCovered(
        threadTask,
        mateSession([{ id: "a3", role: "assistant", text: "SILENT", sentAt: T0 + 2_000 }]),
        T0,
      ),
    ).toBe(false);

    expect(
      evaluateRecapGroup({ tasks: [prTask], session: covering, now: T0 + 120_000 }),
    ).toEqual({ kind: "covered" });
  });

  it("marks covered tasks delivered without prompting, retries silent models twice, then injects deterministic fallback once", async () => {
    let clock = T0;
    let tasks: TeammateTask[] = [
      task("t1", { progress: { endedAt: T0, pr: { number: 9, url: "https://github.com/o/r/pull/9", state: "open" } } }),
      task("silent-a"),
      task("silent-b"),
    ];
    let session = mateSession([
      {
        id: "cover-pr",
        role: "assistant",
        text: "PR ready: https://github.com/o/r/pull/9",
        sentAt: T0 + 1_000,
      },
    ]);
    const submit = vi.fn(
      (
        _sid: string,
        _prompt: string,
        options?: { onSettled?: (o: { status: string }) => void },
      ) => {
        setTimeout(() => options?.onSettled?.({ status: "completed" }), 0);
        return true;
      },
    );
    const appendAssistantMessage = vi.fn(
      async (_sessionId: string, text: string, blockId: string) => {
        session = {
          ...session,
          blocks: [...session.blocks, { id: blockId, role: "assistant", text, sentAt: clock }],
        };
      },
    );
    const upsertTask = vi.fn(async (next: TeammateTask) => {
      tasks = tasks.map((t) => (t.taskId === next.taskId ? next : t));
      return next;
    });

    const rt = createOwnTaskRecapRuntime({
      getState: () => ({
        profiles: [profile()],
        tasks,
        delegations: [],
        settings: { ...DEFAULT_TEAMMATE_SETTINGS, recapMode: "request" },
      }) as never,
      getSession: () => session,
      submit: submit as never,
      upsertTask: upsertTask as never,
      appendAssistantMessage,
      now: () => clock,
      graceMs: 60_000,
      retryCooldownMs: 15_000,
    });

    clock = T0 + 2_000;
    await rt.sweep();
    expect(tasks.find((t) => t.taskId === "t1")?.progress?.recapDeliveredAt).toBe(clock);
    expect(submit).not.toHaveBeenCalled();

    clock = T0 + 61_000;
    await rt.sweep();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(String(submit.mock.calls[0]![1])).toContain("teammates:report:recap:request:u-req:1");
    expect(tasks.find((t) => t.taskId === "silent-a")?.progress?.recapAttempts).toBe(1);
    await vi.waitFor(() => expect(tasks.find((t) => t.taskId === "silent-a")?.progress?.lastRecapAttemptAt).toBe(T0 + 61_000));
    await new Promise((r) => setTimeout(r, 5));
    await rt.idle();

    clock = T0 + 71_000;
    await rt.sweep();
    expect(submit).toHaveBeenCalledTimes(1);

    clock = T0 + 77_000;
    await rt.sweep();
    expect(submit).toHaveBeenCalledTimes(2);
    expect(String(submit.mock.calls[1]![1])).toContain("teammates:report:recap:request:u-req:2");
    await new Promise((r) => setTimeout(r, 5));
    await rt.idle();

    clock = T0 + 94_000;
    await rt.sweep();
    await rt.sweep();
    expect(submit).toHaveBeenCalledTimes(2);
    expect(appendAssistantMessage).toHaveBeenCalledTimes(1);
    expect(appendAssistantMessage.mock.calls[0]![2]).toMatch(/^teammate-recap-fallback-[0-9a-f]{8}$/);
    expect(appendAssistantMessage.mock.calls[0]![1]).toContain("Task silent-a");
    expect(tasks.find((t) => t.taskId === "silent-a")?.progress?.recapFallbackAt).toBeDefined();
    expect(tasks.find((t) => t.taskId === "silent-b")?.progress?.recapDeliveredAt).toBeDefined();
  });

  it("never recaps user-stopped or pre-marked Stop all tasks and separates groups in task mode", async () => {
    let clock = T0 + 200_000;
    let tasks: TeammateTask[] = [
      task("stopped", { stoppedByUser: true, state: "cancelled" }),
      task("stopall", { progress: { endedAt: T0, recapDeliveredAt: T0 + 1 } }),
      task("only1", {
        sourceMessageId: "req-x",
        progress: { endedAt: T0, recapAttempts: 2, lastRecapAttemptAt: T0 + 10_000 },
      }),
      task("only2", {
        sourceMessageId: "req-x",
        progress: { endedAt: T0, recapAttempts: 2, lastRecapAttemptAt: T0 + 10_000 },
      }),
    ];
    const session = mateSession();
    const submit = vi.fn(() => true);
    const appended: string[] = [];
    const rt = createOwnTaskRecapRuntime({
      getState: () => ({
        profiles: [profile()],
        tasks,
        delegations: [],
        settings: { ...DEFAULT_TEAMMATE_SETTINGS, recapMode: "task" },
      }) as never,
      getSession: () => session,
      submit: submit as never,
      upsertTask: async (next: TeammateTask) => {
        tasks = tasks.map((t) => (t.taskId === next.taskId ? next : t));
        return next;
      },
      appendAssistantMessage: async (_sid, text, blockId) => {
        appended.push(`${blockId}::${text}`);
      },
      now: () => clock,
      graceMs: 60_000,
      retryCooldownMs: 15_000,
    });

    await rt.sweep();
    const ids1 = appended.map((a) => a.split("::")[0]);
    expect(ids1).toHaveLength(2);
    expect(new Set(ids1).size).toBe(2);
    expect(tasks.find((t) => t.taskId === "stopped")?.progress?.recapDeliveredAt).toBeUndefined();
    clock += 1_000;
    await rt.sweep();
    expect(appended).toHaveLength(2);
    void submit;
  });
});
