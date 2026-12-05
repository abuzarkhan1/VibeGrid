import { describe, expect, it } from "vitest";

import type { Block } from "./session";
import {
  REPLY_PREVIEW_MAX_LENGTH,
  REPLY_PREVIEW_READ_CHARS,
  latestReplyPreview,
  replyPreviewText,
} from "./replyPreview";

function block(overrides: Partial<Block> = {}): Block {
  return { id: "b1", role: "assistant", text: "", ...overrides };
}

describe("latestReplyPreview", () => {
  it("picks the newest assistant reply and keeps one plain line", () => {
    const blocks: Block[] = [
      block({ id: "u1", role: "user", text: "Fix the build" }),
      block({ id: "a1", text: "First pass done." }),
      block({ id: "t1", role: "tool", text: "pnpm test" }),
      block({
        id: "a2",
        text: "**Shipped.** The fix is in `src/a.ts`.",
      }),
    ];
    expect(latestReplyPreview(blocks)).toBe("Shipped. The fix is in src/a.ts.");
  });

  it("skips tools, plans, system rows and empty replies", () => {
    const blocks: Block[] = [
      block({ id: "a1", text: "Earlier reply" }),
      block({ id: "p1", role: "plan", text: "1. Do the thing" }),
      block({ id: "a2", text: "   " }),
      block({ id: "c1", text: "```\n```" }),
      block({ id: "s1", role: "system", text: "rate limit reached" }),
    ];
    expect(latestReplyPreview(blocks)).toBe("Earlier reply");
  });

  it("returns undefined when no assistant prose exists", () => {
    expect(latestReplyPreview([])).toBeUndefined();
    expect(
      latestReplyPreview([block({ id: "t1", role: "tool", text: "ls" })]),
    ).toBeUndefined();
  });

  it("reads a bounded window so prose past it is not previewed", () => {
    const late = " ".repeat(REPLY_PREVIEW_READ_CHARS + 50) + "Late prose";
    expect(latestReplyPreview([block({ text: late })])).toBeUndefined();
    const early = "Early prose. " + "x".repeat(REPLY_PREVIEW_READ_CHARS + 50);
    expect(latestReplyPreview([block({ text: early })])).toContain("Early prose.");
  });
});

describe("replyPreviewText", () => {
  it("strips headings, quotes and list markers", () => {
    expect(replyPreviewText("## Summary\n\n> quoted line\n\n- one\n- two")).toBe(
      "Summary quoted line · one · two",
    );
  });

  it("keeps fenced code content without the fences", () => {
    expect(replyPreviewText("Run this:\n\n```bash\npnpm test\n```")).toBe(
      "Run this: pnpm test",
    );
  });

  it("unwraps links and drops images", () => {
    expect(
      replyPreviewText("See [the docs](https://example.com) for details."),
    ).toBe("See the docs for details.");
    expect(replyPreviewText("![chart](https://img.example/c.png)")).toBe("");
  });

  it("drops emphasis markers but keeps the words", () => {
    expect(
      replyPreviewText("**bold** *italic* ~~struck~~ __under__ _em_"),
    ).toBe("bold italic struck under em");
  });

  it("collapses whitespace into single spaces", () => {
    expect(replyPreviewText("one\n\n two\tthree   four")).toBe(
      "one two three four",
    );
  });

  it("caps the preview at the max length including the ellipsis", () => {
    const text = "word ".repeat(100);
    const preview = replyPreviewText(text);
    expect(preview.length).toBe(REPLY_PREVIEW_MAX_LENGTH);
    expect(preview.endsWith("…")).toBe(true);
    expect(preview.slice(0, -1)).toBe(text.slice(0, 239));
  });

  it("never splits an emoji grapheme", () => {
    const family = "👨‍👩‍👧‍👦";
    const text = `${"x".repeat(236)}${family}${"y".repeat(10)}`;
    expect(replyPreviewText(text)).toBe(`${"x".repeat(236)}…`);
  });

  it("restores an escaped char nested inside inline code without leaking NUL", () => {
    expect(replyPreviewText("Use the `\\*` wildcard")).toBe("Use the * wildcard");
  });

  it("keeps intraword underscores in identifiers", () => {
    expect(replyPreviewText("some_variable_name here")).toBe(
      "some_variable_name here",
    );
    expect(replyPreviewText("_em_ and __bold__")).toBe("em and bold");
  });

  it("restores a literal placeholder collision to empty, not 'undefined'", () => {
    const nul = String.fromCharCode(0);
    expect(replyPreviewText(`a${nul}0${nul}b`)).toBe("ab");
  });

  it("truncates emoji by code points, matching the Rust helper", () => {
    const preview = replyPreviewText("🎉".repeat(250));
    expect(preview).toBe(`${"🎉".repeat(239)}…`);
    expect([...preview].length).toBe(REPLY_PREVIEW_MAX_LENGTH);
  });
});