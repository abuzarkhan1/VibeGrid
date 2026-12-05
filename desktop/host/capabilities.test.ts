import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HOST_CAPABILITIES, advertisedCapabilities } from "./capabilities";

describe("host capabilities", () => {
  it("advertises what this host implements, once each", () => {
    const list = advertisedCapabilities();
    expect(list).toEqual([...HOST_CAPABILITIES]);
    expect(new Set(list).size).toBe(list.length);
  });

  it("hands out a copy, so a caller cannot rewrite the constant", () => {
    const list = advertisedCapabilities();
    list.push("sessions.everything");
    expect(advertisedCapabilities()).not.toContain("sessions.everything");
  });

  it("is the same set the two clients know, so a name cannot exist on one side", () => {
    // Three tables decide the same thing: this one, the TypeScript the desktop
    // reads, and the Rust subset the native shell gates on. A name added to one
    // and forgotten in another is a feature that silently never appears, which
    // is exactly what the batch-5 additions could have done.
    const ts = readFileSync(
      new URL("../src/features/connections/model/remoteCapabilities.ts", import.meta.url),
      "utf8",
    );
    const tsNames = new Set(
      [...ts.matchAll(/^\s+\w+:\s+"([a-z][\w.]*)",$/gm)].map((match) => match[1]),
    );
    expect([...HOST_CAPABILITIES].filter((name) => !tsNames.has(name))).toEqual([]);

    // The Rust table is a subset, but every name in it must exist here: a
    // capability the native shell asks for that the host never sends is a
    // feature that can never turn on.
    const rust = readFileSync(
      new URL("../crates/app-core/src/remote/capabilities.rs", import.meta.url),
      "utf8",
    );
    const rustNames = [...rust.matchAll(/pub const [A-Z_]+: &str = "([^"]+)";/g)].map(
      (match) => match[1],
    );
    expect(rustNames.length).toBeGreaterThan(5);
    expect(rustNames.filter((name) => !HOST_CAPABILITIES.includes(name as never))).toEqual([]);
  });

  it("names the features a desktop gates on, and never a method without one", () => {
    // The two names the batch-4 features ask for are here because their methods
    // exist; a desktop that finds them missing refuses before it asks.
    expect(HOST_CAPABILITIES).toContain("sessions");
    expect(HOST_CAPABILITIES).toContain("projects.additionalFolders");
    expect(HOST_CAPABILITIES).toContain("settings.hostDefaults");
    expect(HOST_CAPABILITIES).toContain("sidebar.removeEmptyProject");
  });
});
