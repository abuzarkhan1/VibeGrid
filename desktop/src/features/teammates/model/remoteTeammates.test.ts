// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  openRemoteTeammateChat,
  openRemoteTeammateTarget,
  remoteTeammateErrorMessage,
  type RemoteTeammateSessionTarget,
} from "./remoteTeammates";
import { TEAMMATE_REMOTE_SESSION_EVENT } from "./teammateUiBus";

const target: RemoteTeammateSessionTarget = {
  sessionId: "remote-sess-1",
  environmentId: "env-remote-1",
  cwd: "/srv/app",
  projectId: "rp-1",
  projectCwd: "/srv/app",
  projectName: "app",
};

describe("remoteTeammates", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("formats host rejection strings and maps unsupported-host errors to upgrade guidance", () => {
    expect(
      remoteTeammateErrorMessage(
        new Error("Error: Host rejected request: Teammate not found (HTTP 400)"),
      ),
    ).toBe("Teammate not found");
    expect(
      remoteTeammateErrorMessage(new Error("Unsupported host method teammates.snapshot")),
    ).toMatch(/doesn't support Crew yet/);
    expect(remoteTeammateErrorMessage(new Error(""))).toMatch(/didn't answer/);
  });

  it("remembers the remote project in localStorage and emits remote session event", () => {
    const rememberProject = vi.fn();
    const emitOpen = vi.fn();
    openRemoteTeammateTarget(target, { rememberProject, emitOpen });
    expect(rememberProject).toHaveBeenCalledWith("env-remote-1", {
      id: "rp-1",
      cwd: "/srv/app",
      name: "app",
    });
    expect(emitOpen).toHaveBeenCalledWith({
      environmentId: "env-remote-1",
      remoteSessionId: "remote-sess-1",
      project: { id: "rp-1", cwd: "/srv/app", name: "app" },
    });

    const received: unknown[] = [];
    const handler = (e: Event) => received.push((e as CustomEvent).detail);
    window.addEventListener(TEAMMATE_REMOTE_SESSION_EVENT, handler);
    try {
      openRemoteTeammateTarget(target);
      expect(received).toHaveLength(1);
      expect(localStorage.getItem("vibegrid.remote-projects.v2")).toContain("env-remote-1");
    } finally {
      window.removeEventListener(TEAMMATE_REMOTE_SESSION_EVENT, handler);
    }
  });

  it("openRemoteTeammateChat calls teammates.session_ensure and opens the returned target", async () => {
    const request = vi.fn(async () => target);
    const emitOpen = vi.fn();
    const rememberProject = vi.fn();
    const result = await openRemoteTeammateChat("machine-7", { id: "tm-9" }, { request, emitOpen, rememberProject });
    expect(result).toEqual(target);
    expect(request).toHaveBeenCalledWith("machine-7", "teammates.session_ensure", { id: "tm-9" });
    expect(emitOpen).toHaveBeenCalledTimes(1);
  });
});
