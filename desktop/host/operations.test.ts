import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HostStore } from "./store";

let directory: string;
let store: HostStore;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "vibegrid-operations-"));
  store = new HostStore(join(directory, "host.db"));
});

afterEach(() => {
  store.close();
  rmSync(directory, { recursive: true, force: true });
});

describe("replay records", () => {
  it("answers a repeated request with its first result", () => {
    store.recordOperation("files.create", "id-1", "sig", { path: "/a" });
    expect(store.operation("files.create", "id-1", "sig")).toEqual({
      result: { path: "/a" },
    });
  });

  it("refuses the same id with a different payload", () => {
    store.recordOperation("files.create", "id-1", "sig", { path: "/a" });
    // Answering with the old result here would drop the second request.
    expect(() => store.operation("files.create", "id-1", "other")).toThrow(
      "different payload",
    );
  });

  it("never forgets a proof id because the host restarted", () => {
    // An in-memory set would forget everything on restart, and a restart inside
    // the minute a proof is valid would let the same proof through twice.
    expect(store.claimProofId("device", "proof-1")).toBe(true);
    store.close();
    store = new HostStore(join(directory, "host.db"));
    expect(store.claimProofId("device", "proof-1")).toBe(false);
    // A different device's proof with the same id is its own.
    expect(store.claimProofId("other", "proof-1")).toBe(true);
  });

  it("says when a kept answer was too large to replay", () => {
    store.recordOperation("sessions.update", "big", "sig", "x".repeat(70_000));
    expect(store.operation("sessions.update", "big", "sig")).toEqual({
      result: null,
      // The id still proves the call ran: silence here would invite a second run.
      truncated: true,
    });
  });

  it("drops records and receipts older than a day", () => {
    const old = Date.now() - 25 * 60 * 60_000;
    store.recordOperation("files.create", "gone", "sig", { path: "/a" }, old);
    store.recordOperation("files.create", "kept", "sig", { path: "/b" });
    store.recordReceipt(
      "sig",
      { commandId: "old-command", sessionId: "s", revision: 1 },
      old,
    );
    store.pruneStale();
    expect(store.operation("files.create", "gone", "sig")).toBeUndefined();
    expect(store.operation("files.create", "kept", "sig")).not.toBeUndefined();
    // A receipt is only needed while a desktop might still be retrying.
    expect(store.receipt("old-command", "sig")).toBeUndefined();
  });
});
