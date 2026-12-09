// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CACHE_ESTIMATE_NOTE, type CacheObservation } from "../model/claudeCache";
import { ContextMeter } from "./ContextMeter";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function openMeter(cache?: CacheObservation) {
  await act(async () =>
    root.render(
      createElement(ContextMeter, {
        usage: { used: 128_000, window: 200_000, ...(cache ? { cache } : {}) },
        onCompact: vi.fn(),
      }),
    ),
  );
  const button = container.querySelector("button");
  expect(button).not.toBeNull();
  await act(async () => button!.click());
  return document.body.textContent ?? "";
}

function cacheAt(idleMs: number, overrides: Partial<CacheObservation> = {}) {
  return {
    at: Date.now() - idleMs,
    inputTokens: 1_204,
    cacheReadTokens: 9_400,
    cacheWriteTokens: 2_002,
    ...overrides,
  } satisfies CacheObservation;
}

describe("ContextMeter prompt cache", () => {
  it("shows only the level and the compact action without an observation", async () => {
    const text = await openMeter();
    expect(text).toContain("64%");
    expect(document.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("64");
    expect(text).toContain("128K / 200K tokens");
    expect(text).toContain("Compact now");
    expect(text).not.toContain("Prompt cache");
    expect(text).not.toContain("Cache read");
    expect(text).not.toContain(CACHE_ESTIMATE_NOTE);
  });

  it("shows the likely state, lifetime, idle time, and token split", async () => {
    const text = await openMeter(cacheAt(125_000, { ttlSeconds: 300 }));
    expect(text).toContain("Prompt cache likely warm");
    expect(text).toContain("Observed lifetime 5m");
    expect(text).toContain("Last response 2m ago");
    expect(text).toContain("Cache read 9.4K · written 2K · 1.2K outside cache");
    expect(text).toContain(CACHE_ESTIMATE_NOTE);
  });

  it("names the longer lifetime when the request wrote both buckets", async () => {
    const text = await openMeter(
      cacheAt(60_000, { ttlSeconds: 3600, partialTtlSeconds: 300 }),
    );
    expect(text).toContain("Observed lifetime 1h (+5m partial)");
  });

  it("claims expiry only once the lifetime has elapsed", async () => {
    const text = await openMeter(cacheAt(400_000, { ttlSeconds: 300 }));
    expect(text).toContain("Prompt cache likely expired");
  });

  it("makes no claim when the provider reported no lifetime", async () => {
    const text = await openMeter(cacheAt(60_000));
    expect(text).toContain("Prompt cache lifetime unknown");
    expect(text).not.toContain("Observed lifetime");
  });
});

it("opens even when no usage has arrived or the provider only reports tokens", async () => {
  await act(async () => root.render(createElement(ContextMeter)));
  const trigger = container.querySelector("button")!;
  await act(async () => trigger.click());
  expect(document.querySelector('[role="dialog"]')?.textContent)
    .toContain("The provider hasn’t reported context usage yet.");
  expect(document.querySelector('[role="progressbar"]')).toBeNull();

  await act(async () =>
    root.render(createElement(ContextMeter, { usage: { used: 42_000 } })),
  );
  expect(document.querySelector('[role="dialog"]')?.textContent)
    .toContain("42K tokens used. The provider hasn’t reported the context limit.");
  expect(document.querySelector('[role="progressbar"]')).toBeNull();
});
