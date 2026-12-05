// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("../../files/editor/syntaxTokens", () => ({
  highlightDiffFile: vi.fn(() => Promise.resolve(null)),
}));

vi.mock("../model/diffWorker", async () => {
  const { buildUnifiedFile } = await import("../model/unifiedDiff");
  return {
    prepareUnifiedDiff: (original: string, current: string) =>
      buildUnifiedFile(original, current),
  };
});

const { compareFiles, compareFile, workingFiles, workingFile } = vi.hoisted(
  () => ({
    compareFiles: vi.fn(async () => [
      {
        path: "/repo/changed.rs",
        relative: "changed.rs",
        status: "modified",
        additions: 1,
        deletions: 1,
        staged: false,
        unstaged: true,
      },
    ]),
    compareFile: vi.fn(async () => ({
      path: "/repo/changed.rs",
      relative: "changed.rs",
      status: "modified",
      original: "old\n",
      current: "new\n",
      binary: false,
      tooLarge: false,
    })),
    workingFiles: vi.fn(async () => {
      throw new Error("working-tree listing must not run in compare mode");
    }),
    workingFile: vi.fn(async () => {
      throw new Error("working-tree diff must not run in compare mode");
    }),
  }),
);

vi.mock("../../../platform/tauri/fs", async () => {
  const actual = await vi.importActual<
    typeof import("../../../platform/tauri/fs")
  >("../../../platform/tauri/fs");
  return {
    ...actual,
    gitDiffFiles: workingFiles,
    gitFileDiff: workingFile,
    gitDiffCompareFiles: compareFiles,
    gitDiffCompareFile: compareFile,
  };
});

import { WorkingTreeDiff } from "./WorkingTreeDiff";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  compareFiles.mockClear();
  compareFile.mockClear();
  workingFiles.mockClear();
  workingFile.mockClear();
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

it("loads the comparison and drops every staging action", async () => {
  await act(async () =>
    root.render(
      createElement(WorkingTreeDiff, {
        cwd: "/repo",
        compareRef: "main",
        onStageFile: vi.fn(),
        onDiscardFile: vi.fn(),
        onStageHunk: vi.fn(),
      }),
    ),
  );
  for (let i = 0; i < 4; i += 1) await act(async () => {});

  expect(compareFiles).toHaveBeenCalledWith("/repo", "main");
  expect(compareFile).toHaveBeenCalledWith("/repo", "changed.rs", "main");
  expect(workingFiles).not.toHaveBeenCalled();
  expect(workingFile).not.toHaveBeenCalled();

  const code = [...container.querySelectorAll("[data-diff-code]")].map(
    (node) => node.textContent,
  );
  expect(code).toContain("new");
  expect(container.querySelector('[title="Stage file"]')).toBeNull();
  expect(
    container.querySelector('[aria-label="Comment on line 1"]'),
  ).not.toBeNull();
});
