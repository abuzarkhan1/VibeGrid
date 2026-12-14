import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  startHeadless: vi.fn(),
  stopRun: vi.fn(),
  run: vi.fn(),
}));
const { invoke, startHeadless, stopRun, run } = mocks;

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mocks.invoke(...args),
}));

vi.mock("./orchestration", () => ({
  orchestrator: {
    startHeadless: (...args: unknown[]) => mocks.startHeadless(...args),
    stopRun: (...args: unknown[]) => mocks.stopRun(...args),
    run: (...args: unknown[]) => mocks.run(...args),
  },
}));

import {
  HEADLESS_ACTIONS,
  HEADLESS_READ_ONLY_ACTIONS,
  createHeadlessRun,
  listHeadlessRuns,
  revokeHeadlessRun,
} from "./headlessOrchestration";

const grant = {
  runId: "run-1",
  namespace: "vibegrid-headless",
  endpoint: "http://127.0.0.1:43123",
  token: "secret-token",
  workspaceRoot: "/repo",
  additionalRoots: [],
  actions: [...HEADLESS_READ_ONLY_ACTIONS],
  timeoutSeconds: 3600,
  expiresInSeconds: 3600,
  attached: false,
};

beforeEach(() => {
  invoke.mockReset();
  startHeadless.mockReset();
  stopRun.mockReset();
  run.mockReset();
});

describe("headless orchestration helpers", () => {
  it("creates a credential and binds it to a headless run", async () => {
    invoke.mockResolvedValueOnce(grant);
    const info = await createHeadlessRun({
      cwd: "/repo",
      allowedHarnesses: ["codex"],
      maxWorkers: 2,
      actions: [...HEADLESS_READ_ONLY_ACTIONS],
      timeoutSeconds: 600,
    });
    expect(invoke).toHaveBeenCalledWith("control_headless_create", {
      cwd: "/repo",
      runId: null,
      additionalRoots: null,
      actions: ["list", "get", "wait"],
      timeoutSeconds: 600,
    });
    expect(startHeadless).toHaveBeenCalledWith("run-1", "/repo", ["codex"], 2);
    expect(info).toBe(grant);
  });

  it("revokes the credential if the orchestration run fails to start", async () => {
    invoke.mockResolvedValueOnce(grant);
    invoke.mockResolvedValueOnce({ runId: "run-1", revoked: true });
    startHeadless.mockRejectedValueOnce(new Error("Choose installed worker harnesses"));
    await expect(
      createHeadlessRun({
        cwd: "/repo",
        allowedHarnesses: ["claude"],
        maxWorkers: 1,
      }),
    ).rejects.toThrow("Choose installed worker harnesses");
    expect(invoke).toHaveBeenLastCalledWith("control_headless_revoke", {
      runId: "run-1",
    });
  });

  it("lists headless runs and tolerates an empty response", async () => {
    const status = {
      runId: "run-1",
      workspaceRoot: "/repo",
      additionalRoots: [],
      actions: ["list"],
      attached: false,
      workers: [],
      remainingSeconds: 120,
    };
    invoke.mockResolvedValueOnce([status]);
    await expect(listHeadlessRuns("run-1")).resolves.toEqual([status]);
    expect(invoke).toHaveBeenCalledWith("control_headless_status", {
      runId: "run-1",
    });
    invoke.mockResolvedValueOnce(undefined);
    await expect(listHeadlessRuns()).resolves.toEqual([]);
  });

  it("revokes a headless run and stops the bound local run", async () => {
    invoke.mockResolvedValueOnce({
      runId: "run-1",
      revoked: true,
      releasedSessions: [],
    });
    run.mockReturnValueOnce({ leadId: "run-1", headless: true });
    await expect(revokeHeadlessRun("run-1")).resolves.toEqual({
      runId: "run-1",
      revoked: true,
      releasedSessions: [],
    });
    expect(stopRun).toHaveBeenCalledWith("run-1");
  });

  it("does not stop a non-headless run when revoking a grant", async () => {
    invoke.mockResolvedValueOnce({
      runId: "lead",
      revoked: true,
      releasedSessions: [],
    });
    run.mockReturnValueOnce({ leadId: "lead" });
    await revokeHeadlessRun("lead");
    expect(stopRun).not.toHaveBeenCalled();
  });

  it("keeps the headless action roster aligned with the control CLI", () => {
    expect([...HEADLESS_ACTIONS]).toEqual([
      "list",
      "delegate",
      "get",
      "steer",
      "message",
      "retry",
      "cancel",
      "wait",
      "review",
      "finish",
      "respond",
      "answer",
    ]);
  });
});
