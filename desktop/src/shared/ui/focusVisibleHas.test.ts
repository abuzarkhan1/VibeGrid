import { expect, it } from "vitest";

// EXTERNAL(WebKit): Safari 26 WebKit re-applies :focus-visible on every keystroke and re-checks
// unscoped :has(:focus-visible) rules across the whole DOM, causing severe typing lag.
const sources = import.meta.glob(
  ["../../**/*.{ts,tsx}", "!../../**/*.test.{ts,tsx}"],
  { query: "?raw", import: "default", eager: true },
) as Record<string, string>;

it("keeps a bare :focus-visible out of group-has and peer-has variants", () => {
  const offenders = Object.keys(sources).filter((path) =>
    /\b(?:group|peer)-has-\[:focus-visible\]/.test(sources[path]),
  );
  expect(Object.keys(sources).length).toBeGreaterThan(100);
  expect(offenders).toEqual([]);
});
