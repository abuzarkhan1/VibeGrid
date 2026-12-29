// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QuitGuardDialog } from "./QuitGuardDialog";
import { saveCrewLocale } from "../model/crewI18n";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  saveCrewLocale("en");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function findButton(label: string): HTMLButtonElement {
  const button = Array.from(document.body.querySelectorAll<HTMLButtonElement>("button")).find(
    (entry) => entry.textContent?.trim() === label,
  );
  if (!button) throw new Error(`Button "${label}" not found`);
  return button;
}

describe("QuitGuardDialog", () => {
  it("lists working teammates and wires Keep running and Quit anyway actions", async () => {
    const onWait = vi.fn();
    const onQuitAnyway = vi.fn();

    await act(async () => {
      root.render(
        createElement(QuitGuardDialog, {
          workingNames: ["Frontend", "QA"],
          onWait,
          onQuitAnyway,
        }),
      );
    });

    const text = document.body.textContent ?? "";
    expect(text).toContain("Teammates are still working");
    expect(text).toContain("Frontend, QA");
    expect(text).toContain("Keep running");
    expect(text).toContain("Quit anyway");

    await act(async () => {
      findButton("Keep running").click();
    });
    expect(onWait).toHaveBeenCalledTimes(1);
    expect(onQuitAnyway).not.toHaveBeenCalled();

    await act(async () => {
      findButton("Quit anyway").click();
    });
    expect(onQuitAnyway).toHaveBeenCalledTimes(1);
  });

  it("shows background active notice when rustHasWorking is true without named working teammates", async () => {
    const onWait = vi.fn();
    const onQuitAnyway = vi.fn();

    await act(async () => {
      root.render(
        createElement(QuitGuardDialog, {
          workingNames: [],
          rustHasWorking: true,
          onWait,
          onQuitAnyway,
        }),
      );
    });

    const text = document.body.textContent ?? "";
    expect(text).toContain("Teammates are still working");
    expect(text).toContain("Background Crew tasks are currently active");

    await act(async () => {
      findButton("Keep running").click();
    });
    expect(onWait).toHaveBeenCalledTimes(1);

    await act(async () => {
      findButton("Quit anyway").click();
    });
    expect(onQuitAnyway).toHaveBeenCalledTimes(1);
  });

  it("shows always-confirm messaging when mode is always and no teammates are working", async () => {
    const onWait = vi.fn();
    const onQuitAnyway = vi.fn();

    await act(async () => {
      root.render(
        createElement(QuitGuardDialog, {
          workingNames: [],
          rustHasWorking: false,
          mode: "always",
          onWait,
          onQuitAnyway,
        }),
      );
    });

    const text = document.body.textContent ?? "";
    expect(text).toContain("Quit VibeGrid?");
    expect(text).toContain("always confirm before closing VibeGrid");
    expect(text).toContain("No teammates are currently running tasks");

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onWait).toHaveBeenCalledTimes(1);

    await act(async () => {
      findButton("Quit anyway").click();
    });
    expect(onQuitAnyway).toHaveBeenCalledTimes(1);
  });
});
