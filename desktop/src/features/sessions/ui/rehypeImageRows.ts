import type { Element, ElementContent, Root, RootContent } from "hast";

export const MARKDOWN_IMAGE_ROW_CLASS_NAME = "chat-markdown-image-row";

function isWhitespaceText(node: RootContent | ElementContent): boolean {
  return node.type === "text" && node.value.trim() === "";
}

function isImageNode(node: RootContent | ElementContent): boolean {
  if (node.type !== "element") return false;
  if (node.tagName === "img") return true;
  // A linked or formatted image (`**![alt](src)**`) is still a picture in the flow.
  const content = node.children.filter((child) => !isWhitespaceText(child));
  return content.length > 0 && content.every(isImageNode);
}

/** Split formatting wrappers around inline images without dropping their marks. */
function splitInline(node: ElementContent): Array<{ node: ElementContent; image: boolean }> {
  if (node.type !== "element" || isImageNode(node)) {
    return [{ node, image: isImageNode(node) }];
  }
  if (node.tagName === "br") return [{ node, image: false }];
  const result: Array<{ node: ElementContent; image: boolean }> = [];
  for (const child of node.children) {
    const parts = splitInline(child);
    for (const part of parts) {
      const last = result[result.length - 1];
      if (last && last.image === part.image) {
        (last.node as Element).children.push(part.node);
      } else {
        result.push({
          node: { ...node, children: [part.node] },
          image: part.image,
        });
      }
    }
  }
  return result.length ? result : [{ node, image: false }];
}

function isSeparator(node: RootContent | ElementContent): boolean {
  return (
    isWhitespaceText(node) ||
    (node.type === "element" && node.tagName === "br")
  );
}

function imageRow(children: ElementContent[]): Element {
  return {
    type: "element",
    tagName: "span",
    properties: { className: [MARKDOWN_IMAGE_ROW_CLASS_NAME] },
    children,
  };
}

function splitImageRows(paragraph: Element): void {
  const { children } = paragraph;
  const expanded = children.flatMap(splitInline);
  const hasImage = expanded.some((part) => part.image);
  const hasProse = expanded.some(
    (part) => !part.image && !isSeparator(part.node),
  );
  // Image-only paragraphs already sit on their own; leave them unchanged.
  if (!hasImage || !hasProse) return;

  const next: ElementContent[] = [];
  let index = 0;
  while (index < expanded.length) {
    const child = expanded[index]!.node;
    if (!expanded[index]!.image) {
      next.push(child);
      index += 1;
      continue;
    }
    // Images separated only by whitespace or line breaks share one row.
    let end = index + 1;
    let lastImage = index;
    while (
      end < children.length &&
      (expanded[end]!.image || isSeparator(expanded[end]!.node))
    ) {
      if (expanded[end]!.image) lastImage = end;
      end += 1;
    }
    // A line break next to the row would leave an empty line around it.
    while (next.length > 0 && next[next.length - 1]!.type === "element") {
      if ((next[next.length - 1] as Element).tagName !== "br") break;
      next.pop();
    }
    next.push(imageRow(expanded.slice(index, lastImage + 1).map((part) => part.node)));
    index = lastImage + 1;
    while (index < expanded.length && isSeparator(expanded[index]!.node)) {
      index += 1;
    }
  }
  paragraph.children = next;
}

function visit(node: Root | RootContent): void {
  if (node.type === "element" && node.tagName === "p") {
    splitImageRows(node);
    return;
  }
  if ("children" in node) {
    for (const child of node.children) visit(child as RootContent);
  }
}

// Agents often write `Caption:\n![shot](path.png)`; a soft line break keeps the
// image inside the caption's paragraph, so it flowed beside the text like an
// inline glyph. Give each run of images in a prose paragraph its own row.
// Runs after sanitizing so the app-owned class is not stripped with authored
// markup. Web-only: the native GPUI renderer is block-based (Block::Visual) and
// does not flow images inline beside prose, so it needs no equivalent pass.
export function rehypeImageRows() {
  return (tree: Root) => visit(tree);
}
