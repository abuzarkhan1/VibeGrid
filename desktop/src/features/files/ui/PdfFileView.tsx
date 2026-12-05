import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
} from "../../../shared/ui/icons";
import {
  basename,
  openPathWithDefaultApp,
  REMOTE_PATH_PREFIX,
} from "../../../platform/tauri/fs";
import { formatFileSize } from "../model/filePreview";
import {
  PDF_ZOOM_STEP,
  clampPdfPage,
  clampPdfZoom,
  classifyPdfError,
  fitPdfZoom,
  loadPdfDocument,
  type PdfDocument,
  type PdfErrorKind,
} from "../model/pdf";
import { FileCard } from "./FileCard";

/** The scroller's p-4 padding on both sides, which fit-width must ignore. */
const PAGE_PADDING = 32;

type Props = {
  path: string;
  cwd: string;
  bytes: Uint8Array;
  visible?: boolean;
};

/** Canvas PDF preview with page navigation, zoom and an external fallback. */
export function PdfFileView({ path, cwd, bytes, visible = true }: Props) {
  const [document, setDocument] = useState<PdfDocument | null>(null);
  const [failure, setFailure] = useState<{
    kind: PdfErrorKind;
    message: string;
  } | null>(null);
  const [page, setPageState] = useState(1);
  const [zoom, setZoom] = useState<number | "fit">(1);
  const [fitTick, setFitTick] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scaleRef = useRef(1);
  const size = bytes.byteLength;

  useEffect(() => {
    let cancelled = false;
    let opened: PdfDocument | null = null;
    setDocument(null);
    setFailure(null);
    setPageState(1);
    setZoom(1);
    loadPdfDocument(bytes).then(
      (handle) => {
        if (cancelled) {
          handle.destroy();
          return;
        }
        opened = handle;
        setDocument(handle);
      },
      (error: unknown) => {
        if (cancelled) return;
        setFailure({
          kind: classifyPdfError(error),
          message: error instanceof Error ? error.message : String(error),
        });
      },
    );
    return () => {
      cancelled = true;
      opened?.destroy();
    };
  }, [bytes, reloadKey]);

  // A fitted page follows the pane when it is resized.
  useEffect(() => {
    if (zoom !== "fit") return;
    const scroller = scrollerRef.current;
    if (!scroller || typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(() =>
      setFitTick((value) => value + 1),
    );
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [zoom]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const scroller = scrollerRef.current;
    if (!document || !canvas || !scroller) return;
    let cancelled = false;
    let task: { promise: Promise<void>; cancel: () => void } | null = null;
    const fail = (error: unknown) => {
      if (cancelled) return;
      if (
        (error as { name?: string } | null)?.name ===
        "RenderingCancelledException"
      ) {
        return;
      }
      setFailure({
        kind: classifyPdfError(error),
        message: error instanceof Error ? error.message : String(error),
      });
    };
    document.pageSize(page).then(
      (pageSize) => {
        if (cancelled) return;
        const scale =
          zoom === "fit"
            ? fitPdfZoom(scroller.clientWidth - PAGE_PADDING, pageSize.width)
            : zoom;
        scaleRef.current = scale;
        task = document.render(page, canvas, scale);
        task.promise.catch(fail);
      },
      fail,
    );
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [document, page, zoom, fitTick]);

  useEffect(() => {
    if (document && visible) scrollerRef.current?.focus({ preventScroll: true });
  }, [document, visible]);

  const goToPage = useCallback(
    (next: number) => {
      if (!document) return;
      setPageState(clampPdfPage(next, document.pageCount));
    },
    [document],
  );

  const zoomTo = useCallback((next: number | "fit") => {
    setZoom(next === "fit" ? "fit" : clampPdfZoom(next));
  }, []);

  if (failure) {
    const locked = failure.kind === "protected";
    const remote = path.startsWith(REMOTE_PATH_PREFIX);
    return (
      <FileCard
        path={path}
        cwd={cwd}
        title={
          locked
            ? `Opening ${basename(path)} needs a password`
            : `Couldn’t open ${basename(path)}`
        }
        detail={
          locked
            ? "This PDF is password-protected. Open it in your default app to enter the password."
            : failure.kind === "invalid"
              ? "This file is not a valid PDF, or it is damaged."
              : failure.message
        }
        icon={<AlertCircle className="mx-auto mb-3 size-5 text-state-danger" />}
        onRetry={locked ? undefined : () => setReloadKey((key) => key + 1)}
        offerOpen={!remote}
      />
    );
  }

  if (!document) {
    return (
      <div className="grid h-full place-items-center text-[12px] text-content-muted">
        Opening {basename(path)}…
      </div>
    );
  }

  return (
    <div
      className="flex h-full min-h-0 flex-col"
      onKeyDown={(event) => {
        if (event.key === "ArrowRight" || event.key === "PageDown") {
          event.preventDefault();
          goToPage(page + 1);
        } else if (event.key === "ArrowLeft" || event.key === "PageUp") {
          event.preventDefault();
          goToPage(page - 1);
        }
      }}
    >
      <div
        ref={scrollerRef}
        data-pdf-scroller
        tabIndex={0}
        aria-label={`PDF preview: ${basename(path)}`}
        className="min-h-0 flex-1 overflow-auto bg-black/40 p-4 outline-none"
      >
        <canvas
          ref={canvasRef}
          className="mx-auto block bg-white shadow-lg"
        />
      </div>
      <footer className="flex h-8 shrink-0 items-center gap-2 border-t border-stroke px-3 text-[11px] text-content-muted">
        <ZoomButton
          label="Previous page"
          onClick={() => goToPage(page - 1)}
          disabled={page <= 1}
        >
          <ChevronLeft className="size-3" strokeWidth={1.75} />
        </ZoomButton>
        <span className="min-w-10 text-center tabular-nums">
          {page} / {document.pageCount}
        </span>
        <ZoomButton
          label="Next page"
          onClick={() => goToPage(page + 1)}
          disabled={page >= document.pageCount}
        >
          <ChevronRight className="size-3" strokeWidth={1.75} />
        </ZoomButton>
        <span className="tabular-nums">{formatFileSize(size)}</span>
        <span className="uppercase">PDF</span>
        <span className="flex-1" />
        {!path.startsWith(REMOTE_PATH_PREFIX) ? (
          <button
            type="button"
            onClick={() => void openPathWithDefaultApp(path).catch(() => {})}
            className="rounded px-1.5 py-0.5 hover:bg-content/10 hover:text-content"
          >
            Open externally
          </button>
        ) : null}
        <ZoomButton
          label="Zoom out"
          onClick={() => zoomTo(scaleRef.current / PDF_ZOOM_STEP)}
        >
          <Minus className="size-3" strokeWidth={1.75} />
        </ZoomButton>
        <button
          type="button"
          aria-label="Fit page"
          title="Fit page"
          onClick={() => zoomTo("fit")}
          className="w-11 rounded text-center tabular-nums hover:text-content"
        >
          {zoom === "fit" ? "Fit" : `${Math.round(zoom * 100)}%`}
        </button>
        <ZoomButton
          label="Zoom in"
          onClick={() => zoomTo(scaleRef.current * PDF_ZOOM_STEP)}
        >
          <Plus className="size-3" strokeWidth={1.75} />
        </ZoomButton>
      </footer>
    </div>
  );
}

function ZoomButton({
  label,
  onClick,
  disabled = false,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="grid size-5 place-items-center rounded hover:bg-content/10 hover:text-content disabled:pointer-events-none disabled:opacity-40"
    >
      {children}
    </button>
  );
}
