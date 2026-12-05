import { describe, expect, it } from "vitest";
import {
  MAX_PDF_ZOOM,
  MIN_PDF_ZOOM,
  classifyPdfError,
  clampPdfPage,
  clampPdfZoom,
  fitPdfZoom,
  isPdf,
  isPdfPath,
} from "./pdf";

const text = (value: string) => new TextEncoder().encode(value);
const bytes = (...values: number[]) => new Uint8Array(values);

describe("isPdf", () => {
  it("accepts the PDF header at the start of the bytes", () => {
    expect(isPdf(text("%PDF-1.7"))).toBe(true);
    expect(isPdf(text("%PDF-2.0\n"))).toBe(true);
  });

  it("refuses images, text and truncated headers", () => {
    expect(isPdf(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe(
      false,
    );
    expect(isPdf(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe(false);
    expect(isPdf(text("hello"))).toBe(false);
    expect(isPdf(text("%PDF"))).toBe(false);
    expect(isPdf(bytes())).toBe(false);
    // A header further in does not make the file a PDF for routing purposes.
    expect(isPdf(text("%%EOF\n%PDF-1.7"))).toBe(false);
  });
});

describe("isPdfPath", () => {
  it("recognizes the extension for cards that never see the bytes", () => {
    expect(isPdfPath("/w/spec.pdf")).toBe(true);
    expect(isPdfPath("/w/SPEC.PDF")).toBe(true);
    expect(isPdfPath("remote://env/repo/spec.pdf")).toBe(true);
    expect(isPdfPath("/w/spec.pdf.txt")).toBe(false);
    expect(isPdfPath("/w/.pdf/notes.txt")).toBe(false);
    expect(isPdfPath("/w/logo.svg")).toBe(false);
  });
});

describe("clampPdfPage", () => {
  it("keeps pages inside the document", () => {
    expect(clampPdfPage(1, 5)).toBe(1);
    expect(clampPdfPage(3, 5)).toBe(3);
    expect(clampPdfPage(5, 5)).toBe(5);
    expect(clampPdfPage(0, 5)).toBe(1);
    expect(clampPdfPage(9, 5)).toBe(5);
  });

  it("sanitizes values that cannot name a page", () => {
    expect(clampPdfPage(Number.NaN, 5)).toBe(1);
    expect(clampPdfPage(Number.POSITIVE_INFINITY, 5)).toBe(1);
    expect(clampPdfPage(2.7, 5)).toBe(2);
    expect(clampPdfPage(3, 0)).toBe(1);
  });
});

describe("clampPdfZoom", () => {
  it("holds the zoom between the readable bounds", () => {
    expect(MIN_PDF_ZOOM).toBe(0.25);
    expect(MAX_PDF_ZOOM).toBe(4);
    expect(clampPdfZoom(1)).toBe(1);
    expect(clampPdfZoom(0.1)).toBe(MIN_PDF_ZOOM);
    expect(clampPdfZoom(10)).toBe(MAX_PDF_ZOOM);
  });

  it("falls back to actual size for values that cannot scale", () => {
    expect(clampPdfZoom(Number.NaN)).toBe(1);
    expect(clampPdfZoom(Number.NEGATIVE_INFINITY)).toBe(1);
  });
});

describe("fitPdfZoom", () => {
  it("scales a page to the width on offer", () => {
    expect(fitPdfZoom(1200, 600)).toBe(2);
    expect(fitPdfZoom(600, 600)).toBe(1);
    expect(fitPdfZoom(300, 600)).toBe(0.5);
  });

  it("stays inside the zoom bounds and ignores unmeasured widths", () => {
    expect(fitPdfZoom(100, 600)).toBe(MIN_PDF_ZOOM);
    expect(fitPdfZoom(6000, 600)).toBe(MAX_PDF_ZOOM);
    expect(fitPdfZoom(0, 600)).toBe(1);
    expect(fitPdfZoom(Number.NaN, 600)).toBe(1);
    expect(fitPdfZoom(600, 0)).toBe(1);
  });
});

describe("classifyPdfError", () => {
  it("separates protected documents from damaged ones", () => {
    const protectedError = new Error("Password required");
    protectedError.name = "PasswordException";
    expect(classifyPdfError(protectedError)).toBe("protected");
    expect(classifyPdfError({ name: "PasswordException" })).toBe("protected");

    const invalidError = new Error("Invalid PDF structure");
    invalidError.name = "InvalidPDFException";
    expect(classifyPdfError(invalidError)).toBe("invalid");
    expect(classifyPdfError({ name: "InvalidPDFException" })).toBe("invalid");
  });

  it("reports anything else as unknown", () => {
    expect(classifyPdfError(new Error("boom"))).toBe("unknown");
    expect(classifyPdfError(null)).toBe("unknown");
    expect(classifyPdfError("nope")).toBe("unknown");
  });
});
