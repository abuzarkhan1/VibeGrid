import { describe, expect, it } from "vitest";
import fixtures from "./wikiLinkFixtures.json";
import { findWikiLinks, parseWikiTarget } from "./wikiLinks";

function targets(source: string) {
  return findWikiLinks(source).map((link) => link.target);
}

describe("parseWikiTarget", () => {
  it("defaults a bare name to Markdown and keeps an explicit extension", () => {
    expect(parseWikiTarget("notes")).toEqual({ path: "notes.md" });
    expect(parseWikiTarget("diagram.png")).toEqual({ path: "diagram.png" });
    expect(parseWikiTarget("dir.with.dots/readme")).toEqual({
      path: "dir.with.dots/readme.md",
    });
  });

  it("splits the anchor off the path", () => {
    expect(parseWikiTarget("dir/a#H2")).toEqual({
      path: "dir/a.md",
      anchor: "H2",
    });
    expect(parseWikiTarget("a#Section Two")).toEqual({
      path: "a.md",
      anchor: "Section Two",
    });
  });

  it("rejects URLs, empty targets and heading-only anchors", () => {
    expect(parseWikiTarget("https://example.com/x")).toBeUndefined();
    expect(parseWikiTarget("mailto:dev@example.com")).toBeUndefined();
    expect(parseWikiTarget("  ")).toBeUndefined();
    expect(parseWikiTarget("#H2")).toBeUndefined();
  });
});

describe("findWikiLinks", () => {
  it("finds plain and labelled links with source offsets", () => {
    const source = "See [[a]] and [[b|Bee]].";
    expect(findWikiLinks(source)).toEqual([
      {
        start: 4,
        end: 9,
        target: "a",
        path: "a.md",
        label: "a",
      },
      {
        start: 14,
        end: 23,
        target: "b",
        path: "b.md",
        label: "Bee",
      },
    ]);
  });

  it("resolves a nested target with an anchor", () => {
    expect(findWikiLinks("[[dir/a.md#H2]]")[0]).toMatchObject({
      target: "dir/a.md#H2",
      path: "dir/a.md",
      anchor: "H2",
      label: "dir/a.md#H2",
    });
  });

  it("leaves escapes, embeds and URLs alone", () => {
    expect(targets("\\[[a]] and [[b]]")).toEqual(["b"]);
    expect(targets("![[img.png]] [[b]]")).toEqual(["b"]);
    expect(targets("[[https://x.dev]] [[b]]")).toEqual(["b"]);
  });

  it("skips inline code spans and fenced code blocks", () => {
    expect(targets("Use `[[a]]` for [[b]]")).toEqual(["b"]);
    expect(targets("`[[a]] [[b]]`")).toEqual([]);
    expect(targets("```\n[[a]]\n```\n[[b]]")).toEqual(["b"]);
    expect(targets("~~~md\n[[a]]\n~~~\n[[b]]")).toEqual(["b"]);
  });

  it("reports offsets across blockquote and list source lines", () => {
    const quoted = "> quoted [[a]]\n> second [[b]]";
    expect(findWikiLinks(quoted).map((link) => link.start)).toEqual([
      quoted.indexOf("[[a]]"),
      quoted.indexOf("[[b]]"),
    ]);
    const listed = "- item [[a]]\n- item [[b]]";
    expect(findWikiLinks(listed).map((link) => link.end)).toEqual([
      listed.indexOf("[[a]]") + 5,
      listed.indexOf("[[b]]") + 5,
    ]);
  });
});

describe("shared wiki fixtures", () => {
  it("matches the JSON contract shared with the GPUI model", () => {
    for (const entry of fixtures.cases) {
      expect(
        findWikiLinks(entry.source).map((link) => link.path),
        entry.source,
      ).toEqual(entry.targets);
    }
  });
});
