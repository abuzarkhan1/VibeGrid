import { describe, expect, it } from "vitest";
import { unlistenQuietly } from "./events";

describe("unlistenQuietly", () => {
  it("swallows a rejecting unlisten", () => {
    expect(() =>
      unlistenQuietly(() => Promise.reject(new Error("torn listener"))),
    ).not.toThrow();
  });

  it("tolerates a void-returning unlisten", () => {
    expect(() => unlistenQuietly(() => undefined)).not.toThrow();
  });

  it("tolerates no unlisten at all", () => {
    expect(() => unlistenQuietly(undefined)).not.toThrow();
    expect(() => unlistenQuietly()).not.toThrow();
  });

  it("contains a synchronously throwing unlisten", () => {
    expect(() =>
      unlistenQuietly(() => {
        throw new Error("sync failure");
      }),
    ).not.toThrow();
  });

  it("still unlistens a well-behaved listener", () => {
    let stopped = false;
    unlistenQuietly(() => {
      stopped = true;
      return Promise.resolve();
    });
    expect(stopped).toBe(true);
  });
});
