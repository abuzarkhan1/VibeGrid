// Import HTML or JSX/TSX (and optional CSS) into a new frame through the same
// sanitizing importer the agent tool `canvas_put_view` uses. JSX is converted
// to inline-styled HTML locally before import. Reports dropped rules or
// elements after import so the user knows what the sanitizer removed.

import { useEffect, useRef, useState } from "react";
import { X } from "../../../shared/ui/icons";
import { CanvasJsxImportError, convertJsxToHtml } from "../model/canvasJsxImport";

export type CanvasImportFormat = "html" | "jsx";

export interface CanvasImportHtmlValues {
  title: string;
  html: string;
  css: string;
  format: CanvasImportFormat;
  warnings?: string[];
}

export interface CanvasImportHtmlDialogProps {
  busy?: boolean;
  error?: string | null;
  onSubmit(values: CanvasImportHtmlValues): void;
  onClose(): void;
}

const FIELD_CLASS =
  "w-full rounded-md border border-stroke bg-transparent px-2 py-1.5 text-[12px] text-content outline-none placeholder:text-content-muted focus-visible:border-accent disabled:opacity-50";

export function CanvasImportHtmlDialog({
  busy = false,
  error = null,
  onSubmit,
  onClose,
}: CanvasImportHtmlDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [format, setFormat] = useState<CanvasImportFormat>("html");
  const [title, setTitle] = useState("Imported design");
  const [html, setHtml] = useState("");
  const [jsx, setJsx] = useState("");
  const [css, setCss] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    dialogRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  const selectFormat = (next: CanvasImportFormat) => {
    setFormat(next);
    setLocalError(null);
  };

  const submit = () => {
    const trimmedCss = css.trim();
    const trimmedTitle = title.trim() || "Imported design";
    if (format === "jsx") {
      const trimmedJsx = jsx.trim();
      if (!trimmedJsx) {
        setLocalError("Paste some JSX to import");
        return;
      }
      try {
        const converted = convertJsxToHtml(trimmedJsx, trimmedCss);
        setLocalError(null);
        onSubmit({
          title: trimmedTitle,
          html: converted.html,
          css: trimmedCss,
          format: "jsx",
          warnings: converted.warnings,
        });
      } catch (error) {
        setLocalError(
          error instanceof CanvasJsxImportError
            ? error.message
            : "Could not parse the pasted JSX",
        );
      }
      return;
    }
    const trimmedHtml = html.trim();
    if (!trimmedHtml) {
      setLocalError("Paste some HTML to import");
      return;
    }
    setLocalError(null);
    onSubmit({
      title: trimmedTitle,
      html: trimmedHtml,
      css: trimmedCss,
      format: "html",
    });
  };

  return (
    <div
      data-canvas-import-backdrop
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        data-canvas-import-dialog
        role="dialog"
        aria-modal="true"
        aria-label="Import HTML or JSX"
        tabIndex={-1}
        className="flex max-h-full w-[520px] max-w-full flex-col overflow-hidden rounded-xl border border-stroke bg-surface text-content shadow-raised outline-none"
      >
        <header className="flex shrink-0 items-center gap-2 border-b border-stroke px-3 py-2">
          <span className="min-w-0 flex-1 text-[12px] font-medium text-content">
            Import HTML or JSX
          </span>
          <button
            type="button"
            data-canvas-import-close
            title="Close import dialog"
            aria-label="Close import dialog"
            onClick={onClose}
            className="grid size-6 shrink-0 place-items-center rounded-md text-content-muted hover:bg-content/10 hover:text-content"
          >
            <X className="size-3.5" strokeWidth={1.75} />
          </button>
        </header>

        <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3">
          <div
            role="group"
            aria-label="Source format"
            className="flex items-center gap-1 rounded-md border border-stroke p-0.5"
          >
            <button
              type="button"
              data-canvas-import-format="html"
              aria-pressed={format === "html"}
              disabled={busy}
              onClick={() => selectFormat("html")}
              className={`h-6 flex-1 rounded px-2 text-[11px] font-medium ${
                format === "html"
                  ? "bg-accent/15 text-accent"
                  : "text-content-muted hover:bg-content/10 hover:text-content"
              }`}
            >
              HTML + CSS
            </button>
            <button
              type="button"
              data-canvas-import-format="jsx"
              aria-pressed={format === "jsx"}
              disabled={busy}
              onClick={() => selectFormat("jsx")}
              className={`h-6 flex-1 rounded px-2 text-[11px] font-medium ${
                format === "jsx"
                  ? "bg-accent/15 text-accent"
                  : "text-content-muted hover:bg-content/10 hover:text-content"
              }`}
            >
              JSX / TSX
            </button>
          </div>
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-content-muted">Frame title</span>
            <input
              data-canvas-import-field="title"
              value={title}
              disabled={busy}
              onChange={(event) => setTitle(event.target.value)}
              aria-label="Frame title"
              spellCheck={false}
              className={FIELD_CLASS}
            />
          </label>
          {format === "jsx" ? (
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-content-muted">
                JSX / TSX <span className="text-state-danger">*</span>
              </span>
              <textarea
                data-canvas-import-field="jsx"
                value={jsx}
                disabled={busy}
                onChange={(event) => setJsx(event.target.value)}
                aria-label="JSX / TSX"
                spellCheck={false}
                placeholder={'export default function Hero() {\n  return <div className="p-[24px] bg-[#102030]">Hello</div>;\n}'}
                rows={7}
                className={`${FIELD_CLASS} resize-y font-mono leading-relaxed`}
              />
            </label>
          ) : (
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-content-muted">
                HTML <span className="text-state-danger">*</span>
              </span>
              <textarea
                data-canvas-import-field="html"
                value={html}
                disabled={busy}
                onChange={(event) => setHtml(event.target.value)}
                aria-label="HTML"
                spellCheck={false}
                placeholder='<div class="card">Hello</div>'
                rows={7}
                className={`${FIELD_CLASS} resize-y font-mono leading-relaxed`}
              />
            </label>
          )}
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-content-muted">
              CSS (optional)
            </span>
            <textarea
              data-canvas-import-field="css"
              value={css}
              disabled={busy}
              onChange={(event) => setCss(event.target.value)}
              aria-label="CSS"
              spellCheck={false}
              placeholder=".card { padding: 24px; }"
              rows={4}
              className={`${FIELD_CLASS} resize-y font-mono leading-relaxed`}
            />
          </label>
          <p className="text-[11px] text-content-muted">
            {format === "jsx"
              ? "JSX is converted to inline-styled HTML (static JSX, style objects and common Tailwind utilities). Scripts, event handlers and dynamic expressions are removed and reported after import."
              : "Styles are resolved into inline declarations and sanitized. Scripts, event handlers and unsupported CSS are removed and reported after import."}
          </p>
          {localError ?? error ? (
            <p
              role="alert"
              data-canvas-import-error
              className="text-[11px] text-state-danger"
            >
              {localError ?? error}
            </p>
          ) : null}
        </div>

        <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-stroke px-3 py-2">
          <button
            type="button"
            data-canvas-import-cancel
            disabled={busy}
            onClick={onClose}
            className="h-7 rounded-md border border-stroke px-2.5 text-[12px] text-content hover:bg-content/10 disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            type="button"
            data-canvas-import-submit
            disabled={busy}
            onClick={submit}
            className="h-7 rounded-md bg-accent/15 px-2.5 text-[12px] font-medium text-accent hover:bg-accent/25 disabled:opacity-40"
          >
            {busy ? "Importing…" : "Import frame"}
          </button>
        </footer>
      </div>
    </div>
  );
}
