// Export orchestration for the Design Canvas editor: resolves work assets for
// off-screen rendering, measures layer crops and downloads/copies results.

import { canvasAssetUrl, canvasGetAsset } from "../model/canvasApi";
import { imageDataUrl } from "../model/canvasAssets";
import {
  PDF_QUALITY_SETTINGS,
  exportFileName,
  exportScaleFactor,
  isPdfExportFormat,
  isRasterExportFormat,
  isSvgExportFormat,
  normalizeExportFormat,
  normalizePdfQuality,
  resolveExportColorSpace,
  resolveExportQuality,
  rowExportSuffix,
  type CanvasExportQuality,
} from "../model/canvasExportSettings";
import type { CanvasExportRow, DesignFrame } from "../model/types";
import {
  copyPngBlobToClipboard,
  cropForLayerBox,
  downloadBlob,
  measureCanvasFrameLayers,
  rasterizeCanvasFrame,
  serializeCanvasFrameSvg,
  supportsDisplayP3,
  type CanvasCropRect,
  type CanvasRasterResult,
} from "./canvasExport";
import { serializeCanvasFramePdf, serializeCanvasFramesPdf } from "./canvasPdfScene";

export interface FrameExportRequest {
  workId: string;
  frame: DesignFrame;
  row: CanvasExportRow;
  /** Numeric scale factor; ignored when `size` is set (or for PDF rows). */
  scale?: number;
  /** Size expression such as `2x`, `512w`, `512h` or `1080p`. */
  size?: string;
  layerId?: string | null;
}

export interface FrameExportResolvers {
  resolveAsset: (assetId: string) => string;
  resolveAssetDataUrl: (assetId: string) => Promise<string | null>;
}

export function frameExportResolvers(workId: string): FrameExportResolvers {
  return {
    resolveAsset: (assetId: string) => canvasAssetUrl(assetId),
    resolveAssetDataUrl: async (assetId: string) => {
      const payload = await canvasGetAsset(workId, assetId);
      if (!payload?.asset || !payload.dataBase64) return null;
      return imageDataUrl(payload.asset.mimeType, payload.dataBase64);
    },
  };
}

/** Resolves a layer crop box for a single-layer export request. */
async function resolveExportCrop(
  request: FrameExportRequest,
  resolvers: FrameExportResolvers,
): Promise<CanvasCropRect | null> {
  if (!request.layerId) return null;
  const measured = await measureCanvasFrameLayers(request.frame, {
    layerIds: [request.layerId],
    resolveAsset: resolvers.resolveAsset,
  });
  const box = measured[0]?.box;
  if (!box) throw new Error("The selected layer could not be measured");
  return cropForLayerBox(box);
}

/** Renders one export row for a frame (or a single layer crop). */
export async function rasterizeFrameExport(
  request: FrameExportRequest,
): Promise<CanvasRasterResult> {
  const format = normalizeExportFormat(request.row.format);
  if (!format || !isRasterExportFormat(format)) {
    throw new Error(`Unsupported export format: ${request.row.format}`);
  }
  const resolvers = frameExportResolvers(request.workId);
  const crop = await resolveExportCrop(request, resolvers);
  const base = crop
    ? { width: crop.width, height: crop.height }
    : { width: request.frame.width, height: request.frame.height };
  const scale = request.size
    ? exportScaleFactor(base, request.size)
    : (request.scale ?? 1);
  return rasterizeCanvasFrame(request.frame, {
    format,
    scale,
    quality: resolveExportQuality(request.row),
    colorSpace: resolveExportColorSpace(request.row, supportsDisplayP3()),
    crop,
    resolveAsset: resolvers.resolveAsset,
    resolveAssetDataUrl: resolvers.resolveAssetDataUrl,
  });
}

export interface CanvasSvgExportResult {
  blob: Blob;
  width: number;
  height: number;
  mimeType: "image/svg+xml";
  format: "svg";
  scale: number;
}

/** Serializes a frame (or a single layer crop) to an SVG document. */
export async function exportFrameSvg(
  request: FrameExportRequest,
): Promise<CanvasSvgExportResult> {
  const resolvers = frameExportResolvers(request.workId);
  const crop = await resolveExportCrop(request, resolvers);
  const result = await serializeCanvasFrameSvg(request.frame, {
    crop,
    resolveAsset: resolvers.resolveAsset,
    resolveAssetDataUrl: resolvers.resolveAssetDataUrl,
  });
  const blob = new Blob([result.svg], { type: "image/svg+xml" });
  return {
    blob,
    width: result.width,
    height: result.height,
    mimeType: "image/svg+xml",
    format: "svg",
    scale: 1,
  };
}

export interface CanvasPdfExportResult {
  blob: Blob;
  width: number;
  height: number;
  mimeType: "application/pdf";
  format: "pdf";
  scale: number;
  mode: "vector" | "raster";
  textRuns?: number;
  rasterFallbacks?: number;
}

/**
 * Renders a frame (or a single layer crop) to a single-page PDF. PDF rows use
 * their quality level (High lossless 2x, Medium 1.5x, Low 1x); the row's size
 * expression is ignored.
 */
export async function exportFramePdf(
  request: FrameExportRequest,
): Promise<CanvasPdfExportResult> {
  const resolvers = frameExportResolvers(request.workId);
  const crop = await resolveExportCrop(request, resolvers);
  const settings =
    PDF_QUALITY_SETTINGS[normalizePdfQuality(request.row.quality)];
  const result = await serializeCanvasFramePdf(request.frame, {
    crop,
    scale: settings.scale,
    quality: settings.jpegQuality,
    resolveAsset: resolvers.resolveAsset,
    resolveAssetDataUrl: resolvers.resolveAssetDataUrl,
  });
  const blob = new Blob([result.pdf], { type: "application/pdf" });
  return {
    blob,
    width: result.width,
    height: result.height,
    mimeType: "application/pdf",
    format: "pdf",
    scale: settings.scale,
    mode: result.mode,
    textRuns: result.textRuns,
    rasterFallbacks: result.rasterFallbacks,
  };
}

/** Renders and downloads a frame or layer crop with a derived file name. */
export async function downloadFrameExport(
  request: FrameExportRequest,
): Promise<CanvasRasterResult | CanvasSvgExportResult | CanvasPdfExportResult> {
  const format = normalizeExportFormat(request.row.format);
  const result =
    format && isSvgExportFormat(format)
      ? await exportFrameSvg(request)
      : format && isPdfExportFormat(format)
        ? await exportFramePdf(request)
        : await rasterizeFrameExport(request);
  const filename = exportFileName(
    request.frame.title || "Frame",
    rowExportSuffix(request.row),
    format ?? "png",
  );
  downloadBlob(result.blob, filename);
  return result;
}

export interface CombinedPdfRequest {
  workId: string;
  /** Frames in page order (already sorted by `combinedPdfOrder`). */
  frames: readonly DesignFrame[];
  quality: CanvasExportQuality;
}

export interface CanvasCombinedPdfResult extends CanvasPdfExportResult {
  pageCount: number;
  filename: string;
}

/** Renders and downloads one multi-page PDF with a page per frame. */
export async function downloadCombinedPdf(
  request: CombinedPdfRequest,
): Promise<CanvasCombinedPdfResult> {
  if (request.frames.length === 0) {
    throw new Error("There are no frames to export");
  }
  const resolvers = frameExportResolvers(request.workId);
  const settings =
    PDF_QUALITY_SETTINGS[normalizePdfQuality(request.quality)];
  const result = await serializeCanvasFramesPdf(
    request.frames.map((frame) => ({ frame })),
    {
      scale: settings.scale,
      quality: settings.jpegQuality,
      resolveAsset: resolvers.resolveAsset,
      resolveAssetDataUrl: resolvers.resolveAssetDataUrl,
    },
  );
  const blob = new Blob([result.pdf], { type: "application/pdf" });
  const label =
    request.frames.length === 1
      ? request.frames[0]!.title || "Frame"
      : "Combined";
  const filename = exportFileName(label, "", "pdf");
  downloadBlob(blob, filename);
  return {
    blob,
    width: result.width,
    height: result.height,
    mimeType: "application/pdf",
    format: "pdf",
    scale: settings.scale,
    mode: result.mode,
    pageCount: result.pageCount,
    textRuns: result.textRuns,
    rasterFallbacks: result.rasterFallbacks,
    filename,
  };
}

/** Renders the frame (or layer crop) as PNG and copies it to the clipboard. */
export async function copyFrameExportPng(
  request: FrameExportRequest,
): Promise<CanvasRasterResult> {
  const result = await rasterizeFrameExport({
    ...request,
    row: { format: "png" },
    size: undefined,
    scale: 1,
  });
  await copyPngBlobToClipboard(result.blob);
  return result;
}
