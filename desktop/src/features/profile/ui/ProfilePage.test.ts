// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { emptyTotals, localDateKey } from "../../usage/model/usageAnalytics";
import { profileInitials } from "../model/profile";
import { ProfilePage } from "./ProfilePage";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const today = localDateKey(new Date());
const totals = { ...emptyTotals(), turns: 3, input: 900, output: 300, total: 1_200 };
let container: HTMLDivElement;
let root: Root;
let fail = false;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  fail = false;
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "user_profile") {
      return { name: "Ada Lovelace", source: "git", photo: null };
    }
    if (command === "usage_backfill_status") return { state: "complete" };
    if (fail) throw new Error("usage database is locked");
    if (command === "usage_query_breakdown") return [{ key: today, totals }];
    if (command === "usage_query_models") {
      return [{ provider: "claude", modelId: "opus", totals, avgTokensPerSecond: 1, lastUsed: 1 }];
    }
    return [];
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const render = () => act(async () => root.render(createElement(ProfilePage)));
const stat = (label: string) =>
  container.querySelector(`[data-profile-stat="${label}"]`)?.textContent;

async function editName(value: string, key: string) {
  await act(async () =>
    container.querySelector<HTMLButtonElement>('[aria-label="Edit name"]')!.click(),
  );
  const input = container.querySelector<HTMLInputElement>('[aria-label="Your name"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  await act(async () => input.dispatchEvent(event));
  return event;
}

describe("ProfilePage", () => {
  it("shows the detected name and measured activity", async () => {
    await render();
    expect(container.querySelector("h1")?.textContent).toBe("Ada Lovelace");
    expect(container.querySelector("[data-profile-avatar]")?.textContent).toBe("AL");
    expect(stat("Current streak")).toContain("1day");
    expect(stat("Turns")).toContain("3");
    expect(container.textContent).toContain("1.2K");
    expect(container.textContent).toContain("3 turns on 1 day in the last year");
    expect(container.textContent).toContain("opus");
  });

  it("saves a chosen name, and clearing it returns to the detected one", async () => {
    await render();
    await editName("  Countess  ", "Enter");
    expect(container.querySelector("h1")?.textContent).toBe("Countess");
    expect(localStorage.getItem("vibegrid.profileName")).toBe("Countess");
    await editName("", "Enter");
    expect(container.querySelector("h1")?.textContent).toBe("Ada Lovelace");
    expect(localStorage.getItem("vibegrid.profileName")).toBeNull();
  });

  it("cancels on Escape without closing settings", async () => {
    await render();
    const event = await editName("Nope", "Escape");
    expect(event.defaultPrevented).toBe(true);
    expect(container.querySelector("h1")?.textContent).toBe("Ada Lovelace");
  });

  it("explains a failed load and recovers on retry", async () => {
    fail = true;
    await render();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("locked");
    expect(container.querySelector("[data-profile-stat]")).toBeNull();
    fail = false;
    const retry = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Try again",
    )!;
    await act(async () => retry.click());
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(stat("Turns")).toContain("3");
  });
});

describe("profileInitials", () => {
  it("handles one word, many words, handles and other scripts", () => {
    expect(profileInitials("ada")).toBe("A");
    expect(profileInitials("Ada King Lovelace")).toBe("AL");
    expect(profileInitials("ada.lovelace")).toBe("AL");
    expect(profileInitials("ابو ذر")).toBe("اذ");
    expect(profileInitials("  ")).toBe("?");
  });
});
