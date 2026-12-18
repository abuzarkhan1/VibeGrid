import fs from "node:fs";
import { expect, test, type Page } from "@playwright/test";

interface MockCall {
  cmd: string;
  args: Record<string, any>;
}

async function stubClipboard(page: Page) {
  await page.addInitScript(() => {
    const store = { text: "", image: false };
    (window as unknown as { __clip: typeof store }).__clip = store;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          store.text = text;
        },
        readText: async () => store.text,
        write: async (items: unknown[]) => {
          store.image = items.length > 0;
        },
      },
    });
    (window as unknown as { ClipboardItem: unknown }).ClipboardItem = class {
      parts: unknown;
      constructor(parts: unknown) {
        this.parts = parts;
      }
    };
  });
}

async function openEditor(page: Page) {
  await page.goto("/tests/browser/canvas-export.html");
  await expect(page.locator('[data-canvas-frame-view="frame-1"]')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const host = document.querySelector(
          '[data-canvas-frame-shadow="frame-1"]',
        ) as HTMLElement | null;
        return Boolean(host?.shadowRoot?.querySelector('[data-vc-layer="card"]'));
      }),
    )
    .toBe(true);
}

async function calls(page: Page): Promise<MockCall[]> {
  return page.evaluate(
    () => (window as unknown as { __canvasCalls: MockCall[] }).__canvasCalls,
  );
}

async function callsOf(page: Page, cmd: string) {
  return (await calls(page)).filter((call) => call.cmd === cmd);
}

async function selectFrameRow(page: Page, frameId = "frame-1") {
  await page.locator(`[data-canvas-frame-row="${frameId}"]`).click();
  await expect(page.locator(`[data-canvas-frame-view="${frameId}"]`)).toHaveAttribute(
    "data-canvas-frame-selected",
    "",
  );
}

async function openExportDialog(page: Page) {
  await page.locator("[data-canvas-export-open]").click();
  await expect(page.locator("[data-canvas-export-dialog]")).toBeVisible();
}

async function exportAndSample(page: Page, samples: Array<[number, number]>) {
  const downloadPromise = page.waitForEvent("download");
  await page.locator('[data-export-row-run="0"]').click();
  const download = await downloadPromise;
  const filePath = await download.path();
  if (!filePath) throw new Error("missing download path");
  const base64 = fs.readFileSync(filePath).toString("base64");
  const result = await page.evaluate(
    async ({ data, points }) => {
      const image = new Image();
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error("image decode failed"));
        image.src = `data:image/png;base64,${data}`;
      });
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("missing 2d context");
      context.drawImage(image, 0, 0);
      return {
        width: image.naturalWidth,
        height: image.naturalHeight,
        pixels: points.map(([x, y]) =>
          Array.from(context.getImageData(x, y, 1, 1).data),
        ),
      };
    },
    { data: base64, points: samples },
  );
  return { filename: download.suggestedFilename(), ...result };
}

async function exportSettings(page: Page): Promise<Record<string, any[]>> {
  return page.evaluate(
    () =>
      (window as unknown as { __canvasWork: any }).__canvasWork.pages[0]
        .exportSettings ?? {},
  );
}

test("exports a frame as PNG at a custom size and persists export rows", async ({
  page,
}) => {
  await openEditor(page);
  await selectFrameRow(page);
  await openExportDialog(page);

  await expect(page.locator("[data-export-target]")).toHaveText(
    "Frame · Landing · 240×180",
  );
  await expect(page.locator("[data-export-row]")).toHaveCount(1);
  // New rows default to 2x with the @2x suffix.
  await expect(page.locator('[data-export-dimensions="0"]')).toHaveText(
    "480×360 px",
  );
  await expect(page.locator('[data-export-row-field="format"]')).toHaveValue("png");
  await expect(page.locator('[data-export-row-field="size"]')).toHaveValue("2x");

  // Invalid and zero sizes show a local error and do not persist anything.
  const size = page.locator('[data-export-row-field="size"]');
  await size.fill("abc");
  await size.press("Enter");
  await expect(page.locator('[data-export-row] [role=alert]')).toHaveText(
    "Size must be a number, optionally followed by x, w, h or p (e.g. 2x, 512w, 1080p)",
  );
  expect(await callsOf(page, "canvas_layout")).toHaveLength(0);
  await expect(page.locator('[data-export-dimensions="0"]')).toHaveText(
    "480×360 px",
  );
  await size.fill("0x");
  await size.press("Enter");
  await expect(page.locator('[data-export-row] [role=alert]')).toHaveText(
    "Size must be greater than zero",
  );
  expect(await callsOf(page, "canvas_layout")).toHaveLength(0);
  await expect(size).toHaveValue("2x");

  // A valid size updates the dimensions, keeps the suffix in step and
  // persists the row through layout.
  await size.fill("1");
  await size.press("Enter");
  await expect(page.locator('[data-export-dimensions="0"]')).toHaveText(
    "240×180 px",
  );
  await expect.poll(async () => (await callsOf(page, "canvas_layout")).length).toBe(1);
  let layouts = await callsOf(page, "canvas_layout");
  expect(layouts[0].args.input.exportSettings).toEqual({
    "frame:frame-1": [{ format: "png", size: "1x", suffix: "" }],
  });
  await size.fill("2");
  await size.press("Enter");
  await expect(page.locator('[data-export-dimensions="0"]')).toHaveText(
    "480×360 px",
  );
  await expect.poll(async () => (await callsOf(page, "canvas_layout")).length).toBe(2);
  layouts = await callsOf(page, "canvas_layout");
  expect(layouts[1].args.input.exportSettings).toEqual({
    "frame:frame-1": [{ format: "png", size: "2x", suffix: "@2x" }],
  });
  await expect.poll(() => exportSettings(page)).toEqual({
    "frame:frame-1": [{ format: "png", size: "2x", suffix: "@2x" }],
  });

  // Exporting downloads a PNG with rendered pixels at the scaled size.
  const result = await exportAndSample(page, [
    [60, 60],
    [10, 10],
    [350, 170],
  ]);
  expect(result.filename).toBe("Landing@2x.png");
  expect(result.width).toBe(480);
  expect(result.height).toBe(360);
  expect(result.pixels[0]).toEqual([16, 32, 48, 255]);
  expect(result.pixels[1][3]).toBe(0);
  expect(result.pixels[2]).toEqual([16, 32, 48, 255]);
  await expect(page.locator("[data-canvas-toast]")).toContainText(
    "Exported Landing@2x.png",
  );
  await expect(page.locator('[data-export-row-run="0"]')).toHaveText("Export");

  // Presets replace the rows; per-row format, quality and suffix persist.
  await page.locator('[data-export-preset="png-1x-2x"]').click();
  await expect(page.locator("[data-export-row]")).toHaveCount(2);
  await expect(page.locator('[data-export-dimensions="1"]')).toHaveText(
    "480×360 px",
  );
  const secondFormat = page.locator(
    '[data-export-row="1"] [data-export-row-field="format"]',
  );
  await secondFormat.selectOption("jpg");
  const quality = page.locator(
    '[data-export-row="1"] [data-export-row-field="quality"]',
  );
  await expect(quality).toHaveValue("high");
  await quality.selectOption("medium");
  const suffix = page.locator(
    '[data-export-row="1"] [data-export-row-field="suffix"]',
  );
  await suffix.fill("@web");
  await suffix.press("Enter");
  await expect
    .poll(async () => (await exportSettings(page))["frame:frame-1"])
    .toEqual([
      { format: "png", size: "1x", suffix: "" },
      { format: "jpg", size: "2x", suffix: "@web", quality: "medium" },
    ]);

  // Add and remove rows: the added row picks the first unused size (3x) and
  // is inserted on top.
  await page.locator("[data-export-add-row]").click();
  await expect(page.locator("[data-export-row]")).toHaveCount(3);
  await expect(
    page.locator('[data-export-row="0"] [data-export-row-field="size"]'),
  ).toHaveValue("3x");
  await page.locator('[data-export-row-remove="0"]').click();
  await expect(page.locator("[data-export-row]")).toHaveCount(2);

  // Escape closes the dialog; reopening restores the persisted rows.
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-canvas-export-dialog]")).toHaveCount(0);
  await openExportDialog(page);
  await expect(page.locator("[data-export-row]")).toHaveCount(2);
  await expect(
    page.locator('[data-export-row="1"] [data-export-row-field="format"]'),
  ).toHaveValue("jpg");
  await expect(
    page.locator('[data-export-row="1"] [data-export-row-field="suffix"]'),
  ).toHaveValue("@web");

  // Layer-scoped export crops the output to the selected layer and stores its
  // rows under a layer key.
  await page.locator("[data-export-done]").click();
  await page.locator('[data-canvas-layer-row="title"]').click();
  await openExportDialog(page);
  await expect(page.locator("[data-export-target]")).toHaveText(
    "Layer · h1 · 240×180",
  );
  await page.locator('[data-export-preset="png-1x"]').click();
  await expect
    .poll(async () => Object.keys(await exportSettings(page)).sort())
    .toEqual(["frame:frame-1", "layer:frame-1:title"]);
  await expect
    .poll(async () => (await exportSettings(page))["layer:frame-1:title"])
    .toEqual([{ format: "png", size: "1x", suffix: "" }]);
  const cropped = await exportAndSample(page, [[150, 4]]);
  expect(cropped.filename).toBe("Landing.png");
  expect(cropped.width).toBeLessThan(240);
  expect(cropped.height).toBeLessThan(180);
  expect(cropped.pixels[0]).toEqual([16, 32, 48, 255]);
});

test("accepts width, height and shorter-side size expressions", async ({ page }) => {
  await openEditor(page);
  await selectFrameRow(page);
  await openExportDialog(page);

  const size = page.locator('[data-export-row-field="size"]');
  await size.fill("512w");
  await size.press("Enter");
  await expect(size).toHaveValue("512w");
  await expect(page.locator('[data-export-dimensions="0"]')).toHaveText(
    "512×384 px",
  );
  await expect
    .poll(() => exportSettings(page))
    .toEqual({
      "frame:frame-1": [{ format: "png", size: "512w", suffix: "@512w" }],
    });

  // Arrow keys step widths by whole pixels.
  await size.focus();
  await page.keyboard.press("ArrowDown");
  await expect(size).toHaveValue("511w");
  await expect(page.locator('[data-export-dimensions="0"]')).toHaveText(
    "511×383 px",
  );

  // The size presets menu offers the three groups of sizes.
  await page.locator("[data-export-size-presets]").click();
  await expect(page.locator("[data-export-size-menu]")).toBeVisible();
  await expect(page.locator("[data-export-scale-preset]")).toHaveCount(11);
  await page.locator('[data-export-scale-preset="1080p"]').click();
  await expect(page.locator("[data-export-size-menu]")).toHaveCount(0);
  await expect(size).toHaveValue("1080p");
  await expect(page.locator('[data-export-dimensions="0"]')).toHaveText(
    "1440×1080 px",
  );
  await page.locator("[data-export-size-presets]").click();
  await page.locator('[data-export-scale-preset="720p"]').click();
  await expect(size).toHaveValue("720p");
  await expect(page.locator('[data-export-dimensions="0"]')).toHaveText(
    "960×720 px",
  );
  await expect
    .poll(() => exportSettings(page))
    .toEqual({
      "frame:frame-1": [{ format: "png", size: "720p", suffix: "@720p" }],
    });

  // The exported PNG matches the shorter-side size expression.
  const result = await exportAndSample(page, [[10, 10]]);
  expect(result.filename).toBe("Landing@720p.png");
  expect(result.width).toBe(960);
  expect(result.height).toBe(720);

  // PDF rows lock the size at 1x and use their quality level instead.
  await page.locator('[data-export-row-field="format"]').selectOption("pdf");
  await expect(size).toBeDisabled();
  await expect(size).toHaveValue("1x");
  const quality = page.locator('[data-export-row-field="quality"]');
  await expect(quality).toHaveValue("high");
  await expect(page.locator('[data-export-dimensions="0"]')).toHaveText(
    "480×360 px",
  );
  await quality.selectOption("medium");
  await expect(page.locator('[data-export-dimensions="0"]')).toHaveText(
    "360×270 px",
  );
  await quality.selectOption("low");
  await expect(page.locator('[data-export-dimensions="0"]')).toHaveText(
    "240×180 px",
  );
  await expect
    .poll(() => exportSettings(page))
    .toEqual({
      "frame:frame-1": [{ format: "pdf", size: "1x", suffix: "", quality: "low" }],
    });
});

test("exports inline SVG layers inside a frame", async ({ page }) => {
  await openEditor(page);
  await selectFrameRow(page, "frame-svg");
  await openExportDialog(page);
  await expect(page.locator("[data-export-target]")).toHaveText(
    "Frame · Icon · 120×120",
  );
  await expect(page.locator('[data-export-dimensions="0"]')).toHaveText(
    "240×240 px",
  );
  const result = await exportAndSample(page, [
    [50, 50],
    [230, 230],
  ]);
  expect(result.filename).toBe("Icon@2x.png");
  expect(result.width).toBe(240);
  expect(result.height).toBe(240);
  // The rect fill (#e11d48) renders through the SVG namespace pipeline and
  // the frame background (#ffffff) fills the rest.
  expect(result.pixels[0]).toEqual([225, 29, 72, 255]);
  expect(result.pixels[1]).toEqual([255, 255, 255, 255]);
});

test("copies PNG and React or Tailwind code to the clipboard", async ({
  page,
}) => {
  await stubClipboard(page);
  await openEditor(page);
  await selectFrameRow(page);
  await openExportDialog(page);

  await page.locator("[data-export-copy-png]").click();
  await expect(page.locator("[data-canvas-toast]")).toContainText(
    "Copied PNG to clipboard",
  );
  expect(
    await page.evaluate(() => (window as unknown as { __clip: any }).__clip.image),
  ).toBe(true);
  await page.locator("[data-export-done]").click();
  await expect(page.locator("[data-canvas-export-dialog]")).toHaveCount(0);

  // Inspector copy actions use the backend code generator and the clipboard.
  if ((await page.locator("[data-canvas-inspector]").count()) === 0) {
    await page.locator("[data-canvas-inspector-toggle]").click();
  }
  await expect(page.locator("[data-canvas-inspector]")).toBeVisible();
  await page.locator('[data-inspector-button="export-copy-react"]').click();
  await expect(page.locator("[data-canvas-toast]").last()).toContainText(
    "Copied React code",
  );
  const reactClip = await page.evaluate(
    () => (window as unknown as { __clip: any }).__clip.text as string,
  );
  expect(reactClip).toContain("export default function Landing");
  expect(reactClip).toContain("Fixture title");
  let readCode = await callsOf(page, "canvas_read_code");
  expect(readCode).toHaveLength(1);
  expect(readCode[0].args.input).toMatchObject({
    pageId: "page-1",
    frameId: "frame-1",
    format: "react_inline",
  });

  await page.locator('[data-inspector-button="export-copy-tailwind"]').click();
  await expect(page.locator("[data-canvas-toast]").last()).toContainText(
    "Copied React + Tailwind code",
  );
  const tailwindClip = await page.evaluate(
    () => (window as unknown as { __clip: any }).__clip.text as string,
  );
  expect(tailwindClip).toContain("className=");
  readCode = await callsOf(page, "canvas_read_code");
  expect(readCode).toHaveLength(2);
  expect(readCode[1].args.input.format).toBe("tailwind");

  // Selecting a single layer scopes the code copy to that layer.
  await page.locator('[data-canvas-layer-row="title"]').click();
  await page.locator('[data-inspector-button="export-copy-react"]').click();
  await expect(page.locator("[data-canvas-toast]").last()).toContainText(
    "Copied React code",
  );
  readCode = await callsOf(page, "canvas_read_code");
  expect(readCode).toHaveLength(3);
  expect(readCode[2].args.input).toMatchObject({
    frameId: "frame-1",
    format: "react_inline",
    layerId: "title",
  });
  const layerClip = await page.evaluate(
    () => (window as unknown as { __clip: any }).__clip.text as string,
  );
  expect(layerClip).toContain("Fixture title");
  expect(layerClip).not.toContain("Body copy");

  // Copy PNG also works from the inspector's export section.
  await page.locator('[data-inspector-button="export-copy-png"]').click();
  await expect(page.locator("[data-canvas-toast]").last()).toContainText(
    "Copied PNG to clipboard",
  );
});

test("exports a frame as SVG with selectable text", async ({ page }) => {
  await openEditor(page);
  await selectFrameRow(page);
  await openExportDialog(page);

  await page.locator('[data-export-row-field="format"]').selectOption("svg");
  const downloadPromise = page.waitForEvent("download");
  await page.locator('[data-export-row-run="0"]').click();
  const download = await downloadPromise;
  const filePath = await download.path();
  if (!filePath) throw new Error("missing download path");
  const svg = fs.readFileSync(filePath, "utf8");
  expect(download.suggestedFilename()).toMatch(/\.svg$/);
  expect(svg).toContain("<svg xmlns=\"http://www.w3.org/2000/svg\"");
  expect(svg).toContain("<foreignObject");
  expect(svg).toContain("Fixture title");
  expect(svg).toContain("viewBox=");
});

test("exports a frame as PDF with quality levels and exposes AVIF when supported", async ({
  page,
}) => {
  await openEditor(page);
  await selectFrameRow(page);
  await openExportDialog(page);

  // PDF exports a vector page: shapes as path operators, text in base-14
  // fonts with WinAnsi encoding, and no raster page image for plain layers.
  // High quality renders at 2x.
  await page.locator('[data-export-row-field="format"]').selectOption("pdf");
  await expect(page.locator('[data-export-row-field="quality"]')).toHaveValue(
    "high",
  );
  await expect(page.locator('[data-export-row-field="size"]')).toHaveValue("1x");
  await expect(page.locator('[data-export-dimensions="0"]')).toHaveText(
    "480×360 px",
  );
  const pdfDownloadPromise = page.waitForEvent("download");
  await page.locator('[data-export-row-run="0"]').click();
  const pdfDownload = await pdfDownloadPromise;
  const pdfPath = await pdfDownload.path();
  if (!pdfPath) throw new Error("missing download path");
  const pdf = fs.readFileSync(pdfPath);
  const pdfText = pdf.toString("latin1");
  expect(pdfDownload.suggestedFilename()).toBe("Landing.pdf");
  expect(pdfText.startsWith("%PDF-1.4")).toBe(true);
  expect(pdfText).toContain("/MediaBox [0 0 480 360]");
  // The fixture inherits each engine's default serif/sans face (Chromium maps
  // it to Times, WebKit to Helvetica); both resolve to base-14 Type1 fonts.
  expect(pdfText).toContain("/Subtype /Type1");
  expect(pdfText).toMatch(
    /\/BaseFont \/(Times-Roman|Helvetica)\b/,
  );
  expect(pdfText).toMatch(
    /\/BaseFont \/(Times-Bold|Helvetica-Bold)\b/,
  );
  expect(pdfText).toContain("/Encoding /WinAnsiEncoding");
  expect(pdfText).toContain("BT");
  expect(pdfText).toContain("(Fixture title) Tj");
  expect(pdfText).toContain("(Body copy) Tj");
  // Card background #102030 drawn as a vector rectangle.
  expect(pdfText).toContain("0.063 0.125 0.188 rg");
  expect(pdfText).toContain("re f");
  expect(pdfText).not.toContain("/Subtype /Image");
  expect(pdfText).not.toContain("/Filter /DCTDecode");
  expect(pdfText.trimEnd().endsWith("%%EOF")).toBe(true);
  await expect(page.locator("[data-canvas-toast]").last()).toContainText(
    "Exported Landing.pdf",
  );

  // Medium quality renders at 1.5x; Low at 1x.
  await page.locator('[data-export-row-field="quality"]').selectOption("medium");
  const mediumPromise = page.waitForEvent("download");
  await page.locator('[data-export-row-run="0"]').click();
  const mediumPdf = fs.readFileSync((await (await mediumPromise).path()) ?? "");
  expect(mediumPdf.toString("latin1")).toContain("/MediaBox [0 0 360 270]");
  await page.locator('[data-export-row-field="quality"]').selectOption("low");
  const lowPromise = page.waitForEvent("download");
  await page.locator('[data-export-row-run="0"]').click();
  const lowPdf = fs.readFileSync((await (await lowPromise).path()) ?? "");
  expect(lowPdf.toString("latin1")).toContain("/MediaBox [0 0 240 180]");

  // AVIF is feature-detected: engines that can encode it get a real .avif
  // download, others show the option disabled with an explanation.
  const avifOption = page.locator(
    '[data-export-row-field="format"] option[value="avif"]',
  );
  if (await avifOption.isDisabled()) {
    await expect(avifOption).toContainText("AVIF (unsupported)");
  } else {
    await page.locator('[data-export-row-field="format"]').selectOption("avif");
    const avifDownloadPromise = page.waitForEvent("download");
    await page.locator('[data-export-row-run="0"]').click();
    const avifDownload = await avifDownloadPromise;
    const avifPath = await avifDownload.path();
    if (!avifPath) throw new Error("missing download path");
    const avif = fs.readFileSync(avifPath);
    expect(avifDownload.suggestedFilename()).toBe("Landing.avif");
    expect(avif.length).toBeGreaterThan(16);
    expect(avif.subarray(4, 8).toString("latin1")).toBe("ftyp");
    await expect(page.locator("[data-canvas-toast]").last()).toContainText(
      "Exported Landing.avif",
    );
  }

  // Inline SVG content is emitted as vector rectangles, still without a
  // raster image XObject.
  await page.locator("[data-export-done]").click();
  await page.locator("[data-canvas-viewport]").focus();
  await page.keyboard.press("Escape");
  await selectFrameRow(page, "frame-svg");
  await openExportDialog(page);
  await page.locator('[data-export-row-field="format"]').selectOption("pdf");
  const svgPdfPromise = page.waitForEvent("download");
  await page.locator('[data-export-row-run="0"]').click();
  const svgPdfDownload = await svgPdfPromise;
  const svgPdfPath = await svgPdfDownload.path();
  if (!svgPdfPath) throw new Error("missing download path");
  const svgPdfText = fs.readFileSync(svgPdfPath).toString("latin1");
  expect(svgPdfDownload.suggestedFilename()).toBe("Icon.pdf");
  expect(svgPdfText).toContain("/MediaBox [0 0 240 240]");
  // Frame background #ffffff and SVG rect fill #e11d48 as vector fills.
  expect(svgPdfText).toContain("1 1 1 rg 0 0 120 120 re f");
  expect(svgPdfText).toContain("0.882 0.114 0.282 rg");
  expect(svgPdfText).not.toContain("/Subtype /Image");
  expect(svgPdfText).not.toContain("/Filter /DCTDecode");
});

test("exports the page as one combined PDF in reading order", async ({ page }) => {
  await openEditor(page);
  await selectFrameRow(page);
  await openExportDialog(page);

  const combined = page.locator("[data-export-combined-pdf]");
  await expect(combined).toBeVisible();
  await expect(combined).toHaveText("Export combined PDF");
  const downloadPromise = page.waitForEvent("download");
  await combined.click();
  const download = await downloadPromise;
  const filePath = await download.path();
  if (!filePath) throw new Error("missing download path");
  const pdf = fs.readFileSync(filePath);
  const pdfText = pdf.toString("latin1");
  expect(download.suggestedFilename()).toBe("Combined.pdf");
  expect(pdfText.startsWith("%PDF-1.4")).toBe(true);
  expect(pdfText).toContain(
    "/Type /Pages /Kids [3 0 R 5 0 R 7 0 R 9 0 R] /Count 4",
  );
  // One page per frame, all in the top row ordered left to right; High
  // quality renders every page at 2x.
  const first = pdfText.indexOf("/MediaBox [0 0 480 360]");
  const second = pdfText.indexOf("/MediaBox [0 0 360 280]");
  const third = pdfText.indexOf("/MediaBox [0 0 240 240]");
  const fourth = pdfText.indexOf("/MediaBox [0 0 200 160]");
  expect(first).toBeGreaterThan(0);
  expect(second).toBeGreaterThan(first);
  expect(third).toBeGreaterThan(second);
  expect(fourth).toBeGreaterThan(third);
  expect(pdfText).toContain("(Fixture title) Tj");
  expect(pdfText.trimEnd().endsWith("%%EOF")).toBe(true);
  await expect(page.locator("[data-canvas-toast]").last()).toContainText(
    "Exported Combined.pdf",
  );
  await expect(page.locator('[data-export-row-run="0"]')).toHaveText("Export");
});

test("encodes raster fallback layers losslessly at high PDF quality", async ({
  page,
}) => {
  await openEditor(page);
  await selectFrameRow(page, "frame-shadow");
  await openExportDialog(page);
  await page.locator('[data-export-row-field="format"]').selectOption("pdf");

  // High quality renders at 2x with deflated RGB (lossless) fallback images.
  const highPromise = page.waitForEvent("download");
  await page.locator('[data-export-row-run="0"]').click();
  const highDownload = await highPromise;
  const highPath = await highDownload.path();
  if (!highPath) throw new Error("missing download path");
  const highText = fs.readFileSync(highPath).toString("latin1");
  expect(highDownload.suggestedFilename()).toBe("Shadow.pdf");
  expect(highText).toContain("/MediaBox [0 0 200 160]");
  expect(highText).toContain("/Subtype /Image");
  expect(highText).toContain("/Filter /FlateDecode");
  expect(highText).not.toContain("/Filter /DCTDecode");

  // Medium and Low quality recompress the fallback as JPEG at 1.5x and 1x.
  await page.locator('[data-export-row-field="quality"]').selectOption("medium");
  const mediumPromise = page.waitForEvent("download");
  await page.locator('[data-export-row-run="0"]').click();
  const mediumPath = await (await mediumPromise).path();
  if (!mediumPath) throw new Error("missing download path");
  const mediumText = fs.readFileSync(mediumPath).toString("latin1");
  expect(mediumText).toContain("/MediaBox [0 0 150 120]");
  expect(mediumText).toContain("/Filter /DCTDecode");
  expect(mediumText).not.toContain("/Filter /FlateDecode");
  await page.locator('[data-export-row-field="quality"]').selectOption("low");
  const lowPromise = page.waitForEvent("download");
  await page.locator('[data-export-row-run="0"]').click();
  const lowPath = await (await lowPromise).path();
  if (!lowPath) throw new Error("missing download path");
  const lowText = fs.readFileSync(lowPath).toString("latin1");
  expect(lowText).toContain("/MediaBox [0 0 100 80]");
  expect(lowText).toContain("/Filter /DCTDecode");
});
