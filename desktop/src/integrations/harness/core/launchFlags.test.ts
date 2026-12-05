import { describe, expect, it } from "vitest";
import { HARNESSES } from "../../../features/sessions/model/session";
import {
  autonomyArgs,
  effectiveAutonomy,
  harnessAutonomyHint,
  LAUNCH_FLAGS,
  supportsAutonomousFlag,
} from "./launchFlags";

const FLAG_HARNESSES = [
  "claude",
  "codex",
  "cursor",
  "grok",
  "antigravity",
  "devin",
] as const;

describe("LAUNCH_FLAGS", () => {
  it("covers every harness", () => {
    for (const id of HARNESSES) {
      expect(LAUNCH_FLAGS[id], `missing entry for ${id}`).toBeDefined();
    }
    expect(Object.keys(LAUNCH_FLAGS)).toHaveLength(HARNESSES.length);
  });

  it("gives every entry a source and a verification date", () => {
    for (const id of HARNESSES) {
      const entry = LAUNCH_FLAGS[id];
      expect(entry.source, `${id} source`).toMatch(/^https?:\/\//);
      expect(entry.verified, `${id} verified`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("only carries a flag on flag-mode harnesses", () => {
    for (const id of HARNESSES) {
      const entry = LAUNCH_FLAGS[id];
      if (entry.mode === "flag") {
        expect(entry.flag, `${id} flag`).toMatch(/^--/);
      } else {
        expect(entry.flag, `${id} has no flag`).toBeUndefined();
      }
    }
  });

  it("gives every non-flag harness a launcher hint", () => {
    for (const id of HARNESSES) {
      const entry = LAUNCH_FLAGS[id];
      if (entry.mode === "flag") {
        expect(entry.hint).toBeUndefined();
      } else {
        expect(entry.hint, `${id} hint`).toBeTruthy();
      }
    }
  });
});

describe("supportsAutonomousFlag", () => {
  it("is true exactly for flag-mode harnesses", () => {
    for (const id of HARNESSES) {
      expect(supportsAutonomousFlag(id)).toBe(
        (FLAG_HARNESSES as readonly string[]).includes(id),
      );
    }
  });
});

describe("autonomyArgs", () => {
  it("appends the verified flag when autonomy is requested", () => {
    expect(autonomyArgs("claude", true)).toBe(
      "--dangerously-skip-permissions",
    );
    expect(autonomyArgs("codex", true)).toBe(
      "--dangerously-bypass-approvals-and-sandbox",
    );
    expect(autonomyArgs("devin", true)).toBe("--permission-mode dangerous");
  });

  it("returns nothing without autonomy or outside flag mode", () => {
    expect(autonomyArgs("claude", false)).toBe("");
    // Pi is autonomous by default — there is no flag to pass.
    expect(autonomyArgs("pi", true)).toBe("");
    // Unverified harnesses never get a guessed flag.
    expect(autonomyArgs("omp", true)).toBe("");
    expect(autonomyArgs("hermes", true)).toBe("");
  });
});

describe("harnessAutonomyHint", () => {
  it("explains non-flag harnesses", () => {
    expect(harnessAutonomyHint("pi")).toMatch(/by default/);
    expect(harnessAutonomyHint("opencode")).toMatch(/config/);
    expect(harnessAutonomyHint("claude")).toBeUndefined();
  });
});

describe("effectiveAutonomy", () => {
  it("follows the switch for flag harnesses", () => {
    expect(effectiveAutonomy("claude", true)).toBe(true);
    expect(effectiveAutonomy("claude", false)).toBe(false);
    expect(effectiveAutonomy("devin", true)).toBe(true);
  });

  it("is always on for always-mode harnesses", () => {
    expect(effectiveAutonomy("pi", false)).toBe(true);
    expect(effectiveAutonomy("pi", true)).toBe(true);
  });

  it("is never on for config and unverified harnesses", () => {
    expect(effectiveAutonomy("opencode", true)).toBe(false);
    expect(effectiveAutonomy("fx", true)).toBe(false);
    expect(effectiveAutonomy("omp", true)).toBe(false);
    expect(effectiveAutonomy("hermes", true)).toBe(false);
  });
});
