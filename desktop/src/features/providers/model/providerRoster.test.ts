import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { REMOTE_PROVIDERS } from "../../connections/model/protocol";
import { HARNESSES } from "../../sessions/model/session";
import { PROVIDER_PARITY } from "./providerParity";

/**
 * The provider roster exists twice: the TypeScript `HARNESSES` the interface
 * reads, and the Rust `Kind::ALL` the native side resolves binaries and spawns
 * from. They agree by hand today, and nothing would fail if one gained a
 * provider the other did not — the interface would offer a harness the native
 * side cannot launch, or hide one it already can.
 *
 * This reads the Rust list rather than importing it, because the two runtimes
 * cannot share a value. Parsing is enough: the match arms are the roster.
 */
const kindRs = readFileSync(
  new URL("../../../../app/src/provider/kind.rs", import.meta.url),
  "utf8",
);
const harnessRs = readFileSync(
  new URL("../../../../src-tauri/src/harness.rs", import.meta.url),
  "utf8",
);

/** The enum variants listed in `Kind::ALL`, in declaration order. */
function rustKindVariants(): string[] {
  const block = kindRs.match(/pub const ALL: \[Self; \d+\] = \[([\s\S]*?)\];/);
  if (!block) throw new Error("Kind::ALL not found in kind.rs");
  return [...block[1].matchAll(/Self::(\w+)/g)].map((match) => match[1]);
}

/** `Self::Commandcode => "commandcode"` — the id the native side uses. */
function rustKindId(variant: string): string {
  const arm = kindRs.match(new RegExp(`Self::${variant} => "([a-z]+)"`));
  if (!arm) throw new Error(`no id arm for ${variant} in kind.rs`);
  return arm[1];
}

describe("provider roster conformance", () => {
  it("keeps the TypeScript and Rust provider lists in step", () => {
    const ids = rustKindVariants().map(rustKindId).sort();
    expect([...HARNESSES].sort()).toEqual(ids);
  });

  it("gives every provider a parity entry", () => {
    const missing = HARNESSES.filter(
      (harness) => !(harness in PROVIDER_PARITY),
    );
    expect(missing).toEqual([]);
  });

  it("keeps desktop harness binary resolution in step with HARNESSES", () => {
    const defaultBlock = harnessRs.match(
      /fn resolve_harness_binary_default\([\s\S]*?match provider \{([\s\S]*?)_ =>/,
    );
    if (!defaultBlock) {
      throw new Error("resolve_harness_binary_default not found in harness.rs");
    }
    const defaultIds = [...defaultBlock[1].matchAll(/"([a-z]+)"/g)].map(
      (match) => match[1],
    );
    expect(defaultIds.sort()).toEqual([...HARNESSES].sort());

    const overrideBlock = harnessRs.match(
      /fn resolve_harness_binary_override\([\s\S]*?match provider \{([\s\S]*?)_ =>/,
    );
    if (!overrideBlock) {
      throw new Error("resolve_harness_binary_override not found in harness.rs");
    }
    const configuredIds = [...overrideBlock[1].matchAll(/"([a-z]+)" =>/g)].map(
      (match) => match[1],
    );
    expect(configuredIds.sort()).toEqual([...HARNESSES].sort());
  });

  it("keeps remote protocol and host provider tables in step with HARNESSES", () => {
    expect([...REMOTE_PROVIDERS].sort()).toEqual([...HARNESSES].sort());
  });
});

describe("rust kind parsing", () => {
  it("reads one variant per provider, without duplicates", () => {
    const variants = rustKindVariants();
    expect(variants.length).toBe(HARNESSES.length);
    expect(new Set(variants).size).toBe(variants.length);
  });

  it("maps the two variants whose id is not their lowercased name", () => {
    expect(rustKindId("Commandcode")).toBe("commandcode");
    expect(rustKindId("OpenCode")).toBe("opencode");
    expect(rustKindId("Claude")).toBe("claude");
  });
});
