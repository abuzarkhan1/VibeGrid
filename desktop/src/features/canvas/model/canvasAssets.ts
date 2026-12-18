// Asset and font helpers for the Design Canvas: image file validation,
// base64 conversion, image layer trees, the offline font catalog, font stacks
// and `@font-face` styles for uploaded WOFF2 assets.

import type {
  CanvasAsset,
  CanvasAssetFont,
  CanvasFontCatalogEntry,
  CanvasWork,
  DesignLayer,
  DesignLayerTree,
} from "./types";
import { CANVAS_LIMITS } from "./types";

export const IMAGE_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
] as const;
export type ImageMimeType = (typeof IMAGE_MIME_TYPES)[number];

export const MAX_IMAGE_DIMENSION = 32_768;
export const MAX_ASSET_NAME_CHARS = 120;
export const MAX_FONT_BYTES = CANVAS_LIMITS.assetBytes;

export function isImageAsset(asset: CanvasAsset): boolean {
  return asset.mimeType.startsWith("image/");
}

export function isFontAsset(asset: CanvasAsset): boolean {
  return Boolean(asset.font);
}

export function normalizeImageMime(raw: string | null | undefined): ImageMimeType | null {
  if (!raw) return null;
  const value = raw.trim().toLowerCase();
  if (value === "image/jpg") return "image/jpeg";
  return (IMAGE_MIME_TYPES as readonly string[]).includes(value)
    ? (value as ImageMimeType)
    : null;
}

export function mimeFromFileName(name: string): ImageMimeType | null {
  const lower = name.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".webp")) return "image/webp";
  return null;
}

export interface ImageFileValidation {
  ok: boolean;
  mimeType?: ImageMimeType;
  error?: string;
}

export function validateImageFile(file: {
  name?: string;
  type?: string;
  size: number;
}): ImageFileValidation {
  const mime = normalizeImageMime(file.type) ?? mimeFromFileName(file.name ?? "");
  if (!mime) {
    return { ok: false, error: "Unsupported image format (PNG, JPEG, GIF or WebP only)" };
  }
  if (file.size <= 0) return { ok: false, error: "Image file is empty" };
  if (file.size > CANVAS_LIMITS.assetBytes) {
    return {
      ok: false,
      error: `Image exceeds ${Math.round(CANVAS_LIMITS.assetBytes / 1024)} KB`,
    };
  }
  return { ok: true, mimeType: mime };
}

/** True when the work has room for `count` more assets. */
export function canAddAssets(work: Pick<CanvasWork, "assets">, count = 1): boolean {
  return (work.assets?.length ?? 0) + count <= CANVAS_LIMITS.assets;
}

export function assetById(
  work: Pick<CanvasWork, "assets">,
  assetId: string,
): CanvasAsset | undefined {
  return work.assets?.find((asset) => asset.id === assetId);
}

export function fontAssets(work: Pick<CanvasWork, "assets">): CanvasAsset[] {
  return (work.assets ?? []).filter((asset) => Boolean(asset.font));
}

export function imageAssets(work: Pick<CanvasWork, "assets">): CanvasAsset[] {
  return (work.assets ?? []).filter((asset) => isImageAsset(asset));
}

// ---------------------------------------------------------------------------
// Browser file helpers
// ---------------------------------------------------------------------------

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read file"));
    reader.readAsDataURL(blob);
  });
}

/** Reads a blob as raw base64 without the `data:` prefix. */
export async function readBlobAsBase64(blob: Blob): Promise<string> {
  const dataUrl = await readBlobAsDataUrl(blob);
  const comma = dataUrl.indexOf(",");
  return comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
}

export function loadImageDimensions(
  src: string,
): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      resolve({
        width: Math.max(1, Math.round(image.naturalWidth || image.width)),
        height: Math.max(1, Math.round(image.naturalHeight || image.height)),
      });
    };
    image.onerror = () => reject(new Error("Could not decode image"));
    image.src = src;
  });
}

export function imageDataUrl(mimeType: string, dataBase64: string): string {
  return `data:${mimeType};base64,${dataBase64}`;
}

// ---------------------------------------------------------------------------
// Image layers
// ---------------------------------------------------------------------------

export interface ImageLayerOptions {
  assetId: string;
  name?: string | null;
  /** Frame-local position. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** `contain` (default) or `cover` object-fit. */
  fit?: "contain" | "cover" | "fill";
  createId: () => string;
}

/** Builds a layer tree with a single positioned `<img>` layer. */
export function buildImageLayerTree(options: ImageLayerOptions): {
  tree: DesignLayerTree;
  rootIds: string[];
} {
  const id = options.createId();
  const width = Math.max(1, Math.round(options.width));
  const height = Math.max(1, Math.round(options.height));
  const x = Math.round(options.x);
  const y = Math.round(options.y);
  const fit = options.fit ?? "contain";
  const style = [
    "position: absolute",
    `left: ${x}px`,
    `top: ${y}px`,
    `width: ${width}px`,
    `height: ${height}px`,
    `object-fit: ${fit}`,
    "display: block",
  ].join("; ");
  const alt = (options.name ?? "Image").slice(0, MAX_ASSET_NAME_CHARS);
  const node: Extract<DesignLayer, { type: "element" }> = {
    type: "element",
    id,
    tag: "img",
    attributes: {
      src: `vg-asset:${options.assetId}`,
      alt,
      style,
    },
    children: [],
  };
  return { tree: { roots: [id], nodes: [node] }, rootIds: [id] };
}

// ---------------------------------------------------------------------------
// Fonts
// ---------------------------------------------------------------------------

/** Fallback catalog mirroring `canvas_font_catalog` in Rust. */
export const DEFAULT_FONT_CATALOG: readonly CanvasFontCatalogEntry[] = [
  { family: "Geist", category: "sans-serif", weights: [400, 500, 600, 700], styles: ["normal", "italic"], bundled: true },
  { family: "System UI", category: "sans-serif", weights: [400, 500, 600, 700], styles: ["normal", "italic"], bundled: true },
  { family: "Georgia", category: "serif", weights: [400, 700], styles: ["normal", "italic"], bundled: true },
  { family: "Times New Roman", category: "serif", weights: [400, 700], styles: ["normal", "italic"], bundled: true },
  { family: "Courier New", category: "monospace", weights: [400, 700], styles: ["normal", "italic"], bundled: true },
  { family: "Inter", category: "sans-serif", weights: [400, 500, 600, 700], styles: ["normal", "italic"], bundled: false },
  { family: "JetBrains Mono", category: "monospace", weights: [400, 500, 700], styles: ["normal", "italic"], bundled: false },
  { family: "Playfair Display", category: "serif", weights: [400, 600, 700], styles: ["normal", "italic"], bundled: false },
  { family: "DM Sans", category: "sans-serif", weights: [400, 500, 700], styles: ["normal", "italic"], bundled: false },
];

const FONT_STACKS: Record<string, string> = {
  Geist: "Geist, Inter, system-ui, -apple-system, sans-serif",
  Inter: "Inter, system-ui, -apple-system, sans-serif",
  "System UI": "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
  Georgia: "Georgia, 'Times New Roman', serif",
  "Times New Roman": "'Times New Roman', Times, serif",
  "Courier New": "'Courier New', Courier, monospace",
  "JetBrains Mono": "'JetBrains Mono', ui-monospace, monospace",
  "Playfair Display": "'Playfair Display', Georgia, serif",
  "DM Sans": "'DM Sans', system-ui, sans-serif",
};

/** CSS `font-family` value for a catalog family or custom font family. */
export function fontStackFor(family: string): string {
  const trimmed = family.trim();
  if (!trimmed) return "system-ui, sans-serif";
  if (FONT_STACKS[trimmed]) return FONT_STACKS[trimmed];
  const escaped = trimmed.replace(/["\\]/g, "");
  return `"${escaped}", sans-serif`;
}

/** Extracts the primary family name from a CSS `font-family` list. */
export function primaryFontFamily(value: string | null | undefined): string {
  if (!value) return "";
  const first = value.split(",")[0]?.trim() ?? "";
  return first.replace(/^["']|["']$/g, "");
}

/** Merges catalog entries from Rust with any fonts uploaded to the work. */
export function mergeFontCatalog(
  catalog: readonly CanvasFontCatalogEntry[],
  work: Pick<CanvasWork, "assets">,
): CanvasFontCatalogEntry[] {
  const merged = catalog.length > 0 ? [...catalog] : [...DEFAULT_FONT_CATALOG];
  const seen = new Set(merged.map((entry) => entry.family.toLowerCase()));
  for (const asset of fontAssets(work)) {
    const font = asset.font;
    if (!font) continue;
    const key = font.family.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push({
      family: font.family,
      category: "custom",
      weights: [font.weight],
      styles: [font.style],
      bundled: false,
    });
  }
  return merged;
}

/** Lowercased families that have a local WOFF2 font asset in the work. */
export function importedFontFamilies(
  work: Pick<CanvasWork, "assets">,
): Set<string> {
  const families = new Set<string>();
  for (const asset of fontAssets(work)) {
    const family = asset.font?.family.trim().toLowerCase();
    if (family) families.add(family);
  }
  return families;
}

/**
 * Whether a catalog family can be used offline. Bundled families and custom
 * entries are ready; non-bundled catalog families require a local WOFF2
 * import in the work (fonts are never downloaded from the network).
 */
export function isFontFamilyAvailable(
  entry: Pick<CanvasFontCatalogEntry, "family" | "bundled" | "category">,
  importedFamilies: ReadonlySet<string>,
): boolean {
  return (
    entry.bundled ||
    entry.category === "custom" ||
    importedFamilies.has(entry.family.trim().toLowerCase())
  );
}

export interface FontFileMeta {
  family: string;
  weight: number;
  style: "normal" | "italic" | "oblique";
}

const WEIGHT_WORDS: Record<string, number> = {
  thin: 100,
  hairline: 100,
  extralight: 200,
  ultralight: 200,
  light: 300,
  regular: 400,
  normal: 400,
  book: 400,
  medium: 500,
  semibold: 600,
  demibold: 600,
  bold: 700,
  extrabold: 800,
  ultrabold: 800,
  black: 900,
  heavy: 900,
};

/** Guesses family, weight and style from a font file name. */
export function guessFontMetaFromFileName(name: string): FontFileMeta {
  const base = name
    .replace(/\.[A-Za-z0-9]+$/, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim();
  const rawTokens = base.split(/[\s_-]+/).filter(Boolean);
  // Merge compound weight words that were split ("Semi Bold" → "SemiBold").
  const tokens: string[] = [];
  for (let index = 0; index < rawTokens.length; index += 1) {
    const current = rawTokens[index];
    const next = rawTokens[index + 1];
    if (
      next &&
      !(current.toLowerCase() in WEIGHT_WORDS) &&
      `${current}${next}`.toLowerCase() in WEIGHT_WORDS
    ) {
      tokens.push(`${current}${next}`);
      index += 1;
    } else {
      tokens.push(current);
    }
  }
  let weight = 400;
  let style: FontFileMeta["style"] = "normal";
  const familyTokens: string[] = [];
  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (lower === "italic") {
      style = "italic";
      continue;
    }
    if (lower === "oblique") {
      style = "oblique";
      continue;
    }
    if (lower in WEIGHT_WORDS) {
      weight = WEIGHT_WORDS[lower];
      continue;
    }
    familyTokens.push(token);
  }
  const family = (familyTokens.join(" ") || base || "Custom Font").slice(0, 80);
  return { family, weight, style };
}

export function isWoff2Bytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x77 &&
    bytes[1] === 0x4f &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x32
  );
}

export interface FontFileValidation {
  ok: boolean;
  error?: string;
}

export function validateFontFile(file: { name?: string; size: number }): FontFileValidation {
  if (!/\.woff2$/i.test(file.name ?? "")) {
    return { ok: false, error: "Fonts must be WOFF2 files" };
  }
  if (file.size <= 0) return { ok: false, error: "Font file is empty" };
  if (file.size > MAX_FONT_BYTES) {
    return {
      ok: false,
      error: `Font exceeds ${Math.round(MAX_FONT_BYTES / 1024)} KB`,
    };
  }
  return { ok: true };
}

export interface FontFaceRuleInput {
  assetId: string;
  font: CanvasAssetFont;
  url: string;
}

export function fontFaceCss(rules: readonly FontFaceRuleInput[]): string {
  return rules
    .map(({ font, url }) => {
      const family = font.family.replace(/["\\]/g, "");
      const escapedUrl = url.replace(/["\\]/g, "\\$&");
      return `@font-face { font-family: "${family}"; src: url("${escapedUrl}") format("woff2"); font-weight: ${font.weight}; font-style: ${font.style}; font-display: swap; }`;
    })
    .join("\n");
}

/**
 * Builds `@font-face` rules for every uploaded font asset in the work.
 * `urlForAsset` maps an asset id to a loadable URL (the app uses
 * `vibegridcanvas://<id>` via `canvasAssetUrl`).
 */
export function workFontFaceCss(
  work: Pick<CanvasWork, "assets">,
  urlForAsset: (assetId: string) => string,
): string {
  const rules: FontFaceRuleInput[] = [];
  for (const asset of fontAssets(work)) {
    if (!asset.font) continue;
    rules.push({ assetId: asset.id, font: asset.font, url: urlForAsset(asset.id) });
  }
  return fontFaceCss(rules);
}

const FONT_STYLE_ID = "vibegrid-canvas-fonts";

/** Installs or updates the document-level `@font-face` sheet (browser only). */
export function ensureDocumentFontFaces(css: string): void {
  if (typeof document === "undefined") return;
  let style = document.getElementById(FONT_STYLE_ID) as HTMLStyleElement | null;
  if (!css) {
    if (style) style.remove();
    return;
  }
  if (!style) {
    style = document.createElement("style");
    style.id = FONT_STYLE_ID;
    style.setAttribute("data-canvas-fonts", "");
    document.head.appendChild(style);
  }
  if (style.textContent !== css) style.textContent = css;
}

export function formatAssetSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
