// React / Tailwind code export for Design Canvas frames and subtrees.
// Mirrors `export_code` in desktop/app/src/canvas/code.rs so the clipboard
// copy in the app matches what `canvas_read_code` returns from Rust.

import { parseInlineStyle } from "./canvasGestures";
import type { CanvasVariable, DesignFrame, DesignLayer } from "./types";

export type CanvasCodeFormat = "react_inline" | "tailwind";

export const CANVAS_CODE_FORMATS: ReadonlyArray<{
  id: CanvasCodeFormat;
  label: string;
}> = [
  { id: "react_inline", label: "React (inline styles)" },
  { id: "tailwind", label: "React + Tailwind" },
];

const VOID_ELEMENTS = new Set(["br", "hr", "img", "input", "col", "wbr"]);

const BOOLEAN_ATTRIBUTES = new Set([
  "disabled",
  "checked",
  "selected",
  "multiple",
  "inert",
  "required",
  "readonly",
]);

const SVG_TAGS = new Set(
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
  ].map((name) => name.toLowerCase()),
);

const HTML_TAGS = new Set([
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

function isSvgTag(tag: string): boolean {
  const lower = tag.toLowerCase();
  return SVG_TAGS.has(lower) && !HTML_TAGS.has(lower);
}

function jsonString(value: string): string {
  return JSON.stringify(value);
}

export function componentName(title: string): string {
  let name = "";
  for (const word of title.split(/[^A-Za-z0-9]+/)) {
    if (!word) continue;
    name += word[0].toUpperCase() + word.slice(1).toLowerCase();
  }
  if (!name || /^[0-9]/.test(name)) return `Design${name}`;
  return name;
}

function hyphenToCamel(name: string): string {
  if (!name.includes("-")) return name;
  let output = "";
  let upper = false;
  for (const character of name) {
    if (character === "-") {
      upper = true;
      continue;
    }
    if (upper) {
      output += character.toUpperCase();
      upper = false;
    } else {
      output += character;
    }
  }
  return output;
}

function jsxAttributeName(tag: string, name: string, isSvg: boolean): string {
  if (isSvg) return hyphenToCamel(name);
  switch (name.toLowerCase()) {
    case "for":
      return "htmlFor";
    case "tabindex":
      return "tabIndex";
    case "readonly":
      return "readOnly";
    case "colspan":
      return "colSpan";
    case "rowspan":
      return "rowSpan";
    case "maxlength":
      return "maxLength";
    case "autocomplete":
      return "autoComplete";
    case "srcset":
      return "srcSet";
    case "crossorigin":
      return "crossOrigin";
    case "contenteditable":
      return "contentEditable";
    case "spellcheck":
      return "spellCheck";
    case "datetime":
      return "dateTime";
    case "value":
      if (tag === "input" || tag === "textarea" || tag === "select") {
        return "defaultValue";
      }
      return name;
    case "checked":
      return tag === "input" ? "defaultChecked" : name;
    default:
      return name;
  }
}

function jsxAttributeValue(value: string): string {
  const simple =
    value.length > 0 && /^[A-Za-z0-9 _.,#%()/:+\-[\]]*$/.test(value);
  if (simple) return `"${value}"`;
  return `{${jsonString(value)}}`;
}

function jsxText(text: string): string {
  const simple =
    text.length > 0 &&
    !/[<>{}&\n\r]/.test(text) &&
    text.trim() === text &&
    !text.includes("  ");
  return simple ? text : `{${jsonString(text)}}`;
}

function jsxStyleKey(property: string): string {
  const trimmed = property.trim();
  if (trimmed.startsWith("--")) return jsonString(trimmed);
  let camel = hyphenToCamel(trimmed.toLowerCase());
  if (camel.startsWith("-webkit-") || camel.startsWith("-moz-")) {
    camel = camel[0].toUpperCase() + camel.slice(1);
  }
  const valid =
    /^[A-Za-z_]/.test(camel) && /^[A-Za-z0-9_]*$/.test(camel);
  return valid ? camel : jsonString(camel);
}

function arbitrary(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || /["';\\\n\r]/.test(trimmed)) return null;
  return trimmed.replace(/ /g, "_");
}

export function tailwindClass(property: string, value: string): string | null {
  const prop = property.trim().toLowerCase();
  const trimmed = value.trim();
  const lower = trimmed.toLowerCase();
  const arb = arbitrary(trimmed);
  if (arb === null) return null;
  switch (prop) {
    case "display":
      switch (lower) {
        case "flex":
        case "block":
        case "inline":
        case "inline-block":
        case "inline-flex":
        case "grid":
        case "inline-grid":
        case "contents":
        case "flow-root":
          return lower;
        case "none":
          return "hidden";
        default:
          return null;
      }
    case "position":
      return ["relative", "absolute", "sticky", "static"].includes(lower)
        ? lower
        : null;
    case "flex-direction":
      switch (lower) {
        case "row":
          return "flex-row";
        case "row-reverse":
          return "flex-row-reverse";
        case "column":
          return "flex-col";
        case "column-reverse":
          return "flex-col-reverse";
        default:
          return null;
      }
    case "flex-wrap":
      switch (lower) {
        case "wrap":
          return "flex-wrap";
        case "nowrap":
          return "flex-nowrap";
        case "wrap-reverse":
          return "flex-wrap-reverse";
        default:
          return null;
      }
    case "align-items":
      switch (lower) {
        case "center":
          return "items-center";
        case "flex-start":
        case "start":
          return "items-start";
        case "flex-end":
        case "end":
          return "items-end";
        case "stretch":
          return "items-stretch";
        case "baseline":
          return "items-baseline";
        default:
          return null;
      }
    case "justify-content":
      switch (lower) {
        case "center":
          return "justify-center";
        case "flex-start":
        case "start":
          return "justify-start";
        case "flex-end":
        case "end":
          return "justify-end";
        case "space-between":
          return "justify-between";
        case "space-around":
          return "justify-around";
        case "space-evenly":
          return "justify-evenly";
        default:
          return null;
      }
    case "flex-grow":
      if (lower === "0") return "grow-0";
      if (lower === "1") return "grow";
      return `grow-[${arb}]`;
    case "flex-shrink":
      if (lower === "0") return "shrink-0";
      if (lower === "1") return "shrink";
      return `shrink-[${arb}]`;
    case "flex-basis":
      return `basis-[${arb}]`;
    case "gap":
      return `gap-[${arb}]`;
    case "row-gap":
      return `gap-y-[${arb}]`;
    case "column-gap":
      return `gap-x-[${arb}]`;
    case "padding":
      return `p-[${arb}]`;
    case "padding-top":
      return `pt-[${arb}]`;
    case "padding-right":
      return `pr-[${arb}]`;
    case "padding-bottom":
      return `pb-[${arb}]`;
    case "padding-left":
      return `pl-[${arb}]`;
    case "padding-inline":
      return `px-[${arb}]`;
    case "padding-block":
      return `py-[${arb}]`;
    case "margin":
      return `m-[${arb}]`;
    case "margin-top":
      return `mt-[${arb}]`;
    case "margin-right":
      return `mr-[${arb}]`;
    case "margin-bottom":
      return `mb-[${arb}]`;
    case "margin-left":
      return `ml-[${arb}]`;
    case "margin-inline":
      return `mx-[${arb}]`;
    case "margin-block":
      return `my-[${arb}]`;
    case "width":
      return `w-[${arb}]`;
    case "height":
      return `h-[${arb}]`;
    case "min-width":
      return `min-w-[${arb}]`;
    case "max-width":
      return `max-w-[${arb}]`;
    case "min-height":
      return `min-h-[${arb}]`;
    case "max-height":
      return `max-h-[${arb}]`;
    case "font-size":
      return `text-[${arb}]`;
    case "font-weight":
      switch (lower) {
        case "100":
          return "font-thin";
        case "200":
          return "font-extralight";
        case "300":
          return "font-light";
        case "400":
        case "normal":
          return "font-normal";
        case "500":
          return "font-medium";
        case "600":
          return "font-semibold";
        case "700":
        case "bold":
          return "font-bold";
        case "800":
          return "font-extrabold";
        case "900":
          return "font-black";
        default:
          return `font-[${arb}]`;
      }
    case "line-height":
      return `leading-[${arb}]`;
    case "letter-spacing":
      return `tracking-[${arb}]`;
    case "text-align":
      switch (lower) {
        case "left":
          return "text-left";
        case "center":
          return "text-center";
        case "right":
          return "text-right";
        case "justify":
          return "text-justify";
        default:
          return null;
      }
    case "text-decoration":
      switch (lower) {
        case "underline":
          return "underline";
        case "line-through":
          return "line-through";
        case "none":
          return "no-underline";
        default:
          return null;
      }
    case "text-transform":
      switch (lower) {
        case "uppercase":
        case "lowercase":
        case "capitalize":
          return lower;
        case "none":
          return "normal-case";
        default:
          return null;
      }
    case "font-style":
      switch (lower) {
        case "italic":
          return "italic";
        case "normal":
          return "not-italic";
        default:
          return null;
      }
    case "color":
      return `text-[${arb}]`;
    case "background-color":
      return `bg-[${arb}]`;
    case "border-radius":
      return `rounded-[${arb}]`;
    case "border-top-left-radius":
      return `rounded-tl-[${arb}]`;
    case "border-top-right-radius":
      return `rounded-tr-[${arb}]`;
    case "border-bottom-left-radius":
      return `rounded-bl-[${arb}]`;
    case "border-bottom-right-radius":
      return `rounded-br-[${arb}]`;
    case "border-width":
    case "border-color":
      return `border-[${arb}]`;
    case "border-style":
      switch (lower) {
        case "solid":
          return "border-solid";
        case "dashed":
          return "border-dashed";
        case "dotted":
          return "border-dotted";
        case "none":
          return "border-none";
        default:
          return null;
      }
    case "opacity":
      return `opacity-[${arb}]`;
    case "overflow":
      switch (lower) {
        case "hidden":
        case "auto":
        case "visible":
        case "scroll":
        case "clip":
          return `overflow-${lower}`;
        default:
          return null;
      }
    case "overflow-x":
      return `overflow-x-[${arb}]`;
    case "overflow-y":
      return `overflow-y-[${arb}]`;
    case "object-fit":
      switch (lower) {
        case "cover":
        case "contain":
        case "fill":
        case "none":
        case "scale-down":
          return `object-${lower}`;
        default:
          return null;
      }
    case "white-space":
      switch (lower) {
        case "normal":
          return "whitespace-normal";
        case "nowrap":
          return "whitespace-nowrap";
        case "pre":
          return "whitespace-pre";
        case "pre-wrap":
          return "whitespace-pre-wrap";
        case "pre-line":
          return "whitespace-pre-line";
        default:
          return null;
      }
    case "box-sizing":
      switch (lower) {
        case "border-box":
          return "box-border";
        case "content-box":
          return "box-content";
        default:
          return null;
      }
    case "z-index":
      return `z-[${arb}]`;
    case "top":
    case "right":
    case "bottom":
    case "left":
      return `${prop}-[${arb}]`;
    default:
      return null;
  }
}

function elementOpening(
  tag: string,
  attributes: Record<string, string>,
  format: CanvasCodeFormat,
  isSvg: boolean,
  tokens: ReadonlyMap<string, string>,
): string {
  const rendered: string[] = [];
  let className = attributes.class ?? "";
  const declarations = parseInlineStyle(attributes.style);
  const tailwindClasses: string[] = [];
  let remaining: Array<[string, string]> = [];
  if (format === "react_inline") {
    remaining = Object.entries(declarations).map(([property, value]) => [
      property,
      applyToken(value, tokens),
    ]);
  } else {
    for (const [property, raw] of Object.entries(declarations)) {
      const value = applyToken(raw, tokens);
      const mapped = tailwindClass(property, value);
      if (mapped) tailwindClasses.push(mapped);
      else remaining.push([property, value]);
    }
  }
  if (format === "tailwind" && tailwindClasses.length > 0) {
    const mapped = tailwindClasses.join(" ");
    className = className.trim() ? `${className.trim()} ${mapped}` : mapped;
  }
  if (className.trim()) {
    rendered.push(`className=${jsxAttributeValue(className.trim())}`);
  }
  for (const name of Object.keys(attributes).sort()) {
    if (name === "class" || name === "style") continue;
    const value = attributes[name];
    const mapped = jsxAttributeName(tag, name, isSvg);
    if (BOOLEAN_ATTRIBUTES.has(name.toLowerCase())) {
      if (value !== "false") rendered.push(mapped);
      continue;
    }
    rendered.push(`${mapped}=${jsxAttributeValue(value)}`);
  }
  if (remaining.length > 0) {
    const entries = remaining.map(
      ([property, value]) => `${jsxStyleKey(property)}: ${jsonString(value)}`,
    );
    rendered.push(`style={{ ${entries.join(", ")} }}`);
  }
  return rendered.length === 0 ? tag : `${tag} ${rendered.join(" ")}`;
}

function writeNode(
  index: Map<string, DesignLayer>,
  id: string,
  format: CanvasCodeFormat,
  depth: number,
  lines: string[],
  tokens: ReadonlyMap<string, string>,
): void {
  const node = index.get(id);
  if (!node) return;
  const indent = "  ".repeat(depth);
  if (node.type === "text") {
    lines.push(`${indent}${jsxText(node.text)}`);
    return;
  }
  const isSvg = isSvgTag(node.tag);
  const opening = elementOpening(
    node.tag,
    node.attributes ?? {},
    format,
    isSvg,
    tokens,
  );
  const children = node.children ?? [];
  const isVoid = !isSvg && VOID_ELEMENTS.has(node.tag);
  if (children.length === 0) {
    if (isVoid || isSvg) lines.push(`${indent}<${opening} />`);
    else lines.push(`${indent}<${opening}></${node.tag}>`);
    return;
  }
  const allText = children.every(
    (childId) => index.get(childId)?.type === "text",
  );
  if (allText) {
    const inline = children
      .map((childId) => {
        const child = index.get(childId);
        return child?.type === "text" ? jsxText(child.text) : "";
      })
      .join("");
    lines.push(`${indent}<${opening}>${inline}</${node.tag}>`);
    return;
  }
  lines.push(`${indent}<${opening}>`);
  for (const childId of children) {
    writeNode(index, childId, format, depth + 1, lines, tokens);
  }
  lines.push(`${indent}</${node.tag}>`);
}

/**
 * `:root { --name: value; }` block for work-level design tokens. Mirrors
 * `tokens_css` in desktop/app/src/canvas/code.rs. Empty when there are none.
 */
export function tokensCss(variables: readonly CanvasVariable[]): string {
  if (variables.length === 0) return "";
  const lines = [":root {"];
  for (const variable of variables) {
    lines.push(`  --${variable.name}: ${variable.value.trim()};`);
  }
  lines.push("}");
  return `${lines.join("\n")}\n`;
}

function tokenReferences(
  variables: readonly CanvasVariable[],
): Map<string, string> {
  const map = new Map<string, string>();
  for (const variable of variables) {
    const reference = `var(--${variable.name})`;
    const value = variable.value.trim();
    if (!map.has(value)) map.set(value, reference);
    const lower = value.toLowerCase();
    if (!map.has(lower)) map.set(lower, reference);
  }
  return map;
}

function applyToken(value: string, tokens: ReadonlyMap<string, string>): string {
  const trimmed = value.trim();
  const direct = tokens.get(trimmed);
  if (direct) return direct;
  const lower = tokens.get(trimmed.toLowerCase());
  if (lower) return lower;
  return trimmed;
}

/**
 * Generates a React component for a frame (or a subtree rooted at `rootId`).
 * Declaration values matching a work variable become `var(--name)` and the
 * `:root` token block is documented above the component.
 * Throws when `rootId` does not exist in the frame.
 */
export function exportCanvasCode(
  frame: DesignFrame,
  format: CanvasCodeFormat = "react_inline",
  rootId?: string | null,
  variables: readonly CanvasVariable[] = [],
): string {
  const tokens = tokenReferences(variables);
  const index = new Map<string, DesignLayer>();
  for (const node of frame.layers.nodes) {
    if (!index.has(node.id)) index.set(node.id, node);
  }
  let roots: string[];
  if (rootId) {
    if (!index.has(rootId)) throw new Error(`Layer ${rootId} not found`);
    roots = [rootId];
  } else {
    roots = [...frame.layers.roots];
  }
  const name = componentName(frame.title);
  const lines: string[] = [];
  const css = tokensCss(variables);
  if (css) {
    lines.push("/*");
    lines.push("Design tokens (add to your global CSS):");
    for (const line of css.trimEnd().split("\n")) lines.push(line);
    lines.push("*/");
  }
  lines.push(`export default function ${name}() {`);
  lines.push("  return (");
  if (roots.length === 0) {
    lines.push("    null");
  } else if (roots.length === 1) {
    writeNode(index, roots[0], format, 2, lines, tokens);
  } else {
    lines.push("    <>");
    for (const root of roots) {
      writeNode(index, root, format, 3, lines, tokens);
    }
    lines.push("    </>");
  }
  lines.push("  );");
  lines.push("}");
  return `${lines.join("\n")}\n`;
}

/** Normalizes the wire format names accepted by `canvas_read_code`. */
export function normalizeCanvasCodeFormat(
  raw: string | null | undefined,
): CanvasCodeFormat | null {
  if (!raw) return null;
  const value = raw.trim().toLowerCase();
  if (value === "react" || value === "react_inline" || value === "react-inline") {
    return "react_inline";
  }
  if (value === "tailwind") return "tailwind";
  return null;
}
