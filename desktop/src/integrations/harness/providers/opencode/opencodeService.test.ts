import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  execChild: vi.fn(),
  registerBrowserSession: vi.fn(),
  canvasRegisterSession: vi.fn(),
  loadCanvasEnabled: vi.fn(() => true),
}));

vi.mock("../../core/child", () => ({
  execChild: mocks.execChild,
}));

vi.mock("../../../../platform/tauri/browser", () => ({
  registerBrowserSession: mocks.registerBrowserSession,
}));

vi.mock("../../../../features/canvas/model/canvasApi", () => ({
  canvasRegisterSession: mocks.canvasRegisterSession,
}));

vi.mock("../../../../features/settings/model/settings", () => ({
  loadCanvasEnabled: mocks.loadCanvasEnabled,
}));

import {
  parseOpenCodeServiceUrl,
  registerOpenCodeBrowser,
  resolveOpenCodeV2Service,
  resolveOpenCodeV2ServiceUrl,
} from "./opencodeService";

describe("OpenCode v2 background service", () => {
  beforeEach(() => {
    mocks.execChild.mockReset();
  });

  it("parses only local service URLs", () => {
    expect(parseOpenCodeServiceUrl("http://127.0.0.1:49374\n")).toBe(
      "http://127.0.0.1:49374",
    );
    expect(parseOpenCodeServiceUrl("http://localhost:4096/")).toBe(
      "http://localhost:4096",
    );
    expect(parseOpenCodeServiceUrl("https://example.com:4096")).toBeNull();
  });

  it("uses an existing background service", async () => {
    mocks.execChild.mockResolvedValue("http://127.0.0.1:49374\n");

    await expect(
      resolveOpenCodeV2ServiceUrl("/opencode", "/repo"),
    ).resolves.toBe("http://127.0.0.1:49374");
    expect(mocks.execChild).toHaveBeenCalledOnce();
    expect(mocks.execChild).toHaveBeenCalledWith(
      "/opencode",
      ["service", "status"],
      "/repo",
      "opencode",
    );
  });

  it("starts the service when it is not running", async () => {
    mocks.execChild
      .mockRejectedValueOnce(new Error("not running"))
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("http://127.0.0.1:49374");

    await expect(
      resolveOpenCodeV2ServiceUrl("/opencode", "/repo"),
    ).resolves.toBe("http://127.0.0.1:49374");
    expect(mocks.execChild.mock.calls.map(([, args]) => args)).toEqual([
      ["service", "status"],
      ["service", "start"],
      ["service", "status"],
    ]);
  });

  it("loads the service password for authenticated API requests", async () => {
    mocks.execChild
      .mockResolvedValueOnce("http://127.0.0.1:49374\n")
      .mockResolvedValueOnce("secret\n");

    await expect(
      resolveOpenCodeV2Service("/opencode", "/repo"),
    ).resolves.toEqual({
      url: "http://127.0.0.1:49374",
      password: "secret",
    });
    expect(mocks.execChild.mock.calls.map(([, args]) => args)).toEqual([
      ["service", "status"],
      ["service", "get", "password"],
    ]);
  });
});

describe("OpenCode browser registration", () => {
  beforeEach(() => {
    mocks.execChild.mockReset();
    mocks.registerBrowserSession.mockReset();
    mocks.canvasRegisterSession.mockReset();
    mocks.canvasRegisterSession.mockResolvedValue(undefined);
    mocks.loadCanvasEnabled.mockReturnValue(true);
  });

  it("registers the pane and the canvas for the session, then reloads the project config", async () => {
    mocks.registerBrowserSession.mockResolvedValue(undefined);
    mocks.execChild.mockResolvedValue("");

    await registerOpenCodeBrowser("/opencode", "/repo", "session-a");

    expect(mocks.registerBrowserSession).toHaveBeenCalledWith(
      "session-a",
      "opencode",
      "/repo",
    );
    expect(mocks.canvasRegisterSession).toHaveBeenCalledWith(
      "session-a",
      "opencode",
      "/repo",
    );
    expect(mocks.execChild).toHaveBeenCalledWith(
      "/opencode",
      ["reload"],
      "/repo",
      "opencode",
    );
  });

  it("skips the canvas entry when Design Canvas is disabled", async () => {
    mocks.registerBrowserSession.mockResolvedValue(undefined);
    mocks.execChild.mockResolvedValue("");
    mocks.loadCanvasEnabled.mockReturnValue(false);

    await registerOpenCodeBrowser("/opencode", "/repo", "session-a");

    expect(mocks.canvasRegisterSession).not.toHaveBeenCalled();
    expect(mocks.execChild).toHaveBeenCalledWith(
      "/opencode",
      ["reload"],
      "/repo",
      "opencode",
    );
  });

  it("still reloads when only the canvas registration fails", async () => {
    mocks.registerBrowserSession.mockResolvedValue(undefined);
    mocks.canvasRegisterSession.mockRejectedValue(
      new Error("Canvas bridge host is not available"),
    );
    mocks.execChild.mockResolvedValue("");

    await registerOpenCodeBrowser("/opencode", "/repo", "session-a");

    expect(mocks.execChild).toHaveBeenCalledWith(
      "/opencode",
      ["reload"],
      "/repo",
      "opencode",
    );
  });

  it("skips the reload when the host could not register the session", async () => {
    mocks.registerBrowserSession.mockRejectedValue(
      new Error("Bridge is not running"),
    );

    await expect(
      registerOpenCodeBrowser("/opencode", "/repo", "session-a"),
    ).resolves.toBeUndefined();
    expect(mocks.execChild).not.toHaveBeenCalled();
  });

  it("keeps the turn alive when the reload fails", async () => {
    mocks.registerBrowserSession.mockResolvedValue(undefined);
    mocks.execChild.mockRejectedValue(new Error("unknown command"));

    await expect(
      registerOpenCodeBrowser("/opencode", "/repo", "session-a"),
    ).resolves.toBeUndefined();
  });
});
