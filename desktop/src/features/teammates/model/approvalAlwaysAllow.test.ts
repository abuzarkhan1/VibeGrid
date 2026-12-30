import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearSessionAllowedCommandsForTests,
  createApprovalRulesRuntime,
} from "./approvalRulesRuntime";
import { updateTeammatesState, resetTeammatesStoreForTests } from "./teammatesStore";
import type { TeammateProfile, TeammateTask } from "./types";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: () => false,
}));

type GateEvent = Parameters<ReturnType<typeof createApprovalRulesRuntime>["handleGatePassed"]>[1];

function shellEvent(requestId: number, command: string, kind = "execute"): GateEvent {
  return {
    type: "approval.requested",
    requestId,
    kind,
    title: command,
    command,
    preview: { title: command },
  } as GateEvent;
}

function mate(id: string, sessionId: string): TeammateProfile {
  return {
    id,
    kind: "specialist",
    name: id,
    role: "Dev",
    mascot: { shape: "circle", color: "#1a80fa" },
    scope: { projects: ["/repo"], paths: [] },
    chatModelSelection: { harness: "claude", model: "" },
    autonomy: "ask",
    pinnedSkills: [],
    pinned: false,
    sessionId,
    status: "idle",
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    instructions: "",
    memory: "",
    rules: [],
  };
}

function fakeBackend() {
  const pending = new Map<string, { command: string; sessionId: string }>();
  const rules = new Map<string, Set<string>>();
  const ownerOfSession = new Map<string, string>();
  const addRule = (teammateId: string, sessionId: string, requestId: number) => {
    const key = `${sessionId}::${requestId}`;
    const entry = pending.get(key);
    if (!entry || ownerOfSession.get(sessionId) !== teammateId) {
      throw new Error("Pending command does not belong to this teammate session");
    }
    const set = rules.get(teammateId) ?? new Set<string>();
    set.add(entry.command);
    rules.set(teammateId, set);
  };
  const invokeFn = vi.fn(async (command: string, args?: Record<string, unknown>) => {
    const a = args ?? {};
    if (command === "teammates_register_pending_command") {
      pending.set(`${String(a.sessionId)}::${Number(a.requestId)}`, {
        command: String(a.command),
        sessionId: String(a.sessionId),
      });
      return null;
    }
    if (command === "teammates_clear_pending_command") {
      if (a.requestId === null || a.requestId === undefined) {
        for (const k of [...pending.keys()]) if (k.startsWith(`${String(a.sessionId)}::`)) pending.delete(k);
      } else {
        pending.delete(`${String(a.sessionId)}::${Number(a.requestId)}`);
      }
      return null;
    }
    if (command === "teammates_resolve_pending_command") {
      const entry = pending.get(`${String(a.sessionId)}::${Number(a.requestId)}`);
      if (!entry) throw new Error("Pending command expired");
      return entry.command;
    }
    if (command === "teammates_add_rule") {
      addRule(String(a.teammateId), String(a.sessionId), Number(a.requestId));
      return null;
    }
    if (command === "teammates_matching_rule") {
      const sid = String(a.sessionId);
      const owner = ownerOfSession.get(sid);
      const cmd = String(a.command);
      if (!owner) return null;
      return rules.get(owner)?.has(cmd) ? { teammateId: owner, command: cmd } : null;
    }
    if (command === "teammates_session_owner") {
      return ownerOfSession.get(String(a.sessionId)) ?? null;
    }
    return null;
  });
  return { pending, rules, ownerOfSession, addRule, invokeFn };
}

describe("M6-Verify Always allow flow", () => {
  beforeEach(() => {
    clearSessionAllowedCommandsForTests();
    resetTeammatesStoreForTests();
    const back = mate("back", "s-back");
    updateTeammatesState((s) => ({
      ...s,
      loaded: true,
      profiles: [back, mate("front", "s-front")],
      tasks: [
        {
          taskId: "task-w1",
          teammateId: "back",
          targetProjectCwd: "/repo",
          title: "Worker",
          state: "working",
          stoppedByUser: false,
          workerSessionId: "w-back-1",
          revision: 1,
          createdAt: 1,
          updatedAt: 1,
        } as TeammateTask,
      ],
    }));
  });

  it("applies a mate rule to identical exact commands in coordinator and worker sessions, scoped to mate and command", async () => {
    const backend = fakeBackend();
    backend.ownerOfSession.set("s-back", "back");
    backend.ownerOfSession.set("w-back-1", "back");
    backend.ownerOfSession.set("s-front", "front");
    backend.ownerOfSession.set("s-other", "other");

    const approved: Array<{ sessionId: string; requestId: number }> = [];
    const notices: string[] = [];
    const pendingIds = new Set(["s-back::1", "s-back::2", "w-back-1::3", "s-back::4", "s-front::5", "s-back::6"]);
    const runtime = createApprovalRulesRuntime({
      approve: (session, requestId) => {
        approved.push({ sessionId: session.id, requestId });
        pendingIds.delete(`${session.id}::${requestId}`);
      },
      deny: () => {},
      notify: (sessionId, text) => notices.push(`${sessionId}: ${text}`),
      invokeFn: backend.invokeFn,
      isApprovalPending: (sessionId, requestId) => pendingIds.has(`${sessionId}::${requestId}`),
    });

    await runtime.handleGatePassed({ id: "s-back", harness: "claude" }, shellEvent(1, "pnpm test"));
    expect(approved).toHaveLength(0);

    backend.addRule("back", "s-back", 1);
    runtime.observeLifecycle("s-back", [{ type: "approval.resolved", requestId: 1 } as never]);

    await runtime.handleGatePassed({ id: "s-back", harness: "claude" }, shellEvent(2, "pnpm test"));
    await runtime.handleGatePassed({ id: "w-back-1", harness: "claude" }, shellEvent(3, "pnpm test"));
    expect(approved).toEqual([
      { sessionId: "s-back", requestId: 2 },
      { sessionId: "w-back-1", requestId: 3 },
    ]);
    expect(notices).toEqual(["s-back: Rule allowed: pnpm test", "w-back-1: Rule allowed: pnpm test"]);

    await runtime.handleGatePassed({ id: "s-back", harness: "claude" }, shellEvent(4, "pnpm test && rm -rf build"));
    await runtime.handleGatePassed({ id: "s-front", harness: "claude" }, shellEvent(5, "pnpm test"));
    await runtime.handleGatePassed({ id: "s-back", harness: "claude" }, shellEvent(6, "read_file", "read"));
    await runtime.idle();
    expect(approved).toHaveLength(2);
  });
});
