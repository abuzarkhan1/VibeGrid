// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { newSession, type Session } from "../../sessions/model/session";
import {
  announceTeammateNotification,
  buildTeammateNotificationToken,
  lastVisibleTeammateReply,
  parseTeammateNotificationToken,
  planTeammateNotifications,
  routeTeammateNotificationClick,
} from "./teammateNotifications";
import { teammateCompletionNotice, turnStartedOpenWork } from "./unread.logic";
import type {
  TeammateDelegation,
  TeammateProfile,
  TeammateTask,
} from "./types";

vi.mock("../../notifications/model/notifications", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../notifications/model/notifications")>();
  return {
    ...actual,
    cachedNotificationPermission: () => "granted",
  };
});

function profile(overrides: Partial<TeammateProfile> = {}): TeammateProfile {
  return {
    id: "tm-1",
    kind: "specialist",
    name: "Backend",
    role: "API",
    mascot: { shape: "circle", color: "#1a80fa" },
    scope: { projects: ["/repo"], paths: [] },
    chatModelSelection: { harness: "codex", model: "codex:test" },
    autonomy: "auto",
    pinnedSkills: [],
    pinned: false,
    sessionId: "s-back",
    status: "idle",
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    instructions: "",
    memory: "",
    rules: [],
    ...overrides,
  };
}

function task(overrides: Partial<TeammateTask> = {}): TeammateTask {
  return {
    taskId: "task-1",
    teammateId: "tm-1",
    targetProjectCwd: "/repo",
    title: "Fix auth",
    state: "working",
    stoppedByUser: false,
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function delegation(overrides: Partial<TeammateDelegation> = {}): TeammateDelegation {
  return {
    delegationId: "d-1",
    requestId: "r-1",
    rootId: "d-1",
    depth: 1,
    chain: ["lead"],
    fromTeammateId: "tm-1",
    fromSessionId: "s-back",
    toTeammateId: "tm-2",
    toSessionId: "s-other",
    messageId: "m-1",
    brief: "Check UI",
    sourceMessages: [],
    humanRooted: true,
    state: "working",
    taskIds: [],
    startedAt: 10,
    createdAt: 10,
    updatedAt: 10,
    ...overrides,
  };
}

function chatSession(overrides: Partial<Session> = {}): Session {
  return {
    ...newSession("codex", "/repo", "codex:test"),
    id: "s-back",
    busy: false,
    ...overrides,
  };
}

function basePlannerInput(overrides: Record<string, unknown> = {}) {
  return {
    profiles: [profile()],
    delegations: [] as TeammateDelegation[],
    tasks: [] as TeammateTask[],
    sessions: [chatSession()],
    enabled: true,
    windowFocused: false,
    openTeammateId: null as string | null,
    previousStatuses: new Map(),
    previousBusy: new Map<string, boolean>(),
    notifiedReplyKeys: new Set<string>(),
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("vibegrid.notifications", "1");
});

describe("teammate notification routing tokens", () => {
  it("round-trips open and task targets and ignores plain session tokens", () => {
    expect(parseTeammateNotificationToken(buildTeammateNotificationToken({ teammateId: "tm-1" }))).toEqual({
      teammateId: "tm-1",
    });
    expect(
      parseTeammateNotificationToken(
        buildTeammateNotificationToken({ teammateId: "tm-1", taskId: "task/2:3" }),
      ),
    ).toEqual({ teammateId: "tm-1", taskId: "task23" });

    expect(parseTeammateNotificationToken("teammate-open:")).toBeNull();
    expect(parseTeammateNotificationToken("teammate-task:tm-1")).toBeNull();
    expect(parseTeammateNotificationToken("plain-session-id")).toBeNull();

    const open = vi.fn();
    expect(routeTeammateNotificationClick("teammate-task:tm-1:task-9", open)).toBe(true);
    expect(open).toHaveBeenCalledWith("tm-1", "task-9");
    open.mockClear();
    expect(routeTeammateNotificationClick("session-42", open)).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it("routes clicks to open teammate or worker TaskPane", () => {
    const open = vi.fn();
    routeTeammateNotificationClick("teammate-open:tm-7", open);
    routeTeammateNotificationClick("teammate-task:tm-7:task-3", open);
    expect(open).toHaveBeenNthCalledWith(1, "tm-7", null);
    expect(open).toHaveBeenNthCalledWith(2, "tm-7", "task-3");
  });
});

describe("planTeammateNotifications", () => {
  it("notifies on waiting transition with task pane target and skips focused open chat only when window focused", () => {
    const input = basePlannerInput({
      tasks: [task({ state: "waiting" })],
      previousStatuses: new Map([["tm-1", "working"]]),
    });
    const plan = planTeammateNotifications(input);
    expect(plan.notifications).toHaveLength(1);
    expect(plan.notifications[0]).toMatchObject({
      title: "Backend",
      body: "Waiting for you: Task: Fix auth",
      category: "agentInput",
      target: { teammateId: "tm-1", taskId: "task-1" },
    });
    expect(plan.notifications[0]!.token).toBe("teammate-task:tm-1:task-1");

    const focusedOpen = planTeammateNotifications(
      basePlannerInput({ ...input, windowFocused: true, openTeammateId: "tm-1" }),
    );
    expect(focusedOpen.notifications).toHaveLength(0);

    const backgroundOpen = planTeammateNotifications(
      basePlannerInput({ ...input, windowFocused: false, openTeammateId: "tm-1" }),
    );
    expect(backgroundOpen.notifications).toHaveLength(1);
  });

  it("notifies on Start consent waiting with Start body and respects disabled flag", () => {
    const plan = planTeammateNotifications(
      basePlannerInput({
        delegations: [delegation({ fromTeammateId: "tm-2", toTeammateId: "tm-1", toSessionId: "s-back", state: "awaiting-start" })],
        previousStatuses: new Map([["tm-1", "idle"]]),
      }),
    );
    expect(plan.notifications[0]?.body).toContain("Start:");
    const disabled = planTeammateNotifications(
      basePlannerInput({
        enabled: false,
        tasks: [task({ state: "waiting" })],
        previousStatuses: new Map([["tm-1", "idle"]]),
      }),
    );
    expect(disabled.notifications).toHaveLength(0);
  });

  it("announces a finished turn recap named after the teammate once, and stays quiet on open work or worker sessions", () => {
    const finishedSession = chatSession({
      busy: false,
      blocks: [
        { id: "u1", role: "user", text: "Fix bug", sentAt: 100 },
        { id: "a1", role: "assistant", text: "Fixed the bug in auth.ts", sentAt: 200 },
      ],
    });
    const base = basePlannerInput({
      sessions: [finishedSession],
      previousBusy: new Map([["s-back", true]]),
      previousStatuses: new Map([["tm-1", "working"]]),
    });
    const plan = planTeammateNotifications(base);
    expect(plan.notifications).toHaveLength(1);
    expect(plan.notifications[0]).toMatchObject({
      title: "Backend",
      body: "Backend has an update",
      category: "agentFinished",
    });

    const repeat = planTeammateNotifications({
      ...base,
      notifiedReplyKeys: plan.notifiedReplyKeys,
    });
    expect(repeat.notifications).toHaveLength(0);

    const withOpenWork = planTeammateNotifications(
      basePlannerInput({
        ...base,
        tasks: [task({ state: "working", workerSessionId: "w-1" })],
      }),
    );
    expect(withOpenWork.notifications).toHaveLength(0);

    const workerOnlySession = chatSession({ id: "w-1", busy: false, blocks: finishedSession.blocks });
    const workerPlan = planTeammateNotifications(
      basePlannerInput({
        sessions: [workerOnlySession],
        tasks: [task({ state: "completed", workerSessionId: "w-1" })],
        previousBusy: new Map([["w-1", true]]),
      }),
    );
    expect(workerPlan.notifications).toHaveLength(0);
    expect(teammateCompletionNotice({ profiles: [profile()], delegations: [], tasks: [task({ workerSessionId: "w-1" })] }, "w-1")).toEqual({ kind: "quiet" });
  });

  it("supports turnStartedOpenWork and lastVisibleTeammateReply helper contracts", () => {
    expect(turnStartedOpenWork({ delegations: [delegation()], tasks: [] }, "tm-1")).toBe(true);
    expect(turnStartedOpenWork({ delegations: [], tasks: [task({ state: "completed" })] }, "tm-1")).toBe(false);
    const s = chatSession({
      blocks: [
        { id: "a1", role: "assistant", text: "Visible reply", sentAt: 10 },
        { id: "a2", role: "assistant", text: "SILENT", sentAt: 20 },
      ],
    });
    expect(lastVisibleTeammateReply(s)?.id).toBe("a1");
  });
});

describe("announceTeammateNotification", () => {
  it("invokes show_notification with routing token and teammate name, and plays cue fallback on failure", async () => {
    const item = planTeammateNotifications(
      basePlannerInput({
        tasks: [task({ state: "waiting" })],
        previousStatuses: new Map([["tm-1", "idle"]]),
      }),
    ).notifications[0]!;
    const invokeShow = vi.fn(async () => undefined);
    const cue = vi.fn();
    expect(await announceTeammateNotification(item, { invokeShow, cue })).toBe(true);
    expect(invokeShow).toHaveBeenCalledWith("show_notification", expect.objectContaining({
      sessionId: "teammate-task:tm-1:task-1",
      title: "Backend",
      subtitle: "Crew",
    }));
    expect(cue).not.toHaveBeenCalled();

    const failing = vi.fn(async () => {
      throw new Error("not authorized");
    });
    expect(await announceTeammateNotification(item, { invokeShow: failing, cue })).toBe(false);
    expect(cue).toHaveBeenCalledWith("inputRequested", expect.objectContaining({ category: "agentInput" }));
  });
});
