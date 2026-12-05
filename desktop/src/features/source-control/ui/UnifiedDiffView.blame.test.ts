// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("../../files/editor/syntaxTokens", () => ({
  highlightDiffFile: vi.fn(() => Promise.resolve(null)),
}));

const { blameLine } = vi.hoisted(() => ({
  blameLine: vi.fn(async () => ({
    sha: "a".repeat(40),
    shortSha: "aaaaaaa",
    author: "Ada Lovelace",
    authorEmail: "ada@example.com",
    timestamp: 1_700_000_000,
    summary: "Fix the parser",
    uncommitted: false,
  })),
}));

vi.mock("../../../platform/tauri/fs", async () => {
  const actual = await vi.importActual<
    typeof import("../../../platform/tauri/fs")
  >("../../../platform/tauri/fs");
  return { ...actual, gitBlameLine: blameLine };
});

import { buildUnifiedFile } from "../model/unifiedDiff";
import { UnifiedDiffView } from "./UnifiedDiffView";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  blameLine.mockClear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function changedFile() {
  const diff = buildUnifiedFile("alpha\nbeta\ngamma\n", "alpha\nBETA\ngamma\n");
  return {
    id: "/repo/src/a.ts",
    path: "/repo/src/a.ts",
    label: "src/a.ts",
    additions: diff.additions,
    deletions: diff.deletions,
    blocks: diff.blocks,
  };
}

async function render(blame?: { cwd: string; rev?: string }) {
  const files = [changedFile()];
  await act(async () =>
    root.render(createElement(UnifiedDiffView, { files, blame })),
  );
}

function gutterRowForCode(code: string): HTMLElement {
  const key = [...container.querySelectorAll("[data-diff-code]")]
    .find((node) => node.textContent === code)
    ?.closest("[data-diff-row]")
    ?.getAttribute("data-diff-row");
  expect(key).toBeTruthy();
  const row = container.querySelector(
    `[data-diff-gutter-row="${key}"]`,
  ) as HTMLElement | null;
  expect(row).not.toBeNull();
  return row!;
}

it("blames a new line at the revision the diff describes", async () => {
  await render({ cwd: "/repo", rev: "abc1234" });
  const button = gutterRowForCode("BETA").querySelector(
    'button[aria-label="Blame line 2"]',
  ) as HTMLButtonElement | null;
  expect(button).not.toBeNull();

  await act(async () => {
    button!.click();
    await Promise.resolve();
  });

  expect(blameLine).toHaveBeenCalledWith("/repo", "src/a.ts", 2, "abc1234");
  expect(
    document.querySelector('[role="dialog"][aria-label="Blame for line 2"]'),
  ).not.toBeNull();
});

it("blames the working tree when the diff gives no revision", async () => {
  await render({ cwd: "/repo" });
  const button = gutterRowForCode("BETA").querySelector(
    'button[aria-label="Blame line 2"]',
  ) as HTMLButtonElement | null;
  expect(button).not.toBeNull();

  await act(async () => {
    button!.click();
    await Promise.resolve();
  });

  expect(blameLine).toHaveBeenCalledWith(
    "/repo",
    "src/a.ts",
    2,
    undefined,
  );
});

it("leaves gutter numbers decorative when blame is off", async () => {
  await render();
  expect(container.querySelector('button[aria-label^="Blame"]')).toBeNull();
});
