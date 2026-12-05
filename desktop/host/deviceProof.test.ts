import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  PROOF_WINDOW_SECS,
  ProofReplayGuard,
  proofMessage,
  thumbprint,
  validatePublicJwk,
  verifyDeviceProof,
  type DevicePublicJwk,
} from "./deviceProof";

function keypair() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });
  const publicJwk = publicKey.export({ format: "jwk" }) as DevicePublicJwk;
  return { privateKey, publicJwk };
}

/** Sign the way the desktop signs: the raw r||s form, over the exact body. */
function prove(
  privateKey: ReturnType<typeof keypair>["privateKey"],
  input: { method: string; body: string; environmentId: string; iat?: number; jti?: string },
) {
  const iat = input.iat ?? Math.floor(Date.now() / 1_000);
  const jti = input.jti ?? "proof-id-1";
  const sig = sign(
    "sha256",
    Buffer.from(
      proofMessage(input.method, input.body, input.environmentId, iat, jti),
    ),
    { key: privateKey, dsaEncoding: "ieee-p1363" },
  ).toString("base64url");
  return { iat, jti, sig };
}

describe("device proofs", () => {
  it("signs the same string the desktop signs", () => {
    // Golden: the desktop's builder is tested against this same literal in
    // `crates/app-core/src/remote/device_key.rs`, so the two ends cannot
    // drift apart without a test failing on both sides.
    expect(
      proofMessage("files.create", '{"path":"/a"}', "env-1", 1_700_000_000, "j-1"),
    ).toBe(
      "vibegrid-req/v1\nfiles.create\n" +
        "b755d9a3d6caddc4f07594cbcbe6b07990d8787d03ff3ebb01c91899f8bddd5f" +
        "\nenv-1\n1700000000\nj-1",
    );
  });

  it("computes the RFC 7638 thumbprint the desktop computes", () => {
    // The same fixed key and the same expected value appear in the Rust test:
    // this number is the device's identity on the host.
    const jwk = {
      kty: "EC",
      crv: "P-256",
      x: "f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU",
      y: "x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0",
    };
    expect(thumbprint(jwk)).toBe("oKIywvGUpTVTyxMQ3bwIIeQUudfr_CkLMjCE19ECD-U");
    expect(thumbprint(jwk)).toHaveLength(43);
  });

  it("accepts a proof the device made and refuses the ways it could be reused", () => {
    const { privateKey, publicJwk } = keypair();
    const body = '{"path":"/a"}';
    const proof = prove(privateKey, {
      method: "files.create",
      body,
      environmentId: "env-1",
    });
    expect(
      verifyDeviceProof({
        jwk: publicJwk,
        method: "files.create",
        body,
        environmentId: "env-1",
        proof,
      }),
    ).toBeNull();

    // Another method, another body, another host, another device: all refused.
    for (const [method, other, environment] of [
      ["files.write", body, "env-1"],
      ["files.create", '{"path":"/b"}', "env-1"],
      ["files.create", body, "env-2"],
    ] as const)
      expect(
        verifyDeviceProof({
          jwk: publicJwk,
          method,
          body: other,
          environmentId: environment,
          proof,
        }),
      ).toMatch(/not signed by this device/);

    expect(
      verifyDeviceProof({
        jwk: keypair().publicJwk,
        method: "files.create",
        body,
        environmentId: "env-1",
        proof,
      }),
    ).toMatch(/not signed by this device/);
  });

  it("refuses a proof made too long before or after now", () => {
    const { privateKey, publicJwk } = keypair();
    const body = "{}";
    for (const offset of [PROOF_WINDOW_SECS + 1, -(PROOF_WINDOW_SECS + 1)]) {
      const proof = prove(privateKey, {
        method: "files.list",
        body,
        environmentId: "env-1",
        iat: Math.floor(Date.now() / 1_000) + offset,
      });
      expect(
        verifyDeviceProof({
          jwk: publicJwk,
          method: "files.list",
          body,
          environmentId: "env-1",
          proof,
        }),
      ).toMatch(/signed too long ago/);
    }
  });

  it("accepts a proof once and refuses it again inside the window", () => {
    const guard = new ProofReplayGuard();
    const now = Date.now();
    expect(guard.claim("device", "proof-a", now)).toBe(true);
    expect(guard.claim("device", "proof-a", now + 1_000)).toBe(false);
    // The same id from another device is a different proof.
    expect(guard.claim("other", "proof-a", now + 1_000)).toBe(true);
    // A replay after the window is refused by the timestamp; the guard forgets
    // it rather than growing for the life of the process.
    expect(guard.claim("device", "proof-a", now + 5 * 60_000)).toBe(true);
  });

  it("refuses a key it could not verify later", () => {
    const { publicJwk } = keypair();
    expect(validatePublicJwk(publicJwk)).toEqual(publicJwk);
    expect(() => validatePublicJwk(undefined)).toThrow(/missing/);
    expect(() => validatePublicJwk({ ...publicJwk, crv: "P-384" })).toThrow(/P-256/);
    expect(() => validatePublicJwk({ ...publicJwk, x: "short" })).toThrow(/coordinate/);
    // Well-formed base64url that is not a point on the curve.
    expect(() =>
      validatePublicJwk({ ...publicJwk, y: Buffer.alloc(32).toString("base64url") }),
    ).toThrow();
  });
});
