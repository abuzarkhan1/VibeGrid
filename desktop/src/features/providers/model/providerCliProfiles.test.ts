import { describe, expect, it } from "vitest";
import {
  accountCommands,
  normalizeCliAlias,
  providerCommandName,
} from "./providerCliProfiles";

describe("provider CLI profiles", () => {
  it("accepts only portable aliases", () => {
    expect(normalizeCliAlias("claude-work")).toBe("claude-work");
    expect(normalizeCliAlias("  Work_2  ")).toBe("Work_2");
    expect(normalizeCliAlias("9lives")).toBeUndefined();
    expect(normalizeCliAlias("has space")).toBeUndefined();
    expect(normalizeCliAlias("has/slash")).toBeUndefined();
    expect(normalizeCliAlias("")).toBeUndefined();
    expect(normalizeCliAlias(7)).toBeUndefined();
    expect(normalizeCliAlias("a".repeat(65))).toBeUndefined();
  });

  it("never lets an alias shadow a provider binary", () => {
    for (const name of [
      "claude",
      "codex",
      "cursor",
      "cursor-agent",
      "grok",
      "opencode",
      "pi",
      "omp",
      "fx",
      "hermes",
      "antigravity",
      "agy",
      "devin",
      "vibegrid",
    ]) {
      expect(normalizeCliAlias(name)).toBeUndefined();
    }
  });

  it("derives a command that strips the provider prefix and slugs the label", () => {
    expect(providerCommandName("claude", "Claude Work", "account-1")).toBe(
      "claude-work",
    );
    expect(providerCommandName("codex", "Personal Mac!", "account-2")).toBe(
      "codex-personal-mac",
    );
    expect(providerCommandName("cursor", "cursor-agent team", "account-3")).toBe(
      "cursor-agent-team",
    );
    expect(providerCommandName("opencode", "Work  Laptop", "account-4")).toBe(
      "opencode-work-laptop",
    );
  });

  it("prefers a portable alias over the derived name", () => {
    expect(
      providerCommandName("claude", "Claude Work", "account-1", "cw"),
    ).toBe("cw");
    expect(
      providerCommandName("claude", "Claude Work", "account-1", "claude"),
    ).toBe("claude-work");
  });

  it("falls back to the account id when the label slugs to nothing", () => {
    expect(providerCommandName("claude", "!!!", "account-9f3")).toBe(
      "claude-account-9f3",
    );
    expect(providerCommandName("codex", "", "account-9f3")).toBe(
      "codex-account-9f3",
    );
  });

  it("suffixes colliding commands and skips the default account", () => {
    const commands = accountCommands([
      { id: "default", provider: "claude", label: "Default account" },
      { id: "a", provider: "claude", label: "Work" },
      { id: "b", provider: "claude", label: "Work" },
      { id: "c", provider: "codex", label: "Work" },
    ]);
    expect([...commands.entries()]).toEqual([
      ["a", "claude-work"],
      ["b", "claude-work-2"],
      ["c", "codex-work"],
    ]);
  });

  it("suffixes an explicit alias collision", () => {
    const commands = accountCommands([
      { id: "a", provider: "claude", label: "Work", cliAlias: "cw" },
      { id: "b", provider: "claude", label: "Play", cliAlias: "cw" },
    ]);
    expect(commands.get("b")).toBe("cw-2");
  });
});
