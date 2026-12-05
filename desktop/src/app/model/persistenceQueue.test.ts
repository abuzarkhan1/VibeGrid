import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PersistenceQueue } from "./persistenceQueue";

async function settle() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("PersistenceQueue", () => {
  it("coalesces delayed writes and persists only the latest payload", async () => {
    const queue = new PersistenceQueue();
    const writes: string[] = [];
    queue.enqueue("workspace", async () => void writes.push("old"), 100);
    queue.enqueue("workspace", async () => void writes.push("latest"), 100);

    await vi.advanceTimersByTimeAsync(99);
    expect(writes).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(writes).toEqual(["latest"]);
    expect(await queue.flush()).toBe(true);
    expect(queue.getSnapshot()).toEqual({ status: "saved", pending: 0 });
  });

  it("keeps a failed write, retries with backoff, and recovers on manual retry", async () => {
    const queue = new PersistenceQueue();
    let attempts = 0;
    queue.enqueue("session", async () => {
      attempts += 1;
      if (attempts < 5) throw new Error("disk unavailable");
    });
    await settle();
    expect(attempts).toBe(1);
    expect(queue.getSnapshot().status).toBe("saving");

    await vi.advanceTimersByTimeAsync(1000);
    expect(attempts).toBe(2);
    await vi.advanceTimersByTimeAsync(2000);
    expect(attempts).toBe(3);
    await vi.advanceTimersByTimeAsync(4000);
    expect(attempts).toBe(4);
    expect(queue.getSnapshot()).toEqual({ status: "error", pending: 1 });

    queue.retry();
    await settle();
    expect(attempts).toBe(5);
    expect(queue.getSnapshot()).toEqual({ status: "saved", pending: 0 });
  });

  it("does not lose a newer write when the in-flight write fails", async () => {
    const queue = new PersistenceQueue();
    let rejectFirst!: (error: Error) => void;
    const first = new Promise<void>((_resolve, reject) => {
      rejectFirst = reject;
    });
    let calls = 0;
    queue.enqueue("session", () => {
      calls += 1;
      return calls === 1 ? first : Promise.resolve();
    });
    await settle();
    queue.enqueue("session", async () => {
      calls += 1;
    });

    rejectFirst(new Error("transient failure"));
    expect(await queue.flush()).toBe(true);
    expect(calls).toBe(2);
    expect(queue.getSnapshot()).toEqual({ status: "saved", pending: 0 });
  });

  it("replaces a failed stale write when state returns to its saved value", async () => {
    const queue = new PersistenceQueue();
    let stored = "saved";
    let fail = true;
    const persist = (value: string) => {
      if (stored === value && !queue.has("session")) return;
      queue.enqueue("session", async () => {
        if (fail) throw new Error("disk unavailable");
        stored = value;
      });
    };

    persist("draft");
    await settle();
    expect(queue.getSnapshot().status).toBe("saving");
    persist("saved");
    fail = false;

    expect(await queue.flush()).toBe(true);
    expect(stored).toBe("saved");
    expect(queue.has("session")).toBe(false);
  });

  it("reports flush failure without dropping the dirty write", async () => {
    const queue = new PersistenceQueue();
    let fail = true;
    queue.enqueue("workspace", async () => {
      if (fail) throw new Error("read-only volume");
    });

    expect(await queue.flush()).toBe(false);
    expect(queue.getSnapshot()).toEqual({ status: "error", pending: 1 });
    fail = false;
    queue.retry();
    expect(await queue.flush()).toBe(true);
    expect(queue.getSnapshot()).toEqual({ status: "saved", pending: 0 });
  });

  it("attempts every dirty key during flush even when one write fails", async () => {
    const queue = new PersistenceQueue();
    const writes: string[] = [];
    queue.enqueue(
      "workspace",
      async () => {
        writes.push("workspace");
        throw new Error("read-only volume");
      },
      1000,
    );
    queue.enqueue(
      "session:one",
      async () => {
        writes.push("session:one");
      },
      1000,
    );

    expect(await queue.flush()).toBe(false);
    expect(writes).toEqual(["workspace", "session:one"]);
    expect(queue.has("workspace")).toBe(true);
    expect(queue.has("session:one")).toBe(false);
    expect(queue.getSnapshot()).toEqual({ status: "error", pending: 1 });
  });
});
