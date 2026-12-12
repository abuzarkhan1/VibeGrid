// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import {
  clearPromptHistory,
  loadPromptHistory,
  recordPromptHistory,
  searchPromptHistory,
  sessionPromptHistory,
} from "./promptHistory";
import type { Block } from "./session";

describe("promptHistory", () => {
  beforeEach(() => {
    localStorage.clear();
    clearPromptHistory();
  });

  it("records, trims, and deduplicates submitted prompts with newest first", () => {
    recordPromptHistory("  ", { cwd: "/repo" });
    expect(loadPromptHistory()).toEqual([]);

    recordPromptHistory("fix login bug  ", { cwd: "/repo", harness: "claude", timestamp: 100 });
    recordPromptHistory("add unit tests", { cwd: "/repo", harness: "codex", timestamp: 200 });
    recordPromptHistory("fix login bug", { cwd: "/other", harness: "claude", timestamp: 300 });

    const stored = loadPromptHistory();
    expect(stored.map((entry) => entry.text)).toEqual([
      "fix login bug",
      "add unit tests",
    ]);
    expect(stored[0]?.cwd).toBe("/other");
  });

  it("collects current-session user blocks while skipping internal and draft blocks", () => {
    const blocks: Block[] = [
      { id: "1", role: "user", text: "first real prompt", startedAt: 10 },
      { id: "2", role: "assistant", text: "reply" },
      { id: "3", role: "user", text: "internal prompt", internal: true, startedAt: 20 },
      { id: "4", role: "user", text: "draft prompt", draft: true, startedAt: 30 },
      { id: "5", role: "user", text: "second real prompt", startedAt: 40 },
    ];
    expect(sessionPromptHistory(blocks, { sessionId: "s1" }).map((m) => m.text)).toEqual([
      "second real prompt",
      "first real prompt",
    ]);
  });

  it("ranks current-session and matching queries ahead of older global prompts", () => {
    recordPromptHistory("deploy staging cluster", { cwd: "/other", timestamp: 500 });
    recordPromptHistory("inspect database schema", { cwd: "/repo", timestamp: 400 });

    const sessionBlocks: Block[] = [
      { id: "u1", role: "user", text: "refactor database migrations", startedAt: 100 },
    ];

    const emptyQuery = searchPromptHistory({
      query: "",
      sessionBlocks,
      sessionId: "s1",
      cwd: "/repo",
    });
    expect(emptyQuery.map((item) => item.text)).toEqual([
      "refactor database migrations",
      "inspect database schema",
      "deploy staging cluster",
    ]);

    const filtered = searchPromptHistory({
      query: "database",
      sessionBlocks,
      sessionId: "s1",
      cwd: "/repo",
    });
    expect(filtered.map((item) => item.text)).toEqual([
      "refactor database migrations",
      "inspect database schema",
    ]);
  });
});
