// Lightweight read-only frame preview used for library covers and the
// read-only pane. Renders through the same `CanvasRenderer` the editor uses,
// scaled to fit its container, so untrusted layer trees never touch the main
// document.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { canvasAssetUrl } from "../model/canvasApi";
import type { DesignFrame } from "../model/types";
import { createCanvasRenderer, type CanvasRenderer } from "./editor/canvasRenderer";

interface CanvasFramePreviewProps {
  frame: DesignFrame;
  /** Work that owns the frame's assets; when omitted, asset URLs resolve to null. */
  workId?: string;
  /** Caps the rendered height; width still constrains when it is smaller. */
  fitHeight?: number;
  /** Renders at the frame's own size without fitting to the container (for scaled strips). */
  natural?: boolean;
  className?: string;
}

export function CanvasFramePreview({
  frame,
  workId,
  fitHeight,
  natural = false,
  className,
}: CanvasFramePreviewProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<CanvasRenderer | null>(null);
  const frameRef = useRef(frame);
  frameRef.current = frame;
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const measure = (next: number) => {
      setWidth((current) => (Math.abs(current - next) < 0.5 ? current : next));
    };
    measure(wrap.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) measure(entry.contentRect.width);
    });
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const renderer = createCanvasRenderer(host, {
      resolveAsset: (assetId) => (workId ? canvasAssetUrl(assetId) : null),
    });
    rendererRef.current = renderer;
    renderer.render(frameRef.current);
    return () => {
      renderer.dispose();
      if (rendererRef.current === renderer) rendererRef.current = null;
    };
  }, [workId]);

  useEffect(() => {
    rendererRef.current?.render(frame);
  }, [frame]);

  const naturalWidth = Math.max(1, frame.width);
  const naturalHeight = Math.max(1, frame.height);
  const measured = !natural && width > 0;
  const widthScale = natural ? 1 : measured ? width / naturalWidth : 0;
  const heightScale = fitHeight ? fitHeight / naturalHeight : Number.POSITIVE_INFINITY;
  const scale = natural ? 1 : Math.max(0, Math.min(1, widthScale, heightScale));
  const renderedWidth = natural
    ? naturalWidth
    : Math.max(1, Math.round(naturalWidth * scale));
  const renderedHeight = natural
    ? naturalHeight
    : Math.max(1, Math.round(naturalHeight * scale));
  const containerHeight = natural
    ? naturalHeight
    : fitHeight ?? (measured ? renderedHeight : 0);

  return (
    <div
      ref={wrapRef}
      data-canvas-frame-preview={frame.id}
      className={`relative overflow-hidden ${natural ? "shrink-0" : "w-full"} ${className ?? ""}`}
      style={{ height: containerHeight }}
    >
      <div
        className="relative mx-auto overflow-hidden"
        style={{ width: renderedWidth, height: renderedHeight }}
      >
        <div
          ref={hostRef}
          aria-hidden
          data-canvas-frame-host={frame.id}
          style={{
            width: naturalWidth,
            height: naturalHeight,
            transform: `scale(${scale})`,
            transformOrigin: "top left",
          }}
        />
      </div>
    </div>
  );
}
