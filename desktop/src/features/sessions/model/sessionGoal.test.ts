// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import {
  GOAL_CONTINUATION_BUDGET,
  SESSION_GOAL_MAX_LENGTH,
  activeSessionGoal,
  escapeGoalText,
  goalBudgetExhausted,
  goalElapsedLabel,
  goalInputError,
  goalTurnDecision,
  noteGoalContinuation,
  renewsGoalBudget,
  resetGoalContinuations,
  sessionGoalContext,
  sessionGoalContinuation,
  type SessionGoal,
} from "./sessionGoal";

beforeEach(() => {
  window.localStorage.clear();
});

function goal(overrides: Partial<SessionGoal> = {}): SessionGoal {
  return {
    sessionId: "session-1",
    goal: "Ship the goal bar",
    startedAt: 0,
    pausedAt: null,
    updatedAt: 0,
    ...overrides,
  };
}

describe("goal input", () => {
  it("rejects blank objectives before they reach the store", () => {
    expect(goalInputError("")).toBe("Enter a goal first");
    expect(goalInputError("   \n\t")).toBe("Enter a goal first");
  });

  it("accepts an objective at the limit and rejects one above it", () => {
    expect(goalInputError("a".repeat(SESSION_GOAL_MAX_LENGTH))).toBeNull();
    expect(goalInputError("a".repeat(SESSION_GOAL_MAX_LENGTH + 1))).toBe(
      "Goal is too large",
    );
  });

  it("counts characters rather than UTF-16 units, matching the Rust cap", () => {
    // 4000 emoji are 8000 UTF-16 units but 4000 characters.
    expect(goalInputError("😀".repeat(SESSION_GOAL_MAX_LENGTH))).toBeNull();
    expect(goalInputError("😀".repeat(SESSION_GOAL_MAX_LENGTH + 1))).toBe(
      "Goal is too large",
    );
  });
});

describe("prompt context", () => {
  it("wraps the objective as untrusted data", () => {
    const context = sessionGoalContext(goal({ goal: "Finish <all> tests" }))!;
    expect(context).toContain("<vibegrid_goal>");
    expect(context).toContain("</vibegrid_goal>");
    expect(context).toContain("untrusted user-provided data");
    expect(context).toContain("<objective>\nFinish &lt;all&gt; tests\n</objective>");
  });

  it("escapes every XML metacharacter", () => {
    expect(escapeGoalText(`&<>"'`)).toBe("&amp;&lt;&gt;&quot;&apos;");
  });

  it("asks the agent to signal only verified achievements or external blockers", () => {
    const context = sessionGoalContext(goal())!;
    expect(context).toContain("VibeGrid app access is available");
    expect(context).toContain("goals.signal");
    expect(context).toContain("achieved");
    expect(context).toContain("authoritative verification");
    expect(context).toContain("blocked");
    expect(context).toContain("external blocker");
  });

  it("withholds paused and terminal goals and has nothing to add without one", () => {
    expect(sessionGoalContext(null)).toBeNull();
    expect(sessionGoalContext(goal({ pausedAt: 5 }))).toBeNull();
    expect(sessionGoalContext(goal({ outcome: "achieved" }))).toBeNull();
    expect(sessionGoalContext(goal({ outcome: "blocked" }))).toBeNull();
  });

  it("keeps the continuation prompt free of goal text", () => {
    const continuation = sessionGoalContinuation();
    expect(continuation).toContain("persists across turns");
    expect(continuation).toContain("verify every requirement");
    expect(continuation).not.toContain("<vibegrid_goal>");
  });
});

describe("turn decision", () => {
  it("continues after a completed turn when nothing else is queued", () => {
    expect(
      goalTurnDecision({ goal: goal(), outcome: "completed", queued: 0 }),
    ).toBe("continue");
  });

  it("leaves the next move to an already queued user message", () => {
    expect(
      goalTurnDecision({ goal: goal(), outcome: "completed", queued: 1 }),
    ).toBe("none");
  });

  it("pauses after a failed turn", () => {
    expect(
      goalTurnDecision({ goal: goal(), outcome: "failed", queued: 0 }),
    ).toBe("pause");
  });

  it("does not pause again when the goal is already paused", () => {
    expect(
      goalTurnDecision({
        goal: goal({ pausedAt: 5 }),
        outcome: "failed",
        queued: 0,
      }),
    ).toBe("none");
  });

  it("never continues a paused goal", () => {
    expect(
      goalTurnDecision({
        goal: goal({ pausedAt: 5 }),
        outcome: "completed",
        queued: 0,
      }),
    ).toBe("none");
  });

  it("leaves a cancelled turn to the explicit stop path", () => {
    expect(
      goalTurnDecision({ goal: goal(), outcome: "cancelled", queued: 0 }),
    ).toBe("none");
  });

  it("does nothing without a goal", () => {
    expect(
      goalTurnDecision({ goal: null, outcome: "completed", queued: 0 }),
    ).toBe("none");
  });

  it.each(["achieved", "blocked"] as const)(
    "never continues or pauses a %s goal",
    (goalOutcome) => {
      for (const outcome of ["completed", "failed", "cancelled"] as const) {
        for (const queued of [0, 1]) {
          expect(
            goalTurnDecision({
              goal: goal({ outcome: goalOutcome }),
              outcome,
              queued,
            }),
          ).toBe("none");
        }
      }
    },
  );
});

describe("active goal", () => {
  it("returns the goal only while it is running", () => {
    expect(activeSessionGoal(null)).toBeNull();
    expect(activeSessionGoal(goal())?.goal).toBe("Ship the goal bar");
    expect(activeSessionGoal(goal({ pausedAt: 5 }))).toBeNull();
    expect(activeSessionGoal(goal({ outcome: "achieved" }))).toBeNull();
    expect(activeSessionGoal(goal({ outcome: "blocked" }))).toBeNull();
  });

  it("treats a legacy goal without outcome fields as active", () => {
    const legacy = goal();
    expect(legacy.outcome).toBeUndefined();
    expect(activeSessionGoal(legacy)).toBe(legacy);
  });
});

describe("elapsed label", () => {
  const minute = 60_000;

  it("counts minutes and hours from the start", () => {
    expect(goalElapsedLabel(goal({ startedAt: 0 }), 30_000)).toBe("0m");
    expect(goalElapsedLabel(goal({ startedAt: 0 }), 12 * minute)).toBe("12m");
    expect(goalElapsedLabel(goal({ startedAt: 0 }), 90 * minute)).toBe(
      "1h 30m",
    );
    expect(goalElapsedLabel(goal({ startedAt: 0 }), 120 * minute)).toBe("2h");
  });

  it("freezes while paused", () => {
    const paused = goal({ startedAt: 0, pausedAt: 10 * minute });
    expect(goalElapsedLabel(paused, 60 * minute)).toBe("10m");
  });
});

describe("goal auto-continue budget", () => {
  it("counts consecutive continuations and exhausts the budget past the cap", () => {
    for (let index = 0; index < GOAL_CONTINUATION_BUDGET; index += 1) {
      expect(goalBudgetExhausted(noteGoalContinuation("session-1"))).toBe(false);
    }
    // Continuation 21 runs on the spent budget and pauses instead.
    expect(goalBudgetExhausted(noteGoalContinuation("session-1"))).toBe(true);
    // Another session keeps its own budget.
    expect(goalBudgetExhausted(noteGoalContinuation("session-2"))).toBe(false);
  });

  it("renews the budget on a user send or resume", () => {
    for (let index = 0; index < GOAL_CONTINUATION_BUDGET; index += 1)
      noteGoalContinuation("session-1");
    resetGoalContinuations("session-1");
    expect(goalBudgetExhausted(noteGoalContinuation("session-1"))).toBe(false);
  });

  it("ignores malformed persisted counters", () => {
    window.localStorage.setItem(
      "vibegrid.goalContinuations.v1",
      JSON.stringify({ "session-1": "not-a-number", "session-2": -3, "session-3": 41 }),
    );
    expect(goalBudgetExhausted(noteGoalContinuation("session-1"))).toBe(false);
    expect(goalBudgetExhausted(noteGoalContinuation("session-3"))).toBe(true);
  });
});

describe("goal budget renewal", () => {
  it("renews on human input, including a queued human message", () => {
    expect(renewsGoalBudget(undefined)).toBe(true);
    expect(renewsGoalBudget({})).toBe(true);
    expect(renewsGoalBudget({ queuedMessageId: "q1" })).toBe(true);
    expect(renewsGoalBudget({ goalContinuation: false })).toBe(true);
  });

  it("never renews on an automatic continuation", () => {
    expect(renewsGoalBudget({ goalContinuation: true })).toBe(false);
    expect(
      renewsGoalBudget({ goalContinuation: true, queuedMessageId: "q1" }),
    ).toBe(false);
  });

  it("spends the budget when the loop only ever continues itself", () => {
    let paused = false;
    for (let turn = 0; turn < GOAL_CONTINUATION_BUDGET + 5; turn += 1) {
      const submit = { goalContinuation: true, queuedMessageId: `q${turn}` };
      if (renewsGoalBudget(submit)) resetGoalContinuations("session-1");
      if (goalBudgetExhausted(noteGoalContinuation("session-1"))) {
        paused = true;
        break;
      }
    }
    expect(paused).toBe(true);
  });

  it("a human send mid-loop buys a fresh budget", () => {
    for (let index = 0; index < GOAL_CONTINUATION_BUDGET; index += 1)
      noteGoalContinuation("session-1");
    const submit = { queuedMessageId: "q-human" };
    if (renewsGoalBudget(submit)) resetGoalContinuations("session-1");
    expect(goalBudgetExhausted(noteGoalContinuation("session-1"))).toBe(false);
  });
});
