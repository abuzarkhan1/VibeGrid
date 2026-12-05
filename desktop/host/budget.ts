/** A per-device runaway-abuse cap, not a throttle: normal desktop polling
 * stays far below it. */
export class RequestBudget {
  private buckets = new Map<string, { tokens: number; updated: number }>();
  constructor(
    private readonly burst = 600,
    private readonly refillPerSec = 100,
  ) {}

  take(id: string, now: number): boolean {
    let bucket = this.buckets.get(id);
    if (!bucket) {
      bucket = { tokens: this.burst, updated: now };
      this.buckets.set(id, bucket);
    } else if (now > bucket.updated) {
      const gain = ((now - bucket.updated) / 1_000) * this.refillPerSec;
      bucket.tokens = Math.min(this.burst, bucket.tokens + gain);
      bucket.updated = now;
    }
    if (bucket.tokens < 1) return false;
    bucket.tokens -= 1;
    return true;
  }

  forget(id: string): void {
    this.buckets.delete(id);
  }
}
