import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DEDUPED_METHODS,
  IDEMPOTENT_METHODS,
  WORKSPACE_IDEMPOTENT,
  policyFor,
} from "./retry";

describe("host request policy", () => {
  it("classifies every method the host answers", () => {
    // A method added to the dispatcher without a decision here would default to
    // "never" — safe, but it would silently stop being retryable over a tunnel.
    const source = readFileSync(new URL("./server.ts", import.meta.url), "utf8");
    const answered = [...source.matchAll(/^\s*case "([^"]+)":/gm)].map(
      (match) => match[1],
    );
    expect(answered.length).toBeGreaterThan(30);
    const classified = new Set<string>([
      ...IDEMPOTENT_METHODS,
      ...DEDUPED_METHODS,
      "workspace.run",
    ]);
    expect(answered.filter((method) => !classified.has(method))).toEqual([]);
  });

  it("decides the same thing as the desktop that sends the request", () => {
    // Two lists of the same decision can only drift apart silently: the desktop
    // would send a change with no id, or mint an id the host never replays.
    const source = readFileSync(
      new URL("../crates/app-core/src/remote/retry.rs", import.meta.url),
      "utf8",
    );
    const list = (name: string) => {
      const body = source.match(new RegExp(`const ${name}: &\\[&str\\] = &\\[([^\\]]*)\\]`));
      if (!body) throw new Error(`no ${name} in retry.rs`);
      // Only string literals: the comments in those lists carry no quotes, so
      // nothing else can be mistaken for an entry.
      return [...body[1].matchAll(/"([^"]+)"/g)].map((match) => match[1]).sort();
    };
    expect(list("IDEMPOTENT")).toEqual([...IDEMPOTENT_METHODS].sort());
    expect(list("DEDUPED")).toEqual([...DEDUPED_METHODS].sort());
    expect(list("WORKSPACE_IDEMPOTENT")).toEqual([...WORKSPACE_IDEMPOTENT].sort());
  });

  it("never resends a method nobody classified", () => {
    expect(policyFor("something.new", {})).toBe("never");
    expect(policyFor("", {})).toBe("never");
  });

  it("lets a workspace command decide for itself", () => {
    const run = (command: unknown) => policyFor("workspace.run", { command });
    for (const command of WORKSPACE_IDEMPOTENT)
      expect(run(command), command).toBe("idempotent");
    for (const command of [
      "delete_path",
      "git_commit",
      "git_stash",
      "git_pr_create",
    ])
      expect(run(command), command).toBe("dedupe");
    // A malformed call is deduped, so the host's own refusal reaches the user.
    expect(run(undefined)).toBe("dedupe");
  });

  it("keeps the two lists apart", () => {
    const both = IDEMPOTENT_METHODS.filter((method) =>
      (DEDUPED_METHODS as readonly string[]).includes(method),
    );
    expect(both).toEqual([]);
    expect(new Set(IDEMPOTENT_METHODS).size).toBe(IDEMPOTENT_METHODS.length);
    expect(new Set(DEDUPED_METHODS).size).toBe(DEDUPED_METHODS.length);
  });
});
