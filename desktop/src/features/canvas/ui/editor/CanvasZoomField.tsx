// Editable zoom percentage field for the Design Canvas toolbar.

import { useEffect, useState } from "react";
import { clampZoom } from "../../model/canvasCamera";

interface CanvasZoomFieldProps {
  zoom: number;
  onZoomChange(zoom: number): void;
  disabled?: boolean;
}

export function CanvasZoomField({
  zoom,
  onZoomChange,
  disabled = false,
}: CanvasZoomFieldProps) {
  const percent = Math.round(zoom * 100);
  const [draft, setDraft] = useState<string | null>(null);

  useEffect(() => {
    setDraft(null);
  }, [percent]);

  const commit = () => {
    const raw = draft;
    setDraft(null);
    if (raw === null) return;
    const parsed = Number.parseFloat(raw.replace("%", "").trim());
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    const next = clampZoom(parsed / 100);
    if (Math.abs(next - zoom) > 0.0001) onZoomChange(next);
  };

  return (
    <input
      data-canvas-zoom-field
      type="text"
      inputMode="decimal"
      aria-label="Zoom level"
      title="Zoom level (percent)"
      disabled={disabled}
      value={draft ?? `${percent}%`}
      onChange={(event) => setDraft(event.target.value)}
      onFocus={(event) => {
        setDraft(`${percent}%`);
        event.currentTarget.select();
      }}
      onBlur={commit}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        } else if (event.key === "Escape") {
          event.preventDefault();
          setDraft(null);
          event.currentTarget.blur();
        }
      }}
      className="h-7 w-14 rounded-md border border-transparent bg-transparent px-1.5 text-center text-[12px] tabular-nums text-content outline-none hover:border-stroke focus:border-stroke disabled:opacity-50"
    />
  );
}
