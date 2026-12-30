// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { newSession, type Session } from "../../sessions/model/session";
import {
  clearTurnAuthorityForTests,
  computeTurnAuthority,
  getTurnAuthority,
  lastHumanUserBlock,
  recordTurnAuthority,
  teammateTurnGetsFullAppAccess,
} from "./turnAuthority";
import type { TeammateDelegation } from "./types";

function delegation(overrides: Partial<TeammateDelegation> = {}): TeammateDelegation {
  return {
    delegationId: "d-1",
    requestId: "req-1",
    rootId: "d-root",
    depth: 2,
    chain: ["main", "backend"],
    fromTeammateId: "backend",
    fromSessionId: "s-backend",
    toTeammateId: "qa",
    toSessionId: "s-qa",
    messageId: "m-1",
    brief: "Verify the API",
    sourceMessages: [],
    humanRooted: true,
    state: "working",
    taskIds: [],
    createdAt: 100,
    updatedAt: 100,
    ...overrides,
  };
}

describe("turnAuthority", () => {
  beforeEach(() => {
    clearTurnAuthorityForTests();
  });

  it("distinguishes human prompts from automation, watch, heartbeat and report turns", () => {
    for (const prompt of [
      "Ship the dark mode toggle",
      "  Please review my diff",
    ]) {
      const a = computeTurnAuthority({ sessionId: "s1", prompt, delegations: [] });
      expect(a.humanRooted).toBe(true);
      expect(a.isReportTurn).toBe(false);
    }

    for (const prompt of [
      "teammates:report:d-1\n\nSummary",
      "teammates:checkin:tm-1",
      "Automation: nightly cleanup",
      "[Heartbeat] check status",
      "<habit_run id=\"h1\">",
      "",
      "   ",
    ]) {
      const a = computeTurnAuthority({ sessionId: "s1", prompt, delegations: [] });
      expect(a.humanRooted).toBe(false);
    }
    expect(
      computeTurnAuthority({ sessionId: "s1", prompt: "teammates:report:d-1", delegations: [] })
        .isReportTurn,
    ).toBe(true);
    expect(
      computeTurnAuthority({ sessionId: "s1", prompt: "[Heartbeat] ping", delegations: [] })
        .isReportTurn,
    ).toBe(true);
  });

  it("inherits humanRooted, chain and depth only from the referenced delegation", () => {
    const d = delegation({ humanRooted: false });
    const rooted = computeTurnAuthority({
      sessionId: "s-qa",
      prompt: "Crew delegation d-1 from Backend.\n\nBrief",
      delegations: [delegation({ humanRooted: true })],
      turnId: "turn-fixed",
    });
    expect(rooted).toMatchObject({
      turnId: "turn-fixed",
      humanRooted: true,
      depth: 2,
      chain: ["main", "backend"],
      delegationId: "d-1",
      rootId: "d-root",
      sourceMessageId: "delegation:d-1",
      isReportTurn: false,
    });

    const nonRooted = computeTurnAuthority({
      sessionId: "s-qa",
      prompt: "Crew delegation d-1 from Backend.",
      delegations: [d],
    });
    expect(nonRooted.humanRooted).toBe(false);

    const unknown = computeTurnAuthority({
      sessionId: "s-qa",
      prompt: "Crew delegation d-missing from Backend.",
      delegations: [d],
    });
    expect(unknown.humanRooted).toBe(false);
    expect(unknown.delegationId).toBe("d-missing");
  });

  it("picks last real human block and honors recorded registry over session fallback", () => {
    const s: Session = {
      ...newSession("claude", "/repo"),
      id: "s-1",
      blocks: [
        { id: "u1", role: "user", text: "Real human request", sentAt: 10 },
        { id: "draft", role: "user", text: "draft", draft: true, sentAt: 20 },
        {
          id: "auto",
          role: "user",
          text: "Automation: run checks",
          sentAt: 30,
        },
        {
          id: "habit",
          role: "user",
          text: "<habit_run>x</habit_run>",
          monoHabit: true,
          sentAt: 40,
        },
        {
          id: "internal",
          role: "user",
          text: "internal",
          internal: true,
          sentAt: 50,
        },
      ],
    };
    expect(lastHumanUserBlock(s)?.id).toBe("u1");

    const recorded = computeTurnAuthority({
      sessionId: "s-1",
      prompt: "teammates:report:d-1",
      session: s,
      delegations: [],
      turnId: "turn-rec",
    });
    recordTurnAuthority(recorded);
    expect(getTurnAuthority("s-1", s).turnId).toBe("turn-rec");
    expect(getTurnAuthority("s-1", s).humanRooted).toBe(false);

    clearTurnAuthorityForTests();
    const fallback = getTurnAuthority("s-1", s, []);
    expect(fallback.humanRooted).toBe(true);
    expect(fallback.userMessageId).toBe("u1");

    expect(getTurnAuthority("unknown-session").humanRooted).toBe(false);
  });

  it("grants full app access only to human turns that asked for /operator", () => {
    const access = (over: Partial<Parameters<typeof teammateTurnGetsFullAppAccess>[0]>) =>
      teammateTurnGetsFullAppAccess({
        prompt: "Archive the old sessions",
        operatorRequested: false,
        operatorEnabledInThread: false,
        automated: false,
        ...over,
      });
    expect(access({})).toBe(false);
    expect(access({ operatorRequested: true })).toBe(true);
    expect(access({ operatorEnabledInThread: true })).toBe(true);
    expect(access({ operatorEnabledInThread: true, automated: true })).toBe(false);
    for (const prompt of [
      '<habit_run id="h1">',
      "Automation: nightly",
      "teammates:report:d-1",
      "Crew delegation d-1 from Lead.",
    ]) {
      expect(access({ operatorRequested: true, prompt })).toBe(false);
    }
  });
});
