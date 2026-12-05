// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ColdResumeDialog } from "./ColdResumeDialog";

let container: HTMLDivElement;
let root: Root;
const onClose = vi.fn();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  onClose.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function render(idleMs = 2 * 60 * 60_000 + 10 * 60_000, contextTokens = 180_000) {
  act(() =>
    root.render(
      createElement(ColdResumeDialog, { idleMs, contextTokens, onClose }),
    ),
  );
}

function click(label: string) {
  const button = [...document.querySelectorAll("button")].find(
    (item) => item.textContent === label,
  );
  expect(button, `Button ${label}`).toBeDefined();
  act(() => button!.click());
}

describe("ColdResumeDialog", () => {
  it("explains the idle gap and the context that will be resent", () => {
    render();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("Resume with a cold cache?");
    expect(dialog?.textContent).toContain("idle for 2h 10m");
    expect(dialog?.textContent).toContain("180K tokens");
  });

  it("resumes with the full context on request", () => {
    render();
    click("Resume with full context");
    expect(onClose).toHaveBeenCalledExactlyOnceWith("resume");
  });

  it("compacts before sending on request", () => {
    render();
    click("Compact first, then send");
    expect(onClose).toHaveBeenCalledExactlyOnceWith("compact");
  });

  it("asks the app to cancel", () => {
    render();
    click("Cancel");
    expect(onClose).toHaveBeenCalledExactlyOnceWith("cancel");
  });

  it("drops the minutes under an hour of idle time", () => {
    render(70 * 60_000, 120_000);
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("idle for 1h 10m");
  });
});
