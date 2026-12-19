import type { Element, Root } from "hast";

// EXTERNAL(rehype-harden): `rehype-harden` rebases relative image paths as URLs (`../a.png` ->
// `/a.png`) and drops bare filenames like `a.png`, so local project paths must be stashed
// before hardening and restored afterward.

const heldSources = new WeakMap<Element, string>();

// EXTERNAL(rehype-harden): `rehype-harden` strips images with empty or disallowed `src` values,
// so a safe placeholder (`"/"`) is needed to keep the node until its original path is restored.
const PLACEHOLDER_SRC = "/";

function eachImage(node: Root | Element, visit: (image: Element) => void) {
  for (const child of node.children) {
    if (child.type !== "element") continue;
    if (child.tagName === "img") visit(child);
    eachImage(child, visit);
  }
}

export function rehypeHoldImageSources() {
  return (tree: Root) =>
    eachImage(tree, (image) => {
      const src = image.properties.src;
      heldSources.set(image, typeof src === "string" ? src : "");
      image.properties.src = PLACEHOLDER_SRC;
    });
}

export function rehypeRestoreImageSources() {
  return (tree: Root) =>
    eachImage(tree, (image) => {
      const src = heldSources.get(image);
      if (src === undefined) return;
      heldSources.delete(image);
      image.properties.src = src;
    });
}
