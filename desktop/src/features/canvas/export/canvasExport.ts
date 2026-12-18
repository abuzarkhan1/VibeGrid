// Design Canvas export + measurement helpers (browser side).
//
// Frames are rendered off-screen through `CanvasRenderer` (the same renderer
// the editor uses), measured with `getComputedStyle`, and rasterized by
// serializing the rendered DOM into an SVG `<foreignObject>` image and drawing
// it to a 2D canvas. All browser-only APIs are guarded so the module can be
// imported in unit tests without a DOM.

import { invoke, isTauri } from "@tauri-apps/api/core";
import { CANVAS_ASSET_SCHEME } from "../model/canvasApi";
import {
  mimeTypeForExportFormat,
  type RasterExportFormat,
} from "../model/canvasExportSettings";
import type { DesignFrame } from "../model/types";
import {
  createCanvasRenderer,
  type CanvasAssetResolver,
  type CanvasRenderer,
} from "../ui/editor/canvasRenderer";

export const MEASURE_TIMEOUT_MS = 5_000;
export const EXPORT_TIMEOUT_MS = 20_000;
export const MAX_MEASURED_LAYERS = 200;

/** Computed style properties reported by `measureCanvasFrameLayers` (49). */
export const MEASURE_STYLE_PROPERTIES: readonly string[] = [
  "display",
  "position",
  "top",
  "right",
  "bottom",
  "left",
  "width",
  "height",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "border-top-width",
  "border-right-width",
  "border-bottom-width",
  "border-left-width",
  "border-top-color",
  "border-right-color",
  "border-bottom-color",
  "border-left-color",
  "border-top-left-radius",
  "border-top-right-radius",
  "border-bottom-right-radius",
  "border-bottom-left-radius",
  "background-color",
  "background-image",
  "color",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "line-height",
  "letter-spacing",
  "text-align",
  "text-decoration-line",
  "text-transform",
  "white-space",
  "overflow",
  "opacity",
  "box-shadow",
  "gap",
  "flex-direction",
  "justify-content",
  "align-items",
  "z-index",
];

export interface CanvasLayerBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CanvasMeasuredLayer {
  id: string;
  box: CanvasLayerBox;
  styles?: Record<string, string>;
}

export interface CanvasCropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type CanvasExportColorSpace = "srgb" | "display-p3";

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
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

export interface MountedFrame {
  host: HTMLDivElement;
  renderer: CanvasRenderer;
  frameElement: HTMLElement | null;
  cleanup(): void;
}

export interface MountFrameOptions {
  resolveAsset?: CanvasAssetResolver;
  /** Container the off-screen host is appended to; defaults to document.body. */
  container?: HTMLElement | null;
}

/**
 * Renders `frame` into a hidden, off-screen host so layout and computed
 * styles are available without disturbing the visible editor.
 */
export function mountFrameOffscreen(
  frame: DesignFrame,
  options: MountFrameOptions = {},
): MountedFrame | null {
  if (typeof document === "undefined") return null;
  const container = options.container ?? document.body;
  if (!container) return null;
  const host = document.createElement("div");
  host.setAttribute("data-canvas-offscreen-frame", frame.id);
  host.style.cssText = `position: fixed; left: -100000px; top: 0; width: ${Math.max(1, frame.width)}px; height: ${Math.max(1, frame.height)}px; pointer-events: none; contain: layout style;`;
  container.appendChild(host);
  const renderer = createCanvasRenderer(host, {
    resolveAsset: options.resolveAsset,
  });
  renderer.render(frame);
  const frameElement =
    (host.shadowRoot?.querySelector("[data-vc-frame]") as HTMLElement | null) ??
    null;
  return {
    host,
    renderer,
    frameElement,
    cleanup() {
      renderer.dispose();
      host.remove();
    },
  };
}

export async function waitForFrameReady(
  host: HTMLElement,
  timeoutMs = 2_000,
): Promise<void> {
  const waits: Promise<unknown>[] = [];
  const images = Array.from(
    host.shadowRoot?.querySelectorAll("img") ?? [],
  ) as HTMLImageElement[];
  for (const image of images) {
    if (image.complete && image.naturalWidth > 0) continue;
    waits.push(
      new Promise<void>((resolve) => {
        const done = () => resolve();
        image.addEventListener("load", done, { once: true });
        image.addEventListener("error", done, { once: true });
      }),
    );
  }
  if (typeof document !== "undefined" && document.fonts?.ready) {
    waits.push(document.fonts.ready.catch(() => undefined));
  }
  if (waits.length > 0) {
    await Promise.race([Promise.all(waits), delay(timeoutMs)]);
  }
  await new Promise<void>((resolve) => {
    if (typeof requestAnimationFrame !== "function") {
      setTimeout(resolve, 0);
      return;
    }
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    // Hidden render-worker webviews suspend requestAnimationFrame, so the
    // double-rAF settle wait is raced with a timer fallback.
    const timer = setTimeout(finish, 100);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        clearTimeout(timer);
        finish();
      }),
    );
  });
}

// ---------------------------------------------------------------------------
// Measurement
// ---------------------------------------------------------------------------

export interface MeasureCanvasFrameOptions extends MountFrameOptions {
  /** Layers to measure; defaults to every layer in the frame. */
  layerIds?: readonly string[];
  includeStyles?: boolean;
  maxLayers?: number;
  timeoutMs?: number;
}

function measureNow(
  mounted: MountedFrame,
  frame: DesignFrame,
  layerIds: readonly string[],
  includeStyles: boolean,
): CanvasMeasuredLayer[] {
  const frameElement = mounted.frameElement;
  if (!frameElement) return [];
  const view = frameElement.ownerDocument.defaultView;
  if (!view) return [];
  const frameRect = frameElement.getBoundingClientRect();
  const output: CanvasMeasuredLayer[] = [];
  for (const layerId of layerIds) {
    const element = mounted.renderer.elementForLayer(layerId);
    if (!element) continue;
    const rect = element.getBoundingClientRect();
    const entry: CanvasMeasuredLayer = {
      id: layerId,
      box: {
        x: round2(rect.left - frameRect.left),
        y: round2(rect.top - frameRect.top),
        width: round2(rect.width),
        height: round2(rect.height),
      },
    };
    if (includeStyles) {
      const computed = view.getComputedStyle(element);
      const styles: Record<string, string> = {};
      for (const property of MEASURE_STYLE_PROPERTIES) {
        styles[property] = computed.getPropertyValue(property);
      }
      entry.styles = styles;
    }
    output.push(entry);
  }
  void frame;
  return output;
}

/**
 * Renders a frame off-screen and returns the layout boxes (and optionally the
 * computed styles) of its layers. Rejects with a timeout error after
 * `timeoutMs` (5 s by default) and always cleans up the off-screen host.
 */
export async function measureCanvasFrameLayers(
  frame: DesignFrame,
  options: MeasureCanvasFrameOptions = {},
): Promise<CanvasMeasuredLayer[]> {
  const timeoutMs = options.timeoutMs ?? MEASURE_TIMEOUT_MS;
  const includeStyles = options.includeStyles ?? false;
  const requested = options.layerIds?.length
    ? [...options.layerIds]
    : frame.layers.nodes.map((node) => node.id);
  const limit = Math.min(
    MAX_MEASURED_LAYERS,
    Math.max(1, options.maxLayers ?? MAX_MEASURED_LAYERS),
  );
  const layerIds = requested.slice(0, limit);
  if (layerIds.length === 0) return [];
  const mounted = mountFrameOffscreen(frame, options);
  if (!mounted) return [];
  const task = (async () => {
    await waitForFrameReady(mounted.host);
    return measureNow(mounted, frame, layerIds, includeStyles);
  })();
  try {
    return await withTimeout(
      task,
      timeoutMs,
      `Measuring frame "${frame.title || frame.id}" timed out`,
    );
  } finally {
    mounted.cleanup();
  }
}

// ---------------------------------------------------------------------------
// Rasterization
// ---------------------------------------------------------------------------

export function supportsDisplayP3(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", {
      colorSpace: "display-p3",
    } as CanvasRenderingContext2DSettings);
    if (!context) return false;
    const attributes = (
      context as CanvasRenderingContext2D & {
        getContextAttributes?: () => { colorSpace?: string };
      }
    ).getContextAttributes?.();
    return attributes?.colorSpace === "display-p3";
  } catch {
    return false;
  }
}

let avifSupportPromise: Promise<boolean> | null = null;

/**
 * Feature-detects AVIF encoding through `canvas.toBlob`. Engines that do not
 * support AVIF silently fall back to PNG, so the returned blob type is
 * checked rather than trusting a non-null result. Resolves false without a
 * DOM (unit tests) and caches the result per page.
 */
export function detectAvifExportSupport(): Promise<boolean> {
  if (avifSupportPromise) return avifSupportPromise;
  if (typeof document === "undefined") return Promise.resolve(false);
  avifSupportPromise = new Promise<boolean>((resolve) => {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 2;
      canvas.height = 2;
      canvas.toBlob(
        (blob) => resolve(Boolean(blob && blob.type === "image/avif")),
        "image/avif",
        0.8,
      );
    } catch {
      resolve(false);
    }
  });
  return avifSupportPromise;
}

export interface CanvasRasterizeOptions {
  format?: RasterExportFormat;
  scale?: number;
  quality?: number;
  colorSpace?: CanvasExportColorSpace;
  maxSide?: number;
  /** Frame-local crop rectangle; defaults to the whole frame. */
  crop?: CanvasCropRect | null;
  /** Background fill; defaults to transparent (white for JPEG). */
  background?: string | null;
  resolveAsset?: CanvasAssetResolver;
  /** Resolves `vg-asset:<id>` refs to inline data URLs for rasterization. */
  resolveAssetDataUrl?: (assetId: string) => Promise<string | null>;
  timeoutMs?: number;
}

export interface CanvasRasterResult {
  blob: Blob;
  width: number;
  height: number;
  mimeType: string;
  format: RasterExportFormat;
  scale: number;
}

export interface RasterSize {
  width: number;
  height: number;
  scale: number;
  crop: CanvasCropRect;
}

/** Resolves output size for a frame, crop, scale and optional `maxSide`. */
export function resolveRasterSize(
  frame: Pick<DesignFrame, "width" | "height">,
  options: Pick<CanvasRasterizeOptions, "crop" | "scale" | "maxSide"> = {},
): RasterSize {
  const frameWidth = Math.max(1, frame.width);
  const frameHeight = Math.max(1, frame.height);
  const rawCrop = options.crop ?? {
    x: 0,
    y: 0,
    width: frameWidth,
    height: frameHeight,
  };
  const crop: CanvasCropRect = {
    x: Math.max(0, Math.min(frameWidth, rawCrop.x)),
    y: Math.max(0, Math.min(frameHeight, rawCrop.y)),
    width: Math.max(1, Math.min(frameWidth - Math.max(0, rawCrop.x), rawCrop.width)),
    height: Math.max(1, Math.min(frameHeight - Math.max(0, rawCrop.y), rawCrop.height)),
  };
  let scale = options.scale && options.scale > 0 ? options.scale : 1;
  scale = Math.max(0.001, scale);
  let width = Math.max(1, Math.round(crop.width * scale));
  let height = Math.max(1, Math.round(crop.height * scale));
  if (options.maxSide && options.maxSide > 0) {
    const longest = Math.max(width, height);
    if (longest > options.maxSide) {
      const factor = options.maxSide / longest;
      width = Math.max(1, Math.floor(width * factor));
      height = Math.max(1, Math.floor(height * factor));
      scale *= factor;
    }
  }
  return { width, height, scale, crop };
}

const FRAME_BASE_DECLARATIONS =
  "all: initial; display: block; position: relative; overflow: hidden; isolation: isolate;";

function serializeFrameForSvg(
  frameElement: HTMLElement,
  frame: DesignFrame,
  output: {
    width: number;
    height: number;
    crop: CanvasCropRect;
  },
): string {
  const clone = frameElement.cloneNode(true) as HTMLElement;
  // Layer visibility is stored as the `hidden` attribute; the editor's base
  // stylesheet enforces `display: none !important` for it, but the exported
  // frame is serialized without that stylesheet, so inline it here.
  for (const hidden of Array.from(clone.querySelectorAll("[hidden]"))) {
    const existing = hidden.getAttribute("style") ?? "";
    hidden.setAttribute("style", `${existing}${existing && !existing.trimEnd().endsWith(";") ? ";" : ""} display: none !important;`);
  }
  const existingStyle = clone.getAttribute("style") ?? "";
  clone.setAttribute(
    "style",
    `${FRAME_BASE_DECLARATIONS} width: ${Math.max(1, frame.width)}px; height: ${Math.max(1, frame.height)}px; ${existingStyle}`,
  );
  const serialized = new XMLSerializer().serializeToString(clone);
  const { crop } = output;
  // The crop is expressed by translating the full-size frame inside a
  // clipping wrapper instead of offsetting the foreignObject: Chromium
  // renders foreignObject content blank when x/y are non-zero. The SVG stays
  // at the unscaled crop size and the canvas scales it on draw: WebKit clips
  // foreignObject content to its intrinsic size instead of scaling it with
  // the viewBox.
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${crop.width}" height="${crop.height}">`,
    `<foreignObject x="0" y="0" width="${crop.width}" height="${crop.height}">`,
    `<div xmlns="http://www.w3.org/1999/xhtml" style="width: ${crop.width}px; height: ${crop.height}px; overflow: hidden; position: relative;">`,
    `<div style="position: absolute; left: ${-crop.x}px; top: ${-crop.y}px; width: ${Math.max(1, frame.width)}px; height: ${Math.max(1, frame.height)}px;">`,
    serialized,
    "</div>",
    "</div>",
    "</foreignObject>",
    "</svg>",
  ].join("");
}

export async function inlineFrameAssets(
  frameElement: HTMLElement,
  frame: DesignFrame,
  resolveAssetDataUrl: (assetId: string) => Promise<string | null>,
): Promise<void> {
  const tasks: Promise<void>[] = [];
  for (const node of frame.layers.nodes) {
    if (node.type !== "element" || node.tag.toLowerCase() !== "img") continue;
    const src = node.attributes?.src ?? "";
    if (!src.startsWith("vg-asset:")) continue;
    const assetId = src.slice("vg-asset:".length);
    const element = frameElement.querySelector(
      `[data-vc-layer="${node.id}"]`,
    ) as HTMLImageElement | null;
    if (!element) continue;
    tasks.push(
      resolveAssetDataUrl(assetId)
        .then((dataUrl) => {
          if (dataUrl) element.setAttribute("src", dataUrl);
        })
        .catch(() => undefined),
    );
  }
  if (tasks.length > 0) await Promise.all(tasks);
}

function loadSvgImage(svg: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    // A data URL keeps the SVG image same-origin so the export canvas stays
    // untainted; Chromium taints canvases that draw foreignObject content
    // from a blob: URL.
    const image = new Image();
    image.decoding = "sync";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not rasterize the frame"));
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error("Could not encode the frame image"));
        },
        mimeType,
        quality,
      );
    } catch (error) {
      reject(error instanceof Error ? error : new Error("Could not encode image"));
    }
  });
}

function createExportCanvas(
  width: number,
  height: number,
  colorSpace: CanvasExportColorSpace,
): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  let context: CanvasRenderingContext2D | null = null;
  try {
    context = canvas.getContext("2d", {
      alpha: true,
      colorSpace: colorSpace === "display-p3" && supportsDisplayP3() ? "display-p3" : "srgb",
    } as CanvasRenderingContext2DSettings);
  } catch {
    context = canvas.getContext("2d");
  }
  if (!context) throw new Error("Canvas 2D is not available");
  return { canvas, context };
}

/**
 * Renders a frame (or a crop of it) to a canvas at the requested scale and
 * color space. The canvas is detached and safe to reuse for previews.
 */
export async function canvasFrameToCanvas(
  frame: DesignFrame,
  options: CanvasRasterizeOptions = {},
): Promise<{ canvas: HTMLCanvasElement; width: number; height: number; scale: number; crop: CanvasCropRect }> {
  const format = options.format ?? "png";
  const size = resolveRasterSize(frame, options);
  const mounted = mountFrameOffscreen(frame, {
    resolveAsset: options.resolveAsset,
  });
  if (!mounted || !mounted.frameElement) {
    mounted?.cleanup();
    throw new Error("Canvas rendering is not available in this environment");
  }
  try {
    await waitForFrameReady(mounted.host);
    if (options.resolveAssetDataUrl) {
      await inlineFrameAssets(
        mounted.frameElement,
        frame,
        options.resolveAssetDataUrl,
      );
    }
    const svg = serializeFrameForSvg(mounted.frameElement, frame, {
      width: size.width,
      height: size.height,
      crop: size.crop,
    });
    const image = await loadSvgImage(svg);
    const { canvas, context } = createExportCanvas(
      size.width,
      size.height,
      options.colorSpace ?? "srgb",
    );
    const background =
      options.background ?? (format === "jpg" ? "#ffffff" : null);
    if (background) {
      context.fillStyle = background;
      context.fillRect(0, 0, size.width, size.height);
    }
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    // The SVG viewBox already frames the crop region at the output size.
    context.drawImage(image, 0, 0, size.width, size.height);
    return { canvas, ...size };
  } finally {
    mounted.cleanup();
  }
}

/**
 * Renders a frame to an encoded image blob (PNG/JPG/WebP/AVIF). Rejects with
 * a timeout error after `timeoutMs` (20 s by default). AVIF encoding is
 * feature-detected: engines that fall back to another type produce a clear
 * error instead of a mislabeled file.
 */
export async function rasterizeCanvasFrame(
  frame: DesignFrame,
  options: CanvasRasterizeOptions = {},
): Promise<CanvasRasterResult> {
  const format = options.format ?? "png";
  const timeoutMs = options.timeoutMs ?? EXPORT_TIMEOUT_MS;
  const task = (async () => {
    const { canvas, width, height, scale } = await canvasFrameToCanvas(
      frame,
      options,
    );
    const mimeType = mimeTypeForExportFormat(format);
    const blob = await canvasToBlob(
      canvas,
      mimeType,
      options.quality,
    );
    if (blob.type !== mimeType) {
      throw new Error(
        `${format.toUpperCase()} export is not supported in this environment`,
      );
    }
    return { blob, width, height, mimeType, format, scale };
  })();
  return withTimeout(
    task,
    timeoutMs,
    `Exporting frame "${frame.title || frame.id}" timed out`,
  );
}

export interface CanvasSvgExportOptions {
  /** Frame-local crop rectangle; defaults to the whole frame. */
  crop?: CanvasCropRect | null;
  resolveAsset?: CanvasAssetResolver;
  resolveAssetDataUrl?: (assetId: string) => Promise<string | null>;
  timeoutMs?: number;
}

export interface CanvasSvgResult {
  svg: string;
  width: number;
  height: number;
}

/**
 * Serializes a frame (or a layer crop) to a standalone SVG document. The
 * frame renders inside a `foreignObject` so text stays selectable and layout
 * matches the editor; `vg-asset:` images are inlined as data URLs.
 */
export async function serializeCanvasFrameSvg(
  frame: DesignFrame,
  options: CanvasSvgExportOptions = {},
): Promise<CanvasSvgResult> {
  const timeoutMs = options.timeoutMs ?? EXPORT_TIMEOUT_MS;
  const task = (async () => {
    const frameWidth = Math.max(1, frame.width);
    const frameHeight = Math.max(1, frame.height);
    const crop = options.crop
      ? {
          x: Math.max(0, Math.round(options.crop.x)),
          y: Math.max(0, Math.round(options.crop.y)),
          width: Math.max(1, Math.round(options.crop.width)),
          height: Math.max(1, Math.round(options.crop.height)),
        }
      : { x: 0, y: 0, width: frameWidth, height: frameHeight };
    const mounted = mountFrameOffscreen(frame, {
      resolveAsset: options.resolveAsset,
    });
    if (!mounted || !mounted.frameElement) {
      mounted?.cleanup();
      throw new Error("Canvas rendering is not available in this environment");
    }
    try {
      await waitForFrameReady(mounted.host);
      if (options.resolveAssetDataUrl) {
        await inlineFrameAssets(
          mounted.frameElement,
          frame,
          options.resolveAssetDataUrl,
        );
      }
      const svg = serializeFrameForSvg(mounted.frameElement, frame, {
        width: crop.width,
        height: crop.height,
        crop,
      }).replace(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${crop.width}" height="${crop.height}">`,
        `<svg xmlns="http://www.w3.org/2000/svg" width="${crop.width}" height="${crop.height}" viewBox="0 0 ${crop.width} ${crop.height}">`,
      );
      return { svg, width: crop.width, height: crop.height };
    } finally {
      mounted.cleanup();
    }
  })();
  return withTimeout(
    task,
    timeoutMs,
    `Exporting frame "${frame.title || frame.id}" timed out`,
  );
}

export { buildRasterPdf, buildVectorPdf } from "./canvasPdfVector";

// ---------------------------------------------------------------------------
// Output helpers
// ---------------------------------------------------------------------------

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error("Could not read blob"));
    reader.readAsDataURL(blob);
  });
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read blob"));
    reader.readAsDataURL(blob);
  });
}

export function downloadBlob(blob: Blob, filename: string): void {
  if (typeof document === "undefined") return;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

/** Copies a PNG blob to the system clipboard. */
export async function copyPngBlobToClipboard(blob: Blob): Promise<void> {
  // The desktop webview refuses `navigator.clipboard.write` for images ("not
  // allowed by the user agent"), so inside Tauri the encoded PNG goes to the
  // native pasteboard command. The web API stays as the browser fallback.
  if (isTauri()) {
    const dataUrl = await blobToDataUrl(blob);
    const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
    await invoke("copy_image_to_clipboard", { pngBase64: base64 });
    return;
  }
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
    throw new Error("Copying images is not supported in this environment");
  }
  await navigator.clipboard.write([
    new ClipboardItem({ "image/png": blob }),
  ]);
}

/** Resolves a frame-local layer crop box from a measured layer box. */
export function cropForLayerBox(box: CanvasLayerBox): CanvasCropRect {
  return {
    x: Math.round(box.x),
    y: Math.round(box.y),
    width: Math.max(1, Math.round(box.width)),
    height: Math.max(1, Math.round(box.height)),
  };
}

/** True when a URL is a data URL (safe to embed in SVG images). */
export function isDataUrl(url: string): boolean {
  return url.startsWith("data:");
}

/** Builds a `vibegridcanvas://` URL for an asset id when outside Tauri. */
export function fallbackAssetUrl(assetId: string): string {
  return `${CANVAS_ASSET_SCHEME}://${assetId}`;
}
