import { describe, expect, it } from "vitest";
import {
  buildRasterPdf,
  buildVectorPdf,
  buildVectorPdfPages,
  encodePdfWinAnsi,
  jpegDimensions,
  parseCssColor,
  type VectorPdfPage,
} from "./canvasPdfVector";

function decode(bytes: Uint8Array): string {
  return new TextDecoder("latin1").decode(bytes);
}

function fakeJpeg(width: number, height: number): Uint8Array {
  return new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xc0,
    0x00,
    0x11,
    0x08,
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
    0xff,
    0xd9,
  ]);
}

function xrefEntries(text: string): { maxId: number; offsets: number[]; xrefStart: number } {
  const xrefStart = text.lastIndexOf("\nxref\n") + 1;
  expect(xrefStart).toBeGreaterThan(0);
  const startxref = Number(/startxref\n(\d+)/.exec(text)?.[1]);
  expect(startxref).toBe(xrefStart);
  const header = /^xref\n0 (\d+)\n/.exec(text.slice(xrefStart));
  const count = Number(header?.[1] ?? 0);
  const entries = text.slice(xrefStart).split("\n").slice(3, 2 + count);
  const offsets = entries.map((entry) => Number(entry.slice(0, 10)));
  return { maxId: count - 1, offsets, xrefStart };
}

describe("parseCssColor", () => {
  it("parses hex, rgb/rgba, color(srgb) and transparent", () => {
    expect(parseCssColor("#102030")).toEqual({
      r: 16 / 255,
      g: 32 / 255,
      b: 48 / 255,
      a: 1,
    });
    expect(parseCssColor("#fff")).toEqual({ r: 1, g: 1, b: 1, a: 1 });
    expect(parseCssColor("#00000080")?.a).toBeCloseTo(128 / 255, 5);
    const rgba = parseCssColor("rgba(255, 0, 0, 0.5)");
    expect(rgba).toMatchObject({ r: 1, g: 0, b: 0 });
    expect(rgba?.a).toBe(0.5);
    expect(parseCssColor("rgb(50% 25% 0%)")).toMatchObject({
      r: 0.5,
      g: 0.25,
      b: 0,
      a: 1,
    });
    const srgb = parseCssColor("color(srgb 1 0.5 0 / 50%)");
    expect(srgb).toMatchObject({ r: 1, g: 0.5, b: 0 });
    expect(srgb?.a).toBeCloseTo(0.5, 5);
    expect(parseCssColor("transparent")).toEqual({ r: 0, g: 0, b: 0, a: 0 });
    expect(parseCssColor("not-a-color")).toBeNull();
    expect(parseCssColor(null)).toBeNull();
  });
});

describe("jpegDimensions", () => {
  it("reads width and height from a SOF marker", () => {
    expect(jpegDimensions(fakeJpeg(3, 2))).toEqual({ width: 3, height: 2 });
    expect(jpegDimensions(new Uint8Array([1, 2, 3, 4]))).toBeNull();
  });
});

describe("encodePdfWinAnsi", () => {
  it("escapes parentheses, backslashes and non-ASCII characters", () => {
    expect(encodePdfWinAnsi("Hello (PDF) \\ café — “ok”")).toBe(
      "Hello \\(PDF\\) \\\\ caf\\351 \\227 \\223ok\\224",
    );
    expect(encodePdfWinAnsi("a\nb")).toBe("a b");
    expect(encodePdfWinAnsi("漢")).toBe("?");
  });
});

describe("buildVectorPdf", () => {
  const page: VectorPdfPage = {
    width: 200,
    height: 100,
    scale: 2,
    background: { r: 1, g: 1, b: 1, a: 1 },
    items: [
      {
        kind: "rect",
        x: 10,
        y: 20,
        width: 30,
        height: 40,
        fill: { r: 1, g: 0, b: 0, a: 1 },
        stroke: { r: 0, g: 0, b: 1, a: 1 },
        strokeWidth: 2,
      },
      {
        kind: "rect",
        x: 50,
        y: 10,
        width: 40,
        height: 30,
        radius: 8,
        fill: { r: 0, g: 0.5, b: 0, a: 0.5 },
      },
      {
        kind: "path",
        segments: [
          { op: "M", x: 0, y: 0 },
          { op: "L", x: 10, y: 0 },
          { op: "C", x1: 12, y1: 2, x2: 14, y2: 4, x: 16, y: 6 },
          { op: "Z" },
        ],
        fill: { r: 0.2, g: 0.3, b: 0.4, a: 1 },
        fillRule: "evenodd",
      },
      {
        kind: "text",
        text: "Hello (PDF) \\ café —",
        x: 12,
        y: 30,
        fontSize: 14,
        font: "helvetica-bold",
        color: { r: 17 / 255, g: 34 / 255, b: 51 / 255, a: 1 },
      },
      {
        kind: "image",
        x: 100,
        y: 40,
        width: 20,
        height: 10,
        data: fakeJpeg(3, 2),
      },
      {
        kind: "group",
        clip: { x: 0, y: 0, width: 100, height: 50, radius: 4 },
        items: [
          {
            kind: "text",
            text: "Clipped",
            x: 5,
            y: 20,
            fontSize: 10,
            font: "courier",
            color: { r: 0, g: 0, b: 0, a: 1 },
            opacity: 0.5,
          },
        ],
      },
    ],
  };

  it("writes a vector content stream with page scale, shapes, text and images", () => {
    const pdf = buildVectorPdf(page);
    const text = decode(pdf);
    expect(text.startsWith("%PDF-1.4\n")).toBe(true);
    expect(text).toContain("/MediaBox [0 0 400 200]");
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);

    // Scale CTM and page clip.
    expect(text).toContain("q\n2 0 0 2 0 0 cm\n0 0 200 100 re W n");
    // White page background.
    expect(text).toContain("1 1 1 rg 0 0 200 100 re f");
    // Rect fill and stroke with y flipped (100 - 20 - 40 = 40).
    expect(text).toContain("1 0 0 rg 10 40 30 40 re f");
    expect(text).toContain("0 0 1 RG 2 w 10 40 30 40 re S");
    // Rounded rect uses cubic curves; alpha 0.5 gets an ExtGState.
    expect(text).toContain("/GS1 gs");
    expect(text).toContain("0 0.5 0 rg");
    expect(text).toMatch(/ c h f/);
    // Path y flip: (0,0) -> (0,100), (10,0) -> (10,100), cubic y flipped.
    expect(text).toContain("0 100 m 10 100 l 12 98 14 96 16 94 c h");
    expect(text).toContain("f*");
    // Text uses Helvetica-Bold, WinAnsi escapes and a flipped baseline (100-30=70).
    expect(text).toContain("/F2 14 Tf");
    expect(text).toContain("1 0 0 1 12 70 Tm");
    expect(text).toContain("(Hello \\(PDF\\) \\\\ caf\\351 \\227) Tj");
    expect(text).toContain("/BaseFont /Helvetica-Bold");
    expect(text).toContain("/BaseFont /Courier");
    expect(text).toContain("/Encoding /WinAnsiEncoding");
    expect(text).not.toContain("/BaseFont /Helvetica ");
    // Image XObject with JPEG dimensions and intact bytes.
    expect(text).toContain("/XObject << /Im1 5 0 R >>");
    expect(text).toContain("/Width 3 /Height 2");
    expect(text).toContain("/Filter /DCTDecode");
    expect(text).toContain("20 0 0 10 100 50 cm /Im1 Do");
    const streamStart =
      text.indexOf("stream\n", text.indexOf("5 0 obj")) + "stream\n".length;
    expect(Array.from(pdf.slice(streamStart, streamStart + 21))).toEqual(
      Array.from(fakeJpeg(3, 2)),
    );
    // Group clip is a rounded path with W n.
    expect(text).toMatch(/W n\n/);
    expect(text).toContain("/ca 0.500 /CA 0.500");
    expect(text).toContain("/GS1 gs\nBT\n/F9 10 Tf");
    expect(text).toContain("(Clipped) Tj");
  });

  it("keeps xref offsets and object sizes consistent", () => {
    const pdf = buildVectorPdf(page);
    const text = decode(pdf);
    const { maxId, offsets } = xrefEntries(text);
    expect(maxId).toBe(5);
    expect(offsets).toHaveLength(5);
    for (let id = 1; id <= maxId; id += 1) {
      const offset = offsets[id - 1];
      expect(text.slice(offset, offset + `${id} 0 obj`.length)).toBe(
        `${id} 0 obj`,
      );
    }
    expect(text).toContain("/Size 6 /Root 1 0 R");
  });

  it("writes a minimal page without fonts, images or items", () => {
    const pdf = buildVectorPdf({ width: 10, height: 20, items: [] });
    const text = decode(pdf);
    expect(text).toContain("/MediaBox [0 0 10 20]");
    expect(text).toContain("/Resources << >>");
    expect(text).not.toContain("/Font");
    expect(text).not.toContain("/XObject");
    const { maxId, offsets } = xrefEntries(text);
    expect(maxId).toBe(4);
    expect(offsets).toHaveLength(4);
  });

  it("keeps the raster PDF builder working", () => {
    const jpeg = fakeJpeg(3, 2);
    const text = decode(buildRasterPdf(jpeg, 240, 180));
    expect(text).toContain("/MediaBox [0 0 240 180]");
    expect(text).toContain("/Filter /DCTDecode");
    expect(text).toContain("q 240 0 0 180 0 0 cm /Im0 Do Q");
  });

  it("writes one page per entry in a multi-page PDF", () => {
    const first: VectorPdfPage = {
      width: 240,
      height: 180,
      background: { r: 1, g: 1, b: 1, a: 1 },
      items: [
        {
          kind: "text",
          text: "First",
          x: 10,
          y: 20,
          fontSize: 12,
          font: "helvetica",
          color: { r: 0, g: 0, b: 0, a: 1 },
        },
      ],
    };
    const second: VectorPdfPage = {
      width: 120,
      height: 120,
      scale: 2,
      items: [
        {
          kind: "image",
          x: 0,
          y: 0,
          width: 40,
          height: 30,
          data: fakeJpeg(3, 2),
        },
      ],
    };
    const pdf = buildVectorPdfPages([first, second]);
    const text = decode(pdf);
    expect(text.startsWith("%PDF-1.4\n")).toBe(true);
    expect(text).toContain("/Type /Pages /Kids [3 0 R 5 0 R] /Count 2");
    expect(text).toContain("/MediaBox [0 0 240 180]");
    expect(text).toContain("/MediaBox [0 0 240 240]");
    expect(text).toContain("(First) Tj");
    // Page 1 uses objects 3/4, page 2 uses 5/6 and its image is object 7.
    expect(text).toContain("3 0 obj\n<< /Type /Page");
    expect(text).toContain("4 0 obj\n<< /Length");
    expect(text).toContain("5 0 obj\n<< /Type /Page");
    expect(text).toContain("6 0 obj\n<< /Length");
    expect(text).toContain("/Im1 7 0 R");
    expect(text).toContain("7 0 obj\n<< /Type /XObject /Subtype /Image");
    const { maxId, offsets } = xrefEntries(text);
    expect(maxId).toBe(7);
    for (let id = 1; id <= maxId; id += 1) {
      const offset = offsets[id - 1];
      expect(text.slice(offset, offset + `${id} 0 obj`.length)).toBe(`${id} 0 obj`);
    }
    expect(text).toContain("/Size 8 /Root 1 0 R");
    expect(() => buildVectorPdfPages([])).toThrow("at least one page");
  });

  it("embeds lossless FlateDecode images with explicit pixel dimensions", () => {
    const pdf = buildVectorPdf({
      width: 50,
      height: 40,
      items: [
        {
          kind: "image",
          x: 0,
          y: 0,
          width: 50,
          height: 40,
          data: new Uint8Array([1, 2, 3, 4]),
          encoding: "flate",
          pixelWidth: 10,
          pixelHeight: 8,
        },
      ],
    });
    const text = decode(pdf);
    expect(text).toContain("/Width 10 /Height 8");
    expect(text).toContain("/Filter /FlateDecode");
    expect(text).not.toContain("/Filter /DCTDecode");
    expect(text).toContain("/Length 4");
  });
});
