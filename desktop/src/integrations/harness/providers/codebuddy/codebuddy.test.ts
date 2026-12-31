import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  modelsFor,
  resetHarnessModelOverlays,
} from "../../../../features/sessions/model/models";
import {
  TurnNotReadyError,
  type HarnessEvent,
  type SendTurnInput,
} from "../../core/types";

const io = vi.hoisted(() => ({
  children: new Map<string, unknown>(),
  lines: new Map<string, (line: string) => void>(),
  exits: new Map<string, (code: number | null) => void>(),
  store: "",
  probeDir: "",
}));

vi.mock("../../core/child", () => ({
  resolveCodebuddyBinary: async () => ({
    path: join(__dirname, "fakeCodebuddyAgent.mjs"),
    args: ["--acp"],
  }),
  probeHarnessDir: async () => io.probeDir,
  watchChild: (
    id: string,
    line: (line: string) => void,
    exit: (code: number | null) => void,
  ) => {
    io.lines.set(id, line);
    io.exits.set(id, exit);
  },
  unwatchChild: (id: string) => {
    io.lines.delete(id);
    io.exits.delete(id);
  },
  spawnChild: async (id: string, path: string, args: string[]) => {
    const child = spawn(process.execPath, [path, ...args], {
      env: { ...process.env, FAKE_CODEBUDDY_STORE: io.store },
      stdio: ["pipe", "pipe", "inherit"],
    });
    io.children.set(id, child);
    createInterface({ input: child.stdout }).on("line", (line) =>
      io.lines.get(id)?.(line),
    );
    child.on("exit", (code) => io.exits.get(id)?.(code));
  },
  writeChild: async (id: string, line: string) => {
    (io.children.get(id) as ChildProcess).stdin?.write(
      line.endsWith("\n") ? line : `${line}\n`,
    );
  },
  killChild: async (id: string) => {
    const child = io.children.get(id) as ChildProcess | undefined;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    await new Promise<void>((resolve) => {
      child.once("exit", () => resolve());
      child.kill();
    });
  },
}));
const browserServers = vi.hoisted(() => vi.fn(async () => [{ name: "browser" }]));
vi.mock("../../core/acp", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../core/acp")>()),
  acpBrowserServers: browserServers,
}));

const buddy = await import("./codebuddy");
const { discoverCodebuddyModels, refreshCodebuddyCatalog } = await import(
  "./codebuddyCatalog"
);

type Store = {
  launches: string[][];
  modes: string[];
  requests: string[];
  sessions: { id: string; history: string[]; mcp: unknown[] }[];
};
const store = (): Store => JSON.parse(readFileSync(io.store, "utf8")) as Store;

let dir = "";
let events: HarnessEvent[] = [];

function send(text: string, overrides: Partial<SendTurnInput> = {}) {
  return buddy.sendCodebuddyTurn({
    sessionId: "thread",
    cwd: dir,
    model: "codebuddy:default",
    runtimeMode: "supervised",
    text,
    onEvent: (event) => events.push(event),
    ...overrides,
  });
}
const use = (
  tool: string,
  input: Record<string, unknown>,
  result?: Record<string, unknown>,
) => `USE ${JSON.stringify({ tool, input, result })}`;
const of = <T extends HarnessEvent["type"]>(type: T) =>
  events.filter(
    (event): event is Extract<HarnessEvent, { type: T }> => event.type === type,
  );
const reply = () => of("message.delta").map((event) => event.text).join("|");
const statuses = () => of("status").map((event) => event.text).join("|");

async function answerNext(decision: "allow" | "deny") {
  await vi.waitFor(() => expect(of("approval.requested")).toHaveLength(1));
  const [request] = of("approval.requested");
  buddy.respondCodebuddyApproval("thread", request!.requestId, decision);
  return request!;
}

const QUESTIONS = {
  questions: [
    { question: "Which color?", header: "Color", multiSelect: false,
      options: [{ label: "Red", description: "warm" }, { label: "Blue", description: "cool" }] },
    { question: "Sizes?", header: "Size", multiSelect: true,
      options: [{ label: "S", description: "small" }, { label: "L", description: "large" }] },
  ],
};

describe("WorkBuddy Code over ACP", () => {
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "vibegrid-codebuddy-"));
    io.store = join(dir, "store.json");
    io.probeDir = join(dir, "probe");
    events = [];
  });
  afterEach(async () => {
    await buddy.forgetCodebuddySession("thread");
    resetHarnessModelOverlays();
    rmSync(dir, { recursive: true, force: true });
  });

  it("chats in one process, keeps context and offers the browser server", async () => {
    await send("one");
    await send("two");
    expect(reply()).toBe("turn 1 on glm-5/enabled|turn 2 on glm-5/enabled");
    expect(store().launches).toEqual([
      ["--acp", "--disallowedTools", "EnterPlanMode", "ExitPlanMode"],
    ]);
    expect(store().sessions[0]?.mcp).toEqual([{ name: "browser" }]);
    expect(store().modes).toEqual(["default", "default"]);
    expect(of("context").slice(-2)).toEqual([
      { type: "context", window: 200000 },
      { type: "context", used: 1200 },
    ]);
    expect(of("turn.credits").at(-1)).toEqual({ type: "turn.credits", amount: 0.63 });
    expect(of("session.error")).toEqual([]);
  });

  it("asks with the real command and shows clean output", async () => {
    const turn = send(use("Bash", { command: "npm test" }, { stdout: "42 passed\r\n" }));
    const request = await answerNext("allow");
    await turn;
    expect(request).toMatchObject({ kind: "execute", command: "npm test" });
    expect(of("tool.updated").at(-1)).toMatchObject({ status: "completed", detail: "42 passed" });
    expect(reply()).toBe("done");
    expect(JSON.stringify(events)).not.toContain("fragment");
    expect(JSON.stringify(events)).not.toContain("2026-12-31T");
    expect(JSON.stringify(events)).not.toContain("call description");
  });

  it("marks a command that exits non-zero as failed", async () => {
    await send(use("Bash", { command: "false" }, { exitCode: 3 }), { runtimeMode: "full-access" });
    expect(of("approval.requested")).toEqual([]);
    expect(of("tool.updated").at(-1)).toMatchObject({ status: "failed", detail: "Exit code 3" });
  });

  it("says why the turn stopped after a denial and carries on with the next message", async () => {
    const turn = send(use("Write", { file_path: "a.ts", content: "x" }));
    const request = await answerNext("deny");
    await turn;
    expect(request).toMatchObject({ kind: "edit", preview: { kind: "write" } });
    expect(request.title).toContain("a.ts");
    expect(of("message.completed")).toHaveLength(1);
    expect(statuses()).toContain("stopped because the request was denied");
    await send("next");
    expect(reply()).toBe("turn 2 on glm-5/enabled");
    expect(store().launches).toHaveLength(1);
  });

  it("auto-accepts edits but still asks before commands and MCP tools", async () => {
    const runtimeMode = "auto-accept-edits" as const;
    await send(use("Write", { file_path: "a.ts", content: "x" }), { runtimeMode });
    expect(of("approval.requested")).toEqual([]);
    expect(of("tool.updated").at(-1)).toMatchObject({ detail: "ok" });
    for (const text of [
      use("Bash", { command: "npm test" }),
      use("DeferExecuteTool", { toolName: "mcp__vibe__ping", params: { a: 1 } }),
    ]) {
      events = [];
      const turn = send(text, { runtimeMode });
      const request = await answerNext("allow");
      await turn;
      if (text.includes("mcp__")) expect(request.title).toContain("vibe: ping");
    }
  });

  it("plans without the tools that can change anything, even in full access", async () => {
    const plan = { intent: "plan", runtimeMode: "full-access" } as const;
    for (const tool of ["Write", "Bash", "DeferExecuteTool", "ExitPlanMode"]) {
      await send(use(tool, { file_path: "a.ts", content: "x" }), plan);
    }
    expect(reply()).toBe(
      "Write unavailable|Bash unavailable|DeferExecuteTool unavailable|ExitPlanMode unavailable",
    );
    await send("build", { runtimeMode: "full-access" });
    expect(store().launches).toHaveLength(2);
    expect(store().sessions).toHaveLength(1);
    expect(store().sessions[0]?.history).toHaveLength(5);
  });

  it("collects single, multiple and typed answers", async () => {
    const turn = send(use("AskUserQuestion", QUESTIONS), { runtimeMode: "full-access" });
    await vi.waitFor(() => expect(of("question.asked")).toHaveLength(1));
    const [asked] = of("question.asked");
    expect(asked?.questions.map(({ id, multiSelect }) => [id, multiSelect])).toEqual([
      ["q_0", false],
      ["q_1", true],
    ]);
    buddy.respondCodebuddyQuestion("thread", asked!.requestId, {
      kind: "answered",
      answers: { q_0: ["__custom__"], q_1: ["S", "L"] },
      custom: { q_0: "Teal" },
    });
    await turn;
    expect(reply()).toBe('answers {"q_0":"Teal","q_1":["S","L"]}|done');
    expect(of("approval.requested")).toEqual([]);
  });

  it("lets the turn continue when a question is skipped or malformed", async () => {
    const turn = send(use("AskUserQuestion", QUESTIONS));
    await vi.waitFor(() => expect(of("question.asked")).toHaveLength(1));
    buddy.respondCodebuddyQuestion("thread", of("question.asked")[0]!.requestId, { kind: "skipped" });
    await turn;
    expect(reply()).toBe("skipped|done");
    events = [];
    await send(use("AskUserQuestion", { questions: [] }));
    expect(of("question.asked")).toEqual([]);
    expect(reply()).toBe("skipped|done");
  });

  it("turns task tool results into the task list", async () => {
    const todos = [
      { id: "1", content: "First", status: "completed" },
      { id: "2", content: "Second", status: "in_progress" },
    ];
    await send(use("TaskUpdate", { taskId: "1" }, { raw: { todos } }));
    expect(of("tasks.updated").at(-1)?.items.map(({ text }) => text)).toEqual(["First", "Second"]);
    expect(of("tool.updated")).toEqual([]);
  });

  it("keeps a subagent's words out of the main reply", async () => {
    await send("SUBAGENT");
    expect(reply()).toBe("outer reply");
  });

  it("steers a running turn and defers when it cannot", async () => {
    const steer = (text: string, attachments?: never[]) =>
      buddy.steerCodebuddyTurn({ sessionId: "thread", text, attachments } as never);
    const turn = send("WAIT");
    await vi.waitFor(() => expect(store().sessions[0]?.history).toEqual(["WAIT"]));
    await expect(steer("look", [{}] as never)).rejects.toBeInstanceOf(TurnNotReadyError);
    await expect(steer("/new")).rejects.toThrow("/new is not available");
    await steer("use tabs");
    await turn;
    expect(reply()).toBe("steered use tabs");
    await expect(steer("late")).rejects.toBeInstanceOf(TurnNotReadyError);
  });

  it("restores a saved conversation and says so when it is gone", async () => {
    await send("one");
    const saved = store().sessions[0]!.id;
    await buddy.forgetCodebuddySession("thread");
    buddy.bindCodebuddySession("thread", saved, dir);
    events = [];
    await send("two");
    expect(store().sessions[0]?.history).toEqual(["one", "two"]);
    expect(reply()).toBe("turn 2 on glm-5/enabled");
    expect(statuses()).toBe("");
    expect(store().requests).not.toContain("session/resume");

    await buddy.forgetCodebuddySession("thread");
    buddy.bindCodebuddySession("thread", "missing", dir);
    await send("three");
    expect(statuses()).toContain("could not restore");
    expect(store().sessions).toHaveLength(2);
  });

  it("stops a running turn and can continue afterwards", async () => {
    const turn = send("WAIT");
    await vi.waitFor(() => expect(store().sessions[0]?.history).toEqual(["WAIT"]));
    await buddy.cancelCodebuddyTurn("thread");
    await turn;
    expect(statuses()).toBe("");
    await send("next");
    expect(reply()).toBe("turn 2 on glm-5/enabled");
  });

  it("lists models without saving a session and offers only the levels each one supports", async () => {
    await refreshCodebuddyCatalog();
    await discoverCodebuddyModels(dir);
    expect(store().sessions).toEqual([]);
    const models = modelsFor("codebuddy");
    expect(models.map(({ id }) => id)).toEqual(["codebuddy:glm-5", "codebuddy:hy-lite"]);
    expect(models[0]?.settings?.[0]?.options.map(({ value }) => value)).toEqual([
      "enabled", "disabled", "low", "high",
    ]);
    expect(models[1]?.settings).toBeUndefined();
    await send("one", { model: "codebuddy:glm-5", modelSettings: { effort: "high" } });
    await send("two", { model: "codebuddy:hy-lite", modelSettings: { effort: "unknown" } });
    expect(reply()).toBe("turn 1 on glm-5/high|turn 2 on hy-lite/high");
  });

  it.each(["/new", "/clear now", " /fork", "/bg"])(
    "refuses %s before it can move the conversation",
    async (command) => {
      await expect(send(command)).rejects.toThrow("is not available for WorkBuddy Code");
      await send("/newer files please");
      expect(reply()).toBe("turn 1 on glm-5/enabled");
    },
  );

  it("explains how to sign in", async () => {
    writeFileSync(`${io.store}.signed-out`, "");
    await expect(send("one")).rejects.toThrow("enter /login to sign in");
  });
});
