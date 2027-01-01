// @vitest-environment happy-dom
import { act, createElement, type FunctionComponent } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MobileStatus } from "../../platform/tauri/mobile";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invoke(...args),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({ listen: async () => () => {} }),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("qrcode", () => ({ toDataURL: async () => "data:image/png;base64,AA" }));
vi.mock("./projects", () => ({
  localProjects: () => ["/work/cart", "/work/site"],
}));

import {
  accessLabel,
  remaining,
  sameGrants,
  toggleAccess,
  withAccess,
} from "./access";
import { PhoneRequests } from "./ConfirmPhone";
import { MobileSettings } from "./MobileSettings";

let container: HTMLDivElement;
let root: Root;
let status: MobileStatus;

const base: MobileStatus = {
  enabled: false,
  port: 443,
  ports: [443, 8443, 10000],
  state: "disabled",
  problem: null,
  origin: null,
  hostName: "studio",
  inviteOpen: false,
  pending: null,
  devices: [],
  leases: [],
  previews: [],
  confirmations: [],
  signals: {},
  audit: [],
  keepAwakeUntil: null,
};

const sent = (command: string) =>
  invoke.mock.calls.filter(([name]) => name === command).map(([, args]) => args);

const button = (name: string) =>
  [...document.querySelectorAll("button")].find(
    (entry) =>
      entry.textContent?.trim() === name ||
      entry.getAttribute("aria-label") === name,
  );

const click = async (name: string) => {
  const target = button(name);
  expect(target, name).toBeDefined();
  await act(async () => target?.click());
};

const show = async (component: FunctionComponent) => {
  await act(async () => root.render(createElement(component)));
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  status = { ...base };
  invoke.mockReset();
  invoke.mockImplementation(async (command: string) => {
    if (command === "mobile_status") return status;
    if (command === "mobile_login_item") return false;
    if (command === "mobile_preview_panes") return [];
    if (command === "mobile_invite")
      return {
        inviteId: "i",
        code: "ABCD-EFGH",
        payload: "{}",
        origin: "https://studio.tail.ts.net",
        expiresAt: Date.now() + 120_000,
      };
    return null;
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("phone access", () => {
  it("asks for consent before opening the address", async () => {
    await show(MobileSettings);
    await click("Allow phones");
    expect(sent("mobile_enable")).toEqual([]);
    expect(document.body.textContent).toContain("public certificate logs");
    await click("Turn on phone access");
    expect(sent("mobile_enable")).toEqual([{ enabled: true, port: 443 }]);
  });

  it("says how to fix a missing Tailscale", async () => {
    status = {
      ...base,
      enabled: true,
      state: "repair",
      problem: { code: "tailscale_missing" },
    };
    await show(MobileSettings);
    expect(document.body.textContent).toContain("Tailscale isn't installed");
    expect(button("Pair a phone")).toBeUndefined();
    await click("Check again");
    expect(sent("mobile_retry")).toHaveLength(1);
  });

  it("offers the Tailscale page when HTTPS is off", async () => {
    status = {
      ...base,
      enabled: true,
      state: "repair",
      problem: { code: "https_disabled" },
    };
    await show(MobileSettings);
    expect(document.body.textContent).toContain("Enable HTTPS");
    expect(button("Open Tailscale DNS")).toBeDefined();
    expect(button("Pair a phone")).toBeUndefined();
  });

  it("keeps the manual code hidden and cancels the invite on close", async () => {
    status = {
      ...base,
      enabled: true,
      state: "ready",
      origin: "https://studio.tail.ts.net",
    };
    await show(MobileSettings);
    await click("Pair a phone");
    expect(document.body.textContent).not.toContain("ABCD-EFGH");
    await click("Show");
    expect(document.body.textContent).toContain("ABCD-EFGH");
    await click("Cancel");
    expect(sent("mobile_cancel_invite")).toHaveLength(1);
  });

  it("removes a phone only after a second click", async () => {
    status = {
      ...base,
      enabled: true,
      devices: [
        {
          id: "d1",
          label: "Pixel",
          created: 1,
          seen: 2,
          grants: { "/work/cart": ["view"] },
        },
      ],
    };
    await show(MobileSettings);
    await click("Remove");
    expect(sent("mobile_revoke")).toEqual([]);
    await click("Remove Pixel");
    expect(sent("mobile_revoke")).toEqual([{ device: "d1" }]);
  });
});

describe("phone requests", () => {
  it("needs matching words and a project before pairing", async () => {
    status = {
      ...base,
      enabled: true,
      pending: {
        id: "p1",
        label: "Pixel",
        words: ["amber", "river", "stone"],
        expiresAt: Date.now() + 60_000,
      },
    };
    await show(PhoneRequests);
    const pair = () => button("Pair this phone");
    const boxes = () =>
      [...document.querySelectorAll<HTMLInputElement>("input[type=checkbox]")];
    expect(document.body.textContent).toContain("amber river stone");
    expect(pair()?.disabled).toBe(true);
    await act(async () => boxes()[0].click());
    expect(pair()?.disabled).toBe(true);
    await act(async () => boxes()[1].click());
    expect(pair()?.disabled).toBe(false);
    await click("Pair this phone");
    expect(sent("mobile_answer_pairing")).toEqual([
      {
        id: "p1",
        grants: {
          "/work/cart": ["view", "chat", "decide", "attach", "usage"],
        },
      },
    ]);
  });

  it("confirms a delete by name", async () => {
    status = {
      ...base,
      enabled: true,
      confirmations: [
        {
          id: "c1",
          device: "Pixel",
          operation: "deleteSession",
          title: "Cart totals",
          expiresAt: Date.now() + 60_000,
        },
      ],
    };
    await show(PhoneRequests);
    expect(document.body.textContent).toContain("Cart totals");
    await click("Keep as is");
    expect(sent("mobile_confirm")).toEqual([{ id: "c1", allowed: false }]);
  });
});

describe("access choices", () => {
  it("keeps View with every other permission", () => {
    expect(toggleAccess([], "chat", true)).toEqual(["view", "chat"]);
    expect(toggleAccess(["view", "chat"], "view", false)).toEqual([]);
  });

  it("drops a project with no access", () => {
    expect(withAccess({ "/a": ["view"] }, "/a", [])).toEqual({});
  });

  it("compares access without order", () => {
    expect(
      sameGrants({ "/a": ["view", "chat"] }, { "/a": ["chat", "view"] }),
    ).toBe(true);
    expect(sameGrants({ "/a": ["view"] }, { "/b": ["view"] })).toBe(false);
  });

  it("formats labels and countdowns", () => {
    expect(accessLabel("gitWrite")).toBe("Commit and push");
    expect(remaining(65_000, 0)).toBe("1:05");
    expect(remaining(0, 10)).toBe("0:00");
  });
});
