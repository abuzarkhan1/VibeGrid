import { describe, expect, it } from "vitest";
import {
  appendMemoryBullet,
  parseMemoryBullets,
  removeMemoryBullet,
} from "./memoryEntries";

describe("memoryEntries", () => {
  it("parses markdown bullets, deduplicates appends, and removes cleanly", () => {
    const md = "# Memory\n\n- Always run vitest before PR\n- Use Tailwind v4 tokens\n";
    const entries = parseMemoryBullets(md);
    expect(entries.map((e) => e.text)).toEqual([
      "Always run vitest before PR",
      "Use Tailwind v4 tokens",
    ]);

    const deduped = appendMemoryBullet(md, "always run vitest before pr");
    expect(parseMemoryBullets(deduped)).toHaveLength(2);

    const added = appendMemoryBullet(md, "Never force-push main");
    const afterAdd = parseMemoryBullets(added);
    expect(afterAdd).toHaveLength(3);
    expect(afterAdd[2]!.text).toBe("Never force-push main");

    const removed = removeMemoryBullet(added, afterAdd[0]!.id);
    expect(parseMemoryBullets(removed).map((e) => e.text)).toEqual([
      "Use Tailwind v4 tokens",
      "Never force-push main",
    ]);
  });

  it("initializes an empty memory document with a clean heading", () => {
    const next = appendMemoryBullet("", "Prefer small focused PRs");
    expect(next).toBe("# Memory\n\n- Prefer small focused PRs\n");
  });
});
