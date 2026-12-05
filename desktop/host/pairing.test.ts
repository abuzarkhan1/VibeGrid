import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  HandshakeLimiter,
  normalizePairingCode,
  pairingCode,
} from "./pairing";
import { RequestBudget } from "./budget";
import { HostStore } from "./store";

const stores: HostStore[] = [];
const directories: string[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function store() {
  const directory = mkdtempSync(join(tmpdir(), "vibegrid-pairing-"));
  directories.push(directory);
  const value = new HostStore(join(directory, "host.db"));
  stores.push(value);
  return value;
}

describe("pairing codes", () => {
  it("generates eight unambiguous characters and normalizes input", () => {
    const seen = new Set<string>();
    for (let index = 0; index < 200; index++) {
      const code = pairingCode();
      expect(code).toMatch(/^[ABCDEFGHJKMNPQRSTVWXYZ23456789]{8}$/);
      seen.add(code);
    }
    expect(seen.size).toBe(200);
    expect(normalizePairingCode(" ab-cd ef23 ")).toBe("ABCDEF23");
    for (const bad of ["", "ABCDEF2", "ABCDEF234", "ABCDEF20", "ABCDEF2I", "ABCDEF2U"]) {
      expect(() => normalizePairingCode(bad), bad).toThrow(
        "Pairing code is invalid or expired",
      );
    }
  });

  it("issues single-use codes stored only as a hash", () => {
    const host = store();
    const now = 1_000_000;
    const code = host.issuePairingCode(now);
    const rows = host.db.prepare("SELECT * FROM pairing").all();
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(code);
    const issued = host.redeemPairing(code, now + 1_000, "Laptop")!;
    expect(issued.token).toHaveLength(43);
    expect(host.authenticated(issued.token)).toBe(true);
    expect(host.redeemPairing(code, now + 2_000, "Other")).toBeUndefined();
    expect(host.db.prepare("SELECT * FROM pairing").all()).toHaveLength(0);
  });

  it("expires after nine minutes and never revives", () => {
    const host = store();
    const now = 2_000_000;
    const code = host.issuePairingCode(now);
    expect(host.redeemPairing(code, now + 9 * 60_000 - 1, "Laptop")).toBeDefined();
    const other = host.issuePairingCode(now);
    expect(host.redeemPairing(other, now + 9 * 60_000, "Laptop")).toBeUndefined();
    expect(host.redeemPairing(other, now + 60_000, "Laptop")).toBeUndefined();
  });

  it("keeps at most five live codes, pruning the oldest", () => {
    const host = store();
    const codes: string[] = [];
    for (let index = 0; index < 6; index++)
      codes.push(host.issuePairingCode(1_000 + index));
    expect(host.db.prepare("SELECT * FROM pairing").all()).toHaveLength(5);
    expect(host.redeemPairing(codes[0], 2_000, "Laptop")).toBeUndefined();
    expect(host.redeemPairing(codes[5], 2_000, "Laptop")).toBeDefined();
  });
});

describe("handshake limiter", () => {
  it("allows ten attempts a minute and refuses the rest of the window", () => {
    const limiter = new HandshakeLimiter();
    const now = 5_000_000;
    for (let index = 0; index < 10; index++)
      expect(limiter.attempt(now + index)).toBe(true);
    expect(limiter.attempt(now + 10)).toBe(false);
    // A blocked attempt does not extend the window: it ages out on schedule.
    expect(limiter.attempt(now + 60_000)).toBe(true);
  });

  it("slides the one-minute window", () => {
    const limiter = new HandshakeLimiter();
    const now = 7_000_000;
    for (let index = 0; index < 10; index++) limiter.attempt(now);
    expect(limiter.attempt(now + 59_999)).toBe(false);
    expect(limiter.attempt(now + 60_001)).toBe(true);
  });
});

describe("request budget", () => {
  it("allows a burst and refills at a steady rate", () => {
    const budget = new RequestBudget(5, 2);
    const now = 9_000_000;
    for (let index = 0; index < 5; index++)
      expect(budget.take("device", now)).toBe(true);
    expect(budget.take("device", now)).toBe(false);
    expect(budget.take("other", now)).toBe(true);
    expect(budget.take("device", now + 500)).toBe(true);
    expect(budget.take("device", now + 500)).toBe(false);
    expect(budget.take("device", now + 10_000)).toBe(true);
  });
});
