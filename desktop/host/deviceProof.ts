import { createHash, createPublicKey, verify } from "node:crypto";

export const PROOF_VERSION = "vibegrid-req/v1";
export const PROOF_WINDOW_SECS = 60;
const SEEN_TTL_MS = (PROOF_WINDOW_SECS * 2 + 30) * 1_000;
const MAX_SEEN = 20_000;

export type DevicePublicJwk = {
  kty: string;
  crv: string;
  x: string;
  y: string;
};

export type DeviceProof = { iat: number; jti: string; sig: string };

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

export function thumbprint(jwk: DevicePublicJwk): string {
  const canonical = `{"crv":"${jwk.crv}","kty":"${jwk.kty}","x":"${jwk.x}","y":"${jwk.y}"}`;
  return createHash("sha256").update(canonical).digest("base64url");
}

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
  createPublicKey({ key: { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y }, format: "jwk" });
  return { kty: "EC", crv: "P-256", x: jwk.x!, y: jwk.y! };
}

type Seen = Map<string, number>;

export class ProofReplayGuard {
  private seen: Seen = new Map();
  constructor(private readonly max = MAX_SEEN) {}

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
  const valid =
    signature.length === 64 &&
    verify("sha256", Buffer.from(message), {
      key,
      dsaEncoding: "ieee-p1363",
    }, signature);
  return valid ? null : "This request was not signed by this device. Pair it again.";
}
