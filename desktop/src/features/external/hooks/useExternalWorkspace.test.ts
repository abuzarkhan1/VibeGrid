// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useExternalWorkspace } from "./useExternalWorkspace";
import type { ExternalRequest } from "../../../platform/tauri/externalAccess";
import type { Session } from "../../sessions/model/session";

const desktop = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: desktop.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: desktop.listen }));

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function session(
  id: string,
  cwd: string,
  extra: Partial<Session> = {},
): Session {
  return {
    id,
    cwd,
    title: `Thread ${id}`,
    harness: "claude",
    model: "sonnet",
    modelSettings: {},
    runtimeMode: "default",
    blocks: [
      { id: `${id}-1`, role: "user", text: "Fix the build" },
      { id: `${id}-2`, role: "assistant", text: "Build fixed." },
    ],
    ...extra,
  } as unknown as Session;
}

const integration = {
  id: "int-1",
  name: "Phone",
  projectIds: ["/work/alpha"],
  scopes: ["projects:read", "tasks:create", "tasks:reply", "checkout:path"],
  state: "paired",
  stateLabel: "Paired",
  createdAt: 1,
  expiresAt: 2,
  lastUsedAt: null,
};

let sessions: Session[] = [];
const command = vi.fn();

function Probe() {
  useExternalWorkspace({ sessions, command });
  return null;
}

describe("external workspace responder", () => {
  let root: ReturnType<typeof createRoot>;
  let request: (event: { payload: ExternalRequest }) => void;
  const flush = () =>
    act(async () => {
      for (let i = 0; i < 12; i++) await Promise.resolve();
    });
  const send = (
    method: string,
    args: Record<string, unknown> = {},
    overrides: Partial<ExternalRequest> = {},
  ) =>
    request({
      payload: {
        id: `call-${method}`,
        commandId: `command-${method}`,
        method,
        params: {
          tool: method,
          arguments: args,
          integrationId: "int-1",
          deferredProject: false,
          ...overrides.params,
        },
        ...overrides,
      },
    });
  const reply = () =>
    desktop.invoke.mock.calls.find(([name]) => name === "external_respond")?.[1];

  beforeEach(() => {
    vi.clearAllMocks();
    sessions = [
      session("thread-1", "/work/alpha"),
      session("thread-2", "/work/beta"),
    ];
    command.mockImplementation(async (method: string) =>
      method === "session.start"
        ? { sessionId: "created-thread" }
        : { sessionId: "thread-1" },
    );
    desktop.invoke.mockImplementation(async (name: string) => {
      if (name === "external_integrations") return [integration];
      if (name === "external_respond") return true;
      return undefined;
    });
    desktop.listen.mockImplementation(
      async (event: string, handler: typeof request) => {
        if (event === "vibegrid-external-request") request = handler;
        return () => {};
      },
    );
    root = createRoot(document.createElement("div"));
    act(() => root.render(createElement(Probe)));
  });

  afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
  });

  it("lists only allowed projects", async () => {
    send("vibegrid_list_projects");
    await flush();
    expect(reply()).toEqual({
      id: "call-vibegrid_list_projects",
      response: {
        ok: true,
        result: {
          projects: [{ id: "/work/alpha", name: "alpha", threadCount: 1 }],
        },
      },
    });
  });

  it("lists threads for allowed projects only and filters by project", async () => {
    send("vibegrid_list_threads");
    await flush();
    let response = reply()?.response as {
      result: { threads: { id: string; projectId: string }[] };
    };
    expect(response.result.threads.map((thread) => thread.id)).toEqual([
      "thread-1",
    ]);

    desktop.invoke.mockClear();
    desktop.listen.mockClear();
    act(() => root.unmount());
    root = createRoot(document.createElement("div"));
    act(() => root.render(createElement(Probe)));
    send("vibegrid_list_threads", { projectId: "/work/beta" });
    await flush();
    response = reply()?.response as {
      result: { threads: { id: string }[] };
    };
    expect(
      desktop.invoke.mock.calls.find(([name]) => name === "external_respond"),
    ).toBeTruthy();
    expect(response.result.threads).toEqual([]);
  });

  it("reads a thread as role-tagged messages", async () => {
    send("vibegrid_read_thread", { threadId: "thread-1" });
    await flush();
    expect(reply()).toEqual({
      id: "call-vibegrid_read_thread",
      response: {
        ok: true,
        result: {
          threadId: "thread-1",
          projectId: "/work/alpha",
          title: "Thread thread-1",
          status: "idle",
          messages: ["user: Fix the build", "assistant: Build fixed."],
        },
      },
    });
  });

  it("refuses a thread outside the allowlist", async () => {
    send("vibegrid_read_thread", { threadId: "thread-2" });
    await flush();
    expect(reply()).toEqual({
      id: "call-vibegrid_read_thread",
      response: {
        ok: false,
        error: "That thread's project is not allowed.",
      },
    });
  });

  it("creates a task through the shared command dispatcher", async () => {
    send("vibegrid_create_task", {
      projectId: "/work/alpha",
      prompt: "Fix the build",
    });
    await flush();
    expect(command).toHaveBeenCalledWith(
      "session.start",
      {
        projectId: encodeURIComponent("/work/alpha"),
        sessionId: expect.any(String),
        text: "Fix the build",
      },
      "command-vibegrid_create_task",
    );
    expect(reply()).toEqual({
      id: "call-vibegrid_create_task",
      response: {
        ok: true,
        result: { threadId: "created-thread", projectId: "/work/alpha" },
      },
    });
  });

  it("refuses a task in a project outside the allowlist", async () => {
    send("vibegrid_create_task", {
      projectId: "/work/beta",
      prompt: "Fix the build",
    });
    await flush();
    expect(command).not.toHaveBeenCalled();
    expect(reply()?.response).toEqual({
      ok: false,
      error: "That project is not allowed.",
    });
  });

  it("replies through the shared command dispatcher", async () => {
    send("vibegrid_reply", { threadId: "thread-1", prompt: "Thanks" });
    await flush();
    expect(command).toHaveBeenCalledWith(
      "conversation.send",
      { conversationId: "thread-1", text: "Thanks" },
      "command-vibegrid_reply",
    );
    expect(reply()?.response).toEqual({
      ok: true,
      result: { threadId: "thread-1" },
    });
  });

  it("rejects a reply without the advertised prompt field", async () => {
    send("vibegrid_reply", { threadId: "thread-1", message: "Thanks" });
    await flush();
    expect(command).not.toHaveBeenCalled();
    expect(reply()?.response).toEqual({
      ok: false,
      error: "Enter a message.",
    });
  });

  it("checks a task that is already idle without waiting", async () => {
    send("vibegrid_wait_for_task", { threadId: "thread-1" });
    await flush();
    expect(reply()?.response).toEqual({
      ok: true,
      result: { threadId: "thread-1", status: "done" },
    });
  });

  it("keeps waiting until the shared 25-second budget expires", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    sessions = [session("thread-1", "/work/alpha", { busy: true })];
    act(() => root.render(createElement(Probe)));
    send("vibegrid_wait_for_task", { threadId: "thread-1" });
    await flush();
    expect(reply()).toBeUndefined();
    await act(async () => vi.advanceTimersByTimeAsync(24_999));
    expect(reply()).toBeUndefined();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(reply()?.response).toEqual({
      ok: true,
      result: { threadId: "thread-1", status: "timeout" },
    });
  });

  it("returns the checkout path for an allowed project", async () => {
    send("vibegrid_checkout_path", { projectId: "/work/alpha" });
    await flush();
    expect(reply()?.response).toEqual({
      ok: true,
      result: { path: "/work/alpha" },
    });
  });

  it("describes the connection in the overview", async () => {
    send("vibegrid_overview");
    await flush();
    expect(reply()?.response).toEqual({
      ok: true,
      result: {
        app: "VibeGrid",
        connected: true,
        projects: ["alpha"],
      },
    });
  });

  it("rejects an unknown tool", async () => {
    send("vibegrid_delete_everything");
    await flush();
    expect(reply()?.response).toEqual({
      ok: false,
      error: "Unsupported tool vibegrid_delete_everything.",
    });
  });
});
