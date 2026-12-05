import { describe, expect, it, vi } from "vitest";
import { createHarnessVersionCache } from "./harnessVersions";

function deferred() {
  let resolve!: (version: string | undefined) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<string | undefined>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

describe("harness version cache", () => {
  it("reads the version token once and reuses it", async () => {
    const load = vi.fn(async () => "claude 2.1.7 (Claude Code)");
    const cache = createHarnessVersionCache(load);

    await cache.ensure("claude");
    await cache.ensure("claude");

    expect(load).toHaveBeenCalledTimes(1);
    expect(cache.cached("claude")).toBe("2.1.7");
  });

  it("shares one probe between concurrent readers", async () => {
    const probe = deferred();
    const load = vi.fn(() => probe.promise);
    const cache = createHarnessVersionCache(load);

    const first = cache.ensure("codex");
    const second = cache.ensure("codex");
    probe.resolve("codex-cli 0.101.0");

    await Promise.all([first, second]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(cache.cached("codex")).toBe("0.101.0");
  });

  it("remembers an unavailable harness instead of probing on every mount", async () => {
    const load = vi.fn(async () => {
      throw new Error("not installed");
    });
    const cache = createHarnessVersionCache(load);
    const listener = vi.fn();
    const stop = cache.subscribe(listener);

    await cache.ensure("hermes");
    await cache.ensure("hermes");

    expect(load).toHaveBeenCalledTimes(1);
    expect(cache.cached("hermes")).toBeUndefined();
    expect(listener).toHaveBeenCalledTimes(1);

    stop();
    await cache.ensure("hermes");
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
