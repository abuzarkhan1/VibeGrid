// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const { adoptChatWorkspace, chatWorkspaceCwd, needsChatWorkspace } = await import(
  "./chatWorkspace"
);

afterEach(() => {
  invoke.mockReset();
  vi.resetModules();
});

describe("needsChatWorkspace", () => {
  it("is true only for a chat with no project", () => {
    expect(needsChatWorkspace("")).toBe(true);
    expect(needsChatWorkspace("  ")).toBe(true);
    expect(needsChatWorkspace("~")).toBe(true);
    expect(needsChatWorkspace("/Users/me/app")).toBe(false);
    expect(needsChatWorkspace("remote://env/home/me/app")).toBe(false);
  });
});

describe("chatWorkspaceCwd", () => {
  it("asks the host once per session and reuses the answer", async () => {
    invoke.mockResolvedValue("/data/chats/session-1");
    const first = await chatWorkspaceCwd("session-1");
    const second = await chatWorkspaceCwd("session-1");
    expect(first).toBe("/data/chats/session-1");
    expect(second).toBe(first);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("chat_workspace", { sessionId: "session-1" });
  });

  it("retries allocation after a transient host failure", async () => {
    invoke.mockRejectedValueOnce(new Error("disk unavailable"))
      .mockResolvedValueOnce("/data/chats/retry");
    expect(await chatWorkspaceCwd("retry")).toBeNull();
    expect(await chatWorkspaceCwd("retry")).toBe("/data/chats/retry");
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it("reports no workspace when the host cannot place the chat", async () => {
    invoke.mockRejectedValue(new Error("nope"));
    expect(await chatWorkspaceCwd("session-2")).toBeNull();
  });
});

describe("a chat on another computer", () => {
  it("never gets a folder on this machine", async () => {
    // The remote tab store binds a tab to a host session; that session runs on
    // the machine that owns it, so a local chat folder would be a path nothing
    // over there can read.
    localStorage.setItem(
      "vibegrid.remote-tabs.v2",
      JSON.stringify({ "tab-1": "remote-session-1" }),
    );
    expect(await chatWorkspaceCwd("remote-session-1")).toBeNull();
    expect(invoke).not.toHaveBeenCalled();

    const update = vi.fn();
    adoptChatWorkspace("remote-session-1", update);
    await Promise.resolve();
    await Promise.resolve();
    expect(update).not.toHaveBeenCalled();
  });

  it("still places a local chat whose tab is not remote", async () => {
    localStorage.setItem(
      "vibegrid.remote-tabs.v2",
      JSON.stringify({ "tab-1": "remote-session-1" }),
    );
    invoke.mockResolvedValue("/data/chats/local-1");
    expect(await chatWorkspaceCwd("local-1")).toBe("/data/chats/local-1");
  });
});

describe("adoptChatWorkspace", () => {
  it("points the session at its own folder", async () => {
    invoke.mockResolvedValue("/data/chats/session-3");
    const update = vi.fn();
    adoptChatWorkspace("session-3", update);
    await vi.waitFor(() => expect(update).toHaveBeenCalledWith("session-3", "/data/chats/session-3"));
  });

  it("leaves the session alone when there is no folder", async () => {
    invoke.mockRejectedValue(new Error("nope"));
    const update = vi.fn();
    adoptChatWorkspace("session-4", update);
    await Promise.resolve();
    await Promise.resolve();
    expect(update).not.toHaveBeenCalled();
  });
});
