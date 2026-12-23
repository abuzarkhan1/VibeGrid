import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "../../../shared/lib/motion";
import { canvasAssetUrl } from "../model/canvasApi";
import type { DesignFrame } from "../model/types";
import { createCanvasRenderer, type CanvasRenderer } from "./editor/canvasRenderer";

interface CanvasFramePreviewProps {
  frame: DesignFrame;
  workId?: string;
  fitHeight?: number;
  natural?: boolean;
  className?: string;
  activeLayer?: string;
}

export function CanvasFramePreview({
  frame,
  workId,
  fitHeight,
  natural = false,
  className,
  activeLayer,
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

  const marker = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const icon = marker.current;
    const wrap = wrapRef.current;
    if (!activeLayer || !icon || !wrap) return;
    const step = requestAnimationFrame(() => {
      const layer = rendererRef.current?.elementForLayer(activeLayer);
      const rect = layer?.getBoundingClientRect();
      if (!rect?.width || !rect.height) {
        icon.style.opacity = "0";
        return;
      }
      const origin = wrap.getBoundingClientRect();
      const x = Math.min(origin.width - 16, Math.max(0, rect.right - origin.left - 4));
      const y = Math.min(origin.height - 16, Math.max(0, rect.bottom - origin.top - 4));
      icon.style.transition = prefersReducedMotion() ? "none" : "transform 145ms ease-out";
      icon.style.transform = `translate(${x}px, ${y}px)`;
      icon.style.opacity = "1";
    });
    return () => cancelAnimationFrame(step);
  }, [activeLayer, frame, width]);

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
      {activeLayer && (
        <svg ref={marker} aria-hidden="true" viewBox="0 0 18 18"
          className="pointer-events-none absolute left-0 top-0 size-4 opacity-0 drop-shadow"
          fill="var(--canvas-agent, var(--canvas-accent))">
          <path d="M1 1L16 8L9 10L6 17Z" stroke="white" strokeLinejoin="round" />
        </svg>
      )}
    </div>
  );
}
