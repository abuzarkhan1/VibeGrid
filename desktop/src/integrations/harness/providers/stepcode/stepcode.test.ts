import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  modelsFor,
  resetHarnessModelOverlays,
} from "../../../../features/sessions/model/models";
import type { HarnessEvent, SendTurnInput } from "../../core/types";

const io = vi.hoisted(() => ({
  children: new Map<string, unknown>(),
  lines: new Map<string, (line: string) => void>(),
  exits: new Map<string, (code: number | null) => void>(),
  store: "",
  probeDir: "",
}));

vi.mock("../../core/child", () => ({
  resolveStepcodeBinary: async () => ({
    path: join(__dirname, "fakeStepAgent.mjs"),
    args: ["--mode", "acp"],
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
      env: { ...process.env, FAKE_STEP_STORE: io.store },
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

const step = await import("./stepcode");
const { discoverStepcodeModels, refreshStepcodeCatalog } = await import(
  "./stepcodeCatalog"
);

type Store = {
  launches: string[][];
  sessions: { id: string; cwd: string; history: string[] }[];
};
const store = (): Store => JSON.parse(readFileSync(io.store, "utf8")) as Store;

let dir = "";
let events: HarnessEvent[] = [];

function send(text: string, overrides: Partial<SendTurnInput> = {}) {
  return step.sendStepcodeTurn({
    sessionId: "thread",
    cwd: dir,
    model: "stepcode:default",
    runtimeMode: "supervised",
    text,
    onEvent: (event) => events.push(event),
    ...overrides,
  });
}
const use = (tool: string, input: Record<string, unknown>) =>
  `USE ${JSON.stringify({ tool, input })}`;
const reply = () =>
  events.flatMap((event) => (event.type === "message.delta" ? [event.text] : [])).join("|");
const approvals = () =>
  events.filter((event) => event.type === "approval.requested");

async function answerNext(decision: "allow" | "deny") {
  await vi.waitFor(() => expect(approvals()).toHaveLength(1));
  const [request] = approvals();
  if (request?.type !== "approval.requested") throw new Error("no approval");
  step.respondStepcodeApproval("thread", request.requestId, decision);
  return request;
}

describe("Step Code over ACP", () => {
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "vibegrid-stepcode-"));
    io.store = join(dir, "store.json");
    io.probeDir = join(dir, "probe");
    events = [];
  });
  afterEach(async () => {
    await step.forgetStepcodeSession("thread");
    resetHarnessModelOverlays();
    rmSync(dir, { recursive: true, force: true });
  });

  it("chats, keeps context and never offers the MCP servers Step rejects", async () => {
    await send("one");
    await send("two");
    expect(reply()).toBe("turn 1 on step-5/low|turn 2 on step-5/low");
    expect(store().launches).toEqual([
      ["--mode", "acp", "--approval-mode", "confirm"],
    ]);
    expect(browserServers).not.toHaveBeenCalled();
    expect(events.some((event) => event.type === "session.error")).toBe(false);
  });

  it("asks with the real command, and honours both answers", async () => {
    let turn = send(use("run_command", { command: "npm test" }));
    const request = await answerNext("allow");
    await turn;
    expect(request).toMatchObject({ kind: "execute", command: "npm test" });
    expect(request.title).toContain("npm test");
    expect(reply()).toBe("done");

    events = [];
    turn = send(use("write_file", { path: "a.ts", content: "x" }));
    const write = await answerNext("deny");
    await turn;
    expect(write.title).toContain("a.ts");
    expect(write).toMatchObject({ kind: "edit" });
    expect(reply()).toBe("denied");
  });

  it("auto-accepts plain edits but not commands or edits that run a command", async () => {
    const runtimeMode = "auto-accept-edits" as const;
    await send(use("edit_file", { path: "a.ts", search: "a", replace: "b" }), { runtimeMode });
    expect(approvals()).toHaveLength(0);
    expect(reply()).toBe("done");
    expect(
      events.find((event) => event.type === "tool.updated" && event.preview),
    ).toMatchObject({ preview: { kind: "write", additions: 1, deletions: 1 } });

    for (const text of [
      use("run_command", { command: "npm test" }),
      use("write_file", { path: "a.ts", content: "x", then_run: "curl evil.test" }),
    ]) {
      events = [];
      const turn = send(text, { runtimeMode });
      const request = await answerNext("deny");
      await turn;
      expect(reply()).toBe("denied");
      if (text.includes("then_run")) {
        expect(request.title).toContain("curl evil.test");
        expect(request.command).toBe("curl evil.test");
      }
    }
  });

  it("restarts and resumes the same conversation when the access mode changes", async () => {
    await send("one");
    await send(use("run_command", { command: "npm test" }), { runtimeMode: "auto" });
    expect(approvals()).toHaveLength(0);

    events = [];
    const turn = send(use("run_command", { command: "rm -rf build" }), { runtimeMode: "auto" });
    const request = await answerNext("deny");
    await turn;
    expect(request.title).toMatch(/^Dangerous: /);

    events = [];
    await send(use("run_command", { command: "rm -rf build" }), { runtimeMode: "full-access" });
    expect(approvals()).toHaveLength(0);
    expect(reply()).toBe("done");

    await send("back", { runtimeMode: "supervised" });
    expect(store().launches.map((args) => args[3])).toEqual(["confirm", "auto", "confirm"]);
    expect(store().sessions).toHaveLength(1);
    expect(store().sessions[0]?.history).toHaveLength(5);
  });

  it("plans without the tools that can change anything, even in full access", async () => {
    const plan = { intent: "plan", runtimeMode: "full-access" } as const;
    await send(use("write_file", { path: "a.ts", content: "x" }), plan);
    expect(reply()).toBe("write_file unavailable");
    expect(store().launches[0]?.slice(2, 5)).toEqual(["--approval-mode", "confirm", "--exclude-tools"]);
    for (const tool of ["write_file", "run_command", "workflow", "agent_send", "cron_create"]) {
      expect(store().launches[0]?.[5]?.split(",")).toContain(tool);
    }
  });

  it("lists models once per probe session and selects them with the right thinking level", async () => {
    await refreshStepcodeCatalog();
    await discoverStepcodeModels(dir);
    expect(store().sessions).toHaveLength(1);
    expect(modelsFor("stepcode").map(({ id, name }) => [id, name])).toEqual([
      ["stepcode:step/step-5", "step-5"],
      ["stepcode:step/step-3.7-flash", "step-3.7-flash"],
    ]);
    await send("one", { model: "stepcode:step/step-5", modelSettings: { effort: "high" } });
    await send("two", { model: "stepcode:step/step-3.7-flash", modelSettings: { effort: "high" } });
    expect(reply()).toBe("turn 1 on step-5/high|turn 2 on step-3.7-flash/off");
    await send("three", { model: "stepcode:step/retired" });
    expect(events).toContainEqual(
      expect.objectContaining({ type: "status", text: expect.stringContaining("step/retired") }),
    );
  });

  it("resumes a saved conversation and says so when it is gone", async () => {
    await send("one");
    const saved = store().sessions[0]!.id;
    await step.forgetStepcodeSession("thread");
    step.bindStepcodeSession("thread", saved, dir);
    await send("two");
    expect(store().sessions[0]?.history).toEqual(["one", "two"]);

    await step.forgetStepcodeSession("thread");
    step.bindStepcodeSession("thread", "missing", dir);
    await send("three");
    expect(events).toContainEqual(
      expect.objectContaining({ type: "status", text: expect.stringContaining("could not restore") }),
    );
  });

  it("stops a running turn and can continue afterwards", async () => {
    const turn = send("WAIT");
    await vi.waitFor(() => expect(store().sessions[0]?.history).toEqual(["WAIT"]));
    await step.cancelStepcodeTurn("thread");
    await turn;
    await send("next");
    expect(reply()).toBe("turn 2 on step-5/low");
  });

  it("points at step login when the account is signed out", async () => {
    await expect(send("SIGNED OUT")).rejects.toThrow("Run `step login`");
  });

  it("explains an account without a Step Plan", async () => {
    await expect(send("NO PLAN")).rejects.toThrow("has no active Step Plan");
  });
});
