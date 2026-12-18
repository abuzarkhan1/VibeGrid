// Vector PDF scene collection for Design Canvas frames.
//
// Mounts the frame off-screen, measures each layer's layout box and computed
// style, and turns supported content into vector PDF items: rounded rectangle
// backgrounds/borders, text runs (base-14 PDF fonts, WinAnsi), inline SVG
// primitives/paths, and embedded JPEG images. Layers with effects the writer
// does not model (gradients, shadows, filters, transforms, form controls,
// complex SVG) are rasterized as a clipped image fallback so the output still
// matches the editor. `serializeCanvasFramePdf` wraps the scene in a PDF and
// keeps the older full-page raster PDF as an explicit `mode: "raster"` path.

import type { DesignFrame, DesignLayer } from "../model/types";
import {
  EXPORT_TIMEOUT_MS,
  canvasFrameToCanvas,
  inlineFrameAssets,
  mountFrameOffscreen,
  waitForFrameReady,
  type CanvasCropRect,
  type CanvasSvgExportOptions,
} from "./canvasExport";
import {
  buildRasterPdf,
  buildVectorPdf,
  buildVectorPdfPages,
  parseCssColor,
  parseCssPx,
  type PdfRgba,
  type VectorPdfFont,
  type VectorPdfImage,
  type VectorPdfItem,
  type VectorPdfPage,
  type VectorPdfPathSegment,
} from "./canvasPdfVector";

export interface CanvasPdfExportOptions extends CanvasSvgExportOptions {
  /** Output scale relative to the frame/crop size (defaults to 1). */
  scale?: number;
  /**
   * JPEG quality for raster fallbacks / raster mode (0..1). `null` encodes
   * fallback images losslessly (deflated RGB), used by High-quality PDF rows.
   */
  quality?: number | null;
  /**
   * `vector` (default) emits vector paths/text with raster fallbacks for
   * unsupported effects; `raster` embeds one JPEG page image.
   */
  mode?: "vector" | "raster";
}

export interface CanvasPdfResult {
  pdf: Uint8Array;
  width: number;
  height: number;
  mode: "vector" | "raster";
  /** Number of vector text runs emitted (vector mode). */
  textRuns?: number;
  /** Number of layers rasterized because of unsupported effects. */
  rasterFallbacks?: number;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface SceneStats {
  textRuns: number;
  rasterFallbacks: number;
}

class SvgFallbackSignal extends Error {}

const SVG_NS = "http://www.w3.org/2000/svg";
const FORM_TAGS = new Set(["button", "input", "select", "textarea", "option"]);
const SVG_SKIP_TAGS = new Set(["title", "desc", "metadata"]);
const SVG_PRIMITIVE_TAGS = new Set([
  "g",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "path",
]);

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function withTimeout<T>(
  task: Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(message));
    }, ms);
    task.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function resolveCrop(
  frame: Pick<DesignFrame, "width" | "height">,
  crop: CanvasCropRect | null | undefined,
): CanvasCropRect {
  const frameWidth = Math.max(1, frame.width);
  const frameHeight = Math.max(1, frame.height);
  if (!crop) {
    return { x: 0, y: 0, width: frameWidth, height: frameHeight };
  }
  const x = clamp(Math.round(crop.x), 0, frameWidth - 1);
  const y = clamp(Math.round(crop.y), 0, frameHeight - 1);
  const width = clamp(Math.round(crop.width), 1, frameWidth - x);
  const height = clamp(Math.round(crop.height), 1, frameHeight - y);
  return { x, y, width, height };
}

function cssRgb(color: PdfRgba): string {
  const channel = (value: number) =>
    Math.round(clamp(value, 0, 1) * 255);
  return `rgb(${channel(color.r)}, ${channel(color.g)}, ${channel(color.b)})`;
}

function colorsEqual(
  left: PdfRgba | null,
  right: PdfRgba | null,
): boolean {
  if (!left || !right) return left === right;
  return (
    Math.abs(left.r - right.r) < 0.002 &&
    Math.abs(left.g - right.g) < 0.002 &&
    Math.abs(left.b - right.b) < 0.002 &&
    Math.abs(left.a - right.a) < 0.002
  );
}

function mapPdfFont(computed: CSSStyleDeclaration): VectorPdfFont {
  const family = (computed.fontFamily || "").toLowerCase();
  const weightRaw = computed.fontWeight || "400";
  const weight =
    weightRaw === "bold"
      ? 700
      : weightRaw === "normal"
        ? 400
        : Number.parseInt(weightRaw, 10) || 400;
  const bold = weight >= 600;
  const italic =
    computed.fontStyle === "italic" || computed.fontStyle === "oblique";
  let base: "helvetica" | "times" | "courier" = "helvetica";
  if (/(mono|courier|consolas|menlo|monaco)/.test(family)) base = "courier";
  else if (/(times|georgia|garamond|serif)/.test(family) && !/sans-serif/.test(family)) {
    base = "times";
  }
  if (bold && italic) return `${base}-bold-italic` as VectorPdfFont;
  if (bold) return `${base}-bold` as VectorPdfFont;
  if (italic) return `${base}-italic` as VectorPdfFont;
  return base;
}

function parseRadiusValue(
  value: string | null | undefined,
  reference: number,
): number {
  if (!value) return 0;
  const trimmed = value.trim();
  if (trimmed.endsWith("%")) {
    const percent = Number.parseFloat(trimmed);
    return Number.isFinite(percent) ? (percent / 100) * reference : 0;
  }
  return parseCssPx(trimmed) ?? 0;
}

function parseRadii(
  computed: CSSStyleDeclaration,
  box: Box,
): [number, number, number, number] {
  const limit = Math.max(0, Math.min(box.width, box.height) / 2);
  const clampRadius = (value: number) =>
    Number.isFinite(value) ? clamp(value, 0, limit) : 0;
  return [
    clampRadius(
      parseRadiusValue(computed.borderTopLeftRadius, Math.min(box.width, box.height)),
    ),
    clampRadius(
      parseRadiusValue(computed.borderTopRightRadius, Math.min(box.width, box.height)),
    ),
    clampRadius(
      parseRadiusValue(computed.borderBottomRightRadius, Math.min(box.width, box.height)),
    ),
    clampRadius(
      parseRadiusValue(computed.borderBottomLeftRadius, Math.min(box.width, box.height)),
    ),
  ];
}

function hasRadius(radii: readonly number[]): boolean {
  return radii.some((radius) => radius > 0.01);
}

function applyTextTransform(
  text: string,
  transform: string | null | undefined,
): string {
  switch ((transform || "").trim().toLowerCase()) {
    case "uppercase":
      return text.toUpperCase();
    case "lowercase":
      return text.toLowerCase();
    case "capitalize":
      return text.replace(/(^|\s)(\S)/g, (_match, space: string, char: string) =>
        `${space}${char.toUpperCase()}`,
      );
    default:
      return text;
  }
}

function base64ToBytes(base64: string): Uint8Array | null {
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function deflateBytes(bytes: Uint8Array): Promise<Uint8Array | null> {
  const CompressionStreamCtor =
    typeof CompressionStream === "undefined" ? null : CompressionStream;
  if (!CompressionStreamCtor) return null;
  try {
    const stream = new Blob([bytes as BlobPart])
      .stream()
      .pipeThrough(new CompressionStreamCtor("deflate"));
    const buffer = await new Response(stream).arrayBuffer();
    return new Uint8Array(buffer);
  } catch {
    return null;
  }
}

/**
 * Lossless RGB image payload for a PDF image XObject: raw 8-bit RGB bytes
 * deflated with zlib (`FlateDecode`). Returns null when the engine cannot
 * deflate or the canvas is empty.
 */
async function losslessCanvasImage(
  canvas: HTMLCanvasElement,
): Promise<VectorPdfImage | null> {
  const width = canvas.width;
  const height = canvas.height;
  if (width <= 0 || height <= 0) return null;
  const context = canvas.getContext("2d");
  if (!context) return null;
  const rgba = context.getImageData(0, 0, width, height).data;
  const rgb = new Uint8Array(width * height * 3);
  for (let source = 0, target = 0; source < rgba.length; source += 4, target += 3) {
    rgb[target] = rgba[source];
    rgb[target + 1] = rgba[source + 1];
    rgb[target + 2] = rgba[source + 2];
  }
  const compressed = await deflateBytes(rgb);
  if (!compressed || compressed.length === 0) return null;
  return {
    kind: "image",
    x: 0,
    y: 0,
    width,
    height,
    data: compressed,
    encoding: "flate",
    pixelWidth: width,
    pixelHeight: height,
  };
}

interface DecodedImage {
  data: Uint8Array;
  width: number;
  height: number;
  encoding: "jpeg" | "flate";
}

async function imageDataUrlToPdfImage(
  dataUrl: string,
  lossless: boolean,
): Promise<DecodedImage | null> {
  if (!lossless && dataUrl.startsWith("data:image/jpeg;base64,")) {
    const bytes = base64ToBytes(dataUrl.slice("data:image/jpeg;base64,".length));
    if (bytes && bytes.length > 0) {
      return { data: bytes, width: 0, height: 0, encoding: "jpeg" };
    }
  }
  if (typeof Image === "undefined") return null;
  try {
    const image = new Image();
    image.src = dataUrl;
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("image decode failed"));
    });
    const width = Math.max(1, image.naturalWidth || 1);
    const height = Math.max(1, image.naturalHeight || 1);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    if (lossless) {
      const encoded = await losslessCanvasImage(canvas);
      if (encoded) {
        return {
          data: encoded.data,
          width,
          height,
          encoding: "flate",
        };
      }
    }
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.92),
    );
    if (!blob) return null;
    return {
      data: new Uint8Array(await blob.arrayBuffer()),
      width,
      height,
      encoding: "jpeg",
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// SVG path data
// ---------------------------------------------------------------------------

const SVG_PATH_COMMANDS = new Set([
  "M",
  "m",
  "L",
  "l",
  "H",
  "h",
  "V",
  "v",
  "C",
  "c",
  "S",
  "s",
  "Q",
  "q",
  "T",
  "t",
  "Z",
  "z",
]);

interface SvgPathToken {
  command?: string;
  value?: number;
}

function tokenizeSvgPath(d: string): SvgPathToken[] {
  const tokens: SvgPathToken[] = [];
  let index = 0;
  while (index < d.length) {
    const char = d[index];
    if (/[\s,]/.test(char)) {
      index += 1;
      continue;
    }
    if (/[A-Za-z]/.test(char)) {
      if (!SVG_PATH_COMMANDS.has(char)) {
        throw new SvgFallbackSignal(`Unsupported SVG path command ${char}`);
      }
      tokens.push({ command: char });
      index += 1;
      continue;
    }
    const match = /^[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/.exec(
      d.slice(index),
    );
    if (!match) {
      throw new SvgFallbackSignal(`Unsupported SVG path token ${char}`);
    }
    const value = Number.parseFloat(match[0]);
    if (!Number.isFinite(value)) {
      throw new SvgFallbackSignal("Invalid SVG path number");
    }
    tokens.push({ value });
    index += match[0].length;
  }
  return tokens;
}

/**
 * Parses an SVG `d` attribute into absolute move/line/cubic/close segments.
 * Quadratic curves become cubics; arcs are not supported and throw so the
 * caller rasterizes the SVG instead.
 */
export function parseSvgPathData(d: string): VectorPdfPathSegment[] {
  const tokens = tokenizeSvgPath(d);
  const segments: VectorPdfPathSegment[] = [];
  let index = 0;
  let cx = 0;
  let cy = 0;
  let startX = 0;
  let startY = 0;
  let previousCommand = "";
  let lastCubicControl: { x: number; y: number } | null = null;
  let lastQuadControl: { x: number; y: number } | null = null;
  let command = "";

  const nextNumber = (): number => {
    const token = tokens[index];
    if (!token || token.value === undefined) {
      throw new SvgFallbackSignal("Truncated SVG path data");
    }
    index += 1;
    return token.value;
  };
  const hasNumber = () => {
    const token = tokens[index];
    return Boolean(token && token.value !== undefined);
  };

  while (index < tokens.length) {
    const token = tokens[index];
    if (token.command) {
      command = token.command;
      index += 1;
    } else if (!command) {
      throw new SvgFallbackSignal("SVG path data must start with a command");
    }
    const relative = command === command.toLowerCase();
    const upper = command.toUpperCase();
    if (upper === "Z") {
      segments.push({ op: "Z" });
      cx = startX;
      cy = startY;
      previousCommand = "Z";
      lastCubicControl = null;
      lastQuadControl = null;
      command = "";
      continue;
    }
    const consumes: Record<string, number> = {
      M: 2,
      L: 2,
      H: 1,
      V: 1,
      C: 6,
      S: 4,
      Q: 4,
      T: 2,
    };
    const needed = consumes[upper];
    if (!needed || !hasNumber()) {
      throw new SvgFallbackSignal("Malformed SVG path data");
    }
    if (upper === "M") {
      let first = true;
      while (hasNumber()) {
        let x = nextNumber();
        let y = nextNumber();
        if (relative) {
          x += cx;
          y += cy;
        }
        if (first) {
          segments.push({ op: "M", x, y });
          startX = x;
          startY = y;
          first = false;
        } else {
          segments.push({ op: "L", x, y });
        }
        cx = x;
        cy = y;
        if (!hasNumber()) break;
      }
      previousCommand = "M";
      lastCubicControl = null;
      lastQuadControl = null;
      command = relative ? "l" : "L";
      continue;
    }
    if (upper === "L") {
      while (hasNumber()) {
        let x = nextNumber();
        let y = nextNumber();
        if (relative) {
          x += cx;
          y += cy;
        }
        segments.push({ op: "L", x, y });
        cx = x;
        cy = y;
      }
      previousCommand = "L";
      lastCubicControl = null;
      lastQuadControl = null;
      continue;
    }
    if (upper === "H") {
      while (hasNumber()) {
        let x = nextNumber();
        if (relative) x += cx;
        segments.push({ op: "L", x, y: cy });
        cx = x;
      }
      previousCommand = "H";
      lastCubicControl = null;
      lastQuadControl = null;
      continue;
    }
    if (upper === "V") {
      while (hasNumber()) {
        let y = nextNumber();
        if (relative) y += cy;
        segments.push({ op: "L", x: cx, y });
        cy = y;
      }
      previousCommand = "V";
      lastCubicControl = null;
      lastQuadControl = null;
      continue;
    }
    if (upper === "C") {
      while (hasNumber()) {
        let x1 = nextNumber();
        let y1 = nextNumber();
        let x2 = nextNumber();
        let y2 = nextNumber();
        let x = nextNumber();
        let y = nextNumber();
        if (relative) {
          x1 += cx;
          y1 += cy;
          x2 += cx;
          y2 += cy;
          x += cx;
          y += cy;
        }
        segments.push({ op: "C", x1, y1, x2, y2, x, y });
        lastCubicControl = { x: x2, y: y2 };
        cx = x;
        cy = y;
      }
      previousCommand = "C";
      lastQuadControl = null;
      continue;
    }
    if (upper === "S") {
      while (hasNumber()) {
        const reflect = previousCommand === "C" || previousCommand === "S";
        const x1 = reflect && lastCubicControl ? 2 * cx - lastCubicControl.x : cx;
        const y1 = reflect && lastCubicControl ? 2 * cy - lastCubicControl.y : cy;
        let x2 = nextNumber();
        let y2 = nextNumber();
        let x = nextNumber();
        let y = nextNumber();
        if (relative) {
          x2 += cx;
          y2 += cy;
          x += cx;
          y += cy;
        }
        segments.push({ op: "C", x1, y1, x2, y2, x, y });
        lastCubicControl = { x: x2, y: y2 };
        cx = x;
        cy = y;
        previousCommand = "S";
        lastQuadControl = null;
      }
      continue;
    }
    if (upper === "Q" || upper === "T") {
      while (hasNumber()) {
        let qx: number;
        let qy: number;
        let x: number;
        let y: number;
        if (upper === "Q") {
          qx = nextNumber();
          qy = nextNumber();
          x = nextNumber();
          y = nextNumber();
          if (relative) {
            qx += cx;
            qy += cy;
            x += cx;
            y += cy;
          }
        } else {
          const reflect = previousCommand === "Q" || previousCommand === "T";
          qx = reflect && lastQuadControl ? 2 * cx - lastQuadControl.x : cx;
          qy = reflect && lastQuadControl ? 2 * cy - lastQuadControl.y : cy;
          x = nextNumber();
          y = nextNumber();
          if (relative) {
            x += cx;
            y += cy;
          }
        }
        const x1 = cx + (2 / 3) * (qx - cx);
        const y1 = cy + (2 / 3) * (qy - cy);
        const x2 = x + (2 / 3) * (qx - x);
        const y2 = y + (2 / 3) * (qy - y);
        segments.push({ op: "C", x1, y1, x2, y2, x, y });
        lastQuadControl = { x: qx, y: qy };
        cx = x;
        cy = y;
        previousCommand = upper;
        lastCubicControl = null;
      }
      continue;
    }
    // Any other command is unreachable because the tokenizer rejects them.
    throw new SvgFallbackSignal(`Unsupported SVG path command ${command}`);
  }
  return segments;
}

function ellipseSegments(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
): VectorPdfPathSegment[] {
  const kx = rx * 0.5522847498;
  const ky = ry * 0.5522847498;
  return [
    { op: "M", x: cx + rx, y: cy },
    { op: "C", x1: cx + rx, y1: cy + ky, x2: cx + kx, y2: cy + ry, x: cx, y: cy + ry },
    { op: "C", x1: cx - kx, y1: cy + ry, x2: cx - rx, y2: cy + ky, x: cx - rx, y: cy },
    { op: "C", x1: cx - rx, y1: cy - ky, x2: cx - kx, y2: cy - ry, x: cx, y: cy - ry },
    { op: "C", x1: cx + kx, y1: cy - ry, x2: cx + rx, y2: cy - ky, x: cx + rx, y: cy },
    { op: "Z" },
  ];
}

// ---------------------------------------------------------------------------
// Scene collection
// ---------------------------------------------------------------------------

function needsRasterFallback(
  element: Element,
  computed: CSSStyleDeclaration,
  view: Window,
): boolean {
  const value = (name: string) =>
    (computed.getPropertyValue(name) || "").trim().toLowerCase();
  if (value("background-image") !== "none") return true;
  if (value("box-shadow") !== "none") return true;
  if (value("text-shadow") !== "none") return true;
  if (value("filter") !== "none") return true;
  if (value("backdrop-filter") !== "none") return true;
  if (value("mix-blend-mode") !== "normal") return true;
  if (value("clip-path") !== "none") return true;
  if (value("mask-image") !== "none") return true;
  if (value("transform") !== "none") return true;
  if (value("background-clip") === "text" || value("-webkit-background-clip") === "text") {
    return true;
  }
  if (value("writing-mode") !== "horizontal-tb") return true;
  if (value("border-image-source") !== "none") return true;
  if (value("outline-style") !== "none" && (parseCssPx(value("outline-width")) ?? 0) > 0) {
    return true;
  }
  const sides = ["Top", "Right", "Bottom", "Left"] as const;
  for (const side of sides) {
    const width = parseCssPx(computed.getPropertyValue(`border-${side.toLowerCase()}-width`)) ?? 0;
    const style = (computed.getPropertyValue(`border-${side.toLowerCase()}-style`) || "").trim().toLowerCase();
    if (width > 0 && style !== "solid" && style !== "none") return true;
  }
  const tag = element.tagName.toLowerCase();
  if ((tag === "ul" || tag === "ol") && value("list-style-type") !== "none") {
    return true;
  }
  try {
    const before = view.getComputedStyle(element, "::before").content;
    if (before && before !== "none" && before !== "normal") return true;
    const after = view.getComputedStyle(element, "::after").content;
    if (after && after !== "none" && after !== "normal") return true;
  } catch {
    // Pseudo-element computed styles are unavailable on some engines.
  }
  return false;
}

/**
 * Collects a vector page description for `frame`. Throws when the environment
 * has no DOM / off-screen renderer (the caller falls back to raster PDF).
 */
export async function collectVectorPdfPage(
  frame: DesignFrame,
  options: CanvasPdfExportOptions = {},
): Promise<{ page: VectorPdfPage; textRuns: number; rasterFallbacks: number }> {
  const crop = resolveCrop(frame, options.crop);
  const scaleRaw = options.scale ?? 1;
  const scale = Number.isFinite(scaleRaw) && scaleRaw > 0 ? Math.max(0.001, scaleRaw) : 1;
  const mounted = mountFrameOffscreen(frame, {
    resolveAsset: options.resolveAsset,
  });
  if (!mounted || !mounted.frameElement) {
    mounted?.cleanup();
    throw new Error("Canvas rendering is not available in this environment");
  }
  const frameEl = mounted.frameElement;
  const stats: SceneStats = { textRuns: 0, rasterFallbacks: 0 };
  try {
    await waitForFrameReady(mounted.host);
    if (options.resolveAssetDataUrl) {
      await inlineFrameAssets(frameEl, frame, options.resolveAssetDataUrl);
    }
    const view = frameEl.ownerDocument.defaultView;
    if (!view) {
      throw new Error("Canvas rendering is not available in this environment");
    }
    const frameRect = frameEl.getBoundingClientRect();
    const domNodes = new Map<string, Node>();
    const collectDom = (node: Node) => {
      const layerId = mounted.renderer.layerIdForNode(node);
      if (layerId) domNodes.set(layerId, node);
      for (const child of Array.from(node.childNodes)) collectDom(child);
    };
    collectDom(frameEl);

    const layerById = new Map<string, DesignLayer>();
    for (const layer of frame.layers.nodes) layerById.set(layer.id, layer);

    const frameStyle = view.getComputedStyle(frameEl);
    const background = parseCssColor(frameStyle.backgroundColor);
    const pageBackground =
      background && background.a > 0.001 ? background : null;

    let snapshot: { canvas: HTMLCanvasElement; scale: number } | null = null;
    const getSnapshot = async () => {
      if (!snapshot) {
        const snapshotScale = clamp(scale, 1, 2);
        const result = await canvasFrameToCanvas(frame, {
          format: "png",
          scale: snapshotScale,
          background: null,
          resolveAsset: options.resolveAsset,
          resolveAssetDataUrl: options.resolveAssetDataUrl,
        });
        snapshot = { canvas: result.canvas, scale: snapshotScale };
      }
      return snapshot;
    };

    const rasterizeBox = async (box: Box): Promise<VectorPdfImage | null> => {
      const frameWidth = Math.max(1, frame.width);
      const frameHeight = Math.max(1, frame.height);
      const x = clamp(box.x, 0, frameWidth);
      const y = clamp(box.y, 0, frameHeight);
      const x2 = clamp(box.x + box.width, 0, frameWidth);
      const y2 = clamp(box.y + box.height, 0, frameHeight);
      const width = x2 - x;
      const height = y2 - y;
      if (width <= 0.5 || height <= 0.5) return null;
      const snap = await getSnapshot();
      const sx = Math.round(x * snap.scale);
      const sy = Math.round(y * snap.scale);
      const sw = Math.max(1, Math.round(width * snap.scale));
      const sh = Math.max(1, Math.round(height * snap.scale));
      const canvas = document.createElement("canvas");
      canvas.width = sw;
      canvas.height = sh;
      const context = canvas.getContext("2d");
      if (!context) return null;
      context.fillStyle = pageBackground ? cssRgb(pageBackground) : "#ffffff";
      context.fillRect(0, 0, sw, sh);
      context.drawImage(snap.canvas, sx, sy, sw, sh, 0, 0, sw, sh);
      if (options.quality === null) {
        const encoded = await losslessCanvasImage(canvas);
        if (encoded) {
          return {
            ...encoded,
            x: round3(x - crop.x),
            y: round3(y - crop.y),
            width: round3(width),
            height: round3(height),
          };
        }
      }
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", options.quality ?? 0.92),
      );
      if (!blob) return null;
      const data = new Uint8Array(await blob.arrayBuffer());
      if (data.length === 0) return null;
      return {
        kind: "image",
        x: round3(x - crop.x),
        y: round3(y - crop.y),
        width: round3(width),
        height: round3(height),
        data,
        pixelWidth: sw,
        pixelHeight: sh,
      };
    };

    const emitTextLayer = (
      layer: Extract<DesignLayer, { type: "text" }>,
      parentStyle: CSSStyleDeclaration,
      opacity: number,
      items: VectorPdfItem[],
    ) => {
      const node = domNodes.get(layer.id);
      if (!node || node.nodeType !== 3) return;
      const textNode = node as Text;
      const raw = textNode.data;
      if (!raw.trim()) return;
      const color = parseCssColor(parentStyle.color) ?? {
        r: 0,
        g: 0,
        b: 0,
        a: 1,
      };
      if (color.a <= 0.001) return;
      const fontSize = parseCssPx(parentStyle.fontSize) ?? 16;
      if (fontSize <= 0) return;
      const letterSpacing = parseCssPx(parentStyle.letterSpacing) ?? 0;
      const font = mapPdfFont(parentStyle);
      const decoration = `${parentStyle.textDecorationLine || ""} ${
        parentStyle.textDecoration || ""
      }`;
      const underline = decoration.includes("underline");
      const transform = parentStyle.textTransform;

      interface LineBox {
        top: number;
        bottom: number;
        left: number;
        right: number;
        text: string;
      }
      const lines: LineBox[] = [];
      let current: LineBox | null = null;
      const range = frameEl.ownerDocument.createRange();
      const tolerance = Math.max(1, fontSize * 0.5);
      for (let index = 0; index < raw.length; index += 1) {
        const character = raw[index];
        if (character === "\n" || character === "\r") {
          if (current) {
            lines.push(current);
            current = null;
          }
          continue;
        }
        range.setStart(textNode, index);
        range.setEnd(textNode, index + 1);
        const rect = range.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) continue;
        const top = rect.top - frameRect.top;
        const left = rect.left - frameRect.left;
        const right = rect.right - frameRect.left;
        const bottom = rect.bottom - frameRect.top;
        if (!current || Math.abs(top - current.top) > tolerance) {
          if (current) lines.push(current);
          current = { top, bottom, left, right, text: character };
        } else {
          current.top = Math.min(current.top, top);
          current.bottom = Math.max(current.bottom, bottom);
          current.left = Math.min(current.left, left);
          current.right = Math.max(current.right, right);
          current.text += character;
        }
      }
      if (current) lines.push(current);

      for (const line of lines) {
        if (!line.text.trim()) continue;
        const text = applyTextTransform(line.text, transform);
        const lineHeight = line.bottom - line.top;
        const baseline =
          line.top + (lineHeight - fontSize) / 2 + fontSize * 0.8;
        items.push({
          kind: "text",
          text,
          x: round3(line.left - crop.x),
          y: round3(baseline - crop.y),
          fontSize: round3(fontSize),
          font,
          color,
          opacity,
          letterSpacing: letterSpacing !== 0 ? round3(letterSpacing) : undefined,
        });
        stats.textRuns += 1;
        if (underline) {
          const thickness = Math.max(1, fontSize / 16);
          items.push({
            kind: "rect",
            x: round3(line.left - crop.x),
            y: round3(baseline + fontSize * 0.12 - crop.y),
            width: round3(Math.max(1, line.right - line.left)),
            height: round3(thickness),
            fill: color,
            opacity,
          });
        }
      }
    };

    const emitBorders = (
      computed: CSSStyleDeclaration,
      box: Box,
      radii: [number, number, number, number],
      opacity: number,
      items: VectorPdfItem[],
    ) => {
      const sides = [
        {
          width: parseCssPx(computed.borderTopWidth) ?? 0,
          color: parseCssColor(computed.borderTopColor),
          style: (computed.borderTopStyle || "none").toLowerCase(),
        },
        {
          width: parseCssPx(computed.borderRightWidth) ?? 0,
          color: parseCssColor(computed.borderRightColor),
          style: (computed.borderRightStyle || "none").toLowerCase(),
        },
        {
          width: parseCssPx(computed.borderBottomWidth) ?? 0,
          color: parseCssColor(computed.borderBottomColor),
          style: (computed.borderBottomStyle || "none").toLowerCase(),
        },
        {
          width: parseCssPx(computed.borderLeftWidth) ?? 0,
          color: parseCssColor(computed.borderLeftColor),
          style: (computed.borderLeftStyle || "none").toLowerCase(),
        },
      ];
      if (sides.every((side) => side.width <= 0)) return;
      const first = sides[0];
      const uniform = sides.every(
        (side) =>
          Math.abs(side.width - first.width) < 0.01 &&
          side.style === first.style &&
          colorsEqual(side.color, first.color),
      );
      if (
        uniform &&
        first.style === "solid" &&
        first.color &&
        first.color.a > 0.001 &&
        first.width > 0
      ) {
        const inset = first.width / 2;
        const width = box.width - first.width;
        const height = box.height - first.width;
        if (width > 0 && height > 0) {
          const innerRadii = radii.map((radius) =>
            Math.max(0, radius - inset),
          ) as [number, number, number, number];
          items.push({
            kind: "rect",
            x: round3(box.x - crop.x + inset),
            y: round3(box.y - crop.y + inset),
            width: round3(width),
            height: round3(height),
            radius: hasRadius(innerRadii) ? innerRadii : undefined,
            stroke: first.color,
            strokeWidth: first.width,
            opacity,
          });
        }
        return;
      }
      const emitSide = (
        x: number,
        y: number,
        width: number,
        height: number,
        side: (typeof sides)[number],
      ) => {
        if (
          width <= 0 ||
          height <= 0 ||
          side.width <= 0 ||
          side.style === "none" ||
          !side.color ||
          side.color.a <= 0.001
        ) {
          return;
        }
        items.push({
          kind: "rect",
          x: round3(x - crop.x),
          y: round3(y - crop.y),
          width: round3(width),
          height: round3(height),
          fill: side.color,
          opacity,
        });
      };
      emitSide(box.x, box.y, box.width, sides[0].width, sides[0]);
      emitSide(
        box.x,
        box.y + box.height - sides[2].width,
        box.width,
        sides[2].width,
        sides[2],
      );
      emitSide(box.x, box.y, sides[3].width, box.height, sides[3]);
      emitSide(
        box.x + box.width - sides[1].width,
        box.y,
        sides[1].width,
        box.height,
        sides[1],
      );
    };

    interface SvgContext {
      ctm: DOMMatrix | null;
      mapPoint(x: number, y: number): { x: number; y: number };
      scale: number;
    }

    const svgContextFor = (element: Element): SvgContext => {
      const graphics = element as SVGGraphicsElement;
      const ctm =
        typeof graphics.getScreenCTM === "function"
          ? graphics.getScreenCTM()
          : null;
      if (!ctm) {
        const rect = element.getBoundingClientRect();
        return {
          ctm: null,
          scale: 1,
          mapPoint: (x, y) => ({
            x: x + rect.left - frameRect.left - crop.x,
            y: y + rect.top - frameRect.top - crop.y,
          }),
        };
      }
      const scaleX = Math.hypot(ctm.a, ctm.b);
      const scaleY = Math.hypot(ctm.c, ctm.d);
      const scale = (scaleX + scaleY) / 2 || 1;
      return {
        ctm,
        scale,
        mapPoint: (x, y) => ({
          x: ctm.a * x + ctm.c * y + ctm.e - frameRect.left - crop.x,
          y: ctm.b * x + ctm.d * y + ctm.f - frameRect.top - crop.y,
        }),
      };
    };

    const svgPaintFor = (
      computed: CSSStyleDeclaration,
      opacity: number,
      context: SvgContext,
    ) => {
      const value = (name: string) =>
        (computed.getPropertyValue(name) || "").trim();
      const transform = value("transform");
      if (transform && transform !== "none") throw new SvgFallbackSignal();
      const filter = value("filter");
      if (filter && filter !== "none") throw new SvgFallbackSignal();
      const clipPath = value("clip-path");
      if (clipPath && clipPath !== "none") throw new SvgFallbackSignal();
      const mask = value("mask") || value("mask-image");
      if (mask && mask !== "none") throw new SvgFallbackSignal();
      const dash = value("stroke-dasharray");
      if (dash && dash !== "none") throw new SvgFallbackSignal();
      const linecap = value("stroke-linecap").toLowerCase();
      if (linecap && linecap !== "butt") throw new SvgFallbackSignal();
      const linejoin = value("stroke-linejoin").toLowerCase();
      if (linejoin && linejoin !== "miter") throw new SvgFallbackSignal();
      const markerStart = value("marker-start");
      if (markerStart && markerStart !== "none") throw new SvgFallbackSignal();
      const markerEnd = value("marker-end");
      if (markerEnd && markerEnd !== "none") throw new SvgFallbackSignal();
      const markerMid = value("marker-mid");
      if (markerMid && markerMid !== "none") throw new SvgFallbackSignal();
      const fillRaw = value("fill");
      if (fillRaw.includes("url(")) throw new SvgFallbackSignal();
      const strokeRaw = value("stroke");
      if (strokeRaw.includes("url(")) throw new SvgFallbackSignal();
      const fillBase =
        fillRaw && fillRaw !== "none" ? parseCssColor(fillRaw) : null;
      const strokeBase =
        strokeRaw && strokeRaw !== "none" ? parseCssColor(strokeRaw) : null;
      const fillOpacityRaw = Number.parseFloat(value("fill-opacity") || "1");
      const strokeOpacityRaw = Number.parseFloat(value("stroke-opacity") || "1");
      const fillOpacity = Number.isFinite(fillOpacityRaw) ? fillOpacityRaw : 1;
      const strokeOpacity = Number.isFinite(strokeOpacityRaw)
        ? strokeOpacityRaw
        : 1;
      const fill = fillBase
        ? { ...fillBase, a: fillBase.a * fillOpacity }
        : null;
      const stroke = strokeBase
        ? { ...strokeBase, a: strokeBase.a * strokeOpacity }
        : null;
      const strokeWidthRaw = parseCssPx(value("stroke-width")) ?? 1;
      const strokeWidth = Math.max(0, strokeWidthRaw * context.scale);
      const fillRule: "nonzero" | "evenodd" =
        value("fill-rule") === "evenodd" ? "evenodd" : "nonzero";
      return { fill, stroke, strokeWidth, fillRule, opacity };
    };

    const svgNumber = (element: Element, name: string, fallback = 0): number => {
      const raw = element.getAttribute(name);
      if (raw === null) return fallback;
      const value = Number.parseFloat(raw);
      return Number.isFinite(value) ? value : fallback;
    };

    const mapSegments = (
      segments: readonly VectorPdfPathSegment[],
      context: SvgContext,
    ): VectorPdfPathSegment[] =>
      segments.map((segment) => {
        if (segment.op === "Z") return segment;
        if (segment.op === "C") {
          const p1 = context.mapPoint(segment.x1, segment.y1);
          const p2 = context.mapPoint(segment.x2, segment.y2);
          const p = context.mapPoint(segment.x, segment.y);
          return {
            op: "C",
            x1: p1.x,
            y1: p1.y,
            x2: p2.x,
            y2: p2.y,
            x: p.x,
            y: p.y,
          };
        }
        const point = context.mapPoint(segment.x, segment.y);
        return { op: segment.op, x: point.x, y: point.y };
      });

    const collectSvgChildren = async (
      childIds: readonly string[],
      parentOpacity: number,
      context: SvgContext,
      items: VectorPdfItem[],
    ): Promise<void> => {
      for (const childId of childIds) {
        const layer = layerById.get(childId);
        if (!layer || layer.type !== "element") continue;
        const tagLower = layer.tag.toLowerCase();
        if (SVG_SKIP_TAGS.has(tagLower)) continue;
        const node = domNodes.get(layer.id);
        if (!node || node.nodeType !== 1) {
          // Unwrapped element: keep walking its children.
          await collectSvgChildren(
            layer.children ?? [],
            parentOpacity,
            context,
            items,
          );
          continue;
        }
        const element = node as Element;
        if (!SVG_PRIMITIVE_TAGS.has(tagLower)) {
          throw new SvgFallbackSignal(`Unsupported SVG tag ${layer.tag}`);
        }
        const computed = view.getComputedStyle(element);
        if (computed.display === "none") continue;
        const visibility = (computed.visibility || "visible").toLowerCase();
        if (visibility === "hidden" || visibility === "collapse") continue;
        const opacityRaw = Number.parseFloat(computed.opacity || "1");
        const ownOpacity =
          parentOpacity * (Number.isFinite(opacityRaw) ? clamp(opacityRaw, 0, 1) : 1);
        if (ownOpacity <= 0.001) continue;
        if (tagLower === "g") {
          const groupContext = svgContextFor(element);
          await collectSvgChildren(
            layer.children ?? [],
            ownOpacity,
            groupContext,
            items,
          );
          continue;
        }
        const paint = svgPaintFor(computed, ownOpacity, context);
        if (!paint.fill && !paint.stroke) continue;
        const base = {
          fill: paint.fill,
          stroke: paint.stroke,
          strokeWidth: paint.strokeWidth,
          opacity: paint.opacity,
        };
        if (tagLower === "rect") {
          const x = svgNumber(element, "x");
          const y = svgNumber(element, "y");
          const width = svgNumber(element, "width");
          const height = svgNumber(element, "height");
          if (width <= 0 || height <= 0) continue;
          let rxAttr = element.getAttribute("rx");
          let ryAttr = element.getAttribute("ry");
          if (rxAttr === null && ryAttr === null) {
            rxAttr = "0";
            ryAttr = "0";
          } else if (rxAttr === null) {
            rxAttr = ryAttr;
          } else if (ryAttr === null) {
            ryAttr = rxAttr;
          }
          const rx = Number.parseFloat(rxAttr || "0") || 0;
          const ry = Number.parseFloat(ryAttr || "0") || 0;
          if (Math.abs(rx - ry) > 0.01) throw new SvgFallbackSignal();
          if (context.ctm && (Math.abs(context.ctm.b) > 0.001 || Math.abs(context.ctm.c) > 0.001)) {
            throw new SvgFallbackSignal();
          }
          const topLeft = context.mapPoint(x, y);
          const bottomRight = context.mapPoint(x + width, y + height);
          const boxX = Math.min(topLeft.x, bottomRight.x);
          const boxY = Math.min(topLeft.y, bottomRight.y);
          const boxW = Math.abs(bottomRight.x - topLeft.x);
          const boxH = Math.abs(bottomRight.y - topLeft.y);
          if (boxW <= 0 || boxH <= 0) continue;
          const radius = rx > 0 ? rx * context.scale : undefined;
          items.push({
            kind: "rect",
            x: boxX,
            y: boxY,
            width: boxW,
            height: boxH,
            radius,
            fill: base.fill,
            stroke: base.stroke,
            strokeWidth: base.strokeWidth,
            opacity: base.opacity,
          });
          continue;
        }
        if (tagLower === "circle" || tagLower === "ellipse") {
          const cx = svgNumber(element, "cx");
          const cy = svgNumber(element, "cy");
          const rx =
            tagLower === "circle"
              ? svgNumber(element, "r")
              : svgNumber(element, "rx");
          const ry =
            tagLower === "circle"
              ? svgNumber(element, "r")
              : svgNumber(element, "ry");
          if (rx <= 0 || ry <= 0) continue;
          if (context.ctm && (Math.abs(context.ctm.b) > 0.001 || Math.abs(context.ctm.c) > 0.001)) {
            throw new SvgFallbackSignal();
          }
          const center = context.mapPoint(cx, cy);
          const edgeX = context.mapPoint(cx + rx, cy);
          const edgeY = context.mapPoint(cx, cy + ry);
          const mappedRx = Math.abs(edgeX.x - center.x);
          const mappedRy = Math.abs(edgeY.y - center.y);
          const segments = ellipseSegments(center.x, center.y, mappedRx, mappedRy);
          items.push({
            kind: "path",
            segments,
            fill: base.fill,
            stroke: base.stroke,
            strokeWidth: base.strokeWidth,
            opacity: base.opacity,
            fillRule: paint.fillRule,
          });
          continue;
        }
        if (tagLower === "line") {
          const p1 = context.mapPoint(
            svgNumber(element, "x1"),
            svgNumber(element, "y1"),
          );
          const p2 = context.mapPoint(
            svgNumber(element, "x2"),
            svgNumber(element, "y2"),
          );
          if (!base.stroke) continue;
          items.push({
            kind: "path",
            segments: [
              { op: "M", x: p1.x, y: p1.y },
              { op: "L", x: p2.x, y: p2.y },
            ],
            stroke: base.stroke,
            strokeWidth: base.strokeWidth,
            opacity: base.opacity,
          });
          continue;
        }
        if (tagLower === "polyline" || tagLower === "polygon") {
          const raw = (element.getAttribute("points") || "").trim();
          if (!raw) continue;
          const numbers = raw
            .split(/[\s,]+/)
            .map((part) => Number.parseFloat(part))
            .filter((part) => Number.isFinite(part));
          if (numbers.length < 4) continue;
          const segments: VectorPdfPathSegment[] = [];
          for (let index = 0; index + 1 < numbers.length; index += 2) {
            const point = context.mapPoint(numbers[index], numbers[index + 1]);
            segments.push({
              op: index === 0 ? "M" : "L",
              x: point.x,
              y: point.y,
            });
          }
          if (tagLower === "polygon") segments.push({ op: "Z" });
          items.push({
            kind: "path",
            segments,
            fill: tagLower === "polygon" ? base.fill : null,
            stroke: base.stroke,
            strokeWidth: base.strokeWidth,
            opacity: base.opacity,
            fillRule: paint.fillRule,
          });
          continue;
        }
        if (tagLower === "path") {
          const d = element.getAttribute("d") || "";
          if (!d.trim()) continue;
          const parsed = parseSvgPathData(d);
          const mapped = mapSegments(parsed, context);
          items.push({
            kind: "path",
            segments: mapped,
            fill: base.fill,
            stroke: base.stroke,
            strokeWidth: base.strokeWidth,
            opacity: base.opacity,
            fillRule: paint.fillRule,
          });
        }
      }
    };

    const walkElement = async (
      layer: Extract<DesignLayer, { type: "element" }>,
      parentOpacity: number,
      items: VectorPdfItem[],
    ): Promise<void> => {
      const node = domNodes.get(layer.id);
      if (!node || node.nodeType !== 1) {
        await walkChildren(
          layer.children ?? [],
          parentOpacity,
          items,
        );
        return;
      }
      const element = node as Element;
      const tagLower = layer.tag.toLowerCase();
      const computed = view.getComputedStyle(element);
      if (computed.display === "none") return;
      const visibility = (computed.visibility || "visible").toLowerCase();
      if (visibility === "hidden" || visibility === "collapse") return;
      const opacityRaw = Number.parseFloat(computed.opacity || "1");
      const ownOpacity =
        parentOpacity * (Number.isFinite(opacityRaw) ? clamp(opacityRaw, 0, 1) : 1);
      if (ownOpacity <= 0.001) return;
      const rect = element.getBoundingClientRect();
      const box: Box = {
        x: rect.left - frameRect.left,
        y: rect.top - frameRect.top,
        width: rect.width,
        height: rect.height,
      };

      if (element.namespaceURI === SVG_NS) {
        if (tagLower === "svg") {
          const svgItems: VectorPdfItem[] = [];
          try {
            const svgComputed = computed;
            const background = parseCssColor(svgComputed.backgroundColor);
            if (background && background.a > 0.001 && box.width > 0 && box.height > 0) {
              svgItems.push({
                kind: "rect",
                x: round3(box.x - crop.x),
                y: round3(box.y - crop.y),
                width: round3(box.width),
                height: round3(box.height),
                fill: background,
                opacity: ownOpacity,
              });
            }
            const context = svgContextFor(element);
            await collectSvgChildren(
              layer.children ?? [],
              ownOpacity,
              context,
              svgItems,
            );
            const overflow = (svgComputed.overflow || "hidden").toLowerCase();
            if (
              svgItems.length > 0 &&
              overflow !== "visible" &&
              box.width > 0 &&
              box.height > 0
            ) {
              items.push({
                kind: "group",
                clip: {
                  x: round3(box.x - crop.x),
                  y: round3(box.y - crop.y),
                  width: round3(box.width),
                  height: round3(box.height),
                },
                items: svgItems,
              });
            } else {
              items.push(...svgItems);
            }
          } catch (error) {
            if (!(error instanceof SvgFallbackSignal)) throw error;
            const fallback = await rasterizeBox(box);
            if (fallback) {
              items.push(fallback);
              stats.rasterFallbacks += 1;
            }
          }
          return;
        }
        // A bare SVG primitive outside <svg> is not expected; fall back.
        const fallback = await rasterizeBox(box);
        if (fallback) {
          items.push(fallback);
          stats.rasterFallbacks += 1;
        }
        return;
      }

      if (tagLower === "img") {
        const radii = parseRadii(computed, box);
        const objectFit = (computed.objectFit || "fill").toLowerCase();
        const unsupported = needsRasterFallback(element, computed, view);
        if (!unsupported && objectFit === "fill" && !hasRadius(radii) && box.width > 0 && box.height > 0) {
          const src = element.getAttribute("src") || "";
          const embedded = src.startsWith("data:image/")
            ? await imageDataUrlToPdfImage(src, options.quality === null)
            : null;
          if (embedded) {
            items.push({
              kind: "image",
              x: round3(box.x - crop.x),
              y: round3(box.y - crop.y),
              width: round3(box.width),
              height: round3(box.height),
              data: embedded.data,
              encoding: embedded.encoding,
              opacity: ownOpacity,
              pixelWidth: embedded.width || undefined,
              pixelHeight: embedded.height || undefined,
            });
            return;
          }
        }
        const fallback = await rasterizeBox(box);
        if (fallback) {
          items.push(fallback);
          stats.rasterFallbacks += 1;
        }
        return;
      }

      if (FORM_TAGS.has(tagLower) || needsRasterFallback(element, computed, view)) {
        const fallback = await rasterizeBox(box);
        if (fallback) {
          items.push(fallback);
          stats.rasterFallbacks += 1;
        }
        return;
      }

      const radii = parseRadii(computed, box);
      const backgroundColor = parseCssColor(computed.backgroundColor);
      if (
        backgroundColor &&
        backgroundColor.a > 0.001 &&
        box.width > 0 &&
        box.height > 0
      ) {
        items.push({
          kind: "rect",
          x: round3(box.x - crop.x),
          y: round3(box.y - crop.y),
          width: round3(box.width),
          height: round3(box.height),
          radius: hasRadius(radii) ? radii : undefined,
          fill: backgroundColor,
          opacity: ownOpacity,
        });
      }
      if (box.width > 0 && box.height > 0) {
        emitBorders(computed, box, radii, ownOpacity, items);
      }
      const childIds = layer.children ?? [];
      if (childIds.length > 0) {
        const childItems: VectorPdfItem[] = [];
        await walkChildren(childIds, ownOpacity, childItems);
        if (childItems.length > 0) {
          const overflowValue = (name: string) =>
            (computed.getPropertyValue(name) || "").trim().toLowerCase();
          const overflowX = overflowValue("overflow-x");
          const overflowY = overflowValue("overflow-y");
          const overflow = overflowValue("overflow");
          const clips =
            (overflow !== "visible" && overflow !== "") ||
            (overflowX !== "visible" && overflowX !== "") ||
            (overflowY !== "visible" && overflowY !== "");
          if (clips && box.width > 0 && box.height > 0) {
            items.push({
              kind: "group",
              clip: {
                x: round3(box.x - crop.x),
                y: round3(box.y - crop.y),
                width: round3(box.width),
                height: round3(box.height),
                radius: hasRadius(radii) ? radii : undefined,
              },
              items: childItems,
            });
          } else {
            items.push(...childItems);
          }
        }
      }
    };

    const walkChildren = async (
      childIds: readonly string[],
      parentOpacity: number,
      items: VectorPdfItem[],
    ): Promise<void> => {
      for (const childId of childIds) {
        const layer = layerById.get(childId);
        if (!layer) continue;
        if (layer.type === "text") {
          const node = domNodes.get(layer.id);
          const parent = node?.parentElement ?? null;
          if (!parent) continue;
          const parentStyle = view.getComputedStyle(parent);
          emitTextLayer(layer, parentStyle, parentOpacity, items);
        } else {
          await walkElement(layer, parentOpacity, items);
        }
      }
    };

    const items: VectorPdfItem[] = [];
    await walkChildren(frame.layers.roots ?? [], 1, items);

    return {
      page: {
        width: crop.width,
        height: crop.height,
        scale,
        background: pageBackground,
        clip: true,
        items,
      },
      textRuns: stats.textRuns,
      rasterFallbacks: stats.rasterFallbacks,
    };
  } finally {
    mounted.cleanup();
  }
}

async function rasterizeCanvasFramePdf(
  frame: DesignFrame,
  options: CanvasPdfExportOptions,
): Promise<CanvasPdfResult> {
  const { canvas, width, height } = await canvasFrameToCanvas(frame, {
    format: "jpg",
    scale: options.scale ?? 1,
    background: "#ffffff",
    crop: options.crop,
    resolveAsset: options.resolveAsset,
    resolveAssetDataUrl: options.resolveAssetDataUrl,
  });
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", options.quality === null ? 1 : options.quality ?? 0.92),
  );
  if (!blob) throw new Error("Could not encode the PDF page image");
  const jpeg = new Uint8Array(await blob.arrayBuffer());
  return {
    pdf: buildRasterPdf(jpeg, width, height),
    width,
    height,
    mode: "raster",
  };
}

/**
 * Renders a frame (or layer crop) to a single-page PDF. Vector mode (default)
 * writes vector shapes, base-14 text and embedded images with raster fallbacks
 * for unsupported effects; `mode: "raster"` embeds one JPEG page image.
 */
export async function serializeCanvasFramePdf(
  frame: DesignFrame,
  options: CanvasPdfExportOptions = {},
): Promise<CanvasPdfResult> {
  const timeoutMs = options.timeoutMs ?? EXPORT_TIMEOUT_MS;
  const mode = options.mode ?? "vector";
  const task = (async () => {
    if (mode === "raster") return rasterizeCanvasFramePdf(frame, options);
    const scene = await collectVectorPdfPage(frame, options);
    const crop = resolveCrop(frame, options.crop);
    const scaleRaw = options.scale ?? 1;
    const scale = Number.isFinite(scaleRaw) && scaleRaw > 0 ? Math.max(0.001, scaleRaw) : 1;
    return {
      pdf: buildVectorPdf(scene.page),
      width: Math.max(1, Math.round(crop.width * scale)),
      height: Math.max(1, Math.round(crop.height * scale)),
      mode: "vector" as const,
      textRuns: scene.textRuns,
      rasterFallbacks: scene.rasterFallbacks,
    };
  })();
  return withTimeout(
    task,
    timeoutMs,
    `Exporting frame "${frame.title || frame.id}" timed out`,
  );
}

export interface CanvasPdfFrameInput {
  frame: DesignFrame;
  crop?: CanvasCropRect | null;
}

export interface CanvasPdfMultiResult extends CanvasPdfResult {
  pageCount: number;
}

/**
 * Renders several frames (or crops) into one multi-page vector PDF, one page
 * per entry in the given order. Shares the quality/scale options of
 * `serializeCanvasFramePdf`.
 */
export async function serializeCanvasFramesPdf(
  frames: readonly CanvasPdfFrameInput[],
  options: CanvasPdfExportOptions = {},
): Promise<CanvasPdfMultiResult> {
  if (frames.length === 0) throw new Error("A PDF needs at least one frame");
  const timeoutMs = options.timeoutMs ?? EXPORT_TIMEOUT_MS;
  const scaleRaw = options.scale ?? 1;
  const scale = Number.isFinite(scaleRaw) && scaleRaw > 0 ? Math.max(0.001, scaleRaw) : 1;
  const task = (async () => {
    const pages: VectorPdfPage[] = [];
    let textRuns = 0;
    let rasterFallbacks = 0;
    for (const entry of frames) {
      const scene = await collectVectorPdfPage(entry.frame, {
        ...options,
        crop: entry.crop ?? null,
        mode: "vector",
      });
      pages.push(scene.page);
      textRuns += scene.textRuns;
      rasterFallbacks += scene.rasterFallbacks;
    }
    const firstCrop = resolveCrop(frames[0]!.frame, frames[0]!.crop);
    return {
      pdf: buildVectorPdfPages(pages),
      width: Math.max(1, Math.round(firstCrop.width * scale)),
      height: Math.max(1, Math.round(firstCrop.height * scale)),
      pageCount: pages.length,
      mode: "vector" as const,
      textRuns,
      rasterFallbacks,
    };
  })();
  const titles = frames.map((entry) => entry.frame.title || entry.frame.id).join(", ");
  return withTimeout(task, timeoutMs, `Exporting PDF for ${titles} timed out`);
}
