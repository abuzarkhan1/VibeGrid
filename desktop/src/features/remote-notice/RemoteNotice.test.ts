// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
import { RemoteNotice } from "./RemoteNotice";

describe("remote notice", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    invoke.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  it("shows a verified notice, remembers dismissal locally, and expires", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    invoke.mockResolvedValue({
      version: 2,
      revision: 1,
      notice: "maintenance",
      startsAt: Math.floor(Date.now() / 1000),
      expiresAt: Math.floor(Date.now() / 1000) + 5,
    });
    await act(async () => {
      root.render(createElement(RemoteNotice));
    });
    expect(host.textContent).toContain("undergoing maintenance");
    await act(async () => {
      host.querySelector("button")!.click();
    });
    expect(host.textContent).not.toContain("maintenance");
    expect(localStorage.getItem("vibegrid.remote-notice-dismissed-revision")).toBe("1");
    await act(async () => root.unmount());

    const host2 = document.createElement("div");
    document.body.append(host2);
    const root2 = createRoot(host2);
    await act(async () => {
      root2.render(createElement(RemoteNotice));
    });
    expect(host2.textContent).toBe("");
    await act(async () => root2.unmount());
  });

  it("hides future-dated notices and fails closed when native verifier is unavailable", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    invoke.mockResolvedValueOnce({
      version: 2,
      revision: 2,
      notice: "maintenance",
      startsAt: Math.floor(Date.now() / 1000) + 3600,
      expiresAt: Math.floor(Date.now() / 1000) + 7200,
    });
    await act(async () => {
      root.render(createElement(RemoteNotice));
    });
    expect(host.textContent).toBe("");
    await act(async () => root.unmount());

    invoke.mockRejectedValue(new Error("unavailable"));
    const host2 = document.createElement("div");
    const root2 = createRoot(host2);
    await act(async () => {
      root2.render(createElement(RemoteNotice));
    });
    expect(host2.textContent).toBe("");
    await act(async () => root2.unmount());
  });
});
