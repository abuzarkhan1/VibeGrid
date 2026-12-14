import { beforeEach, describe, expect, it, vi } from "vitest";

const { runPrompt, diffFiles, compareFile, fileDiff } = vi.hoisted(() => ({
  runPrompt: vi.fn(async (_input: { cwd: string; prompt: string }) =>
    JSON.stringify({
      summary: "Updates app and adds a file.",
      findings: [
        {
          path: "src/app.ts",
          line: 2,
          side: "new",
          severity: "bug",
          title: "Check the new value",
          body: "BETA is not validated.",
        },
        {
          path: "new.ts",
          line: 1,
          side: "new",
          severity: "test",
          title: "Add coverage for the new module",
          body: "",
        },
      ],
    }),
  ),
  diffFiles: vi.fn(),
  compareFile: vi.fn(),
  fileDiff: vi.fn(),
}));

vi.mock("./availability", () => ({ isHarnessAvailable: () => true }));
vi.mock("../../../platform/tauri/fs", () => ({
  gitDiffFiles: diffFiles,
  gitDiffCompareFile: compareFile,
  gitFileDiff: fileDiff,
}));

import { reviewWorkingTreeChanges } from "./textHarness";
import { registerHarness, type HarnessAdapter } from "./registry";

function stubAdapter(id: "claude" | "codex"): HarnessAdapter {
  return {
    id,
    live: true,
    runTextPrompt: runPrompt,
    sendTurn: async () => {},
    steerTurn: async () => {},
    cancelTurn: async () => {},
    respondApproval: () => {},
    stopSession: async () => {},
    forgetSession: async () => {},
    bindSession: () => {},
  };
}

function index(files: unknown[]) {
  return {
    branch: "feature/review",
    head: "abc123",
    files,
    additions: 2,
    deletions: 1,
    remote: null,
    upstream: null,
    defaultBranch: "main",
    ahead: 0,
    behind: 0,
    aheadOfDefault: 0,
    headPushed: true,
  };
}

function changed(
  relative: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    path: `/repo/${relative}`,
    relative,
    status: "modified",
    additions: 1,
    deletions: 1,
    staged: false,
    unstaged: true,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  registerHarness(stubAdapter("claude"));
  registerHarness(stubAdapter("codex"));
});

describe("reviewWorkingTreeChanges", () => {
  it("reviews staged, unstaged, and untracked files with the chosen agent", async () => {
    diffFiles.mockResolvedValue(
      index([
        changed("src/app.ts", { staged: true, unstaged: false }),
        changed("new.ts", { status: "untracked", additions: 1, deletions: 0 }),
      ]),
    );
    compareFile.mockImplementation(async (_cwd: string, relative: string) =>
      relative === "src/app.ts"
        ? {
            path: "/repo/src/app.ts",
            relative,
            status: "modified",
            original: "alpha\nbeta\n",
            current: "alpha\nBETA\n",
            binary: false,
            tooLarge: false,
          }
        : {
            path: "/repo/new.ts",
            relative,
            status: "untracked",
            original: "",
            current: "hello\n",
            binary: false,
            tooLarge: false,
          },
    );

    const signal = new AbortController().signal;
    const review = await reviewWorkingTreeChanges("/repo", "claude", signal);

    expect(diffFiles).toHaveBeenCalledExactlyOnceWith("/repo");
    expect(compareFile).toHaveBeenCalledWith("/repo", "src/app.ts", "HEAD");
    expect(compareFile).toHaveBeenCalledWith("/repo", "new.ts", "HEAD");
    expect(fileDiff).not.toHaveBeenCalled();
    expect(runPrompt).toHaveBeenCalledOnce();
    const request = runPrompt.mock.calls[0][0];
    expect(request.cwd).toBe("/repo");
    expect(request.prompt).toContain("Branch: feature/review");
    expect(request.prompt).toContain("modified src/app.ts (+1 -1)");
    expect(request.prompt).toContain("untracked new.ts (+1 -0)");
    expect(request.prompt).toContain("-beta");
    expect(request.prompt).toContain("+BETA");
    expect(request.prompt).toContain("+hello");

    expect(review.summary).toBe("Updates app and adds a file.");
    expect(review.findings).toEqual([
      expect.objectContaining({
        path: "src/app.ts",
        line: 2,
        severity: "bug",
        lineText: "BETA",
      }),
      expect.objectContaining({
        path: "new.ts",
        line: 1,
        severity: "test",
        lineText: "hello",
      }),
    ]);
  });

  it("falls back to index diffs when HEAD cannot be compared", async () => {
    diffFiles.mockResolvedValue(
      index([
        changed("staged.ts", { staged: true, unstaged: false }),
        changed("work.ts"),
      ]),
    );
    compareFile.mockRejectedValue(new Error("unknown revision"));
    fileDiff.mockImplementation(async (_cwd: string, relative: string) => ({
      path: `/repo/${relative}`,
      relative,
      status: "modified",
      original: "old\n",
      current: "new\n",
      binary: false,
      tooLarge: false,
    }));
    runPrompt.mockResolvedValueOnce(
      JSON.stringify({ summary: "Ok", findings: [] }),
    );

    const review = await reviewWorkingTreeChanges("/repo", "codex");

    expect(fileDiff).toHaveBeenCalledWith("/repo", "staged.ts", "staged");
    expect(fileDiff).toHaveBeenCalledWith("/repo", "work.ts", "unstaged");
    expect(runPrompt).toHaveBeenCalledOnce();
    expect(runPrompt.mock.calls[0][0].prompt).toContain("-old");
    expect(runPrompt.mock.calls[0][0].prompt).toContain("+new");
    expect(review).toEqual({ summary: "Ok", findings: [] });
  });

  it("skips binary and oversized files without calling the model", async () => {
    diffFiles.mockResolvedValue(
      index([
        changed("image.png", { status: "untracked" }),
        changed("huge.txt"),
      ]),
    );
    compareFile.mockImplementation(async (_cwd: string, relative: string) => ({
      path: `/repo/${relative}`,
      relative,
      status: "modified",
      original: "",
      current: "",
      binary: relative.endsWith(".png"),
      tooLarge: relative.endsWith(".txt"),
    }));

    await expect(reviewWorkingTreeChanges("/repo", "claude")).rejects.toThrow(
      "No textual working-tree changes to review",
    );
    expect(runPrompt).not.toHaveBeenCalled();
  });

  it("rejects when there are no working-tree changes", async () => {
    diffFiles.mockResolvedValue(index([]));
    await expect(reviewWorkingTreeChanges("/repo", "claude")).rejects.toThrow(
      "No working-tree changes to review",
    );
    expect(compareFile).not.toHaveBeenCalled();
    expect(runPrompt).not.toHaveBeenCalled();
  });

  it("does not read Git or call a model for an already cancelled review", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      reviewWorkingTreeChanges("/repo", "claude", controller.signal),
    ).rejects.toThrow();
    expect(diffFiles).not.toHaveBeenCalled();
    expect(runPrompt).not.toHaveBeenCalled();
  });

  it("rejects an unparseable model reply with a snippet", async () => {
    diffFiles.mockResolvedValue(index([changed("a.ts")]));
    compareFile.mockResolvedValue({
      path: "/repo/a.ts",
      relative: "a.ts",
      status: "modified",
      original: "old\n",
      current: "new\n",
      binary: false,
      tooLarge: false,
    });
    runPrompt.mockResolvedValueOnce("I think the code is fine.");

    await expect(reviewWorkingTreeChanges("/repo", "claude")).rejects.toThrow(
      /Could not parse the diff review\. Model replied: I think the code is fine\./,
    );
  });
});
