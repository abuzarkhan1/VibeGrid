// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fsMock = vi.hoisted(() => ({
  gitBlameLine: vi.fn(),
}));

vi.mock("../../../platform/tauri/fs", () => fsMock);

import { BlamePopover } from "./BlamePopover";
import type { BlameLine } from "../model/blame";

const COMMITTED: BlameLine = {
  sha: "1f0c2ba3d45e6f7890a1b2c3d4e5f60718293a4b",
  shortSha: "1f0c2ba",
  author: "Ada Lovelace",
  authorEmail: "ada@example.com",
  timestamp: 1_700_000_000,
  summary: "Add the analytic engine",
  uncommitted: false,
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  fsMock.gitBlameLine.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function render(onDismiss = vi.fn()) {
  act(() =>
    root.render(
      createElement(BlamePopover, {
        cwd: "/repo",
        relative: "engine.ts",
        line: 12,
        anchor: new DOMRect(0, 0, 10, 10),
        onDismiss,
      }),
    ),
  );
  return onDismiss;
}

describe("BlamePopover", () => {
  it("shows the commit card for a blamed line", async () => {
    fsMock.gitBlameLine.mockResolvedValue(COMMITTED);
    render();

    expect(document.body.textContent).toContain("Loading blame…");
    await act(async () => {});

    expect(fsMock.gitBlameLine).toHaveBeenCalledWith(
      "/repo",
      "engine.ts",
      12,
      undefined,
    );
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.getAttribute("aria-label")).toBe("Blame for line 12");
    expect(dialog?.textContent).toContain("Add the analytic engine");
    expect(dialog?.textContent).toContain("Ada Lovelace · 1f0c2ba");
  });

  it("renders an uncommitted line without a commit card", async () => {
    fsMock.gitBlameLine.mockResolvedValue({
      ...COMMITTED,
      sha: "0".repeat(40),
      shortSha: "",
      author: "",
      summary: "",
      timestamp: 0,
      uncommitted: true,
    });
    render();
    await act(async () => {});

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("Not committed yet");
    expect(dialog?.textContent).not.toContain("Copy SHA");
  });

  it("renders unavailable when the host rejects", async () => {
    fsMock.gitBlameLine.mockRejectedValue(new Error("bad revision"));
    render();
    await act(async () => {});

    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      "Blame unavailable.",
    );
  });

  it("copies the full SHA and closes", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    fsMock.gitBlameLine.mockResolvedValue(COMMITTED);
    const onDismiss = render();
    await act(async () => {});

    const copy = [...document.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Copy SHA"),
    );
    expect(copy).toBeTruthy();
    await act(async () => {
      copy!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(writeText).toHaveBeenCalledWith(COMMITTED.sha);
    expect(onDismiss).toHaveBeenCalled();
  });
});
