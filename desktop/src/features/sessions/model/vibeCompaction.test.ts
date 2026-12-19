import { describe, expect, it, vi } from "vitest";
import { newSession, type Block, type Session } from "./session";
import { COMPACTION_STATUS_KEY } from "./contextCompaction";
import { runVibeCompaction, type VibeCompactionDeps } from "./vibeCompaction";

function fixture(overrides: Partial<Session> = {}): Session {
  const blocks: Block[] = [
    { id: "u1", role: "user", text: "Fix the validator" },
    { id: "a1", role: "assistant", text: "Changed validate.ts" },
  ];
  return {
    ...newSession("fx", "/repo"),
    id: "test-session",
    providerSessionId: "old-thread",
    context: { used: 180_000, window: 200_000 },
    blocks,
    ...overrides,
  };
}

function deps(
  summary = "Changed validate.ts to reject empty input.",
): VibeCompactionDeps & { prompts: Array<{ harness: string; cwd: string; prompt: string }>; forgotten: string[] } {
  const prompts: Array<{ harness: string; cwd: string; prompt: string }> = [];
  const forgotten: string[] = [];
  return {
    prompts,
    forgotten,
    runPrompt: vi.fn(async (input) => {
      prompts.push(input);
      return summary;
    }),
    forgetSession: vi.fn(async (harness, sessionId) => {
      forgotten.push(`${harness}:${sessionId}`);
    }),
  };
}

describe("runVibeCompaction", () => {
  it("summarises with the chosen runner before dropping the provider thread", async () => {
    const session = fixture();
    const d = deps();
    const result = await runVibeCompaction(session, "/repo", "claude", d);

    expect(d.prompts).toHaveLength(1);
    expect(d.prompts[0]).toMatchObject({ harness: "claude", cwd: "/repo" });
    expect(d.prompts[0]?.prompt).toContain("Fix the validator");
    expect(d.prompts[0]?.prompt).toContain("Changed validate.ts");
    expect(d.forgotten).toEqual(["fx:test-session"]);
    expect(result.providerSessionId).toBeUndefined();
    expect(result.context).toBeUndefined();
    expect(result.compactionBrief).toBe(
      "Changed validate.ts to reject empty input.",
    );
  });

  it("leaves the original session untouched", async () => {
    const session = fixture();
    await runVibeCompaction(session, "/repo", "claude", deps());
    expect(session.providerSessionId).toBe("old-thread");
    expect(session.context).toEqual({ used: 180_000, window: 200_000 });
    expect(session.blocks).toHaveLength(2);
  });

  it("places the marker after the old transcript", async () => {
    const result = await runVibeCompaction(fixture(), "/repo", "claude", deps());
    expect(result.blocks).toHaveLength(3);
    expect(result.blocks[2]).toMatchObject({
      role: "system",
      statusKey: COMPACTION_STATUS_KEY,
    });
  });

  it("does not forget the provider thread when summarisation fails", async () => {
    const d = deps();
    d.runPrompt = vi.fn(async () => {
      throw new Error("runner offline");
    });
    await expect(
      runVibeCompaction(fixture(), "/repo", "claude", d),
    ).rejects.toThrow("runner offline");
    expect(d.forgotten).toEqual([]);
  });

  it("still compacts when forgetting the old thread fails", async () => {
    const d = deps();
    d.forgetSession = vi.fn(async () => {
      throw new Error("already gone");
    });
    const result = await runVibeCompaction(fixture(), "/repo", "claude", d);
    expect(result.providerSessionId).toBeUndefined();
    expect(result.compactionBrief).toBeTruthy();
  });

  it("uses a harness other than the session's own for summarisation", async () => {
    const d = deps();
    await runVibeCompaction(fixture(), "/repo", "codex", d);
    expect(d.prompts[0]?.harness).toBe("codex");
    expect(d.forgotten[0]).toBe("fx:test-session");
  });
});
