export const MIN_PDF_ZOOM = 0.25;
export const MAX_PDF_ZOOM = 4;
export const PDF_ZOOM_STEP = 1.25;

// `%PDF-` — the spec puts the header at the very start of the file.
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d];

/** Identify PDF bytes by the header rather than trusting the file name. */
export function isPdf(bytes: Uint8Array): boolean {
  return PDF_MAGIC.every((byte, index) => bytes[index] === byte);
}

/**
 * Extension check for cards that only have a path — a read error carries no
 * bytes, and the large-file fallback still has to offer an external viewer.
 */
export function isPdfPath(path: string): boolean {
  const name = path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
  return name.toLowerCase().endsWith(".pdf") && name.length > 4;
}

export function clampPdfPage(page: number, pageCount: number): number {
  if (!Number.isFinite(page)) return 1;
  const last = Math.max(1, Math.trunc(pageCount));
  return Math.min(last, Math.max(1, Math.trunc(page)));
}

export function clampPdfZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(MAX_PDF_ZOOM, Math.max(MIN_PDF_ZOOM, zoom));
}

/** The scale that makes a page fill the width on offer, before clamping. */
export function fitPdfZoom(contentWidth: number, pageWidth: number): number {
  if (!(contentWidth > 0) || !(pageWidth > 0)) return 1;
  return clampPdfZoom(contentWidth / pageWidth);
}

export type PdfErrorKind = "protected" | "invalid" | "unknown";

/** Map pdf.js rejection names onto the cards the viewer can offer. */
export function classifyPdfError(error: unknown): PdfErrorKind {
  const name =
    typeof error === "object" && error !== null && "name" in error
      ? String((error as { name: unknown }).name)
      : "";
  if (name === "PasswordException") return "protected";
  if (name === "InvalidPDFException") return "invalid";
  return "unknown";
}

export type PdfPageSize = { width: number; height: number };
export type PdfRender = { promise: Promise<void>; cancel: () => void };

export type PdfDocument = {
  pageCount: number;
  pageSize: (pageNumber: number) => Promise<PdfPageSize>;
  /** Draw a page at `scale` CSS pixels per PDF point, sized for the display. */
  render: (
    pageNumber: number,
    canvas: HTMLCanvasElement,
    scale: number,
  ) => PdfRender;
  destroy: () => void;
};

type PdfJsModule = typeof import("pdfjs-dist");

let pdfjsPromise: Promise<PdfJsModule> | null = null;

function loadPdfJs(): Promise<PdfJsModule> {
  pdfjsPromise ??= (async () => {
    const lib = await import("pdfjs-dist");
    const workerUrl = (
      await import("pdfjs-dist/build/pdf.worker.min.mjs?url")
    ).default;
    lib.GlobalWorkerOptions.workerSrc = workerUrl;
    return lib;
  })();
  return pdfjsPromise;
}

/**
 * Parse bytes with pdf.js. The library transfers the buffer it is handed to
 * its worker, so it receives a copy and the caller's bytes stay readable.
 */
export async function loadPdfDocument(
  bytes: Uint8Array,
): Promise<PdfDocument> {
  const { getDocument } = await loadPdfJs();
  const loadingTask = getDocument({ data: bytes.slice() });
  const document = await loadingTask.promise;
  return {
    pageCount: document.numPages,
    async pageSize(pageNumber) {
      const page = await document.getPage(
        clampPdfPage(pageNumber, document.numPages),
      );
      const viewport = page.getViewport({ scale: 1 });
      return { width: viewport.width, height: viewport.height };
    },
    render(pageNumber, canvas, scale) {
      let cancelled = false;
      let task: { cancel: () => void } | null = null;
      const promise = (async () => {
        const page = await document.getPage(
          clampPdfPage(pageNumber, document.numPages),
        );
        if (cancelled) return;
        const viewport = page.getViewport({ scale: clampPdfZoom(scale) });
        const ratio =
          typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
        canvas.width = Math.max(1, Math.floor(viewport.width * ratio));
        canvas.height = Math.max(1, Math.floor(viewport.height * ratio));
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;
        const renderTask = page.render({
          canvas,
          viewport,
          transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
        });
        task = renderTask;
        if (cancelled) renderTask.cancel();
        await renderTask.promise;
      })();
      return {
        promise,
        cancel: () => {
          cancelled = true;
          task?.cancel();
        },
      };
    },
    destroy() {
      void loadingTask.destroy();
    },
  };
}
