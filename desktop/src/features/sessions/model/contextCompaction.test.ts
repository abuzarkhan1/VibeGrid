import { describe, expect, it } from "vitest";
import { newSession, type Block, type Session } from "./session";
import {
  AUTO_COMPACT_RATIO,
  COMPACTION_STATUS_KEY,
  applyVibeGridCompaction,
  buildCompactionPrompt,
  compactionMarkerBlock,
  consumeCompactionBrief,
  serializeCompactionTranscript,
  shouldAutoCompact,
  wrapCompactionPrompt,
} from "./contextCompaction";

function block(role: Block["role"], text: string, extra: Partial<Block> = {}): Block {
  return { id: crypto.randomUUID(), role, text, ...extra };
}

function sessionWith(blocks: Block[]): Session {
  return { ...newSession("claude", "/repo"), providerSessionId: "thread-1", blocks };
}

describe("shouldAutoCompact", () => {
  it("fires only at the threshold with a known window", () => {
    const usage = { used: 90, window: 100 };
    expect(shouldAutoCompact({ usage })).toBe(true);
    expect(shouldAutoCompact({ usage: { used: 80, window: 100 } })).toBe(false);
    expect(shouldAutoCompact({ usage: { used: 100 } })).toBe(false);
    expect(shouldAutoCompact({})).toBe(false);
    expect(shouldAutoCompact({ usage: { used: 90, window: 0 } })).toBe(false);
  });

  it("uses the exported threshold rather than a second literal", () => {
    expect(
      shouldAutoCompact({
        usage: { used: AUTO_COMPACT_RATIO * 100, window: 100 },
      }),
    ).toBe(true);
    expect(
      shouldAutoCompact({
        usage: { used: AUTO_COMPACT_RATIO * 100 - 1, window: 100 },
      }),
    ).toBe(false);
  });

  it("waits for an idle session", () => {
    const usage = { used: 90, window: 100 };
    expect(shouldAutoCompact({ usage, busy: true })).toBe(false);
    expect(shouldAutoCompact({ usage, pendingQuestion: true })).toBe(false);
    expect(shouldAutoCompact({ usage, queued: 1 })).toBe(false);
    expect(shouldAutoCompact({ usage, worktreeRemoved: true })).toBe(false);
    expect(shouldAutoCompact({ usage, remote: true })).toBe(false);
  });

  it("attempts only once per crossing", () => {
    expect(
      shouldAutoCompact({
        usage: { used: 90, window: 100 },
        alreadyAttempted: true,
      }),
    ).toBe(false);
  });
});

describe("serializeCompactionTranscript", () => {
  it("keeps the visible conversation and skips private activity", () => {
    const text = serializeCompactionTranscript([
      block("user", "Fix the login bug"),
      block("reasoning", "secret chain of thought"),
      block("approval", "Approve rm -rf"),
      block("system", "status ping"),
      block("assistant", "I changed the validator"),
      block("tool", "Read file", {
        tool: { title: "Read file", detail: "line 10", preview: { path: "/repo/src/a.ts" } },
      }),
      block("user", "Thanks", { internal: true }),
    ], "/repo");
    expect(text).toContain("User\nFix the login bug");
    expect(text).toContain("Assistant\nI changed the validator");
    expect(text).toContain("Tool (Read file)");
    expect(text).toContain("File: /repo/src/a.ts");
    expect(text).not.toContain("secret chain of thought");
    expect(text).not.toContain("Approve rm -rf");
    expect(text).not.toContain("Thanks");
  });

  it("summarises only work since the last compaction marker", () => {
    const text = serializeCompactionTranscript([
      block("user", "old request"),
      compactionMarkerBlock("old summary"),
      block("user", "new request"),
    ]);
    expect(text).toContain("new request");
    expect(text).not.toContain("old request");
  });

  it("bounds the transcript from the newest end", () => {
    const blocks = Array.from({ length: 60 }, (_, index) =>
      block("assistant", `entry ${index} ` + "x".repeat(500)),
    );
    const text = serializeCompactionTranscript(blocks);
    expect(text.length).toBeLessThanOrEqual(24_000);
    expect(text).toContain("entry 59");
    expect(text).not.toContain("entry 0 ");
  });

  it("returns an empty string with nothing visible", () => {
    expect(serializeCompactionTranscript([block("system", "ping")])).toBe("");
  });
});

describe("buildCompactionPrompt", () => {
  it("asks for a continuation brief and embeds the transcript", () => {
    const prompt = buildCompactionPrompt("User\nFix the bug");
    expect(prompt).toContain("Summarize this VibeGrid coding session");
    expect(prompt).toContain("Do not answer the conversation or change any files");
    expect(prompt).toContain("User\nFix the bug");
  });

  it("does not fail on an empty transcript", () => {
    expect(buildCompactionPrompt("")).toContain("(no conversation recorded)");
  });
});

describe("applyVibeGridCompaction", () => {
  it("drops the provider thread so a fresh one is opened", () => {
    const session = sessionWith([
      block("user", "fix it"),
      block("assistant", "done"),
    ]);
    session.context = { used: 180_000, window: 200_000 };
    const compacted = applyVibeGridCompaction(session, "Fixed the validator.");
    expect(compacted.providerSessionId).toBeUndefined();
    expect(compacted.context).toBeUndefined();
    expect(compacted.compactionBrief).toBe("Fixed the validator.");
    expect(compacted.blocks).toHaveLength(3);
    expect(compacted.blocks[2]).toMatchObject({
      role: "system",
      statusKey: COMPACTION_STATUS_KEY,
      text: "Fixed the validator.",
    });
  });

  it("does not set an empty brief", () => {
    const compacted = applyVibeGridCompaction(sessionWith([]), "   ");
    expect(compacted.compactionBrief).toBeUndefined();
    expect(compacted.providerSessionId).toBeUndefined();
  });

  it("leaves the original session untouched", () => {
    const session = sessionWith([block("user", "fix it")]);
    applyVibeGridCompaction(session, "summary");
    expect(session.providerSessionId).toBe("thread-1");
    expect(session.blocks).toHaveLength(1);
  });
});

describe("wrapCompactionPrompt", () => {
  it("seeds the fresh thread with the brief", () => {
    const wrapped = wrapCompactionPrompt("Fixed the validator.", "Now add tests");
    expect(wrapped).toContain("This is not a new session");
    expect(wrapped).toContain("Now add tests");
    expect(wrapped).toContain("<compaction>");
    expect(wrapped).toContain("Fixed the validator.");
  });

  it("leaves the prompt alone when there is no brief", () => {
    expect(wrapCompactionPrompt("  ", "Now add tests")).toBe("Now add tests");
  });
});

describe("consumeCompactionBrief", () => {
  it("clears the brief after the first prompt is accepted", () => {
    const compacted = applyVibeGridCompaction(sessionWith([]), "summary");
    const consumed = consumeCompactionBrief(compacted);
    expect(consumed.compactionBrief).toBeUndefined();
    expect(consumed.providerSessionId).toBeUndefined();
  });

  it("is a no-op when no brief is set", () => {
    const session = sessionWith([]);
    expect(consumeCompactionBrief(session)).toBe(session);
  });
});
