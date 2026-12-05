// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { CursorTeamCard } from "./CursorTeamCard";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

type InvokeArgs = Record<string, unknown> | undefined;

const SPEND = {
  status: "ok",
  totalSpendCents: 12_345,
  memberCount: 7,
  cycleStart: Date.UTC(2026, 10, 1),
  fetchedAt: Date.UTC(2026, 10, 3),
  error: null,
};

let container: HTMLDivElement;
let root: Root;

function keyInput(): HTMLInputElement | null {
  return container.querySelector<HTMLInputElement>(
    'input[aria-label="Cursor Team Admin API key"]',
  );
}

function buttonByText(text: string): HTMLButtonElement {
  const match = Array.from(
    container.querySelectorAll<HTMLButtonElement>("button"),
  ).find((button) => button.textContent?.trim() === text);
  if (!match) throw new Error(`Missing button: ${text}`);
  return match;
}

function rowToggle(): HTMLButtonElement {
  const match = container.querySelector<HTMLButtonElement>(
    "button[aria-expanded]",
  );
  if (!match) throw new Error("Missing Cursor team row");
  return match;
}

async function expandRow() {
  await act(async () => rowToggle().click());
}

async function render() {
  await act(async () => root.render(createElement(CursorTeamCard)));
}

async function pasteKey(value: string) {
  const input = keyInput();
  if (!input) throw new Error("Missing key input");
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const form = input.closest("form");
  if (!form) throw new Error("Missing key form");
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  vi.mocked(invoke).mockReset();
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("cursor team card", () => {
  it("stays a single row until expanded, then asks for a Team Admin key", async () => {
    vi.mocked(invoke).mockImplementation(
      async (command: string, args?: InvokeArgs) => {
        if (command === "cursor_admin_status") return false;
        if (command === "cursor_admin_connect") return null;
        void args;
        return null;
      },
    );
    await render();
    await vi.waitFor(() =>
      expect(rowToggle().textContent).toContain("Not connected"),
    );
    expect(rowToggle().getAttribute("aria-expanded")).toBe("false");
    expect(keyInput()).toBeNull();

    await expandRow();
    await vi.waitFor(() => expect(keyInput()).not.toBeNull());
    expect(rowToggle().getAttribute("aria-expanded")).toBe("true");
    expect(keyInput()?.type).toBe("password");
    expect(container.textContent).toContain(
      "A Team Admin API key is required; personal plans are unsupported.",
    );

    await pasteKey("  key_live_123  ");
    await vi.waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("cursor_admin_connect", {
        apiKey: "key_live_123",
      });
      expect(container.textContent).toContain("Connected");
    });
  });

  it("loads the current cycle report on demand", async () => {
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "cursor_admin_status") return true;
      if (command === "fetch_cursor_team_spend") return SPEND;
      return null;
    });
    await render();
    await vi.waitFor(() =>
      expect(rowToggle().textContent).toContain("Connected"),
    );
    await expandRow();
    await vi.waitFor(() => expect(buttonByText("Load team spend")).toBeTruthy());

    expect(container.textContent).not.toContain("$123.45");
    await act(async () => buttonByText("Load team spend").click());
    await vi.waitFor(() => {
      expect(container.textContent).toContain("$123.45");
      expect(container.textContent).toContain("7 members");
      expect(container.textContent).toContain("Cycle started");
    });
  });

  it("shows the Team Admin requirement when Cursor rejects the key", async () => {
    const rejection =
      "Cursor rejected this key. A Team Admin API key is required; personal plans are unsupported.";
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "cursor_admin_status") return false;
      if (command === "cursor_admin_connect") throw rejection;
      return null;
    });
    await render();
    await vi.waitFor(() =>
      expect(rowToggle().textContent).toContain("Not connected"),
    );
    await expandRow();
    await vi.waitFor(() => expect(keyInput()).not.toBeNull());
    await pasteKey("personal_key");
    await vi.waitFor(() => {
      expect(container.querySelector('[role="alert"]')?.textContent).toContain(
        rejection,
      );
      expect(container.textContent).not.toContain("Connected");
    });
  });

  it("forgets the saved key on disconnect", async () => {
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "cursor_admin_status") return true;
      if (command === "cursor_admin_disconnect") return null;
      return null;
    });
    await render();
    await vi.waitFor(() =>
      expect(rowToggle().textContent).toContain("Connected"),
    );
    await expandRow();
    await vi.waitFor(() => expect(buttonByText("Disconnect")).toBeTruthy());
    await act(async () => buttonByText("Disconnect").click());
    await vi.waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("cursor_admin_disconnect");
      expect(keyInput()).not.toBeNull();
    });
  });
});
