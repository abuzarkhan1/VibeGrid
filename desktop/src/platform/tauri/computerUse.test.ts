import { beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  COMPUTER_USE_ERROR_CODES,
  computerUseAction,
  computerUseErrorMessage,
  computerUseGrant,
  computerUseKill,
  computerUseObserve,
  computerUseRequestApproval,
  computerUseRequestRearm,
  computerUseRevoke,
  computerUseStatus,
  type ComputerUseActionRequest,
  type ComputerUseGrantRequest,
  type ComputerUseObservation,
} from "./computerUse";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const target = { windowId: 42, pid: 200, bundleId: "com.example.notes" };
const grantRequest: ComputerUseGrantRequest = {
  caller: "main",
  sessionId: "session-a",
  target,
  actions: ["observe", "capture"],
  ttlMs: 30_000,
  actionBudget: 2,
};
const actionRequest: ComputerUseActionRequest = {
  grantId: "grant-1",
  sessionId: "session-a",
  kind: "capture",
  target,
  input: { kind: "none" },
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(invoke).mockResolvedValue(undefined);
});

describe("Computer Use command wrappers", () => {
  it("reads status without request data", async () => {
    const status = {
      platform: "macos",
      supported: true,
      permissionGranted: true,
      accessibilityPermissionGranted: false,
    };
    vi.mocked(invoke).mockResolvedValue(status);

    await expect(computerUseStatus()).resolves.toBe(status);
    expect(invoke).toHaveBeenCalledExactlyOnceWith("computer_use_status");
  });

  it("asks the native host to confirm an approval and a re-arm", async () => {
    vi.mocked(invoke)
      .mockResolvedValueOnce("approval-1")
      .mockResolvedValueOnce({ killed: false, generation: 2 });

    await expect(computerUseRequestApproval(grantRequest)).resolves.toBe(
      "approval-1",
    );
    await expect(computerUseRequestRearm()).resolves.toEqual({
      killed: false,
      generation: 2,
    });
    expect(vi.mocked(invoke).mock.calls).toEqual([
      ["computer_use_request_approval", { request: grantRequest }],
      ["computer_use_request_rearm"],
    ]);
  });

  it("passes the native approval ticket with a grant request", async () => {
    const grant = { id: "grant-1" };
    vi.mocked(invoke).mockResolvedValue(grant);

    await expect(computerUseGrant(grantRequest, "approval-1")).resolves.toBe(
      grant,
    );
    expect(invoke).toHaveBeenCalledExactlyOnceWith("computer_use_grant", {
      request: grantRequest,
      approvalId: "approval-1",
    });
  });

  it("revokes by grant id without impersonating the agent session", async () => {
    await computerUseRevoke("grant-1");
    expect(invoke).toHaveBeenCalledExactlyOnceWith("computer_use_revoke", {
      grantId: "grant-1",
    });
  });

  it("engages the kill switch without caller-supplied authority", async () => {
    const status = { killed: true, generation: 1 };
    vi.mocked(invoke).mockResolvedValue(status);
    await expect(computerUseKill()).resolves.toBe(status);
    expect(invoke).toHaveBeenCalledExactlyOnceWith("computer_use_kill");
  });

  it("dispatches observations and actions through distinct commands", async () => {
    const observation = {
      observedAtMs: 10,
      content: { kind: "windows", windows: [] },
      untrusted: true,
    };
    vi.mocked(invoke).mockResolvedValue(observation);

    await expect(computerUseObserve(actionRequest)).resolves.toBe(observation);
    await expect(computerUseAction(actionRequest)).resolves.toBe(observation);
    expect(vi.mocked(invoke).mock.calls).toEqual([
      ["computer_use_observe", { request: actionRequest }],
      ["computer_use_action", { request: actionRequest }],
    ]);
  });

  it("keeps inspect out of mutation observation receipts", () => {
    type MutationAction = Extract<
      ComputerUseObservation["content"],
      { kind: "action" }
    >["action"];

    expectTypeOf<MutationAction>().extract<"inspect">().toBeNever();
  });

  it("types inspected elements as a first-class observation", () => {
    const observation: ComputerUseObservation = {
      observedAtMs: 12,
      untrusted: true,
      content: {
        kind: "elements",
        target,
        elements: [
          {
            id: 7,
            role: "AXButton",
            title: "Save",
            value: "",
            description: "",
            bounds: null,
            enabled: true,
          },
        ],
      },
    };

    expect(observation.content.kind).toBe("elements");
  });

  it("does not turn a rejected command into a successful no-op", async () => {
    vi.mocked(invoke).mockRejectedValue("approval_required");
    await expect(computerUseGrant(grantRequest, "missing")).rejects.toBe(
      "approval_required",
    );
  });
});

describe("Computer Use errors", () => {
  it("carries element ids and background delivery to the host", async () => {
    vi.mocked(invoke).mockResolvedValue({
      observedAtMs: 11,
      content: { kind: "elements", target, elements: [] },
      untrusted: true,
    });
    const elementAction: ComputerUseActionRequest = {
      ...actionRequest,
      kind: "click",
      input: { kind: "element", id: 7 },
      delivery: "background",
    };

    await computerUseAction(elementAction);
    expect(invoke).toHaveBeenCalledExactlyOnceWith("computer_use_action", {
      request: elementAction,
    });

    // A request written before delivery existed still leaves it to the host's
    // background default rather than being filled in with foreground here.
    const { delivery: _omitted, ...withoutDelivery } = elementAction;
    await computerUseAction(withoutDelivery);
    expect(vi.mocked(invoke).mock.lastCall).toEqual([
      "computer_use_action",
      { request: withoutDelivery },
    ]);
    expect(withoutDelivery).not.toHaveProperty("delivery");
  });

  it("names a stale element id instead of leaving the agent guessing", () => {
    const message = computerUseErrorMessage("element_not_found");
    expect(message).toContain("Inspect the window again");
    expect(message).not.toBe(computerUseErrorMessage("observation_failed"));
  });

  it("provides stable, distinct copy for every host error", () => {
    const messages = COMPUTER_USE_ERROR_CODES.map(computerUseErrorMessage);
    expect(messages.every((message) => message.endsWith("."))).toBe(true);
    expect(new Set(messages).size).toBe(COMPUTER_USE_ERROR_CODES.length);
  });

  it("names native approval and unsupported behavior explicitly", () => {
    expect(computerUseErrorMessage("approval_required")).toContain("native");
    expect(computerUseErrorMessage("unsupported_platform")).toContain(
      "platform",
    );
    expect(computerUseErrorMessage("unsupported_action")).toContain(
      "not supported",
    );
  });
});
