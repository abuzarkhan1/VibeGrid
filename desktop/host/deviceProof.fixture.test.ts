import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { thumbprint, verifyDeviceProof, type DevicePublicJwk, type DeviceProof } from "./deviceProof";

// The desktop signs, the host verifies. The file is written by
// `crates/app-core/src/remote/device_key.rs`'s signing path and asserted by
// that side too, so one signature is checked by two independent implementations
// of the same canonical string. If either drifts, one of the two tests fails.
/** The fixture was signed once, so it is verified against its own moment: the
 * window is about the clock, not about this file being old. */
const NOW = 1_700_000_000_000;

const fixture = JSON.parse(
  readFileSync(new URL("./testdata/device-proof.json", import.meta.url), "utf8"),
) as {
  method: string;
  environmentId: string;
  body: string;
  jwk: DevicePublicJwk;
  jkt: string;
  proof: DeviceProof;
  proofHeader: string;
};

describe("a proof signed by the desktop", () => {
  it("is accepted by the host", () => {
    expect(
      verifyDeviceProof({
        jwk: fixture.jwk,
        method: fixture.method,
        body: fixture.body,
        environmentId: fixture.environmentId,
        proof: fixture.proof,
        now: NOW,
      }),
    ).toBeNull();
  });

  it("names the same key as the desktop names it", () => {
    expect(thumbprint(fixture.jwk)).toBe(fixture.jkt);
  });

  it("does not survive a body that changed on the way", () => {
    expect(
      verifyDeviceProof({
        jwk: fixture.jwk,
        method: fixture.method,
        body: fixture.body.replace("/tmp/fixture.txt", "/tmp/other.txt"),
        environmentId: fixture.environmentId,
        proof: fixture.proof,
        now: NOW,
      }),
    ).toMatch(/not signed by this device/);
    // Nor another host's identity.
    expect(
      verifyDeviceProof({
        jwk: fixture.jwk,
        method: fixture.method,
        body: fixture.body,
        environmentId: "env-other",
        proof: fixture.proof,
        now: NOW,
      }),
    ).toMatch(/not signed by this device/);
  });

  it("travels in the header the desktop sends", () => {
    // The header is what the host actually reads.
    const decoded = JSON.parse(
      Buffer.from(fixture.proofHeader, "base64url").toString("utf8"),
    ) as DeviceProof;
    expect(decoded).toEqual(fixture.proof);
  });
});
