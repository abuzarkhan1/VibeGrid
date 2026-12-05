import { describe, expect, it, vi } from "vitest";

const browserMcpServer = vi.hoisted(() => vi.fn());
vi.mock("../../../platform/tauri/browser", () => ({ browserMcpServer }));

const { acpBrowserServers } = await import("./acp");

describe("ACP browser servers", () => {
  it("maps the descriptor environment into the ACP shape", async () => {
    browserMcpServer.mockResolvedValue({
      name: "vibegrid-browser",
      command: "/opt/vibegrid-bridge",
      args: ["mcp"],
      env: {
        VIBEGRID_RENDEZVOUS: "/tmp/browser-bridge.json",
        VIBEGRID_SESSION_ID: "session-a",
      },
    });

    await expect(acpBrowserServers("session-a")).resolves.toEqual([
      {
        name: "vibegrid-browser",
        command: "/opt/vibegrid-bridge",
        args: ["mcp"],
        env: [
          { name: "VIBEGRID_RENDEZVOUS", value: "/tmp/browser-bridge.json" },
          { name: "VIBEGRID_SESSION_ID", value: "session-a" },
        ],
      },
    ]);
    expect(browserMcpServer).toHaveBeenCalledWith("session-a");
  });

  it("starts the session without the browser when the descriptor fails", async () => {
    browserMcpServer.mockRejectedValue(new Error("Bridge is not running"));

    await expect(acpBrowserServers("session-a")).resolves.toEqual([]);
  });
});
