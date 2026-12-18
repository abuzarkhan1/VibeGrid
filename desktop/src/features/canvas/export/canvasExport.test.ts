import { describe, expect, it, vi } from "vitest";
import {
  MEASURE_STYLE_PROPERTIES,
  buildRasterPdf,
  cropForLayerBox,
  detectAvifExportSupport,
  fallbackAssetUrl,
  isDataUrl,
  measureCanvasFrameLayers,
  resolveRasterSize,
  supportsDisplayP3,
  waitForFrameReady,
} from "./canvasExport";
import type { DesignFrame } from "../model/types";

const frame: DesignFrame = {
  id: "frame-1",
  title: "Frame",
  x: 0,
  y: 0,
  width: 240,
  height: 180,
  revision: 1,
  layers: {
    roots: ["box"],
    nodes: [
      {
        type: "element",
        id: "box",
        tag: "div",
        attributes: {},
        children: [],
      },
    ],
  },
};

describe("measurement constants", () => {
  it("exposes 49 unique computed style properties", () => {
    expect(MEASURE_STYLE_PROPERTIES).toHaveLength(49);
    expect(new Set(MEASURE_STYLE_PROPERTIES).size).toBe(49);
    expect(MEASURE_STYLE_PROPERTIES).toContain("display");
    expect(MEASURE_STYLE_PROPERTIES).toContain("font-size");
    expect(MEASURE_STYLE_PROPERTIES).toContain("background-color");
  });

  it("returns no measurements without a DOM", async () => {
    expect(await measureCanvasFrameLayers(frame)).toEqual([]);
  });

  it("reports no Display P3 or AVIF support without a DOM", async () => {
    expect(supportsDisplayP3()).toBe(false);
    expect(await detectAvifExportSupport()).toBe(false);
  });
});

describe("resolveRasterSize", () => {
  it("scales the full frame by default", () => {
    expect(resolveRasterSize(frame)).toEqual({
      width: 240,
      height: 180,
      scale: 1,
      crop: { x: 0, y: 0, width: 240, height: 180 },
    });
    expect(resolveRasterSize(frame, { scale: 2 })).toMatchObject({
      width: 480,
      height: 360,
      scale: 2,
    });
  });

  it("clamps crops to the frame bounds", () => {
    expect(
      resolveRasterSize(frame, { crop: { x: 20, y: 30, width: 100, height: 50 }, scale: 2 }),
    ).toEqual({
      width: 200,
      height: 100,
      scale: 2,
      crop: { x: 20, y: 30, width: 100, height: 50 },
    });
    const overflow = resolveRasterSize(frame, {
      crop: { x: 200, y: 150, width: 100, height: 100 },
    });
    expect(overflow.crop).toEqual({ x: 200, y: 150, width: 40, height: 30 });
    expect(overflow.width).toBe(40);
    expect(overflow.height).toBe(30);
  });

  it("keeps the scale and clamps maxSide", () => {
    expect(resolveRasterSize(frame, { scale: 100 }).scale).toBe(100);
    const limited = resolveRasterSize(frame, { scale: 4, maxSide: 500 });
    expect(limited.width).toBe(500);
    expect(limited.height).toBe(375);
    expect(limited.scale).toBeCloseTo(4 * (500 / 960), 4);
  });
});

describe("PDF builder", () => {
  function decode(bytes: Uint8Array): string {
    return new TextDecoder("latin1").decode(bytes);
  }

  it("writes a single-page PDF with an embedded JPEG image", () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
    const pdf = buildRasterPdf(jpeg, 240, 180);
    const text = decode(pdf);
    expect(text.startsWith("%PDF-1.4\n")).toBe(true);
    expect(text).toContain("/MediaBox [0 0 240 180]");
    expect(text).toContain("/Width 240 /Height 180");
    expect(text).toContain("/Filter /DCTDecode");
    expect(text).toContain(`/Length ${jpeg.length}`);
    expect(text).toContain("q 240 0 0 180 0 0 cm /Im0 Do Q");
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);

    // Every xref offset points at the matching `n 0 obj` header.
    const xrefStart = text.lastIndexOf("\nxref\n") + 1;
    expect(xrefStart).toBeGreaterThan(0);
    const startxref = Number(/startxref\n(\d+)/.exec(text)?.[1]);
    expect(startxref).toBe(xrefStart);
    const entries = text.slice(xrefStart).split("\n").slice(3, 8);
    for (let id = 1; id <= 5; id += 1) {
      const entry = entries[id - 1];
      expect(entry).toHaveLength(19);
      const offset = Number(entry.slice(0, 10));
      expect(text.slice(offset, offset + `${id} 0 obj`.length)).toBe(`${id} 0 obj`);
    }

    // Binary JPEG bytes survive intact inside the stream.
    const streamStart = text.indexOf("stream\n", text.indexOf("5 0 obj")) + "stream\n".length;
    expect(Array.from(pdf.slice(streamStart, streamStart + jpeg.length))).toEqual(
      Array.from(jpeg),
    );
  });

  it("rejects empty image data", () => {
    expect(() => buildRasterPdf(new Uint8Array(), 10, 10)).toThrow("empty");
  });
});

describe("crop and url helpers", () => {
  it("rounds layer boxes into crop rects", () => {
    expect(cropForLayerBox({ x: 12.4, y: 20.6, width: 99.6, height: 0.2 })).toEqual({
      x: 12,
      y: 21,
      width: 100,
      height: 1,
    });
  });

  it("detects data urls and builds fallback asset urls", () => {
    expect(isDataUrl("data:image/png;base64,AAAA")).toBe(true);
    expect(isDataUrl("vibegridcanvas://asset")).toBe(false);
    expect(fallbackAssetUrl("asset-1")).toBe("vibegridcanvas://asset-1");
  });
});

describe("waitForFrameReady", () => {
  it("falls back to a timer when requestAnimationFrame never fires", async () => {
    const original = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = (() => 0) as typeof requestAnimationFrame;
    vi.useFakeTimers();
    try {
      let settled = false;
      const pending = waitForFrameReady({} as HTMLElement, 10).then(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(150);
      await pending;
      expect(settled).toBe(true);
    } finally {
      vi.useRealTimers();
      if (original === undefined) {
        delete (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame;
      } else {
        globalThis.requestAnimationFrame = original;
      }
    }
  });
});
