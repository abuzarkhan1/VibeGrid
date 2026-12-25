// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { newSession, type Session } from "../../sessions/model/session";
import {
  createDelegationSettleRuntime,
  evaluateDelegation,
  pendingChildrenFor,
  pendingReportGroups,
} from "./delegationSettle";
import { DEFAULT_TEAMMATE_SETTINGS } from "./teammatesStore";
import type {
  TeammateDelegation,
  TeammateProfile,
  TeammateTask,
} from "./types";

const T0 = 1_000_000;

function profile(id: string, sessionId: string, name: string): TeammateProfile {
  return {
    id,
    kind: id === "main" ? "main" : "specialist",
    name,
    role: "Role",
    mascot: { shape: "circle", color: "#1a80fa" },
    scope: { projects: "all", paths: [] },
    chatModelSelection: { harness: "claude", model: "" },
    autonomy: "auto",
    pinnedSkills: [],
    pinned: true,
    sessionId,
    status: "idle",
    revision: 1,
    createdAt: T0,
    updatedAt: T0,
    instructions: "",
    memory: "",
    rules: [],
  };
}

function delegation(
  id: string,
  overrides: Partial<TeammateDelegation> = {},
): TeammateDelegation {
  return {
    delegationId: id,
    requestId: `req-${id}`,
    rootId: id,
    depth: 1,
    chain: ["main"],
    fromTeammateId: "main",
    fromSessionId: "s-main",
    toTeammateId: "backend",
    toSessionId: "s-back",
    messageId: `m-${id}`,
    brief: `Brief for ${id}`,
    sourceMessages: [],
    humanRooted: true,
    state: "working",
    taskIds: [],
    startedAt: T0,
    createdAt: T0,
    updatedAt: T0,
    ...overrides,
  };
}

function sessionWithReply(id: string, text: string, at: number): Session {
  return {
    ...newSession("claude", "/repo"),
    id,
    busy: false,
    turnState: "completed",
    blocks: [
      { id: `${id}-u`, role: "user", text: "delegation", sentAt: T0 },
      { id: `${id}-a`, role: "assistant", text, sentAt: at },
    ],
  };
}

describe("delegationSettle", () => {
  it("evaluates grace, pending children, linked tasks, approvals, and cancellation safety", () => {
    const d = delegation("d1", { taskIds: ["t1"] });
    const task: TeammateTask = {
      taskId: "t1",
      teammateId: "backend",
      targetProjectCwd: "/repo",
      title: "Worker",
      state: "working",
      stoppedByUser: false,
      revision: 1,
      createdAt: T0,
      updatedAt: T0,
    };
    const s = sessionWithReply("s-back", "Backend result", T0 + 5_000);

    expect(
      evaluateDelegation({
        delegation: { ...d, state: "awaiting-start" },
        delegations: [],
        tasks: [],
        targetSession: s,
        now: T0 + 200_000,
        graceMs: 60_000,
      }).kind,
    ).toBe("none");

    expect(
      evaluateDelegation({
        delegation: d,
        delegations: [d],
        tasks: [task],
        targetSession: s,
        now: T0 + 200_000,
        graceMs: 60_000,
      }).kind,
    ).toBe("none");

    const doneTask = { ...task, state: "completed", progress: { endedAt: T0 + 10_000 } };
    const settled = evaluateDelegation({
      delegation: d,
      delegations: [d],
      tasks: [doneTask],
      targetSession: s,
      now: T0 + 71_000,
      graceMs: 60_000,
    });
    expect(settled.kind).toBe("settle");
    if (settled.kind === "settle") {
      expect(settled.delegation.state).toBe("completed");
      expect(settled.delegation.settledAt).toBe(T0 + 71_000);
      expect(settled.delegation.resultSummary).toContain("Backend result");
    }

    const waiting = evaluateDelegation({
      delegation: d,
      delegations: [d],
      tasks: [],
      targetSession: {
        ...s,
        blocks: [
          ...s.blocks,
          { id: "ap1", role: "assistant", approval: { requestId: 7 }, text: "run" },
        ],
      },
      now: T0 + 71_000,
      graceMs: 60_000,
    });
    expect(waiting.kind).toBe("update");
    if (waiting.kind === "update") expect(waiting.delegation.state).toBe("waiting");

    const parent = delegation("p1", {
      rootId: "r",
      depth: 1,
      chain: ["main"],
      taskIds: [],
    });
    const child = delegation("c1", {
      rootId: "r",
      depth: 2,
      chain: ["main", "backend"],
      fromTeammateId: "backend",
      toTeammateId: "qa",
    });
    expect(pendingChildrenFor([parent, child], parent).map((c) => c.delegationId)).toEqual([
      "c1",
    ]);
    const childDoneUnreported = { ...child, state: "completed", settledAt: T0 + 1_000 };
    expect(
      pendingChildrenFor([parent, childDoneUnreported], parent).length,
    ).toBe(1);
    const childReported = { ...childDoneUnreported, reportedAt: T0 + 2_000 };
    expect(pendingChildrenFor([parent, childReported], parent)).toHaveLength(0);

    expect(
      pendingReportGroups(
        {
          delegations: [
            { ...childDoneUnreported, state: "cancelled" },
            { ...childDoneUnreported, reportedAt: T0 + 3_000 },
            { ...child, settledAt: undefined },
          ],
          tasks: [],
          profiles: [profile("qa", "s-qa", "QA")],
        },
        T0 + 10_000,
      ),
    ).toHaveLength(0);
  });

  it("settles a multi-hop Main -> Backend -> QA tree with one report wake per hop and no duplicates", async () => {
    let clock = T0 + 66_000;
    const profiles = [
      profile("main", "s-main", "Lead"),
      profile("backend", "s-back", "Backend"),
      profile("qa", "s-qa", "QA"),
    ];
    let delegations: TeammateDelegation[] = [
      delegation("d1", {
        rootId: "d1",
        depth: 1,
        chain: ["main"],
        fromTeammateId: "main",
        fromSessionId: "s-main",
        toTeammateId: "backend",
        toSessionId: "s-back",
      }),
      delegation("d2", {
        rootId: "d1",
        depth: 2,
        chain: ["main", "backend"],
        fromTeammateId: "backend",
        fromSessionId: "s-back",
        toTeammateId: "qa",
        toSessionId: "s-qa",
      }),
    ];
    const sessions = new Map<string, Session>([
      ["s-main", sessionWithReply("s-main", "Original user request", T0)],
      ["s-back", { ...newSession("claude", "/repo"), id: "s-back", busy: false, blocks: [] }],
      ["s-qa", sessionWithReply("s-qa", "QA verified: all 12 API checks pass.", T0 + 5_000)],
    ]);

    const onSettledCallbacks = new Map<string, () => void>();
    const submit = vi.fn(
      (
        sessionId: string,
        prompt: string,
        options?: { onSettled?: (o: { status: string }) => void },
      ) => {
        const callKey = `${sessionId}::${prompt.slice(0, 40)}`;
        onSettledCallbacks.set(callKey, () => options?.onSettled?.({ status: "completed" }));
        return true;
      },
    );

    const upsertDelegation = vi.fn(async (next: TeammateDelegation) => {
      delegations = delegations.map((d) => (d.delegationId === next.delegationId ? next : d));
      return next;
    });

    const getState = () => ({
      profiles,
      delegations,
      tasks: [],
      settings: DEFAULT_TEAMMATE_SETTINGS,
    });

    const rt = createDelegationSettleRuntime({
      getState: getState as never,
      getSession: (id) => sessions.get(id),
      submit: submit as never,
      upsertDelegation: upsertDelegation as never,
      now: () => clock,
      graceMs: 60_000,
    });

    await rt.sweep();
    expect(delegations.find((d) => d.delegationId === "d2")?.settledAt).toBeDefined();
    expect(delegations.find((d) => d.delegationId === "d1")?.settledAt).toBeUndefined();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0]![0]).toBe("s-back");
    expect(String(submit.mock.calls[0]![1])).toContain("teammates:report:d2");

    await rt.sweep();
    expect(submit).toHaveBeenCalledTimes(1);

    const cb1Key = [...onSettledCallbacks.keys()].find((k) => k.startsWith("s-back::"))!;
    onSettledCallbacks.get(cb1Key)!();
    await vi.waitFor(() =>
      expect(delegations.find((d) => d.delegationId === "d2")?.reportedAt).toBeDefined(),
    );

    clock += 20_000;
    await rt.sweep();
    expect(delegations.find((d) => d.delegationId === "d1")?.settledAt).toBeUndefined();

    clock += 41_000;
    await rt.sweep();
    expect(delegations.find((d) => d.delegationId === "d1")?.state).toBe("completed");
    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit.mock.calls[1]![0]).toBe("s-main");
    expect(String(submit.mock.calls[1]![1])).toContain("teammates:report:d1");
    expect(String(submit.mock.calls[1]![1])).toContain("12 API checks");

    const cb2Key = [...onSettledCallbacks.keys()].find((k) => k.startsWith("s-main::"))!;
    onSettledCallbacks.get(cb2Key)!();
    await vi.waitFor(() =>
      expect(delegations.find((d) => d.delegationId === "d1")?.reportedAt).toBeDefined(),
    );

    clock += 300_000;
    await rt.sweep();
    await rt.sweep();
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it("never settles awaiting-start rows, never reports cancelled rows, and respects report rejection retry and stop races", async () => {
    let clock = T0 + 500_000;
    const profiles = [profile("main", "s-main", "Lead"), profile("backend", "s-back", "Backend")];
    let delegations: TeammateDelegation[] = [
      delegation("ask1", { state: "awaiting-start", startedAt: undefined }),
      delegation("canc", { state: "cancelled", settledAt: T0 + 50_000, cancelledAt: T0 + 50_000 } as never),
    ];
    const submit = vi.fn(() => false);
    const upsertDelegation = vi.fn(async (next: TeammateDelegation) => {
      delegations = delegations.map((d) => (d.delegationId === next.delegationId ? next : d));
      return next;
    });
    const rt = createDelegationSettleRuntime({
      getState: (() => ({
        profiles,
        delegations,
        tasks: [],
        settings: DEFAULT_TEAMMATE_SETTINGS,
      })) as never,
      getSession: (id) => (id === "s-back" ? sessionWithReply(id, "Done", T0 + 1_000) : undefined),
      submit: submit as never,
      upsertDelegation: upsertDelegation as never,
      now: () => clock,
      graceMs: 60_000,
    });

    await rt.sweep();
    expect(delegations.find((d) => d.delegationId === "ask1")?.settledAt).toBeUndefined();
    expect(submit).not.toHaveBeenCalled();

    const raceSubmit = vi.fn(() => true);
    delegations = [delegation("cancel-race", { state: "cancelled", settledAt: clock, updatedAt: clock })];
    const raceRt = createDelegationSettleRuntime({
      getState: (() => ({
        profiles,
        delegations,
        tasks: [],
        settings: DEFAULT_TEAMMATE_SETTINGS,
      })) as never,
      getSession: (id) => (id === "s-back" ? sessionWithReply(id, "Done", T0 + 1_000) : undefined),
      submit: raceSubmit as never,
      upsertDelegation: upsertDelegation as never,
      now: () => clock,
      graceMs: 60_000,
    });
    await raceRt.sweep();
    expect(raceSubmit).not.toHaveBeenCalled();

    delegations = [delegation("retry1")];
    let attempts = 0;
    let lastOpts: { onSettled?: (o: { status: string }) => void } | undefined;
    const retrySubmit = vi.fn(
      (
        _sid: string,
        _prompt: string,
        opts?: { onSettled?: (o: { status: string }) => void },
      ) => {
        attempts += 1;
        lastOpts = opts;
        return attempts > 1;
      },
    );
    const controlledRt = createDelegationSettleRuntime({
      getState: (() => ({
        profiles,
        delegations,
        tasks: [],
        settings: DEFAULT_TEAMMATE_SETTINGS,
      })) as never,
      getSession: (id) => (id === "s-back" ? sessionWithReply(id, "Done", T0 + 1_000) : undefined),
      submit: retrySubmit as never,
      upsertDelegation: upsertDelegation as never,
      now: () => clock,
      graceMs: 60_000,
    });
    await controlledRt.sweep();
    expect(retrySubmit).toHaveBeenCalledTimes(1);
    expect(delegations.find((d) => d.delegationId === "retry1")?.reportedAt).toBeUndefined();
    expect(delegations.find((d) => d.delegationId === "retry1")?.reportMessageId).toBeUndefined();

    await controlledRt.sweep();
    expect(retrySubmit).toHaveBeenCalledTimes(2);
    lastOpts?.onSettled?.({ status: "completed" });
    await vi.waitFor(() =>
      expect(delegations.find((d) => d.delegationId === "retry1")?.reportedAt).toBeDefined(),
    );
    await controlledRt.sweep();
    expect(retrySubmit).toHaveBeenCalledTimes(2);
  });
});
