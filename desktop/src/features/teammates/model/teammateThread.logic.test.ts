// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { Block } from "../../sessions/model/session";
import {
  GROUP_MS,
  SEPARATOR_GAP_MS,
  buildTeammateThreadRows,
  foldEarlierReplies,
  mateTyping,
  newDividerKey,
} from "./teammateThread.logic";
import { contrastRatio, bubbleColors, contrastWithWhite } from "./bubbleInk";
import { MASCOT_COLORS } from "./templates";
import { MASCOT_TONES } from "../kit/mascotTones";
import { stepWords } from "./stepWords";
import { buildTeammateRailLayout, deriveListEntry } from "./unread.logic";
import { applyTeammateEvent, createInitialTeammatesState } from "./teammatesStore";
import type {
  TeammateDelegation,
  TeammateProfile,
  TeammateReaction,
} from "./types";

const T0 = Date.now() - 2 * 60 * 60 * 1000;

function block(partial: Partial<Block> & { id: string; role: Block["role"] }): Block {
  return { text: "", ...partial } as Block;
}

function user(id: string, text: string, at: number): Block {
  return block({ id, role: "user", text, sentAt: at });
}

function reply(id: string, text: string, at: number): Block {
  return block({ id, role: "assistant", text, startedAt: at });
}

function tool(id: string, title: string, at: number): Block {
  return block({
    id,
    role: "tool",
    text: "",
    startedAt: at,
    tool: { kind: "execute", title, status: "completed", detail: "" } as Block["tool"],
  });
}

function messageRows(blocks: readonly Block[], extra?: Partial<Parameters<typeof buildTeammateThreadRows>[0]>) {
  const rows = buildTeammateThreadRows({
    blocks,
    sessionId: "s1",
    teammateId: "tm1",
    tasks: [],
    delegations: [],
    cards: [],
    reactions: [],
    ...extra,
  });
  return { rows, messages: rows.filter((r) => r.kind === "message") };
}

describe("bubble geometry and separators", () => {
  it("joins consecutive same-sender bubbles inside 5 minutes and breaks on side change or 5m gap", () => {
    const { messages } = messageRows([
      user("u1", "First", T0),
      user("u2", "Second", T0 + 60_000),
      reply("a1", "Reply one", T0 + 120_000),
      reply("a2", "Reply two", T0 + 240_000),
      reply("a3", "Reply later", T0 + 240_000 + GROUP_MS + 1),
    ]);
    expect(messages.map((m) => m.groupStart)).toEqual([true, false, true, false, true]);
    expect(messages.map((m) => m.joinedBelow)).toEqual([true, false, true, false, false]);
  });

  it("inserts hour/day separators for long gaps", () => {
    const { rows } = messageRows([
      user("u1", "Hello", T0),
      user("u2", "Back", T0 + SEPARATOR_GAP_MS + 1),
    ]);
    expect(rows.filter((r) => r.kind === "separator")).toHaveLength(2);
  });

  it("hides internal/managed prompts and starts a fresh turn group for them", () => {
    const internal = { ...user("u-hidden", "hidden wake", T0 + 1_000), internal: true };
    const { messages } = messageRows([
      user("u1", "Hi", T0),
      internal,
      reply("a1", "Done", T0 + 2_000),
    ]);
    expect(messages.map((m) => m.block.id)).toEqual(["u1", "a1"]);
    expect(messages[1]!.turnGroupId).toBe("u-hidden");
  });
});

describe("bubble contrast", () => {
  it("keeps white-ink contrast at or above 4.5 for non-kept mascot colors", () => {
    const candidates = [...MASCOT_COLORS, "#ffffff", "#ffeedd", "#14a3a3", "#d9a400"];
    for (const hex of candidates) {
      const { fill, ink } = bubbleColors(hex);
      const ratio = contrastRatio(ink, fill);
      expect(ratio).not.toBeNull();
      if (fill.toLowerCase() === hex.toLowerCase() && (hex === "#14a3a3" || hex === "#d9a400")) {
        expect(contrastWithWhite(hex) !== null && contrastWithWhite(hex)! < 3).toBe(ink === "#111111");
      } else if (hex.toLowerCase() !== "#14a3a3" && hex.toLowerCase() !== "#d9a400") {
        expect(ratio!).toBeGreaterThanOrEqual(4.5);
      }
    }
    for (const tone of MASCOT_TONES) {
      const { fill, ink } = bubbleColors(tone.color);
      if (tone.key === "teal" || tone.key === "yellow") {
        const whiteContrast = contrastWithWhite(tone.color)!;
        expect(ink).toBe(whiteContrast < 3 ? "#111111" : "#ffffff");
        expect(contrastRatio(ink, fill)!).toBeGreaterThanOrEqual(3);
      } else {
        expect(contrastRatio(ink, fill)!).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe("reactions, quotes and lone emoji", () => {
  it("aggregates DB reactions and toggles them through the store event reducer", () => {
    let state = createInitialTeammatesState();
    const reaction: TeammateReaction = {
      sessionId: "s1",
      messageId: "u1",
      emoji: "👍",
      actor: "user",
      createdAt: 1,
    };
    state = applyTeammateEvent(state, {
      kind: "reactions-changed",
      sessionId: "s1",
      messageId: "u1",
      reactions: [reaction],
    });
    expect(state.reactions).toHaveLength(1);
    state = applyTeammateEvent(state, {
      kind: "reactions-changed",
      sessionId: "s1",
      messageId: "u1",
      reactions: [],
    });
    expect(state.reactions).toHaveLength(0);

    const { messages } = messageRows([user("u1", "Ship it", T0)], {
      reactions: [
        { ...reaction, actor: "teammate", createdAt: 2 },
        reaction,
      ],
    });
    expect(messages[0]!.reactions).toEqual([
      { emoji: "👍", count: 2, mine: true, fromTeammate: true },
    ]);
  });

  it("renders lone-emoji and reaction-tag replies as badges on the user bubble, not bubbles", () => {
    const { messages } = messageRows([
      user("u1", "Thanks!", T0),
      reply("a1", "❤️", T0 + 1_000),
      reply("a2", "<reaction>🎉</reaction>", T0 + 2_000),
    ]);
    expect(messages).toHaveLength(1);
    expect(messages[0]!.reactions.map((r) => r.emoji).sort()).toEqual(["❤️", "🎉"]);
  });

  it("splits markdown quote replies and links them to the quoted message", () => {
    const { messages } = messageRows([
      user("u1", "Fix the nav bar", T0),
      reply("a1", "Done, fixed nav", T0 + 1_000),
      user("u2", "> Fix the nav bar\n\nAlso check mobile", T0 + 2_000),
    ]);
    expect(messages[2]!.text).toBe("Also check mobile");
    expect(messages[2]!.quoteTargetId).toBe("u1");
  });
});

describe("folding, silent check-ins and typing", () => {
  it("folds earlier assistant replies in a settled turn and expands on demand", () => {
    const blocks = [
      user("u1", "Start", T0),
      reply("a1", "Progress 1", T0 + 1_000),
      tool("t1", "Run npm test", T0 + 2_000),
      reply("a2", "Progress 2", T0 + 3_000),
      reply("a3", "Final result", T0 + 4_000),
    ];
    const base = messageRows(blocks).rows;
    const folded = foldEarlierReplies(base, { running: false, expanded: new Set() });
    expect(folded.some((r) => r.kind === "earlier")).toBe(true);
    expect(folded.filter((r) => r.kind === "message")).toHaveLength(2);
    const expanded = foldEarlierReplies(base, { running: false, expanded: new Set(["u1"]) });
    expect(expanded.filter((r) => r.kind === "message")).toHaveLength(4);
    expect(foldEarlierReplies(base, { running: true, expanded: new Set() })).toHaveLength(base.length);
  });

  it("keeps an expanded fold collapsible via its earlier toggle row", () => {
    const blocks = [
      user("u1", "Start", T0),
      reply("a1", "Progress 1", T0 + 1_000),
      reply("a2", "Progress 2", T0 + 2_000),
      reply("a3", "Final result", T0 + 3_000),
    ];
    const base = messageRows(blocks).rows;
    const expanded = foldEarlierReplies(base, { running: false, expanded: new Set(["u1"]) });
    const header = expanded.find((r) => r.kind === "earlier");
    expect(header?.groupKey).toBe("u1");
    const recollapsed = foldEarlierReplies(base, { running: false, expanded: new Set() });
    expect(recollapsed.filter((r) => r.kind === "message")).toHaveLength(2);
  });

  it("hides SILENT / NOTHING_TO_REPORT check-in pairs and keeps read divider clean", () => {
    const { rows, messages } = messageRows([
      user("u1", "Hi", T0),
      reply("a0", "Old reply", T0 + 1_000),
      user("u-cron", "Automation: heartbeat", T0 + 2_000),
      reply("a-silent", "SILENT", T0 + 3_000),
      user("u-watch", "teammates:checkin:watch-1", T0 + 4_000),
      reply("a-quiet", "NOTHING_TO_REPORT", T0 + 5_000),
    ]);
    expect(messages.map((m) => m.block.id)).toEqual(["u1", "a0"]);
    expect(newDividerKey(rows, T0 + 1_500)).toBeNull();
    const later = messageRows([...rows.flatMap(() => []), user("u1", "Hi", T0), reply("a0", "Old reply", T0 + 1_000), reply("a-new", "Fresh", T0 + 9_000)]).rows;
    expect(newDividerKey(later, T0 + 1_500)).toBe("msg:a-new");
  });

  it("computes mateTyping phases until final reply streams after last tool", () => {
    const runningTool = [user("u1", "Go", T0), tool("t1", "Run cargo test", T0 + 1_000)];
    const phase = mateTyping({ running: true, blocks: runningTool });
    expect(phase.answering).toBe(true);
    expect(phase.toolCount).toBe(1);
    const writing = mateTyping({
      running: true,
      blocks: [...runningTool, { ...reply("a1", "Here is the result", T0 + 5_000), streaming: true }],
    });
    expect(writing.answering).toBe(false);
  });
});

describe("stepWords and rail layout", () => {
  it("translates shell, git, file and crew tool calls into <=60 char phrases", () => {
    const samples = [
      stepWords({ itemType: "command_execution", command: "git status --short" }),
      stepWords({ itemType: "command_execution", command: "npm run typecheck" }),
      stepWords({ toolName: "Read", detail: JSON.stringify({ file_path: "/tmp/src/App.tsx" }) }),
      stepWords({ toolName: "Bash", detail: JSON.stringify({ command: "cargo test -p vibegrid-app teammates" }) }),
    ];
    for (const s of samples) {
      expect(s).toBeTruthy();
      expect(s!.length).toBeLessThanOrEqual(60);
    }
  });

  function profile(id: string, kind: TeammateProfile["kind"], pinned: boolean, status: TeammateProfile["status"] = "idle"): TeammateProfile {
    return {
      id,
      kind,
      name: id,
      role: "role",
      mascot: { shape: "circle", color: "#1a80fa" },
      scope: { projects: "all", paths: [] },
      chatModelSelection: { harness: "codex", model: "gpt" },
      autonomy: "auto",
      pinnedSkills: [],
      pinned,
      sessionId: `s-${id}`,
      status,
      revision: 0,
      createdAt: 1,
      updatedAt: 1,
      instructions: "",
      memory: "",
      rules: [],
    };
  }

  it("keeps non-waiting pinned/Main in tiles, promotes all waiting entries once into needsYou, and marks alone Main", () => {
    const main = profile("main", "main", true);
    const p1 = profile("a", "specialist", false);
    const p2 = profile("b", "specialist", true, "waiting");
    const entries = [
      deriveListEntry(main, { tasks: [], delegations: [] }),
      deriveListEntry(p1, { tasks: [], delegations: [] }),
      deriveListEntry(p2, { tasks: [], delegations: [{ state: "awaiting-start", toTeammateId: "b" } as TeammateDelegation] }),
    ];
    const layout = buildTeammateRailLayout(entries);
    expect(layout.tiles.map((t) => t.profile.id)).toEqual(["main"]);
    expect(layout.needsYou.map((t) => t.profile.id)).toEqual(["b"]);
    expect(layout.rest.map((t) => t.profile.id)).toEqual(["a"]);
    expect(layout.order.map((t) => t.profile.id)).toEqual(["main", "b", "a"]);

    const mainWaiting = buildTeammateRailLayout([
      deriveListEntry({ ...main, status: "waiting" }, { tasks: [], delegations: [] }),
      deriveListEntry(p1, { tasks: [], delegations: [] }),
    ]);
    expect(mainWaiting.tiles).toHaveLength(0);
    expect(mainWaiting.needsYou.map((t) => t.profile.id)).toEqual(["main"]);

    const alone = buildTeammateRailLayout(entries.slice(0, 1));
    expect(alone.alone).toBe(true);
  });
});
