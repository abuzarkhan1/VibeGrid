import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  COMPOSER_MARKDOWN_CLASSES,
  composerMarkdownAllowsTokens,
  composerMarkdownParts,
  type ComposerMarkdownPart,
} from "./composerMarkdown";

function joined(parts: ComposerMarkdownPart[]): string {
  return parts.map((part) => part.text).join("");
}

function kinds(text: string): Array<[string, string]> {
  return composerMarkdownParts(text).map((part) => [part.text, part.kind]);
}

describe("composerMarkdownParts", () => {
  it("reproduces the exact draft text for every sample", () => {
    const samples = [
      "",
      "plain prompt",
      "line one\nline two\n",
      "# Heading\n\n**bold** and *italic* and ~~gone~~",
      "Run `npm test` with @src/app.tsx and /plan",
      "```ts\nconst a = 1;\n```",
      "> quoted @file and /skill\n> second line",
      "- [x] done\n- [ ] todo\n1. first\n2) second",
      "[docs](https://example.com/a) and [bad](",
      "***both*** and __bold__ and _it_ and snake_case_name",
      "unclosed **bold and `code",
      "---\n***\n___",
      "emoji 🚀 and unicode café",
    ];
    for (const sample of samples) {
      expect(joined(composerMarkdownParts(sample))).toBe(sample);
    }
  });

  it("styles headings with an accent marker and heading text", () => {
    expect(kinds("## Title")).toEqual([
      ["##", "heading-marker"],
      [" ", "plain"],
      ["Title", "heading"],
    ]);
    expect(kinds("#tag")).toEqual([["#tag", "plain"]]);
  });

  it("styles bold, italic, strikethrough and escapes", () => {
    expect(kinds("**bold**")).toEqual([
      ["**", "bold-marker"],
      ["bold", "bold"],
      ["**", "bold-marker"],
    ]);
    expect(kinds("*italic*")).toEqual([
      ["*", "italic-marker"],
      ["italic", "italic"],
      ["*", "italic-marker"],
    ]);
    expect(kinds("~~gone~~")).toEqual([
      ["~~", "strike-marker"],
      ["gone", "strike"],
      ["~~", "strike-marker"],
    ]);
    expect(kinds("snake_case_name")).toEqual([
      ["snake_case_name", "plain"],
    ]);
    expect(kinds("a * b")).toEqual([["a * b", "plain"]]);
    expect(kinds("\\*not italic\\*")).toEqual([["\\*not italic\\*", "plain"]]);
    expect(kinds("unclosed **bold")).toEqual([["unclosed **bold", "plain"]]);
  });

  it("nests inline code inside bold and dims the markers", () => {
    expect(kinds("**run `npm test`**")).toEqual([
      ["**", "bold-marker"],
      ["run ", "bold"],
      ["`", "code-marker"],
      ["npm test", "code"],
      ["`", "code-marker"],
      ["**", "bold-marker"],
    ]);
  });

  it("styles fenced code blocks and their language tag", () => {
    expect(kinds("```ts\nconst a = 1;\n```")).toEqual([
      ["```", "fence-marker"],
      ["ts", "code-lang"],
      ["\n", "plain"],
      ["const a = 1;", "fence-line"],
      ["\n", "plain"],
      ["```", "fence-marker"],
    ]);
    expect(composerMarkdownParts("```\nplain\n```")[2]).toEqual({
      text: "plain",
      kind: "fence-line",
    });
  });

  it("keeps blockquotes literal and muted", () => {
    expect(kinds("> quoted @file")).toEqual([
      [">", "quote-marker"],
      [" ", "plain"],
      ["quoted @file", "quote"],
    ]);
    expect(composerMarkdownAllowsTokens("quote")).toBe(false);
  });

  it("styles list markers and task checkboxes", () => {
    expect(kinds("- item")).toEqual([
      ["-", "list-marker"],
      [" item", "plain"],
    ]);
    expect(kinds("- [x] done")).toEqual([
      ["-", "list-marker"],
      [" ", "plain"],
      ["[x]", "list-marker"],
      [" done", "plain"],
    ]);
    expect(kinds("1. first")).toEqual([
      ["1.", "list-marker"],
      [" first", "plain"],
    ]);
  });

  it("styles links and horizontal rules", () => {
    expect(kinds("[docs](https://example.com)")).toEqual([
      ["[", "link-marker"],
      ["docs", "link-label"],
      ["](", "link-marker"],
      ["https://example.com", "link-url"],
      [")", "link-marker"],
    ]);
    expect(kinds("---")).toEqual([["---", "hr"]]);
  });

  it("maps every styled kind to a composer-md class and keeps only prose token-eligible", () => {
    const literal: Array<ComposerMarkdownPart["kind"]> = [
      "code",
      "fence-line",
      "quote",
      "link-url",
      "code-lang",
    ];
    for (const kind of Object.keys(
      COMPOSER_MARKDOWN_CLASSES,
    ) as Array<keyof typeof COMPOSER_MARKDOWN_CLASSES>) {
      expect(COMPOSER_MARKDOWN_CLASSES[kind]).toMatch(/^composer-md-/);
      expect(composerMarkdownAllowsTokens(kind)).toBe(
        !literal.includes(kind) &&
          !kind.endsWith("-marker") &&
          kind !== "hr",
      );
    }
  });

  it("keeps oversized drafts as plain text for instant typing", () => {
    const longLine = `**${"a".repeat(5000)}**`;
    expect(kinds(longLine)).toEqual([[longLine, "plain"]]);
    const huge = `# Heading\n${"x".repeat(60_000)}`;
    expect(composerMarkdownParts(huge)).toEqual([{ text: huge, kind: "plain" }]);
  });

  it("keeps composer markdown CSS metric-safe so the caret stays aligned", () => {
    const css = readFileSync(
      new URL("../../../styles/index.css", import.meta.url),
      "utf8",
    );
    const blocks = [...css.matchAll(/\.(composer-md-[a-z-]+)\s*\{([^}]*)\}/g)];
    const byClass = new Map(blocks.map((match) => [match[1], match[2]]));
    for (const className of new Set(
      Object.values(COMPOSER_MARKDOWN_CLASSES),
    )) {
      expect(byClass.has(className)).toBe(true);
    }
    const metricProperty =
      /(?:^|[;{\s])(font-size|font-weight|font-family|font-style|letter-spacing|line-height|padding|margin|border(?!-radius)|display|position|width|height|gap|transform|white-space|vertical-align|inset|flex)\s*:/;
    for (const [, body] of blocks) {
      expect(body).not.toMatch(metricProperty);
    }
  });
});
