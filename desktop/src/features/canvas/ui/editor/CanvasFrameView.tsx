import { memo, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { trackFrameImages } from "../../model/canvasRenderProgress";
import { canvasAssetUrl } from "../../model/canvasApi";
import type { DesignFrame } from "../../model/types";
import { createCanvasRenderer, type CanvasRenderer } from "./canvasRenderer";

export interface CanvasFrameViewProps {
  frame: DesignFrame;
  workId: string;
  pageId: string;
  selected: boolean;
  virtual?: boolean;
  registerRenderer(frameId: string, renderer: CanvasRenderer | null): void;
  registerElement(frameId: string, element: HTMLDivElement | null): void;
  onRendered(frameId: string): void;
}

export const CanvasFrameView = memo(function CanvasFrameView({
  frame,
  workId,
  pageId,
  selected,
  virtual,
  registerRenderer,
  registerElement,
  onRendered,
}: CanvasFrameViewProps) {
  const requestId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<CanvasRenderer | null>(null);
  const [near, setNear] = useState(!virtual);
  const mounted = selected || !virtual || near;
  useEffect(() => {
    const el = wrapRef.current;
    if (!virtual || !el || typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), {
      root: el.closest("[data-canvas-viewport]"),
      rootMargin: "640px",
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [virtual]);
  const onRenderedRef = useRef(onRendered);
  onRenderedRef.current = onRendered;

  useLayoutEffect(() => {
    registerElement(frame.id, wrapRef.current);
    return () => registerElement(frame.id, null);
  }, [frame.id, registerElement]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !mounted) return;
    const renderer = createCanvasRenderer(host, {
      resolveAsset: (assetId) => canvasAssetUrl(assetId),
    });
    rendererRef.current = renderer;
    registerRenderer(frame.id, renderer);
    return () => {
      registerRenderer(frame.id, null);
      renderer.dispose();
      if (rendererRef.current === renderer) rendererRef.current = null;
    };
  }, [frame.id, workId, registerRenderer, mounted]);

  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    renderer.render(frame);
    onRenderedRef.current(frame.id);
    if (hostRef.current && !frame.hidden) {
      return trackFrameImages(hostRef.current, { workId, pageId, frameId: frame.id, requestId });
    }
  }, [frame, onRendered, workId, pageId, requestId, mounted, registerRenderer]);

  return (
    <div
      ref={wrapRef}
      data-canvas-frame-view={frame.id}
      data-canvas-frame-selected={selected ? "" : undefined}
      aria-hidden
      className="absolute left-0 top-0"
      style={{
        width: frame.width,
        height: frame.height,
        transform: `translate(${frame.x}px, ${frame.y}px)`,
        contentVisibility: selected ? "visible" : "auto",
        display: frame.hidden ? "none" : "block",
        boxShadow: "var(--canvas-frame-shadow)",
      }}
    >
      <div
        ref={hostRef}
        data-canvas-frame-shadow={frame.id}
        style={{ width: frame.width, height: frame.height }}
      />
    </div>
  );
});
