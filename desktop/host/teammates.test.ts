import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { HostEngine } from "./engine";
import { HostStore } from "./store";
import { createHostServer } from "./server";
import {
  HostTeammatesService,
  commandFromApprovalBlock,
  deriveHostTeammateStatus,
  validateWatchGateUrl,
} from "./teammates";
import { HostChildBackend } from "./child-backend";
import { configureChildBackend } from "../src/integrations/harness/core/child";
import type { SendTurnInput } from "../src/integrations/harness/core/types";
import type { Block } from "../src/features/sessions/model/session";
import type {
  TeammateCard,
  TeammateDelegation,
  TeammateTask,
  TeammateWatch,
} from "../src/features/teammates/model/types";

vi.mock("../src/integrations/harness/providers/codex/codexCatalog", () => ({
  discoverCodexModels: vi.fn(async () => [{ id: "gpt-5", name: "GPT-5" }]),
}));
const binaries: { codex?: string } = {};
configureChildBackend(new HostChildBackend(binaries));

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function setup(providers: ("codex" | "claude")[] = ["codex", "claude"]) {
  const directory = mkdtempSync(join(tmpdir(), "vibegrid-host-teammates-"));
  const store = new HostStore(join(directory, "host.db"));
  let finishTurn: () => void = () => {};
  const send = vi.fn(
    (_input: SendTurnInput) =>
      new Promise<void>((resolve) => {
        finishTurn = resolve;
      }),
  );
  const cancel = vi.fn(async () => {
    finishTurn();
  });
  const stub = () => ({
    send,
    stop: async () => finishTurn(),
    cancel,
    bind: () => {},
    approve: () => {},
    answer: () => {},
  });
  const engine = new HostEngine(store, { codex: stub(), claude: stub() });
  const project = await engine.openProject(directory);
  const server = createHostServer(engine, providers);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/rpc`;
  const device = store.issueDevice("Laptop");
  const token = device.token;
  const call = async (
    method: string,
    params: unknown = {},
    overrides: Record<string, unknown> = {},
  ) => {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        version: 1,
        environmentId: store.environmentId,
        method,
        params,
        ...overrides,
      }),
    });
    return {
      status: response.status,
      value: (await response.json()) as { result?: any; error?: string },
    };
  };
  const direct = new HostTeammatesService(engine, providers, { autoStart: false });
  cleanups.push(async () => {
    direct.close();
    await engine.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return {
    directory,
    engine,
    store,
    project,
    call,
    direct,
    send,
    cancel,
    finishTurn: () => finishTurn(),
  };
}

function taskSeed(
  overrides: Partial<TeammateTask> & { taskId: string; teammateId: string },
): TeammateTask {
  const now = Date.now();
  return {
    targetProjectCwd: "/tmp/project",
    title: overrides.taskId,
    state: "working",
    stoppedByUser: false,
    revision: 1,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function cardSeed(
  cardId: string,
  kind: string,
  sessionId: string,
  payload: Record<string, unknown>,
): TeammateCard {
  const now = Date.now();
  return { cardId, sessionId, kind, payload, createdAt: now, updatedAt: now };
}

function delegationSeed(
  overrides: Partial<TeammateDelegation> & {
    delegationId: string;
    fromTeammateId: string;
    toTeammateId: string;
    fromSessionId: string;
    toSessionId: string;
  },
): TeammateDelegation {
  const now = Date.now();
  return {
    requestId: `req-${overrides.delegationId}`,
    rootId: overrides.delegationId,
    depth: 1,
    chain: [overrides.fromTeammateId, overrides.toTeammateId],
    messageId: `msg-${overrides.delegationId}`,
    brief: "Investigate the flaky test",
    sourceMessages: [],
    humanRooted: true,
    state: "sent",
    taskIds: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("HostTeammatesService pure helpers", () => {
  it("validates watch gate URLs, approval blocks and status derivation", () => {
    expect(validateWatchGateUrl("http://example.com/status")).toMatch(/https/);
    expect(validateWatchGateUrl("https://user:pw@example.com/")).toMatch(
      /credentials/,
    );
    expect(validateWatchGateUrl("https://example.com/health")).toBeNull();

    const block: Block = {
      id: "b1",
      role: "tool",
      text: "",
      startedAt: 1,
      approval: { requestId: 42 },
      tool: {
        kind: "command_execution",
        title: "Run",
        detail: JSON.stringify({ command: "pnpm test", toolName: "Bash" }),
      },
    } as unknown as Block;
    expect(commandFromApprovalBlock(block, 42)).toBe("pnpm test");
    expect(
      commandFromApprovalBlock(
        {
          ...block,
          approval: { requestId: 42, decided: "allow" },
        } as unknown as Block,
        42,
      ),
    ).toBeUndefined();
    expect(
      commandFromApprovalBlock(
        {
          ...block,
          tool: {
            kind: "command_execution",
            detail: JSON.stringify({
              command: "rm -rf /",
              dangerouslyDisableSandbox: true,
            }),
          },
        } as unknown as Block,
        42,
      ),
    ).toBeUndefined();
    expect(
      commandFromApprovalBlock(
        {
          ...block,
          tool: { kind: "edit", title: "Edit", detail: "file.ts" },
        } as unknown as Block,
        42,
      ),
    ).toBeUndefined();

    expect(deriveHostTeammateStatus("working", undefined)).toBe("idle");
    expect(deriveHostTeammateStatus("paused", undefined)).toBe("paused");
  });
});

describe("teammates host RPC", () => {
  it("creates real host sessions with title and greeting and dedupes requestId", async () => {
    const s = await setup();
    const first = await s.call("teammates.create", {
      input: {
        name: "Frontend",
        role: "UI",
        instructions: "Own UI components",
        chatHarness: "codex",
        requestId: "req-create-1",
        scope: { projects: [s.project.cwd], paths: ["src/**"] },
      },
    });
    expect(first.status, first.value.error).toBe(200);
    const profile = first.value.result;
    expect(profile.sessionId).toBeTruthy();
    const hostSession = s.store.session(profile.sessionId);
    expect(hostSession.session.title).toBe("Frontend");
    expect(hostSession.session.runtimeMode).toBe("auto");
    expect(hostSession.projectId).toBe(s.project.id);
    expect(
      hostSession.session.blocks.some(
        (b: Block) => b.id === `teammate-greeting-${profile.id}`,
      ),
    ).toBe(true);

    const again = await s.call("teammates.create", {
      input: { name: "Frontend", requestId: "req-create-1" },
    });
    expect(again.value.result.id).toBe(profile.id);

    const envParams = { input: { name: "Envelope", chatHarness: "codex" } };
    const e1 = await s.call("teammates.create", envParams, {
      requestId: "env-dedupe-1",
    });
    const e2 = await s.call("teammates.create", envParams, {
      requestId: "env-dedupe-1",
    });
    expect(e1.value.result.id).toBe(e2.value.result.id);
    expect(s.store.sessions().length).toBe(2);

    const snap = await s.call("teammates.snapshot");
    expect(snap.value.result.profiles).toHaveLength(2);
    expect(snap.value.result.sessionCwds[profile.sessionId]).toBeTruthy();
    expect(snap.value.result.sessionProjects[profile.sessionId].projectId).toBe(
      s.project.id,
    );
  });

  it("manages Lead singleton, updates with conflict JSON, read marks, status and removal", async () => {
    const s = await setup();
    const leadA = (await s.call("teammates.ensure_main")).value.result;
    const leadB = (await s.call("teammates.ensure_main")).value.result;
    expect(leadA.id).toBe(leadB.id);
    expect(leadA.kind).toBe("main");
    expect(leadA.pinned).toBe(true);
    expect(leadA.scope).toEqual({ projects: "all", paths: [] });

    const removeMain = await s.call("teammates.remove", { id: leadA.id });
    expect(removeMain.status).toBe(400);
    expect(removeMain.value.error).toMatch(/cannot be removed/);

    const scoped = await s.call("teammates.update", {
      id: leadA.id,
      patch: { scope: { projects: [], paths: [] } },
      expectedRevision: leadA.revision,
    });
    expect(scoped.status).toBe(400);
    expect(scoped.value.error).toMatch(/all-project scope/);

    const mate = (
      await s.call("teammates.create", {
        input: { name: "Backend", chatHarness: "codex", role: "API" },
      })
    ).value.result;
    const updated = await s.call("teammates.update", {
      id: mate.id,
      patch: { role: "Core API" },
      expectedRevision: mate.revision,
    });
    expect(updated.value.result.role).toBe("Core API");
    expect(updated.value.result.revision).toBe(mate.revision + 1);

    const conflict = await s.call("teammates.update", {
      id: mate.id,
      patch: { role: "Stale" },
      expectedRevision: mate.revision,
    });
    expect(conflict.status).toBe(400);
    const parsed = JSON.parse(conflict.value.error!);
    expect(parsed.code).toBe("conflict");
    expect(parsed.currentRevision).toBe(mate.revision + 1);

    const beforeReadRev = updated.value.result.revision;
    const readRes = await s.call("teammates.mark_read", {
      teammateId: mate.id,
      readAt: 123456,
      markedUnread: true,
    });
    expect(readRes.status).toBe(200);
    const afterRead = (
      await s.call("teammates.snapshot")
    ).value.result.profiles.find((p: { id: string }) => p.id === mate.id);
    expect(afterRead.readAt).toBe(123456);
    expect(afterRead.markedUnread).toBe(true);
    expect(afterRead.revision).toBe(beforeReadRev);

    const paused = await s.call("teammates.set_status", {
      id: mate.id,
      status: "paused",
    });
    expect(paused.status).toBe(200);
    expect(
      (
        await s.call("teammates.snapshot")
      ).value.result.profiles.find((p: { id: string }) => p.id === mate.id)
        .revision,
    ).toBe(beforeReadRev);

    s.direct.upsertTask(
      taskSeed({ taskId: "t-remove", teammateId: mate.id }),
    );
    await s.call("teammates.remove", { id: mate.id });
    expect(s.store.session(mate.sessionId)).toBeTruthy();
    const snapAfterRemove = (await s.call("teammates.snapshot")).value.result;
    expect(
      snapAfterRemove.profiles.some((p: { id: string }) => p.id === mate.id),
    ).toBe(false);
    expect(
      snapAfterRemove.tasks.find((t: { taskId: string }) => t.taskId === "t-remove")
        .state,
    ).toBe("cancelled");
  });

  it("persists watches with validation and deletes them, plus reacts and updates settings", async () => {
    const s = await setup();
    const lead = (await s.call("teammates.ensure_main")).value.result;
    const watch: TeammateWatch = {
      watchId: "w-1",
      teammateId: lead.id,
      sessionId: lead.sessionId,
      title: "Status page",
      prompt: "Check status",
      enabled: true,
      schedule: { type: "interval", minutes: 15 },
      watchGate: { type: "url", url: "https://example.com/status" },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    const saved = await s.call("teammates.watch_save", { watch });
    expect(saved.status, saved.value.error).toBe(200);
    expect(saved.value.result.nextRunAt).toBeGreaterThan(Date.now() - 1000);

    const badGate = await s.call("teammates.watch_save", {
      watch: {
        ...watch,
        watchId: "w-2",
        watchGate: { type: "url", url: "http://example.com" },
      },
    });
    expect(badGate.status).toBe(400);

    const badSchedule = await s.call("teammates.watch_save", {
      watch: { ...watch, watchId: "w-3", schedule: { type: "sometimes" } },
    });
    expect(badSchedule.status).toBe(400);

    const del = await s.call("teammates.watch_delete", { watchId: "w-1" });
    expect(del.status).toBe(200);
    expect(
      (await s.call("teammates.snapshot")).value.result.watches,
    ).toHaveLength(0);

    const react1 = await s.call("teammates.react", {
      sessionId: lead.sessionId,
      messageId: "m-1",
      emoji: "👍",
    });
    expect(react1.value.result.added).toBe(true);
    const react2 = await s.call("teammates.react", {
      sessionId: lead.sessionId,
      messageId: "m-1",
      emoji: "👍",
    });
    expect(react2.value.result.added).toBe(false);
    expect(react2.value.result.reactions).toHaveLength(0);

    const settings = await s.call("teammates.update_settings", {
      patch: { controlWithoutAsking: false },
    });
    expect(settings.status, settings.value.error).toBe(200);
    expect(settings.value.result.controlWithoutAsking).toBe(false);
  });

  it("rejects client-supplied commands and adds/removes rules strictly from pending shell approval blocks", async () => {
    const s = await setup();
    const mate = (
      await s.call("teammates.create", {
        input: { name: "Shell", chatHarness: "codex" },
      })
    ).value.result;

    const explicit = await s.call("teammates.rule_add", {
      teammateId: mate.id,
      command: "  npm test  ",
    });
    expect(explicit.status).toBe(400);

    const missingPending = await s.call("teammates.rule_add", {
      teammateId: mate.id,
      requestId: 999,
      command: "rm -rf /",
    });
    expect(missingPending.status).toBe(400);

    const stored = s.store.session(mate.sessionId);
    s.engine.store.transaction(() => {
      s.engine.store.save(
        {
          ...stored,
          revision: stored.revision + 1,
          updatedAt: Date.now(),
          session: {
            ...stored.session,
            blocks: [
              ...stored.session.blocks,
              {
                id: "approval-block-1",
                role: "tool",
                text: "",
                startedAt: Date.now(),
                approval: { requestId: 77 },
                tool: {
                  kind: "execute",
                  title: "git status",
                  detail: JSON.stringify({
                    command: "git status",
                    toolName: "Bash",
                  }),
                },
              } as unknown as Block,
              {
                id: "approval-block-decided",
                role: "tool",
                text: "",
                startedAt: Date.now(),
                approval: { requestId: 78, decided: "allow" },
                tool: {
                  kind: "execute",
                  title: "npm test",
                  detail: JSON.stringify({
                    command: "npm test",
                    toolName: "Bash",
                  }),
                },
              } as unknown as Block,
            ],
          },
        },
        { type: "test-approval" },
      );
    });

    const fromDecided = await s.call("teammates.rule_add", {
      teammateId: mate.id,
      requestId: 78,
    });
    expect(fromDecided.status).toBe(400);

    const fromBlock = await s.call("teammates.rule_add", {
      teammateId: mate.id,
      requestId: 77,
    });
    expect(fromBlock.status, fromBlock.value.error).toBe(200);
    expect(fromBlock.value.result.command).toBe("git status");

    const withRules = (
      await s.call("teammates.snapshot")
    ).value.result.profiles.find((p: { id: string }) => p.id === mate.id);
    expect(
      withRules.rules.map((r: { command: string }) => r.command).sort(),
    ).toEqual(["git status"]);

    await s.call("teammates.rule_remove", {
      teammateId: mate.id,
      command: "git status",
    });
    expect(
      (
        await s.call("teammates.snapshot")
      ).value.result.profiles.find((p: { id: string }) => p.id === mate.id)
        .rules,
    ).toHaveLength(0);
  });

  it("handles card actions idempotently including proposal, suggestions and git-init", async () => {
    const s = await setup();
    const lead = (await s.call("teammates.ensure_main")).value.result;

    s.direct.upsertCard(
      cardSeed("card-prop", "mate-proposal", lead.sessionId, {
        name: "Docs",
        role: "Documentation",
        chatHarness: "codex",
      }),
    );
    const created = await s.call("teammates.card_action", {
      cardId: "card-prop",
      optionId: "create",
    });
    expect(created.status, created.value.error).toBe(200);
    expect(created.value.result.label).toBe("Created Docs");
    const again = await s.call("teammates.card_action", {
      cardId: "card-prop",
      optionId: "not-now",
    });
    expect(again.value.result.optionId).toBe("create");
    const snap = (await s.call("teammates.snapshot")).value.result;
    expect(snap.profiles.some((p: { name: string }) => p.name === "Docs")).toBe(true);
    expect(
      snap.cards.some((c: { cardId: string }) => c.cardId === "created-card-prop"),
    ).toBe(true);

    s.direct.upsertCard(
      cardSeed("card-sugg", "mate-suggestions", lead.sessionId, {
        drafts: [
          { name: "Alpha", chatHarness: "codex" },
          { name: "Beta", chatHarness: "codex" },
        ],
      }),
    );
    const emptySugg = await s.call("teammates.card_action", {
      cardId: "card-sugg",
      optionId: "create",
      payload: { selected: [] },
    });
    expect(emptySugg.status).toBe(400);

    const picked = await s.call("teammates.card_action", {
      cardId: "card-sugg",
      optionId: "create",
      payload: { selected: ["Beta"] },
    });
    expect(picked.status, picked.value.error).toBe(200);
    expect(picked.value.result.label).toBe("Created Beta");

    const repoDir = join(s.directory, "fresh-repo");
    mkdirSync(repoDir, { recursive: true });
    s.direct.upsertCard(
      cardSeed("card-git", "git-init", lead.sessionId, { path: repoDir }),
    );
    const gitInit = await s.call("teammates.card_action", {
      cardId: "card-git",
      optionId: "init",
    });
    expect(gitInit.status, gitInit.value.error).toBe(200);
    expect(existsSync(join(repoDir, ".git"))).toBe(true);

    s.direct.upsertCard(
      cardSeed("card-dismiss", "ship-pr", lead.sessionId, {}),
    );
    const dismissedRes = await s.call("teammates.card_action", {
      cardId: "card-dismiss",
      optionId: "dismiss",
    });
    expect(dismissedRes.value.result.label).toBe("Dismissed");
    const unknownRes = await s.call("teammates.card_action", {
      cardId: "card-sugg",
      optionId: "create",
      payload: { selected: ["Alpha"] },
    });
    expect(unknownRes.value.result.optionId).toBe("create");
  });

  it("ensures sessions, recreates deleted ones, dispatches delegations once and reconciles settlement", async () => {
    const s = await setup();
    const mate = (
      await s.call("teammates.create", {
        input: { name: "Runner", chatHarness: "codex", chatModel: "gpt-5" },
      })
    ).value.result;
    const target = await s.call("teammates.session_ensure", { id: mate.id });
    expect(target.status, target.value.error).toBe(200);
    expect(target.value.result.sessionId).toBe(mate.sessionId);
    expect(target.value.result.environmentId).toBe(s.store.environmentId);
    expect(target.value.result.projectId).toBe(
      s.store.session(mate.sessionId).projectId,
    );
    expect(target.value.result.projectCwd).toBe(
      s.store.project(target.value.result.projectId).cwd,
    );
    expect(target.value.result.projectName).toBeTruthy();

    s.store.deleteSession(mate.sessionId);
    const recreated = await s.call("teammates.session_ensure", { id: mate.id });
    expect(recreated.status, recreated.value.error).toBe(200);
    expect(recreated.value.result.sessionId).not.toBe(mate.sessionId);
    const liveSessionId = recreated.value.result.sessionId;

    const lead = (await s.call("teammates.ensure_main")).value.result;
    s.direct.upsertDelegation(
      delegationSeed({
        delegationId: "d-1",
        fromTeammateId: lead.id,
        toTeammateId: mate.id,
        fromSessionId: lead.sessionId,
        toSessionId: liveSessionId,
        state: "awaiting-start",
      }),
    );
    s.direct.upsertCard(
      cardSeed("card-start", "delegation-start", lead.sessionId, {
        delegationId: "d-1",
      }),
    );
    await s.direct.reconcileDelegations();
    expect(s.send).toHaveBeenCalledTimes(0);
    const stillWaiting = (
      await s.call("teammates.snapshot")
    ).value.result.delegations.find(
      (d: { delegationId: string }) => d.delegationId === "d-1",
    );
    expect(stillWaiting.state).toBe("awaiting-start");

    const started = await s.call("teammates.card_action", {
      cardId: "card-start",
      optionId: "start",
    });
    expect(started.status, started.value.error).toBe(200);
    expect(s.send).toHaveBeenCalledTimes(1);

    s.direct.upsertCard(
      cardSeed("card-start-2", "delegation-start", lead.sessionId, {
        delegationId: "d-1",
      }),
    );
    await s.call("teammates.card_action", {
      cardId: "card-start-2",
      optionId: "start",
    });
    expect(s.send).toHaveBeenCalledTimes(1);

    s.finishTurn();
    await vi.waitFor(() => {
      expect(s.store.session(liveSessionId).status).toBe("idle");
    });
    await s.direct.reconcileDelegations();
    const afterReconcile = (
      await s.call("teammates.snapshot")
    ).value.result.delegations.find(
      (d: { delegationId: string }) => d.delegationId === "d-1",
    );
    expect(afterReconcile.state).toBe("completed");
    expect(afterReconcile.settledAt).toBeTypeOf("number");

    s.direct.upsertTask(taskSeed({ taskId: "t-stop", teammateId: mate.id }));
    s.direct.upsertDelegation(
      delegationSeed({
        delegationId: "d-stop",
        fromTeammateId: lead.id,
        toTeammateId: mate.id,
        fromSessionId: lead.sessionId,
        toSessionId: liveSessionId,
        state: "sent",
      }),
    );
    const stopped = await s.call("teammates.stop_all");
    expect(stopped.value.result).toEqual({ delegations: 1, tasks: 1 });
    const finalSnap = (await s.call("teammates.snapshot")).value.result;
    expect(
      finalSnap.delegations.find(
        (d: { delegationId: string }) => d.delegationId === "d-stop",
      ).state,
    ).toBe("cancelled");
    expect(
      finalSnap.tasks.find((t: { taskId: string }) => t.taskId === "t-stop"),
    ).toMatchObject({ state: "cancelled", stoppedByUser: true });
    expect(
      finalSnap.profiles.every((p: { status: string }) => p.status === "idle"),
    ).toBe(true);
  });
});
