// Dependency-free PDF 1.4 writers for Design Canvas export.
//
// `buildRasterPdf` embeds one JPEG page image (DCTDecode). `buildVectorPdf`
// writes a real content stream: rectangles and rounded paths with fill/stroke
// colors, base-14 PDF text runs (WinAnsi encoded), embedded JPEG image
// XObjects, clipping groups and constant alpha ExtGStates. Both builders are
// pure and binary-safe so they can be unit tested without a DOM; the browser
// side collects the page description (`canvasPdfScene.ts`).

export interface PdfRgba {
  /** Channels are 0..1. */
  r: number;
  g: number;
  b: number;
  a: number;
}

export type VectorPdfFont =
  | "helvetica"
  | "helvetica-bold"
  | "helvetica-italic"
  | "helvetica-bold-italic"
  | "times"
  | "times-bold"
  | "times-italic"
  | "times-bold-italic"
  | "courier"
  | "courier-bold"
  | "courier-italic"
  | "courier-bold-italic";

export interface VectorPdfRect {
  kind: "rect";
  x: number;
  y: number;
  width: number;
  height: number;
  /** Uniform radius or `[topLeft, topRight, bottomRight, bottomLeft]`. */
  radius?: number | [number, number, number, number];
  fill?: PdfRgba | null;
  stroke?: PdfRgba | null;
  strokeWidth?: number;
  opacity?: number;
}

export type VectorPdfPathSegment =
  | { op: "M" | "L"; x: number; y: number }
  | {
      op: "C";
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      x: number;
      y: number;
    }
  | { op: "Z" };

export interface VectorPdfPath {
  kind: "path";
  segments: VectorPdfPathSegment[];
  fill?: PdfRgba | null;
  stroke?: PdfRgba | null;
  strokeWidth?: number;
  opacity?: number;
  fillRule?: "nonzero" | "evenodd";
}

export interface VectorPdfText {
  kind: "text";
  text: string;
  /** Left edge of the run, top-left page coordinates. */
  x: number;
  /** Baseline, top-left page coordinates. */
  y: number;
  fontSize: number;
  font: VectorPdfFont;
  color: PdfRgba;
  opacity?: number;
  letterSpacing?: number;
}

export interface VectorPdfImage {
  kind: "image";
  x: number;
  y: number;
  width: number;
  height: number;
  /** JPEG bytes (DCTDecode) or deflated RGB bytes when `encoding` is `flate`. */
  data: Uint8Array;
  /** Image encoding; defaults to `jpeg` (`DCTDecode`). `flate` is lossless RGB. */
  encoding?: "jpeg" | "flate";
  opacity?: number;
  /** Fallback pixel dimensions when the JPEG header cannot be parsed. */
  pixelWidth?: number;
  pixelHeight?: number;
}

export interface VectorPdfClip {
  x: number;
  y: number;
  width: number;
  height: number;
  radius?: number | [number, number, number, number];
}

export interface VectorPdfGroup {
  kind: "group";
  clip?: VectorPdfClip | null;
  items: VectorPdfItem[];
}

export type VectorPdfItem =
  | VectorPdfRect
  | VectorPdfPath
  | VectorPdfText
  | VectorPdfImage
  | VectorPdfGroup;

export interface VectorPdfPage {
  /** Logical page size in CSS pixels / points before `scale`. */
  width: number;
  height: number;
  /** Output scale applied to the page MediaBox (defaults to 1). */
  scale?: number;
  background?: PdfRgba | null;
  /** Clips content to the page box (defaults to true). */
  clip?: boolean;
  items: VectorPdfItem[];
}

const FONT_RESOURCES: Record<
  VectorPdfFont,
  { resource: string; baseFont: string }
> = {
  helvetica: { resource: "F1", baseFont: "Helvetica" },
  "helvetica-bold": { resource: "F2", baseFont: "Helvetica-Bold" },
  "helvetica-italic": { resource: "F3", baseFont: "Helvetica-Oblique" },
  "helvetica-bold-italic": { resource: "F4", baseFont: "Helvetica-BoldOblique" },
  times: { resource: "F5", baseFont: "Times-Roman" },
  "times-bold": { resource: "F6", baseFont: "Times-Bold" },
  "times-italic": { resource: "F7", baseFont: "Times-Italic" },
  "times-bold-italic": { resource: "F8", baseFont: "Times-BoldItalic" },
  courier: { resource: "F9", baseFont: "Courier" },
  "courier-bold": { resource: "F10", baseFont: "Courier-Bold" },
  "courier-italic": { resource: "F11", baseFont: "Courier-Oblique" },
  "courier-bold-italic": { resource: "F12", baseFont: "Courier-BoldOblique" },
};

const FONT_ORDER: readonly VectorPdfFont[] = [
  "helvetica",
  "helvetica-bold",
  "helvetica-italic",
  "helvetica-bold-italic",
  "times",
  "times-bold",
  "times-italic",
  "times-bold-italic",
  "courier",
  "courier-bold",
  "courier-italic",
  "courier-bold-italic",
];

const KAPPA = 0.5522847498;

const WIN_ANSI_SPECIAL: Record<string, number> = {
  "€": 0x80,
  "‚": 0x82,
  "ƒ": 0x83,
  "„": 0x84,
  "…": 0x85,
  "†": 0x86,
  "‡": 0x87,
  "ˆ": 0x88,
  "‰": 0x89,
  "Š": 0x8a,
  "‹": 0x8b,
  "Œ": 0x8c,
  "Ž": 0x8e,
  "‘": 0x91,
  "’": 0x92,
  "“": 0x93,
  "”": 0x94,
  "•": 0x95,
  "–": 0x96,
  "—": 0x97,
  "˜": 0x98,
  "™": 0x99,
  "š": 0x9a,
  "›": 0x9b,
  "œ": 0x9c,
  "ž": 0x9e,
  "Ÿ": 0x9f,
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const rounded = Math.round(value * 1000) / 1000;
  if (rounded === 0) return "0";
  return String(rounded);
}

function encodePdfText(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) total += part.length;
  const output = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

/** Parses `#hex`, `rgb()/rgba()`, `color(srgb ...)` and `transparent`. */
export function parseCssColor(
  input: string | null | undefined,
): PdfRgba | null {
  if (!input) return null;
  const value = input.trim().toLowerCase();
  if (!value) return null;
  if (value === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  if (value.startsWith("#")) {
    const hex = value.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const channels = hex.split("").map((char) => parseInt(char + char, 16));
      if (channels.some((channel) => Number.isNaN(channel))) return null;
      return {
        r: channels[0] / 255,
        g: channels[1] / 255,
        b: channels[2] / 255,
        a: channels.length === 4 ? channels[3] / 255 : 1,
      };
    }
    if (hex.length === 6 || hex.length === 8) {
      const channels: number[] = [];
      for (let index = 0; index < hex.length; index += 2) {
        const channel = parseInt(hex.slice(index, index + 2), 16);
        if (Number.isNaN(channel)) return null;
        channels.push(channel);
      }
      return {
        r: channels[0] / 255,
        g: channels[1] / 255,
        b: channels[2] / 255,
        a: channels.length === 4 ? channels[3] / 255 : 1,
      };
    }
    return null;
  }
  const rgbMatch = /^rgba?\((.*)\)$/.exec(value);
  if (rgbMatch) {
    const body = rgbMatch[1];
    const slash = body.split("/");
    const channelsPart = slash[0];
    const parts = channelsPart
      .split(/[\s,]+/)
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.length < 3) return null;
    const channels = parts.slice(0, 3).map((part) => {
      if (part.endsWith("%")) {
        return clamp01(Number.parseFloat(part) / 100);
      }
      return clamp01(Number.parseFloat(part) / 255);
    });
    if (channels.some((channel) => Number.isNaN(channel))) return null;
    let alpha = 1;
    const alphaPart = slash.length > 1 ? slash[1].trim() : parts[3];
    if (alphaPart !== undefined) {
      const parsed = alphaPart.endsWith("%")
        ? Number.parseFloat(alphaPart) / 100
        : Number.parseFloat(alphaPart);
      if (!Number.isNaN(parsed)) alpha = clamp01(parsed);
    }
    return { r: channels[0], g: channels[1], b: channels[2], a: alpha };
  }
  const srgbMatch = /^color\(\s*srgb\s+(.*)\)$/.exec(value);
  if (srgbMatch) {
    const body = srgbMatch[1];
    const slash = body.split("/");
    const parts = slash[0]
      .split(/\s+/)
      .map((part) => Number.parseFloat(part))
      .filter((part) => !Number.isNaN(part));
    if (parts.length < 3) return null;
    let alpha = 1;
    if (slash.length > 1) {
      const alphaRaw = slash[1].trim();
      const parsed = alphaRaw.endsWith("%")
        ? Number.parseFloat(alphaRaw) / 100
        : Number.parseFloat(alphaRaw);
      if (!Number.isNaN(parsed)) alpha = clamp01(parsed);
    }
    return {
      r: clamp01(parts[0]),
      g: clamp01(parts[1]),
      b: clamp01(parts[2]),
      a: alpha,
    };
  }
  return null;
}

/** Parses a CSS length in px; returns null for `auto`, percentages, etc. */
export function parseCssPx(input: string | null | undefined): number | null {
  if (!input) return null;
  const trimmed = input.trim().toLowerCase();
  if (!trimmed.endsWith("px")) return null;
  const value = Number.parseFloat(trimmed);
  return Number.isFinite(value) ? value : null;
}

/**
 * Reads the pixel dimensions from a JPEG's SOF marker. Returns null when the
 * bytes are not a JPEG or no frame header is found.
 */
export function jpegDimensions(
  bytes: Uint8Array,
): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = bytes[offset + 1];
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (
      marker === 0xd8 ||
      marker === 0x01 ||
      (marker >= 0xd0 && marker <= 0xd7)
    ) {
      offset += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) break;
    if (offset + 4 > bytes.length) break;
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (length < 2) break;
    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc
    ) {
      if (offset + 9 > bytes.length) return null;
      const height = (bytes[offset + 5] << 8) | bytes[offset + 6];
      const width = (bytes[offset + 7] << 8) | bytes[offset + 8];
      if (width > 0 && height > 0) return { width, height };
      return null;
    }
    offset += 2 + length;
  }
  return null;
}

/**
 * Encodes text as a PDF literal string in WinAnsi encoding. Parentheses and
 * backslashes are escaped, bytes outside printable ASCII use octal escapes and
 * characters WinAnsi cannot represent become `?`.
 */
export function encodePdfWinAnsi(text: string): string {
  let output = "";
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    let byte: number | null = null;
    if (code === 0x09 || code === 0x0a || code === 0x0d) byte = 0x20;
    else if (code >= 0x20 && code <= 0x7e) byte = code;
    else if (code >= 0xa0 && code <= 0xff) byte = code;
    else if (character in WIN_ANSI_SPECIAL) byte = WIN_ANSI_SPECIAL[character];
    if (byte === null) {
      output += "?";
      continue;
    }
    if (byte === 0x28 || byte === 0x29 || byte === 0x5c) {
      output += `\\${String.fromCharCode(byte)}`;
    } else if (byte < 0x20 || byte > 0x7e) {
      output += `\\${byte.toString(8).padStart(3, "0")}`;
    } else {
      output += String.fromCharCode(byte);
    }
  }
  return output;
}

/**
 * Builds a minimal single-page PDF 1.4 document embedding `jpegBytes` as a
 * `DCTDecode` image XObject. The page MediaBox is `width` × `height` points
 * (1 px = 1 pt), and the image fills the page. Pure and binary-safe so it can
 * be unit tested without a DOM.
 */
export function buildRasterPdf(
  jpegBytes: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  if (jpegBytes.length === 0) throw new Error("PDF image data is empty");
  const pageWidth = Math.max(1, Math.round(width));
  const pageHeight = Math.max(1, Math.round(height));
  const content = `q ${pageWidth} 0 0 ${pageHeight} 0 0 cm /Im0 Do Q\n`;
  const contentBytes = encodePdfText(content);
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (part: Uint8Array | string) => {
    const bytes = typeof part === "string" ? encodePdfText(part) : part;
    parts.push(bytes);
    length += bytes.length;
  };
  const startObject = (id: number) => {
    offsets[id] = length;
    push(`${id} 0 obj\n`);
  };

  // Binary comment marker tells readers the file carries binary data.
  push("%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n");

  startObject(1);
  push("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

  startObject(2);
  push("<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");

  startObject(3);
  push(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] ` +
      "/Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>\nendobj\n",
  );

  startObject(4);
  push(`<< /Length ${contentBytes.length} >>\nstream\n`);
  push(contentBytes);
  push("endstream\nendobj\n");

  startObject(5);
  push(
    `<< /Type /XObject /Subtype /Image /Width ${pageWidth} /Height ${pageHeight} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode ` +
      `/Length ${jpegBytes.length} >>\nstream\n`,
  );
  push(jpegBytes);
  push("\nendstream\nendobj\n");

  const xrefOffset = length;
  push(`xref\n0 6\n0000000000 65535 f \n`);
  for (let id = 1; id <= 5; id += 1) {
    push(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  }
  push(
    `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  );
  return concatBytes(parts);
}

interface RoundedRectRadii {
  tl: number;
  tr: number;
  br: number;
  bl: number;
}

function normalizeRadii(
  radius: VectorPdfRect["radius"],
  width: number,
  height: number,
): RoundedRectRadii {
  const limit = Math.max(0, Math.min(width, height) / 2);
  const clamp = (value: number) =>
    Number.isFinite(value) ? Math.min(limit, Math.max(0, value)) : 0;
  if (radius === undefined) return { tl: 0, tr: 0, br: 0, bl: 0 };
  if (typeof radius === "number") {
    const value = clamp(radius);
    return { tl: value, tr: value, br: value, bl: value };
  }
  return {
    tl: clamp(radius[0]),
    tr: clamp(radius[1]),
    br: clamp(radius[2]),
    bl: clamp(radius[3]),
  };
}

function roundedRectPath(
  x: number,
  y: number,
  width: number,
  height: number,
  radii: RoundedRectRadii,
): string {
  if (width <= 0 || height <= 0) return "";
  const { tl, tr, br, bl } = radii;
  if (tl === 0 && tr === 0 && br === 0 && bl === 0) {
    return `${formatNumber(x)} ${formatNumber(y)} ${formatNumber(width)} ${formatNumber(height)} re`;
  }
  const ops: string[] = [];
  const point = (px: number, py: number) =>
    `${formatNumber(px)} ${formatNumber(py)}`;
  const top = y + height;
  const right = x + width;
  ops.push(`${point(x + tl, top)} m`);
  ops.push(`${point(right - tr, top)} l`);
  if (tr > 0) {
    ops.push(
      `${point(right - tr + KAPPA * tr, top)} ${point(right, top - tr + KAPPA * tr)} ${point(right, top - tr)} c`,
    );
  }
  ops.push(`${point(right, y + br)} l`);
  if (br > 0) {
    ops.push(
      `${point(right, y + br - KAPPA * br)} ${point(right - br + KAPPA * br, y)} ${point(right - br, y)} c`,
    );
  }
  ops.push(`${point(x + bl, y)} l`);
  if (bl > 0) {
    ops.push(
      `${point(x + bl - KAPPA * bl, y)} ${point(x, y + bl - KAPPA * bl)} ${point(x, y + bl)} c`,
    );
  }
  ops.push(`${point(x, top - tl)} l`);
  if (tl > 0) {
    ops.push(
      `${point(x, top - tl + KAPPA * tl)} ${point(x + tl - KAPPA * tl, top)} ${point(x + tl, top)} c`,
    );
  }
  ops.push("h");
  return ops.join(" ");
}

function colorFillOp(color: PdfRgba): string {
  return `${formatNumber(clamp01(color.r))} ${formatNumber(clamp01(color.g))} ${formatNumber(clamp01(color.b))} rg`;
}

function colorStrokeOp(color: PdfRgba): string {
  return `${formatNumber(clamp01(color.r))} ${formatNumber(clamp01(color.g))} ${formatNumber(clamp01(color.b))} RG`;
}

function pathSegmentsToOps(
  segments: readonly VectorPdfPathSegment[],
  pageHeight: number,
): string {
  const ops: string[] = [];
  const fy = (value: number) => pageHeight - value;
  for (const segment of segments) {
    if (segment.op === "M") {
      ops.push(
        `${formatNumber(segment.x)} ${formatNumber(fy(segment.y))} m`,
      );
    } else if (segment.op === "L") {
      ops.push(
        `${formatNumber(segment.x)} ${formatNumber(fy(segment.y))} l`,
      );
    } else if (segment.op === "C") {
      ops.push(
        `${formatNumber(segment.x1)} ${formatNumber(fy(segment.y1))} ` +
          `${formatNumber(segment.x2)} ${formatNumber(fy(segment.y2))} ` +
          `${formatNumber(segment.x)} ${formatNumber(fy(segment.y))} c`,
      );
    } else {
      ops.push("h");
    }
  }
  return ops.join(" ");
}

interface BuiltVectorPage {
  width: number;
  height: number;
  mediaWidth: number;
  mediaHeight: number;
  contentBytes: Uint8Array;
  fontEntries: string[];
  images: VectorPdfImage[];
  alphaKeys: string[];
}

function buildVectorPageLayout(page: VectorPdfPage): BuiltVectorPage {
  const width = Number.isFinite(page.width) ? Math.max(1, page.width) : 1;
  const height = Number.isFinite(page.height) ? Math.max(1, page.height) : 1;
  const scaleRaw = page.scale ?? 1;
  const scale = Number.isFinite(scaleRaw) && scaleRaw > 0 ? scaleRaw : 1;
  const mediaWidth = width * scale;
  const mediaHeight = height * scale;

  const usedFonts = new Set<VectorPdfFont>();
  const images: VectorPdfImage[] = [];
  const alphas = new Set<string>();

  const collectAlpha = (alpha: number) => {
    const clamped = clamp01(alpha);
    if (clamped >= 0.999 || clamped <= 0.001) return;
    alphas.add(clamped.toFixed(3));
  };

  const collectItems = (items: readonly VectorPdfItem[]) => {
    for (const item of items) {
      if (item.kind === "text") {
        usedFonts.add(item.font);
        collectAlpha((item.opacity ?? 1) * item.color.a);
      } else if (item.kind === "image") {
        if (
          item.data.length > 0 &&
          item.width > 0 &&
          item.height > 0 &&
          clamp01(item.opacity ?? 1) > 0.001
        ) {
          images.push(item);
          collectAlpha(item.opacity ?? 1);
        }
      } else if (item.kind === "group") {
        collectItems(item.items);
      } else if (item.kind === "path") {
        if (item.fill) collectAlpha((item.opacity ?? 1) * item.fill.a);
        if (item.stroke) collectAlpha((item.opacity ?? 1) * item.stroke.a);
      } else {
        if (item.fill) collectAlpha((item.opacity ?? 1) * item.fill.a);
        if (item.stroke) collectAlpha((item.opacity ?? 1) * item.stroke.a);
      }
    }
  };
  collectItems(page.items);
  if (page.background) collectAlpha(page.background.a);

  const alphaKeys = Array.from(alphas).sort(
    (left, right) => Number(left) - Number(right),
  );
  const alphaResource = new Map<string, string>();
  alphaKeys.forEach((key, index) => {
    alphaResource.set(key, `GS${index + 1}`);
  });
  const gsFor = (alpha: number): string | null => {
    const clamped = clamp01(alpha);
    if (clamped >= 0.999 || clamped <= 0.001) return null;
    const key = clamped.toFixed(3);
    return alphaResource.get(key) ?? null;
  };

  const lines: string[] = [];
  lines.push("q");
  if (scale !== 1) {
    lines.push(
      `${formatNumber(scale)} 0 0 ${formatNumber(scale)} 0 0 cm`,
    );
  }
  if (page.clip !== false) {
    lines.push(
      `0 0 ${formatNumber(width)} ${formatNumber(height)} re W n`,
    );
  }

  const paintBackground = (color: PdfRgba) => {
    const alpha = color.a;
    if (alpha <= 0.001) return;
    const gs = gsFor(alpha);
    lines.push("q");
    if (gs) lines.push(`/${gs} gs`);
    lines.push(
      `${colorFillOp(color)} 0 0 ${formatNumber(width)} ${formatNumber(height)} re f`,
    );
    lines.push("Q");
  };
  if (page.background) paintBackground(page.background);

  let imageCounter = 0;

  const emitRect = (item: VectorPdfRect) => {
    if (item.width <= 0 || item.height <= 0) return;
    const x = item.x;
    const y = height - item.y - item.height;
    const radii = normalizeRadii(item.radius, item.width, item.height);
    const path = roundedRectPath(x, y, item.width, item.height, radii);
    if (!path) return;
    if (item.fill && item.fill.a > 0.001) {
      const alpha = (item.opacity ?? 1) * item.fill.a;
      if (alpha > 0.001) {
        const gs = gsFor(alpha);
        lines.push("q");
        if (gs) lines.push(`/${gs} gs`);
        lines.push(`${colorFillOp(item.fill)} ${path} f`);
        lines.push("Q");
      }
    }
    if (item.stroke && item.stroke.a > 0.001 && (item.strokeWidth ?? 0) > 0) {
      const alpha = (item.opacity ?? 1) * item.stroke.a;
      if (alpha > 0.001) {
        const gs = gsFor(alpha);
        lines.push("q");
        if (gs) lines.push(`/${gs} gs`);
        lines.push(
          `${colorStrokeOp(item.stroke)} ${formatNumber(item.strokeWidth ?? 1)} w ${path} S`,
        );
        lines.push("Q");
      }
    }
  };

  const emitPath = (item: VectorPdfPath) => {
    const ops = pathSegmentsToOps(item.segments, height);
    if (!ops) return;
    if (item.fill && item.fill.a > 0.001) {
      const alpha = (item.opacity ?? 1) * item.fill.a;
      if (alpha > 0.001) {
        const gs = gsFor(alpha);
        lines.push("q");
        if (gs) lines.push(`/${gs} gs`);
        const fillOp = item.fillRule === "evenodd" ? "f*" : "f";
        lines.push(`${colorFillOp(item.fill)} ${ops} ${fillOp}`);
        lines.push("Q");
      }
    }
    if (item.stroke && item.stroke.a > 0.001 && (item.strokeWidth ?? 0) > 0) {
      const alpha = (item.opacity ?? 1) * item.stroke.a;
      if (alpha > 0.001) {
        const gs = gsFor(alpha);
        lines.push("q");
        if (gs) lines.push(`/${gs} gs`);
        lines.push(
          `${colorStrokeOp(item.stroke)} ${formatNumber(item.strokeWidth ?? 1)} w ${ops} S`,
        );
        lines.push("Q");
      }
    }
  };

  const emitText = (item: VectorPdfText) => {
    if (!item.text) return;
    const alpha = (item.opacity ?? 1) * item.color.a;
    if (alpha <= 0.001) return;
    const resource = FONT_RESOURCES[item.font].resource;
    const size = Math.max(0.1, item.fontSize);
    const gs = gsFor(alpha);
    const encoded = encodePdfWinAnsi(item.text);
    lines.push("q");
    if (gs) lines.push(`/${gs} gs`);
    lines.push("BT");
    lines.push(`/${resource} ${formatNumber(size)} Tf`);
    if (item.letterSpacing && Math.abs(item.letterSpacing) > 0.001) {
      lines.push(`${formatNumber(item.letterSpacing)} Tc`);
    }
    lines.push(`${colorFillOp(item.color)}`);
    lines.push(
      `1 0 0 1 ${formatNumber(item.x)} ${formatNumber(height - item.y)} Tm`,
    );
    lines.push(`(${encoded}) Tj`);
    lines.push("ET");
    lines.push("Q");
  };

  const emitImage = (item: VectorPdfImage) => {
    if (item.width <= 0 || item.height <= 0 || item.data.length === 0) return;
    imageCounter += 1;
    const resource = `Im${imageCounter}`;
    const alpha = item.opacity ?? 1;
    if (alpha <= 0.001) return;
    const gs = gsFor(alpha);
    lines.push("q");
    if (gs) lines.push(`/${gs} gs`);
    lines.push(
      `${formatNumber(item.width)} 0 0 ${formatNumber(item.height)} ` +
        `${formatNumber(item.x)} ${formatNumber(height - item.y - item.height)} cm /${resource} Do`,
    );
    lines.push("Q");
  };

  const emitItems = (items: readonly VectorPdfItem[]) => {
    for (const item of items) {
      if (item.kind === "rect") emitRect(item);
      else if (item.kind === "path") emitPath(item);
      else if (item.kind === "text") emitText(item);
      else if (item.kind === "image") emitImage(item);
      else if (item.kind === "group") {
        const clip = item.clip;
        if (clip && clip.width > 0 && clip.height > 0) {
          const radii = normalizeRadii(clip.radius, clip.width, clip.height);
          const path = roundedRectPath(
            clip.x,
            height - clip.y - clip.height,
            clip.width,
            clip.height,
            radii,
          );
          lines.push("q");
          lines.push(`${path} W n`);
          emitItems(item.items);
          lines.push("Q");
        } else {
          lines.push("q");
          emitItems(item.items);
          lines.push("Q");
        }
      }
    }
  };

  emitItems(page.items);
  lines.push("Q");
  const contentBytes = encodePdfText(`${lines.join("\n")}\n`);

  // Resource dictionaries are inline; only fonts actually used are declared.
  const fontEntries: string[] = [];
  for (const font of FONT_ORDER) {
    if (!usedFonts.has(font)) continue;
    const { resource, baseFont } = FONT_RESOURCES[font];
    fontEntries.push(
      `/${resource} << /Type /Font /Subtype /Type1 /BaseFont /${baseFont} /Encoding /WinAnsiEncoding >>`,
    );
  }
  return {
    width,
    height,
    mediaWidth,
    mediaHeight,
    contentBytes,
    fontEntries,
    images,
    alphaKeys,
  };
}

function vectorPageResources(
  built: BuiltVectorPage,
  imageIds: readonly number[],
): string {
  const resourceParts: string[] = [];
  if (built.fontEntries.length > 0) {
    resourceParts.push(`/Font << ${built.fontEntries.join(" ")} >>`);
  }
  if (built.images.length > 0) {
    const xobjects = built.images
      .map((_, index) => `/Im${index + 1} ${imageIds[index]} 0 R`)
      .join(" ");
    resourceParts.push(`/XObject << ${xobjects} >>`);
  }
  if (built.alphaKeys.length > 0) {
    const states = built.alphaKeys
      .map(
        (key, index) =>
          `/GS${index + 1} << /Type /ExtGState /ca ${key} /CA ${key} >>`,
      )
      .join(" ");
    resourceParts.push(`/ExtGState << ${states} >>`);
  }
  return resourceParts.length > 0 ? `<< ${resourceParts.join(" ")} >>` : "<< >>";
}

/**
 * Builds a vector PDF 1.4 document with one page per `VectorPdfPage`.
 * Text uses the standard base-14 fonts (WinAnsi), shapes become PDF path
 * operators, and images are embedded as `DCTDecode` (JPEG) or `FlateDecode`
 * (lossless RGB) XObjects.
 */
export function buildVectorPdfPages(pages: readonly VectorPdfPage[]): Uint8Array {
  if (pages.length === 0) throw new Error("PDF needs at least one page");
  const built = pages.map((page) => buildVectorPageLayout(page));

  // Object 1 is the catalog and 2 the page tree; pages, contents and images
  // follow in order so a single page keeps the 3/4/5… numbering.
  interface PageIds {
    pageId: number;
    contentId: number;
    imageIds: number[];
  }
  let nextId = 3;
  const pageIds: PageIds[] = built.map((page) => {
    const pageId = nextId++;
    const contentId = nextId++;
    const imageIds = page.images.map(() => nextId++);
    return { pageId, contentId, imageIds };
  });
  const maxId = nextId - 1;
  const kids = pageIds.map((ids) => `${ids.pageId} 0 R`).join(" ");

  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (part: Uint8Array | string) => {
    const bytes = typeof part === "string" ? encodePdfText(part) : part;
    parts.push(bytes);
    length += bytes.length;
  };
  const startObject = (id: number) => {
    offsets[id] = length;
    push(`${id} 0 obj\n`);
  };

  push("%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n");

  startObject(1);
  push("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

  startObject(2);
  push(
    `<< /Type /Pages /Kids [${kids}] /Count ${built.length} >>\nendobj\n`,
  );

  built.forEach((page, pageIndex) => {
    const ids = pageIds[pageIndex]!;
    const resources = vectorPageResources(page, ids.imageIds);
    startObject(ids.pageId);
    push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${formatNumber(page.mediaWidth)} ${formatNumber(page.mediaHeight)}] ` +
        `/Resources ${resources} /Contents ${ids.contentId} 0 R >>\nendobj\n`,
    );

    startObject(ids.contentId);
    push(`<< /Length ${page.contentBytes.length} >>\nstream\n`);
    push(page.contentBytes);
    push("endstream\nendobj\n");

    page.images.forEach((image, imageIndex) => {
      const id = ids.imageIds[imageIndex]!;
      startObject(id);
      if (image.encoding === "flate") {
        const pixelWidth =
          image.pixelWidth ?? Math.max(1, Math.round(image.width));
        const pixelHeight =
          image.pixelHeight ?? Math.max(1, Math.round(image.height));
        push(
          `<< /Type /XObject /Subtype /Image /Width ${pixelWidth} /Height ${pixelHeight} ` +
            `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode ` +
            `/Length ${image.data.length} >>\nstream\n`,
        );
      } else {
        const dims = jpegDimensions(image.data);
        const pixelWidth =
          dims?.width ?? Math.max(1, Math.round(image.pixelWidth ?? image.width));
        const pixelHeight =
          dims?.height ??
          Math.max(1, Math.round(image.pixelHeight ?? image.height));
        push(
          `<< /Type /XObject /Subtype /Image /Width ${pixelWidth} /Height ${pixelHeight} ` +
            `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode ` +
            `/Length ${image.data.length} >>\nstream\n`,
        );
      }
      push(image.data);
      push("\nendstream\nendobj\n");
    });
  });

  const xrefOffset = length;
  push(`xref\n0 ${maxId + 1}\n0000000000 65535 f \n`);
  for (let id = 1; id <= maxId; id += 1) {
    push(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  }
  push(
    `trailer\n<< /Size ${maxId + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  );
  return concatBytes(parts);
}

/** Builds a single-page vector PDF 1.4 document from a page description. */
export function buildVectorPdf(page: VectorPdfPage): Uint8Array {
  return buildVectorPdfPages([page]);
}
