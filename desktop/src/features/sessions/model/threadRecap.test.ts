// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { Block } from "./session";
import {
  buildThreadRecapPrompt,
  deriveThreadRecapSource,
  persistThreadRecapCache,
  pruneThreadRecapCache,
  readThreadRecapCache,
  resolveThreadRecapIdleMs,
  sanitizeThreadRecap,
  shouldGenerateThreadRecap,
  type PersistedThreadRecap,
} from "./threadRecap";

function reply(id: string, text: string, extra: Partial<Block> = {}): Block {
  return { id, role: "assistant", text, ...extra };
}

function prompt(id: string, text: string): Block {
  return { id, role: "user", text, startedAt: 1 };
}

function turn(count: number, prefix = "reply"): Block[] {
  return Array.from({ length: count }, (_, index) =>
    reply(`a${index + 1}`, `${prefix} ${index + 1}`),
  );
}

describe("thread recap source", () => {
  it("reads the last six settled messages on a first recap", () => {
    const source = deriveThreadRecapSource({
      sessionId: "s1",
      title: "Fix the parser",
      blocks: [
        ...turn(8),
        { id: "t1", role: "tool", text: "ran tests" },
        { id: "r1", role: "reasoning", text: "thinking" },
        reply("stream", "still writing", { streaming: true }),
      ],
      hasPreviousRecap: false,
    });

    expect(source.hasNewMaterial).toBe(true);
    expect(source.latestBlockId).toBe("a8");
    expect(source.newMaterial).toContain("Thread: Fix the parser");
    expect(source.newMaterial).toContain("[assistant] reply 8");
    expect(source.newMaterial).toContain("[assistant] reply 3");
    expect(source.newMaterial).not.toContain("reply 2");
    expect(source.newMaterial).not.toContain("ran tests");
    expect(source.newMaterial).not.toContain("still writing");
  });

  it("only reads what came after the covered message", () => {
    const source = deriveThreadRecapSource({
      sessionId: "s1",
      title: "t",
      blocks: [...turn(8), prompt("u1", "next")],
      previousCoveredBlockId: "a5",
      hasPreviousRecap: true,
    });

    expect(source.hasNewMaterial).toBe(true);
    expect(source.newMaterial).toContain("[assistant] reply 6");
    expect(source.newMaterial).toContain("[assistant] reply 8");
    expect(source.newMaterial).toContain("[user] next");
    expect(source.newMaterial).not.toContain("reply 5");
  });

  it("caps a delta recap at four messages", () => {
    const source = deriveThreadRecapSource({
      sessionId: "s1",
      title: "t",
      blocks: turn(8),
      previousCoveredBlockId: "a1",
      hasPreviousRecap: true,
    });

    expect(source.newMaterial).toContain("reply 5");
    expect(source.newMaterial).toContain("reply 8");
    expect(source.newMaterial).not.toContain("reply 4");
  });

  it("reports no new material once the recap covers the newest reply", () => {
    const source = deriveThreadRecapSource({
      sessionId: "s1",
      title: "t",
      blocks: turn(3),
      previousCoveredBlockId: "a3",
      hasPreviousRecap: true,
    });

    expect(source.hasNewMaterial).toBe(false);
    expect(source.newMaterial).not.toContain("reply 3");
  });

  it("keeps the signature stable across unrelated blocks and moves it with the latest reply", () => {
    const base = {
      sessionId: "s1",
      title: "t",
      blocks: turn(2),
      hasPreviousRecap: false,
    };
    const first = deriveThreadRecapSource(base);
    const withTool = deriveThreadRecapSource({
      ...base,
      blocks: [...base.blocks, { id: "t1", role: "tool", text: "ran" }],
    });
    const grown = deriveThreadRecapSource({
      ...base,
      blocks: [...base.blocks, reply("a3", "reply 3")],
    });

    expect(withTool.signature).toBe(first.signature);
    expect(grown.signature).not.toBe(first.signature);
  });

  it("summarises the state the transcript cannot show", () => {
    const source = deriveThreadRecapSource({
      sessionId: "s1",
      title: "t",
      blocks: turn(2),
      hasPreviousRecap: false,
      pendingApproval: true,
      planReady: true,
      latestFailed: true,
    });

    expect(source.currentState).toContain("Pending: approval required");
    expect(source.currentState).toContain("Pending: actionable proposed plan");
    expect(source.currentState).toContain("Latest turn: failed");
  });

  it("truncates a long reply and caps the material", () => {
    const long = deriveThreadRecapSource({
      sessionId: "s1",
      title: "t",
      blocks: [reply("a1", "x".repeat(900))],
      hasPreviousRecap: false,
    });
    expect(long.newMaterial).toContain("[truncated]");
    expect(long.newMaterial.length).toBeLessThan(700);

    const many = deriveThreadRecapSource({
      sessionId: "s1",
      title: "t",
      blocks: turn(6, "y".repeat(900)),
      hasPreviousRecap: false,
    });
    expect(many.newMaterial).toContain("[truncated]");
    expect(many.newMaterial.length).toBeLessThanOrEqual(4_000);
  });
});

describe("thread recap prompt", () => {
  it("carries the previous recap, the material and the state", () => {
    const prompt = buildThreadRecapPrompt({
      previousRecap: "Old recap",
      newMaterial: "[assistant] reply",
      currentState: "Latest turn: failed",
    });

    expect(prompt).toContain("Old recap");
    expect(prompt).toContain("[assistant] reply");
    expect(prompt).toContain("Latest turn: failed");
    expect(prompt).toContain("maximum 220 characters");
    expect(prompt).toContain("plain text");
  });
});

describe("thread recap sanitizer", () => {
  it("flattens the reply and drops a recap prefix", () => {
    expect(sanitizeThreadRecap("  Recap:   Fixed the\nparser. ")).toBe(
      "Fixed the parser.",
    );
  });

  it("clips a long recap at the panel budget", () => {
    const value = sanitizeThreadRecap("word ".repeat(100));
    expect(value.length).toBeLessThanOrEqual(240);
    expect(value.endsWith("...")).toBe(true);
  });

  it("falls back to the previous recap, then to a placeholder", () => {
    expect(sanitizeThreadRecap("   ", "Kept  this")).toBe("Kept this");
    expect(sanitizeThreadRecap("")).toBe("No meaningful recap yet.");
  });
});

describe("thread recap scheduling", () => {
  it("waits longer once a recap exists", () => {
    expect(resolveThreadRecapIdleMs({ hasExistingRecap: false })).toBe(12_000);
    expect(resolveThreadRecapIdleMs({ hasExistingRecap: true })).toBe(35_000);
  });

  it("generates only for a settled thread with uncovered material", () => {
    const ready = {
      enabled: true,
      settled: true,
      hasStreamingReply: false,
      hasNewMaterial: true,
      signature: "sig-1",
    };

    expect(shouldGenerateThreadRecap(ready)).toBe(true);
    expect(shouldGenerateThreadRecap({ ...ready, enabled: false })).toBe(false);
    expect(shouldGenerateThreadRecap({ ...ready, settled: false })).toBe(false);
    expect(
      shouldGenerateThreadRecap({ ...ready, hasStreamingReply: true }),
    ).toBe(false);
    expect(shouldGenerateThreadRecap({ ...ready, hasNewMaterial: false })).toBe(
      false,
    );
    expect(
      shouldGenerateThreadRecap({ ...ready, cachedSignature: "sig-1" }),
    ).toBe(false);
    expect(
      shouldGenerateThreadRecap({ ...ready, failedSignature: "sig-1" }),
    ).toBe(false);
    expect(
      shouldGenerateThreadRecap({ ...ready, inFlightSignature: "sig-1" }),
    ).toBe(false);
  });
});

describe("thread recap cache", () => {
  function entry(text: string, updatedAt: number): PersistedThreadRecap {
    return {
      text,
      coveredBlockId: "a1",
      sourceSignature: `sig-${text}`,
      updatedAt,
    };
  }

  it("round-trips through localStorage and drops broken entries", () => {
    localStorage.clear();
    persistThreadRecapCache({
      s1: entry("Kept", 2),
      s2: { text: "  ", sourceSignature: "x", updatedAt: 1, coveredBlockId: null },
    });

    const read = readThreadRecapCache();
    expect(Object.keys(read)).toEqual(["s1"]);
    expect(read.s1.text).toBe("Kept");

    localStorage.setItem("vibegrid.threadRecaps.v1", "{");
    expect(readThreadRecapCache()).toEqual({});
  });

  it("keeps only the eighty newest recaps", () => {
    const cache = Object.fromEntries(
      Array.from({ length: 85 }, (_, index) => [
        `s${index}`,
        entry(`recap ${index}`, index),
      ]),
    );
    const pruned = pruneThreadRecapCache(cache);
    expect(Object.keys(pruned)).toHaveLength(80);
    expect(pruned.s84).toBeDefined();
    expect(pruned.s4).toBeUndefined();
  });
});
