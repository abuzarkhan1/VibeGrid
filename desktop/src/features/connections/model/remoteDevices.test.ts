// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import {
  describeKeyAdded,
  describeLastUsed,
  revocationWarning,
  type RemoteDevice,
} from "./remoteDevices";

const device = (over: Partial<RemoteDevice> = {}): RemoteDevice => ({
  id: "d-1",
  name: "Laptop",
  hasKey: false,
  keyId: null,
  keyAdded: 0,
  lastUsed: 0,
  current: false,
  ...over,
});

describe("remote devices", () => {
  it("says when a device was last seen in words a person can check", () => {
    const now = Date.UTC(2025, 0, 10, 12, 0, 0);
    // Zero is the host's "no request has ever arrived", not 1970.
    expect(describeLastUsed(0, now)).toBe("Never used");
    expect(describeLastUsed(now - 30_000, now)).toBe("Just now");
    // A host whose clock is slightly ahead still reads as recent, not future.
    expect(describeLastUsed(now + 5_000, now)).toBe("Just now");
    expect(describeLastUsed(now - 60_000, now)).toBe("1 minute ago");
    expect(describeLastUsed(now - 5 * 60_000, now)).toBe("5 minutes ago");
    expect(describeLastUsed(now - 3 * 3_600_000, now)).toBe("3 hours ago");
    expect(describeLastUsed(now - 2 * 86_400_000, now)).toBe("2 days ago");
    expect(describeLastUsed(now - 400 * 86_400_000, now)).toContain("2023");
  });

  it("says when a key appeared, and nothing when there is none", () => {
    const now = Date.UTC(2025, 0, 10, 12, 0, 0);
    // A device with no key says nothing rather than "Key added 0 minutes ago".
    expect(describeKeyAdded(0, now)).toBe("");
    expect(describeKeyAdded(now - 30_000, now)).toBe("Key added just now");
    expect(describeKeyAdded(now - 90 * 60_000, now)).toBe("Key added 1 hour ago");
    expect(describeKeyAdded(now - 2 * 86_400_000, now)).toBe("Key added 2 days ago");
  });

  it("warns about revoking this computer differently from another one", () => {
    expect(revocationWarning(device({ current: true }))).toContain(
      "this desktop's access",
    );
    expect(revocationWarning(device({ name: "Studio Mac" }))).toContain(
      "Studio Mac will lose access",
    );
    // The host and its sessions are never stopped by a revocation.
    expect(revocationWarning(device({ name: "Studio Mac" }))).toContain(
      "keep running",
    );
  });
});
