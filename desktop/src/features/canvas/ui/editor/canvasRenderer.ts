// Design Canvas frame renderer.
//
// Renders a validated layer tree into an open shadow root without ever
// parsing HTML strings. Every element is created node-by-node with
// `createElement` / `createElementNS`, and attributes, URLs and inline styles
// are re-checked against the same allowlists the Rust importer enforces, so a
// bad layer tree still cannot inject markup, scripts, external requests or
// app-affecting CSS.
//
// Patching is in place: a stable layer id -> DOM node map keeps node identity
// (and therefore selection, scroll and text editing state) across remote
// edits, while removed layers are detached and changed tags are recreated.

import type { DesignFrame, DesignLayer } from "../../model/types";

export const CANVAS_HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";
export const CANVAS_SVG_NAMESPACE = "http://www.w3.org/2000/svg";

const ASSET_URL_PREFIX = "vg-asset:";
const CUSTOM_PROPERTY_PREFIX = "--vc-";
const MAX_ATTRIBUTE_VALUE_BYTES = 4096;
const MAX_SVG_PATH_BYTES = 64 * 1024;
const MAX_DECLARATION_VALUE_BYTES = 4096;
const MAX_INLINE_IMAGE_BYTES = 2 * 1024 * 1024;
const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/;
const ANCHOR_PATTERN = /^#[A-Za-z0-9_.:-]{1,127}$/;

const BASE_STYLES = `
:host {
  display: block;
  position: relative;
  contain: layout style paint;
}
[data-vc-frame] {
  all: initial;
  display: block;
  position: relative;
  overflow: hidden;
  isolation: isolate;
}
[data-vc-frame] [hidden] {
  display: none !important;
}
`;

const ALLOWED_HTML_TAGS = new Set([
  "a",
  "abbr",
  "article",
  "aside",
  "b",
  "blockquote",
  "br",
  "button",
  "caption",
  "cite",
  "code",
  "col",
  "colgroup",
  "dd",
  "del",
  "div",
  "dl",
  "dt",
  "em",
  "figcaption",
  "figure",
  "footer",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "i",
  "img",
  "input",
  "ins",
  "kbd",
  "label",
  "legend",
  "li",
  "main",
  "mark",
  "nav",
  "ol",
  "option",
  "p",
  "pre",
  "q",
  "s",
  "samp",
  "section",
  "select",
  "small",
  "span",
  "strong",
  "sub",
  "sup",
  "table",
  "tbody",
  "td",
  "textarea",
  "tfoot",
  "th",
  "thead",
  "time",
  "tr",
  "u",
  "ul",
  "var",
  "wbr",
]);

const DROPPED_SUBTREE_TAGS = new Set([
  "applet",
  "area",
  "audio",
  "base",
  "canvas",
  "dialog",
  "embed",
  "form",
  "frame",
  "frameset",
  "head",
  "iframe",
  "link",
  "map",
  "math",
  "meta",
  "noscript",
  "object",
  "param",
  "portal",
  "script",
  "slot",
  "source",
  "style",
  "template",
  "title",
  "track",
  "video",
]);

const GLOBAL_ATTRIBUTES = new Set([
  "class",
  "dir",
  "hidden",
  "id",
  "lang",
  "role",
  "style",
  "title",
]);

const TAG_ATTRIBUTES: Record<string, readonly string[]> = {
  a: ["href", "rel"],
  button: ["disabled", "type"],
  col: ["span"],
  colgroup: ["span"],
  img: ["alt", "height", "src", "width"],
  input: [
    "checked",
    "disabled",
    "max",
    "min",
    "name",
    "placeholder",
    "step",
    "type",
    "value",
  ],
  li: ["value"],
  ol: ["start"],
  option: ["disabled", "selected", "value"],
  select: ["disabled", "multiple", "name"],
  td: ["colspan", "rowspan"],
  th: ["colspan", "rowspan"],
  textarea: ["cols", "disabled", "name", "placeholder", "rows"],
  time: ["datetime"],
};

const SVG_TAGS = new Map<string, string>(
  [
    "svg",
    "g",
    "path",
    "rect",
    "circle",
    "ellipse",
    "line",
    "polyline",
    "polygon",
    "defs",
    "linearGradient",
    "radialGradient",
    "stop",
    "clipPath",
    "mask",
    "title",
    "desc",
    "text",
    "tspan",
    "use",
    "symbol",
    "pattern",
    "marker",
  ].map((name) => [name.toLowerCase(), name]),
);

const SVG_ATTRIBUTES = [
  "cx",
  "cy",
  "d",
  "dx",
  "dy",
  "fill",
  "fill-opacity",
  "fill-rule",
  "font-family",
  "font-size",
  "font-style",
  "font-weight",
  "fr",
  "fx",
  "fy",
  "gradientTransform",
  "gradientUnits",
  "height",
  "href",
  "id",
  "letter-spacing",
  "markerHeight",
  "markerUnits",
  "markerWidth",
  "maskUnits",
  "maskContentUnits",
  "offset",
  "opacity",
  "orient",
  "patternContentUnits",
  "patternUnits",
  "points",
  "preserveAspectRatio",
  "r",
  "refX",
  "refY",
  "rotate",
  "rx",
  "ry",
  "spreadMethod",
  "stop-color",
  "stop-opacity",
  "stroke",
  "stroke-dasharray",
  "stroke-dashoffset",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-opacity",
  "stroke-width",
  "text-anchor",
  "textLength",
  "lengthAdjust",
  "transform",
  "viewBox",
  "width",
  "x",
  "x1",
  "x2",
  "y",
  "y1",
  "y2",
  "clip-path",
  "clipPathUnits",
  "clip-rule",
  "color",
  "dominant-baseline",
  "mask",
  "paint-order",
  "vector-effect",
];

const SVG_ATTRIBUTE_NAMES = new Set(SVG_ATTRIBUTES);
const SVG_ATTRIBUTE_CANONICAL = new Map(
  SVG_ATTRIBUTES.map((name) => [name.toLowerCase(), name]),
);
const PAINT_ATTRIBUTES = new Set(["fill", "stroke", "clip-path", "mask", "color"]);
const INERT_FORM_TAGS = new Set(["button", "input", "select", "textarea", "option"]);

const BLOCKED_PROPERTIES = new Set([
  "cursor",
  "pointer-events",
  "user-select",
  "-webkit-user-select",
  "container",
  "container-type",
  "container-name",
  "app-region",
  "-webkit-app-region",
  "-moz-binding",
  "behavior",
  "view-transition-name",
  "anchor-name",
  "position-anchor",
  "touch-action",
]);

const BLOCKED_FUNCTION_PATTERN =
  /(?:image-set|attr|element|paint|cross-fade|expression|src)\s*\(/i;
const VIEWPORT_UNIT_PATTERN =
  /(?:\d|\.)(?:vw|vh|vmin|vmax|vi|vb|svw|svh|lvw|lvh|dvw|dvh)\b/i;
const CSS_URL_PATTERN = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi;
const UNSAFE_CONTROL_CHARACTERS = /[\u0000-\u0008\u000e-\u001f]/;

export type CanvasAssetResolver = (assetId: string) => string | null;

export interface CanvasRendererOptions {
  /** Maps a work-owned `vg-asset:<id>` reference to a loadable URL. */
  resolveAsset?: CanvasAssetResolver;
}

type ResolvedTag =
  | { kind: "html"; tag: string }
  | { kind: "svg"; tag: string }
  | { kind: "drop" }
  | { kind: "unwrap" };

type LayerIndex = Map<string, DesignLayer>;

function resolveLayerTag(rawTag: string): ResolvedTag {
  const lower = rawTag.toLowerCase();
  if (DROPPED_SUBTREE_TAGS.has(lower)) return { kind: "drop" };
  const svgTag = SVG_TAGS.get(lower);
  if (svgTag) return { kind: "svg", tag: svgTag };
  if (ALLOWED_HTML_TAGS.has(lower)) return { kind: "html", tag: lower };
  return { kind: "unwrap" };
}

function isAriaAttribute(name: string): boolean {
  if (!name.startsWith("aria-")) return false;
  const rest = name.slice(5);
  return rest.length > 0 && rest.length <= 32 && /^[a-z0-9-]+$/.test(rest);
}

function isAllowedHtmlAttribute(tag: string, name: string): boolean {
  return (
    GLOBAL_ATTRIBUTES.has(name) ||
    (TAG_ATTRIBUTES[tag]?.includes(name) ?? false) ||
    isAriaAttribute(name) ||
    name === "data-name"
  );
}

function isAllowedSvgAttribute(tag: string, name: string): boolean {
  return (
    GLOBAL_ATTRIBUTES.has(name) ||
    isAriaAttribute(name) ||
    name === "data-name" ||
    SVG_ATTRIBUTE_NAMES.has(name) ||
    (tag === "svg" && name === "xmlns")
  );
}

function canonicalSvgAttribute(rawName: string): string {
  const lower = rawName.toLowerCase();
  if (lower === "xlink:href") return "href";
  return SVG_ATTRIBUTE_CANONICAL.get(lower) ?? lower;
}

function isInlineImage(value: string): boolean {
  const match = /^data:image\/(?:png|jpeg|gif|webp);base64,/i.exec(value);
  if (!match) return false;
  const payload = value.slice(match[0].length);
  return (
    payload.length > 0 &&
    payload.length <= MAX_INLINE_IMAGE_BYTES &&
    /^[A-Za-z0-9+/=]+$/.test(payload)
  );
}

function sanitizeUrl(
  rawValue: string,
  resolveAsset: CanvasAssetResolver,
  allowAnchor: boolean,
): string | null {
  const trimmed = rawValue.trim();
  if (!trimmed) return null;
  if (trimmed.toLowerCase().startsWith(ASSET_URL_PREFIX)) {
    const id = trimmed.slice(ASSET_URL_PREFIX.length);
    if (!ID_PATTERN.test(id)) return null;
    return resolveAsset(id);
  }
  if (/^data:image\//i.test(trimmed)) {
    return isInlineImage(trimmed) ? trimmed : null;
  }
  if (allowAnchor && trimmed.startsWith("#")) {
    return ANCHOR_PATTERN.test(trimmed) ? trimmed : null;
  }
  return null;
}

function sanitizePaintValue(rawValue: string): string | null {
  const trimmed = rawValue.trim();
  if (!trimmed || trimmed.length > MAX_ATTRIBUTE_VALUE_BYTES) return null;
  if (/[<>{};\\]/.test(trimmed)) return null;
  const lower = trimmed.toLowerCase();
  let index = lower.indexOf("url(");
  while (index !== -1) {
    const rest = trimmed.slice(index + 4);
    const end = rest.indexOf(")");
    if (end === -1) return null;
    const target = rest
      .slice(0, end)
      .trim()
      .replace(/^["']|["']$/g, "");
    if (!target.startsWith("#") || !/^#[A-Za-z0-9_.:-]+$/.test(target)) {
      return null;
    }
    index = lower.indexOf("url(", index + 4);
  }
  return trimmed;
}

function unquotedText(value: string): string {
  let output = "";
  let quote: string | null = null;
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (quote) {
      if (character === "\\") {
        index += 1;
        continue;
      }
      if (character === quote) quote = null;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      continue;
    }
    output += character;
  }
  return output;
}

function splitDeclarations(input: string): string[] | null {
  const parts: string[] = [];
  let start = 0;
  let quote: string | null = null;
  let depth = 0;
  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (quote) {
      if (character === "\\") {
        index += 1;
        continue;
      }
      if (character === quote) quote = null;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      continue;
    }
    if (character === "(") {
      depth += 1;
      continue;
    }
    if (character === ")") {
      if (depth === 0) return null;
      depth -= 1;
      continue;
    }
    if (character === "{" || character === "}" || character === "<" || character === ">") {
      return null;
    }
    if (character === ";" && depth === 0) {
      parts.push(input.slice(start, index));
      start = index + 1;
    }
  }
  if (quote || depth !== 0) return null;
  parts.push(input.slice(start));
  return parts.filter((part) => part.trim().length > 0);
}

function rewriteCssUrls(
  value: string,
  resolveAsset: CanvasAssetResolver,
): string | null {
  let seen = 0;
  let failed = false;
  const rewritten = value.replace(
    CSS_URL_PATTERN,
    (_match: string, doubleQuoted?: string, singleQuoted?: string, bare?: string) => {
      seen += 1;
      const target = (doubleQuoted ?? singleQuoted ?? bare ?? "").trim();
      const resolved = sanitizeUrl(target, resolveAsset, false);
      if (!resolved) {
        failed = true;
        return "";
      }
      return `url("${resolved.replace(/"/g, '\\"')}")`;
    },
  );
  const expected = (value.match(/url\(/gi) ?? []).length;
  if (failed || seen !== expected) return null;
  return rewritten;
}

function sanitizeDeclaration(
  rawProperty: string,
  rawValue: string,
  resolveAsset: CanvasAssetResolver,
): string | null {
  const property = rawProperty.trim().toLowerCase();
  if (!property) return null;
  let name: string;
  if (property.startsWith("--")) {
    if (!/^--[a-z0-9-]+$/.test(property)) return null;
    name = property.startsWith(CUSTOM_PROPERTY_PREFIX)
      ? property
      : `${CUSTOM_PROPERTY_PREFIX}${property.slice(2)}`;
  } else {
    if (!/^[a-z][a-z-]*$/.test(property)) return null;
    if (BLOCKED_PROPERTIES.has(property)) return null;
    name = property;
  }
  let value = rawValue.trim();
  if (/!important$/i.test(value)) {
    value = value.slice(0, value.length - "!important".length).trim();
  }
  if (!value || value.length > MAX_DECLARATION_VALUE_BYTES) return null;
  if (UNSAFE_CONTROL_CHARACTERS.test(value)) return null;
  const rewritten = rewriteCssUrls(value, resolveAsset);
  if (rewritten === null) return null;
  const unquoted = unquotedText(rewritten);
  if (/[\\;{}<>]/.test(unquoted)) return null;
  if (BLOCKED_FUNCTION_PATTERN.test(unquoted)) return null;
  if (VIEWPORT_UNIT_PATTERN.test(unquoted)) return null;
  if (name === "position" && unquoted.trim().toLowerCase() === "fixed") return null;
  return `${name}: ${rewritten}`;
}

function sanitizeInlineStyle(
  style: string,
  resolveAsset: CanvasAssetResolver,
): string | null {
  const declarations = splitDeclarations(style);
  if (!declarations) return null;
  const output: string[] = [];
  for (const declaration of declarations) {
    const colon = declaration.indexOf(":");
    if (colon <= 0) continue;
    const property = declaration.slice(0, colon);
    const value = declaration.slice(colon + 1);
    const sanitized = sanitizeDeclaration(property, value, resolveAsset);
    if (sanitized) output.push(sanitized);
  }
  return output.length > 0 ? output.join("; ") : null;
}

function sanitizeHtmlAttribute(
  tag: string,
  rawName: string,
  rawValue: string,
  resolveAsset: CanvasAssetResolver,
): string | null {
  const name = rawName.toLowerCase();
  if (name.startsWith("on")) return null;
  if (!isAllowedHtmlAttribute(tag, name)) return null;
  if (rawValue.includes("\0") || rawValue.length > MAX_ATTRIBUTE_VALUE_BYTES) {
    return null;
  }
  if (name === "style") return sanitizeInlineStyle(rawValue, resolveAsset);
  if (name === "href" || name === "src") {
    return sanitizeUrl(rawValue, resolveAsset, true);
  }
  return rawValue;
}

function sanitizeSvgAttribute(
  tag: string,
  rawName: string,
  rawValue: string,
  resolveAsset: CanvasAssetResolver,
): { name: string; value: string } | null {
  const name = canonicalSvgAttribute(rawName);
  if (name.startsWith("on")) return null;
  if (!isAllowedSvgAttribute(tag, name)) return null;
  if (rawValue.includes("\0") || rawValue.length > MAX_ATTRIBUTE_VALUE_BYTES) {
    return null;
  }
  if (name === "style") {
    const style = sanitizeInlineStyle(rawValue, resolveAsset);
    return style ? { name, value: style } : null;
  }
  if (name === "href") {
    const trimmed = rawValue.trim();
    return ANCHOR_PATTERN.test(trimmed) ? { name, value: trimmed } : null;
  }
  if (PAINT_ATTRIBUTES.has(name)) {
    const paint = sanitizePaintValue(rawValue);
    return paint === null ? null : { name, value: paint };
  }
  if (name === "d" || name === "points") {
    if (rawValue.length > MAX_SVG_PATH_BYTES) return null;
    if (!/^[A-Za-z0-9.,+\-\s]*$/.test(rawValue)) return null;
    return { name, value: rawValue };
  }
  if (name === "transform" || name === "gradientTransform") {
    if (!/^[A-Za-z0-9.,()+\-%\s]*$/.test(rawValue)) return null;
    return { name, value: rawValue };
  }
  if (/[<>{}\\]/.test(rawValue)) return null;
  return { name, value: rawValue };
}

/**
 * Renders one Design Canvas frame into an open shadow root on `host`.
 *
 * The host is a plain element owned by the frame view; all design content
 * lives inside its shadow tree so app styles cannot leak in and design styles
 * cannot leak out.
 */
export class CanvasRenderer {
  readonly host: HTMLElement;
  readonly shadow: ShadowRoot;
  private readonly frameEl: HTMLDivElement;
  private readonly nodes = new Map<string, Node>();
  private readonly nodeIds = new Map<Node, string>();
  private readonly resolveAsset: CanvasAssetResolver;
  private frame: DesignFrame | null = null;

  constructor(host: HTMLElement, options: CanvasRendererOptions = {}) {
    this.host = host;
    this.resolveAsset = options.resolveAsset ?? (() => null);
    this.shadow = host.shadowRoot ?? host.attachShadow({ mode: "open" });
    const baseStyleEl = document.createElement("style");
    baseStyleEl.setAttribute("data-vc-base", "");
    baseStyleEl.textContent = BASE_STYLES;
    this.frameEl = document.createElement("div");
    this.frameEl.setAttribute("data-vc-frame", "");
    this.shadow.replaceChildren(baseStyleEl, this.frameEl);
  }

  /** Renders (or patches in place) `frame` inside the shadow root. */
  render(frame: DesignFrame): void {
    const width = Math.max(1, Math.round(frame.width));
    const height = Math.max(1, Math.round(frame.height));
    // `frame.style` holds frame-root declarations; sanitize them again and
    // apply them as inline style on the frame container.
    const frameStyle = frame.style
      ? sanitizeInlineStyle(frame.style, this.resolveAsset)
      : null;
    const declarations = [`width: ${width}px`, `height: ${height}px`];
    if (frameStyle) declarations.push(frameStyle);
    this.frameEl.setAttribute("style", declarations.join("; "));

    const index: LayerIndex = new Map();
    for (const layer of frame.layers?.nodes ?? []) {
      if (!index.has(layer.id)) index.set(layer.id, layer);
    }
    const used = new Set<string>();
    const roots: Node[] = [];
    this.reconcileChildren(
      this.frameEl,
      frame.layers?.roots ?? [],
      index,
      used,
      roots,
    );
    this.placeChildren(this.frameEl, roots);

    for (const [id, node] of Array.from(this.nodes)) {
      if (used.has(id)) continue;
      if (node.parentNode) node.parentNode.removeChild(node);
      this.nodes.delete(id);
      this.nodeIds.delete(node);
    }
    this.frame = frame;
  }

  /**
   * Returns the DOM element currently rendering `layerId`, if any. Text
   * layers resolve to their parent element.
   */
  elementForLayer(layerId: string): Element | null {
    const node = this.nodes.get(layerId);
    if (!node) return null;
    if (node.nodeType === Node.ELEMENT_NODE) return node as Element;
    return node.parentElement;
  }

  /** Returns the layer id rendered by `node`, if any. */
  layerIdForNode(node: Node | null | undefined): string | null {
    if (!node) return null;
    return this.nodeIds.get(node) ?? null;
  }

  /** Current frame, or null before the first render. */
  get renderedFrame(): DesignFrame | null {
    return this.frame;
  }

  /** Detaches all rendered content from the shadow root. */
  dispose(): void {
    this.nodes.clear();
    this.nodeIds.clear();
    this.shadow.replaceChildren();
    this.frame = null;
  }

  private reconcileChildren(
    parent: Element,
    ids: string[],
    index: LayerIndex,
    used: Set<string>,
    out: Node[],
  ): void {
    for (const id of ids) {
      if (used.has(id)) continue;
      const layer = index.get(id);
      if (!layer) continue;
      if (layer.type === "text") {
        used.add(id);
        out.push(this.reconcileText(layer));
        continue;
      }
      const resolved = resolveLayerTag(layer.tag);
      if (resolved.kind === "drop") continue;
      if (resolved.kind === "unwrap") {
        this.reconcileChildren(parent, layer.children ?? [], index, used, out);
        continue;
      }
      used.add(id);
      out.push(this.reconcileElement(layer, resolved, index, used));
    }
  }

  private reconcileText(layer: Extract<DesignLayer, { type: "text" }>): Node {
    const existing = this.nodes.get(layer.id);
    if (existing && existing.nodeType === Node.TEXT_NODE) {
      if ((existing as Text).data !== layer.text) {
        (existing as Text).data = layer.text;
      }
      return existing;
    }
    if (existing?.parentNode) existing.parentNode.removeChild(existing);
    if (existing) this.nodeIds.delete(existing);
    const node = document.createTextNode(layer.text);
    this.nodes.set(layer.id, node);
    this.nodeIds.set(node, layer.id);
    return node;
  }

  private reconcileElement(
    layer: Extract<DesignLayer, { type: "element" }>,
    resolved: Extract<ResolvedTag, { kind: "html" | "svg" }>,
    index: LayerIndex,
    used: Set<string>,
  ): Element {
    const namespace =
      resolved.kind === "svg" ? CANVAS_SVG_NAMESPACE : CANVAS_HTML_NAMESPACE;
    const existing = this.nodes.get(layer.id);
    const reusable =
      existing !== undefined &&
      existing.nodeType === Node.ELEMENT_NODE &&
      (existing as Element).namespaceURI === namespace &&
      (existing as Element).localName.toLowerCase() === resolved.tag.toLowerCase();
    let element: Element;
    if (reusable) {
      element = existing as Element;
    } else {
      if (existing?.parentNode) existing.parentNode.removeChild(existing);
      if (existing) this.nodeIds.delete(existing);
      element =
        resolved.kind === "svg"
          ? document.createElementNS(namespace, resolved.tag)
          : document.createElement(resolved.tag);
      this.nodes.set(layer.id, element);
      this.nodeIds.set(element, layer.id);
    }

    this.applyAttributes(element, layer, resolved);
    // Stable layer id for hit-testing and overlay measurement. Set after
    // `applyAttributes` because that prunes attributes not in the allowlist.
    element.setAttribute("data-vc-layer", layer.id);
    const children: Node[] = [];
    this.reconcileChildren(element, layer.children ?? [], index, used, children);
    this.placeChildren(element, children);
    return element;
  }

  private applyAttributes(
    element: Element,
    layer: Extract<DesignLayer, { type: "element" }>,
    resolved: Extract<ResolvedTag, { kind: "html" | "svg" }>,
  ): void {
    const desired = new Map<string, string>();
    for (const [rawName, rawValue] of Object.entries(layer.attributes ?? {})) {
      if (resolved.kind === "svg") {
        const sanitized = sanitizeSvgAttribute(
          resolved.tag,
          rawName,
          rawValue,
          this.resolveAsset,
        );
        if (sanitized) desired.set(sanitized.name, sanitized.value);
      } else {
        const value = sanitizeHtmlAttribute(
          resolved.tag,
          rawName,
          rawValue,
          this.resolveAsset,
        );
        if (value !== null) desired.set(rawName.toLowerCase(), value);
      }
    }
    for (const attribute of Array.from(element.attributes)) {
      if (!desired.has(attribute.name)) element.removeAttribute(attribute.name);
    }
    for (const [name, value] of desired) {
      if (element.getAttribute(name) !== value) element.setAttribute(name, value);
    }
    if (resolved.kind === "html" && INERT_FORM_TAGS.has(resolved.tag)) {
      element.setAttribute("tabindex", "-1");
      element.setAttribute("inert", "");
      (element as HTMLButtonElement).disabled = true;
      (element as HTMLElement).style.setProperty("pointer-events", "none", "important");
    }
  }

  private placeChildren(parent: Element, children: Node[]): void {
    for (let index = 0; index < children.length; index += 1) {
      const desired = children[index];
      const current = parent.childNodes[index];
      if (current !== desired) {
        parent.insertBefore(desired, current ?? null);
      }
    }
    while (parent.childNodes.length > children.length) {
      const last = parent.lastChild;
      if (!last) break;
      parent.removeChild(last);
    }
  }
}

export function createCanvasRenderer(
  host: HTMLElement,
  options: CanvasRendererOptions = {},
): CanvasRenderer {
  return new CanvasRenderer(host, options);
}
