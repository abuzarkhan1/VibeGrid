// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  allowCommandForSession,
  approvalEventCommand,
  clearSessionAllowedCommandsForTests,
  createApprovalRulesRuntime,
  decideAutoApproval,
  ruleAllowedNoticeText,
} from "./approvalRulesRuntime";
import type { HarnessEvent } from "../../../integrations/harness/core/types";

const mockStore = vi.hoisted(() => ({
  state: {
    profiles: [] as Array<{ id: string; sessionId: string; scope?: { projects: "all" | string[]; paths: string[] } }>,
    tasks: [] as Array<{ teammateId: string; workerSessionId?: string }>,
  },
}));

vi.mock("./teammatesStore", () => ({
  getTeammatesState: () => mockStore.state,
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
  isTauri: () => false,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

const session = { id: "s-1", harness: "claude" };

function approvalEvent(overrides: Partial<Extract<HarnessEvent, { type: "approval.requested" }>> = {}) {
  return {
    type: "approval.requested" as const,
    requestId: 10,
    title: "Bash",
    kind: "execute",
    command: "npm test",
    ...overrides,
  };
}

describe("approvalRulesRuntime", () => {
  beforeEach(() => {
    clearSessionAllowedCommandsForTests();
    mockStore.state.profiles = [{ id: "tm-1", sessionId: "s-1" }];
    mockStore.state.tasks = [];
  });

  it("derives command from event command or shell preview only", () => {
    expect(approvalEventCommand(approvalEvent({ command: " ls -la " }))).toBe("ls -la");
    expect(
      approvalEventCommand(
        approvalEvent({ command: undefined, kind: "bash", preview: { title: "echo hi" } as never, title: "fallback" }),
      ),
    ).toBe("echo hi");
    expect(
      approvalEventCommand(approvalEvent({ command: "", kind: "edit", title: "Edit file.ts" })),
    ).toBe("");
    expect(decideAutoApproval({ command: "ls", ownerTeammateId: null, sessionAllowed: true, persistedRule: true }).approve).toBe(false);
    expect(decideAutoApproval({ command: "ls", ownerTeammateId: "tm-1", sessionAllowed: false, persistedRule: false }).reason).toBe("no-rule");
    expect(ruleAllowedNoticeText("ls -la")).toBe("Rule allowed: ls -la");
  });

  it("registers pending command, auto-approves on persisted rule and notifies with Rule allowed", async () => {
    const approve = vi.fn();
    const notify = vi.fn();
    const invokeFn = vi.fn(async (cmd: string) => {
      if (cmd === "teammates_matching_rule") return { command: "npm test" };
      return null;
    });
    const rt = createApprovalRulesRuntime({ approve, notify, invokeFn });
    await rt.handleGatePassed(session, approvalEvent());
    expect(invokeFn).toHaveBeenCalledWith("teammates_register_pending_command", {
      sessionId: "s-1",
      requestId: 10,
      command: "npm test",
      harness: "claude",
    });
    expect(approve).toHaveBeenCalledWith(session, 10);
    expect(notify).toHaveBeenCalledWith("s-1", "Rule allowed: npm test");
    expect(invokeFn).toHaveBeenCalledWith("teammates_clear_pending_command", {
      sessionId: "s-1",
      requestId: 10,
    });
  });

  it("uses session allowlist without querying persisted rules and respects hook veto", async () => {
    const approve = vi.fn();
    const notify = vi.fn();
    const invokeFn = vi.fn(async (cmd: string) => {
      if (cmd === "teammates_matching_rule") return { command: "npm test" };
      return null;
    });
    allowCommandForSession("s-1", "npm test");
    const rt = createApprovalRulesRuntime({ approve, notify, invokeFn });
    await rt.handleGatePassed(session, approvalEvent());
    expect(approve).toHaveBeenCalledTimes(1);
    expect(invokeFn).not.toHaveBeenCalledWith("teammates_matching_rule", expect.anything());

    const vetoedEvent = approvalEvent({ requestId: 11 });
    rt.markVetoed("s-1", 11);
    await rt.handleGatePassed(session, vetoedEvent);
    expect(approve).toHaveBeenCalledTimes(1);

    await rt.handleGatePassed(session, approvalEvent({ requestId: 12, kind: "edit", command: "", title: "Edit" }));
    expect(approve).toHaveBeenCalledTimes(1);
  });

  it("does not cache null owner across a transient miss and scopes worker sessions via task owner", async () => {
    let ownerCalls = 0;
    const invokeFn = vi.fn(async (cmd: string) => {
      if (cmd === "teammates_session_owner") {
        ownerCalls += 1;
        return ownerCalls === 1 ? null : "tm-late";
      }
      if (cmd === "teammates_matching_rule") return { command: "npm test" };
      return null;
    });
    mockStore.state.profiles = [];
    const approve = vi.fn();
    const notify = vi.fn();
    const rt = createApprovalRulesRuntime({ approve, notify, invokeFn });

    await rt.handleGatePassed(session, approvalEvent({ requestId: 20 }));
    expect(approve).not.toHaveBeenCalled();
    await rt.handleGatePassed(session, approvalEvent({ requestId: 21 }));
    expect(approve).toHaveBeenCalledTimes(1);
    expect(ownerCalls).toBe(2);

    mockStore.state.tasks = [{ teammateId: "tm-worker", workerSessionId: "w-sess" }];
    await rt.handleGatePassed({ id: "w-sess", harness: "codex" }, approvalEvent({ requestId: 22 }));
    expect(approve).toHaveBeenCalledTimes(2);
  });

  it("skips approval if it is no longer pending and clears allowlists on session.ended", async () => {
    const approve = vi.fn();
    const notify = vi.fn();
    const invokeFn = vi.fn(async (cmd: string) =>
      cmd === "teammates_matching_rule" ? { command: "npm test" } : null,
    );
    const isPending = vi.fn(() => false);
    const rt = createApprovalRulesRuntime({ approve, notify, invokeFn, isApprovalPending: isPending });
    await rt.handleGatePassed(session, approvalEvent({ requestId: 30 }));
    expect(approve).not.toHaveBeenCalled();

    allowCommandForSession("s-1", "npm test");
    rt.observeLifecycle("s-1", [
      { type: "approval.resolved", requestId: 31, decision: "deny" },
      { type: "session.ended", sessionId: "s-1", reason: "closed" } as unknown as HarnessEvent,
    ]);
    expect(
      invokeFn.mock.calls.filter(([c]) => c === "teammates_clear_pending_command"),
    ).toHaveLength(1);

    const isPending2 = vi.fn(() => true);
    const noRuleInvoke = vi.fn(async (cmd: string) =>
      cmd === "teammates_matching_rule" ? null : null,
    );
    const rt2 = createApprovalRulesRuntime({ approve, notify, invokeFn: noRuleInvoke, isApprovalPending: isPending2 });
    await rt2.handleGatePassed(session, approvalEvent({ requestId: 32 }));
    expect(approve).not.toHaveBeenCalled();
  });

  it("blocks auto-approval when teammate capability disables shell commands", async () => {
    const approve = vi.fn();
    const notify = vi.fn();
    const invokeFn = vi.fn(async (cmd: string) =>
      cmd === "teammates_matching_rule" ? { command: "npm test" } : null,
    );
    const rt = createApprovalRulesRuntime({
      approve,
      notify,
      invokeFn,
      getCapabilities: async () => ({
        canWriteFiles: true,
        canRunShell: false,
        canUseBrowser: true,
        canGitPush: false,
        enforcePathScope: false,
      }),
    });
    await rt.handleGatePassed(session, approvalEvent({ requestId: 44 }));
    expect(approve).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(
      "s-1",
      expect.stringMatching(/Guardrail held approval/i),
    );
  });

  it("enforces read-only file writes, path scope globs, and browser restrictions at approval gate", async () => {
    const approve = vi.fn();
    const notify = vi.fn();
    const invokeFn = vi.fn(async () => null);
    mockStore.state.profiles = [
      { id: "tm-1", sessionId: "s-1", scope: { projects: "all", paths: ["docs/**", "*.md"] } },
    ];

    const rt = createApprovalRulesRuntime({
      approve,
      notify,
      invokeFn,
      getCapabilities: async () => ({
        canWriteFiles: true,
        canRunShell: true,
        canUseBrowser: false,
        canGitPush: false,
        enforcePathScope: true,
      }),
    });

    await rt.handleGatePassed(
      session,
      approvalEvent({
        requestId: 50,
        kind: "edit",
        title: "Write file",
        command: undefined,
        preview: { paths: ["src/secret.ts"] } as unknown as ApprovalRequestedEvent["preview"],
      }),
    );
    expect(notify).toHaveBeenCalledWith(
      "s-1",
      expect.stringMatching(/outside this teammate's enforced folder scope/i),
    );

    await rt.handleGatePassed(
      session,
      approvalEvent({
        requestId: 51,
        kind: "browser",
        title: "Open browser",
        command: undefined,
      }),
    );
    expect(notify).toHaveBeenCalledWith(
      "s-1",
      expect.stringMatching(/Browser automation is disabled/i),
    );
    expect(approve).not.toHaveBeenCalled();
  });
});
