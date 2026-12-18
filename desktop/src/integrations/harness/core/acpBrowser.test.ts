import { describe, expect, it, vi } from "vitest";

const browserMcpServer = vi.hoisted(() => vi.fn());
const canvasMcpServer = vi.hoisted(() => vi.fn());
vi.mock("../../../platform/tauri/browser", () => ({ browserMcpServer }));
vi.mock("../../../features/canvas/model/canvasApi", () => ({ canvasMcpServer }));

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
    canvasMcpServer.mockResolvedValue({
      name: "vibegrid_canvas",
      command: "/opt/VibeGrid",
      args: ["canvas-mcp"],
      env: {
        VIBEGRID_CANVAS_SESSION: "session-a",
        VIBEGRID_CANVAS_ENDPOINT: "127.0.0.1:9",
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
      {
        name: "vibegrid_canvas",
        command: "/opt/VibeGrid",
        args: ["canvas-mcp"],
        env: [
          { name: "VIBEGRID_CANVAS_SESSION", value: "session-a" },
          { name: "VIBEGRID_CANVAS_ENDPOINT", value: "127.0.0.1:9" },
        ],
      },
    ]);
    expect(browserMcpServer).toHaveBeenCalledWith("session-a");
    expect(canvasMcpServer).toHaveBeenCalledWith("session-a");
  });

  it("starts the session without the browser when the descriptor fails", async () => {
    browserMcpServer.mockRejectedValue(new Error("Bridge is not running"));
    canvasMcpServer.mockRejectedValue(new Error("Bridge is not running"));

    await expect(acpBrowserServers("session-a")).resolves.toEqual([]);
  });

  it("omits the canvas server when the Design Canvas flag is off", async () => {
    const values = new Map<string, string>([["vibegrid.canvasEnabled", "0"]]);
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
      removeItem: (key: string) => {
        values.delete(key);
      },
    });
    try {
      browserMcpServer.mockResolvedValue({
        name: "vibegrid-browser",
        command: "/opt/vibegrid-bridge",
        args: ["mcp"],
        env: { VIBEGRID_SESSION_ID: "session-a" },
      });
      canvasMcpServer.mockClear();

      const servers = await acpBrowserServers("session-a");
      expect(servers.map((server) => server.name)).toEqual(["vibegrid-browser"]);
      expect(canvasMcpServer).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps the browser server when only the canvas descriptor fails", async () => {
    browserMcpServer.mockResolvedValue({
      name: "vibegrid-browser",
      command: "/opt/vibegrid-bridge",
      args: ["mcp"],
      env: { VIBEGRID_SESSION_ID: "session-a" },
    });
    canvasMcpServer.mockRejectedValue(new Error("Bridge is not running"));

    const servers = await acpBrowserServers("session-a");
    expect(servers.map((server) => server.name)).toEqual(["vibegrid-browser"]);
  });
});
