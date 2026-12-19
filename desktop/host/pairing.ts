import { createHash, randomInt } from "node:crypto";

const ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
const LENGTH = 8;

export const PAIRING_TTL_MS = 9 * 60_000;
export const MAX_LIVE_CODES = 5;

export function pairingCode(): string {
  let code = "";
  for (let index = 0; index < LENGTH; index++)
    code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}

export function normalizePairingCode(value: string): string {
  const code = value.toUpperCase().replace(/[\s-]/g, "");
  if (!new RegExp(`^[${ALPHABET}]{${LENGTH}}$`).test(code))
    throw new Error("Pairing code is invalid or expired");
  return code;
}

export function pairingHash(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

export class HandshakeLimiter {
  private attempts: number[] = [];
  constructor(
    private readonly limit = 10,
    private readonly windowMs = 60_000,
  ) {}

  attempt(now: number): boolean {
    this.attempts = this.attempts.filter((at) => now - at < this.windowMs);
    if (this.attempts.length >= this.limit) return false;
    this.attempts.push(now);
    return true;
  }
}
