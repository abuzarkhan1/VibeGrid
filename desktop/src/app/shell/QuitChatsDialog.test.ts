// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answerQuitConfirmation } from "../model/appLifecycle";
import { QuitChatsDialog } from "./QuitChatsDialog";

vi.mock("../model/appLifecycle", () => ({
  answerQuitConfirmation: vi.fn(),
}));

let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    setItem: vi.fn(),
  });
  vi.mocked(answerQuitConfirmation).mockReset();
  root = createRoot(document.createElement("div"));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("QuitChatsDialog focus", () => {
  it("starts on Cancel, wraps keyboard focus, and returns it on Escape", async () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    await act(async () =>
      root.render(
        createElement(QuitChatsDialog, {
          request: { id: 7, inFlight: 1, chats: ["Working session"] },
        }),
      ),
    );

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    const cancel = dialog.querySelector<HTMLButtonElement>('button[type="button"]')!;
    const checkbox = dialog.querySelector<HTMLInputElement>("input")!;
    const quit = [...dialog.querySelectorAll<HTMLButtonElement>("button")].at(-1)!;
    expect(document.activeElement).toBe(cancel);
    expect(opener.inert).toBe(true);

    quit.focus();
    act(() => {
      quit.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }),
      );
    });
    expect(document.activeElement).toBe(checkbox);
    checkbox.focus();
    act(() => {
      checkbox.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Tab",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(document.activeElement).toBe(quit);
    act(() => {
      checkbox.focus();
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(answerQuitConfirmation).toHaveBeenCalledWith(7, false);

    await act(async () => root.render(null));
    expect(document.activeElement).toBe(opener);
    expect(opener.inert).toBe(false);
  });
});
