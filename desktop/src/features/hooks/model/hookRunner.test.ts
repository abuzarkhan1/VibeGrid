import { describe, expect, it, vi } from "vitest";
import type { HookBackend } from "./hookBackend";
import {
  buildHookRequest,
  parseHookDecision,
  runHookCommand,
} from "./hookRunner";
import type {
  HookCommandRequest,
  HookCommandResult,
  HookDefinition,
  HookPayload,
} from "./types";

const hook: HookDefinition = {
  id: "audit",
  event: "tool.request",
  command: "echo audit",
  timeoutMs: 2500,
  mode: "gate",
};

const payload: HookPayload = {
  event: "tool.request",
  hookId: "audit",
  workspace: "/repo",
  cwd: "/repo",
  sessionId: "s1",
  provider: "codex",
  timestamp: 1234,
  data: { phase: "started" },
};

function result(overrides: Partial<HookCommandResult> = {}): HookCommandResult {
  return {
    ok: true,
    exitCode: 0,
    stdout: "",
    stderr: "",
    timedOut: false,
    durationMs: 12,
    ...overrides,
  };
}

function backend(run: HookBackend["run"]): HookBackend {
  return {
    loadWorkspaceConfig: async () => null,
    saveWorkspaceConfig: async () => undefined,
    run,
  };
}

describe("buildHookRequest", () => {
  it("passes event context through env and JSON stdin", () => {
    const request = buildHookRequest(hook, payload);
    expect(request.command).toBe("echo audit");
    expect(request.cwd).toBe("/repo");
    expect(request.timeoutMs).toBe(2500);
    expect(request.env).toEqual({
      VIBEGRID_HOOK_EVENT: "tool.request",
      VIBEGRID_HOOK_ID: "audit",
      VIBEGRID_HOOK_WORKSPACE: "/repo",
      VIBEGRID_HOOK_CWD: "/repo",
      VIBEGRID_HOOK_SESSION_ID: "s1",
      VIBEGRID_HOOK_PROVIDER: "codex",
    });
    expect(JSON.parse(request.stdin)).toEqual(payload);
  });

  it("clamps missing and oversized timeouts", () => {
    expect(buildHookRequest({ ...hook, timeoutMs: undefined }, payload).timeoutMs).toBe(
      5000,
    );
    expect(buildHookRequest({ ...hook, timeoutMs: 999_999 }, payload).timeoutMs).toBe(
      60_000,
    );
  });
});

describe("parseHookDecision", () => {
  it("reads a whole-object decision and a trailing JSON line", () => {
    expect(
      parseHookDecision('{"decision":"deny","reason":"blocked by policy"}'),
    ).toEqual({ decision: "deny", reason: "blocked by policy" });
    expect(
      parseHookDecision(
        'log line\n{"decision":"modify","promptSuffix":"\\nBe careful."}',
      ),
    ).toEqual({ decision: "modify", promptSuffix: "\nBe careful." });
    expect(parseHookDecision("")).toBeNull();
    expect(parseHookDecision("plain text")).toBeNull();
    expect(parseHookDecision("{not json")).toBeNull();
    expect(parseHookDecision('{"decision":"maybe"}')).toBeNull();
  });
});

describe("runHookCommand", () => {
  it("maps a successful run to an ok record", async () => {
    const run = vi.fn(async () =>
      result({ stdout: '{"decision":"allow"}', durationMs: 9 }),
    );
    const { record, decision } = await runHookCommand(
      hook,
      payload,
      backend(run),
      { now: () => 100 },
    );
    expect(run).toHaveBeenCalledTimes(1);
    expect(record).toMatchObject({
      hookId: "audit",
      event: "tool.request",
      sessionId: "s1",
      status: "ok",
      durationMs: 9,
      timestamp: 100,
    });
    expect(record.message).toBeUndefined();
    expect(decision).toEqual({ decision: "allow" });
  });

  it("logs nonzero exits with stderr as the message", async () => {
    const { record } = await runHookCommand(
      hook,
      payload,
      backend(async () =>
        result({ ok: false, exitCode: 2, stderr: "no writes allowed" }),
      ),
    );
    expect(record.status).toBe("failed");
    expect(record.message).toBe("no writes allowed");
  });

  it("reports timeouts from the backend", async () => {
    const { record, result: commandResult } = await runHookCommand(
      hook,
      payload,
      backend(async () =>
        result({
          ok: false,
          exitCode: null,
          timedOut: true,
          error: "Hook timed out after 2500 ms",
        }),
      ),
    );
    expect(record.status).toBe("timeout");
    expect(record.message).toBe("Hook timed out after 2500 ms");
    expect(commandResult.timedOut).toBe(true);
  });

  it("enforces a JS timeout guard when the backend hangs", async () => {
    const never = new Promise<HookCommandResult>(() => undefined);
    const run = vi.fn(() => never);
    const { record, result: commandResult } = await runHookCommand(
      { ...hook, timeoutMs: 50 },
      payload,
      backend(run),
      { now: () => 100, graceMs: 10 },
    );
    expect(record.status).toBe("timeout");
    expect(commandResult.timedOut).toBe(true);
    expect(record.durationMs).toBe(0);
  });

  it("turns backend rejections into failed records instead of throwing", async () => {
    const { record } = await runHookCommand(
      hook,
      payload,
      backend(async () => {
        throw new Error("hooks_run unavailable");
      }),
    );
    expect(record.status).toBe("failed");
    expect(record.message).toBe("hooks_run unavailable");
  });
});
