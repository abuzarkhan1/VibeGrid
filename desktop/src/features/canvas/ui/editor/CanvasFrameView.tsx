import { memo, useEffect, useId, useLayoutEffect, useRef } from "react";
import { trackFrameImages } from "../../model/canvasRenderProgress";
import { canvasAssetUrl } from "../../model/canvasApi";
import type { DesignFrame } from "../../model/types";
import { createCanvasRenderer, type CanvasRenderer } from "./canvasRenderer";

export interface CanvasFrameViewProps {
  frame: DesignFrame;
  workId: string;
  pageId: string;
  selected: boolean;
  registerRenderer(frameId: string, renderer: CanvasRenderer | null): void;
  registerElement(frameId: string, element: HTMLDivElement | null): void;
  onRendered(frameId: string): void;
}

export const CanvasFrameView = memo(function CanvasFrameView({
  frame,
  workId,
  pageId,
  selected,
  registerRenderer,
  registerElement,
  onRendered,
}: CanvasFrameViewProps) {
  const requestId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<CanvasRenderer | null>(null);
  const frameRef = useRef(frame);
  frameRef.current = frame;
  const onRenderedRef = useRef(onRendered);
  onRenderedRef.current = onRendered;

  useLayoutEffect(() => {
    registerElement(frame.id, wrapRef.current);
    return () => registerElement(frame.id, null);
  }, [frame.id, registerElement]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const renderer = createCanvasRenderer(host, {
      resolveAsset: (assetId) => canvasAssetUrl(assetId),
    });
    rendererRef.current = renderer;
    renderer.render(frameRef.current);
    registerRenderer(frame.id, renderer);
    onRenderedRef.current(frame.id);
    return () => {
      registerRenderer(frame.id, null);
      renderer.dispose();
      if (rendererRef.current === renderer) rendererRef.current = null;
    };
  }, [frame.id, workId, registerRenderer]);

  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    renderer.render(frame);
    onRenderedRef.current(frame.id);
    if (hostRef.current && !frame.hidden) {
      return trackFrameImages(hostRef.current, { workId, pageId, frameId: frame.id, requestId });
    }
  }, [frame, onRendered, workId, pageId, requestId]);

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
