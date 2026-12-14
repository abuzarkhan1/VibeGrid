import { createRoot } from "react-dom/client";
import { SessionGoalBar } from "../../src/features/sessions/ui/SessionGoalBar";
import { signalSessionGoal } from "../../src/features/sessions/model/sessionGoalStore";
import "../../src/styles/index.css";

// The real goal bar over a mocked local store, so pause/resume rebasing and
// the compact chrome are exercised without a whole session around them.
type Goal = {
  sessionId: string;
  goal: string;
  startedAt: number;
  pausedAt: number | null;
  updatedAt: number;
  outcome?: "active" | "achieved" | "blocked";
  blockedTurns?: number;
  outcomeAt?: number | null;
  verificationStatus?: "verified" | "rejected" | "unverified" | "error" | null;
  verificationNote?: string | null;
  verificationEvidence?: string[];
  verifiedAt?: number | null;
};

const sessionId = "session-1";
let goal: Goal | null = {
  sessionId,
  goal: "Port the persistent goal loop and prove it with tests",
  startedAt: Date.now() - 12 * 60_000,
  pausedAt: null,
  updatedAt: Date.now(),
};

const invoke = async (command: string, args: Record<string, unknown> = {}) => {
  const now = Date.now();
  if (command === "session_goal_get") return goal;
  if (command === "session_goal_set") {
    const text = String(args.goal);
    const base: Goal = {
      sessionId,
      goal: text,
      startedAt: now,
      pausedAt: null,
      updatedAt: now,
      outcome: "active",
      blockedTurns: 0,
      outcomeAt: null,
      verificationStatus: null,
      verificationNote: null,
      verificationEvidence: [],
      verifiedAt: null,
    };
    if (text.includes("verified goal")) {
      goal = {
        ...base,
        outcome: "achieved",
        outcomeAt: now,
        verificationStatus: "verified",
        verificationNote: "All checks passed",
        verificationEvidence: ["npm test"],
        verifiedAt: now,
      };
    } else if (text.includes("rejected goal")) {
      goal = {
        ...base,
        verificationStatus: "rejected",
        verificationNote: "Tests are still failing",
      };
    } else if (text.includes("error goal")) {
      goal = {
        ...base,
        verificationStatus: "error",
        verificationNote: "Goal verification timed out",
      };
    } else if (text.includes("blocked goal")) {
      goal = {
        ...base,
        outcome: "blocked",
        blockedTurns: 3,
        outcomeAt: now,
      };
    } else {
      goal = base;
    }
    return goal;
  }
  if (command === "session_goal_signal") {
    await new Promise((resolve) => setTimeout(resolve, 400));
    if (!goal) return null;
    const verification = args.verification as
      | { status?: "verified" | "rejected" | "unverified" | "error"; note?: string; evidence?: string[] }
      | undefined;
    if (verification?.status === "verified") {
      goal = {
        ...goal,
        outcome: "achieved",
        outcomeAt: now,
        verificationStatus: "verified",
        verificationNote: verification.note ?? "Goal completion verified",
        verificationEvidence: verification.evidence ?? [],
        verifiedAt: now,
      };
    } else {
      goal = {
        ...goal,
        verificationStatus: verification?.status ?? "unverified",
        verificationNote:
          verification?.note ?? "Completion claim was not verified",
        verificationEvidence: verification?.evidence ?? [],
        verifiedAt: null,
      };
    }
    return goal;
  }
  if (command === "session_goal_set_paused") {
    if (!goal) return null;
    if (args.paused) {
      goal = goal.pausedAt == null
        ? { ...goal, pausedAt: now, updatedAt: now }
        : goal;
    } else if (goal.pausedAt != null) {
      goal = {
        ...goal,
        startedAt: goal.startedAt + (now - goal.pausedAt),
        pausedAt: null,
        updatedAt: now,
      };
    }
    return goal;
  }
  if (command === "session_goal_clear") {
    goal = null;
    return;
  }
  if (command === "plugin:event|unlisten") return;
  if (command.startsWith("plugin:event|")) return 0;
  throw new Error(`Unavailable fixture service: ${command}`);
};

Object.assign(window, {
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
  __TAURI_INTERNALS__: {
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { label: "main" },
    },
    transformCallback: () => 0,
    invoke,
  },
});

window.addEventListener("error", (event) => {
  const log = document.createElement("pre");
  log.style.cssText =
    "position:fixed;inset:0;z-index:99999;background:#222;color:#fff;padding:16px;overflow:auto";
  log.textContent = event.error?.stack ?? event.message;
  document.body.append(log);
});

function Harness() {
  return (
    <div>
      <SessionGoalBar sessionId={sessionId} />
      <button
        type="button"
        className="m-2 rounded-md border border-content/15 px-2 py-1 text-[11px] text-content"
        onClick={() => void signalSessionGoal(sessionId, "achieved")}
      >
        Simulate completion
      </button>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Harness />);
