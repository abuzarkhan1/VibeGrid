// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { newSession, type Session } from "../../sessions/model/session";
import type {
  TeammateDelegation,
  TeammateProfile,
  TeammateTask,
} from "../../teammates/model/types";

const invokeMock = vi.fn(async () => undefined);
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

import {
  computeCrewDockBadge,
  resetDockBadgeForTests,
  syncDockBadge,
} from "./dockBadge";

function sessionWithApproval(id: string): Session {
  const s = { ...newSession("codex", "/repo", "codex:test"), id };
  return {
    ...s,
    blocks: [
      {
        id: `b-${id}`,
        role: "approval",
        text: "Run command",
        approval: { requestId: 1, decided: undefined },
      },
    ],
  };
}

function plainSession(id: string, busy = false): Session {
  return { ...newSession("codex", "/repo", "codex:test"), id, busy };
}

function profile(id: string, sessionId: string): TeammateProfile {
  return {
    id,
    kind: "specialist",
    name: id,
    role: "Worker",
    mascot: { shape: "circle", color: "#1a80fa" },
    scope: { projects: ["/repo"], paths: [] },
    chatModelSelection: { harness: "codex", model: "codex:test" },
    autonomy: "auto",
    pinnedSkills: [],
    pinned: false,
    sessionId,
    status: "idle",
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    instructions: "",
    memory: "",
    rules: [],
  };
}

function task(overrides: Partial<TeammateTask> = {}): TeammateTask {
  return {
    taskId: "t1",
    teammateId: "p1",
    targetProjectCwd: "/repo",
    title: "Task",
    state: "working",
    stoppedByUser: false,
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

describe("computeCrewDockBadge and syncDockBadge", () => {
  beforeEach(() => {
    resetDockBadgeForTests();
    invokeMock.mockClear();
  });

  it("adds waiting teammates without double-counting coordinator or worker approval sessions", () => {
    const coordinatorApproval = sessionWithApproval("s-p1");
    const workerApproval = sessionWithApproval("w-1");
    const unrelatedApproval = sessionWithApproval("other");
    const sessions = [coordinatorApproval, workerApproval, unrelatedApproval, plainSession("idle-1")];
    const tasks = [task({ state: "waiting", workerSessionId: "w-1" })];
    const delegations: TeammateDelegation[] = [];

    const breakdown = computeCrewDockBadge(sessions, {
      profiles: [profile("p1", "s-p1")],
      tasks,
      delegations,
    });
    expect(breakdown.waitingCount).toBe(1);
    expect(breakdown.baseCount).toBe(1);
    expect(breakdown.total).toBe(2);
  });

  it("increments for Start consent delegations and decrements when resolved", () => {
    const startDelegation = {
      delegationId: "d1",
      requestId: "r1",
      rootId: "d1",
      depth: 1,
      chain: ["lead"],
      fromTeammateId: "lead",
      fromSessionId: "s-lead",
      toTeammateId: "p1",
      toSessionId: "s-p1",
      messageId: "m1",
      brief: "Start work",
      sourceMessages: [],
      humanRooted: true,
      state: "awaiting-start",
      taskIds: [],
      startedAt: 1,
      createdAt: 1,
      updatedAt: 1,
    } as TeammateDelegation;

    const input = { profiles: [profile("p1", "s-p1")], tasks: [] as TeammateTask[] };
    const withStart = computeCrewDockBadge([], {
      ...input,
      delegations: [startDelegation],
    });
    expect(withStart.total).toBe(1);

    const resolved = computeCrewDockBadge([], {
      ...input,
      delegations: [{ ...startDelegation, state: "completed" }],
    });
    expect(resolved.total).toBe(0);

    syncDockBadge([], { ...input, delegations: [startDelegation] });
    syncDockBadge([], { ...input, delegations: [startDelegation] });
    syncDockBadge([], { ...input, delegations: [{ ...startDelegation, state: "completed" }] });
    expect(invokeMock).toHaveBeenCalledTimes(2);
    expect(invokeMock).toHaveBeenNthCalledWith(1, "set_dock_badge", { count: 1 });
    expect(invokeMock).toHaveBeenNthCalledWith(2, "set_dock_badge", { count: 0 });
  });
});
