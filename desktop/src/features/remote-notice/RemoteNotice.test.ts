// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({invoke}));
import { RemoteNotice } from "./RemoteNotice";
describe("remote notice", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true); invoke.mockReset(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); document.body.innerHTML=""; });
  it("shows a verified notice, supports dismissal, and expires", async () => {
    const host=document.createElement("div"); document.body.append(host); const root=createRoot(host);
    invoke.mockResolvedValue({revision:1,notice:"maintenance",expiresAt:Math.floor(Date.now()/1000)+5});
    await act(async () => { root.render(createElement(RemoteNotice)); });
    expect(host.textContent).toContain("undergoing maintenance");
    await act(async () => { host.querySelector("button")!.click(); });
    expect(host.textContent).not.toContain("maintenance");
    await act(async () => { vi.advanceTimersByTime(6000); });
    expect(host.textContent).toBe("");
    await act(async () => root.unmount());
  });
  it("fails closed when the native verifier is unavailable", async () => {
    const host=document.createElement("div"); const root=createRoot(host);
    invoke.mockRejectedValue(new Error("unavailable"));
    await act(async () => { root.render(createElement(RemoteNotice)); });
    expect(host.textContent).toBe("");
    await act(async () => root.unmount());
  });
});
