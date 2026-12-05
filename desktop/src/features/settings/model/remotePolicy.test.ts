// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
import {
  loadRemotePolicy,
  refreshRemotePolicy,
  remotePolicySummary,
} from "./remotePolicy";

beforeEach(() => {
  invoke.mockReset();
});

describe("operator policy", () => {
  it("reads the stored policy and treats an unavailable host as none", async () => {
    invoke.mockResolvedValue(null);
    expect(await loadRemotePolicy()).toBeNull();
    invoke.mockRejectedValue(new Error("Policy unavailable"));
    expect(await loadRemotePolicy()).toBeNull();
    expect(invoke).toHaveBeenCalledWith("remote_policy_status");
  });

  it("refreshes through the signed endpoint only", async () => {
    invoke.mockRejectedValue(new Error("offline"));
    expect(await refreshRemotePolicy()).toBeNull();
    expect(invoke).toHaveBeenCalledWith("remote_policy_fetch");
  });

  it("sums up what is paused and when the policy lapses", () => {
    expect(remotePolicySummary(null)).toBe(
      "No operator policy applies to this build.",
    );
    expect(
      remotePolicySummary({
        version: 2,
        revision: 4,
        issuedAt: 1_700_000_000,
        expiresAt: 1_700_006_400,
        disabledFeatures: [],
        disabledProviders: [],
        minimumVersion: "0.17.0",
      }),
    ).toBe("Revision 4, nothing paused, valid until 2023-11-15.");
    expect(
      remotePolicySummary({
        version: 2,
        revision: 7,
        issuedAt: 1_700_000_000,
        expiresAt: 1_700_006_400,
        disabledFeatures: ["computer_use", "debugger"],
        disabledProviders: ["codex"],
        minimumVersion: "",
      }),
    ).toBe(
      "Revision 7: computer_use, debugger, codex paused until 2023-11-15.",
    );
  });
});
