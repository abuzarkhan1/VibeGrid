// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { newSession, type Session } from "../../sessions/model/session";
import {
  handleAgentApp,
  type AgentAppHost,
} from "../../agent-app/model/agentApp";
import {
  createTeammateDelegation,
  inspectTeammateWorkspaceGit,
  scanTeammateProject,
  upsertTeammateCard,
  upsertTeammateTask,
} from "./teammatesActions";
import { handleTeammateControlAction } from "./teammateControlActions";
import {
  createInitialTeammatesState,
  getTeammatesState,
  updateTeammatesState,
} from "./teammatesStore";
import { clearTurnAuthorityForTests } from "./turnAuthority";
import { renderTeammateContextSection, renderTeammateToolsGuide } from "./teammatePrompts";
import type {
  TeammateCard,
  TeammateDelegation,
  TeammateProfile,
  TeammateTask,
} from "./types";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: () => false,
}));
vi.mock("../../../integrations/harness/core/availability", () => ({
  isHarnessAvailable: () => true,
}));

function profile(id: string, sessionId: string, name: string, kind: "main" | "specialist" = "specialist"): TeammateProfile {
  return {
    id,
    kind,
    name,
    role: `${name} role`,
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

function task(id: string, overrides: Partial<TeammateTask> = {}): TeammateTask {
  return {
    taskId: id,
    teammateId: "back",
    targetProjectCwd: "/repo",
    workerSessionId: `w-${id}`,
    title: `Task ${id}`,
    branch: `crew/${id}`,
    state: "working",
    stoppedByUser: false,
    revision: 1,
    createdAt: 10,
    updatedAt: 10,
    ...overrides,
  };
}

function deleg(id: string, fromId: string, toId: string): TeammateDelegation {
  return {
    delegationId: id,
    requestId: `req-${id}`,
    rootId: id,
    depth: 1,
    chain: [fromId],
    fromTeammateId: fromId,
    fromSessionId: `s-${fromId}`,
    toTeammateId: toId,
    toSessionId: `s-${toId}`,
    messageId: `m-${id}`,
    brief: "Delegated brief",
    sourceMessages: [],
    humanRooted: true,
    state: "working",
    taskIds: [],
    createdAt: 20,
    updatedAt: 20,
  };
}

const lead = profile("lead", "s-lead", "Lead", "main");
const back = profile("back", "s-back", "Backend");
const backSource = { ...newSession("codex", "/repo", "codex:test"), id: "s-back" } as Session;
const leadSource = { ...newSession("codex", "/repo", "codex:test"), id: "s-lead" } as Session;

function hostFixture(overrides: Partial<AgentAppHost> = {}): AgentAppHost {
  return {
    start: vi.fn(async () => {}),
    sessions: vi.fn(async () => []),
    session: vi.fn(async () => null),
    send: vi.fn(async () => ({ alreadySubmitted: false })),
    draft: vi.fn(async () => ({ saved: true })),
    stop: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
    worktrees: vi.fn(async () => ({ current: "/repo", worktrees: [] })),
    createWorktree: vi.fn(async () => ({ path: "/wt" })),
    folders: vi.fn(async () => []),
    notes: vi.fn(async () => []),
    note: vi.fn(async () => null),
    saveNote: vi.fn(async () => ({ id: "n" }) as never),
    isMono: () => false,
    monoOf: () => undefined,
    agentFiles: vi.fn(async (id: string) => ({
      id,
      dir: `/monos/${id}`,
      soul: "",
      soulHash: "",
      memory: "",
      memoryHash: "h0",
      memoryPath: `/monos/${id}/MEMORY.md`,
      topics: [],
    })),
    readAgentFile: vi.fn(async () => ({ text: null, hash: "h0" })),
    writeAgentFile: vi.fn(async () => "h1"),
    ...overrides,
  } as unknown as AgentAppHost;
}

beforeEach(() => {
  clearTurnAuthorityForTests();
  updateTeammatesState(() => createInitialTeammatesState());
});

describe("handleTeammateControlAction", () => {
  it("rejects callers that are not an active Crew session", async () => {
    const ordinary = { ...newSession("codex", "/repo", "codex:test"), id: "plain" } as Session;
    await expect(
      handleTeammateControlAction(ordinary, "req1", "teammates.list", {}),
    ).rejects.toThrow(/active teammate chat turn/);
  });

  it("teammates.list returns roster fields and delegations filter by caller", async () => {
    const state = {
      ...createInitialTeammatesState(),
      profiles: [lead, back],
      delegations: [deleg("d1", "lead", "back"), deleg("d2", "qa-other", "other")],
    };
    updateTeammatesState(() => state);
    const list = (await handleTeammateControlAction(backSource, "req1", "teammates.list", {})) as {
      teammates: Array<Record<string, unknown>>;
      callerTeammateId: string;
    };
    expect(list.callerTeammateId).toBe("back");
    expect(list.teammates).toHaveLength(2);
    expect(list.teammates[1]).toMatchObject({ id: "back", name: "Backend", status: "idle", autonomy: "auto" });

    const dels = (await handleTeammateControlAction(backSource, "req2", "teammates.delegations", {})) as {
      delegations: Array<{ id: string; direction: string }>;
    };
    expect(dels.delegations.map((d) => [d.id, d.direction])).toEqual([["d1", "received"]]);
  });

  it("teammates.workspace reports git info and active worker counts", async () => {
    const state = {
      ...createInitialTeammatesState(),
      profiles: [lead, back],
      tasks: [
        task("t1", { state: "working" }),
        task("t2", { state: "queued" }),
        task("t3", { state: "completed" }),
        task("t4", { state: "working", targetProjectCwd: "/other" }),
      ],
    };
    updateTeammatesState(() => state);
    const workspaceGit = vi.fn(async () => ({
      path: "/repo",
      root: "/repo",
      isGitRepo: true,
      branch: "main",
      dirty: true,
      upstream: "origin/main",
      remote: "git@example.com:org/repo.git",
    }));
    const out = (await handleTeammateControlAction(
      backSource,
      "req3",
      "teammates.workspace",
      { projectId: "/repo" },
      undefined,
      { workspaceGit },
    )) as Record<string, unknown>;
    expect(out).toMatchObject({ root: "/repo", branch: "main", dirty: true, upstream: "origin/main", activeWorkers: 1, queuedTasks: 1 });
    expect(workspaceGit).toHaveBeenCalledWith("/repo");
  });

  it("teammates.delegate refuses non-humanRooted turns and routes by scope when mateId omitted", async () => {
    updateTeammatesState(() => ({ ...createInitialTeammatesState(), profiles: [lead, back] }));
    const createDelegation = vi.fn(async (input: Record<string, unknown>) =>
      deleg("d-new", input.fromTeammateId as string, (input.toTeammateId as string) || "back"),
    );
    await expect(
      handleTeammateControlAction(
        leadSource,
        "req-human-no",
        "teammates.delegate",
        { brief: "Build API" },
        undefined,
        {
          createDelegation: createDelegation as unknown as typeof createTeammateDelegation,
          authority: () => ({
            sessionId: "s-lead",
            turnId: "t-rep",
            prompt: "teammates:report: x",
            humanRooted: false,
            startedAt: 1,
            depth: 0,
            chain: [],
            isReportTurn: true,
          }),
        },
      ),
    ).rejects.toThrow(/Refused: delegation/);
    expect(createDelegation).not.toHaveBeenCalled();

    const ok = (await handleTeammateControlAction(
      leadSource,
      "req-route-1",
      "teammates.delegate",
      { brief: "Build API", projectId: "/repo" },
      undefined,
      {
        createDelegation: createDelegation as unknown as typeof createTeammateDelegation,
        authority: () => ({
          sessionId: "s-lead",
          turnId: "turn-human-9",
          prompt: "Build API",
          humanRooted: true,
          startedAt: 1,
          depth: 0,
          chain: [],
          isReportTurn: false,
          userMessageId: "msg-u-1",
        }),
      },
    )) as Record<string, unknown>;
    expect(createDelegation).toHaveBeenCalledTimes(1);
    const arg = (createDelegation.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(arg).toMatchObject({
      requestId: "req-route-1",
      fromTeammateId: "lead",
      fromTurnId: "turn-human-9",
      projectId: "/repo",
      brief: "Build API",
      humanRooted: true,
      sourceMessages: ["msg-u-1"],
    });
    expect(arg.toTeammateId).toBeUndefined();
    expect(ok).toMatchObject({ delegationId: "d-new", state: "working", submitted: true });

    await expect(
      handleTeammateControlAction(
        leadSource,
        "req-bad-mate",
        "teammates.delegate",
        { brief: "x", mateId: "missing" },
        undefined,
        { createDelegation: createDelegation as unknown as typeof createTeammateDelegation },
      ),
    ).rejects.toThrow(/No teammate with id missing/);
  });

  it("teammates.request_pr returns linked PR or posts ship-pr consent card and never pushes", async () => {
    const withPr = task("t-pr", { progress: { pr: { number: 12, url: "https://gh/pr/12", state: "open" } } });
    const noPr = task("t-branch");
    updateTeammatesState(() => ({ ...createInitialTeammatesState(), profiles: [lead, back], tasks: [withPr, noPr] }));
    const upsertCard = vi.fn(async (card: TeammateCard) => card);
    const upsertTask = vi.fn(async (t: TeammateTask) => t);

    const linked = (await handleTeammateControlAction(
      backSource,
      "r1",
      "teammates.request_pr",
      { taskId: "t-pr" },
      undefined,
      { upsertCard, upsertTask },
    )) as Record<string, unknown>;
    expect(linked).toMatchObject({ linked: true, pr: { number: 12 } });
    expect(upsertCard).not.toHaveBeenCalled();

    const proposed = (await handleTeammateControlAction(
      backSource,
      "r2",
      "teammates.request_pr",
      { workerSessionId: "w-t-branch" },
      undefined,
      { upsertCard, upsertTask },
    )) as Record<string, unknown>;
    expect(proposed).toMatchObject({ linked: false, branch: "crew/t-branch", cardId: "ship-pr-t-branch", status: "awaiting-user" });
    expect(upsertCard).toHaveBeenCalledTimes(1);
    const card = upsertCard.mock.calls[0]?.[0] as TeammateCard;
    expect(card.sessionId).toBe("s-back");
    expect(card.payload).toMatchObject({ taskId: "t-branch", branch: "crew/t-branch" });
    expect(upsertTask).toHaveBeenCalledTimes(1);

    await expect(
      handleTeammateControlAction(
        leadSource,
        "r3",
        "teammates.request_pr",
        {},
        undefined,
        { upsertCard },
      ),
    ).rejects.toThrow(/taskId or workerSessionId/);
  });

  it("teammates.propose posts proposal card without creating a profile and dedups pending names", async () => {
    updateTeammatesState(() => ({ ...createInitialTeammatesState(), profiles: [lead, back] }));
    const upsertCard = vi.fn(async (card: TeammateCard) => card);
    const res = (await handleTeammateControlAction(
      backSource,
      "req.prop/1",
      "teammates.propose",
      { name: "Security", role: "AppSec", instructions: "Audit dependencies" },
      undefined,
      { upsertCard },
    )) as Record<string, unknown>;
    expect(res).toMatchObject({ cardId: "mate-proposal-reqprop1", status: "awaiting-user" });
    const card = upsertCard.mock.calls[0]?.[0] as TeammateCard;
    expect(card.kind).toBe("mate-proposal");
    expect(card.sessionId).toBe("s-back");
    expect(card.teammateId).toBeUndefined();
    expect(card.payload).toMatchObject({ name: "Security", role: "AppSec", instructions: "Audit dependencies" });
    expect(getTeammatesState().profiles).toHaveLength(2);

    updateTeammatesState((s) => ({ ...s, cards: [card] }));
    const again = (await handleTeammateControlAction(
      backSource,
      "reqprop2",
      "teammates.propose",
      { name: "security" },
      undefined,
      { upsertCard },
    )) as Record<string, unknown>;
    expect(again).toMatchObject({ cardId: card.cardId, alreadyPosted: true });
    expect(upsertCard).toHaveBeenCalledTimes(1);
  });

  it("teammates.suggest and teammates.add_project use real scan results and consent cards", async () => {
    updateTeammatesState(() => ({ ...createInitialTeammatesState(), profiles: [lead, back] }));
    const scanResult = {
      path: "/folders/plain",
      projectId: "/folders/plain",
      projectName: "plain",
      isGitRepo: false,
      checkoutRoot: "/folders/plain",
      scan: {
        drafts: [{ name: "plain", role: "", mascot: { shape: "circle", color: "#1a80fa" }, scope: { projects: ["/folders/plain"], paths: [] } }],
        found: [],
        message: "plain looks like one project.",
      },
    };
    const scanProject = vi.fn(async () => scanResult as Awaited<ReturnType<typeof scanTeammateProject>>);
    const upsertCard = vi.fn(async (c: TeammateCard) => c);
    const rememberProjectPath = vi.fn();

    const s = (await handleTeammateControlAction(
      leadSource,
      "s1",
      "teammates.suggest",
      { projectId: "/folders/plain" },
      undefined,
      { scanProject, upsertCard },
    )) as Record<string, unknown>;
    expect(s).toMatchObject({ drafts: ["plain"], status: "awaiting-user" });
    expect((upsertCard.mock.calls[0]?.[0] as TeammateCard).kind).toBe("mate-suggestions");

    const nonGit = (await handleTeammateControlAction(
      leadSource,
      "a1",
      "teammates.add_project",
      { path: "/folders/plain" },
      undefined,
      { scanProject, upsertCard, rememberProjectPath },
    )) as Record<string, unknown>;
    expect(nonGit).toMatchObject({ added: false, isGitRepo: false, status: "awaiting-user" });
    expect((upsertCard.mock.calls[1]?.[0] as TeammateCard).kind).toBe("git-init");
    expect((upsertCard.mock.calls[1]?.[0] as TeammateCard).payload.path).toBe("/folders/plain");
    expect(rememberProjectPath).not.toHaveBeenCalled();

    scanProject.mockResolvedValueOnce({ ...scanResult, path: "/folders/gitpkg", projectId: "/folders/gitpkg", isGitRepo: true, checkoutRoot: "/folders/git" } as Awaited<ReturnType<typeof scanTeammateProject>>);
    const gitAdded = (await handleTeammateControlAction(
      leadSource,
      "a2",
      "teammates.add_project",
      { path: "/folders/gitpkg" },
      undefined,
      { scanProject, upsertCard, rememberProjectPath },
    )) as Record<string, unknown>;
    expect(gitAdded).toMatchObject({ added: true, isGitRepo: true, path: "/folders/git" });
    expect(rememberProjectPath).toHaveBeenCalledWith("/folders/git");
  });
});

describe("handleAgentApp Crew integration and memory", () => {
  it("dispatches teammates.* via handleAgentApp and enforces FIELDS allowlists", async () => {
    updateTeammatesState(() => ({ ...createInitialTeammatesState(), profiles: [lead, back] }));
    const host = hostFixture();
    const listed = (await handleAgentApp(backSource, "reqA", "teammates.list", {}, host)) as { teammates: unknown[] };
    expect(listed.teammates).toHaveLength(2);
    await expect(
      handleAgentApp(backSource, "reqB", "teammates.list", { extra: 1 }, host),
    ).rejects.toThrow(/Unknown teammates\.list fields: extra/);
  });

  it("memory.add and memory.read use the teammate's own file folder when session is not a Mono", async () => {
    updateTeammatesState(() => ({ ...createInitialTeammatesState(), profiles: [lead, back] }));
    const files: Record<string, string> = {};
    const host = hostFixture({
      agentFiles: vi.fn(async (id: string) => ({
        id,
        dir: `/monos/${id}`,
        soul: "",
        soulHash: "",
        memory: files[`${id}:MEMORY.md`] ?? "",
        memoryHash: "h0",
        memoryPath: `/monos/${id}/MEMORY.md`,
        topics: [],
      })),
      readAgentFile: vi.fn(async (id: string, path: string) => ({ text: files[`${id}:${path}`] ?? null, hash: "h0" })),
      writeAgentFile: vi.fn(async (id: string, path: string, text: string) => {
        files[`${id}:${path}`] = text;
        return "h1";
      }),
    });
    const added = (await handleAgentApp(backSource, "m1", "memory.add", { fact: "Use vitest for unit tests" }, host)) as { added?: boolean; file: string };
    expect(added.file).toBe("MEMORY.md");
    expect(host.writeAgentFile).toHaveBeenCalledWith("back", "MEMORY.md", expect.stringContaining("Use vitest for unit tests"), "h0");
    const read = (await handleAgentApp(backSource, "m2", "memory.read", {}, host)) as { memory?: string };
    expect(JSON.stringify(read)).toContain("Use vitest for unit tests");
    expect(getTeammatesState().profiles).toHaveLength(2);
  });

  it("blocks worker sessions from coordinator-only teammates.* actions and forwards paths/baseRef/scope fields", async () => {
    const workerTask = task("t-worker", { workerSessionId: "w-only" });
    updateTeammatesState(() => ({
      ...createInitialTeammatesState(),
      profiles: [lead, back],
      tasks: [workerTask],
    }));
    const workerSession = { ...newSession("codex", "/repo", "codex:test"), id: "w-only" } as Session;
    await expect(
      handleTeammateControlAction(workerSession, "req-w", "teammates.delegate", { brief: "nope" }),
    ).rejects.toThrow(/active teammate chat turn/);

    const createDelegation = vi.fn(async (input: Record<string, unknown>) =>
      deleg("d-paths", input.fromTeammateId as string, "back"),
    );
    await handleTeammateControlAction(
      leadSource,
      "req-paths",
      "teammates.delegate",
      { brief: "Update API", projectId: "/repo", paths: ["src/api/**"], baseRef: "feat/base" },
      undefined,
      {
        createDelegation: createDelegation as unknown as typeof createTeammateDelegation,
        authority: () => ({
          sessionId: "s-lead",
          turnId: "turn-p",
          prompt: "Update API",
          humanRooted: true,
          startedAt: 1,
          depth: 0,
          chain: [],
          isReportTurn: false,
        }),
      },
    );
    expect(createDelegation).toHaveBeenCalledWith(
      expect.objectContaining({
        paths: ["src/api/**"],
        brief: expect.stringContaining("Base ref: feat/base"),
      }),
    );

    const upsertCard = vi.fn(async (c: TeammateCard) => c);
    await handleTeammateControlAction(
      leadSource,
      "req-prop-scope",
      "teammates.propose",
      {
        name: "Security",
        role: "Audits",
        instructions: "Audit auth",
        projectIds: ["/repo"],
        paths: ["src/auth/**"],
        reason: "Auth needs dedicated review",
      },
      undefined,
      { upsertCard: upsertCard as unknown as typeof upsertTeammateCard },
    );
    expect(upsertCard).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "mate-proposal",
        payload: expect.objectContaining({
          reason: "Auth needs dedicated review",
          scope: { projects: ["/repo"], paths: ["src/auth/**"] },
        }),
      }),
    );
  });
});

describe("Crew CLI prompt contracts", () => {
  it("tools guide and context section emit executable --json commands for the 8 tools", () => {
    const cli = "'/Applications/VibeGrid' app";
    const guide = renderTeammateToolsGuide(cli, { teammatesCliAvailable: true });
    for (const action of ["teammates.list", "teammates.workspace", "teammates.delegate", "teammates.delegations", "teammates.request_pr", "teammates.propose", "teammates.suggest", "teammates.add_project"]) {
      expect(guide).toContain(`${cli} ${action} --json`);
    }
    const ctx = renderTeammateContextSection({
      mate: { id: "back", name: "Backend", role: "APIs", kind: "specialist", scope: { projects: ["/repo"], paths: [] }, scopeProjectNames: ["Repo"], pinnedSkills: [] },
      roster: [],
      delegation: { depth: 0, chainNames: [], humanRooted: true },
      controlWithoutAsking: true,
      cli,
      cliToolsAvailable: true,
    });
    expect(ctx).toContain("teammates.delegate --json");
    expect(ctx).toContain("teammates.workspace --json");
    expect(ctx).not.toContain("habits.add --json");
  });
});
