// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

const remoteRequest = vi.fn();
const remoteSessionFor = vi.fn();
const machineIdForEnvironment = vi.fn();
vi.mock("../../connections/model/connections", () => ({
  machineIdForEnvironment: (id: string) => machineIdForEnvironment(id),
  remoteRequest: (...args: unknown[]) => remoteRequest(...args),
  remoteSessionFor: (shellId: string) => remoteSessionFor(shellId),
}));

import {
  sessionRunsRemotely,
  stopSessionBackgroundTask,
} from "./backgroundTaskStop";

const LOCAL = { id: "s1", cwd: "/repo/web", worktreeCwd: undefined };
const REMOTE = {
  id: "s2",
  cwd: "remote://machine-1/repos/web",
  worktreeCwd: undefined,
};

beforeEach(() => {
  remoteSessionFor.mockReset().mockReturnValue(undefined);
  machineIdForEnvironment.mockReset().mockImplementation(async (id: string) => `connection-${id}`);
});

describe("stopSessionBackgroundTask", () => {
  it("stops a local task in this desktop's own adapter", async () => {
    const local = vi.fn().mockResolvedValue(undefined);
    remoteRequest.mockReset();
    const result = await stopSessionBackgroundTask(LOCAL, "task-1", local);
    expect(result).toEqual({ stopped: true });
    expect(local).toHaveBeenCalledWith("s1", "task-1");
    expect(remoteRequest).not.toHaveBeenCalled();
  });

  it("asks the connected machine that owns a remote task", async () => {
    const local = vi.fn().mockResolvedValue(undefined);
    remoteRequest.mockReset().mockResolvedValue({ stopped: true });
    const result = await stopSessionBackgroundTask(REMOTE, "task-2", local);
    expect(result).toEqual({ stopped: true });
    expect(local).not.toHaveBeenCalled();
    expect(remoteRequest).toHaveBeenCalledWith("connection-machine-1", "tasks.stop", {
      sessionId: "s2",
      taskId: "task-2",
    });
  });

  it("prefers the worktree path, which is where the process runs", async () => {
    remoteRequest.mockReset().mockResolvedValue({ stopped: true });
    const result = await stopSessionBackgroundTask(
      { ...LOCAL, worktreeCwd: "remote://machine-2/repos/web-wt" },
      "task-3",
      vi.fn(),
    );
    expect(result.stopped).toBe(true);
    expect(remoteRequest).toHaveBeenCalledWith("connection-machine-2", "tasks.stop", {
      sessionId: "s1",
      taskId: "task-3",
    });
  });

  it("reports a refused host stop instead of swallowing it", async () => {
    remoteRequest
      .mockReset()
      .mockRejectedValue(new Error("claude does not stop background tasks here"));
    const result = await stopSessionBackgroundTask(REMOTE, "task-4", vi.fn());
    expect(result.stopped).toBe(false);
    expect(result.reason).toContain("does not stop background tasks");
  });

  it("reports a refused local stop too", async () => {
    const local = vi.fn().mockRejectedValue(new Error("task already gone"));
    remoteRequest.mockReset();
    const result = await stopSessionBackgroundTask(LOCAL, "task-5", local);
    expect(result).toEqual({ stopped: false, reason: "task already gone" });
  });
});

describe("sessionRunsRemotely", () => {
  it("reads the remote path prefix of whichever folder runs the work", () => {
    expect(sessionRunsRemotely(LOCAL)).toBe(false);
    expect(sessionRunsRemotely(REMOTE)).toBe(true);
    expect(
      sessionRunsRemotely({ ...LOCAL, worktreeCwd: REMOTE.cwd }),
    ).toBe(true);
    // A session that has not picked a folder yet is not a remote one.
    expect(sessionRunsRemotely({ id: "s3", cwd: "" })).toBe(false);
  });
});

describe("stop lands on the conversation the host knows", () => {
  it("names the host's own session id, not this window's tab id", async () => {
    remoteRequest.mockReset().mockResolvedValue({ stopped: true });
    remoteSessionFor.mockReturnValue("host-77");
    const result = await stopSessionBackgroundTask(REMOTE, "task-9", vi.fn());
    expect(result).toEqual({ stopped: true });
    expect(remoteRequest).toHaveBeenCalledWith("connection-machine-1", "tasks.stop", {
      sessionId: "host-77",
      taskId: "task-9",
    });
  });

  it("reports an adapter that could not find the task instead of success", async () => {
    remoteRequest.mockReset();
    const local = vi.fn().mockResolvedValue(false);
    const result = await stopSessionBackgroundTask(LOCAL, "gone", local);
    expect(result).toEqual({
      stopped: false,
      reason: "That task is no longer running.",
    });
  });

  it("refuses a remote path that names no machine", async () => {
    remoteRequest.mockReset();
    const result = await stopSessionBackgroundTask(
      { id: "s3", cwd: "remote://machine", worktreeCwd: undefined },
      "task-3",
      vi.fn(),
    );
    expect(result.stopped).toBe(false);
    expect(result.reason).toMatch(/no machine/i);
    expect(remoteRequest).not.toHaveBeenCalled();
  });
});
