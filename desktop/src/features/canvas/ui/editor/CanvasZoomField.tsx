import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { clampZoom } from "../../model/canvasCamera";
import type { CameraFrameListener } from "./useCanvasCamera";

interface CanvasZoomFieldProps {
  zoom: number;
  onZoomChange(zoom: number): void;
  subscribeFrame?(listener: CameraFrameListener): () => void;
  disabled?: boolean;
}

export function CanvasZoomField({
  zoom,
  onZoomChange,
  subscribeFrame,
  disabled = false,
}: CanvasZoomFieldProps) {
  const percent = Math.round(zoom * 100);
  const [draft, setDraft] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const editingRef = useRef(false);
  const cancelledRef = useRef(false);
  const liveZoomRef = useRef(zoom);
  const committedZoomRef = useRef(zoom);
  if (committedZoomRef.current !== zoom) {
    committedZoomRef.current = zoom;
    liveZoomRef.current = zoom;
  }
  editingRef.current = draft !== null;

  useEffect(() => {
    if (editingRef.current) return;
    setDraft(null);
  }, [percent]);

  useLayoutEffect(() => {
    if (draft !== null) return;
    const input = inputRef.current;
    if (!input) return;
    const label = `${Math.round(liveZoomRef.current * 100)}%`;
    if (input.value !== label) input.value = label;
  }, [draft, percent]);

  useEffect(() => {
    if (!subscribeFrame) return;
    return subscribeFrame((camera) => {
      liveZoomRef.current = camera.zoom;
      if (editingRef.current) return;
      const input = inputRef.current;
      if (!input) return;
      const label = `${Math.round(camera.zoom * 100)}%`;
      if (input.value !== label) input.value = label;
    });
  }, [subscribeFrame]);

  const commit = () => {
    const raw = draft;
    setDraft(null);
    if (cancelledRef.current || raw === null) return;
    const parsed = Number(raw.trim().replace(/%$/, ""));
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    const next = clampZoom(parsed / 100);
    if (Math.abs(next - liveZoomRef.current) > 0.0001) onZoomChange(next);
  };

  return (
    <input
      ref={inputRef}
      data-canvas-zoom-field
      type="text"
      inputMode="decimal"
      aria-label="Zoom level"
      title="Zoom level (percent)"
      disabled={disabled}
      value={draft ?? `${percent}%`}
      onChange={(event) => setDraft(event.target.value)}
      onFocus={(event) => {
        cancelledRef.current = false;
        const current = event.currentTarget.value || `${percent}%`;
        setDraft(current);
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
          cancelledRef.current = true;
          event.currentTarget.blur();
        }
      }}
      className="h-7 w-13 rounded-lg border border-transparent bg-transparent px-1 text-center text-[11px] font-medium tabular-nums text-content outline-none transition-colors hover:border-stroke focus:border-[color:var(--canvas-accent)] disabled:opacity-50"
    />
  );
}
