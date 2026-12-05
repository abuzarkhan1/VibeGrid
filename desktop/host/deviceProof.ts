// FILE: deviceProof.ts
// Purpose: Verify that a request came from the device that paired, not from a
//          copy of its credential. A device key is a P-256 public key the host
//          stores at pairing; every request carries a signature over the exact
//          request body, the method, this host's identity and the moment.
// Layer: host (verification; mirrors crates/app-core/src/remote/device_key.rs)
//
// The signed string is a contract with the desktop. `proofMessage` is tested
// against the same golden literal as the Rust builder, so a change on either
// side fails a test instead of failing every request at run time.

import { createHash, createPublicKey, verify } from "node:crypto";

/** Bumped only if the signed string changes shape. */
export const PROOF_VERSION = "vibegrid-req/v1";
/** How far a proof's `iat` may be from this host's clock, each way. */
export const PROOF_WINDOW_SECS = 60;
/** Dropped proofs are remembered this long: a replay after the window is
 * refused by `iat` anyway, so this only has to outlive the window. */
const SEEN_TTL_MS = (PROOF_WINDOW_SECS * 2 + 30) * 1_000;
const MAX_SEEN = 20_000;

export type DevicePublicJwk = {
  kty: string;
  crv: string;
  x: string;
  y: string;
};

export type DeviceProof = { iat: number; jti: string; sig: string };

/** The string a device signs and this host rebuilds. */
export function proofMessage(
  method: string,
  body: string,
  environmentId: string,
  iat: number,
  jti: string,
): string {
  const digest = createHash("sha256").update(body).digest("hex");
  return `${PROOF_VERSION}\n${method}\n${digest}\n${environmentId}\n${iat}\n${jti}`;
}

/** RFC 7638 thumbprint: the device's id on this host, not its credential. */
export function thumbprint(jwk: DevicePublicJwk): string {
  const canonical = `{"crv":"${jwk.crv}","kty":"${jwk.kty}","x":"${jwk.x}","y":"${jwk.y}"}`;
  return createHash("sha256").update(canonical).digest("base64url");
}

/** Rejects a key this host could not verify later, at the moment it is offered
 * rather than on the first request that needs it. */
export function validatePublicJwk(value: unknown): DevicePublicJwk {
  if (!value || typeof value !== "object")
    throw new Error("Device key is missing");
  const jwk = value as Partial<DevicePublicJwk>;
  if (jwk.kty !== "EC" || jwk.crv !== "P-256")
    throw new Error("Device key must be an EC P-256 key");
  for (const [name, member] of [
    ["x", jwk.x],
    ["y", jwk.y],
  ] as const) {
    if (typeof member !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(member))
      throw new Error(`Device key ${name} is not a P-256 coordinate`);
  }
  // The curve check is what catches a coordinate that is well-formed base64url
  // but not on the curve.
  createPublicKey({ key: { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y }, format: "jwk" });
  return { kty: "EC", crv: "P-256", x: jwk.x!, y: jwk.y! };
}

type Seen = Map<string, number>;

/** Proofs already accepted, so one cannot be replayed inside its window. The
 * window is a minute wide, which bounds how many can be held. */
export class ProofReplayGuard {
  private seen: Seen = new Map();
  constructor(private readonly max = MAX_SEEN) {}

  /** Records a proof id. False when it was already used. */
  claim(deviceId: string, jti: string, now = Date.now()): boolean {
    this.prune(now);
    const key = `${deviceId}:${jti}`;
    if (this.seen.has(key)) return false;
    if (this.seen.size >= this.max) {
      const oldest = this.seen.keys().next();
      if (!oldest.done) this.seen.delete(oldest.value);
    }
    this.seen.set(key, now);
    return true;
  }

  private prune(now: number): void {
    for (const [key, at] of this.seen) {
      if (now - at <= SEEN_TTL_MS) break;
      this.seen.delete(key);
    }
  }
}

/** Why a proof was refused, in the words the desktop shows. */
export function verifyDeviceProof(input: {
  jwk: DevicePublicJwk;
  method: string;
  body: string;
  environmentId: string;
  proof: DeviceProof;
  now?: number;
}): string | null {
  const now = Math.floor((input.now ?? Date.now()) / 1_000);
  if (!Number.isFinite(input.proof.iat) || Math.abs(now - input.proof.iat) > PROOF_WINDOW_SECS)
    return "This request was signed too long ago. Check the clocks on both computers.";
  if (typeof input.proof.jti !== "string" || input.proof.jti.length < 8)
    return "This request's proof is not valid.";
  let key;
  try {
    key = createPublicKey({
      key: { kty: "EC", crv: "P-256", x: input.jwk.x, y: input.jwk.y },
      format: "jwk",
    });
  } catch {
    return "This device's key cannot be verified. Pair it again.";
  }
  const message = proofMessage(
    input.method,
    input.body,
    input.environmentId,
    input.proof.iat,
    input.proof.jti,
  );
  let signature: Buffer;
  try {
    signature = Buffer.from(input.proof.sig, "base64url");
  } catch {
    return "This request's signature is not valid.";
  }
  // `ieee-p1363` is the raw r||s form the P-256 signing side produces.
  const valid =
    signature.length === 64 &&
    verify("sha256", Buffer.from(message), {
      key,
      dsaEncoding: "ieee-p1363",
    }, signature);
  return valid ? null : "This request was not signed by this device. Pair it again.";
}
