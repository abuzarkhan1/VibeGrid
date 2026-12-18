// Export settings for the Design Canvas: export rows stored per frame/layer
// in `page.exportSettings`. Size expressions (`2x`, `512w`, `512h`, `1080p`),
// suffixes, default and added rows, file names, the pixel budget, PDF quality
// levels and combined-PDF page order. All helpers are pure.

import type { CanvasExportRow } from "./types";

export const EXPORT_FORMATS = ["png", "jpg", "webp", "svg", "pdf", "avif"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const RASTER_EXPORT_FORMATS = ["png", "jpg", "webp", "avif"] as const;
export type RasterExportFormat = (typeof RASTER_EXPORT_FORMATS)[number];

export const EXPORT_MAX_ROWS = 12;

export type CanvasExportUnit = "x" | "w" | "h" | "p";
export type CanvasExportQuality = "low" | "medium" | "high";

/** The Size menu, in its three groups. 1.5x has no preset but can be typed. */
export const EXPORT_SCALE_PRESETS: readonly (readonly string[])[] = [
  ["0.5x", "1x", "2x", "3x", "4x"],
  ["720p", "1080p", "1440p", "2160p"],
  ["512w", "512h"],
];

/** The output is capped at 16000 × 16000 px of area, then at 16000 px per side. */
export const MAX_EXPORT_SIDE = 16_000;
export const MAX_EXPORT_PIXELS = MAX_EXPORT_SIDE * MAX_EXPORT_SIDE;

const SCALE_PATTERN = /^(\d+(?:\.\d+)?|\.\d+)(x|w|h|p|px)?$/;

export interface ExportPreset {
  id: string;
  label: string;
  rows: CanvasExportRow[];
}

export const EXPORT_PRESETS: readonly ExportPreset[] = [
  {
    id: "png-1x",
    label: "PNG 1×",
    rows: [{ format: "png", size: "1x", suffix: "" }],
  },
  {
    id: "png-1x-2x",
    label: "PNG 1× + 2×",
    rows: [
      { format: "png", size: "1x", suffix: "" },
      { format: "png", size: "2x", suffix: "@2x" },
    ],
  },
  {
    id: "jpg-1x",
    label: "JPG 1×",
    rows: [{ format: "jpg", size: "1x", suffix: "", quality: "high" }],
  },
  {
    id: "webp-1x",
    label: "WebP 1×",
    rows: [{ format: "webp", size: "1x", suffix: "", quality: "high" }],
  },
  {
    id: "svg",
    label: "SVG",
    rows: [{ format: "svg", size: "1x", suffix: "" }],
  },
  {
    id: "pdf",
    label: "PDF",
    rows: [{ format: "pdf", size: "1x", suffix: "", quality: "high" }],
  },
  {
    id: "avif",
    label: "AVIF",
    rows: [{ format: "avif", size: "1x", suffix: "", quality: "high" }],
  },
];

/** The default row: 2x `@2x` in the preferred format, or 1x for PDF. */
export function defaultExportEntry(format: ExportFormat): CanvasExportRow {
  return format === "pdf"
    ? { format, size: "1x", suffix: "" }
    : { format, size: "2x", suffix: "@2x" };
}

export const DEFAULT_EXPORT_ROWS: readonly CanvasExportRow[] = [
  defaultExportEntry("png"),
];

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------

export function exportKeyForFrame(frameId: string): string {
  return `frame:${frameId}`;
}

export function exportKeyForLayer(frameId: string, layerId: string): string {
  return `layer:${frameId}:${layerId}`;
}

export type ParsedExportKey =
  | { kind: "frame"; frameId: string }
  | { kind: "layer"; frameId: string; layerId: string };

export function parseExportKey(key: string): ParsedExportKey | null {
  if (key.startsWith("frame:")) {
    const frameId = key.slice("frame:".length);
    return frameId ? { kind: "frame", frameId } : null;
  }
  if (key.startsWith("layer:")) {
    const rest = key.slice("layer:".length);
    const separator = rest.indexOf(":");
    if (separator <= 0) return null;
    const frameId = rest.slice(0, separator);
    const layerId = rest.slice(separator + 1);
    if (!frameId || !layerId) return null;
    return { kind: "layer", frameId, layerId };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Formats
// ---------------------------------------------------------------------------

export function normalizeExportFormat(raw: string | null | undefined): ExportFormat | null {
  if (!raw) return null;
  const value = raw.trim().toLowerCase();
  if (value === "jpeg") return "jpg";
  return (EXPORT_FORMATS as readonly string[]).includes(value)
    ? (value as ExportFormat)
    : null;
}

export function isRasterExportFormat(format: string): format is RasterExportFormat {
  return (RASTER_EXPORT_FORMATS as readonly string[]).includes(format);
}

export function mimeTypeForExportFormat(format: RasterExportFormat): string {
  switch (format) {
    case "png":
      return "image/png";
    case "jpg":
      return "image/jpeg";
    case "webp":
      return "image/webp";
    case "avif":
      return "image/avif";
  }
}

export function extensionForExportFormat(format: ExportFormat): string {
  return format === "jpg" ? "jpg" : format;
}

export function formatSupportsQuality(format: ExportFormat): boolean {
  return format === "jpg" || format === "webp" || format === "avif" || format === "pdf";
}

/** SVG exports are vector serializations of the frame, not raster pixels. */
export function isSvgExportFormat(format: ExportFormat): boolean {
  return format === "svg";
}

/** PDF exports write vector pages (with raster fallbacks) or raster pages. */
export function isPdfExportFormat(format: ExportFormat): boolean {
  return format === "pdf";
}

// ---------------------------------------------------------------------------
// Sizes
// ---------------------------------------------------------------------------

/**
 * Reads what was typed in the Size field: `2`, `2x`, `512w`, `512px` (a width),
 * `512h` or `1080p` (the shorter side). Widths and heights are whole pixels;
 * zero is refused.
 */
export function parseExportScale(
  text: string,
): { scale: string } | { error: "zero" | "invalid" } {
  const match = SCALE_PATTERN.exec(text.trim().toLowerCase().replace(/\s+/g, ""));
  if (!match) return { error: "invalid" };
  const unit = (match[2] === "px" ? "w" : (match[2] ?? "x")) as CanvasExportUnit;
  const value = unit === "x" ? Number(match[1]) : Math.trunc(Number(match[1]));
  if (!Number.isFinite(value)) return { error: "invalid" };
  if (value <= 0) return { error: "zero" };
  return { scale: `${Number(value.toFixed(4))}${unit}` };
}

/** A stored size as a number and unit; anything unreadable or not positive exports at 1x. */
export function readExportScale(scale: string): { value: number; unit: CanvasExportUnit } {
  const parsed = parseExportScale(scale);
  if ("error" in parsed) return { value: 1, unit: "x" };
  const unit = parsed.scale.slice(-1) as CanvasExportUnit;
  return { value: Number(parsed.scale.slice(0, -1)), unit };
}

/** Arrow keys step to the next whole number, or by 0.25 below 1x. */
export function stepExportScale(scale: string, direction: 1 | -1): string {
  const { value, unit } = readExportScale(scale);
  if (unit !== "x") return `${Math.max(1, Math.trunc(value) + direction)}${unit}`;
  const quarter = 0.25;
  const next =
    direction > 0
      ? value < 1
        ? Math.floor(value / quarter) * quarter + quarter
        : Math.floor(value) + 1
      : value <= 1
        ? Math.ceil(value / quarter) * quarter - quarter
        : Math.ceil(value) - 1;
  return `${Math.max(quarter, next)}x`;
}

/** The factor that turns the node's box into the output size, inside the pixel budget. */
export function exportScaleFactor(
  box: { width: number; height: number },
  scale: string,
): number {
  const width = Math.max(1, box.width);
  const height = Math.max(1, box.height);
  const { value, unit } = readExportScale(scale);
  const requested =
    unit === "x"
      ? value
      : unit === "w"
        ? value / width
        : unit === "h"
          ? value / height
          : value / Math.min(width, height);
  const byArea = Math.min(requested, Math.sqrt(MAX_EXPORT_PIXELS / (width * height)));
  return Math.min(byArea, MAX_EXPORT_SIDE / width, MAX_EXPORT_SIDE / height);
}

export function exportOutputSize(
  box: { width: number; height: number },
  scale: string,
): { width: number; height: number } {
  const factor = exportScaleFactor(box, scale);
  return {
    width: Math.max(1, Math.round(Math.max(1, box.width) * factor)),
    height: Math.max(1, Math.round(Math.max(1, box.height) * factor)),
  };
}

export const defaultExportSuffix = (scale: string) => (scale === "1x" ? "" : `@${scale}`);

/** Spaces are trimmed and collapsed in the suffix field. */
export const normalizeExportSuffix = (suffix: string) => suffix.trim().replace(/\s+/g, " ");

/**
 * The suffix after a size change: 1x clears it, an empty suffix leaving 1x gets the new
 * size, and the old size inside a suffix is replaced. A custom suffix survives.
 */
export function suffixAfterScaleChange(previous: string, next: string, suffix: string): string {
  if (next === "1x") return "";
  if (previous === "1x" && suffix === "") return `@${next}`;
  return suffix.includes(previous) ? suffix.replace(previous, next) : suffix;
}

/** The size expression stored on a row (legacy `scale`/`width`/`height` still read). */
export function rowExportSize(
  row: Pick<CanvasExportRow, "format" | "size" | "scale" | "width" | "height">,
): string {
  if (normalizeExportFormat(row.format) === "pdf") return "1x";
  if (typeof row.size === "string") {
    const parsed = parseExportScale(row.size);
    if ("scale" in parsed) return parsed.scale;
  }
  const width = parsePositiveInt(row.width);
  if (width !== null) return `${width}w`;
  const height = parsePositiveInt(row.height);
  if (height !== null) return `${height}h`;
  if (typeof row.scale === "number" && Number.isFinite(row.scale) && row.scale > 0) {
    const parsed = parseExportScale(`${row.scale}x`);
    if ("scale" in parsed) return parsed.scale;
  }
  return "1x";
}

/** The file suffix for a row: stored when set, else derived from the size. */
export function rowExportSuffix(row: CanvasExportRow): string {
  if (row.suffix !== undefined && row.suffix !== null) {
    return normalizeExportSuffix(String(row.suffix));
  }
  return defaultExportSuffix(rowExportSize(row));
}

/** Size changes keep the suffix in step unless it was customized. PDF rows stay 1x. */
export function withExportScale(entry: CanvasExportRow, scale: string): CanvasExportRow {
  if (normalizeExportFormat(entry.format) === "pdf") return entry;
  const { scale: _scale, width: _width, height: _height, ...rest } = entry;
  const previous = rowExportSize(entry);
  const suffix = suffixAfterScaleChange(previous, scale, rowExportSuffix(entry));
  return { ...rest, size: scale, suffix };
}

/** PDF rows are always 1x; switching to PDF drops a suffix that only named the size. */
export function withExportFormat(entry: CanvasExportRow, format: ExportFormat): CanvasExportRow {
  const { scale: _scale, width: _width, height: _height, ...rest } = entry;
  if (format !== "pdf") {
    const { quality: _quality, ...withoutQuality } = rest;
    return { ...withoutQuality, format };
  }
  const currentSize = rowExportSize(entry);
  const currentSuffix = rowExportSuffix(entry);
  return {
    ...rest,
    format,
    size: "1x",
    suffix: currentSuffix === defaultExportSuffix(currentSize) ? "" : currentSuffix,
    ...(entry.quality ? { quality: entry.quality } : {}),
  };
}

/**
 * Rows after `+`: the first unused of 1x, 2x and 3x (else 3x), in the first row's format,
 * inserted on top, except that 1x under a lone 2x row goes below it.
 */
export function addExportEntry(
  entries: readonly CanvasExportRow[],
  preferred: ExportFormat,
): CanvasExportRow[] {
  const first = entries[0];
  if (!first) return [defaultExportEntry(preferred)];
  const used = new Set(entries.map((entry) => rowExportSize(entry)));
  const scale = ["1x", "2x", "3x"].find((candidate) => !used.has(candidate)) ?? "3x";
  const firstFormat = normalizeExportFormat(first.format) ?? preferred;
  const added =
    firstFormat === "pdf"
      ? defaultExportEntry("pdf")
      : { format: firstFormat, size: scale, suffix: defaultExportSuffix(scale) };
  return entries.length === 1 && rowExportSize(first) === "2x" && rowExportSize(added) === "1x"
    ? [first, added]
    : [added, ...entries];
}

const sameEntry = (a: CanvasExportRow, b: CanvasExportRow) =>
  normalizeExportFormat(a.format) === normalizeExportFormat(b.format) &&
  rowExportSize(a) === rowExportSize(b) &&
  rowExportSuffix(a) === rowExportSuffix(b) &&
  (a.quality ?? "high") === (b.quality ?? "high") &&
  (a.colorSpace ?? "srgb") === (b.colorSpace ?? "srgb");

export const sameExportEntries = (
  a: readonly CanvasExportRow[],
  b: readonly CanvasExportRow[],
) => a.length === b.length && a.every((entry, index) => sameEntry(entry, b[index]!));

/** What the section shows for several nodes: nothing, their shared rows, or "mixed". */
export function exportRowsState(
  lists: readonly (readonly CanvasExportRow[] | undefined)[],
):
  | { kind: "empty" }
  | { kind: "rows"; entries: readonly CanvasExportRow[] }
  | { kind: "mixed"; first: readonly CanvasExportRow[] } {
  const rows = lists.map((list) => list ?? []);
  if (rows.every((list) => list.length === 0)) return { kind: "empty" };
  const [first = []] = rows;
  return rows.every((list) => sameExportEntries(list, first))
    ? { kind: "rows", entries: first }
    : { kind: "mixed", first: rows.find((list) => list.length > 0)! };
}

// ---------------------------------------------------------------------------
// Row normalization
// ---------------------------------------------------------------------------

function parsePositiveInt(raw: unknown): number | null {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    return Math.min(MAX_EXPORT_SIDE, Math.trunc(raw));
  }
  if (typeof raw === "string" && raw.trim()) {
    const value = Number.parseFloat(raw);
    if (!Number.isFinite(value) || value <= 0) return null;
    return Math.min(MAX_EXPORT_SIDE, Math.trunc(value));
  }
  return null;
}

function normalizeColorSpace(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const value = raw.trim().toLowerCase();
  if (value === "srgb") return "srgb";
  if (value === "display-p3" || value === "p3") return "display-p3";
  return undefined;
}

function legacyRowSize(raw: CanvasExportRow): string {
  const width = parsePositiveInt(raw.width);
  if (width !== null) return `${width}w`;
  const height = parsePositiveInt(raw.height);
  if (height !== null) return `${height}h`;
  if (typeof raw.scale === "number" && Number.isFinite(raw.scale) && raw.scale > 0) {
    const parsed = parseExportScale(`${raw.scale}x`);
    if ("scale" in parsed) return parsed.scale;
  }
  return "1x";
}

export interface ExportRowNormalization {
  row?: CanvasExportRow;
  error?: string;
}

/** Validates and normalizes one export row. Legacy numeric scales become size strings. */
export function normalizeExportRow(raw: CanvasExportRow): ExportRowNormalization {
  const format = normalizeExportFormat(raw.format);
  if (!format) {
    return { error: `Unsupported export format "${raw.format}"` };
  }
  const row: CanvasExportRow = { format };
  const rawSize =
    raw.size !== undefined && raw.size !== null ? String(raw.size).trim() : "";
  if (rawSize) {
    const parsed = parseExportScale(rawSize);
    if ("error" in parsed) {
      return {
        error:
          parsed.error === "zero"
            ? "Size must be greater than zero"
            : `Size "${rawSize}" must be a number with an optional x, w, h or p unit`,
      };
    }
    row.size = format === "pdf" ? "1x" : parsed.scale;
  } else {
    row.size = format === "pdf" ? "1x" : legacyRowSize(raw);
  }
  if (raw.suffix !== undefined && raw.suffix !== null) {
    const suffix = normalizeExportSuffix(String(raw.suffix)).slice(0, 60);
    // Strip characters that are invalid in file names.
    if (/[\\/:*?"<>|\u0000-\u001f]/.test(suffix)) {
      return { error: "Suffix contains characters that are not allowed in file names" };
    }
    row.suffix = suffix;
  } else {
    row.suffix = format === "pdf" ? "" : defaultExportSuffix(row.size);
  }
  const colorSpace = normalizeColorSpace(raw.colorSpace);
  if (colorSpace) row.colorSpace = colorSpace;
  if (raw.quality !== undefined && raw.quality !== null && raw.quality !== "") {
    const quality = String(raw.quality).trim().toLowerCase();
    if (formatSupportsQuality(format)) {
      if (format === "pdf") {
        if (quality !== "low" && quality !== "medium" && quality !== "high") {
          return { error: `Quality "${raw.quality}" must be low, medium or high` };
        }
      } else if (!parseQualityValue(quality)) {
        return { error: `Quality "${raw.quality}" must be low, medium, high or 1–100` };
      }
      row.quality = quality;
    }
  }
  return { row };
}

export interface ExportRowsValidation {
  ok: boolean;
  rows: CanvasExportRow[];
  error?: string;
}

/** Normalizes a list of export rows, reporting the first invalid entry. */
export function normalizeExportRows(raw: readonly CanvasExportRow[]): ExportRowsValidation {
  if (raw.length > EXPORT_MAX_ROWS) {
    return {
      ok: false,
      rows: [],
      error: `At most ${EXPORT_MAX_ROWS} export rows are allowed`,
    };
  }
  const rows: CanvasExportRow[] = [];
  for (const entry of raw) {
    const normalized = normalizeExportRow(entry);
    if (normalized.error || !normalized.row) {
      return { ok: false, rows: [], error: normalized.error ?? "Invalid export row" };
    }
    rows.push(normalized.row);
  }
  return { ok: true, rows };
}

export function exportRowsEqual(
  a: readonly CanvasExportRow[],
  b: readonly CanvasExportRow[],
): boolean {
  return sameExportEntries(a, b);
}

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

export interface ExportDimensions {
  width: number;
  height: number;
  scale: number;
}

/** PDF quality levels: High is lossless at 2x, Medium/Low are JPEG at 1.5x/1x. */
export const PDF_QUALITY_SETTINGS: Record<
  CanvasExportQuality,
  { scale: number; jpegQuality: number | null }
> = {
  high: { scale: 2, jpegQuality: null },
  medium: { scale: 1.5, jpegQuality: 0.8 },
  low: { scale: 1, jpegQuality: 0.6 },
};

/** Normalizes a PDF row's quality to low, medium or high (default high). */
export function normalizePdfQuality(raw: string | null | undefined): CanvasExportQuality {
  const value = (raw ?? "").trim().toLowerCase();
  return value === "low" || value === "medium" || value === "high" ? value : "high";
}

/**
 * Resolves output pixel dimensions for a row against a base frame size.
 * Raster rows use their size expression inside the pixel budget; PDF rows
 * ignore the size and use their quality level's scale. Results are clamped
 * to `maxSide` when given.
 */
export function resolveExportDimensions(
  row: Pick<CanvasExportRow, "format" | "quality" | "size" | "scale" | "width" | "height">,
  base: { width: number; height: number },
  maxSide?: number,
): ExportDimensions {
  const baseWidth = Math.max(1, base.width);
  const baseHeight = Math.max(1, base.height);
  const format = normalizeExportFormat(row.format) ?? "png";
  let scale: number;
  if (format === "pdf") {
    scale = PDF_QUALITY_SETTINGS[normalizePdfQuality(row.quality)].scale;
  } else {
    scale = exportScaleFactor({ width: baseWidth, height: baseHeight }, rowExportSize(row));
  }
  let width = Math.max(1, Math.round(baseWidth * scale));
  let height = Math.max(1, Math.round(baseHeight * scale));
  if (maxSide && maxSide > 0) {
    const longest = Math.max(width, height);
    if (longest > maxSide) {
      const factor = maxSide / longest;
      width = Math.max(1, Math.floor(width * factor));
      height = Math.max(1, Math.floor(height * factor));
      scale *= factor;
    }
  }
  return { width, height, scale };
}

const QUALITY_NAMED: Record<string, number> = {
  low: 0.6,
  medium: 0.8,
  high: 0.92,
};

/** Parses a quality token (`low`/`medium`/`high`, 0–1 or 1–100) to 0..1. */
export function parseQualityValue(raw: string | null | undefined): number | null {
  if (raw == null) return null;
  const value = raw.trim().toLowerCase();
  if (!value) return null;
  if (value in QUALITY_NAMED) return QUALITY_NAMED[value];
  const numeric = Number.parseFloat(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  const normalized = numeric > 1 ? numeric / 100 : numeric;
  if (normalized <= 0 || normalized > 1) return null;
  return Math.round(Math.min(1, Math.max(0.01, normalized)) * 100) / 100;
}

/**
 * Canvas encoder quality for a raster row; undefined means lossless. PDF rows
 * use `PDF_QUALITY_SETTINGS` instead of a single JPEG quality.
 */
export function resolveExportQuality(
  row: Pick<CanvasExportRow, "format" | "quality">,
): number | undefined {
  const format = normalizeExportFormat(row.format);
  if (!format || !formatSupportsQuality(format) || format === "pdf") return undefined;
  const parsed = parseQualityValue(row.quality);
  if (parsed !== null) return parsed;
  return format === "jpg" ? 0.92 : 0.9;
}

/** Effective color space for a row given whether the engine supports P3. */
export function resolveExportColorSpace(
  row: Pick<CanvasExportRow, "colorSpace">,
  supportsDisplayP3: boolean,
): "srgb" | "display-p3" {
  const normalized = normalizeColorSpace(row.colorSpace);
  return normalized === "display-p3" && supportsDisplayP3 ? "display-p3" : "srgb";
}

// ---------------------------------------------------------------------------
// File names and labels
// ---------------------------------------------------------------------------

const EXPORT_LABEL_TEXT_LENGTH = 20;

/** A text layer's export label: its first 20 characters, then an ellipsis. */
export function textExportLabel(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > EXPORT_LABEL_TEXT_LENGTH
    ? `${flat.slice(0, EXPORT_LABEL_TEXT_LENGTH).trimEnd()}…`
    : flat;
}

/** Safe file stem: control characters and path characters removed or replaced. */
export function exportFileStem(title: string, fallback = "Export"): string {
  const cleaned = [...title]
    .filter((char) => char.charCodeAt(0) > 0x1f && char !== "\u007f")
    .join("")
    .replace(/[/\\:*?"<>|]/g, "_")
    .replace(/^\.+/, "")
    .trim()
    .slice(0, 80);
  return cleaned || fallback;
}

/** `<label><suffix>.<ext>`, with leading dots stripped and path separators replaced. */
export function exportFileName(label: string, suffix: string, format: string): string {
  const normalized = normalizeExportFormat(format);
  const extension = normalized ? extensionForExportFormat(normalized) : format;
  return `${exportFileStem(`${label}${suffix}`)}.${extension}`;
}

/** Builds the download file name for one stored row. */
export function exportFileNameForRow(
  title: string,
  row: CanvasExportRow,
  fallback = "Export",
): string {
  const format = normalizeExportFormat(row.format) ?? "png";
  return exportFileName(exportFileStem(title, fallback), rowExportSuffix(row), format);
}

// ---------------------------------------------------------------------------
// Combined PDF
// ---------------------------------------------------------------------------

const QUALITY_RANK: Record<CanvasExportQuality, number> = { low: 0, medium: 1, high: 2 };

/** A combined PDF uses the best quality set on any of the nodes' PDF rows (default High). */
export function combinedPdfQuality(
  lists: readonly (readonly CanvasExportRow[] | undefined)[],
): CanvasExportQuality {
  const qualities = lists
    .flatMap((list) => list ?? [])
    .filter((entry) => normalizeExportFormat(entry.format) === "pdf")
    .map((entry) => normalizePdfQuality(entry.quality));
  if (qualities.length === 0) return "high";
  return qualities.reduce((best, quality) =>
    QUALITY_RANK[quality] > QUALITY_RANK[best] ? quality : best,
  );
}

type Box = { x: number; y: number; width: number; height: number };

/**
 * Combined-PDF page order: rows top to bottom, then left to right. A node joins a row when
 * it overlaps the row's first node vertically by at least 15% of the smaller height.
 */
export function combinedPdfOrder<T extends { box: Box }>(nodes: readonly T[]): T[] {
  const sized = nodes
    .filter((node) => node.box.width > 0 && node.box.height > 0)
    .sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
  const rows: T[][] = [];
  for (const node of sized) {
    const row = rows[rows.length - 1];
    const head = row?.[0];
    if (row && head) {
      const overlap =
        Math.min(head.box.y + head.box.height, node.box.y + node.box.height) -
        Math.max(head.box.y, node.box.y);
      if (overlap >= 0.15 * Math.min(head.box.height, node.box.height)) {
        row.push(node);
        continue;
      }
    }
    rows.push([node]);
  }
  return rows.flatMap((row) => [...row].sort((a, b) => a.box.x - b.box.x));
}

// ---------------------------------------------------------------------------
// Stored rows
// ---------------------------------------------------------------------------

export function rowsForFrame(
  settings: Record<string, CanvasExportRow[]> | undefined,
  frameId: string,
): CanvasExportRow[] {
  const rows = settings?.[exportKeyForFrame(frameId)];
  return rows && rows.length > 0 ? rows : [...DEFAULT_EXPORT_ROWS];
}

export function rowsForLayer(
  settings: Record<string, CanvasExportRow[]> | undefined,
  frameId: string,
  layerId: string,
): CanvasExportRow[] {
  const rows =
    settings?.[exportKeyForLayer(frameId, layerId)] ??
    settings?.[exportKeyForFrame(frameId)];
  return rows && rows.length > 0 ? rows : [...DEFAULT_EXPORT_ROWS];
}

/**
 * Returns a copy of `settings` with `rows` stored for `key`. An empty list
 * removes the key so the frame falls back to defaults.
 */
export function setExportRowsForKey(
  settings: Record<string, CanvasExportRow[]> | undefined,
  key: string,
  rows: readonly CanvasExportRow[],
): Record<string, CanvasExportRow[]> {
  const next: Record<string, CanvasExportRow[]> = { ...(settings ?? {}) };
  if (rows.length === 0) {
    delete next[key];
    return next;
  }
  next[key] = rows.map((row) => ({ ...row }));
  return next;
}
