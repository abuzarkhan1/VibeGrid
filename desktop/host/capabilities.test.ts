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
    const ts = readFileSync(
      new URL("../src/features/connections/model/remoteCapabilities.ts", import.meta.url),
      "utf8",
    );
    const tsNames = new Set(
      [...ts.matchAll(/^\s+\w+:\s+"([a-z][\w.]*)",$/gm)].map((match) => match[1]),
    );
    expect([...HOST_CAPABILITIES].filter((name) => !tsNames.has(name))).toEqual([]);

    const rust = readFileSync(
      new URL("../app/src/remote/capabilities.rs", import.meta.url),
      "utf8",
    );
    const rustNames = [...rust.matchAll(/pub const [A-Z_]+: &str = "([^"]+)";/g)].map(
      (match) => match[1],
    );
    expect(rustNames.length).toBeGreaterThan(5);
    expect(rustNames.filter((name) => !HOST_CAPABILITIES.includes(name as never))).toEqual([]);
  });

  it("names the features a desktop gates on, and never a method without one", () => {
    expect(HOST_CAPABILITIES).toContain("sessions");
    expect(HOST_CAPABILITIES).toContain("projects.additionalFolders");
    expect(HOST_CAPABILITIES).toContain("settings.hostDefaults");
    expect(HOST_CAPABILITIES).toContain("sidebar.removeEmptyProject");
  });
});
