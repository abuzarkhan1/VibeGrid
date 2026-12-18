import { describe, expect, it } from "vitest";
import {
  DEFAULT_EXPORT_ROWS,
  EXPORT_MAX_ROWS,
  EXPORT_PRESETS,
  PDF_QUALITY_SETTINGS,
  addExportEntry,
  combinedPdfOrder,
  combinedPdfQuality,
  defaultExportEntry,
  exportFileName,
  exportFileNameForRow,
  exportKeyForFrame,
  exportKeyForLayer,
  exportOutputSize,
  exportRowsEqual,
  exportRowsState,
  exportRowSuffix,
  exportScaleFactor,
  exportFileStem,
  extensionForExportFormat,
  formatSupportsQuality,
  isPdfExportFormat,
  isRasterExportFormat,
  isSvgExportFormat,
  mimeTypeForExportFormat,
  normalizeExportFormat,
  normalizeExportRow,
  normalizeExportRows,
  normalizeExportSuffix,
  normalizePdfQuality,
  parseExportKey,
  parseExportScale,
  parseQualityValue,
  resolveExportColorSpace,
  resolveExportDimensions,
  resolveExportQuality,
  rowExportSize,
  rowExportSuffix,
  rowsForFrame,
  rowsForLayer,
  setExportRowsForKey,
  stepExportScale,
  suffixAfterScaleChange,
  textExportLabel,
  withExportFormat,
  withExportScale,
  type CanvasExportQuality,
} from "./canvasExportSettings";
import type { CanvasExportRow } from "./types";

describe("export keys", () => {
  it("builds and parses frame and layer keys", () => {
    expect(exportKeyForFrame("f1")).toBe("frame:f1");
    expect(exportKeyForLayer("f1", "l2")).toBe("layer:f1:l2");
    expect(parseExportKey("frame:f1")).toEqual({ kind: "frame", frameId: "f1" });
    expect(parseExportKey("layer:f1:l2")).toEqual({
      kind: "layer",
      frameId: "f1",
      layerId: "l2",
    });
    expect(parseExportKey("frame:")).toBeNull();
    expect(parseExportKey("layer:f1")).toBeNull();
    expect(parseExportKey("bogus")).toBeNull();
  });
});

describe("format helpers", () => {
  it("normalizes formats and maps MIME types", () => {
    expect(normalizeExportFormat("PNG")).toBe("png");
    expect(normalizeExportFormat("jpeg")).toBe("jpg");
    expect(normalizeExportFormat("pdf")).toBe("pdf");
    expect(normalizeExportFormat("avif")).toBe("avif");
    expect(normalizeExportFormat("bmp")).toBeNull();
    expect(mimeTypeForExportFormat("png")).toBe("image/png");
    expect(mimeTypeForExportFormat("jpg")).toBe("image/jpeg");
    expect(mimeTypeForExportFormat("webp")).toBe("image/webp");
    expect(mimeTypeForExportFormat("avif")).toBe("image/avif");
    expect(extensionForExportFormat("jpg")).toBe("jpg");
    expect(extensionForExportFormat("pdf")).toBe("pdf");
    expect(extensionForExportFormat("avif")).toBe("avif");
    expect(formatSupportsQuality("png")).toBe(false);
    expect(formatSupportsQuality("jpg")).toBe(true);
    expect(formatSupportsQuality("webp")).toBe(true);
    expect(formatSupportsQuality("avif")).toBe(true);
    expect(formatSupportsQuality("pdf")).toBe(true);
    expect(normalizeExportFormat("SVG")).toBe("svg");
    expect(extensionForExportFormat("svg")).toBe("svg");
    expect(formatSupportsQuality("svg")).toBe(false);
    expect(isSvgExportFormat("svg")).toBe(true);
    expect(isSvgExportFormat("png")).toBe(false);
    expect(isPdfExportFormat("pdf")).toBe(true);
    expect(isPdfExportFormat("png")).toBe(false);
    expect(isRasterExportFormat("avif")).toBe(true);
    expect(isRasterExportFormat("pdf")).toBe(false);
    expect(isRasterExportFormat("svg")).toBe(false);
    expect(EXPORT_PRESETS.some((preset) => preset.id === "svg")).toBe(true);
    expect(EXPORT_PRESETS.some((preset) => preset.id === "pdf")).toBe(true);
    expect(EXPORT_PRESETS.some((preset) => preset.id === "avif")).toBe(true);
  });

  it("parses quality tokens", () => {
    expect(parseQualityValue("low")).toBe(0.6);
    expect(parseQualityValue("medium")).toBe(0.8);
    expect(parseQualityValue("high")).toBe(0.92);
    expect(parseQualityValue("0.75")).toBe(0.75);
    expect(parseQualityValue("75")).toBe(0.75);
    expect(parseQualityValue("0")).toBeNull();
    expect(parseQualityValue("loud")).toBeNull();
    expect(resolveExportQuality({ format: "png" })).toBeUndefined();
    expect(resolveExportQuality({ format: "jpg" })).toBe(0.92);
    expect(resolveExportQuality({ format: "pdf" })).toBeUndefined();
    expect(resolveExportQuality({ format: "webp", quality: "low" })).toBe(0.6);
    expect(resolveExportQuality({ format: "avif" })).toBe(0.9);
    expect(normalizePdfQuality("medium")).toBe("medium");
    expect(normalizePdfQuality("LOW")).toBe("low");
    expect(normalizePdfQuality("80")).toBe("high");
    expect(normalizePdfQuality(undefined)).toBe("high");
  });

  it("resolves color space support", () => {
    expect(resolveExportColorSpace({ colorSpace: "display-p3" }, true)).toBe("display-p3");
    expect(resolveExportColorSpace({ colorSpace: "display-p3" }, false)).toBe("srgb");
    expect(resolveExportColorSpace({}, true)).toBe("srgb");
    expect(resolveExportColorSpace({ colorSpace: "p3" }, true)).toBe("display-p3");
  });
});

describe("export sizes", () => {
  it("reads the Size field", () => {
    expect(parseExportScale("2")).toEqual({ scale: "2x" });
    expect(parseExportScale(" 1.5X ")).toEqual({ scale: "1.5x" });
    expect(parseExportScale("512px")).toEqual({ scale: "512w" });
    expect(parseExportScale("512.9h")).toEqual({ scale: "512h" });
    expect(parseExportScale("1080p")).toEqual({ scale: "1080p" });
    expect(parseExportScale("0x")).toEqual({ error: "zero" });
    expect(parseExportScale("0.4w")).toEqual({ error: "zero" });
    expect(parseExportScale("big")).toEqual({ error: "invalid" });
  });

  it("steps by whole numbers, and by quarters below 1x", () => {
    expect(stepExportScale("1.5x", 1)).toBe("2x");
    expect(stepExportScale("1x", -1)).toBe("0.75x");
    expect(stepExportScale("0.25x", -1)).toBe("0.25x");
    expect(stepExportScale("512w", 1)).toBe("513w");
  });

  it("keeps the output sizes and caps", () => {
    const board = { width: 300, height: 200 };
    expect(exportOutputSize(board, "512w")).toEqual({ width: 512, height: 341 });
    expect(exportOutputSize(board, "512h")).toEqual({ width: 768, height: 512 });
    expect(exportOutputSize(board, "720p")).toEqual({ width: 1080, height: 720 });
    expect(exportOutputSize(board, "1.5x")).toEqual({ width: 450, height: 300 });
    expect(exportOutputSize({ width: 24, height: 24 }, "0x")).toEqual({ width: 24, height: 24 });
    expect(exportOutputSize({ width: 252, height: 24 }, "100x")).toEqual({
      width: 16000,
      height: 1524,
    });
    expect(exportScaleFactor({ width: 240, height: 180 }, "2x")).toBe(2);
  });

  it("reads sizes from rows and legacy numeric fields", () => {
    expect(rowExportSize({ format: "png", size: "512w" })).toBe("512w");
    expect(rowExportSize({ format: "png", scale: 2 })).toBe("2x");
    expect(rowExportSize({ format: "png", width: 320 })).toBe("320w");
    expect(rowExportSize({ format: "png", height: 90 })).toBe("90h");
    expect(rowExportSize({ format: "png" })).toBe("1x");
    expect(rowExportSize({ format: "pdf", size: "2x" })).toBe("1x");
    expect(rowExportSuffix({ format: "png", size: "2x" })).toBe("@2x");
    expect(rowExportSuffix({ format: "png", size: "2x", suffix: "" })).toBe("");
    expect(rowExportSuffix({ format: "png", size: "2x", suffix: "-thumb" })).toBe("-thumb");
  });
});

describe("export rows", () => {
  const png = (size: string, suffix = size === "1x" ? "" : `@${size}`): CanvasExportRow => ({
    format: "png",
    size,
    suffix,
  });

  it("adds the first unused of 1x, 2x and 3x on top, 1x below a lone 2x", () => {
    expect(addExportEntry([], "jpg")).toEqual([{ format: "jpg", size: "2x", suffix: "@2x" }]);
    expect(addExportEntry([], "pdf")).toEqual([{ format: "pdf", size: "1x", suffix: "" }]);
    expect(addExportEntry([png("2x")], "png")).toEqual([png("2x"), png("1x")]);
    expect(addExportEntry([png("1x"), png("2x")], "png")).toEqual([
      png("3x"),
      png("1x"),
      png("2x"),
    ]);
    expect(addExportEntry([png("1x"), png("2x"), png("3x")], "png")[0]).toEqual(png("3x"));
    expect(defaultExportEntry("pdf")).toEqual({ format: "pdf", size: "1x", suffix: "" });
    expect(defaultExportEntry("png")).toEqual({ format: "png", size: "2x", suffix: "@2x" });
  });

  it("keeps the suffix in step with the size unless it was customized", () => {
    expect(withExportScale(png("2x"), "3x").suffix).toBe("@3x");
    expect(withExportScale(png("2x"), "1x").suffix).toBe("");
    expect(withExportScale(png("1x"), "512w").suffix).toBe("@512w");
    expect(withExportScale(png("2x", "-retina"), "3x").suffix).toBe("-retina");
    expect(suffixAfterScaleChange("2x", "3x", "@2x")).toBe("@3x");
    expect(suffixAfterScaleChange("1x", "512w", "")).toBe("@512w");
    expect(normalizeExportSuffix("  @2x   web ")).toBe("@2x web");
  });

  it("forces PDF rows to 1x and drops a suffix that only named the size", () => {
    expect(withExportFormat(png("2x"), "pdf")).toEqual({ format: "pdf", size: "1x", suffix: "" });
    expect(withExportFormat(png("2x", "-print"), "pdf").suffix).toBe("-print");
    expect(withExportScale({ format: "pdf", size: "1x", suffix: "" }, "2x").size).toBe("1x");
    expect(withExportFormat({ format: "jpg", size: "2x", suffix: "@2x", quality: "high" }, "png")).toEqual({
      format: "png",
      size: "2x",
      suffix: "@2x",
    });
  });

  it("shows shared rows, nothing, or mixed for several nodes", () => {
    expect(exportRowsState([undefined, []])).toEqual({ kind: "empty" });
    expect(exportRowsState([[png("2x")], [png("2x")]])).toEqual({
      kind: "rows",
      entries: [png("2x")],
    });
    expect(exportRowsState([undefined, [png("2x")]])).toEqual({
      kind: "mixed",
      first: [png("2x")],
    });
  });
});

describe("row normalization", () => {
  it("normalizes valid rows and migrates legacy scales", () => {
    expect(
      normalizeExportRow({ format: "JPEG", size: "2x", suffix: "@2x", quality: "80" }),
    ).toEqual({
      row: { format: "jpg", size: "2x", suffix: "@2x", quality: "80" },
    });
    expect(normalizeExportRow({ format: "png", width: 320.4 }).row).toEqual({
      format: "png",
      size: "320w",
      suffix: "@320w",
    });
    expect(normalizeExportRow({ format: "png", scale: 2 }).row).toEqual({
      format: "png",
      size: "2x",
      suffix: "@2x",
    });
    expect(normalizeExportRow({ format: "png", height: 90 }).row).toEqual({
      format: "png",
      size: "90h",
      suffix: "@90h",
    });
    expect(normalizeExportRow({ format: "pdf", size: "2x" }).row).toEqual({
      format: "pdf",
      size: "1x",
      suffix: "",
    });
    // Quality is dropped for formats that do not support it.
    expect(normalizeExportRow({ format: "png", quality: "high" }).row).toEqual({
      format: "png",
      size: "1x",
      suffix: "",
    });
  });

  it("rejects invalid rows", () => {
    expect(normalizeExportRow({ format: "bmp" }).error).toContain("Unsupported");
    expect(normalizeExportRow({ format: "png", suffix: "a/b" }).error).toContain("Suffix");
    expect(normalizeExportRow({ format: "jpg", quality: "loud" }).error).toContain("Quality");
    expect(normalizeExportRow({ format: "pdf", quality: "80" }).error).toContain("Quality");
    expect(normalizeExportRow({ format: "png", size: "0x" }).error).toBe(
      "Size must be greater than zero",
    );
    expect(normalizeExportRow({ format: "png", size: "big" }).error).toContain("Size");
    expect(normalizeExportRows(new Array(EXPORT_MAX_ROWS + 1).fill({ format: "png" })).ok).toBe(
      false,
    );
    expect(normalizeExportRows([{ format: "png" }, { format: "nope" }]).ok).toBe(false);
    expect(normalizeExportRows([{ format: "png", size: "2x" }])).toEqual({
      ok: true,
      rows: [{ format: "png", size: "2x", suffix: "@2x" }],
    });
  });

  it("compares rows and provides presets", () => {
    expect(
      exportRowsEqual(
        [{ format: "png", size: "1x", suffix: "" }],
        [{ format: "png", scale: 1 }],
      ),
    ).toBe(true);
    expect(exportRowsEqual([{ format: "png", size: "1x" }], [{ format: "jpg", size: "1x" }])).toBe(
      false,
    );
    for (const preset of EXPORT_PRESETS) {
      expect(normalizeExportRows(preset.rows).ok).toBe(true);
    }
    expect(DEFAULT_EXPORT_ROWS).toEqual([{ format: "png", size: "2x", suffix: "@2x" }]);
  });
});

describe("dimension resolution", () => {
  it("scales from the base size with size expressions", () => {
    expect(resolveExportDimensions({ format: "png", size: "2x" }, { width: 240, height: 180 })).toEqual({
      width: 480,
      height: 360,
      scale: 2,
    });
    expect(resolveExportDimensions({ format: "png", size: "512w" }, { width: 240, height: 180 })).toEqual({
      width: 512,
      height: 384,
      scale: 512 / 240,
    });
    expect(resolveExportDimensions({ format: "png", size: "1080p" }, { width: 240, height: 180 })).toEqual({
      width: 1440,
      height: 1080,
      scale: 6,
    });
    expect(resolveExportDimensions({ format: "png" }, { width: 240, height: 180 })).toEqual({
      width: 240,
      height: 180,
      scale: 1,
    });
  });

  it("honours legacy width/height and maxSide", () => {
    expect(
      resolveExportDimensions({ format: "png", width: 480 }, { width: 240, height: 180 }),
    ).toEqual({ width: 480, height: 360, scale: 2 });
    expect(
      resolveExportDimensions({ format: "png", height: 90 }, { width: 240, height: 180 }),
    ).toEqual({ width: 120, height: 90, scale: 0.5 });
    const clamped = resolveExportDimensions(
      { format: "png", size: "4x" },
      { width: 240, height: 180 },
      500,
    );
    expect(clamped.width).toBe(500);
    expect(clamped.height).toBe(375);
    expect(clamped.scale).toBeCloseTo(4 * (500 / 960), 4);
  });

  it("uses PDF quality levels for PDF rows and ignores the size", () => {
    expect(PDF_QUALITY_SETTINGS).toEqual({
      high: { scale: 2, jpegQuality: null },
      medium: { scale: 1.5, jpegQuality: 0.8 },
      low: { scale: 1, jpegQuality: 0.6 },
    });
    expect(
      resolveExportDimensions({ format: "pdf", size: "4x", quality: "high" }, { width: 240, height: 180 }),
    ).toEqual({ width: 480, height: 360, scale: 2 });
    expect(
      resolveExportDimensions({ format: "pdf", quality: "medium" }, { width: 240, height: 180 }),
    ).toEqual({ width: 360, height: 270, scale: 1.5 });
    expect(
      resolveExportDimensions({ format: "pdf", quality: "low" }, { width: 240, height: 180 }),
    ).toEqual({ width: 240, height: 180, scale: 1 });
  });
});

const pdf = (quality: CanvasExportQuality): CanvasExportRow => ({
  format: "pdf",
  size: "1x",
  suffix: "",
  quality,
});

const box = (id: string, x: number, y: number, height = 100) => ({
  id,
  box: { x, y, width: 100, height },
});

describe("files", () => {
  it("names files <label><suffix>.<ext> and shortens text labels", () => {
    expect(exportFileName("Sign in", "@2x", "png")).toBe("Sign in@2x.png");
    expect(exportFileName("..Hero/CTA\\x", "", "pdf")).toBe("Hero_CTA_x.pdf");
    expect(exportFileName("", "", "jpg")).toBe("Export.jpg");
    expect(exportFileStem("   ", "fallback")).toBe("fallback");
    expect(exportFileNameForRow("Hero", { format: "png", size: "2x", suffix: "@2x" })).toBe(
      "Hero@2x.png",
    );
    expect(exportFileNameForRow("Hero", { format: "jpg", size: "1x", suffix: "-small" })).toBe(
      "Hero-small.jpg",
    );
    expect(textExportLabel("  Build   anything with your agents ")).toBe("Build anything with…");
  });

  it("orders combined PDF pages by rows, then left to right", () => {
    const order = combinedPdfOrder([
      box("below", 0, 300),
      box("right", 200, 10),
      box("left", 0, 0),
      box("empty", 0, 0, 0),
      box("barely", 400, 90),
    ]).map((node) => node.id);
    // "barely" overlaps the first row by 10%, under the 15% threshold.
    expect(order).toEqual(["left", "right", "barely", "below"]);
  });

  it("uses the best PDF quality set on any node", () => {
    expect(combinedPdfQuality([[pdf("low")], [pdf("medium")], [{ format: "png", size: "2x" }]])).toBe(
      "medium",
    );
    expect(combinedPdfQuality([undefined])).toBe("high");
  });
});

describe("stored rows", () => {
  it("reads defaults and writes per-key rows", () => {
    expect(rowsForFrame(undefined, "f1")).toEqual([...DEFAULT_EXPORT_ROWS]);
    expect(rowsForLayer(undefined, "f1", "l1")).toEqual([...DEFAULT_EXPORT_ROWS]);
    const settings = { [exportKeyForFrame("f1")]: [{ format: "png", size: "2x", suffix: "@2x" }] };
    expect(rowsForFrame(settings, "f1")).toEqual([{ format: "png", size: "2x", suffix: "@2x" }]);
    expect(rowsForLayer(settings, "f1", "l1")).toEqual([{ format: "png", size: "2x", suffix: "@2x" }]);
    const custom = setExportRowsForKey(settings, exportKeyForLayer("f1", "l1"), [
      { format: "webp", size: "1x", suffix: "" },
    ]);
    expect(rowsForLayer(custom, "f1", "l1")).toEqual([{ format: "webp", size: "1x", suffix: "" }]);
    expect(custom[exportKeyForFrame("f1")]).toEqual([{ format: "png", size: "2x", suffix: "@2x" }]);
    const removed = setExportRowsForKey(custom, exportKeyForLayer("f1", "l1"), []);
    expect(removed[exportKeyForLayer("f1", "l1")]).toBeUndefined();
    // Input rows are copied.
    const rows = [{ format: "png" as const }];
    const stored = setExportRowsForKey(undefined, "frame:x", rows);
    rows[0].format = "jpg" as never;
    expect(stored["frame:x"]).toEqual([{ format: "png" }]);
  });
});
