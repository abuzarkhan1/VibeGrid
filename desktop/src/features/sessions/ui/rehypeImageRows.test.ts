import { describe, expect, it } from "vitest";
import type { Element, Root } from "hast";
import {
  MARKDOWN_IMAGE_ROW_CLASS_NAME,
  rehypeImageRows,
} from "./rehypeImageRows";

const text = (value: string) => ({ type: "text" as const, value });
const image = (): Element => ({
  type: "element",
  tagName: "img",
  properties: { src: "a.png", alt: "" },
  children: [],
});
const br = (): Element => ({
  type: "element",
  tagName: "br",
  properties: {},
  children: [],
});
const paragraph = (children: Element["children"]): Element => ({
  type: "element",
  tagName: "p",
  properties: {},
  children,
});

function run(paragraph: Element): Root {
  const tree: Root = { type: "root", children: [paragraph] };
  rehypeImageRows()(tree);
  return tree;
}

function rowOf(tree: Root): Element | undefined {
  const paragraph = tree.children[0] as Element;
  return paragraph.children.find(
    (node): node is Element =>
      node.type === "element" &&
      Array.isArray(node.properties.className) &&
      node.properties.className.includes(MARKDOWN_IMAGE_ROW_CLASS_NAME),
  );
}

describe("rehypeImageRows", () => {
  it("wraps a caption's image run in its own row and drops the stray break", () => {
    const tree = run(
      paragraph([
        text("Retry:"),
        text("\n"),
        image(),
        text("\n"),
        image(),
        br(),
        text("After."),
      ]),
    );

    const row = rowOf(tree);
    expect(row?.tagName).toBe("span");
    expect(
      row?.children.filter((node) => node.type === "element"),
    ).toHaveLength(2);
    const updated = tree.children[0] as Element;
    expect(updated.children.at(-1)).toEqual(text("After."));
    expect(updated.children).toHaveLength(4);
  });

  it("groups a linked image with an adjacent plain image", () => {
    const linked: Element = {
      type: "element",
      tagName: "a",
      properties: { href: "https://example.com" },
      children: [image()],
    };
    const tree = run(paragraph([text("Both:"), text("\n"), linked, image()]));

    expect(rowOf(tree)?.children).toHaveLength(2);
  });

  it("isolates images nested inside emphasis and strong wrappers", () => {
    const wrapped: Element = {
      type: "element", tagName: "strong", properties: {},
      children: [{ type: "element", tagName: "em", properties: {}, children: [image()] }],
    };
    const tree = run(paragraph([text("Screenshot: "), wrapped]));
    expect(rowOf(tree)?.children).toEqual([wrapped]);
  });

  it("splits mixed prose and images inside formatting without losing formatting", () => {
    const wrapped: Element = {
      type: "element", tagName: "em", properties: {},
      children: [text("Before"), image(), text("After")],
    };
    const result = run(paragraph([wrapped]));
    const p = result.children[0] as Element;
    expect(p.children).toHaveLength(3);
    expect(rowOf(result)?.children).toEqual([
      { ...wrapped, children: [image()] },
    ]);
    expect(p.children[0]).toEqual({ ...wrapped, children: [text("Before")] });
    expect(p.children[2]).toEqual({ ...wrapped, children: [text("After")] });
  });

  it("leaves image-only paragraphs inline", () => {
    const tree = run(paragraph([image(), text(" "), image()]));

    expect(rowOf(tree)).toBeUndefined();
  });

  it("wraps rows inside nested blocks", () => {
    const quote: Element = {
      type: "element",
      tagName: "blockquote",
      properties: {},
      children: [paragraph([text("Shot:"), text(" "), image()])],
    };
    const tree: Root = { type: "root", children: [quote] };
    rehypeImageRows()(tree);

    const nested = (tree.children[0] as Element).children[0] as Element;
    const row = nested.children.find(
      (node): node is Element =>
        node.type === "element" &&
        Array.isArray(node.properties.className) &&
        node.properties.className.includes(MARKDOWN_IMAGE_ROW_CLASS_NAME),
    );
    expect(row).toBeDefined();
  });
});
