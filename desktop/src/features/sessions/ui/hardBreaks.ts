import type { Element, ElementContent, Root } from "hast";

const BREAKABLE_TAGS = new Set([
  "p",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "td",
  "th",
  "dt",
  "dd",
]);

const BLOCK_TAGS = new Set([
  "p",
  "ul",
  "ol",
  "li",
  "pre",
  "blockquote",
  "table",
  "thead",
  "tbody",
  "tr",
  "td",
  "th",
  "div",
  "details",
  "summary",
  "hr",
  "dl",
  "dt",
  "dd",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "section",
  "figure",
]);

const LITERAL_TAGS = new Set([
  "pre",
  "code",
  "kbd",
  "samp",
  "textarea",
  "script",
]);

export function rehypeHardBreaks() {
  return (tree: Root) => {
    walk(tree, false, false);
  };
}

// EXTERNAL(mdast-to-hast): `mdast-to-hast` emits a `\n` text node immediately after a `<br>`
// element for Markdown hard breaks, which must be skipped to avoid inserting a duplicate
// `<br>`.
function walk(
  parent: Root | Element,
  breakable: boolean,
  afterBreak: boolean,
): void {
  const tag = parent.type === "element" ? parent.tagName : "";
  const inside = breakable || BREAKABLE_TAGS.has(tag);
  const children: Array<Root["children"][number]> = [];
  let followsBreak = afterBreak;

  for (const [index, child] of parent.children.entries()) {
    if (
      child.type === "text" &&
      inside &&
      isWrappedLine(
        child.value,
        parent.children[index - 1],
        parent.children[index + 1],
      )
    ) {
      children.push(
        ...splitLines(
          child.value,
          followsBreak,
          isInline(parent.children[index + 1]),
        ),
      );
    } else {
      if (child.type === "element" && !LITERAL_TAGS.has(child.tagName)) {
        walk(child, inside, false);
      }
      children.push(child);
    }
    followsBreak = child.type === "element" && child.tagName === "br";
  }

  parent.children = children;
}

// EXTERNAL(mdast-to-hast): `mdast-to-hast` inserts newline text nodes as layout whitespace
// between block children, which must be distinguished from wrapped prose lines so they do not
// become extra `<br>` elements.
function isWrappedLine(
  value: string,
  prev: Root["children"][number] | undefined,
  next: Root["children"][number] | undefined,
): boolean {
  if (!value.includes("\n")) return false;
  if (/\S/.test(value)) return true;
  return isInline(prev) && isInline(next);
}

function isInline(node: Root["children"][number] | undefined): boolean {
  if (!node) return false;
  if (node.type === "text") return true;
  return node.type === "element" && !BLOCK_TAGS.has(node.tagName);
}

function splitLines(
  value: string,
  afterBreak: boolean,
  followedByInline: boolean,
): ElementContent[] {
  if (!/\S/.test(value)) {
    return afterBreak ? [] : [lineBreak()];
  }
  const lines = value.split("\n");
  if (afterBreak && lines[0].trim() === "") lines.shift();
  while (
    !followedByInline &&
    lines.length > 0 &&
    lines[lines.length - 1].trim() === ""
  ) {
    lines.pop();
  }

  const nodes: ElementContent[] = [];
  lines.forEach((line, index) => {
    if (index > 0) {
      nodes.push(lineBreak());
    }
    const text = index === 0 ? line : line.replace(/^[ \t]+/, "");
    const trimmed =
      index === lines.length - 1 ? text : text.replace(/[ \t]+$/, "");
    if (trimmed) nodes.push({ type: "text", value: trimmed });
  });

  return nodes;
}

function lineBreak(): ElementContent {
  return { type: "element", tagName: "br", properties: {}, children: [] };
}
