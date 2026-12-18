// JSX / TSX import: converts a pasted React component snippet into plain HTML
// with inline styles so it can pass through the same sanitizing importer
// (`canvas_put_frame` / `import_html`) as HTML. The parser is dependency-free
// and only evaluates static JSX: elements, fragments, string/number
// expressions, `style={{ ... }}` objects and Tailwind utility classes
// (including the arbitrary-value utilities emitted by `exportCanvasCode`).
// Dynamic expressions, spread attributes and custom components are reported
// as warnings rather than guessed at.

export const JSX_IMPORT_MAX_BYTES = 192 * 1024;

export class CanvasJsxImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CanvasJsxImportError";
  }
}

export interface CanvasJsxImportResult {
  html: string;
  warnings: string[];
}

type AttrValue =
  | { kind: "string"; value: string }
  | { kind: "bool"; value: boolean }
  | { kind: "expr"; raw: string };

interface ParsedAttr {
  name: string;
  value: AttrValue;
}

interface ElementNode {
  kind: "element";
  tag: string;
  attrs: ParsedAttr[];
  children: JsxNode[];
  svg: boolean;
}

interface FragmentNode {
  kind: "fragment";
  children: JsxNode[];
}

interface TextNode {
  kind: "text";
  text: string;
}

type JsxNode = ElementNode | FragmentNode | TextNode;

const VOID_ELEMENTS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const BOOLEAN_ATTRIBUTES = new Set([
  "disabled",
  "checked",
  "selected",
  "readonly",
  "required",
  "multiple",
  "hidden",
  "open",
  "autofocus",
  "autoplay",
  "loop",
  "muted",
  "controls",
  "playsinline",
  "inert",
  "novalidate",
  "allowfullscreen",
  "default",
  "ismap",
  "defer",
  "async",
  "reversed",
  "formnovalidate",
  "itemscope",
  "nomodule",
]);

// React-only props that never reach the DOM.
const REACT_ONLY_PROPS = new Set([
  "key",
  "ref",
  "children",
  "dangerouslySetInnerHTML",
  "suppressHydrationWarning",
  "suppressContentEditableWarning",
]);

// React DOM prop aliases (lowercase HTML attribute names).
const REACT_ATTR_ALIASES: Record<string, string> = {
  className: "class",
  htmlFor: "for",
  tabIndex: "tabindex",
  readOnly: "readonly",
  maxLength: "maxlength",
  minLength: "minlength",
  colSpan: "colspan",
  rowSpan: "rowspan",
  autoComplete: "autocomplete",
  autoFocus: "autofocus",
  autoPlay: "autoplay",
  spellCheck: "spellcheck",
  contentEditable: "contenteditable",
  crossOrigin: "crossorigin",
  srcSet: "srcset",
  dateTime: "datetime",
  encType: "enctype",
  noValidate: "novalidate",
  formNoValidate: "formnovalidate",
  inputMode: "inputmode",
  enterKeyHint: "enterkeyhint",
  fetchPriority: "fetchpriority",
  referrerPolicy: "referrerpolicy",
  allowFullScreen: "allowfullscreen",
  playsInline: "playsinline",
  itemScope: "itemscope",
  itemType: "itemtype",
  itemProp: "itemprop",
  itemID: "itemid",
  itemRef: "itemref",
  httpEquiv: "http-equiv",
  acceptCharset: "accept-charset",
  charSet: "charset",
  defaultValue: "value",
  defaultChecked: "checked",
  accessKey: "accesskey",
  autoCapitalize: "autocapitalize",
  autoCorrect: "autocorrect",
  radioGroup: "radiogroup",
};

// SVG attributes whose camelCase spelling is part of the SVG spec.
const SVG_CAMEL_ATTRIBUTES = new Set([
  "viewBox",
  "preserveAspectRatio",
  "gradientUnits",
  "gradientTransform",
  "patternUnits",
  "patternContentUnits",
  "patternTransform",
  "clipPathUnits",
  "maskUnits",
  "maskContentUnits",
  "filterUnits",
  "primitiveUnits",
  "markerWidth",
  "markerHeight",
  "markerUnits",
  "refX",
  "refY",
  "spreadMethod",
  "startOffset",
  "textLength",
  "lengthAdjust",
  "pathLength",
  "baseFrequency",
  "numOctaves",
  "stitchTiles",
  "stdDeviation",
  "tableValues",
  "specularConstant",
  "specularExponent",
  "limitingConeAngle",
  "diffuseConstant",
  "surfaceScale",
  "kernelMatrix",
  "kernelUnitLength",
  "targetX",
  "targetY",
  "edgeMode",
  "xChannelSelector",
  "yChannelSelector",
]);

const SVG_ATTR_ALIASES: Record<string, string> = {
  xlinkHref: "xlink:href",
  xlinkTitle: "xlink:title",
  xlinkRole: "xlink:role",
  xlinkArcrole: "xlink:arcrole",
  xlinkShow: "xlink:show",
  xlinkActuate: "xlink:actuate",
  xmlSpace: "xml:space",
  xmlLang: "xml:lang",
  xmlBase: "xml:base",
  xmlnsXlink: "xmlns:xlink",
};

const UNITLESS_STYLE_PROPS = new Set([
  "animation-iteration-count",
  "aspect-ratio",
  "border-image-outset",
  "border-image-slice",
  "border-image-width",
  "box-flex",
  "box-flex-group",
  "box-ordinal-group",
  "column-count",
  "columns",
  "flex",
  "flex-grow",
  "flex-positive",
  "flex-shrink",
  "flex-negative",
  "flex-order",
  "grid-area",
  "grid-row",
  "grid-row-end",
  "grid-row-span",
  "grid-row-start",
  "grid-column",
  "grid-column-end",
  "grid-column-span",
  "grid-column-start",
  "font-weight",
  "line-clamp",
  "line-height",
  "opacity",
  "order",
  "orphans",
  "scale",
  "tab-size",
  "widows",
  "z-index",
  "zoom",
  "fill-opacity",
  "flood-opacity",
  "stop-opacity",
  "stroke-dasharray",
  "stroke-dashoffset",
  "stroke-miterlimit",
  "stroke-opacity",
  "stroke-width",
]);

const SPACING_SCALE: Record<string, string> = {
  "0": "0px",
  "0.5": "0.125rem",
  "1": "0.25rem",
  "1.5": "0.375rem",
  "2": "0.5rem",
  "2.5": "0.625rem",
  "3": "0.75rem",
  "3.5": "0.875rem",
  "4": "1rem",
  "5": "1.25rem",
  "6": "1.5rem",
  "7": "1.75rem",
  "8": "2rem",
  "9": "2.25rem",
  "10": "2.5rem",
  "11": "2.75rem",
  "12": "3rem",
  "14": "3.5rem",
  "16": "4rem",
  "20": "5rem",
  "24": "6rem",
  "28": "7rem",
  "32": "8rem",
  "36": "9rem",
  "40": "10rem",
  "44": "11rem",
  "48": "12rem",
  "52": "13rem",
  "56": "14rem",
  "60": "15rem",
  "64": "16rem",
  "72": "18rem",
  "80": "20rem",
  "96": "24rem",
};

const FONT_SIZE_SCALE: Record<string, [string, string]> = {
  xs: ["0.75rem", "1rem"],
  sm: ["0.875rem", "1.25rem"],
  base: ["1rem", "1.5rem"],
  lg: ["1.125rem", "1.75rem"],
  xl: ["1.25rem", "1.75rem"],
  "2xl": ["1.5rem", "2rem"],
  "3xl": ["1.875rem", "2.25rem"],
  "4xl": ["2.25rem", "2.5rem"],
  "5xl": ["3rem", "1"],
  "6xl": ["3.75rem", "1"],
  "7xl": ["4.5rem", "1"],
  "8xl": ["6rem", "1"],
  "9xl": ["8rem", "1"],
};

const FONT_WEIGHT_KEYWORDS: Record<string, string> = {
  thin: "100",
  extralight: "200",
  light: "300",
  normal: "400",
  medium: "500",
  semibold: "600",
  bold: "700",
  extrabold: "800",
  black: "900",
};

const RADIUS_SCALE: Record<string, string> = {
  none: "0px",
  sm: "0.125rem",
  "": "0.25rem",
  md: "0.375rem",
  lg: "0.5rem",
  xl: "0.75rem",
  "2xl": "1rem",
  "3xl": "1.5rem",
  full: "9999px",
};

const BORDER_WIDTH_SCALE: Record<string, string> = {
  "": "1px",
  "0": "0px",
  "2": "2px",
  "4": "4px",
  "8": "8px",
};

const FIXED_CLASSES: Record<string, Array<[string, string]>> = {
  block: [["display", "block"]],
  inline: [["display", "inline"]],
  "inline-block": [["display", "inline-block"]],
  flex: [["display", "flex"]],
  "inline-flex": [["display", "inline-flex"]],
  grid: [["display", "grid"]],
  "inline-grid": [["display", "inline-grid"]],
  contents: [["display", "contents"]],
  "flow-root": [["display", "flow-root"]],
  hidden: [["display", "none"]],
  relative: [["position", "relative"]],
  absolute: [["position", "absolute"]],
  fixed: [["position", "fixed"]],
  sticky: [["position", "sticky"]],
  static: [["position", "static"]],
  "flex-row": [["flex-direction", "row"]],
  "flex-row-reverse": [["flex-direction", "row-reverse"]],
  "flex-col": [["flex-direction", "column"]],
  "flex-col-reverse": [["flex-direction", "column-reverse"]],
  "flex-wrap": [["flex-wrap", "wrap"]],
  "flex-nowrap": [["flex-wrap", "nowrap"]],
  "flex-wrap-reverse": [["flex-wrap", "wrap-reverse"]],
  "flex-1": [["flex", "1 1 0%"]],
  "flex-auto": [["flex", "1 1 auto"]],
  "flex-initial": [["flex", "0 1 auto"]],
  "flex-none": [["flex", "none"]],
  grow: [["flex-grow", "1"]],
  "grow-0": [["flex-grow", "0"]],
  shrink: [["flex-shrink", "1"]],
  "shrink-0": [["flex-shrink", "0"]],
  "items-start": [["align-items", "flex-start"]],
  "items-center": [["align-items", "center"]],
  "items-end": [["align-items", "flex-end"]],
  "items-stretch": [["align-items", "stretch"]],
  "items-baseline": [["align-items", "baseline"]],
  "self-auto": [["align-self", "auto"]],
  "self-start": [["align-self", "flex-start"]],
  "self-center": [["align-self", "center"]],
  "self-end": [["align-self", "flex-end"]],
  "self-stretch": [["align-self", "stretch"]],
  "justify-start": [["justify-content", "flex-start"]],
  "justify-center": [["justify-content", "center"]],
  "justify-end": [["justify-content", "flex-end"]],
  "justify-between": [["justify-content", "space-between"]],
  "justify-around": [["justify-content", "space-around"]],
  "justify-evenly": [["justify-content", "space-evenly"]],
  "content-start": [["align-content", "flex-start"]],
  "content-center": [["align-content", "center"]],
  "content-end": [["align-content", "flex-end"]],
  "content-between": [["align-content", "space-between"]],
  "content-around": [["align-content", "space-around"]],
  "content-evenly": [["align-content", "space-evenly"]],
  "text-left": [["text-align", "left"]],
  "text-center": [["text-align", "center"]],
  "text-right": [["text-align", "right"]],
  "text-justify": [["text-align", "justify"]],
  underline: [["text-decoration", "underline"]],
  "line-through": [["text-decoration", "line-through"]],
  "no-underline": [["text-decoration", "none"]],
  uppercase: [["text-transform", "uppercase"]],
  lowercase: [["text-transform", "lowercase"]],
  capitalize: [["text-transform", "capitalize"]],
  "normal-case": [["text-transform", "none"]],
  italic: [["font-style", "italic"]],
  "not-italic": [["font-style", "normal"]],
  "border-solid": [["border-style", "solid"]],
  "border-dashed": [["border-style", "dashed"]],
  "border-dotted": [["border-style", "dotted"]],
  "border-none": [["border-style", "none"]],
  "overflow-hidden": [["overflow", "hidden"]],
  "overflow-auto": [["overflow", "auto"]],
  "overflow-visible": [["overflow", "visible"]],
  "overflow-scroll": [["overflow", "scroll"]],
  "overflow-clip": [["overflow", "clip"]],
  "object-cover": [["object-fit", "cover"]],
  "object-contain": [["object-fit", "contain"]],
  "object-fill": [["object-fit", "fill"]],
  "object-none": [["object-fit", "none"]],
  "object-scale-down": [["object-fit", "scale-down"]],
  "whitespace-normal": [["white-space", "normal"]],
  "whitespace-nowrap": [["white-space", "nowrap"]],
  "whitespace-pre": [["white-space", "pre"]],
  "whitespace-pre-wrap": [["white-space", "pre-wrap"]],
  "whitespace-pre-line": [["white-space", "pre-line"]],
  "box-border": [["box-sizing", "border-box"]],
  "box-content": [["box-sizing", "content-box"]],
  "font-sans": [
    ["font-family", "ui-sans-serif, system-ui, sans-serif"],
  ],
  "font-serif": [["font-family", "ui-serif, Georgia, serif"]],
  "font-mono": [["font-family", "ui-monospace, monospace"]],
  "leading-none": [["line-height", "1"]],
  "leading-tight": [["line-height", "1.25"]],
  "leading-snug": [["line-height", "1.375"]],
  "leading-normal": [["line-height", "1.5"]],
  "leading-relaxed": [["line-height", "1.625"]],
  "leading-loose": [["line-height", "2"]],
  "tracking-tight": [["letter-spacing", "-0.025em"]],
  "tracking-normal": [["letter-spacing", "0em"]],
  "tracking-wide": [["letter-spacing", "0.025em"]],
  "tracking-wider": [["letter-spacing", "0.05em"]],
  "tracking-widest": [["letter-spacing", "0.1em"]],
  "text-white": [["color", "#ffffff"]],
  "text-black": [["color", "#000000"]],
  "text-transparent": [["color", "transparent"]],
  "text-current": [["color", "currentcolor"]],
  "bg-white": [["background-color", "#ffffff"]],
  "bg-black": [["background-color", "#000000"]],
  "bg-transparent": [["background-color", "transparent"]],
  "bg-current": [["background-color", "currentcolor"]],
  "border-transparent": [["border-color", "transparent"]],
  "border-white": [["border-color", "#ffffff"]],
  "border-black": [["border-color", "#000000"]],
  border: [["border-width", "1px"]],
  rounded: [["border-radius", "0.25rem"]],
  "min-w-0": [["min-width", "0px"]],
  "min-w-full": [["min-width", "100%"]],
  "min-h-0": [["min-height", "0px"]],
  "min-h-full": [["min-height", "100%"]],
  "max-w-full": [["max-width", "100%"]],
  "max-h-full": [["max-height", "100%"]],
  "w-full": [["width", "100%"]],
  "h-full": [["height", "100%"]],
  "w-screen": [["width", "100vw"]],
  "h-screen": [["height", "100vh"]],
  "w-auto": [["width", "auto"]],
  "h-auto": [["height", "auto"]],
  "w-fit": [["width", "fit-content"]],
  "h-fit": [["height", "fit-content"]],
  "w-px": [["width", "1px"]],
  "h-px": [["height", "1px"]],
  "mx-auto": [["margin-left", "auto"], ["margin-right", "auto"]],
  "my-auto": [["margin-top", "auto"], ["margin-bottom", "auto"]],
  "m-auto": [["margin", "auto"]],
  "inset-0": [
    ["top", "0px"],
    ["right", "0px"],
    ["bottom", "0px"],
    ["left", "0px"],
  ],
  "inset-x-0": [["left", "0px"], ["right", "0px"]],
  "inset-y-0": [["top", "0px"], ["bottom", "0px"]],
};

function spacingValue(key: string, axis: "x" | "y" | "any"): string | null {
  if (key === "px") return "1px";
  if (key === "full") return "100%";
  if (key === "screen") {
    return axis === "x" ? "100vw" : axis === "y" ? "100vh" : null;
  }
  if (key === "min") return "min-content";
  if (key === "max") return "max-content";
  if (key === "fit") return "fit-content";
  if (key === "auto") return axis === "any" ? "auto" : null;
  if (key in SPACING_SCALE) return SPACING_SCALE[key];
  const fraction = /^(\d+)\/(\d+)$/.exec(key);
  if (fraction) {
    const value = (Number(fraction[1]) / Number(fraction[2])) * 100;
    if (!Number.isFinite(value)) return null;
    return `${Number(value.toFixed(4))}%`;
  }
  return null;
}

const ARBITRARY_PREFIXES: Record<
  string,
  (value: string) => Array<[string, string]> | null
> = {
  p: (v) => [["padding", v]],
  px: (v) => [
    ["padding-left", v],
    ["padding-right", v],
  ],
  py: (v) => [
    ["padding-top", v],
    ["padding-bottom", v],
  ],
  pt: (v) => [["padding-top", v]],
  pr: (v) => [["padding-right", v]],
  pb: (v) => [["padding-bottom", v]],
  pl: (v) => [["padding-left", v]],
  m: (v) => [["margin", v]],
  mx: (v) => [
    ["margin-left", v],
    ["margin-right", v],
  ],
  my: (v) => [
    ["margin-top", v],
    ["margin-bottom", v],
  ],
  mt: (v) => [["margin-top", v]],
  mr: (v) => [["margin-right", v]],
  mb: (v) => [["margin-bottom", v]],
  ml: (v) => [["margin-left", v]],
  w: (v) => [["width", v]],
  h: (v) => [["height", v]],
  size: (v) => [
    ["width", v],
    ["height", v],
  ],
  "min-w": (v) => [["min-width", v]],
  "max-w": (v) => [["max-width", v]],
  "min-h": (v) => [["min-height", v]],
  "max-h": (v) => [["max-height", v]],
  gap: (v) => [["gap", v]],
  "gap-x": (v) => [["column-gap", v]],
  "gap-y": (v) => [["row-gap", v]],
  basis: (v) => [["flex-basis", v]],
  grow: (v) => [["flex-grow", v]],
  shrink: (v) => [["flex-shrink", v]],
  top: (v) => [["top", v]],
  right: (v) => [["right", v]],
  bottom: (v) => [["bottom", v]],
  left: (v) => [["left", v]],
  inset: (v) => [
    ["top", v],
    ["right", v],
    ["bottom", v],
    ["left", v],
  ],
  "inset-x": (v) => [
    ["left", v],
    ["right", v],
  ],
  "inset-y": (v) => [
    ["top", v],
    ["bottom", v],
  ],
  bg: (v) => [["background-color", v]],
  rounded: (v) => [["border-radius", v]],
  "rounded-tl": (v) => [["border-top-left-radius", v]],
  "rounded-tr": (v) => [["border-top-right-radius", v]],
  "rounded-bl": (v) => [["border-bottom-left-radius", v]],
  "rounded-br": (v) => [["border-bottom-right-radius", v]],
  opacity: (v) => [["opacity", v]],
  z: (v) => [["z-index", v]],
  leading: (v) => [["line-height", v]],
  tracking: (v) => [["letter-spacing", v]],
  "overflow-x": (v) => [["overflow-x", v]],
  "overflow-y": (v) => [["overflow-y", v]],
  shadow: (v) => [["box-shadow", v]],
  "grid-cols": (v) => [["grid-template-columns", v]],
  "grid-rows": (v) => [["grid-template-rows", v]],
  "col-span": (v) => [["grid-column", `span ${v} / span ${v}`]],
  "row-span": (v) => [["grid-row", `span ${v} / span ${v}`]],
};

function isLength(value: string): boolean {
  return /^-?(?:\d+|\d*\.\d+)(?:px|rem|em|%|vw|vh|vmin|vmax|pt|pc|in|cm|mm|ex|ch)$/i.test(
    value,
  );
}

function arbitraryPrefixDeclarations(
  prefix: string,
  raw: string,
): Array<[string, string]> | null {
  const value = raw.replace(/_/g, " ").trim();
  if (!value) return null;
  if (prefix === "text") {
    return isLength(value)
      ? [["font-size", value]]
      : [["color", value]];
  }
  if (prefix === "border") {
    return isLength(value)
      ? [["border-width", value]]
      : [["border-color", value]];
  }
  if (prefix === "font") {
    return /^\d+$/.test(value)
      ? [["font-weight", value]]
      : [["font-family", value]];
  }
  const handler = ARBITRARY_PREFIXES[prefix];
  return handler ? handler(value) : null;
}

/**
 * Expands a single Tailwind utility class into CSS declarations. Returns null
 * when the class is not a recognised utility (it is then kept as a plain class
 * name for any user-supplied CSS to match).
 */
export function tailwindDeclarations(token: string): Array<[string, string]> | null {
  if (!token) return null;
  const fixed = FIXED_CLASSES[token];
  if (fixed) return fixed.map(([property, value]) => [property, value]);

  const arbitrary = /^(-?)([a-z]+(?:-[a-z]+)*)-\[(.+)\]$/.exec(token);
  if (arbitrary) {
    const [, negative, prefix, raw] = arbitrary;
    const declarations = arbitraryPrefixDeclarations(prefix, raw);
    if (!declarations) return null;
    if (!negative) return declarations;
    return declarations.map(([property, value]) => [
      property,
      /^-?\d*\.?\d+$/.test(value) ? `-${value}` : `calc(${value} * -1)`,
    ]);
  }

  const negative = token.startsWith("-");
  const body = negative ? token.slice(1) : token;
  const fontMatch = /^font-(thin|extralight|light|normal|medium|semibold|bold|extrabold|black)$/.exec(
    body,
  );
  if (fontMatch) return [["font-weight", FONT_WEIGHT_KEYWORDS[fontMatch[1]]]];
  const opacityMatch = /^opacity-(\d{1,3})$/.exec(body);
  if (opacityMatch) {
    return [["opacity", String(Number(opacityMatch[1]) / 100)]];
  }
  const zMatch = /^z-(\d{1,3})$/.exec(body);
  if (zMatch) return [["z-index", zMatch[1]]];
  const textSize = /^text-(xs|sm|base|lg|xl|[2-9]xl)$/.exec(body);
  if (textSize) {
    const [size, lineHeight] = FONT_SIZE_SCALE[textSize[1]];
    return [
      ["font-size", size],
      ["line-height", lineHeight],
    ];
  }
  const rounded = /^rounded(?:-(none|sm|md|lg|xl|2xl|3xl|full))?$/.exec(body);
  if (rounded) {
    const value = RADIUS_SCALE[rounded[1] ?? ""];
    if (value) return [["border-radius", value]];
  }
  const roundedSide = /^rounded-(tl|tr|bl|br)-(none|sm|md|lg|xl|2xl|3xl|full)$/.exec(
    body,
  );
  if (roundedSide) {
    const corner = {
      tl: "border-top-left-radius",
      tr: "border-top-right-radius",
      bl: "border-bottom-left-radius",
      br: "border-bottom-right-radius",
    }[roundedSide[1]];
    const value = RADIUS_SCALE[roundedSide[2]];
    if (corner && value) return [[corner, value]];
  }
  const borderWidth = /^border(?:-(0|2|4|8))?$/.exec(body);
  if (borderWidth) {
    return [["border-width", BORDER_WIDTH_SCALE[borderWidth[1] ?? ""]]];
  }

  const patterns: Array<{
    regex: RegExp;
    axis: "x" | "y" | "any";
    apply: (value: string) => Array<[string, string]>;
  }> = [
    {
      regex: /^(?:min-w|w|max-w|min-h|h|max-h|basis)-(.+)$/,
      axis: "any",
      apply: (value) => {
        const prefix = /^(min-w|w|max-w|min-h|h|max-h|basis)-/.exec(body)?.[1];
        if (!prefix) return [];
        const property = {
          w: "width",
          h: "height",
          "min-w": "min-width",
          "max-w": "max-width",
          "min-h": "min-height",
          "max-h": "max-height",
          basis: "flex-basis",
        }[prefix];
        const width = prefix.endsWith("w") || prefix === "w";
        const resolved = spacingValue(value, width ? "x" : "y");
        return resolved && property ? [[property, resolved]] : [];
      },
    },
    {
      regex: /^(?:gap-x|gap-y|gap)-(.+)$/,
      axis: "any",
      apply: (value) => {
        const prefix = /^(gap-x|gap-y|gap)-/.exec(body)?.[1] ?? "gap";
        const property =
          prefix === "gap-x" ? "column-gap" : prefix === "gap-y" ? "row-gap" : "gap";
        const resolved = spacingValue(value, "any");
        return resolved ? [[property, resolved]] : [];
      },
    },
    {
      regex: /^(?:inset-x|inset-y|inset|top|right|bottom|left)-(.+)$/,
      axis: "any",
      apply: (value) => {
        const property = body.slice(0, body.lastIndexOf("-"));
        const resolved = spacingValue(value, "any");
        if (!resolved) return [];
        if (property === "inset-x") {
          return [
            ["left", resolved],
            ["right", resolved],
          ];
        }
        if (property === "inset-y") {
          return [
            ["top", resolved],
            ["bottom", resolved],
          ];
        }
        if (property === "inset") {
          return [
            ["top", resolved],
            ["right", resolved],
            ["bottom", resolved],
            ["left", resolved],
          ];
        }
        return [[property, resolved]];
      },
    },
    {
      regex: /^(p|px|py|pt|pr|pb|pl|m|mx|my|mt|mr|mb|ml)-(.+)$/,
      axis: "any",
      apply: (value) => {
        const prefix = body.slice(0, body.indexOf("-"));
        const resolved = spacingValue(value, "any");
        if (!resolved) return [];
        const handler = ARBITRARY_PREFIXES[prefix];
        return handler ? (handler(resolved) ?? []) : [];
      },
    },
    {
      regex: /^grid-cols-(\d+)$/,
      axis: "any",
      apply: (value) => [
        ["grid-template-columns", `repeat(${value}, minmax(0, 1fr))`],
      ],
    },
    {
      regex: /^grid-rows-(\d+)$/,
      axis: "any",
      apply: (value) => [
        ["grid-template-rows", `repeat(${value}, minmax(0, 1fr))`],
      ],
    },
    {
      regex: /^col-span-(\d+)$/,
      axis: "any",
      apply: (value) => [["grid-column", `span ${value} / span ${value}`]],
    },
  ];
  for (const pattern of patterns) {
    const match = pattern.regex.exec(body);
    if (!match) continue;
    const declarations = pattern.apply(match[match.length - 1]);
    if (declarations.length === 0) return null;
    if (!negative) return declarations;
    return declarations.map(([property, value]) => [
      property,
      isLength(value) ? `calc(${value} * -1)` : value,
    ]);
  }
  return null;
}

function kebabCase(property: string): string {
  if (property.startsWith("--")) return property;
  let kebab = property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
  if (kebab.startsWith("ms-")) kebab = `-${kebab}`;
  else if (kebab.startsWith("webkit-") || kebab.startsWith("moz-")) {
    kebab = `-${kebab}`;
  }
  return kebab.toLowerCase();
}

function cssValueForNumber(property: string, value: number): string {
  if (value === 0 || UNITLESS_STYLE_PROPS.has(property)) return String(value);
  return `${value}px`;
}

function unescapeJsString(raw: string): string {
  return raw.replace(
    /\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|n|r|t|b|f|v|0|\\|'|"|`)/g,
    (_, escape: string) => {
      switch (escape[0]) {
        case "n":
          return "\n";
        case "r":
          return "\r";
        case "t":
          return "\t";
        case "b":
          return "\b";
        case "f":
          return "\f";
        case "v":
          return "\v";
        case "0":
          return "\0";
        case "\\":
          return "\\";
        case "'":
          return "'";
        case '"':
          return '"';
        case "`":
          return "`";
        case "u": {
          const hex =
            escape[1] === "{"
              ? escape.slice(2, -1)
              : escape.slice(1);
          const code = Number.parseInt(hex, 16);
          return Number.isFinite(code) ? String.fromCodePoint(code) : "";
        }
        case "x": {
          const code = Number.parseInt(escape.slice(1), 16);
          return Number.isFinite(code) ? String.fromCharCode(code) : "";
        }
        default:
          return escape;
      }
    },
  );
}

function parseStaticValue(
  raw: string,
): { ok: true; value: string | number | boolean } | { ok: false } {
  const trimmed = raw.trim();
  if (/^"(?:[^"\\]|\\.)*"$/.test(trimmed) || /^'(?:[^'\\]|\\.)*'$/.test(trimmed)) {
    return { ok: true, value: unescapeJsString(trimmed.slice(1, -1)) };
  }
  if (/^`[^`\\$]*`$/.test(trimmed)) {
    return { ok: true, value: unescapeJsString(trimmed.slice(1, -1)) };
  }
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    return { ok: true, value: Number(trimmed) };
  }
  if (trimmed === "true") return { ok: true, value: true };
  if (trimmed === "false") return { ok: true, value: false };
  return { ok: false };
}

function splitTopLevel(source: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    if (char === '"' || char === "'" || char === "`") {
      index = skipQuotedInString(source, index);
      continue;
    }
    if (char === "(" || char === "[" || char === "{") depth += 1;
    else if (char === ")" || char === "]" || char === "}") depth -= 1;
    else if (char === separator && depth === 0) {
      parts.push(source.slice(start, index));
      start = index + 1;
    }
    index += 1;
  }
  parts.push(source.slice(start));
  return parts;
}

function skipQuotedInString(source: string, start: number): number {
  const quote = source[start];
  let index = start + 1;
  while (index < source.length) {
    const char = source[index];
    if (char === "\\") {
      index += 2;
      continue;
    }
    if (char === quote) return index + 1;
    if (quote === "`" && char === "$" && source[index + 1] === "{") {
      let depth = 1;
      index += 2;
      while (index < source.length && depth > 0) {
        const inner = source[index];
        if (inner === '"' || inner === "'" || inner === "`") {
          index = skipQuotedInString(source, index);
          continue;
        }
        if (inner === "{") depth += 1;
        else if (inner === "}") depth -= 1;
        index += 1;
      }
      continue;
    }
    index += 1;
  }
  return index;
}

function findTopLevelColon(entry: string): number {
  let depth = 0;
  for (let index = 0; index < entry.length; index += 1) {
    const char = entry[index];
    if (char === '"' || char === "'" || char === "`") {
      index = skipQuotedInString(entry, index) - 1;
      continue;
    }
    if (char === "(" || char === "[" || char === "{") depth += 1;
    else if (char === ")" || char === "]" || char === "}") depth -= 1;
    else if (char === ":" && depth === 0) return index;
  }
  return -1;
}

function parseStyleObject(
  rawExpression: string,
  warnings: string[],
): Array<[string, string]> {
  const trimmed = rawExpression.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) {
    warnings.push("Dynamic style expression was dropped");
    return [];
  }
  const inner = trimmed.slice(1, -1);
  const declarations: Array<[string, string]> = [];
  for (const rawEntry of splitTopLevel(inner, ",")) {
    const entry = rawEntry.trim();
    if (!entry) continue;
    if (entry.startsWith("...")) {
      warnings.push("Spread style entries were dropped");
      continue;
    }
    const colon = findTopLevelColon(entry);
    if (colon < 0) continue;
    const rawKey = entry.slice(0, colon).trim();
    const rawValue = entry.slice(colon + 1).trim();
    let key: string;
    if (
      (rawKey.startsWith('"') && rawKey.endsWith('"')) ||
      (rawKey.startsWith("'") && rawKey.endsWith("'"))
    ) {
      key = unescapeJsString(rawKey.slice(1, -1));
    } else if (/^[A-Za-z_$-][A-Za-z0-9_$-]*$/.test(rawKey)) {
      key = rawKey;
    } else {
      warnings.push(`Unsupported style key "${rawKey.slice(0, 24)}" was dropped`);
      continue;
    }
    const property = kebabCase(key);
    const parsed = parseStaticValue(rawValue);
    if (!parsed.ok) {
      warnings.push(`Dynamic style value for "${property}" was dropped`);
      continue;
    }
    if (typeof parsed.value === "boolean") continue;
    const value =
      typeof parsed.value === "number"
        ? cssValueForNumber(property, parsed.value)
        : parsed.value.trim();
    if (!value) continue;
    declarations.push([property, value]);
  }
  return declarations;
}

function mapAttributeName(name: string, svg: boolean): string | null {
  if (REACT_ONLY_PROPS.has(name)) return null;
  if (/^on[A-Z]/.test(name)) return null;
  if (name === "className" || name === "class") return "class";
  if (name === "style") return "style";
  if (name.startsWith("data-") || name.startsWith("aria-")) return name.toLowerCase();
  if (svg) {
    if (SVG_ATTR_ALIASES[name]) return SVG_ATTR_ALIASES[name];
    if (SVG_CAMEL_ATTRIBUTES.has(name)) return name;
    if (/[A-Z]/.test(name)) return kebabCase(name);
    return name;
  }
  if (REACT_ATTR_ALIASES[name]) return REACT_ATTR_ALIASES[name];
  return name.toLowerCase();
}

function escapeText(text: string): string {
  return text
    .replace(/&(?!(?:[A-Za-z][A-Za-z0-9]*|#\d+|#x[0-9a-fA-F]+);)/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeAttribute(value: string): string {
  return value
    .replace(/&(?!(?:[A-Za-z][A-Za-z0-9]*|#\d+|#x[0-9a-fA-F]+);)/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;");
}

class JsxParser {
  private pos: number;
  readonly warnings: string[] = [];
  private readonly droppedHandlers = new Set<string>();
  private readonly unmappedClasses = new Set<string>();
  private droppedExpressions = 0;
  private droppedSpreads = 0;
  private readonly unwrappedComponents = new Set<string>();

  constructor(
    private readonly source: string,
    start: number,
    private readonly knownClasses: ReadonlySet<string> = new Set(),
  ) {
    this.pos = start;
  }

  parse(): JsxNode[] {
    return this.parseChildren(null, false);
  }

  collectWarnings(): string[] {
    if (this.droppedHandlers.size > 0) {
      const names = [...this.droppedHandlers].sort().join(", ");
      this.warnings.push(`Event handlers were dropped (${names})`);
    }
    if (this.droppedExpressions > 0) {
      this.warnings.push(
        `${
          this.droppedExpressions === 1
            ? "1 dynamic expression was"
            : `${this.droppedExpressions} dynamic expressions were`
        } dropped`,
      );
    }
    if (this.droppedSpreads > 0) {
      this.warnings.push(
        `${
          this.droppedSpreads === 1
            ? "1 spread attribute was"
            : `${this.droppedSpreads} spread attributes were`
        } dropped`,
      );
    }
    if (this.unwrappedComponents.size > 0) {
      const names = [...this.unwrappedComponents].sort().join(", ");
      this.warnings.push(`Component wrappers were removed (${names})`);
    }
    if (this.unmappedClasses.size > 0) {
      const names = [...this.unmappedClasses].sort().slice(0, 8).join(", ");
      this.warnings.push(`Unmapped classes kept as-is (${names})`);
    }
    return this.warnings;
  }

  private error(message: string): never {
    throw new CanvasJsxImportError(`${message} at offset ${this.pos}`);
  }

  private startsWith(text: string): boolean {
    return this.source.startsWith(text, this.pos);
  }

  private skipWhitespace(): void {
    while (this.pos < this.source.length && /\s/.test(this.source[this.pos])) {
      this.pos += 1;
    }
  }

  private readBraces(): string {
    if (this.source[this.pos] !== "{") this.error("Expected `{`");
    const start = this.pos;
    let depth = 0;
    let index = this.pos;
    while (index < this.source.length) {
      const char = this.source[index];
      if (char === '"' || char === "'" || char === "`") {
        index = skipQuotedInString(this.source, index);
        continue;
      }
      if (char === "/" && this.source[index + 1] === "/") {
        const newline = this.source.indexOf("\n", index);
        index = newline < 0 ? this.source.length : newline + 1;
        continue;
      }
      if (char === "/" && this.source[index + 1] === "*") {
        const end = this.source.indexOf("*/", index + 2);
        index = end < 0 ? this.source.length : end + 2;
        continue;
      }
      if (char === "{") depth += 1;
      else if (char === "}") {
        depth -= 1;
        if (depth === 0) {
          const content = this.source.slice(start + 1, index);
          this.pos = index + 1;
          return content;
        }
      }
      index += 1;
    }
    return this.error("Unclosed JSX expression");
  }

  private parseChildren(stopTag: string | null, parentSvg: boolean): JsxNode[] {
    const children: JsxNode[] = [];
    while (this.pos < this.source.length) {
      if (stopTag !== null && this.startsWith("</")) {
        const closeStart = this.pos;
        this.pos += 2;
        this.skipWhitespace();
        let name = "";
        if (this.source[this.pos] !== ">") {
          name = this.readTagName();
        }
        this.skipWhitespace();
        if (this.source[this.pos] !== ">") {
          this.pos = closeStart;
          this.error("Malformed closing tag");
        }
        this.pos += 1;
        if (name !== stopTag) {
          this.error(
            `Expected closing tag </${stopTag}> but found </${name || ""}>`,
          );
        }
        return children;
      }
      if (stopTag === null && this.startsWith("</")) {
        return children;
      }
      const char = this.source[this.pos];
      if (char === "<") {
        const node = this.parseElement(parentSvg);
        if (node) children.push(node);
        continue;
      }
      if (char === "{") {
        const node = this.parseExpressionNode();
        if (node) children.push(node);
        continue;
      }
      if (stopTag === null && (char === ")" || char === ";" || char === "}")) {
        return children;
      }
      const start = this.pos;
      while (
        this.pos < this.source.length &&
        this.source[this.pos] !== "<" &&
        this.source[this.pos] !== "{"
      ) {
        if (
          stopTag === null &&
          (this.source[this.pos] === ")" ||
            this.source[this.pos] === ";" ||
            this.source[this.pos] === "}")
        ) {
          break;
        }
        this.pos += 1;
      }
      const raw = this.source.slice(start, this.pos);
      const text = normalizeJsxText(raw);
      if (text) children.push({ kind: "text", text });
      if (stopTag === null && this.pos < this.source.length) {
        const next = this.source[this.pos];
        if (next === ")" || next === ";" || next === "}") return children;
      }
    }
    if (stopTag !== null) {
      this.error(`Unterminated <${stopTag}> element`);
    }
    return children;
  }

  private readTagName(): string {
    const match = /^[A-Za-z_][A-Za-z0-9_.:-]*/.exec(
      this.source.slice(this.pos),
    );
    if (!match) this.error("Expected a tag name");
    this.pos += match[0].length;
    return match[0];
  }

  private parseElement(parentSvg: boolean): JsxNode | null {
    this.pos += 1; // `<`
    if (this.source[this.pos] === ">") {
      this.pos += 1;
      const children = this.parseChildren("", parentSvg);
      return { kind: "fragment", children };
    }
    if (this.startsWith("!--")) {
      const end = this.source.indexOf("-->", this.pos + 3);
      if (end < 0) this.error("Unclosed HTML comment");
      this.pos = end + 3;
      return null;
    }
    const rawTag = this.readTagName();
    const component = /^[A-Z]/.test(rawTag) || rawTag.includes(".");
    const svg = parentSvg || rawTag === "svg";
    const tag = svg ? rawTag : rawTag.toLowerCase();
    const attrs: ParsedAttr[] = [];
    let selfClosing = false;
    while (this.pos < this.source.length) {
      this.skipWhitespace();
      if (this.startsWith("/>")) {
        this.pos += 2;
        selfClosing = true;
        break;
      }
      if (this.source[this.pos] === ">") {
        this.pos += 1;
        break;
      }
      if (this.source[this.pos] === "{") {
        const spread = this.readBraces();
        if (spread.trim().startsWith("...")) this.droppedSpreads += 1;
        else this.droppedExpressions += 1;
        continue;
      }
      const nameMatch = /^[A-Za-z_:][A-Za-z0-9_:.-]*/.exec(
        this.source.slice(this.pos),
      );
      if (!nameMatch) {
        this.error(`Unexpected character "${this.source[this.pos]}" in <${rawTag}>`);
      }
      const name = nameMatch[0];
      this.pos += name.length;
      this.skipWhitespace();
      if (this.source[this.pos] !== "=") {
        attrs.push({ name, value: { kind: "bool", value: true } });
        continue;
      }
      this.pos += 1;
      this.skipWhitespace();
      const quote = this.source[this.pos];
      if (quote === '"' || quote === "'") {
        const end = this.source.indexOf(quote, this.pos + 1);
        if (end < 0) this.error(`Unclosed attribute value for ${name}`);
        attrs.push({
          name,
          value: {
            kind: "string",
            value: this.source.slice(this.pos + 1, end),
          },
        });
        this.pos = end + 1;
      } else if (quote === "{") {
        const raw = this.readBraces();
        attrs.push({ name, value: { kind: "expr", raw } });
      } else {
        this.error(`Expected a value for attribute ${name}`);
      }
    }
    if (this.pos >= this.source.length && !selfClosing && this.source[this.pos - 1] !== ">") {
      this.error(`Unterminated <${rawTag}> element`);
    }

    let children: JsxNode[] = [];
    if (!selfClosing && !(!svg && VOID_ELEMENTS.has(tag))) {
      children = this.parseChildren(tag, svg);
    }

    if (component) {
      this.unwrappedComponents.add(rawTag);
      if (children.length === 0) return null;
      return { kind: "fragment", children };
    }
    return { kind: "element", tag, attrs, children, svg };
  }

  private parseExpressionNode(): JsxNode | null {
    const raw = this.readBraces();
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith("/*") || trimmed.startsWith("//")) return null;
    const parsed = parseStaticValue(trimmed);
    if (parsed.ok) {
      if (typeof parsed.value === "boolean") return null;
      return { kind: "text", text: String(parsed.value) };
    }
    if (trimmed === "null" || trimmed === "undefined") return null;
    this.droppedExpressions += 1;
    return null;
  }

  // ----- serialization -----

  serialize(nodes: JsxNode[]): string {
    return nodes.map((node) => this.serializeNode(node)).join("");
  }

  private serializeNode(node: JsxNode): string {
    if (node.kind === "text") return escapeText(node.text);
    if (node.kind === "fragment") return this.serialize(node.children);
    const attributes = this.elementAttributes(node);
    const open = attributes ? `<${node.tag} ${attributes}>` : `<${node.tag}>`;
    if (!node.svg && VOID_ELEMENTS.has(node.tag)) return open;
    if (node.children.length === 0) {
      if (node.svg) return attributes ? `<${node.tag} ${attributes} />` : `<${node.tag} />`;
      return `${open}</${node.tag}>`;
    }
    return `${open}${this.serialize(node.children)}</${node.tag}>`;
  }

  private elementAttributes(node: ElementNode): string {
    const classes: string[] = [];
    const styleDeclarations: Array<[string, string]> = [];
    const rendered: Array<[string, string | true]> = [];
    let hasStyle = false;

    for (const attr of node.attrs) {
      if (attr.name === "className" || attr.name === "class") {
        const parsed = this.staticAttrString(attr.value);
        if (parsed !== null) classes.push(...parsed.split(/\s+/).filter(Boolean));
        else this.droppedExpressions += 1;
        continue;
      }
      if (attr.name === "style") {
        hasStyle = true;
        if (attr.value.kind === "string") {
          for (const part of attr.value.value.split(";")) {
            const colon = part.indexOf(":");
            if (colon < 0) continue;
            const property = part.slice(0, colon).trim().toLowerCase();
            const value = part.slice(colon + 1).trim();
            if (property && value) styleDeclarations.push([property, value]);
          }
        } else if (attr.value.kind === "expr") {
          const staticString = parseStaticValue(attr.value.raw);
          if (staticString.ok && typeof staticString.value === "string") {
            for (const part of staticString.value.split(";")) {
              const colon = part.indexOf(":");
              if (colon < 0) continue;
              const property = part.slice(0, colon).trim().toLowerCase();
              const value = part.slice(colon + 1).trim();
              if (property && value) styleDeclarations.push([property, value]);
            }
          } else {
            styleDeclarations.push(
              ...parseStyleObject(attr.value.raw, this.warnings),
            );
          }
        }
        continue;
      }
      if (/^on[A-Z]/.test(attr.name)) {
        this.droppedHandlers.add(attr.name);
        continue;
      }
      const mapped = mapAttributeName(attr.name, node.svg);
      if (!mapped) continue;
      if (attr.value.kind === "bool") {
        if (!attr.value.value) continue;
        if (BOOLEAN_ATTRIBUTES.has(mapped)) rendered.push([mapped, true]);
        else rendered.push([mapped, "true"]);
        continue;
      }
      if (attr.value.kind === "string") {
        rendered.push([mapped, attr.value.value]);
        continue;
      }
      const parsed = parseStaticValue(attr.value.raw);
      if (!parsed.ok) {
        this.droppedExpressions += 1;
        continue;
      }
      if (typeof parsed.value === "boolean") {
        if (!parsed.value) continue;
        if (BOOLEAN_ATTRIBUTES.has(mapped)) rendered.push([mapped, true]);
        else rendered.push([mapped, "true"]);
        continue;
      }
      rendered.push([mapped, String(parsed.value)]);
    }

    const keptClasses: string[] = [];
    for (const token of classes) {
      const declarations = tailwindDeclarations(token);
      if (declarations) {
        styleDeclarations.push(...declarations);
      } else {
        if (!this.knownClasses.has(token)) this.unmappedClasses.add(token);
        keptClasses.push(token);
      }
    }
    if (keptClasses.length > 0) {
      rendered.push(["class", keptClasses.join(" ")]);
    }

    if (hasStyle || styleDeclarations.length > 0) {
      const styleText = styleDeclarations
        .map(([property, value]) => `${property}: ${value}`)
        .join("; ");
      if (styleText) rendered.push(["style", styleText]);
    }

    return rendered
      .map(([name, value]) =>
        value === true ? name : `${name}="${escapeAttribute(value)}"`,
      )
      .join(" ");
  }

  private staticAttrString(value: AttrValue): string | null {
    if (value.kind === "string") return value.value;
    if (value.kind === "bool") return value.value ? "" : null;
    const parsed = parseStaticValue(value.raw);
    if (!parsed.ok || typeof parsed.value === "boolean") return null;
    return String(parsed.value);
  }
}

function normalizeJsxText(raw: string): string {
  if (!raw) return "";
  if (!raw.trim()) return raw.includes("\n") ? "" : " ";
  if (!raw.includes("\n")) return raw.replace(/[ \t]+/g, " ");
  return raw
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join(" ");
}

function findJsxStarts(source: string): number[] {
  const starts: number[] = [];
  const push = (index: number) => {
    if (index >= 0 && index < source.length && !starts.includes(index)) {
      starts.push(index);
    }
  };
  if (source.startsWith("<")) starts.push(0);
  const returnPattern = /\breturn\s*\(?\s*(<)/g;
  let match: RegExpExecArray | null;
  while ((match = returnPattern.exec(source)) !== null) {
    push(match.index + match[0].length - 1);
  }
  const arrowPattern = /=>\s*\(?\s*(<)/g;
  while ((match = arrowPattern.exec(source)) !== null) {
    push(match.index + match[0].length - 1);
  }
  for (let index = 0; index < source.length; index += 1) {
    if (source[index] === "<" && /[A-Za-z>]/.test(source[index + 1] ?? "")) {
      push(index);
    }
  }
  return starts;
}

function classesReferencedInCss(css: string | undefined): Set<string> {
  const classes = new Set<string>();
  if (!css) return classes;
  const pattern = /\.(-?[_a-zA-Z]+[_a-zA-Z0-9-]*)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(css)) !== null) classes.add(match[1]);
  return classes;
}

/**
 * Converts a JSX/TSX component snippet into HTML with inline styles. Class
 * names referenced by the optional stylesheet are kept without an "unmapped"
 * warning because the sanitizing importer resolves them later.
 * Throws `CanvasJsxImportError` when no JSX element can be parsed.
 */
export function convertJsxToHtml(
  source: string,
  css?: string,
): CanvasJsxImportResult {
  if (source.length > JSX_IMPORT_MAX_BYTES) {
    throw new CanvasJsxImportError(
      `JSX exceeds ${JSX_IMPORT_MAX_BYTES} bytes (got ${source.length})`,
    );
  }
  if (!source.trim()) {
    throw new CanvasJsxImportError("Paste some JSX to import");
  }
  const starts = findJsxStarts(source);
  if (starts.length === 0) {
    throw new CanvasJsxImportError("No JSX element found in the pasted code");
  }
  let firstError: CanvasJsxImportError | null = null;
  const knownClasses = classesReferencedInCss(css);
  for (const start of starts) {
    const parser = new JsxParser(source, start, knownClasses);
    try {
      const nodes = parser.parse();
      if (nodes.length === 0) continue;
      const html = parser.serialize(nodes);
      if (!html.trim()) continue;
      return { html, warnings: parser.collectWarnings() };
    } catch (error) {
      const typed =
        error instanceof CanvasJsxImportError
          ? error
          : new CanvasJsxImportError(String(error));
      if (!firstError) firstError = typed;
    }
  }
  throw firstError ?? new CanvasJsxImportError("No JSX element found in the pasted code");
}
