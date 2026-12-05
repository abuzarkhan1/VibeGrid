import { describe, expect, it } from "vitest";
import {
  buildForkedSession,
  buildSeededForkSession,
  canForkFromTurn,
  forkDisabledReason,
  forkPrefixBlocks,
  harnessForkMode,
  harnessSupportsFork,
} from "./fork";
import { pendingHandoff } from "./handoff";
import { newSession, type Block, type HarnessId } from "./session";

function chat(blocks: Block[], harness: HarnessId = "pi") {
  return {
    ...newSession(harness, "/tmp"),
    providerSessionId: "sess-1",
    blocks,
  };
}

const transcript: Block[] = [
  { id: "u1", role: "user", text: "build the app" },
  { id: "a1", role: "assistant", text: "ok" },
  { id: "u2", role: "user", text: "add tests" },
  { id: "a2", role: "assistant", text: "done" },
];

describe("fork model", () => {
  it("maps every provider to its fork mode", () => {
    const native: HarnessId[] = ["pi", "omp", "opencode", "codex"];
    const seeded: HarnessId[] = ["claude"];
    const unsupported: HarnessId[] = [
      "cursor",
      "grok",
      "fx",
      "hermes",
      "antigravity",
      "devin",
    ];
    for (const id of native) {
      expect(harnessForkMode(id)).toBe("native");
      expect(harnessSupportsFork(id)).toBe(true);
    }
    for (const id of seeded) {
      expect(harnessForkMode(id)).toBe("seeded");
      expect(harnessSupportsFork(id)).toBe(true);
    }
    for (const id of unsupported) {
      expect(harnessForkMode(id)).toBeNull();
      expect(harnessSupportsFork(id)).toBe(false);
    }
  });

  it("gives forkable providers no disabled reason and others an honest one", () => {
    for (const id of ["pi", "omp", "opencode", "claude", "codex"] as const) {
      expect(forkDisabledReason(id)).toBeNull();
    }
    for (const id of ["cursor", "grok", "fx", "hermes"] as const) {
      expect(forkDisabledReason(id)).toBe(
        "Forking is not supported by this provider.",
      );
    }
  });

  it("carries the prefix up to and including the chosen turn", () => {
    expect(forkPrefixBlocks(transcript, 2).map((block) => block.id)).toEqual([
      "u1",
      "a1",
      "u2",
    ]);
    expect(forkPrefixBlocks(transcript, 0).map((block) => block.id)).toEqual([
      "u1",
    ]);
  });

  it("returns an empty prefix for an out-of-range turn", () => {
    expect(forkPrefixBlocks(transcript, -1)).toEqual([]);
    expect(forkPrefixBlocks(transcript, transcript.length)).toEqual([]);
    expect(forkPrefixBlocks([], 0)).toEqual([]);
  });

  it("allows forking a visible submitted user turn on an idle session", () => {
    expect(canForkFromTurn(chat(transcript), 0)).toBe(true);
    expect(canForkFromTurn(chat(transcript), 2)).toBe(true);
  });

  it("refuses assistant, draft, internal and blank turns", () => {
    expect(canForkFromTurn(chat(transcript), 1)).toBe(false);
    expect(
      canForkFromTurn(
        chat([{ id: "d", role: "user", text: "saved", draft: true }]),
        0,
      ),
    ).toBe(false);
    expect(
      canForkFromTurn(
        chat([{ id: "i", role: "user", text: "hidden", internal: true }]),
        0,
      ),
    ).toBe(false);
    expect(
      canForkFromTurn(chat([{ id: "b", role: "user", text: "   " }]), 0),
    ).toBe(false);
    expect(canForkFromTurn(chat(transcript), 99)).toBe(false);
  });

  it("refuses while the original conversation is busy or has no provider session", () => {
    expect(canForkFromTurn({ ...chat(transcript), busy: true }, 0)).toBe(false);
    expect(
      canForkFromTurn(
        { ...chat(transcript), providerSessionId: undefined },
        0,
      ),
    ).toBe(false);
    expect(
      canForkFromTurn(
        {
          ...chat(transcript),
          queuedMessages: [{ id: "q", text: "later" } as never],
        },
        0,
      ),
    ).toBe(false);
  });

  it("allows forking a submitted turn on seeded providers too", () => {
    expect(canForkFromTurn(chat(transcript, "claude"), 0)).toBe(true);
  });

  it("requires an exact provider boundary for a native Codex fork", () => {
    expect(
      canForkFromTurn(
        chat(
          [{ id: "u", role: "user", text: "selected", providerTurnId: "turn_1" }],
          "codex",
        ),
        0,
      ),
    ).toBe(true);
    expect(canForkFromTurn(chat(transcript, "codex"), 2)).toBe(false);
  });

  it("refuses unsupported providers and special side-conversation turns", () => {
    expect(canForkFromTurn(chat(transcript, "cursor"), 0)).toBe(false);
    expect(canForkFromTurn(chat(transcript, "grok"), 0)).toBe(false);
    expect(
      canForkFromTurn(
        chat([
          {
            id: "ci",
            role: "user",
            text: "Fix CI",
            ciContext: "evidence",
          },
        ]),
        0,
      ),
    ).toBe(false);
  });
});

describe("buildForkedSession", () => {
  it("creates a fresh thread bound to the forked id with the prefix transcript", () => {
    const original = {
      ...chat(transcript),
      title: "My chat",
      providerAccountId: "acct",
      worktreeCwd: "/tmp/wt",
      branch: "main",
    };
    const forked = buildForkedSession(original, 2, "sess-forked");

    expect(forked.id).not.toBe(original.id);
    expect(forked.harness).toBe("pi");
    expect(forked.cwd).toBe("/tmp");
    expect(forked.providerSessionId).toBe("sess-forked");
    expect(forked.blocks.map((block) => block.id)).toEqual(["u1", "a1", "u2"]);
    expect(forked.providerAccountId).toBe("acct");
    expect(forked.worktreeCwd).toBe("/tmp/wt");
    expect(forked.branch).toBe("main");
    expect(forked.title).toBe("My chat");
    expect(forked.busy).toBeFalsy();
    expect(forked.pendingQuestion).toBeUndefined();
    // The original is never mutated.
    expect(original.providerSessionId).toBe("sess-1");
    expect(original.blocks).toHaveLength(4);
  });
});

describe("buildSeededForkSession", () => {
  it("seeds a thread with the prefix, the recap divider and no binding", () => {
    const original = {
      ...chat(transcript, "claude"),
      title: "My chat",
      providerAccountId: "acct",
      worktreeCwd: "/tmp/wt",
      branch: "main",
    };
    const seeded = buildSeededForkSession(original, 2);

    expect(seeded.id).not.toBe(original.id);
    expect(seeded.harness).toBe("claude");
    expect(seeded.cwd).toBe("/tmp");
    expect(seeded.providerSessionId).toBeUndefined();
    expect(seeded.providerAccountId).toBe("acct");
    expect(seeded.worktreeCwd).toBe("/tmp/wt");
    expect(seeded.branch).toBe("main");
    expect(seeded.title).toBe("My chat");
    expect(seeded.blocks.slice(0, 3).map((block) => block.id)).toEqual([
      "u1",
      "a1",
      "u2",
    ]);

    const divider = seeded.blocks[3];
    expect(divider.role).toBe("handoff");
    expect(divider.handoff).toMatchObject({
      from: "claude",
      to: "claude",
      status: "ready",
      pending: true,
    });
    expect(divider.text).toContain("## Session so far");
    expect(divider.text).toContain("add tests");
    // Replies after the chosen turn never leak into the seed.
    expect(divider.text).not.toContain("done");

    // The existing one-shot handoff machinery wraps the first send.
    expect(pendingHandoff(seeded)?.text).toBe(divider.text);

    // The original is never mutated.
    expect(original.providerSessionId).toBe("sess-1");
    expect(original.blocks).toHaveLength(4);
  });
});