export type PersistenceSnapshot = {
  status: "saved" | "saving" | "error";
  pending: number;
};

type Entry = {
  write: () => Promise<void>;
  attempt: number;
};

const RETRY_DELAYS_MS = [1000, 2000, 4000] as const;

export class PersistenceQueue {
  private pending = new Map<string, Entry>();
  private running = new Map<string, Promise<void>>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private failed = new Set<string>();
  private listeners = new Set<() => void>();
  private flushing = false;
  private snapshot: PersistenceSnapshot = { status: "saved", pending: 0 };

  enqueue(key: string, write: () => Promise<void>, delayMs = 0): void {
    this.clearTimer(key);
    this.failed.delete(key);
    this.pending.set(key, { write, attempt: 0 });
    this.publish();
    this.schedule(key, delayMs);
  }

  has(key: string): boolean {
    return this.pending.has(key) || this.running.has(key);
  }

  retry(): void {
    for (const [key, entry] of this.pending) {
      entry.attempt = 0;
      this.failed.delete(key);
      this.schedule(key, 0);
    }
    this.publish();
  }

  async flush(): Promise<boolean> {
    this.flushing = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    const attempted = new Set<Entry>();

    while (this.pending.size > 0 || this.running.size > 0) {
      const active = [...this.running.values()];
      if (active.length > 0) {
        await Promise.allSettled(active);
        continue;
      }
      const [key, entry] = this.pending.entries().next().value as [
        string,
        Entry,
      ];
      if (attempted.has(entry)) break;
      attempted.add(entry);
      await this.run(key);
    }

    this.flushing = false;
    this.publish();
    return this.pending.size === 0;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): PersistenceSnapshot => this.snapshot;

  private schedule(key: string, delayMs: number): void {
    this.clearTimer(key);
    if (delayMs > 0) {
      this.timers.set(
        key,
        setTimeout(() => {
          this.timers.delete(key);
          void this.run(key);
        }, delayMs),
      );
      return;
    }
    void this.run(key);
  }

  private run(key: string): Promise<void> {
    const active = this.running.get(key);
    if (active) return active;
    const entry = this.pending.get(key);
    if (!entry) return Promise.resolve();
    this.pending.delete(key);
    this.publish();

    const run = (async () => {
      try {
        await Promise.resolve().then(entry.write);
        this.failed.delete(key);
      } catch {
        if (!this.pending.has(key)) {
          this.pending.set(key, entry);
          if (!this.flushing && entry.attempt < RETRY_DELAYS_MS.length) {
            entry.attempt += 1;
            this.schedule(key, RETRY_DELAYS_MS[entry.attempt - 1]);
          } else {
            this.failed.add(key);
          }
        }
      } finally {
        this.running.delete(key);
        if (this.pending.has(key) && !this.failed.has(key)) {
          if (this.flushing) void this.run(key);
          else if (!this.timers.has(key)) this.schedule(key, 0);
        }
        this.publish();
      }
    })();
    this.running.set(key, run);
    return run;
  }

  private clearTimer(key: string): void {
    const timer = this.timers.get(key);
    if (timer !== undefined) clearTimeout(timer);
    this.timers.delete(key);
  }

  private publish(): void {
    const pending = this.pending.size + this.running.size;
    this.snapshot = {
      status: this.failed.size > 0 ? "error" : pending > 0 ? "saving" : "saved",
      pending,
    };
    for (const listener of this.listeners) listener();
  }
}
