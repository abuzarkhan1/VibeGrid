import { expect, it } from "vitest";
import { newSession } from "../../sessions/model/session";
import { shouldPersistSession } from "../../sessions/data/sessionStore";
import type { HostSession } from "./protocol";
import { remoteSessionState } from "./remoteSessionState";

it("keeps a host transcript in normal session state under its local tab ID", () => {
  const shell = newSession("codex", "remote://env/home/me/repo");
  const snapshot = {
    projectId: "project",
    revision: 2,
    status: "idle",
    updatedAt: 1,
    session: {
      ...shell,
      id: "host-session",
      cwd: "/home/me/repo-worktrees/dev",
      title: "Fix the build",
      blocks: [
        { id: "turn", role: "user", text: "Fix it" },
        { id: "plan", role: "plan", text: "Build the fix" },
      ],
    },
  } as HostSession;
  const session = remoteSessionState(shell, snapshot, {
    key: shell.cwd,
    environmentId: "env",
    projectId: "project",
    cwd: "/home/me/repo",
  });
  expect(session).toMatchObject({
    id: shell.id,
    cwd: shell.cwd,
    worktreeCwd: "remote://env/home/me/repo-worktrees/dev",
    title: "Fix the build",
    blocks: snapshot.session.blocks,
  });
  expect(shouldPersistSession(session)).toBe(false);
});

it("carries the host's live background tasks into the app's own session", () => {
  // The dock and the handoff both read `backgroundTaskInfos` off the app's
  // session, so a host snapshot that drops them would make a remote stop
  // unreachable even though the host is tracking the tasks.
  const shell = newSession("claude", "remote://env/home/me/repo");
  const snapshot = {
    projectId: "project",
    revision: 3,
    status: "running",
    updatedAt: 2,
    session: {
      ...shell,
      id: "host-session",
      blocks: [],
      backgroundTaskInfos: [
        {
          id: "b1",
          description: "Wait 30 seconds",
          startedAt: 1,
          status: "running",
        },
      ],
    },
  } as unknown as HostSession;
  const session = remoteSessionState(shell, snapshot, {
    key: shell.cwd,
    environmentId: "env",
    projectId: "project",
    cwd: "/home/me/repo",
  });
  expect(session.id).toBe(shell.id);
  expect(session.backgroundTaskInfos?.map((task) => task.id)).toEqual(["b1"]);
});
