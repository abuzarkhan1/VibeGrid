// @vitest-environment happy-dom
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { newSession } from "../../sessions/model/session";
import {
  resetHarnessModelOverlays,
  setHarnessModels,
} from "../../sessions/model/models";
import {
  loadSessionFolders,
  saveSessionFolders,
} from "../../sessions/model/sessionFolders";
import type { Note } from "../../notes";
import type { Artifact } from "../../artifacts/artifacts";
import type { Worktree } from "../../source-control/model/worktrees";
import {
  applyTodoPatch,
  type Todo,
  type TodoPatch,
} from "../../todos/model/todo";
import type { TodoDraft } from "../../todos/model/todoStore";
import type { Automation, AutomationRun } from "../../automations/model/automations";
import type { AppBackgroundTask } from "./agentApp";
import { handleAgentApp, notePreview, canAccessAgentAppProject, type AgentAppHost } from "./agentApp";

vi.mock("../../../integrations/harness/core/availability", () => ({
  isHarnessAvailable: (id: string) => id === "codex",
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../../../integrations/harness", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../integrations/harness")>();
  return {
    ...actual,
    pickTextHarness: vi.fn(() => "codex"),
    canRunHarnessTextPrompt: vi.fn(() => true),
    runHarnessTextPrompt: vi.fn(),
  };
});

const note: Note = {
  id: "n1",
  slug: "plan",
  title: "Plan",
  body: "First paragraph.\n\nSecond paragraph.\n\nThird paragraph should stay out of list.",
  tags: ["work"],
  slugPending: false,
  createdAt: 1,
  updatedAt: 2,
};
const artifact: Artifact = {
  id: "artifact-1",
  kind: "document",
  title: note.title,
  body: note.body,
  createdAt: 1,
  updatedAt: 2,
};
const featureWorktree: Worktree = {
  path: "/tmp/project-worktrees/feature",
  branch: "feature",
  head: "abc123",
  isMain: false,
  locked: false,
  prunable: false,
  missing: false,
  dirty: false,
  unpushed: 0,
  sessionIds: [],
};

const storedValues = new Map<string, string>();
vi.stubGlobal("localStorage", {
  clear: () => storedValues.clear(),
  getItem: (key: string) => storedValues.get(key) ?? null,
  setItem: (key: string, value: string) => storedValues.set(key, value),
  removeItem: (key: string) => storedValues.delete(key),
});

beforeEach(() => {
  localStorage.clear();
  setHarnessModels("codex", [
    {
      id: "codex:test",
      harness: "codex",
      name: "Test model",
      settings: [
        {
          id: "effort",
          label: "Effort",
          kind: "select",
          value: "medium",
          options: [
            { value: "medium", label: "Medium" },
            { value: "high", label: "High" },
          ],
        },
      ],
    },
  ]);
});

afterEach(() => {
  resetHarnessModelOverlays();
});

function fixture() {
  const source = newSession("codex", "/tmp/project", "codex:test");
  source.id = "lead";
  const host: AgentAppHost = {
    start: vi.fn(async () => {}),
    sessions: vi.fn(async () => [
      {
        id: "other",
        title: "Other",
        harness: "codex",
        model: "codex:test",
        busy: false,
        hasDraft: false,
        archived: false,
      },
    ]),
    session: vi.fn(async (id) =>
      id === "other" ? { ...newSession("codex", source.cwd), id } : null,
    ),
    send: vi.fn(async () => ({ alreadySubmitted: false })),
    draft: vi.fn(async () => ({ alreadySaved: false, draft: true })),
    stop: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
    worktrees: vi.fn(async () => ({
      worktrees: [
        { ...featureWorktree },
        { ...featureWorktree, path: source.cwd, isMain: true, branch: "main" },
      ],
      defaultRoot: "/tmp/project-worktrees",
    })),
    createWorktree: vi.fn(async () => ({ ...featureWorktree })),
    notes: vi.fn(async () => [note]),
    note: vi.fn(async (id) => (id === note.id ? note : null)),
    saveNote: vi.fn(async (input) => ({ ...note, ...input })),
    isMono: () => false,
  };
  return { source, host };
}

describe("agent app commands", () => {
  it.each([undefined, true, false])(
    "uses the Mono's sidebar preference for both submitted and draft sessions: %s",
    async (showStartedSessionsInSidebar) => {
      const { source, host } = fixture();
      host.isMono = () => true;
      host.monoOf = () => ({
        id: "mono",
        projects: [source.cwd],
        showStartedSessionsInSidebar,
      });
      for (const draft of [false, true]) {
        await handleAgentApp(source, `launch-${draft}`, "sessions.start", {
          prompt: "Review the project",
          draft,
          notifyOnComplete: false,
        }, host);
        const launch = vi.mocked(host.start).mock.calls.at(-1)![0];
        expect(launch.sidebarHidden).toBe(
          showStartedSessionsInSidebar === true ? undefined : true,
        );
      }
    },
  );

  it("keeps sessions a regular /operator thread starts in the sidebar", async () => {
    const { source, host } = fixture();
    await handleAgentApp(source, "operator-launch", "sessions.start", {
      prompt: "Write an article",
      notifyOnComplete: false,
    }, host);
    const launch = vi.mocked(host.start).mock.calls.at(-1)![0];
    expect(launch.sidebarHidden).toBeUndefined();
  });

  it("records the calling session as provenance on agent launches", async () => {
    const { source, host } = fixture();
    await handleAgentApp(source, "nested-launch", "sessions.start", {
      prompt: "Review the project",
      notifyOnComplete: false,
    }, host);
    expect(host.start).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceSessionId: "lead",
        creationSource: "agent",
      }),
      // The legacy id convention stays alongside the explicit link.
      "app-lead-nested-launch",
    );
  });

  it("uses the owning Mono's preference when a habit starts a session", async () => {
    const { source, host } = fixture();
    host.isHabitRun = () => true;
    host.monoOf = () => ({
      id: "mono",
      projects: [source.cwd],
      showStartedSessionsInSidebar: false,
    });
    await handleAgentApp(source, "habit-launch", "sessions.start", {
      prompt: "Review the project",
      notifyOnComplete: false,
    }, host);
    expect(host.start).toHaveBeenCalledWith(
      expect.objectContaining({ sidebarHidden: true }),
      "app-lead-habit-launch",
    );
  });

  it("files a Mono's sessions into a folder named after it", async () => {
    const { source, host } = fixture();
    host.isMono = () => true;
    host.monoOf = () => ({
      id: "mono",
      projects: [source.cwd],
      showStartedSessionsInSidebar: true,
      folder: { name: "Captain Jack", color: "#5b8def" },
    });
    for (const request of ["first", "second"])
      await handleAgentApp(source, request, "sessions.start", {
        prompt: "Review the project",
        notifyOnComplete: false,
      }, host);
    expect(loadSessionFolders(source.cwd)).toEqual([
      expect.objectContaining({
        name: "Captain Jack",
        customColor: "#5b8def",
        sessionIds: ["app-lead-first", "app-lead-second"],
      }),
    ]);
  });

  it("leaves a hidden Mono session out of its folder", async () => {
    const { source, host } = fixture();
    host.isMono = () => true;
    host.monoOf = () => ({
      id: "mono",
      projects: [source.cwd],
      showStartedSessionsInSidebar: false,
      folder: { name: "Captain Jack", color: "#5b8def" },
    });
    await handleAgentApp(source, "hidden", "sessions.start", {
      prompt: "Review the project",
      notifyOnComplete: false,
    }, host);
    expect(loadSessionFolders(source.cwd)).toEqual([]);
  });

  describe.each([
    ["sessions.stop", "stopped"],
    ["sessions.archive", "archived"],
    ["sessions.delete", "deleted"],
  ] as const)("%s", (action, resultField) => {
    it("manages a running session in the caller's project", async () => {
      const { source, host } = fixture();
      vi.mocked(host.session).mockResolvedValue({
        ...newSession("codex", source.cwd),
        id: "other",
        busy: true,
      });
      expect(
        await handleAgentApp(
          source,
          "manage",
          action,
          { sessionId: "other" },
          host,
        ),
      ).toEqual({ sessionId: "other", [resultField]: true });
      if (action === "sessions.stop") {
        expect(host.stop).toHaveBeenCalledExactlyOnceWith("other");
        expect(host.remove).not.toHaveBeenCalled();
      } else {
        expect(host.remove).toHaveBeenCalledExactlyOnceWith(
          "other",
          action === "sessions.archive" ? "archive" : "delete",
        );
        expect(host.stop).not.toHaveBeenCalled();
      }
    });

    it("lets a Mono manage sessions in a selected assigned project", async () => {
      const { source, host } = fixture();
      source.cwd = "/home/user";
      host.isMono = (id) => id === source.id;
      host.monoOf = () => ({
        id: "mono",
        projects: ["/code/app", "/code/site"],
      });
      vi.mocked(host.session).mockResolvedValue({
        ...newSession("codex", "/code/site"),
        id: "other",
      });
      expect(
        await handleAgentApp(
          source,
          "manage",
          action,
          {
            sessionId: "other",
            project: "site",
          },
          host,
        ),
      ).toEqual({ sessionId: "other", [resultField]: true });
      expect(host.sessions).toHaveBeenCalledWith("/code/site");
      await expect(
        handleAgentApp(
          source,
          "outside",
          action,
          {
            sessionId: "other",
            project: "/code/unassigned",
          },
          host,
        ),
      ).rejects.toThrow("Not one of your projects");
      await expect(
        handleAgentApp(
          source,
          "wrong-project",
          action,
          {
            sessionId: "other",
            project: "/code/app",
          },
          host,
        ),
      ).rejects.toThrow("not found in this project");
      expect(
        vi.mocked(host.stop).mock.calls.length +
          vi.mocked(host.remove).mock.calls.length,
      ).toBe(1);
    });

    it("rejects the caller, missing sessions and sessions outside the selected project", async () => {
      const { source, host } = fixture();
      await expect(
        handleAgentApp(source, "self", action, { sessionId: source.id }, host),
      ).rejects.toThrow("calling session");
      await expect(
        handleAgentApp(
          source,
          "missing",
          action,
          { sessionId: "missing" },
          host,
        ),
      ).rejects.toThrow("not found in this project");
      vi.mocked(host.session).mockResolvedValue({
        ...newSession("codex", "/another-project"),
        id: "other",
      });
      await expect(
        handleAgentApp(source, "outside", action, { sessionId: "other" }, host),
      ).rejects.toThrow("not found in this project");
      expect(host.stop).not.toHaveBeenCalled();
      expect(host.remove).not.toHaveBeenCalled();
    });

    it("does not manage Mono chats, habit runs or orchestration workers", async () => {
      const { source, host } = fixture();
      host.isMono = () => true;
      await expect(
        handleAgentApp(source, "mono", action, { sessionId: "other" }, host),
      ).rejects.toThrow("Only regular project sessions");
      host.isMono = () => false;
      host.isHabitRun = () => true;
      await expect(
        handleAgentApp(source, "habit", action, { sessionId: "other" }, host),
      ).rejects.toThrow("Only regular project sessions");
      host.isHabitRun = () => false;
      vi.mocked(host.session).mockResolvedValue({
        ...newSession("codex", source.cwd),
        id: "other",
        orchestrationLeadId: "orchestrator",
      });
      await expect(
        handleAgentApp(source, "worker", action, { sessionId: "other" }, host),
      ).rejects.toThrow("Only regular project sessions");
      expect(host.stop).not.toHaveBeenCalled();
      expect(host.remove).not.toHaveBeenCalled();
    });

    it("rejects invalid request IDs and unsupported fields before making changes", async () => {
      const { source, host } = fixture();
      await expect(
        handleAgentApp(source, "bad/id", action, { sessionId: "other" }, host),
      ).rejects.toThrow("Invalid request ID");
      await expect(
        handleAgentApp(
          source,
          "extra",
          action,
          {
            sessionId: "other",
            deleteWorktree: true,
          },
          host,
        ),
      ).rejects.toThrow("Unknown");
      expect(host.stop).not.toHaveBeenCalled();
      expect(host.remove).not.toHaveBeenCalled();
    });

    it("reports lifecycle failures instead of claiming success", async () => {
      const { source, host } = fixture();
      vi.mocked(host.stop).mockRejectedValue(new Error("operation failed"));
      vi.mocked(host.remove).mockRejectedValue(new Error("operation failed"));
      await expect(
        handleAgentApp(source, "failed", action, { sessionId: "other" }, host),
      ).rejects.toThrow("operation failed");
    });
  });

  it("allows session inspection in a Mono's projects when its chat lives at home", () => {
    const { source } = fixture();
    source.cwd = "/home/user";
    const projects = ["/code/app", "/code/site"];
    expect(canAccessAgentAppProject(source, "/code/app/", projects)).toBe(true);
    expect(canAccessAgentAppProject(source, "/code/site", projects)).toBe(true);
    expect(canAccessAgentAppProject(source, source.cwd, projects)).toBe(false);
    expect(canAccessAgentAppProject(source, "/code/other", projects)).toBe(
      false,
    );
    expect(canAccessAgentAppProject(source, "/code/app", [])).toBe(false);
    expect(canAccessAgentAppProject(source, source.cwd)).toBe(true);
    expect(canAccessAgentAppProject(source, "/code/app")).toBe(false);
  });

  it.each([undefined, true])("reports completion of Mono launches with notifyOnComplete=%s", async (notifyOnComplete) => {
    const { source, host } = fixture();
    host.isMono = (id) => id === source.id;
    expect(
      await handleAgentApp(
        source,
        "monitored",
        "sessions.start",
        {
          prompt: "Review the API",
          ...(notifyOnComplete === undefined ? {} : { notifyOnComplete }),
        },
        host,
      ),
    ).toMatchObject({
      id: "app-lead-monitored",
      submitted: true,
      notifyOnComplete: true,
    });
    expect(host.start).toHaveBeenLastCalledWith(
      expect.objectContaining({ prompt: "Review the API" }),
      "app-lead-monitored",
      undefined,
      "lead",
    );
    const optedOut = await handleAgentApp(
      source,
      "ordinary",
      "sessions.start",
      { prompt: "Review", notifyOnComplete: false },
      host,
    );
    expect(optedOut).not.toHaveProperty("notifyOnComplete");
    expect(host.start).toHaveBeenLastCalledWith(
      expect.anything(),
      "app-lead-ordinary",
    );
  });

  it("does not monitor a Mono's unsent draft by default", async () => {
    const { source, host } = fixture();
    host.isMono = (id) => id === source.id;
    const result = await handleAgentApp(
      source,
      "draft",
      "sessions.start",
      { prompt: "Review the API", draft: true },
      host,
    );
    expect(result).toMatchObject({ submitted: false, draft: true });
    expect(result).not.toHaveProperty("notifyOnComplete");
    expect(host.start).toHaveBeenCalledWith(
      expect.objectContaining({ draft: true }),
      "app-lead-draft",
    );
  });

  it.each([false, true])("leaves non-Mono launches unmonitored when habitRun=%s", async (habitRun) => {
    const { source, host } = fixture();
    host.isHabitRun = () => habitRun;
    const result = await handleAgentApp(
      source,
      "ordinary",
      "sessions.start",
      { prompt: "Review the API" },
      host,
    );
    expect(result).not.toHaveProperty("notifyOnComplete");
    expect(host.start).toHaveBeenCalledWith(
      expect.anything(),
      "app-lead-ordinary",
    );
  });

  it("reports completion of a sent follow-up to its calling Mono", async () => {
    const { source, host } = fixture();
    host.isMono = (id) => id === source.id;
    expect(
      await handleAgentApp(
        source,
        "monitored-send",
        "sessions.send",
        {
          sessionId: "other",
          prompt: "Fix the findings",
          notifyOnComplete: true,
        },
        host,
      ),
    ).toMatchObject({ submitted: true, notifyOnComplete: true });
    expect(host.send).toHaveBeenCalledWith(
      "other",
      "Fix the findings",
      "app-lead-monitored-send",
      "lead",
    );
  });

  it.each([
    { reveal: undefined },
    { reveal: true },
    { reveal: true, notifyOnComplete: true },
    { reveal: true, draft: true },
    { reveal: true, placement: "right", besideSessionId: "other" },
  ])("keeps Mono-launched sessions in the background for %j", async (options) => {
    const { source, host } = fixture();
    host.isMono = (id) => id === source.id;
    await handleAgentApp(
      source,
      "background",
      "sessions.start",
      { prompt: "Review the API", ...options },
      host,
    );
    expect(vi.mocked(host.start).mock.calls[0][0]).toMatchObject({
      prompt: "Review the API",
      reveal: false,
    });
  });

  it("reports completion by default through split placement", async () => {
    const { source, host } = fixture();
    host.isMono = (id) => id === source.id;
    await handleAgentApp(
      source,
      "monitored-split",
      "sessions.start",
      {
        prompt: "Review",
        placement: "right",
      },
      host,
    );
    expect(host.start).toHaveBeenCalledWith(
      expect.anything(),
      "app-lead-monitored-split",
      {
        direction: "right",
        besideSessionId: "lead",
      },
      "lead",
    );
  });

  it.each(["sessions.start", "sessions.send"])(
    "validates completion notification options for %s before submission",
    async (action) => {
      const { source, host } = fixture();
      const input = {
        prompt: "Review",
        ...(action === "sessions.send" ? { sessionId: "other" } : {}),
      };
      await expect(
        handleAgentApp(
          source,
          "wrong-type",
          action,
          { ...input, notifyOnComplete: "yes" },
          host,
        ),
      ).rejects.toThrow("must be a boolean");
      await expect(
        handleAgentApp(
          source,
          "not-mono",
          action,
          { ...input, notifyOnComplete: true },
          host,
        ),
      ).rejects.toThrow("only available in a Vibe");
      expect(host.start).not.toHaveBeenCalled();
      expect(host.send).not.toHaveBeenCalled();
      await handleAgentApp(
        source,
        "disabled",
        action,
        { ...input, notifyOnComplete: false },
        host,
      );
    },
  );

  it("rejects completion reports for an unsent draft", async () => {
    const { source, host } = fixture();
    host.isMono = () => true;
    await expect(
      handleAgentApp(
        source,
        "draft-notify",
        "sessions.start",
        {
          prompt: "Review",
          draft: true,
          notifyOnComplete: true,
        },
        host,
      ),
    ).rejects.toThrow("unsent draft");
    expect(host.start).not.toHaveBeenCalled();
  });

  it("lets a Mono page its own chat without requiring a project", async () => {
    const { source, host } = fixture();
    host.isMono = (id) => id === source.id;
    host.readConversation = vi.fn(async () => ({ sessionId: source.id, title: "Mono", busy: false, hasDraft: false, turns: [], nextBefore: "older" }));
    const options = { before: "cursor", limit: 3, maxChars: 1200 };
    expect(await handleAgentApp(source, "own-chat", "sessions.read", { sessionId: source.id, ...options }, host)).toMatchObject({ nextBefore: "older" });
    expect(host.readConversation).toHaveBeenCalledWith(source, options);
    expect(host.sessions).not.toHaveBeenCalled();
  });

  it("reads a listed project session in bounded pages", async () => {
    const { source, host } = fixture();
    const result = await handleAgentApp(
      source,
      "read-1",
      "sessions.read",
      { sessionId: "other" },
      host,
    );
    expect(result).toMatchObject({ sessionId: "other", turns: [] });
    await expect(
      handleAgentApp(
        source,
        "read-2",
        "sessions.read",
        { sessionId: "missing" },
        host,
      ),
    ).rejects.toThrow("not found in this project");
  });

  it("sends a follow-up only to a listed idle session", async () => {
    const { source, host } = fixture();
    expect(
      await handleAgentApp(
        source,
        "send-1",
        "sessions.send",
        { sessionId: "other", prompt: "Continue the review" },
        host,
      ),
    ).toMatchObject({ sessionId: "other", submitted: true });
    expect(host.send).toHaveBeenCalledWith(
      "other",
      "Continue the review",
      "app-lead-send-1",
    );
    await expect(
      handleAgentApp(
        source,
        "send-2",
        "sessions.send",
        { sessionId: "lead", prompt: "loop" },
        host,
      ),
    ).rejects.toThrow("current conversation");
    await expect(
      handleAgentApp(
        source,
        "send-3",
        "sessions.send",
        { sessionId: "missing", prompt: "hello" },
        host,
      ),
    ).rejects.toThrow("not found in this project");
    expect(host.send).toHaveBeenCalledTimes(1);
  });

  it("saves an unsent draft in another listed project session", async () => {
    const { source, host } = fixture();
    expect(
      await handleAgentApp(
        source,
        "draft-1",
        "sessions.draft",
        { sessionId: "other", prompt: "Review this idea later" },
        host,
      ),
    ).toMatchObject({ sessionId: "other", saved: true, draft: true });
    expect(host.draft).toHaveBeenCalledWith(
      "other",
      "Review this idea later",
      "app-lead-draft-1",
    );
    await expect(
      handleAgentApp(
        source,
        "draft-2",
        "sessions.draft",
        { sessionId: "lead", prompt: "Not here" },
        host,
      ),
    ).rejects.toThrow("composer");
    await expect(
      handleAgentApp(
        source,
        "draft-3",
        "sessions.draft",
        { sessionId: "missing", prompt: "Not there" },
        host,
      ),
    ).rejects.toThrow("not found in this project");
    expect(host.draft).toHaveBeenCalledTimes(1);
  });

  it("does not let app-supplied prompts enable Operator in another session", async () => {
    const { source, host } = fixture();
    for (const action of [
      "sessions.send",
      "sessions.draft",
      "sessions.start",
    ]) {
      for (const prompt of [
        "/operator list notes",
        "/mono list notes",
        "  /VIBEGRID list notes",
      ]) {
        await expect(
          handleAgentApp(
            source,
            "blocked",
            action,
            action === "sessions.start"
              ? { prompt }
              : { sessionId: "other", prompt },
            host,
          ),
        ).rejects.toThrow("cannot enable /operator");
      }
    }
    expect(host.send).not.toHaveBeenCalled();
    expect(host.draft).not.toHaveBeenCalled();
    expect(host.start).not.toHaveBeenCalled();

    await handleAgentApp(
      source,
      "ordinary",
      "sessions.send",
      { sessionId: "other", prompt: "Explain the /operator command" },
      host,
    );
    expect(host.send).toHaveBeenCalledOnce();
  });

  it("starts a submitted tab with explicit model, effort, permissions and workspace", async () => {
    const { source, host } = fixture();
    const result = await handleAgentApp(
      source,
      "request-1",
      "sessions.start",
      {
        prompt: "Inspect the API",
        model: "codex:test",
        effort: "high",
        runtimeMode: "auto-accept-edits",
        workspaceMode: "worktree",
        reveal: true,
      },
      host,
    );
    expect(host.start).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: "Inspect the API",
        cwd: "/tmp/project",
        model: "codex:test",
        modelSettings: { effort: "high" },
        runtimeMode: "auto-accept-edits",
        workspaceMode: "worktree",
        reveal: true,
      }),
      "app-lead-request-1",
    );
    expect(result).toMatchObject({ id: "app-lead-request-1", submitted: true });
  });

  it("lists project worktrees and starts on a selected existing checkout", async () => {
    const { source, host } = fixture();
    source.worktreeCwd = "/tmp/project-worktrees/other";
    const listed = await handleAgentApp(
      source,
      "list",
      "worktrees.list",
      {},
      host,
    );
    expect((listed as { worktrees: Worktree[] }).worktrees[0]).toMatchObject({
      branch: "feature",
    });
    expect(host.worktrees).toHaveBeenCalledWith(source.cwd);

    await handleAgentApp(
      source,
      "feature",
      "sessions.start",
      {
        prompt: "Review feature",
        worktreeCwd: featureWorktree.path,
      },
      host,
    );
    expect(host.start).toHaveBeenCalledWith(
      expect.objectContaining({ worktreeCwd: featureWorktree.path }),
      "app-lead-feature",
    );
    await handleAgentApp(
      source,
      "main",
      "sessions.start",
      {
        prompt: "Review main",
        worktreeCwd: source.cwd,
      },
      host,
    );
    expect(host.start).toHaveBeenLastCalledWith(
      expect.objectContaining({ worktreeCwd: undefined }),
      "app-lead-main",
    );
  });

  it("rejects unavailable or conflicting worktree choices before launching", async () => {
    const { source, host } = fixture();
    for (const input of [
      { prompt: "A", worktreeCwd: "/tmp/other-repo" },
      {
        prompt: "A",
        workspaceMode: "worktree",
        worktreeCwd: featureWorktree.path,
      },
      { prompt: "A", worktreeBase: "main", worktreeCwd: featureWorktree.path },
    ]) {
      await expect(
        handleAgentApp(source, "invalid", "sessions.start", input, host),
      ).rejects.toThrow();
    }
    vi.mocked(host.worktrees).mockResolvedValueOnce({
      worktrees: [{ ...featureWorktree, missing: true }],
      defaultRoot: "/tmp/project-worktrees",
    });
    await expect(
      handleAgentApp(
        source,
        "missing",
        "sessions.start",
        { prompt: "A", worktreeCwd: featureWorktree.path },
        host,
      ),
    ).rejects.toThrow("unavailable in this project");
    expect(host.start).not.toHaveBeenCalled();
  });

  it.each([
    ["/tmp/project", "/tmp/project-worktrees/source"],
    ["/tmp/other", undefined],
  ])("inherits a worktree only when launching in the source project: %s", async (project, expectedWorktree) => {
    const { source, host } = fixture();
    source.worktreeCwd = "/tmp/project-worktrees/source";
    host.isMono = () => true;
    host.monoOf = () => ({ id: "mono", projects: [source.cwd, "/tmp/other"] });
    await handleAgentApp(source, "launch", "sessions.start", {
      prompt: "Review the project",
      project,
      notifyOnComplete: false,
    }, host);
    const launch = vi.mocked(host.start).mock.calls[0][0];
    expect(launch.cwd).toBe(project);
    expect(launch.worktreeCwd).toBe(expectedWorktree);
  });

  it("validates an explicit worktree in the Mono's selected project", async () => {
    const { source, host } = fixture();
    source.worktreeCwd = "/tmp/project-worktrees/source";
    host.isMono = () => true;
    host.monoOf = () => ({ id: "mono", projects: [source.cwd, "/tmp/other"] });
    const chosen = "/tmp/other-worktrees/feature";
    vi.mocked(host.worktrees).mockResolvedValue({
      worktrees: [{ ...featureWorktree, path: chosen }],
      defaultRoot: "/tmp/other-worktrees",
    });
    await handleAgentApp(source, "launch", "sessions.start", {
      prompt: "Review the feature",
      project: "/tmp/other",
      worktreeCwd: chosen,
      notifyOnComplete: false,
    }, host);
    expect(host.worktrees).toHaveBeenCalledWith("/tmp/other");
    expect(host.start).toHaveBeenCalledWith(
      expect.objectContaining({ cwd: "/tmp/other", worktreeCwd: chosen }),
      "app-lead-launch",
    );
  });

  it("creates a worktree on a named new or existing branch", async () => {
    const { source, host } = fixture();
    expect(
      await handleAgentApp(
        source,
        "new",
        "worktrees.create",
        {
          branch: "feature",
          base: "origin/main",
        },
        host,
      ),
    ).toMatchObject({ path: featureWorktree.path });
    expect(host.createWorktree).toHaveBeenCalledWith(
      source.cwd,
      "feature",
      "origin/main",
      false,
    );
    await handleAgentApp(
      source,
      "existing",
      "worktrees.create",
      {
        branch: "feature",
        existing: true,
      },
      host,
    );
    expect(host.createWorktree).toHaveBeenLastCalledWith(
      source.cwd,
      "feature",
      "HEAD",
      true,
    );
    await expect(
      handleAgentApp(
        source,
        "bad",
        "worktrees.create",
        {
          branch: "feature",
          base: "main",
          existing: true,
        },
        host,
      ),
    ).rejects.toThrow("base cannot be set");
    expect(host.createWorktree).toHaveBeenCalledTimes(2);
  });

  it("starts a pane beside the caller or another session in either direction", async () => {
    const { source, host } = fixture();
    await handleAgentApp(
      source,
      "right",
      "sessions.start",
      { prompt: "Inspect the API", placement: "right", draft: true },
      host,
    );
    expect(host.start).toHaveBeenLastCalledWith(
      expect.objectContaining({ draft: true }),
      "app-lead-right",
      { direction: "right", besideSessionId: "lead" },
    );
    await handleAgentApp(
      source,
      "down",
      "sessions.start",
      {
        prompt: "Review the UI",
        placement: "down",
        besideSessionId: "app-lead-right",
      },
      host,
    );
    expect(host.start).toHaveBeenLastCalledWith(
      expect.anything(),
      "app-lead-down",
      { direction: "down", besideSessionId: "app-lead-right" },
    );
  });

  it("rejects invalid pane placement before starting", async () => {
    const { source, host } = fixture();
    for (const input of [
      { prompt: "A", placement: "left" },
      { prompt: "A", besideSessionId: "other" },
      { prompt: "A", placement: "down", besideSessionId: 42 },
    ]) {
      await expect(
        handleAgentApp(source, "invalid", "sessions.start", input, host),
      ).rejects.toThrow();
    }
    expect(host.start).not.toHaveBeenCalled();
  });

  it("inherits the caller's permission mode unless start overrides it", async () => {
    const { source, host } = fixture();
    source.runtimeMode = "auto";
    await handleAgentApp(
      source,
      "inherited-mode",
      "sessions.start",
      { prompt: "Review this" },
      host,
    );
    expect(host.start).toHaveBeenLastCalledWith(
      expect.objectContaining({ runtimeMode: "auto" }),
      "app-lead-inherited-mode",
    );
    await handleAgentApp(
      source,
      "explicit-mode",
      "sessions.start",
      { prompt: "Review this", runtimeMode: "full-access" },
      host,
    );
    expect(host.start).toHaveBeenLastCalledWith(
      expect.objectContaining({ runtimeMode: "full-access" }),
      "app-lead-explicit-mode",
    );
  });

  it("starts with an unsent draft and can immediately move the new session into a folder", async () => {
    const { source, host } = fixture();
    const result = (await handleAgentApp(
      source,
      "draft-launch",
      "sessions.start",
      {
        prompt: "Test prompt",
        model: "codex:test",
        draft: true,
      },
      host,
    )) as { id: string; submitted: boolean; draft: boolean };
    expect(result).toMatchObject({
      id: "app-lead-draft-launch",
      submitted: false,
      draft: true,
    });
    expect(host.start).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: "Test prompt", draft: true }),
      result.id,
    );
    host.sessions = vi.fn(async () => [
      {
        id: result.id,
        title: "Test prompt",
        harness: "codex",
        model: "codex:test",
        busy: false,
        hasDraft: true,
      },
    ]);
    const moved = await handleAgentApp(
      source,
      "folder",
      "folders.move",
      { sessionId: result.id, newFolderName: "test" },
      host,
    );
    expect(moved).toMatchObject({ sessionId: result.id, folderName: "test" });
  });

  it("rejects invalid model settings before starting a session", async () => {
    const { source, host } = fixture();
    await expect(
      handleAgentApp(
        source,
        "bad",
        "sessions.start",
        {
          prompt: "Hello",
          effort: "ultra",
        },
        host,
      ),
    ).rejects.toThrow("Invalid model setting effort");
    expect(host.start).not.toHaveBeenCalled();
    await expect(
      handleAgentApp(
        source,
        "bad-draft",
        "sessions.start",
        { prompt: "Hello", draft: "true" },
        host,
      ),
    ).rejects.toThrow("draft must be a boolean");
    await expect(
      handleAgentApp(source, "unexpected", "toString", {}, host),
    ).rejects.toThrow("Unknown app action");
  });

  it("moves an existing project session into a sidebar folder", async () => {
    const { source, host } = fixture();
    saveSessionFolders(source.cwd, [
      {
        id: "folder-1",
        name: "Research",
        sessionIds: ["lead"],
        collapsed: false,
      },
    ]);
    expect(
      await handleAgentApp(
        source,
        "move",
        "folders.move",
        {
          sessionId: "other",
          folderId: "folder-1",
        },
        host,
      ),
    ).toMatchObject({ folderId: "folder-1", sessionId: "other" });
    expect(loadSessionFolders(source.cwd)[0]?.sessionIds).toEqual([
      "lead",
      "other",
    ]);
  });

  it("creates a folder during a move and rejects unknown sessions", async () => {
    const { source, host } = fixture();
    await expect(
      handleAgentApp(
        source,
        "bad-move",
        "folders.move",
        {
          sessionId: "missing",
          newFolderName: "Research",
        },
        host,
      ),
    ).rejects.toThrow("Session was not found");
    const moved = (await handleAgentApp(
      source,
      "new-folder",
      "folders.move",
      {
        sessionId: "other",
        newFolderName: "Research",
      },
      host,
    )) as { folderId: string; folderName: string };
    expect(moved.folderName).toBe("Research");
    expect(loadSessionFolders(source.cwd)[0]).toMatchObject({
      id: moved.folderId,
      sessionIds: ["other"],
    });
  });

  it("lists short note previews and reads one full note on request", async () => {
    const { source, host } = fixture();
    const listed = (await handleAgentApp(
      source,
      "list",
      "notes.list",
      {},
      host,
    )) as {
      notes: Array<{ preview: string; body?: string }>;
    };
    expect(listed.notes[0]?.preview).toBe(
      "First paragraph.\n\nSecond paragraph.",
    );
    expect(listed.notes[0]).not.toHaveProperty("body");
    expect(notePreview("A".repeat(500))).toHaveLength(400);
    expect(
      await handleAgentApp(source, "read", "notes.read", { id: "n1" }, host),
    ).toMatchObject({ body: note.body });
  });

  it("creates a note with source metadata and reuses the same request ID safely", async () => {
    const { source, host } = fixture();
    let created: Note | null = null;
    host.note = vi.fn(async (id) => (id === created?.id ? created : null));
    host.saveNote = vi.fn(async (input) => {
      created = { ...note, ...input };
      return created;
    });
    const input = { body: "# Work plan\n\nNext steps", tags: ["#Work"] };
    const saved = await handleAgentApp(
      source,
      "create-1",
      "notes.write",
      input,
      host,
    );
    expect(saved).toMatchObject({
      id: "app-lead-create-1",
      title: "Work plan",
      body: input.body,
      tags: ["work"],
      sourceSessionId: source.id,
      sourceCwd: source.cwd,
    });
    expect(
      await handleAgentApp(source, "create-1", "notes.write", input, host),
    ).toEqual(saved);
    expect(host.saveNote).toHaveBeenCalledTimes(1);
    await expect(
      handleAgentApp(
        source,
        "create-1",
        "notes.write",
        {
          body: "Different body",
        },
        host,
      ),
    ).rejects.toThrow("Request ID was already used");
  });

  it("saves artifacts separately, returns metadata, and attaches one reference on retries", async () => {
    const { source, host } = fixture();
    host.isMono = () => true;
    let created: Artifact | null = null;
    host.artifact = vi.fn(async (id) => (id === created?.id ? created : null));
    host.saveArtifact = vi.fn(async (input) => {
      created = { ...artifact, ...input };
      return created;
    });
    host.postArtifact = vi.fn();
    const input = {
      kind: "document",
      title: "PR review",
      body: "# PR review\n\nFull report",
      summary: "Merge queue and blockers",
    };
    const result = await handleAgentApp(
      source,
      "report-1",
      "artifacts.write",
      input,
      host,
    );
    expect(result).toEqual({
      id: "artifact-lead-report-1",
      kind: "document",
      title: input.title,
      summary: input.summary,
      saved: true,
      attached: true,
    });
    expect(result).not.toHaveProperty("body");
    expect(host.saveNote).not.toHaveBeenCalled();
    expect(host.saveArtifact).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceSessionId: source.id,
        body: input.body,
        kind: "document",
      }),
    );
    expect(
      await handleAgentApp(source, "report-1", "artifacts.write", input, host),
    ).toEqual(result);
    expect(host.saveArtifact).toHaveBeenCalledTimes(1);
    await expect(
      handleAgentApp(
        source,
        "report-1",
        "artifacts.write",
        { ...input, body: "Different" },
        host,
      ),
    ).rejects.toThrow("Request ID was already used");
    expect(host.postArtifact).toHaveBeenCalledWith(source.id, {
      id: "artifact-lead-report-1",
      kind: "document",
      title: input.title,
      summary: input.summary,
    });
  });

  it("revises a document without changing omitted fields and refuses note IDs", async () => {
    const { source, host } = fixture();
    host.isMono = () => true;
    host.artifact = vi.fn(async (id) =>
      id === "artifact-1" ? { ...artifact, id } : null,
    );
    host.saveArtifact = vi.fn(async (input) => ({ ...artifact, ...input }));
    host.postArtifact = vi.fn();
    await handleAgentApp(
      source,
      "edit",
      "artifacts.write",
      { id: "artifact-1", body: "Revised" },
      host,
    );
    expect(host.saveArtifact).toHaveBeenCalledWith({
      id: "artifact-1",
      title: note.title,
      body: "Revised",
      kind: "document",
    });
    await expect(
      handleAgentApp(
        source,
        "bad",
        "artifacts.write",
        { id: note.id, body: "Oops" },
        host,
      ),
    ).rejects.toThrow("Artifact was not found");
    expect(host.saveNote).not.toHaveBeenCalled();
  });

  it("allows habit artifacts and recovers an attachment failure without saving twice", async () => {
    const { source, host } = fixture();
    host.isHabitRun = () => true;
    let created: Artifact | null = null;
    host.artifact = vi.fn(async () => created);
    host.saveArtifact = vi.fn(async (input) => {
      created = { ...artifact, ...input };
      return created;
    });
    host.postArtifact = vi
      .fn()
      .mockRejectedValueOnce(new Error("Attachment failed"))
      .mockResolvedValue(undefined);
    const input = { body: "# Habit report\n\nDetails" };
    await expect(
      handleAgentApp(source, "report", "artifacts.write", input, host),
    ).rejects.toThrow("Attachment failed");
    await expect(
      handleAgentApp(source, "report", "artifacts.write", input, host),
    ).resolves.toMatchObject({ attached: true });
    expect(host.saveArtifact).toHaveBeenCalledTimes(1);
  });

  it("restricts artifact actions to Monos and lists only document metadata", async () => {
    const { source, host } = fixture();
    await expect(
      handleAgentApp(
        source,
        "report",
        "artifacts.write",
        { body: "Report" },
        host,
      ),
    ).rejects.toThrow("Only a Vibe");
    host.isMono = () => true;
    host.artifact = vi.fn(async () => artifact);
    host.artifacts = vi.fn(async () => [{ ...artifact, id: "artifact-1" }]);
    const result = await handleAgentApp(
      source,
      "list",
      "artifacts.list",
      {},
      host,
    );
    expect(result).toEqual({
      total: 1,
      offset: 0,
      artifacts: [
        {
          id: "artifact-1",
          kind: "document",
          title: artifact.title,
          updatedAt: 2,
        },
      ],
    });
    expect(host.notes).not.toHaveBeenCalled();
    await expect(
      handleAgentApp(
        source,
        "list-bad",
        "artifacts.list",
        { limit: 101 },
        host,
      ),
    ).rejects.toThrow("limit");
    await expect(
      handleAgentApp(
        source,
        "read",
        "artifacts.read",
        { id: "artifact-1" },
        host,
      ),
    ).resolves.toMatchObject({ body: note.body });
  });

  it("saves an html visual with its kind and posts it to the reply", async () => {
    const { source, host } = fixture();
    host.isMono = () => true;
    host.artifact = vi.fn(async () => null);
    host.saveArtifact = vi.fn(async (artifact) => ({
      ...artifact,
      createdAt: 1,
      updatedAt: 1,
    }));
    host.postArtifact = vi.fn();
    await expect(
      handleAgentApp(
        source,
        "visual",
        "artifacts.write",
        { kind: "html", title: "Build times", body: "<div>chart</div>" },
        host,
      ),
    ).resolves.toMatchObject({ kind: "html", title: "Build times" });
    expect(host.saveArtifact).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "html", body: "<div>chart</div>" }),
    );
    expect(host.postArtifact).toHaveBeenCalledWith(
      source.id,
      expect.objectContaining({ kind: "html" }),
    );
  });

  it("rejects unsupported artifact kinds before saving or posting a card", async () => {
    const { source, host } = fixture();
    host.isMono = () => true;
    host.artifact = vi.fn(async () => null);
    host.artifacts = vi.fn(async () => []);
    host.saveArtifact = vi.fn();
    host.postArtifact = vi.fn();
    for (const kind of ["code", "preview", "note", null]) {
      await expect(
        handleAgentApp(
          source,
          "bad",
          "artifacts.write",
          {
            kind,
            body: "Content",
          },
          host,
        ),
      ).rejects.toThrow("Unsupported artifact kind");
    }
    await expect(
      handleAgentApp(
        source,
        "bad",
        "artifacts.list",
        {
          kind: "code",
        },
        host,
      ),
    ).rejects.toThrow("Unsupported artifact kind");
    expect(host.saveArtifact).not.toHaveBeenCalled();
    expect(host.postArtifact).not.toHaveBeenCalled();
  });

  it("edits only supplied note fields and refuses missing or malformed notes", async () => {
    const { source, host } = fixture();
    const changed = await handleAgentApp(
      source,
      "edit-1",
      "notes.write",
      {
        id: "n1",
        body: "Updated body",
      },
      host,
    );
    expect(changed).toMatchObject({
      id: "n1",
      title: note.title,
      body: "Updated body",
      tags: note.tags,
    });
    expect(host.saveNote).toHaveBeenCalledWith({
      id: "n1",
      title: note.title,
      body: "Updated body",
      tags: note.tags,
    });
    await expect(
      handleAgentApp(
        source,
        "edit-2",
        "notes.write",
        {
          id: "missing",
          body: "x",
        },
        host,
      ),
    ).rejects.toThrow("Note was not found");
    await expect(
      handleAgentApp(
        source,
        "edit-3",
        "notes.write",
        {
          id: "n1",
        },
        host,
      ),
    ).rejects.toThrow("Supply title, body or tags");
    await expect(
      handleAgentApp(
        source,
        "edit-4",
        "notes.write",
        {
          id: "n1",
          tags: "work",
        },
        host,
      ),
    ).rejects.toThrow("tags must be an array");
    await expect(
      handleAgentApp(
        source,
        "create-2",
        "notes.write",
        {
          title: "Empty",
        },
        host,
      ),
    ).rejects.toThrow("body is required");
  });
});

const currentGoal = {
  sessionId: "lead",
  goal: "Ship the verified contract",
  outcome: null,
  startedAt: 1,
  pausedAt: null,
  updatedAt: 2,
};

describe("agent app goal actions", () => {
  it("reads only the calling session's current goal", async () => {
    const { source, host } = fixture();
    host.readGoal = vi.fn(async () => currentGoal);

    await expect(handleAgentApp(source, "goal-read", "goals.read", {}, host))
      .resolves.toEqual(currentGoal);
    expect(host.readGoal).toHaveBeenCalledWith("lead");
  });

  it.each(["achieved", "blocked"] as const)(
    "signals %s only for the calling session with a retry key",
    async (outcome) => {
      const { source, host } = fixture();
      const updated = { ...currentGoal, outcome, updatedAt: 3 };
      host.signalGoal = vi.fn(async () => updated);

      await expect(
        handleAgentApp(source, "goal-signal", "goals.signal", { outcome }, host),
      ).resolves.toEqual(updated);
      expect(host.signalGoal).toHaveBeenCalledWith(
        "lead",
        outcome,
        "app-lead-goal-signal",
      );
    },
  );

  it("returns null when there is no current or updated goal", async () => {
    const { source, host } = fixture();
    host.readGoal = vi.fn(async () => null);
    host.signalGoal = vi.fn(async () => null);

    await expect(handleAgentApp(source, "none-read", "goals.read", {}, host))
      .resolves.toBeNull();
    await expect(
      handleAgentApp(source, "none-signal", "goals.signal", { outcome: "blocked" }, host),
    ).resolves.toBeNull();
  });

  it("rejects attempts to target another session or choose a project", async () => {
    const { source, host } = fixture();
    for (const [action, input] of [
      ["goals.read", { sessionId: "other" }],
      ["goals.read", { project: "/tmp/project" }],
      ["goals.signal", { outcome: "achieved", sessionId: "other" }],
    ] as const) {
      await expect(handleAgentApp(source, "target", action, input, host))
        .rejects.toThrow("Unknown goals.");
    }
  });

  it.each([undefined, null, "complete", " achieved ", true])(
    "rejects an invalid outcome: %s",
    async (outcome) => {
      const { source, host } = fixture();
      host.signalGoal = vi.fn();
      await expect(
        handleAgentApp(source, "bad-outcome", "goals.signal", { outcome }, host),
      ).rejects.toThrow("achieved or blocked");
      expect(host.signalGoal).not.toHaveBeenCalled();
    },
  );

  it.each(["", "bad/id", "x".repeat(129)])(
    "rejects an invalid goal request id: %s",
    async (requestId) => {
      const { source, host } = fixture();
      host.signalGoal = vi.fn();
      await expect(
        handleAgentApp(source, requestId, "goals.signal", { outcome: "achieved" }, host),
      ).rejects.toThrow("request ID");
      expect(host.signalGoal).not.toHaveBeenCalled();
    },
  );

  it("triggers goal verification and maps a verified result to achieved", async () => {
    const core = await import("@tauri-apps/api/core");
    const invoke = vi.mocked(core.invoke);
    invoke.mockReset();
    const harness = await import("../../../integrations/harness");
    vi.mocked(harness.pickTextHarness).mockReturnValue("codex");
    vi.mocked(harness.canRunHarnessTextPrompt).mockReturnValue(true);
    vi.mocked(harness.runHarnessTextPrompt).mockResolvedValueOnce(
      '{"verified":true,"reason":"Tests pass","evidence":["npm test"]}',
    );
    const store = await import("../../sessions/model/sessionGoalStore");
    const { source, host } = fixture();
    source.id = "verify-lead";
    const initial = {
      ...currentGoal,
      sessionId: "verify-lead",
      outcome: "active",
    };
    const achieved = {
      ...initial,
      outcome: "achieved",
      verificationStatus: "verified",
      verificationNote: "Tests pass",
      verificationEvidence: ["npm test"],
      verifiedAt: 5,
    };
    invoke.mockImplementation(async (command, args) => {
      if (command === "session_goal_get") return initial;
      if (command === "git_diff_files") throw new Error("not a git repo");
      if (command === "session_goal_signal") {
        expect(args).toEqual({
          sessionId: "verify-lead",
          outcome: "achieved",
          expectedGoal: "Ship the verified contract",
          expectedStartedAt: 1,
          verification: {
            status: "verified",
            note: "Tests pass",
            evidence: ["npm test"],
          },
        });
        return achieved;
      }
      throw new Error(`Unexpected command: ${command}`);
    });
    host.signalGoal = (sessionId, outcome) =>
      store.signalSessionGoal(sessionId, outcome, {
        cwd: source.cwd,
        harness: source.harness,
      });

    const result = await handleAgentApp(
      source,
      "goal-verify",
      "goals.signal",
      { outcome: "achieved" },
      host,
    );

    expect(harness.runHarnessTextPrompt).toHaveBeenCalledWith(
      expect.objectContaining({
        harness: "codex",
        prompt: expect.stringContaining("Ship the verified contract"),
      }),
    );
    expect(result).toMatchObject({
      outcome: "achieved",
      verificationStatus: "verified",
      verificationNote: "Tests pass",
    });
  });

  it("keeps the goal active when verification rejects the completion claim", async () => {
    const core = await import("@tauri-apps/api/core");
    const invoke = vi.mocked(core.invoke);
    invoke.mockReset();
    const harness = await import("../../../integrations/harness");
    vi.mocked(harness.pickTextHarness).mockReturnValue("codex");
    vi.mocked(harness.canRunHarnessTextPrompt).mockReturnValue(true);
    vi.mocked(harness.runHarnessTextPrompt).mockResolvedValueOnce(
      '{"verified":false,"reason":"Tests are still failing"}',
    );
    const store = await import("../../sessions/model/sessionGoalStore");
    const { source, host } = fixture();
    source.id = "reject-lead";
    const initial = {
      ...currentGoal,
      sessionId: "reject-lead",
      outcome: "active",
    };
    const rejected = {
      ...initial,
      verificationStatus: "rejected",
      verificationNote: "Tests are still failing",
      verificationEvidence: [],
      verifiedAt: null,
    };
    invoke.mockImplementation(async (command, args) => {
      if (command === "session_goal_get") return initial;
      if (command === "git_diff_files") throw new Error("not a git repo");
      if (command === "session_goal_signal") {
        expect(args).toEqual({
          sessionId: "reject-lead",
          outcome: "achieved",
          expectedGoal: "Ship the verified contract",
          expectedStartedAt: 1,
          verification: {
            status: "rejected",
            note: "Tests are still failing",
            evidence: [],
          },
        });
        return rejected;
      }
      throw new Error(`Unexpected command: ${command}`);
    });
    host.signalGoal = (sessionId, outcome) =>
      store.signalSessionGoal(sessionId, outcome, {
        cwd: source.cwd,
        harness: source.harness,
      });

    const result = await handleAgentApp(
      source,
      "goal-reject",
      "goals.signal",
      { outcome: "achieved" },
      host,
    );

    expect(harness.runHarnessTextPrompt).toHaveBeenCalled();
    expect(result).toMatchObject({
      outcome: "active",
      verificationStatus: "rejected",
      verificationNote: "Tests are still failing",
    });
  });

  it("fails clearly when goal capabilities are unavailable", async () => {
    const { source, host } = fixture();
    await expect(handleAgentApp(source, "read", "goals.read", {}, host))
      .rejects.toThrow("Goals are unavailable");
    await expect(
      handleAgentApp(source, "signal", "goals.signal", { outcome: "achieved" }, host),
    ).rejects.toThrow("Goal signals are unavailable");
  });
});

function todoRow(overrides: Partial<Todo> = {}): Todo {
  return {
    id: "todo-1",
    title: "Existing task",
    notes: "Keep the details",
    priority: "medium",
    projectId: "/tmp/project",
    dueDate: "2026-11-30",
    threadId: "lead",
    delegationBaseTurnId: null,
    linkedAt: 3,
    completedAt: null,
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
  };
}

function todoHost(initial: Todo[] = [todoRow()]) {
  const { source, host } = fixture();
  let rows = structuredClone(initial);
  const createTodo = vi.fn(async (draft: TodoDraft) => {
    const existing = rows.find((row) => row.id === draft.id);
    if (existing) return structuredClone(existing);
    const created: Todo = {
      ...draft,
      threadId: null,
      delegationBaseTurnId: null,
      linkedAt: null,
      completedAt: null,
      createdAt: 10,
      updatedAt: 10,
    };
    rows.push(created);
    return structuredClone(created);
  });
  const updateTodo = vi.fn(async (patch: TodoPatch, _requestId: string) => {
    const current = rows.find((row) => row.id === patch.id);
    if (!current) throw new Error("Todo was not found");
    if (
      patch.expectedThreadId !== undefined
      && patch.expectedThreadId !== current.threadId
    ) {
      throw new Error("That chat is already working on another task.");
    }
    const updated = applyTodoPatch(current, patch, 20);
    rows = rows.map((row) => (row.id === updated.id ? updated : row));
    return structuredClone(updated);
  });
  host.listTodos = vi.fn(async () => structuredClone(rows));
  host.createTodo = createTodo;
  host.updateTodo = updateTodo;
  return { source, host, rows, createTodo, updateTodo };
}

describe("agent app todo actions", () => {
  it("lists only todos owned by the selected project", async () => {
    const { source, host } = todoHost([
      todoRow(),
      todoRow({ id: "normalized", projectId: "/tmp/project/" }),
      todoRow({ id: "foreign", projectId: "/tmp/other" }),
      todoRow({ id: "inbox", projectId: null }),
    ]);

    await expect(handleAgentApp(source, "todos", "todos.list", {}, host))
      .resolves.toEqual({
        project: "/tmp/project",
        todos: [todoRow(), todoRow({ id: "normalized", projectId: "/tmp/project/" })],
      });
  });

  it("creates a stable todo and links the calling project session", async () => {
    const { source, host, createTodo, updateTodo } = todoHost([]);
    const created = await handleAgentApp(
      source,
      "create-1",
      "todos.create",
      {
        title: "  Ship the change  ",
        notes: "  Preserve this spacing  ",
        priority: "urgent",
        dueDate: "2024-02-29",
      },
      host,
    );

    expect(createTodo).toHaveBeenCalledWith({
      id: "app-lead-create-1",
      title: "Ship the change",
      notes: "  Preserve this spacing  ",
      priority: "urgent",
      projectId: "/tmp/project",
      dueDate: "2024-02-29",
    });
    expect(updateTodo).toHaveBeenCalledWith(
      { id: "app-lead-create-1", threadId: "lead", expectedThreadId: null },
      "app-lead-create-1",
    );
    expect(created).toMatchObject({
      id: "app-lead-create-1",
      title: "Ship the change",
      threadId: "lead",
      projectId: "/tmp/project",
      completedAt: null,
    });
  });

  it("uses todo defaults and accepts the existing character limits", async () => {
    const { source, host, createTodo } = todoHost([]);
    const title = "😀".repeat(500);
    const notes = " ".repeat(10_000);
    await handleAgentApp(
      source,
      "limits",
      "todos.create",
      { title, notes },
      host,
    );
    expect(createTodo).toHaveBeenCalledWith({
      id: "app-lead-limits",
      title,
      notes,
      priority: "none",
      projectId: "/tmp/project",
      dueDate: null,
    });
  });

  it("does not link a Mono chat outside the chosen project", async () => {
    const { source, host, updateTodo } = todoHost([]);
    source.cwd = "/tmp/mono-chat";
    host.isMono = () => true;
    host.monoOf = () => ({ id: "mono", projects: ["/tmp/project"] });

    const created = await handleAgentApp(
      source,
      "mono-create",
      "todos.create",
      { title: "Project task", project: "/tmp/project" },
      host,
    );
    expect(created).toMatchObject({ projectId: "/tmp/project", threadId: null });
    expect(updateTodo).not.toHaveBeenCalled();
  });

  it("returns the original todo for an identical retry without creating twice", async () => {
    const { source, host, createTodo } = todoHost([]);
    const input = { title: "Retry safely", priority: "high" };
    const first = await handleAgentApp(source, "retry-create", "todos.create", input, host);
    const second = await handleAgentApp(source, "retry-create", "todos.create", input, host);

    expect(second).toEqual(first);
    expect(createTodo).toHaveBeenCalledTimes(1);
  });

  it("retries a failed source-chat link without creating the todo twice", async () => {
    const { source, host, createTodo, updateTodo } = todoHost([]);
    host.updateTodo = vi.fn()
      .mockRejectedValueOnce(new Error("That chat is already working on another task."))
      .mockImplementation(updateTodo);
    const input = { title: "Create and link" };

    await expect(
      handleAgentApp(source, "link-retry", "todos.create", input, host),
    ).rejects.toThrow("already working on another task");
    const retried = await handleAgentApp(source, "link-retry", "todos.create", input, host);

    expect(retried).toMatchObject({
      id: "app-lead-link-retry",
      threadId: "lead",
    });
    expect(createTodo).toHaveBeenCalledTimes(1);
    expect(host.updateTodo).toHaveBeenCalledTimes(2);
  });

  it("rejects reuse of a create request id with different input", async () => {
    const { source, host, createTodo } = todoHost([]);
    await handleAgentApp(source, "conflict", "todos.create", { title: "First" }, host);
    await expect(
      handleAgentApp(source, "conflict", "todos.create", { title: "Second" }, host),
    ).rejects.toThrow("Request ID was already used with different input");
    expect(createTodo).toHaveBeenCalledTimes(1);
  });

  it("updates metadata and completion without moving the project or thread", async () => {
    const { source, host, updateTodo } = todoHost();
    const updated = await handleAgentApp(
      source,
      "update-1",
      "todos.update",
      {
        id: "todo-1",
        title: "Updated task",
        notes: "Updated notes",
        priority: "low",
        dueDate: null,
        completed: true,
      },
      host,
    );

    expect(updateTodo).toHaveBeenCalledWith(
      {
        id: "todo-1",
        title: "Updated task",
        notes: "Updated notes",
        priority: "low",
        dueDate: null,
        completed: true,
        expectedThreadId: "lead",
      },
      "app-lead-update-1",
    );
    expect(updated).toMatchObject({
      title: "Updated task",
      projectId: "/tmp/project",
      threadId: "lead",
      completedAt: 20,
    });
    expect(updateTodo.mock.calls[0]![0]).not.toHaveProperty("projectId");
    expect(updateTodo.mock.calls[0]![0]).not.toHaveProperty("threadId");
  });

  it("can reopen a completed task while preserving omitted metadata", async () => {
    const { source, host } = todoHost([todoRow({ completedAt: 5 })]);
    const updated = await handleAgentApp(
      source,
      "reopen",
      "todos.update",
      { id: "todo-1", completed: false },
      host,
    );
    expect(updated).toMatchObject({
      title: "Existing task",
      notes: "Keep the details",
      priority: "medium",
      dueDate: "2026-11-30",
      completedAt: null,
    });
  });

  it.each([
    [{ title: "   " }, "title"],
    [{ title: "x".repeat(501) }, "title"],
    [{ title: "😀".repeat(501) }, "title"],
    [{ title: 7 }, "title"],
    [{ title: "Task", notes: 7 }, "notes"],
    [{ title: "Task", notes: "😀".repeat(10_001) }, "notes"],
    [{ title: "Task", priority: "critical" }, "priority"],
    [{ title: "Task", priority: null }, "priority"],
    [{ title: "Task", dueDate: "2026-02-29" }, "dueDate"],
    [{ title: "Task", dueDate: "2026-1-01" }, "dueDate"],
    [{ title: "Task", dueDate: 7 }, "dueDate"],
  ])("rejects invalid create input %#", async (input, message) => {
    const { source, host, createTodo } = todoHost([]);
    await expect(
      handleAgentApp(source, "invalid", "todos.create", input, host),
    ).rejects.toThrow(message);
    expect(createTodo).not.toHaveBeenCalled();
  });

  it.each([
    [{}, "id"],
    [{ id: "bad/id", completed: true }, "id"],
    [{ id: "todo-1" }, "Supply"],
    [{ id: "todo-1", project: "/tmp/project" }, "project is only for a Vibe"],
    [{ id: "todo-1", completed: "true" }, "completed"],
    [{ id: "todo-1", priority: "critical" }, "priority"],
    [{ id: "todo-1", dueDate: "2026-13-01" }, "dueDate"],
    [{ id: "todo-1", title: " " }, "title"],
  ])("rejects invalid update input %#", async (input, message) => {
    const { source, host, updateTodo } = todoHost();
    await expect(
      handleAgentApp(source, "invalid-update", "todos.update", input, host),
    ).rejects.toThrow(message);
    expect(updateTodo).not.toHaveBeenCalled();
  });

  it("requires a change when a Mono selects the task's project", async () => {
    const { source, host, updateTodo } = todoHost();
    host.isMono = () => true;
    host.monoOf = () => ({ id: "mono", projects: ["/tmp/project"] });
    await expect(
      handleAgentApp(
        source,
        "project-only",
        "todos.update",
        { id: "todo-1", project: "/tmp/project" },
        host,
      ),
    ).rejects.toThrow("Supply");
    expect(updateTodo).not.toHaveBeenCalled();
  });

  it.each(["missing", "foreign", "inbox"])(
    "rejects updates to a missing or foreign todo: %s",
    async (id) => {
      const { source, host, updateTodo } = todoHost([
        todoRow({ id: "foreign", projectId: "/tmp/other" }),
        todoRow({ id: "inbox", projectId: null }),
      ]);
      await expect(
        handleAgentApp(source, "scope", "todos.update", { id, completed: true }, host),
      ).rejects.toThrow("Todo was not found in this project");
      expect(updateTodo).not.toHaveBeenCalled();
    },
  );

  it("rejects project and thread fields outside the action contract", async () => {
    const { source, host } = todoHost();
    for (const [action, input] of [
      ["todos.list", { projectId: "/tmp/project" }],
      ["todos.create", { title: "Task", threadId: "other" }],
      ["todos.create", { title: "Task", projectId: "/tmp/project" }],
      ["todos.update", { id: "todo-1", completed: true, threadId: "other" }],
      ["todos.update", { id: "todo-1", completed: true, projectId: "/tmp/other" }],
    ] as const) {
      await expect(handleAgentApp(source, "fields", action, input, host))
        .rejects.toThrow("Unknown todos.");
    }
  });

  it.each(["", "bad/id", "x".repeat(129)])(
    "rejects invalid request ids before todo writes: %s",
    async (requestId) => {
      const { source, host, createTodo, updateTodo } = todoHost();
      await expect(
        handleAgentApp(source, requestId, "todos.create", { title: "Task" }, host),
      ).rejects.toThrow("request ID");
      await expect(
        handleAgentApp(source, requestId, "todos.update", { id: "todo-1", completed: true }, host),
      ).rejects.toThrow("request ID");
      expect(createTodo).not.toHaveBeenCalled();
      expect(updateTodo).not.toHaveBeenCalled();
    },
  );

  it("fails clearly when todo capabilities are unavailable", async () => {
    const { source, host } = fixture();
    await expect(handleAgentApp(source, "list", "todos.list", {}, host))
      .rejects.toThrow("Todos are unavailable");

    host.listTodos = vi.fn(async () => []);
    await expect(
      handleAgentApp(source, "create", "todos.create", { title: "Task" }, host),
    ).rejects.toThrow("Creating todos is unavailable");

    host.createTodo = vi.fn();
    await expect(
      handleAgentApp(source, "create", "todos.create", { title: "Task" }, host),
    ).rejects.toThrow("Linking todos to this session is unavailable");
    expect(host.createTodo).not.toHaveBeenCalled();
    await expect(
      handleAgentApp(source, "update", "todos.update", { id: "x", completed: true }, host),
    ).rejects.toThrow("Updating todos is unavailable");
  });
});

const projectAutomation: Automation = {
  id: "automation-1",
  name: "Weekday review",
  prompt: "Review the project",
  harness: "codex",
  model: "codex:test",
  cwd: "/tmp/project",
  workspaceMode: "current",
  reuseSession: true,
  runtimeMode: "auto",
  triggerKind: "time",
  triggerEvent: "schedule",
  scheduleKind: "weekdays",
  minute: 0,
  time: "09:00",
  dayOfWeek: 1,
  missedRunGraceMinutes: 5,
  enabled: true,
  nextRunAt: 100,
  lastRunAt: 90,
  lastRunStatus: "succeeded",
  createdAt: 1,
  updatedAt: 2,
};
const foreignAutomation: Automation = {
  ...projectAutomation,
  id: "foreign",
  name: "Foreign automation",
  cwd: "/tmp/other",
};
const manualRun: AutomationRun = {
  id: "run-1",
  automationId: "automation-1",
  trigger: "manual",
  scheduledFor: 100,
  createdAt: 101,
  status: "pending",
  error: "private provider detail",
  prompt: "private prompt",
};

function automationHost() {
  const { source, host } = fixture();
  host.listAutomations = vi.fn(async () => structuredClone([projectAutomation, foreignAutomation]));
  host.runAutomation = vi.fn(async () => structuredClone(manualRun));
  host.setAutomationEnabled = vi.fn(async (automation: Automation, enabled: boolean) =>
    structuredClone({ ...automation, enabled }),
  );
  return { source, host };
}

const automationView = {
  id: "automation-1",
  name: "Weekday review",
  enabled: true,
  trigger: { kind: "time", event: "schedule" },
  schedule: { kind: "weekdays", minute: 0, time: "09:00", dayOfWeek: 1 },
  nextRunAt: 100,
  lastRunAt: 90,
  lastRunStatus: "succeeded",
};

describe("agent app automation actions", () => {
  it("lists only automations owned by the selected project", async () => {
    const { source, host } = automationHost();
    await expect(handleAgentApp(source, "automations", "automations.list", {}, host))
      .resolves.toEqual({
        project: "/tmp/project",
        automations: [automationView],
      });
  });

  it("runs a project automation as a manual run with a retry key", async () => {
    const { source, host } = automationHost();
    await expect(
      handleAgentApp(
        source,
        "run-1",
        "automations.run",
        { id: "automation-1" },
        host,
      ),
    ).resolves.toEqual({
      automationId: "automation-1",
      runId: "run-1",
      trigger: "manual",
      status: "pending",
      scheduledFor: 100,
      createdAt: 101,
    });
    expect(host.runAutomation).toHaveBeenCalledWith("automation-1", "app-lead-run-1");
  });

  it("enables or disables through the existing automation semantics", async () => {
    const { source, host } = automationHost();
    await expect(
      handleAgentApp(
        source,
        "disable",
        "automations.enable",
        { id: "automation-1", enabled: false },
        host,
      ),
    ).resolves.toEqual({ ...automationView, enabled: false });
    expect(host.setAutomationEnabled).toHaveBeenCalledWith(
      projectAutomation,
      false,
      "app-lead-disable",
    );
  });

  it.each(["missing", "foreign"])(
    "rejects missing or foreign automation ids: %s",
    async (id) => {
      const { source, host } = automationHost();
      for (const [action, input] of [
        ["automations.run", { id }],
        ["automations.enable", { id, enabled: false }],
      ] as const) {
        await expect(handleAgentApp(source, "scope", action, input, host))
          .rejects.toThrow("Automation was not found in this project");
      }
      expect(host.runAutomation).not.toHaveBeenCalled();
      expect(host.setAutomationEnabled).not.toHaveBeenCalled();
    },
  );

  it.each([
    [{ id: "automation-1", enabled: "false" }, "enabled"],
    [{ id: "automation-1" }, "enabled"],
    [{ id: "bad/id", enabled: true }, "id"],
  ])("rejects invalid enable input %#", async (input, message) => {
    const { source, host } = automationHost();
    await expect(
      handleAgentApp(source, "bad-enable", "automations.enable", input, host),
    ).rejects.toThrow(message);
    expect(host.setAutomationEnabled).not.toHaveBeenCalled();
  });

  it("rejects fields and create/delete actions outside this slice", async () => {
    const { source, host } = automationHost();
    for (const [action, input, message] of [
      ["automations.create", { name: "New" }, "Unknown app action"],
      ["automations.delete", { id: "automation-1" }, "Unknown app action"],
      ["automations.list", { automationId: "automation-1" }, "Unknown automations.list fields"],
      ["automations.run", { id: "automation-1", prompt: "Override" }, "Unknown automations.run fields"],
      ["automations.enable", { id: "automation-1", enabled: true, name: "Override" }, "Unknown automations.enable fields"],
    ] as const) {
      await expect(handleAgentApp(source, "fields", action, input, host))
        .rejects.toThrow(message);
    }
  });

  it.each(["", "bad/id", "x".repeat(129)])(
    "rejects invalid request ids before automation writes: %s",
    async (requestId) => {
      const { source, host } = automationHost();
      await expect(
        handleAgentApp(source, requestId, "automations.run", { id: "automation-1" }, host),
      ).rejects.toThrow("request ID");
      await expect(
        handleAgentApp(source, requestId, "automations.enable", { id: "automation-1", enabled: false }, host),
      ).rejects.toThrow("request ID");
      expect(host.runAutomation).not.toHaveBeenCalled();
      expect(host.setAutomationEnabled).not.toHaveBeenCalled();
    },
  );

  it("fails clearly when automation capabilities are unavailable", async () => {
    const { source, host } = fixture();
    await expect(handleAgentApp(source, "list", "automations.list", {}, host))
      .rejects.toThrow("Automations are unavailable");

    host.listAutomations = vi.fn(async () => []);
    await expect(
      handleAgentApp(source, "run", "automations.run", { id: "automation-1" }, host),
    ).rejects.toThrow("Running automations is unavailable");

    host.listAutomations = vi.fn(async () => [projectAutomation]);
    await expect(
      handleAgentApp(source, "enable", "automations.enable", { id: "automation-1", enabled: false }, host),
    ).rejects.toThrow("Changing automations is unavailable");
  });
});

function backgroundHost() {
  const { source, host } = fixture();
  const sessions = ["lead", "peer"].map((id) => ({
    id,
    title: id,
    harness: "codex" as const,
    model: "codex:test",
    busy: false,
    hasDraft: false,
    archived: false,
  }));
  host.sessions = vi.fn(async (cwd) =>
    cwd.replace(/\/$/, "") === source.cwd ? sessions : [],
  );
  host.session = vi.fn(async (id) =>
    sessions.some((session) => session.id === id)
      ? { ...newSession("codex", source.cwd), id }
      : null,
  );
  const leadTask: AppBackgroundTask = {
    sessionId: "lead",
    providerTaskId: "provider-1",
    title: "Review provider output",
    provider: "codex" as const,
    status: "running" as const,
  };
  const peerTask = {
    sessionId: "peer",
    providerTaskId: "provider-2",
    title: "Run checks",
    provider: "codex" as const,
    status: "finished" as const,
  };
  const foreignTask = {
    sessionId: "foreign",
    providerTaskId: "provider-3",
    title: "Foreign task",
    provider: "codex" as const,
    status: "running" as const,
  };
  const secretTask = {
    ...leadTask,
    command: "curl --token secret https://private.example",
    endpoint: "https://private.example",
    pid: 4242,
    outputTail: "credential: secret",
  };
  host.listBackgroundTasks = vi.fn(async () => [
    secretTask,
    peerTask,
    foreignTask,
  ]);
  host.stopBackgroundTask = vi.fn(async () => ({ stopped: true }));
  return { source, host };
}

describe("agent app background task actions", () => {
  it("returns a stable redacted view of tasks in project sessions only", async () => {
    const { source, host } = backgroundHost();
    const result = await handleAgentApp(source, "background", "background.list", {}, host);

    expect(result).toEqual({
      project: "/tmp/project",
      tasks: [
        {
          id: "background-lead-provider-1",
          sessionId: "lead",
          title: "Review provider output",
          provider: "codex",
          status: "running",
        },
        {
          id: "background-peer-provider-2",
          sessionId: "peer",
          title: "Run checks",
          provider: "codex",
          status: "finished",
        },
      ],
    });
    expect(host.listBackgroundTasks).toHaveBeenCalledWith("/tmp/project");
    const serialized = JSON.stringify(result);
    for (const secret of ["secret", "private.example", "4242", "providerTaskId", "outputTail"]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it("checks actual session ownership when sidebar listings omit hidden sessions", async () => {
    const { source, host } = backgroundHost();
    host.sessions = vi.fn(async () => []);
    const result = await handleAgentApp(source, "hidden", "background.list", {}, host);
    expect(result).toMatchObject({
      tasks: [
        { id: "background-lead-provider-1", sessionId: "lead" },
        { id: "background-peer-provider-2", sessionId: "peer" },
      ],
    });
  });

  it("stops through the host's safe path using the provider task id", async () => {
    const { source, host } = backgroundHost();
    await expect(
      handleAgentApp(
        source,
        "stop-1",
        "background.stop",
        { taskId: "background-lead-provider-1" },
        host,
      ),
    ).resolves.toEqual({
      taskId: "background-lead-provider-1",
      sessionId: "lead",
      stopped: true,
    });
    expect(host.stopBackgroundTask).toHaveBeenCalledWith(
      "lead",
      "provider-1",
      "app-lead-stop-1",
    );
  });

  it("reports a safe-stop refusal without inventing success", async () => {
    const { source, host } = backgroundHost();
    host.stopBackgroundTask = vi.fn(async () => ({
      stopped: false,
      reason: "That task is no longer running.",
    }));
    await expect(
      handleAgentApp(
        source,
        "stop-late",
        "background.stop",
        { taskId: "background-lead-provider-1" },
        host,
      ),
    ).resolves.toEqual({
      taskId: "background-lead-provider-1",
      sessionId: "lead",
      stopped: false,
      reason: "That task is no longer running.",
    });
  });

  it("does not echo sensitive provider failures from a refused stop", async () => {
    const { source, host } = backgroundHost();
    host.stopBackgroundTask = vi.fn(async () => ({
      stopped: false,
      reason: "https://private.example failed with token secret and pid 4242",
    }));
    const result = await handleAgentApp(
      source,
      "safe-failure",
      "background.stop",
      { taskId: "background-lead-provider-1" },
      host,
    );
    expect(result).toEqual({
      taskId: "background-lead-provider-1",
      sessionId: "lead",
      stopped: false,
      reason: "Background task could not be stopped.",
    });
    expect(JSON.stringify(result)).not.toContain("secret");
  });

  it.each(["", "missing", "background-foreign-provider-3", "4242"])(
    "rejects a missing or foreign public task id: %s",
    async (taskId) => {
      const { source, host } = backgroundHost();
      await expect(
        handleAgentApp(source, "bad-task", "background.stop", { taskId }, host),
      ).rejects.toThrow();
      expect(host.stopBackgroundTask).not.toHaveBeenCalled();
    },
  );

  it("rejects extra fields and invalid request ids before stopping", async () => {
    const { source, host } = backgroundHost();
    for (const [requestId, input] of [
      ["fields", { taskId: "background-lead-provider-1", pid: 4242 }],
      ["bad/id", { taskId: "background-lead-provider-1" }],
      ["x".repeat(129), { taskId: "background-lead-provider-1" }],
    ] as const) {
      await expect(
        handleAgentApp(source, requestId, "background.stop", input, host),
      ).rejects.toThrow();
    }
    expect(host.stopBackgroundTask).not.toHaveBeenCalled();
  });

  it("fails clearly when background capabilities are unavailable", async () => {
    const { source, host } = fixture();
    await expect(handleAgentApp(source, "list", "background.list", {}, host))
      .rejects.toThrow("Background tasks are unavailable");

    host.listBackgroundTasks = vi.fn(async () => []);
    await expect(
      handleAgentApp(source, "stop", "background.stop", { taskId: "x" }, host),
    ).rejects.toThrow("Stopping background tasks is unavailable");
  });
});
