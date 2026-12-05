// @vitest-environment happy-dom
// Purpose: hold the remote project poll to the ids it must use. A project path
//          names an environment; a request is addressed to the connection that
//          reaches it. Mixing the two is silent — the request simply fails — so
//          the poll is exercised here against the real hook and the real
//          transport boundary (Tauri's `invoke`), not a stubbed module.
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invoke(...args),
}));

const announce = vi.fn(async () => {});
vi.mock("./remoteAnnouncements", () => ({
  announceSettledTurns: (...args: unknown[]) => announce(...args),
}));

const refreshFolders = vi.fn(async () => {});
vi.mock("../../projects/model/remoteProjectFolders", () => ({
  refreshRemoteProjectFolders: (...args: unknown[]) => refreshFolders(...args),
}));

/** A fresh copy of the module state, so "once per app run" means this test. */
async function load() {
  vi.resetModules();
  const connections = await import("./connections");
  const projects = await import("./remoteProjects");
  return { ...connections, ...projects };
}

let hook: Awaited<ReturnType<typeof load>>;

const PROJECT = "remote://env-1/home/me/app";
const MACHINE = {
  id: "connection-uuid",
  name: "studio",
  endpoint: "https://studio.example.com",
  environmentId: "env-1",
  kind: "tunnel" as const,
  ssh: null,
};

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  hook = await load();
  invoke.mockReset();
  announce.mockClear();
  refreshFolders.mockClear();
  localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  hook.rememberRemoteProject("env-1", {
    id: "host-project",
    cwd: "/home/me/app",
    name: "app",
  });
  invoke.mockImplementation(async (command: string, args?: { method?: string }) => {
    if (command === "remote_machines") return [MACHINE];
    if (args?.method === "sessions.list") return [];
    if (args?.method === "projects.list") return [];
    return {};
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

function mount(project: string, enabled = true) {
  function Probe() {
    const state = hook.useRemoteProjectSessions(project, enabled);
    // The tree has to change when the hook answers, so act() flushes the work.
    useEffect(() => {}, [state.loaded, state.sessions]);
    return null;
  }
  act(() => root.render(createElement(Probe)));
}

/** Waits for the poll's promises to settle inside React's act boundary. */
const settle = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

it("asks the environment for its folder list, not the connection it reaches", async () => {
  mount(PROJECT);
  await settle();
  // The two ids are different strings and only one of them names the project's
  // environment. Passing the connection's id here fails every poll, forever.
  expect(refreshFolders).toHaveBeenCalledWith("env-1");
  expect(refreshFolders).not.toHaveBeenCalledWith(MACHINE.id);
});

it("addresses the conversation list to the connection", async () => {
  mount(PROJECT);
  await settle();
  const list = invoke.mock.calls.find(([, args]) => args?.method === "sessions.list");
  expect(list?.[1]).toMatchObject({
    machineId: MACHINE.id,
    params: { projectId: "host-project" },
  });
});

it("announces a settle against the connection that reported it", async () => {
  invoke.mockImplementation(async (command: string, args?: { method?: string }) => {
    if (command === "remote_machines") return [MACHINE];
    if (args?.method === "sessions.list")
      return [
        {
          id: "s1",
          title: "Thread",
          harness: "codex",
          cwd: "/home/me/app",
          model: "codex:gpt-5",
          status: "idle",
          revision: 2,
          updatedAt: Date.now() - 1_000,
          projectId: "host-project",
        },
      ];
    return {};
  });
  mount(PROJECT);
  await settle();
  expect(announce).toHaveBeenCalledWith(
    expect.objectContaining({ machineId: MACHINE.id }),
  );
});

it("reads the folder list once per environment, however many projects show", async () => {
  mount(PROJECT);
  await settle();
  act(() => root.unmount());
  root = createRoot(container);
  mount(PROJECT);
  await settle();
  expect(refreshFolders).toHaveBeenCalledTimes(1);
});

it("stays quiet for a project that is not on another computer", async () => {
  mount("/work/local");
  await settle();
  expect(refreshFolders).not.toHaveBeenCalled();
  expect(invoke).not.toHaveBeenCalled();
});
