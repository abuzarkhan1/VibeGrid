import { describe, expect, it } from "vitest";
import { pathKey } from "../../../shared/lib/paths";
import type { ProjectGroup } from "../../projects/model/projectGroups";
import type { OrchestrationSummary } from "../../orchestration/model/orchestrationSummary";
import type { SessionGoal } from "../../sessions/model/sessionGoal";
import type { Session } from "../../sessions/model/session";
import type { Worktree } from "../../source-control/model/worktrees";
import { buildHubSummaries, type HubSummaryInput } from "./hubSummary";

function group(id: string): ProjectGroup {
  return { id, name: id.toUpperCase(), collapsed: false };
}

function session(
  id: string,
  cwd: string,
  overrides: Partial<Session> = {},
): Session {
  return {
    id,
    cwd,
    harness: "claude",
    model: "sonnet",
    modelSettings: {},
    runtimeMode: "supervised",
    title: id,
    blocks: [],
    ...overrides,
  };
}

function goal(
  sessionId: string,
  overrides: Partial<SessionGoal> = {},
): SessionGoal {
  return {
    sessionId,
    goal: `Goal for ${sessionId}`,
    startedAt: 1_000,
    pausedAt: null,
    updatedAt: 2_000,
    ...overrides,
  };
}

function worktree(path: string, overrides: Partial<Worktree> = {}): Worktree {
  return {
    path,
    branch: path.split("/").pop() ?? "main",
    head: "abc123",
    isMain: false,
    locked: false,
    prunable: false,
    missing: false,
    dirty: false,
    unpushed: 0,
    sessionIds: [],
    ...overrides,
  };
}

function orchestration(
  tasks: OrchestrationSummary["tasks"],
  overrides: Partial<OrchestrationSummary> = {},
): OrchestrationSummary {
  return { status: "active", live: true, tasks, ...overrides };
}

function task(sessionId: string): OrchestrationSummary["tasks"][number] {
  return {
    sessionId,
    title: sessionId,
    harness: "codex",
    model: "gpt-5",
    status: "running",
  };
}

describe("buildHubSummaries", () => {
  it("uses ordered groups and path-keyed local assignments as Hub membership", () => {
    const summaries = buildHubSummaries({
      groups: [group("beta"), group("alpha"), group("empty")],
      assignments: {
        [pathKey("/work/a")]: "alpha",
        [pathKey("/work/b")]: "beta",
        [pathKey("remote://host/work/remote")]: "beta",
        [pathKey("/work/unassigned")]: "missing",
      },
      projects: [
        "/work/b",
        "/work/a",
        "/work/b/",
        "remote://host/work/remote",
        "/work/unassigned",
      ],
      sessions: [
        session("a1", "/work/a/"),
        session("b1", "/work/b"),
        session("remote1", "remote://host/work/remote", { busy: true }),
        session("outside", "/work/unassigned", { busy: true }),
      ],
      orchestration: {
        outside: orchestration([task("a1")]),
      },
      now: 10_000,
    });

    expect(summaries.map((summary) => summary.id)).toEqual([
      "beta",
      "alpha",
      "empty",
    ]);
    expect(summaries[0].projects).toEqual([
      { path: "/work/b", name: "b", sessionCount: 1 },
    ]);
    expect(summaries[1].projects).toEqual([
      { path: "/work/a", name: "a", sessionCount: 1 },
    ]);
    expect(summaries[2].projects).toEqual([]);
    expect(
      summaries.flatMap((summary) => summary.sessions.map((row) => row.id)),
    ).toEqual(["b1", "a1"]);
    expect(summaries.flatMap((summary) => summary.orchestration)).toEqual([]);
  });

  it("aggregates sessions, goal states, worktree health, attention, workers, and activity", () => {
    const summary = buildHubSummaries({
      groups: [group("delivery")],
      assignments: {
        [pathKey("/work/a")]: "delivery",
        [pathKey("/work/b")]: "delivery",
      },
      projects: ["/work/a", "/work/b"],
      sessions: [
        session("s1", "/work/a", {
          busy: true,
          turnStateAt: 5_000,
          blocks: [
            { id: "u1", role: "user", text: "ship", startedAt: 1_000 },
            {
              id: "a1",
              role: "assistant",
              text: "Run tests",
              approval: { requestId: 7 },
              tool: { title: "Run tests" },
            },
          ],
        }),
        session("s2", "/work/b", {
          blocks: [
            { id: "u2", role: "user", text: "plan", startedAt: 2_000 },
            {
              id: "p1",
              role: "assistant",
              text: "Plan",
              plan: { status: "ready" },
            },
          ],
        }),
        session("s3", "/work/b", {
          turnState: "completed",
          turnStateAt: 4_000,
          blocks: [{ id: "u3", role: "user", text: "done", startedAt: 3_000 }],
        }),
        session("s4", "/work/a", {
          blocks: [
            { id: "u4", role: "user", text: "blocked", startedAt: 6_000 },
          ],
        }),
        session("worker", "/work/a", {
          busy: true,
          orchestrationLeadId: "s1",
          blocks: [{ id: "wu", role: "user", text: "work", startedAt: 15_000 }],
        }),
        session("outside", "/work/c", {
          busy: true,
          blocks: [
            { id: "ou", role: "user", text: "outside", startedAt: 20_000 },
          ],
        }),
      ],
      goals: {
        s1: goal("s1", { updatedAt: 9_000 }),
        s2: goal("s2", { pausedAt: 3_500, updatedAt: 8_000 }),
        s3: goal("s3", {
          pausedAt: 4_500,
          outcome: "achieved",
          updatedAt: 12_000,
        }),
        s4: goal("s4", { outcome: "blocked", updatedAt: 10_000 }),
        outside: goal("outside", { updatedAt: 30_000 }),
      },
      worktrees: {
        "/work/a": [
          worktree("/work/a", { isMain: true }),
          worktree("/work/a/dirty", { dirty: true, locked: true }),
        ],
        "/work/b": [
          worktree("/work/b/missing", { missing: true, prunable: true }),
          worktree("/work/b/unpushed", { unpushed: 2 }),
          worktree("/work/a", { isMain: true }),
        ],
      },
      orchestration: {
        s1: orchestration([task("worker")]),
      },
      unseenFinishedIds: new Set(["s3"]),
      now: 9_915_000,
    })[0];

    expect(summary.sessions.map((row) => row.id)).toEqual([
      "s4",
      "s1",
      "s3",
      "s2",
    ]);
    expect(summary.sessions.find((row) => row.id === "s1")).toMatchObject({
      title: "s1",
      projectPath: "/work/a",
      status: "working",
      updatedAt: 5_000,
    });
    expect(summary.activeSessionCount).toBe(1);
    expect(summary.goalCounts).toEqual({
      active: 1,
      paused: 1,
      achieved: 1,
      blocked: 1,
    });
    expect(summary.goals.map((row) => row.sessionId)).toEqual([
      "s3",
      "s4",
      "s1",
      "s2",
    ]);
    expect(summary.goals.find((row) => row.sessionId === "s3")?.state).toBe(
      "achieved",
    );
    expect(summary.worktrees).toEqual({
      available: true,
      total: 4,
      healthy: 1,
      dirty: 1,
      missing: 1,
      prunable: 1,
      locked: 1,
      unpushed: 1,
    });
    expect(summary.attention.map((item) => item.kind)).toEqual([
      "approval",
      "plan",
      "unread",
    ]);
    expect(summary.liveAgents.map((agent) => agent.id)).toEqual(["s1", "s3"]);
    expect(summary.orchestration).toHaveLength(1);
    expect(summary.orchestration[0]).toMatchObject({
      leadId: "s1",
      live: true,
    });
    expect(
      summary.orchestration[0].tasks.map((worker) => worker.sessionId),
    ).toEqual(["worker"]);
    expect(summary.orchestrationWorkerCount).toBe(1);
    expect(summary.agentCount).toBe(3);
    expect(summary.lastActivityAt).toBe(15_000);
    expect(summary.lastActivityLabel).toBe("2h 45m");
  });

  it("counts repeated orchestration session ids once across leads", () => {
    const summary = buildHubSummaries({
      groups: [group("hub")],
      assignments: { [pathKey("/work/a")]: "hub" },
      projects: ["/work/a"],
      sessions: [
        session("lead-a", "/work/a", { busy: true }),
        session("lead-b", "/work/a", { busy: true }),
        session("worker", "/work/a", {
          busy: true,
          orchestrationLeadId: "lead-a",
        }),
        session("worker", "/work/a", {
          busy: true,
          orchestrationLeadId: "lead-a",
        }),
      ],
      orchestration: {
        "lead-a": orchestration([task("worker"), task("worker")]),
        "lead-b": orchestration([task("worker")]),
      },
      now: 10_000,
    })[0];

    expect(summary.sessions.map((row) => row.id)).toEqual(["lead-a", "lead-b"]);
    expect(summary.liveAgents.map((agent) => agent.id)).toEqual([
      "lead-a",
      "lead-b",
    ]);
    expect(summary.orchestrationWorkerCount).toBe(1);
    expect(summary.agentCount).toBe(3);
  });

  it("keeps missing snapshots empty and omits remote-only project data", () => {
    const summaries = buildHubSummaries({
      groups: [group("local"), group("remote")],
      assignments: {
        [pathKey("/work/local")]: "local",
        [pathKey("remote://host/work/remote")]: "remote",
      },
      projects: ["/work/local", "remote://host/work/remote"],
      sessions: [
        session("local1", "/work/local"),
        session("remote1", "remote://host/work/remote", { busy: true }),
      ],
      now: 10_000,
    });

    expect(summaries[0]).toMatchObject({
      id: "local",
      activeSessionCount: 0,
      goalCounts: { active: 0, paused: 0, achieved: 0, blocked: 0 },
      worktrees: { available: false, total: 0 },
      liveAgents: [],
      orchestration: [],
      orchestrationWorkerCount: 0,
      agentCount: 0,
      attention: [],
      lastActivityAt: null,
      lastActivityLabel: "",
    });
    expect(summaries[1].projects).toEqual([]);
    expect(summaries[1].sessions).toEqual([]);
  });

  it("derives activity from finite session timestamps without mutating input", () => {
    const input: HubSummaryInput = {
      groups: [group("hub")],
      assignments: { [pathKey("/work/a")]: "hub" },
      projects: ["/work/a"],
      sessions: [
        session("s1", "/work/a", {
          turnStateAt: Number.NaN,
          blocks: [
            {
              id: "u1",
              role: "user",
              text: "one",
              startedAt: Number.POSITIVE_INFINITY,
            },
            { id: "u2", role: "user", text: "two", sentAt: 7_000 },
            { id: "u3", role: "user", text: "three", startedAt: 9_000 },
          ],
        }),
      ],
      now: 5_229_000,
    };
    const before = JSON.stringify(input);

    const first = buildHubSummaries(input);
    const second = buildHubSummaries(input);

    expect(first).toEqual(second);
    expect(first[0].sessions[0].updatedAt).toBe(9_000);
    expect(first[0].lastActivityAt).toBe(9_000);
    expect(first[0].lastActivityLabel).toBe("1h 27m");
    expect(JSON.stringify(input)).toBe(before);
  });
});
