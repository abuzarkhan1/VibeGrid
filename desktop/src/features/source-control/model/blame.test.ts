import { describe, expect, it } from "vitest";
import { blameIdentityLabel, blameWhenLabel, type BlameLine } from "./blame";

function blame(overrides: Partial<BlameLine> = {}): BlameLine {
  return {
    sha: "1f0c2ba3d45e6f7890a1b2c3d4e5f60718293a4b",
    shortSha: "1f0c2ba",
    author: "Ada Lovelace",
    authorEmail: "ada@example.com",
    timestamp: 1_700_000_000,
    summary: "Add the analytic engine",
    uncommitted: false,
    ...overrides,
  };
}

describe("blameIdentityLabel", () => {
  it("joins the author and short SHA", () => {
    expect(blameIdentityLabel(blame())).toBe("Ada Lovelace · 1f0c2ba");
  });

  it("falls back to whichever half exists", () => {
    expect(blameIdentityLabel(blame({ shortSha: "" }))).toBe("Ada Lovelace");
    expect(blameIdentityLabel(blame({ author: "  " }))).toBe("1f0c2ba");
    expect(blameIdentityLabel(blame({ author: "", shortSha: "" }))).toBe("");
  });
});

describe("blameWhenLabel", () => {
  it("formats a commit timestamp relative to now", () => {
    const now = (1_700_000_000 + 2 * 3600) * 1000;
    expect(blameWhenLabel(blame(), now)).toMatch(/hour/);
  });

  it("leaves an uncommitted line without a timestamp", () => {
    expect(blameWhenLabel(blame({ uncommitted: true }))).toBe("");
    expect(blameWhenLabel(blame({ timestamp: 0 }))).toBe("");
  });
});
