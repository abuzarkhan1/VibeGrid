// Export dialog for the Design Canvas editor: per-frame/layer export rows
// (format, size expression, quality, suffix, color space), presets, size
// presets, raster/SVG/PDF export, PNG clipboard copy, combined PDF and
// persisted export settings.

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, X } from "../../../../shared/ui/icons";
import {
  EXPORT_MAX_ROWS,
  EXPORT_PRESETS,
  EXPORT_SCALE_PRESETS,
  RASTER_EXPORT_FORMATS,
  addExportEntry,
  formatSupportsQuality,
  normalizeExportFormat,
  normalizeExportRows,
  normalizeExportSuffix,
  normalizePdfQuality,
  parseExportScale,
  resolveExportDimensions,
  rowExportSize,
  rowExportSuffix,
  stepExportScale,
  withExportFormat,
  withExportScale,
  type ExportFormat,
} from "../../model/canvasExportSettings";
import type { CanvasExportRow, DesignFrame } from "../../model/types";

export interface CanvasExportDialogProps {
  frame: DesignFrame;
  layerId: string | null;
  layerName?: string | null;
  rows: CanvasExportRow[];
  /** `row:<index>`, `copy-png` or `combined-pdf` while a render is running. */
  busy?: string | null;
  p3Supported?: boolean;
  avifSupported?: boolean;
  /** Shows the "Export combined PDF" action when the page has several frames. */
  combinedPdfAvailable?: boolean;
  onChangeRows(rows: CanvasExportRow[]): void;
  onExport(row: CanvasExportRow, index: number): void;
  onExportCombinedPdf?(): void;
  onCopyPng(): void;
  onClose(): void;
  /** Extra section under the raster rows (workspace export). */
  workspaceSection?: ReactNode;
}

const FIELD_CLASS =
  "h-7 min-w-0 rounded-md border border-stroke bg-transparent px-1.5 text-[12px] text-content outline-none focus-visible:border-accent";

export function CanvasExportDialog({
  frame,
  layerId,
  layerName,
  rows,
  busy = null,
  p3Supported = false,
  avifSupported = false,
  combinedPdfAvailable = false,
  onChangeRows,
  onExport,
  onExportCombinedPdf,
  onCopyPng,
  onClose,
  workspaceSection,
}: CanvasExportDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const base = { width: frame.width, height: frame.height };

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

  const applyRows = (candidate: CanvasExportRow[]): boolean => {
    const validation = normalizeExportRows(candidate);
    if (!validation.ok) {
      setError(validation.error ?? "Invalid export settings");
      return false;
    }
    setError(null);
    onChangeRows(validation.rows);
    return true;
  };

  const replaceRow = (index: number, next: CanvasExportRow) => {
    const candidate = rows.map((row, rowIndex) =>
      rowIndex === index ? { ...next } : { ...row },
    );
    applyRows(candidate);
  };

  const addRow = () => {
    if (rows.length >= EXPORT_MAX_ROWS) return;
    applyRows(addExportEntry(rows, "png"));
  };

  const removeRow = (index: number) => {
    if (rows.length <= 1) return;
    applyRows(rows.filter((_, rowIndex) => rowIndex !== index).map((row) => ({ ...row })));
  };

  const targetLabel = layerId
    ? `Layer · ${layerName || layerId}`
    : `Frame · ${frame.title || "Untitled frame"}`;

  return (
    <div
      data-canvas-export-backdrop
      className="absolute inset-0 z-30 flex items-center justify-center bg-black/40 p-4"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        data-canvas-export-dialog
        role="dialog"
        aria-modal="true"
        aria-label="Export"
        tabIndex={-1}
        className="flex max-h-full w-[480px] max-w-full flex-col overflow-hidden rounded-xl border border-stroke bg-surface text-content shadow-raised outline-none"
      >
        <header className="flex shrink-0 items-center gap-2 border-b border-stroke px-3 py-2">
          <span className="shrink-0 text-[12px] font-medium text-content">Export</span>
          <span
            data-export-target
            className="min-w-0 flex-1 truncate text-[11px] text-content-muted"
          >
            {targetLabel} · {Math.round(base.width)}×{Math.round(base.height)}
          </span>
          <button
            type="button"
            data-export-close
            title="Close export dialog"
            aria-label="Close export dialog"
            onClick={onClose}
            className="grid size-6 shrink-0 place-items-center rounded-md text-content-muted hover:bg-content/10 hover:text-content"
          >
            <X className="size-3.5" strokeWidth={1.75} />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          <div className="mb-2.5 flex flex-wrap items-center gap-1">
            <span className="mr-1 text-[11px] text-content-muted">Presets</span>
            {EXPORT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                data-export-preset={preset.id}
                disabled={busy !== null}
                onClick={() =>
                  applyRows(preset.rows.map((row) => ({ ...row })))
                }
                className="h-6 rounded-md border border-stroke px-2 text-[11px] text-content hover:bg-content/10 disabled:opacity-40"
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-2">
            {rows.map((row, index) => (
              <ExportRowEditor
                key={`${index}:${row.format}:${rowExportSize(row)}:${rowExportSuffix(row)}:${row.quality ?? ""}:${row.colorSpace ?? ""}`}
                index={index}
                row={row}
                base={base}
                p3Supported={p3Supported}
                avifSupported={avifSupported}
                busy={busy}
                canRemove={rows.length > 1}
                onChange={(next) => replaceRow(index, next)}
                onRemove={() => removeRow(index)}
                onExport={() => onExport(row, index)}
              />
            ))}
          </div>

          <div className="mt-2.5 flex items-center gap-2">
            <button
              type="button"
              data-export-add-row
              disabled={rows.length >= EXPORT_MAX_ROWS || busy !== null}
              onClick={addRow}
              className="h-7 rounded-md border border-stroke px-2 text-[11px] font-medium text-content hover:bg-content/10 disabled:opacity-40"
            >
              Add export
            </button>
            <span className="min-w-0 flex-1 text-right text-[11px] text-content-muted">
              {rows.length}/{EXPORT_MAX_ROWS}
            </span>
          </div>

          {error ? (
            <p
              role="alert"
              data-export-error
              className="mt-2 text-[11px] text-state-danger"
            >
              {error}
            </p>
          ) : null}

          {workspaceSection}
        </div>

        <footer className="flex shrink-0 items-center gap-2 border-t border-stroke px-3 py-2">
          <button
            type="button"
            data-export-copy-png
            disabled={busy !== null}
            onClick={onCopyPng}
            className="h-7 rounded-md border border-stroke px-2 text-[11px] font-medium text-content hover:bg-content/10 disabled:opacity-40"
          >
            {busy === "copy-png" ? "Copying…" : "Copy PNG"}
          </button>
          {onExportCombinedPdf && combinedPdfAvailable ? (
            <button
              type="button"
              data-export-combined-pdf
              disabled={busy !== null}
              onClick={onExportCombinedPdf}
              className="h-7 rounded-md border border-stroke px-2 text-[11px] font-medium text-content hover:bg-content/10 disabled:opacity-40"
            >
              {busy === "combined-pdf" ? "Exporting…" : "Export combined PDF"}
            </button>
          ) : null}
          <span className="min-w-0 flex-1" />
          <button
            type="button"
            data-export-done
            onClick={onClose}
            className="h-7 rounded-md bg-accent/15 px-2.5 text-[12px] font-medium text-accent hover:bg-accent/25"
          >
            Done
          </button>
        </footer>
      </div>
    </div>
  );
}

const PDF_QUALITY_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "high", label: "High · lossless 2×" },
  { value: "medium", label: "Medium · JPEG 1.5×" },
  { value: "low", label: "Low · JPEG 1×" },
];

function ExportRowEditor({
  index,
  row,
  base,
  p3Supported,
  avifSupported,
  busy,
  canRemove,
  onChange,
  onRemove,
  onExport,
}: {
  index: number;
  row: CanvasExportRow;
  base: { width: number; height: number };
  p3Supported: boolean;
  avifSupported: boolean;
  busy: string | null;
  canRemove: boolean;
  onChange(next: CanvasExportRow): void;
  onRemove(): void;
  onExport(): void;
}) {
  const format = normalizeExportFormat(row.format) ?? "png";
  const size = rowExportSize(row);
  const sizeLocked = format === "pdf";
  const [sizeDraft, setSizeDraft] = useState<string | null>(null);
  const [suffixDraft, setSuffixDraft] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [sizeMenuOpen, setSizeMenuOpen] = useState(false);
  const sizeFieldRef = useRef<HTMLDivElement>(null);
  const dims = resolveExportDimensions(row, base);
  const supportsQuality = formatSupportsQuality(format);

  useEffect(() => {
    setSizeDraft(null);
    setLocalError(null);
    // Reset drafts only when the persisted size changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size]);

  useEffect(() => {
    if (!sizeMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!sizeFieldRef.current?.contains(event.target as Node)) {
        setSizeMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [sizeMenuOpen]);

  const commitSize = (text: string) => {
    const parsed = parseExportScale(text);
    if ("error" in parsed) {
      setLocalError(
        parsed.error === "zero"
          ? "Size must be greater than zero"
          : "Size must be a number, optionally followed by x, w, h or p (e.g. 2x, 512w, 1080p)",
      );
      setSizeDraft(null);
      return;
    }
    setLocalError(null);
    setSizeDraft(null);
    if (parsed.scale !== size) {
      onChange(withExportScale(row, parsed.scale));
    }
  };

  const commitSuffix = () => {
    if (suffixDraft === null) return;
    const next = normalizeExportSuffix(suffixDraft);
    setSuffixDraft(null);
    if (next !== rowExportSuffix(row)) {
      onChange({ ...row, suffix: next });
    }
  };

  const changeFormat = (nextFormat: ExportFormat) => {
    let next = withExportFormat(row, nextFormat);
    if (formatSupportsQuality(nextFormat) && !next.quality) {
      next = { ...next, quality: "high" };
    }
    setLocalError(null);
    onChange(next);
  };

  const qualityValue =
    format === "pdf" ? normalizePdfQuality(row.quality) : row.quality ?? "";

  return (
    <div
      data-export-row={index}
      className="rounded-lg border border-stroke bg-content/[.02] p-2"
    >
      <div className="flex items-center gap-1.5">
        <select
          data-export-row-field="format"
          aria-label={`Export ${index + 1} format`}
          value={format}
          disabled={busy !== null}
          onChange={(event) => changeFormat(event.target.value as ExportFormat)}
          className={FIELD_CLASS}
        >
          {RASTER_EXPORT_FORMATS.map((value) => (
            <option
              key={value}
              value={value}
              disabled={value === "avif" && !avifSupported}
            >
              {value === "jpg"
                ? "JPG"
                : value === "png"
                  ? "PNG"
                  : value === "avif"
                    ? avifSupported
                      ? "AVIF"
                      : "AVIF (unsupported)"
                    : "WebP"}
            </option>
          ))}
          <option value="svg">SVG</option>
          <option value="pdf">PDF</option>
        </select>

        <div
          ref={sizeFieldRef}
          className="relative flex h-7 min-w-0 flex-1 items-center gap-1 rounded-md border border-stroke px-1.5 focus-within:border-accent"
        >
          <span className="shrink-0 text-[10px] text-content-muted">Size</span>
          <input
            data-export-row-field="size"
            aria-label={`Export ${index + 1} size`}
            title={
              sizeLocked
                ? "PDF rows use the quality level's scale"
                : "Scale (2x), width (512w), height (512h) or shorter side (1080p)"
            }
            inputMode="text"
            value={sizeDraft ?? size}
            disabled={busy !== null || sizeLocked}
            onChange={(event) => setSizeDraft(event.target.value)}
            onBlur={(event) => {
              if (sizeDraft !== null) commitSize(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter") {
                event.preventDefault();
                // Commit through blur so Enter followed by blur writes once.
                event.currentTarget.blur();
              } else if (event.key === "Escape") {
                setSizeDraft(null);
                setLocalError(null);
                event.currentTarget.blur();
              } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                event.preventDefault();
                commitSize(
                  stepExportScale(
                    sizeDraft ?? size,
                    event.key === "ArrowUp" ? 1 : -1,
                  ),
                );
              }
            }}
            className="min-w-0 flex-1 bg-transparent text-right text-[12px] text-content outline-none disabled:text-content-muted"
          />
          <button
            type="button"
            data-export-size-presets
            title="Size presets"
            aria-label={`Export ${index + 1} size presets`}
            aria-expanded={sizeMenuOpen}
            disabled={busy !== null || sizeLocked}
            onClick={() => setSizeMenuOpen((open) => !open)}
            className="grid size-4 shrink-0 place-items-center rounded text-content-muted hover:bg-content/10 hover:text-content disabled:opacity-35"
          >
            <ChevronDown className="size-3" strokeWidth={1.75} />
          </button>
          {sizeMenuOpen ? (
            <div
              data-export-size-menu
              role="menu"
              aria-label={`Export ${index + 1} size presets`}
              className="absolute right-0 top-full z-20 mt-1 w-28 rounded-md border border-stroke bg-surface p-1 shadow-raised"
            >
              {EXPORT_SCALE_PRESETS.map((group, groupIndex) => (
                <Fragment key={group[0]}>
                  {groupIndex > 0 ? (
                    <div className="my-1 border-t border-stroke" />
                  ) : null}
                  {group.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      role="menuitem"
                      data-export-scale-preset={preset}
                      onClick={() => {
                        setSizeMenuOpen(false);
                        commitSize(preset);
                      }}
                      className="flex h-6 w-full items-center rounded px-2 text-left text-[11px] text-content hover:bg-content/10"
                    >
                      {preset}
                    </button>
                  ))}
                </Fragment>
              ))}
            </div>
          ) : null}
        </div>

        <button
          type="button"
          data-export-row-remove={index}
          title="Remove export row"
          aria-label="Remove export row"
          disabled={!canRemove || busy !== null}
          onClick={onRemove}
          className="grid size-7 shrink-0 place-items-center rounded-md text-content-muted hover:bg-content/10 hover:text-content disabled:opacity-35"
        >
          <X className="size-3.5" strokeWidth={1.75} />
        </button>
      </div>

      <div className="mt-1.5 flex items-center gap-1.5">
        {supportsQuality ? (
          <select
            data-export-row-field="quality"
            aria-label={`Export ${index + 1} quality`}
            value={qualityValue}
            disabled={busy !== null}
            onChange={(event) =>
              onChange({ ...row, quality: event.target.value || undefined })
            }
            className={FIELD_CLASS}
          >
            {format === "pdf" ? (
              PDF_QUALITY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))
            ) : (
              <>
                <option value="">Default quality</option>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </>
            )}
          </select>
        ) : null}
        <select
          data-export-row-field="colorSpace"
          aria-label={`Export ${index + 1} color space`}
          value={format === "pdf" ? "srgb" : row.colorSpace === "display-p3" ? "display-p3" : "srgb"}
          disabled={busy !== null || format === "pdf"}
          title={format === "pdf" ? "PDF exports are sRGB" : undefined}
          onChange={(event) => onChange({ ...row, colorSpace: event.target.value })}
          className={FIELD_CLASS}
        >
          <option value="srgb">sRGB</option>
          <option value="display-p3" disabled={!p3Supported}>
            Display P3{p3Supported ? "" : " (unsupported)"}
          </option>
        </select>
        <input
          data-export-row-field="suffix"
          aria-label={`Export ${index + 1} file suffix`}
          placeholder="Suffix (e.g. @2x)"
          maxLength={60}
          value={suffixDraft ?? rowExportSuffix(row)}
          disabled={busy !== null}
          onChange={(event) => setSuffixDraft(event.target.value)}
          onBlur={commitSuffix}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter") {
              event.preventDefault();
              // Commit through blur so Enter followed by blur writes once.
              event.currentTarget.blur();
            } else if (event.key === "Escape") {
              setSuffixDraft(null);
              event.currentTarget.blur();
            }
          }}
          className={`${FIELD_CLASS} min-w-0 flex-1`}
        />
      </div>

      <div className="mt-1.5 flex items-center gap-2">
        <span
          data-export-dimensions={index}
          className="min-w-0 flex-1 truncate text-[11px] text-content-muted"
        >
          {dims.width}×{dims.height} px
        </span>
        <button
          type="button"
          data-export-row-run={index}
          disabled={busy !== null}
          onClick={onExport}
          className="h-7 shrink-0 rounded-md bg-accent/15 px-2.5 text-[12px] font-medium text-accent hover:bg-accent/25 disabled:opacity-40"
        >
          {busy === `row:${index}` ? "Exporting…" : "Export"}
        </button>
      </div>

      {localError ? (
        <p role="alert" className="mt-1.5 text-[11px] text-state-danger">
          {localError}
        </p>
      ) : null}
    </div>
  );
}
