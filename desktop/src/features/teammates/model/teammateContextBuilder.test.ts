// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { newSession, type Session } from "../../sessions/model/session";
import { buildTeammateContextSectionForTurn, buildWorkerContextSectionForTurn, isHumanRootedTeammateTurn } from "./teammateContextBuilder";
import { createInitialTeammatesState } from "./teammatesStore";
import { renderTeammateToolsGuide } from "./teammatePrompts";
import type { TeammateDelegation, TeammateProfile, TeammateTask } from "./types";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => []),
  isTauri: () => false,
}));

function mate(id: string, name: string, kind: "main" | "specialist" = "specialist"): TeammateProfile {
  return {
    id,
    kind,
    name,
    role: "Engineer",
    mascot: { shape: "circle", color: "#1a80fa" },
    scope: { projects: ["/repo"], paths: [] },
    chatModelSelection: { harness: "claude", model: "" },
    autonomy: "auto",
    pinnedSkills: [{ name: "commit-style", path: "/skills/commit-style/SKILL.md" }],
    pinned: true,
    sessionId: `s-${id}`,
    status: "idle",
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    instructions: "",
    memory: "",
    rules: [],
  };
}

function deleg(overrides: Partial<TeammateDelegation> = {}): TeammateDelegation {
  return {
    delegationId: "d-1",
    requestId: "req-d-1",
    rootId: "d-1",
    depth: 1,
    chain: ["lead"],
    fromTeammateId: "lead",
    fromSessionId: "s-lead",
    toTeammateId: "back",
    toSessionId: "s-back",
    messageId: "m-d-1",
    brief: "Ship the API",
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

function session(id: string, blocks: Session["blocks"] = []): Session {
  return { ...newSession("claude", "/repo"), id, blocks };
}

function task(overrides: Partial<TeammateTask> = {}): TeammateTask {
  return {
    taskId: "t-1",
    teammateId: "back",
    targetProjectCwd: "/repo",
    title: "Schema migration",
    state: "completed",
    stoppedByUser: false,
    sourceMessageId: "u-req",
    resultSummary: "Added users table",
    progress: { endedAt: Date.now(), selfStep: true },
    revision: 1,
    createdAt: 10,
    updatedAt: Date.now(),
    ...overrides,
  };
}

describe("teammateContextBuilder", () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockResolvedValue([]);
  });

  it("injects pinned skills, delegation chain scope, request text and remaining self-step budget", async () => {
    const lead = mate("lead", "Lead", "main");
    const back = mate("back", "Backend");
    const state = {
      ...createInitialTeammatesState(),
      loaded: true,
      profiles: [lead, back],
      delegations: [deleg()],
      tasks: [task()],
    };
    const sessions = [
      session("s-back", [
        { id: "u-req", role: "user", text: "Build the auth flow end to end" },
        { id: "a-1", role: "assistant", text: "Done" },
      ]),
    ];

    const target = await buildTeammateContextSectionForTurn({
      sessionId: "s-back",
      profile: back,
      promptText: "Crew delegation d-1 from Lead: Ship the API",
      workCwd: "/repo",
      cli: "vibegrid",
      state,
      sessions,
    });
    expect(target).toContain("Pinned skills (read the SKILL.md and follow it whenever it applies):");
    expect(target).toContain("- commit-style: /skills/commit-style/SKILL.md");
    expect(target).toContain("```crew-dashboard");
    expect(target).toContain("--foreground");
    expect(target).toContain("--card");
    expect(target).toContain("--accent");
    expect(target).toContain("--border");
    expect(target).toContain("--chart-1");
    expect(target).toContain("--chart-4");
    expect(target).toContain("window.crewReply(text)");
    expect(target).toContain("no external assets");
    expect(target).toContain("This turn is delegated work (depth 1 of 3): Lead → Backend.");
    expect(target).toContain('"Build the auth flow end to end"');
    expect(target).toContain("1 of 2 steps you may start on your own are left");
    expect(target).not.toContain("This turn has no new human authorization");

    const requester = await buildTeammateContextSectionForTurn({
      sessionId: "s-lead",
      profile: lead,
      promptText: "Crew delegation d-1 from Lead: Ship the API",
      workCwd: "/repo",
      cli: "vibegrid",
      state,
      sessions,
    });
    expect(requester).not.toContain("This turn is delegated work (depth");

    const completedDeleg = { ...state, delegations: [deleg({ state: "completed" })] };
    const afterSettle = await buildTeammateContextSectionForTurn({
      sessionId: "s-back",
      profile: back,
      promptText: "Crew delegation d-1 from Lead: Ship the API",
      workCwd: "/repo",
      cli: "vibegrid",
      state: completedDeleg,
      sessions,
    });
    expect(afterSettle).not.toContain("This turn is delegated work (depth");
  });

  it("treats report and habit turns as non-humanRooted and includes original request plus zero steps left after budget spent", async () => {
    const lead = mate("lead", "Lead", "main");
    const back = mate("back", "Backend");
    const tasks = [
      task({ taskId: "t-1", progress: { selfStep: true, endedAt: Date.now() } }),
      task({ taskId: "t-2", progress: { selfStep: true, endedAt: Date.now() } }),
    ];
    const state = {
      ...createInitialTeammatesState(),
      loaded: true,
      profiles: [lead, back],
      delegations: [],
      tasks,
    };
    const sessions = [
      session("s-back", [{ id: "u-req", role: "user", text: "Ship auth" }]),
    ];
    const text = await buildTeammateContextSectionForTurn({
      sessionId: "s-back",
      profile: back,
      promptText: "teammates:report:d-1\n\nNew finished work to report:",
      workCwd: "/repo",
      cli: "vibegrid",
      state,
      sessions,
    });
    expect(text).toContain("This turn has no new human authorization");
    expect(text).toContain("You have started the 2 steps you may start on your own for this request");
    expect(isHumanRootedTeammateTurn('<habit_run id="h-1">check</habit_run>')).toBe(false);
    expect(isHumanRootedTeammateTurn("Ship the feature")).toBe(true);
  });

  it("gives worker sessions the teammate's instructions, notes, skills and guardrails", async () => {
    const lead = { ...mate("lead", "Lead", "main"), memory: "User prefers small commits" };
    const back = {
      ...mate("back", "Backend"),
      instructions: "Always add a migration test.",
      memory: "The staging DB is read only",
      scope: { projects: ["/repo"], paths: ["server/**"] },
    };
    const section = await buildWorkerContextSectionForTurn({
      task: task(),
      profile: back,
      state: { ...createInitialTeammatesState(), profiles: [lead, back] },
      workCwd: "/trees/t-1",
    });
    expect(section).toContain("You are Backend");
    expect(section).toContain("Always add a migration test.");
    expect(section).toContain("The staging DB is read only");
    expect(section).toContain("User prefers small commits");
    expect(section).toContain("/skills/commit-style/SKILL.md");
    expect(section).toContain("server/**");
    expect(section).toContain("git push is DISABLED");
    expect(section).not.toContain("teammates.delegate");
  });

  it("shows guardrails to the Lead too", async () => {
    const lead = mate("lead", "Lead", "main");
    const section = await buildTeammateContextSectionForTurn({
      sessionId: "s-lead",
      profile: lead,
      promptText: "Hi",
      workCwd: "/repo",
      cli: "vibegrid app",
      state: { ...createInitialTeammatesState(), profiles: [lead] },
    });
    expect(section).toContain("git push is DISABLED");
  });

  it("lists broad app actions only when the turn has full app access", () => {
    const scoped = renderTeammateToolsGuide("vibegrid app", { teammatesCliAvailable: true });
    const full = renderTeammateToolsGuide("vibegrid app", {
      teammatesCliAvailable: true,
      fullAppAccess: true,
    });
    for (const action of ["sessions.start", "worktrees.create", "habits.add"]) {
      expect(scoped).not.toContain(action);
      expect(full).toContain(action);
    }
    expect(scoped).toContain("teammates.delegate");
  });
});
