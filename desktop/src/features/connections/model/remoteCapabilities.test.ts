// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import {
  HOST_CAPABILITY,
  REQUIRED_HOST_CAPABILITIES,
  hostCapabilityIssue,
  hostMissingRequired,
  hostSupports,
  hostUpdateHint,
} from "./remoteCapabilities";

const host = (...capabilities: string[]) => ({ capabilities });

describe("hostSupports", () => {
  it("says no when the host is gone, unlabelled, or silent", () => {
    expect(hostSupports(undefined, HOST_CAPABILITY.sessions)).toBe(false);
    expect(hostSupports({}, HOST_CAPABILITY.sessions)).toBe(false);
    expect(hostSupports(host(), HOST_CAPABILITY.sessions)).toBe(false);
  });

  it("answers from the advertised list, not from a version number", () => {
    expect(hostSupports(host("sessions"), HOST_CAPABILITY.sessions)).toBe(true);
    // A newer desktop cannot assume a feature an older host never named.
    expect(
      hostSupports(host("sessions"), HOST_CAPABILITY.projectFolders),
    ).toBe(false);
  });
});

describe("hostCapabilityIssue", () => {
  it("asks for a reconnect when the computer is not connected", () => {
    expect(
      hostCapabilityIssue(undefined, HOST_CAPABILITY.hostSettings),
    ).toEqual({
      message: "This computer is not connected. Reconnect it and try again.",
      action: "reconnect",
    });
  });

  it("names the feature and tells the user to update the host", () => {
    const issue = hostCapabilityIssue(
      host("sessions"),
      HOST_CAPABILITY.projectFolders,
      "Studio",
    );
    expect(issue?.action).toBe("update-host");
    expect(issue?.message).toContain("Studio");
    expect(issue?.message).toContain("additional project folders");
    expect(issue?.message).toContain("Update VibeGrid on that computer");
  });

  it("is silent when the host can do it", () => {
    expect(
      hostCapabilityIssue(
        host("projects.additionalFolders"),
        HOST_CAPABILITY.projectFolders,
      ),
    ).toBeNull();
  });
});

describe("hostUpdateHint", () => {
  it("says nothing when the host carries what the row needs", () => {
    expect(
      hostUpdateHint(host("workspace.run", "git.worktreeCreate")),
    ).toBeNull();
  });

  it("lists the missing features instead of a fixed sentence", () => {
    expect(hostUpdateHint(host("workspace.run"))).toBe(
      "Connected · host update needed for creating worktrees",
    );
    expect(hostUpdateHint(host())).toBe(
      "Connected · host update needed for Explorer and Changes and creating worktrees",
    );
  });

  it("keeps the row's own needs when a caller passes them", () => {
    expect(
      hostUpdateHint(host(), [HOST_CAPABILITY.removeEmptyProject]),
    ).toBe("Connected · host update needed for removing a project from the sidebar");
  });
});

describe("hostMissingRequired", () => {
  it("makes only the capabilities a shell cannot run without required", () => {
    expect(REQUIRED_HOST_CAPABILITIES).toEqual(["sessions"]);
    expect(hostMissingRequired(host())).toEqual(["sessions"]);
    expect(hostMissingRequired(host("sessions"))).toEqual([]);
    // An optional feature never makes a host unusable.
    expect(hostMissingRequired(host("sessions"))).toEqual([]);
  });
});
